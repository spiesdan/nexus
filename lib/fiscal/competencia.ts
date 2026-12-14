/**
 * A COMPETÊNCIA DA NOTA É O DIA CIVIL DO ESTABELECIMENTO, NÃO O DO SERVIDOR.
 *
 * ─── O defeito que este arquivo fecha ──────────────────────────────────────
 *
 * O contêiner roda em UTC. `new Date().toISOString().slice(0, 10)` devolve o
 * dia UTC, então uma nota emitida às 21h de 31/12/2026 em Brasília (00h de
 * 01/01/2027 em UTC) era classificada como 2027 — e caía na guarda do RTC um
 * dia antes da virada legal. O mesmo erro existia no sidecar, que usava
 * `date('Y-m-d')` com o fuso do contêiner (UTC).
 *
 * ─── Por que a UF vem antes do fuso da organização ─────────────────────────
 *
 * O fato fiscal é o do ESTABELECIMENTO que emite. O `sped-nfe` data o `dhEmi`
 * por `TimeZoneByUF::get($uf)`; se a competência seguisse
 * `organizations.timezone`, uma matriz em São Paulo com filial no Amazonas
 * classificaria a nota das 23h30 de 31/12 em Manaus como 2027 — um dia antes
 * da virada, exatamente o bug que este arquivo existe para fechar.
 *
 * A ordem é: fuso da UF do emitente (`lib/fiscal/fuso-da-uf.ts`, espelho do
 * `TimeZoneByUF`); `organizations.timezone` só quando a UF falta ou não está
 * no mapa; e o padrão do produto no fim. NUNCA use `channel_knobs.timezone`:
 * aquilo é knob anti-ban por canal, não é semeado a partir da organização e
 * cai no literal de São Paulo. O leitor canônico do campo da organização é
 * `lib/agent-engine/agent/fuso-da-org.ts`.
 *
 * O sidecar recebe a data pronta no payload e só lê o próprio relógio quando
 * o payload é antigo e não traz a chave; nesse caso ele usa a mesma UF.
 */
import { fusoDaUf } from "@/lib/fiscal/fuso-da-uf";
import { chaveDoDia } from "@/lib/tempo/dia";
import { FUSO_PADRAO, fusoValido } from "@/lib/tempo/fusos";

/**
 * `YYYY-MM-DD` do instante de emissão no fuso do estabelecimento.
 *
 * `uf` manda; `fusoDaOrganizacao` é fallback e só entra se for IANA válido.
 * `chaveDoDia` degrada no padrão sem lançar — isto roda no caminho da emissão
 * e não pode derrubar a nota por causa de um campo de configuração.
 */
export function competenciaDaEmissao(
  instante: Date = new Date(),
  uf?: string | null,
  fusoDaOrganizacao?: string | null,
): string {
  const daUf = fusoDaUf(uf);
  const fallback =
    fusoDaOrganizacao && fusoValido(fusoDaOrganizacao)
      ? fusoDaOrganizacao
      : FUSO_PADRAO;
  return chaveDoDia(instante, daUf ?? fallback);
}
