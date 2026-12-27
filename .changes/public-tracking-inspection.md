---
impacto: capacidade_nova
secao: adicionado
titulo: Acompanhamento e inspeção públicos da carga
---

O `/public/tracking/:numero` passa a exibir o acompanhamento público da carga (status, atualização e eventos) somente quando o token apresentado na URL confere com o número; qualquer falha cai no mesmo 404 neutro. O `/public/inspection/:token` abre o formulário público de inspeção apenas para token forte válido, sem expor URL de storage privado. As duas páginas trazem rodapé legal (Controlador ou “Não configurado”, Política de Privacidade, Termos de Uso, Sobre e licenças e Código-fonte (AGPL) pela fonte C-06), respondem com `Cache-Control: no-store` e `Referrer-Policy: no-referrer` e os GETs públicos têm rate limit (global, por número/token em hash e por IP) com 429 e `Retry-After`.
