/**
 * Envio do relatório diário — o que o cron das 18:00 faz de verdade.
 *
 * O que este teste prende, sem tocar em WhatsApp:
 * - desligado por padrão; só envia com `settings.relatorio_diario.ativo`;
 * - antes das 18:00 locais, espera;
 * - envia uma vez por dia, mesmo com retry (unique organização+dia);
 * - falha de canal NÃO vira "enviado": a linha fica `falhou` e o próximo tick
 *   tenta de novo no mesmo dia;
 * - o contato "Boss" é resolvido pelo telefone e criado na primeira vez.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  isServiceRoleConfigured: () => false,
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));
vi.mock("@/lib/automation/start-conversation", () => ({
  ensureConversation: vi.fn(),
  sessaoProntaParaEnvio: vi.fn(),
}));
vi.mock("@/lib/relatorios/diario", () => ({
  montarRelatorioDiario: vi.fn(),
}));
/**
 * O teste pergunta a CAPACIDADE, não o provider (invariante 1 da doutrina de
 * canal): o fake de `channel_sessions` devolve um identificador neutro e o
 * mock decide se o canal entrega texto livre fora da janela. A matriz
 * provider→capacidade tem teste próprio em `lib/channels/`.
 */
vi.mock("@/lib/channels/capabilities", () => ({
  capabilitiesOf: vi.fn(() => ({ freeformOutsideWindow: true })),
  DEFAULT_CHANNEL_PROVIDER: "sessao-teste",
}));

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { ensureConversation, sessaoProntaParaEnvio } from "@/lib/automation/start-conversation";
import { capabilitiesOf } from "@/lib/channels/capabilities";
import { montarRelatorioDiario, type RelatorioDiario } from "@/lib/relatorios/diario";
import {
  enviarRelatorioDiario,
  horaNoFuso,
  lerConfigDoRelatorio,
  textoDoRelatorio,
} from "@/lib/relatorios/diario-envio";

const ORG = "22222222-2222-4222-8222-222222222222";
const CONTATO = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const RELATORIO: RelatorioDiario = {
  data_referencia: "2026-12-10",
  timezone: "America/Sao_Paulo",
  janela: { de: "2026-12-10T03:00:00.000Z", ate: "2026-12-11T03:00:00.000Z" },
  fonte: {
    vendas: "commercial_orders",
    notas: "invoices",
    campanhas: "automatic_sales_campaigns",
    conversas: "conversations.last_outbound_at",
  },
  atividade: {
    pedidos_criados: 4,
    notas_emitidas: 1,
    clientes_novos: 2,
    conversas_atendidas: 3,
  },
  vendas: {
    total_cents: 30000,
    qtd: 2,
    por_cidade: [
      { cidade: "Mafra", uf: "SC", total_cents: 10000, qtd: 1 },
      { cidade: "Sem cidade", uf: null, total_cents: 20000, qtd: 1 },
    ],
    por_forma_pagamento: [
      { chave: "boleto", total_cents: 20000, qtd: 1 },
      { chave: "pix", total_cents: 10000, qtd: 1 },
    ],
  },
  mes_ate_agora: { total_cents: 99900, qtd: 3 },
  notas: {
    qtd: 1,
    total_cents: 10000,
    impostos_cents: 1800,
    por_status: [{ status: "autorizada", qtd: 1, total_cents: 10000 }],
  },
  campanhas: {
    ativas: 2,
    por_cidade: [{ cidade: "Mafra", uf: "SC", qtd: 2 }],
    contatos_abordados_hoje: 5,
    respostas_hoje: 1,
  },
};

interface Linha {
  id: string;
  organization_id?: string;
  dia?: string;
  status?: string;
  updated_at?: string;
  message_id?: string | null;
  erro?: string | null;
  display_name?: string;
  phone_number?: string;
}

/**
 * Admin falso para as tabelas que o envio toca. A unique de
 * `daily_report_sends` é aplicada de verdade: é ela que o teste de idempotência
 * precisa exercitar.
 */
function adminFalso(opts: {
  settings: unknown;
  timezone?: string;
  contatoExistente?: Linha | null;
  provider?: string;
  ultimoInbound?: string | null;
}) {
  const envios: Linha[] = [];
  const contatos: Linha[] = [];
  let sequencia = 0;

  if (opts.contatoExistente) contatos.push(opts.contatoExistente);

  const linhasDa = (tabela: string): Linha[] => {
    if (tabela === "daily_report_sends") return envios;
    if (tabela === "contacts") return contatos;
    return [];
  };

  const from = (tabela: string) => {
    const filtros: Array<(l: Linha) => boolean> = [];
    let operacao: "select" | "insert" | "update" = "select";
    let payload: Record<string, unknown> = {};

    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (coluna: string, valor: unknown) => {
      filtros.push((l) => (l as unknown as Record<string, unknown>)[coluna] === valor);
      return q;
    };
    q.in = (coluna: string, valores: unknown[]) => {
      filtros.push((l) => valores.includes((l as unknown as Record<string, unknown>)[coluna]));
      return q;
    };
    q.limit = () => q;
    q.insert = (linha: Record<string, unknown>) => {
      operacao = "insert";
      payload = linha;
      return q;
    };
    q.update = (patch: Record<string, unknown>) => {
      operacao = "update";
      payload = patch;
      return q;
    };

    const executar = (): { data: unknown; error: { code?: string; message: string } | null } => {
      if (tabela === "organizations" && operacao === "select") {
        return { data: { id: ORG, timezone: opts.timezone ?? "America/Sao_Paulo", settings: opts.settings }, error: null };
      }
      if (tabela === "channel_sessions" && operacao === "select") {
        return { data: { id: "sessao-1", provider: opts.provider ?? "sessao-teste" }, error: null };
      }
      if (tabela === "conversations" && operacao === "select") {
        return { data: { id: "conv-1", last_inbound_at: opts.ultimoInbound ?? null }, error: null };
      }

      if (operacao === "insert") {
        sequencia += 1;
        const nova = { ...(payload as Record<string, unknown>), id: `id-${sequencia}` } as unknown as Linha;
        if (tabela === "daily_report_sends") {
          const jaTem = envios.some((e) => e.organization_id === nova.organization_id && e.dia === nova.dia);
          if (jaTem) {
            return { data: null, error: { code: "23505", message: "duplicate key" } };
          }
          nova.updated_at = new Date().toISOString();
        }
        linhasDa(tabela).push(nova);
        return { data: { id: nova.id }, error: null };
      }

      const alvo = linhasDa(tabela).filter((l) => filtros.every((f) => f(l)));
      if (operacao === "update") {
        for (const linha of alvo) Object.assign(linha, payload);
        return { data: alvo[0] ? { id: alvo[0].id } : null, error: null };
      }
      return { data: alvo, error: null };
    };

    q.maybeSingle = () => {
      const r = executar();
      return Promise.resolve({ data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error });
    };
    q.then = (ok: (v: unknown) => unknown) => {
      const r = executar();
      return Promise.resolve(ok({ data: Array.isArray(r.data) ? r.data : r.data ? [r.data] : [], error: r.error }));
    };

    return q;
  };

  return {
    client: { from } as never,
    envios,
    contatos,
  };
}

const ATIVO = { relatorio_diario: { ativo: true, telefone: "+5547996751010", nome: "Boss" } };
const DEPOIS_DAS_18 = new Date("2026-12-10T21:05:00Z"); // 18:05 em São Paulo
const ANTES_DAS_18 = new Date("2026-12-10T20:00:00Z"); // 17:00 em São Paulo

beforeEach(() => {
  vi.mocked(capabilitiesOf).mockReturnValue({ freeformOutsideWindow: true } as never);
  vi.mocked(sendMessageHandler).mockReset();
  vi.mocked(ensureConversation).mockReset();
  vi.mocked(sessaoProntaParaEnvio).mockReset();
  vi.mocked(montarRelatorioDiario).mockReset();
  vi.mocked(montarRelatorioDiario).mockResolvedValue(RELATORIO);
  vi.mocked(sendMessageHandler).mockResolvedValue({ id: "msg-1", status: "sent" } as never);
  vi.mocked(ensureConversation).mockResolvedValue("conv-1");
  vi.mocked(sessaoProntaParaEnvio).mockResolvedValue("sessao-1");
});

describe("lerConfigDoRelatorio", () => {
  it("só liga com ativo=true e telefone", () => {
    expect(lerConfigDoRelatorio({})).toBeNull();
    expect(lerConfigDoRelatorio({ relatorio_diario: { ativo: false, telefone: "+55" } })).toBeNull();
    expect(lerConfigDoRelatorio({ relatorio_diario: { ativo: true } })).toBeNull();
    expect(lerConfigDoRelatorio(ATIVO)).toEqual({ ativo: true, telefone: "+5547996751010", nome: "Boss" });
  });

  it("nome ausente vira Boss", () => {
    expect(lerConfigDoRelatorio({ relatorio_diario: { ativo: true, telefone: "+5547996751010" } })?.nome).toBe("Boss");
  });
});

describe("horaNoFuso", () => {
  it("21:05 UTC = 18:05 em São Paulo", () => {
    expect(horaNoFuso(DEPOIS_DAS_18.toISOString(), "America/Sao_Paulo")).toBe(18);
    expect(horaNoFuso(ANTES_DAS_18.toISOString(), "America/Sao_Paulo")).toBe(17);
  });
});

describe("textoDoRelatorio", () => {
  it("traz os blocos do aceite", () => {
    const texto = textoDoRelatorio(RELATORIO);
    expect(texto).toContain("Relatório do dia — 2026-12-10");
    expect(texto).toContain("Vendas:");
    expect(texto).toContain("R$ 300,00 em 2 pedido(s)");
    expect(texto).toContain("Mafra/SC");
    expect(texto).toContain("Atividade:");
    expect(texto).toContain("Notas:");
    expect(texto).toContain("Mês até agora:");
    expect(texto).toContain("Campanhas:");
  });

  it("impostos indisponíveis aparecem como tal, com o motivo", () => {
    const texto = textoDoRelatorio({
      ...RELATORIO,
      notas: {
        ...RELATORIO.notas,
        impostos_cents: null,
        impostos_motivo: "As notas do dia não têm XML.",
      },
    });
    expect(texto).toContain("impostos indisponíveis");
    expect(texto).toContain("não têm XML");
  });

  it("mais de 6 cidades: o resto entra somado e a soma fecha com o total", () => {
    const por_cidade = [
      { cidade: "Mafra", uf: "SC", total_cents: 1000, qtd: 1 },
      { cidade: "Rio Negro", uf: "PR", total_cents: 1000, qtd: 1 },
      { cidade: "Itaiópolis", uf: "SC", total_cents: 1000, qtd: 1 },
      { cidade: "Papanduva", uf: "SC", total_cents: 1000, qtd: 1 },
      { cidade: "Canoinhas", uf: "SC", total_cents: 1000, qtd: 1 },
      { cidade: "Três Barras", uf: "SC", total_cents: 1000, qtd: 1 },
      { cidade: "Joinville", uf: "SC", total_cents: 500, qtd: 1 },
      { cidade: "Sem cidade", uf: null, total_cents: 500, qtd: 1 },
    ];
    const total = por_cidade.reduce((s, c) => s + c.total_cents, 0);
    const texto = textoDoRelatorio({
      ...RELATORIO,
      vendas: { ...RELATORIO.vendas, total_cents: total, qtd: 8, por_cidade },
    });

    // Só as cidades viram linha "• ...", então a soma do que aparece no texto
    // (6 visíveis + a linha de resto) tem de fechar com o total de vendas.
    const centavos = (linha: string): number => {
      const m = /R\$\s*([\d.]+,\d{2})/.exec(linha);
      if (!m) throw new Error(`linha sem valor: ${linha}`);
      return Math.round(Number(m[1]!.replace(/\./g, "").replace(",", ".")) * 100);
    };
    const linhasDeCidade = texto.split("\n").filter((l) => l.startsWith("• "));
    expect(linhasDeCidade).toHaveLength(7);
    expect(linhasDeCidade[6]).toBe("• +2 cidades: R$ 10,00");
    expect(linhasDeCidade.reduce((soma, l) => soma + centavos(l), 0)).toBe(total);
    expect(texto).toContain(`R$ ${(total / 100).toFixed(2).replace(".", ",")} em 8 pedido(s)`);
  });
});

describe("enviarRelatorioDiario", () => {
  it("organização sem a chave não recebe nada", async () => {
    const admin = adminFalso({ settings: {} });
    const r = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });
    expect(r.status).toBe("desligado");
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("antes das 18:00 locais, espera", async () => {
    const admin = adminFalso({ settings: ATIVO });
    const r = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: ANTES_DAS_18 });
    expect(r.status).toBe("aguardando");
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("envia uma vez, cria o Boss e registra a prova do envio", async () => {
    const admin = adminFalso({ settings: ATIVO });

    const r = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });

    expect(r).toEqual({ organizationId: ORG, status: "enviado", messageId: "msg-1" });
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
    const [, , entrada] = vi.mocked(sendMessageHandler).mock.calls[0]!;
    expect(entrada).toMatchObject({ conversation_id: "conv-1", type: "text" });
    expect((entrada as { body: string }).body).toContain("Relatório do dia");

    expect(admin.contatos).toHaveLength(1);
    expect(admin.contatos[0]).toMatchObject({ display_name: "Boss", phone_number: "+5547996751010" });
    expect(admin.envios).toHaveLength(1);
    expect(admin.envios[0]).toMatchObject({
      organization_id: ORG,
      dia: "2026-12-10",
      status: "enviado",
      message_id: "msg-1",
      conversation_id: "conv-1",
    });
  });

  it("retry no mesmo dia não duplica a mensagem", async () => {
    const admin = adminFalso({ settings: ATIVO, contatoExistente: { id: CONTATO, organization_id: ORG, phone_number: "+5547996751010" } });

    const primeiro = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });
    const segundo = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });

    expect(primeiro.status).toBe("enviado");
    expect(segundo.status).toBe("ja_enviado");
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
    expect(admin.contatos).toHaveLength(1);
  });

  it("sem sessão de canal não finge enviado; o retry do mesmo dia envia", async () => {
    const admin = adminFalso({ settings: ATIVO, contatoExistente: { id: CONTATO, organization_id: ORG, phone_number: "+5547996751010" } });
    vi.mocked(sessaoProntaParaEnvio).mockResolvedValueOnce(null);

    const semCanal = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });
    expect(semCanal.status).toBe("sem_sessao");
    expect(admin.envios[0]).toMatchObject({ status: "falhou" });
    expect(admin.envios[0]?.erro).toMatch(/sessão/);
    expect(sendMessageHandler).not.toHaveBeenCalled();

    const depois = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });
    expect(depois.status).toBe("enviado");
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
  });

  it("canal oficial com a janela de 24h fechada não finge enviado", async () => {
    vi.mocked(capabilitiesOf).mockReturnValue({ freeformOutsideWindow: false } as never);
    const admin = adminFalso({
      settings: ATIVO,
      contatoExistente: { id: CONTATO, organization_id: ORG, phone_number: "+5547996751010" },
      ultimoInbound: null,
    });

    const r = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });

    expect(r.status).toBe("sem_janela");
    expect(r.erro).toMatch(/janela de 24h/);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(admin.envios[0]).toMatchObject({ status: "falhou" });
  });

  it("canal oficial com o dono tendo falado nas últimas 24h envia", async () => {
    vi.mocked(capabilitiesOf).mockReturnValue({ freeformOutsideWindow: false } as never);
    const admin = adminFalso({
      settings: ATIVO,
      contatoExistente: { id: CONTATO, organization_id: ORG, phone_number: "+5547996751010" },
      ultimoInbound: "2026-12-10T20:30:00Z",
    });

    const r = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });

    expect(r.status).toBe("enviado");
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
  });

  it("erro do provedor fica registrado como falha, com o motivo", async () => {
    const admin = adminFalso({ settings: ATIVO, contatoExistente: { id: CONTATO, organization_id: ORG, phone_number: "+5547996751010" } });
    vi.mocked(sendMessageHandler).mockRejectedValueOnce(new Error("provider fora"));

    const r = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });

    expect(r.status).toBe("falhou");
    expect(r.erro).toContain("provider fora");
    expect(admin.envios[0]).toMatchObject({ status: "falhou", erro: "provider fora" });
  });

  it("canal devolve failed: registra falha com o motivo e libera o retry do dia", async () => {
    const admin = adminFalso({ settings: ATIVO, contatoExistente: { id: CONTATO, organization_id: ORG, phone_number: "+5547996751010" } });
    vi.mocked(sendMessageHandler).mockResolvedValueOnce({
      id: "msg-failed",
      status: "failed",
      error_message: "provider fora",
    } as never);

    const r = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });

    expect(r.status).toBe("falhou");
    expect(r.erro).toContain("provider fora");
    expect(admin.envios[0]).toMatchObject({
      status: "falhou",
      erro: "provider fora",
      message_id: "msg-failed",
    });

    // A linha `falhou` é a mesma do dia: o próximo tick tenta de novo.
    const segundo = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });
    expect(segundo.status).toBe("enviado");
    expect(sendMessageHandler).toHaveBeenCalledTimes(2);
  });

  it("canal devolve queued: registra falha com o motivo da fila", async () => {
    const admin = adminFalso({ settings: ATIVO, contatoExistente: { id: CONTATO, organization_id: ORG, phone_number: "+5547996751010" } });
    vi.mocked(sendMessageHandler).mockResolvedValueOnce({
      id: "msg-queued",
      status: "queued",
      metadata: { queued_reason: "canal_nao_configurado" },
    } as never);

    const r = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });

    expect(r.status).toBe("falhou");
    expect(r.erro).toBe("canal_nao_configurado");
    expect(admin.envios[0]).toMatchObject({
      status: "falhou",
      erro: "canal_nao_configurado",
      message_id: "msg-queued",
    });
  });

  it("status sent continua contando como enviado", async () => {
    const admin = adminFalso({ settings: ATIVO, contatoExistente: { id: CONTATO, organization_id: ORG, phone_number: "+5547996751010" } });
    vi.mocked(sendMessageHandler).mockResolvedValueOnce({ id: "msg-ok", status: "sent" } as never);

    const r = await enviarRelatorioDiario({ admin: admin.client, organizationId: ORG, agora: DEPOIS_DAS_18 });

    expect(r.status).toBe("enviado");
    expect(admin.envios[0]).toMatchObject({ status: "enviado", message_id: "msg-ok", erro: null });
  });
});
