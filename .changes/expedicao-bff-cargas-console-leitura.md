---
impacto: capacidade_nova
secao: adicionado
titulo: Cargas e rota da carga no BFF do console (Fase 1 — leitura)
---

Adiciona ao BFF do console a leitura de cargas do Nexus (Recorte 1 do plano de paridade de cargas, sem migration e sem escrita): `GET /api/v1/expedicao-bff/cargas` (lista paginada com filtro estrito por `status`, período em `created_at` no fuso `America/Sao_Paulo`, busca por número, ordem `created_at desc, id desc`, `count: exact` e teto de 200 linhas com `limite` anunciado no envelope), `GET /api/v1/expedicao-bff/cargas/:id` (detalhe com cabeçalho da carga, itens no contrato `PedidoNaCarga` com cliente resolvido pelo contato e fallback no snapshot, e resumos de itens/rota/publicação; aceita UUID Nexus ou id de correspondência `manifest_...`) e `GET /api/v1/expedicao-bff/cargas/:id/rota` (leitura pura de paradas, rota salva, última posição, versões e distribuição ativa reusando o carregador de `GET /api/v1/shipments/[id]/rota`; sem roteirizador). Todas exigem sessão de console com `expedicao:read`, usam somente a organização da sessão, respondem `422 validacao` para query fora do contrato, `404` uniforme para id inválido/inexistente/de outra organização e `no-store, private` + `Pragma` + `nosniff` em todas as respostas. A escrita/criação de carga fica para o Recorte 2.
