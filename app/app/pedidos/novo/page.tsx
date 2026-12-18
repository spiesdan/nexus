import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { documentoDoCadastro } from "@/lib/contacts/documento-do-cadastro";
import { cidadeEUfDoContato } from "@/lib/contacts/endereco-em-linha";
import { traduzir } from "@/lib/i18n/dicionario";
import { type Produto } from "@/lib/schemas/produtos";
import { custoSomenteParaQuemVeMargem } from "@/lib/pedidos/custo-so-para-quem-ve-margem";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

import { carregarCatalogoDoPedido } from "./catalogo";
import { OrderEditor } from "./_editor";

export const dynamic = "force-dynamic";

/**
 * NOVO PEDIDO — editor de venda rápida (refatoração §2–3).
 *
 * O servidor entrega catálogo + contatos + tabelas + permissão de margem +
 * comissão; o editor monta o rascunho local (autosave) e a rota recalcula
 * tudo no Salvar/Finalizar (totais do cliente nunca entram).
 */
export default async function NovoPedidoPage({
  searchParams,
}: {
  searchParams: Promise<{ contato?: string }>;
}) {
  const user = await requireAuth();
  const t = (texto: string) => traduzir(texto, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const { contato: contatoDoLink } = await searchParams;

  const pode = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent;
  if (!pode) redirect("/app/pedidos");
  const verMargem = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  const supabase = await createClient();
  // A cidade/UF alimenta a segunda linha da busca de cliente — a inicial
  // do nome e o telefone não distinguem duas lojas homônimas.
  const camposDoContato =
    "id, fantasia, display_name, name, phone_number, email, cidade, uf, cnpj, tipo_pessoa, source_metadata";
  const [
    catalogo,
    { data: contatos },
    { data: tabelas },
    { data: policies },
    { data: organizacao },
    { data: contatoDoPedido },
    { data: prazos },
  ] = await Promise.all([
      // O catálogo é lido em BLOCOS de 1.000 (o PostgREST corta cada
      // requisição nesse teto, mesmo quando a consulta pede 2.000 linhas de
      // uma vez): a leitura única escondia os produtos além da linha 1.000 —
      // como os VERDINHA da instalação real. O teto do lote continua
      // explícito em 2.000; acima dele, a busca remota por palavra-chave
      // cobre o catálogo inteiro.
      carregarCatalogoDoPedido(supabase, activeOrg.orgId),
      supabase
        .from("contacts")
        .select(camposDoContato)
        .eq("organization_id", activeOrg.orgId)
        .eq("is_anonymized", false)
        .order("display_name")
        .limit(500),
      supabase
        .from("price_tables")
        .select("id, nome, desconto_pct")
        .eq("organization_id", activeOrg.orgId)
        .eq("ativo", true)
        .order("nome")
        .limit(100),
      supabase
        .from("commercial_policies")
        .select("comissao_padrao_pct, desconto_max_vendedor_pct")
        .eq("organization_id", activeOrg.orgId)
        .maybeSingle(),
      // A "representada" do Mercos: razão social, CNPJ e telefone do emitente.
      // É o bloco 2 da tela de pedido — e é o que o cliente vê no PDF.
      supabase
        .from("organizations")
        .select("legal_name, cnpj, phone")
        .eq("id", activeOrg.orgId)
        .maybeSingle(),
      // O cliente veio de um link da ficha/360° (`?contato=<id>`). A lista do
      // seletor tem teto de 500 — numa base maior o contato do link pode ficar
      // de fora, e a tela abriria sem ninguém selecionado. Buscar o id UMA vez,
      // sempre com `organization_id` explícito, garante que o link funciona em
      // qualquer tamanho de carteira. Contato de outra org/anônimo não resolve.
      typeof contatoDoLink === "string" && contatoDoLink !== ""
        ? supabase
            .from("contacts")
            .select(camposDoContato)
            .eq("organization_id", activeOrg.orgId)
            .eq("is_anonymized", false)
            .eq("id", contatoDoLink)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      // Instalação que ainda não aplicou a 0334 continua funcionando com a
      // lista legada no editor — a configuração nova é acréscimo, não pré-requisito.
      (async () => {
        try {
          const r = await supabase
            .from("commercial_payment_methods")
            .select("codigo, nome")
            .eq("organization_id", activeOrg.orgId)
            .eq("tipo", "prazo")
            .eq("ativo", true)
            .order("nome");
          return { data: r.error ? [] : r.data };
        } catch {
          return { data: [] };
        }
      })(),
    ]);

  if (catalogo.erro || catalogo.truncado) {
    logger.warn("pedidos/novo: catálogo local truncado ou incompleto", {
      organization_id: activeOrg.orgId,
      truncado: catalogo.truncado,
      lidos: catalogo.produtos.length,
      erro: catalogo.erro,
    });
  }

  type ContatoDoBanco = {
    id: string;
    fantasia: string | null;
    display_name: string | null;
    name: string | null;
    phone_number: string | null;
    email: string | null;
    cidade?: string | null;
    uf?: string | null;
    cnpj?: string | null;
    tipo_pessoa?: string | null;
    source_metadata?: unknown;
  };
  type ContatoDoEditor = {
    id: string;
    fantasia: string | null;
    display_name: string | null;
    name: string | null;
    phone_number: string | null;
    email: string | null;
    cidade: string | null;
    uf: string | null;
    cnpj: string | null;
  };
  /**
   * Resolve o CNPJ aqui no servidor (coluna ou `source_metadata.mercos.documento`)
   * e manda só os campos seguros para o browser. `source_metadata` pode carregar
   * CPF de centenas de contatos; ele não atravessa para o cliente.
   */
  function paraOEditor(c: ContatoDoBanco): ContatoDoEditor {
    const documento = documentoDoCadastro(c);
    const cnpj =
      documento?.tipo === "CNPJ" && documento.digitos.length === 14 ? documento.digitos : null;
    const { cidade, uf } = cidadeEUfDoContato(c);
    return {
      id: c.id,
      fantasia: c.fantasia,
      display_name: c.display_name,
      name: c.name,
      phone_number: c.phone_number,
      email: c.email,
      cidade: cidade || null,
      uf: uf || null,
      cnpj,
    };
  }
  const listaDeContatos = ((contatos ?? []) as unknown as ContatoDoBanco[]).map(paraOEditor);
  const contatoInicial = contatoDoPedido
    ? paraOEditor(contatoDoPedido as unknown as ContatoDoBanco)
    : null;
  // O contato do link entra na frente da lista (e a lista local continua sendo
  // a primeira página da organização, com busca no servidor no seletor).
  const contatosDoEditor =
    contatoInicial && !listaDeContatos.some((c) => c.id === contatoInicial.id)
      ? [contatoInicial, ...listaDeContatos]
      : listaDeContatos;
  // Custo é dado de margem: quem não pode ver margem não precisa recebê-lo nem
  // no payload do RSC. A UI já escondia, mas o valor viajava até o browser.
  const produtosDoEditor = custoSomenteParaQuemVeMargem(
    (catalogo.produtos ?? []) as unknown as Produto[],
    verMargem,
  );
  const politica = policies as unknown as {
    comissao_padrao_pct: number | null;
    desconto_max_vendedor_pct: number | null;
  } | null;

  return (
    <OrderEditor
      produtos={produtosDoEditor}
      contatos={contatosDoEditor}
      contatoInicial={contatoInicial?.id ?? null}
      tabelas={(tabelas ?? []) as unknown as { id: string; nome: string; desconto_pct: number }[]}
      verMargem={verMargem}
      comissaoPct={politica?.comissao_padrao_pct ?? null}
      // O servidor usa o mesmo default quando não há política (criar-pedido).
      descontoMaxVendedorPct={politica?.desconto_max_vendedor_pct ?? 5}
      nomeOrganizacao={activeOrg.name ?? ""}
      representada={{
        razaoSocial:
          (organizacao as unknown as { legal_name?: string | null } | null)?.legal_name ?? null,
        cnpj: (organizacao as unknown as { cnpj?: string | null } | null)?.cnpj ?? null,
        telefone: (organizacao as unknown as { phone?: string | null } | null)?.phone ?? null,
      }}
      nomeVendedor={user.full_name ?? user.email}
      escopoDoRascunho={`${activeOrg.orgId}:${user.id}`}
      prazos={(prazos ?? []).map((p: { codigo: string; nome: string }) => ({
        codigo: String(p.codigo),
        nome: String(p.nome),
      }))}
      textos={{
        titulo: t("Novo pedido"),
        subtitulo: t("Busque o cliente, adicione os produtos e finalize."),
        cliente: t("Cliente"),
        buscarCliente: t("Buscar cliente por nome, CNPJ, telefone ou e-mail…"),
        clienteAvulso: t("ou digite o nome para cliente avulso"),
        condicao: t("Condição de pagamento"),
        // 0261 — prazo estruturado e a marcação de NF.
        formaPagamento: t("Forma de pagamento"),
        prazoLivre: t("Prazo livre / não informado"),
        prazoPrecisaNf: t(
          "O prazo começa a contar quando a nota for emitida. Marque “Este pedido é com NF” em Detalhes do pedido para o sistema acompanhar a emissão.",
        ),
        exigeNf: t("Com NF"),
        exigeNfOpcao: t("Este pedido é com NF"),
        observacoes: t("Observação"),
        informacoesFiscais: t("Informações fiscais (NF-e)"),
        informacoesFiscaisDica: t(
          "Vai no infCpl da nota. Se ficar vazio, a emissão usa as informações adicionais.",
        ),
        obsInterna: t("Observação interna (equipe)"),
        endereco: t("Endereço de entrega"),
        enderecoExemplo: t("Rua, número, bairro, cidade"),
        transportadora: t("Transportadora"),
        tabelaPreco: t("Tabela de preço"),
        semTabela: t("Preço base"),
        relacionados: t("Você também pode vender"),
        adicionar: t("Adicionar"),
        historico: t("Histórico do cliente"),
        rascunhoRestaurado: t("Alterações anteriores restauradas"),
        rascunhoDeOutroCliente: t("Há um rascunho de outro cliente"),
        rascunhoDeOutroClienteDesc: t(
          "Você chegou aqui a partir de um cliente, mas existe um rascunho salvo de outro. Escolha qual manter — nada é apagado sem esta decisão.",
        ),
        usarClienteDoLink: t("Usar o cliente do link"),
        continuarRascunho: t("Continuar o rascunho"),
        produtos: t("Produtos"),
        // O atalho `/` é uma dica de TELA, não parte do nome do campo: com ele
        // aqui, o leitor de tela anunciava "… (/ foca)" em todo foco. A dica
        // vive no `title` do próprio campo (ver `_produtos.tsx`).
        buscarProduto: t("Buscar produto, código ou EAN"),
        subtotal: t("Subtotal"),
        desconto: t("Desconto"),
        frete: t("Frete"),
        total: t("Total"),
        margem: t("Margem"),
        comissao: t("Comissão estimada"),
        aguardandoAprovacao: t("Desconto acima do teto: vai para aprovação comercial."),
        salvarRascunho: t("Salvar orçamento"),
        finalizar: t("Gerar pedido"),
        revisar: t("Revisar pedido"),
        pedidoCriado: t("Pedido criado"),
      }}
    />
  );
}
