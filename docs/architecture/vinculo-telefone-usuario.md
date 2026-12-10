# Vínculo verificado entre telefone e usuário

Identifica **quem** mandou uma mensagem de WhatsApp a partir do número, sem
transformar o telefone em fator de login. Não reseta senha, não substitui MFA e
não emite sessão.

## Três atos

| Ato | Quem faz | Efeito |
|---|---|---|
| 1. Emissão | owner/admin autenticado, com MFA provada no turno | código de 6 dígitos ligado a `user + org + sessão de auth + validade (10 min)` |
| 2. Recebimento | o telefone P manda o código pelo WhatsApp da empresa | vínculo `pending` em E.164; nada é autorizado |
| 3. Aprovação | o dono vê o número no app e confirma com MFA de novo | `active`; recusar apaga a linha |

O código **nunca** é ligado ao telefone na emissão: o número só é conhecido
quando a mensagem chega. Quem adivinhar ou receber um código vazado gera no
máximo um `pending` que o dono recusa.

## Contrato de endpoints

| Método e rota | Estado | O que faz |
|---|---|---|
| `POST /api/v1/me/phone-links` | **neste PR** | emite o código; devolve `{ code, expires_at, instructions }` uma única vez |
| `GET /api/v1/me/phone-links` | PR B | lista os vínculos do próprio usuário (RLS) |
| `POST /api/v1/me/phone-links/:id/approve` | PR B | exige MFA fresca, mostra o número e ativa |
| `POST /api/v1/me/phone-links/:id/reject` | PR B | apaga o `pending` |
| `DELETE /api/v1/me/phone-links/:id` | PR B | revoga o próprio vínculo, com motivo e autor |
| `POST /api/v1/admin/phone-links/:id/revoke` | PR B | platform admin revoga (celular perdido) |

Aprovar sem exibir o número em E.164 legível não vale.

## Decisões de implementação

- **`verified_session_id` é a `channel_sessions.id`** do número que recebeu o
  código, não a sessão de auth que o pediu. Se a organização trocar de número,
  o campo fica histórico e o vínculo continua válido porque é org-level.
- **O ato 2 não cria contato nem lead.** O ingest intercepta antes de
  `upsertContact`/`upsertConversation`; a mensagem com código não vira linha em
  `messages`, não gera preview e não entra no prompt. O corpo cru do webhook é
  redigido em `webhook_events_log`.
- **Recusa de número já ativo é genérica.** A resposta não distingue "é de
  outro usuário" de "não deu".
- **3 tentativas erradas matam a proposta.** Só a tentativa com o verbo
  (`vincular 123456`) conta; um número solto que não casa segue como mensagem
  normal. A 4ª já encontra o pedido morto.
- **MFA fresca:** TOTP provado nos últimos 5 minutos. Quem ainda não cadastrou
  segundo fator reconfirma a senha no mesmo pedido — o mínimo explícito, sem
  inventar fator que o produto não tem.
- **Um `pending` por usuário/org** e **um número `active` por organização**. A
  troca de número revoga o antigo no PR B; aqui o recebimento de outro telefone
  já revoga o `pending` anterior.
