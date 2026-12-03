# Runbook — Deploy em produção (VPS)

O caminho normal de deploy **não constrói nada na VPS**: o CI publica a imagem no
GHCR e a VPS só puxa. Construir localmente é exceção de emergência, e tem custo —
está documentado no fim.

---

## 1. O comando

```bash
cd /var/www/crm
docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml --env-file .env up -d app
```

### Os DOIS `-f` são obrigatórios. Sempre.

Esta é a pegadinha que já derrubou o site inteiro em produção (2026-08-05).

A VPS (Hostinger) vem com um **Traefik próprio** ocupando as portas 80/443.
`docker-compose.traefik.yml` é o ÚNICO lugar que:

- coloca no contêiner `app` as labels de roteamento
  (`traefik.http.routers.nexus.rule=Host(...)`);
- associa o contêiner à rede que o Traefik enxerga (`TRAEFIK_DOCKER_NETWORK`);
- desliga o `caddy` do compose base por profile (senão dois processos brigam
  pela mesma porta).

Rodar só com `-f docker-compose.prod.yml` recria o contêiner **sem labels
nenhuma**. O Traefik deixa de enxergá-lo e o domínio inteiro passa a responder
`404 page not found` — não é erro do Next, é o 404 genérico do Traefik. A app
está no ar, saudável, e inalcançável.

---

## 2. Verificação pós-deploy (não pule)

`healthy` no `docker ps` **não prova que o site está acessível** — o healthcheck
é um probe TCP interno e passa mesmo com o roteamento quebrado. Verifique as
duas coisas:

```bash
# 1) as labels do Traefik existem?
#    O nome do contêiner é <pasta-do-projeto>-app-1, então pergunte ao compose
#    em vez de chutar. Aqui um -f só basta: o `ps -q` resolve pelo nome do
#    projeto + serviço, não pelo conteúdo do arquivo (medido: com um -f ou com
#    os dois, devolve o MESMO contêiner). Quem precisa dos dois é o `up -d`.
docker inspect "$(docker compose -f docker-compose.prod.yml ps -q app)" \
  --format '{{.Config.Labels}}' | grep -o 'traefik.enable:[^ ]*'
# esperado: traefik.enable:true   (vazio = roteamento quebrado)

# 2) o domínio responde?
curl -s -o /dev/null -w "%{http_code}\n" https://<DOMAIN>/
# esperado: 307 (redireciona pro login)
# 404      = labels perdidas, refaça o deploy com os dois -f
```

---

## 3. Fluxo completo (do código à produção)

```
commit → push → PR → merge na main → CI publica imagem → VPS puxa
```

**Regras do fluxo, aprendidas em 01/12/2026:**

- **Mergeie o PR pequeno assim que ele fica verde.** Acumular para "mergear
  tudo junto" obriga o seguinte a rebasar e rodar CI de novo: uma hora perdida
  por rodada, e o deploy do dia escorrega.
- **PR empilhado é exceção, não padrão.** Se dois PRs tocam o mesmo arquivo, o
  segundo espera o primeiro e rebaseia uma vez — não tres vezes.
- **O gate do e2e pós-deploy não deve exigir service role de produção no
  GitHub.** Quem roda a suíte é a VPS, que já tem o `.env`; o repositório
  público não pode guardar a chave que ignora RLS. Enquanto o executor na VPS
  não existe, os secrets `E2E_*` são dívida declarada — e saem quando ele
  entrar.

1. **Commit + push** numa branch de feature. Trabalho que fica só no disco da
   VPS não existe: o CI não o vê, some se a VPS for reconstruída, e é invisível
   pra qualquer outra pessoa.
2. **PR e merge na `main`.** `publish-image.yml` dispara em push na `main` (ou
   tag `v*`) e publica **três** imagens — `nexus`, `nexus-worker` e
   `nexus-scheduler` — sempre na mesma versão. O build pesado roda nos
   runners do GitHub, nunca na VPS do usuário.
3. **Deploy na VPS.** Numa instalação real isto é `bash hostgator-setup-kit/update.sh`,
   não um `up -d` na mão: ele puxa a tag publicada, re-aplica o `baseline.sql`,
   faz backup antes e grava as três imagens no `.env`.

### Gate pós-deploy: `smoke-pos-deploy`, não `e2e-pos-deploy`

A prova de que a versão publicada está no ar é o workflow
[`smoke-pos-deploy.yml`](../../.github/workflows/smoke-pos-deploy.yml) —
**somente leitura e sem secret**: `/api/v1/health` com `version` igual à tag,
`/` em 307, `/login` em 200 e, quando informado, `/saude` do sidecar fiscal.

O `e2e-pos-deploy` exigia os cinco secrets `E2E_*` — incluindo a service role,
que ignora RLS — num repositório **público**, e semeava fixtures no banco de
**produção**. O custo de segurança era maior que o risco coberto. Ele continua
no repositório como dispatch manual, mas não é gate.

A suíte `critical` roda no `e2e.yml`, contra um Supabase efêmero que o próprio
CI sobe. O que não existe hoje é a jornada completa contra a instalação
publicada; isso volta com staging.

> **`latest` não é a última release.** Ele é publicado a partir da branch default, então
> segue o **topo da `main`** — código ainda não lançado. Quem quer a última release usa
> `stable`; quem opera um cliente usa o número da versão. Ver
> [`../doctrine/packaging.md`](../doctrine/packaging.md).

---

## 4. Exceção: imagem construída na VPS

Só quando é preciso validar algo em produção **antes** de a imagem oficial
existir (ex.: CI ainda rodando e um bug bloqueando o usuário).

```bash
APP_IMAGE=nexus-app:local docker compose \
  -f docker-compose.prod.yml -f docker-compose.build.yml --env-file .env build app

# O `-f docker-compose.traefik.yml` NÃO entra numa instalação servida pelo
# `caddy` do próprio compose. Ele declara a rede `traefik` como externa; numa
# VPS que não tem essa rede o `up` aborta com "network traefik declared as
# external, but could not be found" (medido em 24/10/2026). Quem está atrás de
# um Traefik externo passa os dois; quem usa o Caddy do compose passa só estes.
APP_IMAGE=nexus-app:local docker compose \
  -f docker-compose.prod.yml -f docker-compose.build.yml --env-file .env up -d app
```

O `docker-compose.build.yml` também cobre `worker` e `scheduler` — troque
`app` pelo serviço que você precisa construir. Eles têm `build:` no próprio
compose de produção (é o escape que faz a instalação sobreviver a um registry
fora do ar), mas é o override que traz o `pull_policy: never`; sem ele o
`up -d` volta a buscar a imagem publicada.

### Instalação que NÃO alcança o GHCR — use o script

Quando a instalação **não tem credencial do registry** (é o caso da VPS de
`crm.billhigiene.tech`), o caminho não é decorar os comandos acima: é

```bash
scripts/deploy-build-local.sh <sha-da-main>
```

Ele faz checkout do commit, etiqueta as seis imagens no `.env`, constrói com
`COMPOSE_PARALLEL_LIMIT=1`, sobe e **só termina com rc 0 se os seis serviços
fecharem `healthy`**. O que ele carrega e que os comandos à mão não carregam:

- **piso de memória** antes do build — aborta no começo, não no meio;
- **rollback do `.env`** se qualquer passo falhar (as tags são gravadas antes do
  build, então um build quebrado deixaria o `.env` apontando para imagem
  inexistente e o próximo `up -d` falharia);
- **recusa em rodar com alteração não commitada** (`NEXUS_FORCE=1` descarta) —
  `git checkout -f` apaga hotfix de plantão sem perguntar;
- **`docker-compose.traefik.yml` fora do `up`** por padrão; quem tem Traefik
  externo passa `NEXUS_TRAEFIK=1`.

Antes de 2026-10-24 este script vivia só em `/root`, fora do git — o mesmo
problema que ele corrige: conhecimento que some quando a máquina é
reconstruída.

**Isto é dívida, não um caminho paralelo.** A imagem existe só no disco daquela
VPS: não está no registry, não está no git, e qualquer `docker compose up -d`
sem `APP_PULL_POLICY=never` a substitui pela do GHCR — silenciosamente, sem erro
nenhum, revertendo o que você acabou de subir.

Requisitos: >= 4 GB de RAM **ou** swap (medido: ~4min num VPS de 3.8 GB com 4 GB
de swap) — e isto é o requisito **deste caminho de exceção**, não da operação
normal.

A régua de operação é outra, e não mudou. Ela tem três parcelas, e **duas
são medidas e uma é herdada** — a distinção importa porque a herdada é a que
costuma ser citada como se fosse nossa:

| parcela | estado | como conferir |
|---|---|---|
| 7 contêineres | **medido** | `docker compose -f docker-compose.prod.yml config --services \| wc -l` |
| `mem_limit` somando 2560m (app 768 + worker 512 + waha 1280) | **medido** | `grep -n 'mem_limit' docker-compose.prod.yml` |
| ~150 MB por número de WhatsApp | **herdado do upstream WAHA**, nunca medido neste projeto | `docker stats --no-stream` na sua VPS |

O terceiro número vem de `docs/research/reference-synthesis.md` (síntese do curso
WAHA, 2026-05), não de uma medição nossa — e circula em sete documentos que se
citam entre si. Uma medição pontual na produção do projeto (2026-08-14, **uma**
sessão pareada, VPS compartilhada com outras stacks) deu **304,5 MiB no contêiner
`waha` inteiro**, contra o `mem_limit` de 1280 MiB. Um ponto não decompõe baseline
e sessão: para isso seriam necessários dois números pareados, e não é ensaio que
se faça numa instalação viva.

> **Construir com a stack no ar derruba a stack — medido, não temido.** Em
> 24/10/2026, numa VPS de 8 GB com os contêineres do CRM e o Supabase rodando,
> o build das seis imagens levou a máquina ao OOM: **11 processos mortos pelo
> kernel**, entre eles `supabase_realtime` (**17 restarts**) e
> `supabase_analytics`. O sintoma que ninguém vê olhando o `docker ps`: o Inbox
> para de receber evento em tempo real enquanto o build roda.
>
> Duas medidas resolvem, e quem constrói na VPS deve carregar as duas:
> `COMPOSE_PARALLEL_LIMIT=1` (um serviço por vez — em paralelo, dois
> `next build`/`tsc` pedem ~2–3 GB cada) e **swap**: 4 GB de swapfile com
> `vm.swappiness=10` deram a folga que faltava. Sem swap e sem serializar,
> construir com a instalação atendendo gente é decisão consciente — faça
> backup, avise quem opera e prefira janela de manutenção. O caminho normal
> (imagem publicada pelo CI) não tem esse risco: o build não roda aqui.

**Nada disso mexe no tier recomendado.** A régua que sustenta os 4 GB é a soma da
stack em operação, não o WAHA isolado — e a folga existe justamente porque a
parcela por sessão não é conhecida com precisão.

Ao terminar, feche o ciclo — merge na `main` e volte a VPS pra imagem oficial.

## O que o `scripts/deploy.sh` faz com o schema

O deploy aplica o **`supabase/baseline.sql`** antes de subir os contêineres —
o mesmo arquivo (idempotente) que o `install.sh` e o `update.sh` usam, pela
conexão de schema (`SUPABASE_DB_ADMIN_URL`, com `SUPABASE_DB_URL` como piso).
Não é `supabase db push`: a cadeia de migrations não reproduz o schema
(ver `docs/auditoria/12-migrations-e-rls.md`), e aplicá-la marcaria migrations
como aplicadas num banco parcial.

Depois de aplicar, o script **verifica** objetos que o app usa na primeira tela
(`organizations`, `messages`, `conversations`, `contacts`, `commercial_orders`,
`financial_receivables`, `llm_calls`). Se faltar algum, ou se o `psql` responder
um erro que não seja o ruído esperado de re-aplicação (`already exists`…), o
deploy **para antes do `up -d`** — imagem nova não sobe contra banco sem schema.

Consequência prática para quem opera: o deploy pode ser repetido sem medo (o
baseline é idempotente), e ele falha alto e cedo quando a conexão do `.env` não
é o dono do banco. O gate é `tests/shell/deploy-aplica-schema.test.sh`
(roda no `pnpm test:shell`).

---

## Rotação de segredos e links públicos

Trocar `INTERNAL_SECRET` invalida **todos** os links `/o/<12>` e os links v1 do orçamento (sem pepper explícito, o pepper curto é derivado dele); trocar `ORCAMENTO_CODE_PEPPER` invalida os mesmos links. Não há chave dupla nesta versão — se os links não podem morrer na rotação, reemita antes.
