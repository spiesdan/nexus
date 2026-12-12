/**
 * A TRAVA QUE DECIDE ANTES DE TRANSMITIR (#1225).
 *
 * A função é pura de propósito: a regra "esta situação permite este ato" é o
 * que a SEFAZ cobra e o que a operação sofre, e ela não precisa de banco,
 * certificado nem sidecar para ser provada. Cada caso abaixo é um estado que a
 * consulta do #1204 pode devolver.
 */
import { describe, expect, it } from "vitest";

import { decidirPelaSituacao } from "./trava-de-consulta";
import type { ResultadoConsulta } from "./consulta";

function leitura(cstat: string | null, extra: Partial<ResultadoConsulta> = {}): ResultadoConsulta {
  return {
    ok: true,
    erro: null,
    chave: "35260112345678000190550010000001231000001236",
    cstat,
    xmotivo: "motivo da SEFAZ",
    protocolo: "135260000000001",
    ...extra,
  };
}

describe("decidirPelaSituacao — reemitir", () => {
  it("217 (não consta) libera: é o retry normal de uma rejeição", () => {
    expect(decidirPelaSituacao("reemitir", leitura("217"))).toEqual({ decisao: "seguir" });
  });

  it("100 (autorizada) RECUSA: reemitir criaria uma segunda NF-e para o mesmo número", () => {
    const d = decidirPelaSituacao("reemitir", leitura("100"));
    expect(d.decisao).toBe("recusar");
    if (d.decisao !== "recusar") return;
    expect(d.codigo).toBe("fiscal_situacao_divergente");
    expect(d.status).toBe(409);
    expect(d.mensagem).toContain("cStat 100");
    expect(d.mensagem).toContain("AUTORIZADA");
  });

  it("101 (cancelada) e 110 (denegada) recusam", () => {
    for (const cstat of ["101", "135", "110", "301", "302"]) {
      const d = decidirPelaSituacao("reemitir", leitura(cstat));
      expect(d.decisao, cstat).toBe("recusar");
    }
  });

  it("leitura sem resposta legível recusa com upstream_unavailable (502), não com validação", () => {
    const d = decidirPelaSituacao("reemitir", {
      ok: false,
      erro: "Sidecar fiscal inalcançável ou fora do contrato.",
      chave: "35260112345678000190550010000001231000001236",
      cstat: null,
      xmotivo: null,
      protocolo: null,
    });
    expect(d.decisao).toBe("recusar");
    if (d.decisao !== "recusar") return;
    expect(d.codigo).toBe("upstream_unavailable");
    expect(d.status).toBe(502);
    expect(d.mensagem).toContain("nada foi transmitido");
  });

  it("cStat sem os três dígitos (resposta fora do contrato) recusa em 409", () => {
    const d = decidirPelaSituacao("reemitir", leitura(null));
    expect(d.decisao).toBe("recusar");
    if (d.decisao !== "recusar") return;
    expect(d.codigo).toBe("fiscal_situacao_divergente");
  });

  it("aceita o formato SEFAZ_ que o sidecar usa", () => {
    expect(decidirPelaSituacao("reemitir", leitura("SEFAZ_217"))).toEqual({ decisao: "seguir" });
  });
});

describe("decidirPelaSituacao — cancelar", () => {
  it("100 (autorizada) libera a transmissão", () => {
    expect(decidirPelaSituacao("cancelar", leitura("100"))).toEqual({ decisao: "seguir" });
  });

  it("217 (não consta) RECUSA com 409 e não transmite, nem fecha local", () => {
    // `invoices` não guarda o ambiente da nota: uma consulta feita no ambiente
    // errado devolve 217 para um documento vivo, e fechar local marcaria como
    // cancelado o que o fisco ainda reconhece.
    const d = decidirPelaSituacao("cancelar", leitura("217"));
    expect(d.decisao).toBe("recusar");
    if (d.decisao !== "recusar") return;
    expect(d.codigo).toBe("fiscal_situacao_divergente");
    expect(d.status).toBe(409);
    expect(d.mensagem).toContain("não a reconhece");
    expect(d.mensagem).toContain("ambiente fiscal");
  });

  it("101 (já cancelada no provedor) alinha o banco sem transmitir de novo", () => {
    const d = decidirPelaSituacao("cancelar", leitura("101"));
    expect(d.decisao).toBe("concluir_local");
    if (d.decisao !== "concluir_local") return;
    expect(d.motivo).toContain("cancelada no provedor");
  });

  it("110 (denegada) recusa: cancelamento não se aplica a documento denegado", () => {
    const d = decidirPelaSituacao("cancelar", leitura("110"));
    expect(d.decisao).toBe("recusar");
    if (d.decisao !== "recusar") return;
    expect(d.mensagem).toContain("DENEGADA");
  });
});

describe("decidirPelaSituacao — carta de correção", () => {
  it("100 libera", () => {
    expect(decidirPelaSituacao("carta_correcao", leitura("100"))).toEqual({ decisao: "seguir" });
  });

  it("101 recusa: não há o que corrigir em nota cancelada", () => {
    const d = decidirPelaSituacao("carta_correcao", leitura("101"));
    expect(d.decisao).toBe("recusar");
    if (d.decisao !== "recusar") return;
    expect(d.mensagem).toContain("CANCELADA");
  });

  it("217 recusa: a CC-e seria rejeitada por chave inexistente", () => {
    const d = decidirPelaSituacao("carta_correcao", leitura("217"));
    expect(d.decisao).toBe("recusar");
    if (d.decisao !== "recusar") return;
    expect(d.mensagem).toContain("não reconhece");
  });

  it("nunca devolve concluir_local: só o cancelamento tem esse desfecho", () => {
    for (const cstat of ["100", "101", "110", "217", "999"]) {
      expect(decidirPelaSituacao("carta_correcao", leitura(cstat)).decisao).not.toBe("concluir_local");
    }
  });
});
