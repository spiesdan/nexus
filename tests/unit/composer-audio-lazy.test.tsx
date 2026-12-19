/**
 * P2 — o AudioRecorder sai do import estático do Composer e só carrega no
 * primeiro clique do microfone; o clique único continua iniciando a gravação.
 */
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const importacao = vi.hoisted(() => ({ carregou: false }));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({
  useMessageTemplates: () => ({ data: [], isLoading: false }),
}));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.mock("@/components/inbox/composer/AttachMenu", () => ({ AttachMenu: () => null }));
vi.mock("@/components/inbox/composer/AttachmentPreviewDialog", () => ({
  AttachmentPreviewDialog: () => null,
}));
vi.mock("@/components/inbox/composer/ContactPickerDialog", () => ({
  ContactPickerDialog: () => null,
}));
vi.mock("@/components/inbox/composer/DraftReplyButton", () => ({
  DraftReplyButton: () => null,
}));
vi.mock("@/components/inbox/composer/EmojiButton", () => ({ EmojiButton: () => null }));
vi.mock("@/components/inbox/composer/TemplateMenu", () => ({
  TemplateMenu: () => null,
  resolveSlash: () => ({ open: false, query: "" }),
}));
vi.mock("@/components/nexus-ui/ai/NexusAi", () => ({ NexusAiSuggestion: () => null }));
vi.mock("@/components/inbox/composer/AudioRecorder", async (importOriginal) => {
  importacao.carregou = true;
  return importOriginal();
});

import { Composer } from "@/components/inbox/Composer";

class FakeRecorder {
  static isTypeSupported = () => true;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  state = "inactive";
  mimeType = "audio/webm;codecs=opus";
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.onstop?.();
  }
}

beforeEach(() => {
  importacao.carregou = false;
  vi.stubGlobal("MediaRecorder", FakeRecorder as unknown as typeof MediaRecorder);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Composer — AudioRecorder sob demanda (P2)", () => {
  it("não importa AudioRecorder estaticamente e usa dynamic com ssr:false", () => {
    const fonte = readFileSync("components/inbox/Composer.tsx", "utf8");
    expect(fonte).not.toMatch(
      /import\s*\{[^}]*\bAudioRecorder\b[^}]*\}\s*from\s*["']@\/components\/inbox\/composer\/AudioRecorder["']/,
    );
    expect(fonte).toMatch(
      /dynamic\(\s*\(\)\s*=>\s*import\("@\/components\/inbox\/composer\/AudioRecorder"\)/,
    );
    expect(fonte).toMatch(/ssr:\s*false/);
  });

  it("mostra o microfone estático sem carregar o chunk e o clique único inicia a gravação", async () => {
    render(<Composer conversationId="c1" />);

    const mic = screen.getByRole("button", { name: "Gravar áudio" });
    expect(importacao.carregou).toBe(false);

    fireEvent.click(mic);

    await waitFor(() => expect(importacao.carregou).toBe(true));
    expect(await screen.findByRole("button", { name: /cancelar gravação/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /enviar áudio/i })).toBeTruthy();
  });

  it("cancelar volta ao microfone estático sem carregar de novo o chunk", async () => {
    render(<Composer conversationId="c1" />);
    fireEvent.click(screen.getByRole("button", { name: "Gravar áudio" }));
    const cancelar = await screen.findByRole("button", { name: /cancelar gravação/i });
    fireEvent.click(cancelar);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Gravar áudio" })).toBeTruthy(),
    );
    expect(screen.getByRole("button", { name: "Gravar áudio" }).hasAttribute("disabled")).toBe(
      false,
    );
  });
});
