/**
 * O CÓDIGO DE CONFIRMAÇÃO NÃO PODE SOBREVIVER AO INGEST.
 *
 * O ponto do spike é que o código é sinal de intenção, não texto de conversa:
 * depois do webhook, os 6 dígitos não podem estar em `messages` (corpo/preview),
 * em `webhook_events_log` (corpo cru arquivado antes do handler), em
 * `api_audit_log` nem em `fiscal_events`.
 *
 * O teste entra pelo roteador de produção (`dispatchWahaEvent`), que é o que os
 * dois route handlers chamam — é ele que decide `fromMe` x inbound.
 */
import { describe, expect, it, vi } from "vitest";

const auditoria = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async (entrada: Record<string, unknown>) => {
    auditoria.push(entrada);
  }),
}));

import { gerarCodigoDeConfirmacao } from "@/lib/fiscal/confirmacao-por-codigo";
import { CORPO_REDIGIDO } from "@/lib/fiscal/confirmacao-por-codigo";
import { dispatchWahaEvent, type WahaEnvelope, type WahaPayload } from "@/lib/waha/ingest";

process.env.FISCAL_CODE_SECRET = "segredo-de-teste";

interface Linha {
  [k: string]: unknown;
}

function banco(args: { proposta: Linha; textoOriginal: string }) {
  const messages: Linha[] = [];
  const propostas: Linha[] = [args.proposta];
  const webhook: Linha[] = [
    {
      id: "log-1",
      organization_id: "org-1",
      provider: "waha",
      external_id: args.proposta.external_id,
      received_at: new Date().toISOString(),
      raw_body: JSON.stringify({ payload: { body: args.textoOriginal } }),
      payload_parsed: { payload: { body: args.textoOriginal } },
    },
  ];
  const eventos: Linha[] = [];
  const previews: string[] = [];

  const tabela = (linhas: Linha[]) => {
    const filtros: Array<(l: Linha) => boolean> = [];
    let patch: Linha | null = null;
    let returning = false;
    const q: Record<string, unknown> = {};

    q.select = () => q;
    q.eq = (coluna: string, valor: unknown) => {
      filtros.push((l) => l[coluna] === valor);
      return q;
    };
    q.in = (coluna: string, valores: unknown[]) => {
      filtros.push((l) => valores.includes(l[coluna]));
      return q;
    };
    q.is = (coluna: string, valor: unknown) => {
      filtros.push((l) => (l[coluna] ?? null) === valor);
      return q;
    };
    q.gte = (coluna: string, valor: string) => {
      filtros.push((l) => String(l[coluna]) >= valor);
      return q;
    };
    q.order = () => q;
    q.limit = () => q;
    q.update = (novo: Linha) => {
      patch = novo;
      return q;
    };
    q.insert = (linha: Linha) => {
      linhas.push({ id: `novo-${linhas.length + 1}`, ...linha });
      return {
        select: () => ({
          async maybeSingle() {
            return { data: { id: linhas[linhas.length - 1]!.id }, error: null };
          },
        }),
        then: (ok: (v: unknown) => unknown) =>
          Promise.resolve(ok({ data: null, error: null })),
      };
    };
    // O serviço encadeia `.select()` depois do `update` para receber a linha.
    const selectOriginal = q.select as () => unknown;
    q.select = () => {
      if (patch) returning = true;
      return selectOriginal();
    };

    const executar = () => {
      const casadas = linhas.filter((l) => filtros.every((f) => f(l)));
      if (patch) {
        for (const linha of casadas) Object.assign(linha, patch);
        return { data: returning ? (casadas[0] ?? null) : null, error: null };
      }
      return { data: casadas, error: null };
    };

    q.maybeSingle = async () => {
      const r = executar();
      return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: null };
    };
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve(ok(executar()));
    return q;
  };

  const admin = {
    from: (nome: string) => {
      if (nome === "messages") return tabela(messages);
      if (nome === "fiscal_action_proposals") return tabela(propostas);
      if (nome === "webhook_events_log") return tabela(webhook);
      if (nome === "fiscal_events") return tabela(eventos);
      return tabela([]);
    },
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: "conversa-1", error: null };
      if (fn === "fn_mark_conversation_message") {
        previews.push(String(args?.p_preview ?? ""));
        return { data: null, error: null };
      }
      return { data: null, error: null };
    },
  };

  return { admin, messages, propostas, webhook, eventos, previews };
}

const SESSION = {
  id: "sessao-1",
  organization_id: "org-1",
  phone_number: "5511999999999",
  is_warmup_complete: true,
  warmup_started_at: null,
};

function propostaComCodigo(over: Partial<Linha> = {}) {
  const { codigo, salt, hash } = gerarCodigoDeConfirmacao();
  const textoOriginal = `confirmo ${codigo}`;
  return {
    codigo,
    textoOriginal,
    proposta: {
      id: "proposta-1",
      organization_id: "org-1",
      conversation_id: "conversa-1",
      invoice_id: "nota-1",
      action: "corrigir",
      payload: {},
      estado_antes: {},
      token_hash: hash,
      token_salt: salt,
      attempts: 0,
      status: "pending",
      expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      consumed_at: null,
      consumed_from: null,
      created_at: new Date().toISOString(),
      external_id: "ext-1",
      ...over,
    },
  };
}

function envelope(payload: WahaPayload): WahaEnvelope {
  return { event: "message", session: "default", payload };
}

describe("código de confirmação fiscal no ingest", () => {
  it("self-chat do dono consome e não deixa os 6 dígitos em messages, preview, webhook log, audit nem fiscal_events", async () => {
    const { codigo, proposta, textoOriginal } = propostaComCodigo();
    const { admin, messages, webhook, eventos, previews } = banco({ proposta, textoOriginal });

    const payload: WahaPayload = {
      id: "ext-1",
      fromMe: true,
      to: "5511999999999@c.us",
      body: textoOriginal,
      type: "chat",
      timestamp: 1_760_000_000,
    };

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(payload), "req-1");

    expect(proposta.status).toBe("consumed");
    expect(proposta.consumed_from).toBe("fromMe");
    expect(messages).toHaveLength(1);
    expect(messages[0]!.body).toBe(CORPO_REDIGIDO);
    expect(JSON.stringify(messages)).not.toContain(codigo);
    expect(previews).toEqual([CORPO_REDIGIDO]);
    expect(JSON.stringify(previews)).not.toContain(codigo);
    expect(JSON.stringify(webhook)).not.toContain(codigo);
    expect(webhook[0]!.raw_body).toContain(CORPO_REDIGIDO);
    expect(JSON.stringify(auditoria)).not.toContain(codigo);
    expect(JSON.stringify(eventos)).not.toContain(codigo);
  });

  it("fromMe para cliente não consome, redige o preview e gera recusa", async () => {
    const { codigo, proposta, textoOriginal } = propostaComCodigo({ external_id: "ext-2" });
    const { admin, messages, webhook, eventos, previews } = banco({ proposta, textoOriginal });

    const payload: WahaPayload = {
      id: "ext-2",
      fromMe: true,
      to: "5511888888888@c.us",
      body: textoOriginal,
      type: "chat",
      timestamp: 1_760_000_000,
    };

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(payload), "req-2");

    expect(proposta.status).toBe("pending");
    expect(proposta.consumed_at).toBeNull();
    expect(messages).toHaveLength(1);
    expect(messages[0]!.body).toBe(CORPO_REDIGIDO);
    expect(JSON.stringify(messages)).not.toContain(codigo);
    expect(previews).toEqual([CORPO_REDIGIDO]);
    expect(JSON.stringify(webhook)).not.toContain(codigo);
    expect(JSON.stringify(auditoria)).not.toContain(codigo);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]!.status).toBe("recusada");
    expect(JSON.stringify(eventos)).not.toContain(codigo);
  });

  it("inbound de terceiro não consome, redige e gera evento de recusa", async () => {
    const { codigo, proposta, textoOriginal } = propostaComCodigo({ external_id: "ext-3" });
    const { admin, messages, webhook, eventos, previews } = banco({ proposta, textoOriginal });

    const payload: WahaPayload = {
      id: "ext-3",
      fromMe: false,
      from: "5511888888888@c.us",
      body: textoOriginal,
      type: "chat",
      timestamp: 1_760_000_000,
    };

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(payload), "req-3");

    expect(proposta.status).toBe("pending");
    expect(proposta.consumed_at).toBeNull();
    expect(messages).toHaveLength(1);
    expect(messages[0]!.body).toBe(CORPO_REDIGIDO);
    expect(JSON.stringify(messages)).not.toContain(codigo);
    expect(previews).toEqual([CORPO_REDIGIDO]);
    expect(JSON.stringify(webhook)).not.toContain(codigo);
    expect(JSON.stringify(auditoria)).not.toContain(codigo);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]!.tipo).toBe("erro");
    expect(JSON.stringify(eventos)).not.toContain(codigo);
  });

  it("sem phone_number na sessão, nem o self-chat consome (vínculo ainda não existe)", async () => {
    const { codigo, proposta, textoOriginal } = propostaComCodigo({ external_id: "ext-4" });
    const { admin, propostas, eventos, previews } = banco({ proposta, textoOriginal });
    const semTelefone = { ...SESSION, phone_number: undefined };

    const payload: WahaPayload = {
      id: "ext-4",
      fromMe: true,
      to: "5511999999999@c.us",
      body: textoOriginal,
      type: "chat",
      timestamp: 1_760_000_000,
    };

    await dispatchWahaEvent(admin as never, semTelefone as never, envelope(payload), "req-4");

    expect(propostas[0]!.status).toBe("pending");
    expect(propostas[0]!.consumed_at).toBeNull();
    expect(eventos).toHaveLength(1);
    expect(eventos[0]!.status).toBe("recusada");
    expect(previews).toEqual([CORPO_REDIGIDO]);
    expect(JSON.stringify(eventos)).not.toContain(codigo);
  });

  it("reentrega depois do consumo não devolve o código ao webhook log", async () => {
    const { codigo, proposta, textoOriginal } = propostaComCodigo({
      external_id: "ext-5",
      status: "consumed",
      consumed_at: new Date().toISOString(),
      consumed_from: "fromMe",
    });
    const { admin, messages, webhook, eventos, previews } = banco({ proposta, textoOriginal });

    const payload: WahaPayload = {
      id: "ext-5",
      fromMe: true,
      to: "5511999999999@c.us",
      body: textoOriginal,
      type: "chat",
      timestamp: 1_760_000_000,
    };

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(payload), "req-5");

    expect(proposta.status).toBe("consumed");
    expect(messages).toHaveLength(1);
    expect(messages[0]!.body).toBe(CORPO_REDIGIDO);
    expect(JSON.stringify(messages)).not.toContain(codigo);
    expect(previews).toEqual([CORPO_REDIGIDO]);
    expect(JSON.stringify(webhook)).not.toContain(codigo);
    expect(webhook[0]!.raw_body).toContain(CORPO_REDIGIDO);
    expect(eventos).toHaveLength(0);
  });
});
