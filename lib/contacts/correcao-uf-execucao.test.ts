/**
 * A ORQUESTRAÇÃO DO ENSAIO: paginação por id sem teto, read-only e hash
 * idempotente. O dublê imita o PostgREST: aplica eq/gt/order/limit de verdade.
 */
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  carregarTodosContatos,
  hashDoPlano,
  montarPlanoDaOrganizacao,
  type DependenciasCorrecaoUf,
} from "./correcao-uf-execucao";
import { montarPlano } from "./planejar-correcao-uf";

interface ContatoLinha {
  id: string;
  organization_id: string;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
  is_anonymized: boolean;
  is_merged_into: string | null;
}

function fakeAdmin(
  contatos: ContatoLinha[],
  notas: string[] = [],
  confirmacoes: { contact_id: string; uf_confirmada: string }[] = [],
) {
  const escritas: string[] = [];
  let consultasContatos = 0;
  const admin = {
    from(tabela: string) {
      if (tabela === "contact_uf_decisions") {
        const filtros: Record<string, unknown> = {};
        const q: Record<string, unknown> = {};
        q.select = () => q;
        q.eq = (col: string, valor: unknown) => {
          filtros[col] = valor;
          return q;
        };
        q.then = (resolve: (v: unknown) => void) => {
          const linhas = confirmacoes
            .map((c) => ({
              ...c,
              organization_id: "org-a",
              tipo: "confirmacao",
              estado: "confirmada",
            }))
            .filter((l) =>
              Object.entries(filtros).every(
                ([col, valor]) => (l as unknown as Record<string, unknown>)[col] === valor,
              ),
            );
          resolve({ data: linhas, error: null });
        };
        return q;
      }
      if (tabela !== "contacts") throw new Error(`tabela inesperada no ensaio: ${tabela}`);
      const filtros: ((l: ContatoLinha) => boolean)[] = [];
      let limite = 1000;
      let ordem: keyof ContatoLinha = "id";
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (col: keyof ContatoLinha, valor: unknown) => {
        filtros.push((l) => l[col] === valor);
        return q;
      };
      q.gt = (col: keyof ContatoLinha, valor: unknown) => {
        filtros.push((l) => String(l[col]) > String(valor));
        return q;
      };
      q.order = (col: keyof ContatoLinha) => {
        ordem = col;
        return q;
      };
      q.limit = (n: number) => {
        limite = n;
        return q;
      };
      q.insert = () => {
        escritas.push("insert");
        return q;
      };
      q.update = () => {
        escritas.push("update");
        return q;
      };
      q.then = (resolve: (v: unknown) => void) => {
        consultasContatos++;
        const linhas = contatos
          .filter((l) => filtros.every((f) => f(l)))
          .sort((a, b) => String(a[ordem]).localeCompare(String(b[ordem])))
          .slice(0, limite);
        resolve({ data: linhas, error: null });
      };
      return q;
    },
    rpc(nome: string, _args: { p_organization_id?: string }) {
      if (nome !== "fn_contact_uf_contatos_com_nota") {
        escritas.push(`rpc:${nome}`);
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.resolve({
        data: notas.map((contact_id) => ({ contact_id })),
        error: null,
      });
    },
  };
  return {
    admin: admin as unknown as SupabaseClient,
    escritas,
    consultasContatos: () => consultasContatos,
  };
}

function contatos(n: number): ContatoLinha[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    organization_id: "org-a",
    cidade: i === n - 1 ? "Imbituva" : null,
    uf: i === n - 1 ? "SC" : null,
    cep: null,
    is_anonymized: false,
    is_merged_into: null,
  }));
}

describe("correção de UF — leitura paginada e ensaio read-only", () => {
  it("pagina por keyset além de 500, sem offset e sem perder o último contato", async () => {
    const linhas = contatos(1_205);
    const { admin } = fakeAdmin(linhas);
    const lidas = await carregarTodosContatos(admin, "org-a", 500);
    expect(lidas).toHaveLength(1_205);
    expect(new Set(lidas.map((c) => c.id)).size).toBe(1_205);
  });

  it("duas rodadas do ensaio com a mesma entrada devolvem o mesmo hash e nada é escrito", async () => {
    const linhas = contatos(1_001);
    const { admin, escritas } = fakeAdmin(linhas);
    const deps: DependenciasCorrecaoUf = { limiteCeps: 0 };

    const p1 = await montarPlanoDaOrganizacao(admin, "org-a", deps);
    const p2 = await montarPlanoDaOrganizacao(admin, "org-a", deps);

    expect(p1.resumo.total).toBe(1_001);
    expect(p1.resumo.corrigiveis).toBe(1);
    expect(p1.hash).toBe(p2.hash);
    expect(p1.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(p1.resumo).toEqual(p2.resumo);
    expect(escritas).toEqual([]);
  });

  it("laço de revisão: operador confirma o homônimo e a rodada seguinte não o lista mais", async () => {
    const homonimo: ContatoLinha = {
      id: "00000000-0000-4000-8000-0000000000aa",
      organization_id: "org-a",
      cidade: "Irati",
      uf: "SC",
      cep: null,
      is_anonymized: false,
      is_merged_into: null,
    };
    const antes = fakeAdmin([homonimo]);
    const p1 = await montarPlanoDaOrganizacao(antes.admin, "org-a");
    expect(p1.resumo.revisar_homonimo).toBe(1);
    expect(p1.resumo.confirmados).toBe(0);
    expect(p1.plano.itens.some((i) => i.contactId === homonimo.id)).toBe(true);

    const depois = fakeAdmin([homonimo], [], [{ contact_id: homonimo.id, uf_confirmada: "SC" }]);
    const p2 = await montarPlanoDaOrganizacao(depois.admin, "org-a");
    expect(p2.resumo.revisar_homonimo).toBe(0);
    expect(p2.resumo.confirmados).toBe(1);
    expect(p2.plano.itens.some((i) => i.contactId === homonimo.id)).toBe(false);
  });

  it("o hash amarra o plano: mudar um corrigível muda o hash", () => {
    const base = contatos(3);
    const a = montarPlano(base, { contatosComNota: new Set() });
    const b = montarPlano(
      base.map((c, i) => (i === base.length - 1 ? { ...c, uf: "PR" } : c)),
      { contatosComNota: new Set() },
    );
    expect(hashDoPlano(a)).not.toBe(hashDoPlano(b));
  });
});
