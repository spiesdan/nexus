---
impacto: nada_mudou
secao: adicionado
titulo: SBOM, avisos de terceiros e secret scan bloqueante no CI
---

O repositório passa a versionar `SBOM.cdx.json` (CycloneDX 1.5) e `THIRD_PARTY_NOTICES.md`,
gerados de forma reproduzível a partir do `pnpm-lock.yaml` por `scripts/ci/gerar-sbom-notices.mjs`
(o job obrigatório `verify` roda `--check` e `--self-test`). O CI ganha o job `secret-scan`,
que roda a action do gitleaks pinada por SHA e `scripts/ci/secret-scan-history.sh` (gitleaks
8.30.1 com sha256 fixado) sobre a árvore de HEAD e o histórico completo, em PR e push da main,
reprovando achados conforme `.gitleaks.toml`. Nenhum comportamento do produto muda para quem
instala; não exige ação do operador.
