/**
 * Códigos de erro canônicos da API Nexus.
 *
 * Adicionar novo código:
 *  1. Adicionar à enum/constante abaixo
 *  2. Documentar em docs/specs/<spec>.md
 *  3. Sem renomear código existente — versionar em /api/v2/ se precisar quebrar
 */

export const ApiErrorCodes = {
  // 400 — body / params
  invalid_request: "invalid_request",
  /** Corpo que não é JSON válido — distinto de schema inválido (`validation_failed`). */
  invalid_json: "invalid_json",
  validation_failed: "validation_failed", // Zod retornou erros de schema (422 também aceita)
  /** Query inválida do BFF de pedidos do console (allowlist estrita do contrato P4.2 Fase 1). */
  validacao: "validacao",
  invalid_cursor: "invalid_cursor",

  // 401 — auth
  unauthorized: "unauthorized", // segredo interno inválido/ausente (rotas host↔app, ex. system/agent)
  unauthenticated: "unauthenticated",
  token_expired: "token_expired",
  token_revoked: "token_revoked",
  invalid_credentials: "invalid_credentials",
  mfa_required: "mfa_required",
  auth_in_query_forbidden: "auth_in_query_forbidden",

  // 403 — authz
  forbidden: "forbidden",
  forbidden_role: "forbidden_role",
  /**
   * O administrador de plataforma existe, tem MFA, e o escopo dele é
   * `support_readonly` — enxerga tudo e não escreve (`platform_admins.scope`).
   * Separado de `forbidden_role` porque a saída é outra: não é pedir um papel
   * maior no tenant, é pedir a um admin de plataforma com escopo `full`.
   */
  forbidden_scope: "forbidden_scope",
  forbidden_tenant: "forbidden_tenant",
  /** Organização/assinatura suspensa ou Expedição indisponível para a org (P3.1a). */
  tenant_suspended: "tenant_suspended",
  lgpd_anonymization_irreversible: "lgpd_anonymization_irreversible",

  // 404
  not_found: "not_found",
  /** 405 — método não permitido na rota (ex.: GET/DELETE no ingress de webhook). */
  method_not_allowed: "method_not_allowed",

  // ⚠️ AGENDA — declarados AQUI, e não no `fail()`, porque `fail()` NÃO protege.
  //
  // A assinatura é `code: ApiErrorCode | (string & {})`, e o segundo ramo aceita
  // qualquer string: um `"slot_taken"` inventado no call site vira contrato de
  // wire sem passar por lista nenhuma, e o consumidor do outro lado nunca sabe
  // que ele existe. Quem confia que a união protege está lendo o arquivo errado.
  agenda_horario_indisponivel: "agenda_horario_indisponivel",
  agenda_fora_da_jornada: "agenda_fora_da_jornada",
  agenda_tipo_desativado: "agenda_tipo_desativado",
  agenda_sem_responsavel: "agenda_sem_responsavel",
  agenda_disponibilidade_invalida: "agenda_disponibilidade_invalida",
  agenda_ja_cancelado: "agenda_ja_cancelado",
  agenda_listagem_sem_recorte: "agenda_listagem_sem_recorte",
  /**
   * A jornada do responsável não está configurada (ou está errada).
   *
   * Medido em produção em 09/10/2026: `GET /api/v1/agenda/horarios-livres`
   * devolvia `validation_failed` para este caso, e a Agenda abria com toast
   * VERMELHO em `422` — "A disponibilidade deste responsável ainda não foi
   * configurada. Configure em Equipe → Atendimento."
   *
   * Quem abre a Agenda no primeiro dia de uso tem, por definição, ninguém com
   * disponibilidade cadastrada. A primeira tela do sistema Replyia em vermelho.
   *
   * Os irmãos (`agenda_tipo_desativado`, `agenda_sem_responsavel`) já existiam
   * com tom de aviso e a rota não os emitia; este faltava no registro.
   */
  agenda_jornada_nao_configurada: "agenda_jornada_nao_configurada",

  // 409 — conflito
  idempotency_conflict: "idempotency_conflict",
  /** Pausa oficial do Mercos (decisão do dono): importação manual recusada. */
  mercos_pausado: "mercos_pausado",
  /**
   * A mesma chave está em execução (reivindicada por outra requisição) e não
   * terminou dentro da espera. É 409, não 500: repetir com a mesma chave
   * depois devolve o replay; usar outra chave é decisão do cliente.
   */
  idempotency_in_progress: "idempotency_in_progress",
  /**
   * Relatório das 18:00: pediram `ativo: true` sem telefone, nem no corpo nem
   * salvo. 409 porque o pedido está correto e o estado é que não permite; a
   * tela abre o formulário com o telefone obrigatório.
   */
  relatorio_diario_sem_telefone: "relatorio_diario_sem_telefone",
  /**
   * Contato já existe nesta organização (índice único parcial de telefone,
   * e-mail ou CPF). Era `500 internal_error`: a tela dizia "erro interno" para
   * um caso que o usuário resolve escolhendo outro telefone — ou abrindo a
   * ficha que já existe.
   */
  contato_duplicado: "contato_duplicado",
  state_conflict: "state_conflict",
  /**
   * Sentinel (0313): varredura pedida enquanto o kill switch da organização
   * está desligado. 409 e não 403 porque o papel permite — o que impede é o
   * estado da configuração, e a tela mostra onde religar.
   */
  sentinel_disabled: "sentinel_disabled",
  /** Já existe uma varredura em andamento para a organização (claim único). */
  sentinel_busy: "sentinel_busy",
  /**
   * 0329: a organização está suspensa. A varredura não roda dado nenhum; a
   * rodada é registrada e as ocorrências abertas são encerradas com motivo.
   */
  sentinel_org_suspensa: "sentinel_org_suspensa",
  /** v1.3: a ocorrência não é do único caso com correção aprovada (job watchdog). */
  correcao_nao_suportada: "correcao_nao_suportada",
  /** A ocorrência ainda não foi aprovada por um gestor (execução recusada). */
  aprovacao_pendente: "aprovacao_pendente",
  /** O job mudou/está em estado sem antes/depois reversível (running/dead/flywheel...). */
  correcao_nao_elegivel: "correcao_nao_elegivel",
  /** O hash/antes/depois não é o plano que o gestor revisou (dry-run venceu). */
  plano_desatualizado: "plano_desatualizado",
  /** A RPC recusou o CAS: o worker reclamou o job antes da execução. */
  correcao_nao_aplicada: "correcao_nao_aplicada",
  /** A reversão de UF não pode desfazer um cadastro que mudou depois da correção. */
  reversao_bloqueada: "reversao_bloqueada",
  /** Não há reversão honesta: o job já foi reclamado ou não está mais no valor gravado. */
  reversao_indisponivel: "reversao_indisponivel",
  invalid_state: "invalid_state", // resposta a um agent_case que saiu de awaiting_human (spec 15 §7)
  tenant_already_exists: "tenant_already_exists",
  duplicate_external_id: "duplicate_external_id",
  event_gone: "event_gone", // resend de run cujo event_log original foi apagado (on delete set null)
  no_actions_to_resend: "no_actions_to_resend", // resend de regra que não tem mais nenhuma ação de webhook — reenviar nada não é sucesso
  next_action_absent: "next_action_absent", // decisão sobre proposta que não existe (mais) [wave 4]
  next_action_changed: "next_action_changed", // o agente reescreveu a proposta entre o render e o clique
  channel_archived: "channel_archived", // ação sobre canal que o usuário excluiu (a linha só sobrevive como âncora das FKs)
  // O WhatsApp restringiu o número para ABRIR conversa nova (timelock de alcance).
  // Não é falha nossa nem do canal: é proibição temporária do outro lado, com
  // prazo. 409 porque o pedido está correto e o estado é que não permite — o
  // mesmo motivo pelo qual a campanha automática se cala sozinha até o prazo.
  whatsapp_restrito: "whatsapp_restrito",
  knowledge_source_type_in_use: "knowledge_source_type_in_use", // já existe fonte ATIVA daquele tipo para o agente (índice ai_knowledge_sources_unique_per_agent)

  // 422 — semântica
  unprocessable_entity: "unprocessable_entity",
  channel_without_session: "channel_without_session", // operação de sessão (reiniciar, parear) pedida a canal que não tem sessão no transporte — o oficial
  invalid_state_transition: "invalid_state_transition",
  invalid_owner: "invalid_owner",
  invalid_contact: "invalid_contact", // contato do corpo não pertence à organização
  /**
   * Confirmação humana de UF pedida para contato que não entra na regra
   * (anonimizado/mesclado ou cidade que não é homônima no IBGE).
   */
  confirmacao_invalida: "confirmacao_invalida",
  /** A UF confirmada não é a UF atual do contato nem uma das UFs possíveis do município. */
  uf_nao_confere: "uf_nao_confere",
  invalid_condicao: "invalid_condicao", // condição de pagamento não cadastrada/ativa // novo dono não é membro ativo agent+ da org (bulk assign, G3-04)
  trigger_kind_not_implemented: "trigger_kind_not_implemented", // publish de followup-flow com kind sem motor de enrollment (stage_change/conversation_end)
  // Pedido por IA: os três desfechos que a tela precisa distinguir.
  catalogo_vazio: "catalogo_vazio", // não há produto cadastrado — o próximo passo é cadastrar, não tentar outra foto
  pedido_sem_produtos: "pedido_sem_produtos", // a leitura funcionou, mas não havia produto legível
  leitura_do_pedido_falhou: "leitura_do_pedido_falhou", // o modelo/provider não conseguiu ler o arquivo

  // 415 — tipo de mídia
  unsupported_media_type: "unsupported_media_type",
  // SVG recusado como logo. Código PRÓPRIO e não o genérico acima porque a pessoa
  // que sobe um SVG fez a coisa mais natural do mundo (é o formato em que um
  // designer entrega logo) e precisa ler "mande PNG ou JPG", não "tipo de mídia
  // não suportado". A razão da recusa está em lib/branding/logo-arquivo.ts.
  logo_svg_recusado: "logo_svg_recusado",

  // 413
  payload_too_large: "payload_too_large",

  // 429
  rate_limited: "rate_limited",

  // 500 / upstream
  internal_error: "internal_error",
  upstream_unavailable: "upstream_unavailable",
  /**
   * A TRANSMISSÃO FISCAL NÃO ESTÁ CONFIGURADA — e isso não é queda de serviço.
   *
   * Medido em 08/10/2026 na instalação real: `Nota fiscal › Importar` respondia
   * `502 upstream_unavailable` com a org em `provedor = stub`, e o console
   * mostrava só "502". O motivo estava certo na resposta — "nada é transmitido
   * à SEFAZ" — e mesmo assim a tela pintou VERMELHO, que é o tom de "algo
   * quebrou".
   *
   * O código é separado de `upstream_unavailable` por isso, e não por estilo: o
   * mesmo `upstream_unavailable` cobre a SEFAZ caindo de verdade, que É vermelho
   * e é o que o operador precisa ver. Colocar as duas coisas no mesmo código
   * obriga a escolher um tom para as duas, e quem escolhe errado aprende a
   * ignorar vermelho — que é o que o `ApiErrorToast` já registra para a agenda.
   */
  fiscal_nao_configurado: "fiscal_nao_configurado",

  /**
   * O PROVEDOR CONTRADIZ O BANCO — e transmitir sobre isso duplicaria documento.
   *
   * Medido na #1225: a linha `invoices` pode estar velha (autorização chegou
   * depois do último drain, cancelamento saiu por outra via) e a consulta
   * pode devolver 101, 110 ou 100 onde o app acha que há o que fazer. O código
   * é próprio porque isto NÃO é validação de formulário nem queda de serviço:
   * é conflito de estado entre app e fisco, e a resposta diz o cStat e o que
   * fazer. Reaproveitar `validation_failed` faria a tela pintar "dados
   * inválidos" num caso em que os dados estão certos e a situação mudou.
   */
  fiscal_situacao_divergente: "fiscal_situacao_divergente",

  /**
   * COBRANÇA SAAS — a instalação existe sem Stripe e a tela precisa dizer isso.
   *
   * Separado de `upstream_unavailable` pela mesma razão do fiscal: não é o
   * Stripe caindo (vermelho, "tente de novo"), é a ausência de configuração
   * numa instalação que simplesmente não cobra (informativo). O detalhe vem da
   * trava de `lib/billing/stripe-estado.ts`, que nunca deixa o render virar 500.
   */
  stripe_nao_configurado: "stripe_nao_configurado",
  /**
   * O plano do banco não tem `stripe_price_id` e não há `STRIPE_PRICE_ID` no
   * .env. Criar assinatura é impossível até alguém apontar o Price — e a
   * mensagem diz exatamente qual coluna preencher.
   */
  plano_sem_price: "plano_sem_price",
  /** A organização não tem `billing_customers`; o portal do Stripe não existe para ela. */
  sem_cliente_stripe: "sem_cliente_stripe",

  unavailable: "unavailable", // 503: dependência de config ausente (ex.: pool do engine sem SUPABASE_DB_URL)
  waha_error: "waha_error",
  ai_provider_error: "ai_provider_error",
  nuvemshop_error: "nuvemshop_error",
} as const;

export type ApiErrorCode = (typeof ApiErrorCodes)[keyof typeof ApiErrorCodes];
