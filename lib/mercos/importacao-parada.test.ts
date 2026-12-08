import { describe, expect, it } from "vitest";

import { avaliarImportacaoParada, LIMIAR_RUNS_SEM_NOVOS } from "./importacao-parada";

function run(ordersNew: number, summary: Record<string, unknown>, status = "success") {
  return { status, orders_new: ordersNew, summary };
}

const CONHECIDO = 19882;

describe("importação do Mercos parada", () => {
  it("3 runs sem novos com pedido acima do corte: ALARMA", () => {
    const r = avaliarImportacaoParada([
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: 19908, a_importar: 27 }),
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: 19908, a_importar: 27 }),
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: 19908, a_importar: 27 }),
    ]);

    expect(LIMIAR_RUNS_SEM_NOVOS).toBe(3);
    expect(r.parada).toBe(true);
    expect(r.pendentes).toBe(27);
    expect(r.motivo).toContain("27 pedido(s) acima do corte");
  });

  it("0 novos LEGÍTIMO (lista no topo == conhecido) fica silencioso", () => {
    const r = avaliarImportacaoParada([
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: CONHECIDO, a_importar: 0 }),
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: CONHECIDO, a_importar: 0 }),
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: CONHECIDO, a_importar: 0 }),
    ]);

    expect(r.parada).toBe(false);
    expect(r.pendentes).toBe(0);
    expect(r.motivo).toBeNull();
  });

  it("2 runs sem novos ainda não alarmam (limiar 3)", () => {
    const r = avaliarImportacaoParada([
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: 19908 }),
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: 19908 }),
    ]);
    expect(r.parada).toBe(false);
  });

  it("uma run com novos quebra a sequência", () => {
    const r = avaliarImportacaoParada([
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: 19908 }),
      run(2, { maior_numero_mercos: 19880, maior_numero_lista: 19882 }),
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: 19908 }),
    ]);
    expect(r.parada).toBe(false);
    expect(r.runsSemNovos).toBe(1);
  });

  it("run antiga sem o campo explícito usa o stdout do coletor", () => {
    const stdout = "...\n  corte atingido na pagina 1 (maior numero 19908 <= 70006)\n  a importar: 27";
    const r = avaliarImportacaoParada([
      run(0, { maior_numero_mercos: CONHECIDO, stdout }),
      run(0, { maior_numero_mercos: CONHECIDO, stdout }),
      run(0, { maior_numero_mercos: CONHECIDO, stdout }),
    ]);
    expect(r.maiorLista).toBe(19908);
    expect(r.parada).toBe(true);
  });

  it("runs com erro não entram na conta de 'success 0 novos'", () => {
    const r = avaliarImportacaoParada([
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: 19908 }, "error"),
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: 19908 }),
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: 19908 }),
      run(0, { maior_numero_mercos: CONHECIDO, maior_numero_lista: 19908 }),
    ]);
    expect(r.runsSemNovos).toBe(3);
    expect(r.parada).toBe(true);
  });
});
