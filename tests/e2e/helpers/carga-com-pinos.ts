import { expect, type Page } from "@playwright/test";

import { semearPedido, semearProduto } from "./pedidos";

/**
 * Carga com pinos REAIS para o teste do clique.
 *
 * O pedido nasce só com endereço; o pino é criado pelo endpoint manual — o
 * mesmo caminho de quem conhece a porta. Assim o teste não depende de
 * geocodificador externo e mede o mapa de verdade.
 */
export interface ParadaComPino {
  chave: string;
  cliente: string;
  comCoordenada: boolean;
  latitude: number | null;
  longitude: number | null;
}

export async function criarCargaComPinos(
  page: Page,
  quantidadeComCoordenada: number,
  quantidadeSemCoordenada: number,
): Promise<{ id: string; paradas: ParadaComPino[] }> {
  const carimbo = Date.now();
  const produtoId = await semearProduto(page, `Produto CLQ ${carimbo}`);
  const total = quantidadeComCoordenada + quantidadeSemCoordenada;
  const nomes = Array.from(
    { length: total },
    (_, i) => `Cliente CLQ ${carimbo} ${String(i + 1).padStart(2, "0")}`,
  );

  const pedidos: { id: string }[] = [];
  const lote = 6;
  for (let inicio = 0; inicio < total; inicio += lote) {
    const fatia = Array.from({ length: Math.min(lote, total - inicio) }, (_, k) => inicio + k);
    const criados = await Promise.all(
      fatia.map((i) =>
        semearPedido(page, nomes[i]!, {
          produtoId,
          enderecoEntrega: `Rua Clique ${i + 1}, ${100 + i} — Centro, Mafra/SC`,
        }),
      ),
    );
    pedidos.push(...criados);
  }

  const criar = await page.request.post("/api/v1/shipments", {
    data: { order_ids: pedidos.map((p) => p.id) },
  });
  expect(criar.status(), "não deu para criar a carga").toBe(201);
  const id = ((await criar.json()) as { data: { id: string } }).data.id;

  const ler = async (): Promise<ParadaComPino[]> => {
    const resposta = await page.request.get(`/api/v1/shipments/${id}/rota`);
    expect(resposta.status(), "não deu para ler a rota").toBe(200);
    const corpo = (await resposta.json()) as {
      data: { paradas: { chave: string; cliente: string; destination_id: string | null }[] };
    };
    return corpo.data.paradas.map((p) => ({
      chave: p.chave,
      cliente: p.cliente,
      destination_id: p.destination_id,
      comCoordenada: false,
      latitude: null,
      longitude: null,
    })) as unknown as ParadaComPino[];
  };

  const antes = await ler();
  const alvos = antes.slice(0, quantidadeComCoordenada);
  for (let i = 0; i < alvos.length; i += 1) {
    const alvo = alvos[i]! as ParadaComPino & { destination_id: string | null };
    expect(alvo.destination_id, `parada ${i} sem destination_id`).toBeTruthy();
    // Espalha em quarteirões diferentes: dois pinos no mesmo ponto escondem
    // um do outro e o teste de centro mediria o pino errado.
    const latitude = -26.3 + (i % 5) * 0.004;
    const longitude = -50.3 + Math.floor(i / 5) * 0.004;
    const marcou = await page.request.post(`/api/v1/shipments/${id}/rota/manual`, {
      data: { destination_id: alvo.destination_id, latitude, longitude, referencia: `QA ${i}` },
    });
    expect(marcou.status(), `pino manual da parada ${i} falhou`).toBe(200);
  }

  const resposta = await page.request.get(`/api/v1/shipments/${id}/rota`);
  const corpo = (await resposta.json()) as {
    data: {
      paradas: {
        chave: string;
        cliente: string;
        latitude: number | null;
        longitude: number | null;
      }[];
    };
  };
  return {
    id,
    paradas: corpo.data.paradas.map((p) => ({
      chave: p.chave,
      cliente: p.cliente,
      comCoordenada: p.latitude != null && p.longitude != null,
      latitude: p.latitude,
      longitude: p.longitude,
    })),
  };
}
