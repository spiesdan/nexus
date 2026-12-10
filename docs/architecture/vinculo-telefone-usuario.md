# Vínculo verificado entre telefone e usuário

Identifica **quem** mandou uma mensagem de WhatsApp a partir do número, sem
transformar o telefone em fator de login. Não reseta senha, não substitui MFA e
não emite sessão.

## Três atos

| Ato | Quem faz | Efeito |
|---|---|---|
| 1. Emissão | owner/admin autenticado, com MFA provada no turno | código de 6 dígitos + discriminador público `AB12` ligados a `user + org + sessão de auth + validade (10 min)` |
| 2. Recebimento | o telefone P manda `vincular AB12 123456` pelo WhatsApp da empresa (inbound, `@lid` ou self-chat `fromMe`) | vínculo `pending` em E.164; nada é autorizado |
| 3. Aprovação | o dono vê o número no app e confirma com MFA de novo | `active`; recusar apaga a linha |

O código **nunca** é ligado ao telefone na emissão: o número só é conhecido
quando a mensagem chega. Quem adivinhar ou receber um código vazado gera no
máximo um `pending` que o dono recusa.

Só a mensagem explícita confirma: **`vincular AB12 123456`**. O código solto
(`123456`) nunca vira vínculo e segue como mensagem normal — número de 6 dígitos
em conversa de cliente é preço, CEP ou pedido. O discriminador `AB12` não é
segredo: identifica UMA proposta e permite debitar a tentativa errada nela.

## Contrato de endpoints

| Método e rota | Estado | O que faz |
|---|---|---|
| `POST /api/v1/me/phone-links` | **neste PR** | emite o código na sessão `aal2`; devolve `{ code, expires_at, instructions }` **uma única vez** |
| `GET /api/v1/me/phone-links` | **neste PR** | `{ phone_links: [...] }`; item: `id, phone_e164, phone_masked, status, created_at, approved_at, revoked_at, challenge_expires_at`. Só os do próprio usuário; `no-store`. |
| `POST /api/v1/me/phone-links/:id/approve` | **neste PR** | corpo só `{ id }`; `pending → active` condicional, com MFA fresca da SESSÃO (nunca do corpo) e papel admin |
| `POST /api/v1/me/phone-links/:id/reject` | **neste PR** | corpo só `{ id }`; apaga o `pending` do próprio usuário; exige a mesma MFA fresca |
| `POST /api/v1/me/phone-links/:id/revoke` | **neste PR** | corpo só `{ id }`; `active → revoked` com data e motivo; exige a mesma MFA fresca |
| `POST /api/v1/admin/phone-links/:id/revoke` | PR seguinte | platform admin revoga (celular perdido), rota separada |

O código **nunca mais é recuperável**: o GET não devolve código, gerar outro mata
o anterior, e a resposta do POST é `Cache-Control: no-store`. `/challenge` é
nome interno da tabela; a UI usa o POST acima.

Aprovar sem exibir o número em E.164 legível não vale. A prova de MFA é
`aal2` fresco da sessão; o corpo nunca carrega código, senha ou fator.

## Decisões de implementação

- **As três mutações exigem papel `admin` e MFA fresca da sessão**; o GET basta
  ser membro, porque lista só o que já é do próprio usuário. O corpo carrega só
  `{ id }`, e o id do corpo precisa bater
  com o do caminho; organização e usuário saem do cookie resolvido pelo guard.
  Vínculo de outra pessoa, de outra organização ou inexistente responde o MESMO
  404, e repetir aprovar/revogar no próprio vínculo é idempotente.
- **Toda mutação audita** (`phone_link.approved|rejected|revoked`), com o
  telefone mascarado; o código nunca entra.
- **A recusa também pede MFA:** apagar um pedido que nasceu de um código vazado
  é decisão de segurança. A tela do #1209 precisa elevar a sessão antes de
  recusar e revogar, como já faz para aprovar.

- **`verified_session_id` é a `channel_sessions.id`** do número que recebeu o
  código, não a sessão de auth que o pediu. Se a organização trocar de número,
  o campo fica histórico e o vínculo continua válido porque é org-level.
- **O ato 2 não cria contato nem lead.** O ingest intercepta antes de
  `upsertContact`/`upsertConversation`; a mensagem com código não vira linha em
  `messages`, não gera preview e não entra no prompt. O corpo cru do webhook é
  redigido em `webhook_events_log`. Vale para inbound, para chat `@lid` (o
  telefone real vem de `remoteJidAlt`) e para `fromMe` no self-chat: no
  self-host o número da empresa é o do dono, e `fromMe` só intercepta quando o
  chat normaliza para `channel_sessions.phone_number`.
- **O self-chat depende de `phone_number` gravado.** Onboarding (GET e POST),
  health e cron persistem o número observado com `gravarNumeroObservadoDaSessao`
  (mesma regra de validade de `numeroObservadoDaSessao`). Instalação fresca não
  fica mais com a coluna nula até alguém abrir o detalhe do canal.
- **Redação que falha não vira 200.** `redigirCodigoNoWebhookLog` aceita
  `raw_body` nulo e lança `ErroDeRedacaoDoWebhook` se não conseguir gravar; as
  rotas devolvem 5xx para o provedor reentregar.
- **Recusa de número já ativo é genérica.** A resposta não distingue "é de
  outro usuário" de "não deu".
- **3 tentativas erradas matam a proposta.** Só `vincular AB12 123456` conta; o
  incremento usa lock otimista em `attempts` e a reentrega do mesmo
  `external_id` não gasta duas. A 4ª já encontra o pedido `dead`; proposta
  vencida vira `expired` no ato da recusa.
- **`verified_at` só na aprovação.** O `pending` nasce sem `verified_at` e sem
  `approved_at`; o CHECK do banco recusa `active` sem os dois e `revoked` sem
  `revoked_at`.
- **MFA fresca:** TOTP provado nos últimos 5 minutos. Quem ainda não cadastrou
  segundo fator reconfirma a senha no mesmo pedido — o mínimo explícito, sem
  inventar fator que o produto não tem. A decisão (aprovar, recusar ou revogar)
  exige fator obrigatório no servidor: sem TOTP não há mutação.
- **Um `pending` por usuário/org** e **um número por organização** enquanto
  não revogado (índice `status <> 'revoked'`). A troca de número revoga o antigo
  quando o novo é aprovado; aqui o recebimento de outro telefone já revoga o `pending` anterior.
- **Segredo dedicado:** `PHONE_LINK_CODE_SECRET` (32+ chars) em `lib/env.ts`.
  Vazio desliga o vínculo em vez de cair para `INTERNAL_SECRET`.
