"use client";

import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";
import { useT } from "@/hooks/i18n/useT";
import { traduzir } from "@/lib/i18n/dicionario";
import { idiomaAtual } from "@/lib/i18n/IdiomaProvider";
import { ApiError } from "@/lib/api/types";
import { numeroDoPedido } from "@/lib/format/moeda";

type Variant = "error" | "warning" | "info";

/**
 * `msg` é OPCIONAL de propósito.
 *
 * Entrada COM `msg` substitui o texto da API — certo para código genérico, cuja
 * mensagem de servidor costuma ser técnica. Entrada SEM `msg` declara apenas o
 * TOM e deixa passar o texto que a rota mandou — certo quando a rota já escreve
 * melhor do que qualquer frase genérica conseguiria, porque ela tem o contexto:
 * o nome do tipo de agendamento, o motivo exato da disponibilidade inválida.
 *
 * A distinção nasceu de um erro medido: eu tinha escrito cinco frases de agenda
 * contra o NOME dos códigos, e uma delas estava errada — `agenda_fora_da_jornada`
 * não é "fora do expediente", é "esta pessoa ainda não publicou horários". O
 * nome enganou, e a mensagem da rota dizia certo. Escrever tradução contra o
 * código em vez de contra o comportamento é a mesma classe de defeito do
 * vocabulário duplicado, do lado da tradução.
 */
/**
 * Tom e frase por código de erro.
 *
 * Exportado porque é a decisão que a pessoa na tela sofre — vermelho ou
 * âmbar, mensagem genérica ou o texto da rota — e um arquivo de teste que não
 * consegue lê-la só consegue affirmar o que o código já diz.
 */
export const COPY: Record<string, { variant: Variant; msg?: string }> = {
  body_malformed: {
    variant: "error",
    msg: "Requisição inválida. Recarregue e tente de novo.",
  },
  cursor_malformed: {
    variant: "error",
    msg: "Falha ao paginar. Volte ao início.",
  },
  validation_error: {
    variant: "error",
    msg: "Dados inválidos. Confira os campos destacados.",
  },
  auth_required: {
    variant: "warning",
    msg: "Sessão expirada. Faça login novamente.",
  },
  forbidden_role: {
    variant: "warning",
    msg: "Você não tem permissão para esta ação.",
  },
  resource_not_found: {
    variant: "error",
    msg: "Recurso não encontrado ou já removido.",
  },
  tenant_not_found: {
    variant: "error",
    msg: "Organização não encontrada.",
  },
  idempotency_conflict: {
    variant: "warning",
    msg: "Operação já processada.",
  },
  conversation_already_claimed: {
    variant: "warning",
    msg: "Outro atendente já assumiu.",
  },
  invalid_state: {
    variant: "warning",
    msg: "Este caso já foi respondido ou fechado.",
  },
  rate_limited: {
    variant: "warning",
    msg: "Calma — muitas tentativas. Espere alguns segundos.",
  },
  lgpd_anonymization_irreversible: {
    variant: "error",
    msg: "Esta ação não pode ser desfeita: o contato já foi anonimizado.",
  },
  internal_error: {
    variant: "error",
    msg: "Erro interno. Tente de novo em instantes.",
  },

  // ---- Agenda ----
  //
  // Combinado da entrega: a frente da API declara o CÓDIGO, a frente da tela
  // declara a FRASE. Medindo antes de escrever, descobri que a metade da frase
  // JÁ estava feita e melhor: as rotas mandam `"Consulta" está desativado.` e
  // `A disponibilidade deste responsável está mal configurada: <motivo>` — com o
  // nome e o motivo interpolados, que nenhuma frase genérica minha alcança.
  //
  // O que faltava era o TOM. Sem entrada aqui, `showApiError` cai em
  // `toast.error`: VERMELHO para recusa rotineira, e vermelho para o que é
  // esperado ensina a ignorar vermelho. Estas quatro não são "algo quebrou",
  // são "não dá, e por isto" — daí `warning` sem `msg`.
  agenda_horario_indisponivel: { variant: "warning" },
  agenda_fora_da_jornada: { variant: "warning" },
  agenda_tipo_desativado: { variant: "warning" },
  agenda_sem_responsavel: { variant: "warning" },
  // Esta é da CONFIGURAÇÃO e não de quem está marcando — erro mesmo, e a rota
  // já diz qual campo está errado.
  agenda_disponibilidade_invalida: { variant: "error" },
  // Sem período/alvo a rota recusa em vez de devolver lista vazia — e está
  // certa: vazio faria a grade dizer "nada marcado" quando a verdade é que a
  // pergunta não tinha alvo. Para quem usa, isto é "escolha uma semana", não
  // "algo quebrou" — daí `info` e não `error`.
  agenda_listagem_sem_recorte: { variant: "info" },
  // "A disponibilidade deste responsável ainda não foi configurada" — medido em
  // produção como 422 VERMELHO ao abrir a Agenda. Falta configurar é aviso, e a
  // frase vem da rota (ela diz o que fazer: "Configure em Equipe → Atendimento").
  agenda_jornada_nao_configurada: { variant: "warning" },

  // ---- Fiscal ----
  //
  // Configuração ausente NÃO é queda de serviço. A instalação real respondia
  // `upstream_unavailable` a "Importar" da SEFAZ porque o provedor é `stub`:
  // as notas nascem locais e nunca chegam à SEFAZ, então não há o que importar.
  // A resposta dizia isso — e a tela pintava vermelho, que é o tom de "algo
  // quebrou".
  //
  // SEM `msg`, de propósito: entrada sem `msg` declara só o tom e deixa passar
  // o texto da rota, que é o que sabe o que falta (`Provedor fiscal é o stub:
  // nada é transmitido à SEFAZ (configure o sidecar).`). Escrever uma frase
  // aqui TROCARIA esse texto — `toastFor` usa `entry.msg ?? err.message` e a
  // descrição leva só o requestId — e o operador perderia a informação que
  // precisa. É o mesmo combinado das entradas da agenda acima.
  fiscal_nao_configurado: { variant: "warning" },

  // O provedor contradiz o banco (nota já cancelada/denegada/autorizada lá).
  // Âmbar, não vermelho: nada quebrou — a situação mudou, e a rota diz o cStat
  // e o que fazer. Sem `msg` para o texto da rota chegar inteiro à tela.
  fiscal_situacao_divergente: { variant: "warning" },
};

/**
 * `t` chega pronto de fora: `showApiError` resolve via `idiomaAtual()` (fora da
 * árvore React), `useApiErrorHandler` via `useT()` (dentro dela). Nenhum dos
 * dois passa `t` como segundo parâmetro de `onError` — o TanStack Query chama
 * `onError(error, variables, context)`, e um segundo parâmetro aqui receberia
 * `variables` no lugar (foi exatamente o que aconteceu e quebrou o typecheck
 * em cadeia da primeira tentativa).
 */
const LIMITE_DE_LINHAS = 5;

/**
 * Rótulos humanos dos campos (régua de erros §3.2). A chave crua nunca vai
 * para a tela; o que não estiver aqui cai no próprio nome, sem underscore.
 */
const ROTULO_DO_CAMPO: Record<string, string> = {
  logradouro: "logradouro (rua)",
  cidade: "a cidade ou o CEP",
  cep: "CEP",
  numero_end: "número do endereço",
  cliente_nome: "nome do cliente",
  contact_id: "cliente",
  cliente_documento: "documento do cliente",
  status: "situação do pedido",
  previsao_entrega: "data de entrega",
  itens: "itens do pedido",
  quantidade: "quantidade do item",
  preco_unit_cents: "preço unitário",
  desconto_cents: "desconto em R$",
  desconto_pct: "desconto em %",
  frete_cents: "frete",
  endereco_entrega: "endereço de entrega",
  placa: "placa do veículo",
  motorista_nome: "motorista",
  veiculo_tipo: "tipo do veículo",
  order_ids: "pedidos selecionados",
};

function rotuloDoCampo(campo: string): string {
  return ROTULO_DO_CAMPO[campo] ?? campo.replace(/_/g, " ");
}

/** "o logradouro (rua)" × "a cidade ou o CEP" — o artigo da régua §4. */
function comArtigo(campo: string): string {
  const rotulo = rotuloDoCampo(campo);
  return /^(a|o)\s/.test(rotulo) ? rotulo : `o ${rotulo}`;
}

/** A frase por pedido da régua §4 (falta/faltam + ação). */
function fraseDoPedido(numero: number, campos: string[], motivo?: string): string {
  const pedido = numeroDoPedido(numero);
  const partes = campos.filter(Boolean).map(comArtigo);
  if (partes.length === 0) {
    return motivo ? `${pedido}: ${motivo}` : `${pedido}: complete o cadastro do cliente.`;
  }
  if (partes.length === 1) {
    return `${pedido}: falta ${partes[0]} — complete no cadastro do cliente.`;
  }
  return `${pedido}: faltam ${partes.slice(0, -1).join(", ")} e ${partes.at(-1)} — complete no cadastro do cliente.`;
}

/**
 * A CAUSA DO ERRO, EM TEXTO LEGÍVEL — sem requestId na cara.
 *
 * O toast mostrava só `ID: <uuid>`, e o dono via “corrija o campo indicado”
 * sem saber qual pedido nem qual campo. Aqui os dois shapes que as rotas já
 * mandam viram linhas: pedidos/itens com `campos_faltando` (frases da régua de
 * erros) e o `fieldErrors` do Zod. O requestId só aparece em `internal_error`,
 * onde ele é a única pista.
 */
export function descricaoDoErro(err: ApiError): string | undefined {
  const details = err.details;
  if (!details) {
    return err.code === "internal_error" && err.requestId ? `ID: ${err.requestId}` : undefined;
  }
  const linhas: string[] = [];
  const brutos = Array.isArray(details.pedidos)
    ? details.pedidos
    : Array.isArray(details.itens)
      ? details.itens
      : [];
  for (const bruto of brutos) {
    if (!bruto || typeof bruto !== "object") continue;
    const item = bruto as {
      numero?: unknown;
      campos_faltando?: unknown;
      motivo?: unknown;
    };
    const campos = Array.isArray(item.campos_faltando)
      ? item.campos_faltando.filter((c): c is string => typeof c === "string")
      : [];
    const motivo = typeof item.motivo === "string" && item.motivo.length > 0 ? item.motivo : undefined;
    if (typeof item.numero === "number") {
      linhas.push(fraseDoPedido(item.numero, campos, motivo));
    } else if (campos.length > 0) {
      linhas.push(`falta ${campos.map(comArtigo).join(", ")}`);
    }
  }

  // O Zod flatten vai em `details.fieldErrors` ou no próprio `details`
  // (as rotas fazem `details: parsed.error.flatten().fieldErrors`).
  const fonte =
    details.fieldErrors && typeof details.fieldErrors === "object"
      ? (details.fieldErrors as Record<string, unknown>)
      : details;
  for (const [campo, mensagens] of Object.entries(fonte)) {
    if (!Array.isArray(mensagens)) continue;
    const textos = mensagens.filter((m): m is string => typeof m === "string");
    if (textos.length === 0) continue;
    linhas.push(`${rotuloDoCampo(campo)}: ${textos.join(", ")}`);
  }

  if (linhas.length > 0) {
    const visiveis = linhas.slice(0, LIMITE_DE_LINHAS);
    const restantes = linhas.length - visiveis.length;
    return [...visiveis, ...(restantes > 0 ? [`+${restantes}`] : [])].join("\n");
  }
  if (err.code === "internal_error" && err.requestId) return `ID: ${err.requestId}`;
  return undefined;
}

function toastFor(err: unknown, t: (texto: string) => string): void {
  if (err instanceof ApiError) {
    const entry = COPY[err.code];
    const description = descricaoDoErro(err);
    if (entry) {
      const fn =
        entry.variant === "warning"
          ? toast.warning
          : entry.variant === "info"
            ? toast.info
            : toast.error;
      // `entry.msg ?? err.message`: entrada sem `msg` declara só o tom e deixa
      // passar o texto da rota, que costuma ser mais específico. Passa por
      // `t()` do mesmo jeito: o texto da rota é pt-BR literal (ver a seção
      // "Mensagens literais de `fail()`" em lib/i18n/dicionario.ts), e sem
      // tradução aqui chegaria em português na tela de quem escolheu espanhol.
      fn(entry.msg ? t(entry.msg) : t(err.message ?? err.code), { description });
      return;
    }
    toast.error(t(err.message) || err.code, { description });
    return;
  }
  toast.error(t("Erro inesperado. Tente novamente."));
}

/**
 * `showApiError` é passado por REFERÊNCIA como `onError` em ~80 lugares, a
 * maioria dentro de `useMutation` — não pode virar hook. `idiomaAtual()` lê o
 * espelho que `IdiomaProvider` mantém fora da árvore React para viabilizar
 * exatamente isto: traduzir sem mudar a assinatura pública da função.
 */
export function showApiError(err: unknown): void {
  toastFor(err, (texto) => traduzir(texto, idiomaAtual()));
}

/**
 * O MESMO ERRO, SEM O TOAST — para quando a TELA já mostra o erro.
 *
 * Medido em 19/11/2026 na ficha da carga: a leitura falhou, a tela pintou o
 * `NexusErrorState` ("Não foi possível carregar esta carga." + Tentar
 * novamente) **e** o `showApiError` disparou "Erro inesperado. Tente
 * novamente." no canto. Duas frases para o mesmo fato, e a de cima cobrindo o
 * conteúdo enquanto some sozinha em 4 s.
 *
 * A regra: **um erro se anuncia uma vez**. Se a tela tem um lugar para o erro
 * (estado de erro, faixa `role="alert"`), esse é o anúncio; o toast fica para
 * erro de AÇÃO, onde não há onde pintar (o clique falhou e a tela continua
 * igual).
 *
 * Exportada separada, e não como segundo parâmetro de `showApiError`: ela é
 * passada por REFERÊNCIA como `onError` em ~80 lugares, e o TanStack chama
 * `onError(error, variables, context)` — um segundo parâmetro receberia
 * `variables` no lugar da opção (foi o que já quebrou o typecheck uma vez).
 */
export function showApiErrorSemToast(err: unknown): void {
  // Não é no-op de preguiça: o valor está em NÃO falar. Quando a tela pinta o
  // erro, este caminho também não deve inventar log/telemetria de UI — o erro
  // já está na resposta e no estado da tela.
  void err;
}

export function useApiErrorHandler(): (err: unknown) => void {
  const t = useT();
  return (err: unknown) => toastFor(err, t);
}
