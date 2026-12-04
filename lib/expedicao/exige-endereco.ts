/**
 * O ENDEREÇO DE ENTREGA É REQUISITO DE CARGA — não um aviso depois.
 *
 * O caso medido (PED-19831): o pedido entrou na carga com logradouro/cidade/UF/
 * CEP vazios, o destino nasceu `nao_encontrado` e só então alguém descobriu. A
 * regra agora é antes da escrita: sem **logradouro** e **cidade ou CEP** o
 * pedido não entra na carga, e a resposta nomeia o campo que falta — a mesma
 * régua que o gate da geocodificação já usa.
 *
 * Não reescreve pedido antigo: a validação só roda nos caminhos de criação e de
 * montagem/inclusão da carga.
 */
import {
  camposFaltandoDoEndereco,
  motivoDoEnderecoIncompleto,
  partesEfetivas,
} from "@/lib/rotas/geocodificacao-automatica";
import type { PartesEndereco } from "@/lib/rotas/geocodificacao";

export interface EnderecoParaValidar {
  partes?: PartesEndereco | null;
  /** Linha já formatada ("Rua X, 100 — Centro, Cidade/UF, CEP"). */
  linha?: string | null;
}

export type ResultadoDoEndereco =
  | { ok: true; campos_faltando: [] }
  | { ok: false; campos_faltando: string[]; motivo: string };

export function validarEnderecoDeEntrega(endereco: EnderecoParaValidar): ResultadoDoEndereco {
  const partes = partesEfetivas(endereco.partes ?? {}, endereco.linha ?? null);
  const faltando = camposFaltandoDoEndereco(partes);
  if (faltando.length === 0) return { ok: true, campos_faltando: [] };
  return {
    ok: false,
    campos_faltando: faltando,
    motivo: motivoDoEnderecoIncompleto(faltando) ?? `Faltam: ${faltando.join(", ")}.`,
  };
}
