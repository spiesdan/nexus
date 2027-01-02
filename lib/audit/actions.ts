/**
 * Vocabulário canônico de ações de auditoria — a ÚNICA lista.
 *
 * Acrescente código novo no fim; nunca renomeie. Cada código casa 1:1 com uma
 * linha de `api_audit_log.action`.
 *
 * ─── Por que isto é um ARRAY, e o tipo é derivado dele ──────────────────────
 *
 * Até 2026-08-14 este arquivo declarava um union de tipo e
 * `components/admin/audit/action-codes.ts` declarava, à mão, a cópia em runtime
 * que virava o filtro do painel de auditoria — com o comentário "keep in sync
 * manually" e nenhum gate cobrando. Medido no SHA 66924aad: **209 códigos aqui,
 * 89 lá, 120 emitidos e não-filtráveis na tela** (o inverso era 0). Auditoria
 * cega exatamente sobre o que foi acrescentado depois, e o modo de falha é mudo
 * dos dois lados: o typecheck passa, a linha entra no banco, e a ausência de uma
 * opção no filtro lê-se como "isso não acontece" em vez de "isso não está lá".
 *
 * A cópia foi APAGADA. O array é o valor em runtime, `AuditAction` é derivado
 * dele, e o painel mapeia o array. Código novo aqui aparece no filtro sem
 * ninguém lembrar de nada — que é a única forma de sincronia que não depende de
 * memória humana.
 *
 * ─── PROIBIDO importar qualquer coisa neste arquivo ────────────────────────
 *
 * `AuditFiltersAdmin.tsx` é `"use client"` e importa este módulo. Enquanto ele
 * não tiver `import`/`require`, o que vai para o bundle do browser são só as 209
 * strings. Um `import { env } from "@/lib/env"` aqui arrastaria a validação de
 * env — e o que ela lê — para dentro do JavaScript entregue ao cliente.
 * `tests/unit/audit-lista-do-painel-e-derivada.test.tsx` reprova quem tentar.
 */
export const AUDIT_ACTIONS = [
  "auth.login_success",
  "auth.login_failed",
  /** Teto de tentativas barrou antes de chegar ao provedor (issue #64). */
  "auth.login_rate_limited",
  "auth.logout",
  "auth.mfa_enrolled",
  "auth.mfa_success",
  "auth.mfa_failed",
  "auth.recovery_code_used",
  "nuvemshop.connected",
  "nuvemshop.disconnected",
  "nuvemshop.oauth_failed",
  "nuvemshop.webhook_received",
  "nuvemshop.webhook_invalid_signature",
  "lead.created",
  "lead.updated",
  "lead.deleted",
  "lead.moved",
  "lead.won",
  "lead.lost",
  "lead.bulk_action",
  // A importação de planilha (extração do PR #418). O GESTO é auditado além dos
  // N `lead.created`: "quem despejou 300 negócios neste funil, e quando" é a
  // pergunta que se faz depois, e ela não se responde contando linhas soltas.
  "lead.imported",
  "contact.created",
  "contact.updated",
  "contacts.imported",
  "contact.anonymized",
  "contact.merge_pending",
  "contact.merged",
  "lgpd.anonymize_executed",
  "member.invited",
  "member.accepted",
  "member.role_changed",
  "member.revoked",
  "token.created",
  "token.revoked",
  // Credencial do aparelho offline (0322). Emitir e revogar um bearer que
  // captura pedido é ato de administração — e "quem deu este aparelho a quem"
  // é exatamente a pergunta que se faz depois de um pedido estranho.
  "offline_device.created",
  "offline_device.revoked",
  "profile.updated",
  "org.updated",
  "pipeline.config_updated",
  "mfa.recovery_codes_regenerated",
  "notification_prefs.changed",
  "onboarding.welcome_completed",
  "onboarding.whatsapp_configured",
  "onboarding.whatsapp_skipped",
  "onboarding.nuvemshop_skipped",
  "onboarding.nuvemshop_configured",
  "onboarding.ai_configured",
  "onboarding.team_invited",
  "onboarding.completed",
  "tenant.onboarded",
  "conversation.created",
  "conversation.claimed",
  "conversation.transferred",
  "conversation.released",
  "conversation.closed",
  "conversation.archived_all",
  "commercial_order.items_replaced",
  // O par que faltava do `ai.reactivated_by_agent`: pausar o atendimento
  // automático numa conversa não tinha rota e, portanto, não tinha ação de
  // auditoria. Desligar uma automação é decisão auditável tanto quanto religá-la.
  "conversation.ai_paused",
  "conversation.tags_changed",
  "contact.tags_changed",
  // Fila de confirmação (spec 17 §4b): a IA PROPÕE, uma pessoa decide. As três
  // entram porque a proposta é intenção auditável mesmo quando nunca vira
  // escrita — e "ninguém confirmou" é informação, não ausência dela.
  "contact.field_proposed",
  "contact.field_confirmed",
  "contact.field_rejected",
  "lead.tags_changed",
  "message.sent",
  "message.received",
  // Uma rodada do cron `recover-stuck-messages` que de fato marcou mensagem
  // como falha (rodada vazia não vira linha — varredura não é mutação).
  "message.recover_stuck_run",
  "contact.blocked",
  "ai.handoff_triggered",
  "ai.reactivated_by_agent",
  "conversation.usable_for_rag_toggled",
  "rag.conversations_batch_run",
  "lgpd.redact_received",
  "lgpd.data_request_received",
  "lgpd.store_redact_received",
  "lgpd.export_generated",
  "lgpd.export_delivered",
  "lgpd.export_failed",
  "lgpd.redact_executed",
  "lgpd.redact_skipped_already_anonymized",
  "lgpd.redact_no_local_footprint",
  "lgpd.redact_completed",
  "lgpd.redact_failed",
  "lgpd.tenant_redacted",
  "lgpd.consent_changed",
  "lgpd.manually_approved",
  "webhook.hmac_invalid",
  "lgpd.sla_alarm_triggered",
  "lgpd.sla_watcher_run",
  "platform_admin.inbox_listed",
  "platform_admin.conversation_viewed",
  "platform_admin.tenants_listed",
  "platform_admin.tenant_viewed",
  "tenant.created_by_platform_admin",
  "platform_admin.tenant_health_viewed",
  "platform_admin.impersonate_started",
  "platform_admin.impersonate_ended",
  "platform_admin.impersonate_misconfigured",
  "tenant.suspended",
  "tenant.reactivated",
  "platform_admin.audit_listed",
  "platform_admin.audit_entry_viewed",
  "platform_admin.lgpd_listed",
  "platform_admin.lgpd_request_viewed",
  "platform_admin.incidents_listed",
  "platform_admin.incident_viewed",
  "incident.resolved",
  "platform_admin.usage_viewed",
  "platform_admin.users_listed",
  "platform_admin.user_viewed",
  "platform_admin.platform_admins_listed",
  "mcp.tool_called",
  "ai.credential_created",
  "ai.credential_deleted",
  "ai.credential_revalidated",
  "ai_agent.created",
  "ai_agent.updated",
  "ai_agent.archived",
  "ai_agent.duplicated",
  "ai_agent.paused",
  "ai_agent.published",
  "ai_agent.version_created",
  "ai_agent.version_updated",
  "ai_agent.tested",
  "ai_agent.reverted",
  "ai.dispatcher_run",
  "ai.pacing_knobs_updated",
  "ai.inbox_item_status_changed",
  "ai.flywheel_proposal_applied",
  "ai.org_memory_published",
  "ai.org_memory_entry_created",
  "ai.org_memory_entry_updated",
  /** Provedor/modelo de um ponto do sistema que usa IA foi trocado no painel. */
  "ai.purpose_binding_updated",
  // Ligar/desligar uma das duas verificações que consultam modelo. Auditável
  // porque muda o que o sistema confere antes de falar com o cliente — e porque
  // custa dinheiro por mensagem.
  "ai.guardrail_layer_changed",
  "ai_agent.run_started",
  "ai_agent.run_completed",
  "ai_agent.run_failed",
  "channel.connected",
  "channel.reconnected",
  // O USO do número mudou (`comercial` ↔ `expedicao`). Separada de
  // `connected`/`reactivated` porque muda o remetente dos avisos de entrega sem
  // mexer em conexão: quem lê a auditoria depois precisa saber por que o aviso
  // do cliente saiu de outro número.
  "channel.finalidade_alterada",
  // Duas ações distintas de propósito: `deleted` apagou a linha (canal virgem),
  // `archived` só a escondeu porque conversas/mensagens ainda a referenciam.
  // A auditoria precisa distinguir o que sumiu do que continua no banco.
  "channel.deleted",
  "channel.archived",
  // Contraparte de `archived`: a linha escondida voltou à vida (reconexão do
  // canal oficial, retomada do pareamento). Sem ela o histórico registra a
  // exclusão e cala sobre o canal ter voltado a receber e enviar. Emitida por
  // `lib/channels/reactivate.ts` — o único caminho de volta, e é o que faz a
  // frase acima valer para os DOIS casos em vez de para o que lembraram.
  "channel.reactivated",
  "authz.denied",
  "team.role_changed",
  "team.setor_changed",
  "team.nome_changed",
  // Modo entregador: ligar/desligar muda o que a pessoa vê ao entrar. É
  // escrita de admin sobre o vínculo de outro — entra no mesmo trilho.
  "team.motorista_changed",
  // Escopo de números do inbox (0296): o admin decide quais números o membro
  // enxerga. Sem rastro, "a conta administrativa viu o atendimento" não teria
  // como ser respondido depois.
  "team.canais_changed",
  "leads.bulk_assigned",
  "attendant.availability_changed",
  "routing.config_changed",
  // Mudar a régua do abandono (spec 16 §5.2) muda como TODO período passa a ser
  // lido — é mutação relevante, não preferência de exibição.
  "metrics.atrito_regua_changed",
  // O invariante 4 deixando de ser só leitura: quem marcou o próximo passo de
  // uma demanda, e qual. Sem isto, a única mutação que fecha o vazamento seria
  // a única sem rastro.
  "demanda.proximo_passo_definido",
  "routing.worker_run",
  "attendant.heartbeat_swept",
  "webhook.source_created",
  "webhook.source_updated",
  "webhook.source_deleted",
  "webhook.lead_received",
  "webhook.inbound_invalid_signature",
  "automation.rule_created",
  "automation.rule_updated",
  "automation.rule_deleted",
  "automation.rule_executed",
  "automation.run_resent",
  "ai.skill_imported",
  "ai.skill_installed",
  "ai.skill_uninstalled",
  "ai.router_created",
  "ai.router_updated",
  "ai.router_deleted",
  "ai.router_members_updated",
  "followup_flow.created",
  "followup_flow.updated",
  "followup_flow.published",
  "followup_flow.disabled",
  "followup_flow.deleted",
  "followup_flow.rolled_back",
  "followup.worker_run",
  "followup.silence_sweep_run",
  "followup_enrollment.created",
  "followup_enrollment.cancelled",
  // As quatro intervenções humanas num follow-up em andamento (0145). São
  // mutações, e mutação sem audit é decisão sem dono: "quem segurou este fluxo
  // por dois dias?" é pergunta que se faz depois, quando a linha do tempo já
  // não basta.
  "followup_enrollment.paused",
  "followup_enrollment.resumed",
  "followup_enrollment.snoozed",
  "followup_enrollment.step_skipped",
  "template.created",
  "template.updated",
  "template.deleted",
  "auth.signup_requested",
  "auth.signup_failed",
  "auth.signup_confirmed",
  "auth.signup_provision_failed",
  "auth.email_link_rejected",
  "auth.password_reset_requested",
  "auth.password_reset_request_failed",
  "auth.password_reset_completed",
  "auth.password_reset_failed",
  "tenant.created_by_signup",
  "conversation.snoozed",
  "conversation.snooze_cancelled",
  "conversation.snooze_watcher_run",
  "conversation.note_added",
  "conversation.note_deleted",
  "ai.case_replied",
  // O agente participando do chamado — separado de `ai.case_replied` (a pessoa
  // respondendo) porque juntar os dois apagaria justamente quem agiu.
  "ai.case_noted_by_agent",
  "ai.case_closed_by_agent",
  "pipeline.agent_mapping_updated",
  "pipeline.stage_created",
  "pipeline.stage_updated",
  "pipeline.stage_archived",
  "pipeline.created",
  "pipeline.updated",
  "pipeline.archived",
  // Só existe para o funil que nunca recebeu negócio: com histórico, a operação
  // vira `pipeline.archived` e a linha continua no banco.
  "pipeline.deleted",
  "system.update_requested",
  "system.update_finished",
  // IA 360 · wave 2 — o retorno agendado deixou de ser exclusividade do motor e
  // virou capacidade configurável. `followup_enrollment.*` é o motor de FLUXOS;
  // estas duas são a PROMESSA avulsa (cron_jobs), que é outra coisa e precisava
  // de código próprio para não somar duas grandezas no mesmo relatório.
  "followup.scheduled",
  "followup.cancelled",
  "lead.reactivation_proposed",
  // A marca da INSTALAÇÃO (nome, logo, cor, selo) trocada em `platform_branding`
  // — mutação de plataforma, não de tenant, e por isso sem `organization_id`.
  // Auditável porque muda a fachada que TODOS os clientes daquela instalação
  // veem, e a pergunta "quem repintou isto?" só tem resposta aqui: não há
  // event_log (nenhum handler consumiria o tipo — ver register-handlers.ts).
  "platform_branding.updated",
  "platform_google_oauth.updated",
  // A marca da ORGANIZAÇÃO (nome + cor) trocada em `organizations.settings.branding`
  // — mutação de TENANT, e por isso COM `organization_id` e com `resource_id` =
  // o uuid da org. É outra ação, e não `org.updated`, porque a pergunta que a
  // trilha responde é diferente: "quem repintou a marca desta empresa?" contra
  // "quem mexeu no cadastro dela?". Fundir as duas obrigaria a ler o metadata
  // para saber qual das duas coisas aconteceu.
  "org.branding_updated",

  // ── Vindos da `main` durante a continuação do épico ──────────────────
  // Chegaram pelo painel (`action-codes.ts`) no mesmo intervalo em que este
  // arquivo virou a fonte única. O merge pediu COMBINAÇÃO, não escolha de
  // lado: `ours` perderia estes oito; `theirs` perderia a derivação.
  "onboarding.quadro_montado",
  "onboarding.quadro_pulado",
  // O passo de ver o funcionário responder antes de terminar o wizard.
  "onboarding.agente_testado",
  "onboarding.agente_teste_pulado",
  "security.mfa_exigida",
  "security.mfa_dispensada",
  "security.mfa_desativada",
  // Havia convite no signup e ele não valia (expirado, ou emitido para outro
  // e-mail). Não é falha de sistema: é a recusa deliberada de abrir organização
  // nova para quem estava tentando entrar numa existente.
  "auth.signup_provision_recusado",

  // ── O teto de gasto de IA (migration 0159) ──────────────────────────────
  // Até aqui `PATCH /api/v1/ai/budget` não emitia NENHUMA linha de auditoria —
  // `grep -c "lib/audit" app/api/v1/ai/budget/route.ts` devolvia 0, e nenhum
  // dos códigos acima falava de orçamento. Um endpoint que mexe em dinheiro e
  // decide se a IA para de responder não deixava rastro de quem mexeu.
  //
  // São TRÊS e não um: "quem armou a parada" e "quem a desarmou" viram filtro
  // único e permanente no painel de auditoria. Efeito colateral que fecha uma
  // porta para sempre: a partir daqui, "este teto foi escolhido por um humano?"
  // é uma query em `api_audit_log` — nenhuma sessão futura precisa inventar um
  // `limit_set_at` para adivinhar intenção a partir do valor.
  //
  // Uma mutação = UMA linha: a transição para/de `bloquear` escolhe entre
  // `armed`/`disarmed`, e todo o resto (teto, limiar, off↔avisar) cai em
  // `limit_changed`. O metadata carrega antes/depois dos três campos, então o
  // que mudou está sempre na linha, qualquer que seja o código.
  "ai.budget_limit_changed",
  "ai.budget_enforcement_armed",
  "ai.budget_enforcement_disarmed",
  "contact.deleted",

  // A poda do histórico (issue #261). UMA linha por rodada que de fato
  // apagou algo — rodada que não apagou nada não é mutação e não ocupa
  // trilha (o mesmo critério do snooze-watcher e do recover-stuck-messages).
  //
  // Esta linha é o que impede o expurgo de virar apagamento silencioso de
  // auditoria: ela guarda quantas linhas saíram, sob que retenção, e é NOVA
  // demais para a chamada seguinte do expurgo alcançar — a trilha registra
  // a própria erosão em vez de encolher sem deixar marca.
  "retention.sweep_run",

  // ── A agenda conectada do Google (frente 3 do Calendário Vivo) ───────────
  // TRÊS e não uma, e a razão é a mesma das três do teto de gasto: cada uma
  // responde a uma pergunta diferente que alguém vai fazer ao painel meses
  // depois.
  //
  // `conexao_iniciada` é o único registro de que a pessoa CHEGOU a ir ao
  // Google — sem ela, uma conexão que morre no meio do caminho não deixa
  // rastro nenhum e o relato que chega é "cliquei e não aconteceu nada".
  //
  // `conexao_falhou` carrega o motivo em `metadata.reason`, e ele é o que
  // separa causas com desfechos opostos: `state_invalido` é retorno que não
  // dá para verificar, `scope_missing` é a pessoa tendo desmarcado permissão
  // na tela do Google, `cifra_indisponivel` é a instalação sem chave. As três
  // aparecem iguais para quem clicou; só a trilha distingue.
  //
  // ⚠️ Desistir NÃO é falha e não entra aqui: quem clica "Cancelar" na tela do
  // Google volta pelo callback, e auditar isso encheria a trilha de gente que
  // apenas mudou de ideia — o mesmo critério do cron que não fez nada.
  "agenda.google.conexao_iniciada",
  "agenda.google.conexao_falhou",
  "agenda.google.conexao_concluida",
  "agenda.google.conexao_desconectada",
  // Tipos de agendamento: mudar duração, categoria ou responsável muda o que a
  // IA oferece ao cliente, então é mutação de configuração e audita.
  "agenda.tipo_criado",
  "agenda.tipo_alterado",
  "agenda.tipo_desativado",
  // A rodada de renovação — e ela só audita quando FEZ algo, como manda a regra
  // do cron desta base. Uma linha por rodada com efeito, carregando a contagem:
  // é o que permite responder "quantas agendas precisaram reconectar esta
  // semana" sem varrer log de worker.
  "agenda.google.renovacao_executada",
  // A rodada da VOLTA. Também só audita quando fez algo, e a contagem carrega
  // `nossos_ignorados` de propósito: é o número que prova o anti-eco
  // funcionando — sem ele, esses eventos teriam virado compromisso fantasma.
  "agenda.google.sync_executado",

  // ── O compromisso em si (frentes 1 e 5 do Calendário Vivo) ──────────────
  // Marcar, remarcar e cancelar são mutações de um compromisso com hora e
  // pessoa. Cancelar em especial: é a única das três que alguém pode querer
  // negar ter feito.
  //
  // Não há `agenda.appointment_completed` nem `_no_show` aqui de propósito.
  // Esses dois não são mutação de intenção — são o registro de um fato que já
  // aconteceu no mundo, e vivem na timeline do lead (`ATIVIDADES_DA_AGENDA`,
  // em `lib/agenda/tipos.ts`), não na trilha de quem-fez-o-quê.
  "agenda.appointment_created",
  "agenda.appointment_rescheduled",
  "agenda.appointment_cancelled",
  // Relógio HTTP (Hobby / sem contêiner scheduler): uma batida que alguém
  // de fora chama. Só audita quando alguma tarefa mexeu em dado.
  "relogio.tick_run",

  // O catálogo da loja (migration 0204). Preço de venda é dado que a equipe
  // disputa — quem mudou e quando precisa ficar registrado.
  "catalog_product.created",
  "catalog_product.updated",
  "catalog_product.deleted",
  "catalog_product.imported",
  // Os pedidos comerciais (migration 0208). Dinheiro em movimento: criação e
  // alteração precisam de rastro append-only.
  "commercial_order.created",
  "commercial_order.updated",
  "commercial_order.items_updated",
  "commercial_order.duplicated",
  "commercial_order.deleted",
  // Aprovação do CLIENTE pelo link público do orçamento. Dois códigos porque são
  // dois fatos diferentes: `approved_by_client` é o pedido que entrou na fila com
  // o clique do cliente; `client_approved` é a aprovação REGISTRADA que ainda
  // espera o gerente (desconto acima do teto do vendedor). Sem a distinção, a
  // trilha diria "aprovado" para um pedido parado em `em_analise`.
  "commercial_order.approved_by_client",
  "commercial_order.client_approved",
  // Categorias e tabelas de preço (migration 0210). Preço de venda é dado que
  // a equipe disputa — mesmo motivo do catálogo.
  "catalog_category.created",
  "catalog_category.updated",
  "catalog_category.deleted",
  "price_table.created",
  "price_table.updated",
  // Expedição (migration 0212). Carga e entrega mexem com mercadoria em
  // movimento — quem embarcou e quem confirmou precisa de rastro.
  "shipment.created",
  "shipment.updated",
  "shipment.deleted",
  // Fechar a carga e dar baixa no que foi CONFIRMADO. Uma ação só para o ato
  // completo: dar baixa em um pedido de cada vez é `financial_payment.created`,
  // que já existe — duplicar aqui seria um segundo nome para o mesmo fato.
  "shipment.conciliado",
  // Fechamento de caixa (migration 0268). O que foi contado, o líquido e a
  // diferença — separado da baixa porque fechar caixa é CONFERIR dinheiro e
  // conciliar é DAR BAIXA. Juntar os dois num ato só seria a mistura entre
  // operação e dinheiro que a regra proíbe.
  "shipment.fechamento_salvo",
  "operational_alert.updated",
  "shipment_order.status",
  "shipment_order.removed",
  // Pedido que entrou na carga DEPOIS de ela montada: a doca não para, e
  // antes disto a única saída era excluir a carga e montar outra. Separado de
  // `shipment.created` porque é outro fato: a carga já existia.
  "shipment_order.added",
  // Separação (migration 0240). Conferência antes da rota: quem separou
  // e quando, por item — o romaneio diz o que deveria ir, isto diz o que foi.
  "shipment_order.separado",
  // Separação em lote: um ato da doca inteira, um evento. N eventos por item
  // fariam a trilha dizer "N conferências" quando houve um clique.
  "shipment.separacao_lote",
  "shipment_order.reconferido",
  // Vendedor autônomo (NEXUS FASE 10). Decisões do Orchestrator com a
  // trilha de governança no metadata (quem/agente/dados/ferramentas/
  // políticas/resultado) — o Decision Log se lê em /api/v1/audit.
  "ai.action.proposed",
  "ai.action.approved",
  "ai.action.rejected",
  "ai.policy.updated",
  "ai.action.executed",
  "shipment.proof_uploaded",
  // Roteirizador (migration 0231). Rota é dinheiro em movimento com GPS no
  // meio: otimização, sequência, posição manual, início e fim com rastro.
  "shipment.rota.geocodificada",
  "shipment.rota.posicao_manual",
  "shipment.rota.ordenada",
  "shipment.rota.iniciada",
  "shipment.rota.finalizada",
  // Distribuição por veículo (migration 0307). Confirmar QUEM leva O QUE é o
  // fato que o histórico de versões registra; separado de `rota.ordenada`
  // porque a ordem sozinha não diz o veículo — e é essa pergunta que o
  // operador faz quando a entrega dá errado.
  "shipment.rota.distribuida",
  // Address Recovery Engine (migration 0309). Recuperação de endereços com
  // histórico: confirma, rejeita e reverte são rastreáveis para não haver
  // correção silenciosa do endereço do cliente.
  // Entrada do endereço (migration 0311). 37% dos destinos não têm número e a
  // porta só vem de quem conhece o local: quem marcou e quem confirmou na
  // entrega precisam de rastro — é o que separa estimativa de prova.
  "shipment.rota.entrada_marcada",
  "shipment.rota.entrada_confirmada",
  // Checagem Google Maps por destino da carga (migration 0388). A evidência
  // que libera a carga para `em_rota` precisa de rastro de quem registrou e
  // de quem alterou o status/justificativa.
  "shipment.google_check.registrado",
  "shipment.google_check.atualizado",
  // Frota (migration 0306/0307). Capacidade e jornada decidem o que o
  // otimizador pode alocar; mudar isso sem rastro deixa a distribuição
  // inexplicável depois.
  "fleet.vehicle.created",
  "fleet.vehicle.updated",
  "fleet.vehicle.deleted",
  "fleet.driver.created",
  "fleet.driver.updated",
  "fleet.driver.deleted",
  // P1-4: a revisão das grafias é decisão humana sobre dados legados. Fica no
  // audit para o filtro da Expedição poder ser explicado depois.
  "fleet.driver_alias.linked",
  "fleet.driver_alias.driver_created",
  "fleet.driver_alias.ignored",
  // Compras e estoque (migrations 0242/0243, NEXUS §46–§47). Mercadoria e
  // dinheiro de compra com rastro de quem, quando e por quê.
  "supplier.created",
  "purchase.created",
  "purchase.status",
  "purchase.received",
  "inventory.movement",
  // Fiscal (migration 0213). Nota é fato fiscal: criação e cancelamento com
  // rastro de quem, quando e por quê.
  "invoice.created",
  "invoice.cancelled",
  "invoice.retry_requested",
  "invoice.emitted",
  "invoice.carta_correcao",
  /**
   * A nota rejeitada foi CORRIGIDA antes de voltar para a fila (05/11/2026).
   * Ação própria porque editar o documento fiscal é diferente de reenviar:
   * o reenvio é a mesma tentativa; a correção muda o que vai à SEFAZ.
   */
  "invoice.adjusted",
  "fiscal.inutilizacao",
  "fiscal.inutilizacao_retransmitida",
  "fiscal.historico_importado",
  "fiscal.cfop_equivalente",
  "fiscal_settings.updated",
  // RTC/IBS-CBS (0380, #1248 S3): alíquota efetiva mensal do Simples gravada
  // manualmente ou consultada na RFB — número que entra no crédito do
  // destinatário, então quem gravou e qual competência ficam na trilha.
  "fiscal_rtc_aliquota.upserted",
  /**
   * O certificado A1 foi ENVIADO.
   *
   * Ação separada de `fiscal_settings.updated` porque não é configuração: é a
   * chegada de uma credencial que assina nota fiscal. Quem troca o par
   * certificado/senha troca quem assina pela empresa, e isso precisa aparecer
   * no rastro com o mesmo peso de uma troca de senha — não diluído num
   * "atualizou a config" que também pega série e CFOP.
   */
  "fiscal.certificado_enviado",
  // Entradas (migration 0236). NF-e contra o CNPJ: sincronização, manifestação
  // e importação (estoque + contas a pagar) com rastro de quem e quando.
  "fiscal_entrada.sincronizada",
  "fiscal_entrada.manifestada",
  "fiscal_entrada.importada",
  "fiscal_entrada.ignorada",
  // Conferência (migration 0290): o portão que libera (ou barra) estoque.
  // Aprovar/rejeitar/reabrir são atos gerenciais com autor e data.
  "fiscal_entrada.conferencia_aprovar",
  "fiscal_entrada.conferencia_rejeitar",
  "fiscal_entrada.conferencia_reabrir",
  "fiscal_entrada.item_associado",
  "fiscal_entrada.item_desassociado",
  "pagavel.created",
  // Prospecção (migration 0220). Busca criada/pausada/cancelada e importação
  // em lote para o CRM — dinheiro futuro, rastro presente.
  "prospecting_search.created",
  "prospecting_search.state_changed",
  "prospect.updated",
  "business_prospect.raio_x",
  "prospect.deleted",
  "prospect.imported_to_crm",
  "lab.rodada",
  "prospect.importado_arquivo",
  "prospecting_settings.updated",
  // O PADRÃO DE MENSAGENS POR CATEGORIA (0283). Salvar muda o texto que TODA
  // campanha nova daquela categoria vai herdar; limpar devolve a categoria ao
  // "escrever à mão". São dois atos diferentes e o log diz qual foi.
  "prospecting_message_preset.saved",
  "prospecting_message_preset.cleared",
  "prospecting_campaign.updated",
  // Apagar campanha é a ÚNICA exclusão que desfaz reserva: o ledger de envios
  // dela cai junto (FK ON DELETE CASCADE) e as empresas voltam a ficar livres
  // para outra campanha. Quem apagou, qual campanha e quando fica registrado.
  "prospecting_campaign.deleted",
  // Leitura do público da campanha (a tela Campaigns showing "quem ela alcança").
  // Entrada nova no audit porque CONTAR público decide se alguém vira cliente
  // próprio por engano — e o registro é o que permite reconstituir isso.
  "prospecting_campaigns.public_read",
  // Metas comerciais (migration 0225). Meta é decisão gerencial com efeito no
  // dashboard de todo mundo — quem mudou e para quanto fica registrado.
  "commercial_goal.saved",
  // Comissões (migration 0226). Pagar e estornar comissão é evento de
  // dinheiro: quem, quando e de qual pedido.
  "commercial_commission.baixada",
  "commercial_commission.estornada",
  // Títulos (migration 0227). Receber e estornar parcela, idem.
  "commercial_titulo.baixado",
  "commercial_titulo.estornado",
  // Recebíveis (migration 0233). Entidade própria: gerar, pagar e estornar.
  "financial_receivable.created",
  "financial_receivable.generated",
  "financial_payment.created",
  "financial_payment.reversed",
  // Tarefas e atividades (migration 0229). Rotina de campo com rastro.
  "commercial_task.created",
  "commercial_task.concluida",
  "commercial_activity.created",
  // Venda Automática (spec 18 / migration 0246). A campanha decide para quem
  // a empresa fala e quanto gasta por dia — criar, pausar e pular/bloquear um
  // contato são gesto com dono, data e motivo.
  "automatic_sales.campaign_created",
  "automatic_sales.campaign_updated",
  "automatic_sales.campaign_deleted",
  "automatic_sales.queue_action",
  // IBPT (migration 0254). Importar a tabela oficial não mexe em nota, mas
  // muda o número que a tela mostra como imposto aproximado: rastro quem trouxe
  // qual exercício (chave/versão/fonte ficam nas linhas).
  "fiscal.ibpt_importado",
  // NCM sugerido pela tabela IBPT da org (0256). O valor grava em
  // `catalog_products.ncm_origem`, mas lá grava com a pessoa, o request e a
  // hora: sem este código o fiscal vê `sugerido` na linha e não vê QUANDO a
  // máquina escolheu nem quem salvou por cima.
  "catalog_product.ncm_sugerido",
  "catalog_product.ncm_lote",
  "commercial_orders.mercos_import.enqueue",
  // Sentinel (0313): a varredura e a decisão humana sobre a ocorrência. O
  // código `sentinel.run` é emitido quando houve efeito (achado, encerramento
  // ou falha) — rodada vazia e silenciosa é o próprio run no banco, não audit.
  "sentinel.run",
  "sentinel.occurrence_state",
  "sentinel.settings_changed",
  /** Nível 2 restrito (0325): antes/depois de uma correção de job aprovada. */
  /**
   * Gerente passou por cima de um limite no pedido (decisão 3, 20/11/2026).
   * O `metadata` carrega o que foi ignorado e o motivo declarado.
   */
  "commercial_order.override",
  /** Gerente liberou campanha acima do teto com motivo (0335). */
  "campaign.budget_override",
  /** Catálogo PDF: seleção/ordem/logo próprios, gerado sem persistir o arquivo. */
  "product_catalog.updated",
  "product_catalog.logo_uploaded",
  "product_catalog.logo_removed",
  /** Lançamento manual de mídia Meta por campanha (P1-17). */
  "campaign.spend.created",
  "campaign.spend.updated",
  "campaign.spend.deleted",
  /** Configuração de formas/prazos por organização (0334). */
  "settings.orcamento_pdf_changed",
  "settings.payment_method.created",
  "settings.payment_method.updated",
  "settings.payment_method.disabled",
  /**
   * O relatório das 18:00 é ligado/desligado por aqui (#1199 ficou com o motor
   * e sem porta). A trilha registra a decisão; o telefone não entra no audit.
   */
  "relatorio_diario.config_changed",
  "sentinel.correction_applied",
  "sentinel.correction_reverted",
  "sentinel.uf_confirmed",
  "sentinel.uf_confirmation_revoked",
  /** Cobrança da instalação vista pelo dono (lista cross-tenant, sem Stripe). */
  "platform_admin.billing_listed",
  /** Portal/checkout do Stripe abertos pela plataforma para OUTRA organização. */
  "platform_admin.billing_portal_opened",
  "platform_admin.billing_checkout_created",
  /**
   * Revisão de clientes duplicados (0355): o humano escolheu o vencedor e
   * confirmou a fusão, ou decidiu que não é a mesma pessoa. O `metadata`
   * carrega ids, contagens repontadas e o motivo — pedido repontado não
   * volta sozinho, então a trilha é o que permite reconstruir a decisão.
   */
  "contact.duplicate_dismissed",
  /**
   * Vínculo telefone↔usuário (ato 1/2). O código NUNCA entra no metadata; o
   * telefone entra mascarado. Sem a trilha, "quem pediu vincular este número"
   * não teria resposta depois que o vínculo autoriza escrita.
   */
  "phone_link.code_issued",
  "phone_link.received",
  "phone_link.refused",
  "phone_link.approved",
  "phone_link.rejected",
  "phone_link.revoked",
  /**
   * Carteira de Clientes (0386): status rápido mudou (patch, lote ou
   * tentativa). O `metadata` leva old/new para a trilha dizer de onde veio.
   */
  "contact.carteira_status_changed",
  /**
   * Rascunho de NF-e de venda avulsa (0390). Salvar, retomar e descartar é
   * gesto do operador num documento compartilhado da organização; o metadata
   * não leva o payload (pode ter nome/documento de cliente), só versão/grupos.
   */
  "fiscal_invoice_draft.created",
  "fiscal_invoice_draft.updated",
  "fiscal_invoice_draft.discarded",
  /**
   * IA Fase 1 (Plano 05 / G-IA1): manager ligou/desligou flags `o01`/`o02`/
   * `o08` por organização em `organizations.settings.ia_fase1`. O metadata
   * leva só o estado final booleano das flags; não há PII nem texto de consulta.
   */
  "ia_fase1.config_changed",
  /**
   * B-7 (0393): fila de aprovação por passo de capability critico. Cada
   * transição (pedido do agente, aprovação/rejeição humana, execução/falha)
   * vira uma linha; args entram só redigidos (nunca os originais).
   */
  "ai.approval_requested",
  "ai.approval_approved",
  "ai.approval_rejected",
  "ai.approval_executed",
  "ai.approval_failed",
  /**
   * App motorista (0397): login/logout, revogação de credencial, mutações de
   * entrega e gestão de aparelhos. Metadata sem token/hash/senha/PII.
   */
  "motorista_app.login",
  "motorista_app.logout",
  "motorista_app.credential_revoked",
  "motorista_app.device_revoked",
  "motorista_app.order_status",
  "motorista_app.proof_uploaded",
  "motorista_app.route_confirmed",
  /**
   * Ciência de aviso do primeiro login (D-24/P5): versão + hash + data/hora
   * registrados no BFF/auditoria, sem PII e sem chamar de consentimento.
   */
  "motorista_app.notice_acknowledged",
  /**
  /**
   * Ponte MIT da Expedição (P1, C-05): ingress de webhook da zona. Auditoria
   * sem PII/segredo — só tipo do evento/motivo da rejeição/conflito.
   */
  "expedicao.webhook_recebido",
  "expedicao.webhook_invalid_signature",
  "expedicao.webhook_conflito",
  "expedicao.webhook_divergencia_empresa",
  /**
   * SSO da Expedição (P1, A-03): troca de asserção JWT curta por sessão do
   * BFF. Metadata só com kid/papel/motivo; nunca token, asserção ou jti.
   */
  "expedicao.sso_token_emitido",
  "expedicao.sso_assertion_invalid",
  "expedicao.sso_replay",
  "expedicao.sso_claim_mismatch",
  /**
   * BFF de domínio da Expedição (P1, A-03b/C-04/C-08): sessão consumida,
   * logout, token curto Fleetbase emitido/revogado, membro alterado, gate de
   * publicação, arquivos privados e acessos negados. Sem token/segredo/PII.
   */
  "expedicao.bff_sessao_invalida",
  "expedicao.bff_acesso_negado",
  "expedicao.bff_logout",
  "expedicao.bff_token_fleetbase_emitido",
  "expedicao.bff_token_fleetbase_revogado",
  "expedicao.bff_membro_papel_alterado",
  "expedicao.bff_publicacao_negada",
  "expedicao.bff_publicacao_autorizada",
  "expedicao.bff_arquivo_enviado",
  "expedicao.bff_arquivo_baixado",
  "expedicao.console_ordem_lida",
  "expedicao.console_ordem_criada",
  "expedicao.console_ordem_atualizada",
  "expedicao.console_ordem_excluida",
  "expedicao.console_relatorio_exportado",
  "expedicao.console_arquivo_alterado",
  "expedicao.console_arquivo_removido",
  "expedicao.console_bootstrap",
  "expedicao.console_ember_sessao_emitida",
  "expedicao.console_logout_falhou",
  "expedicao.admin_auditoria_lida",
  "expedicao.frota_cadastro_criado",
  "expedicao.frota_cadastro_atualizado",
  "expedicao.frota_cadastro_removido",
  // P4.1 F2 — geração dos PDFs do fechamento da carga pelo BFF do console
  // (romaneio e fechamento de caixa). Leitura, mas deixa rastro de quem pediu.
  "shipment.romaneio_gerado",
  "shipment.fechamento_pdf_gerado",
  /** Gerência Fase 1: acesso permitido pelo gate do dono da organização. */
  "gerencia.acesso_permitido",
] as const;

/** Um código de auditoria. Derivado de `AUDIT_ACTIONS` — não redigite a lista. */
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
