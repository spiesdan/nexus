/**
 * O PATCH DA REGEOCODIFICAÇÃO — e a regra que o P1-22 conserta.
 *
 * Quando o provedor falha (`estado: 'erro'`, e o mesmo vale para
 * `nao_encontrado`/`ambiguo`), NÃO devolvemos `latitude: null` /
 * `longitude: null`: isso apagava um pino válido que já estava no mapa e
 * transformava falha de rede em perda de dado. O aviso é gravado
 * (`geo_status`, `geo_em`, `geo_fonte`), a coordenada anterior fica intacta.
 *
 * A rota usa o mesmo objeto para `shipment_destinations` e `contacts` (carga
 * legada); a coluna existe nos dois.
 */
import type { geocodificarComFallback } from "./geocodificacao";

type ResultadoGeocodificacao = Awaited<ReturnType<typeof geocodificarComFallback>>;

export interface PatchGeocodificacao {
  geo_status: string;
  geo_em: string;
  geo_fonte: string;
  latitude?: number | null;
  longitude?: number | null;
}

export function patchDeGeocodificacao(
  resultado: ResultadoGeocodificacao,
  agoraIso: string,
): PatchGeocodificacao {
  const provedor = resultado.provedor ?? "nominatim";
  if (resultado.estado === "ok") {
    const exato = resultado.precisao === "numero";
    return {
      latitude: resultado.latitude,
      longitude: resultado.longitude,
      // `ok` fica reservado ao que é a porta (imóvel exato). Rua, bairro,
      // cidade, centroide IBGE e CEP são pinos aproximados e não podem fingir
      // exatidão: o estado explícito é `aproximado` e a fonte diz de onde veio.
      geo_status: exato ? "ok" : "aproximado",
      geo_em: agoraIso,
      geo_fonte: resultado.fonte ?? `${provedor}:${resultado.precisao ?? "rua"}`,
    };
  }
  // Falha do provedor NÃO é coordenada nova — é só aviso. Sem `latitude`/
  // `longitude` no patch, o UPDATE não toca o pino anterior.
  return {
    geo_status: resultado.estado,
    geo_em: agoraIso,
    geo_fonte: provedor,
  };
}
