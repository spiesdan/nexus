import { describe, expect, it } from "vitest";

import { estadoDaPublicacao, pendenciasDaEquipe, seloDaRota } from "./publicacao";

/**
 * PUBLICAR A ROTA — a tabela que decide o que o botão faz.
 *
 * O gesto é irreversível e avisa cliente: a tela não pode oferecê-lo onde ele
 * não existe (carga na rua, carga concluída, carga vazia), nem esconder que
 * publicar com ordem pendente SALVA antes.
 */
describe("estado da publicação da rota", () => {
  it("carga montando, ordem salva: publicar direto", () => {
    expect(
      estadoDaPublicacao({ statusDaCarga: "montando", ordemMudou: false, paradas: 3 }),
    ).toEqual({ tipo: "publicar", precisaSalvar: false });
  });

  it("carga montando com proposta na tela: publicar SALVA antes", () => {
    // Sem isso o entregador receberia a ordem anterior — o defeito silencioso
    // que a tela de rota existe para evitar.
    expect(estadoDaPublicacao({ statusDaCarga: "montando", ordemMudou: true, paradas: 3 })).toEqual(
      { tipo: "publicar", precisaSalvar: true },
    );
  });

  it("já na rua: não se publica duas vezes", () => {
    expect(estadoDaPublicacao({ statusDaCarga: "em_rota", ordemMudou: true, paradas: 3 })).toEqual({
      tipo: "publicada",
    });
  });

  it("concluída vence em rota — o gesto não existe mais", () => {
    expect(
      estadoDaPublicacao({ statusDaCarga: "concluida", ordemMudou: false, paradas: 3 }),
    ).toEqual({ tipo: "encerrada" });
  });

  it("sem parada: não há o que publicar (o servidor recusaria com 422)", () => {
    // A ordem das regras importa: "vazia" vence "publicar", senão o botão
    // prometeria um envio que a rota recusa.
    expect(estadoDaPublicacao({ statusDaCarga: "montando", ordemMudou: false, paradas: 0 })).toEqual(
      { tipo: "vazia" },
    );
  });

  it("vazia também não passa por 'publicada' quando já está na rua", () => {
    // Carga em rota sem parada é estado anômalo, mas a resposta não pode ser
    // "publicada" com um botão de ação — e não pode ser "publicar".
    const e = estadoDaPublicacao({ statusDaCarga: "em_rota", ordemMudou: false, paradas: 0 });
    expect(e.tipo).toBe("vazia");
  });

  it("montando com ordem salva NÃO é publicada: rascunho não é rua", () => {
    // O defeito medido em 28/11/2026: salvar a ordem deixava `ordemMudou` falso
    // e o selo dizia "Publicada" com o botão "Publicar rota" ao lado.
    //
    // A armadilha é `rota_em`: `rota/ordem/route.ts` grava esse campo ao
    // SALVAR a ordem, ainda em `montando`. Por isso o selo não pode lê-lo —
    // a publicação é o status `em_rota`, com `started_at` carimbado pelo ato.
    // Este caso representa "ordem salva + rota_em preenchido": o status
    // continua `montando` e a tela tem de dizer Proposta.
    const entrada = { statusDaCarga: "montando", ordemMudou: false, paradas: 3 };
    expect(estadoDaPublicacao(entrada)).toEqual({ tipo: "publicar", precisaSalvar: false });
    expect(seloDaRota(entrada).chave).toBe("proposta");
  });

  it("em rota (started_at) é publicada: o selo não é 'Em andamento'", () => {
    const entrada = { statusDaCarga: "em_rota", ordemMudou: false, paradas: 3 };
    expect(estadoDaPublicacao(entrada)).toEqual({ tipo: "publicada" });
    expect(seloDaRota(entrada)).toEqual({ chave: "publicada", variante: "success" });
  });

  it("em rota com alteração depois da publicação continua publicada", () => {
    // `rota_em > started_at` = a ordem foi salva DEPOIS de a rota sair; o
    // aviso de alterações é da faixa, mas o selo não volta para Proposta.
    const entrada = { statusDaCarga: "em_rota", ordemMudou: true, paradas: 3 };
    expect(estadoDaPublicacao(entrada)).toEqual({ tipo: "publicada" });
    expect(seloDaRota(entrada).chave).toBe("publicada");
  });

  it("selo e botão nunca dizem 'Publicada' e 'Publicar' ao mesmo tempo", () => {
    const status = ["montando", "em_rota", "concluida"];
    const ordemMudou = [true, false];
    const paradas = [0, 3];
    for (const s of status) {
      for (const m of ordemMudou) {
        for (const n of paradas) {
          const entrada = { statusDaCarga: s, ordemMudou: m, paradas: n };
          const selo = seloDaRota(entrada);
          const pub = estadoDaPublicacao(entrada);
          expect(
            selo.chave === "publicada" && pub.tipo === "publicar",
            `coexistência em ${JSON.stringify(entrada)}`,
          ).toBe(false);
        }
      }
    }
  });
});

describe("pendências de equipe para publicar", () => {
  it.each([
    { rotulo: "sem nada", motorista: null, placa: null, esperado: ["motorista", "placa"] },
    { rotulo: "só placa", motorista: null, placa: "ABC1D23", esperado: ["motorista"] },
    { rotulo: "só motorista", motorista: "João", placa: null, esperado: ["placa"] },
    { rotulo: "equipe completa", motorista: "João", placa: "ABC1D23", esperado: [] },
  ])("$rotulo", ({ motorista, placa, esperado }) => {
    expect(pendenciasDaEquipe({ motorista, placa })).toEqual(esperado);
  });

  it("texto legado só com espaços não conta como preenchido", () => {
    expect(pendenciasDaEquipe({ motorista: "   ", placa: " " })).toEqual(["motorista", "placa"]);
  });
});
