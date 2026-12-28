---
impacto: nada_mudou
secao: corrigido
titulo: Respostas sem X-Pathname e anon key fora do HTML de Sobre e licenças
---

O `X-Pathname` deixa de ser publicado nas respostas do Nexus (páginas públicas, BFF e APIs): o caminho continua disponível só na requisição para os Server Components, e nenhum 200/403/404/429 ecoa id, número ou token em cabeçalho. As páginas públicas `/sobre-e-licencas` e `/ajuda/sobre` não recebem mais o `PublicEnvScript`, retirando a anon key pública do Supabase do HTML delas; as demais rotas, inclusive `/login` e o app autenticado, seguem com o env público em runtime.
