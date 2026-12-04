/**
 * A PLACA — uma régua só para a Frota e para a Expedição.
 *
 * Havia duas: a Frota aceitava placa antiga, de máquina e com hífen; a carga
 * recusava tudo que não fosse Mercosul `ABC1D23`. O resultado era o mesmo
 * veículo existir na Frota e não poder abrir carga. A régua da Frota é a que
 * fica — ela já está no índice único do banco e não recusa o que roda de
 * verdade —, e a normalização é a mesma dos dois lados.
 */
import { z } from "zod";

/** Maiúscula e sem espaço. "abc 1d23" e "ABC1D23" são o mesmo veículo. */
export function normalizarPlaca(placa: string): string {
  return placa.toUpperCase().replace(/\s+/g, "");
}

export const MENSAGEM_PLACA = "Placa deve ter letras e números (ex.: ABC1D23)";

const FORMATO = /^[A-Z0-9-]{5,10}$/;

/**
 * Aceita o formato antigo e o Mercosul, sem recusar reboque/máquina por regex
 * de região. Curta, longa ou com símbolo caem TODAS na mesma mensagem — é o
 * que faz a recusa ser idêntica nos dois caminhos.
 */
export const placaSchema = z
  .string()
  .trim()
  .transform(normalizarPlaca)
  .refine((v) => FORMATO.test(v), MENSAGEM_PLACA);

/** A carga pode nascer sem veículo: vazio passa, o resto segue a mesma régua. */
export const placaOuVaziaSchema = z
  .string()
  .trim()
  .transform(normalizarPlaca)
  .refine((v) => v === "" || FORMATO.test(v), MENSAGEM_PLACA);
