import { describe, expect, it, vi } from "vitest";

import { pegarTravaDeRetransmissao } from "./trava-de-retransmissao";

function poolFalso(lockOk: boolean) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: lockOk }] };
    return { rows: [{}] };
  });
  const release = vi.fn();
  const pool = { connect: async () => ({ query, release }) };
  return { pool: pool as never, query, release };
}

describe("trava de retransmissão", () => {
  it("quem pega a trava executa e devolve a conexão ao soltar", async () => {
    const { pool, query, release } = poolFalso(true);
    const trava = await pegarTravaDeRetransmissao("nota-1", pool);
    expect(trava.ok).toBe(true);
    if (!trava.ok) throw new Error("esperava a trava");

    await trava.soltar();
    expect(query.mock.calls.some(([sql]) => String(sql).includes("pg_advisory_unlock"))).toBe(true);
    expect(release).toHaveBeenCalledTimes(1);

    // soltar duas vezes não devolve a mesma conexão duas vezes para o pool.
    await trava.soltar();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("segundo dono recebe ocupado e não executa nada", async () => {
    const { pool, release } = poolFalso(false);
    const trava = await pegarTravaDeRetransmissao("nota-1", pool);
    expect(trava).toEqual({ ok: false, motivo: "ocupado" });
    expect(release).toHaveBeenCalledTimes(1);
  });
});
