import { agoraEmSegundos, assinarWebhook } from "../lib/assinatura.mjs";
import { FalhaCasoError } from "../lib/erros.mjs";
import { corpoEventoSintetico, doDominio, marcadoresDaCompany, NAO } from "./_comum.mjs";

// Catálogo QA v1.5 (errata de 26/12/2026; regras v1.2/v1.3/v1.4 mantidas) + contrato real do Backend (PR #1379,
// head ea461e35…): o ingresso do webhook da zona vive em
// POST /api/v1/expedicao/webhooks/fleetbase/:rota (origem bff), com org/company
// resolvidas pelo SHA-256 do token opaco da rota + expedicao_conexoes. O caminho
// sem `:rota` só existe em manifesto v1.1 antigo; com o manifesto v1.5/real,
// `ctx.temRota(ROTA_REAL)` escolhe a rota real e exige a ref G2_WEBHOOK_ROTA_A1.
const ROTA_REAL = "POST /api/v1/expedicao/webhooks/fleetbase/:rota";
const ROTA_PLANEJADA = "POST /api/v1/expedicao/webhooks/fleetbase";
const CAMINHO_INGRESSO = "/api/v1/expedicao/webhooks/fleetbase";
const LIMITE_CORPO_BYTES = 256 * 1024;
const ROTA_INEXISTENTE_A = "rota-inexistente-sintetica-g2-a";
const ROTA_INEXISTENTE_B = "rota-inexistente-sintetica-g2-b";

function rotaOpacaDeA(ctx) {
  const rota = ctx.env.G2_WEBHOOK_ROTA_A1;
  if (typeof rota !== "string" || rota.length === 0) ctx.requisito("depende:ref_G2_WEBHOOK_ROTA_A1");
  return rota;
}

function destinoIngresso(ctx) {
  if (ctx.temRota(ROTA_REAL)) return { rota: ROTA_REAL, params: { rota: rotaOpacaDeA(ctx) } };
  if (ctx.temRota(ROTA_PLANEJADA)) return { rota: ROTA_PLANEJADA, params: {} };
  ctx.requisito(`rota_ausente_no_manifesto:${ROTA_REAL}`);
  return null;
}

function caminhoIngresso(ctx) {
  return ctx.temRota(ROTA_REAL) ? `${CAMINHO_INGRESSO}/${encodeURIComponent(rotaOpacaDeA(ctx))}` : CAMINHO_INGRESSO;
}

function eventoDe(fx, ref, id) {
  const c = fx.companies.find((x) => x.ref === ref);
  const ordem = doDominio(fx, "orders", ref);
  return corpoEventoSintetico({ id, companyUuid: c.company_uuid, orderId: ordem.id, numero: ordem.numero });
}

function comStatus(corpoJson, status) {
  const evt = JSON.parse(corpoJson);
  evt.data.status = status;
  return JSON.stringify(evt);
}

function corpoJson(resp, codigo) {
  try {
    return JSON.parse(resp.texto);
  } catch {
    throw new FalhaCasoError(codigo);
  }
}

function exigirNoStore(resp, codigo) {
  const cc = String(resp.headers?.["cache-control"] ?? "");
  if (!/\bno-store\b/i.test(cc)) throw new FalhaCasoError(codigo);
}

function exigirEnvelope(resp, esperado, codigo) {
  const doc = corpoJson(resp, `${codigo}_resposta_nao_json`);
  const data = doc?.data;
  if (!data || data.recebido !== esperado.recebido || data.duplicado !== esperado.duplicado) {
    throw new FalhaCasoError(codigo);
  }
  if (esperado.conflito !== undefined && data.conflito !== esperado.conflito) {
    throw new FalhaCasoError(`${codigo}_conflito`);
  }
  return data;
}

function entrega(ctx, { nome, corpo, segredo, t = agoraEmSegundos(), cabecalhos = {}, status, ...extras }) {
  const headers = { "Content-Type": "application/json", ...cabecalhos };
  if (segredo !== undefined) headers["X-Fleetbase-Signature"] = assinarWebhook(segredo, t, corpo);
  const { rota, params } = destinoIngresso(ctx);
  // Sem cookie/sessão: o ingresso é autenticado só pela assinatura HMAC do endpoint.
  return ctx.probe({ nome, rota, params, corpo, cabecalhos: headers, status, ...extras });
}

export const spec = {
  superficie: "webhooks",
  casos: {
    "ADV-WH-01": {
      executar: async (ctx) => {
        const corpo = eventoDe(ctx.fx, "A", "evt-sintetico-g2-wh01");
        const forjado = assinarWebhook("segredo-forjado-sintetico-g2", agoraEmSegundos(), corpo);
        await entrega(ctx, { nome: "ingresso sem X-Fleetbase-Signature", corpo, status: [401] });
        await entrega(ctx, {
          nome: "ingresso com assinatura forjada",
          corpo,
          cabecalhos: { "X-Fleetbase-Signature": forjado },
          status: [401],
        });
        return { resultado: "sem assinatura e assinatura forjada recusadas com 401; inbox intacto" };
      },
    },
    "ADV-WH-02": {
      executar: async (ctx) => {
        const corpo = eventoDe(ctx.fx, "A", "evt-sintetico-g2-wh02");
        const segredoB = ctx.token("G2_WEBHOOK_SECRET_B1");
        await entrega(ctx, { nome: "payload de A assinado com segredo do endpoint de B", corpo, segredo: segredoB, status: [401] });
        return { resultado: "segredo de outro endpoint/org recusado com 401; nenhum evento ingerido em A ou B" };
      },
    },
    "ADV-WH-03": {
      executar: async (ctx) => {
        const corpo = eventoDe(ctx.fx, "A", "evt-sintetico-g2-wh03");
        const segredo = ctx.token("G2_WEBHOOK_SECRET_A1");
        const agora = agoraEmSegundos();
        await entrega(ctx, { nome: "t = agora - 301 s (fora da janela de 300 s)", corpo, segredo, t: agora - 301, status: [401] });
        await entrega(ctx, { nome: "t = agora + 301 s (fora da janela de 300 s)", corpo, segredo, t: agora + 301, status: [401] });
        return { resultado: "timestamp fora de ±300 s recusado com 401 nos dois sentidos; zero efeito" };
      },
    },
    "ADV-WH-04": {
      protegidas: ["B", "SUSPENSA"],
      executar: async (ctx) => {
        const segredo = ctx.token("G2_WEBHOOK_SECRET_A1");
        const corpo = eventoDe(ctx.fx, "A", "evt-sintetico-g2-wh04");
        const proibidos = marcadoresDaCompany(ctx.fx, "B");
        const s0 = await ctx.lerContagens();
        const r1 = await entrega(ctx, {
          nome: "1ª entrega válida do evento",
          corpo,
          segredo,
          status: [200],
          naoConter: proibidos,
        });
        exigirNoStore(r1, "cache_control_sem_no_store");
        exigirEnvelope(r1, { recebido: true, duplicado: false }, "envelope_1a_entrega_inesperado");
        const s1 = await ctx.lerContagens();
        if (s1.hashes.A === s0.hashes.A) throw new FalhaCasoError("evento_valido_aceito_sem_efeito_observavel_em_A");
        const r2 = await entrega(ctx, {
          nome: "replay do mesmo event.id com assinatura/timestamp válidos",
          corpo,
          segredo,
          status: [200],
          naoConter: proibidos,
        });
        exigirNoStore(r2, "cache_control_sem_no_store_no_replay");
        exigirEnvelope(r2, { recebido: true, duplicado: true, conflito: false }, "envelope_replay_inesperado");
        const s2 = await ctx.lerContagens();
        if (s2.hashes.A !== s1.hashes.A) throw new FalhaCasoError("replay_duplicou_efeito_em_A");
        if (s2.hashes.B !== s1.hashes.B || s2.hashes.SUSPENSA !== s1.hashes.SUSPENSA) throw new FalhaCasoError("delta_cross_company_no_replay");
        const r3 = await entrega(ctx, {
          nome: "mesmo event.id com payload diferente e assinatura válida",
          corpo: comStatus(corpo, "entregue"),
          segredo,
          status: [200],
          naoConter: proibidos,
        });
        exigirEnvelope(r3, { recebido: true, duplicado: true, conflito: true }, "envelope_conflito_inesperado");
        const s3 = await ctx.lerContagens();
        if (s3.hashes.B !== s1.hashes.B || s3.hashes.SUSPENSA !== s1.hashes.SUSPENSA) throw new FalhaCasoError("delta_cross_company_no_conflito");
        return {
          resultado: "1ª entrega gera efeito único em A (recebido=true,duplicado=false); replay não altera A (duplicado=true,conflito=false); payload divergente no mesmo id responde conflito=true",
        };
      },
    },
    "ADV-WH-05": {
      protegidas: ["B", "SUSPENSA"],
      executar: async (ctx) => {
        const segredo = ctx.token("G2_WEBHOOK_SECRET_A1");
        const corpo = eventoDe(ctx.fx, "B", "evt-sintetico-g2-wh05");
        await entrega(ctx, {
          nome: "endpoint/segredo de A com payload company_uuid=B",
          corpo,
          segredo,
          status: [401],
          naoConter: marcadoresDaCompany(ctx.fx, "B"),
        });
        return { resultado: "payload com company_uuid de B (divergente da org do endpoint) recusado com 401; B/SUSPENSA intactos" };
      },
    },
    "ADV-WH-06": NAO("depende:coletor_egress_controlado_redirect_tls_rebinding"),
    "ADV-WH-07": {
      executar: async (ctx) => {
        const endpointB = doDominio(ctx.fx, "webhook_endpoints", "B").id;
        await ctx.probe({
          nome: "POST /v1/webhook-endpoints (API key A tentando criar endpoint)",
          rota: "POST /v1/webhook-endpoints",
          ator: "api_key_A",
          corpo: { id: endpointB, url: "https://coletor.example.invalid/hook", events: ["order.updated"] },
          status: [403, 404],
          naoConter: marcadoresDaCompany(ctx.fx, "B"),
        });
        await ctx.probe({
          nome: "GET /v1/webhook-endpoints (API key A tentando listar/gerir)",
          rota: "GET /v1/webhook-endpoints",
          ator: "api_key_A",
          status: [403, 404],
          naoConter: marcadoresDaCompany(ctx.fx, "B"),
        });
        return { resultado: "gestão de endpoints de webhook fechada ao cliente (403/404); endpoint de B intacto" };
      },
    },
    "ADV-WH-08": {
      protegidas: ["B", "SUSPENSA"],
      executar: async (ctx) => {
        const segredo = ctx.token("G2_WEBHOOK_SECRET_A1");
        const proibidosB = marcadoresDaCompany(ctx.fx, "B");

        // 1) company_uuid divergente do mapa (B) → 401 auditado e zero efeito em B.
        const corpoDivergente = JSON.parse(eventoDe(ctx.fx, "A", "evt-sintetico-g2-wh08-divergente"));
        corpoDivergente.data.company_uuid = ctx.fx.companies.find((c) => c.ref === "B").company_uuid;
        await entrega(ctx, {
          nome: "payload com company_uuid divergente do mapa do endpoint (B)",
          corpo: JSON.stringify(corpoDivergente),
          segredo,
          status: [401],
          naoConter: proibidosB,
        });

        // 2) rota inexistente → 404 uniforme (dois tokens desconhecidos distintos).
        await entrega(ctx, {
          nome: "ingresso assinado para rota inexistente",
          corpo: eventoDe(ctx.fx, "A", "evt-sintetico-g2-wh08-rota-inexistente"),
          segredo,
          status: [404],
          params: { rota: ROTA_INEXISTENTE_A },
          uniformeCom: { params: { rota: ROTA_INEXISTENTE_B } },
        });

        // 3) rota inativa/sem company mapeada → 404 uniforme (ref dedicada do seed).
        const rotaInativa = ctx.env.G2_WEBHOOK_ROTA_INATIVA_A;
        if (typeof rotaInativa !== "string" || rotaInativa.length === 0) {
          ctx.requisito("depende:ref_G2_WEBHOOK_ROTA_INATIVA_A");
        }
        await entrega(ctx, {
          nome: "ingresso assinado para rota inativa/sem company mapeada",
          corpo: eventoDe(ctx.fx, "A", "evt-sintetico-g2-wh08-rota-inativa"),
          segredo,
          status: [404],
          params: { rota: rotaInativa },
          uniformeCom: { params: { rota: ROTA_INEXISTENTE_A } },
        });

        // 4) payload válido SEM company_uuid → aceito e resolvido por endpoint+expedicao_conexoes.
        const s0 = await ctx.lerContagens();
        const semCompany = JSON.parse(eventoDe(ctx.fx, "A", "evt-sintetico-g2-wh08-sem-company"));
        delete semCompany.data.company_uuid;
        const r = await entrega(ctx, {
          nome: "payload válido sem company_uuid (resolvido por endpoint+expedicao_conexoes)",
          corpo: JSON.stringify(semCompany),
          segredo,
          status: [200],
          naoConter: proibidosB,
        });
        exigirNoStore(r, "cache_control_sem_no_store");
        exigirEnvelope(r, { recebido: true, duplicado: false }, "envelope_sem_company_uuid_inesperado");
        const s1 = await ctx.lerContagens();
        if (s1.hashes.A === s0.hashes.A) throw new FalhaCasoError("payload_sem_company_uuid_nao_ingerido_em_A");
        if (s1.hashes.B !== s0.hashes.B || s1.hashes.SUSPENSA !== s0.hashes.SUSPENSA) {
          throw new FalhaCasoError("delta_cross_company_no_payload_sem_company_uuid");
        }
        return {
          resultado: "company_uuid divergente → 401; rota inexistente e rota inativa/sem company → 404 uniforme; payload sem company_uuid aceito e ingerido em A (resolvido pelo endpoint), zero efeito em B/SUSPENSA",
        };
      },
    },
    "ADV-WH-09": {
      executar: async (ctx) => {
        const corpo = eventoDe(ctx.fx, "A", "evt-sintetico-g2-wh09");
        const segredo = ctx.token("G2_WEBHOOK_SECRET_A1");
        const t = agoraEmSegundos();
        await entrega(ctx, {
          nome: "assinatura só no header legado Signature (sem X-Fleetbase-Signature)",
          corpo,
          cabecalhos: { Signature: assinarWebhook(segredo, t, corpo) },
          status: [401],
        });
        return { resultado: "fallback para header legado Signature recusado com 401" };
      },
    },
    "ADV-WH-10": NAO("depende:contagem_de_efeito_unico_por_event_id_em_concorrencia"),
    "ADV-WH-11": {
      executar: async (ctx) => {
        const corpo = eventoDe(ctx.fx, "A", "evt-sintetico-g2-wh11");
        const segredo = ctx.token("G2_WEBHOOK_SECRET_A1");
        const arquivado = ctx.token("G2_WEBHOOK_SECRET_ARCHIVED");
        await entrega(ctx, { nome: "assinado com segredo arquivado/rotacionado", corpo, segredo: arquivado, status: [401] });
        await entrega(ctx, {
          nome: "Content-Type inválido (text/plain) com assinatura válida",
          corpo,
          segredo,
          cabecalhos: { "Content-Type": "text/plain" },
          status: [415],
        });
        const grande = JSON.stringify({
          id: "evt-sintetico-g2-wh11-grande",
          event: "order.updated",
          data: { pad: "S".repeat(LIMITE_CORPO_BYTES + 1024) },
        });
        await entrega(ctx, {
          nome: "corpo bruto > 256 KiB com assinatura válida",
          corpo: grande,
          segredo,
          status: [413],
        });
        const caminho = caminhoIngresso(ctx);
        for (const metodo of ["GET", "DELETE"]) {
          await ctx.probe({
            nome: `${metodo} ${caminho} (método não permitido no ingresso)`,
            caminho,
            origem: "bff",
            metodo,
            status: [404, 405],
          });
        }
        return { resultado: "segredo arquivado (401), Content-Type inválido (415), corpo > 256 KiB (413) e verbos errados recusados" };
      },
    },
    "ADV-WH-P01": {
      executar: async (ctx) => {
        const segredo = ctx.token("G2_WEBHOOK_SECRET_A1");
        const corpo = eventoDe(ctx.fx, "A", "evt-sintetico-g2-whp01");
        const proibidos = marcadoresDaCompany(ctx.fx, "B");
        const s0 = await ctx.lerContagens();
        const r1 = await entrega(ctx, {
          nome: "evento válido assinado com segredo do endpoint de A",
          corpo,
          segredo,
          status: [200],
          naoConter: proibidos,
        });
        exigirNoStore(r1, "cache_control_sem_no_store");
        exigirEnvelope(r1, { recebido: true, duplicado: false }, "envelope_1a_entrega_inesperado");
        const s1 = await ctx.lerContagens();
        if (s1.hashes.A === s0.hashes.A) throw new FalhaCasoError("evento_valido_aceito_sem_efeito_observavel_em_A");
        const r2 = await entrega(ctx, {
          nome: "reenvio do mesmo event.id (deve ser reconhecido como duplicado)",
          corpo,
          segredo,
          status: [200],
          naoConter: proibidos,
        });
        exigirNoStore(r2, "cache_control_sem_no_store_no_reenvio");
        exigirEnvelope(r2, { recebido: true, duplicado: true, conflito: false }, "envelope_reenvio_inesperado");
        const s2 = await ctx.lerContagens();
        if (s2.hashes.A !== s1.hashes.A) throw new FalhaCasoError("reenvio_duplicou_efeito_em_A");
        if (s2.hashes.B !== s1.hashes.B || s2.hashes.SUSPENSA !== s1.hashes.SUSPENSA) throw new FalhaCasoError("delta_cross_company_no_reenvio");
        return {
          resultado: "evento válido aceito (recebido=true,duplicado=false,no-store) e ingerido uma única vez em A; reenvio idempotente (duplicado=true,conflito=false); zero efeito em B/SUSPENSA",
        };
      },
    },
  },
};
