import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const MIGRATION = readFileSync(
  join(process.cwd(), "supabase", "migrations", "20261216170000_0388_shipment_google_checks.sql"),
  "utf8",
);
const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");

describe("0388 — shipment_destination_google_checks tem criado_em/atualizado_em", () => {
  it("o CREATE TABLE declara as duas colunas com default now()", () => {
    const bloco = /create table if not exists public\.shipment_destination_google_checks \(([\s\S]*?)\n\);/.exec(
      MIGRATION,
    )?.[1];
    expect(bloco).toBeDefined();
    expect(bloco).toContain("criado_em timestamptz not null default now()");
    expect(bloco).toContain("atualizado_em timestamptz not null default now()");
  });

  it("add column if not exists cobre banco que já tinha a tabela antes da correção", () => {
    expect(MIGRATION).toMatch(/add column if not exists criado_em timestamptz not null default now\(\)/);
    expect(MIGRATION).toMatch(/add column if not exists atualizado_em timestamptz not null default now\(\)/);
  });

  it("o apêndice do baseline replica a migration exata", () => {
    expect(BASELINE).toContain(MIGRATION.trim());
    expect(BASELINE).toContain("add column if not exists criado_em timestamptz not null default now()");
    expect(BASELINE).toContain("add column if not exists atualizado_em timestamptz not null default now()");
  });

  it("a rota de update usa atualizado_em, que agora existe no banco", () => {
    const rota = readFileSync(
      join(process.cwd(), "app", "api", "v1", "shipments", "[id]", "google-checks", "route.ts"),
      "utf8",
    );
    expect(rota).toContain("atualizado_em: agora");
  });
});
