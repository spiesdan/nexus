/**
 * A COMPETÊNCIA DA NOTA É O DIA CIVIL BRASILEIRO, NÃO O DIA DO SERVIDOR.
 *
 * ─── O defeito que este arquivo fecha ──────────────────────────────────────
 *
 * O contêiner roda em UTC. `new Date().toISOString().slice(0, 10)` devolve o
 * dia UTC, então uma nota emitida às 21h de 31/12/2026 em Brasília (00h de
 * 01/01/2027 em UTC) era classificada como 2027 — e caía na guarda do RTC um
 * dia antes da virada legal. O mesmo erro existia no sidecar, que usava
 * `date('Y-m-d')` com o fuso do contêiner (UTC).
 *
 * A fonte única é `chaveDoDia` (o mesmo cálculo da tela de pedidos) no fuso
 * da ORGANIZAÇÃO (`organizations.timezone`), com o padrão do produto quando o
 * campo está vazio ou é inválido. O leitor canônico desse campo no produto é
 * `lib/agent-engine/agent/fuso-da-org.ts` (falha aberta, nunca lança). NUNCA
 * use `channel_knobs.timezone`: aquilo é knob anti-ban por canal, não é
 * semeado a partir da organização e cai no literal de São Paulo. O sidecar
 * recebe o valor pronto no payload e só lê o próprio relógio quando o payload
 * é antigo e não traz a chave.
 */
import { chaveDoDia } from "@/lib/tempo/dia";
import { FUSO_PADRAO } from "@/lib/tempo/fusos";

/**
 * `YYYY-MM-DD` do instante de emissão no fuso da organização.
 *
 * `fuso` vazio/inválido cai em {@link FUSO_PADRAO} dentro de `chaveDoDia`, que
 * nunca lança — isto roda no caminho da emissão e não pode derrubar a nota por
 * causa de um campo de configuração.
 */
export function competenciaDaEmissao(
  instante: Date = new Date(),
  fuso?: string | null,
): string {
  return chaveDoDia(instante, fuso ?? FUSO_PADRAO);
}
