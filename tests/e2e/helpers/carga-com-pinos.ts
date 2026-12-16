import { expect, type Page } from "@playwright/test";

import { semearPedido, semearProdutoComoServico } from "./pedidos";

/**
 * Carga com pinos REAIS para o teste do clique.
 *
 * O pino das paradas COM coordenada é criado pelo endpoint manual — o mesmo
 * caminho de quem conhece a porta. As paradas SEM coordenada nascem sem
 * endereço de entrega (e sem contato), então não há o que o geocodificador ou
 * o CNEFE localizar; o helper confirma na API, antes do teste clicar, que
 * `latitude/longitude` vieram nulas.
 *
 * Antes o “sem pino” era um endereço de Mafra: desde o CNEFE ele passou a
 * ganhar pino sozinho, e no critical da main as três paradas chegavam com
 * coordenada. Se isso voltar a acontecer, o helper falha com o nome da parada
 * e o valor do pino — nunca esconde o defeito com skip.
 */
export interface ParadaComPino {
  chave: string;
  cliente: string;
  comCoordenada: boolean;
  latitude: number | null;
  longitude: number | null;
}

interface ParadaDaApi {
  chave: string;
  cliente: string;
  destination_id: string | null;
  latitude: number | null;
  longitude: number | null;
}

export async function criarCargaComPinos(
  page: Page,
  quantidadeComCoordenada: number,
  quantidadeSemCoordenada: number,
): Promise<{ id: string; paradas: ParadaComPino[] }> {
  const carimbo = Date.now();
  const produtoId = await semearProdutoComoServico(`Produto CLQ ${carimbo}`);
  const total = quantidadeComCoordenada + quantidadeSemCoordenada;
  const nomes = Array.from(
    { length: total },
    (_, i) => `Cliente CLQ ${carimbo} ${String(i + 1).padStart(2, "0")}`,
  );
  const nomesCom = nomes.slice(0, quantidadeComCoordenada);
  const nomesSem = nomes.slice(quantidadeComCoordenada);

  const pedidos: { id: string }[] = [];
  const lote = 6;
  for (let inicio = 0; inicio < total; inicio += lote) {
    const fatia = Array.from({ length: Math.min(lote, total - inicio) }, (_, k) => inicio + k);
    const criados = await Promise.all(
      fatia.map((i) =>
        semearPedido(page, nomes[i]!, {
          produtoId,
          // Endereço completo (a carga exige) mas que não existe em
          // geocodificador/CNEFE: a parada fica sem pino de forma determinística.
          enderecoEntrega:
            i < quantidadeComCoordenada
              ? `Rua Clique ${i + 1}, ${100 + i} — Centro, Mafra/SC`
              : `Rua Sem Coordenada ${i + 1}, ${90000 + i} — Bairro Fantasma, Cidade Inexistente/SC, 00000-000`,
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

  const ler = async (): Promise<ParadaDaApi[]> => {
    const resposta = await page.request.get(`/api/v1/shipments/${id}/rota`);
    expect(resposta.status(), "não deu para ler a rota").toBe(200);
    const corpo = (await resposta.json()) as {
      data: {
        paradas: {
          chave: string;
          cliente: string;
          destination_id: string | null;
          latitude: number | null;
          longitude: number | null;
        }[];
      };
    };
    return corpo.data.paradas;
  };

  const antes = await ler();
  expect(antes, "a carga precisa ter uma parada por pedido").toHaveLength(total);

  for (let i = 0; i < nomesCom.length; i += 1) {
    const alvo = antes.find((p) => p.cliente.includes(nomesCom[i]!));
    expect(alvo, `parada ${nomesCom[i]} não voltou da API`).toBeTruthy();
    expect(alvo!.destination_id, `parada ${nomesCom[i]} sem destination_id`).toBeTruthy();
    // Espalha em quarteirões diferentes: dois pinos no mesmo ponto escondem
    // um do outro e o teste de centro mediria o pino errado.
    const latitude = -26.3 + (i % 5) * 0.004;
    const longitude = -50.3 + Math.floor(i / 5) * 0.004;
    const marcou = await page.request.post(`/api/v1/shipments/${id}/rota/manual`, {
      data: { destination_id: alvo!.destination_id, latitude, longitude, referencia: `QA ${i}` },
    });
    expect(marcou.status(), `pino manual da parada ${i} falhou`).toBe(200);
  }

  const depois = await ler();
  for (const nome of nomesSem) {
    const parada = depois.find((p) => p.cliente.includes(nome));
    expect(parada, `parada sem coordenada ${nome} não voltou da API`).toBeTruthy();
    if (parada!.latitude != null || parada!.longitude != null) {
      throw new Error(
        `A parada sem coordenada "${nome}" veio com pino (${parada!.latitude}, ${parada!.longitude}); ` +
          "o fixture sem endereço deixou de ser determinístico — não pule o caso.",
      );
    }
  }

  return {
    id,
    paradas: depois.map((p) => ({
      chave: p.chave,
      cliente: p.cliente,
      comCoordenada: p.latitude != null && p.longitude != null,
      latitude: p.latitude,
      longitude: p.longitude,
    })),
  };
}
