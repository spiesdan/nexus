/**
 * B-3 / P-2 — a ingestão (FAQ e documento) passa pela fronteira `embedText`:
 * o `value` que chega ao SDK/provedor de embedding sai redigido (CPF, CNPJ,
 * telefone, e-mail, CEP e nome do dicionário). O `content` gravado em
 * `ai_chunks` continua sendo o material do dono.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const embedSpy = vi.hoisted(() => vi.fn());
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return { ...actual, embed: (args: unknown) => embedSpy(args) };
});
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/ai/embeddings/chave", async () => {
  const real = await vi.importActual<typeof import("@/lib/ai/embeddings/chave")>(
    "@/lib/ai/embeddings/chave",
  );
  return {
    ...real,
    resolverChaveDeEmbedding: async () => ({
      apiKey: "sk-teste",
      baseUrl: null,
      viaGateway: false,
      origem: "credencial_da_organizacao",
      rotulo: "teste",
      avisos: [],
    }),
  };
});
vi.mock("@/lib/ai/rag/debounce", () => ({ acquireDebounce: async () => true }));
vi.mock("@/lib/ai/rag/version", () => ({
  createKnowledgeVersion: vi.fn(async () => ({ versionId: "ver-1", versionNumber: 1 })),
  markVersionReady: vi.fn(async () => undefined),
  markVersionFailed: vi.fn(async () => undefined),
  activateVersion: vi.fn(async () => undefined),
}));
const documentoMock = vi.hoisted(() => ({
  texto: "",
  extrair: vi.fn(),
}));
vi.mock("@/lib/ai/rag/ingest/documento", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/rag/ingest/documento")>();
  return {
    ...actual,
    extrairTextoDoArquivo: (blobPath: string, extensao?: string) =>
      documentoMock.extrair(blobPath, extensao),
  };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { processRagIndexer } from "@/workers/rag-indexer";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const FONTE_ID = "33333333-3333-4333-8333-333333333333";

const SENTINELAS = [
  "Joana",
  "529.982.247-25",
  "12.345.678/0001-95",
  "(11) 99999-9999",
  "joana@example.com",
  "12345-678",
];

const TEXTO_COM_PII =
  "Cliente Joana, CPF 529.982.247-25, CNPJ 12.345.678/0001-95, " +
  "telefone (11) 99999-9999, joana@example.com, CEP 12345-678.";

interface Estado {
  fonte: Record<string, unknown>;
  faq: Array<Record<string, unknown>>;
  upserts: Array<Record<string, unknown>>;
}

let estado: Estado;

function adminStub() {
  return {
    from(tabela: string) {
      const self: Record<string, unknown> = {};
      let op = "select";
      const resultado = () => {
        if (tabela === "ai_knowledge_sources") {
          return op === "update"
            ? { error: null }
            : { data: estado.fonte, error: null };
        }
        if (tabela === "ai_faq_items") return { data: estado.faq, error: null };
        if (tabela === "ai_chunks") return { error: null };
        return { data: null, error: null };
      };
      self.select = () => self;
      self.eq = () => self;
      self.order = () => self;
      self.limit = () => self;
      self.maybeSingle = () => Promise.resolve(resultado());
      self.update = () => {
        op = "update";
        return self;
      };
      self.upsert = (row: Record<string, unknown>) => {
        estado.upserts.push(row);
        return Promise.resolve({ error: null });
      };
      self.then = (resolve: (v: unknown) => void) => Promise.resolve(resultado()).then(resolve);
      return self;
    },
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
  };
}

function evento(): EventRow {
  return {
    id: "evt-1",
    event_type: "knowledge_source.updated",
    organization_id: ORG_ID,
    payload: { knowledge_source_id: FONTE_ID, created_at: new Date().toISOString() },
    created_at: new Date().toISOString(),
  } as unknown as EventRow;
}

beforeEach(() => {
  embedSpy.mockReset();
  embedSpy.mockResolvedValue({
    embedding: Array.from({ length: 1536 }, (_, i) => i / 1536),
    usage: { tokens: 3 },
  });
  estado = {
    fonte: {
      id: FONTE_ID,
      organization_id: ORG_ID,
      agent_id: null,
      source_type: "faq",
      name: "FAQ",
      status: "ready",
      is_active: true,
      source_metadata: {},
    },
    faq: [],
    upserts: [],
  };
  documentoMock.extrair.mockReset();
  vi.mocked(createAdminClient).mockReturnValue(adminStub() as never);
});

describe("rag-indexer — B-3 / P-2", () => {
  it("FAQ com PII: o valor enviado ao provedor sai redigido e o content gravado é o do dono", async () => {
    estado.faq = [{ question: TEXTO_COM_PII, answer: "Prazo de 7 dias úteis." }];

    const r = await processRagIndexer(evento());

    expect(r.status).toBe("ok");
    expect(embedSpy).toHaveBeenCalledTimes(1);
    const arg = embedSpy.mock.calls[0]?.[0] as { value: string };
    for (const sentinela of SENTINELAS) {
      expect(arg.value, `sentinela vazou: ${sentinela}`).not.toContain(sentinela);
    }
    expect(arg.value).toContain("[NOME]");
    expect(arg.value).toContain("[CPF]");
    expect(arg.value).toContain("[CNPJ]");
    expect(arg.value).toContain("[TELEFONE]");
    expect(arg.value).toContain("[EMAIL]");
    expect(arg.value).toContain("[CEP]");
    expect(arg.value).toContain("Prazo de 7 dias úteis.");

    expect(estado.upserts).toHaveLength(1);
    const chunk = estado.upserts[0]!;
    expect(String(chunk.content)).toContain(TEXTO_COM_PII);
    expect((chunk.metadata as Record<string, unknown>).redigido_antes_do_embedding).toBe(true);
  });

  it("documento (PDF/MD/TXT) com PII: o valor enviado ao provedor sai redigido", async () => {
    estado.fonte = {
      ...estado.fonte,
      source_type: "documento",
      source_metadata: { blob_path: "kb/politica.pdf", filename: "politica.pdf", ext: "pdf" },
    };
    documentoMock.extrair.mockResolvedValue({ texto: TEXTO_COM_PII, extensao: "pdf" });

    const r = await processRagIndexer(evento());

    expect(r.status).toBe("ok");
    expect(embedSpy).toHaveBeenCalledTimes(1);
    const arg = embedSpy.mock.calls[0]?.[0] as { value: string };
    for (const sentinela of SENTINELAS) {
      expect(arg.value, `sentinela vazou: ${sentinela}`).not.toContain(sentinela);
    }
    expect(arg.value).toContain("[CPF]");
    expect(arg.value).toContain("[CNPJ]");
    expect(estado.upserts).toHaveLength(1);
  });
});
