import { describe, expect, it } from "vitest";

import { avaliarImportacaoParada, JANELA_MAXIMA_HORAS, LIMIAR_RUNS_SEM_NOVOS } from "./importacao-parada";

const AGORA = Date.parse("2026-12-08T22:00:00Z");
const CONHECIDO = 19882;
const RECENTE = "2026-12-08T20:00:00Z";

function run(
  ordersNew: number,
  summary: Record<string, unknown>,
  extra: {
    tipo?: string;
    status?: string;
    created_at?: string;
    errors?: unknown;
  } = {},
) {
  return {
    tipo: extra.tipo ?? "importacao",
    status: extra.status ?? "success",
    orders_new: ordersNew,
    created_at: extra.created_at ?? RECENTE,
    summary,
    errors: extra.errors,
  };
}

const COM_PEDIDO = { maior_numero_mercos: CONHECIDO, maior_numero_lista: 19909, a_importar: 27 };
const LEGITIMO = { maior_numero_mercos: CONHECIDO, maior_numero_lista: CONHECIDO, a_importar: 0 };

describe("importação do Mercos parada", () => {
  it("3 importações sem novos com pedido acima do corte: ALARMA", () => {
    const r = avaliarImportacaoParada(
      [run(0, COM_PEDIDO), run(0, COM_PEDIDO), run(0, COM_PEDIDO)],
      { agora: AGORA },
    );
    expect(LIMIAR_RUNS_SEM_NOVOS).toBe(3);
    expect(r.parada).toBe(true);
    expect(r.pendentes).toBe(27);
  });

  it("0 novos LEGÍTIMO (lista no topo) fica silencioso", () => {
    const r = avaliarImportacaoParada(
      [run(0, LEGITIMO), run(0, LEGITIMO), run(0, LEGITIMO)],
      { agora: AGORA },
    );
    expect(r.parada).toBe(false);
    expect(r.pendentes).toBe(0);
  });

  it("reconciliação NÃO conta na sequência: [import0, recon, recon] não alarma", () => {
    const r = avaliarImportacaoParada(
      [
        run(0, COM_PEDIDO),
        run(0, {}, { tipo: "reconciliacao", created_at: "2026-12-08T21:00:00Z" }),
        run(0, {}, { tipo: "reconciliacao", created_at: "2026-12-08T21:05:00Z" }),
      ],
      { agora: AGORA },
    );
    expect(r.runsSemNovos).toBe(1);
    expect(r.parada).toBe(false);
  });

  it("[recon, import0, import0] conta só as 2 importações", () => {
    const runs = [
      run(0, {}, { tipo: "reconciliacao", created_at: "2026-12-08T21:00:00Z" }),
      run(0, COM_PEDIDO, { created_at: "2026-12-08T20:00:00Z" }),
      run(0, COM_PEDIDO, { created_at: "2026-12-07T20:00:00Z" }),
    ];
    const padrao = avaliarImportacaoParada(runs, { agora: AGORA });
    expect(padrao.runsSemNovos).toBe(2);
    expect(padrao.parada).toBe(false); // limiar 3
    expect(avaliarImportacaoParada(runs, { agora: AGORA, limiar: 2 }).parada).toBe(true);
  });

  it("staleness: última importação saudável há 30 h alarma", () => {
    const r = avaliarImportacaoParada(
      [
        run(0, LEGITIMO, { created_at: "2026-12-07T16:00:00Z" }),
        run(0, LEGITIMO, { created_at: "2026-12-06T14:00:00Z" }),
      ],
      { agora: AGORA },
    );
    expect(JANELA_MAXIMA_HORAS).toBe(26);
    expect(r.parada).toBe(true);
    expect(r.motivo).toContain("30 h");
  });

  it("última importação em error alarma mesmo recente", () => {
    const r = avaliarImportacaoParada(
      [run(0, LEGITIMO, { status: "error" }), run(0, LEGITIMO), run(0, LEGITIMO)],
      { agora: AGORA },
    );
    expect(r.parada).toBe(true);
    expect(r.contaBloqueada).toBe(false);
    expect(r.motivo).toContain("falhou");
  });

  it("conta bloqueada no erro da última run tem motivo próprio no health", () => {
    const r = avaliarImportacaoParada(
      [
        run(0, LEGITIMO, {
          status: "error",
          errors: [
            {
              motivo: "mercos_conta_bloqueada",
              detalhe: "mercos_conta_bloqueada: a conta do Mercos está bloqueada temporariamente",
            },
          ],
        }),
        run(0, LEGITIMO),
      ],
      { agora: AGORA },
    );
    expect(r.parada).toBe(true);
    expect(r.contaBloqueada).toBe(true);
    expect(r.motivo).toContain("conta do Mercos está bloqueada temporariamente");
    expect(r.motivo).toContain("pagamento não identificado");
    expect(r.motivo).not.toBe("A última importação do Mercos falhou.");
  });

  it("2 runs sem novos ainda não alarmam; uma run com novos quebra a sequência", () => {
    expect(
      avaliarImportacaoParada([run(0, COM_PEDIDO), run(0, COM_PEDIDO)], { agora: AGORA }).parada,
    ).toBe(false);
    const quebrada = avaliarImportacaoParada(
      [run(0, COM_PEDIDO), run(2, { maior_numero_mercos: 19880, maior_numero_lista: 19882 }), run(0, COM_PEDIDO)],
      { agora: AGORA },
    );
    expect(quebrada.runsSemNovos).toBe(1);
    expect(quebrada.parada).toBe(false);
  });

  it("topo sem scrape (sem lista nem a_importar) fica silencioso", () => {
    const semTopo = { maior_numero_mercos: CONHECIDO };
    const r = avaliarImportacaoParada(
      [run(0, semTopo), run(0, semTopo), run(0, semTopo)],
      { agora: AGORA },
    );
    expect(r.parada).toBe(false);
  });

  it("queued/running NÃO contam como 'sem novos'", () => {
    const emAndamento = (status: string) =>
      avaliarImportacaoParada(
        [
          run(0, COM_PEDIDO, { status, created_at: "2026-12-08T21:50:00Z" }),
          run(0, COM_PEDIDO),
          run(0, COM_PEDIDO, { created_at: "2026-12-07T20:00:00Z" }),
        ],
        { agora: AGORA },
      );
    for (const status of ["queued", "running"]) {
      const r = emAndamento(status);
      expect(r.runsSemNovos).toBe(2);
      expect(r.parada).toBe(false);
    }
  });

  it("queued na frente não esconde a última concluída em error", () => {
    const r = avaliarImportacaoParada(
      [
        run(0, {}, { status: "queued", created_at: "2026-12-08T21:55:00Z" }),
        run(0, LEGITIMO, { status: "error", created_at: "2026-12-08T20:00:00Z" }),
        run(0, LEGITIMO, { created_at: "2026-12-07T20:00:00Z" }),
      ],
      { agora: AGORA },
    );
    expect(r.parada).toBe(true);
    expect(r.motivo).toContain("falhou");
  });

  it("staleness olha a atividade mais recente de qualquer status (queued conta)", () => {
    // A concluída é velha, mas há run queued recém-criada: o cron está vivo.
    // Fila que não anda é outro sinal, não este.
    const r = avaliarImportacaoParada(
      [
        run(0, LEGITIMO, { status: "queued", created_at: "2026-12-08T21:55:00Z" }),
        run(0, LEGITIMO, { created_at: "2026-12-07T16:00:00Z" }),
      ],
      { agora: AGORA },
    );
    expect(r.parada).toBe(false);
  });

  it("limite de staleness é o declarado: 26 h exatas alarmam, 25h59m não", () => {
    const exato = avaliarImportacaoParada(
      [run(0, LEGITIMO, { created_at: "2026-12-07T20:00:00Z" })],
      { agora: AGORA },
    );
    expect(JANELA_MAXIMA_HORAS).toBe(26);
    expect(exato.parada).toBe(true);
    expect(exato.motivo).toContain("26 h");

    const quase = avaliarImportacaoParada(
      [run(0, LEGITIMO, { created_at: "2026-12-07T20:01:00Z" })],
      { agora: AGORA },
    );
    expect(quase.parada).toBe(false);
  });

  it("topo abaixo do conhecido com a_importar > 0 NÃO alarma (caso 13/12)", () => {
    // Medido em produção em 14/12 02:28Z: maior_numero_lista 19953,
    // maior_numero_mercos 19973, a_importar 12 e 4 importações com 0 novos.
    // O `a_importar` conta o que o coletor leu (12), não o que está acima do
    // corte (0). O health ficava degraded sem importação parada.
    const REAL = { maior_numero_mercos: 19973, maior_numero_lista: 19953, a_importar: 12 };
    const quando = "2026-12-13T20:00:00Z";
    const r = avaliarImportacaoParada(
      [
        run(0, REAL, { created_at: quando }),
        run(0, REAL, { created_at: quando }),
        run(0, REAL, { created_at: quando }),
        run(0, REAL, { created_at: quando }),
      ],
      { agora: Date.parse("2026-12-14T02:00:00Z") },
    );
    expect(r.parada).toBe(false);
    expect(r.pendentes).toBe(0);
    expect(r.runsSemNovos).toBe(4);
  });

  it("run antiga sem o campo explícito usa o stdout do coletor", () => {
    const stdout = "corte atingido na pagina 1 (maior numero 19908 <= 70006)\n  a importar: 27";
    const r = avaliarImportacaoParada(
      [
        run(0, { maior_numero_mercos: CONHECIDO, stdout }),
        run(0, { maior_numero_mercos: CONHECIDO, stdout }),
        run(0, { maior_numero_mercos: CONHECIDO, stdout }),
      ],
      { agora: AGORA },
    );
    expect(r.maiorLista).toBe(19908);
    expect(r.parada).toBe(true);
  });
});
