import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: {
    user: { id: "u-1", is_platform_admin: false },
    activeOrg: { orgId: "org-1", role: "manager" },
  },
  toastSuccess: vi.fn(),
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => mocks.auth }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: {
    success: mocks.toastSuccess,
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import { CorrigirUfClient } from "@/app/app/clientes/corrigir-uf/_client";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

const HASH = "a".repeat(64);
const C_CORRIGIVEL = "11111111-1111-4111-8111-111111111111";
const C_HOMONIMO = "22222222-2222-4222-8222-222222222222";
const C_SEM_PROVA = "33333333-3333-4333-8333-333333333333";
const C_BARRADO = "44444444-4444-4444-8444-444444444444";
const C_FORA = "55555555-5555-4555-8555-555555555555";
const LOTE_ID = "66666666-6666-4666-8666-666666666666";
const DECISAO_ID = "77777777-7777-4777-8777-777777777777";
const CONFIRMACAO_ID = "88888888-8888-4888-8888-888888888888";
const LEGADO_ID = "99999999-9999-4999-8999-999999999999";
const LEGADO_BLOQUEADO_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const RESUMO = {
  total: 11,
  corrigiveis: 2,
  revisar_homonimo: 1,
  revisar_sem_prova: 1,
  barrados_nota: 1,
  fora: 1,
  ja_corretos: 4,
  sem_cidade: 1,
  confirmados: 0,
};

const ENSAIO = {
  hash: HASH,
  resumo: RESUMO,
  total_contatos: 11,
  gerado_em: "2026-12-15T12:00:00.000Z",
  itens: [
    {
      contactId: C_CORRIGIVEL,
      categoria: "corrigivel",
      cidade: "Imbituva",
      ufAtual: null,
      ufCorreta: "PR",
      regra: "nome_unico_ibge",
      prova: {
        fonte: "ibge",
        cidade_crua: "Imbituva",
        municipio: "Imbituva",
        codigo_ibge: "4110102",
        ufs_possiveis: ["PR"],
      },
      motivo: 'UF vazia; "Imbituva" só existe em PR.',
    },
    {
      contactId: C_HOMONIMO,
      categoria: "revisar_homonimo",
      cidade: "Irati",
      ufAtual: "SC",
      ufCorreta: null,
      regra: null,
      prova: null,
      motivo: "O nome existe em PR, SC e o contato não tem CEP para desempatar.",
    },
    {
      contactId: C_SEM_PROVA,
      categoria: "revisar_sem_prova",
      cidade: "Cidade Errada",
      ufAtual: "PR",
      ufCorreta: null,
      regra: null,
      prova: null,
      motivo: '"Cidade Errada" não é município do IBGE — grafia errada vai para revisão manual.',
    },
    {
      contactId: C_BARRADO,
      categoria: "barrado_nota",
      cidade: "Prudentópolis",
      ufAtual: "SC",
      ufCorreta: "PR",
      regra: "nome_unico_ibge",
      prova: {
        fonte: "ibge",
        cidade_crua: "Prudentópolis",
        municipio: "Prudentópolis",
        codigo_ibge: "4120606",
        ufs_possiveis: ["PR"],
      },
      motivo: "Tem NF-e viva ou emitida; nota passada não se reescreve.",
    },
    {
      contactId: C_FORA,
      categoria: "fora",
      cidade: null,
      ufAtual: null,
      ufCorreta: null,
      regra: null,
      prova: null,
      motivo: "Contato anonimizado — a correção não alcança dado apagado.",
    },
  ],
};

const LOTE = {
  id: LOTE_ID,
  plano_hash: HASH,
  resumo: null,
  aplicados: 3,
  pulados: 1,
  aplicado_em: "2026-12-15T12:00:00.000Z",
  criado_por: "u-1",
  revertido_em: null,
  revertido_por: null,
};

const DECISAO_CORRECAO = {
  id: DECISAO_ID,
  lote_id: LOTE_ID,
  contact_id: C_CORRIGIVEL,
  tipo: "correcao",
  de: null,
  para: "PR",
  uf_confirmada: null,
  regra: "nome_unico_ibge",
  prova: null,
  motivo: "UF vazia; Imbituva só existe em PR.",
  estado: "aplicada",
  ator_user_id: "u-1",
  em: "2026-12-15T12:00:00.000Z",
  revertida_em: null,
  revertida_por: null,
  revogada_em: null,
  revogada_por: null,
};

const DECISAO_CONFIRMACAO = {
  ...DECISAO_CORRECAO,
  id: CONFIRMACAO_ID,
  lote_id: null,
  contact_id: C_HOMONIMO,
  tipo: "confirmacao",
  de: null,
  para: null,
  uf_confirmada: "SC",
  regra: null,
  motivo: "Cliente é de Irati/SC.",
  estado: "confirmada",
};

const LEGADO_REVERTIVEL = {
  id: LEGADO_ID,
  contact_id: C_CORRIGIVEL,
  contact_cidade: "Imbituva",
  uf_atual: "PR",
  antes: "SC",
  depois: "PR",
  estado: "revertivel",
  pode_reverter: true,
  ator_user_id: null,
  criado_em: "2026-12-05T12:00:00.000Z",
};

const LEGADO_BLOQUEADO = {
  ...LEGADO_REVERTIVEL,
  id: LEGADO_BLOQUEADO_ID,
  contact_id: C_BARRADO,
  contact_cidade: "Prudentópolis",
  estado: "fora_nota",
  pode_reverter: false,
};

function mockGetPadrao(historico: unknown, legado: unknown) {
  vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
    if (url === "/api/v1/contacts/uf/historico") return { data: historico } as never;
    if (url === "/api/v1/contacts/uf/legado") return { data: legado } as never;
    throw new Error(`GET inesperado: ${url}`);
  });
}

function mockPostEnsaio(ensaio: unknown = ENSAIO) {
  vi.mocked(apiClient.post).mockImplementation(async (url: string) => {
    if (url === "/api/v1/contacts/uf/ensaio") return { data: ensaio } as never;
    return { data: {} } as never;
  });
}

async function gerarEnsaioNaTela() {
  fireEvent.click(screen.getByTestId("gerar-ensaio"));
  await waitFor(() => expect(screen.getByTestId("ensaio-hash")).toBeInTheDocument());
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.user.is_platform_admin = false;
  mocks.auth.activeOrg.role = "manager";
  mockGetPadrao({ lotes: [], decisoes: [] }, { correcoes: [] });
  mockPostEnsaio();
});

afterEach(() => {
  cleanup();
});

describe("Corrigir UF dos clientes — tela do gerente", () => {
  it("não é gestor: mostra acesso restrito e não chama as rotas manager", () => {
    mocks.auth.activeOrg.role = "agent";
    render(<CorrigirUfClient />);

    expect(screen.getByText("Acesso restrito a gestores")).toBeInTheDocument();
    expect(screen.queryByTestId("gerar-ensaio")).not.toBeInTheDocument();
    expect(apiClient.get).not.toHaveBeenCalled();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("abre com histórico e legado vazios, sem mentir que já corrigiu algo", async () => {
    render(<CorrigirUfClient />);

    await waitFor(() =>
      expect(
        screen.getByText("Nenhuma correção ou confirmação registrada ainda."),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText("Nenhuma correção antiga encontrada.")).toBeInTheDocument();
    expect(screen.getByText("Nenhum ensaio gerado")).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledWith("/api/v1/contacts/uf/historico");
    expect(apiClient.get).toHaveBeenCalledWith("/api/v1/contacts/uf/legado");
  });

  it("gera o ensaio a seco e mostra hash, resumo e cada categoria de item", async () => {
    render(<CorrigirUfClient />);
    await gerarEnsaioNaTela();

    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/contacts/uf/ensaio", {});
    expect(screen.getByTestId("ensaio-hash")).toHaveTextContent(HASH);
    expect(within(screen.getByTestId("resumo-corrigiveis")).getByText("2")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("resumo-revisar_homonimo")).getByText("1"),
    ).toBeInTheDocument();
    expect(within(screen.getByTestId("resumo-barrados_nota")).getByText("1")).toBeInTheDocument();
    expect(screen.getByTestId("grupo-corrigivel")).toBeInTheDocument();
    expect(screen.getByTestId("grupo-revisar_homonimo")).toBeInTheDocument();
    expect(screen.getByTestId("grupo-revisar_sem_prova")).toBeInTheDocument();
    expect(screen.getByTestId("grupo-barrado_nota")).toBeInTheDocument();
    expect(screen.getByTestId("grupo-fora")).toBeInTheDocument();
    expect(screen.getByText("Imbituva · UF vazia")).toBeInTheDocument();
    expect(screen.getByText(/UF: vazia → PR/)).toBeInTheDocument();
    expect(
      within(screen.getByTestId("grupo-corrigivel")).getByText(/Regra: Nome único do IBGE/),
    ).toBeInTheDocument();
    expect(screen.getByTestId(`confirmar-homonimo-${C_HOMONIMO}`)).toHaveTextContent(
      "Confirmar UF atual (SC)",
    );
    expect(screen.getByText("Dados protegidos pela LGPD")).toBeInTheDocument();
  });

  it("só aplica o lote depois da confirmação humana e envia o hash do ensaio", async () => {
    vi.mocked(apiClient.post).mockImplementation(async (url: string) => {
      if (url === "/api/v1/contacts/uf/ensaio") return { data: ENSAIO } as never;
      if (url === "/api/v1/contacts/uf/correcao") {
        return {
          data: { lote_id: LOTE_ID, aplicados: 2, pulados: [], resumo: RESUMO },
        } as never;
      }
      throw new Error(`POST inesperado: ${url}`);
    });

    render(<CorrigirUfClient />);
    await gerarEnsaioNaTela();

    fireEvent.click(screen.getByTestId("abrir-aplicacao"));
    expect(screen.getByText("Aplicar 2 correções de UF?")).toBeInTheDocument();
    expect(screen.getByTestId("hash-confirmacao")).toHaveTextContent(HASH);

    const confirmar = screen.getByTestId("confirmar-acao");
    expect(confirmar).toBeDisabled();
    expect(apiClient.post).not.toHaveBeenCalledWith(
      "/api/v1/contacts/uf/correcao",
      expect.anything(),
    );

    fireEvent.click(screen.getByLabelText(/Revisei o ensaio/));
    expect(confirmar).toBeEnabled();
    fireEvent.click(confirmar);

    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith("/api/v1/contacts/uf/correcao", {
        hash: HASH,
        confirmado: true,
      }),
    );
    expect(await screen.findByTestId("resultado-aplicacao")).toHaveTextContent(
      /2 correção\(ões\) aplicada\(s\) no lote 66666666/,
    );
    expect(screen.getByText("Nenhum ensaio gerado")).toBeInTheDocument();
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(4));
    expect(mocks.toastSuccess).toHaveBeenCalled();
  });

  it("plano desatualizado (409) mantém o diálogo, explica e oferece novo ensaio", async () => {
    vi.mocked(apiClient.post).mockImplementation(async (url: string) => {
      if (url === "/api/v1/contacts/uf/ensaio") return { data: ENSAIO } as never;
      if (url === "/api/v1/contacts/uf/correcao") {
        throw new ApiError(
          409,
          "plano_desatualizado",
          { hash_atual: "b".repeat(64) },
          "req-1",
          "O cadastro mudou desde o ensaio. Simule de novo antes de corrigir.",
        );
      }
      throw new Error(`POST inesperado: ${url}`);
    });

    render(<CorrigirUfClient />);
    await gerarEnsaioNaTela();
    fireEvent.click(screen.getByTestId("abrir-aplicacao"));
    fireEvent.click(screen.getByLabelText(/Revisei o ensaio/));
    fireEvent.click(screen.getByTestId("confirmar-acao"));

    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent(
      "O cadastro mudou desde o ensaio. Simule de novo antes de corrigir.",
    );
    expect(screen.getByTestId("hash-confirmacao")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Gerar novo ensaio" }));
    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith("/api/v1/contacts/uf/ensaio", {}),
    );
    expect(apiClient.post).toHaveBeenCalledTimes(3);
  });

  it("confirma o homônimo com a UF atual e o motivo, limpa o plano e relê o histórico", async () => {
    vi.mocked(apiClient.post).mockImplementation(async (url: string) => {
      if (url === "/api/v1/contacts/uf/ensaio") return { data: ENSAIO } as never;
      if (url === "/api/v1/contacts/uf/confirmacao")
        return { data: { id: CONFIRMACAO_ID } } as never;
      throw new Error(`POST inesperado: ${url}`);
    });

    render(<CorrigirUfClient />);
    await gerarEnsaioNaTela();

    fireEvent.click(screen.getByTestId(`confirmar-homonimo-${C_HOMONIMO}`));
    expect(screen.getByText("Confirmar SC como UF correta?")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Motivo (opcional)"), {
      target: { value: "  Cliente confirmou que é de Irati/SC.  " },
    });
    fireEvent.click(screen.getByTestId("confirmar-acao"));

    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith("/api/v1/contacts/uf/confirmacao", {
        contact_id: C_HOMONIMO,
        uf: "SC",
        motivo: "Cliente confirmou que é de Irati/SC.",
      }),
    );
    expect(await screen.findByText("Nenhum ensaio gerado")).toBeInTheDocument();
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(4));
    expect(mocks.toastSuccess).toHaveBeenCalled();
  });

  it("desenha o histórico e só oferece ação para lote e decisão ainda ativos", async () => {
    mockGetPadrao(
      {
        lotes: [
          LOTE,
          {
            ...LOTE,
            id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            revertido_em: "2026-12-15T13:00:00.000Z",
          },
        ],
        decisoes: [
          DECISAO_CORRECAO,
          DECISAO_CONFIRMACAO,
          {
            ...DECISAO_CORRECAO,
            id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            estado: "revertida",
            revertida_em: "2026-12-15T13:00:00.000Z",
          },
          {
            ...DECISAO_CONFIRMACAO,
            id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
            estado: "revogada",
            revogada_em: "2026-12-15T13:00:00.000Z",
          },
        ],
      },
      { correcoes: [LEGADO_REVERTIVEL, LEGADO_BLOQUEADO] },
    );

    render(<CorrigirUfClient />);

    expect(await screen.findByTestId(`reverter-lote-${LOTE_ID}`)).toBeInTheDocument();
    expect(screen.getAllByTestId("lote-correcao")).toHaveLength(2);
    expect(screen.getAllByText("Revertido")).toHaveLength(1);
    expect(screen.getAllByTestId("decisao-correcao")).toHaveLength(2);
    expect(screen.getAllByTestId("decisao-confirmacao")).toHaveLength(2);
    expect(screen.getByTestId(`reverter-decisao-${DECISAO_ID}`)).toBeInTheDocument();
    expect(screen.getByTestId(`revogar-confirmacao-${CONFIRMACAO_ID}`)).toBeInTheDocument();
    expect(
      screen.queryByTestId("reverter-decisao-cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("revogar-confirmacao-dddddddd-dddd-4ddd-8ddd-dddddddddddd"),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText("UF confirmada · SC")).toHaveLength(2);
    expect(screen.getAllByText("Correção de UF · vazia → PR")).toHaveLength(2);
    expect(screen.getAllByText("Cliente é de Irati/SC.")).toHaveLength(2);
  });

  it("reverte lote, decisão por contato e revoga confirmação nos endpoints certos", async () => {
    mockGetPadrao(
      { lotes: [LOTE], decisoes: [DECISAO_CORRECAO, DECISAO_CONFIRMACAO] },
      { correcoes: [] },
    );
    vi.mocked(apiClient.post).mockImplementation(async (url: string) => {
      if (url.endsWith("/reverter") && url.includes("/correcao/lote/")) {
        return { data: { revertidos: 3, pulados: [] } } as never;
      }
      if (url.endsWith("/revogar")) return { data: { id: CONFIRMACAO_ID } } as never;
      return { data: { revertido: true } } as never;
    });

    render(<CorrigirUfClient />);
    await screen.findByTestId(`reverter-lote-${LOTE_ID}`);

    fireEvent.click(screen.getByTestId(`reverter-lote-${LOTE_ID}`));
    expect(screen.getByText("Reverter o lote 66666666?")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirmar-acao"));
    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith(
        `/api/v1/contacts/uf/correcao/lote/${LOTE_ID}/reverter`,
        {},
      ),
    );
    await waitFor(() => expect(screen.queryByTestId("confirmar-acao")).not.toBeInTheDocument());

    fireEvent.click(screen.getByTestId(`reverter-decisao-${DECISAO_ID}`));
    expect(screen.getByText("Reverter esta correção de UF?")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirmar-acao"));
    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith(
        `/api/v1/contacts/uf/correcao/${DECISAO_ID}/reverter`,
        {},
      ),
    );
    await waitFor(() => expect(screen.queryByTestId("confirmar-acao")).not.toBeInTheDocument());

    fireEvent.click(screen.getByTestId(`revogar-confirmacao-${CONFIRMACAO_ID}`));
    expect(screen.getByText("Revogar a confirmação de UF?")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirmar-acao"));
    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith(
        `/api/v1/contacts/uf/confirmacao/${CONFIRMACAO_ID}/revogar`,
        {},
      ),
    );
  });

  it("legado: mostra o bloqueio por nota e só reverte o que pode reverter", async () => {
    mockGetPadrao(
      { lotes: [], decisoes: [] },
      { correcoes: [LEGADO_REVERTIVEL, LEGADO_BLOQUEADO] },
    );
    vi.mocked(apiClient.post).mockResolvedValue({ data: { revertido: true } } as never);

    render(<CorrigirUfClient />);
    const botao = await screen.findByTestId(`reverter-legado-${LEGADO_ID}`);
    expect(botao).toBeInTheDocument();
    expect(screen.queryByTestId(`reverter-legado-${LEGADO_BLOQUEADO_ID}`)).not.toBeInTheDocument();
    expect(screen.getByText("Bloqueado por NF-e")).toBeInTheDocument();
    expect(screen.getByText("Prudentópolis")).toBeInTheDocument();
    expect(screen.getByText("Pode reverter")).toBeInTheDocument();

    fireEvent.click(botao);
    expect(screen.getByText("Reverter a correção antiga?")).toBeInTheDocument();
    expect(screen.getByText(/volta de PR para SC/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirmar-acao"));
    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith(
        `/api/v1/contacts/uf/legado/${LEGADO_ID}/reverter`,
        {},
      ),
    );
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(4));
  });

  it("falha ao ler histórico vira erro com tentar de novo, nunca vazio", async () => {
    let chamadasHistorico = 0;
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url === "/api/v1/contacts/uf/historico") {
        chamadasHistorico += 1;
        if (chamadasHistorico === 1) throw new Error("falha de rede");
        return { data: { lotes: [], decisoes: [] } } as never;
      }
      if (url === "/api/v1/contacts/uf/legado") return { data: { correcoes: [] } } as never;
      throw new Error(`GET inesperado: ${url}`);
    });

    render(<CorrigirUfClient />);
    expect(await screen.findByText("Não foi possível carregar o histórico")).toBeInTheDocument();
    expect(
      screen.queryByText("Nenhuma correção ou confirmação registrada ainda."),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await waitFor(() =>
      expect(
        screen.getByText("Nenhuma correção ou confirmação registrada ainda."),
      ).toBeInTheDocument(),
    );
    expect(chamadasHistorico).toBe(2);
  });
});
