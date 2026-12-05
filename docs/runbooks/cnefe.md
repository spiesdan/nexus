# CNEFE — pino de porta offline (operação)

> Frente: CNEFE do IBGE como varredura offline para destinos que ainda não têm pino de porta
> (`lib/rotas/cnefe.ts`, `scripts/cnefe-*.ts|py`, PR #1123). Isto **não** é geocodificação por
> request: o índice é montado numa janela e o backfill roda contra ele.

## 0. Decisão de imagem (runner empacotado, sem node/tsx na VPS)

A imagem de produção é **standalone** (Next `output: standalone`): não leva `scripts/`, `tsx`
nem dependências de desenvolvimento. Mas ela roda em `node:22-alpine` e **tem o `node`**.

Decisão desta frente: **não criar uma imagem `ops`**. O runner é um único `.mjs` empacotado
(`pnpm cnefe:empacotar`, ~1,6 MB) que roda com o `node` **de dentro do container `app`**, via
`docker compose run`. A VPS não precisa de node, pnpm ou tsx; precisa apenas do arquivo do
runner e do índice em `/dados/cnefe/`. Reavaliar imagem `ops` se a operação virar recorrente.

Nada aqui escreve em produção sozinho: `--executar` é explícito e o dry-run é o padrão.

## 0.1 O que foi executado em 05/12/2026 (produção, org Bill Higiene)

- 33 destinos viraram `cnefe`; 0 foram para revisão; 59 ficaram sem pino pelos motivos
  esperados (sem par, endereço incompleto, sem número). O caso do dono (`9ee370a7`) fechou em
  `-26.1951904/-50.3686485`, desvio 6 m do CNEFE.
- A execução usou Node + pnpm a partir de um checkout do **tag** (o runner empacotado da §3 é o
  caminho daqui para frente), índice SC+PR em `/dados/cnefe`, backup da tabela inteira,
  dry-run, `--executar --provar` e re-dry-run.
- Naquele momento o script ainda **não escrevia `geo_precisao_m`**; as 33 precisões foram
  preenchidas manualmente (32×6,0 m e 1×8,5 m). O update agora grava o desvio do índice, e o
  teste de `patchCnefe` cobre a coluna.

## 1. Pré-requisitos

- O runner empacotado (`dist/cnefe-destinos.mjs`) e o índice (§2) — o processo em si roda no
  container `app`, sem instalar Node/tsx na VPS.
- Numa máquina de operação, Node ≥ 22 e `pnpm` 9 **só para empacotar o runner** (ou para montar
  o índice); não é requisito da VPS.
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
