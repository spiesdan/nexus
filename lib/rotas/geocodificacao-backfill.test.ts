import { describe, expect, it } from "vitest";

import {
  carregarContatosDasCargasExcluidas,
  classificarItem,
  contarDestinos,
  estimativaMinutos,
  itensDeContatosDoBackfill,
  resumoDoBackfill,
  type ItemDoBackfill,
  type LinhaContatoParaBackfill,
} from "./geocodificacao-backfill";

function item(over: Partial<ItemDoBackfill> = {}): ItemDoBackfill {
  return {
    tipo: "contato",
    id: "c1",
    organization_id: "org-1",
    endereco: null,
    partes: { logradouro: "Rua Marechal Deodoro", cidade: "Mafra", uf: "SC" },
    latitude: null,
    longitude: null,
    geo_status: "pendente",
    geo_fonte: null,
    ...over,
  };
}

describe("plano do backfill", () => {
  it("contato completo e pendente é geocodificável", () => {
    expect(classificarItem(item()).situacao).toBe("geocodificar");
  });

  it("pino manual/entrada é travado — backfill não desfaz trabalho de campo", () => {
    expect(classificarItem(item({ geo_fonte: "manual" })).situacao).toBe("travado");
    expect(classificarItem(item({ entrada_id: "e1" })).situacao).toBe("travado");
  });

  it("pino já ok é resolvido (retomada não repete)", () => {
    expect(
      classificarItem(item({ latitude: -26, longitude: -50, geo_status: "ok" })).situacao,
    ).toBe("resolvido");
  });

  it("incompleto não vira consulta e diz o campo que falta", () => {
    const c = classificarItem(item({ partes: { logradouro: "Rodovia BR 476" } }));
    expect(c.situacao).toBe("incompleto");
    expect(c.campos_faltando).toEqual(["cidade"]);
    expect(c.motivo).toContain("cidade");
  });

  it("destino avulso com linha completa é geocodificável", () => {
    const c = classificarItem(
      item({
        tipo: "destino",
        id: "d1",
        endereco: "RUA GUSTAVO SCHUARTZ, 80 — CENTRO, PAULA FREITAS/PR",
        partes: { numero_end: "80" },
      }),
    );
    expect(c.situacao).toBe("geocodificar");
  });

  it("o resumo separa por tipo e não esconde os incompletos", () => {
    const r = resumoDoBackfill([
      item(),
      item({ id: "c2", geo_status: "ok", latitude: -26, longitude: -50 }),
      item({ id: "c3", partes: {} }),
      item({ id: "d1", tipo: "destino", geo_fonte: "manual" }),
    ]);
    expect(r.total).toBe(4);
    expect(r.por_tipo).toEqual({ contato: 3, destino: 1 });
    expect(r.geocodificar).toBe(1);
    expect(r.travados).toBe(1);
    expect(r.incompletos).toBe(1);
    expect(r.resolvidos).toBe(1);
    expect(r.exemplos_incompletos[0]!.id).toBe("c3");
  });

  it("estimativa usa o ritmo declarado, não uma promessa", () => {
    expect(estimativaMinutos(0, 1100)).toBe(0);
    expect(estimativaMinutos(60, 1100)).toBe(2);
  });
});

describe("contagem do universo de destinos (o aceite)", () => {
  it("separa 183 sem coordenada em completos, incompletos e travados", () => {
    const itens = [
      // 2 completos sem coordenada: geocodificáveis
      item({ tipo: "destino", id: "d1", endereco: "RUA A — CENTRO, MAFRA/SC", partes: {} }),
      item({ tipo: "destino", id: "d2", endereco: "RUA B — CENTRO, MAFRA/SC", partes: {} }),
      // 1 incompleto sem coordenada
      item({ tipo: "destino", id: "d3", endereco: "RODOVIA SC-477, 892", partes: {} }),
      // 1 completo com coordenada (não entra no "sem coordenada")
      item({
        tipo: "destino",
        id: "d4",
        endereco: "RUA C — CENTRO, MAFRA/SC",
        partes: {},
        latitude: -26,
        longitude: -50,
        geo_status: "ok",
      }),
      // 1 travado sem coordenada (manual)
      item({ tipo: "destino", id: "d5", endereco: "RUA D — CENTRO, MAFRA/SC", partes: {}, geo_fonte: "manual" }),
    ];
    const c = contarDestinos(itens);
    expect(c.total).toBe(5);
    expect(c.sem_coordenada).toBe(4);
    expect(c.sem_coordenada_completos).toBe(3);
    expect(c.sem_coordenada_incompletos).toBe(1);
    expect(c.sem_coordenada_travados).toBe(1);
    expect(c.sem_coordenada_geocodificaveis).toBe(2);
  });
});


describe("--alvo contatos + --excluir-carga (carga 087 intocada)", () => {
  const ORG = "4bc721ce-157a-41b9-97ae-ba633650859c";
  const CARGA_087 = "075f5d89-ad38-4cd1-ae98-51c1bcfe6e9a";
  const CONTATO_087 = "11111111-1111-4111-8111-111111111111";
  const CONTATO_OUTRO = "22222222-2222-4222-8222-222222222222";

  function contato(id: string): LinhaContatoParaBackfill {
    return {
      id,
      organization_id: ORG,
      logradouro: "Rua X",
      numero_end: "10",
      complemento: null,
      bairro: "Centro",
      cidade: "Mafra",
      uf: "SC",
      cep: "89300000",
      latitude: null,
      longitude: null,
      geo_status: "pendente",
      geo_fonte: null,
    };
  }

  function adminFalso(tabelas: Record<string, Record<string, unknown>[]>) {
    const chamadas: { tabela: string; coluna: string; valores: unknown[]; eq: [string, unknown][] }[] = [];
    const cliente = {
      from(tabela: string) {
        const ctx = { tabela, coluna: "", valores: [] as unknown[], eq: [] as [string, unknown][] };
        const q: Record<string, unknown> = {};
        q.select = () => q;
        q.in = (coluna: string, valores: unknown[]) => {
          ctx.coluna = coluna;
          ctx.valores = valores;
          return q;
        };
        q.eq = (coluna: string, valor: unknown) => {
          ctx.eq.push([coluna, valor]);
          return q;
        };
        q.then = (ok: (v: unknown) => unknown) => {
          chamadas.push({ tabela, coluna: ctx.coluna, valores: ctx.valores, eq: [...ctx.eq] });
          const linhas = (tabelas[tabela] ?? []).filter((l) =>
            ctx.eq.every(([c, v]) => l[c] === v) && ctx.valores.includes(l[ctx.coluna]),
          );
          return Promise.resolve({ data: linhas, error: null }).then(ok);
        };
        return q;
      },
    };
    return { cliente, chamadas };
  }

  it("carrega os contatos dos pedidos embarcados na carga excluída", async () => {
    const { cliente, chamadas } = adminFalso({
      shipment_orders: [
        { shipment_id: CARGA_087, organization_id: ORG, order_id: "pedido-087" },
        { shipment_id: "outra-carga", organization_id: ORG, order_id: "pedido-outro" },
      ],
      commercial_orders: [
        { id: "pedido-087", organization_id: ORG, contact_id: CONTATO_087 },
        { id: "pedido-outro", organization_id: ORG, contact_id: CONTATO_OUTRO },
      ],
    });
    const excluidos = await carregarContatosDasCargasExcluidas(cliente, ORG, [CARGA_087]);
    expect([...excluidos]).toEqual([CONTATO_087]);
    expect(chamadas[0]).toMatchObject({
      tabela: "shipment_orders",
      coluna: "shipment_id",
      valores: [CARGA_087],
      eq: [["organization_id", ORG]],
    });
  });

  it("o alvo contatos ignora o contato da carga excluída e mantém os demais", async () => {
    const { cliente } = adminFalso({
      shipment_orders: [{ shipment_id: CARGA_087, organization_id: ORG, order_id: "pedido-087" }],
      commercial_orders: [{ id: "pedido-087", organization_id: ORG, contact_id: CONTATO_087 }],
    });
    const excluidos = await carregarContatosDasCargasExcluidas(cliente, ORG, [CARGA_087]);
    const plano = itensDeContatosDoBackfill(
      [contato(CONTATO_087), contato(CONTATO_OUTRO)],
      excluidos,
    );
    expect(plano.ignorados).toBe(1);
    expect(plano.itens.map((i) => i.id)).toEqual([CONTATO_OUTRO]);
  });

  it("sem --excluir-carga não exclui contato nenhum", async () => {
    const { cliente, chamadas } = adminFalso({});
    const excluidos = await carregarContatosDasCargasExcluidas(cliente, ORG, []);
    expect(excluidos.size).toBe(0);
    expect(chamadas).toHaveLength(0);
  });
});
