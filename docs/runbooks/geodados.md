# Runbook — dados geográficos (Nominatim + OSRM)

> **Decisão de stack:** [ADR-0003](../adr/0003-maplibre-no-mapa-da-expedicao.md). MapLibre GL JS
> + OpenStreetMap (tiles) para o mapa; Nominatim + OSRM para geocodificação e roteamento, tudo
> autohospedável, sem licença paga. A prospecção continua em Leaflet (ADR-0002, mantida ali).
>
> **Regra curta:** o default do produto é a instância **pública**. Ela serve para avaliação e
> instalação pequena; para operação com volume, suba a instância própria e aponte o `.env`.

## 1. O que roda onde

| Peça | Papel | Endereço que o app usa |
|---|---|---|
| Nominatim | endereço → latitude/longitude | `GEOCODER_URL` |
| OSRM | geometria pelas ruas e matriz de distância/duração | `OSRM_URL` |
| PostgreSQL (do produto) | cache de coordenadas e versões de rota | interno |

O app **não** fala com o OSM diretamente: fala com essas duas instâncias. Rodá-las numa máquina
separada (a "máquina geográfica") é o caminho recomendado — importar o Brasil consome disco e
RAM que não devem competir com o app, o WAHA e o Postgres do cliente.

## 2. Variáveis de ambiente

| Variável | Default | O que faz |
|---|---|---|
| `GEOCODER_URL` | `https://nominatim.openstreetmap.org/search` | endpoint `/search` do Nominatim |
| `GEOCODER_MIN_INTERVALO_MS` | `1100` | espera mínima entre chamadas, por processo. `0` = instância própria |
| `GEOCODER_UA` | `Nexus-Rotas/1.0` | User-Agent; a política do Nominatim exige identificação |
| `OSRM_URL` | `https://router.project-osrm.org` | opcional; vazio usa o serviço público. Para não depender de terceiro, aponte para um OSRM próprio já existente (não há serviço no compose). Timeout 5 s vira `osrm_timeout`; a cabine mantém Maps/Waze. |

Nada disso exige release: é configuração de ambiente. No kit de instalação as três primeiras são
gravadas pelo `install.sh` a partir do valor que estiver no ambiente — quem já tem a instância
própria exporta ou edita o `.env` e roda `update.sh`.

## 3. Subir o Nominatim próprio

O caminho suportado upstream é a imagem `mediagis/nominatim` (Nominatim + Postgres no mesmo
contêiner, import no primeiro start). **Fixe a tag** — `latest` pode mudar o schema de import.

```bash
# Exemplo. Troque a tag pela versão que você validou.
docker run -d --name nominatim \
  -p 8080:8080 \
  -v nominatim-data:/var/lib/postgresql/14/main \
  -e PBF_URL=https://download.geofabrik.de/south-america/brazil-latest.osm.pbf \
  -e REPLICATION_URL=https://download.geofabrik.de/south-america/brazil-updates/ \
  -e NOMINATIM_PASSWORD=troque-esta-senha \
  mediagis/nominatim:4.4
```

- O primeiro start **importa o extrato inteiro** e demora (horas, dependendo do disco). Acompanhe
  com `docker logs -f nominatim`.
- **Dimensione medindo, não por estimativa:** o espaço e a RAM dependem do extrato e do estilo de
  import. Depois do import, `du -sh` no volume e `docker stats` dizem o número real desta
  instalação. Registre o medido no changelog da máquina.
- Verificação:

```bash
curl -s 'http://127.0.0.1:8080/search?q=Rua+das+Flores+100,+Canoinhas,+SC,+Brasil&format=json&limit=1'
```

Se voltar lista vazia para um endereço que existe, o problema é o extrato/import — não o app.

### Atualizar os dados do Nominatim

Dados do OSM envelhecem. Duas rotas:

1. **Replicação** (com `REPLICATION_URL`, como acima): a instância acompanha as atualizações.
   Configuração e agendamento são do upstream; não invente um cron próprio.
2. **Reimportação periódica**: baixar o extrato novo e refazer o import. É mais simples e mais
   previsível; custa uma janela de indisponibilidade.

Depois de atualizar os dados, o **cache de coordenadas do produto não é invalidado sozinho** —
de propósito: reimportar ruas não muda o endereço do cliente. Quando a mudança de malha viária
for material (obra que mudou o acesso), force a revisão dos **destinos** afetados (a coordenada
mora em `shipment_destinations`, migration 0308 — não no cadastro do contato):

```sql
-- Exemplo por organização. Zera a coordenada do destino para a próxima
-- geocodificação resolver de novo. O endereço do snapshot NÃO muda.
update public.shipment_destinations
   set latitude = null, longitude = null,
       geo_status = 'pendente', geo_fonte = null, geo_em = now()
 where organization_id = '<org-id>'
   and geo_fonte like 'nominatim%';   -- entrada marcada (geo_fonte='entrada') e pino manual NÃO se desfazem
```

Pino marcado à mão (`geo_fonte = 'manual'`, cargas anteriores à 0311) e **entrada marcada**
(`geo_fonte = 'entrada'`, migration 0311) são decisão do operador: a geocodificação nunca os
sobrescreve — nem no botão "Tentar de novo", nem no "geocodificar" em lote. A entrada também
mora em `public.endereco_entradas`, chaveada pelo endereço normalizado, então zerar o pino do
destino não apaga a memória do endereço: a próxima carga do mesmo endereço volta com o ponto
certo. Carga anterior à 0308 (sem destino) ainda usa o cache de `contacts` — para essas, o
`update` equivalente é em `public.contacts`.

**Endereço sem número.** 37% dos destinos de produção não têm número de casa (medido em
15/11/2026: 12 `S/N` + 6 vazio de 49). Para esses, nenhum geocodificador devolve a porta: o
Nominatim para na rua, no bairro ou no centro da cidade. Não é falha do extrato nem do app — é
o dado que não existe. A saída é marcar a entrada (roteirizador → "Marcar no mapa", com
referência textual) e confirmar no app do motorista ("é aqui"). A memória é chaveada pelo
endereço normalizado (sem acento, pontuação ou CEP); **cadastro sem rua não gera chave** — duas
entregas sem `logradouro` no mesmo bairro não podem dividir a entrada uma da outra. Conferir a
memória:

```sql
select endereco_normalizado, referencia, confirmacoes, marcado_em
  from public.endereco_entradas
 where organization_id = '<org-id>'
 order by confirmacoes asc, marcado_em desc;
```

## 4. Subir o OSRM próprio

Procedimento oficial (`osrm/osrm-backend`), perfil `car` para frota de rua:

```bash
PBF=https://download.geofabrik.de/south-america/brazil-latest.osm.pbf
curl -LO "$PBF"

docker run -t -v "$PWD:/data" osrm/osrm-backend osrm-extract -p /opt/car.lua /data/brazil-latest.osm.pbf
docker run -t -v "$PWD:/data" osrm/osrm-backend osrm-partition /data/brazil-latest.osrm
docker run -t -v "$PWD:/data" osrm/osrm-backend osrm-customize /data/brazil-latest.osrm

docker run -d --name osrm -p 5000:5000 \
  -v "$PWD:/data" osrm/osrm-backend \
  osrm-routed --algorithm mld /data/brazil-latest.osrm
```

Verificação:

```bash
curl -s 'http://127.0.0.1:5000/route/v1/driving/-50.39,-26.17;-50.40,-26.18?overview=false'
```

O JSON tem de vir com `"code":"Ok"`. `NoRoute` significa que o extrato não cobre o trecho (ou as
coordenadas estão fora da área importada).

### Atualizar os dados do OSRM

Repita extract → partition → customize com o extrato novo e reinicie o contêiner. O `osrm-routed`
não recarrega o grafo em quente. Anote a data do extrato no changelog: a matriz de uma rota
calculada guarda o resultado, não a versão dos dados — se a malha mudou, o número antigo continua
válido como histórico.

### Perfil de veículo

`car.lua` é o perfil padrão. Caminhão com restrição de altura/peso exige perfil próprio — é
trabalho separado, com dado de restrição que o OSM pode não ter. Não troque o perfil sem medir a
diferença nas rotas reais.

## 5. Apontar o produto para as instâncias próprias

No `.env` da instalação (ou exportando antes de rodar o `install.sh`/`update.sh`):

```env
GEOCODER_URL=http://<ip-ou-host-da-maquina-geografica>:8080/search
GEOCODER_MIN_INTERVALO_MS=0
OSRM_URL=http://<ip-ou-host-da-maquina-geografica>:5000
```

Depois, recrie o app (e o serviço `rota`, que também lê `OSRM_URL`):

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml --env-file .env up -d app rota
```

- A "máquina geográfica" precisa estar na mesma rede alcançável pelo host do app. Se estiver em
  outro host, publique as portas **só na rede privada** (VPN/rede interna) e nunca na internet.
- `GEOCODER_MIN_INTERVALO_MS=0` é seguro **apenas** porque a instância é sua. Em endpoint público,
  mantenha `1100`.

## 6. Voltar para a instância pública (rollback)

```env
GEOCODER_URL=https://nominatim.openstreetmap.org/search
GEOCODER_MIN_INTERVALO_MS=1100
OSRM_URL=https://router.project-osrm.org
```

Recrie `app` e `rota`. Nenhum dado é perdido: o cache em `contacts` e as versões de rota em
`shipment_route_versions` continuam no Postgres.

## 7. Sintomas e causa provável

| Sintoma | Causa provável | O que conferir |
|---|---|---|
| Geocodificação lenta em carga grande | `GEOCODER_MIN_INTERVALO_MS=1100` com instância própria | zerar o intervalo |
| Muitos `nao_encontrado` | extrato não cobre a região / endereço sem número | testar a mesma consulta por `curl` no Nominatim |
| `429` / bloqueio | uso da instância pública em massa | subir instância própria; o ritmo padrão é piso, não salva volume |
| Otimização responde 503 | `ROTA_SOLVER_URL`/`OSRM_URL` errados ou serviço fora | `docker compose ps`, `curl /healthz` do solver e `/route/v1/...` do OSRM |
| Rota em linha reta | OSRM fora do ar — o app cai no cálculo aproximado e **declara** `ruas=false` | logs do app + `curl` do OSRM |

## 8. Geocodificação automática e backfill (a frente 3.6+)

Desde a fila automática, pedido/destino com **endereço completo** (logradouro + cidade,
ou logradouro + CEP) não fica "sem coordenada" por falta de tentativa:

- ao montar/adicionar pedido à carga, o destino criado entra em `event_log`
  (`shipment.geocode_requested`);
- contato criado/editado com endereço entra como `contact.geocode_requested` (cache/prefill —
  nunca sobrescreve destino);
- o cron `api/v1/cron/geocode` (1×/min, lote pequeno) consome, com backoff de 2/4/8/16 min e
  teto de 5 tentativas de provedor. Pino `manual`/`entrada` não é tocado.

O backfill das bases já existentes tem **dry-run por padrão**, roda a ~1 endereço/s e é
**por destino primeiro** — o pino da entrega é o aceite; o contato é cache e vem depois:

```bash
# 1) ensaio dos DESTINOS: não escreve, não consulta o Nominatim; conta antes/depois
pnpm exec tsx --env-file=.env --env-file=.env.local \
  scripts/backfill-geocodificacao.ts --org <organization_id> --dry-run

# 2) geocodifica os destinos das cargas abertas
pnpm exec tsx --env-file=.env --env-file=.env.local \
  scripts/backfill-geocodificacao.ts --org <organization_id> --executar

# 3) prova de um destino (aceita prefixo do id): lat/lng, status, fonte, PASS/FAIL
pnpm exec tsx --env-file=.env --env-file=.env.local \
  scripts/backfill-geocodificacao.ts --org <organization_id> --provar 9ee370a7

# 4) contatos (3.938) só depois, como cache/prefill
pnpm exec tsx --env-file=.env --env-file=.env.local \
  scripts/backfill-geocodificacao.ts --org <organization_id> --alvo contatos --executar
```

Flags: `--alvo destinos|contatos|todos` (default `destinos`), `--limite <n>`, `--desde <uuid>`
(retoma o alvo pelo id), `--intervalo-ms <n>`, `--revisar` (contatos: refaz também
`nao_encontrado`/`ambiguo`), `--provar <id|prefixo>` e `--todas` (explícito, todas as orgs).

## 9. O que este runbook não cobre

- **Coordenada por destino**: implementada na migration 0308. O que este runbook não cobre é
  invalidar coordenada de destino em massa por mudança de malha — o comando acima é por
  organização e por fonte.
- **Atualização automática da malha viária** dentro do produto: não existe. É operação da máquina
  geográfica.
- **Perfil de caminhão** com restrições de altura/peso: não implementado.

### 8.1 CNEFE offline (pino de porta sem request)

O CNEFE (IBGE) cobre o número da casa de forma censitária. Ele **não** é chamado por
request: o índice é montado por UF numa janela e o backfill casa os destinos que ainda
não têm pino de porta. A chamada online continua sendo o Nominatim.

```bash
# 0) uma vez: leitor de parquet no Python da VPS
python3 -m pip install duckdb

# 1) monta o índice por UF a partir do parquet agregado (logradouro+número)
python3 scripts/cnefe-indexar.py \
  --parquet /dados/cnefe.parquet --saida /dados/cnefe --uf SC,PR
# saída: cnefe-sc.jsonl.gz, cnefe-pr.jsonl.gz e cnefe-municipios.json.gz

# 2) ensaio: NÃO grava nada; imprime só contagens por decisão/motivo/faixa de score
pnpm exec tsx --env-file=.env --env-file=.env.local \
  scripts/cnefe-destinos.ts --org <organization_id> --indice /dados/cnefe --dry-run

# 3) execução na janela: grava só score >= 0,80 (par exato de número)
pnpm exec tsx --env-file=.env --env-file=.env.local \
  scripts/cnefe-destinos.ts --org <organization_id> --indice /dados/cnefe --executar

# 4) prova de um destino (prefixo do id; imprime estado, sem endereço)
pnpm exec tsx --env-file=.env --env-file=.env.local \
  scripts/cnefe-destinos.ts --org <organization_id> --indice /dados/cnefe --provar 9ee370a7
```

Procedimento operacional completo (índice, backup, dry-run, prova, executar e re-dry-run):
[`docs/runbooks/cnefe.md`](cnefe.md).

A régua: município + número **exatos**; a rua é comparada por tokens (tipo de via e
conector não contam) e o CEP desempata. Score `>= 0,80` grava `geo_fonte = cnefe`; a faixa
`0,55–0,80` vai para `cnefe-revisar-<ts>.jsonl` e **não** escreve no banco; abaixo disso o
destino fica como estava. Pino manual e entrada marcada (`entrada_id`) nunca são tocados.
Duas ruas diferentes com o mesmo número e score próximo viram revisão, não sorteio.

O índice ocupa ~32 MB (SC) + ~56 MB (PR) em gzip para 4,6 milhões de pares; o script lê por
UF e guarda só os municípios/números dos destinos da rodada. Retomável: quem já está
`geo_fonte = cnefe` não é reprocessado, e `--desde <uuid>` continua pelo id. `--limite <n>`
corta a rodada; `--revisar-saida <arquivo>` escolhe o nome da fila.

**Estado legado:** `geo_fonte = nominatim:numero` com latitude/longitude nulas e
`geo_status = pendente` (ex.: `707aedc3`) **não é produzido pelo código atual** — o patch só
grava essa fonte com estado `ok` e coordenada. É dado inconsistente antigo; a limpeza é
manual (re-geocodificar ou limpar a fonte), com backup e dry-run, e não bloqueia a operação.

### Varredura diária do CNEFE (cron)

A janela resolve o passivo; o cron diário impede que ele volte. Ele roda o runner empacotado
(o `.mjs` de ~1,6 MB do caminho operacional do CNEFE) **dentro do container `app`**, com o
índice em `/dados/cnefe`; a VPS não precisa de node/tsx e nada é baixado no caminho do request.

```bash
# runner + índice já instalados em /dados/cnefe (o pacote traz o README e o SHA256SUMS)
# 1) ensaio do comando (não executa)
DRY_RUN=1 INSTALACAO_DIR=/var/www/crm CNEFE_DIR=/dados/cnefe \
  /var/www/crm/scripts/cnefe-varredura-diaria.sh

# 2) cron diário (root), com log
# /etc/cron.d/nexus-cnefe — CNEFE_ORG é obrigatório; para TODAS as orgs use
# CNEFE_TODAS=1 de forma consciente (o script não faz --todas por acidente).
15 3 * * * root INSTALACAO_DIR=/var/www/crm CNEFE_DIR=/dados/cnefe CNEFE_ORG=<uuid> \
  /var/www/crm/scripts/cnefe-varredura-diaria.sh >> /var/log/nexus-cnefe.log 2>&1
```

**Nesta instalação (VPS do dono) o script não mora no repositório.** Ele fica em
`/dados/cnefe/cnefe-varredura-diaria.sh`, ao lado do índice e do runner, e é **atualizado à
mão** a cada mudança dele — **não** vem no `update.sh`. Quem atualiza copia o arquivo novo,
confere o `sha256sum` e regenera o `SHA256SUMS` da pasta se o runner mudar. O host do cron
está em UTC: 03:20 em America/Sao_Paulo é **06:20 UTC** (o Brasil não tem mais horário de
verão). A linha instalada é esta:

```cron
# nexus:cnefe — varredura diária, 03:20 America/Sao_Paulo = 06:20 UTC (host em UTC)
20 6 * * * { echo "== $(date -Is) =="; INSTALACAO_DIR=/var/www/crm CNEFE_DIR=/dados/cnefe CNEFE_ORG=<uuid> /dados/cnefe/cnefe-varredura-diaria.sh; echo "rc=$?"; } >> /dados/cnefe/log/$(date +\%F).log 2>&1
```

Cada rodada grava `/dados/cnefe/log/AAAA-MM-DD.log` com o resumo (lidos, elegíveis, porta,
`sem_pino` por motivo, revisar, gravados, falhas) e o `rc`. **Fila de revisão vazia não cria
arquivo**: a ausência de `/dados/cnefe/revisar/<data>.jsonl` significa "nada em revisão",
não é falha nem rodada parada.

A varredura grava só `decisao = porta`; a faixa 0,55–0,80 vai para
`/dados/cnefe/revisar/<data>.jsonl` e não escreve. Sem índice, ela sai em silêncio (o
self-host sem a operação regional continua igual). Se `SHA256SUMS` existir, o checksum é
conferido antes de rodar. `CNEFE_ORG` é obrigatório; `CNEFE_TODAS=1` é o opt-in explícito
para todas as organizações. O compose do proxy segue a regra do kit: o script lê
`REVERSE_PROXY` do `.env` da instalação (default **caddy**) e só acrescenta
`docker-compose.traefik.yml` quando o valor for `traefik`; no modo caddy o arquivo do traefik
não é exigido. O script usa `docker compose run --rm --no-deps` (nunca recria nem para o
container do app), lock por `mkdir` (não compete com rodada anterior) e a falha dele não
derruba nada — o cron só registra o rc no log.
