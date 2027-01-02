---
impacto: nada_mudou
secao: adicionado
titulo: BFF de pedidos do console (Fase 1 leitura) — lista e detalhe comercial
---

Adiciona o BFF somente leitura de pedidos comercial do Nexus para o console novo: `GET /api/v1/expedicao-bff/commercial-orders` e `GET /api/v1/expedicao-bff/commercial-orders/[id]`, com sessão de console (`autenticarConsole`, escopo `expedicao:read`), tenant sempre da sessão, query estrita (allowlist; chave desconhecida/de tenant ou valor inválido → 422 `validacao`), filtros de status/origem/vendedor e cidade/UF/sem cidade via contatos da organização (UF vale sozinho ou com cidade; sem_cidade não combina com cidade/UF → 422), período em `created_at` pela janela do dia em `America/Sao_Paulo` (`extremosDoPeriodo`), ordem `numero` desc, `count: "exact"` com teto de 200 linhas anunciado em `limite`, nome do cliente pelo contato vinculado (fantasia → display_name → name) com fallback no snapshot `cliente_nome`, vendedores resolvidos por nome, `vendedor_nome` resolvido de `vendedor_user_id` (Mercos sem usuário preserva o nome bruto) e detalhe com itens, contato projetado e os totais gravados do pedido (alinhados ao legado); 404 uniforme para id inválido/inexistente/outra org e 500 genérico sem detalhe. Sem migration, sem flag nova e sem UI; o release 5.9.0 não é tocado.
