/**
 * O FUSO DO ESTABELECIMENTO EMITENTE, PELA UF — a mesma base do `dhEmi`.
 *
 * ─── Por que a UF, e não `organizations.timezone` ──────────────────────────
 *
 * A competência fiscal é o dia civil do ESTABELECIMENTO que emite, e é essa a
 * base que o `sped-nfe` usa para datar o `dhEmi` (`TimeZoneByUF::get($uf)`).
 * `organizations.timezone` é uma preferência de tela: a matriz de uma empresa
 * do Amazonas pode estar em São Paulo e a filial em Manaus. Se a competência
 * seguir a preferência, a nota das 23h30 de 31/12 em Manaus (00h30 de 01/01
 * em Brasília) cai em 2027 e antecipa a guarda do IBS/CBS.
 *
 * `organizations.timezone` continua valendo como fallback quando a UF falta ou
 * não está no mapa — nunca como primeira escolha.
 *
 * A tabela espelha `NFePHP\Common\TimeZoneByUF` do `sped-common`, que é quem
 * data o XML no sidecar. Divergir aqui é emitir com duas datas.
 */
const FUSO_POR_UF: Record<string, string> = {
  AC: "America/Rio_Branco",
  AL: "America/Maceio",
  AM: "America/Manaus",
  AP: "America/Belem",
  BA: "America/Bahia",
  CE: "America/Fortaleza",
  DF: "America/Sao_Paulo",
  ES: "America/Sao_Paulo",
  GO: "America/Sao_Paulo",
  MA: "America/Fortaleza",
  MG: "America/Sao_Paulo",
  MS: "America/Campo_Grande",
  MT: "America/Cuiaba",
  PA: "America/Belem",
  PB: "America/Fortaleza",
  PE: "America/Recife",
  PI: "America/Fortaleza",
  PR: "America/Sao_Paulo",
  RJ: "America/Sao_Paulo",
  RN: "America/Fortaleza",
  RO: "America/Porto_Velho",
  RR: "America/Boa_Vista",
  RS: "America/Sao_Paulo",
  SC: "America/Sao_Paulo",
  SE: "America/Maceio",
  SP: "America/Sao_Paulo",
  TO: "America/Araguaina",
};

/** O fuso IANA da UF, ou `null` quando a UF falta/é desconhecida. */
export function fusoDaUf(uf: string | null | undefined): string | null {
  const chave = uf?.trim().toUpperCase() ?? "";
  return chave === "" ? null : (FUSO_POR_UF[chave] ?? null);
}
