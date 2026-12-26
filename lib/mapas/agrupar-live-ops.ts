/**
 * AGRUPAMENTO DA LIVE OPS — proximidade real em PIXELS, não só graus.
 *
 * Pinos de cargas diferentes podem cair a poucos pixels no viewport (e dois
 * alvos de 44 px a menos de 68 px de centro falham o alvo de toque do WCAG
 * 2.2). Com `projetar` (map.project), agrupamos qualquer pino que esteja a
 * menos de `limiarPx` do centróide de um grupo; os grupos viram a pílula
 * neutra da legenda. Sem `projetar` (testes puros/Google), cai na regra de
 * graus de `agruparParadas`, que já protege "próxima" e o pino selecionado.
 *
 * Seleção de carga: o mapa enquadra a rota da carga selecionada (zoom alto),
 * então as paradas dela ficam soltas e destacadas; no zoom de visão geral
 * elas podem agrupar como qualquer outra — o trajeto selecionado continua
 * forte na camada de rota.
 */
import type { ParadaNoMapa } from "@/lib/mapas/renderizador-tipos";
import { agruparParadas, PINOS, type EstadoDoPino, type GrupoDePinos } from "@/lib/rotas/pinos";

export interface ParadaAgrupada extends ParadaNoMapa {
  chave: string;
}

export const LIMIAR_DE_COLISAO_PX = 84;

export function agruparPinosLiveOps(
  paradas: readonly ParadaNoMapa[],
  zoom: number,
  ocultos: ReadonlySet<EstadoDoPino>,
  cargaSelecionadaId: string | null,
  projetar?: (parada: ParadaNoMapa) => { x: number; y: number },
  limiarPx: number = LIMIAR_DE_COLISAO_PX,
): { soltas: ParadaAgrupada[]; grupos: GrupoDePinos[] } {
  const todas: ParadaAgrupada[] = paradas.map((p) => ({ ...p, chave: p.id }));
  const visiveis = todas.filter((p) => !ocultos.has(p.estado));

  if (!projetar) {
    const daSelecionada =
      cargaSelecionadaId === null
        ? []
        : visiveis.filter((p) => p.cargaId === cargaSelecionadaId);
    const restantes = visiveis.filter(
      (p) => cargaSelecionadaId === null || p.cargaId !== cargaSelecionadaId,
    );
    const { soltas, grupos } = agruparParadas(restantes, zoom, ocultos, null);
    return { soltas: [...soltas, ...daSelecionada], grupos };
  }

  interface Acumulador {
    itens: ParadaAgrupada[];
    x: number;
    y: number;
  }
  const acumuladores: Acumulador[] = [];
  for (const p of visiveis) {
    const ponto = projetar(p);
    if (!Number.isFinite(ponto.x) || !Number.isFinite(ponto.y)) continue;
    let achou: Acumulador | null = null;
    for (const a of acumuladores) {
      // Distância a QUALQUER membro do grupo (não só ao centróide): garante
      // que dois grupos distintos nunca fiquem a menos de `limiarPx`.
      const perto = a.itens.some((outro) => {
        const q = projetar(outro);
        return Math.hypot(ponto.x - q.x, ponto.y - q.y) < limiarPx;
      });
      if (perto) {
        achou = a;
        break;
      }
    }
    if (achou) {
      achou.itens.push(p);
      achou.x += ponto.x;
      achou.y += ponto.y;
    } else {
      acumuladores.push({ itens: [p], x: ponto.x, y: ponto.y });
    }
  }

  const soltas: ParadaAgrupada[] = [];
  const grupos: GrupoDePinos[] = [];
  for (const a of acumuladores) {
    if (a.itens.length === 1) {
      soltas.push(a.itens[0]!);
      continue;
    }
    const lat = a.itens.reduce((s, p) => s + p.lat, 0) / a.itens.length;
    const lng = a.itens.reduce((s, p) => s + p.lng, 0) / a.itens.length;
    const piorEstado = a.itens.reduce<EstadoDoPino>(
      (pior, p) => (PINOS[p.estado].prioridade > PINOS[pior].prioridade ? p.estado : pior),
      a.itens[0]!.estado,
    );
    grupos.push({
      chave: a.itens.map((p) => p.id).sort().join("|"),
      lat,
      lng,
      quantidade: a.itens.length,
      piorEstado,
    });
  }
  return { soltas, grupos };
}
