import { describe, expect, it } from "vitest";

import {
  LIMITE_DO_LOTE_CARTEIRA,
  limitarSelecao,
  textoDoResultado,
  whatsappDoContato,
} from "@/lib/contacts/carteira-acoes";

describe("WhatsApp do contato — link real, sem mensagem pronta, LGPD", () => {
  it("celular BR vira wa.me com E.164 só em dígitos, sem texto padrão", () => {
    const r = whatsappDoContato({ phone_number: "+5542999990000" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.href).toBe("https://wa.me/5542999990000");
    expect(r.href).not.toContain("?");
    expect(r.href).not.toContain("text=");
    expect(r.href).not.toContain("+");
  });

  it("número sem o nono dígito recebe a forma canônica de celular", () => {
    const r = whatsappDoContato({ phone_number: "554299990000" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.href).toBe("https://wa.me/5542999990000");
  });

  it("estrangeiro mantém os dígitos como estão", () => {
    const r = whatsappDoContato({ phone_number: "+14155550123" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.href).toBe("https://wa.me/14155550123");
  });

  it("sem telefone fica desabilitado com motivo", () => {
    const r = whatsappDoContato({ phone_number: null });
    expect(r).toEqual({
      ok: false,
      motivo: "sem_telefone",
      explicacao: "Sem telefone cadastrado para WhatsApp.",
    });
  });

  it("contato anonimizado nunca expõe telefone, mesmo que a coluna traga algo", () => {
    const r = whatsappDoContato({ phone_number: "+5542999990000", is_anonymized: true });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("anonimizado");
    expect(JSON.stringify(r)).not.toContain("42999990000");
  });

  it("telefone curto demais não vira link", () => {
    const r = whatsappDoContato({ phone_number: "12345" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("invalido");
  });
});

describe("limite do lote — até 50, sem duplicar", () => {
  it("corta no teto e informa quantos ficaram de fora", () => {
    const ids = Array.from({ length: 55 }, (_, i) => `c-${i}`);
    const r = limitarSelecao([], ids);
    expect(r.ids).toHaveLength(LIMITE_DO_LOTE_CARTEIRA);
    expect(LIMITE_DO_LOTE_CARTEIRA).toBe(50);
    expect(r.cortados).toBe(5);
  });

  it("não duplica quem já estava selecionado", () => {
    const r = limitarSelecao(["a", "b"], ["b", "c"]);
    expect(r.ids).toEqual(["a", "b", "c"]);
    expect(r.cortados).toBe(0);
  });

  it("seleção já no teto não aceita o 51º", () => {
    const base = Array.from({ length: 50 }, (_, i) => `c-${i}`);
    const r = limitarSelecao(base, ["extra"]);
    expect(r.ids).toHaveLength(50);
    expect(r.cortados).toBe(1);
  });
});

describe("texto de resultado do lote", () => {
  it("resume atualizados, ignorados, ausentes e falhas", () => {
    expect(
      textoDoResultado(3, { ok: true, atualizados: 2, ignorados: 1, naoEncontrados: 0 }),
    ).toBe("2 clientes, 1 ignorado (anonimizado)");
    expect(textoDoResultado(1, { ok: true, criados: 1 })).toBe("1 cliente");
  });
});
