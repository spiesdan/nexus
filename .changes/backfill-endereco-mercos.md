---
impacto: nada_mudou
secao: adicionado
titulo: Script de backfill do endereço legado do Mercos (dry-run)
---

`scripts/mercos-backfill-endereco.ts` lê os contatos da organização com
`logradouro` vazio, aplica o mesmo fallback de `source_metadata.mercos` do
resolvedor e gera o SQL transacional idempotente e a lista de ids para o
`pg_dump`. Por padrão não escreve: quem aplica é o DevOps, com `psql -1`,
depois do backup e da aprovação do dono. Só preenche coluna vazia; não toca em
pedido, carga ou nota.
