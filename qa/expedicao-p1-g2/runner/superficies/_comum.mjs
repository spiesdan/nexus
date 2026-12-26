import { ID_INEXISTENTE } from "../lib/catalogo.mjs";

export { ID_INEXISTENTE };

/** Caso sem automação possível ainda: motivo objetivo registrado no relatório. */
export const NAO = (motivo) => ({ naoMedido: motivo });

export function company(fx, ref) {
  return fx.companies.find((c) => c.ref === ref);
}

export function doDominio(fx, dominio, ref) {
  return (fx.fixtures_dominio?.[dominio] ?? []).find((x) => x.company === ref);
}

/** Valores sintéticos exclusivos da company: qualquer um no corpo/resposta é vazamento. */
export function marcadoresDaCompany(fx, ref) {
  const out = new Set();
  const c = company(fx, ref);
  if (c) for (const k of ["company_uuid", "slug", "nome"]) out.add(c[k]);
  for (const d of [
    "orders",
    "proofs_proof_files",
    "positions",
    "vehicles_trailers_documents",
    "issues",
    "fuel_reports",
    "reports_exports",
    "notifications",
    "webhook_endpoints",
    "tracking_publico",
  ]) {
    for (const x of fx.fixtures_dominio?.[d] ?? []) {
      if (x.company !== ref) continue;
      for (const k of ["id", "proof_id", "numero", "arquivo_sintetico", "placa", "documento", "template", "destinatario", "titulo"]) {
        if (typeof x[k] === "string" && x[k].length >= 6) out.add(x[k]);
      }
    }
  }
  const ord = doDominio(fx, "orders", ref);
  if (ord) {
    out.add(ord.numero);
    out.add(ord.id);
  }
  const man = doDominio(fx, "manifests_stops_events", ref);
  if (man) {
    out.add(man.manifest_id);
    for (const k of [...(man.stops ?? []), ...(man.events ?? [])]) out.add(k);
  }
  const drv = (fx.drivers ?? []).find((d) => d.company === ref);
  if (drv) for (const k of ["id", "nome", "email", "telefone", "documento"]) if (drv[k]) out.add(drv[k]);
  const cust = (fx.customers ?? []).find((d) => d.company === ref);
  if (cust) for (const k of ["id", "nome", "email"]) if (cust[k]) out.add(cust[k]);
  const usr = (fx.usuarios_console ?? []).find((d) => d.company === ref);
  if (usr) for (const k of ["id", "email"]) if (usr[k]) out.add(usr[k]);
  return [...out].filter((v) => typeof v === "string" && v.length >= 6);
}

/** PII/identidade do motorista da própria company (para páginas públicas). */
export function identidadeMotorista(fx, ref) {
  const drv = (fx.drivers ?? []).find((d) => d.company === ref);
  if (!drv) return [];
  return [drv.nome, drv.email, drv.telefone, drv.documento, drv.id].filter((v) => typeof v === "string" && v.length >= 6);
}

export function corpoEventoSintetico({ id = "evt-sintetico-g2-0001", companyUuid, orderId, numero, evento = "order.updated" }) {
  return JSON.stringify({
    id,
    event: evento,
    created_at: "2026-12-26T21:00:00Z",
    data: {
      id: orderId,
      numero,
      company_uuid: companyUuid,
      status: "em_rota",
      updated_at: "2026-12-26T21:00:00Z",
    },
  });
}
