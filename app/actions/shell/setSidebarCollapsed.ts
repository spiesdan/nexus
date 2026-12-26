"use server";
import { cookies } from "next/headers";
import { cookieSecure } from "@/lib/supabase/cookie-secure";

/**
 * Grava a preferência de recolhimento do menu lateral (desktop) e NÃO revalida
 * o layout — o clique continua instantâneo no cliente.
 *
 * O contrato é o estado FINAL: `sidebar_collapsed=1` significa recolhido
 * (rail de 56 px) e `0` expandido (248 px). `app/app/layout.tsx` lê o cookie no
 * SSR da próxima navegação para o primeiro paint já sair na largura certa.
 * A gaveta mobile não chama esta ação; o cookie é só do desktop.
 */
export async function setSidebarCollapsed(collapsed: boolean): Promise<void> {
  const store = await cookies();
  store.set("sidebar_collapsed", collapsed ? "1" : "0", {
    httpOnly: true,
    sameSite: "strict",
    secure: cookieSecure(),
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}
