/**
 * O CENSO DA RECONCILIAÇÃO LIDO DO JSONL — sem navegador.
 *
 * O worker coleta a lista uma vez (`--so-lista`) e, quando precisa abrir o
 * detalhe de alguns números, reusa ESTE arquivo (`--lista-entrada`) em vez de
 * varrer a lista inteira de novo. O formato é o mesmo que `coletar.mjs` grava:
 * `{ numero, id_mercos, cliente_nome, data_emissao, status, vendedor }`.
 */
import { existsSync, readFileSync } from "node:fs";

/** Linhas inválidas são descartadas com contagem, nunca viram pedido 0. */
export function lerListaDoCenso(caminho) {
  if (!existsSync(caminho)) throw new Error(`lista-entrada ausente: ${caminho}`);
  const brutos = readFileSync(caminho, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((linha) => {
      try {
        return JSON.parse(linha);
      } catch {
        return null;
      }
    })
    .filter((p) => Number.isInteger(p?.numero) && p.numero > 0);

  return brutos.map((p) => ({
    id: p.id_mercos ?? p.id ?? null,
    numero: p.numero,
    razao_lista: p.cliente_nome ?? p.razao_lista ?? null,
    fantasia_lista: p.fantasia_lista ?? null,
    data_emissao_lista: p.data_emissao ?? null,
    status: p.status ?? null,
    vendedor_lista: p.vendedor ?? null,
  }));
}
