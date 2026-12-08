import { notFound, redirect } from "next/navigation";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { historicoDeCompra } from "@/lib/comercial/radar-compras";
import {
  comprasValidasDoContato,
  contarComprasValidasDoContato,
  normalizarPaginaDeCompras,
  produtosRecorrentes,
  totalPagoDoContato,
  ultimaCompraComItens,
} from "@/lib/comercial/cliente-360";
import { relogioNoFuso } from "@/lib/venda-automatica/janela";
import { ContactDetailClient } from "./_client";

export const dynamic = "force-dynamic";

export default async function ContactDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ compras?: string }>;
}) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const { id } = await params;
  const supabase = await createClient();
  // Filtra a org ATIVA, não só a RLS: para quem é membro de duas organizações a
  // policy deixa passar as duas, e a tela abriria o contato da org que não está
  // selecionada — com o dossiê do cliente carregando vazio por baixo.
  const { data: contact } = await supabase
    .from("contacts")
    .select("id, organization_id, name, display_name")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!contact) notFound();

  // As agregações são do SERVIDOR e viajam por prop: o cliente não recalcula
  // e não faz round-trip extra para pintar o resumo comercial.
  const { data: pedidos } = await supabase
    .from("commercial_orders")
    .select("id, contact_id, total_cents, status, origem, created_at")
    .eq("organization_id", activeOrg.orgId)
    .eq("contact_id", id);
  const fuso = user.timezone ?? "America/Sao_Paulo";
  const hoje = relogioNoFuso(new Date().toISOString(), fuso).dia;
  const historico = historicoDeCompra(
    ((pedidos ?? []) as Array<Record<string, unknown>>).map((p) => ({
      id: p.id as string,
      contact_id: p.contact_id as string | null,
      total_cents: p.total_cents as number,
      status: p.status as string,
      origem: p.origem as string,
      dia: (p.created_at as string).slice(0, 10),
    })),
    id,
    hoje,
  );
  const financeiro = await totalPagoDoContato(supabase, activeOrg.orgId, id);
  const ultimaCompra = await ultimaCompraComItens(supabase, activeOrg.orgId, id);
  const recorrentes = await produtosRecorrentes(supabase, activeOrg.orgId, id, { limite: 3 });
  const paginaPedida = Math.max(1, Number((await searchParams).compras ?? 1) || 1);
  // O total vem de uma contagem SEM range: a consulta da página 99 não conta e
  // normalizar com o total dela daria sempre 1.
  const totalCompras = await contarComprasValidasDoContato(supabase, activeOrg.orgId, id);
  const paginaCompras = normalizarPaginaDeCompras({
    pagina: paginaPedida,
    total: totalCompras,
    limite: 5,
  });
  if (paginaCompras !== paginaPedida) {
    redirect(`/app/contacts/${id}?compras=${paginaCompras}`);
  }
  const compras = await comprasValidasDoContato(supabase, activeOrg.orgId, id, {
    pagina: paginaCompras,
    limite: 5,
  });
  const contato = contact as unknown as { name: string | null; display_name: string | null };
  const nomeCliente = contato.display_name ?? contato.name ?? "cliente";

  return (
    <ContactDetailClient
      contactId={id}
      visaoComercial={{
        historico,
        financeiro,
        ultimaCompra,
        fuso,
        recorrentes,
        compras,
        nomeCliente,
      }}
    />
  );
}
