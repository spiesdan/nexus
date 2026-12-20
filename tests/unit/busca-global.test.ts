/**
 * O motor da Global Search (§17) — a MESMA fonte da paleta ⌘K e da página
 * `/app/busca` agora numa única rota textual (`/api/v1/busca`).
 *
 * O que se protege: mínimo de 2 letras, ordem das seções, filtros estruturados
 * chegando à rota, falha de seção virando `falharam` (nunca "nada encontrado")
 * e o fallback legado quando a flag O-01 do tenant está desligada.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";
import {
  buscarEntidades,
  buscarEntidadesComFalhas,
  MINIMO_DE_LETRAS,
  telasQueCasam,
} from "@/lib/busca/global";
import type { NavDestination } from "@/lib/navigation/registry";

const get = vi.fn();

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (url: string) => get(url) },
}));

const RESPOSTA_NOVA = {
  data: {
    secoes: [
      {
        id: "conversas",
        rotulo: "Conversas",
        itens: [{ id: "conv-1", href: "/app/inbox/conv-1", titulo: "Ana" }],
      },
      {
        id: "clientes",
        rotulo: "Clientes",
        itens: [{ id: "cont-1", href: "/app/contacts/cont-1", titulo: "Ana" }],
      },
    ],
    falharam: ["titulos"],
  },
};

function legadoPorCaminho(url: string) {
  if (url.includes("/conversations")) return { data: [] };
  if (url.includes("/contacts")) return { data: [{ id: "cont-1", display_name: "Ana", name: null }] };
  if (url.includes("/commercial-orders")) return { data: [] };
  if (url.includes("/leads")) return { data: [] };
  if (url.includes("/products")) return { data: [] };
  if (url.includes("/titulos")) return { data: [] };
  return { data: [] };
}

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue(RESPOSTA_NOVA);
});

describe("buscarEntidades", () => {
  it("não gasta uma chamada abaixo do mínimo de letras", async () => {
    await expect(buscarEntidades(" ")).resolves.toEqual([]);
    await expect(buscarEntidades("a")).resolves.toEqual([]);
    expect(get).not.toHaveBeenCalled();
    expect(MINIMO_DE_LETRAS).toBe(2);
  });

  it("chama a rota única com termo, limite e filtros estruturados", async () => {
    await buscarEntidades("ana loja", 10, {
      entidade: "pedidos",
      de: "2026-12-01",
      ate: "2026-12-18",
      status: "faturado",
    });
    expect(get).toHaveBeenCalledTimes(1);
    const url = String(get.mock.calls[0]?.[0]);
    expect(url.startsWith("/api/v1/busca?")).toBe(true);
    const u = new URL(url, "http://localhost");
    expect(u.searchParams.get("q")).toBe("ana loja");
    expect(u.searchParams.get("limite")).toBe("10");
    expect(u.searchParams.get("entidade")).toBe("pedidos");
    expect(u.searchParams.get("de")).toBe("2026-12-01");
    expect(u.searchParams.get("ate")).toBe("2026-12-18");
    expect(u.searchParams.get("status")).toBe("faturado");
  });

  it("devolve seções na ordem servida e preserva o que falhou", async () => {
    const r = await buscarEntidadesComFalhas("ana");
    expect(r.secoes.map((s) => s.id)).toEqual(["conversas", "clientes"]);
    expect(r.secoes[0]?.rotulo).toBe("Conversas");
    expect(r.secoes[0]?.itens[0]).toMatchObject({ href: "/app/inbox/conv-1", titulo: "Ana" });
    expect(r.falharam).toEqual(["titulos"]);
  });

  it("erro de rede vira todas as seções em falharam — não 'nada encontrado'", async () => {
    get.mockRejectedValueOnce(new Error("sem rede"));
    const r = await buscarEntidadesComFalhas("ana");
    expect(r.secoes).toEqual([]);
    expect(r.falharam).toEqual(["conversas", "clientes", "pedidos", "leads", "produtos", "titulos"]);
  });

  it("flag O-01 desligada (403) cai na busca legada, sem expor a rota nova", async () => {
    get.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/v1/busca?")) {
        throw new ApiError(403, "forbidden", undefined, "r1", "Busca textual desligada.");
      }
      return legadoPorCaminho(url);
    });
    const r = await buscarEntidadesComFalhas("ana", 5);
    expect(r.secoes.map((s) => s.id)).toEqual(["clientes"]);
    expect(r.falharam).toEqual([]);
    expect(get.mock.calls.some((c) => String(c[0]).includes("/api/v1/contacts?search=ana"))).toBe(true);
  });
});

describe("telasQueCasam", () => {
  const visiveis = [
    { href: "/app/kanban", label: "Funis", description: "Seus funis de venda.", group: "vendas" },
    { href: "/app/inbox", label: "Inbox", description: "As conversas de WhatsApp.", group: "atendimento" },
  ] as unknown as NavDestination[];

  it("termo vazio devolve vazio — quem digita depois é quem decide", () => {
    expect(telasQueCasam(visiveis, "  ")).toEqual([]);
  });

  it("casa por rótulo e descrição, sem acento nem caixa", () => {
    expect(telasQueCasam(visiveis, "FUNIS").map((d) => d.href)).toEqual(["/app/kanban"]);
    expect(telasQueCasam(visiveis, "whatsapp").map((d) => d.href)).toEqual(["/app/inbox"]);
    expect(telasQueCasam(visiveis, "funi").map((d) => d.href)).toEqual(["/app/kanban"]);
  });
});
