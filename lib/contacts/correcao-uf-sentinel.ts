/**
 * Decisão determinística da UF para a régua antiga (mantida só para leitura e
 * teste). A escrita automática do cron saiu na 0384: agora quem escreve é a
 * rota do gerente, com ensaio a seco, hash, barreira de NF-e e reversão.
 */
import { municipioIbge, ufsPossiveisDoMunicipio } from "@/lib/fiscal/municipio-ibge";

export type DecisaoUf =
  | { pode: true; ufCorreta: string; ufAtual: string; cidade: string }
  | { pode: false; motivo: string };

export function decidirCorrecaoUf(cidade: string | null, uf: string | null): DecisaoUf {
  if (!cidade || !uf) return { pode: false, motivo: "Cidade ou UF vazia." };
  if (municipioIbge(cidade, uf)) return { pode: false, motivo: "Par cidade/UF já resolve no IBGE." };
  const ufs = ufsPossiveisDoMunicipio(cidade);
  if (ufs.length === 0) {
    return { pode: false, motivo: "Nome de município desconhecido na base do IBGE." };
  }
  if (ufs.length > 1) {
    return { pode: false, motivo: `Ambiguidade entre ${ufs.join(", ")} — decisão humana.` };
  }
  if (ufs[0] === uf.trim().toUpperCase()) {
    return { pode: false, motivo: "UF informada já é a única possível." };
  }
  return { pode: true, ufCorreta: ufs[0]!, ufAtual: uf.trim().toUpperCase(), cidade };
}
