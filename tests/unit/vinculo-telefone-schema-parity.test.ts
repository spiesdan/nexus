import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * A MIGRATION E O BASELINE TÊM QUE CONTAR A MESMA HISTÓRIA.
 *
 * O self-host aplica `baseline.sql`; a migration versionada é o registro. A
 * primeira versão do vínculo tinha `user_phones_org_phone_idx` só na migration
 * e o índice de número com predicados diferentes nos dois arquivos. Nada
 * quebrava no CI porque os dois são a mesma tabela em bancos diferentes.
 *
 * Esta catraca é estática de propósito: ela pega a divergência no `test:unit`,
 * sem depender de Docker.
 */
const RAIZ = process.cwd();
const MIGRATION = readFileSync(
  join(RAIZ, "supabase", "migrations", "20261210170000_0379_vinculo_telefone_usuario.sql"),
  "utf8",
);
const BASELINE = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");

describe("schema do vínculo: migration × baseline", () => {
  it.each([
    "user_phone_challenges_public_id_unico",
    "user_phones_numero_unico_por_org",
    "user_phones_org_phone_idx",
    "user_phones_um_pendente_por_usuario",
    "user_phones_status_coerente",
  ])("%s existe nos dois arquivos", (nome) => {
    expect(MIGRATION).toContain(nome);
    expect(BASELINE).toContain(nome);
  });

  it("o índice por número cobre pending e active, não só active", () => {
    expect(MIGRATION).toContain("where status <> 'revoked'");
    expect(BASELINE).toContain("where status <> 'revoked'");
  });
});
