# CNEFE — pino de porta offline (operação)

> Frente: CNEFE do IBGE como varredura offline para destinos que ainda não têm pino de porta
> (`lib/rotas/cnefe.ts`, `scripts/cnefe-*.ts|py`, PR #1123). Isto **não** é geocodificação por
> request: o índice é montado numa janela e o backfill roda contra ele.

## 0. Decisão de imagem (por que não roda dentro do app)

A imagem de produção é **standalone** (Next `output: standalone`): ela não leva `scripts/`,
`tsx` nem as dependências de desenvolvimento. Por isso o CNEFE **não** tem como rodar dentro do
container `app`, e criar um alvo Docker `ops` agora exigiria uma imagem publicada nova
(pipeline + packaging) para uma operação de janela rara.

Decisão desta frente: **executar a partir de um checkout do repositório** (na VPS ou numa
máquina de operação com acesso à rede do banco), com Node 22 + `pnpm`, ou num container
efêmero `node:22` com o checkout montado. Reavaliar imagem `ops` se a operação virar recorrente.

Nada aqui escreve em produção sozinho: `--executar` é explícito e o dry-run é o padrão.

## 1. Pré-requisitos

- Checkout do repositório no **mesmo release** da instalação (`git checkout vX.Y.Z`).
- Node ≥ 22 e `pnpm` 9 (ou container `node:22`).
- Python 3 com `duckdb` **apenas para montar o índice** (`python3 -m pip install duckdb`).
- Acesso à rede do banco/Supabase da instalação e o `.env` dela (nunca copie o service role
  para chat, ticket ou arquivo compartilhado).
- Índice por UF em `/dados/cnefe/` (ver §2).

## 2. Índice por UF

O índice é um JSONL gzip por UF, uma linha por par `município + logradouro + número`:

```
cnefe-sc.jsonl.gz   (~32 MB)
cnefe-pr.jsonl.gz   (~56 MB)
cnefe-municipios.json.gz
```

Duas formas de obter:

**A. Índice já montado (preferido na operação).** Copie os arquivos para `/dados/cnefe/` e
confira o tamanho; não precisa de Python.

**B. Montar a partir do parquet agregado.** O parquet `cnefe.parquet` (agregado por logradouro +
número, com centroide do setor) é um artefato do pipeline de dados — **não** está no
repositório. Com ele em mãos:

```bash
python3 -m pip install duckdb
pnpm cnefe:indexar -- \
  --parquet /dados/cnefe.parquet --saida /dados/cnefe --uf SC,PR
```

O indexador não fala com o banco e não grava pino: só monta o índice.

## 3. Back-end de execução

Com o checkout:

```bash
cd /opt/nexus-ops            # checkout do release
corepack enable
pnpm install --frozen-lockfile
```

O `.env` da instalação precisa estar no diretório do checkout **ou** ser passado por
`--env-file` (os scripts aceitam `--env-file-if-exists=.env` e `.env.local`).

Alternativa em container efêmero (quando a VPS não tem Node):

```bash
# na VPS, com o checkout e o índice no host
docker run --rm -it \
  --network "$(docker network ls --format '{{.Name}}' | grep -m1 supabase)" \
  --env-file /caminho/da/instalacao/.env \
  -v "$PWD":/app -v /dados/cnefe:/dados/cnefe -w /app \
  node:22-bookworm bash -lc \
  'corepack enable && pnpm install --frozen-lockfile && pnpm cnefe:destinos -- --org <org> --indice /dados/cnefe --dry-run'
```

Ajuste a rede para a do Supabase da instalação (`docker network ls`).

## 4. Sequência obrigatória (backup → dry-run → prova → executar → re-dry-run)

### 4.1 Backup da tabela

Antes de qualquer `--executar`, tire um dump **só de `shipment_destinations`** (é ela que o
backfill altera):

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml \
  exec -T db pg_dump -U postgres -d postgres -t public.shipment_destinations \
  > /dados/cnefe/backup-destinos-$(date +%Y%m%d-%H%M).sql
```

Adapte o serviço `db`/usuário/banco ao compose da instalação. Guarde o arquivo fora do
repositório.

### 4.2 Dry-run (não escreve)

```bash
pnpm cnefe:destinos -- --org <organization_id> --indice /dados/cnefe --dry-run
```

Saída: total, decisão (`porta` / `revisar` / `sem_pino`), motivos e faixas de score. Nenhuma
coordenada nem endereço de cliente é impresso.

### 4.3 Prova de um destino

```bash
pnpm cnefe:destinos -- --org <organization_id> --indice /dados/cnefe --provar 9ee370a7 --dry-run
```

Esperado para o caso de referência (`Rodovia SC-477, 892 — Industrial 2, Canoinhas/SC`):
`porta`, score `1.000`, candidato `RODOVIA SC-477 892`, `-26.1951904/-50.3686485`, desvio `6 m`.

### 4.4 Executar

```bash
pnpm cnefe:destinos -- --org <organization_id> --indice /dados/cnefe --executar
```

Grava **só** `decisao = porta`: `latitude`, `longitude`, `geo_status = ok`,
`geo_fonte = cnefe`, `geo_em`. A faixa 0,55–0,80 vai para
`cnefe-revisar-<timestamp>.jsonl` (sem escrita); abaixo de 0,55 fica sem pino. Pino manual,
entrada marcada e `nominatim:numero` são intocáveis — o UPDATE repete a guarda.

### 4.5 Re-dry-run e conferência

```bash
pnpm cnefe:destinos -- --org <organization_id> --indice /dados/cnefe --dry-run
```

O que virou `cnefe` não aparece mais como `porta` (idempotente); a fila de revisão continua
igual. Confira no banco:

```sql
select geo_fonte, count(*) from shipment_destinations
where organization_id = '<org>' group by 1 order by 2 desc;
```

### 4.6 Se algo der errado

Restaure **apenas** a tabela do backup de 4.1 (ela sobrescreve o estado do momento do dump):

```bash
psql "$SUPABASE_DB_URL" < /dados/cnefe/backup-destinos-<timestamp>.sql
```

Se o backup for mais antigo que outras escritas legítimas, prefira corrigir pelos ids da fila
de revisão/relatório em vez de restaurar a tabela inteira.

## 5. Retomada e escopo

- `--desde <uuid>` continua pelo id; quem já está `geo_fonte = cnefe` não é reprocessado.
- `--limite <n>` corta a rodada.
- `--uf SC,PR` escolhe as UFs do índice (o padrão é SC,PR).
- `--dry-run` é o padrão; `--executar` é a única forma de gravar.
- Nada de escrita em produção fora de `--executar`; nada de merge/deploy por causa deste
  runbook.

## 6. Limites conhecidos

- O índice cobre **SC e PR** por enquanto; outra UF exige montar o arquivo dela a partir do
  parquet e rodar com `--uf`.
- O CNEFE é censo: o centroide do setor tem desvio típico de 6 m e pode não ter o número
  exato de imóveis rurais/novos. Sem par exato, o destino fica sem pino — nunca é inventado.
- A operação não mede acurácia contra HERE em produção; a validação é o dry-run + amostra de
  prova + revisão humana da faixa 0,55–0,80.
