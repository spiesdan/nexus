import { describe, expect, it } from "vitest";

import { montarMensagemCarta } from "@/lib/schemas/fiscal";

import { consolidarCartas, type EventoDeCarta } from "./cartas-da-lista";

function evento(over: Partial<EventoDeCarta> & { id: string }): EventoDeCarta {
  return {
    invoice_id: "nota-1",
    tipo: "carta_correcao",
    status: "registrada_local",
    protocolo: null,
    mensagem: montarMensagemCarta(1, "Corrigir o endereço de entrega"),
    created_at: "2026-12-10T18:00:00Z",
    invoices: { serie: "1", numero: 10 },
    ...over,
  };
}

describe("consolidarCartas", () => {
  it("a carta original recebe o status do resultado mais recente e mantém o id original", () => {
    const lista = consolidarCartas([
      evento({ id: "carta" }),
      evento({
        id: "resultado",
        tipo: "carta_correcao_resultado",
        status: "transmitida",
        protocolo: "242260000000001",
        created_at: "2026-12-10T18:01:00Z",
        invoices: null,
      }),
    ]);

    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({
      id: "carta",
      status: "transmitida",
      protocolo: "242260000000001",
    });
  });

  it("sem resultado, a carta continua registrada_local", () => {
    const lista = consolidarCartas([evento({ id: "carta" })]);
    expect(lista[0]?.status).toBe("registrada_local");
  });

  it("dois resultados: vale o mais recente", () => {
    const lista = consolidarCartas([
      evento({ id: "carta" }),
      evento({
        id: "erro",
        tipo: "carta_correcao_resultado",
        status: "erro",
        created_at: "2026-12-10T18:01:00Z",
      }),
      evento({
        id: "ok",
        tipo: "carta_correcao_resultado",
        status: "transmitida",
        protocolo: "242260000000002",
        created_at: "2026-12-10T18:02:00Z",
      }),
    ]);

    expect(lista[0]?.status).toBe("transmitida");
    expect(lista[0]?.protocolo).toBe("242260000000002");
  });

  it("o erro do resultado aparece com o motivo, não com o texto da carta", () => {
    const lista = consolidarCartas([
      evento({ id: "carta" }),
      evento({
        id: "erro",
        tipo: "carta_correcao_resultado",
        status: "erro",
        created_at: "2026-12-10T18:01:00Z",
        mensagem: montarMensagemCarta(1, "Corrigir o endereço de entrega", "SEFAZ [539]: rejeição"),
      }),
    ]);

    expect(lista[0]?.status).toBe("erro");
    expect(lista[0]?.mensagem).toContain("SEFAZ [539]");
    expect(lista[0]?.mensagem).not.toBe("Corrigir o endereço de entrega");
  });

  it("resultado de outra nota ou de outra sequência não contamina a carta", () => {
    const lista = consolidarCartas([
      evento({ id: "carta" }),
      evento({
        id: "outra-nota",
        invoice_id: "nota-2",
        tipo: "carta_correcao_resultado",
        status: "transmitida",
      }),
      evento({
        id: "outra-sequencia",
        tipo: "carta_correcao_resultado",
        status: "transmitida",
        mensagem: montarMensagemCarta(2, "Outra correção"),
      }),
    ]);

    expect(lista).toHaveLength(1);
    expect(lista[0]?.status).toBe("registrada_local");
  });

  it("resultado com mensagem ilegível é ignorado, sem quebrar a lista", () => {
    const lista = consolidarCartas([
      evento({ id: "carta" }),
      evento({
        id: "ilegivel",
        tipo: "carta_correcao_resultado",
        status: "transmitida",
        mensagem: "sem o formato esperado",
      }),
    ]);

    expect(lista[0]?.status).toBe("registrada_local");
  });
});
