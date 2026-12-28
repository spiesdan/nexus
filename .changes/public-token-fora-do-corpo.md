---
impacto: nada_mudou
secao: corrigido
titulo: Token fora do HTML/RSC nas páginas públicas de tracking e inspeção
---

Os GETs públicos `/public/tracking/:numero?token=...` e `/public/inspection/:token` passam a responder HTML estático montado em route handler, sem o payload RSC/flight do App Router, que refletia a URL canônica e repetia o token no corpo. O token continua entrando apenas na consulta ao banco; número, token, `?org=` e motivo de falha não aparecem no corpo 200 nem no 404 uniforme. Permanecem o acompanhamento com escopo mínimo, o formulário de inspeção, o rodapé legal (controlador ou “Não configurado”, Política de Privacidade, Termos de Uso, Sobre e licenças e Código-fonte (AGPL) pela C-06), os cabeçalhos `no-store`/`nosniff`/`no-referrer`, o rate limit dos GETs e os POSTs `verify`/`resposta`.
