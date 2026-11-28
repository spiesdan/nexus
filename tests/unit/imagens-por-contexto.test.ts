/**
 * O FILTRO DE IMAGENS NÃO PODE ERRAR PARA MENOS EM SILÊNCIO.
 *
 * O `publish-image.yml` deixou de ter matriz estática: a lista vem de
 * `scripts/ci/imagens-publicaveis.mjs`, filtrada por
 * `scripts/ci/imagens-por-contexto.mjs`. A troca comprou 4–17 min por PR
 * (medido em 2026-11-28), mas criou um modo de falha novo: se o catálogo perder
 * uma imagem, ou se o workflow deixar de ler o filtro, a imagem simplesmente
 * NÃO constrói — e nenhum check reprova, porque `imagens-ok` continua verde
 * para o que construiu.
 *
 * Este arquivo é o gate dessa troca. Ele cobra três coisas:
 *
 *   1. o catálogo cobre as 8 imagens, sem nome repetido e com classificação
 *      explícita (`sempre` OU `caminhos`);
 *   2. a regra: contexto `.` sempre; contexto próprio só pelo caminho; tag e
 *      dispatch constroem tudo; mudar o próprio filtro constrói tudo;
 *   3. o YAML continua ligado no filtro — e sem `paths:` no evento, que
 *      impediria o workflow inteiro de rodar e o check obrigatório `imagens-ok`
 *      de existir.
 *
 * O caso "job pulado reprova" fica em
 * `tests/unit/gatilho-dos-jobs-de-entrega.test.ts`: `o-que-mudou` é declarado
 * lá com `condicao: null`, então ganhar um `if:` qualquer reprova.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  IMAGENS,
  MUDANCA_DO_FILTRO,
  filtrar,
  sob,
  todas,
} from "../../scripts/ci/imagens-por-contexto.mjs";

const RAIZ = process.cwd();
const WORKFLOW = readFileSync(join(RAIZ, ".github/workflows/publish-image.yml"), "utf8");

/** O conjunto medido na matriz estática que este filtro substituiu. */
const ESPERADAS = [
  "nexus",
  "nexus-worker",
  "nexus-scheduler",
  "nexus-fiscal-sidecar",
  "nexus-mercos",
  "nexus-ocr",
  "nexus-rota",
  "nexus-maps-scraper",
].sort();

/** Só as de contexto `.`: constroem em TODO PR. */
const SEMPRE = ["nexus", "nexus-worker", "nexus-scheduler", "nexus-mercos"].sort();

describe("catálogo das imagens", () => {
  it("cobre exatamente as 8 imagens, sem nome repetido", () => {
    const nomes = IMAGENS.map((i) => i.name).sort();
    expect(nomes).toEqual(ESPERADAS);
    expect(new Set(nomes).size).toBe(nomes.length);
  });

  it("toda imagem é classificada: ou `sempre`, ou `caminhos` — nunca os dois, nunca nenhum", () => {
    for (const img of IMAGENS) {
      const temCaminhos = (img.caminhos ?? []).length > 0;
      expect(
        Boolean(img.sempre) !== temCaminhos,
        `${img.name}: precisa de exatamente uma classificação (sempre=${Boolean(img.sempre)}, caminhos=${temCaminhos})`,
      ).toBe(true);
    }
  });

  it("as de contexto `.` são as quatro medidas — worker/scheduler/mercos NÃO são filtradas", () => {
    const sempre = IMAGENS.filter((i) => i.sempre === true).map((i) => i.name).sort();
    expect(sempre).toEqual(SEMPRE);
  });
});

describe("regra do filtro", () => {
  it("PR que só mexe em app/lib constrói as quatro de contexto `.` e nada mais", () => {
    const { esperado } = filtrar(["app/app/expedicao/page.tsx", "lib/utils.ts", "package.json"]);
    expect(esperado.sort()).toEqual(SEMPRE);
  });

  it("cada contexto próprio só constrói quando o próprio caminho muda", () => {
    const casos: Array<[string, string]> = [
      ["ocr/Dockerfile", "nexus-ocr"],
      ["fiscal/sidecar/composer.json", "nexus-fiscal-sidecar"],
      ["services/rota/main.py", "nexus-rota"],
      ["maps-scraper-src/README.md", "nexus-maps-scraper"],
      // Dockerfile do maps mora FORA do contexto dele.
      ["maps-scraper/Dockerfile", "nexus-maps-scraper"],
    ];
    for (const [caminho, imagem] of casos) {
      const { esperado } = filtrar([caminho]);
      expect(esperado, caminho).toContain(imagem);
      // E não acorda as outras isoladas.
      for (const outra of ESPERADAS.filter((n) => !SEMPRE.includes(n) && n !== imagem)) {
        expect(esperado, `${caminho} não deveria construir ${outra}`).not.toContain(outra);
      }
    }
  });

  it("mudar o próprio filtro (workflow ou script) constrói TUDO — senão o filtro não teria prova", () => {
    for (const caminho of MUDANCA_DO_FILTRO) {
      expect(filtrar([caminho]).esperado.sort(), caminho).toEqual(ESPERADAS);
    }
  });

  it("`--todos` (tag/dispatch) devolve as 8", () => {
    expect(todas().esperado.sort()).toEqual(ESPERADAS);
  });

  it("PR sem mudança isolada nunca devolve matriz vazia — job pulado leria como check verde", () => {
    const { matriz, esperado } = filtrar([]);
    expect(matriz.length).toBeGreaterThan(0);
    expect(esperado.length).toBe(matriz.length);
  });

  it("prefixo compara por segmento: `ocr` não casa `ocrx`", () => {
    expect(sob("ocr/Dockerfile", "ocr")).toBe(true);
    expect(sob("ocrx/Dockerfile", "ocr")).toBe(false);
    expect(sob("ocr", "ocr")).toBe(true);
  });
});

describe("o workflow continua ligado no filtro", () => {
  it("a matriz é dinâmica, vinda do job `o-que-mudou`", () => {
    expect(WORKFLOW).toContain("include: ${{ fromJSON(needs.o-que-mudou.outputs.matriz) }}");
    expect(WORKFLOW).toContain("build-and-push:\n    needs: [a-tag-veio-da-main, o-que-mudou]");
  });

  it("o filtro roda em todo evento — sem `if:` no job", () => {
    const bloco = WORKFLOW.split("\n  o-que-mudou:\n")[1]?.split("\n  build-and-push:")[0] ?? "";
    expect(bloco, "job o-que-mudou não encontrado").not.toBe("");
    expect(bloco).not.toMatch(/^\s{4}if:/m);
  });

  it("o evento não usa `paths:` — o workflow tem de rodar para o check obrigatório existir", () => {
    const evento = WORKFLOW.split("\non:")[1]?.split("\npermissions:")[0] ?? "";
    expect(evento).not.toMatch(/^\s+paths:/m);
    expect(evento).toMatch(/pull_request:/);
  });
});
