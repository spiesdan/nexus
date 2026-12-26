import { createHmac } from "node:crypto";

/**
 * Assinatura de webhook da zona (parecer Segurança §4.2 / G2-12):
 * X-Fleetbase-Signature: t=<unix>,v1=<hex hmac_sha256(t + "." + corpo)>
 * O segredo vem por referência G2_* resolvida no ambiente; nunca é logado.
 */
export function assinarWebhook(segredo, timestampSegundos, corpo) {
  const v1 = createHmac("sha256", segredo).update(`${timestampSegundos}.${corpo}`).digest("hex");
  return `t=${timestampSegundos},v1=${v1}`;
}

export function agoraEmSegundos(agoraMs = Date.now()) {
  return Math.floor(agoraMs / 1000);
}
