/**
 * A BUSCA DO PEDIDO — um termo, três chaves.
 *
 * A tela de Pedidos, a paleta ⌘K e o agente mandam o mesmo `busca` para
 * `GET /api/v1/commercial-orders`, e a rota filtrava só por
 * `cliente_nome`/`cliente_documento`. Digitar o número do pedido — que é o que
 * a pessoa tem na mão (o telefone, o romaneio, o boleto) — devolvia lista
 * vazia sem erro nenhum, como se o pedido não existisse.
 *
 * O número entra nas duas formas que a tela usa: `19405`, que é o que se digita
 * ouvindo no telefone, e `PED-19405`, que é `numeroDoPedido()` e o que aparece
 * na lista. Procurar só um dos dois faz a busca "não funcionar" em metade das
 * vezes — o mesmo raciocínio que `lib/expedicao/buscar-embarcavel.ts` já aplica
 * na fila de embarque.
 *
 * ─── Por que a higienização existe ──────────────────────────────────────────
 *
 * O valor entra dentro de `or=(...)` do PostgREST, onde `,` e `()` separam
 * filtros, `"` abre valor citado e `\` escapa o próximo caractere. Um cliente
 * chamado "SILVA, MARIA" quebrava a expressão. E `%`, `*` e `_` são curingas do
 * `ilike`: sem tirá-los, "50%" procurava qualquer coisa começando com 50 em vez
 * do texto digitado.
 *
 * A régua é a de `lib/api/busca.ts` — a mesma que a fila da expedição usa.
 * O termo vira palavras literais; cada palavra é uma condição `or=` própria e
 * o PostgREST junta as repetidas com E. Por isso "cabo, 3m" procura `cabo` E
 * `3m` em vez de procurar a frase inteira (que não acharia nada).
 */
import { termosDeBusca } from "@/lib/api/busca";

export interface BuscaDePedido {
  /** As palavras literais, sem os caracteres que são sintaxe do `or=`/`ilike`. */
  termos: string[];
  /** O texto plano (as palavras em sequência), para quem só precisa de um `ilike`. */
  texto: string;
  /** O número do pedido quando o termo é `19405`, `PED-19405` ou `#19405`. */
  numero: number | null;
}

/** `integer` do Postgres — acima disso não é número de pedido desta loja. */
const MAIOR_NUMERO = 2_147_483_647;

export function lerBuscaDePedido(termo: string): BuscaDePedido {
  const termos = termosDeBusca(termo);

  // `PED-19405` é como a tela mostra; `#19405` é como se anota no papel.
  const semPrefixo = termo
    .trim()
    .replace(/^ped\s*[-#]?\s*/i, "")
    .replace(/^#\s*/, "");
  const digitos = /^\d{1,10}$/.test(semPrefixo) ? Number(semPrefixo) : null;
  const numero = digitos !== null && digitos > 0 && digitos <= MAIOR_NUMERO ? digitos : null;

  return { termos, texto: termos.join(" "), numero };
}

/**
 * As condições `or=` do PostgREST, uma por palavra. Lista vazia quando não há
 * nada a filtrar — `or=` vazio derruba a consulta inteira.
 *
 * O número entra no grupo da última palavra: em `PED 19405`, a busca exige
 * `PED` e aceita, para o resto, nome, documento ou o próprio número. Quando o
 * termo é só o número (`19405`), é o único grupo e o comportamento é o mesmo de
 * antes: nome, documento, `numero` ou `numero_mercos`.
 */
export function filtrosOrDeBuscaDePedido(termo: string): string[] {
  const { termos, numero } = lerBuscaDePedido(termo);
  const grupos = termos.map((t) => [
    `cliente_nome.ilike.%${t}%`,
    `cliente_documento.ilike.%${t}%`,
  ]);

  if (numero !== null) {
    // DOIS NÚMEROS, UM TERMO. O pedido tem o número interno (`numero`) e o do
    // Mercos (`numero_mercos`). O operador tem na mão ora um, ora outro — o
    // romaneio mostra o interno, o ERP mostra o do Mercos, e o cliente no
    // telefone cita o que estiver no papel dele. Procurar só o interno faz a
    // busca "não achar" metade das vezes, que é o mesmo defeito que este
    // módulo nasceu para consertar.
    //
    // `numero_mercos` é anulável: nos pedidos que não vêm do ERP ele é nulo, e
    // a comparação simplesmente não casa — não quebra nem filtra a mais.
    const numeros = [`numero.eq.${numero}`, `numero_mercos.eq.${numero}`];
    const ultimo = grupos.at(-1);
    if (ultimo) ultimo.push(...numeros);
    else grupos.push(numeros);
  }

  return grupos.map((g) => g.join(","));
}
