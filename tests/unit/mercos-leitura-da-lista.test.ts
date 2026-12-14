/**
 * O COLETOR DO MERCOS NÃO PODE CHAMAR FALHA DE LEITURA DE "0 PEDIDOS".
 *
 * Caso de 14/12/2026: o painel #aba-pedidos-react-root não renderizou, o
 * `.catch(() => {})` engoliu o timeout de 30 s, o DOM vazio virou `pedidos: []`
 * e a run terminou em `success` com `a_importar: 0`. O operador não sabia que
 * os pedidos das últimas horas não entraram.
 *
 * A régua: painel não renderizou → retenta UMA vez com timeout maior → erro
 * nomeado `mercos_leitura_falhou`; painel renderizou com 0 cartões → "layout
 * do painel mudou" (exceto a primeira coleta ever, que pode ser 0 de verdade).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  SELETOR_PAINEL_PEDIDOS,
  TIMEOUT_PAINEL_MS,
  TIMEOUT_PAINEL_RETENTATIVA_MS,
  abrirPaginaDaLista,
  classificarPaginaDaLista,
} from "../../workers/mercos/leitura-da-lista.mjs";

const RAIZ = process.cwd();
const COLETOR = readFileSync(join(RAIZ, "workers/mercos/coletar.mjs"), "utf8");

type OpcoesGoto = { waitUntil?: string; timeout?: number };
type OpcoesEspera = { timeout?: number };

function paginaFalsa(opcoes: { falharGoto?: number; falharEspera?: number }) {
  let gotos = 0;
  let esperas = 0;
  const timeoutsGoto: number[] = [];
  const timeoutsEspera: number[] = [];
  const pagina = {
    goto: async (_url: string, o?: OpcoesGoto) => {
      gotos++;
      timeoutsGoto.push(o?.timeout ?? 0);
      if (gotos <= (opcoes.falharGoto ?? 0)) throw new Error("Timeout goto");
    },
    waitForSelector: async (seletor: string, o?: OpcoesEspera) => {
      esperas++;
      timeoutsEspera.push(o?.timeout ?? 0);
      if (seletor !== SELETOR_PAINEL_PEDIDOS) throw new Error(`seletor inesperado: ${seletor}`);
      if (esperas <= (opcoes.falharEspera ?? 0)) throw new Error("Timeout 30000ms exceeded");
    },
  };
  return { pagina, timeoutsGoto, timeoutsEspera, contagem: () => ({ gotos, esperas }) };
}

describe("abrirPaginaDaLista — painel que não renderizou é falha, não lista vazia", () => {
  it("o coletor antigo (catch vazio) devolvia sucesso; o novo lança erro nomeado", async () => {
    // Reprodução do coletor antigo: o catch vazio engolia o timeout e a lista
    // ficava vazia, pronta para virar `sem_novos` + `success`.
    const paginaAntiga = {
      goto: async () => {},
      waitForSelector: async () => {
        throw new Error("Timeout 30000ms exceeded");
      },
    };
    let listaAntiga: unknown[] = [];
    await paginaAntiga.waitForSelector().catch(() => {});
    listaAntiga = []; // DOM vazio -> pedidos: []
    expect(listaAntiga).toHaveLength(0);

    // O novo: duas tentativas e erro nomeado, nada de lista vazia silenciosa.
    const { pagina } = paginaFalsa({ falharEspera: 99 });
    await expect(abrirPaginaDaLista(pagina, "https://exemplo/pedidos")).rejects.toThrow(
      /mercos_leitura_falhou: painel de pedidos não renderizou/,
    );
  });

  it("repete uma vez com timeout maior antes de declarar erro", async () => {
    const { pagina, timeoutsEspera, contagem } = paginaFalsa({ falharEspera: 1 });
    const logs: string[] = [];

    const resultado = await abrirPaginaDaLista(pagina, "https://exemplo/pedidos", {
      log: (m: string) => logs.push(m),
    });

    expect(resultado).toEqual({ tentativas: 2 });
    expect(contagem()).toEqual({ gotos: 2, esperas: 2 });
    expect(timeoutsEspera).toEqual([TIMEOUT_PAINEL_MS, TIMEOUT_PAINEL_RETENTATIVA_MS]);
    expect(TIMEOUT_PAINEL_RETENTATIVA_MS).toBeGreaterThan(TIMEOUT_PAINEL_MS);
    expect(logs[0]).toMatch(/não renderizou/);
  });

  it("se a segunda tentativa falhar, o erro diz quantas tentativas e o timeout", async () => {
    const { pagina, contagem } = paginaFalsa({ falharEspera: 2 });
    const erro = await abrirPaginaDaLista(pagina, "https://exemplo/pedidos").catch((e) => e);
    expect(erro).toBeInstanceOf(Error);
    expect(erro.name).toBe("ErroDeLeituraDoMercos");
    expect(erro.motivo).toMatch(/painel de pedidos não renderizou/);
    expect(erro.message).toMatch(/2 tentativa\(s\)/);
    expect(contagem()).toEqual({ gotos: 2, esperas: 2 });
  });

  it("painel renderizado na primeira tentativa não gasta retentativa", async () => {
    const { pagina, contagem } = paginaFalsa({});
    await expect(abrirPaginaDaLista(pagina, "https://exemplo/pedidos")).resolves.toEqual({
      tentativas: 1,
    });
    expect(contagem()).toEqual({ gotos: 1, esperas: 1 });
  });
});

describe("classificarPaginaDaLista — vazio legítimo vs layout mudou", () => {
  it("painel renderizou com cartões: segue normalmente", () => {
    expect(classificarPaginaDaLista({ cartoes: 31, primeiraColeta: false })).toEqual({
      vazia: false,
    });
  });

  it("painel renderizou e o parser viu 0 cartões depois da 1ª importação: erro nomeado", () => {
    expect(() => classificarPaginaDaLista({ cartoes: 0, primeiraColeta: false })).toThrow(
      /mercos_leitura_falhou: layout do painel mudou/,
    );
  });

  it("primeira coleta ever com 0 cartões: success 0 documentado, não erro", () => {
    expect(classificarPaginaDaLista({ cartoes: 0, primeiraColeta: true })).toEqual({
      vazia: true,
      parouPor: "primeira_coleta_vazia",
    });
  });
});

describe("mutação: o catch vazio não pode voltar ao coletor", () => {
  it("coletar.mjs usa abrirPaginaDaLista e classificarPaginaDaLista", () => {
    expect(COLETOR).toContain('from "./leitura-da-lista.mjs"');
    expect(COLETOR).toContain("await abrirPaginaDaLista(pagina, url");
    expect(COLETOR).toContain("classificarPaginaDaLista({");
  });

  it("não existe waitForSelector do painel engolindo o erro com catch vazio", () => {
    // Mutação que reintroduz o defeito original: o regex casa com
    // `waitForSelector("#aba-pedidos-react-root", ...).catch(() => {})`.
    const catchVazioNoPainel =
      /waitForSelector\(\s*["'`]#aba-pedidos-react-root["'`][^;]*?\.catch\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/s;
    expect(COLETOR).not.toMatch(catchVazioNoPainel);
    expect(COLETOR).not.toMatch(/\.catch\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/);
    // E o seletor do painel só pode ser esperado pelo módulo novo.
    expect(COLETOR).not.toContain('waitForSelector("#aba-pedidos-react-root"');
  });

  it("erro de leitura sai com código != 0 e motivo nomeado no stderr", async () => {
    // A falha não pode terminar em finally + exit 0 (success).
    expect(COLETOR).toMatch(/console\.error\(`ERRO: \$\{motivo\}`\)/);
    expect(COLETOR).toContain("process.exitCode = 1");
    expect(COLETOR).toMatch(/catch \(err\)/);
  });
});

describe("health e status do worker", () => {
  const MAIN = readFileSync(join(RAIZ, "workers/mercos/main.mjs"), "utf8");
  const PARADA = readFileSync(join(RAIZ, "lib/mercos/importacao-parada.ts"), "utf8");

  it("o worker marca a run como error com motivo de leitura nomeado", () => {
    expect(MAIN).toMatch(/detalhe\.includes\("mercos_leitura_falhou"\)/);
    expect(MAIN).toContain('status: "error"');
  });

  it("o health trata a última importação em error como parada (nunca ok)", () => {
    expect(PARADA).toMatch(/ultimaConcluida\?\.status === "error"/);
    expect(PARADA).toContain('motivo: "A última importação do Mercos falhou."');
  });
});
