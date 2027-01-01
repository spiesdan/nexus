/**
 * Revalidação de MFA/usuário para a sessão opaca `nexus_session` (P3.1a, A1).
 *
 * O cookie opaco não carrega AAL; por isso o servidor recomputa a fingerprint
 * dos fatores MFA do auth.users no bootstrap e em cada validação. Fator
 * pendente, removido ou alterado invalida a sessão (401 uniforme) e a linha é
 * revogada. Usuário banido/desabilitado também é negado.
 */
import { createHash } from "node:crypto";

export interface FatorMfa {
  id: string;
  tipo: string;
  status: string;
  criadoEm: string;
  atualizadoEm: string;
}

interface AdminMfa {
  auth?: {
    admin?: {
      getUserById?: (id: string) => Promise<{
        data?: { user?: Record<string, unknown> | null } | null;
        error?: unknown;
      }>;
      mfa?: {
        listFactors?: (opts: { userId: string }) => Promise<{
          data?: { factors?: unknown } | null;
          error?: unknown;
        }>;
      };
    };
  };
}

export type ResultadoUsuarioMfa =
  | { ok: true; fatores: FatorMfa[]; fingerprint: string; nome: string }
  | { ok: false; kind: "indisponivel" | "invalido" };

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor : valor == null ? "" : String(valor);
}

function mapearFator(bruto: unknown): FatorMfa | null {
  if (!bruto || typeof bruto !== "object") return null;
  const f = bruto as Record<string, unknown>;
  const id = texto(f.id);
  if (!id) return null;
  return {
    id,
    tipo: texto(f.factor_type ?? f.type ?? "totp"),
    status: texto(f.status ?? "unverified").toLowerCase(),
    criadoEm: texto(f.created_at),
    atualizadoEm: texto(f.updated_at),
  };
}

export function fingerprintMfa(fatores: readonly FatorMfa[]): string {
  const canonico = fatores
    .map((f) => [f.id, f.tipo, f.status, f.criadoEm, f.atualizadoEm])
    .sort((a, b) => a.join("\u0000").localeCompare(b.join("\u0000")));
  return createHash("sha256").update(JSON.stringify(canonico), "utf8").digest("hex");
}

export function temFatorPendente(fatores: readonly FatorMfa[]): boolean {
  return fatores.some((f) => f.status !== "verified");
}

/**
 * Lê usuário (banido/deletado) e fatores MFA via service role; fail-closed.
 *
 * MANTENHA o cliente e chame os métodos COMO MÉTODOS
 * (`client.auth.admin.getUserById(...)` / `...admin.mfa.listFactors(...)`):
 * no supabase-js 2.119.2 eles dependem de `this`; desacoplar
 * (`const fn = client.auth.admin.getUserById`) perde o `this`, lança e vira
 * 503 `indisponivel` em toda sessão opaca `nexus_session` (P4.1/G2).
 */
export async function verificarUsuarioMfa(
  admin: unknown,
  userId: string,
): Promise<ResultadoUsuarioMfa> {
  const client = admin as AdminMfa;
  const adminApi = client?.auth?.admin;
  if (
    !adminApi ||
    !adminApi.mfa ||
    typeof adminApi.getUserById !== "function" ||
    typeof adminApi.mfa.listFactors !== "function"
  ) {
    return { ok: false, kind: "indisponivel" };
  }
  const mfaApi = adminApi.mfa;

  let usuario: Record<string, unknown> | null = null;
  try {
    const res = await adminApi.getUserById(userId);
    if (res?.error) {
      const status = (res.error as { status?: unknown }).status;
      if (status === 404) return { ok: false, kind: "invalido" };
      return { ok: false, kind: "indisponivel" };
    }
    usuario = res?.data?.user ?? null;
  } catch {
    return { ok: false, kind: "indisponivel" };
  }
  if (!usuario || texto(usuario.id) !== userId) {
    return { ok: false, kind: "invalido" };
  }

  const banidoAte = texto(usuario.banned_until);
  if (banidoAte && Date.parse(banidoAte) > Date.now()) {
    return { ok: false, kind: "invalido" };
  }
  if (usuario.deleted_at) {
    return { ok: false, kind: "invalido" };
  }

  let fatoresBrutos: unknown;
  try {
    const res = await mfaApi.listFactors({ userId });
    if (res?.error) return { ok: false, kind: "indisponivel" };
    fatoresBrutos = res?.data?.factors;
  } catch {
    return { ok: false, kind: "indisponivel" };
  }
  if (!Array.isArray(fatoresBrutos)) {
    return { ok: false, kind: "indisponivel" };
  }
  const fatores = fatoresBrutos.map(mapearFator).filter((f): f is FatorMfa => f !== null);
  const meta = (usuario.user_metadata ?? {}) as Record<string, unknown>;
  const nome =
    texto(meta.full_name).trim() ||
    texto(meta.name).trim() ||
    texto(usuario.name).trim() ||
    "Usuário";
  return { ok: true, fatores, fingerprint: fingerprintMfa(fatores), nome };
}
