---
impacto: capacidade_nova
secao: adicionado
titulo: Expedição F1: mapa agregado das cargas e timeline da carga (0396)
---

A API de Expedição ganha duas leituras aditivas para o console de Live Ops (F1), ambas com sessão e RLS da organização: `GET /api/v1/shipments/mapa` devolve as cargas ativas (`montando`/`em_rota`) com paradas agrupadas por destino, última posição, rotas salvas, gate Google Maps, contagens e exceções do despacho, com filtros de estado, busca, cidade, equipe e período, total pós-filtro e corte explícito (`tem_mais`/`truncada`). `GET /api/v1/shipments/[id]/timeline` monta a linha do tempo da carga a partir de eventos de auditoria, pedido técnico de geocodificação (`event_log`) e marcos do estado atual, marcando lacunas sem inventar histórico. A migration 0396 cria a função read-only `fn_expedicao_carga_timeline`, que lê a auditoria da mesma organização com projeção sem IP, agente de usuário, identificadores de requisição ou dados pessoais — a RLS admin-only de `api_audit_log` continua intacta. Nada muda nas rotas existentes nem há escrita nova.
