import { describe, expect, it } from "vitest";

import { montarResumoHistorico, resumoEmTexto, type DadosDoResumo } from "./resumo-historico";

const BASE: DadosDoResumo = {
  contact: {
    id: "33333333-3333-4333-8333-333333333333",
    display_name: "Cliente Sintético",
    name: "Cliente Sintético",
    last_activity_at: null,
  },
  pedidos: [
    {
      id: "44444444-4444-4444-8444-444444444444",
      numero: 42,
      total_cents: 125000,
      status: "faturado",
      origem: "vendedor",
      created_at: "2026-12-10T12:00:00Z",
    },
  ],
  ultimaAtividade: { id: "55555555-5555-4555-8555-555555555555", type: "message_inbound", performed_at: "2026-12-17T13:30:00Z" },
  ultimaConversa: { id: "66666666-6666-4666-8666-666666666666", last_message_at: "2026-12-17T13:00:00Z", channel: "whatsapp" },
  checkpoint: {
    id: "77777777-7777-4777-8777-777777777777",
    declaracao: {
      intencoes: [{ o_que: "quer recompra", evidencia: "pediu estopa" }],
      promessas: [{ o_que: "retornar com prazo", prazo: "2026-12-18T15:00:00Z" }],
      nada_a_declarar: false,
    },
    next_action: "ligar",
    created_at: "2026-12-17T13:00:00Z",
  },
  demandas: [
    {
      id: "88888888-8888-4888-8888-888888888888",
      assunto: "Confirmar entrega",
      estado: "aberta",
      proximo_passo: "conferir romaneio",
      aberta_em: "2026-12-17T14:00:00Z",
    },
  ],
  hoje: "2026-12-18",
  fuso: "America/Sao_Paulo",
  geradoEm: "2026-12-18T12:00:00.000Z",
};

describe("montarResumoHistorico (O-02 efêmero)", () => {
  it("monta os cinco blocos fixos com referência e link em cada linha", () => {
    const r = montarResumoHistorico(BASE);
    expect(r.efemero).toBe(true);
    expect(r.gerado_em).toBe(BASE.geradoEm);
    expect(r.blocos.map((b) => b.id)).toEqual([
      "o_que_comprou",
      "ultima_interacao",
      "promessas_em_aberto",
      "o_que_esta_travado",
      "proximo_passo_proposto",
    ]);
    for (const bloco of r.blocos) {
      for (const linha of bloco.linhas) {
        expect(linha.referencia.length).toBeGreaterThan(0);
        expect(linha.href.startsWith("/app/")).toBe(true);
      }
    }
    expect(r.blocos[0]?.linhas.some((l) => l.texto.includes("PED-0042"))).toBe(true);
    expect(r.blocos[2]?.linhas[0]?.texto).toContain("retornar com prazo");
    expect(r.blocos[2]?.linhas[0]?.referencia).toBe(
      "lead_checkpoints:77777777-7777-4777-8777-777777777777",
    );
    expect(r.blocos[3]?.linhas[0]?.texto).toContain("Confirmar entrega");
    expect(r.blocos[4]?.sem_informacao_suficiente).toBe(false);
    expect(r.aviso).toContain("Nada foi salvo");
    expect(r.gerado_em_texto).toBe("18/12/2026 09:00");
  });

  it("D4: textos usam rótulos/data legíveis e não expõem códigos internos", () => {
    const r = montarResumoHistorico(BASE);
    const textos = r.blocos.flatMap((b) => b.linhas.map((l) => l.texto)).join("\n");
    expect(textos).toContain("Faturado");
    expect(textos).toContain("mensagem recebida");
    expect(textos).toContain("Aberta");
    expect(textos).toMatch(/prazo 18\/12\/2026/);
    expect(textos).not.toContain("(faturado)");
    expect(textos).not.toContain("whatsapp");
    expect(textos).not.toContain("message_inbound");
    expect(textos).not.toContain("2026-12-18T15:00:00Z");
    expect(textos).not.toContain("lib/ai");
    expect(textos).not.toContain("lead_checkpoints:");

    // Sem atividade mais recente, a linha da conversa aparece com o canal legível.
    const comConversa = montarResumoHistorico({ ...BASE, ultimaAtividade: null });
    const textoConversa = comConversa.blocos
      .flatMap((b) => b.linhas.map((l) => l.texto))
      .join("\n");
    expect(textoConversa).toContain("WhatsApp");
    expect(textoConversa).not.toContain("whatsapp");
  });

  it("sem dados, cada bloco diz 'sem informação suficiente' e não inventa registro", () => {
    const r = montarResumoHistorico({
      ...BASE,
      pedidos: [],
      ultimaAtividade: null,
      ultimaConversa: null,
      checkpoint: null,
      demandas: [],
      contact: { ...BASE.contact, last_activity_at: null },
    });
    expect(r.blocos).toHaveLength(5);
    for (const bloco of r.blocos) {
      expect(bloco.sem_informacao_suficiente).toBe(true);
      expect(bloco.linhas).toHaveLength(1);
      expect(bloco.linhas[0]?.texto).toMatch(/Sem informação suficiente/);
    }
  });

  it("checkpoint sem declaração válida não quebra e vira sem informação", () => {
    const r = montarResumoHistorico({
      ...BASE,
      checkpoint: { ...BASE.checkpoint!, declaracao: { campo_estranho: true } },
    });
    const promessas = r.blocos.find((b) => b.id === "promessas_em_aberto");
    expect(promessas?.sem_informacao_suficiente).toBe(true);
    expect(promessas?.linhas[0]?.texto).toMatch(/Sem informação suficiente/);
  });

  it("resumoEmTexto traz data/hora + confira e não expõe referências internas", () => {
    const texto = resumoEmTexto(montarResumoHistorico(BASE));
    expect(texto).toContain("O que comprou:");
    expect(texto).toContain("Montado em 18/12/2026 09:00 — confira. Nada foi salvo.");
    expect(texto).not.toContain("[lead_checkpoints:");
    expect(texto).not.toContain("[commercial_orders:");
    expect(texto).not.toContain("lib/ai");
    expect(texto).not.toContain("lead_checkpoints");
    expect(texto).toContain("Faturado");
    expect(texto).not.toContain("whatsapp");
  });
});
