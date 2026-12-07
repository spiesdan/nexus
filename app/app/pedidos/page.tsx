import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { isServiceRoleConfigured } from "@/lib/audit";
import { comNomeDoEmitente } from "@/lib/comercial/emitente";
import { comNomeDoContato } from "@/lib/contacts/nome-de-exibicao";
import { extremosDoPeriodo, FUSO_PADRAO } from "@/lib/comercial/janela-do-dia";
import { vendedoresDoMercos } from "@/lib/comercial/vendedores-do-mercos";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";
import { COLUNAS_DO_PEDIDO, STATUS_DO_PEDIDO, type PedidoComercial } from "@/lib/schemas/pedidos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { PedidosClient, type FiltrosIniciais } from "./_client";

export const dynamic = "force-dynamic";

/**
 * OS PEDIDOS DA LOJA — o coração comercial (ATT.txt Fase 2).
 *
 * Lista com filtros por status/origem e badges de origem (IA, vendedor,
 * WhatsApp, B2B). Criar e mudar pedido é `agent` para cima: viewer vê, não
 * mexe — e a rota cobra de novo, a tela esconder o botão é cortesia.
 *
 * Aceita filtros iniciais via URL (drill-down do dashboard): ?status=,
 * ?origem=, ?vendedor= (user_id), ?de= e ?ate= (ISO). Valores inválidos são
 * ignorados, nunca 422 — link externo não pode quebrar a lista.
 */
export default async function PedidosPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    origem?: string;
    vendedor?: string;
    cidade?: string;
    uf?: string;
    sem_cidade?: string;
    de?: string;
    ate?: string;
  }>;
}) {
  const user = await requireAuth();
  const t = (texto: string) => traduzir(texto, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const params = await searchParams;

  const podeCriar = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent;
  const podeExcluir = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  const podeImportar = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  const DIA = /^\d{4}-\d{2}-\d{2}$/;
  const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
  const dataValida = (v: string | undefined) => (v && (DIA.test(v) || INSTANTE.test(v)) ? v : "");

  const iniciais: FiltrosIniciais = {
    status: (STATUS_DO_PEDIDO as readonly string[]).includes(params.status ?? "")
      ? (params.status as string)
      : "",
    origem: params.origem?.trim() ?? "",
    vendedor: params.vendedor?.trim() ?? "",
    cidade: params.cidade?.trim() ?? "",
    uf: params.uf?.trim().toUpperCase() ?? "",
    semCidade: params.sem_cidade === "1",
    de: dataValida(params.de),
    ate: dataValida(params.ate),
  };

  const supabase = await createClient();
  /*
   * `count: "exact"` NA MESMA CONSULTA — a lista tem teto de 200 e ele precisa
   * ser DITO. Medido em 18/11/2026: `.limit(200)` sem aviso; passando de 200 no
   * período, o 201º simplesmente não existia para quem olhava a tela — mesma
   * classe do F6 das telas fiscais, onde `RecorteDaLista` resolveu. O número
   * vem do `count` da consulta que já roda (mesmos filtros), não de uma segunda
   * pergunta que poderia divergir.
   */
  let q = supabase
    .from("commercial_orders")
    .select(COLUNAS_DO_PEDIDO, { count: "exact" })
    .eq("organization_id", activeOrg.orgId);
  if (iniciais.status) q = q.eq("status", iniciais.status);
  if (iniciais.origem) q = q.eq("origem", iniciais.origem);
  if (iniciais.vendedor) q = q.eq("vendedor_user_id", iniciais.vendedor);
  if (iniciais.semCidade) {
    // Mesmo balde do widget: pedido sem contato OU contato sem cidade.
    const { data: semCidade } = await supabase
      .from("contacts")
      .select("id")
      .eq("organization_id", activeOrg.orgId)
      .or("cidade.is.null,cidade.eq.");
    const ids = (semCidade ?? []).map((c) => (c as { id: string }).id);
    q =
      ids.length > 0
        ? q.or(`contact_id.is.null,contact_id.in.(${ids.join(",")})`)
        : q.is("contact_id", null);
  } else if (iniciais.cidade) {
    let contatos = supabase
      .from("contacts")
      .select("id")
      .eq("organization_id", activeOrg.orgId)
      .eq("cidade", iniciais.cidade);
    if (iniciais.uf) contatos = contatos.eq("uf", iniciais.uf);
    const { data: daCidade } = await contatos;
    const ids = (daCidade ?? []).map((c) => (c as { id: string }).id);
    q =
      ids.length > 0
        ? q.in("contact_id", ids)
        : q.eq("contact_id", "00000000-0000-0000-0000-000000000000");
  }

  // O período vai para `created_at` (UTC no banco) como INSTANTE, e o
  // instante sai de uma parede local: "14/10" no filtro são as 24 horas que o
  // DONO conta, não as 24 horas UTC que começam às 03:00.
  //
  // Antes isso era `T00:00:00Z` a `T23:59:59.999Z`, que em Brasília cobria de
  // 13/10 21:00 até 14/10 20:59 — trazia três horas do dia anterior e perdia
  // três deste. Fechando o dia, o total não batia e nada indicava por quê.
  //
  // `user.timezone` e não `user_metadata.timezone`: o mesmo cuidado que a
  // Agenda tomou (`app/app/agenda/page.tsx:47`), pelo mesmo motivo — o
  // `AuthUser` deste ponto já é o do servidor.
  const fuso = user.timezone ?? FUSO_PADRAO;
  const periodo = extremosDoPeriodo(iniciais.de, iniciais.ate, fuso);
  if (periodo.de) q = q.gte("created_at", periodo.de);
  if (periodo.ate) q = q.lt("created_at", periodo.ate);

  // A ORDEM É O NÚMERO DO PEDIDO, do maior para o menor — a mesma da lista
  // do Mercos. `numero` é único por organização
  // (`commercial_orders_org_numero_key`), então a ordem é total: não precisa
  // de desempate, e o pedido novo entra sempre no topo. O filtro de período
  // continua em `created_at` (o dia que o dono conta), mas ele não posiciona.
  const { data, error, count } = await q.order("numero", { ascending: false }).limit(200);
  // A lista vazia sem explicação já foi medida como F-28 (relatório offline):
  // quando a consulta falha, a tela mostrava "nenhum pedido" em vez de dizer
  // que não conseguiu carregar. O erro vai para o log e a tela recebe o sinal.
  if (error) {
    logger.error("pedidos: falha ao carregar a lista", {
      organization_id: activeOrg.orgId,
      erro: error.message.slice(0, 300),
    });
  }
  /**
   * O NOME DO CLIENTE vem do contato VINCULADO, em tempo de leitura.
   *
   * `cliente_nome` é snapshot: é o nome que valia no dia do pedido (e o que o
   * impresso usou). A regra do dono (18/11/2026) é que a tela mostre **nome
   * fantasia** primeiro; resolver aqui, e não no snapshot, faz o pedido antigo
   * mostrar a fantasia de hoje **sem reescrever o histórico**. Pedido sem
   * vínculo continua com o snapshot, porque não há cadastro de onde tirar.
   */
  const pedidosDaPagina = (data ?? []) as unknown as Array<{
    contact_id: string | null;
    cliente_nome: string;
    created_by: string | null;
    vendedor_user_id: string | null;
  }>;
  const idsDosContatos = [
    ...new Set(pedidosDaPagina.map((p) => p.contact_id).filter((id): id is string => Boolean(id))),
  ];
  const contatosPorId = new Map<
    string,
    { fantasia: string | null; display_name: string | null; name: string | null }
  >();
  if (idsDosContatos.length > 0) {
    const { data: contatos } = await supabase
      .from("contacts")
      .select("id, fantasia, display_name, name")
      .eq("organization_id", activeOrg.orgId)
      .in("id", idsDosContatos);
    for (const contato of (contatos ?? []) as Array<{
      id: string;
      fantasia: string | null;
      display_name: string | null;
      name: string | null;
    }>) {
      contatosPorId.set(contato.id, contato);
    }
  }
  const iniciaisComEmitente = await comNomeDoEmitente(
    comNomeDoContato(pedidosDaPagina, contatosPorId),
  );

  /**
   * O NOME do vendedor do drill-down, resolvido AQUI e não na tela.
   *
   * A tela mostrava `Vendedor: a1b2c3d4` — os 8 primeiros do UUID, que é o que
   * o dashboard manda na URL (`?vendedor=<id>`) e o único identificador que ela
   * tinha.
   *
   * Resolver na tela a partir dos pedidos carregados não funciona: a lista JÁ
   * vem filtrada por esse vendedor, e um dia em que o filtro acha zero pedidos
   * (janela sem venda, filtro de status, pedido excluído) o rótulo perde a
   * única fonte que teria. Fica `a1b2c3d4` de novo, sem nenhum erro. Por isso a
   * busca do nome é independente da lista, e só roda quando há `?vendedor=`.
   */
  let vendedorNome = "";
  if (iniciais.vendedor) {
    const nomes = await nomesDosAtendentes([iniciais.vendedor]);
    vendedorNome = nomes.get(iniciais.vendedor) ?? "";
  }

  // VENDEDORES do filtro — quem da organização pode vender (role != viewer;
  // manager e admin entram na mesma lista da tela de Comissões, que é a fonte
  // que já existia para o mesmo recorte). A lista nasce no servidor e vai pro
  // client no primeiro paint: o filtro de vendedor não pode abrir sem ninguém
  // para selecionar — era isso que o operador via ("não tem nem um vendedor").
  const { data: membros } = await supabase
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", activeOrg.orgId)
    .eq("vende", true)
    .is("revoked_at", null)
    .neq("role", "viewer")
    .limit(50);
  const idsVendedores = ((membros ?? []) as unknown as { user_id: string }[]).map((m) => m.user_id);
  const nomesVendedores: Record<string, string> = {};
  if (isServiceRoleConfigured() && idsVendedores.length > 0) {
    const admin = createAdminClient();
    await Promise.all(
      idsVendedores.map(async (id) => {
        try {
          const { data: userRes } = await admin.auth.admin.getUserById(id);
          const nome = userRes?.user?.user_metadata?.full_name as string | undefined;
          if (nome?.trim()) nomesVendedores[id] = nome.trim();
        } catch {
          // Nome é cortesia: o id curto cobre no select.
        }
      }),
    );
  }
  const vendedoresDaOrganizacao: Array<{ user_id: string; nome: string; mercos?: boolean }> =
    idsVendedores.map((userId) => ({
      user_id: userId,
      nome: nomesVendedores[userId] ?? "",
      mercos: false,
    }));

  // VENDEDORES DO MERCOS — quem EMITIU pedidos pelo canal (importação), mesmo sem
  // usuário no CRM. O UUID fica nulo (`vendedor_user_id`) e o NOME sobrevive em
  // `vendedor_nome` ("VENDEDOR JB" é o caso real: 161 pedidos, UUID nulo). Sem
  // eles no filtro, o pedido do vendedor JB existia mas só um filtro por UUID
  // conseguiria alcançá-lo — e ele não tem UUID.
  //
  // A varredura é paginada porque o PostgREST corta em 1000 linhas por resposta
  // e esta organização tem 11.768 pedidos Mercos: a consulta única ordenada por
  // data devolvia 4 dos 9 vendedores. Regra e páginas em `vendedoresDoMercos`.
  const vendedoresMercos = await vendedoresDoMercos({
    contar: async () => {
      const { count } = await supabase
        .from("commercial_orders")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", activeOrg.orgId)
        .eq("origem", "mercos")
        .is("vendedor_user_id", null)
        .not("vendedor_nome", "is", null);
      return count ?? 0;
    },
    pagina: async (de, ate) => {
      const { data } = await supabase
        .from("commercial_orders")
        .select("vendedor_nome")
        .eq("organization_id", activeOrg.orgId)
        .eq("origem", "mercos")
        .is("vendedor_user_id", null)
        .not("vendedor_nome", "is", null)
        // Ordem estável: `range` sem ordenação pode repetir ou pular linha.
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(de, ate);
      return ((data ?? []) as Array<{ vendedor_nome: string | null }>).map((p) => p.vendedor_nome);
    },
  });
  if (vendedoresMercos.truncado) {
    logger.warn("pedidos: lista de vendedores do Mercos truncada", {
      organization_id: activeOrg.orgId,
      lidos: vendedoresMercos.lidos,
    });
  }
  const vendedores = [
    ...vendedoresDaOrganizacao,
    ...vendedoresMercos.nomes.map((nome) => ({
      user_id: nome,
      nome,
      mercos: true as const,
    })),
  ];

  return (
    <PedidosClient
      inicial={iniciaisComEmitente as unknown as PedidoComercial[]}
      iniciais={iniciais}
      erroInicial={Boolean(error)}
      totalNoPeriodo={typeof count === "number" ? count : null}
      vendedorNome={vendedorNome}
      podeCriar={podeCriar}
      podeExcluir={podeExcluir}
      podeImportar={podeImportar}
      meuId={user.id}
      vendedores={vendedores}
      textos={{
        titulo: t("Pedidos"),
        subtitulo: t("Os pedidos da loja, do orçamento à entrega."),
        vazio: t("Nenhum pedido ainda"),
        vazioDica: t(
          "Crie o primeiro pedido no botão acima — ele pode nascer daqui, do WhatsApp, da IA ou do portal B2B.",
        ),
        novo: t("Novo pedido"),
        relatorios: t("Relatórios"),
        todosStatus: t("Todos os status"),
        todasOrigens: t("Todas as origens"),
        verPdf: t("Ver"),
        baixarPdf: t("Baixar"),
        buscar: t("Buscar"),
        condicao: t("Pagamento"),
        valorMin: t("Valor mín (R$)"),
        valorMax: t("Valor máx (R$)"),
        meus: t("Só meus pedidos"),
        salvarFiltro: t("Salvar filtro"),
        nomeFiltro: t("Nome do filtro…"),
        statusLabel: t("Status"),
        avancados: t("Filtros avançados"),
        limpar: t("Limpar filtros"),
        salvos: t("Filtros salvos"),
        excluir: t("Excluir"),
        tabela: t("Tabela"),
        quadro: t("Quadro"),
        cartoes: t("Cartões"),
        selecionarTodos: t("Selecionar todos"),
        avancarSelecionados: t("Avançar"),
        aprovarSelecionados: t("Aprovar"),
        cancelarSelecionados: t("Cancelar"),
        excluirSelecionados: t("Excluir"),
        exportar: t("Exportar CSV"),
        imprimirSelecionados: t("Imprimir"),
        duplicar: t("Duplicar"),
        historico: t("Histórico"),
        avancar: t("Avançar"),
        cancelar: t("Cancelar"),
        verDetalhe: t("Detalhe"),
      }}
    />
  );
}
