/**
 * O CÓDIGO DE CONFIRMAÇÃO — o que o ingest pode e não pode fazer com ele.
 *
 * O teste entra pela função que o ingest chama, com um duplo de admin que
 * implementa as duas operações que importam: o SELECT da proposta pendente e o
 * UPDATE condicional (`consumed_at is null`). É esse UPDATE que faz dois
 * consumes concorrentes produzirem UM efeito.
 */
import { beforeEach, describe, expect, it } from "vitest";

import {
  CORPO_REDIGIDO,
  MAX_TENTATIVAS,
  codigoDeConfirmacao,
  gerarCodigoDeConfirmacao,
  hashDoCodigo,
  interceptarCodigoDeConfirmacao,
} from "./confirmacao-por-codigo";

interface LinhaProposta {
  id: string;
  organization_id: string;
  conversation_id: string;
  invoice_id: string;
  action: "corrigir" | "cancelar" | "carta_correcao";
  payload: Record<string, unknown>;
  estado_antes: Record<string, unknown>;
  token_hash: string;
  token_salt: string;
  attempts: number;
  status: "pending" | "consumed" | "expired" | "dead";
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

/** Admin de mentira com uma tabela em memória e os filtros que o serviço usa. */
function bancoFalso(linhas: LinhaProposta[]) {
  const from = () => {
    const filtros: Array<(l: LinhaProposta) => boolean> = [];
    let patch: Partial<LinhaProposta> | null = null;
    let returning = false;

    const casadas = () => linhas.filter((l) => filtros.every((f) => f(l)));
    const builder: Record<string, unknown> = {};

    builder.select = () => builder;
    builder.eq = (coluna: keyof LinhaProposta, valor: unknown) => {
      filtros.push((l) => l[coluna] === valor);
      return builder;
    };
    builder.in = (coluna: keyof LinhaProposta, valores: unknown[]) => {
      filtros.push((l) => valores.includes(l[coluna]));
      return builder;
    };
    builder.is = (coluna: keyof LinhaProposta, valor: unknown) => {
      filtros.push((l) => (l[coluna] ?? null) === valor);
      return builder;
    };
    builder.gte = (coluna: keyof LinhaProposta, valor: string) => {
      filtros.push((l) => String(l[coluna]) >= valor);
      return builder;
    };
    builder.order = () => builder;
    builder.limit = () => builder;
    builder.update = (novo: Partial<LinhaProposta>) => {
      patch = novo;
      return builder;
    };
    builder.selectDepoisDoUpdate = () => {
      returning = true;
      return builder;
    };
    // O serviço chama `.select(...)` tanto na leitura quanto depois do update.
    // O primeiro `select` é leitura; o segundo vem depois de `update`.
    const selectOriginal = builder.select as () => unknown;
    builder.select = () => {
      if (patch) returning = true;
      return selectOriginal();
    };

    const executar = () => {
      const alvo = casadas();
      if (patch) {
        for (const linha of alvo) Object.assign(linha, patch);
        return { data: returning ? (alvo[0] ?? null) : null, error: null };
      }
      return { data: alvo.slice(0, 1), error: null };
    };

    builder.maybeSingle = async () => {
      const r = executar();
      return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: null };
    };
    builder.then = (ok: (v: unknown) => unknown) => Promise.resolve(ok(executar()));
    return builder;
  };

  return { from } as never;
}

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA_ORG = "22222222-2222-4222-8222-222222222222";
const CONVERSA = "33333333-3333-4333-8333-333333333333";
const NOTA = "44444444-4444-4444-8444-444444444444";

function proposta(over: Partial<LinhaProposta> = {}): LinhaProposta {
  const { codigo, salt, hash } = gerarCodigoDeConfirmacao();
  return {
    id: "55555555-5555-4555-8555-555555555555",
    organization_id: ORG,
    conversation_id: CONVERSA,
    invoice_id: NOTA,
    action: "corrigir",
    payload: { ncm: "28289011" },
    estado_antes: { status: "erro", sefaz_cstat: "232" },
    token_hash: hash,
    token_salt: salt,
    attempts: 0,
    status: "pending",
    expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    consumed_at: null,
    created_at: new Date().toISOString(),
    // Guardado só para o teste saber qual código digitar; a tabela real não tem.
    ...({ codigoDeTeste: codigo } as object),
    ...over,
  };
}

function codigoDe(p: LinhaProposta): string {
  return (p as unknown as { codigoDeTeste: string }).codigoDeTeste;
}

beforeEach(() => {
  process.env.FISCAL_CODE_SECRET = "segredo-de-teste";
});

describe("codigoDeConfirmacao", () => {
  it("aceita exatamente 6 dígitos e tolera espaço em volta", () => {
    expect(codigoDeConfirmacao("123456")).toBe("123456");
    expect(codigoDeConfirmacao(" 123456 ")).toBe("123456");
    expect(codigoDeConfirmacao("12345")).toBeNull();
    expect(codigoDeConfirmacao("1234567")).toBeNull();
    expect(codigoDeConfirmacao("12a456")).toBeNull();
    expect(codigoDeConfirmacao(null)).toBeNull();
  });

  it("o corpo redigido não contém dígito", () => {
    expect(CORPO_REDIGIDO).not.toMatch(/\d/);
  });
});

describe("interceptarCodigoDeConfirmacao", () => {
  it("consome a proposta certa e devolve o que a execução precisa", async () => {
    const p = proposta();
    const admin = bancoFalso([p]);

    const r = await interceptarCodigoDeConfirmacao({
      admin,
      organizationId: ORG,
      conversationId: CONVERSA,
      texto: codigoDe(p),
    });

    expect(r?.resultado).toBe("confirmada");
    if (r?.resultado !== "confirmada") throw new Error("esperava confirmada");
    expect(r.proposta.invoice_id).toBe(NOTA);
    expect(r.proposta.action).toBe("corrigir");
    expect(p.status).toBe("consumed");
    expect(p.consumed_at).not.toBeNull();
  });

  it("não intercepta quando não há proposta viva", async () => {
    const admin = bancoFalso([]);
    const r = await interceptarCodigoDeConfirmacao({
      admin,
      organizationId: ORG,
      conversationId: CONVERSA,
      texto: "123456",
    });
    expect(r).toBeNull();
  });

  it("não cruza organização", async () => {
    const p = proposta({ organization_id: OUTRA_ORG });
    const admin = bancoFalso([p]);

    const r = await interceptarCodigoDeConfirmacao({
      admin,
      organizationId: ORG,
      conversationId: CONVERSA,
      texto: codigoDe(p),
    });

    expect(r).toBeNull();
    expect(p.status).toBe("pending");
  });

  it("proposta expirada não consome e vira expired", async () => {
    const p = proposta({ expires_at: new Date(Date.now() - 1_000).toISOString() });
    const admin = bancoFalso([p]);

    const r = await interceptarCodigoDeConfirmacao({
      admin,
      organizationId: ORG,
      conversationId: CONVERSA,
      texto: codigoDe(p),
    });

    expect(r?.resultado).toBe("expirada");
    expect(p.status).toBe("expired");
    expect(p.consumed_at).toBeNull();
  });

  it("3 erros matam a proposta; o 4º já encontra morta", async () => {
    const p = proposta();
    const admin = bancoFalso([p]);

    for (let i = 1; i <= MAX_TENTATIVAS; i++) {
      const r = await interceptarCodigoDeConfirmacao({
        admin,
        organizationId: ORG,
        conversationId: CONVERSA,
        texto: "000000",
      });
      expect(r?.resultado).toBe("codigo_errado");
      if (r?.resultado !== "codigo_errado") throw new Error("esperava erro");
      expect(r.tentativas_restantes).toBe(MAX_TENTATIVAS - i);
    }

    expect(p.status).toBe("dead");
    expect(p.attempts).toBe(MAX_TENTATIVAS);
    expect(p.consumed_at).toBeNull();

    const quarto = await interceptarCodigoDeConfirmacao({
      admin,
      organizationId: ORG,
      conversationId: CONVERSA,
      texto: "000000",
    });
    expect(quarto?.resultado).toBe("proposta_morta");
  });

  it("dois consumes concorrentes: um efeito, o outro perde a corrida", async () => {
    const p = proposta();
    const admin = bancoFalso([p]);

    const [a, b] = await Promise.all([
      interceptarCodigoDeConfirmacao({
        admin,
        organizationId: ORG,
        conversationId: CONVERSA,
        texto: codigoDe(p),
      }),
      interceptarCodigoDeConfirmacao({
        admin,
        organizationId: ORG,
        conversationId: CONVERSA,
        texto: codigoDe(p),
      }),
    ]);

    const resultados = [a?.resultado, b?.resultado].sort();
    expect(resultados).toEqual(["confirmada", "corrida_perdida"]);
    expect(p.status).toBe("consumed");
    expect(p.consumed_at).not.toBeNull();
  });

  it("o hash é HMAC do código com o salt, não o código", () => {
    const p = proposta();
    expect(p.token_hash).not.toContain(codigoDe(p));
    expect(hashDoCodigo(codigoDe(p), p.token_salt)).toBe(p.token_hash);
    expect(hashDoCodigo("000000", p.token_salt)).not.toBe(p.token_hash);
  });
});
