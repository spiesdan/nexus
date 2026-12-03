import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { isServiceRoleConfigured } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { enderecoEmLinha } from "@/lib/contacts/endereco-em-linha";
import { COLUNAS_DO_ITEM, COLUNAS_DO_PEDIDO, type ItemDoPedido, type PedidoComercial } from "@/lib/schemas/pedidos";
import { custoDoPedido, type CustoDoPedido } from "@/lib/comercial/custo-do-pedido";

import { DetalheDoPedido, type ContatoDoPedido } from "./_detalhe";

export const dynamic = "force-dynamic";

/**
 * O DETALHE DO PEDIDO — a ficha inteira no app, sem PDF.
 *
 * Espelha a tela de detalhe do Mercos (medida em 2026-09-06): cabeçalho com
 * número + pill, ações, bloco CLIENTE, bloco da organização (a "representada"
 * deles), grade de PRODUTOS com totais e bloco DETALHES. Tudo que a tela
 * mostra vem de `commercial_orders` + `commercial_order_items` + `contacts`;
 * o que não existe no nosso modelo (e-mail de envio, portal do cliente, IA
 * que resume perfil) vira link honesto (mailto, copiar URL) em vez de botão
 * que finge fazer.
 */
export default async function DetalhePedidoPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const { id } = await params;

  const supabase = await createClient();
  const { data: pedido } = await supabase
    .from("commercial_orders")
    .select(COLUNAS_DO_PEDIDO)
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .single();
  if (!pedido) redirect("/app/pedidos");

  const [{ data: itens }, { data: contato }, { data: org }, { data: condicoesPagamento }] =
    await Promise.all([
    supabase
      .from("commercial_order_items")
      .select(COLUNAS_DO_ITEM)
      .eq("order_id", id)
      .eq("organization_id", activeOrg.orgId)
      .order("posicao"),
    (pedido as unknown as PedidoComercial).contact_id
      ? supabase
          .from("contacts")
          .select("id, name, display_name, phone_number, email, cnpj, source_metadata, logradouro, numero_end, complemento, bairro, cidade, uf, cep")
          .eq("id", (pedido as unknown as PedidoComercial).contact_id as string)
          .eq("organization_id", activeOrg.orgId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from("organizations")
      .select("display_name, legal_name, cnpj, phone")
      .eq("id", activeOrg.orgId)
      .maybeSingle(),
    supabase
      .from("commercial_payment_methods")
      .select("nome")
      .eq("organization_id", activeOrg.orgId)
      .eq("tipo", "prazo")
      .eq("ativo", true)
      .order("nome"),
  ]);

  // Nome do vendedor: auth metadata via admin, mesmo molde do dashboard. Sem
  // service role, a tela mostra o id curto — nunca vazio, nunca quebra.
  // O nome bruto do canal é o piso: "VENDEDOR JB" não é usuário do CRM, mas
  // quem tirou o pedido não pode virar UUID nem "—".
  let nomeVendedor: string | null =
    (pedido as unknown as PedidoComercial).vendedor_nome?.trim() || null;
  const vendedorId = (pedido as unknown as PedidoComercial).vendedor_user_id;
  if (vendedorId && isServiceRoleConfigured()) {
    try {
      const admin = createAdminClient();
      const { data: userRes } = await admin.auth.admin.getUserById(vendedorId);
      const nome = userRes?.user?.user_metadata?.full_name as string | undefined;
      if (nome?.trim()) nomeVendedor = nome.trim();
    } catch {
      // Cortesia; o id curto abaixo cobre.
    }
  }

  /*
   * CUSTO DO RESUMO (decisão 6, 20/11/2026) — só para quem vê margem.
   *
   * O item do pedido NÃO guarda custo; o número é o custo ATUAL do catálogo, e
   * a tela diz isso. Não recalcula nada do pedido: `total_cents` continua o
   * gravado. Quem não vê margem não recebe o número — nem no payload.
   */
  const veMargem = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  let custo: CustoDoPedido | null = null;
  if (veMargem) {
    const itensDoPedido = (itens ?? []) as unknown as { product_id: string | null; quantidade: number }[];
    const ids = [...new Set(itensDoPedido.map((i) => i.product_id).filter((v): v is string => !!v))];
    const custos = new Map<string, number | null>();
    if (ids.length > 0) {
      const { data: produtos } = await supabase
        .from("catalog_products")
        .select("id, custo_cents")
        .eq("organization_id", activeOrg.orgId)
        .in("id", ids);
      for (const p of (produtos ?? []) as { id: string; custo_cents: number | null }[]) {
        custos.set(p.id, p.custo_cents);
      }
    }
    custo = custoDoPedido(itensDoPedido, custos);
  }

  const c = contato as unknown as {
    id: string;
    name: string | null;
    display_name: string | null;
    phone_number: string | null;
    email: string | null;
    cnpj: string | null;
    source_metadata: { mercos?: { cidade?: string; uf?: string } } | null;
    logradouro: string | null;
    numero_end: string | null;
    complemento: string | null;
    bairro: string | null;
    cidade: string | null;
    uf: string | null;
    cep: string | null;
  } | null;
  const contatoFinal: ContatoDoPedido | null = c
    ? {
        id: c.id,
        nome: c.display_name ?? c.name ?? "",
        documento: c.cnpj,
        fone: c.phone_number,
        email: c.email,
        cidade: c.cidade ?? c.source_metadata?.mercos?.cidade ?? null,
        uf: c.uf ?? c.source_metadata?.mercos?.uf ?? null,
        endereco: enderecoEmLinha(c) || null,
      }
    : null;

  return (
    <DetalheDoPedido
      pedido={pedido as unknown as PedidoComercial}
      itens={(itens ?? []) as unknown as ItemDoPedido[]}
      contato={contatoFinal}
      nomeVendedor={nomeVendedor}
      nomeOrganizacao={(org as unknown as { display_name?: string } | null)?.display_name ?? ""}
      representada={{
        razaoSocial:
          (org as unknown as { legal_name?: string | null } | null)?.legal_name ?? null,
        cnpj: (org as unknown as { cnpj?: string | null } | null)?.cnpj ?? null,
        telefone: (org as unknown as { phone?: string | null } | null)?.phone ?? null,
      }}
      podeEditar={user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent}
      podeExcluir={user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager}
      podeSincronizarMercos={
        user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager
      }
      custo={custo}
      condicoesDePagamento={(condicoesPagamento ?? []).map((c: { nome: string }) => c.nome)}
    />
  );
}
