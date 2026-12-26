import { describe, expect, it, vi } from "vitest";

import {
  expurgarLoteArquivosExpedicao,
  type DbExpurgoArquivosExpedicao,
  type LinhaArquivoVencido,
} from "./expurgo";

function fakeDb(linhas: LinhaArquivoVencido[], opts: {
  erroListar?: boolean;
  erroRemover?: boolean;
  erroApagar?: boolean;
} = {}) {
  const removidosPaths: Array<{ bucket: string; paths: string[] }> = [];
  const apagadosIds: string[][] = [];
  const db: DbExpurgoArquivosExpedicao = {
    listarVencidos: vi.fn(async () =>
      opts.erroListar
        ? { data: null, error: { message: "listar falhou" } }
        : { data: linhas, error: null },
    ),
    removerObjetos: vi.fn(async (bucket, paths) => {
      removidosPaths.push({ bucket, paths });
      return opts.erroRemover
        ? { error: { message: "storage recusou" } }
        : { error: null };
    }),
    apagarMetadados: vi.fn(async (ids) => {
      apagadosIds.push(ids);
      return opts.erroApagar ? { error: { message: "delete falhou" } } : { error: null };
    }),
  };
  return { db, removidosPaths, apagadosIds };
}

const AGORA = "2026-12-27T00:00:00.000Z";
const VENCIDOS: LinhaArquivoVencido[] = [
  { id: "a1", bucket: "expedicao-provas", storage_path: "org/a.png" },
  { id: "a2", bucket: "expedicao-provas", storage_path: "org/b.pdf" },
];

describe("expurgo L5 dos arquivos/provas do BFF (F-5)", () => {
  it("remove objeto do bucket privado e depois o metadado; segunda rodada é idempotente", async () => {
    const { db, removidosPaths, apagadosIds } = fakeDb(VENCIDOS);
    const r1 = await expurgarLoteArquivosExpedicao(db, { agoraIso: AGORA, limite: 1000 });
    expect(r1).toEqual({ removidos: 2, error: null });
    expect(removidosPaths).toEqual([
      { bucket: "expedicao-provas", paths: ["org/a.png", "org/b.pdf"] },
    ]);
    expect(apagadosIds).toEqual([["a1", "a2"]]);
    expect(db.listarVencidos).toHaveBeenCalledWith(AGORA, 1000);

    const vazio = fakeDb([]);
    const r2 = await expurgarLoteArquivosExpedicao(vazio.db, { agoraIso: AGORA, limite: 1000 });
    expect(r2).toEqual({ removidos: 0, error: null });
    expect(vazio.db.removerObjetos).not.toHaveBeenCalled();
    expect(vazio.db.apagarMetadados).not.toHaveBeenCalled();
  });

  it("falha ao remover objeto → NÃO apaga metadado (fail-closed, retry preserva rastreabilidade)", async () => {
    const { db, apagadosIds } = fakeDb(VENCIDOS, { erroRemover: true });
    const r = await expurgarLoteArquivosExpedicao(db, { agoraIso: AGORA, limite: 1000 });
    expect(r.error?.message).toContain("storage");
    expect(r.removidos).toBe(0);
    expect(apagadosIds).toEqual([]);
  });

  it("falha ao apagar metadado sobe erro e a rodada seguinte repete a remoção idempotente", async () => {
    const { db } = fakeDb(VENCIDOS, { erroApagar: true });
    const r = await expurgarLoteArquivosExpedicao(db, { agoraIso: AGORA, limite: 1000 });
    expect(r.error?.message).toContain("delete");
    expect(r.removidos).toBe(0);
    expect(db.removerObjetos).toHaveBeenCalledTimes(1);
  });

  it("erro ao listar e prazo/limite inválido falham fechado sem tocar no storage", async () => {
    const erro = fakeDb(VENCIDOS, { erroListar: true });
    expect(
      (await expurgarLoteArquivosExpedicao(erro.db, { agoraIso: AGORA, limite: 1000 })).error
        ?.message,
    ).toContain("listar");
    expect(erro.db.removerObjetos).not.toHaveBeenCalled();

    const ok = fakeDb(VENCIDOS);
    const invalido = await expurgarLoteArquivosExpedicao(ok.db, { agoraIso: AGORA, limite: 0 });
    expect(invalido.error?.message).toContain("invalido");
    expect(ok.db.listarVencidos).not.toHaveBeenCalled();
  });
});
