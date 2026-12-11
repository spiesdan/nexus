import { defineConfig } from "vitest/config";

/**
 * O contrato dos embeds NÃO roda no `pnpm test:unit` (verify): ele precisa do
 * PostgREST de verdade, que só existe no job `e2e` com o Supabase local de pé.
 * Ver o motivo no cabeçalho de tests/contracts/embeds-postgrest.test.ts.
 *
 * `pnpm test:unit` exclui `tests/contracts/**`; este config é o único que o
 * inclui, e o job `e2e` é quem o chama.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/contracts/**/*.test.ts"],
    testTimeout: 30_000,
  },
});
