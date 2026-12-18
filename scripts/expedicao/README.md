# Checagem Google Maps das cargas — `checagem-google-cargas.py`

Script operacional da regra do dono (16/12/2026): **toda carga** passa pela
checagem do local de entrega no Google Maps web por **nome da empresa +
endereço**, sem API, antes da entrega. Generaliza a checagem feita na carga 087
(`Shared/nexus-carga-087/checagem-google-carga087.py`) para qualquer
organização e qualquer carga.

Ele é **modo relatório**: não grava em produção. A aplicação de correção de
pino continua sendo operação explícita do DevOps, com backup fresco,
transação única, auditoria e prova antes/depois.

## Uso

```bash
python3 scripts/expedicao/checagem-google-cargas.py \
  --org <ORG_UUID> \
  --carga <CARGA_UUID> \
  --saida /Users/bill/OpenBot/Shared/nexus-expedicao/check-google \
  --env-file ~/.config/nexus/expedicao.env
```

- `--carga` é repetível e aceita lista separada por vírgula; `--cargas-arquivo`
  lê UUIDs um por linha (ou separados por vírgula; `#` comenta).
- `--saida` é a raiz; cada carga ganha `<saida>/<carga_id>/`.
- `--tolerancia-m` (default `100`): distância máxima entre o pino atual e o
  ponto achado no Google para considerar `confirmado`.
- `--tentativas` (default `2`), `--intervalo-s` (default `0.45`) e
  `--timeout-s` (default `25`): retry/pausa da consulta pública.
- `--refazer` reprocessa todos os destinos; sem ele o script é retomável
  (pula `confirmado`, `divergente` e `sem_ficha_google`, refaz `erro`/faltantes).

### De onde vêm os destinos

1. **Banco (padrão, somente leitura):** consulta `public.shipments` +
   `shipment_orders` + `shipment_destinations` + `contacts` filtrando
   `organization_id` da `--org` e as cargas pedidas, via `ssh` + `docker exec
   ... psql` com `PGOPTIONS='-c default_transaction_read_only=on'`. Nenhuma
   escrita é executada. A configuração de conexão vem de variáveis de ambiente
   ou de `--env-file` (formato `CHAVE=VALOR`); **nada disso é impresso** e só
   chaves conhecidas são lidas:

   | Chave | Default | Uso |
   |---|---|---|
   | `EXPEDICAO_SSH_HOST` | `vps` | host/alias SSH |
   | `EXPEDICAO_SSH_PORT` | `22` | porta SSH |
   | `EXPEDICAO_SSH_KEY` | vazio | caminho de chave, se precisar |
   | `EXPEDICAO_DB_CONTAINER` | `supabase_db_selfhost` | container do Postgres |
   | `EXPEDICAO_PSQL_USER` | `postgres` | usuário do psql |
   | `EXPEDICAO_PSQL_DB` | `postgres` | banco do psql |

   Variáveis de ambiente têm precedência sobre o arquivo. Chaves desconhecidas
   no arquivo (inclusive segredos de outros sistemas) são ignoradas e nunca
   logadas. Host/porta/container/usuário/banco são validados por regex antes do
   comando; UUIDs de `--org`/`--carga` são validados antes de entrar no SQL.

2. **Offline/retorno — `--entrada-arquivo`:** JSON (lista, objeto com `destinos`
   ou `rows`, ou uma linha JSON) ou JSONL com os destinos já exportados, cada
   linha com `organization_id` e `carga_id`/`shipment_id`; o script ainda filtra
   pela `--org` e pelas `--carga`. Útil para retomar com backup, testar sem SSH
   e rodar fixtures.

## Como o Google é consultado

- URL pública do embed do Google Maps web:
  `https://maps.google.com/maps?q=<consulta>&output=embed&hl=pt-BR&z=15`
  (sem chave/API, mesmo caminho da checagem da 087). O HTML bruto fica na
  evidência de cada consulta; o parser extrai `ftid`, descrição, latitude,
  longitude e `cid`.
- Por destino o script faz consultas de **nome da empresa + cidade/UF**,
  **endereço + Brasil**, rua curta + cidade e nome curto (quando o nome tem mais
  de 3 palavras).
- **Nunca usa nome de cliente/POI como endereço:** as consultas de endereço são
  montadas só de `endereco`, `numero`, `complemento`, `bairro`, `cidade`, `uf` e
  `cep` do destino. Um lugar do Google só é candidato se casar com o **nome da
  empresa** por tokens distintivos (remove acentos, maiúsculas, formas legais e
  genéricos como `LTDA`, `ME`, `AUTO`, `POSTO`, `COMERCIO`; exige ao menos 50%
  dos tokens, ou 2+ em nomes curtos). Um resultado que só repete o nome do
  cliente ou um POI genérico não confirma nada.

## Resultado e critério de exceção

Por destino (linha do JSON e do TSV): `carga_id`, `shipment_order_id`,
`destination_id`, `seq`, `empresa`, `endereco`, `consulta_executada`,
`resultado`, `nome_local_achado`, `local_achado`, `lat_google`, `lng_google`,
`distancia_m`, `data_hora`, `evidencia_path`, `evidencia_sha256`, `motivo`.

| `resultado` | Critério |
|---|---|
| `confirmado` | Lugar do Google com nome da empresa, mesma cidade, endereço compatível (tokens de logradouro/bairro) e distância até o pino atual ≤ `--tolerancia-m`. |
| `divergente` | Empresa localizada no Google, mas cidade diferente, endereço do Google sem os tokens do endereço do destino, distância acima da tolerância ou pino atual ausente/inválido. Exige decisão humana; não mover pino sem endereço confirmado. |
| `sem_ficha_google` | Consultas ao Google responderam, mas nenhum lugar casou com o nome da empresa. Exceção permitida só com fallback explícito (CNEFE exato, OSM rua, cidade, KM) documentado por QA; POI/cliente não vale como ficha. |
| `erro` | Destino sem identificador/empresa/endereço, contato anonimizado (LGPD), falha de browser após as tentativas ou consulta parcial falha. Bloqueia o gate e é refeito na próxima execução. |

A `consulta_executada` lista todas as consultas feitas separadas por ` | `;
detalhes de cada consulta (itens, erro, URL e caminho/hash do HTML) ficam na
evidência JSON do destino.

## Saída e evidências

```
<saida>/<carga_id>/
  relatorio.json        # {organization_id, carga_id, gerado_em, tolerancia_m, fonte, destinos:[...]}
  relatorio.tsv         # uma linha por destino, colunas acima (UTF-8, tab)
  evidencias/
    seq<NN>-<shipment_order_id>.json   # evidência consolidada do destino
    seq<NN>-<shipment_order_id>-q<K>.html  # HTML bruto de cada consulta
```

Cada linha do relatório traz `evidencia_path` (relativo à pasta da carga) e
`evidencia_sha256` (SHA-256 do JSON de evidência). O JSON de evidência lista os
hashes dos HTMLs. O relatório JSON é reescrito atomicamente como checkpoint
após cada destino; interrupção retoma do próximo sem duplicar linhas nem
reconsultar destinos já concluídos. Arquivos de evidência concluídos são
preservados na retomada; `erro`/faltantes são refeitos.

## Testes (offline, sem rede)

```bash
python3 -m unittest discover -s scripts/expedicao/tests -p 'test_*.py' -v
pnpm exec vitest run tests/unit/checagem-google-cargas.test.ts
```

As fixtures em `scripts/expedicao/fixtures/` cobrem HTML do Google (com escape
Unicode), resultado vazio, POI/nome de cliente, além de parsing/normalização de
endereço, critério de exceção, retry, erro, filtro de tenant/carga, SQL
read-only, configuração segura sem vazamento, idempotência e retomada. O teste
Vitest roda a suíte Python dentro do `pnpm test:unit` para o verify cobrir o
script.

## Runner de navegador (Playwright)

Para a checagem operacional no Google Maps **via navegador** (a mesma técnica da
carga 88, sem API/chave) há o runner separado:

```bash
python3 scripts/expedicao/checagem-google-cargas-browser.py \
  --entrada-arquivo destinos.jsonl \
  --saida /Users/bill/OpenBot/Shared/nexus-expedicao/check-google
```

- **Entrada:** `--entrada-arquivo` JSON/JSONL/CSV. Aceita o formato real do
  levantamento da Fase 1
  (`{cargas:[{carga_id,carga_numero,destinos:[...]}]}`, herdando
  `carga_id`/`carga_numero` do pai), além de lista, `{destinos:[...]}`,
  `{rows:[...]}` e JSONL. O CSV aceita cabeçalho ou o layout sem cabeçalho do
  `levantamento.csv` (25 colunas). Campos: `carga_id`, `carga_numero`,
  `shipment_order_id`, `destination_id` (ou `destino_id`), `seq`,
  `pedido_numero` (preservado como veio na entrada; nunca usa `seq`),
  `empresa` (ou `nome`/`fantasia`/`nome_fantasia`), `cnpj`, `endereco` (ou
  `rua`/`logradouro`), `numero`, `bairro`, `cidade`, `uf`, `cep`; opcional
  `lat`/`lng` (ou `latitude`/`longitude`/`pino_lat`/`pino_lng`) do pino atual.
  Campos extras do levantamento (`fantasia`, `geo_status`, `geo_fonte`,
  `order_id`, `complemento` etc.) são preservados em `campos_origem` na
  evidência. Cada arquivo de destino é identificado por
  `shipment_order_id|destination_id` (não conflaciona pedidos no mesmo
  destino).
- **Consultas:** empresa **e fantasia** (quando distintas) + cidade/UF e
  endereço/rua + número + CEP no Google Maps web
  (`www.google.com/maps/search`, Chromium headless via Playwright, sem API e
  sem chave). Se a busca redireciona direto para `/maps/place/`, a própria
  página vira candidata/ficha a partir do HTML/título/URL final; abre a ficha do
  candidato que casa com razão social ou fantasia (sem aceitar POI genérico só
  por palavra de categoria, como "Lavação") e extrai nome real (ignorando
  título genérico "Google Maps"), endereço completo (inclusive com apóstrofo),
  coordenadas e URL final.
- **Saída por carga:** `<saida>/<carga_id>/relatorio.json`, `relatorio.tsv`,
  `evidencias/` (HTML bruto e PNG de cada consulta e da ficha, com data/hora e
  SHA-256 por arquivo, mais o JSON consolidado do destino) e `SHA256SUMS`.
  `SHA256SUMS` cobre todos os arquivos da pasta (relatórios, evidências e
  quaisquer artefatos auxiliares, exceto o próprio manifesto).
- **Rodadas isoladas:** `--rodada raw` (ou `final`) grava em
  `<saida>/<carga_id>/<rodada>/` com relatório/evidências/manifesto próprios,
  sem misturar rodadas. `--refazer` reprocessa todos os destinos.
- **Classificação:** `confirmado | divergente | sem_ficha_google | erro`, sem
  inventar pista; com pino atual informado compara distância com
  `--tolerancia-m` (default **1 m**, alinhado à régua QA; divergências de
  cidade/endereço também registram `distancia_m`). `erro` é refeito na próxima
  execução.
- **Somente leitura:** não escreve no banco nem em serviços; não usa `API key`.
  O runner não aplica correções de pino (isso continua com o DevOps, backup
  fresco, transação única e auditoria). Requer Playwright + Chromium no
  ambiente onde roda.

## Limites conhecidos

- Usa o endpoint público do embed (HTML), não uma API; mudanças de marcação do
  Google ou bloqueio/rate-limit podem gerar `erro` — o retry e a evidência
  existem para diagnosticar, não para contornar bloqueio.
- A evidência é HTML + JSON (não gera screenshot).
- O script não aplica correções nem grava em `api_audit_log`; a aplicação é do
  DevOps, com backup fresco, transação única, auditoria e prova antes/depois.
- O runner de navegador (`checagem-google-cargas-browser.py`) usa Playwright e
  gera PNG + HTML; o `checagem-google-cargas.py` acima continua sendo o caminho
  HTTP/embed sem navegador.
