import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { documentoNormalizado, vincularPorDocumento } from "@/lib/expedicao/buscar-embarcavel";
import { completarComEnderecoLegado } from "@/lib/contacts/endereco-legado-mercos";
import {
  enderecoDaEntrega,
  type ContatoDaEntrega,
  type ContatosDaEntrega,
} from "@/lib/expedicao/endereco-da-entrega";
import { traduzir } from "@/lib/i18n/dicionario";
import { STATUS_EMBARCAVEIS } from "@/lib/schemas/expedicao";
import { COLUNAS_DO_PEDIDO, type PedidoComercial } from "@/lib/schemas/pedidos";
import { createClient } from "@/lib/supabase/server";

import { NovaCargaClient } from "./_client";

export const dynamic = "force-dynamic";

/**
 * NOVA CARGA — a subtela de montagem da expedição.
 *
 * A fila de cargas responde "o que está na rua"; esta tela responde "o que sai
 * na próxima". São tarefas diferentes e por isso têm endereço próprio: dá para
 * mandar o link para quem vai separar, recarregar sem perder a fila e voltar
 * para a expedição sem rolar por uma bancada espremida ao lado dela.
 *
 * Só `agent` para cima entra. Quem não pode criar volta para a fila em vez de
 * ver um formulário que o servidor vai recusar.
 */
export default async function NovaCargaPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; pagina?: string }>;
}) {
  const { q: qBruto, pagina: paginaBruto } = await searchParams;
  const user = await requireAuth();
  const t = (texto: string) => traduzir(texto, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  // Entregador não monta carga: ele dirige. Sem esta linha, digitar
  // `/app/expedicao/nova` abriria a bancada de separação para quem só deveria
  // ver a rota (0292).
  const podeCriar =
    !activeOrg.motorista &&
    (user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent);
  if (!podeCriar) redirect("/app/expedicao");
  const podeGerenciarFrota =
    user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  /**
   * A FILA NÃO PODE SER UM RECORTE DE 200.
   *
   * Antes a página carregava `.limit(200)` sem `count`: o 201º elegível existia
   * no banco e não existia na tela, e a faixa dizia "200 na fila" como se fosse
   * o total. `count: "exact"` + `.range()` traz o total verdadeiro e a página
   * certa; a busca é aplicada no servidor ANTES da contagem, para o pedido 250
   * aparecer quando procurado.
   */
  const LIMITE = 50;
  const pagina = Math.max(1, Number.parseInt(paginaBruto ?? "1", 10) || 1);
  const inicio = (pagina - 1) * LIMITE;
  const termo = (qBruto ?? "").trim().slice(0, 80);
  // `,`, `(` e `)` quebram o `or=` do PostgREST; `%` é curinga e ampliaria a
  // busca sem a pessoa pedir.
  const seguro = termo.replace(/[(),%]/g, " ").trim();
  const numeroBuscado = /^\d+$/.test(seguro) ? Number(seguro) : null;

  const supabase = await createClient();
  let consulta = supabase
    .from("commercial_orders")
    .select(COLUNAS_DO_PEDIDO, { count: "exact" })
    .eq("organization_id", activeOrg.orgId)
    // Só o que ainda não embarcou: quem entrou numa carga virou `expedido` e
    // saiu da fila sozinho (a rota avança no POST da carga). A lista vem do
    // contrato da Expedição para não divergir do que a rota aceita.
    .in("status", [...STATUS_EMBARCAVEIS]);

  if (seguro !== "") {
    const campos = [`cliente_nome.ilike.%${seguro}%`, `cliente_documento.ilike.%${seguro}%`];
    if (numeroBuscado !== null) campos.push(`numero.eq.${numeroBuscado}`);
    consulta = consulta.or(campos.join(","));
  }

  const { data: embarcaveis, count: totalNaFila } = await consulta
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(inicio, inicio + LIMITE - 1);

  // Página além do total devolve lista vazia pelo contrato; a tela não pode
  // dizer "Página 9 de 5". Volta para a última página com o mesmo filtro.
  const totalSeguro = totalNaFila ?? 0;
  const totalPaginas = Math.max(1, Math.ceil(totalSeguro / LIMITE));
  if (pagina > totalPaginas) {
    const params = new URLSearchParams();
    if (seguro !== "") params.set("q", seguro);
    if (totalPaginas > 1) params.set("pagina", String(totalPaginas));
    const query = params.toString();
    redirect(`/app/expedicao/nova${query ? `?${query}` : ""}`);
  }

  // A CIDADE DE CADA PEDIDO, para o filtro de cidade.
  //
  // O endereço de entrega é digitado por pedido e boa parte da base não tem
  // (medido: 107 dos 109 pedidos abertos desta instalação). O cadastro do
  // cliente tem cidade/UF preenchidos em 3.200 dos 12.605 contatos — ou seja,
  // uma fonte complementar, não a principal. As duas juntas é o que faz o
  // filtro achar alguém; só o endereço não acha quase ninguém.
  const pedidos = (embarcaveis ?? []) as unknown as PedidoComercial[];
  const idsDeContato = [
    ...new Set(pedidos.map((p) => p.contact_id).filter((v): v is string => Boolean(v))),
  ];

  // QUEM NÃO TEM CONTATO VINCULADO — o caso dos pedidos importados, que trazem
  // o CNPJ no pedido mas não o vínculo com o cadastro. Sem esta segunda busca,
  // 101 dos 109 pedidos aprovados/concluídos/faturados ficavam sem cidade nenhuma e o
  // filtro "Canoinhas" devolvia zero com 32 pedidos de Canoinhas na fila.
  const documentosSemContato = [
    ...new Set(
      pedidos
        .filter((p) => !p.contact_id)
        .map((p) => documentoNormalizado(p.cliente_documento))
        // Só CNPJ: `contacts.cnpj` guarda 14 dígitos, e CPF do pedido nunca
        // casaria com a coluna de lá — buscá-lo só aumentaria o `in`.
        .filter((doc) => doc.length === 14),
    ),
  ];

  const { data: contatosPorIdBrutos } = idsDeContato.length
    ? await supabase
        .from("contacts")
        .select(
          "id, cnpj, name, display_name, logradouro, numero_end, complemento, bairro, cidade, uf, cep, source_metadata",
        )
        .eq("organization_id", activeOrg.orgId)
        .in("id", idsDeContato)
    : { data: [] as { id: string; cidade: string | null; uf: string | null }[] };
  const { data: contatosPorDocumentoBrutos } = documentosSemContato.length
    ? await supabase
        .from("contacts")
        .select(
          "id, cnpj, name, display_name, logradouro, numero_end, complemento, bairro, cidade, uf, cep, source_metadata",
        )
        .eq("organization_id", activeOrg.orgId)
        .in("cnpj", documentosSemContato)
    : { data: [] as { id: string; cnpj: string | null; cidade: string | null; uf: string | null }[] };

  // Fallback do endereço legado do Mercos (485 contatos de 06/09/2026): colunas
  // vazias passam a ler source_metadata.mercos antes de resolver/contar.
  const contatosPorId = ((contatosPorIdBrutos ?? []) as ContatoDaEntrega[]).map(completarComEnderecoLegado);
  const contatosPorDocumento = ((contatosPorDocumentoBrutos ?? []) as ContatoDaEntrega[]).map(
    completarComEnderecoLegado,
  );

  const cidadePorContato: Record<string, string> = {};
  const idPorDocumento: Record<string, string> = {};

  for (const c of (contatosPorId ?? []) as { id: string; cidade: string | null; uf: string | null }[]) {
    const texto = [c.cidade, c.uf].filter(Boolean).join("/");
    if (texto) cidadePorContato[c.id] = texto;
  }
  for (const c of (contatosPorDocumento ?? []) as {
    id: string;
    cnpj: string | null;
    cidade: string | null;
    uf: string | null;
  }[]) {
    const texto = [c.cidade, c.uf].filter(Boolean).join("/");
    if (texto) cidadePorContato[c.id] = texto;
    const doc = documentoNormalizado(c.cnpj);
    // Cadastro duplicado pelo mesmo CNPJ: fica o que tem cidade. Sem esta
    // regra, o último lido (possivelmente o duplicado vazio) venceria e a
    // cidade sumiria de novo.
    if (doc && (cidadePorContato[c.id] || !idPorDocumento[doc])) idPorDocumento[doc] = c.id;
  }

  // O pedido importado fica com o contato que o documento achou, em memória e
  // só para leitura: o filtro lê a cidade por `contact_id`, e a linha passa a
  // mostrar a cidade do cadastro como as demais.
  const pedidosComContato = vincularPorDocumento(pedidos, idPorDocumento);

  /**
   * O ENDEREÇO QUE A ENTREGA VAI USAR — resolvido aqui, com o cadastro.
   *
   * A prontidão olhava só `endereco_entrega` do pedido e bloqueava a carga de
   * três pedidos cujo cliente tinha endereço completo (medido em 25/11/2026:
   * a tela dizia "3 pedidos sem endereço — corrija antes de incluir" e o
   * operador não tinha onde corrigir). O destino que a rota grava sempre veio
   * do mesmo resolvedor usado aqui; era a checagem que olhava o lugar errado.
   */
  const contatosDaEntrega: ContatosDaEntrega = { porId: new Map(), porDocumento: new Map() };
  for (const c of (contatosPorId ?? []) as ContatoDaEntrega[]) contatosDaEntrega.porId.set(c.id, c);
  for (const c of (contatosPorDocumento ?? []) as ContatoDaEntrega[]) {
    const doc = documentoNormalizado(c.cnpj);
    if (doc && !contatosDaEntrega.porDocumento.has(doc)) {
      contatosDaEntrega.porDocumento.set(doc, c);
    }
  }
  const enderecoResolvido: Record<string, string | null> = {};
  for (const p of pedidosComContato) {
    enderecoResolvido[p.id] = enderecoDaEntrega(p, contatosDaEntrega);
  }

  return (
    <NovaCargaClient
      embarcaveis={pedidosComContato}
      totalNaFila={totalNaFila ?? 0}
      pagina={pagina}
      limite={LIMITE}
      q={seguro}
      enderecoResolvido={enderecoResolvido}
      cidadePorContato={cidadePorContato}
      podeGerenciarFrota={podeGerenciarFrota}
      textos={{
        titulo: t("Nova carga"),
        subtitulo: t("Escolha os pedidos, informe o veículo e confirme o que sai."),
        voltar: t("Voltar para expedição"),
      }}
    />
  );
}
