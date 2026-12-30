import { describe, expect, it } from "vitest";

import {
  consultarMapaNoAcervo,
  estadoDoPinoDaParada,
  interpretarFiltrosDoMapa,
  sinalDaPosicao,
  statusDaParada,
  type CargaDoMapa,
  type RespostaDoMapa,
} from "@/lib/expedicao/live-ops/contrato";
import {
  cargasNucleares,
  construirAcervo,
  IDS_NUCLEARES,
  montarTimelineDaCarga,
  rotuloDoEventoDaTimeline,
} from "@/lib/expedicao/live-ops/fixtures";
import { criarFonteFixtures } from "@/lib/expedicao/live-ops/fonte";
import { lerOpcoesDaPrevia, previewF1Habilitada } from "@/lib/expedicao/live-ops/preview";

const AGORA = Date.parse("2026-12-26T14:32:00.000Z");

function filtros(p: Parameters<typeof interpretarFiltrosDoMapa>[0]) {
  const r = interpretarFiltrosDoMapa(p);
  if (!r.ok) throw new Error(r.mensagem);
  return r.filtros;
}
function consultar(acervo: CargaDoMapa[], p: Parameters<typeof interpretarFiltrosDoMapa>[0]): RespostaDoMapa {
  return consultarMapaNoAcervo(acervo, filtros(p), AGORA);
}

describe("contrato B1 — fixtures nucleares (F1.2/F1.3/F1.5)", () => {
  const acervo = cargasNucleares(AGORA);

  it("4 cargas: 2 em rota com posição, 1 em rota sem posição, 1 em montagem", () => {
    expect(acervo).toHaveLength(4);
    const emRota = acervo.filter((c) => c.status === "em_rota");
    expect(emRota).toHaveLength(3);
    expect(emRota.filter((c) => c.ultima_posicao !== null)).toHaveLength(2);
    expect(emRota.filter((c) => c.ultima_posicao === null)).toHaveLength(1);
    expect(acervo.filter((c) => c.status === "montando")).toHaveLength(1);
    const semPosicao = acervo.find((c) => c.id === IDS_NUCLEARES.semPosicao103)!;
    expect(semPosicao.ultima_posicao).toBeNull();
    expect(sinalDaPosicao(semPosicao.ultima_posicao, semPosicao.status, AGORA, 15).texto).toBe(
      "Sem sinal · nenhuma posição recebida",
    );
    // Carga 102 tem posição antiga (> 15 min): "Sem sinal há X min" com hora.
    const comPosicaoAntiga = acervo.find((c) => c.id === IDS_NUCLEARES.comPosicao102)!;
    const sinalAntigo = sinalDaPosicao(comPosicaoAntiga.ultima_posicao, comPosicaoAntiga.status, AGORA, 15);
    expect(sinalAntigo.tipo).toBe("sem_sinal");
    expect(sinalAntigo.texto).toMatch(/^Sem sinal há 30 min$/);
  });

  it("ponteiro de publicação é null na F1 em todas as cargas e rotas", () => {
    for (const c of acervo) {
      expect(c.rota_versao_publicada).toBeNull();
      expect(c.rota_publicada_em).toBeNull();
      for (const r of c.rotas) expect(r.publicada).toBeNull();
    }
  });

  it("parada sem coordenada não vira pino e traz motivo + campos faltando", () => {
    const c102 = acervo.find((c) => c.id === IDS_NUCLEARES.comPosicao102)!;
    const semCoord = c102.paradas.filter((p) => p.latitude == null || p.longitude == null);
    expect(semCoord).toHaveLength(1);
    expect(semCoord[0]!.latitude).toBeNull();
    expect(semCoord[0]!.longitude).toBeNull();
    expect(semCoord[0]!.geo_motivo).toBeTruthy();
    expect(semCoord[0]!.campos_faltando.length).toBeGreaterThan(0);
    expect(c102.paradas.some((p) => p.status === "devolvido" && p.motivo)).toBe(true);
  });

  it("os cinco estados de pino são alcançáveis pelos status do contrato", () => {
    expect(statusDaParada(["entregue"])).toBe("entregue");
    expect(statusDaParada(["em_atendimento", "em_rota"])).toBe("em_atendimento");
    expect(statusDaParada(["em_rota", "na_carga"])).toBe("em_rota");
    expect(statusDaParada(["devolvido"])).toBe("devolvido");
    expect(statusDaParada(["na_carga"])).toBe("na_carga");
    const estados = new Set(
      acervo.flatMap((c) => c.paradas.map((p) => estadoDoPinoDaParada(p))),
    );
    expect(estados).toEqual(new Set(["pendente", "proxima", "atendimento", "entregue", "problema"]));
  });

  it("sinal distingue fresco, sem sinal (com idade) e sem posição", () => {
    const pos = { latitude: -26.17, longitude: -50.39, precisao_m: 10, em: "2026-12-26T14:30:00.000Z" };
    expect(sinalDaPosicao(pos, "em_rota", AGORA, 15)).toMatchObject({ tipo: "ok", idadeMin: 2 });
    expect(sinalDaPosicao(pos, "em_rota", Date.parse("2026-12-26T15:00:00.000Z"), 15)).toMatchObject({
      tipo: "sem_sinal",
      idadeMin: 30,
      texto: "Sem sinal há 30 min",
    });
    expect(sinalDaPosicao(pos, "montando", AGORA, 15).tipo).toBe("nao_se_aplica");
    expect(sinalDaPosicao(null, "em_rota", AGORA, 15)).toMatchObject({ tipo: "sem_posicao" });
  });

  it("timeline 101 combina auditoria, event_log e estado, com lacuna inicial", () => {
    const c101 = acervo.find((c) => c.id === IDS_NUCLEARES.comPosicao101)!;
    const t = montarTimelineDaCarga(c101);
    expect(t.cobertura.origens).toEqual(["auditoria", "event_log", "estado"]);
    expect(t.cobertura.lacuna_inicial.motivo).toBe("sem_evento_registrado_no_periodo");
    expect(t.lacunas).toHaveLength(1);
    const fontes = new Set(t.eventos.map((e) => e.fonte));
    expect(fontes).toEqual(new Set(["auditoria", "event_log", "estado"]));
    const entrega = t.eventos.find((e) => e.tipo === "pedido_entregue")!;
    expect(entrega.detalhes.latitude).toBe(-26.17);
    expect(entrega.detalhes.longitude).toBe(-50.385);
    expect(t.eventos.some((e) => e.tipo === "comprovante")).toBe(true);
    // Ordem cronológica crescente e ids únicos por fonte.
    const datas = t.eventos.map((e) => Date.parse(e.em));
    expect([...datas].sort((a, b) => a - b)).toEqual(datas);
    expect(t.cobertura.limitacoes.length).toBeGreaterThan(0);
    expect(rotuloDoEventoDaTimeline("shipment.created")).toBe("Carga criada");
    expect(rotuloDoEventoDaTimeline("evento.desconhecido")).toBe("Evento registrado");
    // Ator desconhecido nunca é inventado.
    expect(t.eventos.find((e) => e.tipo === "comprovante")!.ator.nome).toBeNull();
  });

  it("timeline 103 sem eventos mostra lacuna e nunca inventa passado", () => {
    const c103 = acervo.find((c) => c.id === IDS_NUCLEARES.semPosicao103)!;
    const t = montarTimelineDaCarga(c103);
    expect(t.eventos).toEqual([]);
    expect(t.lacunas).toHaveLength(1);
    expect(t.lacunas[0]).toMatchObject({ de: c103.created_at, ate: null, motivo: "sem_evento_registrado_no_periodo" });
    expect(t.cobertura.auditoria_disponivel).toBe(true);
    expect(t.cobertura.truncada).toBe(false);
  });
});

describe("contrato B1 — filtros, paginação e massa de 250 cargas (F1.4)", () => {
  const massa = construirAcervo("massa", AGORA);

  it("250 cargas no total; página 2 alcançável e sem repetir a página 1", () => {
    const p1 = consultar(massa, { limite: 20, pagina: 1 });
    const p2 = consultar(massa, { limite: 20, pagina: 2 });
    expect(p1.meta).toMatchObject({ total: 250, pagina: 1, limite: 20, tem_mais: true, truncada: true });
    expect(p1.cargas).toHaveLength(20);
    expect(p2.cargas).toHaveLength(20);
    const ids1 = new Set(p1.cargas.map((c) => c.id));
    expect(p2.cargas.some((c) => ids1.has(c.id))).toBe(false);
  });

  it("limite máximo 200 no mapa sinaliza truncada com total real 250", () => {
    const r = consultar(massa, { limite: 200, pagina: 1 });
    expect(r.cargas).toHaveLength(200);
    expect(r.meta.total).toBe(250);
    expect(r.meta.truncada).toBe(true);
    expect(r.meta.tem_mais).toBe(true);
  });

  it("busca no servidor por número, placa, motorista e cliente", () => {
    expect(consultar(massa, { busca: "101" }).cargas.some((c) => c.numero === 101)).toBe(true);
    const placa = consultar(massa, { busca: "MNO3P45" });
    expect(placa.meta.total).toBe(1);
    expect(placa.cargas[0]!.numero).toBe(150);
    const motorista = consultar(massa, { busca: "Rafaela Nogueira" });
    expect(motorista.cargas.some((c) => c.numero === 150)).toBe(true);
    const cliente = consultar(massa, { busca: "Cliente Massa 150" });
    expect(cliente.cargas.some((c) => c.numero === 150)).toBe(true);
    const nada = consultar(massa, { busca: "carga inexistente xyz" });
    expect(nada.meta.total).toBe(0);
    expect(nada.cargas).toEqual([]);
  });

  it("filtros cidade, equipe, estado e período (de/ate inclusivos em UTC)", () => {
    const porCidade = consultar(massa, { cidade: "Mafra", limite: 200 });
    expect(porCidade.meta.total).toBeGreaterThan(0);
    for (const c of porCidade.cargas) {
      expect(c.paradas.some((p) => (p.cidade ?? "").toLowerCase().includes("mafra"))).toBe(true);
    }
    const porEquipe = consultar(massa, { equipe: "QRS2T34" });
    expect(porEquipe.meta.total).toBe(1);
    expect(porEquipe.cargas[0]!.numero).toBe(103);
    const montando = consultar(massa, { status: "montando", limite: 200 });
    expect(montando.meta.total).toBeGreaterThan(0);
    expect(montando.cargas.every((c) => c.status === "montando")).toBe(true);
    const dia26 = consultar(massa, { de: "2026-12-26", ate: "2026-12-26" });
    expect(dia26.meta.total).toBe(4);
    expect(dia26.cargas.every((c) => c.created_at.startsWith("2026-12-26"))).toBe(true);
  });

  it("status inválido e de>ate devolvem 422; datas inválidas também", () => {
    expect(interpretarFiltrosDoMapa({ status: "concluida" })).toMatchObject({ ok: false, campo: "status" });
    expect(interpretarFiltrosDoMapa({ de: "2026-12-27", ate: "2026-12-26" })).toMatchObject({
      ok: false,
      campo: "de",
    });
    expect(interpretarFiltrosDoMapa({ de: "2026-02-31" })).toMatchObject({ ok: false, campo: "de" });
    expect(interpretarFiltrosDoMapa({ busca: "x".repeat(121) })).toMatchObject({ ok: false, campo: "busca" });
    // ISO com offset e dia inteiro inclusivo.
    const iso = interpretarFiltrosDoMapa({ de: "2026-12-26T00:00:00-03:00", ate: "2026-12-26T23:59:59.999-03:00" });
    expect(iso.ok).toBe(true);
  });
});

describe("fonte de prévia — hooks de avaliação (QA F1.QA6/QA7/QA10)", () => {
  it("flag desligada por default: só '1' habilita a rota de preview", () => {
    expect(previewF1Habilitada(undefined)).toBe(false);
    expect(previewF1Habilitada("0")).toBe(false);
    expect(previewF1Habilitada("true")).toBe(false);
    expect(previewF1Habilitada("1")).toBe(true);
  });

  it("lê ganchos de prévia sem expor seletor de provedor", () => {
    expect(lerOpcoesDaPrevia({})).toMatchObject({ cenario: "normal", conjunto: "padrao", mapaForcado: null });
    expect(lerOpcoesDaPrevia({ f1: "erro", conjunto: "250", mapa: "osm", atraso: "120" })).toMatchObject({
      cenario: "erro",
      conjunto: "massa",
      mapaForcado: "osm",
      atrasoMs: 120,
    });
    expect(lerOpcoesDaPrevia({ f1: "carregando" }).atrasoMs).toBe(1800);
    expect(lerOpcoesDaPrevia({ f1: "filtro-vazio" }).filtroVazio).toBe(true);
    expect(lerOpcoesDaPrevia({ f1: "vazio" }).cenario).toBe("vazio");
    expect(lerOpcoesDaPrevia({}).fonte).toBe("api");
    expect(lerOpcoesDaPrevia({}, "fixtures").fonte).toBe("fixtures");
    expect(lerOpcoesDaPrevia({ fonte: "api" }, "fixtures").fonte).toBe("api");
    expect(lerOpcoesDaPrevia({ fonte: "fixtures" }, "api").fonte).toBe("fixtures");
    expect(lerOpcoesDaPrevia({ fonte: "typo" }, "api").fonte).toBe("api");
  });

  it("falha simulada de leitura acontece uma vez e Tentar novamente recupera", async () => {
    const fonte = criarFonteFixtures(lerOpcoesDaPrevia({ f1: "erro" }));
    await expect(fonte.consultarMapa({})).rejects.toThrow(/falha simulada/i);
    const resposta = await fonte.consultarMapa({});
    expect(resposta.meta.total).toBe(4);
  });

  it("polling demo move a posição da carga 101 e atualiza o carimbo", async () => {
    const fonte = criarFonteFixtures(lerOpcoesDaPrevia({}));
    const antes = await fonte.consultarMapa({});
    const latAntes = antes.cargas.find((c) => c.id === IDS_NUCLEARES.comPosicao101)!.ultima_posicao!.latitude;
    const emAntes = antes.cargas.find((c) => c.id === IDS_NUCLEARES.comPosicao101)!.ultima_posicao!.em;
    fonte.avancarPosicaoDemo!();
    const depois = await fonte.consultarMapa({});
    const c101Depois = depois.cargas.find((c) => c.id === IDS_NUCLEARES.comPosicao101)!;
    expect(c101Depois.ultima_posicao!.latitude).not.toBe(latAntes);
    expect(Date.parse(c101Depois.ultima_posicao!.em)).toBeGreaterThanOrEqual(Date.parse(emAntes));
  });
});

describe("fonte de prévia — vazio legítimo", () => {
  it("?f1=vazio devolve acervo vazio com total 0 e sem truncar", async () => {
    const fonte = criarFonteFixtures(lerOpcoesDaPrevia({ f1: "vazio" }));
    const r = await fonte.consultarMapa({});
    expect(r.cargas).toEqual([]);
    expect(r.meta).toMatchObject({ total: 0, tem_mais: false, truncada: false });
  });
});


describe("P7 — rótulos humanos para TODAS as ações de carga e detalhes reais", () => {
  it("toda ação de carga/pedido do catálogo de auditoria tem rótulo humano (nunca código cru nem fallback)", async () => {
    const { AUDIT_ACTIONS } = await import("@/lib/audit/actions");
    const acoesDeCarga = AUDIT_ACTIONS.filter(
      (a) => a.startsWith("shipment.") || a.startsWith("shipment_order."),
    );
    expect(acoesDeCarga.length).toBeGreaterThanOrEqual(20);
    for (const acao of acoesDeCarga) {
      const rotulo = rotuloDoEventoDaTimeline(acao);
      expect(rotulo, acao).not.toBe(acao);
      expect(rotulo, acao).not.toBe("Evento registrado");
      expect(rotulo.length, acao).toBeGreaterThan(4);
    }
    expect(rotuloDoEventoDaTimeline("shipment.rota.confirmar")).toBe("Rota confirmada pelo motorista");
    expect(rotuloDoEventoDaTimeline("shipment.rota.confirmada")).toBe("Rota confirmada pelo motorista");
    expect(rotuloDoEventoDaTimeline("shipment.rota.ordenada")).toBe("Rota ordenada");
    expect(rotuloDoEventoDaTimeline("shipment.google_check.registrado")).toBe("Checagem Google Maps registrada");
    expect(rotuloDoEventoDaTimeline("qualquer.codigo.novo")).toBe("Evento registrado");
  });

  it("detalhe de evento real mostra status_antes → status_depois legíveis e motivo", async () => {
    const { textoDoDetalheDoEvento } = await import("@/lib/expedicao/live-ops/formato");
    const linhas = textoDoDetalheDoEvento(
      {
        id: "audit:1",
        em: "2026-12-26T10:00:00.000Z",
        tipo: "shipment.updated",
        fonte: "auditoria",
        ator: { user_id: null, nome: "Ana" },
        resource: { tipo: "shipments", id: "c1" },
        local: null,
        evidencia: null,
        detalhes: {
          status_antes: "montando",
          status_depois: "em_rota",
          motivo: "Liberada para a rua após conferência",
        },
      },
      "pt-BR",
    );
    expect(linhas).toContain("Montando → Em rota");
    expect(linhas).toContain("Motivo: Liberada para a rua após conferência");
  });
});
