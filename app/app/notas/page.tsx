import Link from "next/link";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  COLUNAS_DA_NOTA,
  STATUS_FATURAVEL,
  type CartaDeCorrecao,
  type ConfigFiscalSalva,
  type CfopEquivalenteSalvo,
  type InutilizacaoSalva,
  type NotaFiscal,
} from "@/lib/schemas/fiscal";
import {
  COLUNAS_DA_ENTRADA,
  COLUNAS_DO_PAGAVEL,
  type EntradaFiscal,
  type Pagavel,
} from "@/lib/schemas/fiscal-entrada";
import { COLUNAS_DO_PEDIDO, type PedidoComercial } from "@/lib/schemas/pedidos";
import { montarDestinatario, type ContatoFiscal } from "@/lib/fiscal/destinatario-da-nota";
import { consolidarCartas, type EventoDeCarta } from "@/lib/fiscal/cartas-da-lista";
import { createClient } from "@/lib/supabase/server";
import { certificadoPresenteNoServidor } from "@/lib/fiscal/certificado";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { NexusPageHeader } from "@/components/nexus-ui/layout/NexusPageHeader";
import { Button } from "@/components/ui/button";
import { Warning } from "@/lib/ui/icons";

import { GradeNotas } from "./_components/GradeNotas";
import { SeletorDeAbas } from "./_components/SeletorDeAbas";
import { EntradasFiscais } from "./_components/EntradasFiscais";
import { EmitirNota } from "./_components/EmitirNota";
import { AcoesFiscais } from "./_components/AcoesFiscais";
import { SpedFiscal } from "./_components/SpedFiscal";
import { ConfigFiscal } from "./_components/ConfigFiscal";

export const dynamic = "force-dynamic";

/**
 * AS NOTAS FISCAIS (ATT.txt Fase 3, Grupo 6) — uma área, cinco telas.
 *
 * Como os ERPs (Odivix, Bling, Tiny): a grade (Cadastro de NFes) é a home,
 * e cada fluxo tem a sua tela — emitir, ações fiscais (inutilização, IBPT),
 * SPED (CFOP, arquivo, fila) e configuração. `?aba=` endereça cada uma
 * (molde de `app/app/team/page.tsx`): link quebrado cai na grade, nunca numa
 * tela vazia. Sem entrada na sidebar de propósito: fiscal se alcança pelo
 * pedido ("Gerar NF-e") e pelo ⌘K.
 */
const ABAS = ["notas", "entradas", "emitir", "acoes", "sped", "config"] as const;

export default async function NotasPage({
  searchParams,
}: {
  searchParams: Promise<{ aba?: string }>;
}) {
  const { aba } = await searchParams;
  const user = await requireAuth();
  const t = (texto: string) => traduzir(texto, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const podeEmitir = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent;
  const podeConfigurar = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  const abasVisiveis = ABAS.filter((a) => {
    if (a === "emitir" || a === "acoes") return podeEmitir;
    if (a === "config") return podeConfigurar;
    if (a === "sped") return podeEmitir || podeConfigurar;
    return true;
  });
  const abaInicial = abasVisiveis.includes((aba ?? "") as (typeof ABAS)[number])
    ? (aba as string)
    : "notas";

  const supabase = await createClient();
  const [
    { data: notas, count: totalNotas },
    { data: entradas },
    { data: pagaveis },
    { data: faturados },
    { data: config },
    { data: inutilizacoes },
    { data: equivalentes },
    { data: cartas },
    { data: avisosIbscbsRaw },
  ] = await Promise.all([
    supabase
      .from("invoices")
      .select(COLUNAS_DA_NOTA, { count: "exact" })
      .eq("organization_id", activeOrg.orgId)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("fiscal_entradas")
      .select(COLUNAS_DA_ENTRADA)
      .eq("organization_id", activeOrg.orgId)
      .order("dh_emi", { ascending: false, nullsFirst: false })
      .limit(200),
    supabase
      .from("financial_pagaveis")
      .select(COLUNAS_DO_PAGAVEL)
      .eq("organization_id", activeOrg.orgId)
      .order("vencimento", { ascending: true })
      .limit(500),
    supabase
      .from("commercial_orders")
      .select(COLUNAS_DO_PEDIDO)
      .eq("organization_id", activeOrg.orgId)
      .in("status", [...STATUS_FATURAVEL])
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("fiscal_settings")
      .select(
        "serie, proximo_numero, natureza_operacao, cfop_padrao, emitente_documento, ie, crt, logradouro, " +
          "numero_end, bairro, municipio, codigo_municipio, uf, cep, ambiente, provedor, certificado_path, " +
          "entrada_ativa, frequencia_minutos, manifestacao_automatica, " +
          "rtc_modo, rtc_cativsn, rtc_cst, rtc_cclass_trib, rtc_p_ibs_uf, rtc_p_ibs_mun, rtc_p_cbs",
      )
      .eq("organization_id", activeOrg.orgId)
      .maybeSingle(),
    supabase
      .from("fiscal_inutilizacoes")
      .select(
        "id, serie, numero_inicial, numero_final, motivo, ambiente, status, sefaz_protocolo, sefaz_xmotivo, created_at",
      )
      .eq("organization_id", activeOrg.orgId)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("fiscal_cfop_equivalentes")
      .select("id, cfop_origem, cfop_destino, created_at")
      .eq("organization_id", activeOrg.orgId)
      .order("cfop_origem")
      .limit(500),
    supabase
      .from("fiscal_events")
      .select("id, invoice_id, tipo, status, protocolo, mensagem, created_at, invoices(serie, numero)")
      .eq("organization_id", activeOrg.orgId)
      .in("tipo", ["carta_correcao", "carta_correcao_resultado"])
      .order("created_at", { ascending: false })
      .limit(400),
    // O aviso do IBSCBS nasce de um EVENTO, não de campo novo: é a fonte
    // gravada pelo backend quando a nota de 2027+ sai sem o grupo.
    supabase
      .from("fiscal_events")
      .select("invoice_id, mensagem, created_at")
      .eq("organization_id", activeOrg.orgId)
      .eq("tipo", "ibscbs_omitido")
      .not("invoice_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(500),
  ]);

  // DESTINATÁRIO PRONTO PARA A TELA — o mesmo resolvedor que o servidor usa ao
  // emitir (nome, CPF/CNPJ, TLocal com cMun do IBGE). A tela confere e corrige
  // em vez de redigitar; e o que ela mostrar é o que vai sair na nota, porque
  // `emitirNota` chama a mesma função. Busca os contatos em UMA query: um
  // pedido por contato, 200 pedidos não podem virar 200 consultas.
  const avisosIbscbs: Record<string, string> = {};
  for (const evento of (avisosIbscbsRaw ?? []) as unknown as {
    invoice_id: string | null;
    mensagem: string | null;
  }[]) {
    if (evento.invoice_id && evento.mensagem && !avisosIbscbs[evento.invoice_id]) {
      avisosIbscbs[evento.invoice_id] = evento.mensagem;
    }
  }

  const faturadosLista = (faturados ?? []) as unknown as PedidoComercial[];
  const idsDosContatos = [
    ...new Set(faturadosLista.map((p) => p.contact_id).filter((v): v is string => !!v)),
  ];
  const contatosPorId = new Map<string, ContatoFiscal>();
  if (idsDosContatos.length > 0) {
    const { data: contatos } = await supabase
      .from("contacts")
      .select(
        "id, name, display_name, cnpj, tipo_pessoa, source_metadata, ie, logradouro, " +
          "numero_end, complemento, bairro, cidade, uf, cep",
      )
      .eq("organization_id", activeOrg.orgId)
      .in("id", idsDosContatos);
    for (const c of (contatos ?? []) as unknown as ContatoFiscal[]) {
      contatosPorId.set(c.id, c);
    }
  }
  const faturadosComDestinatario = faturadosLista.map((p) => ({
    ...p,
    destinatario: montarDestinatario(
      p,
      p.contact_id ? (contatosPorId.get(p.contact_id) ?? null) : null,
    ),
  }));

  // Pessoa da grade (Odivix): nome do cliente via pedido de origem. Pedidos
  // que saíram de "faturado" depois da emissão entram no mapa extra.
  const idsPedidos = [
    ...new Set(
      ((notas ?? []) as unknown as { order_id: string | null }[])
        .map((n) => n.order_id)
        .filter((v): v is string => !!v),
    ),
  ];
  const pessoas: Record<string, string> = {};
  for (const f of (faturados ?? []) as unknown as { id: string; cliente_nome: string }[]) {
    pessoas[f.id] = f.cliente_nome;
  }
  const faltantes = idsPedidos.filter((id) => !pessoas[id]);
  if (faltantes.length > 0) {
    const { data: extras } = await supabase
      .from("commercial_orders")
      .select("id, cliente_nome")
      .eq("organization_id", activeOrg.orgId)
      .in("id", faltantes);
    for (const e of (extras ?? []) as unknown as { id: string; cliente_nome: string }[]) {
      pessoas[e.id] = e.cliente_nome;
    }
  }

  // PESSOA DA VENDA AVULSA — a nota sem pedido não tem `order_id`, e a grade
  // mostrava "—" no lugar do cliente (reclamado pelo dono em 25/11/2026, na
  // própria nota 4677 que ele emitiu). O nome está na nota: `extras.avulsa`.
  const pessoasAvulsas: Record<string, string> = {};
  const contatosDeAvulsa = new Set<string>();
  for (const n of (notas ?? []) as unknown as {
    id: string;
    order_id: string | null;
    extras_fiscais: { avulsa?: { cliente_nome?: string; contato_id?: string | null } } | null;
  }[]) {
    if (n.order_id) continue;
    const avulsa = n.extras_fiscais?.avulsa;
    const nome = (avulsa?.cliente_nome ?? "").trim();
    if (nome) pessoasAvulsas[n.id] = nome;
    else if (avulsa?.contato_id) contatosDeAvulsa.add(avulsa.contato_id);
  }
  if (contatosDeAvulsa.size > 0) {
    // Avulsa criada só com o vínculo do cadastro: o nome vem de lá.
    const { data: contatos } = await supabase
      .from("contacts")
      .select("id, name, display_name")
      .eq("organization_id", activeOrg.orgId)
      .in("id", [...contatosDeAvulsa]);
    const nomePorId = new Map(
      ((contatos ?? []) as unknown as { id: string; name: string | null; display_name: string | null }[]).map(
        (c) => [c.id, (c.display_name ?? c.name ?? "").trim()],
      ),
    );
    for (const n of (notas ?? []) as unknown as {
      id: string;
      extras_fiscais: { avulsa?: { contato_id?: string | null } } | null;
    }[]) {
      const id = n.extras_fiscais?.avulsa?.contato_id;
      if (!id || pessoasAvulsas[n.id]) continue;
      const nome = nomePorId.get(id);
      if (nome) pessoasAvulsas[n.id] = nome;
    }
  }

  // Cartas de correção (lista da aba de ações): o texto e a sequência saem
  // da mensagem `[n/20] ...`, lida na tela com `lerMensagemCarta`.
  //
  // A trilha é append-only (0378): a carta original fica `registrada_local` e
  // o retorno da SEFAZ é um evento `carta_correcao_resultado` separado. A lista
  // mostra UMA linha por carta — a original, com o desfecho mais recente.
  const cartasLista = consolidarCartas((cartas ?? []) as unknown as EventoDeCarta[]);

  const textos = {
    titulo: t("Notas fiscais"),
    subtitulo: t(
      "Emita a partir do pedido aprovado, concluído, faturado ou expedido e acompanhe o status.",
    ),
    abas: t("Abas das notas fiscais"),
    emitir: t("Emitir nota"),
    subtituloEmitir: t(
      "Gerar a NF-e a partir do pedido que já foi aprovado, concluído, faturado, expedido ou entregue.",
    ),
    escolherPedido: t("Pedido aprovado, concluído, faturado ou expedido"),
    selecione: t("Selecione…"),
    notas: t("Notas"),
    vazias: t("Nenhuma nota ainda"),
    semFaturados: t("Nenhum pedido aprovado, concluído, faturado ou expedido aguardando nota."),
    semConfig: t("Configure os dados fiscais abaixo antes de emitir."),
    config: t("Configuração fiscal"),
    serie: t("Série"),
    natureza: t("Natureza da operação"),
    cfop: t("CFOP padrão"),
    documento: t("CNPJ do emitente"),
    salvarConfig: t("Salvar configuração"),
    cancelar: t("Cancelar nota"),
    motivo: t("Motivo (obrigatório para autorizada)"),
    reemitir: t("Tentar de novo"),
    timeline: t("Histórico fiscal"),
    baixarXml: t("Baixar XML"),
    verDanfe: t("Ver DANFE"),
    verPedido: t("Ver pedido"),
    enfileirada: t("Nota enfileirada para emissão"),
    detalhe: t("Detalhe"),
    pendencias: t("pendência(s) encontrada(s) — corrija antes de emitir"),
    fila: t("Fila"),
    tentativa: t("tentativa"),
    semNumero: t("Sem número"),
    logradouro: t("Logradouro"),
    numeroEnd: t("Número"),
    bairro: t("Bairro"),
    municipio: t("Município"),
    codMun: t("IBGE do município"),
    ambiente: t("Ambiente"),
    homologacao: t("Homologação (testes)"),
    producao: t("Produção"),
    provedorFiscal: t("Emissor"),
    provedorStub: t("Rascunho (sem emissor)"),
    provedorSped: t("sped-nfe (sidecar)"),
    certPath: t("Certificado (.pfx no sidecar)"),
    certSenha: t("Senha do certificado"),
    certSenhaVazia: t("Vazio = mantém a atual"),
    total: t("Total"),
    // A natureza vem de `extras_fiscais.finalidade` (1/2/3/4) e é o que separa
    // venda de devolução no selo e na soma.
    venda: t("Venda"),
    devolucao: t("Devolução"),
    incluiDevolucao: t("inclui devolução"),
    devolveA: t("devolve a NF"),
    valor: t("Valor"),
    autorizadas: t("Autorizadas"),
    pendentes: t("Pendentes"),
    comErro: t("Com erro"),
    pendente: t("Pendente"),
    emitindo: t("Emitindo"),
    autorizada: t("Autorizada"),
    denegada: t("Denegada"),
    cancelada: t("Cancelada"),
    erro: t("Erro"),
    todos: t("Todos"),
    data: t("Data"),
    colunaDoc: t("Documento"),
    chaveAcesso: t("Chave de acesso"),
    status: t("Status"),
    acoes: t("Ações"),
    protocolo: t("Protocolo"),
    provedor: t("Provedor"),
    retornoSefaz: t("Retorno da SEFAZ"),
    buscarNota: t("Buscar nota…"),
    nenhumaNotaEncontrada: t("Nenhuma nota encontrada"),
    limparFiltros: t("Limpar filtros"),
    emitente: t("Emitente"),
    enderecoEmitente: t("Endereço do emitente"),
    emissaoSefaz: t("Emissão e SEFAZ"),
    certificado: t("Certificado"),
    avisoHomologacao: t("As notas deste ambiente são de teste e não têm validade fiscal."),
    operacao: t("Operação"),
    pessoa: t("Pessoa"),
    numNota: t("Nº Nota"),
    valorTotal: t("Valor total"),
    esteAno: t("Este ano"),
    esteMes: t("Este mês"),
    ultimos30: t("Últimos 30 dias"),
    tudo: t("Todo o período"),
    filtrandoPor: t("Filtrando por"),
    exportarCsv: t("Exportar CSV"),
    exportaXmls: t("Exporta XMLs"),
    cartaCorrecao: t("Carta de Correção"),
    correcao: t("Correção"),
    dicaCorrecao: t("Entre 15 e 1000 caracteres"),
    registrarCarta: t("Registrar carta"),
    registradaLocal: t("Registrada localmente"),
    inutilizarNum: t("Inutilizar numeração"),
    inutilizarFaixa: t("Inutilizar faixa"),
    notasInutilizadas: t("Notas inutilizadas"),
    nenhumaInutilizacao: t("Nenhuma inutilização ainda"),
    faixa: t("Faixa"),
    numInicial: t("Número inicial"),
    numFinal: t("Número final"),
    motivoSimples: t("Motivo"),
    dicaMotivo: t("Entre 15 e 255 caracteres"),
    ibpt: t("IBPT (imposto aproximado)"),
    semIbpt: t(
      "Consulte um NCM para ver o imposto aproximado. Sem tabela importada, baixe o CSV oficial do IBPT (http://200.161.144.113/ibpt/) e importe aqui.",
    ),
    sped: t("SPED Fiscal"),
    cfopsEq: t("CFOPs equivalentes"),
    nenhumaEquiv: t("Nenhuma equivalência ainda"),
    novaEquiv: t("Nova equivalência"),
    origem: t("Origem"),
    destino: t("Destino"),
    apagar: t("Apagar"),
    editar: t("Editar"),
    salvar: t("Salvar"),
    cancelarBtn: t("Cancelar"),
    ano: t("Ano"),
    mes: t("Mês"),
    gerarArquivo: t("Gerar arquivo"),
    rascunhoPva: t("Rascunho para conferência no PVA"),
    baixarArquivo: t("Baixar arquivo"),
    oQueFalta: t("O que falta"),
    itensLabel: t("Itens"),
    linhasLabel: t("Linhas"),
    manutencao: t("Manutenção da fila"),
    filaVazia: t("Fila vazia"),
    proxTentativa: t("Próxima tentativa"),
    entradas: t("Entradas"),
    buscarSefaz: t("Buscar na SEFAZ"),
    nenhumaEntrada: t("Nenhuma entrada ainda"),
    manifestar: t("Manifestar"),
    manifestadaOk: t("Manifestação registrada"),
    importarEntrada: t("Importar (estoque + pagar)"),
    importadaOk: t("Entrada importada"),
    ignorarEntrada: t("Ignorar"),
    ignoradaOk: t("Entrada ignorada"),
    fornecedor: t("Fornecedor"),
    duplicatas: t("Duplicatas da nota"),
    contasPagar: t("Contas a pagar geradas"),
    aguardarSefaz: t(
      "SEFAZ pediu pausa de 1h (nada novo ou consumo alto). Tente de novo mais tarde.",
    ),
    semXmlEntrada: t("Sem XML ainda — manifeste a nota e busque de novo para liberar os itens."),
    acoesFiscais: t("Ações fiscais"),
    transmitida: t("Transmitida"),
    registrada: t("Registrada"),
    processando: t("Processando"),
    concluido: t("Concluído"),
    cliente: t("Cliente"),
    buscarCliente: t("Buscar cliente por nome, telefone ou e-mail…"),
    clienteAvulso: t("ou digite o nome para cliente avulso"),
    modelo: t("Modelo"),
    modeloNfe: t("NF-e (55)"),
    modeloNfce: t("NFC-e (65)"),
    retransmitir: t("Retransmitir"),
    retransmitidoOk: t("Retransmissão concluída"),
    inutilizaNota: t("Inutiliza Nota"),
    numPuladas: t("Numerações puladas por série"),
    cartasCorrecao: t("Cartas de correção"),
    nenhumaCarta: t("Nenhuma carta de correção ainda"),
    sequencia: t("Sequência"),
    buscarCarta: t("Buscar carta…"),
    importarXmls: t("Importar XMLs"),
    importarXmlsAjuda: t(
      "Suba os XMLs (ou o ZIP) exportados do sistema antigo — Mercos, Odivix e afins. Cada nota entra com número, série, valor e protocolo.",
    ),
    importarXmlsNsu: t(
      "Por que não buscar no SEFAZ? A distribuição por NSU é da nota RECEBIDA: a SEFAZ não devolve ao emitente as notas que ele mesmo emitiu. A aba Entradas usa o NSU para as compras; o histórico de vendas entra pelo XML.",
    ),
    escolherXmls: t("Escolher XMLs ou ZIP"),
    ncm: t("NCM"),
    ex: t("EX"),
    consultarIbpt: t("Consultar"),
    importarIbpt: t("Importar tabela IBPT (CSV)"),
    importadaOkIbpt: t("Tabela IBPT importada"),
    semArquivoIbpt: t("Selecione o arquivo CSV do IBPT"),
    ncmInvalido: t("Informe um código com 4 a 16 dígitos"),
    nenhumaLinhaIbpt: t("Nenhum item para este código nesta UF"),
    impostoAproximado: t("Imposto aproximado"),
    vigencia: t("Vigência"),
    fonte: t("Fonte"),
    nacional: t("Nacional"),
    importado: t("Importado"),
    estadual: t("Estadual"),
    municipal: t("Municipal"),
  };

  const rotuloAba: Record<string, string> = {
    notas: textos.notas,
    entradas: textos.entradas,
    emitir: textos.emitir,
    acoes: textos.acoesFiscais,
    sped: textos.sped,
    config: textos.config,
  };

  // ── O ESTADO DA EMISSÃO, EM UMA FAIXA ────────────────────────────────────
  //
  // A tela abria direto na grade e nada dizia o que impedia a primeira nota.
  // Medido nesta instalação: numeração vazia, certificado recém-corrigido e
  // zero notas autorizadas — três informações que estavam em abas diferentes,
  // e a pessoa tinha de descobrir sozinha qual olhar primeiro. A faixa ordena
  // pelo que desbloqueia: configuração → numeração → certificado → notas.
  const notasLista = (notas ?? []) as unknown as NotaFiscal[];
  const autorizadas = notasLista.filter((n) => n.status === "autorizada").length;
  const comErro = notasLista.filter((n) => n.status === "erro" || n.status === "denegada").length;
  const emFila = notasLista.filter(
    (n) => n.status === "pendente" || n.status === "em_emissao",
  ).length;
  const comNotaViva = new Set(
    notasLista.filter((n) => n.status !== "cancelada").map((n) => n.order_id),
  );
  const aguardandoNota = faturadosComDestinatario.filter((p) => !comNotaViva.has(p.id)).length;
  const cfg = config as unknown as ConfigFiscalSalva | null;
  const certificadoPresente = await certificadoPresenteNoServidor(activeOrg.orgId);
  const pendenciasDaEmissao: { chave: string; texto: string; cta: string; href: string }[] = [];
  if (!cfg) {
    pendenciasDaEmissao.push({
      chave: "sem-config",
      texto: t("A configuração fiscal nunca foi preenchida — nenhuma nota pode sair."),
      cta: t("Configurar"),
      href: "?aba=config",
    });
  } else {
    if (!cfg.proximo_numero) {
      pendenciasDaEmissao.push({
        chave: "sem-numeracao",
        texto: t(
          "Numeração sem próximo número: a emissão fica bloqueada até você informar o último número do sistema anterior + 1.",
        ),
        cta: t("Informar número"),
        href: "?aba=config",
      });
    }
    if (!certificadoPresente) {
      pendenciasDaEmissao.push({
        chave: "sem-certificado",
        texto: t("Certificado A1 ausente no servidor — a SEFAZ recusa sem ele."),
        cta: t("Enviar certificado"),
        href: "?aba=config",
      });
    }
  }

  // O scroll é o `main` do shell; este wrapper é `h-full` e NÃO cresce com o
  // conteúdo, então padding aqui fica depois da caixa fixa, não no fluxo de
  // rolagem. A folga do dock mora no espaçador dentro do TabsContent de emitir.
  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <NexusPageHeader title={textos.titulo} subtitle={textos.subtitulo} />

      {/* A situação em quatro números. "A emitir" é porta para a aba de
          emissão; os outros três dizem onde a operação está. */}
      <div
        className="grid shrink-0 grid-cols-2 overflow-hidden rounded-2xl border border-border bg-surface shadow-xs 2xl:grid-cols-4"
        aria-label={t("Situação das notas fiscais")}
      >
        <div className="border-r border-b border-border px-3.5 py-3 sm:border-b-0">
          <p className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
            {t("A emitir")}
          </p>
          <p className="mt-0.5 flex items-baseline gap-2">
            {podeEmitir ? (
              <Link
                href="?aba=emitir"
                className="shrink-0 text-2xl font-semibold text-text tabular-nums underline-offset-4 hover:underline"
              >
                {aguardandoNota}
              </Link>
            ) : (
              <span className="shrink-0 text-2xl font-semibold text-text tabular-nums">
                {aguardandoNota}
              </span>
            )}
            <span className="min-w-0 truncate text-[11px] text-muted-foreground">
              {aguardandoNota === 1 ? t("pedido aguardando nota") : t("pedidos aguardando nota")}
            </span>
          </p>
        </div>
        <div className="border-b border-border px-3.5 py-3 sm:border-r sm:border-b-0">
          <p className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
            {t("Autorizadas")}
          </p>
          <p className="mt-0.5 text-2xl font-semibold text-success-fg tabular-nums">
            {autorizadas}
          </p>
          <p className="mt-1 text-[11px] text-text-subtle">{t("com protocolo da SEFAZ")}</p>
        </div>
        <div className="border-r border-border px-3.5 py-3">
          <p className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
            {t("Com erro")}
          </p>
          <p
            className={`mt-0.5 text-2xl font-semibold tabular-nums ${comErro > 0 ? "text-error-fg" : "text-text"}`}
          >
            {comErro}
          </p>
          <p className="mt-1 text-[11px] text-text-subtle">
            {comErro > 0 ? t("veja o motivo na grade") : t("nenhuma rejeitada")}
          </p>
        </div>
        <div className="px-3.5 py-3">
          <p className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
            {t("Na fila")}
          </p>
          <p className="mt-0.5 text-2xl font-semibold text-text tabular-nums">{emFila}</p>
          <p className="mt-1 text-[11px] text-text-subtle">
            {emFila > 0 ? t("aguardando o emissor") : t("fila vazia")}
          </p>
        </div>
      </div>

      {/* O que impede a emissão, na ordem em que desbloqueia. Some da tela
          quando não há pendência — aviso que fica para sempre vira paisagem. */}
      {pendenciasDaEmissao.length > 0 && podeConfigurar && (
        <ul className="shrink-0 space-y-2">
          {pendenciasDaEmissao.map((p) => (
            <li
              key={p.chave}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-warning/40 bg-warning-bg px-3.5 py-2.5"
            >
              <Warning size={16} className="shrink-0 text-warning-fg" aria-hidden />
              <p className="min-w-0 flex-1 text-xs leading-relaxed text-warning-fg">{p.texto}</p>
              <Button asChild size="sm" variant="outline">
                <Link href={p.href}>{p.cta}</Link>
              </Button>
            </li>
          ))}
        </ul>
      )}

      {/* `key` = o `?aba=` só troca de verdade se a `Tabs` REMONTAR: ela é
          uncontrolled (`defaultValue` vale só no mount), e a navegação
          client-side entre abas da MESMA rota (ex.: o push que o "Emitir nota"
          faz para `?aba=notas`) reconcilia sem remontar — a URL muda e a aba
          fica onde estava. A tecla força o mount novo com o valor da URL. */}
      <Tabs key={abaInicial} defaultValue={abaInicial} className="flex flex-1 flex-col">
        <SeletorDeAbas
          abas={abasVisiveis}
          atual={abaInicial}
          rotulos={rotuloAba}
          ariaLabel={textos.abas}
        />
        <TabsList
          aria-label={textos.abas}
          className="hidden w-full justify-start overflow-x-auto md:inline-flex"
        >
          {abasVisiveis.map((a) => (
            <TabsTrigger key={a} value={a}>
              {rotuloAba[a]}
              {a === "notas" && notasLista.length > 0 && (
                <span className="ml-1.5 text-[11px] text-text-subtle tabular-nums">
                  {notasLista.length}
                </span>
              )}
              {a === "emitir" && aguardandoNota > 0 && (
                <span className="ml-1.5 text-[11px] text-text-subtle tabular-nums">
                  {aguardandoNota}
                </span>
              )}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="notas" className="mt-4">
          <GradeNotas
            inicial={(notas ?? []) as unknown as NotaFiscal[]}
            totalNotas={totalNotas ?? null}
            pessoas={pessoas}
            pessoasAvulsas={pessoasAvulsas}
            operacaoPadrao={
              (config as unknown as { natureza_operacao?: string } | null)?.natureza_operacao ?? ""
            }
            ambientePadrao={
              (config as unknown as { ambiente?: string } | null)?.ambiente ?? "homologacao"
            }
            podeEmitir={podeEmitir}
            avisosIbscbs={avisosIbscbs}
            textos={textos}
          />
        </TabsContent>

        <TabsContent value="entradas" className="mt-4">
          <EntradasFiscais
            inicial={(entradas ?? []) as unknown as EntradaFiscal[]}
            pagaveisIniciais={(pagaveis ?? []) as unknown as Pagavel[]}
            podeSincronizar={podeEmitir}
            podeImportar={podeConfigurar}
            podeConferir={podeConfigurar}
            textos={textos}
          />
        </TabsContent>

        {podeEmitir && (
          <TabsContent value="emitir" className="mt-4">
            <EmitirNota
              // Só quem ainda NÃO tem nota viva. O pedido concluído no ERP
              // mantém o status depois de faturado aqui (o `faturado` do ERP é
              // outro fato), então sem este corte ele continuaria na lista
              // depois de emitido — e a segunda tentativa só devolveria 409.
              faturados={faturadosComDestinatario.filter((p) => !comNotaViva.has(p.id))}
              configInicial={config as unknown as Parameters<typeof EmitirNota>[0]["configInicial"]}
              textos={textos}
            />
            {/* FOLGA DO DOCK: o `main` é quem rola e o wrapper `h-full` não
                cresce; este espaçador dentro do conteúdo entra no fluxo de
                rolagem e garante que o botão de emitir pare acima da barra
                fixa em 390 (antes: base 825, dock em 787). */}
            <div aria-hidden data-testid="nfe-folga-dock" className="h-24 md:hidden" />
          </TabsContent>
        )}

        {podeEmitir && (
          <TabsContent value="acoes" className="mt-4">
            <AcoesFiscais
              configInicial={
                config as unknown as Parameters<typeof AcoesFiscais>[0]["configInicial"]
              }
              inutilizacoesIniciais={(inutilizacoes ?? []) as unknown as InutilizacaoSalva[]}
              cartasIniciais={cartasLista as CartaDeCorrecao[]}
              podeConfigurar={podeConfigurar}
              textos={textos}
            />
          </TabsContent>
        )}

        {(podeEmitir || podeConfigurar) && (
          <TabsContent value="sped" className="mt-4">
            <SpedFiscal
              equivalentesIniciais={(equivalentes ?? []) as unknown as CfopEquivalenteSalvo[]}
              podeConfigurar={podeConfigurar}
              textos={textos}
            />
          </TabsContent>
        )}

        {podeConfigurar && (
          <TabsContent value="config" className="mt-4">
            <ConfigFiscal
              configInicial={{
                ...(config as unknown as ConfigFiscalSalva),
                // `certificado_presente` não vem do SELECT: a verdade é o
                // arquivo existir em disco, e quem responde isso é a MESMA
                // função que a API usa (`certificadoPresenteNoServidor`).
                //
                // A tela lia só o texto do `certificado_path` e por isso
                // mostrava "certificado configurado" com o arquivo ausente —
                // o defeito inteiro. E a correção na API sozinha não chegava
                // aqui: esta página lê o banco direto, não passa pela rota.
                // Uma função, duas pontas que chamam.
                certificado_presente: certificadoPresente,
              }}
              textos={textos}
            />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
