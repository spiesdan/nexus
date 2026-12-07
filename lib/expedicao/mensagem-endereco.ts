/**
 * A FRASE DO GATE DE ENDEREÇO — sujeito + campo + ação.
 *
 * A régua aprovada (`docs/...` / regua-de-erros.md) proíbe "Pedido sem endereço
 * de entrega completo — corrija o campo indicado": ela não diz QUAL pedido nem
 * QUAL campo, e o operador fica sem onde corrigir. O `details` já carrega
 * `{ pedidos: [{ numero, campos_faltando, motivo }] }`; esta função é a versão
 * para leitura humana da mesma informação.
 *
 * O gate só produz dois campos: `logradouro` e `cidade` (este quando cidade e
 * CEP faltam juntos). Não invente "falta CEP" isolado nem "falta número".
 */
import type { PedidoSemEndereco } from "@/lib/rotas/destinos-do-banco";

function numeroDoPedido(numero: number): string {
  return `PED-${String(numero).padStart(6, "0")}`;
}

type Falta = "logradouro" | "cidade" | "ambos";

function faltaDe(campos: readonly string[]): Falta {
  const rua = campos.includes("logradouro");
  const cidade = campos.includes("cidade") || campos.includes("cep");
  if (rua && cidade) return "ambos";
  return rua ? "logradouro" : "cidade";
}

/** "falta o logradouro (rua)" — a forma com artigo, de uma frase só. */
function fraseUnica(falta: Falta): string {
  if (falta === "logradouro") return "falta o logradouro (rua)";
  if (falta === "cidade") return "falta a cidade ou o CEP";
  return "faltam o logradouro (rua) e a cidade ou o CEP";
}

/** "falta logradouro" — a forma curta entre parênteses, para listas. */
function fraseCurta(falta: Falta): string {
  if (falta === "logradouro") return "falta logradouro";
  if (falta === "cidade") return "falta cidade ou CEP";
  return "faltam logradouro e cidade/CEP";
}

/** Um pedido: "PED-019878: falta o logradouro (rua) — complete no cadastro do cliente." */
export function mensagemDePedidoSemEndereco(pedido: PedidoSemEndereco): string {
  return `${numeroDoPedido(pedido.numero)}: ${fraseUnica(
    faltaDe(pedido.campos_faltando),
  )} — complete no cadastro do cliente.`;
}

/**
 * Vários pedidos: nomeia cada um (até 3) e diz que NADA foi incluído — a carga
 * não nasce pela metade. Acima de 3, lista os primeiros e informa o total.
 */
export function mensagemDePedidosSemEndereco(incompletos: readonly PedidoSemEndereco[]): string {
  if (incompletos.length === 0) return "";

  if (incompletos.length === 1) return mensagemDePedidoSemEndereco(incompletos[0]!);

  if (incompletos.length <= 3) {
    const lista = incompletos
      .map((p) => `${numeroDoPedido(p.numero)} (${fraseCurta(faltaDe(p.campos_faltando))})`)
      .join(", ");
    return `${incompletos.length} pedidos sem endereço completo: ${lista}. Nenhum foi incluído — corrija os cadastros e tente de novo.`;
  }

  const primeiros = incompletos.slice(0, 3).map((p) => numeroDoPedido(p.numero)).join(", ");
  return `${incompletos.length} pedidos sem endereço completo. Os primeiros são: ${primeiros}. Nenhum foi incluído — corrija os cadastros e tente de novo.`;
}
