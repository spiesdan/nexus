/**
 * O PIN DE LOCALIZAÇÃO DO CLIENTE.
 *
 * O WhatsApp manda o pino como `locationMessage`; o CRM devolvia "text" para
 * ele, o corpo vinha vazio e a guarda de mensagem vazia descartava o evento
 * antes do INSERT — o pedido ficava sem o ponto de entrega.
 *
 * Este teste guarda as três propriedades que fazem a captura ser útil e segura:
 *
 * 1. o pin é reconhecido (tipo `location`, não `text`);
 * 2. a coordenada fica no metadata e NÃO aparece no texto da conversa — o body
 *    vai para a tela e para o prompt da IA;
 * 3. pin ausente/inválido não vira exceção nem coordenada inventada.
 *
 * Fixture: `tests/fixtures/webhooks/waha-localizacao-noweb.json` — payload no
 * formato NOWEB/Baileys (locationMessage com degreesLatitude/Longitude), com
 * número e endereço anonimizados. Não é uma captura de produção: a instalação
 * deste ambiente não tem `webhook_events_log` acessível para exportar uma.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

// ingest.ts importa @/lib/audit (→ supabase/server → validação de env);
// `resolveMessageType` é puro — o mock corta a cadeia.
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { resolveMessageType } from "@/lib/waha/ingest";
import type { WahaEnvelope } from "@/lib/waha/envelope";
import {
  extrairLocalizacao,
  localizacaoDoMetadata,
  rotuloDaLocalizacao,
} from "@/lib/waha/localizacao";

const fixture = JSON.parse(
  readFileSync(join(process.cwd(), "tests/fixtures/webhooks/waha-localizacao-noweb.json"), "utf8"),
) as WahaEnvelope;

const payload = fixture.payload!;

describe("captura do pin", () => {
  it("lê lat/lng/nome/endereço do locationMessage do NOWEB", () => {
    const l = extrairLocalizacao(payload);
    expect(l).not.toBeNull();
    expect(l!.latitude).toBeCloseTo(-26.3037587, 6);
    expect(l!.longitude).toBeCloseTo(-48.8489568, 6);
    expect(l!.nome).toBe("Casa");
    expect(l!.endereco).toContain("Joinville");
  });

  it("o pin deixa de ser classificado como texto", () => {
    // Regressão original: sem `locationMessage` no mapa, isto devolvia "text",
    // o body ficava nulo e o evento era descartado como "vazio".
    expect(resolveMessageType(payload)).toBe("location");
  });

  it("aceita o formato legado location.latitude/longitude", () => {
    const legado = {
      ...payload,
      _data: { message: { location: { latitude: -26.3, longitude: -48.8 } } },
    };
    expect(extrairLocalizacao(legado)?.latitude).toBeCloseTo(-26.3, 6);
  });

  it("coordenada ausente ou fora de faixa vira null, não erro", () => {
    const semCoord = { ...payload, _data: { message: { locationMessage: { name: "x" } } } };
    expect(extrairLocalizacao(semCoord)).toBeNull();

    const fora = {
      ...payload,
      _data: { message: { locationMessage: { degreesLatitude: 91, degreesLongitude: 0 } } },
    };
    expect(extrairLocalizacao(fora)).toBeNull();

    expect(extrairLocalizacao({ body: "oi" })).toBeNull();
  });
});

describe("o texto da conversa não carrega a coordenada", () => {
  it("o rótulo leva nome/endereço e nenhum número de latitude/longitude", () => {
    const l = extrairLocalizacao(payload)!;
    const rotulo = rotuloDaLocalizacao(l);
    expect(rotulo).toContain("Casa");
    expect(rotulo).toContain("Joinville");
    expect(rotulo).not.toContain("26.3037");
    expect(rotulo).not.toContain("-48.8489");
    expect(rotulo).not.toMatch(/-?\d+\.\d{4,}/);
  });

  it("sem nome/endereço o rótulo continua legível", () => {
    expect(rotuloDaLocalizacao({ latitude: 0, longitude: 0, nome: null, endereco: null })).toBe(
      "📍 Localização compartilhada",
    );
  });
});

describe("leitura de volta do metadata da mensagem", () => {
  it("devolve o pin gravado", () => {
    const l = extrairLocalizacao(payload)!;
    expect(localizacaoDoMetadata({ raw_type: undefined, localizacao: l })).toEqual(l);
  });

  it("metadata sem a chave ou com lixo devolve null", () => {
    expect(localizacaoDoMetadata({ raw_type: "chat" })).toBeNull();
    expect(localizacaoDoMetadata(null)).toBeNull();
    expect(localizacaoDoMetadata({ localizacao: { latitude: "x" } })).toBeNull();
  });
});
