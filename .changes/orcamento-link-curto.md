---
impacto: nada_mudou
secao: alterado
titulo: Link do orçamento fica curto, com código opaco de 12 caracteres
---

O link público do orçamento deixa de ser o token assinado de 100+ caracteres e
passa a `/o/<12>` (e `/o/<12>/pdf`). O código é HMAC com pepper dedicado,
guardado no banco apenas como hash; o link antigo (v1) continua abrindo até
vencer. A página e o PDF aplicam limite de acesso e os links inválidos, expirados
ou revogados caem na mesma tela, sem revelar se o código existiu.
