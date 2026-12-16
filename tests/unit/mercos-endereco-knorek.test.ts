/**
 * REGRESSÃO KNOREK × BILL EM FRAIBURGO (15/12/2026).
 *
 * O endereço da BILL (AVENIDA MICHELE SIMONETTI 357, 89580-000, FRAIBURGO/SC)
 * chegou a contatos da Knorek (Irati/PR) porque o enriquecimento lia sempre a
 * mesma ficha e mandava a UF dela no payload do pedido. Estes testes provam que
 * payload legado/cruzado não sobrevive à normalização e que o pedido novo não
 * chama o enriquecimento com o endereço errado.
 */
import { describe, expect, it } from "vitest";

import {
  aplicarResultadoDaImportacao,
  importarPedidoNovo,
} from "../../workers/mercos/importar-pedido.mjs";
import { normalizar } from "../../workers/mercos/normalizar-pedido.mjs";

// Documento de teste na máscara registrada da Knorek (0637…1948): miolo
// zerado de propósito, não é o CNPJ real.
const DOC_KNOREK = "06370000000148";
const DOC_KNOREK_FORMATADO = "06.370.000/0001-48";
const DOC_BILL = "35.233.142/0001-83";

const ENDERECO_BILL = {
  logradouro: "AVENIDA MICHELE SIMONETTI",
  numero_end: "357",
  complemento: null,
  bairro: "SAO MIGUEL",
  cep: "89580-000",
  cidade: "FRAIBURGO",
  uf: "SC",
};

function linhaDoPedidoKnorek(endereco: Record<string, unknown> | null = null): string {
  return JSON.stringify({
    numero: 19768,
    status_lista: "Concluído",
    data_emissao: "15/12/2026",
    bate: true,
    total_cents: 1000,
    soma_itens_cents: 1000,
    cliente: {
      razao: "KNOREK",
      fantasia: "KNOREK",
      documento: DOC_KNOREK_FORMATADO,
      telefone: "(42) 99999-0000",
      cidade: "Irati, PR",
      endereco,
    },
    itens: [
      {
        codigo: "A",
        descricao: "ITEM A",
        quantidade: 1,
        preco_liq: "10,00",
        subtotal: "10,00",
      },
    ],
  });
}

function pedidoNormalizado(endereco: Record<string, unknown> | null = null) {
  const r = normalizar(linhaDoPedidoKnorek(endereco));
  if (!("pedido" in r)) throw new Error(`normalização falhou: ${r.erro}`);
  return r.pedido;
}

describe("Knorek (0637…1948) não herda o endereço/UF da BILL", () => {
  it("ficha da BILL com documento cruzado é descartada e a UF vem nula do pedido", () => {
    const pedido = pedidoNormalizado({ ...ENDERECO_BILL, documento: "35233142000183" });
    expect(pedido.cliente.cidade).toBe("Irati, PR");
    expect(pedido.cliente.uf).toBeNull();
    expect(pedido.cliente.logradouro).toBeNull();
    expect(pedido.cliente.cep).toBeNull();
    expect(pedido.endereco_cliente).toBeNull();
    const texto = JSON.stringify(pedido);
    expect(texto).not.toContain("MICHELE SIMONETTI");
    expect(texto).not.toContain("89580-000");
    expect(texto).not.toContain("FRAIBURGO");
    expect(texto).not.toContain('"uf":"SC"');
  });

  it("endereço sem a prova do documento (payload legado do cache) também é descartado", () => {
    const pedido = pedidoNormalizado({ ...ENDERECO_BILL });
    expect(pedido.endereco_cliente).toBeNull();
    expect(JSON.stringify(pedido)).not.toContain("MICHELE SIMONETTI");
  });

  it("fichavalidada da Knorek entra sem UF (a UF continua vindo do pedido)", () => {
    const daKnorek = {
      logradouro: "RUA DA KNOREK",
      numero_end: "100",
      complemento: null,
      bairro: "CENTRO",
      cep: "84500-000",
      cidade: "IRATI",
      uf: "PR",
      documento: DOC_KNOREK,
    };
    const pedido = pedidoNormalizado(daKnorek);
    expect(pedido.cliente.uf).toBeNull();
    expect(pedido.endereco_cliente).toEqual({
      logradouro: "RUA DA KNOREK",
      numero_end: "100",
      complemento: null,
      bairro: "CENTRO",
      cep: "84500-000",
      cidade: "IRATI",
      uf: null,
    });
  });

  it("pedido novo da Knorek não chama o enriquecimento com o endereço da BILL", async () => {
    const pedido = pedidoNormalizado({ ...ENDERECO_BILL, documento: DOC_BILL });
    const chamadas: Array<{ nome: string; args: Record<string, unknown> }> = [];
    const admin = {
      rpc: async (nome: string, args: Record<string, unknown>) => {
        chamadas.push({ nome, args });
        if (nome === "fn_importar_pedido_mercos") {
          return { data: { status: "inserted", items: 1, customer_created: true }, error: null };
        }
        return { data: null, error: null };
      },
    };
    const contagem = { novos: 0, pulados: 0, itensNovos: 0, clientesNovos: 0, divergentes: 0 };
    const erros: Array<{ numero?: number; motivo: string }> = [];

    const resultado = await importarPedidoNovo({
      admin,
      org: "org-1",
      pedido,
      runId: "run-knorek",
    });
    aplicarResultadoDaImportacao(resultado, contagem, erros);

    expect(resultado.status).toBe("novo");
    expect(contagem.novos).toBe(1);
    expect(chamadas.map((c) => c.nome)).toEqual(["fn_importar_pedido_mercos"]);
    const enviado = chamadas[0]!.args.p_pedido as Record<string, unknown>;
    const texto = JSON.stringify(enviado);
    expect(texto).not.toContain("MICHELE SIMONETTI");
    expect(texto).not.toContain("89580-000");
    expect(texto).not.toContain("FRAIBURGO");
    expect((enviado.cliente as Record<string, unknown>).uf).toBeNull();
  });

  it("pedido existente (sync) recebe o mesmo payload normalizado, sem endereço da BILL", () => {
    const pedido = pedidoNormalizado({ ...ENDERECO_BILL, documento: DOC_BILL });
    // O laço do main passa este payload para fn_sincronizar_pedido_mercos:
    // não há endereço_cliente nem uf de ficha no que o banco recebe.
    expect(pedido.endereco_cliente).toBeNull();
    expect(pedido.cliente.uf).toBeNull();
    expect(JSON.stringify(pedido)).not.toContain("MICHELE SIMONETTI");
  });
});
