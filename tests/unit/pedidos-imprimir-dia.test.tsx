/**
 * "IMPRIMIR O DIA" — todos os pedidos de hoje, num clique, ao lado do
 * "Imprimir pedidos".
 *
 * O botão vizinho imprime o que a lista mostra (seleção ou os 50 primeiros
 * do filtro). Este zera o filtro para o dia e busca os ids direto na API —
 * porque a lista na tela pode estar paginada ou filtrada, e o "todos do dia"
 * não pode depender do que por acaso está visível.
 *
 * O que se mede aqui:
 * 1. O GET leva `de`+`ate` de hoje — sem eles, imprimiria a lista inteira
 *    sem filtro de data (a mutação que importa).
 * 2. Dia vazio avisa e NÃO navega — navegar com `ids=` vazio abriria a tela
 *    de impressão vazia, que parece bug.
 * 3. Acima de 50, trunca pelo `idsDoLote` e avisa — nunca em silêncio.
 * 4. Orçamento (`rascunho`/`em_analise`) fica de fora; todos os outros status
 *    entram; a contagem do aviso de 50 é a dos impressos; dia só com orçamento
 *    não navega e avisa com clareza.
 */
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { hojeEmChave } from "@/app/app/pedidos/_periodo";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({ useConfirmar: () => vi.fn() }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

const pushMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushMock }) }));

import { PedidosClient } from "@/app/app/pedidos/_client";
import { apiClient } from "@/lib/api/client";
import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

type Textos = ComponentProps<typeof PedidosClient>["textos"];

const TEXTOS: Textos = {
  titulo: "Pedidos",
  subtitulo: "Os pedidos da loja.",
  vazio: "Nenhum pedido ainda",
  vazioDica: "Crie o primeiro pedido no botão acima.",
  novo: "Novo pedido",
  relatorios: "Relatórios",
  todosStatus: "Todos os status",
  todasOrigens: "Todas as origens",
  verPdf: "Ver",
  baixarPdf: "Baixar",
  buscar: "Buscar",
  condicao: "Pagamento",
  valorMin: "Valor mín (R$)",
  valorMax: "Valor máx (R$)",
  meus: "Só meus pedidos",
  salvarFiltro: "Salvar filtro",
  nomeFiltro: "Nome do filtro…",
  statusLabel: "Status",
  avancados: "Filtros avançados",
  limpar: "Limpar filtros",
  salvos: "Filtros salvos",
  excluir: "Excluir",
  tabela: "Tabela",
  quadro: "Quadro",
  cartoes: "Cartões",
  selecionarTodos: "Selecionar todos",
  avancarSelecionados: "Avançar",
  aprovarSelecionados: "Aprovar",
  cancelarSelecionados: "Cancelar",
  excluirSelecionados: "Excluir",
  exportar: "Exportar CSV",
  imprimirSelecionados: "Imprimir",
  duplicar: "Duplicar",
  historico: "Histórico",
  avancar: "Avançar",
  cancelar: "Cancelar",
  verDetalhe: "Detalhe",
};

/** UUIDs válidos e distintos: `idsDoLote` só aceita o formato canônico. */
function uuid(n: number): string {
  return `11111111-1111-4111-8111-1111111111${String(n).padStart(2, "0")}`;
}

function montar() {
  return render(
    <PedidosClient
      inicial={[]}
      iniciais={{
        status: "",
        origem: "",
        vendedor: "",
        de: "",
        ate: "",
        cidade: "",
        uf: "",
        semCidade: false,
      }}
      podeCriar
      podeExcluir
      meuId="33333333-3333-3333-3333-333333333333"
      textos={TEXTOS}
    />,
  );
}

// O "Imprimir o dia" mora dentro do menu "Imprimir" (a barra tinha dois
// botões de mesmo peso e um aviso solto). O menu abre no `pointerdown` —
// Radix, não `click`.
async function clicarImprimirODia() {
  const gatilho = screen.getByRole("button", { name: /^(Imprimir|Buscando)/ });
  fireEvent.pointerDown(gatilho, { button: 0, ctrlKey: false, pointerId: 1 });
  fireEvent.click(await screen.findByRole("menuitem", { name: /Imprimir o dia/ }));
}

describe("Imprimir o dia", () => {
  it("busca só o dia de hoje e navega com os ids", async () => {
    const ids = [uuid(1), uuid(2), uuid(3)];
    // Resposta padrão para TODAS as chamadas: o clique também reseta o
    // filtro da tela (`mudar`), e esse reset busca de novo. O que importa é
    // que a PRIMEIRA chamada — a do botão — leva o dia.
    vi.mocked(apiClient.get).mockResolvedValue({ data: ids.map((id) => ({ id })) });
    montar();
    await clicarImprimirODia();

    const hoje = hojeEmChave();
    await waitFor(() => expect(pushMock).toHaveBeenCalledOnce());
    const primeira = String(vi.mocked(apiClient.get).mock.calls[0]?.[0] ?? "");
    expect(primeira).toContain(`de=${hoje}`);
    expect(primeira).toContain(`ate=${hoje}`);

    const destino = String(pushMock.mock.calls[0]?.[0] ?? "");
    expect(destino.startsWith("/app/pedidos/imprimir?ids=")).toBe(true);
    for (const id of ids) expect(destino).toContain(id);
  });

  it("MUTAÇÃO: sem de/ate, imprimiria a lista inteira sem filtro de data", async () => {
    // Se a chamada saísse sem os dois parâmetros, o "dia" viraria "tudo" —
    // e ninguém perceberia, porque o PDF sairia normalmente, só que gigante.
    vi.mocked(apiClient.get).mockResolvedValue({ data: [{ id: uuid(1) }] });
    montar();
    await clicarImprimirODia();

    await waitFor(() => expect(pushMock).toHaveBeenCalledOnce());
    const primeira = String(vi.mocked(apiClient.get).mock.calls[0]?.[0] ?? "");
    expect(primeira).toMatch(/[?&]de=\d{4}-\d{2}-\d{2}/);
    expect(primeira).toMatch(/[?&]ate=\d{4}-\d{2}-\d{2}/);
  });

  it("dia vazio avisa e não navega", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    montar();
    await clicarImprimirODia();

    await waitFor(() => expect(vi.mocked(toast.info)).toHaveBeenCalledOnce());
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("acima de 50 trunca pelo lote e avisa — nunca em silêncio", async () => {
    const ids = Array.from({ length: 55 }, (_, i) => ({ id: uuid(i) }));
    vi.mocked(apiClient.get).mockResolvedValue({ data: ids });
    montar();
    await clicarImprimirODia();

    await waitFor(() => expect(pushMock).toHaveBeenCalledOnce());
    const destino = String(pushMock.mock.calls[0]?.[0] ?? "");
    const levados = (destino.split("ids=")[1] ?? "").split(",").filter(Boolean);
    expect(levados).toHaveLength(50);
    expect(vi.mocked(toast.warning)).toHaveBeenCalledOnce();
  });

  it("exclui orçamentos (rascunho/em_analise) e preserva todos os outros status", async () => {
    const pedidosDoDia = [
      { id: uuid(1), status: "rascunho" },
      { id: uuid(2), status: "em_analise" },
      { id: uuid(3), status: "aprovado" },
      { id: uuid(4), status: "concluido" },
      { id: uuid(5), status: "faturado" },
      { id: uuid(6), status: "expedido" },
      { id: uuid(7), status: "entregue" },
      { id: uuid(8), status: "cancelado" },
    ];
    vi.mocked(apiClient.get).mockResolvedValue({ data: pedidosDoDia });
    montar();
    await clicarImprimirODia();

    await waitFor(() => expect(pushMock).toHaveBeenCalledOnce());
    const destino = String(pushMock.mock.calls[0]?.[0] ?? "");
    const levados = (destino.split("ids=")[1] ?? "").split(",").filter(Boolean);
    expect(levados).toEqual([uuid(3), uuid(4), uuid(5), uuid(6), uuid(7), uuid(8)]);
    expect(destino).not.toContain(uuid(1));
    expect(destino).not.toContain(uuid(2));
    expect(vi.mocked(toast.warning)).not.toHaveBeenCalled();
  });

  it("a contagem do aviso de 50 é apoiada nos impressos, não nos orçamentos", async () => {
    // 30 orçamentos + 55 pedidos = 85 linhas do dia, mas só 55 vão para o
    // papel: o aviso tem de dizer 55, e os 50 ids levados são todos pedidos.
    const orcamentos = Array.from({ length: 30 }, (_, i) => ({
      id: uuid(100 + i),
      status: i % 2 === 0 ? "rascunho" : "em_analise",
    }));
    const pedidos = Array.from({ length: 55 }, (_, i) => ({
      id: uuid(i),
      status: "aprovado",
    }));
    vi.mocked(apiClient.get).mockResolvedValue({ data: [...orcamentos, ...pedidos] });
    montar();
    await clicarImprimirODia();

    await waitFor(() => expect(pushMock).toHaveBeenCalledOnce());
    const destino = String(pushMock.mock.calls[0]?.[0] ?? "");
    const levados = (destino.split("ids=")[1] ?? "").split(",").filter(Boolean);
    expect(levados).toHaveLength(50);
    expect(levados.every((id) => pedidos.some((p) => p.id === id))).toBe(true);
    expect(vi.mocked(toast.warning)).toHaveBeenCalledOnce();
    const aviso = String(vi.mocked(toast.warning).mock.calls[0]?.[0] ?? "");
    expect(aviso).toContain("55");
    expect(aviso).not.toContain("85");
  });

  it("dia só com orçamentos avisa com clareza e não navega nem mexe no filtro", async () => {
    const orcamentos = [
      { id: uuid(1), status: "rascunho" },
      { id: uuid(2), status: "em_analise" },
    ];
    vi.mocked(apiClient.get).mockResolvedValue({ data: orcamentos });
    montar();
    await clicarImprimirODia();

    await waitFor(() => expect(vi.mocked(toast.info)).toHaveBeenCalledOnce());
    const aviso = String(vi.mocked(toast.info).mock.calls[0]?.[0] ?? "");
    expect(aviso).toMatch(/apenas orçamentos/i);
    expect(aviso).toMatch(/nenhum pedido para imprimir/i);
    expect(pushMock).not.toHaveBeenCalled();
    // Só a busca inicial do próprio botão; o reset de filtro não rodou.
    expect(vi.mocked(apiClient.get)).toHaveBeenCalledTimes(1);
  });

  it("erro da API não navega", async () => {
    vi.mocked(apiClient.get).mockRejectedValueOnce(new Error("rede"));
    montar();
    await clicarImprimirODia();

    await waitFor(() => expect(pushMock).not.toHaveBeenCalled());
  });

  it("ordem no cabeçalho: Imprimir antes de Criar pedido", async () => {
    // Pedido explícito do dono. Se alguém reordenar de volta, este teste
    // conta a história — não é gosto, é posição pedida. O "Imprimir o dia"
    // virou item do menu "Imprimir"; o que se mede é a posição do menu.
    //
    // O Criar é `asChild` e renderiza como link, não botão — por isso a ordem
    // é medida sobre os dois papéis, na ordem do DOM.
    montar();
    const noDom = [...screen.queryAllByRole("button"), ...screen.queryAllByRole("link")].sort(
      (a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1),
    );
    const textos = noDom.map((el) => el.textContent ?? "");
    const iDia = textos.findIndex((t) => t.startsWith("Imprimir"));
    const iCriar = textos.findIndex((t) => t.includes("Criar pedido"));
    expect(iDia).toBeGreaterThanOrEqual(0);
    expect(iCriar).toBeGreaterThanOrEqual(0);
    expect(iDia).toBeLessThan(iCriar);
  });
});
