import { beforeEach, describe, expect, it } from "vitest";

import {
  aprovarVinculoDoUsuario,
  listarVinculosDoUsuario,
  recusarVinculoDoUsuario,
  revogarVinculoDoUsuario,
} from "./vinculos-do-usuario";

type Row = Record<string, unknown>;

class FakeQuery {
  private filtros: Array<(r: Row) => boolean> = [];
  private operacao: "select" | "update" | "delete" = "select";
  private payload: Row = {};

  constructor(
    private readonly db: FakeDb,
    private readonly tabela: string,
  ) {}

  select(): this {
    return this;
  }
  update(payload: Row): this {
    this.operacao = "update";
    this.payload = payload;
    return this;
  }
  delete(): this {
    this.operacao = "delete";
    return this;
  }
  eq(coluna: string, valor: unknown): this {
    this.filtros.push((r) => r[coluna] === valor);
    return this;
  }
  order(): this {
    return this;
  }
  limit(): this {
    return this;
  }

  private filtrar(): Row[] {
    return (this.db.tabelas[this.tabela] ?? []).filter((r) => this.filtros.every((f) => f(r)));
  }

  private executar(): { data: unknown; error: { message: string } | null } {
    const alvo = this.filtrar();
    if (this.operacao === "delete") {
      this.db.tabelas[this.tabela] = (this.db.tabelas[this.tabela] ?? []).filter(
        (r) => !alvo.includes(r),
      );
      return { data: alvo, error: null };
    }
    if (this.operacao === "update") {
      for (const linha of alvo) Object.assign(linha, this.payload);
      return { data: alvo, error: null };
    }
    return { data: alvo, error: null };
  }

  maybeSingle(): Promise<{ data: unknown; error: unknown }> {
    const { data, error } = this.executar();
    const lista = Array.isArray(data) ? data : data ? [data] : [];
    return Promise.resolve({ data: lista[0] ?? null, error });
  }

  then<T>(
    resolve: (v: { data: unknown; error: unknown }) => T,
    reject?: (e: unknown) => T,
  ): Promise<T> {
    return Promise.resolve(this.executar()).then(resolve, reject);
  }
}

class FakeDb {
  tabelas: Record<string, Row[]> = {};
  client() {
    return { from: (tabela: string) => new FakeQuery(this, tabela) } as never;
  }
}

const ORG = "org-1";
const USER = "user-1";
const OUTRO = "user-2";
const ID = "vinculo-1";

function linha(over: Row = {}): Row {
  return {
    id: ID,
    organization_id: ORG,
    user_id: USER,
    phone_e164: "+5511987654321",
    status: "pending",
    created_at: new Date().toISOString(),
    approved_at: null,
    revoked_at: null,
    ...over,
  };
}

let db: FakeDb;
beforeEach(() => {
  db = new FakeDb();
});

describe("aprovar", () => {
  it("pending vira active com os dois carimbos no mesmo instante", async () => {
    db.tabelas.user_phones = [linha()];

    const resultado = await aprovarVinculoDoUsuario({
      admin: db.client(),
      organizationId: ORG,
      userId: USER,
      id: ID,
    });

    const guardada = db.tabelas.user_phones![0]!;
    expect(guardada.status).toBe("active");
    expect(guardada.approved_at).toBeTruthy();
    expect(guardada.verified_at).toBeTruthy();
    expect(resultado).toMatchObject({ status: "active", phone_masked: "+5511*****4321" });
  });

  it("vínculo de outra pessoa é nulo (a rota responde 404 uniforme)", async () => {
    db.tabelas.user_phones = [linha({ user_id: OUTRO })];

    const resultado = await aprovarVinculoDoUsuario({
      admin: db.client(),
      organizationId: ORG,
      userId: USER,
      id: ID,
    });

    expect(resultado).toBeNull();
    expect(db.tabelas.user_phones![0]!.status).toBe("pending");
  });

  it("vínculo de outra organização é nulo", async () => {
    db.tabelas.user_phones = [linha({ organization_id: "org-2" })];

    const resultado = await aprovarVinculoDoUsuario({
      admin: db.client(),
      organizationId: ORG,
      userId: USER,
      id: ID,
    });

    expect(resultado).toBeNull();
  });

  it("aprovar de novo é idempotente e não regrava os carimbos", async () => {
    const aprovadoEm = "2026-12-10T12:00:00.000Z";
    db.tabelas.user_phones = [linha({ status: "active", approved_at: aprovadoEm, verified_at: aprovadoEm })];

    const resultado = await aprovarVinculoDoUsuario({
      admin: db.client(),
      organizationId: ORG,
      userId: USER,
      id: ID,
    });

    expect(resultado?.approved_at).toBe(aprovadoEm);
    expect(db.tabelas.user_phones![0]!.approved_at).toBe(aprovadoEm);
  });
});

describe("recusar", () => {
  it("apaga só o pending do próprio usuário", async () => {
    db.tabelas.user_phones = [linha()];

    const ok = await recusarVinculoDoUsuario({
      admin: db.client(),
      organizationId: ORG,
      userId: USER,
      id: ID,
    });

    expect(ok).toBe(true);
    expect(db.tabelas.user_phones).toHaveLength(0);
  });

  it("não apaga vínculo ativo nem de outra pessoa", async () => {
    db.tabelas.user_phones = [linha({ status: "active" }), linha({ id: "outro", user_id: OUTRO })];

    expect(
      await recusarVinculoDoUsuario({ admin: db.client(), organizationId: ORG, userId: USER, id: ID }),
    ).toBe(false);
    expect(db.tabelas.user_phones).toHaveLength(2);
  });
});

describe("revogar", () => {
  it("active vira revoked com data", async () => {
    db.tabelas.user_phones = [linha({ status: "active", approved_at: new Date().toISOString() })];

    const resultado = await revogarVinculoDoUsuario({
      admin: db.client(),
      organizationId: ORG,
      userId: USER,
      id: ID,
    });

    expect(resultado?.status).toBe("revoked");
    expect(db.tabelas.user_phones![0]!.revoked_at).toBeTruthy();
  });

  it("pending não revoga (quem recusa é o reject)", async () => {
    db.tabelas.user_phones = [linha()];

    const resultado = await revogarVinculoDoUsuario({
      admin: db.client(),
      organizationId: ORG,
      userId: USER,
      id: ID,
    });

    expect(resultado).toBeNull();
    expect(db.tabelas.user_phones![0]!.status).toBe("pending");
  });
});

describe("listar", () => {
  it("devolve só o próprio, mascara o número e anexa a validade do código", async () => {
    const expira = new Date(Date.now() + 600_000).toISOString();
    db.tabelas.user_phones = [
      linha(),
      linha({ id: "alheio", user_id: OUTRO, phone_e164: "+5511911112222" }),
    ];
    db.tabelas.user_phone_challenges = [
      {
        organization_id: ORG,
        user_id: USER,
        status: "consumed",
        consumed_at: new Date().toISOString(),
        expires_at: expira,
      },
    ];

    const lista = await listarVinculosDoUsuario({
      admin: db.client(),
      organizationId: ORG,
      userId: USER,
    });

    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({
      id: ID,
      phone_masked: "+5511*****4321",
      phone_e164: "+5511987654321",
      challenge_expires_at: expira,
    });
    expect(JSON.stringify(lista)).not.toContain("+5511911112222");
  });
});
