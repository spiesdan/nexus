import { roleAtLeast } from "@/lib/auth/types";

/**
 * Editar produtos, preços, fotos, categorias e tabelas de preço é `admin` ou
 * acima; o platform admin também pode. A leitura segue aberta a `viewer`.
 *
 * A rota cobra de novo com `requireRole("admin", { allowPlatformAdmin: true })`;
 * isto só decide se a tela esconde os controles de edição.
 */
export function podeEditarCatalogo(
  role: string | null | undefined,
  isPlatformAdmin: boolean | null | undefined = false,
): boolean {
  return Boolean(isPlatformAdmin) || roleAtLeast(role, "admin");
}
