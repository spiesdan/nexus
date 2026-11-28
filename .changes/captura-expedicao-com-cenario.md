---
impacto: nada_mudou
secao: alterado
titulo: A captura visual da Expedição semeia cargas e fila antes de fotografar
---

O workflow de captura passa a rodar `scripts/seed-e2e-expedicao.ts` antes de
abrir o app: duas cargas (uma `montando` com 3 pedidos, uma `em_rota` com
`started_at`) e 205 pedidos elegíveis. É o que faz a captura mostrar o selo
"Publicada", o "Proposta/Publicar" e a fila com volume, em vez de tela vazia.
Só no Supabase local do e2e; nunca em produção.
