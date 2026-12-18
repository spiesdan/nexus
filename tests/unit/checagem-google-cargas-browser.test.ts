/**
 * O runner de navegador da checagem Google das cargas é Python (Playwright
 * importado tarde), mas os testes unitários dele (mocks sem rede/navegador)
 * entram no `pnpm test:unit`/verify como qualquer outro gate.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("scripts/expedicao/checagem-google-cargas-browser.py", () => {
  it(
    "testes unitários Python passam (mocks sem rede, sem abrir navegador)",
    () => {
      const r = spawnSync(
        "python3",
        [
          "-m",
          "unittest",
          "discover",
          "-s",
          "scripts/expedicao/tests",
          "-p",
          "test_checagem_google_cargas_browser.py",
          "-v",
        ],
        { encoding: "utf8", timeout: 60_000 },
      );
      if (r.error) throw r.error;
      expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    },
    90_000,
  );
});
