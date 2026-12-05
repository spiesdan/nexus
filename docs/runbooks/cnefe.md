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

## 3. Runner na VPS (sem node/tsx no host)

A imagem publicada do app é `node:22-alpine` e já tem `node`. O runner do CNEFE é um
**único `.mjs` empacotado** (~1,6 MB) que roda dentro do container `app`, com o `.env` e a rede
da instalação — a VPS não precisa de node, pnpm nem tsx.

### 3.1 Empacotar (uma vez, numa máquina com pnpm e rede)

```bash
pnpm cnefe:empacotar           # gera dist/cnefe-destinos.mjs
ls -lh dist/cnefe-destinos.mjs # ~1,6 MB
```

O empacotamento usa `pnpm dlx esbuild` (baixa a ferramenta na hora); o runner final não baixa
nada. Copie o arquivo para a VPS em `/dados/cnefe/cnefe-destinos.mjs`.

### 3.2 Rodar dentro do container do app

```bash
cd /caminho/da/instalacao      # onde estão docker-compose.prod.yml/.traefik.yml e .env

docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml run --rm --no-deps \
  -v /dados/cnefe:/dados/cnefe \
  app node /dados/cnefe/cnefe-destinos.mjs \
  --org <organization_id> --indice /dados/cnefe --dry-run
```

O `run` usa o `env_file` e a rede do serviço `app`; o índice e a fila de revisão ficam no bind
mount `/dados/cnefe`. Se o diretório não for gravável pelo usuário do container, acrescente
`--user "$(id -u):$(id -g)"` (ou ajuste o dono do diretório).

### 3.3 Alternativa: checkout com Node/pnpm

Só para **montar o índice** ou empacotar o runner numa máquina de operação:

```bash
git checkout vX.Y.Z
corepack enable
pnpm install --frozen-lockfile
pnpm cnefe:empacotar
```

Não é necessário instalar Node na VPS para a janela.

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
