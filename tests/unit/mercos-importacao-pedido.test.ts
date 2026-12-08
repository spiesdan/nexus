/**
 * P0 do import do Mercos (07/12/2026).
 *
 * O worker chamava `faltandoNoEnderecoDeEntrega()` sem importar a função: todo
 * pedido novo estourava `ReferenceError`, o laço morria inteiro e o run
 * terminava como `worker` — em produção, `orders_new=0` desde 04/12.
 *
 * Este arquivo guarda as três coisas que o hotfix prometeu:
 *
 * 1. **Um pedido novo grava `orders_new > 0`** — o caminho é exercitado com um
 *    admin falso, sem Supabase, e o contador é o MESMO objeto que vai para
 *    `mercos_import_runs`.
 * 2. **Identificador solto não volta** — todo módulo do worker que usa
 *    `faltandoNoEnderecoDeEntrega` tem de importá-la do módulo que a define.
 * 3. **Pedido sem endereço ENTRA** e volta com `semEndereco` — endereço não é critério de entrada.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  aplicarResultadoDaImportacao,
  importarPedidoNovo,
} from "../../workers/mercos/importar-pedido.mjs";

const RAIZ = process.cwd();
const DIR_WORKER = join(RAIZ, "workers/mercos");

const PEDIDO = {
  numero: 19999,
  cliente: { documento: "12345678000199", nome: "Cliente Exemplo" },
  endereco_cliente: {
    logradouro: "R. das Palmeiras",
    numero: "120",
    bairro: "Centro",
    cidade: "Joinville",
    uf: "SC",
    cep: "89201-420",
  },
  itens: [{ codigo: "A1", quantidade: 1, valor: 10 }],
};

function contagemZerada() {
  return { novos: 0, pulados: 0, itensNovos: 0, clientesNovos: 0, divergentes: 0 };
}

function adminFalso(respostas: Record<string, { data?: unknown; error?: { message: string } | null }>) {
  const chamadas: Array<{ nome: string; args: Record<string, unknown> }> = [];
  return {
    chamadas,
    rpc: async (nome: string, args: Record<string, unknown>) => {
      chamadas.push({ nome, args });
      return respostas[nome] ?? { data: null, error: null };
    },
  };
}

describe("um pedido novo grava orders_new > 0", () => {
  it("RPC inserted vira contagem.novos = 1 (o mesmo objeto que vira orders_new)", async () => {
    const admin = adminFalso({
      fn_importar_pedido_mercos: {
        data: { status: "inserted", items: 3, customer_created: true },
        error: null,
      },
    });
    const contagem = contagemZerada();
    const erros: Array<{ numero?: number; motivo: string }> = [];

    const resultado = await importarPedidoNovo({ admin, org: "org-1", pedido: PEDIDO, runId: "run-1" });
    aplicarResultadoDaImportacao(resultado, contagem, erros);

    expect(resultado.status).toBe("novo");
    expect(contagem.novos).toBe(1);
    expect(contagem.itensNovos).toBe(3);
    expect(contagem.clientesNovos).toBe(1);
    expect(erros).toEqual([]);
    // O pedido foi para o RPC com a organização explícita — nunca só o payload.
    const importacao = admin.chamadas.find((c) => c.nome === "fn_importar_pedido_mercos");
    expect(importacao?.args.p_org).toBe("org-1");
    expect(importacao?.args.p_pedido).toBe(PEDIDO);
  });

  it("pedido novo SEM logradouro ENTRA e vira semEndereco (não é recusa)", async () => {
    const admin = adminFalso({
      fn_importar_pedido_mercos: {
        data: { status: "inserted", items: 1, customer_created: false },
        error: null,
      },
    });
    const contagem = contagemZerada();
    const erros: Array<{ numero?: number; motivo: string }> = [];

    const resultado = await importarPedidoNovo({
      admin,
      org: "org-1",
      pedido: { numero: 19891, cliente: {}, endereco_cliente: {} },
    });
    aplicarResultadoDaImportacao(resultado, contagem, erros);

    // O pedido real entra; a falta de endereço é aviso para a tela/gate.
    expect(resultado.status).toBe("novo");
    if (resultado.status !== "novo") throw new Error("esperava novo");
    expect(resultado.semEndereco).toContain("logradouro");
    expect(contagem.novos).toBe(1);
    expect(erros).toEqual([]);
    expect(admin.chamadas.find((c) => c.nome === "fn_importar_pedido_mercos")).toBeDefined();
  });

  it("falha do RPC vira erro com número e motivo, sem derrubar a contagem", async () => {
    const admin = adminFalso({
      fn_importar_pedido_mercos: { data: null, error: { message: "conexão caiu" } },
    });
    const contagem = contagemZerada();
    const erros: Array<{ numero?: number; motivo: string }> = [];

    const resultado = await importarPedidoNovo({ admin, org: "org-1", pedido: PEDIDO });
    aplicarResultadoDaImportacao(resultado, contagem, erros);

    expect(resultado.status).toBe("erro");
    expect(contagem.novos).toBe(0);
    expect(erros).toEqual([{ numero: PEDIDO.numero, motivo: "conexão caiu" }]);
  });

  it("resultado desconhecido não inventa pedido criado", async () => {
    const admin = adminFalso({ fn_importar_pedido_mercos: { data: { status: "???" }, error: null } });
    const contagem = contagemZerada();
    const erros: Array<{ numero?: number; motivo: string }> = [];

    const resultado = await importarPedidoNovo({ admin, org: "org-1", pedido: PEDIDO });
    aplicarResultadoDaImportacao(resultado, contagem, erros);

    expect(resultado.status).toBe("inesperado");
    expect(contagem.novos).toBe(0);
    expect(erros[0]!.numero).toBe(PEDIDO.numero);
  });
});

describe("identificador solto não volta", () => {
  it("todo módulo do worker que usa faltandoNoEnderecoDeEntrega a importa do módulo que a define", () => {
    const arquivos = readdirSync(DIR_WORKER).filter((f) => f.endsWith(".mjs"));
    const usam = arquivos.filter((f) => {
      if (f === "endereco-cliente.mjs") return false; // é quem define
      return readFileSync(join(DIR_WORKER, f), "utf8").includes("faltandoNoEnderecoDeEntrega(");
    });

    // Controle positivo: se o helper sair do worker, o teste não pode passar
    // por vacuidade.
    expect(usam.length).toBeGreaterThan(0);

    for (const arquivo of usam) {
      const fonte = readFileSync(join(DIR_WORKER, arquivo), "utf8");
      expect(
        /import\s*\{[^}]*faltandoNoEnderecoDeEntrega[^}]*\}\s*from\s*["']\.\/endereco-cliente\.mjs["']/.test(
          fonte,
        ),
        `${arquivo} usa faltandoNoEnderecoDeEntrega sem importá-la de ./endereco-cliente.mjs — foi exatamente o defeito do run de 07/12`,
      ).toBe(true);
    }
  });

  it("o laço do main isola erro por pedido", () => {
    const fonte = readFileSync(join(DIR_WORKER, "main.mjs"), "utf8");
    // A guarda é a forma do laço: o bloco de UM pedido dentro de try/catch, com
    // o erro virando linha do relatório. Sem isso, um bug em um pedido volta a
    // matar o run inteiro.
    expect(fonte).toMatch(/try \{\s*\n\s*const existente = numero <= maiorNumero;/);
    expect(fonte).toMatch(/\} catch \(err\) \{\s*\n\s*erros\.push\(\{ numero, motivo:/);
  });
});
