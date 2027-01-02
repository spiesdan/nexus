# Runbook — zona Expedição em produção (kit do Nexus)

Integração opcional entre o Nexus (VPS `crm.billhigiene.tech`) e a stack
produção da zona Expedição (`spiesdan/nexus-expedicao`, projeto compose
`nexus-expedicao`). Plano de referência: `gates/plano-deploy-zona-producao-20270101.md`
(rev. 5, §5, §8.2, §8.3).

## O que o kit entrega

| Arquivo | Papel |
| --- | --- |
| `docker-compose.expedicao.yml` | Overlay opcional de `app`, `worker` e `scheduler`: rede externa `nexus-expedicao_expedicao-bff` (bridge interna 198.41.0.0/24, sem rota à internet), volume externo `nexus-expedicao_expedicao_ca:/caddy-ca:ro`, `NODE_EXTRA_CA_CERTS=/caddy-ca/root.crt`, `extra_hosts: "zona.expedicao.invalid:198.41.0.10"`. |
| `docker-compose.expedicao-caddy.yml` | Override opcional do `caddy`: rede externa `nexus-expedicao_expedicao-public-edge` (interna, criada pela zona; o Caddy mantém `internal` para ACME/egresso) e bind `./caddy-sites/expedicao.caddyfile:/etc/caddy/sites/expedicao.caddyfile:ro`. |
| `caddy-sites/expedicao.caddyfile` | Bloco do site público `expedicao.billhigiene.tech { reverse_proxy ingress:8080 }` (TLS automático). Importado pelo `import /etc/caddy/sites/*.caddyfile` do `Caddyfile` base; **nenhum domínio da Bill mora no Caddyfile genérico**. |
| `hostgator-setup-kit/_common.sh` | `dc`/`dc_files` incluem os overlays automaticamente **quando** o arquivo existe **e** o recurso externo correspondente existe no Docker (rede/volume criados pela stack da zona). |

O `.env` do Nexus **não ganha chave nova**: `EXPEDICAO_*` e `LGPD_*` já existem
em `.env.example`/`lib/env.ts` e o deploy do release já as aplicou (DevOps). O
`ingress` da zona continua publicado só em `127.0.0.1:${INGRESS_PORT:-18088}`
no host; o Caddy fala com ele pela rede interna `expedicao-public-edge`.

### Condição de ativação (importante)

Os arquivos ficam no repositório para todas as instalações, mas o kit só passa
`-f docker-compose.expedicao...` para o `docker compose` quando:

- `docker network inspect nexus-expedicao_expedicao-bff` **e**
  `docker volume inspect nexus-expedicao_expedicao_ca` funcionam (overlay do app/worker/scheduler);
- `docker network inspect nexus-expedicao_expedicao-public-edge` funciona e
  `caddy-sites/expedicao.caddyfile` existe (override do Caddy).

Sem a stack da zona instalada, nada muda em nenhum self-host (o `up` continua
com `-f docker-compose.prod.yml` apenas). Por isso **instale a stack da zona
primeiro** (ela cria as redes/volume) e só então rode o update do Nexus.

## Instalar / ativar

Pré-requisitos (uma vez, pela ordem): release do Nexus aplicado na VPS; stack
da zona de produção no ar (redes `nexus-expedicao_expedicao-bff`,
`nexus-expedicao_expedicao-public-edge` e volume `nexus-expedicao_expedicao_ca`
criados); `scripts/egress-lockdown.sh apply` da zona aplicado; `.env` do Nexus
já com `EXPEDICAO_*`/`LGPD_*`; DNS `A` de `expedicao.billhigiene.tech` →
`200.141.17.185` (DNS-only, sem proxy) criado pelo dono.

```bash
cd /var/www/crm
# atualiza o checkout/repo do Nexus para a versão que tem o kit (update.sh faz
# checkout, pull, up e recria o Caddy; os overlays entram sozinhos)
bash hostgator-setup-kit/update.sh
```

Conferir logo depois:

```bash
# 1) caddy com o site montado e na rede public-edge (o site NÃO pode sumir no próximo update)
docker inspect crm-caddy-1 --format '{{range .Mounts}}{{println .Destination}}{{end}}' | grep /etc/caddy/sites/expedicao.caddyfile
docker inspect crm-caddy-1 --format '{{range $k,$v := .NetworkSettings.Networks}}{{println $k}}{{end}}' | grep expedicao-public-edge

# 2) app/worker/scheduler integrados à zona (CA + hostname + rede)
docker inspect crm-app-1 --format '{{range .Mounts}}{{println .Destination}}{{end}}' | grep /caddy-ca
docker exec crm-app-1 printenv NODE_EXTRA_CA_CERTS        # /caddy-ca/root.crt
docker exec crm-app-1 getent hosts zona.expedicao.invalid # 198.41.0.10

# 3) site local (loopback da zona) e caddy → ingress
curl -fsS http://127.0.0.1:18088/source.json | head -c 200; echo
docker exec crm-caddy-1 wget -qO- http://ingress:8080/source.json | head -c 200; echo

# 4) público (após o DNS do dono propagar)
curl -fsS https://expedicao.billhigiene.tech/source.json | head -c 200; echo
curl -s -o /dev/null -w '%{http_code}\n' https://expedicao.billhigiene.tech/v1/version   # 404
```

O Caddyfile base (`Caddyfile`) não é editado em produção nem neste kit; o site
é sempre o arquivo de `caddy-sites/` montado pelo override.

## Atualizar

```bash
cd /var/www/crm
bash hostgator-setup-kit/update.sh            # ou --to <tag> / --force
```

Enquanto as redes/volume da zona existirem, o `update.sh` (via `dc`) inclui os
dois overlays em `pull`, `up -d` e na recriação do `caddy`
(`up -d --force-recreate --no-deps caddy`), então a atualização **não perde** o
site público nem a integração TLS/extra_hosts. O primeiro update para a versão
que trouxe o kit re-executa o `update.sh` novo antes do `up` (hash do kit mudou).

Para rodar um comando manual equivalente, sempre com os `-f`:

```bash
docker compose -f docker-compose.prod.yml \
  -f docker-compose.expedicao.yml \
  -f docker-compose.expedicao-caddy.yml \
  --env-file .env up -d
```

Sem os overlays, um `up -d` manual recria app/worker/scheduler sem
CA/extra_hosts/rede e o Caddy sem o site.

## Backup

O `hostgator-setup-kit/backup.sh` do Nexus cobre só Nexus/Supabase. A zona tem
backup próprio (plano §6.1):

- **Banco** (mysqldump com `--single-transaction --routines --triggers --no-tablespaces`,
  gzip -9, em diretório root `700`, arquivo `600`):

  ```bash
  docker compose -f compose/production/docker-compose.yml exec -T database \
    sh -c 'exec mysqldump -uexpedicao -p"$MYSQL_PASSWORD" --single-transaction --routines --triggers --no-tablespaces expedicao' \
    | gzip -9 > /var/backups/nexus-expedicao/expedicao-db-<TS>.sql.gz
  ```

- **Storage privado**: tar do volume `nexus-expedicao_expedicao_storage` +
  `sha256sum` do dump e do tar no manifesto.
- **Config**: cópia do `.env` da zona e do `.env` do Nexus em diretório root
  `700`, fora do repo/Shared; nunca em log/PR/evidência.
- **Rotina**: cron diário (ex.: 04:30, fora do backup Nexus 06:00), retenção de
  30 dias; backup extra **antes de cada `migrate --force`**.
- **MySQL/triggers**: antes de migrar, conferir
  `SELECT @@GLOBAL.log_bin, @@GLOBAL.log_bin_trust_function_creators`
  (`log_bin=0` via `--skip-log-bin` e/ou trust=1); depois,
  `SHOW TRIGGERS FROM expedicao LIKE 'expedicao_p4204_auditoria_no_%'` → 2
  triggers. Restore de dump com `--triggers` usa o mesmo servidor configurado.

## Rollback

- **Flag/módulo**: `PUT /api/v1/expedicao-bff/flags/<flag>` `{"habilitada":false}`
  → 404 `modulo_desativado`; dados preservados.
- **Zona (imagem/migração)**: voltar digest no `.env` da zona + `pull`/`up -d`;
  se migração corromper, restore do dump + storage pré-migração (§6.1).
- **Exposição pública (site no Caddy)**: recriar o Caddy **sem** o override do
  site, mantendo o base e o alias do CRM (o ingress continua só em loopback):

  ```bash
  cd /var/www/crm
  docker compose -f docker-compose.prod.yml --env-file .env up -d --force-recreate --no-deps caddy
  ```

  Para que o próximo `update.sh` não reative o site, desligue a stack da zona
  (o `down` remove a rede `nexus-expedicao_expedicao-public-edge`; sem ela o
  kit deixa de incluir o override do Caddy) ou remova `caddy-sites/expedicao.caddyfile`
  só se for decisão explícita de release. Não editar o `Caddyfile` base à mão.
- **Integração Nexus (app/worker/scheduler)**: `update.sh --to <tag anterior> --force`
  (ou reverter o PR do kit) e canário de produção `--expected <tag anterior>`;
  `.env` restaurado do backup root 700. Sem a rede/volume da zona o kit volta
  sozinho ao compose base.
- **`expedicao_conexoes`**: `ativa=false` e/ou `EXPEDICAO_ZONA_ORIGEM_PADRAO`
  vazio → BFF fail-closed 503.

## Recuperar o site se um update rodou sem overlay

Sintoma: `https://expedicao.billhigiene.tech` responde 404/502/erro de TLS ou o
Caddy não tem o mount `/etc/caddy/sites/expedicao.caddyfile` / a rede
`expedicao-public-edge`.

1. Conferir as pré-condições: `docker network inspect nexus-expedicao_expedicao-public-edge`
   e `docker volume inspect nexus-expedicao_expedicao_ca` devem existir; a
   stack da zona precisa estar no ar (`docker ps` com `ingress`).
2. Conferir se o kit da VPS é o desta versão (`grep -n expedicao_overlays
   /var/www/crm/hostgator-setup-kit/_common.sh`) e se `caddy-sites/expedicao.caddyfile`
   está no checkout.
3. Recarregar o Caddy com os overlays (ou rodar o `update.sh` novo):

   ```bash
   cd /var/www/crm
   docker compose -f docker-compose.prod.yml -f docker-compose.expedicao-caddy.yml \
     --env-file .env up -d --force-recreate --no-deps caddy
   ```

4. Validar de novo: `docker inspect crm-caddy-1` mostra o mount e a rede;
   `docker exec crm-caddy-1 wget -qO- http://ingress:8080/source.json` → 200;
   `curl -fsS https://expedicao.billhigiene.tech/source.json` → 200 (JSON com
   `version`/`commit` do release-map).
5. Se o `update.sh` antigo (sem a detecção) tiver rodado, atualize o kit para a
   versão com `_common.sh` novo; o re-exec do `update.sh` garante o uso dos
   overlays nas próximas atualizações.

## Segurança e egress

- `scripts/egress-lockdown.sh apply` (repo da zona) **antes** do `up`; reaplicar
  após reboot de Docker/host (`status` → `RULE_PRESENT=yes`).
- O `ingress` não tem rota de saída para a internet; o tráfego Caddy↔ingress é
  intra-bridge na `expedicao-public-edge` (interna, sem gateway).
- Nenhum segredo novo no `.env` do Nexus; não logar valores de `.env`/credenciais.
