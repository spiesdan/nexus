/**
 * O CORTE DA IMPORTAÇÃO É O MAIOR `numero_mercos`, NUNCA O MAIOR `numero`.
 *
 * `numero` é o número que o operador vê. Desde a 0344/0350, quando o número do
 * pedido do Mercos colide com um número local, o Nexus guarda o número do ERP
 * em `numero_mercos` e dá ao pedido um número local na série 70000/900000.
 * Medido em produção em 08/12/2026: seis pedidos com `numero` 70001..70006 e
 * `numero_mercos` 19669..19722; o worker ordenava por `numero`, achava 70006 e
 * mandava o coletor parar na primeira página (maior 19903 <= 70006) — zero
 * importações desde 24/11.
 *
 * A janela `de` sai do `created_at` da MESMA linha do maior `numero_mercos`,
 * para o coletor varrer o intervalo inteiro que ficou para trás.
 */
export async function corteDaImportacao(admin, org) {
  const { data, error } = await admin
    .from("commercial_orders")
    .select("numero_mercos, created_at")
    .eq("organization_id", org)
    .eq("origem", "mercos")
    .not("numero_mercos", "is", null)
    .order("numero_mercos", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return {
    maiorNumeroMercos: Number.isInteger(data?.numero_mercos) ? data.numero_mercos : 0,
    criadoEm: data?.created_at ?? null,
  };
}

/** Números do Mercos acima do corte — o que a coleta deve trazer. */
export function numerosAcimaDoCorte(numeros, corte) {
  return numeros.filter((n) => Number(n) > corte);
}

/**
 * O CORTE EFETIVO DA COLETA — o que o coletor recebe em `--a-partir-de`.
 *
 * Sem pedido aberto na janela de revisão, `revisarDe` é null e o corte é o
 * maior `numero_mercos`. Com aberto, recua até ele. O defeito de 24/11 ficou
 * escondido enquanto havia aberto (o `revisarDe - 1` baixava o corte) e só
 * apareceu quando o último aberto fechou — daí 03/12 e 04/12 ainda importarem
 * e 05/12 zerar de vez.
 */
export function corteDaColeta(input) {
  const { maiorNumeroMercos, revisarDe } = input;
  return Math.max(
    0,
    Math.min(maiorNumeroMercos, revisarDe != null ? revisarDe - 1 : maiorNumeroMercos),
  );
}

/**
 * O ALVO DA REVISÃO MANUAL — a tela mostra `numero`, o coletor fala Mercos.
 *
 * Quem clica "revisar" vê o número local (70001..70006 nos pedidos de
 * colisão). Usar esse número direto no `--numeros` nunca casa o 19722 do
 * Mercos e o botão fica inerte justamente nesses seis. Aqui cada alvo é
 * resolvido pela linha do pedido: aceita o número visível E o `numero_mercos`.
 * Alvo sem linha (pedido ainda não importado) passa como veio, para a
 * recuperação por número.
 */
export async function resolverAlvosDeRevisao(admin, org, alvos) {
  const visiveis = [
    ...new Set(
      (Array.isArray(alvos) ? alvos : [])
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  ];
  if (visiveis.length === 0) {
    return { alvoMercos: new Set(), revisarDe: null, criadoEm: null };
  }

  const { data, error } = await admin
    .from("commercial_orders")
    .select("numero, numero_mercos, created_at")
    .eq("organization_id", org)
    .or(
      `numero.in.(${visiveis.join(",")}),numero_mercos.in.(${visiveis.join(",")})`,
    )
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const alvoMercos = new Set();
  const achados = new Set();
  const linhas = Array.isArray(data) ? data : [];
  for (const linha of linhas) {
    if (Number.isInteger(linha.numero)) achados.add(linha.numero);
    if (Number.isInteger(linha.numero_mercos)) {
      alvoMercos.add(linha.numero_mercos);
      achados.add(linha.numero_mercos);
    }
  }
  for (const n of visiveis) if (!achados.has(n)) alvoMercos.add(n);

  return {
    alvoMercos,
    revisarDe: alvoMercos.size > 0 ? Math.min(...alvoMercos) : null,
    criadoEm: linhas[0]?.created_at ?? null,
  };
}
