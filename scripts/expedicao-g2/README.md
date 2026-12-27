# Fixture T2 (T2-READY-01) — staging sintético

Script versionado no repo MIT do Nexus (D-31). Semeia o estado do teste
T2-READY-01 no Postgres do Nexus (`expedicao_conexoes` e
`expedicao_bff_tokens_fleetbase`, migrações 0398/0400), fora da zona AGPL.

- **Conexões A e B:** credencial sintética cifrada com o helper real
  `lib/expedicao-bff/cripto.ts` (AES-256-GCM, AAD = `organization_id`, `kid`
  ativo e `ultimos4`).
- **Tokens Fleetbase:** A mantém o token válido que já existe; B recebe token
  sintético cifrado (AAD = `organization_id:session_id`) para a sessão
  `manager` ativa.
- **Gatilho de falha em A:** liga/desliga só `expedicao_conexoes.ativa` da
  organização A e confere que B continua ativa.
- **Idempotente:** segunda execução não grava de novo (mesmo ciphertext/kid).
- **Fail-closed:** sem `G2_T2_CONFIRM=synthetic-staging`, sem chave AES válida,
  com organizações A/B fora dos slugs sintéticos das fixtures ou sem sessão
  `manager` ativa (quando precisa semear token), sai com código 2 e não grava
  nada. Nunca imprime chave, plaintext, ciphertext ou token.

## Uso

```bash
# aplicar (ou verificar / falha-a-desligar / falha-a-restaurar)
pnpm exec tsx scripts/expedicao-g2/t2-fixture.ts aplicar
pnpm exec tsx scripts/expedicao-g2/t2-fixture.ts verificar
pnpm exec tsx scripts/expedicao-g2/t2-fixture.ts falha-a-desligar
pnpm exec tsx scripts/expedicao-g2/t2-fixture.ts falha-a-restaurar
```

Ambiente (só nomes; valores ficam fora do git/evidência):

| Variável                                             | Uso                                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `G2_T2_CONFIRM`                                      | obrigatório `synthetic-staging` (confirmação explícita de alvo sintético)                         |
| `G2_T2_DB_URL` (ou `SUPABASE_DB_URL`)                | Postgres do staging com permissão de escrita                                                      |
| `EXPEDICAO_CRED_AES_KEYS` / `EXPEDICAO_CRED_AES_KID` | mesma chave/KID do app (lidos do ambiente)                                                        |
| `G2_ORGANIZACAO_A` / `G2_ORGANIZACAO_B`              | opcional; default `0a000000-0000-4000-8000-000000000001` / `0b000000-0000-4000-8000-000000000002` |
| `G2_FIXTURES` ou `--fixtures`                        | opcional; default `qa/expedicao-p1-g2/catalogo/fixtures-g2.json`                                  |

Pré-requisito para semear token: sessões BFF do staging já semeadas (o script
procura sessão `manager` ativa; se faltar, falha fechado sem gravar). O resumo
impresso é só presença/booleanos (`g2-t2-fixture-v1`), por exemplo:

```json
{
  "schema": "g2-t2-fixture-v1",
  "modo": "aplicar",
  "ok": true,
  "orgs": {
    "A": { "credencial_cifrada": true, "kid_preenchido": true, "atualizada": true },
    "B": { "credencial_cifrada": true, "kid_preenchido": true, "atualizada": true }
  },
  "tokens_fleetbase": {
    "A": { "presente": true, "atualizado": true },
    "B": { "presente": true, "atualizado": true }
  },
  "b_ativa": true
}
```

## Testes

`scripts/expedicao-g2/t2-fixture.test.ts` roda em `pnpm test:unit` e cobre:
AAD por organização (A não decifra B), round-trip com o helper real, token de
B e preservação do token de A, idempotência byte a byte, fail-closed por
organização/sessão, gatilho de falha em A sem tocar B, verificação read-only e
o CLI recusando rodar sem confirmação explícita sem vazar a senha da URL.
