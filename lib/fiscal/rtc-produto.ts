/**
 * Regras do RTC no cadastro do produto (0381–0383), em um lugar só.
 *
 * O banco tem CHECKs de formato, coerência CST/cClassTrib e faixa de redução.
 * A rota espelha os mesmos limites para devolver 422 com erro por campo em vez
 * de virar 500 de constraint. `cAtivSN` também usa a regra única de `rtc.ts`
 * (01–04/90; 05–14 são serviço) e a recusa fail-closed de 90 com cClassTrib
 * incompatível quando o par está presente no produto.
 */
import {
  motivoCativsn90Incompativel,
  motivoCativsnRecusado,
  type PendenciaRtc,
} from "./rtc";

export interface CamposRtcDoProduto {
  cst_ibscbs?: string | null;
  cclass_trib?: string | null;
  p_red_ibs?: number | null;
  p_red_cbs?: number | null;
  cativsn?: string | null;
}

/** Problemas de RTC do produto (campo → motivo), na mesma régua do banco. */
export function problemasDoProdutoRtc(produto: CamposRtcDoProduto): PendenciaRtc[] {
  const p: PendenciaRtc[] = [];
  const cst = produto.cst_ibscbs ?? null;
  const cclass = produto.cclass_trib ?? null;

  if (cst !== null && !/^\d{3}$/.test(cst)) {
    p.push({ campo: "cst_ibscbs", motivo: "CST do IBS/CBS tem 3 dígitos." });
  }
  if (cclass !== null && !/^\d{6}$/.test(cclass)) {
    p.push({ campo: "cclass_trib", motivo: "cClassTrib do IBS/CBS tem 6 dígitos." });
  }
  if (
    cst !== null &&
    cclass !== null &&
    /^\d{3}$/.test(cst) &&
    /^\d{6}$/.test(cclass) &&
    cclass.slice(0, 3) !== cst
  ) {
    p.push({
      campo: "cclass_trib",
      motivo:
        "cClassTrib e CST do IBS/CBS não combinam (os 3 primeiros dígitos do cClassTrib são o CST).",
    });
  }

  for (const [campo, valor] of [
    ["p_red_ibs", produto.p_red_ibs],
    ["p_red_cbs", produto.p_red_cbs],
  ] as const) {
    if (valor === null || valor === undefined) continue;
    if (!Number.isFinite(valor) || valor < 0 || valor > 99.99) {
      p.push({ campo, motivo: "Percentual de redução deve estar entre 0 e 99,99%." });
    }
  }

  const cativsn = produto.cativsn ?? null;
  if (cativsn !== null) {
    const motivo = motivoCativsnRecusado(cativsn);
    if (motivo) {
      p.push({ campo: "cativsn", motivo });
    } else if (cclass !== null) {
      const motivo90 = motivoCativsn90Incompativel(cativsn, cclass);
      if (motivo90) p.push({ campo: "cativsn", motivo: motivo90 });
    }
  }

  return p;
}

/** Converte pendências para o `details.fieldErrors` das rotas (422). */
export function pendenciasParaFieldErrors(
  pendencias: readonly PendenciaRtc[],
): Record<string, string[]> {
  const saida: Record<string, string[]> = {};
  for (const p of pendencias) {
    saida[p.campo] = [...(saida[p.campo] ?? []), p.motivo];
  }
  return saida;
}
