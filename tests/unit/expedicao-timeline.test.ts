/**
 * TIMELINE DA CARGA (B1-2) — montagem pura, sem banco.
 *
 * O que este arquivo congela: três fontes rotuladas, estado só sem auditoria
 * equivalente, lacuna inicial explícita, ordenação/limite com `tem_mais`,
 * whitelist sem PII e nunca inventar ator/evento.
 */
import { describe, expect, it } from "vitest";

import {
  LIMITACOES_TIMELINE,
  type AuditoriaCarregada,
  type CargaTimeline,
  type DestinoTimeline,
  type EventoEventLogTimeline,
  type FechamentoTimeline,
  type ItemTimeline,
  type ProvaTimeline,
  type AvisoTimeline,
  montarTimelineDaCarga,
  normalizarEventoAuditoria,
  sanitizarDetalhes,
} from "@/lib/expedicao/timeline";

const CARGA_ID = "11111111-1111-4111-8111-111111111111";
const PEDIDO_ID = "22222222-2222-4222-8222-222222222222";
const ITEM_ID = "33333333-3333-4333-8333-333333333333";
const DEST_ID = "44444444-4444-4444-8444-444444444444";
const PROVA_ID = "55555555-5555-4555-8555-555555555555";
const FECH_ID = "66666666-6666-4666-8666-666666666666";
const AVISO_ID = "77777777-7777-4777-8777-777777777777";
const USER_FULL = "88888888-8888-4888-8888-888888888888";
const EV_LOG_ID = "99999999-9999-4999-8999-999999999999";

const CARGA: CargaTimeline = {
  id: CARGA_ID,
  numero: 123,
  status: "em_rota",
  created_at: "2026-12-25T10:00:00.000Z",
  created_by: USER_FULL,
  started_at: "2026-12-25T11:00:00.000Z",
  started_by: USER_FULL,
  finished_at: null,
  rota_versao: 3,
  rota_versao_confirmada: 3,
  rota_confirmada_em: "2026-12-25T11:02:00.000Z",
};

function auditEvent(
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: `audit:${CARGA_ID}`,
    em: "2026-12-25T10:00:01.000Z",
    tipo: "shipment.created",
    fonte: "auditoria",
    ator: { user_id: USER_FULL, nome: "João" },
    resource: { tipo: "shipments", id: CARGA_ID },
    local: null,
    evidencia: null,
    detalhes: { status: "montando", numero: 123 },
    ...over,
  };
}

function auditoria(eventos: unknown[], over: Partial<AuditoriaCarregada> = {}) {
  return {
    eventos,
    total: eventos.length,
    primeiro_em: "2026-12-25T10:00:01.000Z",
    ...over,
  } satisfies AuditoriaCarregada;
}

function base(over: Partial<Parameters<typeof montarTimelineDaCarga>[0]> = {}) {
  return {
    // Base sem marcos de estado não auditados: cada teste liga o que mede.
    carga: {
      ...CARGA,
      started_at: null,
      started_by: null,
      rota_confirmada_em: null,
    },
    itens: [] as ItemTimeline[],
    destinos: [] as DestinoTimeline[],
    provas: [] as ProvaTimeline[],
    fechamentos: [] as FechamentoTimeline[],
    avisos: [] as AvisoTimeline[],
    auditoria: auditoria([
      auditEvent(),
      auditEvent({
        id: `audit:rota-${CARGA_ID}`,
        em: "2026-12-25T11:00:02.000Z",
        tipo: "shipment.rota.iniciada",
      }),
    ]),
    eventLog: [] as EventoEventLogTimeline[],
    fontes: ["auditoria", "event_log", "estado"] as const,
    limite: 100,
    ordem: "asc" as const,
    ...over,
  };
}

describe("normalização/projeção da auditoria", () => {
  it("descarta IP, UA, request_id, metadata bruta, e-mail e telefone", () => {
    const bruto = auditEvent({
      ator: {
        user_id: USER_FULL,
        nome: "João",
        email: "joao@cliente.test",
        telefone: "41999998888",
      },
      actor_ip: "203.0.113.9",
      actor_user_agent: "Mozilla/5.0",
      request_id: "req-segredo",
      metadata: { status: "montando", email: "segredo@x" },
      detalhes: {
        status_antes: "montando",
        status_depois: "em_rota",
        destino: "Canoinhas/SC",
        motivo: "cliente_ausente",
        versao: 3,
        email: "segredo@x",
        telefone: "41999998888",
        actor_ip: "203.0.113.9",
        metadata: { bruta: true },
      },
    });
    const ev = normalizarEventoAuditoria(bruto)!;
    expect(ev.ator).toEqual({ user_id: USER_FULL, nome: "João" });
    expect(ev.detalhes).toEqual({
      status_antes: "montando",
      status_depois: "em_rota",
      destino: "Canoinhas/SC",
      motivo: "cliente_ausente",
      versao: 3,
    });
    const serializado = JSON.stringify(ev);
    for (const proibido of [
      "203.0.113.9",
      "Mozilla",
      "req-segredo",
      "segredo@x",
      "41999998888",
      "actor_ip",
      "request_id",
      "metadata",
    ]) {
      expect(serializado).not.toContain(proibido);
    }
    expect(ev.local).toBeNull();
    expect(ev.evidencia).toBeNull();
  });

  it("sanitizarDetalhes só aceita chaves da whitelist e valores simples", () => {
    expect(
      sanitizarDetalhes({
        status: "montando",
        campos: ["motorista_nome", "placa"],
        camposComObjeto: [{ x: 1 }],
        objeto: { a: 1 },
        nulo: null,
      }),
    ).toEqual({ status: "montando", campos: ["motorista_nome", "placa"] });
  });
});

describe("fontes e deduplicação", () => {
  it("eventos de auditoria saem como fonte auditoria, com resource e detalhes", () => {
    const r = montarTimelineDaCarga(base());
    expect(r.cobertura.origens).toEqual(["auditoria", "event_log", "estado"]);
    expect(r.cobertura.auditoria_disponivel).toBe(true);
    expect(r.cobertura.primeiro_evento_em).toBe("2026-12-25T10:00:01.000Z");
    expect(r.eventos.map((e) => e.fonte)).toEqual(["auditoria", "auditoria"]);
    expect(r.eventos[0]?.tipo).toBe("shipment.created");
    expect(r.eventos[0]?.resource).toEqual({ tipo: "shipments", id: CARGA_ID });
    expect(r.eventos[0]?.detalhes).toEqual({ status: "montando", numero: 123 });
    expect(r.cobertura.limitacoes).toEqual(LIMITACOES_TIMELINE);
    expect(r.lacunas).toEqual([]);
    expect(r.cobertura.lacuna_inicial).toEqual({ de: null, ate: null, motivo: null });
  });

  it("estado não repete transição que já tem auditoria equivalente", () => {
    const r = montarTimelineDaCarga(
      base({
        itens: [
          {
            id: ITEM_ID,
            order_id: PEDIDO_ID,
            status: "entregue",
            separado_em: "2026-12-25T10:10:00.000Z",
            separado_por: USER_FULL,
            entregue_em: "2026-12-25T12:00:00.000Z",
            entregue_lat: -26.17,
            entregue_lng: -50.39,
            motivo: null,
          },
        ],
        auditoria: auditoria([
          auditEvent(),
          auditEvent({
            id: `audit:sep-${ITEM_ID}`,
            em: "2026-12-25T10:10:01.000Z",
            tipo: "shipment_order.separado",
            resource: { tipo: "shipment_orders", id: ITEM_ID },
          }),
          auditEvent({
            id: `audit:status-${ITEM_ID}`,
            em: "2026-12-25T12:00:01.000Z",
            tipo: "shipment_order.status",
            resource: { tipo: "shipment_orders", id: ITEM_ID },
          }),
        ]),
      }),
    );
    expect(r.eventos.some((e) => e.fonte === "estado")).toBe(false);
  });

  it("sem auditoria equivalente, estado emite os marcos reais e nunca inventa ator", () => {
    const r = montarTimelineDaCarga(
      base({
        carga: CARGA,
        itens: [
          {
            id: ITEM_ID,
            order_id: PEDIDO_ID,
            status: "entregue",
            separado_em: "2026-12-25T10:10:00.000Z",
            separado_por: null,
            entregue_em: "2026-12-25T12:00:00.000Z",
            entregue_lat: -26.17,
            entregue_lng: -50.39,
            motivo: null,
          },
        ],
        destinos: [
          {
            id: DEST_ID,
            entrada_confirmada_em: "2026-12-25T11:58:00.000Z",
            entrada_confirmada_por: USER_FULL,
          },
        ],
        provas: [
          {
            id: PROVA_ID,
            order_id: PEDIDO_ID,
            created_at: "2026-12-25T12:00:02.000Z",
            created_by: USER_FULL,
          },
        ],
        fechamentos: [
          {
            id: FECH_ID,
            conferido_em: "2026-12-25T13:00:00.000Z",
            updated_at: "2026-12-25T13:00:00.000Z",
            conferente_user_id: USER_FULL,
          },
        ],
        avisos: [
          {
            id: AVISO_ID,
            order_id: PEDIDO_ID,
            status: "enviado",
            sent_at: "2026-12-25T11:05:00.000Z",
          },
        ],
        auditoria: auditoria([]),
      }),
    );
    const porTipo = new Map(r.eventos.map((e) => [e.tipo, e]));
    for (const tipo of [
      "carga_criada",
      "pedido_separado",
      "pedido_entregue",
      "entrada_confirmada",
      "rota_confirmada_pelo_motorista",
      "comprovante",
      "fechamento_salvo",
      "rota_iniciada",
      "aviso_enviado",
    ]) {
      expect(porTipo.has(tipo), `falta ${tipo}`).toBe(true);
      expect(porTipo.get(tipo)?.fonte).toBe("estado");
    }
    expect(porTipo.get("carga_criada")?.ator).toEqual({ user_id: USER_FULL, nome: null });
    expect(porTipo.get("pedido_separado")?.ator).toEqual({ user_id: null, nome: null });
    expect(porTipo.get("rota_confirmada_pelo_motorista")?.detalhes).toEqual({ versao: 3 });
    expect(porTipo.get("pedido_entregue")?.detalhes).toEqual({
      order_id: PEDIDO_ID,
      latitude: -26.17,
      longitude: -50.39,
    });
    expect(porTipo.get("comprovante")?.resource).toEqual({
      tipo: "shipment_proofs",
      id: PROVA_ID,
    });
    expect(porTipo.get("aviso_enviado")?.detalhes).toEqual({ order_id: PEDIDO_ID });
    // "Sistema" não existe: ator ausente é null, nunca um nome fabricado.
    expect(JSON.stringify(r.eventos)).not.toContain("Sistema");
  });

  it("event_log só entra para destino da carga como pedido técnico de geocodificação", () => {
    const r = montarTimelineDaCarga(
      base({
        destinos: [{ id: DEST_ID, entrada_confirmada_em: null }],
        eventLog: [
          {
            id: EV_LOG_ID,
            created_at: "2026-12-25T10:30:00.000Z",
            event_type: "shipment.geocode_requested",
            entity_kind: "shipment_destination",
            entity_id: DEST_ID,
            payload: { destination_id: DEST_ID, telefone: "41999998888" },
          },
          {
            id: "outro-destino",
            created_at: "2026-12-25T10:31:00.000Z",
            event_type: "shipment.geocode_requested",
            entity_kind: "shipment_destination",
            entity_id: "00000000-0000-4000-8000-000000000000",
          },
          {
            id: "tipo-errado",
            created_at: "2026-12-25T10:32:00.000Z",
            event_type: "shipment.updated",
            entity_kind: "shipment_destination",
            entity_id: DEST_ID,
          },
        ],
      }),
    );
    const ev = r.eventos.find((e) => e.fonte === "event_log");
    expect(ev).toMatchObject({
      id: `event:${EV_LOG_ID}`,
      tipo: "geocodificacao_solicitada",
      resource: { tipo: "shipment_destinations", id: DEST_ID },
      detalhes: { destination_id: DEST_ID },
    });
    expect(JSON.stringify(ev)).not.toContain("41999998888");
    expect(r.eventos.filter((e) => e.fonte === "event_log")).toHaveLength(1);
  });

  it("fontes filtra a saída e cobertura.origens", () => {
    const r = montarTimelineDaCarga(
      base({
        fontes: ["estado"],
        auditoria: null,
        eventLog: [
          {
            id: EV_LOG_ID,
            created_at: "2026-12-25T10:30:00.000Z",
            event_type: "shipment.geocode_requested",
            entity_kind: "shipment_destination",
            entity_id: DEST_ID,
          },
        ],
        destinos: [{ id: DEST_ID, entrada_confirmada_em: null }],
      }),
    );
    expect(r.cobertura.origens).toEqual(["estado"]);
    expect(r.cobertura.auditoria_disponivel).toBe(false);
    expect(r.eventos.every((e) => e.fonte === "estado")).toBe(true);
  });
});

describe("lacuna inicial", () => {
  it("sem auditoria: lacuna de created_at até null com motivo", () => {
    const r = montarTimelineDaCarga(base({ auditoria: auditoria([], { primeiro_em: null }) }));
    expect(r.cobertura.lacuna_inicial).toEqual({
      de: CARGA.created_at,
      ate: null,
      motivo: "sem_evento_registrado_no_periodo",
    });
    expect(r.lacunas).toHaveLength(1);
    expect(r.cobertura.primeiro_evento_em).toBeNull();
  });

  it("primeiro audit depois da tolerância de 5s marca lacuna; dentro dela não", () => {
    const comLacuna = montarTimelineDaCarga(
      base({
        auditoria: auditoria([auditEvent({ em: "2026-12-25T10:00:10.000Z" })], {
          primeiro_em: "2026-12-25T10:00:10.000Z",
        }),
      }),
    );
    expect(comLacuna.cobertura.lacuna_inicial).toEqual({
      de: "2026-12-25T10:00:00.000Z",
      ate: "2026-12-25T10:00:10.000Z",
      motivo: "sem_evento_registrado_no_periodo",
    });
    expect(comLacuna.lacunas).toHaveLength(1);

    const semLacuna = montarTimelineDaCarga(
      base({
        auditoria: auditoria([auditEvent({ em: "2026-12-25T10:00:05.000Z" })], {
          primeiro_em: "2026-12-25T10:00:05.000Z",
        }),
      }),
    );
    expect(semLacuna.cobertura.lacuna_inicial).toEqual({ de: null, ate: null, motivo: null });
    expect(semLacuna.lacunas).toEqual([]);
  });
});

describe("ordem, limite e corte explícito", () => {
  const eventos = [
    auditEvent({ id: "audit:c", em: "2026-12-25T10:00:03.000Z" }),
    auditEvent({ id: "audit:a", em: "2026-12-25T10:00:01.000Z" }),
    auditEvent({ id: "audit:b", em: "2026-12-25T10:00:02.000Z" }),
  ];

  it("asc default, desc inverte; limite corta e marca tem_mais/truncada", () => {
    const asc = montarTimelineDaCarga(
      base({ auditoria: auditoria(eventos), limite: 2, ordem: "asc" }),
    );
    expect(asc.eventos.map((e) => e.id)).toEqual(["audit:a", "audit:b"]);
    expect(asc.meta).toEqual({ tem_mais: true, limite: 2, ordem: "asc" });
    expect(asc.cobertura.truncada).toBe(true);

    const desc = montarTimelineDaCarga(
      base({ auditoria: auditoria(eventos), limite: 2, ordem: "desc" }),
    );
    expect(desc.eventos.map((e) => e.id)).toEqual(["audit:c", "audit:b"]);
    expect(desc.meta.tem_mais).toBe(true);
  });

  it("auditoria truncada pela função marca tem_mais/truncada mesmo com poucos eventos", () => {
    const r = montarTimelineDaCarga(
      base({
        auditoria: auditoria([auditEvent()], { total: 250 }),
        limite: 100,
      }),
    );
    expect(r.eventos).toHaveLength(1);
    expect(r.meta.tem_mais).toBe(true);
    expect(r.cobertura.truncada).toBe(true);
  });

  it("sem corte, tem_mais e truncada são false", () => {
    const r = montarTimelineDaCarga(base());
    expect(r.meta.tem_mais).toBe(false);
    expect(r.cobertura.truncada).toBe(false);
  });

  it("auditoria maior que o limite: asc pega o início real e estado usa presenças de todo o conjunto", () => {
    const inicio = [
      auditEvent({ id: "audit:1", em: "2026-12-25T10:00:01.000Z" }),
      auditEvent({ id: "audit:2", em: "2026-12-25T10:00:02.000Z" }),
    ];
    const fim = [
      auditEvent({ id: "audit:150", em: "2026-12-25T10:02:30.000Z" }),
      auditEvent({ id: "audit:149", em: "2026-12-25T10:02:29.000Z" }),
    ];
    const aud = auditoria(inicio, {
      eventos_fim: fim,
      total: 150,
      primeiro_em: "2026-12-25T10:00:01.000Z",
      presencas: {
        acoes_carga: ["shipment.created", "shipment.updated"],
        itens_separados: [ITEM_ID],
        itens_status: [],
        provas: [],
        destinos_entrada: [],
        entrada_sem_destino: false,
      },
    });
    const item: ItemTimeline = {
      id: ITEM_ID,
      order_id: PEDIDO_ID,
      status: "na_carga",
      separado_em: "2026-12-25T10:10:00.000Z",
      separado_por: USER_FULL,
      entregue_em: null,
    };

    const asc = montarTimelineDaCarga(
      base({ auditoria: aud, itens: [item], limite: 2, ordem: "asc" }),
    );
    expect(asc.eventos.map((e) => e.id)).toEqual(["audit:1", "audit:2"]);
    expect(asc.eventos[0]?.tipo).toBe("shipment.created");
    expect(asc.eventos.some((e) => e.fonte === "estado")).toBe(false);
    expect(asc.meta.tem_mais).toBe(true);
    expect(asc.cobertura.truncada).toBe(true);
    expect(asc.cobertura.primeiro_evento_em).toBe("2026-12-25T10:00:01.000Z");

    const desc = montarTimelineDaCarga(
      base({ auditoria: aud, itens: [item], limite: 2, ordem: "desc" }),
    );
    expect(desc.eventos.map((e) => e.id)).toEqual(["audit:150", "audit:149"]);
    expect(desc.eventos.some((e) => e.fonte === "estado")).toBe(false);
    expect(desc.meta.tem_mais).toBe(true);
  });
});
