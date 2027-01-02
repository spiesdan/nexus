import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ATRIBUICAO_OSM,
  MOTIVO_FALHA_GOOGLE,
  MOTIVO_SEM_CHAVE,
  geocodificarEnderecoGoogleP4,
  gerarMapaDaCargaP4,
  montarMapaP4_1,
  normalizarGeometriaRotaP4,
  renderizarMapaFallbackSvg,
} from "@/lib/expedicao-bff/p4-1-google";
import {
  montarAvisoWhatsappP4_1,
  montarConciliacaoP4_1,
  montarEnderecoP4_1,
  montarEventoP4_1,
  montarFechamentoP4_1,
  montarGatePublicacaoCargaP4_1,
  linhasDoCaixaParaLegado,
  linhasDoCaixaParaP4,
  montarTotaisFechamentoP4,
  redigirPiiP4,
  rotuloEventoP4_1,
  sanitizarMotivoAvisoP4,
} from "@/lib/expedicao-bff/p4-1-f2-puro";
import { situacaoFiscalHumana } from "@/lib/expedicao-bff/p4-1-f2-pedido";
import { contaDoCaixa } from "@/lib/comercial/fechamento-carga";
import type { EventoTimeline } from "@/lib/expedicao/timeline";

const MAPA_FALLBACK = {
  provedor: "osm" as const,
  degradado: true,
  motivo_degradacao: MOTIVO_SEM_CHAVE,
  atribuicao: ATRIBUICAO_OSM,
  mapa_url: "/api/v1/expedicao-bff/cargas/11111111-1111-4111-8111-111111111111/mapa",
};

const LINHAS_ZERO = {
  dinheiro_em_especie_contado_cents: 0,
  comprovantes_de_pix_cents: 0,
  canhotos_de_cartao_cents: 0,
  cheques_recebidos_cents: 0,
  boletos_entregues_assinados_cents: 0,
  vale_ao_motorista_cents: 0,
  combustivel_pedagio_cents: 0,
  outras_despesas_autorizadas_viagem_cents: 0,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("P4.1 F2 — gate de publicação da carga (sem checagem Google)", () => {
  const itensOk = [
    { order_id: "o1", numero: "PED-0001", status: "separado" as const },
  ];
  const cargaOk = { status: "montando", motorista_nome: "Motorista Sintético", rota_versao: 2 };

  it("libera quando equipe, separação, seleção e versão estão ok", () => {
    const gate = montarGatePublicacaoCargaP4_1({
      carga: cargaOk,
      itensSeparacao: itensOk,
      selecionados: 1,
      limite: 200,
      versaoInformada: 2,
    });
    expect(gate).toEqual({ liberado: true, pendencias: [] });
  });

  it("lista equipe, separação, seleção/limite e versão — nunca 'checagem_google'", () => {
    const gate = montarGatePublicacaoCargaP4_1({
      carga: { status: "montando", motorista_nome: "  ", rota_versao: 2 },
      itensSeparacao: [
        { order_id: "o1", numero: "PED-0001", status: "a_separar" },
        { order_id: "o2", numero: "PED-0002", status: "separado" },
      ],
      selecionados: 201,
      limite: 200,
      versaoInformada: 1,
    });
    expect(gate.liberado).toBe(false);
    const regras = gate.pendencias.map((p) => p.regra).sort();
    expect(regras).toEqual(["equipe", "selecao_limite", "separacao", "versao"]);
    expect(regras).not.toContain("checagem_google");
    expect(gate.pendencias.find((p) => p.regra === "separacao")?.recurso).toBe("o1");
  });

  it("carga sem pedidos bloqueia na regra de separação", () => {
    const gate = montarGatePublicacaoCargaP4_1({
      carga: cargaOk,
      itensSeparacao: [],
      selecionados: 0,
      limite: 200,
    });
    expect(gate.liberado).toBe(false);
    expect(gate.pendencias).toEqual([
      expect.objectContaining({ regra: "separacao", recurso: "carga" }),
    ]);
  });
});

describe("P4.1 F2 — aviso WhatsApp (AD-P4.1-04)", () => {
  it("sem avisos → null (o bloco não aparece)", () => {
    expect(montarAvisoWhatsappP4_1({ primeiraPublicacao: true, avisos: [] })).toBeNull();
  });

  it("pendente/enviando → na_fila; todos enviados → enviado", () => {
    expect(
      montarAvisoWhatsappP4_1({
        primeiraPublicacao: true,
        avisos: [{ status: "pendente", last_error: null }],
      }),
    ).toEqual({ primeira_publicacao: true, estado: "na_fila", motivo: null });
    expect(
      montarAvisoWhatsappP4_1({
        primeiraPublicacao: true,
        avisos: [{ status: "enviando", last_error: null }],
      })?.estado,
    ).toBe("na_fila");
    expect(
      montarAvisoWhatsappP4_1({
        primeiraPublicacao: true,
        avisos: [
          { status: "enviado", last_error: null },
          { status: "enviado", last_error: null },
        ],
      }),
    ).toEqual({ primeira_publicacao: true, estado: "enviado", motivo: null });
  });

  it("qualquer falha prevalece com motivo; sem last_error usa motivo humano", () => {
    expect(
      montarAvisoWhatsappP4_1({
        primeiraPublicacao: true,
        avisos: [
          { status: "enviado", last_error: null },
          { status: "falhou", last_error: "numero_invalido" },
        ],
      }),
    ).toEqual({
      primeira_publicacao: true,
      estado: "falhou",
      motivo: "Número inválido",
    });
    expect(
      montarAvisoWhatsappP4_1({
        primeiraPublicacao: true,
        avisos: [{ status: "falhou", last_error: null }],
      })?.motivo,
    ).toBe("Falha no envio do aviso.");
  });

  it("redige PII de last_error livre (telefone, e-mail, CPF, URL, token) sem vazar no motivo", () => {
    const bruto =
      "Falha ao enviar para (11) 99999-8888 / cliente@example.com CPF 123.456.789-01 https://x.test/a?token=abc 0123456789abcdef0123456789abcdef";
    // Texto livre desconhecido nunca é ecoado (nem redigido): vira null e a
    // UI mostra a frase genérica fixa.
    expect(sanitizarMotivoAvisoP4(bruto)).toBeNull();
    const aviso = montarAvisoWhatsappP4_1({
      primeiraPublicacao: true,
      avisos: [{ status: "falhou", last_error: bruto }],
    });
    expect(aviso?.motivo).toBe("Falha no envio do aviso.");
    const textoAviso = JSON.stringify(aviso);
    for (const proibido of [
      "99999",
      "8888",
      "cliente@example.com",
      "123.456.789-01",
      "x.test",
      "0123456789abcdef",
    ]) {
      expect(textoAviso).not.toContain(proibido);
    }
    expect(redigirPiiP4("erro em contato 11999998888")).not.toContain("11999998888");
    expect(sanitizarMotivoAvisoP4("pedido_sem_contato")).toBe("Pedido sem contato");
    expect(sanitizarMotivoAvisoP4("codigo_desconhecido_xyz")).toBeNull();
    expect(sanitizarMotivoAvisoP4("Pedido sem contato")).toBe("Pedido sem contato");
    expect(sanitizarMotivoAvisoP4("rate_limited")).toBeNull();
    expect(sanitizarMotivoAvisoP4("upstream timeout in english")).toBeNull();
    expect(sanitizarMotivoAvisoP4("131026")).toBeNull();
    expect(sanitizarMotivoAvisoP4("")).toBeNull();
  });
});

describe("P4.1 F2 — endereço/CNEFE/é aqui/mapa (AD-P4.1-05)", () => {
  const base = {
    endereco: "Rua Sintética, 100",
    geo_status: "ok",
    geo_fonte: "cnefe",
    entrada_confirmada_em: null,
    entrada_confirmada_por: null,
  };

  it("fonte/precisão vêm do servidor; porta, pino confirmado e sem posição", () => {
    const porta = montarEnderecoP4_1({
      endereco: base.endereco,
      destino: { ...base, latitude: -27.1, longitude: -48.9 },
      mapa: MAPA_FALLBACK,
    });
    expect(porta.fonte).toBe("cnefe");
    expect(porta.precisao).toBe("porta");
    expect(porta.latitude).toBe(-27.1);

    const confirmada = montarEnderecoP4_1({
      endereco: base.endereco,
      destino: {
        ...base,
        geo_fonte: "entrada",
        latitude: -27.1,
        longitude: -48.9,
        entrada_confirmada_em: "2026-12-31T12:00:00.000Z",
        entrada_confirmada_por: "user-1",
      },
      mapa: MAPA_FALLBACK,
      entradaConfirmadaPorNome: "Motorista Sintético",
    });
    expect(confirmada.precisao).toBe("pino_confirmado");
    expect(confirmada.entrada_confirmada_por).toBe("Motorista Sintético");

    const semPosicao = montarEnderecoP4_1({
      endereco: base.endereco,
      destino: { ...base, geo_status: "pendente", latitude: null, longitude: null },
      mapa: MAPA_FALLBACK,
    });
    expect(semPosicao.latitude).toBeNull();
    expect(semPosicao.longitude).toBeNull();
    expect(semPosicao.precisao).toBe("pino_aproximado");

    const rua = montarEnderecoP4_1({
      endereco: base.endereco,
      destino: { ...base, geo_status: "aproximado", geo_fonte: "nominatim:rua", latitude: -27, longitude: -48 },
      mapa: MAPA_FALLBACK,
    });
    expect(rua.fonte).toBe("openstreetmap");
    expect(rua.precisao).toBe("pino_rua");

    // geo_status='ok' sozinho NÃO vira porta: mesma régua de pinoEhDaPorta.
    for (const [fonte, esperada] of [
      ["nominatim:rua", "pino_rua"],
      ["nominatim:bairro", "pino_bairro"],
      ["nominatim:cidade", "pino_cidade"],
      ["aproximado:cep", "pino_aproximado"],
      ["aproximado:ibge-municipio", "pino_cidade"],
    ] as const) {
      const r = montarEnderecoP4_1({
        endereco: base.endereco,
        destino: { ...base, geo_status: "ok", geo_fonte: fonte, latitude: -27, longitude: -48 },
        mapa: MAPA_FALLBACK,
      });
      expect(r.precisao, fonte).toBe(esperada);
    }
    const portaCnefeOk = montarEnderecoP4_1({
      endereco: base.endereco,
      destino: { ...base, geo_status: "ok", geo_fonte: "cnefe", latitude: -27, longitude: -48 },
      mapa: MAPA_FALLBACK,
    });
    expect(portaCnefeOk.precisao).toBe("porta");
    const cnefeAproximado = montarEnderecoP4_1({
      endereco: base.endereco,
      destino: { ...base, geo_status: "aproximado", geo_fonte: "cnefe", latitude: -27, longitude: -48 },
      mapa: MAPA_FALLBACK,
    });
    expect(cnefeAproximado.precisao).not.toBe("porta");
  });

  it("geocoding Google server-side preenche fonte/precisão e nunca vaza chave", () => {
    const comGoogle = montarEnderecoP4_1({
      endereco: base.endereco,
      destino: { ...base, geo_fonte: null, geo_status: "pendente", latitude: null, longitude: null },
      mapa: montarMapaP4_1({
        cargaId: "carga-1",
        provedor: "google",
        degradado: false,
        motivoDegradacao: null,
      }),
      google: { latitude: -27.2, longitude: -48.8, precisao: "porta" },
    });
    expect(comGoogle.fonte).toBe("google_maps");
    expect(comGoogle.precisao).toBe("porta");
    expect(comGoogle.latitude).toBe(-27.2);
  });

  it("fallback SVG nunca fica branco e mostra atribuição; escapa XML", () => {
    const vazio = renderizarMapaFallbackSvg([]);
    expect(vazio).toContain("<svg");
    expect(vazio).toContain("Sem posições recebidas");
    expect(vazio).toContain(ATRIBUICAO_OSM);
    const comPontos = renderizarMapaFallbackSvg([
      { latitude: -27.1, longitude: -48.9, rotulo: "1" },
      { latitude: -26.9, longitude: -49.2, rotulo: "2" },
    ]);
    expect(comPontos).toContain("<circle");
    expect(comPontos).toContain(">1</text>");
    expect(comPontos).not.toContain("<script");
    expect(renderizarMapaFallbackSvg([], { provedor: "osm", atribuicao: "<x>&", motivo: null })).toContain(
      "&lt;x&gt;&amp;",
    );
  });

  it("rota salva: normaliza [lng,lat], desenha polyline no SVG (respeita rótulos) e path= no Static Maps", async () => {
    expect(normalizarGeometriaRotaP4(null)).toEqual([]);
    expect(normalizarGeometriaRotaP4({ geometria: [[1, 2]] })).toEqual([]);
    expect(normalizarGeometriaRotaP4({ geometria: [[-49.1, -26.1], [999, 0], [-49.2, -26.2]] })).toEqual([
      [-49.1, -26.1],
      [-49.2, -26.2],
    ]);
    expect(normalizarGeometriaRotaP4('{"geometria":[[-49.1,-26.1],[-49.2,-26.2]]}')).toHaveLength(2);

    const svg = renderizarMapaFallbackSvg(
      [
        { latitude: -26.1, longitude: -49.1, rotulo: "1" },
        { latitude: -26.3, longitude: -49.3, rotulo: "3" },
      ],
      {
        provedor: "osm",
        atribuicao: ATRIBUICAO_OSM,
        motivo: MOTIVO_SEM_CHAVE,
        rota: [
          [-49.15, -26.2],
          [-49.2, -26.25],
        ],
      },
    );
    expect(svg).toContain('data-rota="1"');
    expect(svg).toContain(">1</text>");
    expect(svg).toContain(">3</text>");
    expect(svg).not.toContain(">2</text>");

    const semRota = renderizarMapaFallbackSvg([{ latitude: -26.1, longitude: -49.1, rotulo: "1" }]);
    expect(semRota).not.toContain("data-rota");

    // Rota salva sozinha (sem paradas com coordenada) ainda desenha o traço.
    const soRota = renderizarMapaFallbackSvg([], {
      provedor: "osm",
      atribuicao: ATRIBUICAO_OSM,
      motivo: null,
      rota: [
        [-49.1, -26.1],
        [-49.2, -26.2],
      ],
    });
    expect(soRota).toContain('data-rota="1"');
    expect(soRota).not.toContain("Sem posições recebidas");

    const fetchOk = vi.fn(
      async () =>
        new Response(new Uint8Array([1]), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
    );
    vi.stubGlobal("fetch", fetchOk);
    const comRota = await gerarMapaDaCargaP4({
      pontos: [{ latitude: -26.1, longitude: -49.1, rotulo: "1" }],
      rota: [
        [-49.1, -26.1],
        [-49.2, -26.2],
        [-49.3, -26.3],
      ],
      chave: "chave-fake",
      cargaId: "carga-rota-1",
    });
    expect(comRota.provedor).toBe("google");
    const url = String((fetchOk.mock.calls[0] as unknown[])[0]);
    expect(url).toContain("label:1");
    expect(url).toContain("path=color:");
    expect(url).toContain("-26.100000,-49.100000");
    expect(url).toContain("-26.300000,-49.300000");

    // Rota longa é amostrada para caber no limite prático de URL do Static Maps.
    const longa: Array<[number, number]> = Array.from(
      { length: 5000 },
      (_, i) => [-49 - i * 0.0001, -26 - i * 0.0001] as [number, number],
    );
    const fetchLongo = vi.fn(
      async () =>
        new Response(new Uint8Array([1]), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
    );
    vi.stubGlobal("fetch", fetchLongo);
    await gerarMapaDaCargaP4({
      pontos: [{ latitude: -26.1, longitude: -49.1, rotulo: "1" }],
      rota: longa,
      chave: "chave-fake",
      cargaId: "carga-rota-2",
    });
    const urlLongo = String((fetchLongo.mock.calls[0] as unknown[])[0]);
    expect(urlLongo.length).toBeLessThan(8000);
  });

  it("sem chave devolve SVG OSM degradado com motivo; com chave usa Google e cai no fallback em falha", async () => {
    const semChave = await gerarMapaDaCargaP4({
      pontos: [{ latitude: -27.1, longitude: -48.9 }],
      chave: null,
    });
    expect(semChave.provedor).toBe("osm");
    expect(semChave.degradado).toBe(true);
    expect(semChave.motivoDegradacao).toBe(MOTIVO_SEM_CHAVE);
    expect(semChave.contentType).toContain("image/svg+xml");
    expect(new TextDecoder().decode(semChave.bytes)).toContain(ATRIBUICAO_OSM);

    const fetchOk = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { "content-type": "image/png" },
    }));
    vi.stubGlobal("fetch", fetchOk);
    const comGoogle = await gerarMapaDaCargaP4({
      pontos: [{ latitude: -27.1, longitude: -48.9 }],
      chave: "chave-fake-de-teste",
    });
    expect(comGoogle.provedor).toBe("google");
    expect(comGoogle.degradado).toBe(false);
    expect(comGoogle.contentType).toBe("image/png");
    const urlChamada = String((fetchOk.mock.calls[0] as unknown[])[0]);
    expect(urlChamada.startsWith("https://maps.googleapis.com/")).toBe(true);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("erro", { status: 500 })));
    const falhou = await gerarMapaDaCargaP4({
      pontos: [{ latitude: -27.1, longitude: -48.9 }],
      chave: "chave-fake-de-teste",
    });
    expect(falhou.provedor).toBe("osm");
    expect(falhou.degradado).toBe(true);
    expect(falhou.motivoDegradacao).toBe(MOTIVO_FALHA_GOOGLE);
  });

  it("geocoding sem chave não chama a rede; com chave usa host Google e extrai coordenada", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await geocodificarEnderecoGoogleP4({ endereco: "Rua X", chave: null })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "OK",
          results: [
            {
              geometry: { location: { lat: -27.1, lng: -48.9 }, location_type: "ROOFTOP" },
              types: ["street_address"],
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const r = await geocodificarEnderecoGoogleP4({ endereco: "Rua X", chave: "chave-fake" });
    expect(r).toEqual({ latitude: -27.1, longitude: -48.9, precisao: "porta" });
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain(
      "https://maps.googleapis.com/maps/api/geocode/json",
    );
  });
});

describe("P4.1 F2 — fechamento, totais e conciliação (AD-P4.1-07)", () => {
  it("mapeia as 8 linhas legadas ↔ contrato em _cents", () => {
    const p4 = linhasDoCaixaParaP4([
      { chave: "dinheiro", valor_cents: 1000 },
      { chave: "pix", valor_cents: 2500 },
      { chave: "cartao", valor_cents: 300 },
      { chave: "cheques", valor_cents: 0 },
      { chave: "boletos", valor_cents: 400 },
      { chave: "vale_motorista", valor_cents: 100 },
      { chave: "combustivel", valor_cents: 200 },
      { chave: "outras_despesas", valor_cents: 50 },
    ]);
    expect(p4).toEqual({
      dinheiro_em_especie_contado_cents: 1000,
      comprovantes_de_pix_cents: 2500,
      canhotos_de_cartao_cents: 300,
      cheques_recebidos_cents: 0,
      boletos_entregues_assinados_cents: 400,
      vale_ao_motorista_cents: 100,
      combustivel_pedagio_cents: 200,
      outras_despesas_autorizadas_viagem_cents: 50,
    });
    expect(linhasDoCaixaParaLegado(p4)).toHaveLength(8);
    expect(linhasDoCaixaParaLegado(p4)[0]).toEqual({ chave: "dinheiro", valor_cents: 1000 });
  });

  it("totais e situação vêm da conta do servidor", () => {
    const conta = contaDoCaixa(
      linhasDoCaixaParaLegado({ ...LINHAS_ZERO, dinheiro_em_especie_contado_cents: 5200 }),
      5000,
    );
    expect(montarTotaisFechamentoP4(conta)).toEqual({
      total_liquido_entregue_ao_caixa_cents: 5200,
      diferenca_cents: 200,
      situacao: "sobra",
    });
    const falta = contaDoCaixa(
      linhasDoCaixaParaLegado({ ...LINHAS_ZERO, dinheiro_em_especie_contado_cents: 4800 }),
      5000,
    );
    expect(montarTotaisFechamentoP4(falta).situacao).toBe("falta");
    const bateu = contaDoCaixa(
      linhasDoCaixaParaLegado({ ...LINHAS_ZERO, dinheiro_em_especie_contado_cents: 5000 }),
      5000,
    );
    expect(montarTotaisFechamentoP4(bateu).situacao).toBe("bateu");
  });

  it("envelope do fechamento: pedidos, pdfs same-origin e totais nulos sem fechamento", () => {
    const semFechamento = montarFechamentoP4_1({
      cargaId: "carga-1",
      paradas: [{ order_id: "o1", numero: 1, total_cents: 5000, conferido: false }],
      fechamento: null,
      conferidoPor: null,
      conciliadoEm: null,
      conciliadoPor: null,
    });
    expect(semFechamento.totais).toBeNull();
    expect(semFechamento.pedidos[0]).toEqual({
      order_id: "o1",
      numero: "PED-0001",
      total_cents: 5000,
      conferido: false,
    });
    expect(semFechamento.pdfs.romaneio_url).toBe(
      "/api/v1/expedicao-bff/cargas/carga-1/romaneio",
    );
    expect(semFechamento.pdfs.fechamento_url).toBe(
      "/api/v1/expedicao-bff/cargas/carga-1/fechamento/pdf",
    );
    const linhas = { ...LINHAS_ZERO, dinheiro_em_especie_contado_cents: 5000 };
    const conta = contaDoCaixa(linhasDoCaixaParaLegado(linhas), 5000);
    const comFechamento = montarFechamentoP4_1({
      cargaId: "carga-1",
      paradas: [{ order_id: "o1", numero: 1, total_cents: 5000, conferido: true }],
      fechamento: {
        linhas: linhasDoCaixaParaLegado(linhas),
        conta,
        conferente_nome: "Conferente",
        conferido_em: "2026-12-31T12:00:00.000Z",
        observacao: "ok",
      },
      conferidoPor: "Gestor",
      conciliadoEm: "2026-12-31T13:00:00.000Z",
      conciliadoPor: "Gestor",
    });
    expect(comFechamento.totais).toEqual({
      total_liquido_entregue_ao_caixa_cents: 5000,
      diferenca_cents: 0,
      situacao: "bateu",
    });
    expect(comFechamento.conferido_por).toBe("Gestor");
    expect(comFechamento.conciliado_em).toBe("2026-12-31T13:00:00.000Z");
  });

  it("conciliação agrega contagens e total baixado das linhas (nunca do corpo)", () => {
    const c = montarConciliacaoP4_1({
      jaConciliada: true,
      linhas: [
        {
          order_id: "o1",
          numero: "PED-0001",
          resultado: "baixado",
          valor_cents: 1000,
          motivo: "Recebimento confirmado.",
          saldo_restante_cents: 0,
        },
        {
          order_id: "o2",
          numero: "PED-0002",
          resultado: "em_aberto",
          valor_cents: null,
          motivo: "Não foi marcado como pago no fechamento.",
          saldo_restante_cents: 500,
        },
      ],
    });
    expect(c).toMatchObject({
      ja_conciliada: true,
      baixados: 1,
      em_aberto: 1,
      total_baixado_cents: 1000,
    });
  });

  it("situação fiscal humana não expõe status cru", () => {
    expect(situacaoFiscalHumana("autorizada")).toBe("Nota autorizada");
    expect(situacaoFiscalHumana("cancelada")).toBe("Nota cancelada");
    expect(situacaoFiscalHumana(null)).toBeNull();
  });
});

describe("P4.1 F2 — timeline com rótulos humanos (AD-P4.1-08)", () => {
  const eventoBase: EventoTimeline = {
    id: "audit:1",
    em: "2026-12-31T12:00:00.000Z",
    tipo: "shipment_order.separado",
    fonte: "auditoria",
    ator: { user_id: "u1", nome: null },
    resource: { tipo: "shipment_orders", id: "so1" },
    local: null,
    evidencia: null,
    detalhes: { order_id: "o1" },
  };

  it("rótulos conhecidos e desconhecido → 'Evento registrado'", () => {
    expect(rotuloEventoP4_1("shipment_order.separado")).toBe("Pedido separado");
    expect(rotuloEventoP4_1("shipment_order.reconferido")).toBe("Reconferência registrada");
    expect(rotuloEventoP4_1("shipment.rota.iniciada")).toBe("Rota publicada");
    expect(rotuloEventoP4_1("shipment.fechamento_salvo")).toBe("Fechamento gravado");
    expect(rotuloEventoP4_1("shipment.conciliado")).toBe("Carga conciliada");
    expect(rotuloEventoP4_1("shipment.romaneio_gerado")).toBe("Romaneio gerado");
    expect(rotuloEventoP4_1("aviso_whatsapp_falhou", { motivo: "sem contato" })).toBe(
      "Falha no aviso WhatsApp",
    );
    expect(rotuloEventoP4_1("aviso_whatsapp_falhou", { motivo: "rate_limited" })).toBe(
      "Falha no aviso WhatsApp",
    );
    expect(
      rotuloEventoP4_1("aviso_whatsapp_falhou", { motivo: "pedido_sem_contato" }),
    ).toBe("Falha no aviso WhatsApp: Pedido sem contato");
    expect(rotuloEventoP4_1("evento_desconhecido_xyz")).toBe("Evento registrado");
  });

  it("resolve nome do ator, normaliza data e não expõe payload cru", () => {
    const evento = montarEventoP4_1(
      { ...eventoBase, detalhes: { order_id: "o1", telefone: "11999998888", motivo: "x" } },
      { nomesPorUserId: new Map([["u1", "Operador Sintético"]]) },
    );
    expect(evento).toMatchObject({
      id: "audit:1",
      tipo: "shipment_order.separado",
      rotulo: "Pedido separado",
      em: "2026-12-31T12:00:00.000Z",
      ator: { nome: "Operador Sintético", papel: "Expedição" },
      resumo_antes: "A separar",
      resumo_depois: "Separado",
    });
    expect(JSON.stringify(evento)).not.toContain("11999998888");
    const semAtor = montarEventoP4_1({ ...eventoBase, ator: { user_id: null, nome: null } });
    expect(semAtor?.ator).toBeNull();
    expect(montarEventoP4_1({ ...eventoBase, em: "data-invalida" })).toBeNull();
  });
});
