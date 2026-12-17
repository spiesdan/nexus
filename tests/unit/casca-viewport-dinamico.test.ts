import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/**
 * A CASCA NÃO PODE FICAR MAIOR QUE A VIEWPORT VISÍVEL NO CELULAR.
 *
 * O #1276 ancorou os filhos `absolute`/`sr-only` no `main` (`relative`), o que
 * zerou o excesso de documento na ficha do cliente em Chromium (1440x900 e
 * 390x844). Mas a casca e o `body` continuaram com `h-screen`/`min-h-screen`
 * (`100vh`): no celular real a `vh` é o viewport GRANDE e ignora a barra
 * dinâmica do navegador — a página fica mais alta que o conteúdo visível e
 * ainda dá para "baixar" mesmo sem sobra de layout. O próprio repositório já
 * usa `dvh` no Inbox (`InboxLayout.tsx`) e na cabine (`AppShell.tsx` motorista)
 * pelo mesmo motivo.
 *
 * O `AdminShell` é a outra casca: o `main` dele ficou sem `relative` no #1276,
 * então qualquer `sr-only`/`absolute` abaixo da dobra no admin repetiria o
 * defeito original. Este teste é a rede de classes (a geometria é medida no
 * e2e `cliente-360-historico.spec.ts`).
 */

const ler = (caminho: string) =>
  readFileSync(caminho, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");

const CASCA = ler("app/app/_components/AppShell.tsx");
const ADMIN = ler("components/admin/AdminShell.tsx");
const SIDEBAR = ler("components/shell/Sidebar.tsx");
const LAYOUT_RAIZ = ler("app/layout.tsx");
const LAYOUTS_MIN = [
  "app/(public)/layout.tsx",
  "app/legal/layout.tsx",
  "app/onboarding/layout.tsx",
  "components/nexus-ui/feedback/StatusPage.tsx",
  "app/team/accept-invite/[token]/page.tsx",
];
const GLOBAL_ERROR = ler("app/global-error.tsx");

function usaDvh(casca: string): boolean {
  return /\bh-dvh\b/.test(casca) && !/\bh-screen\b/.test(casca);
}

function mainDoAdminRelativo(admin: string): boolean {
  const main = admin.match(/<main\b[\s\S]*?>/)?.[0] ?? "";
  return /\brelative\b/.test(main);
}

describe("a casca usa viewport dinâmico (dvh) e ancora o conteúdo", () => {
  it("AppShell padrão e motorista usam h-dvh, nunca h-screen", () => {
    expect(usaDvh(CASCA), "casca com h-screen/100vh fica maior que o celular").toBe(true);
    expect(CASCA.match(/\bh-dvh\b/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it("body e layouts de página inteira usam min-h-dvh, nunca min-h-screen", () => {
    expect(LAYOUT_RAIZ).toContain("min-h-dvh");
    expect(LAYOUT_RAIZ).not.toMatch(/\bmin-h-screen\b/);
    for (const caminho of LAYOUTS_MIN) {
      const fonte = ler(caminho);
      expect(fonte, `${caminho}: min-height 100vh volta a rolar no celular`).toContain(
        "min-h-dvh",
      );
      expect(fonte, `${caminho}: troque min-h-screen por min-h-dvh`).not.toMatch(
        /\bmin-h-screen\b/,
      );
    }
    expect(GLOBAL_ERROR).not.toContain('"100vh"');
    expect(GLOBAL_ERROR).toContain("100dvh");
  });

  it("Sidebar acompanha a altura dinâmica da casca", () => {
    expect(SIDEBAR).toMatch(/\bh-dvh\b/);
    expect(SIDEBAR).not.toMatch(/\bh-screen\b/);
  });

  it("AdminShell tem main relative (mesmo #1276) e altura dinâmica", () => {
    expect(mainDoAdminRelativo(ADMIN), "main do admin sem relative: sr-only escapa").toBe(true);
    expect(usaDvh(ADMIN)).toBe(true);
  });

  it("MUTAÇÃO: sem dvh ou sem relative no admin, o contrato reprova", () => {
    expect(usaDvh(CASCA.replace(/\bh-dvh\b/g, "h-screen"))).toBe(false);
    expect(mainDoAdminRelativo(ADMIN.replace(/\brelative\s+/, ""))).toBe(false);
  });
});
