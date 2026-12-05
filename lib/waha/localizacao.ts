/**
 * O PIN DE LOCALIZAÇÃO DO WHATSAPP — captura e leitura.
 *
 * O cliente manda o "pino" do WhatsApp (o local exato de entrega) e o CRM
 * descartava: `NOWEB_MESSAGE_KEY_TYPE` não tinha `locationMessage`, então o
 * `type` caía em "text", `body` vinha vazio e a guarda de mensagem vazia
 * jogava o evento fora antes do INSERT. O pedido nascia sem o ponto.
 *
 * Este módulo é a parte pura: lê `_data.message.locationMessage`, valida as
 * coordenadas e produz um rótulo legível. Quem grava é o `ingest.ts`.
 *
 * ── Regras que valem aqui ──────────────────────────────────────────────────
 *
 * 1. **Coordenada não vira texto de conversa.** O rótulo que entra em
 *    `messages.body` (e portanto no histórico que a IA lê e no prompt que vai
 *    para o provedor) leva nome/endereço, NUNCA latitude/longitude. A
 *    coordenada fica só em `metadata.localizacao`, para quem precisa desenhar
 *    o mapa — e nunca é logada.
 * 2. **Nada de mover o contato.** O pin é dado da MENSAGEM; o cadastro do
 *    cliente não é atualizado por causa dele. Quem decide mudar endereço é o
 *    operador.
 * 3. **Fora de faixa é ausência, não erro.** `degreesLatitude`/`Longitude`
 *    ausentes, não numéricos ou fora de [-90,90]/[-180,180] devolvem `null`:
 *    a mensagem ainda entra (o raw fica no metadata), só não há pin utilizável.
 */
import type { WahaPayload } from "@/lib/waha/envelope";

export interface LocalizacaoCompartilhada {
  latitude: number;
  longitude: number;
  /** Nome do lugar, quando o WhatsApp manda (ex.: "Casa"). */
  nome: string | null;
  /** Endereço textual do pin, quando o WhatsApp manda. */
  endereco: string | null;
}

function texto(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t === "" ? null : t;
}

function coordenada(v: unknown, limite: number): number | null {
  if (typeof v !== "number" && typeof v !== "string") return null;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || Math.abs(n) > limite) return null;
  return n;
}

function objeto(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/**
 * Extrai o pin do payload NOWEB. Devolve `null` para qualquer outro tipo de
 * mensagem e para coordenada inválida.
 *
 * O NOWEB (Baileys) manda `locationMessage.degreesLatitude/degreesLongitude`;
 * o formato antigo do WAHA usava `location.latitude/longitude`. Ler os dois
 * custa uma linha e evita perder o pin no dia em que o engine mudar — o custo
 * de errar aqui é o pedido sair sem ponto de entrega.
 */
export function extrairLocalizacao(p: WahaPayload): LocalizacaoCompartilhada | null {
  const msg = objeto(p._data?.message);
  if (!msg) return null;

  const agora = objeto(msg.locationMessage);
  if (agora) {
    const latitude = coordenada(agora.degreesLatitude, 90);
    const longitude = coordenada(agora.degreesLongitude, 180);
    if (latitude === null || longitude === null) return null;
    return {
      latitude,
      longitude,
      nome: texto(agora.name),
      endereco: texto(agora.address),
    };
  }

  const legado = objeto(msg.location);
  if (legado) {
    const latitude = coordenada(legado.latitude, 90);
    const longitude = coordenada(legado.longitude, 180);
    if (latitude === null || longitude === null) return null;
    return {
      latitude,
      longitude,
      nome: texto(legado.name),
      endereco: texto(legado.address),
    };
  }

  return null;
}

/**
 * Rótulo que entra em `messages.body`. É o que o atendente vê na conversa e o
 * que a IA lê no histórico — por isso NÃO leva coordenada: histórico de
 * conversa vai para o provedor de IA e para a tela, e geo exata não é
 * informação de atendimento.
 */
export function rotuloDaLocalizacao(l: LocalizacaoCompartilhada): string {
  const partes = [l.nome, l.endereco].filter((x): x is string => Boolean(x));
  return partes.length > 0
    ? `📍 Localização compartilhada: ${partes.join(" — ")}`
    : "📍 Localização compartilhada";
}

/**
 * Lê o pin de volta de `messages.metadata` (jsonb). Tolerante de propósito:
 * metadata antiga não tem a chave e payload de terceiro pode ter qualquer
 * coisa — o contrato é "devolve o que der para usar ou null".
 */
export function localizacaoDoMetadata(metadata: unknown): LocalizacaoCompartilhada | null {
  const m = objeto(metadata);
  const l = objeto(m?.localizacao);
  if (!l) return null;
  const latitude = coordenada(l.latitude, 90);
  const longitude = coordenada(l.longitude, 180);
  if (latitude === null || longitude === null) return null;
  return {
    latitude,
    longitude,
    nome: texto(l.nome),
    endereco: texto(l.endereco),
  };
}
