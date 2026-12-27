/**
 * Contrato HTTP de login do console (ADV-AUTH-11).
 *
 * O login por e-mail+senha do console era só server action (`app/actions/auth/
 * signInWithPassword.ts`); o G2 precisa de uma rota HTTP real para medir que
 * e-mail existente (A/B/SUSPENSA) e inexistente respondem exatamente igual,
 * sem enumeração de conta por corpo, cabeçalho ou tempo.
 *
 * Regras do contrato:
 *  - corpo JSON estrito `{ email, password }` (campo extra → 422);
 *  - credencial errada → SEMPRE 401 com o mesmo envelope (`invalid_credentials`),
 *    `Cache-Control: no-store`, sem eco do e-mail/senha e sem token;
 *  - piso de tempo: toda falha leva pelo menos `PISO_RESPOSTA_FALHA_MS` desde o
 *    início da requisição. O GoTrue responde rápido quando o e-mail não existe
 *    (não há bcrypt para comparar), então sem o piso a mediana de tempo
 *    denunciaria quais e-mails têm conta. O piso só completa o relógio quando a
 *    resposta natural foi mais rápida, e não altera o corpo nem o status;
 *  - rate limit/lockout compartilhados com o login do console (por IP e por
 *    conta) para que a rota HTTP não vire porta de força bruta sem contagem.
 */
import { z } from "zod";

export const PISO_RESPOSTA_FALHA_MS = 250;

export const MENSAGEM_CREDENCIAL_INVALIDA = "E-mail ou senha inválidos.";

export const loginHttpSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    password: z.string().min(1).max(200),
  })
  .strict();

export type LoginHttpInput = z.infer<typeof loginHttpSchema>;

/** Complementa o relógio até `pisoMs` desde `inicioMs` (nunca encurta). */
export async function esperarPisoDeTempo(
  inicioMs: number,
  pisoMs: number = PISO_RESPOSTA_FALHA_MS,
  agora: () => number = () => performance.now(),
): Promise<void> {
  const decorrido = agora() - inicioMs;
  const restante = pisoMs - decorrido;
  if (restante <= 0) return;
  await new Promise<void>((resolve) => setTimeout(resolve, restante));
}
