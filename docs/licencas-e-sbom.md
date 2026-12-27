# Licenças, SBOM e secret scan (LIC-02 / LIC-04)

> Documento curto da doutrina de conformidade do repositório **MIT** (`spiesdan/nexus`).
> A zona AGPL vive em `spiesdan/nexus-expedicao`, outro repositório e outro CI.

## 1. SBOM e avisos de terceiros (LIC-02)

O repositório versiona dois artefatos gerados, na raiz:

| Arquivo | Conteúdo |
|---|---|
| `SBOM.cdx.json` | CycloneDX 1.5 com as dependências de **produção** resolvidas no `pnpm-lock.yaml` (`dependencies` + `optionalDependencies`, incluindo opcionais de todas as plataformas), `purl`, hash `SHA-512` (do `integrity`) e licença declarada. |
| `THIRD_PARTY_NOTICES.md` | Tabela `nome@versão → licença declarada` com os mesmos pacotes, para leitura humana. |

O gerador é `scripts/ci/gerar-sbom-notices.mjs`. Ele lê **só** `pnpm-lock.yaml`, `package.json` e
`scripts/ci/sbom-licencas.json` (mapa `name@version → licença`, congelado a partir do campo
`license` do npm registry). Não lê `node_modules`: o resultado é o mesmo em macOS, Linux e no
runner do CI, e roda offline.

```bash
node scripts/ci/gerar-sbom-notices.mjs           # regenera SBOM.cdx.json e THIRD_PARTY_NOTICES.md
node scripts/ci/gerar-sbom-notices.mjs --check   # reprova se os arquivos versionados divergirem do lockfile
node scripts/ci/gerar-sbom-notices.mjs --self-test  # determinismo + checagens de schema/hash/licença
node scripts/ci/gerar-sbom-notices.mjs --atualizar-licencas  # (rede) atualiza o mapa no npm registry
```

- **Mudou dependência?** Atualize o lockfile, rode `--atualizar-licencas`, depois o gerador
  sem flags, e commite `pnpm-lock.yaml`, `SBOM.cdx.json`, `THIRD_PARTY_NOTICES.md` e
  `scripts/ci/sbom-licencas.json` juntos.
- **Pacote publicado sem campo `license`?** A licença é conferida no `LICENSE` do tarball e
  registrada em `LICENCAS_SUPLETIVAS` no script, com a fonte escrita (hoje: `png-js@2.0.0` = MIT).
- **AGPL/SSPL no fechamento de produção?** O `--self-test` reprova; o repositório é MIT.
  O job `licenca-agpl` continua vigiando a árvore contra arquivo/pacote AGPL ou `@fleetbase/*`.
- **CI:** o job obrigatório `verify` roda `--check` e `--self-test`; o `licenca-agpl` roda o
  gate de licença e o autoteste de injeção.

## 2. Secret scan bloqueante (LIC-04)

O job `secret-scan` do `.github/workflows/ci.yml` roda em **pull_request** e **push da main**,
com permissões mínimas (`contents: read`, `pull-requests: read`) e em duas camadas:

1. `gitleaks/gitleaks-action` **pinada por SHA** (`# v3.0.0`), com `GITLEAKS_VERSION=8.30.1`
   e `GITLEAKS_CONFIG=.gitleaks.toml`, cobrindo os commits do PR/push;
2. `scripts/ci/secret-scan-history.sh` — baixa o binário oficial do gitleaks **8.30.1** e
   confere o **sha256 fixado** por plataforma; varre a **árvore de HEAD** (`git archive` +
   `gitleaks dir`) e o **histórico completo** (`gitleaks git --log-opts=--all`), sempre com
   `--redact` (segredo nunca vai para o log). Ao final roda `--self-test`: injeta segredos
   sintéticos num repositório descartável (inclusive em `tests/`) e exige reprovação.

```bash
bash scripts/ci/secret-scan-history.sh              # baixa o binário fixado e varre árvore + histórico
GITLEAKS_BIN=/caminho/do/gitleaks bash scripts/ci/secret-scan-history.sh  # usa binário local
bash scripts/ci/secret-scan-history.sh --self-test  # prova que o portão fecha
```

- **Allowlist:** `.gitleaks.toml` estende as regras padrão e lista apenas falsos positivos
  conferidos um a um no histórico (UUIDs de evidência, placeholders de teste/fixture `G2_*`,
  JWT público `supabase-demo`, hash SHA-512 em `.env.waha` antigo, IDs hex de migration).
  Não há allowlist global por diretório; entrada nova exige justificativa no próprio arquivo.
- **Escopo e custo:** a varredura de histórico cobre todos os commits alcançáveis por qualquer
  ref (`--log-opts=--all`). Medição local (macOS arm64, 27/12/2026): ~44 s para o histórico
  (8.007 commits, ~223 MB) e ~7 s para a árvore; o tempo no runner ubuntu fica no log do job.
  Por ser um job separado do `verify`, o portão não atrasa o feedback rápido, e é check
  obrigatório da `main` (branch protection, `strict=true`).
- **Achou segredo?** O job fica vermelho e o relatório é redigido. Revogue/rotacione a
  credencial antes de qualquer coisa; nunca faça commit do valor real para testar o gate.
