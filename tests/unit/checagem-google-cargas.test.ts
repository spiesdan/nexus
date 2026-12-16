/**
 * O script de checagem Google das cargas é Python (stdlib, sem API), mas os
 * testes unitários dele (fixtures/mocks de browser, sem rede) precisam entrar
 * no `pnpm test:unit`/verify como qualquer outro gate.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("scripts/expedicao/checagem-google-cargas.py", () => {
  it(
    "testes unitários Python passam (normalização, parser, classificação, retomada)",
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
          "test_*.py",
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
