/**
 * PUBLIC_PATHS decide quem atravessa o proxy sem sessão em toda a aplicação
 * (`proxy.ts`). Sem teste, uma âncora `$` trocada por prefixo, ou uma entrada
 * larga demais, some em silêncio do CI — foi exatamente o bug achado provando
 * a Task 6 (heartbeat do agente bloqueado por faltar aqui).
 */
import { describe, it, expect } from "vitest";

import { isPublicPath } from "@/lib/auth/public-paths";

describe("isPublicPath", () => {
  it("libera o heartbeat do agente do host (bearer, sem cookie)", () => {
    expect(isPublicPath("/api/v1/system/agent")).toBe(true);
  });

  it("libera o tick do relógio Hobby (bearer, sem cookie)", () => {
    expect(isPublicPath("/api/v1/system/relogio/tick")).toBe(true);
    expect(isPublicPath("/api/v1/system/relogio")).toBe(false);
    expect(isPublicPath("/api/v1/system/relogio/tick/extra")).toBe(false);
  });

  it("a âncora `$` impede que um sub-path passe de carona", () => {
    expect(isPublicPath("/api/v1/system/agent/qualquer")).toBe(false);
  });

  it("não libera a rota de pedido de atualização (exige sessão do dono)", () => {
    expect(isPublicPath("/api/v1/system/update")).toBe(false);
  });

  it("não libera a rota de estado da versão (exige sessão)", () => {
    expect(isPublicPath("/api/v1/system/version")).toBe(false);
  });

  /**
   * Os documentos legais são linkados do checkbox OBRIGATÓRIO da primeira tela
   * do produto (`/onboarding/welcome`). Fora daqui, `proxy.ts` manda o visitante
   * para `/login?next=/legal/terms` — e um aceite de termos que só se lê depois
   * de ter conta é um aceite que ninguém pode conferir antes de aceitar.
   */
  it("libera os documentos legais — o aceite acontece antes de existir conta", () => {
    expect(isPublicPath("/legal/terms")).toBe(true);
    expect(isPublicPath("/legal/privacy")).toBe(true);
  });

  /**
   * BFF da Expedição (P1, F-1 do HOLD): as rotas são servidor-a-servidor com
   * Bearer `exs_` validado dentro de cada rota (nunca cookie de sessão). Sem
   * esta entrada no allowlist o proxy devolve 401 antes de a rota existir.
   */
  it("libera o namespace do BFF da Expedição (Bearer exs_ dentro da rota)", () => {
    for (const rota of [
      "/api/v1/expedicao-bff/session",
      "/api/v1/expedicao-bff/session/logout",
      "/api/v1/expedicao-bff/members/0e0402aa-5555-4000-8000-0000000000a1",
      "/api/v1/expedicao-bff/orders/o-1",
      "/api/v1/expedicao-bff/orders/o-1/publish",
      "/api/v1/expedicao-bff/files",
      "/api/v1/expedicao-bff/files/0e0402aa-6666-4000-8000-0000000000a1",
    ]) {
      expect(isPublicPath(rota), rota).toBe(true);
    }
  });

  it("e só o namespace com barra: prefixo vizinho ou sem barra não entra", () => {
    expect(isPublicPath("/api/v1/expedicao-bff")).toBe(false);
    expect(isPublicPath("/api/v1/expedicao-bffx")).toBe(false);
    expect(isPublicPath("/api/v1/expedicao")).toBe(false);
    expect(isPublicPath("/api/v1/webhooks/expedicao-bff")).toBe(true); // webhook já é público por outro motivo
  });

  it("e só esses dois: /legal não é um portão aberto", () => {
    // Entrada larga aqui é furo de auth em toda a aplicação, não só nesta tela.
    expect(isPublicPath("/legal")).toBe(false);
    expect(isPublicPath("/legal/terms/interno")).toBe(false);
    expect(isPublicPath("/legal/qualquer-outra")).toBe(false);
  });

  it("libera só as 4 rotas públicas de tracking/inspeção da Expedição (ancoradas, sem sub-path de carona)", () => {
    for (const rota of [
      "/public/tracking/SYNTH-TRK-A-0001",
      "/public/tracking/SYNTH-TRK-A-0001/verify",
      "/public/inspection/token-forte-sintetico",
      "/public/inspection/token-forte-sintetico/resposta",
    ]) {
      expect(isPublicPath(rota), rota).toBe(true);
    }
    for (const rota of [
      "/public",
      "/public/tracking",
      "/public/tracking/A/outro",
      "/public/tracking/A/verify/extra",
      "/public/inspection",
      "/public/inspection/A/outro",
      "/public/inspection/A/resposta/extra",
    ]) {
      expect(isPublicPath(rota), rota).toBe(false);
    }
  });
});
