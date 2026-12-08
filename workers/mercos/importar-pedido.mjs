/**
 * A IMPORTAÇÃO DE UM PEDIDO NOVO DO MERCOS — extraída do `main.mjs` para ser
 * testável sem subir Supabase nem navegador.
 *
 * O defeito que motivou a extração: o `main.mjs` chamava
 * `faltandoNoEnderecoDeEntrega()` sem importar a função (ela mora em
 * `endereco-cliente.mjs`). Todo pedido novo estourava `ReferenceError`, o laço
 * inteiro morria e o run terminava como `worker` — em produção, três runs
 * seguidos sem criar pedido e `orders_new=0` desde 04/12.
 *
 * Por isso a validação e a chamada do RPC ficam AQUI, num módulo que importa a
 * função explicitamente: um identificador solto no `main.mjs` não volta a
 * passar despercebido (há teste estático no PR).
 *
 * Contrato de retorno (nunca lança por regra de negócio):
 *   { status: "novo", numero, itens, clienteNovo, semEndereco? }
 *   { status: "pulado", numero }
 *   { status: "divergente", numero, motivo }
 *   { status: "erro", numero, motivo }         // RPC falhou
 *   { status: "inesperado", numero, motivo }
 *
 * Erro inesperado (bug) continua subindo como exceção para o laço isolar
 * POR PEDIDO — é o segundo conserto deste PR.
 */
import { faltandoNoEnderecoDeEntrega } from "./endereco-cliente.mjs";

/** O endereço de entrega que vale para a validação: ficha do cliente manda. */
export function enderecoDeEntregaDoPedido(pedido) {
  return {
    logradouro: pedido.endereco_cliente?.logradouro ?? pedido.cliente?.logradouro ?? null,
    cidade: pedido.endereco_cliente?.cidade ?? pedido.cliente?.cidade ?? null,
    cep: pedido.endereco_cliente?.cep ?? pedido.cliente?.cep ?? null,
  };
}

export async function importarPedidoNovo({ admin, org, pedido, runId = null, log = () => {} }) {
  const numero = pedido.numero;
  // ENDEREÇO NÃO É CRITÉRIO DE ENTRADA. Um pedido real do Mercos não pode
  // desaparecer do Nexus porque o cadastro do cliente está incompleto: ele
  // entra e a falta vira aviso (tela do pedido/gate da carga). Antes, o
  // `barrado` devolvia o pedido ao ERP e o run fechava "success 0 novos".
  const faltando = faltandoNoEnderecoDeEntrega(enderecoDeEntregaDoPedido(pedido));

  // Endereço da ficha do cliente é ENRIQUECIMENTO: falha aqui nunca impede o
  // pedido de entrar. A RPC só preenche campo vazio (0348).
  try {
    if (pedido.endereco_cliente && Object.values(pedido.endereco_cliente).some(Boolean)) {
      const { error: erroEndereco } = await admin.rpc("fn_mercos_enriquecer_endereco", {
        p_org: org,
        p_documento: pedido.cliente?.documento ?? null,
        p_endereco: pedido.endereco_cliente,
      });
      if (erroEndereco) {
        log("endereco_falha", { run: runId, numero, erro: erroEndereco.message });
      }
    }
  } catch (err) {
    log("endereco_falha", {
      run: runId,
      numero,
      erro: err instanceof Error ? err.message : String(err),
    });
  }

  const { data, error } = await admin.rpc("fn_importar_pedido_mercos", {
    p_org: org,
    p_pedido: pedido,
  });
  if (error) return { status: "erro", numero, motivo: error.message };

  const resultado = data ?? {};
  if (resultado.status === "inserted") {
    return {
      status: "novo",
      numero,
      itens: Number(resultado.items ?? 0),
      clienteNovo: Boolean(resultado.customer_created),
      // Lista o que falta para a tela/gate; não bloqueia a entrada.
      ...(faltando.length > 0 ? { semEndereco: faltando } : {}),
    };
  }
  if (resultado.status === "skipped") return { status: "pulado", numero };
  if (resultado.status === "divergent") {
    return { status: "divergente", numero, motivo: resultado.motivo ?? "divergente" };
  }
  return { status: "inesperado", numero, motivo: "resultado inesperado" };
}

/**
 * Aplica o resultado nos contadores da execução. É a única tradução entre
 * "o que o importador devolveu" e o `orders_new` que vai para
 * `mercos_import_runs` — por isso é pura e testada: um pedido novo TEM de
 * virar `orders_new = 1`.
 */
export function aplicarResultadoDaImportacao(resultado, contagem, erros) {
  switch (resultado.status) {
    case "novo":
      contagem.novos += 1;
      contagem.itensNovos += resultado.itens ?? 0;
      if (resultado.clienteNovo) contagem.clientesNovos += 1;
      break;
    case "pulado":
      contagem.pulados += 1;
      break;
    case "divergente":
      contagem.divergentes += 1;
      erros.push({ numero: resultado.numero, motivo: resultado.motivo });
      break;
    default:
      erros.push({ numero: resultado.numero, motivo: resultado.motivo });
      break;
  }
}
