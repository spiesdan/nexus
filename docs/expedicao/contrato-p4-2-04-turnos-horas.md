# Contrato `p4204-v1` — P4.2-04 Turnos / Horas (Turnos, Horas, Intervalos/OnBreak, Escala/Schedule)

**Versão:** `p4204-v1` · **Data:** 01/01/2027 · **Status:** contrato em parecer (sem código de produção; parecer de contrato de Segurança no `ed770eee` **APROVADO COM CONDIÇÕES** — C-01..C-14 incorporadas nesta revisão — + revisão QA A–K aplicadas; reemissão do parecer de Segurança no SHA deste head e adendo Design pendentes; implementação bloqueada até os pareceres) · **Zona:** `spiesdan/nexus-expedicao` (`feat/p4-2-04-turnos-horas`, base main `c70c544c`) · **BFF:** `spiesdan/nexus` (`feat/p4-2-04-bff`, base main `d74fd3bf`) · **Flag:** `p4_2_04_turnos` (já no catálogo P4.2-09, `api/config/expedicao_p4209.php`, default `false`) · **Consumidores:** console **Turnos/Equipe** (Frontend, `feat/p4-2-04-turnos-horas-ui`) e app nativo (Mobile, **P5 HOLD** — só shape documentado aqui).

Este documento é a especificação **fechada** do módulo. Nada de regra de negócio é inventado: onde a regra é trabalhista/contábil/LGPD, o item fica em **§10 Lacunas / D-xx** como `PENDENTE`, com um **default técnico conservador** explícito que pode ser revisto pelo dono sem quebrar o envelope.

## 1. Fronteira e escopo

- **Console:** a UI fala **somente** same-origin com `/api/v1/expedicao/turnos/**` (sessão de console + Origin/CSRF nas mutações). O BFF chama a zona `/v1/expedicao/turnos/**` **server-to-server** com a credencial da organização decifrada no servidor (`expedicao_conexoes.credencial`, org/company da sessão de console), `Authorization: Bearer …`, TLS com IP fixado, sem redirect, timeout 8 s e teto de 2 MiB. **Allowlist fechada** das 24 operações de console (§6), sem proxy genérico.
- **Mutações BFF→zona levam também HMAC interno** `X-Expedicao-P4204` + identidade do ator de console resolvida no servidor (`X-Expedicao-P4204-Ator`), fail-closed (§5.3): a zona só aceita escrita/leitura quando o módulo está ligado **e** a assinatura confere; sem segredo configurado na zona → 503 (nunca libera).
- **Tenant** (`company_uuid`/`organization_id`/`tenant`) é sempre **negado no BFF** (header/query/body → 400/422) antes de chamar a zona; a company da zona vem da credencial da organização — o BFF nunca envia tenant. Na zona, `company_uuid` vem sempre de `session('company')` (API key da organização no grupo `fleetbase.api`; token pessoal/SSO → 403 `credencial_nao_permitida`).
- **App motorista (P5 HOLD):** as rotas e o shape compatíveis com `v3/data/shifts.ts` estão em §7. **Não há código de app nesta frente** e a zona **não expõe rotas de motorista (`/v1/expedicao/motorista/**`) em v1** (só shape documentado); o P5 exige contrato/G5 próprio com auth do motorista resolvendo `company_uuid`+`motorista_id` pelo vínculo, nunca por path/body (C-14).
- **Flag `p4_2_04_turnos=false` default** (fail-closed; lida por `ConfiguracoesOrganizacao::flagHabilitada($company, 'p4_2_04_turnos')`, linha ausente = `false`): leitura e escrita respondem **404** com a **constante única** `{"error":"Módulo desativado para a organização.","codigo":"modulo_desativado"}` em todas as 24 rotas/ids/tenants, **sem** ler/retornar dado, **sem** auditar e **sem** consultar tabelas do módulo (só lê a flag); estado indeterminado da flag (erro de leitura do banco) → **503 `indisponivel`** constante, nunca default ligado. Nenhuma migration/seed/config ativa a flag; sem migration no BFF; a zona tem migration própria `expedicao_p4204_*` + baseline/MANIFEST (C-02, C-14).
- **Ativação bloqueada** por **L10** (decisão de negócio + adendo LGPD próprio), pelos dados de jornada do motorista (**L3/L4/L6/L7**, retenção **L5**) e por **parecer Jurídico/DPO + D-10/D-10.1/D-10.11 definidos**; nenhum parecer ativa nada; sem staging/produção reais, sem dado real, sem tag/release/deploy. O PR da UI deve seguir o adendo Design e obter **4 PASS (QA + Segurança + RQA + Design)** no SHA exato dele (C-14).
- **Não toca** P4.2-08, P4.2-09, tracker, catálogo de flags/configurações, rotas existentes nem `qa/` fora do adendo G2 combinado.

## 2. Papéis, sessão e RBAC

- BFF: `autenticarConsole` (sessão de console). Sem sessão → **401 `unauthenticated`**. Origin/CSRF nas mutações é o do guard.
- `viewer+` (`expedicao:read`) lê; `manager+` (`expedicao:manage`) escreve. `agent`/`viewer` em rota de escrita → **403 `forbidden_role`** (sem chamar a zona). `viewer` não escreve; `manager` lê e escreve. Sem escopo por equipe em v1 (§10 D-10.12).
- Zona: API key da organização (`fleetbase.api`) → `session('company')`. Token pessoal/PAT/SSO no grupo de console → **403 `credencial_nao_permitida`**; sessão sem company → **403 `sem_organizacao`**.
- Papéis de negócio (motorista, gestor) **não** vêm de header/body: no console, o ator é o usuário da sessão; no app (P5), o motorista será resolvido pelo vínculo autenticado.

## 3. Domínio e vocabulário canônico

Códigos canônicos (servidor é dono; UI/app nunca recalculam por relógio local; rótulos PT-BR no adendo Design UX):

| Entidade | Campos canônicos | Vocabulário |
|---|---|---|
| **Turno** (`turno`) | `id` (uuid), `motorista_id` (uuid do driver da org), `inicio_em`/`fim_em` (ISO-8601 UTC), `status`, `state`, `publicado_em`, `iniciado_em`, `concluido_em`, `cancelado_em`, `cancelado_motivo`, `titulo` (≤120), `notas` (≤500), `versao` (int), `criado_em`, `atualizado_em` | `status` ∈ `agendado \| em_andamento \| concluido \| cancelado`; `state` (alias v3, derivado 1:1 pelo servidor) = `agendado→upcoming`, `em_andamento→on_shift`, `concluido→done`, `cancelado→cancelled` |
| **Jornada** (`jornada`, base de Horas / `DriverDutyPeriod`) | `id`, `motorista_id`, `turno_id` (uuid \| null), `inicio_em`, `fim_em` (ISO \| null = aberta), `situacao`, `origem`, `criado_em`, `atualizado_em` | `situacao` ∈ `aberta \| encerrada`; `origem` ∈ `console \| app` |
| **Intervalo** (`intervalo` / OnBreak, `DriverBreak`) | `id`, `motorista_id`, `turno_id` (uuid \| null), `inicio_em`, `fim_em` (ISO \| null = aberto), `duracao_prevista_min` (1..240 \| null), `situacao`, `origem` | `situacao` ∈ `aberto \| encerrado`; `origem` ∈ `console \| app` |
| **Horas** (consulta) | ver §4.4 | `situacao` ∈ `em_dia \| proximo_limite \| limite_atingido \| sem_regra`; em `p4204-v1` é **sempre `sem_regra`** (`rules=null`, D-10.1) |
| **Disponibilidade / Escala semanal** (`disponibilidade`) | `motorista_id`, `timezone` (somente leitura no console v1; fuso do motorista, default = fuso da org; alterável só no app P5), `semanal` (7 × `WeekdayHours`), `pedido` (objeto \| null), `atualizado_em` | `WeekdayHours`: `day` 1..7 (1=segunda…7=domingo), `available` bool\|null, `from`/`to` `HH:MM`\|null; `pedido.status` ∈ `pendente \| recusado` (aprovado aplica em `semanal` e limpa o pedido) |
| **Afastamento** (`ausencia` / time-away) | `id`, `motorista_id`, `de`, `ate` (`YYYY-MM-DD`), `status`, `motivo` (≤200 \| null), `motivo_recusa` (≤200 \| null), `criado_por_tipo`, `criado_em`, `revisado_em` | `status` ∈ `pendente \| aprovado \| recusado \| cancelado`; `criado_por_tipo` ∈ `console \| app` |
| **Auditoria** (`auditoria`) | `id`, `acao`, `recurso`, `recurso_id`, `ator_tipo`, `antes`/`depois` (JSON só de campos estruturados), `criado_em` | ações em §8.3; em v1 `ator_tipo` = `usuario` (ator assinado da sessão de console); `motorista` (app P5), `api_key` e `sistema` ficam reservados e não são emitidos em v1 |

Tempo: todos os instantes são **UTC ISO-8601** (`...Z`). Dias de calendário (`de`/`ate`, `data` do turno, semana `from`/`to`) são resolvidos no fuso da organização (`expedicao.fuso_horario`, P4.2-09, default `America/Sao_Paulo`). O console **não** aceita `timezone` em nenhuma entrada: como **query** → 400 `invalid_request` (§4.2); como campo no **corpo** do `PUT /disponibilidade/{motorista}` → 422 `payload_invalido` (chave extra). O console usa só o fuso da organização (`expedicao.fuso_horario`, P4.2-09, default `America/Sao_Paulo`) nas janelas (`meta.timezone`); `disponibilidade.timezone` é somente leitura no console v1 (fuso do motorista, default = fuso da org; alterável só pelo app P5). Só as rotas previstas do app (P5) aceitam `timezone` IANA validado (§7.1; §10 D-10.6). Nada de horário local sem fuso.

## 4. Rotas da zona (console) — `/v1/expedicao/turnos/**`

Grupo `fleetbase.api` (API key da org). `company_uuid` **só** de `session('company')`; nunca de corpo/query/header/caminho. Literais antes de `{id}`/`{motorista}`. `:id` e `:motorista` casam UUID estrito (`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`); fora do formato → **404 uniforme `nao_encontrado`** sem consultar o banco.

### 4.1 Tabela de rotas

| # | Método | Rota da zona | Operação | Envelope de sucesso |
|---|---|---|---|---|
| 1 | GET | `/v1/expedicao/turnos` | lista turnos | 200 `{data:[Turno], meta:{limite,cursor,tem_mais}}` |
| 2 | POST | `/v1/expedicao/turnos` | cria turno | 201 `{data:Turno}` |
| 3 | GET | `/v1/expedicao/turnos/auditoria` | auditoria append-only | 200 `{data:[Auditoria], meta:{limite,cursor,tem_mais}}` |
| 4 | GET | `/v1/expedicao/turnos/horas` | horas por motorista na janela | 200 `{data:[Horas], meta:{de,ate,timezone,regras:null,limite,cursor,tem_mais}}` |
| 5 | GET | `/v1/expedicao/turnos/intervalos` | lista intervalos | 200 `{data:[Intervalo], meta:{...}}` |
| 6 | POST | `/v1/expedicao/turnos/intervalos` | inicia/registra intervalo | 201 `{data:Intervalo}` |
| 7 | PATCH | `/v1/expedicao/turnos/intervalos/{id}` | encerra intervalo | 200 `{data:Intervalo}` |
| 8 | DELETE | `/v1/expedicao/turnos/intervalos/{id}` | cancela intervalo aberto | 204 sem corpo |
| 9 | GET | `/v1/expedicao/turnos/jornadas` | lista jornadas | 200 `{data:[Jornada], meta:{...}}` |
| 10 | POST | `/v1/expedicao/turnos/jornadas` | inicia/registra jornada | 201 `{data:Jornada}` |
| 11 | PATCH | `/v1/expedicao/turnos/jornadas/{id}` | encerra jornada | 200 `{data:Jornada}` |
| 12 | GET | `/v1/expedicao/turnos/disponibilidade` | escala semanal + pedido por motorista | 200 `{data:[Disponibilidade], meta:{...}}` |
| 13 | PUT | `/v1/expedicao/turnos/disponibilidade/{motorista}` | define a escala semanal (gestor) | 200 `{data:Disponibilidade}` |
| 14 | POST | `/v1/expedicao/turnos/disponibilidade/{motorista}/aprovar` | aprova pedido de horários | 200 `{data:Disponibilidade}` |
| 15 | POST | `/v1/expedicao/turnos/disponibilidade/{motorista}/recusar` | recusa pedido de horários | 200 `{data:Disponibilidade}` |
| 16 | GET | `/v1/expedicao/turnos/ausencias` | lista afastamentos | 200 `{data:[Ausencia], meta:{...}}` |
| 17 | POST | `/v1/expedicao/turnos/ausencias` | registra afastamento (pendente) | 201 `{data:Ausencia}` |
| 18 | POST | `/v1/expedicao/turnos/ausencias/{id}/aprovar` | aprova afastamento | 200 `{data:Ausencia}` |
| 19 | POST | `/v1/expedicao/turnos/ausencias/{id}/recusar` | recusa afastamento | 200 `{data:Ausencia}` |
| 20 | DELETE | `/v1/expedicao/turnos/ausencias/{id}` | cancela afastamento pendente | 204 sem corpo |
| 21 | GET | `/v1/expedicao/turnos/{id}` | lê turno | 200 `{data:Turno}` |
| 22 | PATCH | `/v1/expedicao/turnos/{id}` | edita turno (CAS por `versao`) | 200 `{data:Turno}` |
| 23 | POST | `/v1/expedicao/turnos/{id}/publicar` | publica turno para o motorista | 200 `{data:Turno}` |
| 24 | POST | `/v1/expedicao/turnos/{id}/cancelar` | cancela turno | 200 `{data:Turno}` |

### 4.2 Entrada estrita

- **Query:** só as chaves da tabela abaixo, **case-sensitive**, sem repetição (`?LIMITE=`, `?limite=1&limite=2`, chave desconhecida ou de tenant → **400 `invalid_request`**). `timezone` **não** é aceito como **query** em nenhuma rota do console (→ 400 `invalid_request`) e nem como campo de corpo no console (no `PUT /disponibilidade/{motorista}` → 422 `payload_invalido`); janelas e dias de calendário do console usam só o fuso da organização (`expedicao.fuso_horario`, P4.2-09, default `America/Sao_Paulo`), devolvido em `meta.timezone` (§4.4, D-10.6). Valores malformados → **422 `filtro_invalido`**; janela fora do limite ou `de > ate` → **422 `janela_invalida`**; cursor inválido/adulterado → **422 `cursor_invalido`**.

| Rota (§4.1) | Chaves de query permitidas |
|---|---|
| `GET /turnos` (1) | `de`, `ate`, `motorista`, `status`, `limite`, `cursor` |
| `GET /auditoria` (3) | `acao`, `recurso`, `limite`, `cursor` |
| `GET /horas` (4) | `de`, `ate`, `motorista`, `limite`, `cursor` |
| `GET /intervalos` (5) | `de`, `ate`, `motorista`, `situacao`, `limite`, `cursor` |
| `GET /jornadas` (9) | `de`, `ate`, `motorista`, `situacao`, `limite`, `cursor` |
| `GET /disponibilidade` (12) | `motorista`, `limite`, `cursor` |
| `GET /ausencias` (16) | `status`, `motorista`, `limite`, `cursor` |
| demais rotas (2, 6–8, 10–11, 13–15, 17–24) | nenhuma (query presente → 400 `invalid_request`) |

  - Valores: `de`/`ate` `YYYY-MM-DD` (default `de` = hoje−6 e `ate` = hoje no fuso da org; máximo **62 dias**; `intervalos`/`jornadas` filtram pelo `inicio_em` dentro da janela); `motorista` UUID; `status` csv ⊆ `{agendado,em_andamento,concluido,cancelado}` (turnos) ou ⊆ `{pendente,aprovado,recusado,cancelado}` (ausências); `situacao` ∈ `{aberto,encerrado}` (intervalos) ou `{aberta,encerrada}` (jornadas); `acao` (`^[a-z_]{1,40}(\.[a-z_]{1,40})?$`); `recurso` (`^[a-z_]{1,40}$`).
  - Paginação cursor: `limite` inteiro 1..200 (default 50), `cursor` opaco (base64url + HMAC do servidor com `(chave,id)`); ordenação estável `inicio_em ASC, id ASC` (turnos/intervalos/jornadas), `criado_em DESC, id DESC` (auditoria/ausências), `motorista_id ASC` (horas/disponibilidade). `meta.tem_mais` booleano e `meta.cursor` (string \| null).
- **Corpo:** `Content-Type: application/json` (senão **415 `content_type_invalido`**), ≤ **16 KiB** (413 `payload_muito_grande`), JSON objeto (JSON inválido/vazio → **400 `json_invalido`**; lista/null/escalar → **422 `payload_invalido`**). Chaves **exatas por rota em todos os níveis** (aninhados inclusos); chave extra, de tenant (`company_uuid`, `organization_id`, `tenant`, `organization` e variantes estritas `company`/`empresa`/`org`) ou de protótipo (`__proto__`, `constructor`, `prototype`) → **422 `payload_invalido` com `erros` por campo**, antes da zona. GET e DELETE não aceitam corpo: qualquer corpo não vazio → **400 `invalid_request`** (o BFF nunca envia corpo em GET/DELETE; o hash HMAC do corpo vazio é o de `""`). 204 sem corpo e sem `Location` (C-11).
- **POST de ação sem payload** (`publicar`, `aprovar`): corpo vazio ou `{}` apenas.
- **`Idempotency-Key` obrigatória em toda mutação** (POST/PATCH/PUT/DELETE): `^[A-Za-z0-9._:-]{8,200}$`; ausente/fora → **422 `idempotency_key_invalida`** `{erros:{idempotency_key:"obrigatoria"|"formato_invalido"}}`. Semântica em §4.5.
- **Turno:** `POST` `{motorista_id, inicio_em, fim_em, titulo?, notas?, publicar?}` (`publicar` bool opcional, default `false`; `true` já grava `publicado_em`). `PATCH` `{versao (int ≥ 1, obrigatório), inicio_em?, fim_em?, titulo?, notas?, status?}` — ao menos um campo de mudança além de `versao`; `status` só aceita transição `agendado→em_andamento` ou `em_andamento→concluido`; `publicar`/`cancelar` são rotas próprias. `cancelar` corpo `{motivo?}` (≤200). `titulo` 1..120, `notas` 1..500.
- **Intervalo:** `POST` `{motorista_id, inicio_em?, fim_em?, duracao_prevista_min?, turno_id?}` (`inicio_em` omitido = agora do servidor; `fim_em` omitido = aberto; `duracao_prevista_min` 1..240; `turno_id` do mesmo motorista). `PATCH` `{fim_em}` (obrigatório). `DELETE` cancela só intervalo **aberto**.
- **Jornada:** `POST` `{motorista_id, inicio_em?, fim_em?, turno_id?}` (mesmas regras; sem `duracao_prevista_min`). `PATCH` `{fim_em}`.
- **Disponibilidade:** `PUT` `{semanal: [7 × WeekdayHours]}` — **sem `timezone`**: campo `timezone` no corpo → **422 `payload_invalido`** (chave extra; fuso do motorista é somente leitura no console v1, D-10.6). `semanal` deve conter exatamente `day` 1..7 uma vez cada; `available=false|null` ⇒ `from`/`to` nulos; `available=true` ⇒ `from`/`to` `HH:MM` (`^([01]\d|2[0-3]):[0-5]\d$`) com `from < to` (turno que vira o dia é D-10.13). `aprovar` corpo vazio/`{}`; `recusar` `{motivo?}` (≤200).
- **Afastamento:** `POST` `{motorista_id, de, ate, motivo?}` (`de <= ate`, ambos `YYYY-MM-DD`, no máximo **60 dias**; `motivo` ≤200); `aprovar` vazio/`{}`; `recusar` `{motivo?}`; `DELETE` só `pendente`.
- **`motorista_id`/`{motorista}` de outra organização ou inexistente → 404 uniforme `nao_encontrado`** (mesmo status, headers e corpo; sem oráculo de existência). `motorista_id` com formato inválido → 422 `payload_invalido`.
- **Distinção de "formato inválido" (L):** (a) `{id}`/`{motorista}` malformado no **path** → **404 `nao_encontrado`** uniforme **sem consultar o banco** (§4.1); (b) `motorista_id` ou uuid de campo malformado no **corpo** → **422 `payload_invalido`** (erro de shape, `erros` por campo, sem oráculo de existência); (c) valor malformado em **query** (`motorista` não-UUID, data/hora fora do formato, etc.) → **422 `filtro_invalido`**; chave fora da allowlist, `case` errado, repetição ou chave de tenant → **400 `invalid_request`** (§4.2).
- Nenhum campo de corpo, query ou caminho aceita `company_uuid`, IP, ator, `criado_por`, `versao` (exceto o CAS do PATCH de turno), status de revisão ou timestamp de revisão.

### 4.3 Saída, envelopes, erros e headers

- **Sucesso:** `{ data, meta? }` da zona. Leituras 200, criação 201, ação/edição 200, DELETE 204 sem corpo. `Location` não é usado.
- **Erro sempre flat:** `{ "error": "<texto>", "codigo": "<slug>", "erros"?: { "<campo>": "<motivo>" } }`, sem ecoar valores/ids/campos recebidos/PII; 5xx é sempre `{error, codigo:"indisponivel"}` constante, sem pilha/detalhe interno; handlers de erro nunca ecoam o valor/id/campo recebido (C-07, C-11).
- Headers em **todas** as respostas da zona (sucesso, erro, 429 e 503): `Cache-Control: no-store, private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Request-Id` opaco (id opaco, sem valor sensível); sem CORS curinga (C-02, C-12).

| Status | Códigos (`codigo`) | Quando |
|---|---|---|
| 400 | `invalid_request`, `json_invalido` | query fora da allowlist/case/repetição/tenant; JSON inválido/vazio |
| 401 | `nao_autorizado` | HMAC interno ausente/malformado/expirado/replay (zona) |
| 403 | `credencial_nao_permitida`, `sem_organizacao` | token pessoal/PAT/SSO no grupo de console; sessão sem company |
| 404 | `nao_encontrado` (uniforme), `modulo_desativado` | cross-tenant/inexistente/id fora do formato; flag `p4_2_04_turnos=false` |
| 409 | `turno_sobreposto`, `conflito_de_versao`, `transicao_invalida`, `intervalo_aberto`, `intervalo_sobreposto`, `intervalo_encerrado`, `jornada_aberta`, `jornada_sobreposta`, `jornada_encerrada`, `sem_pedido_pendente`, `ausencia_sobreposta`, `ausencia_ja_revisada`, `idempotency_conflito`, `idempotency_em_andamento` | invariantes técnicas e concorrência (§4.4, §4.5) |
| 413 | `payload_muito_grande` | corpo > 16 KiB |
| 415 | `content_type_invalido` | `Content-Type` ≠ `application/json` em rota com corpo |
| 422 | `payload_invalido`, `filtro_invalido`, `janela_invalida`, `cursor_invalido`, `idempotency_key_invalida` | validação de entrada (com `erros` por campo em `payload_invalido`) |
| 429 | `muitas_requisicoes` | rate limit; `Retry-After` inteiro ≥ 1 |
| 503 | `indisponivel` | banco/cache/flag indisponível, HMAC sem segredo configurado na zona; sem detalhe interno |

### 4.4 Transições e invariantes técnicas (defaults conservadores, ver §10)

- **Turno `status`:** `agendado → em_andamento → concluido`; `agendado|em_andamento → cancelado`; `concluido` e `cancelado` são terminais. `PATCH status` fora disso → **409 `transicao_invalida`**. Nenhuma transição automática por relógio/telemetria (D-10.8).
- **Publicar:** só em `agendado` ainda não publicado → grava `publicado_em` e incrementa `versao`; já publicado → **200 no-op** (mesmo `data`, **sem nova auditoria e sem incrementar `versao`**); em `em_andamento|concluido|cancelado` → 409 `transicao_invalida`. **Cancelar:** em `concluido|cancelado` → **409 `transicao_invalida`** (terminais); em `agendado|em_andamento` → status `cancelado`, grava `cancelado_em`/`cancelado_motivo` e incrementa `versao`. Editar turno já publicado (inicio/fim/status) grava `alteracao_pendente` `{em, de_inicio_em, de_fim_em, de_status}` para o `changed` do app até o motorista marcar visto (P5): em **edições múltiplas antes do visto**, `de_*` preserva os valores do último `publicado_em`/`visto_em` (não são sobrescritos) e só `em` e os valores finais (`inicio_em`/`fim_em`/`status` correntes) mudam.
- **Sobreposição de turno:** criar/editar turno de forma que `[inicio_em, fim_em)` cruze outro turno do mesmo motorista em `agendado|em_andamento` → **409 `turno_sobreposto`**. Duração máxima 24 h e `inicio_em < fim_em` → 422 `payload_invalido` (D-10.13).
- **CAS do turno:** `PATCH` com `versao` diferente da atual → **409 `conflito_de_versao`**; sucesso incrementa `versao`. `publicar`/`cancelar` também incrementam `versao`.
- **Intervalo:** no máximo **1 aberto por motorista** (409 `intervalo_aberto`); intervalo novo não pode sobrepor outro do mesmo motorista (409 `intervalo_sobreposto`); `fim_em > inicio_em`, duração ≤ 24 h (422). `PATCH` num intervalo já encerrado: mesmo `fim_em` → 200 no-op; diferente → 409 `intervalo_encerrado`. `DELETE` em encerrado → 409 `intervalo_encerrado`. `turno_id` de outro motorista/inexistente → 422 `payload_invalido`.
- **Jornada:** no máximo **1 aberta por motorista** (409 `jornada_aberta`); sem sobreposição com outra jornada do mesmo motorista (409 `jornada_sobreposta`); `fim_em > inicio_em`, ≤ 24 h (422). `PATCH` em encerrada: mesmo `fim_em` → 200 no-op; diferente → 409 `jornada_encerrada`.
- **Disponibilidade:** o pedido (`pedido`) tem shape canônico JSON `{"status":"pendente"|"recusado","dias":[7 × WeekdayHours],"enviado_em":ISO,"revisado_em":ISO|null,"motivo_recusa":string|null}` (ou `null` quando nunca houve/foi limpo), devolvido igual no GET/PUT/aprovar/recusar. `PUT` substitui `semanal` e **não aceita `timezone`** (presente no corpo → 422 `payload_invalido` como chave extra); `disponibilidade.timezone` é somente leitura no console v1 (default = fuso da org; alterável só pelo app P5) e não altera `expedicao.fuso_horario` nem `meta.timezone` das janelas (sempre o fuso da org). `PUT` zera `pedido` para `null` (inclusive `recusado`) e audita `escala.horarios_atualizados`. `aprovar`: exige `pedido.status=="pendente"` (senão **409 `sem_pedido_pendente`**), aplica `pedido.dias` em `semanal`, zera `pedido` para `null` (o estado "aprovado" não é persistido) e audita `escala.horarios_aprovados`. `recusar`: exige `pendente` (senão 409 `sem_pedido_pendente`), grava `pedido.status="recusado"`, `revisado_em=agora`, `motivo_recusa` e audita `escala.horarios_recusados`. `timezone` no console **não** é aceito em nenhuma entrada (query → 400 `invalid_request`; corpo do PUT → 422 `payload_invalido` como chave extra); `timezone` IANA válido (`DateTimeZone`, ≤ 64 chars; ex. `America/Sao_Paulo`, default = fuso da org) é aceito só nas rotas previstas do app (P5, §7.1). `pedido.revisado_em` é `null` enquanto `pendente` e preenchido só em `recusado`.
- **Afastamento:** nasce `pendente`; `aprovar`/`recusar` só em `pendente` (senão **409 `ausencia_ja_revisada`**); `DELETE` só em `pendente` (só `cancelado`); sobreposição com afastamento `pendente|aprovado` do mesmo motorista → **409 `ausencia_sobreposta`**. Aprovar afastamento **não** altera turnos nem disponibilidade (D-10.7).
- **Horas (`GET /horas`):** janela = `[de 00:00:00, (ate+1) 00:00:00)` no fuso da org convertida para instantes UTC. Uma linha por motorista com **qualquer** registro que intersecte a janela (turno, jornada ou intervalo), ordenada por `motorista_id`:
  `{motorista_id, de, ate, situacao:"sem_regra", planejado_s, trabalhado_s, intervalo_s, turnos:{total,agendados,em_andamento,concluidos,cancelados}, jornadas:{quantidade,aberta}, em_jornada, em_intervalo, intervalo_atual:Intervalo|null, as_of}`.
  - **`turnos`** considera os turnos com **`inicio_em` dentro da janela** (qualquer status): `total` inclui cancelados; `agendados/em_andamento/concluidos/cancelados` são a contagem por `status` (`total` = soma dos quatro). **`planejado_s`** = Σ `(fim_em − inicio_em)` (duração **inteira** do turno, mesmo que termine depois de `ate`) desses turnos, **excluindo os cancelados**.
  - **`trabalhado_s`** = Σ do **recorte** `[inicio_em, fim_em) ∩ janela` das jornadas que intersectam a janela (jornada aberta ⇒ `fim_em` = `as_of`, recortado na janela); **`intervalo_s`** = idem para os intervalos; **`jornadas.quantidade`** = jornadas que intersectam a janela; **`jornadas.aberta`** = existe jornada aberta do motorista em `as_of` (dentro ou fora da janela). **Segundos exatos, sem arredondamento**; soma em UTC antes de qualquer formatação.
  - `regras` em `meta` é sempre `null` em v1 e `situacao` sempre `sem_regra` (D-10.1). `em_jornada`/`em_intervalo`/`intervalo_atual` refletem o estado **agora** (`as_of`), não só a janela. `meta` = `{de, ate, timezone, regras:null, limite, cursor, tem_mais}`.
- `motorista_nome` não vai no payload (a UI resolve no cadastro de motoristas P4.2-01); `window`/`revisado_por`/`ator_uuid`/`by` são **null/omitidos** em v1 (D-10.14).

### 4.5 Idempotência (`Idempotency-Key`)

- Obrigatória em toda mutação (§4.2). Tabela `expedicao_p4204_idempotencia` com **único `(company_uuid, key_hash)`** (`key_hash = sha256(key)`; a chave é escopada à organização e vale para qualquer rota) e colunas `metodo`, `caminho` (caminho da zona, ex. `/v1/expedicao/turnos/{uuid}/cancelar`), `hash_corpo = sha256(corpo bruto)`, `estado` (`em_andamento|concluida`), `status_resposta`, `corpo_resposta` (≤ 64 KiB), `criado_em`, `expira_em` (**7 dias**, `idempotencia.ttl_s=604800`, alinhado a `retencao.idempotencia_dias=7` do P4.2-09).
- **Reserva atômica** antes de executar (unique insert em `(company_uuid, key_hash)`). Segunda requisição **concorrente** com a mesma chave → **409 `idempotency_em_andamento`**. Chave já `concluida` e expirada → trata como nova.
- **Replay** (mesma `company_uuid` + mesma chave + mesmo `metodo` + mesmo `caminho` + mesmo `hash_corpo`, `estado=concluida`): devolve **status e corpo originais** com header `Idempotency-Replayed: true`, **sem reexecutar** nem gerar nova auditoria (inclusive **DELETE → replay 204 sem corpo**). Chave de outra organização não casa (o único é `(company_uuid, key_hash)`) e **nunca** devolve resposta de A: a chave de A usada por B segue o fluxo normal de B (isolada, sem oráculo de existência) (C-08).
- **Conflito:** mesma chave com **`hash_corpo` diferente, ou outro `metodo`/outro `caminho`** → **409 `idempotency_conflito`** (a chave é única por organização; reutilizá-la em outra mutação ou com outro corpo é conflito, não linha nova). Crescimento/expurgo: chaves expiradas (7 d) podem ser expurgadas em rotina/lote fora do tempo de requisição (D-10.10); nada apaga em tempo de requisição.
- **4xx de validação/negócio e 5xx não consomem a chave**: o registro é liberado e o retry com a mesma chave é aceito. Só **2xx** fica gravado. A chave (nem o corpo) nunca vai para log/auditoria/resposta.
- BFF: valida o formato e **encaminha a mesma `Idempotency-Key`** à zona (o replay é resolvido na zona; o BFF não guarda cache de resposta próprio). `Idempotency-Replayed` é repassado ao console.
- **Testes obrigatórios:** mesma chave em duas mutações diferentes (mesmo corpo, rota diferente) → 409 `idempotency_conflito`; mesmo path com corpo divergente → 409 `idempotency_conflito`; replay mesma chave/mesmo corpo → resposta original (inclui DELETE 204 sem corpo); replay 2xx **não** duplica auditoria; chave expirada → nova execução; concorrente → 409 `idempotency_em_andamento`; 4xx/5xx liberam a chave; chave de A usada por B → fluxo isolado de B (nunca resposta de A); `Idempotency-Key`/corpo nunca em log/auditoria/resposta (C-08).

### 4.6 Rate limit (zona, console)

- Janela 60 s, buckets HMAC-SHA256 com **segredo dedicado ≥ 32 chars** `EXPEDICAO_P4204_RATE_SECRET` e **separação de domínio**: a chave de rate é derivada por HMAC-SHA256 com prefixo de propósito `expedicao:p4204:rate:v1:` (o HMAC interno usa `expedicao:p4204:hmac:v1:`; nunca o mesmo segredo cru para dois propósitos). Fallback só de variável **ausente**: `EXPEDICAO_P4204_RATE_SECRET` → `EXPEDICAO_P4204_BFF_SECRET`/`_PREVIOUS` se ≥ 32, **sempre com o prefixo de propósito**; variável presente porém curta/inválida, ou ausente em toda a cadeia → **503 `indisponivel` fail-closed**; **nunca `app.key`**, nunca API key/tenant crus. Buckets `exp:p4204:console:r:{hmac_chave}` (leitura 240/min), `exp:p4204:console:r:org:{hmac_org}` (600/min), `exp:p4204:console:w:{hmac_chave}` (escrita 60/min), `exp:p4204:console:w:org:{hmac_org}` (120/min), onde `hmac_chave`/`hmac_org` = HMAC-SHA256 de `(chave|org)` com o segredo de rate derivado (nunca uuid/org/API key crus em chave de cache, resposta ou log).
- Estouro → **429 `muitas_requisicoes`** com `Retry-After` inteiro ≥ 1 (segundos até virar a janela) e headers `no-store`. **Store de rate indisponível → 503 `indisponivel` (fail-closed)**, nunca libera. O rate roda depois de auth/flag/HMAC (nunca antes de autenticar; só BFF autenticado chega nele). BFF e zona contam em namespaces/buckets distintos (`exp:bff:p4204:*` × `exp:p4204:console:*`) com os limites declarados, sem contagem dupla do mesmo bucket para a mesma requisição (C-05, C-13).

## 5. BFF same-origin — `/api/v1/expedicao/turnos/**` (`spiesdan/nexus`)

### 5.1 Rotas BFF (1:1 com a zona, mesma tabela §4.1)

Prefixo BFF `/api/v1/expedicao/turnos`; cada linha `#1..#24` de §4.1 vira a rota same-origin homônima (ex.: `POST /api/v1/expedicao/turnos/intervalos` → zona `POST /v1/expedicao/turnos/intervalos`), com os mesmos parâmetros/query/corpo/limites. **Allowlist fechada** de 24 operações; sem proxy genérico e sem encaminhar query/cabeçalho desconhecido.

| Papel mínimo | Operações (§4.1) |
|---|---|
| `viewer` (`expedicao:read`) | 1, 3, 4, 5, 9, 12, 16, 21 (GET) |
| `manager` (`expedicao:manage`) | 2, 6, 7, 8, 10, 11, 13, 14, 15, 17, 18, 19, 20, 22, 23, 24 (mutações) |

Guard de rotas (C-01): a liberação de borda em `public-paths.ts` é uma **regex ancorada no conjunto fechado das 24 operações** (mesmo padrão do P4.2-08; **nunca** prefixo `/^\/api\/v1\/expedicao\/turnos\//` nem catch-all), fora de rotas públicas; **cada handler** chama `autenticarConsole` (`expedicao:read`/`expedicao:manage`); teste de inventário prova que subpath novo, prefixo vizinho, barra dupla e `/../` não ficam públicos; `inventario-rotas.md` atualizado.

### 5.2 Entrada e saída no BFF

- Tenant em header/query/body → **400 `invalid_request`** (header/query) ou **422 `payload_invalido`** (body), antes da zona. Query/case/repetição/allowlist → 400 `invalid_request`; corpo 415/413/400/422 e `Idempotency-Key` (422 `idempotency_key_invalida`) validados no BFF com as mesmas regras da zona. Chaves exatas em todos os níveis (aninhados inclusos); chave extra/de tenant (`company_uuid`, `organization_id`, `tenant`, `organization`, `company`/`empresa`/`org`) ou de protótipo (`__proto__`, `constructor`, `prototype`) → 422 `payload_invalido` com `erros` por campo, **antes** da zona (C-11).
- **Sucesso:** `{ data, meta? }` da zona (status preservado: 200/201/204). **Erro sempre flat** `{ error, codigo, erros? }` — inclusive guard (401 `unauthenticated`, 403 `forbidden_role`, CSRF/Origin `csrf_origin_invalido`/`csrf_token_invalido`, 400 `invalid_request`, 422). 4xx de negócio da zona (400/404/409/413/415/422/429) são preservados com status e envelope; **429** repassa `Retry-After` inteiro ≥ 1; `Idempotency-Replayed` é repassado.
- **Zona 401/403 (HMAC/credencial), 3xx, 5xx, JSON fora do envelope `{data,meta?}`/`{error,codigo,erros?}`, conexão/credencial/segredo ausente → 503** `{ "error": "Turnos indisponível.", "codigo": "indisponivel" }`, sem detalhe interno. Nunca há fallback local nem dado inventado.
- **Headers em todas as respostas** (sucesso, erro e guard): `Cache-Control: no-store, private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Request-Id` opaco (sem valor sensível); sem CORS curinga (C-12).
- **Rate no BFF (C-05, C-13):** janela 60 s por HMAC da sessão (`usuario_uuid`) e por HMAC da organização, buckets `exp:bff:p4204:r:{hmac_sessao}` (240/min) e `exp:bff:p4204:r:org:{hmac_org}` (600/min), `exp:bff:p4204:w:{hmac_sessao}` (60/min) e `exp:bff:p4204:w:org:{hmac_org}` (120/min), chaves com HMAC-SHA256 e prefixo de propósito `expedicao:p4204:rate:v1:` usando o **mesmo nome** `EXPEDICAO_P4204_RATE_SECRET` (≥ 32; fallback só de variável ausente para `EXPEDICAO_P4204_BFF_SECRET` ≥ 32 com o mesmo domínio; `_PREVIOUS` na rotação; nunca uuid/org crus; presente inválida/ausente → **503 fail-closed**); estouro → **429 `muitas_requisicoes`** + `Retry-After` inteiro ≥ 1; store indisponível → **503 fail-closed**; roda depois de sessão/Origin-CSRF e RBAC, antes da zona.
- **Sem PII/segredo em log (C-07):** nada de corpo, query, headers, `Authorization`, credencial decifrada, `Idempotency-Key`, `corpo_resposta`, `titulo`/`notas`/`motivo`/`motivo_recusa` ou IP em log/resposta de erro; UUIDs de path/query redigidos/omitidos no log de request; `beforeSend` do Sentry higieniza (não confiar só nele); testes com marcador `PII_MARKER` provam ausência em log/auditoria/resposta de erro. O BFF não audita (a auditoria é da zona; o ator vai assinado no HMAC).

### 5.3 BFF→zona (server-side, fail-closed)

- `Authorization: Bearer <credencial da org>` decifrada no servidor (`expedicao_conexoes`, org da sessão) + HMAC; origem da zona só de env validada (`EXPEDICAO_ZONA_ORIGEM_PADRAO`); TLS com IP fixado, sem redirect, timeout 8 s, teto 2 MiB; sem CORS curinga; credencial/segredo nunca no browser, resposta ou log. Credencial ausente/erro de decifra → **não chama a zona** → 503 `indisponivel` (C-12).
- **HMAC interno (todas as chamadas de console, inclusive GET e DELETE):** headers `X-Expedicao-P4204: t=<unix>,n=<nonce>,v1=<hex64>` e `X-Expedicao-P4204-Ator: usuario:<uuid>`. **Canonical exato (campos unidos por `\n`, sem `\n` final):** `METODO` + `\n` + `<caminho_com_query>` + `\n` + `<sha256_hex(corpo bruto)>` + `\n` + `<t>` + `\n` + `<n>` + `\n` + `<ator_token>`.
  - `<caminho_com_query>` = **request-target** da zona: path começando por `/` + (se houver query) `?` + query. **Query canônica:** só chaves allowlisted da rota (§4.2), sem repetição, ordenadas por chave em ordem ASCII/bytes, `k=v` com o **percent-encoding exato enviado pelo BFF** (`encodeURIComponent`, espaço `%20`, sem `?` quando vazia). O BFF assina exatamente o request-target que transmite; a zona verifica sobre o request-target **cru** recebido (path normalizado do roteador + `QUERY_STRING` bruto), **sem** decodificar/reencodificar nem reordenar; valores com `,` `:` `+` `~` e espaço seguem o encoding emitido pelo BFF.
  - `<ator_token>` = **valor exato do header `X-Expedicao-P4204-Ator`** (`usuario:<uuid>` com UUID em **minúsculas**: `^usuario:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`; origem exclusiva da sessão de console no BFF, resolvido no servidor, **nunca** do body/query/header não assinado). `<sha256_hex(corpo bruto)>` = SHA-256 do corpo exato transmitido; vazio em GET/DELETE = `e3b0c442…b855`.
  - `METODO` em maiúsculas; `t` = Unix UTC em segundos (≤ 12 dígitos; skew ≤ 60 s); `n` = 16 bytes aleatórios base64url (`^[A-Za-z0-9_-]{16,128}$`, novo por requisição); `v1` = hex minúsculo de 64.
  - **Segredo** `EXPEDICAO_P4204_BFF_SECRET` (≥ 32 chars; domínio HMAC `expedicao:p4204:hmac:v1:`; `EXPEDICAO_P4204_BFF_SECRET_PREVIOUS` aceito **só para verificação** durante rotação; skew ≤ 60 s). **Anti-replay:** `SET NX EX 180` no cache compartilhado (`bff.nonce_ttl_s=180`, ≥ 2× skew e ≥ 120 s); nonce repetido → 401; cache de replay indisponível → 503. O corpo assinado é exatamente o corpo enviado. **Testes obrigatórios (C-03):** query com `,` `:` `+` `~` e espaço codificados, `_PREVIOUS` na rotação, nonce repetido, skew expirado, corpo adulterado, assinatura inválida.
- **Zona (C-04, C-06):** sem segredo ≥ 32 configurado → **503 `indisponivel`** (fail-closed); HMAC **ou** header de ator ausente/malformado/assinatura inválida/expirado/nonce repetido → **401 `nao_autorizado`** (mesma resposta em todos os casos, sem detalhe); ator só é aceito do header assinado (`usuario:<uuid>` minúsculo), nunca do corpo/query/header não assinado; se a zona tiver a tabela de usuários do console da org, valida que o uuid pertence à `company_uuid` (senão 401/403 sem detalhe); **não há chamada de console aceita sem HMAC + ator** (API key da org sozinha não passa; `ator_tipo:"api_key"` reservado, não emitido em v1). **BFF sem segredo (fallback unsigned só com variável AUSENTE):** chama a zona sem assinatura — com flag off a zona responde 404 `modulo_desativado` (repassado, sem ler dado); com flag on a zona responde 401 → BFF mapeia para **503** (fail-closed). Segredo **presente porém curto (<32) ou com formato inválido → 503 no BFF sem chamar a zona** (nunca degrada para assinatura vazia/errada). Nunca pula a zona.
- Ordem na zona: `fleetbase.api` (API key da org; PAT/SSO 403) → recusa token pessoal → company da sessão → **flag** (`false` → 404 `modulo_desativado`; erro DB → 503) → **HMAC + ator** (sem segredo 503; ausente/inválido 401) → rate (429/503) → `Idempotency-Key` (mutação; 422/409) → validação → execução/auditoria.

## 6. Fora do escopo do primeiro PR

- Sem migration/seed/flag no BFF; sem migration que ative a flag na zona; sem UI (Frontend), sem app (Mobile, P5 HOLD), sem rota de motorista na zona em v1, sem tag/release/deploy, sem dado real/staging/produção.
- Não altera P4.2-08 (rastreio), P4.2-09 (flags/settings, exceto ler `p4_2_04_turnos` já existente), tracker, `qa/expedicao-p1-g2/**` fora do adendo G2 P4.2-04 acordado com QA, nem `api/config/expedicao_p4209.php` (flag já existe; nada de ativá-la).
- **G2/C-07 (rotas novas) nos dois repos:** (a) **BFF `spiesdan/nexus`** — cada um dos 24 `route.ts` novos em `app/api/v1/expedicao/turnos/**` precisa de caso adversarial negativo no catálogo `qa/expedicao-p1-g2/catalogo` via **adendo QA** (padrão `ADV-API-*`, `rotas-planejadas-g2.json` + `mapa-rotas-g2.json`; selo 144/144 preservado e hashes conferindo com `PROVENIENCIA.json`; `node scripts/ci/g2-rota-caso.mjs` exit 0 local e no CI verify); `inventario-rotas.md` atualizado; `.env.example` só com nomes vazios; `.changes` presente; (b) **zona `spiesdan/nexus-expedicao`** — allowlist `ROTAS_APP_P4204` com as 24 rotas + `g2-rota-caso --self-test` **sem waiver** (rotas de app não existem em v1; a allowlist só cobre o contrato); migration `expedicao_p4204_*` versionada + baseline + `MANIFEST.md`; `.changes` presente. Sem rotas `/int` novas nesta frente; `qa/expedicao-p1-g2/**` é da QA (o backend só entrega o adendo acordado, byte-a-byte) (C-10).

## 7. App motorista (P5 HOLD) — rotas previstas e compatibilidade com `v3/data/shifts.ts`

Documentado para o P5; **não implementado em v1** (nenhuma rota de motorista é exposta agora; a auth do motorista será definida no P5 e resolve `company_uuid`+`motorista_id` pelo vínculo motorista↔org, nunca por path/body).

### 7.1 Endpoints previstos (equivalência com o Navigator v3)

| Método | Rota prevista (`p4204-v1` app) | Chamada atual em `v3/data/shifts.ts` / `breakStore.ts` | Resposta |
|---|---|---|---|
| GET | `/v1/expedicao/motorista/turnos?from&to&timezone` | `GET drivers/{id}/shifts?from&to&timezone` | `{data:ShiftWeek}` |
| POST | `/v1/expedicao/motorista/turnos/{id}/visto` | `POST drivers/{id}/shifts/{shift}/seen` | `{data:Shift}` |
| GET | `/v1/expedicao/motorista/disponibilidade?timezone` | `GET drivers/{id}/availability` | `{data:Availability}` |
| POST | `/v1/expedicao/motorista/disponibilidade` `{days, timezone}` | `POST drivers/{id}/availability` | `{data:Availability}` |
| DELETE | `/v1/expedicao/motorista/disponibilidade/pedido?timezone` | `DELETE drivers/{id}/availability/request` | `{data:Availability}` |
| POST | `/v1/expedicao/motorista/ausencias` `{from, to, reason?}` | `POST drivers/{id}/time-away` | `{data:Availability}` |
| DELETE | `/v1/expedicao/motorista/ausencias/{id}?timezone` | `DELETE drivers/{id}/time-away/{id}` | `{data:Availability}` |
| GET | `/v1/expedicao/motorista/horas?timezone` | `GET drivers/{id}/hours?timezone` | `{data:Hours}` |
| POST | `/v1/expedicao/motorista/intervalos/iniciar` `{started_at, planned_minutes}` | `POST drivers/{id}/break/start` | `{data:Hours}` |
| POST | `/v1/expedicao/motorista/intervalos/encerrar` `{ended_at, started_at?}` | `POST drivers/{id}/break/end` | `{data:Hours}` |

- Envelopes `{data, meta?}`/`{error, codigo, erros?}`, 404 uniforme cross-tenant e 429/503 como no console; `timezone` é aceito só nestas rotas previstas do app (IANA validado, default = fuso da org); o console não aceita `timezone` (§4.2).
- Fila offline do app reenvia `started_at`/`ended_at` do relógio do celular: os endpoints são **replay-safe** (mesmo `started_at` em `iniciar` = no-op; mesmo `ended_at` em `encerrar` = no-op; sem duplicar intervalo). Janela aceita para timestamp do cliente: até 72 h no passado e ≤ 5 min no futuro (default técnico; PENDENTE no P5). Pedido de horários: no máximo 1 `pendente` por motorista (`POST` com pedido pendente → 409 `pedido_ja_pendente`); retirada só do `pendente` (senão 409 `sem_pedido_pendente`). Afastamento pelo app: `POST` cria `pendente`; `DELETE` cancela só `pendente` (senão 409 `ausencia_ja_revisada`).
- **`status`/`state`:** o app lê `state` (`upcoming|on_shift|done|cancelled`), 1:1 com `status` canônico (§3).

### 7.2 `v3/data/shifts.ts` — campo a campo

| Tipo v3 | Campo v3 | Origem em `p4204-v1` | Situação |
|---|---|---|---|
| `Shift` | `id` | `turno.id` | ok |
| `Shift` | `start_at`, `end_at` | `inicio_em`, `fim_em` | ok (UTC ISO) |
| `Shift` | `date` | `data` (dia do `inicio_em` no fuso do motorista) | ok |
| `Shift` | `state` | alias 1:1 de `status` (servidor) | ok |
| `Shift` | `status` | `status` canônico | ok (extra vs v3, inofensivo) |
| `Shift` | `title`, `notes` | `titulo`, `notas` | ok (null quando ausente) |
| `Shift` | `depot` | — | **lacuna**: `null` em v1 (sem equivalente Nexus; PENDENTE) |
| `Shift` | `vehicle` | — | **lacuna**: `null` em v1 (v2 pode ligar a `veiculo_id` da frota; PENDENTE) |
| `Shift` | `break` `{start_at, end_at, minutes}` | resumo do(s) intervalo(s) do dia do turno (`inicio_em`/`fim_em`/minutos); `null` sem intervalo | ok |
| `Shift` | `started_at` | início da 1ª jornada do motorista no dia do turno | ok (null se nenhuma) |
| `Shift` | `worked_s` | segundos de jornada no dia do turno (fecho até `as_of` se aberta) | ok (null sem jornada) |
| `Shift` | `work` `{orders, waypoints}` | — | **lacuna**: `null` em v1 (depende de manifestos/pedidos; PENDENTE) |
| `Shift` | `changed` `{at, by, from_start_at, from_end_at, from_status}` | `alteracao_pendente` até `visto_em`; `by` = `null` (D-10.14); `at`/`from_*` = `em`/`de_*` | ok com `by:null` |
| `ShiftWeek` | `timezone`, `from`, `to`, `as_of`, `shifts` | janela pedida + `as_of` do servidor + turnos **publicados** (`publicado_em` não nulo) do período | ok (rascunho não publicado não aparece) |
| `ShiftWeek` | `week` `{shifts, planned_s, worked_s}` | contagens/somas da semana; planejado = Σ `fim−início` de turnos não cancelados; trabalhado = Σ jornadas (aberta até `as_of`) | ok (segundos exatos, D-10.5) |
| `ShiftWeek` | `today`, `next` | turno de hoje (no fuso) / próximo turno futuro publicado; `null` se não houver | ok |
| `WeekdayHours` | `day` 1..7, `available`, `from`, `to` | `disponibilidade.semanal[]` (1=segunda) | ok |
| `Availability` | `timezone`, `weekly` | `timezone`, `semanal` | ok |
| `Availability` | `request` `{status:'pending'\|'rejected', sent_at, reviewed_at, reviewed_by, decline_reason, days}` | `pedido`: `pendente→pending`, `recusado→rejected`; `enviado_em`→`sent_at`, `revisado_em`→`reviewed_at`, `reviewed_by:null`, `motivo_recusa`→`decline_reason`; `days`=`dias` (7×WeekdayHours) | ok (`reviewed_by:null`, D-10.14) |
| `Availability` | `time_away[]` | `ausencias` do motorista: `id`, `de→from`, `ate→to`, `status` (`pendente/aprovado/recusado/cancelado → pending/approved/rejected/cancelled`), `motivo→reason`, `criado_em→sent_at`, `revisado_em→reviewed_at`, `reviewed_by:null`, `motivo_recusa→decline_reason` | ok |
| `Hours` | `rules` | `null` em v1 (D-10.1) | ok (`rules:null`) |
| `Hours` | `as_of`, `timezone` | servidor / pedido | ok |
| `Hours` | `on_duty`, `duty_started_at` | existe jornada aberta? / `inicio_em` da aberta | ok |
| `Hours` | `on_break` `{started_at, planned_minutes}` | intervalo aberto (`inicio_em`, `duracao_prevista_min`) ou `null` | ok |
| `Hours` | `shift` `{id, start_at, end_at}` | turno publicado de hoje (ou `null`) | ok |
| `Hours` | `situacao` (extra) | `sem_regra` em v1 (servidor) | ok (extra; app ignora) |
| `Hours` | `break`, `day`, `duty`, `week`, `last_rest`, `timeline` | **ausentes** em v1 (derivados de regra; `rules=null` ⇒ não existem, nunca zeros inventados) | **lacuna** até D-10.1 |
| `HoursRules` / `HoursSegment` | — | só existirão em versão futura do contrato com regra definida pelo dono (D-10.1) | **lacuna** |

### 7.3 Eventos de push do app (previstos; não emitidos em v1)

`driver.shift_changed` e `driver.shift_alert` (`break_due`, `limit_reached`, `shift_starting`) do comentário de `shifts.ts` **não são emitidos em v1** (D-10.4): sem push/socket/SMS/e-mail. `changed` é calculado na leitura.

## 8. Persistência, tenancy/RLS, motorista↔org, auditoria e flag (zona)

### 8.1 Tabelas (migration `expedicao_p4204_*`; MySQL; + baseline/MANIFEST conforme o padrão do repo)

- `expedicao_p4204_turnos` (`uuid` único, `company_uuid`, `motorista_uuid`, `inicio_em`, `fim_em`, `status`, `publicado_em`, `iniciado_em`, `concluido_em`, `cancelado_em`, `cancelado_motivo`, `titulo`, `notas`, `alteracao_pendente` JSON, `visto_em`, `versao` int default 1, `criado_por_tipo`/`criado_por_uuid`, timestamps; índices `(company_uuid, inicio_em)`, `(company_uuid, motorista_uuid, inicio_em)`, `(company_uuid, status)`).
- `expedicao_p4204_jornadas` (`uuid`, `company_uuid`, `motorista_uuid`, `turno_uuid?`, `inicio_em`, `fim_em?`, `origem`, `criado_por_tipo`/`criado_por_uuid`, timestamps; índice `(company_uuid, motorista_uuid, inicio_em)`; coluna gerada `aberta_chave` = `motorista_uuid` quando `fim_em IS NULL` senão NULL + único `(company_uuid, aberta_chave)` → no máximo 1 aberta por motorista também no banco).
- `expedicao_p4204_intervalos` (mesma forma + `duracao_prevista_min?`; idem único de aberto).
- `expedicao_p4204_disponibilidade` (`company_uuid`, `motorista_uuid`, `timezone` = fuso do motorista, `semanal` JSON (7×WeekdayHours), `pedido` JSON nullable = objeto canônico §4.4 `{status, dias, enviado_em, revisado_em, motivo_recusa}` persistido e devolvido tal qual; colunas `pedido_status?`, `pedido_enviado_em?`, `pedido_revisado_em?`, `pedido_motivo_recusa?` são **projeção** do JSON canônico (índice/busca, atualizadas na mesma transação; nunca divergem da resposta); `pedido_revisado_por_uuid?` só interno, não exposto em v1 (D-10.14); `atualizado_por_uuid?`; timestamps; único `(company_uuid, motorista_uuid)`).
- `expedicao_p4204_ausencias` (`uuid`, `company_uuid`, `motorista_uuid`, `de`, `ate` (datas), `status`, `motivo?`, `motivo_recusa?`, `criado_por_tipo`, `criado_por_uuid?`, `revisado_em?`, `revisado_por_uuid?`, timestamps; índices `(company_uuid, motorista_uuid, de)`, `(company_uuid, status)`).
- `expedicao_p4204_idempotencia` (`company_uuid`, `key_hash` char 64, `metodo`, `caminho`, `hash_corpo` char 64, `estado`, `status_resposta?`, `corpo_resposta?` longText, `criado_em`, `expira_em`; **único `(company_uuid, key_hash)`** — chave única por organização, §4.5).
- `expedicao_p4204_auditoria` (`id` bigIncrement, `uuid` único, `company_uuid`, `ator_tipo`, `ator_uuid?`, `acao`, `recurso`, `recurso_id?`, `antes?` JSON, `depois?` JSON, `criado_em`; índices `(company_uuid, criado_em)`, `(company_uuid, recurso, recurso_id)`).

Nenhuma tabela guarda GPS, IP, token ou segredo; `motivo` (D-10.11 — pode ser dado de saúde, art. 11 LGPD) e `motivo_recusa` ficam **só** na tabela de ausências (nunca em auditoria/log/erro); `titulo`/`notas` são texto livre e nunca vão para auditoria/log. `corpo_resposta` da idempotência é dado de negócio sob a mesma RLS/L5, expirado em 7 dias (OBS-3) (C-07).

### 8.2 Tenancy, RLS por org e motorista↔org

- **RLS por org (MySQL, sem RLS nativa) = filtro app-layer explícito (C-09):** toda tabela tem `company_uuid NOT NULL`; `where company_uuid = ?` é **obrigatório em toda query/escrita** (repositório/serviço dedicado), **inclusive** idempotência, auditoria, contadores de horas, disponibilidade, ausências e a resolução de `motorista_uuid`/`turno_uuid`/`ausencia_uuid` vindos do corpo; sem query global e sem `find` por id fora do filtro. O usuário de banco da app não tem `SUPER`/`GRANT OPTION`/privilégio global; sem funções/routines públicas (se houver, `REVOKE` de quem não é a app); a app não pode desabilitar triggers. **Testes MySQL A↔B nas 24 rotas** (leitura, escrita, listas, agregado de `horas`, `auditoria`, `disponibilidade`, `ausências`, replay de idempotência e rate) provam **404 uniforme**, zero vazamento de linhas/contadores/`tem_mais` de B e headers/body idênticos entre inexistente e de outra org.
- **Motorista↔org:** `motorista_uuid` precisa ser um driver **da mesma `company_uuid`** (vínculo driver→company da zona). Driver de outra org ou inexistente → **404 uniforme `nao_encontrado`** em qualquer rota/corpo (inclusive em `POST` de turno/jornada/intervalo/ausência e `{motorista}` de disponibilidade) — sem 403/422 que denuncie existência. `turno_uuid`/`ausencia_uuid` referenciados no corpo também são resolvidos dentro da org (`422 payload_invalido` se não for do mesmo motorista/org, sem eco).
- **Cross-tenant uniforme:** 404 `nao_encontrado` com corpo/headers idênticos para id inexistente, de outra org ou fora do formato (mesma constante de mensagem; sem logar o id recebido em claro além do log de request padrão redigido).

### 8.3 Auditoria append-only

- **Ações emitidas em v1 (16):** `turno.criado`, `turno.atualizado`, `turno.publicado`, `turno.cancelado`; `intervalo.iniciado`, `intervalo.encerrado`, `intervalo.cancelado`; `jornada.iniciada`, `jornada.encerrada`; `escala.horarios_atualizados`, `escala.horarios_aprovados`, `escala.horarios_recusados`; `escala.afastamento_solicitado`, `escala.afastamento_aprovado`, `escala.afastamento_recusado`, `escala.afastamento_cancelado`. **Reservadas (não emitidas em v1):** `turno.visto` (app P5, §7 — nenhuma rota v1 a emite), `turno.excluido` (não há DELETE de turno), `escala.recorrente_criada` (sem escala recorrente em v1). Nomes alinhados ao adendo Design quando publicado (nomes/rótulos do adendo prevalecem; rótulos PT-BR são da Design).
- **Ator resolvido no servidor (C-06):** em v1 as rotas de console são `ator_tipo="usuario"` + `ator_uuid` = uuid do usuário da sessão de console vindo do **header HMAC** `X-Expedicao-P4204-Ator` (obrigatório, UUID minúsculo coberto pela assinatura; nunca do corpo/query/header não assinado). `ator_tipo="motorista"` fica reservado ao app (P5); `"api_key"` e `"sistema"` ficam reservados (não emitidos em v1: não existe chamada de console sem ator assinado — §5.3; conciliação TL com C-06). A resposta da auditoria (`GET …/auditoria`) traz `ator_tipo` e **não** traz `ator_uuid` (D-10.14); `antes`/`depois` só com campos estruturados, nunca texto livre.
- **Sem PII/segredo:** `antes`/`depois` só com campos estruturados alterados (`inicio_em`, `fim_em`, `status`, `publicado_em`, `semanal`, `de`, `ate`, `motivo_recusa` não — nunca texto livre); `titulo`/`notas`/`motivo`/`motivo_recusa`, corpo, query, credencial, IP e header jamais entram em auditoria/log.
- **Append-only:** model rejeita `update`/`delete` (`LogicException`) **e** trigger MySQL `BEFORE UPDATE`/`BEFORE DELETE` na `expedicao_p4204_auditoria` com `SIGNAL SQLSTATE '45000'`; a listagem só lê a org da sessão (limite 1..200, default 50, filtros `acao`/`recurso`).
- Escritas em transação: mudança de estado + idempotência + auditoria juntas (rollback desfaz tudo; falha no meio libera a chave).

### 8.4 Flag `p4_2_04_turnos` (fail-closed, sem ativação)

- Lida via `App\Support\Expedicao\P4209\ConfiguracoesOrganizacao::flagHabilitada($company, 'p4_2_04_turnos')` (linha ausente = **false**). Nenhuma flag nova, nenhum valor default diferente de `false`, nenhuma migration/seed/console que a ative.
- `false` → **404** em todas as 24 rotas de console (leitura e escrita, qualquer método/id/tenant) com a **constante única** `{"error":"Módulo desativado para a organização.","codigo":"modulo_desativado"}` (idêntica para todas as rotas/ids/tenants; sem campo extra, sem eco de id/tenant/rota, sem metadado de flag) e os headers de §4.3; o 404 de flag-off **não faz nenhuma consulta** de recurso/auditoria (só lê a flag; teste garante que flag-off não toca tabelas do módulo). Cross-tenant/inexistente/id fora do formato → **404** com a **constante única** `{"error":"Não encontrado.","codigo":"nao_encontrado"}` (idêntica para inexistente, de outra org e formato inválido; sem 422/403 que denuncie existência; id fora do formato não consulta o banco). A UI distingue os dois pelo `codigo` (ambos 404, mesmos headers). Erro de leitura da flag/banco → **503** constante `codigo:"indisponivel"` (texto fixo, sem detalhe/pilha; indeterminado nunca vira ligado) (C-02, C-07).
- A flag é verificada **depois** da auth da org e **antes** do HMAC/rate/validação (assim, com flag off, o console vê 404 `modulo_desativado` mesmo sem segredo HMAC configurado; flag on sem segredo → 503 fail-closed).
- Ativação (fora do escopo): exige **L10** + adendo LGPD próprio + **L3/L4/L6/L7** (dados de jornada: ROPA, base legal, acesso mínimo, retenção L5) + parecer Jurídico/DPO; nada aqui ativa.

## 9. Configuração (nomes; valores vazios/seguros no `.env.example`)

- Zona (`api/config/expedicao_p4204.php`, grupo `EXPEDICAO_P4204_*`): `EXPEDICAO_P4204_BFF_SECRET`, `EXPEDICAO_P4204_BFF_SECRET_PREVIOUS`, `EXPEDICAO_P4204_RATE_SECRET`; `bff.max_skew_seconds` (default 60), `bff.nonce_ttl_s` (180, ≥ 2× skew e ≥ 120), `max_body_bytes` 16384, `auditoria_limite_max` 200, `idempotencia.ttl_s` 604800, `limite_max` 200, `limite_default` 50, `janela_default_dias` 7, `janela_max_dias` 62, `ausencia_max_dias` 60, `turno_duracao_max_h` 24, `intervalo_planejado_max_min` 240, `titulo_max` 120, `notas_max` 500, `motivo_max` 200, `rate.{window=60, leitura_por_chave=240, leitura_por_org=600, escrita_por_chave=60, escrita_por_org=120}`.
- BFF (`spiesdan/nexus`): `EXPEDICAO_P4204_BFF_SECRET`, `EXPEDICAO_P4204_BFF_SECRET_PREVIOUS`, `EXPEDICAO_P4204_RATE_SECRET` (mesmos nomes dos dois lados; o BFF valida formato/encaminha a `Idempotency-Key` e assina o HMAC; segredos ≥ 32 com separação de domínio `expedicao:p4204:hmac:v1:`/`expedicao:p4204:rate:v1:`; `_PREVIOUS` só verificação; variável ausente → fallback unsigned só quando AUSENTE; presente curta/inválida ou ausente em toda a cadeia → 503 fail-closed, nunca fallback inseguro) e `EXPEDICAO_ZONA_ORIGEM_PADRAO` (já existente; única fonte da origem da zona). Segredos nunca em resposta/log (C-04, C-05, C-12).

## 10. Lacunas / D-xx — PENDENTE (Produto / DPO / dono); nenhuma regra inventada

| Id | Tema | Dono | Default técnico conservador em `p4204-v1` |
|---|---|---|---|
| D-10.1 | Limites de jornada/intervalo/descanso e regras (BR/EU/FMCSA), alertas de limite | Produto/DPO/dono | **Nenhum limite**: `rules=null`, `situacao="sem_regra"`; nada bloqueia, nada alerta, nenhum campo derivado de regra é preenchido |
| D-10.2 | Turnos sobrepostos para o mesmo motorista | Produto | Rejeita sobreposição de turnos ativos (`agendado|em_andamento`) → 409 `turno_sobreposto` |
| D-10.3 | Regra de escala/recorrência (geração automática, troca entre motoristas, escala `rascunho|ativa|arquivada`) | Produto | Sem geração automática; turnos explícitos; `escala` = disponibilidade semanal informativa; sem objeto recorrente em v1 |
| D-10.4 | Escalação/notificação/push (`driver.shift_changed`, `driver.shift_alert`) | Produto | Nenhum envio; `changed` só na leitura |
| D-10.5 | Arredondamento de horas | Produto/DPO | Segundos exatos, sem arredondamento |
| D-10.6 | Timezone | DPO/Produto | Instantes em UTC ISO-8601; janelas/dias do console usam só o fuso da org (`expedicao.fuso_horario`, P4.2-09, default `America/Sao_Paulo`); o console **rejeita** `timezone` como query (400 `invalid_request`) e como campo do corpo do `PUT /disponibilidade/{motorista}` (422 `payload_invalido`); `disponibilidade.timezone` (fuso do motorista, default = fuso da org) é somente leitura no console v1, alterável só pelo app (P5); só rotas previstas do app (P5) aceitam `timezone` IANA validado; DST via base IANA |
| D-10.7 | Disponibilidade/afastamento aprovado bloquear turno? | Produto | Informativo: não bloqueia criação/publicação; aprovar afastamento não altera turnos |
| D-10.8 | Transições automáticas por relógio/telemetria; quem inicia/conclui | Produto | Só ações explícitas do manager no console; `em_andamento`/`concluido` via PATCH `status` |
| D-10.9 | Composição de `trabalhado_s` (descontar intervalos? várias jornadas?) | Produto | Σ das jornadas (sem descontar intervalos; `intervalo_s` é separado); aberta conta até `as_of` |
| D-10.10 | Retenção (L5) de turnos/jornadas/intervalos/ausências/auditoria/idempotência | Controlador/DPO (L5) | Guarda indefinida (sem expurgo automático em v1); idempotência expira em 7 dias (chaves expiradas podem ser expurgadas em lote; teto de crescimento/índice documentados na migration; `corpo_resposta` ≤ 64 KiB); nada apaga sozinho em tempo de requisição |
| D-10.11 | `motivo` de afastamento pode ser dado de saúde (art. 11 LGPD) | DPO/Jurídico | Texto livre do gestor ≤ 200 chars; não vai para auditoria/log; uso até parecer L3/L4/L6/L7 |
| D-10.12 | Quem vê horas/afastamento de quem (escopo por equipe) | Produto | Viewer lê tudo da org; manager escreve; sem recorte por equipe em v1 |
| D-10.13 | Turno noturno atravessando o dia; `from>=to` na disponibilidade | Produto | Rejeita `inicio_em >= fim_em`/duração > 24 h e `from >= to` no mesmo dia (422) |
| D-10.14 | Expor identidade do ator (`changed.by`, `reviewed_by`, `ator_uuid` na auditoria) | DPO | `null`/omitido em v1; identidade só no registro interno de auditoria |
| D-10.15 | `work`/`depot`/`vehicle` do app (pedidos/waypoints/local/veículo) | Produto | `null` em v1 (shape preservado); `work` depende de manifestos/pedidos, `vehicle` de frota |
| D-10.16 | Aprovação de pedido semanal: estados | Produto/Design | `pedido.status` ∈ `pendente|recusado`; aprovar aplica em `semanal` e limpa o pedido (não existe estado `aprovado` persistido) |

**Bloqueios de ativação:** L10 + L3/L4/L6/L7 + L5 (retenção) + parecer Jurídico/DPO + D-10/D-10.1/D-10.11 definidos. Até lá, `p4_2_04_turnos=false` e nenhum uso em produção/staging.

## 11. Não medido / plano de verificação (para o G5)

- **Contrato (este PR):** só documento + fragmento `.changes`; sem código, sem migration, sem mudança de comportamento. CI do PR (verify/build/invariants) mede só docs/fragmento.
- **Implementação (PRs seguintes, um por repo, draft):** zona `feat/p4-2-04-turnos-horas` (config/migration/rotas/allowlist `ROTAS_APP_P4204` + `g2-rota-caso --self-test` sem waiver; testes PHP unit+feature+MySQL: isolamento A↔B, motorista↔org 404 uniforme, idempotência replay/conflito/concorrência, CAS, sobreposições, rate 429+`Retry-After`/503 fail-closed, HMAC nonce/replay/skew/`_PREVIOUS`, flag false → 404 e DB-error → 503, auditoria append-only + trigger, sem PII em auditoria/log) e BFF `feat/p4-2-04-bff` (rotas/serviço/orquestração/guard/proxy, RBAC/CSRF/tenant/headers/envelopes, rate, inventário de rotas/guard, `.env.example`), ambos com o adendo G2 P4.2-04 nos dois repos (BFF: 24 rotas em `rotas-planejadas-g2.json`/`mapa-rotas-g2.json`/casos adversariais negativos; zona: `ROTAS_APP_P4204` + self-test; selo 144/144 preservado; `qa/expedicao-p1-g2/**` é da QA), CI 6/6 + CLEAN e G5 (Segurança + RQA + QA) no SHA exato; **C-01..C-14** cobertas pelos testes nomeados nas seções §4.2–§5.3 e §8.2–§8.4.
- **Não medido nesta fase:** integração viva BFF↔zona↔MySQL/Redis, app nativo (P5 HOLD), UI (PR do Frontend), staging/produção, ativação de flag, carga/performance, retenção L5, qualquer regra trabalhista (D-10.1).

## 12. Condições vinculantes da Segurança (C-01..C-14) — rastreio

Parecer de contrato de Segurança no `ed770eee` (`gates/parecer-seguranca-contrato-p4204-ed770eee-20270101.md`, sha256 `2af193a3…`): **APROVADO COM CONDIÇÕES**; reemissão no SHA deste head pendente. Todas as condições ficam incorporadas neste contrato e são vinculantes para zona + BFF (cobradas no G5 de Segurança no SHA exato de cada PR).

| Condição | Onde fica neste contrato |
|---|---|
| C-01 (`public-paths.ts` regex ancorada nas 24 operações; auth em cada handler; inventário) | §5.1 |
| C-02 (constantes 404 `modulo_desativado`/`nao_encontrado`; headers; flag-off não consulta recurso/auditoria) | §1, §4.3, §8.4 |
| C-03 (canonical do HMAC: request-target cru, query allowlisted em ordem ASCII com percent-encoding exato, ator minúsculo, nonce/skew/replay, `_PREVIOUS`) | §5.3 |
| C-04 (fallback unsigned só com variável ausente; segredo inválido → 503 no BFF sem chamar a zona; zona 401/503) | §5.3, §9 |
| C-05 (segredos ≥ 32 com separação de domínio; buckets de rate por HMAC; sem `app.key`/identificador cru) | §4.6, §5.2, §5.3, §9 |
| C-06 (ator só do header assinado `usuario:<uuid>` minúsculo; `api_key` reservado em v1; auditoria sem `ator_uuid`) | §5.3, §8.3 |
| C-07 (zero log de corpo/query/headers/key/IP/texto livre; 5xx constante; sem eco; Sentry `beforeSend`; testes `PII_MARKER`) | §4.3, §5.2, §8.1, §8.3 |
| C-08 (idempotência: único `(company_uuid, key_hash)` com `metodo`/`caminho`/`hash_corpo`; replay mesma org+método+caminho+hash; conflito 409; 4xx/5xx libera; só 2xx ≤ 64 KiB; replay sem auditoria; A↔B isolado) | §4.5 |
| C-09 (RLS MySQL = `where company_uuid = ?` em toda query, inclusive idempotência/auditoria/agregados; DB user sem SUPER/GRANT OPTION; trigger não desabilitável; testes A↔B nas 24 rotas) | §8.2, §8.3 |
| C-10 (G2/C-07 nos dois repos: 24 `route.ts` com `ADV-API-*` no catálogo/selo 144/144; zona `ROTAS_APP_P4204` + `--self-test`; inventário; `.env.example`; migration/baseline/MANIFEST; `.changes`) | §6, §11 |
| C-11 (entrada/saída estrita: chaves exatas em todos os níveis, tenant/protótipo → 422 antes da zona, UUID fora do formato → 404 sem banco, 415/413/400/422, 204 sem Location, 503 fixo do BFF) | §4.2, §4.3, §5.2 |
| C-12 (headers em toda resposta; sem CORS curinga; TLS IP fixado/sem redirect/8 s/2 MiB; credencial só server-side; origem só de env) | §4.3, §5.2, §5.3, §9 |
| C-13 (rate 240/600 leitura e 60/120 escrita; 429 + `Retry-After` ≥ 1; store down → 503; depois de auth/flag/HMAC; sem contagem dupla) | §4.6, §5.2 |
| C-14 (flag default false via `flagHabilitada`; nenhuma migration/seed ativa; ativação bloqueada por L10+L3/L4/L6/L7+L5+Jurídico/DPO+D-10/D-10.1/D-10.11; rotas de motorista fora de v1; UI com 4 PASS no SHA exato) | §1, §7, §8.4, §11 |

**Conciliações do TL registradas:** (a) C-08 × QA-A — único `(company_uuid, key_hash)` com `metodo`/`caminho`/`hash_corpo` guardados; qualquer divergência (inclusive rota diferente) → 409 `idempotency_conflito` (§4.5); (b) C-06 — `ator_tipo:"api_key"` fica reservado/não emitido em v1 (não há chamada direta por API key nas rotas de turnos; HMAC + ator em toda chamada de console) (§5.3, §8.3).
