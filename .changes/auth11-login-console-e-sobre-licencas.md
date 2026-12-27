---
impacto: capacidade_nova
secao: adicionado
titulo: Login HTTP do console (ADV-AUTH-11) e página pública Sobre e licenças
---

O console ganha a rota pública `POST /api/v1/auth/login` com o contrato HTTP de
erros do login (ADV-AUTH-11): corpo JSON estrito `{ email, password }`, 401
uniforme `invalid_credentials` com `Cache-Control: no-store` para e-mail
existente (A/B/company suspensa) ou inexistente, sem eco do e-mail/senha e sem
token, piso de tempo de 250 ms contra enumeração por tempo, e o mesmo rate
limit/lockout do login do console. No sucesso mantém o cookie de sessão do
Supabase Auth e o fluxo de MFA do console. Também entra o alias público
`/sobre-e-licencas` (LIC-01/03/05/P01), que reutiliza o componente canônico de
`/ajuda/sobre` (versão/commit/data, link literal "Código-fonte (AGPL)",
atribuição aprovada, controlador ou "Não configurado" e links de política/termos)
sem duplicar conteúdo.
Ambas ficam no allowlist público ancorado (`^...$`), sem liberar sub-paths.
Nenhum comportamento existente muda para quem já usa o console.
