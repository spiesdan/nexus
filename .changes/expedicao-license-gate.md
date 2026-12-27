---
impacto: nada_mudou
secao: adicionado
titulo: Gate de CI bloqueia arquivo ou pacote AGPL/@fleetbase no repositório MIT
---

O CI do Nexus ganha um job `licenca-agpl` que varre a árvore versionada e reprova
arquivo com cabeçalho/texto de licença AGPL ou GPL restritiva, dependência
`@fleetbase/*`/`fleetbase/*` em manifesto, lockfile ou código, e campo `license`
AGPL/restritivo em `package.json`. O script `scripts/ci/gate-licenca-agpl.mjs`
roda também em modo `--self-test`, criando fixtures deliberadamente vermelhas
(arquivo AGPL, LICENSE AGPL, dependência em package.json, import em código,
lockfile e composer) para provar que o gate reprova, além de uma fixture limpa
que passa. Nenhum comportamento do produto muda; a zona AGPL continua no
repositório separado `spiesdan/nexus-expedicao`.
