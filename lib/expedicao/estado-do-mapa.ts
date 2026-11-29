/**
 * O QUE O MAPA DIZ QUANDO NÃO TEM O QUE DESENHAR.
 *
 * Medido em 29/11/2026 na aba de rota: com 3 paradas na lista e 0
 * coordenadas, o mapa mostrava "Nenhuma parada no mapa". A frase é verdadeira
 * e ainda assim mente — parece que a carga está vazia ou que os dados se
 * perderam. Em operação, quem vê isso recarrega a página.
 *
 * A distinção que a tela precisa fazer é entre **sem parada** (a carga não tem
 * nada) e **sem coordenada** (as paradas existem, só não estão no mapa). A
 * segunda é falta de geocodificação, não falta de trabalho: a lista e a ordem
 * continuam valendo.
 *
 * Função pura de propósito: a cópia é congelada por teste, e o componente
 * (`_mapa-rota.tsx`) só escolhe onde pintar. Sem React, sem DOM.
 */
export interface TextoDoMapaVazio {
  titulo: string;
  corpo: string;
}

export function estadoDoMapaVazio({
  total,
  semCoordenada,
}: {
  /** Paradas da rota (o que está na lista). */
  total: number;
  /** Quantas dessas não têm latitude/longitude. */
  semCoordenada: number;
}): TextoDoMapaVazio | null {
  if (total <= 0) {
    return {
      titulo: "Esta carga ainda não tem parada",
      corpo: "Inclua pedidos para desenhar a rota.",
    };
  }
  // Alguma parada está no mapa: o vazio não se aplica.
  if (semCoordenada < total) return null;

  if (total === 1) {
    return {
      titulo: "0 de 1 no mapa",
      corpo:
        "1 parada sem coordenada. A lista e a ordem continuam valendo — geocodifique o endereço ou marque a posição no mapa.",
    };
  }
  return {
    titulo: `0 de ${total} no mapa`,
    corpo: `${total} paradas sem coordenada. A lista e a ordem continuam valendo — geocodifique os endereços ou marque a posição no mapa.`,
  };
}
