---
impacto: capacidade_nova
secao: adicionado
titulo: Pedido sem endereço não entra na carga e o mapa tenta o Photon
---

Pedido novo sem logradouro e cidade ou CEP não entra mais na carga: a tela recebe o campo que falta e o pedido não vira destino vazio. O mesmo vale na criação de pedido comprometido (rascunho e retirada ficam de fora) e na importação do Mercos, sem reescrever pedido antigo. Quando o Nominatim não acha a rua, o servidor tenta o Photon antes de cair para cidade ou bairro, e o resultado grava a fonte (photon:rua, bairro ou cidade). Cidade e bairro continuam aproximados, nunca exatos. Para as cargas antigas sem pino preciso, um script offline usa a base CNEFE do IBGE e grava cnefe:numero_aproximado ou cnefe:logradouro; quando o CNEFE não acha, o destino fica para marcação manual.
