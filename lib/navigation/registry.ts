import type { Icon as PhosphorIcon } from "@phosphor-icons/react";

import { ROLE_RANK, type Role } from "@/lib/auth/types";
import {
  Archive,
  Bell,
  BookOpen,
  Brain,
  Buildings,
  CalendarBlank,
  ChartBar,
  ChartLineUp,
  DeviceMobile,
  ClipboardText,
  ClockCountdown,
  ClockCounterClockwise,
  Eye,
  FileText,
  Flag,
  FlowArrow,
  Funnel,
  Gauge,
  Inbox,
  Kanban,
  Key,
  Lightbulb,
  ListChecks,
  Lock,
  MagnifyingGlass,
  MapPin,
  Megaphone,
  Package,
  Palette,
  PaperPlaneTilt,
  Plugs,
  PlugsConnected,
  PuzzlePiece,
  Receipt,
  Robot,
  ScalesSimple,
  ShieldCheck,
  ShoppingCart,
  Signpost,
  Storefront,
  Sun,
  Truck,
  UserCircle,
  Users,
  UsersThree,
  Wallet,
  WebhooksLogo,
} from "@/lib/ui/icons";

/**
 * Registro de navegação — a ÚNICA lista de destinos do app do tenant.
 *
 * Antes disto, três listas descreviam o mesmo conjunto e divergiam: `NAV_ITEMS`
 * no Sidebar, `LINKS` no hub de Configurações e `TABS` na área de IA. Sete telas
 * só eram alcançáveis por dentro da própria seção e uma não tinha link nenhum.
 *
 * Sidebar, hubs e a paleta ⌘K são PROJEÇÕES puras deste array — nenhum deles
 * decide o que existe, só desenha o que sai daqui. Tela nova aparece nos três
 * sem editar três arquivos, e `tests/unit/navegacao-completude.test.ts` reprova
 * o CI se uma rota nascer fora daqui.
 *
 * Doutrina: docs/doctrine/sistema-vivo.md — "por qual porta se chega até mim?"
 */

export type NavGroupId =
  | "visao"
  | "vendas"
  | "atendimento"
  | "ia"
  | "operacao"
  | "financeiro"
  | "fiscal"
  | "equipe"
  | "organizacao";

export interface NavGroup {
  id: NavGroupId;
  label: string;
  /**
   * Hub do grupo, quando ele tem telas demais para caber no sidebar.
   * O rótulo é declarado junto do href porque não é derivável: "Ver tudo em IA"
   * é útil, "Ver tudo em Organização" seria gratuito quando a tela já se chama
   * Configurações e o usuário a conhece por esse nome.
   */
  hub?: { href: string; label: string };
}

export interface NavDestination {
  href: string;
  label: string;
  /** Aparece no card do hub e é texto buscável no ⌘K. Nunca vazio. */
  description: string;
  icon: PhosphorIcon;
  group: NavGroupId;
  /** Obrigatória em grupo com hub — é o agrupamento por jornada dentro dele. */
  section?: string;
  /** Ausente = viewer. Ver a regra de escolha abaixo. */
  minRole?: Role;
  /** Ausente = só no hub. `true` = uso diário, sobe para o sidebar. */
  sidebar?: boolean;
  healthDot?: boolean;
}

/**
 * Grupos por OBJETIVO, na ordem de uso — NEXUS §19 (Sidebar):
 *
 *   Visão geral · Vendas · Atendimento · Inteligência · Operação ·
 *   Financeiro · Fiscal · Equipe · Configurações (rodapé)
 *
 * Os quatro primeiros são o dia a dia (do dono, do comercial, do operador e
 * da IA); Operação/Financeiro/Fiscal/Equipe são o back-office; Configurações
 * (era "Organização") fica fixa no rodapé.
 *
 * ORÇAMENTO DA DOBRA — medido, não estimado (§19 "a dobra é medida"):
 * medição real em 1280×900 (`tests/e2e/medir-dobra.spec.ts`) deu nav=763px e
 * o modelo `conteudo = 4 + 30·L + 25·H` (L = links do grupo rolável,
 * H = títulos), com a linha do item INTOCADA em 28px. Restrição
 * `12 + 30L + 25H ≤ 763` ⇒ `30L + 25H ≤ 751`. Com H = 8 títulos (Configurações
 * é rodapé, não conta): L ≤ 18. O menu antigo media 25 links + 5 títulos =
 * 879px contra 763px — FOLGA −116px, rolava; era por isso que o teste da dobra
 * passava vazia (org e2e inexistente ⇒ nav sem links). As 18 portas abaixo
 * dão 740px ⇒ FOLGA +23px.
 *
 * O que o §19 NÃO lista ficou de fora do sidebar (porta = hub do grupo ou
 * ⌘K), com a dobra medida como motivo: Indicadores, Desempenho, Relatórios,
 * Etapas do funil, Respostas rápidas, Agentes, Roteadores, Conexões,
 * Nuvemshop, Webhooks, Evolução da IA, Audit Log. Três INFIDOS, por terem
 * teste dedicado que decide: Agenda fica (papel de "porta do dia",
 * agenda-tela-do-produto); Funis = "Oportunidades" da §19 (label mantido);
 * a raiz de Financeiro = as quatro abas da §19 numa tela só (labels das abas
 * carregam os nomes §19). Dissolvidos: os grupos Canais e Análise (§19 não
 * os tem) — suas telas viraram seções do hub de Configurações e de
 * Inteligência.
 */
export const NAV_GROUPS: NavGroup[] = [
  { id: "visao", label: "Visão geral" },
  { id: "vendas", label: "Vendas" },
  { id: "atendimento", label: "Atendimento" },
  { id: "ia", label: "Inteligência", hub: { href: "/app/ai", label: "Ver tudo em IA" } },
  { id: "operacao", label: "Operação" },
  { id: "financeiro", label: "Financeiro" },
  { id: "fiscal", label: "Fiscal" },
  { id: "equipe", label: "Equipe" },
  {
    id: "organizacao",
    label: "Configurações",
    hub: { href: "/app/settings", label: "Configurações" },
  },
];

/**
 * Grupo cujo hub vive no RODAPÉ fixo do sidebar, fora da área que rola.
 *
 * Medido em tela (1280×768, o notebook comum): com todos os grupos na área
 * rolável, o conteúdo dava 1019px contra 663px visíveis — Configurações ficava
 * fora da dobra em TODAS as alturas testadas, inclusive 1080px. É o item que
 * mais se procura quando não se acha algo; deixá-lo dependendo de scroll
 * recriaria, em outra forma, o problema que esta reorganização veio resolver.
 */
export const GRUPO_NO_RODAPE: NavGroupId = "organizacao";

/** Href interno da Expedição (tela antiga). O menu pode sobrescrevê-lo. */
export const HREF_EXPEDICAO_INTERNO = "/app/expedicao";

/** O destino Expedição pode apontar para a zona (URL configurada no servidor). */
export function comHrefExpedicao(d: NavDestination, expedicaoHref?: string): NavDestination {
  if (!expedicaoHref || d.href !== HREF_EXPEDICAO_INTERNO || expedicaoHref === d.href) return d;
  return { ...d, href: expedicaoHref };
}

/** `true` para href absoluto http(s) — hoje só o item Expedição com a zona ativa. */
export function ehHrefExterno(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

/**
 * Href usado para decidir o estado ativo do menu. O item Expedição pode levar
 * à zona, mas continua ativo quando a pessoa está na tela interna `/app/expedicao`.
 */
export function hrefParaAtivo(href: string): string {
  return ehHrefExterno(href) ? HREF_EXPEDICAO_INTERNO : href;
}

/**
 * Como `minRole` foi escolhido — medido tela a tela, não estimado:
 *
 *   1. A página redireciona por papel?  → usa esse papel. Assim a navegação
 *      nunca mostra um link que morre em /403.
 *   2. Não redireciona, mas a navegação antiga já filtrava? → mantém o filtro
 *      antigo, para esta mudança reorganizar sem alterar quem vê o quê.
 *   3. Nenhum dos dois → viewer.
 *
 * `ROLE_RANK` só distingue papel dentro do tenant; capacidade interna da tela
 * (`canShare` em Respostas rápidas, `canCompare` em Desempenho) NÃO é porta
 * fechada e por isso não vira `minRole`.
 */
export const NAV_DESTINATIONS: NavDestination[] = [
  // ---- Visão geral — a mesa do dono: onde o dia começa ----
  {
    // A porta de entrada é o painel de Indicadores (pedido do dono,
    // 2026-12-03): `/app` monta o MESMO componente de `/app/indicadores`, sem
    // redirect, para o endereço continuar `/app`. O logo do topo também aponta
    // para cá. ⚠️ href "/app" é prefixo de TODO caminho do tenant: o `isActive`
    // do Sidebar trata esta rota com igualdade exata.
    href: "/app",
    label: "Indicadores",
    description: "Evolução de venda, carteira e positivação do mês, ranking e curva ABC.",
    icon: ChartLineUp,
    group: "visao",
    sidebar: true,
  },
  {
    // NEXUS §21/§19: "o que preciso fazer agora?" — tarefas, follow-ups e
    // recomendações num lugar só. A §19 o lista em VISÃO GERAL (não em
    // Atendimento), porque é a tela de quem decide o dia, não de quem atende
    // o telefone. Portas: este item e o ⌘K; a landing pós-login continua
    // sendo o Dashboard.
    href: "/app/meu-dia",
    label: "Meu Dia",
    description: "Sua linha do tempo de hoje: tarefas, agenda, mensagens e follow-ups.",
    icon: Sun,
    group: "visao",
    sidebar: true,
  },
  {
    // Link direto do mesmo painel que agora mora em `/app`. Fica fora do
    // sidebar (a porta principal é a home) e serve a links salvos e ao ⌘K.
    href: "/app/indicadores",
    label: "Painel de Indicadores",
    description: "Link direto do painel que abre em /app.",
    icon: ChartLineUp,
    group: "visao",
  },
  {
    // Global Search (§17): a PÁGINA de resultados — a paleta ⌘K é a
    // abreviação, esta é a tela completa, com navegação e as seis entidades do
    // `lib/busca/global` lado a lado. §19 não a lista no sidebar e a dobra
    // medida (18 links + 8 títulos = 744px de 763px) não comporta mais uma
    // porta: a porta é o ⌘K, o botão "Buscar…" do topo e o Enter dentro da
    // própria busca.
    href: "/app/busca",
    label: "Busca",
    description:
      "Resultados da busca global: telas, conversas, clientes, pedidos, leads, produtos e títulos.",
    icon: MagnifyingGlass,
    group: "visao",
  },

  // ---- Atendimento — onde o operador passa o dia ----
  {
    href: "/app/inbox",
    label: "Inbox",
    description: "As conversas de WhatsApp, com você e a IA atendendo lado a lado.",
    icon: Inbox,
    group: "atendimento",
    sidebar: true,
  },
  {
    href: "/app/radar",
    label: "Radar",
    description: "Quem esfriou e ainda está aberto — o que corre risco de morrer sem resposta.",
    icon: ClockCountdown,
    group: "atendimento",
    sidebar: true,
  },
  {
    // §19 (ATENDIMENTO): terceiro item do grupo na ordem da spec — Inbox,
    // Radar, Follow-ups. Era tela do hub de IA; vira item de sidebar com o
    // minRole manager que sempre teve (o grupo de hub perde um card da
    // jornada "Montar o agente" — sem prejuízo: o hub é inventário completo,
    // e o card também aparece no ⌘K).
    href: "/app/ai/followups",
    label: "Follow-ups",
    description: "Como o agente retoma uma conversa que esfriou, para nenhuma morrer no silêncio.",
    icon: FlowArrow,
    group: "atendimento",
    minRole: "manager",
    sidebar: true,
  },
  {
    // Entra em "atendimento", e não em "organizacao", porque a Agenda é onde o
    // dia acontece e não onde ele se configura: quem atende abre isto de manhã
    // junto com o Inbox. Os TIPOS de agendamento — que são configuração de
    // verdade — foram para Configurações, como este comentário previa: ver
    // `/app/settings/tenant/agenda` no grupo "organizacao".
    //
    // ⚠️ ESTA FRASE ESTAVA VENCIDA: dizia "a disponibilidade ainda não tem tela",
    // e tem — é a aba "Atendimento" de `/app/team`, com editor de fuso e janelas
    // (`app/app/team/_components/AttendantsClient.tsx`). Ela chegou a custar uma
    // investigação inteira: quem leu isto aqui concluiu que faltava construir a
    // tela, quando o que faltava era o CAMINHO até ela. O aviso da Agenda agora
    // aponta para `/app/team?aba=atendimento`.
    //
    // §19 INFIDO: a Agenda não está na lista da §19, e entra mesmo assim. É a
    // "porta do dia" (a doutrina do Hub: onde o dia acontece é diferente de onde
    // ele se configura), e tem teste e2e dedicado clicando nela no menu
    // (`agenda-tela-do-produto.spec.ts`). O que cedeu na dobra medida foi as
    // Etapas do funil, que passou para o hub de Configurações.
    href: "/app/agenda",
    label: "Agenda",
    description: "O que está marcado, com quem, e quem atende — seu e da equipe.",
    icon: CalendarBlank,
    group: "atendimento",
    sidebar: true,
  },
  {
    // Renomeado de "Templates": estes são scripts do atendente, consumidos pelo
    // Composer do inbox. O nome "Templates" fica livre para os da Meta (HSM),
    // onde é o termo técnico correto.
    //
    // §19: "Respostas rápidas" não está na lista — SEM sidebar (a dobra medida
    // é o motivo, junto com Indicadores/Agentes/Roteadores). As portas são o
    // composer do Inbox (a tela que consome o conteúdo) e o ⌘K.
    href: "/app/templates",
    label: "Respostas rápidas",
    description: "Scripts salvos para responder mais rápido, seus ou da equipe.",
    icon: FileText,
    group: "atendimento",
  },

  // ---- Vendas — o funil ----
  {
    // ATT.txt Fase 2: o coração comercial. §19 o primeiro de VENDAS — pedido
    // nasce do funil e da conversa, não é configuração.
    href: "/app/pedidos",
    label: "Pedidos",
    description:
      "Os pedidos da loja, com origem (IA, vendedor, WhatsApp, B2B) e status do ciclo comercial.",
    icon: Receipt,
    group: "vendas",
    sidebar: true,
  },
  {
    href: "/app/contacts",
    label: "Clientes",
    description: "Seus clientes e o histórico de cada um.",
    icon: Users,
    group: "vendas",
    sidebar: true,
  },
  {
    // Aba dentro de Clientes (`/app/contacts/carteira`), não item novo de
    // sidebar: "Carteira de Clientes" é a lista operacional por cidade/UF.
    // Sem `sidebar` para não duplicar a porta de Clientes; aparece no ⌘K.
    href: "/app/contacts/carteira",
    label: "Carteira de Clientes",
    description:
      "Clientes agrupados por cidade/UF, com status de contato, última tentativa e próxima ação.",
    icon: MapPin,
    group: "vendas",
  },
  {
    // A fila de decisão humana que nasceu da 0355: o sistema mostra os grupos
    // que NÃO funde sozinho (mesmo nome + cidade, sem CNPJ, com histórico) e o
    // gestor escolhe o vencedor. Sem sidebar — a dobra do grupo Vendas é
    // medida, e a porta principal é o botão dentro de Clientes; aqui é o ⌘K.
    // A leitura é agent+ (a fila é visível para quem atende); fundir e
    // descartar são manager porque repontam pedido e não voltam sozinhos.
    href: "/app/clientes/duplicados",
    label: "Clientes duplicados",
    description:
      "Fichas com o mesmo nome e cidade que esperam decisão: fundir nesta ou não é a mesma pessoa.",
    icon: UsersThree,
    group: "vendas",
    minRole: "agent",
  },
  {
    // Correção de UF: tela de trabalho do gestor, sem sidebar (a dobra de
    // Vendas é medida). A porta principal é o botão em Clientes e o ⌘K. As
    // rotas manager fazem o ensaio, a aplicação em lote e a reversão.
    href: "/app/clientes/corrigir-uf",
    label: "Corrigir UF dos clientes",
    description:
      "Ensaio a seco, correção de UF em lote e reversão do que foi alterado.",
    icon: MapPin,
    group: "vendas",
    minRole: "manager",
  },
  {
    // ⚠️ Esta tela nasceu porque a FERRAMENTA já existia sem ela. O agente de IA
    // vinha com "procurar produto na loja" ligada por padrão, lendo uma tabela
    // que ninguém nunca preencheu — e o efeito não era silêncio: era o agente
    // respondendo "não tenho nada com esse nome" para uma loja de estoque cheio.
    //
    // Fica no grupo de VENDAS, e não em Configurações, porque consultar preço é
    // trabalho de quem ATENDE, todo dia — diferente de "tipos de agendamento",
    // que se configura uma vez.
    href: "/app/products",
    label: "Produtos",
    description: "O catálogo da loja, com o preço que o atendente de IA responde.",
    icon: Storefront,
    group: "vendas",
    sidebar: true,
  },
  {
    // Catálogo impresso: a prévia e o download consomem a MESMA rota/PDF.
    // Sem sidebar (doutrina da dobra) — a entrada fica no hub de Vendas.
    href: "/app/products/catalogo-pdf",
    label: "Catálogo em PDF",
    description: "Monte e baixe o catálogo de produtos em PDF, sem preços.",
    icon: FileText,
    group: "vendas",
  },
  {
    // ⚠️ ERA "Kanban", e a URL continua sendo. O nome saiu da interface porque o
    // produto tinha CINCO vocabulários para a mesma coisa — "Kanban" no menu,
    // "Pipelines" no título desta tela, "Funis" no menu ao lado, "funil" em todo
    // o corpo dela e "quadro" no onboarding inteiro. Três deles no mesmo
    // viewport: o <h1> dizia "Pipelines", o estado vazio dizia "Sem pipelines
    // configurados" e o botão embaixo dizia "Criar meu primeiro funil".
    //
    // Ficou "Funis" porque é o que esta tela É: a lista dos funis, de onde se
    // abre o quadro de cada um. "Pipeline" é palavra de quem construiu o
    // sistema; "funil de vendas" é palavra de quem vende.
    //
    // §19 INFIDO: chama "Oportunidades" na lista do sidebar. Mantém "Funis" —
    // é o nome que a tela já é, com teste e2e exigindo-o por extenso, e o
    // vocabulário do dono de PME; renomear sem decisão explícita do dono seria
    // inventar regra de produto. A ordem física do array É a ordem do menu:
    // Pedidos, Clientes, Produtos, Oportunidades — a da §19.
    href: "/app/kanban",
    label: "Funis",
    description: "Seus funis de venda — clique em um para abrir o quadro de clientes.",
    icon: Kanban,
    group: "vendas",
    sidebar: true,
  },
  {
    // 0226: o "quanto cada vendedor leva" com Dar Baixa. O dono pergunta todo
    // mês — §19 o põe em EQUIPE, ao lado de quem compõe a comissão.
    href: "/app/comissoes",
    label: "Comissões",
    description: "Comissão por pedido no mês, com baixa do que já foi pago.",
    icon: ChartBar,
    group: "equipe",
    sidebar: true,
  },
  {
    // Títulos: consulta eventual de cobrança — SEM sidebar (§19: a dobra é
    // medida, e o grupo FINANCEIRO tem UMA porta rolável). Virou aba do
    // Financeiro (S100 4e): a porta é o ⌘K e esta rota redireciona para
    // /app/financeiro?aba=titulos, preservando links salvos.
    href: "/app/titulos",
    label: "Títulos",
    description: "Contas a receber por vencimento, derivadas dos pedidos faturados.",
    icon: ClockCountdown,
    group: "financeiro",
  },
  {
    // §19: consulta eventual (doutrina da dobra, como Recuperação) — sem
    // sidebar; porta no ⌘K e no grupo FISCAL.
    href: "/app/faturamento",
    label: "Faturamento",
    description: "Pedidos faturados com a NF vinculada.",
    icon: Archive,
    group: "fiscal",
  },
  {
    // FINANCEIRO — §19 lista o grupo com QUATRO portas ("Contas a Pagar",
    // "Contas a Receber", "Cobranças", "Fluxo de Caixa"), e esta tela as tem
    // como abas. Rotas finas por aba (§19 literal) virariam 4×30px sem ganho
    // de descoberta; a tela-com-abas entrega as quatro atrás de um link —
    // decisão registrada no handoff (passo 5). O rótulo do link é a primeira
    // porta da lista.
    href: "/app/financeiro",
    label: "Contas a Receber",
    description:
      "O financeiro inteiro: contas a receber, pagar, cobranças e fluxo de caixa, com conciliação pedido × NF.",
    icon: Wallet,
    group: "financeiro",
    sidebar: true,
  },
  {
    // O "detalhar carteira" do Mercos: cada cliente na sua situação, com
    // última compra e dias parado. Sem sidebar (doutrina da dobra): a porta
    // é o ⌘K e o donut do Indicadores.
    href: "/app/carteira",
    label: "Carteira",
    description: "Clientes por situação — ativos, inativos e prospects.",
    icon: Users,
    group: "vendas",
  },
  {
    // Rotina do vendedor externo (visitas, check-in, atividades). Sem sidebar
    // (§19 não a lista; dobra medida): a porta é o ⌘K.
    href: "/app/tarefas",
    label: "Tarefas",
    description: "Visitas agendadas, check-in e atividades realizadas.",
    icon: ClockCountdown,
    group: "vendas",
  },
  {
    // Estoque (NEXUS §46): saldo, razão de movimentações e sugestão de
    // recomposição. OPERAÇÃO na §19 — e a ordem física É a da spec: Estoque,
    // Compras, Expedição.
    href: "/app/estoque",
    label: "Estoque",
    description: "Saldo dos produtos, movimentações e sugestão de compra.",
    icon: Package,
    group: "operacao",
    sidebar: true,
  },
  {
    // Compras (NEXUS §47): a §19 a lista em OPERAÇÃO, e a entrada no sidebar
    // vem com ela — a promessa do comentário antigo, cumprida.
    href: "/app/compras",
    label: "Compras",
    description: "Pedidos de compra aos fornecedores e quem os fornece.",
    icon: ShoppingCart,
    group: "operacao",
    sidebar: true,
  },
  {
    // ATT.txt Fase 3: transporte próprio. §19 o lista em OPERAÇÃO — expedir é
    // back-office: acontece depois da venda, no galpão.
    href: "/app/expedicao",
    label: "Expedição",
    description: "Cargas do transporte próprio, romaneio e controle de entregas.",
    icon: Truck,
    group: "operacao",
    sidebar: true,
  },
  {
    // Frota (F5/VRPTW): a entidade que dá contra o que comparar peso e volume.
    // SEM sidebar — a dobra em 900px é medida e Operação já tem três portas no
    // sidebar (§19). A porta principal é o cabeçalho da Expedição (é de lá que
    // se sente falta de veículo cadastrado) e o ⌘K; o registro garante que a
    // rota não nasça órfã.
    href: "/app/frota",
    label: "Frota",
    description: "Veículos e motoristas, com capacidade de carga e jornada.",
    icon: Signpost,
    group: "operacao",
  },
  {
    // Sentinel (0313): saúde do produto em ocorrências. SEM sidebar pelo mesmo
    // motivo da Frota — a dobra é medida e Operação já tem três portas. A porta
    // é o ⌘K (que lê deste registro) e o deep link de cada ocorrência.
    href: "/app/sentinel",
    label: "Sentinel",
    description: "Inconsistências de fiscal, operação, financeiro e campanha com evidência e causa.",
    icon: ShieldCheck,
    group: "operacao",
  },
  {
    // Campanha: o trabalho de falar com a base. Duas subtelas — a campanha por
    // região (cliente que já comprou nas cidades escolhidas, por número não
    // oficial) e a prospecção B2B (empresa nova por região/categoria). Uma
    // tela, duas portas: a dobra em 900px agradece e o trabalho do dia começa
    // no mesmo lugar.
    href: "/app/campanhas",
    label: "Campanha",
    description: "Campanhas para clientes e prospecção de empresas novas.",
    icon: Megaphone,
    group: "vendas",
    sidebar: true,
  },
  {
    // Laboratório (0265): as 6 personas testam a campanha antes dela falar
    // com gente de verdade. SEM sidebar (mesmo precedente da Venda
    // Automática: dobra medida); a porta é o ⌘K — que lê deste registro.
    href: "/app/laboratorio",
    label: "Laboratório",
    description: "Teste a campanha com clientes simulados antes de ativar.",
    icon: Eye,
    group: "vendas",
  },
  {
    // Venda Automática (spec 18): o Radar vira fila, a fila vira conversa.
    // Campanha com cota diária, janela de horário e follow-up — e a IA só
    // fala dentro do que a campanha permite. SEM sidebar (§19: a dobra é
    // medida, 18 portas roláveis — link novo entra só se outro sair); a
    // porta é o botão "Criar venda automática" no Radar e o ⌘K — mesmo
    // precedente de Carteira e Tarefas (§19: fora do sidebar, dobra medida).
    href: "/app/venda-automatica",
    label: "Venda Automática",
    description: "Campanhas de abordagem automática com cota, janela e follow-up.",
    icon: PaperPlaneTilt,
    group: "vendas",
  },
  {
    // MÓDULO DE ENTRADA: as treze telas de NF-e recebidas. Fica no ⌘K e no
    // cabeçalho de `/app/notas`; a porta do sidebar é a EMISSÃO, abaixo — foi
    // o que o cliente procurou em "Notas fiscais" e não achou (o clique caía
    // aqui, no recebimento, que estava vazio).
    href: "/app/fiscal",
    label: "NF-e recebidas",
    description:
      "Receba as NF-e emitidas contra o CNPJ, manifeste, confira e importe para estoque e financeiro.",
    icon: Receipt,
    group: "fiscal",
  },
  {
    // EMISSÃO: a porta do sidebar. É o uso diário — emitir, acompanhar a
    // SEFAZ, baixar XML/DANFE — e o recebimento é visita ocasional.
    href: "/app/notas",
    label: "Notas fiscais",
    description: "Emita, acompanhe o status na SEFAZ e baixe XML e DANFE.",
    icon: Archive,
    group: "fiscal",
    sidebar: true,
  },
  {
    href: "/app/fiscal/notas",
    label: "Todas as notas de entrada",
    description: "O inventário completo das NF-e recebidas, com filtro por emitente, CNPJ e chave.",
    icon: FileText,
    group: "fiscal",
    section: "Recebimento",
  },
  {
    href: "/app/fiscal/pendentes",
    label: "Pendentes de conferência",
    description: "A fila que precisa zerar: notas que chegaram e ainda não foram aprovadas.",
    icon: ListChecks,
    group: "fiscal",
    section: "Recebimento",
  },
  {
    href: "/app/fiscal/xml",
    label: "XML recebidos",
    description: "Notas com o XML completo disponível para download e importação.",
    icon: FileText,
    group: "fiscal",
    section: "Recebimento",
  },
  {
    href: "/app/fiscal/resumos",
    label: "Resumos de notas",
    description: "Notas que a SEFAZ já sinalizou mas ainda não têm XML completo — o que falta manifestar.",
    icon: ClipboardText,
    group: "fiscal",
    section: "Recebimento",
  },
  {
    href: "/app/fiscal/manifestacoes",
    label: "Manifestação do destinatário",
    description: "Ciência, confirmação, recusa e não realizada, com protocolo e retorno da SEFAZ.",
    icon: ClipboardText,
    group: "fiscal",
    section: "Recebimento",
  },
  {
    href: "/app/fiscal/fornecedores",
    label: "Fornecedores das notas",
    description: "Quem emitiu as NF-e, com IE, volume comprado e a última nota.",
    icon: Users,
    group: "fiscal",
    section: "Cadastros",
  },
  {
    href: "/app/fiscal/produtos",
    label: "Produtos das notas",
    description: "Os itens recebidos, com NCM, CFOP, quantidade e impostos.",
    icon: Package,
    group: "fiscal",
    section: "Cadastros",
  },
  {
    href: "/app/fiscal/eventos",
    label: "Cancelamentos e eventos",
    description: "Cancelamentos, cartas de correção e manifestações recebidas pela distribuição.",
    icon: ClockCounterClockwise,
    group: "fiscal",
    section: "Cadastros",
  },
  {
    href: "/app/fiscal/relatorios",
    label: "Relatórios de entradas",
    description: "Compras, impostos e pendências do período, com a mesma soma do banco.",
    icon: ChartBar,
    group: "fiscal",
    section: "Fechamento",
  },
  {
    href: "/app/fiscal/sincronizacoes",
    label: "Histórico de sincronização",
    description: "Cada consulta à SEFAZ, com NSU de saída, de chegada e o motivo da falha.",
    icon: ClockCounterClockwise,
    group: "fiscal",
    section: "Fechamento",
  },
  {
    href: "/app/fiscal/configuracoes",
    label: "Configurações fiscais",
    description: "CNPJ, UF, certificado A1 e o ritmo da sincronização de notas de entrada.",
    icon: ScalesSimple,
    group: "fiscal",
    section: "Fechamento",
    minRole: "manager",
  },
  {
    // ATT.txt Fase 4: recuperação. §19 não a lista — SEM sidebar; a porta é o
    // alerta do Dashboard ("clientes sumidos"), o briefing de indicadores e o
    // ⌘K. A rota virou REDIRECIONAMENTO na fusão com o Radar (S100): o href
    // fica como está porque `navegacao-completude` exige href ∈ rota em disco
    // (match exato) — e é o redirect que entrega o usuário na tela
    // `/app/radar/recuperacao` (antes, na âncora `#radar-recuperacao` da
    // landing do Radar).
    href: "/app/recuperacao",
    label: "Recuperação",
    description: "Quem comprava e parou, por ordem de prioridade — com ação direta.",
    icon: ClockCountdown,
    group: "vendas",
  },
  {
    // A promessa que o comentário da Agenda fazia desde que ela nasceu. Aqui se
    // decide O QUE se pode marcar, quanto dura e quem atende — e é isto que a
    // tela de marcar e o agente de IA oferecem ao cliente.
    //
    // Nasceu porque a `calendar_event_types` tinha dez categorias no CHECK,
    // duração, buffers e antecedência mínima, e NÃO havia como criar ou editar
    // um tipo por lugar nenhum: a organização recebia três semeados e ficava com
    // eles para sempre.
    href: "/app/settings/tenant/agenda",
    label: "Tipos de agendamento",
    description: "O que se pode marcar, quanto dura, onde acontece e quem atende.",
    icon: CalendarBlank,
    group: "organizacao",
    // "Sua empresa", junto de Atendimento e Empresa: é configuração do NEGÓCIO,
    // não da conta de quem está logado. O gate `navegacao-registry` cobra a
    // seção em todo grupo que tem hub, e sem ela o destino não aparece no hub.
    section: "Sua empresa",
    // SEM `sidebar`, como as outras DEZ entradas de "organizacao": este grupo
    // tem hub, e se chega às telas dele por "Configurações". Eu tinha posto
    // `sidebar: true` e a cerca reprovou dizendo "a tela existe e não tem porta
    // na navegação" — a porta existia, era outra.
  },
  {
    // Estava enterrado em Configurações e ninguém sabia que existia — o achado
    // que originou esta reorganização. A URL não muda; só o lugar na navegação.
    //
    // ⚠️ ERA "Funis", nome que ele DISPUTAVA com o destino acima: os dois
    // listavam as mesmas linhas de `crm_pipelines`, lado a lado no mesmo grupo,
    // com nomes que não diziam qual servia para quê. A diferença real é o VERBO,
    // e é ela que o nome carrega agora: lá se ABRE o funil, aqui se CONFIGURA o
    // que ele significa.
    //
    // §19: a lista não tem Etapas, e a dobra medida (−116px no menu antigo;
    // 18 links + 8 títulos = 744px de 763px no novo) não comportava mantê-la.
    // De volta ao hub de Configurações — que agora É um hub, com seção própria,
    // a um clique do rodapé fixo. O que sobrevive do achado original é o que
    // importa: FUNIS (o uso, o dia a dia) continua no sidebar, sem passar por
    // Configurações; a CONFIGURAÇÃO das colunas é tarefa ocasional, e o e2e
    // `navegacao.spec.ts` acompanhou a porta nova (hub → card → tela).
    href: "/app/settings/tenant/pipelines",
    label: "Etapas do funil",
    description: "As colunas de cada funil, o vocabulário do negócio e os motivos de perda.",
    icon: Funnel,
    group: "organizacao",
    minRole: "manager",
    section: "Sua empresa",
  },
  {
    // Forma (meio de pagamento + tPag oficial) e prazo (vencimento) são coisas
    // diferentes e vivem em seções distintas da tela. A migration 0334 substitui
    // a lista fixa de três prazos que antes se chamava "formas de pagamento".
    href: "/app/settings/tenant/formas-pagamento",
    label: "Formas e condições de pagamento",
    description:
      "Meio de pagamento com o código da NF-e, prazo de vencimento e as condições usadas no pedido.",
    icon: Receipt,
    group: "organizacao",
    minRole: "manager",
    section: "Sua empresa",
  },

  // ---- Inteligência — montar, ensinar, acompanhar (100% hub) ----
  {
    // §19: Agentes não está na lista — SEM sidebar (a dobra medida é o motivo).
    // O grupo INTELIGÊNCIA é o primeiro hub-only do menu: nenhum item rola no
    // sidebar, só o link "Ver tudo em IA". Agentes continua a primeira tela da
    // jornada "Montar o agente" lá dentro.
    href: "/app/ai/agents",
    label: "Agentes",
    description: "Quem atende por você: instruções, modelo, ferramentas e publicação.",
    icon: Robot,
    group: "ia",
    section: "Montar o agente",
    minRole: "manager",
  },
  {
    // §19 não lista Roteadores — SEM sidebar (mesma medição de Agentes).
    href: "/app/ai/routers",
    label: "Roteadores",
    description: "Qual agente pega qual conversa, e quando o humano assume.",
    icon: Signpost,
    group: "ia",
    section: "Montar o agente",
    minRole: "manager",
  },
  {
    href: "/app/ai/credentials",
    label: "Credenciais",
    description: "A chave do provedor de IA que os agentes usam para pensar.",
    icon: Key,
    group: "ia",
    section: "Montar o agente",
    minRole: "manager",
  },
  {
    // O sistema chama modelo em 23 lugares e, até esta tela, a escolha vivia
    // espalhada por três pilhas de código e sete variáveis de ambiente — não
    // havia onde responder "quem usa IA aqui, e com qual chave?".
    href: "/app/ai/providers",
    label: "Provedores",
    description: "Qual inteligência atende cada parte do sistema — e o que acontece se ela falhar.",
    icon: Plugs,
    group: "ia",
    section: "Montar o agente",
    minRole: "manager",
    // SEM `sidebar: true`, como TODAS as telas deste grupo (é 100% hub, §19).
    // Configurar provedor é tarefa de poucas vezes; o caminho é o hub
    // "Ver tudo em IA", igual a Credenciais, Conhecimento, Memória e Skills.
  },
  {
    href: "/app/ai/knowledge/sources",
    label: "Conhecimento",
    description: "Os materiais que o agente consulta antes de responder sobre o seu negócio.",
    icon: BookOpen,
    group: "ia",
    section: "Ensinar o agente",
    minRole: "manager",
  },
  {
    href: "/app/ai/memory",
    label: "Memória",
    description: "O que o agente já aprendeu sobre a sua operação e reaproveita.",
    icon: Brain,
    group: "ia",
    section: "Ensinar o agente",
    minRole: "manager",
  },
  {
    href: "/app/ai/skills",
    label: "Skills",
    description: "As ações que o agente pode executar sozinho durante o atendimento.",
    icon: PuzzlePiece,
    group: "ia",
    section: "Ensinar o agente",
    minRole: "manager",
  },
  {
    href: "/app/ai/cases",
    label: "Casos",
    description: "Os atendimentos que o agente conduziu, do início ao desfecho.",
    icon: ClipboardText,
    group: "ia",
    section: "Acompanhar o agente",
    minRole: "agent",
  },
  {
    href: "/app/ai/inbox",
    label: "Alertas",
    description: "O que a IA encontrou e precisa de uma decisão sua.",
    icon: Flag,
    group: "ia",
    section: "Acompanhar o agente",
  },
  {
    // Órfã: nenhum lugar do app linkava para cá. O flywheel gerava propostas de
    // melhoria do agente e a fila só era vista por quem soubesse a URL.
    href: "/app/ai/proposals",
    label: "Propostas",
    description: "Melhorias que a IA sugere para si mesma, esperando sua decisão.",
    icon: Lightbulb,
    group: "ia",
    section: "Acompanhar o agente",
  },
  {
    // NEXUS FASE 10: o Decision Log com Aprovar/Recusar — ações que o
    // vendedor autônomo propôs, com motivo, dados e política.
    href: "/app/ai/decisoes",
    label: "Decisões",
    description:
      "Passos críticos do Operador e ações propostas pela IA esperando a sua decisão, e o que já foi decidido.",
    icon: Flag,
    group: "ia",
    section: "Acompanhar o agente",
    minRole: "manager",
  },
  {
    // A tela de Uso responde "quanto gastei". Esta responde a pergunta que não
    // tinha lugar nenhum: "o agente parou de responder, o que aconteceu?".
    // Antes da migration 0128 ela seria impossível de construir com honestidade
    // — llm_calls só registrava sucesso.
    href: "/app/ai/runs",
    label: "Execuções",
    description: "O que a IA fez — e, quando falhou, o que aconteceu e o que fazer.",
    icon: ListChecks,
    group: "ia",
    section: "Acompanhar o agente",
    minRole: "manager",
    // Idem: fora da sidebar para o menu não passar da dobra. Quem vem para cá
    // está diagnosticando, e chega pelo hub ou pelo link do aviso na Central.
  },
  {
    href: "/app/ai/usage",
    label: "Uso e orçamento",
    description: "Quanto a IA consumiu e qual é o teto de gasto do mês.",
    icon: Gauge,
    group: "ia",
    section: "Acompanhar o agente",
    minRole: "manager",
  },
  {
    // NEXUS §56: o painel do gestor — decisões, oportunidades, follow-ups
    // e orçamento num lugar só. Sem sidebar (doutrina da dobra).
    href: "/app/ai/controle",
    label: "Controle de IA",
    description: "O que a IA propôs, decidiu, acompanha e consumiu.",
    icon: Gauge,
    group: "ia",
    section: "Acompanhar o agente",
    minRole: "manager",
  },

  // ---- Olhar o sistema funcionando — o grupo Análise, repartido pela §19 ----
  // A §19 não tem grupo "Análise": Desempenho/Relatórios/Audit Log viram
  // destinos de VISÃO GERAL sem sidebar (o dono olha o negócio), e
  // Evolução da IA/Inteligência passaram para o hub de INTELIGÊNCIA (a
  // jornada do agente). Porta de todos: ⌘K — e o hub, onde houver.
  {
    // §19 não lista Desempenho — SEM sidebar (medido: 18 links/8 títulos já
    // ocupam 744px dos 763px da nav em 1280×900). A rota virou REDIRECIONAMENTO
    // na fusão com Indicadores (S100): o href fica como está porque
    // `navegacao-completude` exige href ∈ rota em disco (match exato) — é o
    // redirect que entrega o usuário em `#desempenho`.
    href: "/app/metrics",
    label: "Desempenho",
    description: "Funil e performance por atendente nos últimos 30 dias.",
    icon: ChartBar,
    group: "visao",
  },
  {
    // Observabilidade do agente: era o motivo de o grupo Análise existir
    // separado dos agentes. Com a §19 dissolvendo Análise, ela entra na
    // jornada — "Acompanhar" é o terceiro passo dela — e sai do sidebar
    // (mesma medição de Agentes/Roteadores).
    href: "/app/ai/evolution",
    label: "Evolução da IA",
    description: "Se o agente está melhorando, onde ele erra e o que falta ensinar.",
    icon: ChartLineUp,
    group: "ia",
    section: "Acompanhar o agente",
    minRole: "manager",
  },
  {
    // §19 não lista Audit Log — SEM sidebar (medido). minRole manager fica.
    href: "/app/audit",
    label: "Audit Log",
    description: "Quem fez o quê, quando — o histórico que não se apaga.",
    icon: ClockCounterClockwise,
    group: "visao",
    minRole: "manager",
  },
  {
    // ATT.txt F5 (sem B2B): vendas por vendedor/cliente/produto + Curva ABC.
    // §19 não lista — SEM sidebar; chega-se pelos Pedidos e pelo ⌘K.
    href: "/app/relatorios",
    label: "Relatórios",
    description: "Vendas por vendedor, cliente e produto, com Curva ABC e exportação.",
    icon: ClipboardText,
    group: "visao",
    minRole: "manager",
  },
  {
    // O mapa nominal dos 22 relatórios do Mercos para as rotas do Nexus. Tinha
    // página sem porta; o gate de completude reprovava — aqui está a porta.
    href: "/app/relatorios/catalogo",
    label: "Catálogo de relatórios",
    description: "Os 22 relatórios do Mercos e a rota equivalente no Nexus, com o estado de cada um.",
    icon: ClipboardText,
    group: "visao",
    minRole: "manager",
  },
  {
    // Grafo funcional de inteligência (NEXUS FASE 2): clientes, regiões,
    // situações de recompra, riscos, conhecimento e métricas — tudo lido das
    // APIs reais, nada decorativo. SEM sidebar (dobra medida): as portas são o
    // ⌘K, o link no Radar e o hub de Inteligência. Entra na seção
    // "Acompanhar o agente" porque é a tela de olhar o negócio enquanto o
    // agente trabalha — o hub é a única porta que o grupo tem.
    href: "/app/inteligencia",
    label: "Inteligência",
    description: "O grafo vivo do negócio — selecione nós e monte contextos para agir.",
    icon: Brain,
    group: "ia",
    section: "Acompanhar o agente",
  },

  // ---- Organização — conta, empresa, acesso ----
  {
    href: "/app/settings/profile",
    label: "Perfil",
    description: "Seu nome, idioma, fuso horário e avatar.",
    icon: UserCircle,
    group: "organizacao",
    section: "Sua conta",
  },
  {
    href: "/app/settings/security",
    label: "Segurança",
    description: "Verificação em duas etapas, códigos de recuperação e sessões.",
    icon: ShieldCheck,
    group: "organizacao",
    section: "Sua conta",
  },
  {
    href: "/app/settings/notifications",
    label: "Notificações",
    description: "Por onde e sobre o quê você quer ser avisado.",
    icon: Bell,
    group: "organizacao",
    section: "Sua conta",
  },
  {
    href: "/app/team",
    label: "Equipe",
    description: "Quem trabalha aqui, com qual papel e quanta conversa cada um aguenta.",
    icon: UsersThree,
    group: "equipe",
    // §19 (EQUIPE): o dono gerencia pessoas no grupo, não dentro de
    // Configurações. Sem sidebar (dobra medida) e sem seção — EQUIPE não tem
    // hub; a porta é o ⌘K e os cards de Comissões. O card SUMIU do hub de
    // Configurações junto com o movimento (seção obrigatória em grupo com hub).
  },
  {
    // A porta que faltava (issue #144): rodízio de atendimento e restrição de
    // visibilidade existiam inteiros no backend e não tinham NENHUMA tela — só
    // dava para ligar com UPDATE à mão no banco.
    href: "/app/settings/atendimento",
    label: "Distribuição de atendimento",
    description: "Quem recebe cada cliente novo, e o que cada atendente enxerga.",
    icon: UsersThree,
    group: "organizacao",
    section: "Sua empresa",
    minRole: "manager",
  },
  {
    // O motor do relatório das 18:00 entrou na 4.3.0 sem porta: a única forma
    // de ligar era UPDATE em `organizations.settings`. Esta é a tela que
    // transforma o cron em produto. Gate admin porque o PATCH recusa manager e
    // o dado é o telefone do dono.
    href: "/app/settings/relatorios",
    label: "Relatório diário",
    description: "O resumo das 18:00 no WhatsApp, com quem recebe e o horário.",
    icon: FileText,
    group: "organizacao",
    section: "Sua empresa",
    minRole: "admin",
  },
  {
    href: "/app/settings/tenant",
    label: "Organização",
    description: "Dados da empresa, retenção de dados e encarregado de LGPD.",
    icon: Buildings,
    group: "organizacao",
    section: "Sua empresa",
    minRole: "admin",
  },
  {
    href: "/app/settings/marca",
    label: "Marca",
    description: "O nome e a cor que sua empresa mostra dentro do sistema.",
    icon: Palette,
    group: "organizacao",
    section: "Sua empresa",
    // `admin` pelo mesmo motivo da linha de cima: o que se edita ali é
    // identidade da empresa, e dá-lo a `manager` o colocaria abaixo de billing e
    // de API tokens na mesma prancheta.
    minRole: "admin",
    // SEM `sidebar`: fica só no hub. Trocar a marca é tarefa de uma vez, e
    // agrupar o menu já o fez crescer — duas telas a mais estouraram a dobra em
    // 900px, medido pelo e2e `navegacao.spec.ts`.
  },
  {
    href: "/app/settings/billing",
    label: "Billing",
    description: "Plano e cobrança.",
    icon: Receipt,
    group: "organizacao",
    section: "Sua empresa",
    minRole: "admin",
  },
  {
    href: "/app/lgpd/requests",
    label: "LGPD",
    description: "Pedidos de exportação e exclusão de dados feitos por clientes.",
    icon: ScalesSimple,
    group: "organizacao",
    section: "Dados e acesso",
    minRole: "admin",
  },
  {
    href: "/app/settings/api-tokens",
    label: "API Tokens",
    description: "Chaves para outro sistema conversar com o seu CRM.",
    icon: Lock,
    group: "organizacao",
    section: "Dados e acesso",
    minRole: "admin",
  },
  {
    // A porta do pareamento (0320). Sem esta tela, a credencial do aparelho só
    // existiria por curl — e o vendedor não teria como ligar o app à empresa.
    href: "/app/settings/devices",
    label: "Dispositivos offline",
    description: "Aparelhos que enviam pedidos capturados sem internet.",
    icon: DeviceMobile,
    group: "organizacao",
    section: "Dados e acesso",
    minRole: "admin",
    // SEM `sidebar`: é tarefa de uma vez, como a marca — o menu já estoura a
    // dobra em 900px. Fica no hub e no ⌘K.
  },

  // ---- Canais e integrações — por onde as mensagens entram e saem ----
  // O grupo CANAIS da §19 antiga não existe: a §19 dissolveu Canais e estas
  // telas viram a última seção do hub de Configurações (fisicamente no fim do
  // array de propósito — a ordem das seções do hub é a de primeira aparição).
  {
    href: "/app/connections",
    label: "Conexões",
    // Cobre os DOIS caminhos desde o PR #105: número por QR e canal oficial da
    // Meta (com os templates dele), cada um numa aba. A descrição cita "oficial"
    // e "Meta" de propósito — é por esses nomes que se procura no ⌘K, e a busca
    // varre a descrição além do rótulo.
    //
    // §19: fora do sidebar (dobra medida). O healthDot continua declarado, mas
    // só renderiza no item de sidebar — no hub não há dot hoje; mantê-lo custa
    // uma linha e preserva o sinal quando voltar.
    description:
      "Seus números de WhatsApp: por QR ou canal oficial da Meta, com saúde, reconexão e templates.",
    icon: PlugsConnected,
    group: "organizacao",
    section: "Canais e integrações",
    minRole: "admin",
    healthDot: true,
  },
  {
    // Não tinha link nenhum no app inteiro: só se chegava digitando a URL.
    // §19: fora do sidebar (dobra medida); porta = hub de Configurações e ⌘K.
    href: "/app/integrations/nuvemshop",
    label: "Nuvemshop",
    description: "Conecte a loja para trazer pedidos e clientes para dentro do CRM.",
    icon: Storefront,
    group: "organizacao",
    section: "Canais e integrações",
    // A página não filtra por papel, mas as Server Actions de conectar e
    // desconectar exigem admin — mostrar a um viewer seria oferecer botão morto.
    minRole: "admin",
  },
  {
    // §19: fora do sidebar (dobra medida); porta = hub de Configurações e ⌘K.
    href: "/app/webhooks",
    label: "Webhooks",
    description: "Avise outros sistemas quando algo acontecer aqui dentro.",
    icon: WebhooksLogo,
    group: "organizacao",
    section: "Canais e integrações",
    minRole: "manager",
  },
];

/**
 * Único ponto de decisão de permissão da navegação.
 *
 * É o que dispensa os sete `usePermission()` que o Sidebar chamava em sequência
 * — hooks não rodam em laço condicional, então cada permissão exigia sua linha.
 * Como função pura, um `.filter()` resolve todas.
 */
export function canSee(d: NavDestination, isPlatformAdmin: boolean, role: Role | null): boolean {
  if (isPlatformAdmin) return true;
  if (!role) return false;
  return ROLE_RANK[role] >= ROLE_RANK[d.minRole ?? "viewer"];
}

/**
 * Projeção do sidebar: só o uso diário, agrupado, sem grupo vazio.
 *
 * §19: INTELIGÊNCIA é hub-only — nenhum item rola, só o link "Ver tudo em IA".
 * Um grupo com hub sobrevive com ZERO itens de sidebar (senão o portal some);
 * sem hub ele precisa de pelo menos um item visível (cabeçalho órfão é
 * reprovado por `sidebar-grupos.test.tsx`). E o grupo inteiro some quando o
 * papel não alcança NENHUM destino dele — a mesma cerca de sempre.
 */
export function sidebarGroups(
  isPlatformAdmin: boolean,
  role: Role | null,
  expedicaoHref?: string,
): Array<{ group: NavGroup; items: NavDestination[] }> {
  return NAV_GROUPS.map((group) => {
    const items = NAV_DESTINATIONS.filter(
      (d) => d.group === group.id && d.sidebar && canSee(d, isPlatformAdmin, role),
    ).map((d) => comHrefExpedicao(d, expedicaoHref));
    const algumaPorta = NAV_DESTINATIONS.some(
      (d) => d.group === group.id && canSee(d, isPlatformAdmin, role),
    );
    const visivel = items.length > 0 || (group.hub !== undefined && algumaPorta);
    return { group, items, visivel };
  }).filter((g) => g.visivel);
}

/**
 * Projeção do hub: TODAS as telas do grupo — inclusive as que já estão no
 * sidebar. O hub é inventário, não sobra; é onde se descobre o que existe.
 *
 * A ordem das seções é a de primeira aparição no registro, então reordenar a
 * jornada é reordenar o array — não há uma segunda lista para manter em sincronia.
 */
export function hubSections(
  group: NavGroupId,
  isPlatformAdmin: boolean,
  role: Role | null,
  expedicaoHref?: string,
): Array<{ section: string; items: NavDestination[] }> {
  const porSecao = new Map<string, NavDestination[]>();
  for (const d of NAV_DESTINATIONS) {
    if (d.group !== group || !canSee(d, isPlatformAdmin, role)) continue;
    const secao = d.section ?? "";
    const item = comHrefExpedicao(d, expedicaoHref);
    const atual = porSecao.get(secao);
    if (atual) atual.push(item);
    else porSecao.set(secao, [item]);
  }
  return [...porSecao.entries()].map(([section, items]) => ({ section, items }));
}

/** Projeção do ⌘K: todo destino visível, do sidebar ou não. */
export function searchable(
  isPlatformAdmin: boolean,
  role: Role | null,
  expedicaoHref?: string,
): NavDestination[] {
  return NAV_DESTINATIONS.filter((d) => canSee(d, isPlatformAdmin, role)).map((d) =>
    comHrefExpedicao(d, expedicaoHref),
  );
}
