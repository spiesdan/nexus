/**
 * Rotas públicas de conteúdo que não usam Supabase nem `window.__PUBLIC_ENV__`
 * no navegador (G2-RODADA-06 / ADV-LIC-01/03/05/P01).
 *
 * A anon key do Supabase é pública por desenho, mas inliná-la no HTML público
 * de telas que não a consomem só amplia ruído de secret-scan e superfície de
 * cópia. O `<PublicEnvScript/>` continua em todas as demais rotas, inclusive
 * `/login` e o app autenticado, onde o cliente browser precisa dela.
 */
const ROTAS_SEM_ENV_PUBLICO: ReadonlySet<string> = new Set([
  "/sobre-e-licencas",
  "/ajuda/sobre",
]);

/**
 * `true` quando a rota deve receber o `<PublicEnvScript/>`.
 *
 * Sem `x-pathname` (render fora do proxy/build) mantém a injeção por padrão:
 * a ausência do header nunca deve quebrar o app. Barra final é normalizada para
 * cobrir `/sobre-e-licencas/` sem abrir subpaths.
 */
export function deveInjetarEnvPublico(pathname: string | null | undefined): boolean {
  if (!pathname) return true;
  const normalizado =
    pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  return !ROTAS_SEM_ENV_PUBLICO.has(normalizado);
}
