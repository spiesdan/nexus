/**
 * A TRAVA DE RETRANSMISSÃO DE CARTA — uma por nota, entre réplicas.
 *
 * Dois cliques no botão "Retransmitir" não podem transmitir a mesma CC-e duas
 * vezes: a segunda chamada à SEFAZ devolveria 573 (duplicidade) e a trilha
 * ganharia dois resultados para a mesma sequência. Idempotency-Key protege só
 * quem repete a MESMA chave; a trava cobre o clique que chega por outra chave
 * ou por outra réplica.
 *
 * É advisory lock de SESSÃO no Postgres (`pg_try_advisory_lock`), segurado numa
 * conexão dedicada até o fim da transmissão. `pg_try_*` não espera: quem chega
 * segundo recebe `ocupado` e a rota responde 409 — melhor que enfileirar um
 * segundo envio que a SEFAZ recusaria.
 *
 * Sem `SUPABASE_DB_URL` (config ausente) a trava falha fechada (`sem_pool`): a
 * rota responde 503 em vez de transmitir sem serialização.
 */
import type pg from "pg";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";

export type TravaDeRetransmissao =
  | { ok: true; soltar: () => Promise<void> }
  | { ok: false; motivo: "ocupado" | "sem_pool" };

export async function pegarTravaDeRetransmissao(
  invoiceId: string,
  poolInjetado?: pg.Pool,
): Promise<TravaDeRetransmissao> {
  let pool = poolInjetado;
  if (!pool) {
    try {
      pool = getRequestPool();
    } catch {
      return { ok: false, motivo: "sem_pool" };
    }
  }

  const chave = `fiscal:retransmitir:${invoiceId}`;
  const client = await pool.connect();
  try {
    const { rows } = await client.query<{ ok: boolean }>(
      "select pg_try_advisory_lock(hashtext($1)) as ok",
      [chave],
    );
    if (!rows[0]?.ok) {
      client.release();
      return { ok: false, motivo: "ocupado" };
    }
  } catch (err) {
    client.release();
    throw err;
  }

  let solta = false;
  return {
    ok: true,
    soltar: async () => {
      if (solta) return;
      solta = true;
      try {
        await client.query("select pg_advisory_unlock(hashtext($1))", [chave]);
      } finally {
        client.release();
      }
    },
  };
}
