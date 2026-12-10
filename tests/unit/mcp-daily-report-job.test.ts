import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/automation/start-conversation", () => ({
  ensureConversation: vi.fn(),
  sessaoProntaParaEnvio: vi.fn(),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));

import { ensureConversation, sessaoProntaParaEnvio } from "@/lib/automation/start-conversation";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { crmDailyReport } from "@/lib/mcp/tools/comercio";
import { enviarRelatorioDiario } from "@/lib/mcp/daily-report-job";

const ORG = "22222222-2222-4222-8222-222222222222";
const CONTATO = "55555555-5555-4555-8555-555555555555";

type Linha = Record<string, unknown>;

function banco(estado: { eventos?: Linha[]; contatos?: Linha[] }) {
  const eventos = [...(estado.eventos ?? [])];
  const from = (tabela: string) => {
    const filtros: ((l: Linha) => boolean)[] = [];
    let dia: string | null = null;
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (coluna: string, valor: unknown) => {
      filtros.push((l) => l[coluna] === valor);
      return q;
    };
    q.or = () => q;
    q.contains = (coluna: string, valor: unknown) => {
      const alvo = valor as { dia?: string };
      dia = alvo.dia ?? null;
      filtros.push((l) => {
        const meta = (l[coluna] ?? {}) as { dia?: string };
        return !dia || meta.dia === dia;
      });
      return q;
    };
    q.limit = () => q;
    q.insert = (linha: Linha) => {
      if (tabela === "event_log") eventos.push({ id: `e${eventos.length + 1}`, ...linha });
      const p = Promise.resolve({ error: null });
      return Object.assign(p, { select: () => p });
    };
    q.maybeSingle = () => Promise.resolve({ data: null, error: null });
    q.then = (ok: (v: unknown) => unknown) => {
      let dados: Linha[] = [];
      if (tabela === "organizations") dados = [{ id: ORG, timezone: "America/Sao_Paulo", status: "active" }];
      if (tabela === "contacts")
        dados = (estado.contatos ?? [{ id: CONTATO, display_name: "Boss", phone_number: "+5547996751010" }]).map((c) => ({
          organization_id: ORG,
          ...c,
        }));
      if (tabela === "event_log") dados = eventos;
      return Promise.resolve({ data: dados.filter((l) => filtros.every((f) => f(l))), error: null }).then(ok);
    };
    return q;
  };
  return { from, eventos };
}

const relatorio = {
  data: "2026-12-09",
  atividade: { pedidos_criados: 2, notas_emitidas: 1, clientes_novos: 1, conversas_atendidas: 3 },
  vendas: { total_cents: 1500, qtd: 2, por_cidade: [{ cidade: "Mafra", total_cents: 1000, qtd: 1 }] },
  mes_ate_agora: { total_cents: 5000, qtd: 4 },
  notas: { qtd: 1, total_cents: 1000, impostos_cents: 1465, impostos_motivo: null },
  campanhas: { ativas: 2, contatos_abordados_hoje: 3 },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(sessaoProntaParaEnvio).mockResolvedValue("sess");
  vi.mocked(ensureConversation).mockResolvedValue("conv");
  vi.mocked(sendMessageHandler).mockResolvedValue({ message: { id: "m1" } } as never);
  vi.spyOn(crmDailyReport, "handler").mockResolvedValue(relatorio as never);
});

describe("enviarRelatorioDiario", () => {
  it("envia uma vez e registra mcp.daily_report.sent com o dia no fuso", async () => {
    const b = banco({});
    const r = await enviarRelatorioDiario(b as never, new Date("2026-12-09T21:00:00Z"));
    expect(r).toEqual({ enviados: 1, pulados: 0, falhas: 0 });
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
    const corpo = JSON.stringify(vi.mocked(sendMessageHandler).mock.calls[0]);
    expect(corpo).toContain("09/12/2026");
    expect(b.eventos.some((e) => e.event_type === "mcp.daily_report.sent" && (e.metadata as { dia: string }).dia === "2026-12-09")).toBe(true);
  });

  it("às 02:03 UTC ainda é o dia anterior em São Paulo", async () => {
    const b = banco({});
    const r = await enviarRelatorioDiario(b as never, new Date("2026-12-10T02:03:00Z"));
    expect(r).toEqual({ enviados: 1, pulados: 0, falhas: 0 });
    const corpo = JSON.stringify(vi.mocked(sendMessageHandler).mock.calls[0]);
    expect(corpo).toContain("09/12/2026");
    expect(b.eventos[0]?.metadata).toMatchObject({ dia: "2026-12-09" });
  });

  it("é idempotente no mesmo dia: segunda execução não envia", async () => {
    const b = banco({ eventos: [{ id: "e0", organization_id: ORG, event_type: "mcp.daily_report.sent", entity_id: CONTATO, metadata: { dia: "2026-12-09" } }] });
    const r = await enviarRelatorioDiario(b as never, new Date("2026-12-09T21:00:00Z"));
    expect(r).toEqual({ enviados: 0, pulados: 1, falhas: 0 });
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("canal recusa: registra failed com motivo e nunca sent", async () => {
    vi.mocked(sendMessageHandler).mockRejectedValue(new Error("fora_da_janela_24h"));
    const b = banco({});
    const r = await enviarRelatorioDiario(b as never, new Date("2026-12-09T21:00:00Z"));
    expect(r).toEqual({ enviados: 0, pulados: 0, falhas: 1 });
    const falhou = b.eventos.find((e) => e.event_type === "mcp.daily_report.failed");
    expect(falhou?.metadata).toMatchObject({ dia: "2026-12-09", motivo: "fora_da_janela_24h" });
    expect(b.eventos.some((e) => e.event_type === "mcp.daily_report.sent")).toBe(false);
  });

  it("sem sessão de canal não envia e registra failed", async () => {
    vi.mocked(sessaoProntaParaEnvio).mockResolvedValue(null);
    const b = banco({});
    const r = await enviarRelatorioDiario(b as never, new Date("2026-12-09T21:00:00Z"));
    expect(r).toEqual({ enviados: 0, pulados: 0, falhas: 1 });
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(b.eventos[0]?.metadata).toMatchObject({ motivo: "sem_sessao_de_canal" });
  });

  it("sem contato Boss não envia nem grava", async () => {
    const b = banco({ contatos: [] });
    const r = await enviarRelatorioDiario(b as never, new Date("2026-12-09T21:00:00Z"));
    expect(r).toEqual({ enviados: 0, pulados: 0, falhas: 0 });
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });
});
