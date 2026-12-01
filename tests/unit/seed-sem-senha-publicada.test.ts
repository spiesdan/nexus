/**
 * SENHA DE CONTA DE TESTE NÃO SE PUBLICA.
 *
 * Em 01/12/2026: `e2e-dono@nexus.test` era `platform_admin` na PRODUÇÃO e a
 * senha estava escrita em `scripts/seed-e2e-credentials.ts`, num repositório
 * PÚBLICO. MFA não segurava — o próprio seed matricula um TOTP novo, então
 * quem tinha a senha chegava a AAL2 como o dono do servidor.
 *
 * O conserto tem duas partes, e este teste vigia a segunda (a primeira é a
 * contenção no banco): nenhum script pode voltar a publicar a senha fixa, e os
 * seeds que criam contas ou promovem `platform_admin` recusam alvo remoto.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = path.join(__dirname, "..", "..");
const SCRIPTS = path.join(RAIZ, "scripts");

function arquivosDeScript(dir = SCRIPTS): string[] {
  const saida: string[] = [];
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    const caminho = path.join(dir, entrada.name);
    if (entrada.isDirectory()) saida.push(...arquivosDeScript(caminho));
    else if (entrada.name.endsWith(".ts")) saida.push(caminho);
  }
  return saida;
}

describe("credencial de teste não mora no repositório", () => {
  it("nenhum script carrega a senha fixa antiga", () => {
    const culpados = arquivosDeScript().filter((f) =>
      fs.readFileSync(f, "utf8").includes("E2E!Test1234"),
    );
    expect(culpados, `senha publicada em: ${culpados.join(", ")}`).toEqual([]);
  });

  it("os seeds que criam contas ou promovem admin recusam alvo remoto", () => {
    const comGuarda = ["seed-e2e-credentials.ts", "seed-e2e-system-update.ts"].map((nome) => {
      const texto = fs.readFileSync(path.join(SCRIPTS, nome), "utf8");
      return {
        nome,
        guarda: /destinoEhLocal\(.*\)\s*&&\s*!permiteBancoRemoto\(\)/.test(texto),
      };
    });
    expect(comGuarda.filter((c) => !c.guarda)).toEqual([]);
  });

  it("a senha do seed principal é sorteada, não literal", () => {
    const texto = fs.readFileSync(path.join(SCRIPTS, "seed-e2e-credentials.ts"), "utf8");
    expect(texto).toMatch(/const PASSWORD = `E2e!\$\{randomBytes\(/);
  });
});
