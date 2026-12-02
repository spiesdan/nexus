import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * O NÚMERO DO INBOX É UM FILTRO DE VERDADE.
 *
 * O seletor já existia e a API já filtrava por `channel_session_id`; o que
 * faltava era o ESTADO sobreviver ao refresh/link e a troca de número não
 * deixar a conversa do número anterior na tela. O mesmo contato pode ter uma
 * conversa por sessão (`UNIQUE` por sessão) — então trocar o número tem de
 * limpar a seleção, não tentar "resolver por contato".
 */

const conversasHook = vi.fn();
const conversaHook = vi.fn();

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { orgId: "org-1" } }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({ useAutomaticoAtivo: () => ({ data: true }) }));
vi.mock("@/hooks/inbox/useConversationsRealtime", () => ({
  useConversationsRealtime: (filters: { channel_session_id?: string }) => {
    conversasHook(filters);
    // O MESMO CONTATO tem uma conversa por número (UNIQUE por sessão): trocar
    // o número troca a conversa da lista, não a "resolve" pelo contato.
    const conversa =
      filters.channel_session_id === "canal-b"
        ? { id: "conv-b", contacts: { id: "contato-1" } }
        : { id: "conv-a", contacts: { id: "contato-1" } };
    return {
      data: { pages: [{ data: [conversa] }] },
      isLoading: false,
      realtimeStatus: "subscribed",
      seguranca: { divergencias: 0 },
    };
  },
}));
vi.mock("@/hooks/inbox/useConversation", () => ({
  useConversation: (id: string | null, enabled: boolean) => {
    conversaHook(id, enabled);
    return {
      data: id ? { id, status: "open", unread_count_for_assignee: 0 } : null,
      isPending: false,
      error: null,
    };
  },
  isNotFound: () => false,
}));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useCloseConversation: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/inbox/useMarkAsRead", () => ({ useMarkAsRead: vi.fn() }));
vi.mock("@/hooks/notifications/OpenConversationContext", () => ({
  OpenConversationProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/inbox/InboxFilters", () => ({
  InboxFilters: ({
    value,
    onChange,
  }: {
    value: { channel_session_id?: string };
    onChange: (v: { channel_session_id?: string }) => void;
  }) => (
    <div>
      <span data-testid="canal-atual">{value.channel_session_id ?? "all"}</span>
      <button
        type="button"
        onClick={() => onChange({ ...value, channel_session_id: "canal-b" })}
      >
        trocar-b
      </button>
      <button type="button" onClick={() => onChange({ ...value, channel_session_id: undefined })}>
        trocar-all
      </button>
    </div>
  ),
}));
vi.mock("@/components/inbox/ConversationList", () => ({
  ConversationList: ({
    listQuery,
  }: {
    listQuery: { data?: { pages: { data: { id: string }[] }[] } };
  }) => (
    <div data-testid="lista">
      {(listQuery.data?.pages.flatMap((p) => p.data) ?? []).map((c) => (
        <span key={c.id}>{c.id}</span>
      ))}
    </div>
  ),
}));
vi.mock("@/components/inbox/ChatThread", () => ({
  ChatThread: ({ conversationId }: { conversationId: string }) => (
    <div data-testid="thread">{conversationId}</div>
  ),
}));
vi.mock("@/components/inbox/ConversationHeader", () => ({
  ConversationHeader: () => <div />,
}));
vi.mock("@/components/inbox/RetentionNotice", () => ({ RetentionNotice: () => null }));
vi.mock("@/components/inbox/CRMSidePanel", () => ({ CRMSidePanel: () => null }));
vi.mock("@/components/inbox/JanelaFechadaAviso", () => ({ JanelaFechadaAviso: () => null }));
vi.mock("@/components/inbox/ShortcutsHelpDialog", () => ({ ShortcutsHelpDialog: () => null }));
vi.mock("@/components/inbox/InboxKeyboardShortcuts", () => ({
  InboxKeyboardShortcuts: () => null,
}));
vi.mock("@/components/inbox/Composer", async () => {
  const React = await import("react");
  const Composer = React.forwardRef(function ComposerMock() {
    return <div />;
  });
  return { Composer };
});

import { InboxLayout } from "./InboxLayout";

function naUrl(query: string) {
  window.history.replaceState(null, "", `/app/inbox${query}`);
}

beforeEach(() => {
  conversasHook.mockClear();
  conversaHook.mockClear();
  naUrl("?channel_session_id=canal-a&id=conv-a");
});

describe("InboxLayout — número escolhido e conversa aberta", () => {
  it("lê o número da URL na montagem e o passa para a lista", () => {
    render(<InboxLayout initialSelectedId="conv-a" />);

    expect(screen.getByTestId("canal-atual").textContent).toBe("canal-a");
    expect(conversasHook.mock.calls.at(-1)?.[0]).toMatchObject({
      channel_session_id: "canal-a",
    });
    expect(conversaHook.mock.calls.at(-1)?.[0]).toBe("conv-a");
  });

  it("trocar o número limpa a conversa, tira o ?id= e grava o número na URL", async () => {
    const usuario = userEvent.setup();
    render(<InboxLayout initialSelectedId="conv-a" />);
    expect(screen.getByTestId("thread").textContent).toBe("conv-a");

    await usuario.click(screen.getByRole("button", { name: "trocar-b" }));

    expect(screen.getByTestId("lista").textContent).toBe("conv-b");
    expect(screen.getByTestId("lista").textContent).not.toContain("conv-a");
    expect(conversasHook.mock.calls.at(-1)?.[0]).toMatchObject({
      channel_session_id: "canal-b",
    });
    expect(conversaHook.mock.calls.at(-1)?.[0]).toBeNull();
    expect(screen.queryByTestId("thread")).toBeNull();
    const url = new URL(window.location.href);
    expect(url.searchParams.get("channel_session_id")).toBe("canal-b");
    expect(url.searchParams.has("id")).toBe(false);
    expect(screen.getByTestId("canal-atual").textContent).toBe("canal-b");
  });

  it("voltar para 'todos os números' remove o parâmetro e não deixa resíduo", async () => {
    const usuario = userEvent.setup();
    render(<InboxLayout initialSelectedId="conv-a" />);

    await usuario.click(screen.getByRole("button", { name: "trocar-all" }));

    expect(conversasHook.mock.calls.at(-1)?.[0]?.channel_session_id).toBeUndefined();
    const url = new URL(window.location.href);
    expect(url.searchParams.has("channel_session_id")).toBe(false);
    expect(url.searchParams.has("id")).toBe(false);
    expect(conversaHook.mock.calls.at(-1)?.[0]).toBeNull();
  });

  it("refresh (nova montagem com a URL) preserva o número escolhido", () => {
    const primeira = render(<InboxLayout initialSelectedId="conv-a" />);
    expect(screen.getByTestId("canal-atual").textContent).toBe("canal-a");
    primeira.unmount();
    cleanup();

    naUrl("?channel_session_id=canal-b");
    conversasHook.mockClear();
    render(<InboxLayout />);

    expect(screen.getByTestId("canal-atual").textContent).toBe("canal-b");
    expect(conversasHook.mock.calls.at(-1)?.[0]).toMatchObject({
      channel_session_id: "canal-b",
    });
  });
});
