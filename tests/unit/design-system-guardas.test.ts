import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Guardas do design system (Plano 02, F0/F1).
 *  - piso de 12 px: zero `text-[<12>px]` em app/ + components/ (D1-14);
 *  - controles crus: ratchet — o número não pode subir acima do baseline
 *    atual (567 em 186 arquivos; pós-F1 era 558 em 185, antes 572 em 186) e os
 *    fluxos P1 migrados têm zero (D1-09);
 *  - aliases adiados pela direção não podem ser aplicados ainda (F0/F1);
 *  - primitivos novos não carregam hex solto.
 */
const RAIZ = process.cwd();

function listarTsx(dir: string): string[] {
  const raizDir = path.join(RAIZ, dir);
  if (!fs.existsSync(raizDir)) return [];
  const saida: string[] = [];
  const andar = (d: string) => {
    for (const n of fs.readdirSync(d)) {
      if (n === "node_modules" || n.startsWith(".")) continue;
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) andar(p);
      else if (n.endsWith(".tsx")) saida.push(path.relative(RAIZ, p));
    }
  };
  andar(raizDir);
  return saida;
}

const TSX = [...listarTsx("app"), ...listarTsx("components")];
const ler = (f: string) => fs.readFileSync(path.join(RAIZ, f), "utf8");
const semComentarios = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");

describe("D1-14 — piso de 12 px", () => {
  it("zero text-[<12>px] em app/ e components/ (mesmo regex da D1 v2 + menores)", () => {
    const culpados: string[] = [];
    for (const f of TSX) {
      const m = ler(f).match(/text-\[([0-9]|1[01])px\]/g);
      if (m) culpados.push(`${f}: ${m.length}`);
    }
    expect(culpados).toEqual([]);
  });
});

describe("D1-09 — ratchet de controles crus fora de components/ui e sem testes", () => {
  const alvo = TSX.filter(
    (f) => !f.startsWith("components/ui/") && !/\.test\.tsx$/.test(f) && !f.startsWith("components/patterns/"),
  );
  const contagem = { button: 0, input: 0, select: 0, textarea: 0 };
  const arquivos = new Set<string>();
  for (const f of alvo) {
    // Mesmo critério do git grep da D1 v2: linha a linha, `$` = fim da linha.
    for (const linha of ler(f).split("\n")) {
      for (const t of Object.keys(contagem) as Array<keyof typeof contagem>) {
        const m = linha.match(new RegExp(`<${t}([ >/]|$)`, "g"));
        if (m) {
          contagem[t] += m.length;
          arquivos.add(f);
        }
      }
    }
  }

  it("não passa do baseline da main absorvida (567 em 186 arquivos; pós-F1 era 558 em 185)", () => {
    // A main 22d23f9b0 (#1342/#1341) entrou no QW durante a absorção do G-DS1
    // e trouxe controles crus de features novas, fora do escopo desta camada:
    // AssistenteChat +3 button; busca +2 input e +2 select; ScheduleDialog
    // (novo) +1 select; ResumirHistorico (novo) +2 button; e AttendantsClient
    // perdeu 1 select (-1). Saldo: +9 controles e +1 arquivo sobre 558/185.
    // Os fluxos P1 abaixo seguem com zero; o ratchet continua travado neste
    // novo piso até F2–F7 migrar as famílias.
    expect(contagem).toEqual({ button: 340, input: 123, select: 87, textarea: 17 });
    expect(arquivos.size).toBe(186);
    expect(Object.values(contagem).reduce((a, b) => a + b, 0)).toBe(567);
  });

  it.each([
    "components/auth/LoginForm.tsx",
    "app/app/notas/_components/EmitirNota.tsx",
    "components/filters/FilterBar.tsx",
    "components/contacts/ContactsTable.tsx",
  ])("%s não tem controle cru no código (fora de comentário)", (f) => {
    const codigo = semComentarios(ler(f));
    expect(codigo).not.toMatch(/<(button|input|select|textarea)([ >/]|$)/);
  });
});

describe("direção vinculante — aliases adiados e hex nos primitivos novos", () => {
  it("componentes e telas não usam --surface-3, --focus-ring, --selected-bg, --selected-border em F0/F1", () => {
    const proibidos = ["--surface-3", "--focus-ring", "--selected-bg", "--selected-border"];
    for (const f of TSX) {
      const s = ler(f);
      for (const p of proibidos) {
        expect(s, `${f} usa ${p}`).not.toContain(p);
      }
    }
  });

  it("primitivos F1 novos não têm hex solto", () => {
    const novos = [
      "components/ui/field.tsx",
      "components/ui/native-select.tsx",
      "components/ui/checkbox.tsx",
      "components/ui/segmented-control.tsx",
      "components/ui/empty-state.tsx",
      "components/ui/error-state.tsx",
      "components/ui/chart-card.tsx",
      "components/ui/status-pill.tsx",
      "components/patterns/page-header.tsx",
    ];
    for (const f of novos) {
      const s = ler(f);
      expect(s, f).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(s, f).not.toMatch(/rgba?\(/i);
    }
  });

  it("não há texto 10/11 px nos arquivos citados como exemplo da D1", () => {
    for (const f of [
      "components/shell/Sidebar.tsx",
      "components/shell/MobileDock.tsx",
      "components/inbox/InboxFilters.tsx",
      "app/app/audit/_client.tsx",
    ]) {
      expect(ler(f), f).not.toMatch(/text-\[(10|11)px\]/);
    }
  });
});
