import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Paridade do cAtivSN entre o app (TypeScript) e o sidecar (PHP).
 *
 * POR QUE ESTE ARQUIVO EXISTE: a recusa de 05–14 (códigos de SERVIÇO numa NF-e
 * de mercadoria) nasceu no app, e a prévia do sidecar só conferia o formato de
 * dois dígitos. O resultado medido: `cativsn` 05 passava na prévia e só era
 * barrado no `schemaValidate` do XSD, com erro de schema no lugar da frase que
 * diz o que corrigir. As duas listas agora existem dos dois lados, e o sidecar
 * é PHP: o vitest não o executa, então a paridade é cobrada por TEXTO.
 *
 * A prova de comportamento (a frase saindo da sonda) vive em
 * `fiscal/sidecar/tests/prova-rtc.php`, modo `doisitens`, que roda na imagem
 * no job `imagens-ok`. Aqui só se impede que as duas listas divirjam em
 * silêncio — que é o defeito que o teste de comportamento não pega quando a
 * mutação é feita no lado que ninguém executa.
 */
const RAIZ = process.cwd();
const APP = path.join(RAIZ, "lib", "fiscal", "rtc.ts");
const SIDECAR = path.join(RAIZ, "fiscal", "sidecar", "src", "ServicoNfe.php");

/** A frase de mercadoria, palavra por palavra, sem o código no meio. */
const FRASE = "é de serviço e não se aplica a NF-e de mercadoria (use 01 a 04 ou 90)";

/** Só os códigos de dois dígitos, na ordem em que aparecem. */
function codigos(texto: string, aspas: string): string[] {
  const re = new RegExp(`${aspas}(\\d{2})${aspas}`, "g");
  return [...texto.matchAll(re)]
    .map((m) => m[1])
    .filter((codigo): codigo is string => codigo !== undefined);
}

function listaDoApp(): string[] {
  const src = fs.readFileSync(APP, "utf8");
  const bloco = /const CATIVSN_DE_SERVICO = new Set\(\[([\s\S]*?)\]\)/.exec(src);
  expect(bloco, "CATIVSN_DE_SERVICO não está em lib/fiscal/rtc.ts").not.toBeNull();
  return codigos(bloco![1] ?? "", '"');
}

function listaDoSidecar(): string[] {
  const src = fs.readFileSync(SIDECAR, "utf8");
  const bloco = /private const CATIVSN_DE_SERVICO = \[([\s\S]*?)\];/.exec(src);
  expect(bloco, "CATIVSN_DE_SERVICO não está em ServicoNfe.php").not.toBeNull();
  return codigos(bloco![1] ?? "", "'");
}

describe("cAtivSN: app e sidecar recusam a mesma lista", () => {
  it("as duas listas existem e não estão vazias", () => {
    // Premissa: se um dos arquivos for renomeado, o teste cai aqui em vez de
    // comparar vazio com vazio e passar.
    expect(listaDoApp().length).toBeGreaterThan(0);
    expect(listaDoSidecar().length).toBeGreaterThan(0);
  });

  it("o sidecar recusa exatamente o que o app recusa", () => {
    expect(listaDoSidecar()).toEqual(listaDoApp());
  });

  it("a lista é a de serviço (05 a 14), não um recorte qualquer", () => {
    // Trava o significado: um 01 entrar aqui passaria na paridade e quebraria
    // a emissão de mercadoria nos dois lados ao mesmo tempo. A API da RFB
    // lista 05–14 como serviços; a NT 2026.005 para NF-e/NFC-e só admite
    // 01–04 e 90.
    expect(listaDoApp()).toEqual(["05", "06", "07", "08", "09", "10", "11", "12", "13", "14"]);
  });

  it("a frase de recusa é a mesma nos dois arquivos", () => {
    expect(fs.readFileSync(APP, "utf8")).toContain(FRASE);
    expect(fs.readFileSync(SIDECAR, "utf8")).toContain(FRASE);
  });

  it("o sidecar aplica a regra na configuração E no item", () => {
    const src = fs.readFileSync(SIDECAR, "utf8");
    // Definição + config + item: menos que isso significa lista morta ou
    // validação esquecida em um dos dois níveis.
    const usos = src.split("motivoCativsnRecusado").length - 1;
    expect(usos).toBeGreaterThanOrEqual(3);
    expect(src).toMatch(/config\.rtc\.cativsn: ' \. \$motivoCativsnCfg/);
    expect(src).toMatch(/Item ' \. \(\$i \+ 1\) \. ': ' \. \$motivoCativsnItem/);
  });
});
