import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * LIC-02 — o repositório MIT versiona SBOM (CycloneDX 1.5) e THIRD_PARTY_NOTICES
 * gerados de forma reproduzível a partir do `pnpm-lock.yaml`.
 *
 * Por que este teste existe: o contrato do G2 (ADV-LIC-02) exige SBOM e avisos de
 * terceiros PRESENTES no head, cobrindo as dependências de produção, sem AGPL/SSPL.
 * O gate que importa é o step do `verify` (`gerar-sbom-notices.mjs --check`), mas
 * aqui as propriedades do artefato ficam presas ao `test:unit`: schema, purl, hash,
 * licença, contagem casada com o aviso e ausência de licença proibida.
 */
const RAIZ = process.cwd();
const SCRIPT = path.join(RAIZ, "scripts/ci/gerar-sbom-notices.mjs");
const SBOM = path.join(RAIZ, "SBOM.cdx.json");
const NOTICES = path.join(RAIZ, "THIRD_PARTY_NOTICES.md");
const MAPA = path.join(RAIZ, "scripts/ci/sbom-licencas.json");

interface Componente {
  type: string;
  "bom-ref": string;
  name: string;
  version: string;
  purl: string;
  licenses?: { license?: { id?: string; name?: string }; expression?: string }[];
  hashes?: { alg: string; content: string }[];
}

interface Sbom {
  bomFormat: string;
  specVersion: string;
  serialNumber: string;
  metadata: { component: Componente };
  components: Componente[];
  dependencies: { ref: string; dependsOn: string[] }[];
}

const sbom = JSON.parse(fs.readFileSync(SBOM, "utf8")) as Sbom;
const notices = fs.readFileSync(NOTICES, "utf8");
const mapa = JSON.parse(fs.readFileSync(MAPA, "utf8")) as {
  schema: string;
  pacotes: Record<string, string>;
};
const pacotes = Object.entries(mapa.pacotes);

describe("LIC-02 — SBOM CycloneDX e THIRD_PARTY_NOTICES versionados", () => {
  it("o gerador é reproduzível: --check e --self-test passam com o lockfile atual", () => {
    for (const args of [["--check"], ["--self-test"]]) {
      const saida = execFileSync(process.execPath, [SCRIPT, ...args], { cwd: RAIZ, encoding: "utf8" });
      expect(saida, `gerador ${args.join(" ")}`).toMatch(/OK/);
    }
  });

  it("SBOM é CycloneDX 1.5 com componente raiz MIT e serial determinístico", () => {
    expect(sbom.bomFormat).toBe("CycloneDX");
    expect(sbom.specVersion).toBe("1.5");
    expect(sbom.serialNumber).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
    expect(sbom.metadata.component.name).toBe("nexus");
    expect(sbom.metadata.component.licenses?.[0]?.license?.id).toBe("MIT");
    expect(sbom.components.length).toBeGreaterThan(100);
  });

  it("todo componente tem purl npm, hash SHA-512 íntegro, licença declarada e bom-ref único", () => {
    const refs = new Set<string>();
    for (const c of sbom.components) {
      expect(c.type, c.name).toBe("library");
      expect(c.purl, c.name).toMatch(/^pkg:npm\/(?:%40[a-z0-9._-]+\/)?[a-z0-9._-]+@[^?#]+$/i);
      expect(c["bom-ref"], c.name).toBe(c.purl);
      expect(refs.has(c["bom-ref"]), `bom-ref duplicado: ${c["bom-ref"]}`).toBe(false);
      refs.add(c["bom-ref"]);
      expect(c.hashes, c.name).toHaveLength(1);
      expect(c.hashes?.[0]?.alg, c.name).toBe("SHA-512");
      expect(c.hashes?.[0]?.content, c.name).toMatch(/^[0-9a-f]{128}$/);
      const lic = c.licenses?.[0]?.license?.name?.trim();
      expect(lic, `licença ausente em ${c.name}@${c.version}`).toBeTruthy();
    }
  });

  it("o mapa de licenças cobre exatamente os componentes do SBOM", () => {
    expect(mapa.schema).toBe("nexus-sbom-licencas-v1");
    const refsSbom = new Set(sbom.components.map((c) => `${c.name}@${c.version}`));
    expect(refsSbom.size).toBe(sbom.components.length);
    expect(new Set(pacotes.map(([k]) => k))).toEqual(refsSbom);
    expect(noticeCount()).toBe(sbom.components.length);
  });

  it("nenhum pacote de produção usa licença AGPL/SSPL (repo MIT) e o aviso cobre todos", () => {
    const proibidas = pacotes.filter(([, lic]) => /\b(AGPL|SSPL)\b/i.test(lic));
    expect(proibidas, "licença AGPL/SSPL no fechamento de produção").toEqual([]);
    expect(notices).not.toMatch(/\b(AGPL|SSPL)\b/i);
    for (const c of sbom.components) {
      expect(notices, `THIRD_PARTY_NOTICES sem ${c.name}`).toContain(`| \`${c.name}\` | ${c.version} |`);
    }
    expect(notices).toContain("THIRD_PARTY_NOTICES");
    expect(notices).toContain(`Dependências de produção: **${sbom.components.length}**`);
  });

  it("a árvore de dependências fecha: raiz e todo bom-ref citado existem", () => {
    const refs = new Set(sbom.components.map((c) => c["bom-ref"]));
    for (const d of sbom.dependencies) {
      if (d.ref !== sbom.metadata.component["bom-ref"]) expect(refs.has(d.ref), d.ref).toBe(true);
      for (const dep of d.dependsOn) expect(refs.has(dep), `${d.ref} -> ${dep}`).toBe(true);
    }
    const raiz = sbom.dependencies.find((d) => d.ref === sbom.metadata.component["bom-ref"]);
    expect(raiz, "dependência raiz ausente").toBeTruthy();
    expect(raiz?.dependsOn.length).toBeGreaterThan(0);
  });
});

function noticeCount(): number {
  // Só as linhas de dados casam (o cabeçalho não tem backticks; a linha |---| não tem conteúdo).
  return notices.split("\n").filter((l) => /^\| `[^`]+` \| [^|]+ \| .+ \|$/.test(l)).length;
}
