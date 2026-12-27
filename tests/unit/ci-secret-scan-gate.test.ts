import fs from "node:fs";
import path from "node:path";

import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

/**
 * LIC-04 — o CI do Nexus precisa de um secret scan BLOQUEANTE que rode em PR e push,
 * com a action do gitleaks PINADA POR SHA, cobrindo a árvore e o histórico completo.
 *
 * Este teste prende a forma do gate ao `verify`: sumir com o job, trocar a action por
 * tag móvel, tirar `fetch-depth: 0` ou afrouxar uma allowlist vira teste vermelho.
 * O comportamento do scanner (0 achados no repo; segredo sintético reprova) é provado
 * pelo próprio script `scripts/ci/secret-scan-history.sh` e seu `--self-test`, que o
 * job `secret-scan` executa.
 */
const RAIZ = process.cwd();
const CI = fs.readFileSync(path.join(RAIZ, ".github/workflows/ci.yml"), "utf8");
interface JobYaml {
  permissions?: Record<string, string>;
  steps?: Record<string, unknown>[];
  "timeout-minutes"?: number;
}
const DOC = yaml.load(CI) as {
  on: Record<string, unknown>;
  jobs: Record<string, JobYaml | undefined>;
};
const CONFIG = fs.readFileSync(path.join(RAIZ, ".gitleaks.toml"), "utf8");
const SCRIPT = fs.readFileSync(path.join(RAIZ, "scripts/ci/secret-scan-history.sh"), "utf8");

interface Passo {
  uses?: string;
  name?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  run?: string;
}

const job = DOC.jobs["secret-scan"];
const passos = (job?.steps || []) as Passo[];
const passoAction = passos.find((p) => typeof p.uses === "string" && p.uses.startsWith("gitleaks/gitleaks-action@"));
const passoCheckout = passos.find((p) => typeof p.uses === "string" && p.uses.startsWith("actions/checkout@"));
const passoRun = passos.find((p) => typeof p.run === "string" && p.run.includes("secret-scan-history.sh"));

describe("LIC-04 — secret scan bloqueante no ci.yml", () => {
  it("roda em pull_request e em push da main", () => {
    expect(DOC.on, "ci.yml sem gatilho pull_request").toHaveProperty("pull_request");
    const push = DOC.on.push as { branches?: string[] } | undefined;
    expect(push?.branches, "ci.yml sem push na main").toContain("main");
  });

  it("o job secret-scan existe com permissões mínimas de leitura (sem write)", () => {
    expect(job, "job secret-scan sumiu de ci.yml").toBeTruthy();
    if (!job) throw new Error("job secret-scan ausente");
    expect(job.permissions).toEqual({ contents: "read", "pull-requests": "read" });
    expect(Object.values(job.permissions || {}).some((v) => String(v).endsWith("write"))).toBe(false);
    expect(Number(job["timeout-minutes"] ?? 0)).toBeGreaterThan(0);
  });

  it("a action do gitleaks está PINADA POR SHA (40 hex) e o checkout também", () => {
    expect(passoAction?.uses, "passo do gitleaks-action ausente").toMatch(
      /^gitleaks\/gitleaks-action@[0-9a-f]{40}$/,
    );
    expect(CI).toMatch(/uses:\s*gitleaks\/gitleaks-action@[0-9a-f]{40}\s+#\s*v\d+\.\d+\.\d+/);
    expect(passoCheckout?.uses, "checkout do secret-scan ausente").toMatch(/^actions\/checkout@[0-9a-f]{40}$/);
    expect(passoCheckout?.with?.["fetch-depth"], "sem fetch-depth: 0 não há histórico para varrer").toBe(0);
  });

  it("usa o binário e a config fixados: gitleaks 8.30.1 + .gitleaks.toml, sem comentário no PR", () => {
    expect(passoAction?.env?.GITLEAKS_CONFIG).toBe(".gitleaks.toml");
    expect(passoAction?.env?.GITLEAKS_VERSION).toBe("8.30.1");
    expect(passoAction?.env?.GITLEAKS_ENABLE_COMMENTS).toBe("false");
    expect(passoAction?.env?.GITHUB_TOKEN).toBe("${{ secrets.GITHUB_TOKEN }}");
  });

  it("varre árvore e histórico completo e roda o autoteste (portão fecha com segredo sintético)", () => {
    expect(passoRun?.run).toContain("bash scripts/ci/secret-scan-history.sh");
    expect(passoRun?.run).toContain("bash scripts/ci/secret-scan-history.sh --self-test");
    expect(SCRIPT).toContain('GITLEAKS_VERSION="8.30.1"');
    expect(SCRIPT).toContain('--log-opts="--all"');
    expect(SCRIPT).toMatch(/--redact/);
    expect(SCRIPT).toMatch(/AUTOTESTE SECRET SCAN FALHOU/);
    // Quatro plataformas suportadas com sha256 fixado (linux/darwin x64/arm64).
    expect(SCRIPT.match(/esperado="[0-9a-f]{64}"/g) || []).toHaveLength(4);
  });

  it("o verificador obrigatório (verify) também roda o check do SBOM/avisos", () => {
    const verify = (DOC.jobs.verify?.steps || []) as Passo[];
    const passo = verify.find((p) => typeof p.run === "string" && p.run.includes("gerar-sbom-notices.mjs --check"));
    expect(passo, "verify sem o check de SBOM/THIRD_PARTY_NOTICES").toBeTruthy();
    expect(passo?.run).toContain("gerar-sbom-notices.mjs --self-test");
  });
});

describe("LIC-04 — .gitleaks.toml estende as regras padrão com allowlist estreita", () => {
  it("estende o default sem desligar regra", () => {
    expect(CONFIG).toMatch(/\[extend\][\s\S]*?useDefault\s*=\s*true/);
    expect(CONFIG).not.toMatch(/disabledRules/);
  });

  it("toda allowlist tem descrição e targetRules (não é allowlist global por diretório)", () => {
    const secoes = CONFIG.split("[[allowlists]]").slice(1);
    expect(secoes.length).toBeGreaterThanOrEqual(5);
    for (const secao of secoes) {
      expect(secao, "allowlist sem description").toMatch(/description\s*=/);
      expect(secao, "allowlist sem targetRules").toMatch(/targetRules\s*=/);
      const caminhoLargo = new RegExp("paths\\s*=\\s*\\[\\s*'''(?:\\.\\*|tests?/?|app/?|lib/?)'''");
      expect(secao, "allowlist não pode silenciar o repositório inteiro por path").not.toMatch(caminhoLargo);
    }
  });

  it("não silencia JWT nem chave genérica por path isolado de teste", () => {
    const secoes = CONFIG.split("[[allowlists]]").slice(1);
    const comPaths = secoes.filter((s) => /(^|\n)\s*paths\s*=/.test(s));
    for (const s of comPaths) {
      expect(s, "path allowlist sem condition=AND").toMatch(/condition\s*=\s*"AND"/);
      expect(s, "path allowlist precisa restringir o valor por regex").toMatch(/regexes\s*=\s*\[/);
    }
  });
});
