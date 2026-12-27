---
impacto: nada_mudou
secao: adicionado
titulo: Fixture T2 versionado no repo MIT do Nexus para o staging sintético
---

O repositório MIT do Nexus ganha `scripts/expedicao-g2/t2-fixture.ts` (D-31):
seed idempotente e fail-closed do estado T2-READY-01 no Postgres do Nexus,
com credencial sintética cifrada (AES-256-GCM, AAD=organization_id) nas
organizações A e B via `lib/expedicao-bff/cripto.ts`, token curto Fleetbase
cifrado (AAD=organization_id:session_id) em B preservando o token válido de A,
e gatilho `falha-a-desligar`/`falha-a-restaurar` que mexe só na conexão A.
Recusa rodar sem `G2_T2_CONFIRM=synthetic-staging`, chave AES válida,
organizações com slugs sintéticos e sessão manager ativa; nunca imprime chave,
plaintext, ciphertext ou token. Teste unitário em `pnpm test:unit` cobre AAD,
round-trip com o helper real, idempotência, fail-closed e CLI. Nenhuma tela,
rota ou regra do produto muda.
