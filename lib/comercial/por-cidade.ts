import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * PEDIDOS POR CIDADE — o resumo diário que faltava no painel.
 *
 * Conta e soma os pedidos do mês (e os de hoje) por cidade do contato. Cidade
 * ausente não some: vira "Sem cidade", porque esconder o que não foi preenchido
 * faria o total por cidade não fechar com o total do mês.
 */
export type CidadeResumo = {
  cidade: string;
  pedidos: number;
  total: number;
  hojePedidos: number;
  hojeTotal: number;
};

function diaNoFuso(iso: string, fuso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function proximoMes(mes: string): string {
  const [ano = 1970, m = 1] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(ano, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export type ResultadoPorCidade = {
  cidades: CidadeResumo[];
  /** true quando a consulta bateu o teto e o total por cidade está incompleto. */
  cortado: boolean;
};

export async function vendasPorCidade(args: {
  supabase: SupabaseClient;
  orgId: string;
  mes: string;
  hoje: string;
  fuso: string;
  filtroVendedor?: string;
}): Promise<ResultadoPorCidade> {
  const { supabase, orgId, mes, hoje, fuso } = args;
  const filtro = args.filtroVendedor ?? "";

  const inicio = `${mes}-01`;
  const fim = `${proximoMes(mes)}-01`;

  const q = supabase
    .from("commercial_orders")
    .select("contact_id, total_cents, status, created_at, vendedor_user_id")
    .eq("organization_id", orgId)
    .not("status", "in", "(rascunho,cancelado)")
    .gte("created_at", `${inicio}T00:00:00Z`)
    .lt("created_at", `${fim}T00:00:00Z`)
    .limit(20000);

  const { data: pedidos, error } = await q;
  if (error || !pedidos) return { cidades: [], cortado: false };
  // O teto de 20.000 não pode mentir em silêncio: quem chama recebe a marca.
  const cortado = pedidos.length >= 20000;

  const linhas = (pedidos as unknown as {
    contact_id: string | null;
    total_cents: number;
    created_at: string;
    vendedor_user_id: string | null;
  }[]).filter((p) => (filtro ? (p.vendedor_user_id ?? "sem_vendedor") === filtro : true));

  // Só os contatos que aparecem no mês — não a base inteira.
  const idsContatos = [...new Set(linhas.map((p) => p.contact_id).filter((v): v is string => !!v))];
  const cidadePorContato = new Map<string, string>();
  for (let i = 0; i < idsContatos.length; i += 200) {
    const bloco = idsContatos.slice(i, i + 200);
    const { data: contatos } = await supabase
      .from("contacts")
      .select("id, cidade")
      .eq("organization_id", orgId)
      .in("id", bloco);
    for (const c of (contatos ?? []) as { id: string; cidade: string | null }[]) {
      const cidade = c.cidade?.trim();
      if (cidade) cidadePorContato.set(c.id, cidade);
    }
  }

  const mapa = new Map<string, CidadeResumo>();
  for (const p of linhas) {
    const cidade = (p.contact_id && cidadePorContato.get(p.contact_id)) || "Sem cidade";
    const atual =
      mapa.get(cidade) ??
      ({ cidade, pedidos: 0, total: 0, hojePedidos: 0, hojeTotal: 0 } satisfies CidadeResumo);
    atual.pedidos += 1;
    atual.total += p.total_cents;
    if (diaNoFuso(p.created_at, fuso) === hoje) {
      atual.hojePedidos += 1;
      atual.hojeTotal += p.total_cents;
    }
    mapa.set(cidade, atual);
  }

  return {
    cidades: [...mapa.values()].sort((a, b) => b.total - a.total),
    cortado,
  };
}
