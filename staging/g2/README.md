# Staging sintético integrado do G2 (Nexus + BFF + exchange SSO + zona AGPL + jobs)

**NÃO É PRODUÇÃO.** Stack local de loopback/redes internas para a rodada G2 real,
somente com dados sintéticos (`SYNTH-*`/`G2_*`), domínios `.invalid` e segredos
locais gerados fora do git. Não toca `docker-compose.prod.yml` (v5.6.0), nem
`staging-g1/`, nem dados reais. Produção e tags/releases ficam intocados.

## Topologia

```
host loopback (127.0.0.1)
  :8088  ingress da zona AGPL (7 contêineres de nexus-expedicao-staging)   [base existente]
  :8089  g2-ingress (Caddy) -> app:3000 (Nexus/BFF) e application:8000 (API da zona)
         /api/internal/** -> 404 (exchange NÃO tem rota no ingress principal)
  :18081 g2-ingress (Caddy, loopback dedicado -b3-, G2_EXCHANGE_LOOPBACK_PORT) -> app:3000
         somente /api/internal/expedicao/sso/exchange; demais paths -> 404
         :8081 (só rede interna, não publicado) -> app:3000 /api/internal/expedicao/sso/exchange
  :54421 g2-kong (Supabase REST/Auth/Storage/Realtime local) -> só loopback
rede nexus-expedicao-staging_internal (172.31.237.0/24, internal:true, sem gateway)
  g2-db, g2-auth, g2-rest, g2-realtime, g2-storage, g2-kong
  g2-redis (Valkey), g2-srh (serverless-redis-http)
  app (Nexus standalone: app + BFF + exchange), worker, nexus-scheduler
  g2-zona-tls (proxy HTTPS de zona.g2.invalid -> application:8000)
  g2-ca-export (one-shot: copia o root CA local do Caddy para volume legível)
  + application/queue/scheduler/socket/database/cache da zona AGPL v0.1.3
rede nexus-expedicao-staging_edge (172.31.238.0/24, fechada por DOCKER-USER)
  g2-ingress, g2-kong, ingress da zona
rede g2-ssrf (198.41.0.0/24, internal:true, sem default route/egresso)
  app e g2-zona-tls (IP sintético 198.41.0.10, host zona.g2.invalid em /etc/hosts)
```

O `g2-zona-tls` existe só porque o cliente da zona no BFF exige origem HTTPS
pública (bloqueia RFC1918/loopback) e fixa o IP resolvido — **decisão CTO, opção A**:
sem exceção no código do BFF/Zona, o nome reservado `zona.g2.invalid` resolve
para `198.41.0.10` (`extra_hosts` do app), num IP de uma subnet pública dedicada
fora dos ranges bloqueados por `lib/expedicao-bff/origem.ts` (`198.41.0.0/24`,
mesma propriedade do exemplo `1.1.1.0/24`), dentro de uma rede `internal: true`
sem rota à internet (o `ip route` dos containers só tem as rotas link das duas
redes, sem default route; o gateway no IPAM do Docker não é rota). O Caddy escuta
443 com certificado da CA local (`tls internal`), confiada pelo app via
`NODE_EXTRA_CA_CERTS=/caddy-ca/root.crt` montado read-only (o one-shot
`g2-ca-export` copia o `root.crt` do volume `g2_caddy_tls`, que o Caddy grava 0600
root, para o volume `g2_ca` legível pelo usuário não-root do app; o app só sobe
depois dele com `service_completed_successfully`). A origem configurada é
`EXPEDICAO_ZONA_ORIGEM_PADRAO=https://zona.g2.invalid` (porta 443 padrão) e o
registro `expedicao_conexoes.origem_url` do seed P3 deve usar essa mesma origem.
Nenhuma porta nova é publicada (zona AGPL segue só em `127.0.0.1:8088`) e o
egresso continua sem rota; prova em `cto-origem-bff-zona.txt` na evidência.

A base de rede/containers é o compose da zona AGPL (`spiesdan/nexus-expedicao`,
`compose/staging/docker-compose.yml`, head `2eb649d9`/`v0.1.3`, digests
`api sha256:b27b58c4cd2d0fb37838cfcb4c443bfbc85e74e3bff06be76ad874bd996a634d`,
`socket sha256:8529267235fe92b4bfb2715b6cfd2a364d57b24ed0a6f70d6ba46f5bae10f20c`).
O projeto `nexus-staging-g2` entra nas redes externas `nexus-expedicao-staging_internal`
e `_edge`, com nomes de serviço distintos (`g2-*`, `app`, `worker`) para não
colidir com `application`, `queue`, `scheduler`, `socket`, `database`, `cache`.

## Subir do zero

Pré-requisitos: base da zona AGPL de pé em `127.0.0.1:8088` e `scripts/egress-lockdown.sh status`
com `RULE_PRESENT=yes` (a mesma regra cobre a rede `edge` dos dois projetos).

```bash
# 1) segredos sintéticos locais (.env.staging/.env.staging.app, gitignored, chmod 600)
node staging/g2/prepare-env.mjs

# 2) preencha as imagens do head congelado por digest em .env.staging:
#    G2_NEXUS_IMAGE=ghcr.io/spiesdan/nexus@sha256:...
#    G2_NEXUS_WORKER_IMAGE=ghcr.io/spiesdan/nexus-worker@sha256:...
#    G2_NEXUS_SCHEDULER_IMAGE=ghcr.io/spiesdan/nexus-scheduler@sha256:...

# 3) sobe o stack integrado (o `prepare-env` não imprime valores)
bash staging/g2/up.sh up

# 4) aplica o schema/migrations do Nexus no Supabase local (psql dentro do g2-db)
bash staging/g2/apply-baseline.sh
```

O banco do Supabase local tem porta **somente interna**; para rodar `psql` do host
use o Kong em `127.0.0.1:54421` ou um `docker compose exec`/`docker run` na rede
interna (nunca publique a porta 5432). O baseline deve ser aplicado como no CI de
`e2e` (extensões `vector`, `citext`, `pg_trgm` + `supabase/baseline.sql`) e o seed
sintético v1.5 é responsabilidade do Backend/Backend 2 (P3/P5/P6).

## URLs sintéticas de loopback

| variável | valor |
|---|---|
| `G2_URL_BFF` / `G2_URL_PUBLICO` | `http://127.0.0.1:8089` |
| `G2_URL_ZONA` | `http://127.0.0.1:8089` (ingress roteia `/v1/*` e `/int/v1/*` para `application:8000`; `/public/*` vai para `app:3000`, o app Next) |
| `G2_ORIGEM_BFF` | `http://127.0.0.1:8089` |
| Supabase local | `http://127.0.0.1:54421` (API/Auth/Storage/Realtime via Kong; interno `http://g2-kong:8000`) |
| zona AGPL source/legal | `http://127.0.0.1:8088` |
| exchange SSO (loopback dedicado, opção b3) | `http://127.0.0.1:18081/api/internal/expedicao/sso/exchange` (porta alta configurável via `G2_EXCHANGE_LOOPBACK_PORT`; único path atendido; demais paths 404; sem segredo = 401) |

`/api/internal/**` no ingress principal `:8089` responde **404**; o exchange SSO só
responde no loopback dedicado `127.0.0.1:${G2_EXCHANGE_LOOPBACK_PORT:-18081}`
(somente `/api/internal/expedicao/sso/exchange`), no listener interno
`g2-ingress:8081` (não publicado no host) ou diretamente `app:3000` na rede interna.

## Variáveis por componente

Lista completa só por nome em [`.env.example`](.env.example). Os valores são gerados
por `prepare-env.mjs` (segredos sintéticos) ou preenchidos por Backend/Backend 2
(P5/P6 `G2_*`). Nenhum valor vai para o git, log ou evidência.

## O que não entra aqui

- Sem WAHA/WhatsApp, sem provedor de IA, sem Sentry, sem `platform token` real, sem
  conta/segredo real, sem dados reais, sem domínio público; o app sobe com
  `WAHA_API_BASE_URL=http://g2-waha.invalid` e `NEXT_PUBLIC_SUPABASE_URL` interno.
- Sem alterar `compose/staging` da zona AGPL (dono: Backend 2), `staging-g1/` ou
  qualquer compose de produção; sem criar tag/deploy.
