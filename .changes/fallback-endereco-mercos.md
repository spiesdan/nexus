---
impacto: nada_mudou
secao: corrigido
titulo: Cadastro antigo com endereço só no Mercos não bloqueia mais a carga
---

485 contatos criados em 06/09/2026 têm o endereço no metadata do Mercos
(`source_metadata.mercos`) e as colunas de endereço vazias, porque o importador
antigo não as copiava. O resolvedor agora lê esse legado quando `logradouro`
está vazio: rua e número saem de "CONSEIÇÃO, 849" (o número só é separado quando
o último trecho é numérico), e bairro/cidade/UF/CEP vêm dos campos próprios. As
colunas continuam vencendo — cadastro corrigido à mão não é sobrescrito, e
pedido existente não muda.

Com isso o gate de endereço e o romaneio deixam de tratar como "sem endereço"
um cadastro que tem o dado. O backfill das colunas é operação à parte, com
aprovação do dono.
