import { expect, type Page } from "@playwright/test";

import { semearPedido, semearProduto } from "./pedidos";

/**
 * Carga com pinos REAIS para o teste do clique.
 *
 * O pedido nasce só com endereço; o pino é criado pelo endpoint manual — o
 * mesmo caminho de quem conhece a porta. Assim o teste não depende de
 * geocodificador externo e mede o mapa de verdade.
 *
 * ═══ A PARADA SEM PINO PRECISA DE ENDEREÇO ÚNICO ═══
 *
 * O endpoint manual grava memória em `endereco_entradas`, chaveada pelo
 * endereço normalizado (`rota/manual/route.ts`), e a criação do destino aplica
 * essa memória (`destinos-do-banco.ts`). Com endereços fixos, a spec de 28
 * pinos — que roda antes no critical — pinava `Rua Clique 1..28`; a carga de 3
 * herdava o pino da terceira e `semPino` ficava `undefined` (medido no run
 * 47580306184). Por isso os endereços daqui carregam o carimbo do run, e a
 * parada sem pino usa uma cidade que não existe no geocoder: sem memória e sem
 * consulta que possa devolver coordenada.
 */
export interface ParadaComPino {
  chave: string;
  cliente: string;
  comCoordenada: boolean;
  latitude: number | null;
  longitude: number | null;
  geo_status: string;
  geo_motivo: string | null;
}

/** O suficiente para semear os pinos manuais; não é o retorno público. */
interface ParadaParaPinar {
  chave: string;
  cliente: string;
  destination_id: string | null;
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

  /**
   * A parada sem pino tem rua e cidade preenchidas (o gate da carga exige as
   * duas), mas a cidade sintética com carimbo não existe no OSM. O endereço
   * também é único por run, então nenhuma memória de `endereco_entradas` de
   * uma execução anterior pode dar pino a ela.
   */
  const enderecoDe = (i: number): string =>
    i < quantidadeComCoordenada
      ? `Rua Clique ${carimbo} ${i + 1}, ${100 + i} — Centro, Mafra/SC`
      : `Rua Sem Pino ${carimbo} ${i + 1}, ${900 + i} — Centro, Cidade QA ${carimbo}/SC`;

  const pedidos: { id: string }[] = [];
  const lote = 6;
  for (let inicio = 0; inicio < total; inicio += lote) {
    const fatia = Array.from({ length: Math.min(lote, total - inicio) }, (_, k) => inicio + k);
    const criados = await Promise.all(
      fatia.map((i) =>
        semearPedido(page, nomes[i]!, {
          produtoId,
          enderecoEntrega: enderecoDe(i),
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

  const lerParaPinar = async (): Promise<ParadaParaPinar[]> => {
    const resposta = await page.request.get(`/api/v1/shipments/${id}/rota`);
    expect(resposta.status(), "não deu para ler a rota").toBe(200);
    const corpo = (await resposta.json()) as {
      data: {
        paradas: { chave: string; cliente: string; destination_id: string | null }[];
      };
    };
    return corpo.data.paradas.map((p) => ({
      chave: p.chave,
      cliente: p.cliente,
      destination_id: p.destination_id,
    }));
  };

  const antes = await lerParaPinar();
  expect(antes, "a carga nasceu com menos paradas do que os pedidos").toHaveLength(total);
  const alvos = antes.slice(0, quantidadeComCoordenada);
  for (let i = 0; i < alvos.length; i += 1) {
    const alvo = alvos[i]!;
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
  expect(resposta.status(), "não deu para reler a rota depois dos pinos").toBe(200);
  const corpo = (await resposta.json()) as {
    data: {
      paradas: {
        chave: string;
        cliente: string;
        latitude: number | null;
        longitude: number | null;
        geo_status: string;
        geo_motivo: string | null;
      }[];
    };
  };
  const paradas = corpo.data.paradas.map((p) => ({
    chave: p.chave,
    cliente: p.cliente,
    comCoordenada: p.latitude != null && p.longitude != null,
    latitude: p.latitude,
    longitude: p.longitude,
    geo_status: p.geo_status,
    geo_motivo: p.geo_motivo,
  }));

  // A fixture declara o que o GET /rota devolveu. Se outra spec/estado der pino
  // à parada que deveria ficar sem, o teste falha com o retorno inteiro — não
  // com um `semPino undefined` que esconde a causa.
  expect(
    paradas.filter((p) => p.comCoordenada),
    `GET /rota: esperava ${quantidadeComCoordenada} com pino. ${JSON.stringify(paradas)}`,
  ).toHaveLength(quantidadeComCoordenada);
  expect(
    paradas.filter((p) => !p.comCoordenada),
    `GET /rota: esperava ${quantidadeSemCoordenada} sem pino. ${JSON.stringify(paradas)}`,
  ).toHaveLength(quantidadeSemCoordenada);

  return { id, paradas };
}
