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
    .select("origem, numero, numero_mercos, created_at")
    .eq("organization_id", org)
    .or(
      `numero.in.(${visiveis.join(",")}),numero_mercos.in.(${visiveis.join(",")})`,
    )
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const alvoMercos = new Set();
  const doMercos = new Set();
  const locais = new Set();
  const linhas = Array.isArray(data) ? data : [];
  const linhasDoMercos = [];

  for (const linha of linhas) {
    const casam = visiveis.filter(
      (n) => linha.numero === n || linha.numero_mercos === n,
    );
    if (casam.length === 0) continue;
    if (linha.origem !== "mercos") {
      // Alvo que só casa pedido LOCAL: não é número do Mercos. Não pode
      // derrubar a run para a janela normal em silêncio — vira `ignorados`.
      for (const n of casam) locais.add(n);
      continue;
    }
    // Pedido do Mercos: o coletor fala o numero_mercos; legado sem a coluna
    // ainda usa o numero (que É o número do Mercos).
    const identidade = Number.isInteger(linha.numero_mercos) ? linha.numero_mercos : linha.numero;
    if (Number.isInteger(identidade)) alvoMercos.add(identidade);
    for (const n of casam) doMercos.add(n);
    linhasDoMercos.push(linha);
  }

  const ignorados = [];
  for (const n of visiveis) {
    if (doMercos.has(n)) continue;
    if (locais.has(n)) {
      ignorados.push(n);
      continue;
    }
    // Sem linha nenhuma: pedido ainda não importado, recuperação por número.
    alvoMercos.add(n);
  }

  return {
    alvoMercos,
    revisarDe: alvoMercos.size > 0 ? Math.min(...alvoMercos) : null,
    criadoEm: linhasDoMercos[0]?.created_at ?? null,
    ignorados,
  };
}

/**
 * A RUN CAIU PARA A COLETA NORMAL?
 *
 * Quando TODOS os alvos manuais só casam pedido local (nenhum é do Mercos),
 * `alvoMercos` fica vazio e a coleta segue o corte normal sem `--numeros`.
 * Isso não pode ser silencioso: o summary registra a queda e a tela diz que
 * não há pedido do Mercos com aquele número.
 */
export function revisaoCaiuParaColetaNormal(input) {
  const { alvosVisiveis, alvoMercos, ignorados } = input;
  if (!Array.isArray(alvosVisiveis) || alvosVisiveis.length === 0) return false;
  if (alvoMercos && alvoMercos.size > 0) return false;
  return Array.isArray(ignorados) && ignorados.length > 0;
}
