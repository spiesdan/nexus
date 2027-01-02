# Changelog

Todas as mudanças relevantes deste projeto são documentadas aqui.

O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o versionamento segue [SemVer](https://semver.org/lang/pt-BR/).

Se você roda o DeskcommCRM numa VPS, **leia a seção da versão para a qual está atualizando antes de rodar `bash update.sh`**. Mudanças que exigem ação manual aparecem sob **⚠️ Requer atenção**.

## Nota sobre tags sem release (2026-12-21)

O cruzamento das 332 tags `v*` remotas com as 294 GitHub Releases do repositório, medido em 21/12/2026, encontra **38 tags `v*` sem GitHub Release** nem publicação como versão — todas apontam para commits reais. Ficam registradas aqui para não serem confundidas com versões lançadas:

- **24 anteriores ao primeiro Release (`v1.16.2`), de `v1.0.0` a `v1.16.1`** (27/07 a 28/09/2026): `v1.0.0`, `v1.1.0`, `v1.2.0`, `v1.2.1`, `v1.3.0`, `v1.4.0`, `v1.4.1`, `v1.5.0`, `v1.6.0`, `v1.7.0`, `v1.8.0`, `v1.9.0`, `v1.9.1`, `v1.10.0`, `v1.10.1`, `v1.10.2`, `v1.11.0`, `v1.12.0`, `v1.13.0`, `v1.14.0`, `v1.15.0`, `v1.15.1`, `v1.16.0` e `v1.16.1`
- **14 posteriores**: `v1.25.48`, `v1.25.49`, `v1.25.50`, `v1.25.51`, `v1.25.52` e `v1.25.53` (15/10/2026); `v1.32.0`, `v1.32.1`, `v1.32.2` e `v1.32.3` (20/10/2026); `v1.44.8`, `v1.44.9`, `v1.44.10` e `v1.44.11` (09/11/2026)

## [Não lançado]

## [5.10.1] — 2027-01-02

### Corrigido

- **Console Ember: contexto lê display_name da organização, login redireciona com Location relativo e APIs respeitam flag/allowlist** Corrige dois defeitos do console Ember em produção e fecha o escopo das APIs do console pela mesma flag/allowlist da porta: (1) `lib/expedicao-bff/console-p3.ts` pedia a coluna inexistente `organizations.name`, o que fazia o PostgREST responder erro 42703 e o `GET /api/v1/expedicao/console/context` cair em 503 — agora o select usa `status, display_name, legal_name, settings` e o nome da organização vem de `display_name` (fallback `legal_name`); (2) o redirect de login/MFA em `lib/expedicao-bff/console-ember-porta.ts` era montado com `new URL(destino, req.url)`, que atrás do proxy reverso vazava o host interno (`https://0.0.0.0:3000/login?...`) no `Location` — agora o `Location` é relativo (`/login?next=...`, `/login/mfa?next=...`), sem derivar de `req.url` nem confiar em `Host`/`X-Forwarded-Host`. Além disso, `GET /api/v1/expedicao/console/context` e `POST /api/v1/expedicao/console/bootstrap` passam a responder 404 uniforme (mesmo formato/headers `no-store` da porta, sem tocar banco quando a flag está desligada) com `EXPEDICAO_CONSOLE_EMBER_ENABLED` ausente/falsa/inválida ou quando a organização (da linha de sessão / org ativa via `resolveActiveOrg`) está fora de `EXPEDICAO_CONSOLE_EMBER_ORGS`; `POST /api/v1/expedicao/console/logout` responde 404 uniforme com a flag desligada e, com a flag ligada, segue limpando o cookie e revogando a própria linha mesmo com a org fora da allowlist. Regra compartilhada em `lib/expedicao-bff/console-ember-escopo.ts` (sem duplicar flag/allowlist). Testes de regressão cobrem o select sem `name` (fake que rejeita coluna desconhecida), fallback `legal_name`, `Location` relativo com `req.url` interno `http://0.0.0.0:3000`, flag/allowlist em context/bootstrap/logout e o caminho normal. Sem migration e sem mudança de schema.

## [5.10.0] — 2027-01-02

### Adicionado

- **Porta do console Ember em /app/expedicao/console com sessão única do Nexus** O Nexus passa a servir o console Ember em `/app/expedicao/console` (mesma
  origem), atrás da flag `EXPEDICAO_CONSOLE_EMBER_ENABLED` (default `false` → 404
  uniforme) e da allowlist de organizações `EXPEDICAO_CONSOLE_EMBER_ORGS` (UUIDs
  separados por vírgula; vazio = ninguém). A porta exige sempre sessão Nexus viva
  (`getUser()` + MFA em dia + vínculo/papel viewer+ + org ativa + conexão
  `expedicao_conexoes.ativa`), emite/renova o cookie opaco host-only
  `nexus_session` (HttpOnly, Secure, SameSite=Strict, Path=/, 20 min) e faz proxy
  interno somente GET/HEAD para `http://expedicao-console:4200` na rede
  `expedicao-bff`, com SPA fallback, cache imutável para assets com hash, CSP
  restritiva e sem repassar `Set-Cookie` do upstream. Sair no Nexus (signout e
  signOutEverywhere) passa a revogar também as sessões opacas do console e a
  limpar o cookie. Sem migration e sem mudança de UI; a UI antiga continua em
  `/app/expedicao`. Para ativar numa instalação: definir
  `EXPEDICAO_CONSOLE_EMBER_ENABLED=true`, incluir o UUID da organização em
  `EXPEDICAO_CONSOLE_EMBER_ORGS` e reiniciar o app (o container do console na rede
  interna é entrega da zona/PR-Z).

- **BFF de pedidos do console (Fase 1 leitura) — lista e detalhe comercial** Adiciona o BFF somente leitura de pedidos comercial do Nexus para o console novo: `GET /api/v1/expedicao-bff/commercial-orders` e `GET /api/v1/expedicao-bff/commercial-orders/[id]`, com sessão de console (`autenticarConsole`, escopo `expedicao:read`), tenant sempre da sessão, query estrita (allowlist; chave desconhecida/de tenant ou valor inválido → 422 `validacao`), filtros de status/origem/vendedor e cidade/UF/sem cidade via contatos da organização (UF vale sozinho ou com cidade; sem_cidade não combina com cidade/UF → 422), período em `created_at` pela janela do dia em `America/Sao_Paulo` (`extremosDoPeriodo`), ordem `numero` desc, `count: "exact"` com teto de 200 linhas anunciado em `limite`, nome do cliente pelo contato vinculado (fantasia → display_name → name) com fallback no snapshot `cliente_nome`, vendedores resolvidos por nome, `vendedor_nome` resolvido de `vendedor_user_id` (Mercos sem usuário preserva o nome bruto) e detalhe com itens, contato projetado e os totais gravados do pedido (alinhados ao legado); 404 uniforme para id inválido/inexistente/outra org e 500 genérico sem detalhe. Sem migration, sem flag nova e sem UI; o release 5.9.0 não é tocado.

- **Kit da zona Expedição em produção (overlays de compose, site no Caddy, update.sh e runbook)** Adiciona ao kit Nexus a integração opcional com a stack de produção da zona Expedição (`spiesdan/nexus-expedicao`), sem chave nova no `.env` e sem alterar instalações que não têm a zona: `docker-compose.expedicao.yml` (app, worker e scheduler na rede externa `nexus-expedicao_expedicao-bff`, volume externo `nexus-expedicao_expedicao_ca` em `/caddy-ca:ro`, `NODE_EXTRA_CA_CERTS=/caddy-ca/root.crt` e `extra_hosts` `zona.expedicao.invalid:198.41.0.10`), `docker-compose.expedicao-caddy.yml` (Caddy na rede externa `nexus-expedicao_expedicao-public-edge` mantendo `internal`/alias do CRM, e bind de `caddy-sites/expedicao.caddyfile` em `/etc/caddy/sites/expedicao.caddyfile:ro`), `caddy-sites/expedicao.caddyfile` (site `expedicao.billhigiene.tech` para `ingress:8080`, TLS automático, sem domínio da Bill no `Caddyfile` base), `hostgator-setup-kit/_common.sh` (`dc`/`dc_files` incluem os `-f` extras só quando o arquivo existe e a rede/volume externo correspondente existe no Docker; sem a zona o comportamento é o de antes) e o runbook `docs/runbooks/expedicao-zona-producao.md` (instalar, atualizar, backup, rollback e recuperar o site se um update rodar sem overlay). Coberto por `tests/shell/kit-expedicao-zona.test.sh` em `pnpm test:shell`: arquivos, `docker compose config` base + overlays, `dc` com e sem zona e `update.sh` real (docker dublado) provando que `up -d` e a recriação do Caddy mantêm o site público e, sem a zona, nada muda.

### Alterado

- **Política de Privacidade e Termos de Uso com os dados da controladora Bill Higiene e Limpeza** As páginas públicas `/legal/privacy` e `/legal/terms` passam a publicar os textos
  legais aprovados da instalação de Bill Higiene e Limpeza (CNPJ
  56.997.074/0001-07), com vigência em 01/01/2027, canal do Encarregado
  (daniel.sspies@gmail.com), foro de Canoinhas/SC, URLs de
  `https://crm.billhigiene.tech/legal/{privacy,terms}` e os prazos de retenção
  aprovados. Conteúdo provisório desta instalação, sem nome de produto ou
  revendedor; o layout, as rotas públicas e o redirecionamento para política
  própria do operador permanecem.

## [5.9.0] — 2027-01-02

### Adicionado

- **BFF de frota e cadastros da Expedição (P4.2-01)** Rotas `/api/v1/expedicao/{drivers,vehicles,fleets,places,contacts}` com sessão de console, espelho Nexus com RLS por org, aliases de grafia, vínculo find_or_create, 404 uniforme e auditoria (migration 0407). Sem mudança na UI antiga nem em produção.

- **BFF de turnos/horas P4.2-04 — 24 rotas de console com HMAC interno e allowlist fechada** Adiciona o BFF do console para o contrato `p4204-v1` (zona PR #24, atrás da flag `p4_2_04_turnos=false` default): 24 operações em 18 `route.ts` sob `/api/v1/expedicao/turnos/` (turnos, auditoria, horas, intervalos, jornadas, disponibilidade, ausências) com sessão de console em cada handler (`executarRotaP4204` → `autenticarConsole`; viewer lê `expedicao:read`, manager escreve `expedicao:manage`, viewer/agent 403 `forbidden_role`), tenant só da sessão, query/corpo estritos (tenant/protótipo → 422 antes da zona; `timezone` rejeitado em qualquer entrada do console), `Idempotency-Key` obrigatória em mutação, envelope flat `{error,codigo,erros?}` inclusive do guard, headers `no-store, private` + `Pragma` + `nosniff` + `Referrer-Policy` + `X-Request-Id` opaco, 4xx de negócio da zona preservados (429 com `Retry-After` inteiro ≥ 1, `Idempotency-Replayed` repassado) e 401/403/3xx/5xx/envelope estranho → 503 fixo `{"error":"Turnos indisponível.","codigo":"indisponivel"}`.

  Toda chamada à zona leva a credencial da org decifrada no servidor (`expedicao_conexoes`) e HMAC interno `X-Expedicao-P4204` + `X-Expedicao-P4204-Ator: usuario:<uuid>` (canonical `METODO\n<target cru>\n<sha256(corpo)>\n<t>\n<n>\n<ator>`, query allowlisted em ordem ASCII com `encodeURIComponent`, corpo exato transmitido), segredo ≥ 32 com domínio `expedicao:p4204:hmac:v1:`, fallback unsigned só com a variável AUSENTE (presente curta/inválida → 503 sem chamar a zona), nonce novo por requisição (`_PREVIOUS` só na zona). Rate BFF (C-13) por HMAC de sessão/org com segredo derivado por domínio (`expedicao:p4204:rate:v1:`; 240/600 leitura e 60/120 escrita; 429 + `Retry-After`; store indisponível → 503 fail-closed). `public-paths.ts` ganha regex ANCORADA no conjunto fechado das 24 operações (C-01; nunca prefixo/catch-all) e `inventario-rotas.md` é atualizado (419 → 620). Sem migration, sem flag nova, sem UI e sem mudança para instalações que não ligam a flag.

- **Contrato p4204-v1 — P4.2-04 Turnos / Horas (turnos, horas, intervalos/OnBreak, escala) e BFF de console** Adiciona o contrato versionado `p4204-v1` em `docs/expedicao/contrato-p4-2-04-turnos-horas.md` (somente documento; sem código, migration ou mudança de comportamento): domínio Turnos/Horas/Intervalos/Escala com códigos canônicos e defaults técnicos conservadores, 24 rotas de console da zona sob `/v1/expedicao/turnos` (API key da organização, `company_uuid` só da sessão, RLS por org e vínculo motorista↔org com 404 uniforme, `Idempotency-Key` obrigatória, auditoria append-only, rate limit, flag `p4_2_04_turnos=false` → 404 `modulo_desativado`), BFF same-origin em `/api/v1/expedicao/turnos` (sessão de console, RBAC viewer lê/manager escreve, CSRF/Origin, tenant só da sessão, allowlist fechada, HMAC interno fail-closed BFF→zona, envelopes `{data,meta?}`/`{error,codigo,erros?}`, headers `no-store`/`nosniff`/`Referrer-Policy`), rotas previstas do app (P5 HOLD) com a tabela campo a campo de `v3/data/shifts.ts` e a seção de lacunas D-xx `PENDENTE` (limites de jornada, regra de escala, notificações, arredondamento, timezone, disponibilidade, retenção). Nada é ativado: a flag segue `false` por padrão e a ativação exige L10 + L3/L4/L6/L7.

- **Contrato p4206-v1 — P4.2-06 Tarifas / Configurações (service rates, quotes, purchase rates, zones, service areas, geofences, order configurations)** Adiciona o contrato versionado `p4206-v1` em `docs/expedicao/contrato-p4-2-06-tarifas.md` (somente documento; sem código, migration ou mudança de comportamento): escopo 1:1 com o checklist P4.2-06 (Service Rates, Service Quotes, Purchase Rates, Zones, Service Areas, Geofences, Order Configurations), 49 rotas de console da zona sob `/v1/expedicao/tarifas` (API key da organização, `company_uuid` só da sessão, RLS por org e vínculo geofence/zona↔org com 404 uniforme, `Idempotency-Key` obrigatória, auditoria append-only com 33 ações emitidas + 4 reservadas, rate limit, flag `p4_2_06_tarifas=false` → 404 `modulo_desativado`), BFF same-origin em `/api/v1/expedicao/tarifas` (sessão de console, RBAC viewer lê/manager escreve, CSRF/Origin, tenant só da sessão, allowlist fechada, HMAC interno fail-closed BFF→zona, envelopes `{data,meta?}`/`{error,codigo,erros?}`, headers `no-store`/`nosniff`/`Referrer-Policy`), validação de geometria GeoJSON com limites e topologia, cálculo no servidor fail-closed (`409 regra_tarifaria_nao_definida` enquanto as regras financeiras estiverem em lacuna), seção de lacunas D-06.xx `PENDENTE` (composição, faixas, multiplicadores, arredondamento, moeda ISO 4217 por allowlist estática, vigência, prioridade, geofence/área, distância, quotes, order configs, retenção, tributos, custo×preço, orçamento→pedido/recebível, alçada, custo de provedor, prazo de guarda) e bloqueio de ativação por L4 + L8 + L10 + parecer Financeiro; incorpora o parecer Financeiro de contrato (APROVADO COM CONDIÇÕES F-01..F-03; F-04..F-08 registradas), o mapa fechado de erros por campo, a serialização canônica de `geometria_hash` e a contagem de 49 operações em 28 `route.ts`. Nada é ativado: a flag segue `false` por padrão e nenhuma chave ou chamada Google/geocoder é usada.

- **BFF de rastreio P4.2-08 — Live Operations no console e tracking público com HMAC** Adiciona o BFF de rastreio para o contrato `p4208-v1` (zona P4.2-08, `d076d01b`, atrás da flag `p4_2_08_rastreio=false` default): 6 rotas de console sob `/api/v1/expedicao/rastreio` (`live`, `live/:pedido/posicoes`, `pedidos/:pedido/links`, `links`, `links/:id`, `auditoria`) com sessão de console (`viewer` lê, `manager` escreve, `agent`/`viewer` 403 `forbidden_role`), tenant só da sessão, query/corpo estritos, envelope `{data,meta?}`/`{error,codigo,erros?}` flat, `no-store, private` + `nosniff` + 503 fail-closed. As páginas públicas existentes (`GET /public/tracking/:numero`, `POST .../verify`) passam a chamar a zona com HMAC `X-Expedicao-P4208` + `ip_hmac` (nunca IP cru), revalidam a allowlist pública §4.2, aceitam o form sem JS (`POST /public/tracking/:numero`, urlencoded, 303 de volta ao GET) e gravam `comprovante_pin` em cookie HttpOnly e só usam o legado Supabase com a organização desligada na zona (nunca após 404 uniforme com flag ligada; 429/503 propagam). Sem migration, sem flag nova, sem UI e sem mudança para instalações que não ligam a flag.

  Correções do gate (Segurança/RQA): rate do GET do tracking em ponto único no handler (sem marcador/header de confiança; proxy cobre `/public/...` com extensão via matcher `/public/:path*`) e trava de flag do legado fail-closed (`carregarConexaoOrgParaFlag`: ausente/inativa → desligado; erro DB/decifra → 503 sem legado); token legado fora do charset da zona cai no legado com a trava.

- **Página pública de rastreio P4.2-08 — marca, extras e PIN na 404 uniforme** Melhora a página pública de rastreio (`/public/tracking/:numero`) por trás da flag `p4_2_08_rastreio=false` default: status públicos em PT-BR pelo mapa fechado do D-9 (nunca o slug cru), instruções/eventos aprovados com fallback seguro, janela/expiração, marca white-label (logo same-origin/https, cor só como acento, rodapé legal literal) com fallback da instalação, comprovantes só quando houver lista preenchida, link "Atualizar" manual sem JS/meta refresh e 404 uniforme byte-idêntico com o bloco "Acompanhamento da carga"/PIN (form POST no próprio URL, sem oráculo de existência). 429/422/503 em HTML estático, sem scripts. Sem migration e sem ativar flag em produção.

- **BFF do console P4.2-09 — settings/flags por organização e relatórios sob demanda** Adiciona o BFF do console para o contrato `p4209-v1` (backend da zona P4.2-09): allowlist fechada das 9 operações sob `/api/v1/expedicao-bff` (`GET/PUT settings/:categoria`, `GET settings`, `GET settings/auditoria`, `GET flags`, `PUT flags/:flag`, `GET relatorios/{resumo,tentativas-entrega,widgets-home}`), com sessão de console (viewer lê, manager escreve), tenant só da sessão, `Idempotency-Key` nos PUT, corpo/query estritos, envelope `{data,meta?}`/`{error,codigo,erros?}` preservado, `Cache-Control: no-store, private` e 503 fail-closed. Sem migration, sem flag nova e sem mudança para instalações que não usam a Expedição.

- **P6.1: correspondência completa e dry-run sintético estendido** O kit P6 ganha a tabela de correspondência carga→Manifest, pedido→Order, parada→Waypoint e destino→Place por chave estável, e o dry-run sintético passa a conferir reconciliação/checksum/amostras, hash e tamanho dos comprovantes, deep links antigos (R-20) e rollback ensaiado, com fail-closed e duas passagens idempotentes.

- **Contexto do motorista em um único GET no BFF do app** Adiciona `GET /api/v1/expedicao/motorista-app/context` (espelho fino de
  `GET /api/v1/motorista-app/context`) para o app nativo P5: motorista,
  organização, capabilities (`FEATURES_N1`), versão publicada e `veiculo: null`
  (sem vínculo motorista↔veículo no schema). Autenticação só pelo Bearer `ndm_`.

- **Sessão de console do BFF da Expedição (P3.1a)** Rotas internas `/api/v1/expedicao/console/bootstrap`, `/context` e `/logout` (staging sintético, cookie opaco `nexus_session` com MFA fingerprint, CSRF por sessão e contexto mínimo `no-store`; migration 0406). Sem mudança para instalações que não usam a Expedição.

- **Contrato BFF P4.1 versionado (7 complementos Nexus)** Adiciona o contrato lógico versionado `p4.1.1` em `lib/expedicao-bff/contrato-p4-1.ts` e `docs/expedicao/contrato-bff-p4-1.md` (envelopes dos 7 complementos AD-P4.1-02..08, papéis por ação, erros 403/404/409/422, `no-store`, operações Google server-side com fallback OSM/OpenFreeMap e sem gate/checagem Google) e a variável opcional `EXPEDICAO_GOOGLE_MAPS_SERVER_KEY` (server-side; vazia mantém o fallback). Sem mudança para instalações que não usam a Expedição.

- **BFF P4.1 F1 — seleção/limite 200 e separação/conferência de doca** Adiciona as rotas de console `GET /api/v1/expedicao-bff/cargas/:id/selecao` e `GET/POST /api/v1/expedicao-bff/cargas/:id/separacao` (AD-P4.1-02/03): contador de seleção com limite 200, painel de separação com contagens/status do servidor e ações `separar`/`separar_todos`/`reconferir` com papéis, `Idempotency-Key`, 409 de estado, 404 uniforme, `no-store` e auditoria. Usa as tabelas existentes (`shipments`, `shipment_orders`, `commercial_orders`) sem migration. Inclui o hardening O1 de URL same-origin (recusa barra invertida/controle). Sem mudança para instalações que não usam a Expedição.

- **BFF P4.1 F2 — complementos e publicação da carga no console** Adiciona as rotas do BFF do console para os complementos P4.1 (contrato `p4.1.2`, AD-P4.1-04..08) e a publicação da carga: aviso WhatsApp da 1ª publicação, endereços/CNEFE/"é aqui" com mapa same-origin Opção A (Google somente server-side com a chave do dono e fallback OSM/OpenFreeMap sem chave, mapa nunca branco), pedido comercial/fiscal e documento fiscal autenticado, fechamento de caixa com as 8 linhas em `_cents` e totais do servidor, conciliação pedido a pedido, PDFs de romaneio e fechamento, timeline com rótulos humanos, e gate/publicação da carga (equipe, separação, versão/CAS e seleção/limite 200 — sem checagem Google). Todas com papéis (`viewer`/`agent`/`manager`), `Idempotency-Key`, 404 uniforme por organização, `no-store`, auditoria e sem migration nova. Sem mudança para instalações que não usam a Expedição.

### Corrigido

- **console-mfa mantém o cliente Supabase e chama admin.getUserById/listFactors como métodos** Corrige o achado bloqueante P4.1/G2 em `lib/expedicao-bff/console-mfa.ts`: `verificarUsuarioMfa` deixa de desacoplar `client.auth.admin.getUserById` e `client.auth.admin.mfa.listFactors` e passa a chamá-los como métodos do cliente (supabase-js 2.119.2 depende de `this`; desacoplado lançava e toda sessão opaca `nexus_session` respondia 503 `indisponivel`). Sem mudança de contrato, rota ou resposta: sessão Supabase (browser) segue igual e a sessão opaca volta a validar usuário/MFA. Teste de regressão em `tests/unit/expedicao-console-mfa-admin-bind.test.ts` (bound ok, desacoplado → `indisponivel`).

## [5.8.0] — 2026-12-31

### Adicionado

- **Primeiro slice de P6 (mapa Nexus→Fleetbase e dry-run sintético)** O repositório MIT ganha `scripts/expedicao-p6/` com o mapa legível por máquina das entidades Nexus→base Fleetbase (incluindo correspondência `expedicao_correspondencia` da 0398, autoridade, PII e rotas/deep links R-20), uma fixture 100% sintética (ids `syn-`) e uma CLI de dry-run idempotente que roda somente em cópia temporária descartável, valida reconciliação em duas passagens, remove a cópia e imprime apenas contagens/checksums. Fail-closed contra flags de aplicação real e contra fixture não sintética/chave sensível. Teste unitário cobre mapa, URLs, determinismo, idempotência e CLI. Nenhuma tela, rota, schema ou regra de negócio muda; sem dado real, sem staging e sem produção (`v5.6.0` intocada).

- **Prévia F1 Live Ops** `/app/expedicao/preview` lê mapa/timeline reais via GET com `EXPEDICAO_F1_PREVIEW=1` (ausente=404).

- **Prévia F2 (montagem e despacho)** `/app/expedicao/preview/montagem` com `EXPEDICAO_F2_PREVIEW=1` (ausente=404).

### Corrigido

- **Título de fragmento com asterisco não quebra mais o negrito na tela do changelog** O gerador da seção do `CHANGELOG.md` embrulha o título de cada fragmento em negrito, e o renderizador da tela não converte negrito com asterisco dentro. Um título que trazia um glob de rota fechava o negrito antes da hora e deixava sobra literal na tela do dono da VPS. O parser de fragmento passa a recusar asterisco no título, o montador neutraliza asteriscos de títulos que não passaram pelo parser e a linha da 5.7.0 voltou a mostrar o título inteiro em negrito.

## [5.7.0] — 2026-12-30

### Adicionado

- **Login HTTP do console (ADV-AUTH-11) e página pública Sobre e licenças** O console ganha a rota pública `POST /api/v1/auth/login` (ADV-AUTH-11): corpo JSON estrito `{ email, password }`, 401 uniforme `invalid_credentials` com `Cache-Control: no-store` para e-mail existente ou inexistente, sem eco de credenciais, piso de 250 ms contra enumeração por tempo e o mesmo rate limit/lockout do login do console; no sucesso mantém cookie Supabase Auth e MFA. Entra também o alias público `/sobre-e-licencas`, que reutiliza o componente de `/ajuda/sobre`. Ambos no allowlist público ancorado, sem liberar sub-paths.

- **BFF do console da Expedição (P2+) — pedidos, tracker, publicação, relatórios, arquivos, membros, socket e admin** Rotas novas em `/api/v1/expedicao/...` com sessão de console (cookie Supabase + Origin/CSRF): CRUD de pedidos (`Idempotency-Key`, 404 uniforme cross-company, auditoria de leitura), `GET /orders/:id/tracker` (Bearer de cliente/motorista ou sessão), `POST /orders/:id/publish` e `/dispatch` (gate C-08 com pendências estruturadas e outbox idempotente), relatórios/exportações (CSV/JSON privado e efêmero), arquivos no bucket privado `expedicao-provas` (allowlist MIME, 8 MiB, remoção de EXIF, proxy `attachment`/`nosniff`), `PATCH /members/:id`, `GET /socket/auth` (JWT HS256 curto) e admin/audit fail-closed. Autenticação em `lib/expedicao-bff/console-auth.ts`; envs novas `EXPEDICAO_CONSOLE_CSRF_TOKEN`, `EXPEDICAO_SOCKET_AUTH_KEY`, `EXPEDICAO_CONSOLE_ORIGENS` e `EXPEDICAO_ADMIN_CONSOLE_TOKEN`. Sem migration: usa `expedicao_outbox`, `expedicao_bff_arquivos` e `api_audit_log`.

- **BFF do motorista no app** Fachada `/api/v1/expedicao/motorista-app/*` + `avisos/ciencia`; sem migration.

- **Expedição P2+: rotas BFF de motorista, notificações e público com migration 0401** Rotas BFF P2+ do contrato G2 v1.16: `GET /api/v1/expedicao/driver/orders` (Bearer `ndm_` em hash ou token Fleetbase repassado à zona; resposta sanitizada), `driver/switch-organization` (sempre 403 após autenticar), `driver/logout` (revoga sessão) e `POST/GET /notifications` (dedupe por `event_id`, sem eco cross-org). Públicas: `POST /public/tracking/:numero/verify` (404 uniforme, 429 com `Retry-After`) e `POST /public/inspection/:token/resposta` (token forte só em hash). Inclui helpers em `lib/expedicao-bff/`, migration 0401 (+ baseline/MANIFEST) e envs opcionais `EXPEDICAO_BFF_ORIGEM`/`EXPEDICAO_BFF_CSRF_TOKEN`.

- **Expedição F1: mapa agregado das cargas e timeline da carga (0396)** Duas leituras aditivas para o console de Live Ops, com sessão e RLS da organização: `GET /api/v1/shipments/mapa` devolve cargas ativas (`montando`/`em_rota`), paradas agrupadas por destino, última posição, rotas salvas, gate Google Maps, contagens e exceções, com filtros e corte explícito (`tem_mais`/`truncada`); `GET /api/v1/shipments/[id]/timeline` monta a linha do tempo com auditoria, `event_log` e marcos do estado, sem inventar histórico. A migration 0396 cria a função read-only `fn_expedicao_carga_timeline` (projeção sem IP, agente de usuário, request id ou dados pessoais), mantendo a RLS admin-only de `api_audit_log`. Sem escrita nova.

- **CI do Nexus bloqueia rota nova da Expedição sem caso adversarial G2** O `verify` passa a rodar o gate G2 rota→caso adversarial (C-07): `scripts/ci/g2-rota-caso.mjs` lê o manifesto real das rotas da Expedição (`app/api` de `expedicao` e `expedicao-bff`, `/sobre-e-licencas`), filtra o catálogo QA v1.8 e roda o validador oficial. Rota real sem caso adversarial reprova o CI; o passo também roda os autotestes do validador e do gate. Nenhum comportamento do produto muda.

- **Fixture T2 versionado no repo MIT do Nexus para o staging sintético** O repo MIT ganha `scripts/expedicao-g2/t2-fixture.ts` (D-31): seed idempotente e fail-closed do T2-READY-01 no Postgres, com credencial sintética cifrada (AES-256-GCM, AAD=organization_id) nas orgs A e B, token curto Fleetbase cifrado em B preservando o de A e gatilhos de falha só na conexão A. Recusa rodar sem `G2_T2_CONFIRM=synthetic-staging`, chave AES válida, slugs sintéticos e sessão manager ativa; nunca imprime segredos. Coberto por teste unitário. Nada muda no produto.

- **Gate de CI bloqueia arquivo ou pacote AGPL/@fleetbase no repositório MIT** O CI ganha o job `licenca-agpl`: `scripts/ci/gate-licenca-agpl.mjs` varre a árvore versionada e reprova cabeçalho/texto de licença AGPL ou GPL restritiva, dependência `@fleetbase/*`/`fleetbase/*` em manifesto/lockfile/código e campo `license` restritivo em `package.json`. O modo `--self-test` cria fixtures deliberadamente vermelhas e uma limpa para provar o gate. Nenhum comportamento do produto muda; a zona AGPL segue em `spiesdan/nexus-expedicao`.

- **Expedição P1: BFF de domínio /api/v1/expedicao-bff (sessão/logout, A-03b, gate C-08 e arquivos privados C-04)** O BFF de domínio em `/api/v1/expedicao-bff` consome a sessão SSO `exs_` com revalidação ao vivo e logout/revogação imediata, restringe o PATCH de membro a admin ativo (409 para o último admin, 404 uniforme cross-org) e lê/publica pedidos com token curto Fleetbase (15–30 min) guardado cifrado (AES-256-GCM, AAD `organization_id:session_id`), nunca exposto ao browser. Inclui gate C-08 fail-closed com pendências estruturadas, outbox idempotente, provas no bucket privado `expedicao-provas` (8 MiB, allowlist JPEG/PNG/WebP/PDF, sem EXIF/GPS/XMP, download por proxy) e expurgo LGPD no cron `data-retention`. Migration 0400 + baseline/MANIFEST, RLS sem policy (service role) e testes.

- **Expedição P1: base da ponte MIT com RLS e credencial por organização cifrada (0398)** O Postgres ganha as tabelas da ponte MIT da Expedição: `expedicao_conexoes` (uma company Fleetbase por org, credencial cifrada com AES-256-GCM e AAD=`organization_id`), `expedicao_correspondencia` (mapa `nexus_id <-> fleetbase_id`), `expedicao_webhook_endpoints` (token só em SHA-256, segredo HMAC cifrado), `expedicao_webhook_inbox` (idempotência por `(organization_id, event_id)`) e `expedicao_outbox` (idempotência por chave). Todas com RLS ligada; anon/authenticated não acessam conexão, segredo, inbox ou outbox. A cifra lê `EXPEDICAO_CRED_AES_KEYS`/`KID` (opcional, fail-closed) com rotação por `kid`.

- **Expedição P1: SSO JWT assimétrico curto com anti-replay e sessão curta do BFF (A-03)** A ponte MIT ganha a identidade SSO como IdP: asserção JWT assimétrica curta (EdDSA/Ed25519 ou ES256/P-256, `exp` ≤ 60 s, chave privada só no servidor via `EXPEDICAO_SSO_JWT_KEYS`/`KID`, fail-closed) e `POST /api/internal/expedicao/sso/exchange` (segredo dedicado `EXPEDICAO_SSO_SERVICE_SECRET`, mínimo 32 caracteres), que rejeita `alg=none`, kid desconhecido, adulteração, expiração, `nbf` futuro e replay do `jti` (`expedicao_sso_replay`). Emite token opaco de 20 min só como SHA-256 em `expedicao_sso_sessoes`, com anti-flood, rotação de segredo (`_PREVIOUS` ≤ 24 h), logout/revogação (`revogado_em`) e expurgo no `data-retention`. Migration 0399 + baseline/MANIFEST e testes.

- **Expedição P1: ingress de webhook da zona com HMAC e inbox idempotente (C-05)** Ingress servidor-a-servidor `POST /api/v1/expedicao/webhooks/fleetbase/[rota]`, sem cookie/sessão e na allowlist pública: resolve o endpoint pelo SHA-256 do token, decifra o segredo HMAC (AAD=`organization_id`) e confere `X-Fleetbase-Signature` em tempo constante sobre o corpo bruto (janela ±300 s). `Signature` legado é ignorado; `company_uuid` divergente é rejeitado e auditado; a inbox `(organization_id, event_id)` guarda só id/event/hash, com retry idempotente e conflito auditado para o mesmo id com corpo diferente. Usa `EXPEDICAO_CRED_AES_KEYS`/`KID` (fail-closed) e documenta os eventos no ADR-002.

- **Prévia interna da nova Expedição e página pública Sobre e licenças** Adiciona a rota interna `/app/expedicao/fase0` (fora do menu, sem substituir a aba atual) com dados sintéticos determinísticos, faixa de amostra, lista, mapa simplificado, drawer, timeline com rótulos humanos e estados honestos S-01/S-02/S-03/S-04/S-07/S-10/S-11/S-13. Cria o cliente tipado/adaptador de fixture em `lib/expedicao-bff/` sem chamadas reais e publica `/ajuda/sobre` na allowlist exata, com "Não configurado" e links no login. A rota será removida na virada P7.

- **Links de Ajuda e Código-fonte (AGPL) no rodapé do menu** O rodapé do menu (desktop expandido, gaveta mobile e rail recolhido com ícones, aria-label e tooltip) ganha "Código-fonte (AGPL)" e "Sobre e licenças", abaixo de Configurações e acima da versão. "Sobre e licenças" leva a `/ajuda/sobre`; "Código-fonte (AGPL)" resolve o href C-06 em runtime (`lerFontePublica`) e, sem configuração válida, mostra "Não configurado" sem link falso. Alvos ≥44 px e foco/teclado preservados; a sidebar não bifurca.

- **Tokens de mapa da nova Expedição (18 papéis e 18 pontes, claro/escuro)** `app/globals.css` declara os 18 papéis de mapa `--map-*`/`--map-state-*` nos dois temas e as 18 pontes `--color-map-*` em `@theme inline`, com teste de contraste (`tests/unit/map-tokens-contraste.test.ts`: texto ≥4,5:1, fills/rotas ≥3:1 contra `--map-bg` e superfícies). Ainda não há tela nova usando os papéis; os tokens vieram adaptados da referência congelada `#1373`, sem mergear `#1373/#1374/#1375`.

- **CNH na ficha do motorista** CNH do motorista: número, categoria e validade, opcionais.

- **Gerência · Fase 1: dono da organização e proteção do responsável** A organização ganha um **dono do CNPJ** (`organizations.owner_user_id`), distinto do papel `admin`: o backfill escolhe `created_by` se for admin ativo e não platform admin, senão o admin ativo mais antigo, e deixa sem dono se não houver elegível. `requireOrgOwner` responde `GET /api/v1/gerencia/acesso` com 200 só para o dono (403 para admin não-dono, outra org e platform admin; 401 sem sessão; MFA em dívida bloqueia) e `/app/gerencia` não renderiza dado para não-dono. O responsável não pode ser rebaixado nem revogado (409), com gatilho no banco; mudar `owner_user_id` direto é bloqueado inclusive para platform admin/service role e a FK usa `on delete restrict`.

- **Banco da Fase 2 da Gerência (histórico de carteira, índices e RPCs do dono)** Migration 0403 e apêndice no baseline: histórico de `contacts.carteira_status` (trigger, leitura do dono, sem backfill), índices e RPCs owner-only (`security definer`, `search_path` fixo, `fn_is_org_owner`): resumo, login/dia, recompra, atendimento, financeiro, crédito, estoque, orçamentos, itens e auditoria. MANIFEST e invariante atualizados.

- **Regras puras da Fase 2 da Gerência (base interna)** Regras puras da Fase 2 da Gerência em `lib/gerencia/`: compra válida, dia no fuso, filtros 7/30/90/personalizado, recompra, atendimento após a última compra, comparativo de vendas, agregações do dia e login/dia e extras (inadimplência, crédito, estoque crítico). Sem schema, RPC, rota ou UI; tela e persistência ficam para depois.

- **SBOM, avisos de terceiros e secret scan bloqueante no CI** O repositório versiona `SBOM.cdx.json` (CycloneDX 1.5) e `THIRD_PARTY_NOTICES.md`, gerados do `pnpm-lock.yaml` por `scripts/ci/gerar-sbom-notices.mjs` (`verify` roda `--check` e `--self-test`). O CI ganha o job `secret-scan`, com gitleaks pinado por SHA e `scripts/ci/secret-scan-history.sh` (gitleaks 8.30.1) sobre HEAD e o histórico completo, reprovando achados conforme `.gitleaks.toml`. Nenhum comportamento do produto muda.

- **Links legais e Código-fonte (AGPL) no login** O rodapé do `/login` exibe **Política de Privacidade** (`/legal/privacy`), **Termos de Uso** (`/legal/terms`) e **Sobre e licenças** (`/ajuda/sobre`). **Código-fonte (AGPL)** usa a URL absoluta da fonte C-06 (`EXPEDICAO_CODIGO_FONTE_URL` via `resolverFontePublica`) com `target="_blank"` e `rel="noopener noreferrer"`; sem configuração válida, mostra "Código-fonte (AGPL): Não configurado", sem link falso. Funciona sem JS e mantém alvos de 44 px.

- **Backend do app motorista (N1): credencial ndm_, papel motorista e rotas /api/v1/motorista-app** O backend ganha a superfície bearer `/api/v1/motorista-app/*`: login e-mail+senha sem cookie, credencial `ndm_` só em SHA-256 (TTL 12h, teto 24h, sem refresh), papel `motorista` (fora do console e de `fn_user_org_ids()`) e vínculo ativo `fleet_drivers.user_id`. Inclui leitura de manifests das cargas atribuídas, chegada/entrega/devolução (foto opcional; 6 motivos), foto única em bucket privado, posição com teto de 500 pontos/carga e confirmação de versão por CAS; idempotência de 7 dias e revogação por logout, admin ou troca de senha/vínculo. A migration 0397 adiciona tabelas, colunas e índices, com expurgo LGPD (posição e IP em 90 dias). `GET config` é público; rotas fora do N1 respondem 501.

- **Acompanhamento e inspeção públicos da carga** `/public/tracking/:numero` exibe o acompanhamento público da carga (status, atualização e eventos) só quando o token confere com o número; qualquer falha cai no mesmo 404 neutro. `/public/inspection/:token` abre o formulário público só para token forte válido, sem expor URL de storage privado. As duas trazem rodapé legal (Controlador ou "Não configurado", políticas, Sobre e licenças e Código-fonte AGPL), `Cache-Control: no-store`, `Referrer-Policy: no-referrer` e rate limit nos GETs (429 com `Retry-After`).

### Alterado

- **Menu lateral no shadcn com rail de 56 px, atalho ⌘B/Ctrl+B e gaveta até 320 px** O menu lateral passa a usar o Sidebar do shadcn/ui (8 grupos, 18 portas, Configurações no rodapé): 248 px expandido, rail de 56 px com ícones Phosphor e tooltip, busca por teclado, alternância por ⌘B/Ctrl+B e cookie de recolhimento como antes. Em <1024 px vira gaveta de até 320 px com linhas de 44 px, foco preso, Esc e retorno do foco; o MobileDock continua igual. Títulos de grupo viram `h2` e os tokens `--sidebar-*` seguem a paleta aprovada. Nenhuma porta, papel ou agrupamento novo.

### Corrigido

- **Condição de pagamento cadastrada permanece selecionada no novo pedido** No editor de novo pedido, uma condição de pagamento cadastrada pela organização (código próprio, ex.: boleto em 14 dias ou PIX a prazo) permanece selecionada em vez de voltar para "Selecione a condição"; o código fica visível, o pedido recebe o nome e o rascunho restaura a escolha. A prévia só mostra a forma de pagamento legada quando ela existe.

- **Testes do full passam por B-7, login MFA comum e a nova UI de Produtos/Decisões** Na suíte completa, a spec do agente cria a entrada automática de contatos pelo B-7 (aprovação humana, rota real e `path_token` para o egress barrado). As specs da parte 2 que faziam login TOTP próprio passam a usar `loginComoAdmin`, que espera a janela quando o teto de verificações (`mfa_locked`) é atingido; `rtc-configuracao` escopa o selo na linha da tabela e `jornada-ia` usa o botão "Já decididas". Nenhuma regra, tela ou comportamento do produto mudou.

- **Trilha de auditoria dos pedidos da Expedição gravada corretamente** As ações de criar, ler, alterar, excluir e publicar pedidos da Expedição voltam a gravar em `api_audit_log`: o id público (`order_…`) vai em `metadata.recurso` em vez de `resource_id` (uuid). Respostas e schema não mudam.

- **Expedição: teto de 200 pedidos por carga e remoção bloqueada após a rota** O `POST /api/v1/shipments/[id]/orders` agora conta os pedidos da carga e recusa (422) ao passar de 200, em vez de limitar só a requisição. O `DELETE .../orders/[orderId]` e a RPC `fn_remover_pedido_da_carga` (migration 0405 + baseline) só removem item `na_carga` de carga `montando`; após `em_rota` o servidor também recusa. Sem rota nova.

- **Publicação pelo BFF recebe o complemento interno do gate em vez de 503** O `POST /api/internal/expedicao/gate/publicacao` autentica `x-internal-secret` em tempo constante contra `EXPEDICAO_GATE_COMPLEMENTO_SECRET`, resolve a organização em `expedicao_conexoes` (nunca pelo corpo) e avalia as pendências com o mesmo avaliador do publish do console (`avaliarGateConsole`). Pendências de estado Google ficam em default-deny (`google_check` estruturado, erro de leitura = 503). Devolve `{ versao_atual, pendencias[] }`; o BFF responde 422 quando há pendência. Sem schema nem migração, timeout de 5 s mantido.

- **Inspeção pública iguala o custo dos 404 com e sem contexto de organização** O `GET /public/inspection/:token` agora embute `organizations!inner(slug)` pelo FK e filtra o `slug` na mesma consulta, eliminando o round trip extra que diferençava o tempo dos 404 com e sem `?org=` divergente (ADV-PUB-03). O 404/HTML é o mesmo, sem logar token; o teste de regressão confirma uma consulta nos dois 404 e no 200.

- **Rotas do console e do motorista da Expedição chegam ao próprio guard em vez do 401 do proxy** As rotas do BFF de console e do P2+ (pedidos, tracker, arquivos, membros, relatórios, exportações, admin, socket, motorista e notificações) atravessam o proxy e chegam ao handler, onde cada uma aplica sua credencial fail-closed (cookie de console com Origin/CSRF, Bearer `ndm_`/Fleetbase, token admin ou sessão `exs_` de platform admin). Antes o proxy respondia 401. A liberação é ancorada por namespace, no conjunto exato de segmentos e com `$`; sub-path novo, prefixo vizinho ou `/../` não ficam públicos. Cada rota tem guard próprio coberto por teste.

- **Ingress de webhook da Expedição mantém recebido=true no replay/conflito** O `POST /api/v1/expedicao/webhooks/fleetbase/[rota]` devolve `recebido: true` também no replay idêntico ou no conflito (mesmo `event_id` com payload diferente), mantendo `duplicado` e `conflito`; o envelope fica coerente entre primeira entrega, replay e concorrência (ADV-WH-04/P01/10).

- **Respostas sem X-Pathname e anon key fora do HTML de Sobre e licenças** O `X-Pathname` deixa de ser publicado nas respostas do Nexus (páginas públicas, BFF e APIs): o caminho fica só na requisição para Server Components e nenhum 200/403/404/429 ecoa id, número ou token em cabeçalho. `/sobre-e-licencas` e `/ajuda/sobre` não recebem mais o `PublicEnvScript`, retirando a anon key do Supabase do HTML; as demais rotas, inclusive `/login` e o app, seguem com o env público em runtime.

- **Token fora do HTML/RSC nas páginas públicas de tracking e inspeção** Os GETs públicos `/public/tracking/:numero?token=...` e `/public/inspection/:token` respondem HTML estático de route handler, sem o payload RSC/flight que refletia a URL canônica e repetia o token. O token só entra na consulta ao banco; número, token, `?org=` e motivo de falha não aparecem no corpo 200 nem no 404 uniforme. Permanecem o escopo mínimo, o formulário de inspeção, o rodapé legal, `no-store`/`nosniff`/`no-referrer`, o rate limit e os POSTs `verify`/`resposta`.

## [5.6.0] — 2026-12-24

### Adicionado

- **Código automático e EAN no cadastro de produtos** O cadastro de produto ganhou duas capacidades no servidor. Quem cria um produto sem informar código recebe automaticamente o próximo da série da sua organização (`P-000001`, `P-000002` e assim por diante), sem precisar preencher nem memorizar o campo; códigos já cadastrados ou informados por API/importação continuam valendo, e o código não pode mais ser alterado depois do cadastro. O produto também aceita um EAN/GTIN opcional (8, 12, 13 ou 14 dígitos, com dígito verificador), único dentro da organização, e a busca da tela, do pedido e do agente passa a encontrar o produto tanto pelo código quanto pelo EAN. Nada muda para quem já instalou: não há migração de dados nem backfill, e a atualização aplica apenas a coluna, o índice e o contador novos.

- **Ficha de produto sem abas, com EAN, código automático e lista mais clara** A tela de Produtos ficou mais direta para quem cadastra e mantém o catálogo. A ficha deixou as cinco abas empilhadas e virou uma coluna só: Identificação, Preço e estoque, Promoção e destaque ficam visíveis, e dados fiscais, comissão e observações, peso e dimensões e variações moram em quatro blocos independentes de "Mais informações", fechados por padrão. No cadastro não existe mais campo Código (o servidor gera P-000001, P-000002… por organização e o toast mostra o código); lista e edição exibem "Código do produto" somente leitura. O novo campo opcional "Código de barras (EAN)" valida GTIN-8/12/13/14 com dígito verificador e a busca da tela também encontra por EAN. Cadastrar e editar abrem num painel lateral no desktop e em tela cheia no celular, com rodapé fixo, confirmação antes de descartar alterações e foco no título. Erros agora aparecem junto do campo, com resumo no topo e foco no primeiro inválido (erro em bloco recolhido abre o bloco); falha do servidor fica persistente no topo com "Tentar de novo". A lista mostra Produto, Código do produto, Preço, Estoque, Situação e um menu Ações com texto, vira cartões no celular em vez de tabela com rolagem horizontal, e os vazios distinguem catálogo vazio, filtro sem resultado e "Sem foto" vazio. A aba Configurações do catálogo passou a se chamar "Categorias e tabelas". Nenhuma regra fiscal, de preço ou de estoque mudou.

### Corrigido

- **Teste do pino 27 não depende mais do tempo do clique do Playwright** O teste de 28 pinos que garante o pino 27 no centro depois de um foco novo passou a disparar os dois cliques dentro da página, no mesmo relógio do mapa, em vez de medir o retorno do clique do Playwright. Sob runner carregado, esse retorno passava de 1200 ms e derrubava o e2e da main sem defeito no mapa. A verificação do salto atrasado de 1200 ms e a janela de amostragem de 2,6 s continuam iguais. Nenhuma tela, regra ou comportamento do produto mudou.

- **Testes e2e provam código automático, EAN e a nova lista de produtos** As specs de Produtos acompanharam a ficha sem abas, a lista com menu Ações e cartões no celular e o contrato de código automático com EAN: a prova de RTC abre o bloco Dados fiscais em "Mais informações", a spec de abas confere a aba "Categorias e tabelas", a matriz do criador de pedidos aceita o campo `ean` devolvido pelo GET e a nova `produto-codigo-ean.spec.ts` percorre cadastro manual sem digitar código (P-0000NN somente leitura na lista e na edição), edição que preserva o código, EAN válido normalizado, EAN inválido e duplicado com erro inline, menu Ações/Accordion e busca por EAN em 1440 e 390. Nenhuma tela, regra ou comportamento de produção foi alterado.

- **Testes da suíte completa acompanham os controles e fluxos atuais** Na suíte completa (full), seis testes estavam parados em telas ou rotas antigas: radar e histórico da agenda viraram filtros em grupo de botões, o limiar de cor das trilhas da agenda passou a ser o piso de 0,075 do gate unitário, o histórico de captação usa o rótulo "Resultado", a cabine móvel abre o mapa pelo seletor Lista/Mapa, e o teste do agente agora passa pelo pedido e aprovação humana antes de ligar uma regra crítica. Nenhuma tela, regra ou comportamento do produto mudou.

- **Gráfico de positivação respeita o tema e vitrine da Agenda corrige a medida** O gráfico de positivação, que aparece em Início, Indicadores e Métricas, deixou
  de usar cores fixas no código. As fatias e a legenda agora seguem as cores de
  gráfico do tema, então continuam legíveis e coerentes no claro e no escuro.

  A vitrine da Agenda também passou a informar a medida real de distância entre
  as cores das trilhas no tema claro: 0,079, em vez do número antigo.

  Nada muda no cálculo nem nos números do widget.

## [5.5.3] — 2026-12-22

### Corrigido

- **Cidades com nome colado deixam de aparecer duplicadas** No resumo Pedidos por cidade, uma grafia sem espaço do nome do município (como "majorvieira" em SC) agora é reconhecida quando existe uma única cidade com esse nome na mesma UF e se junta à grafia correta na mesma linha. Homônimos legítimos continuam separados e nomes que não existem na UF seguem em revisão.

- **Pedidos por cidade separa homônimos e sinaliza cidades para revisar** No painel Indicadores, a tabela Pedidos por cidade agora mostra a UF em destaque
  em todas as linhas e identifica quando duas linhas são municípios diferentes com
  o mesmo nome, como Irati/PR e Irati/SC e Palmeira/PR e Palmeira/SC.

  Linhas cuja grafia não foi reconhecida no IBGE, como RIO NEGRO/SC, ganham o selo
  "revisar" e um link que abre os clientes daquela cidade e UF para conferência.
  Grafias coladas reconhecidas na mesma UF, como "majorvieira" e "Major vieira" em
  SC, continuam juntas e o link leva as duas grafias. Em telas pequenas a UF, os
  selos e os links continuam visíveis, sem rolagem lateral.

## [5.5.2] — 2026-12-21

### Corrigido

- **Poda diária volta a limpar a série de métricas da API** A rotina diária de retenção voltou a apagar as amostras de API com mais de 7 dias. Uma diferença no nome do parâmetro fazia a chamada não encontrar a função no banco, a poda falhar com erro e a rota responder falha; agora o nome enviado pelo cron e o declarado no banco são o mesmo, sem mudar a regra de retenção.

## [5.5.1] — 2026-12-21

### Alterado

- **Paleta neutra do shadcn/ui, papéis de cor do design system e inventário das telas** A aparência do sistema passa a seguir a paleta neutra do shadcn/ui no claro e no escuro: fundo branco no claro e quase preto no escuro, cartões e superfícies em cinza neutro, ação principal preta no claro e quase branca no escuro no lugar do roxo lavanda, borda de campo e foco em cinza de contraste mínimo nos dois temas e botão de perigo em vermelho legível. Quem tem marca própria configurada no banco continua vendo a cor da marca no lugar do acento padrão. O manual de design do produto passa a documentar o estado atual e o alvo em 11 seções, com 15 estados de tela e decisões de arquitetura registradas. O CSS ganha nomes de papel para cores de superfície, texto, linha, acento e status. O inventário reproduzível mapeia as 119 telas, 27 primitivos, 1 padrão e as contagens de controles nativos usados no projeto.

- **Botões, campos e diálogos com alvos de toque maiores, foco visível e paleta neutra** A aparência do sistema passa a seguir a paleta neutra do shadcn/ui no claro e no escuro, com ação principal preta no claro e quase branca no escuro no lugar do roxo lavanda; a marca configurada no banco continua sobrescrevendo o acento. Os componentes base do design system passam a ter área de toque de pelo menos 44 px no celular e 24 px no computador, foco visível neutro, estado de carregamento que bloqueia duplo clique e botão de fechar com rótulo em português. Campos usam a superfície e a borda de controle padronizadas e ganham componentes de erro com resumo, foco no primeiro campo inválido e anúncio para leitor de tela. Entram ainda estado vazio, estado de erro, cartão de gráfico com tabela alternativa, selos de status e cabeçalho de página. Nenhuma regra de negócio muda.

### Corrigido

- **Texto mínimo de 12 px, erros de login e emissão fiscal acessíveis, alvos de toque corrigidos e paleta neutra** A aparência do sistema passa a seguir a paleta neutra do shadcn/ui no claro e no escuro, com ação principal preta no claro e quase branca no escuro no lugar do roxo lavanda, e o acento da marca configurada no banco continua sobrescrevendo essa cor. Nenhum texto de interface fica abaixo de 12 px (eram 373 ocorrências em 116 arquivos). Login e emissão de nota avulsa associam cada mensagem de erro ao campo, anunciam o resumo de erros e levam o foco ao primeiro campo inválido. Filtros, listas de contatos, abas de conversas e botões de ícone ganham área de toque de 44 px no celular e bordas de campo visíveis; o seletor nativo deixa de depender do estilo do navegador. O seletor de tipo de emissão vira controle segmentado com estado pressionado anunciado.

- **Teste do ciclo de convite entra com a senha atual do ambiente de testes** A verificação completa agendada podia ficar vermelha no teste do ciclo de convite porque outro teste, no meio da mesma execução, trocava a senha das contas de teste e o convidado continuava com a senha anterior. Agora o teste realinha a senha do convidado com a credencial atual sempre que começa, antes de tentar entrar. Nenhuma tela, regra ou comportamento do produto mudou.

## [5.5.0] — 2026-12-20

### Adicionado

- **Ações críticas do agente passam a exigir aprovação humana por passo** Quando o agente ou o Operador pede uma ação crítica, ela não é mais executada na hora: vira um pedido pendente que um gestor precisa aprovar ou rejeitar individualmente, com prazo de 24 horas. Aprovar executa somente aquele passo, uma única vez; rejeitar não executa nada. Cada passo crítico é um pedido próprio, sem aprovação em lote, e as decisões ficam registradas na auditoria sem expor os dados sensíveis do pedido. Pedidos expirados não executam, e a anonimização de um contato apaga os argumentos guardados dos pedidos ligados a ele.

- **Gestor decide cada passo crítico do Operador em Decisões da IA** Em Decisões da IA, a seção "Aprovações do Operador" passa a listar os passos críticos pedidos pelo Operador que aguardam decisão humana, com ação, explicação, agente, prazo de 24 horas, resumo sem dados pessoais e situação. Cada item é aprovado ou rejeitado individualmente com confirmação explícita: aprovar executa somente aquele passo, uma única vez, e rejeitar encerra o pedido sem executar. Não há aprovação em lote nem edição de argumentos; a lista distingue carregando, vazio, erro e item expirado, e o Decision Log existente vira a seção "Propostas do vendedor autônomo".

- **Atendente publica os próprios horários em Meus horários** Na aba Atendimento de Equipe, quem tem papel de atendente ou superior e não é gerente passa a ver o cartão "Meus horários" com o resumo da própria jornada e o botão "Editar horário", usando o mesmo editor de janelas e fuso. Ao salvar, a tela envia apenas a jornada para a própria disponibilidade; capacidade e disponibilidade online continuam sendo editadas somente no roster de gerentes. Quem é gerente segue vendo a equipe inteira e o papel viewer continua sem editor.

- **Busca textual, resumo de histórico e catálogo de indicadores da IA Fase 1 (por tenant)** Chegam três recursos da IA Fase 1, todos **desligados por padrão** por organização (flags `o01`, `o02`, `o08` por organização em `organizations.settings.ia_fase1` (default desligadas; leitura/escrita por `GET/PATCH /api/v1/settings/ia-fase1`)) e sem nenhuma chamada a modelo ou provedor de IA:

  - **Busca textual (O-01):** a paleta ⌘K e a página `/app/busca` consultam contatos, conversas, pedidos, leads, produtos e títulos por busca textual no banco (Postgres FTS, preservando códigos como `PED-12345`) com filtros de entidade, período e status, limite de resultados e link para o registro. Sem resultado, a tela diz que não encontrou e sugere filtros. Com a flag desligada, a busca legada continua valendo.
  - **Resumo de histórico (O-02):** a ficha do contato/lead ganha um resumo determinístico e efêmero em blocos, montado na hora com referência e link para cada bloco (nada é gravado no banco; o feedback opcional de "resumo incorreto" só registra hash e motivo fechado em log, sem PII).
  - **Perguntar aos indicadores (O-08):** a pergunta sobre os números do mês é respondida por um catálogo fechado de métricas calculadas no servidor, com fonte e período; pergunta fora do catálogo responde que não sabe. O botão só aparece com a flag ligada.

- **Buscas de conhecimento passam a aceitar hash da consulta e metadados** A telemetria de busca de conhecimento ganhou duas colunas opcionais: o hash da consulta e metadados em lista fechada de campos sem dados pessoais. As linhas existentes continuam válidas com os valores padrão, e a proteção de leitura por organização permanece a mesma, sem acesso anônimo.

- **Helper de log de consultas de IA em hash + metadados com pepper/HKDF (P-3)** Consultas de IA passam a ter um helper server-only (`lib/ai/log-de-consulta.ts`) que registra apenas um hash HMAC-SHA256 do texto normalizado e metadados de uma allowlist fechada (organização, papel, recurso, contagem, filtros estruturais), nunca a pergunta ou PII em claro. O pepper explícito (`AI_QUERY_LOG_PEPPER`, 32+ bytes) vence; ausente/vazio, é derivado do `INTERNAL_SECRET` por HKDF-SHA256 com salt/info próprios. Pepper inválido ou curto falha fechado apenas no registro, sem gravar texto cru nem derrubar a requisição.

- **Medição opcional de tempos por etapa na lista de conversas** Foi adicionada uma instrumentação opcional, desligada por padrão pela variável `PERF_TIMING_CONVERSATIONS=false`, para medir os tempos por etapa de `GET /api/v1/conversations`. Quando ligada, registra apenas uma linha com o identificador da requisição, a rota, o tempo total e os tempos de autenticação, organização, consulta, nome do atendente e montagem da resposta, sem dados pessoais ou da organização. Com a flag desligada, nenhum log extra é gerado e a resposta não muda.

- **Perfil de token MCP somente-leitura (sem mcp:write e sem role:ai_operator)** O token efêmero MCP ganha perfil explícito: `operador` (default, mantém os escopos atuais) e `somente_leitura`, que nasce com `mcp:read`, `actor:ai_agent` e `agent_run:<runId>`, sem `mcp:write` e sem `role:ai_operator` (papel derivado `agent`). O runtime e o caminho do edge montam `auth`/`ctx` a partir do mesmo perfil; a ponte nega tool de escrita antes do handler e registra a negativa na auditoria com args redigidos. Um agente só-leitura devolve a proposta ao servidor/worker, que grava com o `organization_id` do contexto — não há tool MCP genérica de escrita nesse perfil.

### Alterado

- **Gravador de áudio do Inbox só é carregado ao acionar o microfone** O gravador de voz do compositor do Inbox deixou de fazer parte do carregamento inicial da caixa de entrada: o botão de microfone aparece normalmente e só carrega o código de gravação no primeiro clique. O comportamento de gravar, enviar, cancelar e descartar continua o mesmo, sem mudança de API ou de envio.

- **Datas do Inbox passam a usar Intl e o date-fns sai do bundle dessas telas** As datas e distâncias de tempo dos seis componentes do Inbox (painel lateral do contato, thread, item da lista, bolha de mensagem, cartão de nota e aviso de retenção) deixam de importar date-fns e passam a usar a API nativa Intl pelo mesmo hook de idioma da interface. As saídas em pt-BR continuam iguais: horário, dia/mês, dia/mês/ano, Hoje/Ontem e textos como "há 5 minutos" ou "2 dias". O date-fns permanece nas demais áreas do produto.

### Corrigido

- **Reconciliação de alertas em lotes evita erro de URL longa** A rotina que reconcilia alertas operacionais passou a consultar e atualizar os alertas em lotes de 100 registros, em vez de enviar todos os identificadores numa única consulta. Com isso, organizações grandes deixam de ver falhas de "URL longa" na leitura dos alertas resolvidos e na resolução em massa. Falha em um lote é registrada com a causa original e não impede os demais lotes de serem processados.

- **Confirmação do assistente exige chave de idempotência** Ao confirmar uma proposta do assistente, o servidor agora exige a chave de idempotência no cabeçalho e recusa com aviso quando ela falta ou está fora do formato. Repetir a mesma confirmação com a mesma chave devolve o resultado original uma única vez; reusar a chave com outro pedido é recusado com conflito. Falhas antes do efeito liberam a chave para nova tentativa, e falhas depois de iniciar não duplicam a ação.

- **Auditoria de tool calls MCP redige PII e segredos** A trilha `api_audit_log` de chamadas MCP passa a redigir segredos e PII por chave (inclusive chaves compostas) e por valor em strings (CPF, CNPJ, telefone BR, e-mail e CEP), com limites de profundidade/itens e sem mutar os argumentos. `errorMessage` e `resultSummary` usam o mesmo redator antes dos cortes. Os campos do painel de uso continuam iguais. Linhas antigas não são reescritas.

- **Embeddings redigem PII antes de chamar o provedor (B-3/P-2)** A fronteira única de embedding (`lib/ai/embed.ts`) passa a aplicar o redator determinístico (`anonymize`) e a guarda final (`detectResidualPii`) antes de chamar o provedor: CPF, CNPJ (formatado e sem máscara), telefone, e-mail, CEP e nomes do dicionário PT-BR saem como marcadores (`[CPF]`, `[CNPJ]`, `[NOME]` etc.) e nunca em claro. Se ainda restar resíduo detectável, o envio é bloqueado (falha fechada) sem chamar o provedor. Busca na base de conhecimento, ingestão (FAQ/documento) e o worker de resposta herdam a proteção; o conteúdo gravado no acervo do cliente permanece o material original.

- **Testes da cabine do motorista e da busca de pedidos sem falso vermelho sob carga** A verificação automática deixava de fechar a release por dois testes que falhavam só quando o servidor de testes estava carregado: o teste do mapa da cabine do motorista agora espera o mapa terminar de montar antes de conferir que ampliar e recolher não o recria, e o teste de resposta da busca de pedidos com 600 itens passou a comparar o tempo com uma medição local da mesma máquina em vez de um limite fixo. O comportamento do produto não mudou: a cabine continua sem remontar o mapa ao alternar o tamanho, e a busca continua limitando a lista ao teto da tela sem travar.

- **Estoque declara que o saldo do catálogo não tem reserva** A aba Saldos de Estoque passou a exibir junto ao saldo a frase "Saldo do catálogo · não há reserva de estoque". É apenas uma declaração de escopo: nenhum campo, botão, tela ou cálculo de reserva, inventário ou estoque mínimo foi criado, e a baixa de estoque continua igual.

- **Expedição diferencia carregando, vazio, erro e offline** Quando uma das consultas da tela de Expedição falha, a tela passa a mostrar o estado de erro com botão Tentar novamente em vez de dizer que não há cargas. O vazio de verdade só aparece quando não houve erro e mantém o botão Nova carga quando o usuário pode criar. Sem conexão, o último dado disponível é mantido com um aviso e a tela tenta atualizar quando a rede volta. A rota ganhou um esqueleto de carregamento e nenhuma regra de carga ou schema mudou.

- **Títulos mostra KPIs do servidor, fonte honesta do Recebido e confirma baixa e estorno** Na aba Títulos do Financeiro, os cartões Vencido, A vencer e Recebido (baixas de parcelas) agora usam os valores calculados pelo servidor para todos os títulos da organização, com o escopo visível, o aviso quando a base passa de 2.000 pedidos e o recorte da lista quando há corte. A nota de rodapé esclarece que o Recebido considera apenas as baixas de parcelas registradas ali e que os Indicadores usam outra fonte. Dar baixa e Estornar passam a abrir um diálogo de confirmação com cliente, pedido, parcela, vencimento e valor; a baixa aceita observação opcional e envia o valor cheio, sem pagamento parcial, mantendo o diálogo aberto e explicando o erro se a API recusar.

- **Anonimização de contato alcança textos derivados de IA** Ao anonimizar um contato, o sistema agora também apaga ou substitui os textos derivados de IA ligados a ele: transcrição de mídia, resumos e checkpoints, notas do atendente, propostas de campos (já apagadas pelo fluxo existente de anonimização), vereditos e propostas do flywheel. O registro operacional (horários, contagens, status, run e dataset) continua preservado, assim como os dados de outros contatos e de outras organizações.

- **Relatórios usam o mesmo conjunto de pedidos em Por produto e Curva ABC e mostram o recorte real** No bloco "Por produto · Curva ABC" de Relatórios, os itens agora vêm apenas de pedidos que contam no relatório (rascunho e cancelado ficam de fora, como já acontecia em vendedor e cliente). Quando o corte de 1.000 pedidos ou de 10.000 itens atua, a tela avisa quantos pedidos e itens estão sendo mostrados em relação ao total real do período, calculado por contagem exata no servidor. Sem corte, nenhum aviso aparece. O período em dias e a regra da Curva ABC (80/95) não mudaram, e nenhum dado ou schema foi alterado.

- **Retenção de dados de IA e aprovações passa a aplicar prazos e poda** O cron diário de retenção passou a limpar também a telemetria de IA e as propostas do flywheel após 180 dias, as chaves de idempotência vencidas, e os pedidos de aprovação expirados (24 horas, com os argumentos apagados) e linhas resumidas com mais de 30 dias. Os prazos legais já existentes (fila, auditoria, agenda e captação) não mudaram. A política completa, com dono, quem lê, lugar, prazo e forma de exclusão de cada dado, está em docs/architecture/retencao-pii-ia.md.

- **Roteamento automático ganha trava de papel, rate limit e kill switch** A configuração de atendimento continua desligada por padrão no modo manual e só pode ser alterada por gestor ou administrador, agora com limite de 30 alterações por minuto por usuário e organização. Uma nova variável de ambiente permite parar todo o roteamento automático sem perder os pedidos pendentes: com o kill switch acionado, o worker não atribui conversas nem consome eventos, e o cron registra aviso e auditoria enquanto houver pendências. Valor inválido na variável apenas gera aviso e mantém o comportamento padrão.

- **Baixa de título exige o valor cheio da parcela** Ao registrar recebimento ou estorno de um título, o servidor agora exige o valor da parcela e recusa com aviso quando o valor enviado é diferente do valor calculado do pedido ou quando a parcela não existe. O valor zero deixou de ser gravado por omissão. A baixa continua registrada pelo valor cheio da parcela, com observação opcional, permissão de gestor e auditoria; o estorno segue igual.

- **Títulos com indicadores no servidor, total real e aviso acima de 2.000 pedidos** A aba Títulos passa a receber do servidor os valores de Vencido, A vencer e Recebido calculados sobre todos os pedidos elegíveis da organização, sem serem alterados pela busca ou pela situação da lista. A resposta também informa o total real de pedidos, quando a lista foi cortada em 2.000 e se a base dos indicadores passou de 2.000 pedidos (acima disso os valores podem estar incompletos). O recebido considera apenas as baixas de parcelas registradas na aba e a leitura das baixas é feita em lotes para não estourar o limite de URL em organizações grandes.

## [5.4.0] — 2026-12-18

### Adicionado

- **Runner de navegador da checagem Google Maps das cargas** Foi adicionado o script `scripts/expedicao/checagem-google-cargas-browser.py`, que
  consulta o Google Maps pelo navegador (Playwright, sem API/chave) a partir de uma
  lista JSON/JSONL/CSV de destinos (incluindo o `levantamento.json` real da Fase 1
  e o `levantamento.csv`, com aliases e fantasia) e grava, por carga, relatório
  JSON/TSV, HTML e PNG de cada consulta/ficha e `SHA256SUMS`, em modo somente
  leitura e retomável. Não altera telas, banco ou dados da instalação.

- **Maximizar mapa e ver ruas na cabine mobile** Na cabine do motorista, o painel da próxima parada agora tem o botão Ampliar mapa (48px), que recolhe o cartão em uma barra compacta e deixa mais área de mapa livre sem esconder a ação principal (Entregar, Iniciar rota, Finalizar rota ou Corrigir endereço), Navegar/Recalcular, Cheguei, Roteiro, a pílula de navegação/Encerrar e o aviso de sem sinal. Recolher mapa restaura o cartão completo, mantendo foco e acessibilidade.

  O cluster de câmera ganhou Ver ruas: aproxima o mapa em zoom de rua (16 ou mais) no motorista quando há GPS ou na próxima parada quando não há, sem calcular rota nem iniciar navegação, enquanto Ver rota inteira continua mostrando a visão geral da rota. A atribuição OpenStreetMap fica visível nos dois estados (no rodapé do cartão normal e em pílula própria no expandido), e o mapa não é recriado ao alternar.

### Corrigido

- **Busca de produtos acha itens de catálogos grandes (acima de 1.000)** No criador de pedido e nas demais buscas de produto, procurar por palavra-chave agora encontra itens de catálogos com mais de 1.000 produtos — como o código 720 (VERDINHA 2,6KG) ou qualquer outro fora do primeiro lote. O filtro é feito no banco antes do limite, usando a mesma regra de busca (caixa, acento, palavra-chave, número/unidade e código exato/EAN no topo). A resposta continua no formato `{data}`, com ativos e inativos, e o limite pedido é aplicado depois do ranking. Nenhum dado de produto ou preço é alterado.

- **Item recém-adicionado no pedido aparece no topo da lista** No criador de pedido, o item recém-adicionado agora aparece no topo da lista, com o mais novo primeiro (itens adicionados A, B, C aparecem como C, B, A de cima para baixo), e a mesma ordem vale no detalhe, na impressão e no PDF do pedido. Aumentar a quantidade de um item já existente não muda a posição dele; remover e adicionar de novo coloca o item no topo; duplicar um pedido preserva a ordem. Pedidos já salvos continuam exatamente na ordem que já tinham, sem migração ou reescrita.

- **Itens recém-adicionados ficam no topo do pedido** No criador de pedidos, o produto recém-adicionado agora aparece no topo da lista (o último adicionado fica acima dos anteriores), em vez de ir para o fim. Produto que já está no pedido continua apenas somando quantidade no mesmo lugar. A ordem também vale ao editar um pedido existente e nos novos pedidos salvos, aparecendo igual no detalhe e na impressão; pedidos já salvos mantêm a ordem que tinham.

- **Rascunho de NF-e avulsa mostra o total dos produtos ao vivo** Na venda avulsa de NF-e, cada item agora mostra o próprio subtotal (já com o desconto do item) e, abaixo dos itens, o bloco "Resumo da venda" traz o Total dos produtos em destaque, os descontos de cada item apenas como informação (já aplicados no subtotal, sem descontar duas vezes), o frete em reais quando existe e o Total da nota (produtos + frete), igual à conta que o servidor usa ao emitir. Tudo atualiza a cada mudança de quantidade, preço, desconto ou frete e ao retomar um rascunho, sem salvar nem emitir; com zero itens mostra R$ 0,00 e não há linha de impostos. O rótulo do preço do item foi corrigido de "Preço (centavos)" para "Preço unitário (R$)" — o valor digitado em reais e o payload continuam os mesmos. Nenhum schema, rascunho salvo ou regra fiscal muda.

## [5.3.0] — 2026-12-18

### Adicionado

- **Rascunho de NF-e de venda avulsa salvo no servidor** A tela de emitir NF-e de venda avulsa agora pode salvar o preenchimento como rascunho na organização, sem emitir nota. O rascunho fica disponível para retomar em outro navegador ou por outra pessoa da equipe, com controle de versão para avisar quando alguém salvou antes, e pode ser descartado sem gerar nota, número ou lançamento. Na tela de Notas → NF-e de venda avulsa, os rascunhos salvos aparecem em “Rascunhos salvos”, com Retomar, Descartar com confirmação e aviso quando outra pessoa salvou antes.

- **Configuração, prontidão e alíquota mensal do RTC/IBS-CBS (preparar sem ativar)** O sistema passa a ter o que falta para o contador preparar o RTC/IBS-CBS sem ligá-lo em produção: configuração por organização no Simples ou regime regular, com validação por campo e bloqueio de ativação enquanto houver pendência; classificação e redução por produto; checklist de prontidão mostrando organização, alíquota do mês e produtos ativos pendentes; e cadastro da alíquota efetiva mensal do Simples com memória de cálculo, incluindo o gancho opcional com a API da RFB e uma rotina mensal que só grava quando a Receita responder. Por padrão o RTC continua desligado (`rtc_modo` nulo): nenhuma nota muda e a omissão de 2027 segue com aviso até ativação deliberada.

- **Telas do RTC/IBS-CBS: configuração, alíquota mensal e classificação por produto** Em Notas → Configuração, a nova seção RTC/IBS-CBS (Reforma tributária) permite escolher o modo (Não configurado, Simples Nacional no DAS ou regime regular), informar cAtivSN, CST e cClassTrib padrão e as alíquotas do regime regular, com checklist de pendências vindo do servidor. O botão Ativar RTC fica desabilitado enquanto houver pendência (inclusive produto ativo incompleto ou alíquota da competência alvo ausente) e a recusa do servidor (422) aparece na tela sem gravar; o modo Não configurado guarda os campos para depois.

  A rotina mensal cadastra a alíquota efetiva do DAS por competência com anexo, faixa, partilha IBS/CBS, observação e prévia da memória de cálculo igual à do servidor (a referência do Anexo I 2027–2028 é sugerida para conferência), lista as linhas salvas e oferece Buscar na Receita, que exibe a indisponibilidade sem inventar número.

  Na ficha do produto, os campos de CST/cClassTrib, cAtivSN e redução (só no regime regular) mostram o padrão herdado da empresa, os avisos do cAtivSN 90, do NCM 9619.00.00 e do Simples puro com 200035, além do status de completude vindo da prontidão do servidor.

## [5.2.1] — 2026-12-17

### Corrigido

- **Cidade/UF não vira rua na expedição e checagem Google confirmada exige evidência** Um endereço que só tinha município e UF, como "Canoinhas/SC", era aceito como se tivesse rua: podia entrar na fila de geocodificação e virar um pino aproximado no centroide da cidade. Agora falta o logradouro, o destino nasce sem endereço e sem pino, e o pedido continua entrando na carga com aviso, como antes.

  A checagem Google Maps marcada como confirmada também passou a exigir a evidência real completa: empresa e endereço consultados, resultado encontrado, coordenadas do Google, URL ou fonte com URL, arquivo com SHA-256 e data/pessoa da checagem. Sem isso a API recusa o registro e a carga não é liberada para sair.

## [5.2.0] — 2026-12-17

### Alterado

- **Carga aceita pedido sem endereço com aviso e sem pino** Na tela de Expedição, pedido sem endereço não bloqueia mais a criação da carga
  nem a inclusão em uma carga existente. O pedido entra normalmente e a parada
  fica sem pino até o cadastro ser corrigido, com o campo que falta devolvido
  como aviso informativo. A exigência de endereço continua valendo para publicar
  a rota, geocodificar o pino e registrar a entrega.

## [5.1.0] — 2026-12-17

### Adicionado

- **Clientes ganha a aba Carteira de Clientes, organizada por cidade e UF** Em Clientes, a nova aba **Carteira de Clientes** reúne os clientes por cidade e UF (por exemplo, Irati/PR e Irati/SC aparecem separados) e mostra, para cada um, o status de contato, a última tentativa e a próxima ação quando houver. Contatos sem cidade ou UF ficam no grupo "Sem cidade/UF".

  Os filtros de Cidade/UF, busca, status e próxima ação ficam no endereço da tela, então recarregar ou compartilhar o link mantém o mesmo recorte. Nesta primeira parte a tela é de consulta: o botão de WhatsApp, o registro de tentativas e as ações em lote chegam na próxima etapa.

- **Registrar tentativa em lote para até 50 clientes da Carteira** Na Carteira de Clientes, agora dá para registrar a mesma tentativa de contato
  (visita, ligação, WhatsApp, e-mail ou outro, com resultado, observação e data)
  para até 50 clientes de uma vez. Contatos anonimizados ou fora da organização
  ficam de fora do lote, e cada tentativa registrada aparece no histórico do
  cliente e na auditoria.

- **Carteira de Clientes grava status, próxima ação e atualização em lote** A Carteira de Clientes agora permite mudar o status rápido (não contatado,
  contatado ou pedir retorno) de até 50 clientes de uma vez e editar a próxima
  ação (data e anotação) no cadastro do cliente. Toda mudança de status fica
  registrada na auditoria com o valor anterior e o novo.

- **Leitura da Carteira de Clientes por cidade/UF e status** A lista de contatos agora aceita os filtros da Carteira de Clientes (status
  rápido, próxima ação e "Sem cidade/UF"), devolve a última tentativa registrada
  e a próxima ação de cada contato, e ganhou um resumo por cidade/UF canônica do
  IBGE com contagem por status. Contatos sem cidade ou sem UF aparecem no grupo
  "Sem cidade/UF" em vez de sumir, e Irati/PR nunca se mistura com Irati/SC.

- **Carteira de Clientes ganha ações de contato, tentativas e próxima ação** Na Carteira de Clientes, cada cliente agora tem o link de WhatsApp (abre a conversa em nova aba, sem mensagem pronta), o registro de tentativa (visita, ligação, WhatsApp, e-mail ou outro, com resultado e observação) e a edição da próxima ação. É possível marcar o status de contato (não contatado, contatado ou pedir retorno) um a um ou em lote de até 50 clientes; toda mudança de status pede confirmação e fica registrada na auditoria.

  Abrir o WhatsApp ou registrar uma tentativa não muda o status sozinho: a tela pergunta se o cliente deve ser marcado como contatado. Contatos anonimizados por LGPD ficam somente leitura e nunca mostram telefone. A ficha do cliente passa a mostrar o mesmo status, a última tentativa e a próxima ação.

- **Base de dados da Carteira de Clientes** Cada contato passa a guardar o status na carteira (não contatado, contatado ou pedir retorno) e a próxima ação agendada. Esta etapa prepara a base de dados; a tela e o uso desses campos chegam nas próximas entregas.

- **Script operacional de checagem Google Maps por carga** Foi adicionado o script `scripts/expedicao/checagem-google-cargas.py`, que
  consulta o Google Maps público pelo nome da empresa e endereço de cada
  destino de uma carga, em modo somente leitura, e grava um relatório com a
  evidência de cada consulta para a equipe operacional. Não altera telas nem
  dados da instalação.

- **Cliente escolhido no pedido e Trocar cliente mostram CNPJ e cidade** Depois de escolher o cliente no "Criar pedido", o campo agora exibe abaixo do
  nome o CNPJ formatado e a Cidade/UF do contato, e a busca de "Trocar cliente"
  na ficha do pedido mostra essas mesmas informações na segunda linha de cada
  sugestão (nome, CNPJ, telefone e Cidade/UF, com o nome acessível completo).

  CPF nunca aparece como CNPJ: só entra CNPJ válido de 14 dígitos (com dígitos
  verificadores conferidos); contatos sem CNPJ ou
  sem cidade continuam com a linha só com o que existe, sem "null" nem separador
  solto. Quando a cidade/UF está só nos metadados do Mercos, ela também aparece.

- **Cargas só saem para rota com checagem Google Maps por destino** Antes de uma carga virar "Em rota", cada destino precisa de uma checagem
  Google Maps registrada: confirmada ou marcada como "sem ficha no Google Maps"
  com justificativa explícita. Divergências e erros também bloqueiam até alguém
  registrar a decisão na checagem. Cargas que já estão em rota continuam
  funcionando normalmente.

  A ficha da carga e o payload da rota agora mostram o status da checagem por
  parada e o resumo do gate (quantos destinos confirmados, sem ficha, pendentes
  ou bloqueados). A API autenticada `/api/v1/shipments/[id]/google-checks` lê,
  registra e atualiza as checagens em lote com controle de versão e auditoria.

### Alterado

- **Cabine do motorista refeita com ação única na dobra, roteiro próprio e fila offline visível** A tela do entregador (lista "Minhas entregas" e cabine `/app/expedicao/[id]/motorista`) foi redesenhada para uso na rua: mapa enquadrado na rota inteira com a próxima parada destacada, cartão de repouso sem rolagem com uma única ação primária de 56 px ("Entregar", "Iniciar rota", "Finalizar rota" ou "Corrigir endereço"), avisos de sem número, Km e entrada marcada à vista, e "Cheguei" virando estado.

  O detalhe da parada agora é uma tela inteira de foco com checklist de pedidos (multi-pedido em N PATCH sequenciais com Idempotency-Key e posição sem bloquear em GPS), o "Não entreguei" vira sheet com os 6 motivos, o "Roteiro" abre uma folha própria com filtros e sem nomes truncados, e a operação de reordenar saiu da lista para o menu "Mais opções". Offline com fila, rastreio pausável, rota atualizada pelo escritório e erros de carga (401/403/404/servidor/offline frio) ganharam estados persistentes com saída, snackbar acima do cartão e tema escuro do mapa.

- **Só administradores alteram produtos, preços e tabelas do catálogo** A edição do catálogo (produtos, preços, fotos, categorias e tabelas de preço)
  agora exige papel `admin` ou superior, além do administrador da plataforma.
  O `manager` deixa de cadastrar, alterar ou remover esses itens; a leitura
  continua aberta e a edição de produto/preço dentro do pedido não mudou.

### Corrigido

- **Carga com pino confirmado no Google não mostra mais “sem número” nem “rua aproximada”** No modo motorista e no roteirizador, uma parada com ponto confirmado no Google
  Maps (`google:poi`) deixava de parecer porta e mostrava alarmes falsos de
  “Endereço sem número”, “(rua aproximada)” e “Tentar de novo” só porque o
  cadastro tinha `S/N`. Em rodovia, o marco de km no logradouro (ex.: `KM 264 DA
  ROD BR 373`) também era tratado como ausência de número.

  Agora o pino confirmado no Google é reconhecido junto com entrada, CNEFE,
  número do OSM e pino manual; o KM no logradouro vira “marco de km” em vez de
  “sem número”. Endereços realmente sem número e sem pino confirmado continuam
  mostrando o aviso de sempre.

  A proteção também vale no servidor: a geocodificação automática e o backfill
  CNEFE não sobrescrevem um ponto confirmado do Google (`google:poi`).

- **Casca acompanha a área visível do celular e admin não rola além do conteúdo** A casca do painel, a barra lateral, o corpo da página e os layouts de tela
  inteira ainda usavam `100vh`, que no celular é a altura com a barra do
  navegador escondida: a página ficava mais alta que a área visível e ainda
  dava para rolar para baixo mesmo com o conteúdo cabendo. Agora usam a altura
  dinâmica do visível (`dvh`), como a caixa de entrada e a cabine do motorista
  já faziam.

  A tela de administração também ganhou a mesma âncora de rolagem do painel,
  para que textos e elementos posicionados dentro do conteúdo não estiquem o
  documento.

- **Filtro de cidade em Clientes permanece ao voltar do cliente** Ao filtrar Clientes por cidade, abrir um cliente e clicar em Voltar, o filtro
  selecionado e a lista filtrada se perdiam. Agora a cidade escolhida fica
  guardada no endereço da lista, então continua ao voltar do detalhe, ao voltar
  pelo navegador e ao recarregar a página.

  O filtro só sai quando é removido no chip ou no seletor, ou quando se sai de
  Clientes e entra de novo pelo menu. A tela de detalhe do cliente ganhou o
  botão Voltar que devolve à lista com o mesmo filtro.

- **Endereço sem porta exata no mapa passa a ter pino aproximado e honesto** Quando a rua ou o número não são encontrados pelo provedor, a parada deixa de ficar sem pino: usa bairro, cidade, o centroide oficial do município (IBGE) ou o CEP, marcados como aproximado e editáveis no mapa. O CNEFE agora lê o endereço de carga separado por vírgulas e o pino do destino só é copiado para o cadastro do contato quando o endereço é o mesmo.

- **Imprimir o dia leva só pedidos, sem orçamentos** A ação "Imprimir o dia" em Pedidos incluía os orçamentos do dia (status
  `rascunho` e `em_analise`) no lote. Agora ela leva apenas pedidos: todos os
  outros status continuam entrando, e a contagem do aviso de limite de 50 é
  feita sobre os pedidos que realmente vão para o papel.

  Se o dia tiver apenas orçamentos, a tela não navega e avisa com clareza que não
  há pedido para imprimir. "Imprimir pedidos" por seleção ou lista não mudou.

- **Mapa do modo motorista no celular não cobre mais os textos ao rolar** No modo motorista do painel, o mapa ficava preso no topo da tela também no
  celular e cobria os cartões conforme a página rolava: título da rota, resumo de
  entregas e endereço da parada sumiam atrás dele.

  Agora, abaixo de `lg`, o mapa fica no fluxo normal e rola junto com a página,
  como os cartões. No desktop o mapa continua fixo no topo como antes, e o modo
  imersivo do entregador (mapa de tela cheia) não mudou.

- **Tela de parada do motorista fica acima da casca no modo gestor** No modo gestor (não imersivo), a tela de parada do motorista ficava presa ao
  empilhamento do painel e atrás da barra lateral: o botão "É aqui" não
  recebia o toque. Ela agora é desenhada diretamente sobre a página, acima da
  casca, mantendo as folhas (como a de "Não entreguei") por cima; o modo
  imersivo do entregador e o celular não mudaram.

  O teste de ponta a ponta da entrada do endereço passou a separar a carga e
  registrar as checagens do Google antes de abrir a cabine, acompanhando o
  fluxo real.

- **Pedido criado pela IA não recebe mais nome mascarado do cadastro** Quando o cadastro do cliente estava com o nome mascarado (`****`), o pedido
  podia nascer com essa máscara no nome do cliente e levá-la para a tela e para
  o PDF. Agora a máscara não é aceita como nome do cliente: na criação do pedido
  a IA e a tela recusam o nome inválido em vez de gravar `****`, e o cadastro
  pula a máscara para usar o próximo nome disponível (ou "Sem nome" se não
  houver nenhum).

  Corrigir o nome do contato também passou a atualizar o nome dos pedidos ainda
  abertos, sem nota viva, que estavam vinculados a ele. Pedidos já faturados,
  expedidos, entregues ou cancelados, e qualquer pedido com nota, continuam
  intactos: o documento fiscal já emitido não é reescrito.

- **Ficha do cliente não rola mais o documento para além do menu** Na ficha do cliente, o texto acessível da paginação do histórico (`sr-only`,
  posicionado em `absolute`) ficava fora da âncora de rolagem do conteúdo e
  esticava a página. Em 1440x900 e 390x844 a janela rolava além da casca, levando
  a barra superior e o menu junto e deixando uma faixa vazia embaixo.

  Agora o `main` da casca é a âncora dos elementos `absolute` do conteúdo: o
  documento não passa da altura da janela, o menu permanece visível no topo e no
  fim da rolagem, e o conteúdo continua rolando até o fim dentro do `main`.

## [5.0.0] — 2026-12-15

### ⚠️ Requer atenção

- **Endereço do cliente não lê a ficha errada e o Mercos fica pausado** O Mercos só volta a rodar com `MERCOS_PAUSADO=false` no `.env`. Enquanto
  pausado, o volume `mercos-state` e os dados existentes ficam intactos; não há
  login, sincronização nem chamada ao Mercos.

### Corrigido

- **Busca de produto no criar pedido acha por palavra-chave** O seletor de produto do "Criar pedido" procurava a frase inteira como trecho
  do nome, do código ou da marca: "saco lixo 100" não achava os sacos de 100
  litros porque nenhum nome contém essa frase inteira, e o corte em 12 por ordem
  alfabética escondia os 100L mesmo quando a pessoa digitava só "saco".

  Agora a busca usa a mesma régua por palavras do agente (sem acento, tolerante
  a erro de digitação, número exato com sufixo de unidade como 100L e 100un) e
  ordena o resultado: código exato ou código de barras (EAN) primeiro, depois
  quem casou pelo nome, depois por marca. O limite pedido pela tela é aplicado
  depois da ordenação, então o produto certo não é cortado antes de aparecer.

- **Endereço do cliente não lê a ficha errada e o Mercos fica pausado** O enriquecimento de endereço do Mercos abria sempre a mesma ficha de cliente
  (a da própria BILL, em Fraiburgo) para qualquer documento. Com isso contatos da
  Knorek em Irati/PR recebiam logradouro/CEP de Fraiburgo e UF SC. Agora o
  enriquecimento só abre a ficha cujo documento bate com o cliente do pedido,
  grava o cache com o documento que validou a leitura (cache antigo/cruzado é
  descartado) e nunca usa a UF da ficha: a UF continua vindo de "cidade, estado"
  do próprio pedido. O cadastro preenchido pelo operador não é sobrescrito.

  Por decisão do dono (15/12/2026), o coletor e o importador do Mercos nascem
  pausados. Com a pausa ativa, o worker não reivindica runs, os crons não
  enfileiram, o botão manual responde que o Mercos está pausado, e o health
  mostra `pausado_por_decisao_do_dono` com status `ok` (sem degradar nem
  bloquear release). Nenhum dado ou volume é apagado.

## [4.11.0] — 2026-12-15

### Adicionado

- **Cliente no Criar pedido mostra CNPJ e cidade e busca por CNPJ** Na busca de cliente do "Criar pedido", cada sugestão agora mostra o CNPJ
  formatado junto ao telefone e à Cidade/UF, e o vendedor pode procurar o cliente
  digitando o CNPJ formatado ou só os dígitos — o contato criado na hora no
  diálogo de novo cliente também já entra com o CNPJ.

  Contatos sem CNPJ continuam com a segunda linha só com o que existe, sem
  "null" nem separador solto. CPF nunca aparece nessa lista; quando o CNPJ veio
  do cadastro do Mercos e está só nos metadados, ele é lido de lá e formatado do
  mesmo jeito.

- **Tela para corrigir a UF dos clientes com ensaio, lote e reversão** Até agora a correção de UF só existia no servidor. O gestor ganhou a tela
  **Clientes → Corrigir UF**, que gera um ensaio a seco da base inteira e mostra
  o que é corrigível, o que precisa de revisão e o que está barrado por NF-e.

  O ensaio devolve um código do plano. A aplicação em lote só acontece depois de
  o gestor revisar o resumo e confirmar o envio; cada lote fica no histórico e
  pode ser revertido por contato ou inteiro. Homônimos como Irati/PR e Irati/SC
  não são escolhidos no chute: o gestor confirma a UF atual do cliente ou deixa
  para revisão, e a confirmação também pode ser revogada. Correções antigas do
  cron aparecem na mesma tela e podem ser desfeitas quando o contato não tem nota
  fiscal viva ou emitida.

  A correção muda apenas a UF do contato. Cidade, CEP e endereço não são tocados.

### Corrigido

- **Busca de contatos encontra CNPJ com ou sem pontuação** A busca da lista de contatos procurava o termo só em nome, fantasia, e-mail e
  telefone. Quem digitava um CNPJ, com ou sem máscara, não encontrava o contato.

  Agora o CNPJ de 8 a 14 dígitos (exceto 11 dígitos, que continuam sendo CPF ou
  telefone) também é procurado na coluna de CNPJ e, quando completo, no documento
  guardado pela importação do Mercos. A busca por CPF e telefone não mudou.

- **Correção de UF do contato passa a ter ensaio, prova e reversão** A correção automática de UF rodava todo dia às 6:45 sem ensaio, olhava só os
  500 primeiros contatos, não respeitava nota fiscal emitida e não deixava
  trilha reversível. Homônimos como Irati/SC e Irati/PR nunca apareciam para
  revisão, e um contato com NF-e podia ter a UF reescrita.

  Agora o gerente abre o ensaio a seco, que varre a base inteira sem escrever,
  mostra corrigíveis, homônimos para revisar, barrados por NF-e e o que ficou
  fora, e devolve um código do plano. A correção só roda com esse código e
  grava um lote reversível: cada contato guarda de/para, a regra e a prova (IBGE
  ou ViaCEP), e a escrita repete no banco a barreira de NF-e. Homônimo pode ser
  confirmado como está pelo operador, saindo da fila de revisão, e a confirmação
  também pode ser desfeita. Correções antigas feitas pelo cron aparecem no
  histórico e podem ser revertidas a partir da auditoria, exceto contatos com
  nota. O cron antigo deixou de escrever.

- **Correção de UF do contato ganha uma régua pura e testada** A decisão de corrigir a UF do contato saiu de uma função que misturava leitura
  do banco e regra e virou um planejador puro, com 38 testes: nome único do IBGE,
  CEP para desempatar homônimo (Irati/PR × Irati/SC), UF vazia pelo nome, contato
  anonimizado/mesclado fora e NF-e viva/emitida barrada.

  Não muda o comportamento de quem usa ainda: a rota, a migration e a troca do
  cron que escreve às 6:45 entram no PR seguinte, no mesmo push. O que muda agora
  é a garantia de que o ensaio a seco e a escrita vão usar a mesma régua.

- **Coletor do Mercos nomeia a conta bloqueada por pagamento e falha rápido** Quando a conta do Mercos está bloqueada temporariamente por pagamento não
  identificado, o painel de pedidos redireciona para a página de plano e o
  coletor ficava esperando o seletor de pedidos por até 60 segundos, terminando
  como erro genérico de leitura.

  Agora o coletor detecta o redirecionamento para `/meu_plano/` ou o aviso de
  bloqueio e falha na hora com o motivo `mercos_conta_bloqueada`. A run e o health
  mostram que a conta está bloqueada no Mercos, em vez de só `erro_ao_consultar`.
  O dono precisa regularizar o pagamento para a importação voltar.

- **PDF do pedido imprime a soma das quantidades dos itens em "Qtde. volumes"** O PDF do pedido saía sempre com "Qtde. volumes: 0 Vol", mesmo em pedidos com
  itens. Agora o campo mostra a soma das quantidades dos itens do pedido (por
  exemplo, 11 itens de quantidade 1 imprimem "11 Vol"), a mesma convenção do
  fechamento de carga e da tela de Expedição. Pedido sem itens continua
  imprimindo "0 Vol".

## [4.10.1] — 2026-12-14

### Corrigido

- **Coletor do Mercos não chama mais falha de leitura de "0 pedidos"** Quando o painel de pedidos do Mercos não renderizava em 30 segundos, o coletor
  engolia o timeout e concluía "lista fechada: 0 pedidos", terminando a
  importação em sucesso com zero pedidos novos. Os pedidos das últimas horas
  ficavam fora sem ninguém saber.

  Agora o coletor repete uma vez com timeout maior e, se o painel continuar sem
  renderizar, a importação termina em erro com o motivo "painel de pedidos não
  renderizou" e o health mostra a importação parada. Se o painel renderizar mas
  o parser não ler nenhum cartão, também é erro ("layout do painel mudou"), já
  que o Mercos não devolve lista vazia depois da primeira importação — só a
  primeira coleta de uma conta sem pedidos pode terminar em zero com sucesso.

## [4.10.0] — 2026-12-14

### Alterado

- **Pedidos por cidade agrupados pelo código do IBGE** A tela Indicadores > Pedidos por cidade passou a agrupar pelo código do
  município no IBGE, e não por nome digitado + UF. Cidade cadastrada com a UF
  errada deixa de virar linha duplicada quando o nome só existe em um estado
  (Imbituva, Mallet, Rebouças, Rio Azul, São Mateus do Sul e Prudentópolis, todas
  do PR): as linhas se fundem na UF correta e a linha mostra quantos contatos
  precisam de correção, com link direto para só eles.

  Homônimos reais continuam em duas linhas, como devem: Irati existe no PR e em
  SC, Palmeira também. Nesses casos não há erro de cadastro e a tela não sugere
  correção. Nome que não resolve em nenhum município (grafia como "majorvieira")
  aparece como "revisar", sem chute de UF.

## [4.9.0] — 2026-12-14

### Adicionado

- **Nota do Simples com o IBS/CBS real a partir de 2027** O emissor passou a saber escrever o grupo do IBS/CBS da reforma para quem é do
  Simples: o `gTribSN`, com o `cAtivSN` do item e a alíquota efetiva do mês, e o
  `gIBSCBS` para quem optou pelo regime regular. A classificação vem por item
  (000001 na venda comum, 200035 nos produtos de higiene e limpeza), então uma
  mesma nota pode misturar as duas.

  A alíquota do Simples não é um número digitado uma vez: é a efetiva do DAS
  (RBT12, anexo e faixa) vezes a partilha do ano, guardada por mês com a memória
  de cálculo. Sem a linha daquele mês, a nota de 2027 continua saindo sem o grupo
  e com aviso, em vez de repetir a alíquota do mês anterior.

  O bloco de teste de 2026 (cClassTrib 000001 com 0,10%/0,90%) não atravessa a
  virada: ligá-lo numa competência de 2027 é recusado, e a nota omite o grupo com
  aviso. Nada muda para quem ainda não configurou o RTC.

  O código de atividade do Simples (`cAtivSN`) passou a ser conferido também no
  emissor, não só na tela: 05–09 são de serviço e a nota de mercadoria os recusa
  com a mesma frase do app, no lugar de falhar depois, no leiaute.

### Alterado

- **Pedidos por cidade abre ordenado por número de pedidos, não por faturamento** A tabela de Pedidos por cidade do painel de Indicadores abria ordenada por
  Faturado. Como a maioria das cidades do mês ainda não tem nota, a lista
  começava com zeros e escondia justamente quem move o mês.

  Agora ela abre por **Pedidos**, do maior para o menor, e duas cidades com o
  mesmo número de pedidos são desempatadas pelo **valor dos pedidos**. As colunas
  Faturado, Recebido, Participação e Clientes continuam clicáveis, com a seta e o
  anúncio de ordenação certos para quem usa leitor de tela.

  Nenhum número muda: é a mesma conta, só na ordem que serve para decidir.

### Corrigido

- **Alarme de importação parada do Mercos depende de um parser testado** O resumo que o coletor imprime (topo da lista e "a importar") passou a ser
  lido por uma função pura e testada, em vez de dois `match` soltos no worker.

  Não muda o comportamento de quem usa: se as duas frases vierem, o resultado é o
  mesmo de antes. O que muda é a garantia. Se a frase do coletor mudar, o parser
  deixa de casar, o resumo vira `null`, o corte cai no piso e o aviso de
  importação parada fica mudo — foi o defeito de 05/12. Agora o teste cobre a
  frase presente, a ausente e a repetida, e a mutação da frase reprova.

  A função também guarda a prioridade que o #1247 introduziu: `topo da lista: N`
  (máximo de toda a lista) vence o `maior numero N` da página que acionou o corte,
  que é sempre menor ou igual ao corte. Uma run antiga, sem a linha do topo,
  continua usando o `maior numero`.

## [4.8.1] — 2026-12-14

### Adicionado

- **A prova de deploy fica somente leitura, e o teste que escreve não aceita produção** O smoke pós-deploy passou a conferir também a raiz do domínio: ela precisa
  responder com um salto para `/app`, porque um proxy mal configurado responde
  200 ou 404 na raiz mesmo com o aplicativo certo atrás dele.

  O teste de ponta a ponta que escreve no alvo deixou de poder apontar para
  produção: o host da instalação de produção é recusado antes de qualquer
  requisição, a pessoa precisa declarar que o alvo pode ser destruído, e as
  actions usadas no workflow estão presas por SHA, porque qualquer action de
  terceiro roda com as credenciais do alvo carregadas.

  Nada muda para quem usa o sistema.

### Alterado

- **A configuração do IBS/CBS passa a ter onde ser guardada** O banco passou a guardar a configuração da reforma tributária: o modo do
  Simples (IBS/CBS no DAS ou regime regular), o código de atividade, o CST e o
  cClassTrib por organização e por produto, e a alíquota efetiva do mês.

  A alíquota do Simples não é um número fixo: é a efetiva do DAS vezes a partilha
  do ano, guardada por competência com a memória de cálculo. Sem a linha do mês,
  a nota continua saindo sem o grupo do IBS/CBS, como hoje.

  Nada muda na tela ou na emissão enquanto a configuração não for preenchida.

### Corrigido

- **Nota emitida à noite de 31/12 fica na competência certa** A competência da nota passou a ser o dia civil do fuso da UF do emitente — o
  mesmo fuso que o emissor usa no `dhEmi` —, e não o dia UTC do servidor. Antes,
  uma nota emitida a partir das 21h de 31/12/2026 já era tratada como 2027 e caía
  um dia antes na regra do IBS/CBS; o mesmo valia para a virada de qualquer mês no
  fim do dia. Uma filial no Amazonas (UTC−4) e uma matriz em São Paulo (UTC−3)
  classificam a mesma hora de forma diferente, e quem manda é o estabelecimento
  que emite.

  O app agora manda a competência explícita no pedido ao emissor fiscal. O fuso
  da organização (`organizations.timezone`) só entra quando a UF do emitente falta
  ou não está no mapa; o emissor só lê o próprio relógio quando recebe um pedido
  antigo, sem essa informação, e aí também usa a UF. O contêiner fiscal passou a
  rodar em America/Sao_Paulo, que é o padrão quando nem a UF nem a data vêm no
  pedido.

  Não há nada a configurar: quem já tem a organização com fuso definido continua
  com o mesmo fuso como reserva, e instalação sem UF e sem fuso usa São Paulo.

- **O painel de saúde deixa de acusar importação do Mercos parada sem estar** O check de importação do Mercos no `/api/v1/health` passou a comparar o topo
  real da lista do Mercos com o maior número já conhecido no banco. Antes, ele
  tratava o "a importar" do coletor — que conta também pedidos já conhecidos que
  a janela reabre — como se fossem pedidos acima do corte. Resultado: uma
  instalação saudável aparecia `degraded`, com a mensagem "12 pedido(s) acima do
  corte" mesmo quando o topo da lista estava abaixo do maior pedido conhecido e
  nenhuma importação estava parada.

  Não muda o que o sistema faz com pedidos: só o sinal de saúde. Quem monitora
  volta a ver `healthy` quando não há importação parada de verdade.

## [4.8.0] — 2026-12-14

### Adicionado

- **Cancelar, reenviar ou corrigir nota confere a situação no fisco antes** Antes de cancelar, de devolver uma nota à fila ou de enviar carta de correção, o
  sistema agora pergunta à SEFAZ em que situação a nota está e compara com o que
  o app tem guardado. Se as duas coisas não batem, a ação é recusada com o motivo
  no nome do fisco — por exemplo, "a nota consta cancelada no provedor" ou "a nota
  consta autorizada no provedor" — em vez de transmitir em cima de um estado
  velho.

  Por que isso importa na prática: uma autorização que chegou depois da última
  sincronização deixava a nota aparecer como "com erro" e o botão de tentar de novo
  mandava uma SEGUNDA nota para o mesmo número. O cancelamento de uma nota que o
  fisco já havia cancelado batia na SEFAZ e voltava como rejeição. Nada disso
  acontece mais nas notas que já têm chave de acesso e emissor fiscal configurado:
  é essa a condição para o sistema reler a nota antes de agir.

  Três situações terminam em recusa, sem transmitir nada, com a explicação na
  tela:

  - a nota consta cancelada ou denegada no provedor e você pediu para reenviá-la;
  - o app tem a nota como autorizada e o provedor não a reconhece: aí o pedido é
    conferir o ambiente fiscal da instalação (produção ou homologação), porque o
    app ainda não guarda essa informação por nota;
  - a carta de correção é pedida para nota cancelada ou que o provedor não
    reconhece.

  Nota que já consta cancelada no provedor tem o status local alinhado sem
  transmitir de novo. Quem não tem emissor fiscal configurado continua registrando
  a carta de correção localmente, como antes.

- **A paginação do histórico do cliente diz em que página você está** O rodapé do histórico de compras, na Visão geral do cliente, ganhou os números
  das páginas além de Anterior e Próxima, e cada número leva direto àquela
  página. A página aberta é marcada como atual,
  então quem usa leitor de tela ouve "Página 2" e sabe onde está, em vez de
  encontrar dois botões iguais. Nada muda no que já estava salvo.

## [4.7.2] — 2026-12-12

### Adicionado

- **O deploy ganha uma prova barata de que a versão nova responde** Depois de cada atualização, um workflow manual confere em segundos, sem usar
  segredo nenhum e sem escrever nada no alvo, que a instalação responde: a
  versão do health é a que se espera, todos os checks estão ok, `/app` manda
  para o login e a tela de login renderiza.

  O que ele não mede fica escrito no relatório: o sidecar fiscal não é
  publicado no domínio, e a jornada de usuário continua sendo do teste
  pós-deploy com os secrets do alvo. Nada muda para quem usa o sistema.

## [4.7.1] — 2026-12-12

### Alterado

- **Pedidos com seleção do dia, alvo maior e atalhos de período marcados** Na visão de cartões de Pedidos, cada dia ganhou a caixa "selecionar todos": um
  clique marca os pedidos daquele dia e, se parte deles já estiver marcada, a
  caixa aparece no estado misto. A barra de ações em massa anuncia quantos estão
  selecionados para leitores de tela.

  As caixas de seleção passaram a ter área de toque de 24 pixels, e a linha
  selecionada ganha fundo próprio. Ao navegar pelo teclado, o contorno de foco
  passa a envolver a linha inteira, não só o número do pedido.

  Em "Período", os atalhos Hoje, Ontem e Últimos 7 dias viraram botões agrupados,
  e o intervalo que está na tela fica marcado. As datas continuam nos campos
  nativos de data.

### Corrigido

- **Retransmitir carta de correção sem emissor não empilha eventos** Antes, cada clique em "Retransmitir" com a configuração fiscal ausente gravava
  um evento novo na trilha da nota, mesmo sem nada ter ido à SEFAZ. Agora a
  retransmissão recusa na hora, sem gravar evento e sem guardar a chave de
  idempotência; a criação da carta continua registrando por que ela ficou local.

- **e2e do RBAC espera a janela de MFA em vez de estourar** O login de admin da matriz de papéis tinha um TOTP próprio que não conhecia o
  teto de verificações por usuário. Quando a suíte já tinha gastado as 10
  verificações da janela de 5 minutos, a tela desabilitava os dígitos e o teste
  queimava 30 segundos tentando clicar neles, em vez de esperar.

  Agora esse spec usa o login de admin canônico da suíte, que reconhece o aviso
  "Muitas tentativas", espera a janela liberar e estende o timeout do teste. A
  espera deixa uma linha no log (`mfa_locked em admin — aguardando Ns na janela
  ...`), para o próximo vermelho mostrar o mecanismo em vez de "failed after 2
  attempts".

  O teto do passo de e2e no CI sobe de 50 para 70 minutos, e o do job de 60 para
  80. A suíte verde medida é de 38m26s a 38m54s; até 3 esperas de janela de MFA
  (346s de suíte parada cada) levam o pior caso a cerca de 56 minutos de suíte e
  63 minutos de job. Nenhum comportamento de produto mudou.

## [4.7.0] — 2026-12-11

### Adicionado

- **A leitura da situação da nota na SEFAZ fica pronta para as ações fiscais** A leitura da situação da nota na SEFAZ entra como pré-requisito: o sistema passa
  a poder reler situação, motivo e protocolo antes de escrever, e as ações de
  correção, cancelamento e carta de correção passam a usá-la no PR seguinte. Se a
  nota mudou desde que a ação foi proposta, a execução aborta em vez de agir sobre
  um estado velho.

  A leitura nova (`/consultar` do serviço fiscal) devolve só situação, motivo e
  protocolo, nunca o XML completo da nota. O serviço passou a aceitar certificado
  apenas sob `/certs/` e a não devolver detalhe técnico da falha (corpo SOAP,
  caminho de arquivo). Retry, quando houver, é só de transporte/timeout/5xx: uma
  resposta da SEFAZ não se repete, e `656` espera 60 minutos.

- **A proposta fiscal ganha tabela e o código de confirmação é interceptado** O agente fiscal passa a ter onde registrar uma proposta (nota, ação, estado anterior e prazo) sem gravar o código de confirmação em claro: a tabela guarda só o HMAC com salt. O ingest do WhatsApp reconhece o pedido explícito (`confirmo 123456`, `cancela 123456`) antes de gravar a mensagem, consome a proposta de forma atômica e redige o corpo, o preview e o corpo cru de `webhook_events_log`. Só o self-chat do número da sessão pode consumir: mensagem enviada para cliente e inbound de terceiro são recusa (uma linha por proposta), nunca confirmação. Enquanto o vínculo telefone→usuário não existir, nada confirma pelo WhatsApp; a escrita fiscal fecha no app com MFA. Nada muda para quem usa o produto hoje: a escrita fiscal em si entra depois do spike.

- **Tela para vincular o telefone do WhatsApp à sua conta** Em Configurações → Segurança, a pessoa passa a ver o telefone ligado à conta e
  a fazer a aprovação do vínculo sem sair do sistema.

  A tela mostra quatro situações: sem vínculo (com o botão para gerar o código),
  código gerado com a validade em contagem regressiva, pedido pendente com o
  número em formato legível para conferência e o botão de aprovar ou recusar, e
  vínculo ativo com a opção de revogar. Na lista o número aparece mascarado; ele
  só é exibido inteiro na confirmação de aprovação. O código não vai para a barra
  de endereço nem para log.

  Aprovar, recusar, revogar ou gerar o código pede prova de identidade na hora,
  com o código do aplicativo autenticador. Quem ainda não tem a verificação em
  duas etapas vê o caminho para ativá-la antes de vincular; não existe atalho por
  senha.

## [4.6.2] — 2026-12-11

### Corrigido

- **A leitura de notas voltou a responder no WhatsApp** A leitura de notas pela conversa devolvia "a consulta está retornando erro
  interno do sistema". O agrupamento de pedidos numa nota só (0294) criou um
  segundo caminho entre a nota e o pedido, e a consulta passou a ser ambígua para
  o banco: ele recusava em vez de escolher. A consulta agora aponta o pedido
  principal, que era o que ela sempre quis.

  Nada muda no formato da resposta: número, série, cliente, valor e data
  continuam iguais. A diferença é que voltam.

## [4.6.1] — 2026-12-11

### Corrigido

- **O histórico fiscal não se reescreve mais** A trilha de eventos de nota fiscal passou a ser somente de acréscimo: cada
  transição é uma linha nova. Antes, o retorno da carta de correção atualizava a
  própria linha e apagava o fato de a carta ter existido localmente.

  Nada muda no que a tela mostra, exceto o que faltava: a lista continua com uma
  linha por carta e agora exibe o motivo quando a SEFAZ recusa, em vez de esconder
  o erro atrás do texto original. Duas retransmissões simultâneas da mesma nota
  são serializadas: a segunda recebe "em andamento" em vez de virar 573.

## [4.6.0] — 2026-12-11

### Adicionado

- **Ligar o relatório das 18:00 em Configurações** O relatório diário do #1199 chegou com motor e cron, mas sem porta para ligar:
  o cron só envia para organizações com `settings.relatorio_diario.ativo`, e
  nenhuma tinha a chave. Agora o admin da organização configura em
  `GET`/`PATCH /api/v1/settings/relatorio-diario`: liga ou desliga, informa o
  telefone de quem recebe (aceito como se digita e gravado em E.164) e o nome.

  O PATCH é parcial: a tela manda só o que mudou. Desligar ou renomear preserva o
  telefone salvo, sem exigir redigitar o número; ligar sem telefone nem salvo nem
  enviado responde 409 com mensagem própria, e corpo vazio é 400 sem tocar no
  banco. O jsonb é atualizado por merge: branding, roteamento, fiscal e as demais
  chaves de `settings` continuam intactas. A leitura falhar é erro 500 sem gravar,
  em vez de sobrescrever o objeto com só esta chave.

  O telefone nunca volta inteiro para a tela (só os quatro últimos dígitos) nem
  entra na trilha de auditoria. Desligar mantém telefone e nome salvos para
  religar sem redigitar, e não apaga o histórico de `daily_report_sends`: o que já
  saiu continua registrado.

- **A tela para ligar o relatório diário das 18:00** Em Configurações, a página Relatório diário passa a existir para quem
  administra a empresa. O cartão mostra se o envio está ligado ou desligado,
  quem recebe e o horário fixo das 18:00, no fuso da organização.

  Ligar ou desligar é um interruptor; o número aparece mascarado e o campo de
  edição nasce vazio, porque o telefone completo não volta para a tela. Deixar o
  telefone em branco mantém o que já está salvo. Nome vazio, nome com mais de 80
  caracteres e telefone fora do formato aceito são recusados no próprio campo.
  Carregando, falha de leitura com tentar de novo e confirmação de sucesso também
  fazem parte do cartão.

## [4.5.0] — 2026-12-10

### Adicionado

- **Aprovação, recusa e revogação do telefone vinculado** A tela do vínculo passa a ter a metade que faltava: listar os próprios
  vínculos, aprovar o número que chegou pelo WhatsApp, recusar um pedido e
  revogar um número ativo. Aprovar, recusar e revogar exigem papel de
  administrador e prova de segundo fator feita agora, lida da sessão; o corpo
  carrega só o id. O vínculo de outra pessoa responde o mesmo "não encontrado"
  de um id inexistente, e cada mutação fica na auditoria com o telefone
  mascarado. Sem aprovação, nada autoriza escrita pelo WhatsApp.

- **Vínculo verificado entre o telefone do dono e o usuário** O sistema passa a conseguir vincular o telefone de uma pessoa ao usuário dela
  de forma verificada: o app gera um código curto com prova de identidade no
  turno, a pessoa envia o código pelo WhatsApp e o vínculo nasce em estado
  **pendente de aprovação** no app. Nada é autorizado antes da aprovação: o
  vínculo não é fator de login, não reseta senha e não substitui a verificação
  em duas etapas.

  A mensagem é `vincular AB12 123456`: um discriminador público identifica a
  proposta e o código de 6 dígitos prova a posse. Ela é interceptada antes de
  virar contato ou conversa — inclusive em chat `@lid` e no self-chat `fromMe` —,
  e o código não fica no histórico, no preview, no log nem na auditoria. O código
  aparece uma única vez no app; gerar outro invalida o anterior e o GET nunca o
  devolve. Um número já vinculado a outra pessoa é recusado com a mesma mensagem
  de qualquer outra recusa.

### Alterado

- **A carga inteira é separada de uma vez na Expedição** Na ficha da carga em montagem, o cartão "A separar" ganhou o botão
  **Separar todos**. Um clique marca de uma vez todos os pedidos que ainda estão sem
  separar, mostra quantos foram separados e atualiza os contadores e badges. O
  botão some quando não há mais nada pendente e não existe "desmarcar todos": o
  ajuste fino continua no checkbox de cada pedido.

- **A Visão geral do cliente cabe no celular sem rolar a tabela** O histórico de compras do cliente, na Visão geral, deixa de ser uma tabela
  larga no celular: cada compra vira duas linhas, com data, pedido, status, itens
  e total visíveis de uma vez, e a paginação passa a mostrar também o intervalo
  ("1–5 de 12"). No computador a tabela continua igual.

  A Visão geral também ganha a definição de "produtos recorrentes" no bloco
  "Como calculamos", o atalho para a aba Pedidos quando não há compra válida e um
  esqueleto de carregamento com a forma do dossiê, em vez da lista genérica de
  contatos.

### Corrigido

- **Cenário do teto deriva o seed do catálogo** O e2e do painel de capacidades prendia o cenário em "seed de 8 + Atender de
  24". Quando o pacote ganhou as tools fiscais e chegou a 27, a união foi para 35
  e a tela recusou por 4 vagas — a recusa estava certa, o número do teste não.

  O seed agora é derivado: `teto + 1 - tamanho do pacote`, escolhendo capacidades
  do catálogo que ficam FORA do pacote. Se o pacote cresce, o seed encolhe; se o
  pacote sozinho já estoura o teto, ou não há nomes suficientes fora dele, o gate
  unitário reprova com mensagem explícita — problema de produto, não para afrouxar
  o teste.

  O e2e compara o número do aviso com a margem calculada (1 vaga), mantém o
  pacote não-meio-ligado e o fluxo de liberar a vaga. Nenhum comportamento de
  produto mudou.

## [4.4.0] — 2026-12-10

### Adicionado

- **Agente passa a consultar as notas fiscais emitidas** O agente ganha uma leitura fiscal em três modos: sem parâmetro devolve a última
  nota emitida; com o id da nota abre os itens e os eventos da SEFAZ; com período
  lista as notas com filtro de status e o total do intervalo. Impostos vêm do XML
  (ICMS+IPI+PIS+COFINS) e a data de emissão, do fuso da organização. Sem nota ou
  sem XML, a resposta diz o motivo em vez de estimar; nada emite ou cancela.

  Uma capacidade só, de propósito: três leituras quase iguais custavam três vagas
  no teto de capacidades por agente e tornavam impossível ligar "Atender" e "Não
  perder o cliente" juntos.

### Alterado

- **O relatório do dia deixa de vir no pacote Atender** "Ver o relatório do dia" continua na tela e continua vindo com "Vender e mover
  o funil", mas deixa de vir junto de "Atender e responder". O relatório é o
  resumo do dia para o dono, não a resposta ao cliente, e a vaga que ele ocupava
  em Atender é o que mantém a passagem para um humano ("Atender" + "Passar para
  um humano") dentro do limite de capacidades.

  Quem já tem um agente configurado não perde a capacidade: a lista de
  capacidades do agente é guardada por versão e não muda sozinha. A diferença
  aparece em configuração nova.

## [4.3.0] — 2026-12-10

### Adicionado

- **MCP ganha pedidos paginados e resumo de estoque** O MCP do Nexus ganha duas leituras para o agente de vendas: pedidos da loja
  paginados por período e cursor, e resumo do estoque controlado sem custo, com
  SKUs controlados, unidades, zerados e itens abaixo do limiar. As duas filtram
  pela organização do token e nunca aceitam organização no input.

- **Agente de WhatsApp monta o relatório do dia** O MCP ganhou a tool de leitura **crm_daily_report**, que devolve o dia da
  operação num resumo só: pedidos criados, notas emitidas com os impostos do XML,
  clientes novos, conversas atendidas, vendas por cidade e por forma de pagamento,
  o total do mês até agora e as campanhas ativas com abordagens e respostas.

  As vendas saem da mesma fonte da tela de Pedidos e do resumo de vendas
  (`commercial_orders`), com rascunho e cancelado fora. O retorno diz a fonte e a
  janela de cada bloco, e o dia é o comercial, no fuso da organização. Quando o
  XML da nota não existe, o total de impostos vem nulo com o motivo — nunca zero
  inventado. A organização vem do token, nunca do pedido do modelo.

- **Relatório do dia às 18:00 no WhatsApp do dono** A instalação pode entregar o relatório do dia no WhatsApp de uma pessoa de
  confiança, a partir das 18:00 no fuso da organização. O texto é o mesmo da tool
  `crm_daily_report`: vendas por cidade e forma de pagamento, pedidos criados,
  notas emitidas com impostos, clientes novos, conversas atendidas, o mês até
  agora e as campanhas.

  É opt-in por organização (`settings.relatorio_diario` com `ativo`, `telefone` e
  `nome`); sem essa chave, nada muda e nenhuma mensagem sai. O envio é uma vez por
  dia (`daily_report_sends`), e um canal que não entrega texto livre fora da janela
  de 24h fica registrado como não enviado, com o motivo — nunca como enviado.

### Corrigido

- **Cenário do teto de capacidades acompanha o teto de 31** O e2e do painel de capacidades prendia "faltam 1 vaga" em literal. Com o teto
  em 31 e o pacote Atender em 24, o cenário passou a estourar por 2 e a suíte
  critical ficou vermelha só no push da main.

  O cenário agora vem de uma fonte única: seed de 8 + Atender (22 automáticas +
  2 críticas) = 32 contra 31, recusa por 1 vaga; desligar uma do seed deixa 31.
  O e2e captura o número do aviso e exige pelo menos 1; a margem exata fica no
  gate unitário, que roda no verify e reprova quando o teto ou o pacote mudarem.

- **Teto de ferramentas sobe para 31 depois de duas entregas no pacote padrão** O #1196 somou pedidos e estoque ao pacote `vender` e o #1198 somou o relatório
  diário; juntos, `evoluir` passou a exigir 31 vagas contra o teto de 30 e a main
  ficou vermelha no teste de reserva de vaga. Cada PR passava sozinho. O teto sobe
  para 31 para o agente do onboarding continuar ganhando alguma jornada nova. A
  alternativa, tirar o relatório do pacote padrão, foi recusada por ser regressão
  de produto.

## [4.2.0] — 2026-12-10

### Adicionado

- **Agente de WhatsApp pode resumir as vendas do dia e do mês** O MCP ganhou a tool de leitura **crm_sales_summary**, que responde quanto a loja
  vendeu no dia ou no mês, com quantidade de pedidos, ticket médio e o total do
  mês. Ela usa a mesma agregação do painel e do `/api/v1/home/mes`, no fuso da
  organização, e devolve zero quando não houve venda em vez de estimar.

  É leitura e exige papel de agente; a organização vem sempre do token, nunca do
  pedido do modelo. Com isso o agente consegue responder "como foram as vendas
  hoje" com o número real, em vez de dizer que não tem acesso.

### Corrigido

- **Compra feita à noite conta no dia certo no cliente e no radar** O dia de um pedido era lido em UTC, enquanto "hoje" vinha do fuso da
  organização. Um pedido feito depois das 21h em São Paulo nascia com a data do
  dia seguinte, era tratado como "no futuro" e sumia do resumo do cliente, do
  radar de recompra e das recomendações por três horas toda noite. Agora o dia do
  pedido é o comercial, no fuso da organização, em todas as telas e relatórios que
  usam esse histórico.

## [4.1.7] — 2026-12-09

### Corrigido

- **Emissão de NF-e aceita nome de cliente acima de 60 caracteres** A venda avulsa travava com **“Too big: expected string to have <=60 characters”**
  quando o cliente do cadastro tinha nome acima de 60 caracteres, mesmo com a
  nota podendo ser emitida: o corte em 60 já acontecia na montagem do XML, na
  SEFAZ. O limite do contrato passou a ser 200 (o teto do CRM) e a emissão segue
  normal; o cadastro e o snapshot da nota mantêm o nome completo.

  Todos os limites de texto dos dados fiscais da emissão ganharam mensagem em
  português nomeando o campo, em vez do texto padrão do Zod em inglês. Quando o
  nome passa de 60, a tela avisa que a nota fiscal usará os primeiros 60
  caracteres, que é o que o DANFE/XML leva por exigência da SEFAZ.

## [4.1.6] — 2026-12-09

### Alterado

- **Pedido concluído no ERP aparece como Em aberto e leva à expedição** O pedido que fecha a venda no ERP deixa de ser chamado de **Concluído** na
  tela. Ele aparece como **Em aberto** na lista, no filtro, na pill, na ficha e
  nas compras do cliente, porque ainda falta o passo que importa: entrar numa
  carga. O dado continua o mesmo (`concluido`) e nada é reescrito no banco.

  Na ficha, a pill **Em aberto** vem acompanhada de **Concluído no Mercos** (ou
  **Concluído no ERP**, quando o pedido é local), para não apagar de onde veio o
  fechamento. O próximo passo é **Incluir na expedição**, um link para a fila de
  montagem da carga — não um botão que muda o status sem carga. Quando o pedido
  entra numa carga, ele vira **Expedido** e sai do filtro **Em aberto**.

  A pill deixou o verde (que lia como fluxo terminado) e usa o tom de espera.
  Nenhuma regra, CHECK ou transição mudou; o filtro **Em aberto** continua
  devolvendo exatamente os mesmos pedidos que o filtro por `concluido` devolvia.

## [4.1.5] — 2026-12-09

### Alterado

- **Publicar a carga não exige mais placa; motorista continua obrigatório** O campo **Placa** deixou de ser obrigatório para pôr a carga na rua. A tela de
  rota não mostra mais **Falta placa** nem desabilita **Publicar rota** por causa
  dele: com o motorista preenchido e a separação conferida, a publicação acontece
  mesmo que o veículo ainda não esteja identificado. O motorista continua
  obrigatório e a mensagem de bloqueio fala só dele.

  Quando a placa é preenchida, o formato continua validado (Mercosul `ABC1D23` ou
  antiga `ABC1234`) e a grafia é normalizada. A distribuição por veículo também
  continua recusando a carga sem placa quando não há veículo da frota escolhido
  para assumir a capacidade. No romaneio e nas telas, a placa vazia aparece como
  vazio, sem `undefined` ou `null`.

## [4.1.4] — 2026-12-08

### Corrigido

- **Reconciliação do Mercos nomeia o pedido sem detalhe e confirma o ausente** A rodada diária tentava gravar `sem_detalhe` numa coluna que só aceita
  `ausente`, `importado`, `colisao` e `ignorado_sem_itens`; o banco recusava e a
  run dizia apenas "não verificado: 1 erro(s) de leitura/escrita", escondendo o
  número. Agora o pedido sem detalhe aparece pelo número no motivo, a
  reconciliação abre o detalhe só dos ausentes e colisões (reaproveitando o censo,
  sem varrer a lista de novo) e uma falha de leitura nomeia o pedido e o motivo,
  como "19916: HTTP 429". A rodada com pedido ausente confirmado continua sem se
  declarar verificada, e a lista sem data não é tratada como falha: o cartão do
  Mercos não traz a data, e a cobertura passa a ser cobrada pelo censo completo,
  pelo limite de comparação e pelo limite de páginas.

## [4.1.3] — 2026-12-08

### Adicionado

- **Sentinel mostra quando a importação do Mercos para de trazer pedido** O alerta de importação parada existia só no health, e o dono só via abrindo o
  JSON. O Sentinel passa a criar uma ocorrência de severidade alta quando a
  última importação concluída falhou, quando 3 rodadas seguidas trazem 0 pedidos
  novos com pedido acima do corte, ou quando não há atividade de importação há
  mais de 26 horas. O caso legítimo de 0 novos (lista no topo) continua
  silencioso, e uma rodada seguinte com pedido novo ou com a lista alcançando o
  local encerra a ocorrência.

## [4.1.2] — 2026-12-08

### Adicionado

- **Health avisa quando a importação do Mercos para de trazer pedido novo** O silêncio de 05/12 a 08/12 saiu como "success 0 novos". O resumo da run agora
  guarda o topo da lista do Mercos (`maior_numero_lista`) e quantos pedidos estão
  acima do corte (`a_importar`), e o health compara com o maior `numero_mercos`
  conhecido: 3 runs seguidas sem novos **com pedido acima do corte** deixam o
  check `mercos_import` em `degraded` com o motivo. O caso legítimo de 0 novos
  (lista no topo, nada acima do corte) continua `ok`.

### Corrigido

- **Reconciliação do Mercos lê o JSON indentado e para de morrer em "}"** A run das 21:00 (mercos-reconciliacao) enfileira a reconciliação; o worker lia
  só a última linha do `scripts/mercos-reconciliar.mjs`, que imprime JSON
  indentado — a última linha é `}` e o run terminava em error com "Unexpected
  token '}'". O parser agora pega o último documento JSON da saída inteira
  (indentado, NDJSON e log antes). Nenhum dado muda.

## [4.1.1] — 2026-12-08

### Corrigido

- **Importação do Mercos volta a trazer pedido novo (corte por numero_mercos)** O worker derivava o corte de `max(numero)` das linhas `origem='mercos'`. Desde a
  0344/0350, um pedido do Mercos que colide com número local recebe um `numero`
  na série local (70001..70006) e guarda o número do ERP em `numero_mercos`. Com
  isso o corte virava 70006 e o coletor parava na primeira página (maior 19903),
  importando zero desde 05/12. O defeito ficava escondido enquanto havia pedido
  aberto na janela de revisão, porque o corte recuava até ele.

  Agora o corte é `max(numero_mercos)` das linhas `origem='mercos'`, e a revisão
  também ordena por `numero_mercos`. A janela `de` sai do `created_at` da mesma
  linha. Nenhum pedido é renumerado; os seis da colisão continuam como estão.

- **Pedido do Mercos sem endereço entra e vira pendência visível** A importação recusava o pedido NOVO sem logradouro com `barrado` — o pedido
  real do Mercos desaparecia do Nexus e o run fechava sem ele. Agora endereço não
  é critério de entrada: o pedido entra, o run lista `pedidos_sem_endereco` e a
  ficha do pedido mostra o aviso. O gate da carga continua nomeando o campo que
  falta (não embarca com endereço incompleto). Nada é renumerado nem alterado em
  produção.

## [4.1.0] — 2026-12-08

### Adicionado

- **Script de backfill do endereço legado do Mercos (dry-run)** `scripts/mercos-backfill-endereco.ts` lê os contatos da organização com
  `logradouro` vazio, aplica o mesmo fallback de `source_metadata.mercos` do
  resolvedor e gera o SQL transacional idempotente e a lista de ids para o
  `pg_dump`. Por padrão não escreve: quem aplica é o DevOps, com `psql -1`,
  depois do backup e da aprovação do dono. Só preenche coluna vazia; não toca em
  pedido, carga ou nota.

- **Produtos recorrentes e histórico de compras na Visão geral** A Visão geral do cliente ganhou os produtos recorrentes (top 3, com “a cada N
  dias” e última compra) e o histórico de compras válidas, 5 por página, só para
  leitura. A lista operacional continua na aba Pedidos.

### Corrigido

- **A Visão geral explica o pagamento quando não há título no Nexus** Cliente sem título no Nexus via “Total pago” e
  “Saldo em aberto” como “—”, sem dizer por quê. Agora o bloco explica que o
  pagamento não é controlado aqui, mostra o total comprado real e leva aos
  pedidos e ao financeiro. Desconhecido continua diferente de R$ 0,00.

- **Nota emitida sem IBS/CBS agora avisa na lista e no detalhe** Quando a nota de competência 2027+ sai sem o grupo IBSCBS, o evento
  `ibscbs_omitido` fica visível: um selo “Emitida sem IBS/CBS” na lista e o texto
  do evento no detalhe. Nota normal não ganha ruído.

## [4.0.0] — 2026-12-07

### ⚠️ Requer atenção

- **Nota de 2027 não sai com a alíquota de teste do IBS/CBS** Antes de 01/01/2027, configure o RTC/cAtivSN para as organizações. Sem isso, as
  notas de 2027 saem sem o grupo e o cliente não toma crédito de IBS/CBS.

### Alterado

- **Nota de 2027 não sai com a alíquota de teste do IBS/CBS** O grupo IBSCBS de transição (cClassTrib 000001, IBS-UF 0,10% e CBS 0,90%) é
  correto para 2026 e **tributo errado** a partir de 2027. Agora a emissão
  decide pela competência: até 31/12/2026, sai como hoje; a partir de
  01/01/2027, só sai com o grupo se a organização tiver o RTC/cAtivSN
  configurado. Sem ele, a nota é emitida **sem o grupo IBSCBS** — sem destaque
  e sem crédito para o destinatário —, com o evento `ibscbs_omitido` na timeline
  da nota (e no log). O payload manda `rtc_configurado` para o sidecar; sem essa
  chave, a partir de 2027 ele omitiria sempre.

## [3.13.0] — 2026-12-07

### Adicionado

- **Cliente 360 mostra a frequência de cada recorrente e o histórico paginado** `produtosRecorrentes` passou a devolver o **intervalo mediano de recompra por produto**
  (mediana dos dias entre dias distintos com aquele produto). Menos de duas
  ocasiões devolve `null`, que a tela mostra como "—", não 0.

  Nova `comprasValidasDoContato` entrega a lista paginada (5 por página) das
  compras válidas com número do pedido, status, contagem de itens e total,
  respeitando a mesma régua de `contaComoVenda` (rascunho/"Em orçamento" e
  cancelado ficam de fora). Pedido sem itens detalhados devolve `itens: null`.
  Tudo é calculado no servidor, com `organization_id` explícito.

### Alterado

- **Teste fixa que espaço em branco é endereço vazio no cadastro legado** Só teste: fixa a regra do gate de endereço no fallback do Mercos. `logradouro`
  ou `numero_end` com apenas espaços contam como vazios e são preenchidos pelo
  metadata; metadata sem rua devolve cidade e `logradouro: null`, sem inventar
  logradouro. Nenhum comportamento de produção muda.

### Corrigido

- **Cadastro antigo com endereço só no Mercos não bloqueia mais a carga** 485 contatos criados em 06/09/2026 têm o endereço no metadata do Mercos
  (`source_metadata.mercos`) e as colunas de endereço vazias, porque o importador
  antigo não as copiava. O resolvedor agora lê esse legado quando `logradouro`
  está vazio: rua e número saem de "CONSEIÇÃO, 849" (o número só é separado quando
  o último trecho é numérico), e bairro/cidade/UF/CEP vêm dos campos próprios. As
  colunas continuam vencendo — cadastro corrigido à mão não é sobrescrito, e
  pedido existente não muda.

  Com isso o gate de endereço e o romaneio deixam de tratar como "sem endereço"
  um cadastro que tem o dado. O backfill das colunas é operação à parte, com
  aprovação do dono.

## [3.12.0] — 2026-12-07

### Adicionado

- **Backup com retenção configurável, update recusa deploy concorrente e rollback documentado** O `backup.sh` passou a aceitar `BACKUP_RETENTION` (padrão 14, o que já existia):
  quem emite nota fiscal escolhe guardar 30 dias sem editar o script, e o teste
  prova que `BACKUP_RETENTION=3` mantém 3 arquivos, não 14.

  O `update.sh` ganhou o lock que a política citava e nenhum script aplicava:
  `flock` em `.git/nexus-update.lock` (na raiz em instalação sem git), adquirido
  antes de qualquer efeito. Dois deploys ao mesmo tempo agora terminam com o
  segundo recusado em vez de recriar o parque em paralelo. O arquivo fica dentro de
  `.git/` porque um `.update.lock` não rastreado na raiz faz o próprio
  `git checkout` do update abortar.

  O `docs/runbooks/deploy.md` ganhou a seção de rollback por tag de imagem, que não
  existia: as sete tags no `.env`, os `-f` certos para cada tipo de instalação, a
  prova e o limite (rollback de imagem não desfaz migration). Ele também deixou de
  tratar o Traefik da hospedagem como padrão de toda VPS: os dois caminhos (Caddy
  do compose × proxy do host) aparecem com o comando, a verificação e o significado
  do 404 de cada um — passar os dois `-f` numa instalação com Caddy aborta o `up`,
  e esquecer o override numa com Traefik derruba o domínio em 404.

- **Um comando diz se a instalação está saudável** `hostgator-setup-kit/saude.sh` lê o estado da instalação e responde em uma tela:
  contêiner unhealthy ou parado, disco, RAM, swap, idade do último backup do banco,
  se existe backup agendado, validade do certificado fiscal A1 (e `.pfx` truncado),
  versão em execução contra a última release publicada, HTTP e validade do TLS.
  O alerta de borda nomeia o proxy que a instalação realmente usa (Caddy do compose
  ou proxy do host), em vez de assumir Traefik.

  Ele é **somente leitura**: não sobe, não reinicia, não escreve arquivo e não toca
  no `.env`. Sai com 0 (tudo ok), 1 (alerta) ou 2 (não deu para inspecionar), o que
  permite usá-lo numa rotina que só avisa quando há anomalia. `--json` para
  máquina, `--quiet` para silêncio quando está tudo bem.

  O runbook `docs/runbooks/operacao-vps.md` traz o baseline medido da instalação de
  produção, os limites de cada sinal e as lacunas que ainda não têm monitoramento —
  a principal é que o `backup.sh` só roda dentro do `update.sh`, então uma semana
  sem deploy é uma semana sem backup.

- **A Visão geral do cliente começa pelos números comerciais** A aba Visão geral deixou de abrir com a ficha cadastral. Agora ela mostra total
  comprado, total pago, saldo em aberto, pedidos, ticket médio, primeira compra e
  intervalo de recompra, mais a última compra com itens e as definições de cada
  número. Os dados cadastrais desceram para um bloco recolhido no fim.

### Alterado

- **"Editar" a placa e o motorista da carga fica visível no cabeçalho** Na ficha da carga, a correção de placa, veículo e motorista estava escondida no
  menu "…" com o rótulo "Veículo". Agora é um botão **Editar** no cabeçalho, no
  desktop e no celular, abrindo o mesmo diálogo. Em carga concluída, só gerente
  edita — a regra não mudou.

### Corrigido

- **Leitura de buscas não vira "nenhuma busca" quando falha** Quando a leitura da lista falhava, a aba Pesquisas mostrava o vazio como se não
  houvesse buscas. Agora o erro aparece com "Tentar de novo", e lista com
  exatamente 100 itens avisa que está mostrando as 100 mais recentes. Nada muda
  para quem tem menos de 100 buscas.

- **A busca de "Adicionar pedidos" acha qualquer pedido da fila** Com centenas de pedidos elegíveis, o painel de adicionar pedidos à carga
  carregava só os 50 mais novos e filtrava a busca em memória. Um pedido que
  estivesse na página 2 — como o 19740 (61º) e o 19768 (51º) numa fila de 528 —
  não aparecia por número nenhum. A busca e a página agora vão para o servidor,
  e o painel escreve o total da fila e a página atual.

- **Lista de expedição não estoura mais a URL do banco** A lista de expedição montava uma URL com todos os `order_id` e todos os
  `destination_id` da organização. Com ~200 e ~300 UUIDs o proxy do banco
  respondia **414 URI Too Long** e a tela não abria — medido em produção em
  07/12/2026 (41 respostas 414 em 12 h).

  Os campos das paradas agora vêm embutidos na consulta de cargas pela própria
  chave estrangeira, sem lista de ids. A busca de `GET /api/v1/shipments` pelo
  cliente seguiu o mesmo caminho: filtra pelo pedido embutido em vez de mandar os
  ids das cargas na URL. Nenhum dado muda; a carga sem pedidos continua na
  listagem sem busca.

- **Gate de endereço nomeia o pedido e o campo que falta** A recusa de carga por endereço incompleto dizia só "Pedido sem endereço de
  entrega completo — corrija o campo indicado": nem o número do pedido nem o
  campo apareciam. Agora a resposta nomeia cada pedido e o que falta, na forma
  aprovada — "PED-019878: falta o logradouro (rua) — complete no cadastro do
  cliente" — e, com vários, lista todos (até três) e diz que nenhum foi incluído.
  Os dois caminhos (criar carga e adicionar pedidos) usam a mesma frase.

- **Import do Mercos volta a criar pedido novo e não morre por um pedido** O worker chamava `faltandoNoEnderecoDeEntrega()` sem importar a função: todo
  pedido novo estourava `ReferenceError`, o laço morria e o run terminava como
  `worker` — em produção, nenhum pedido criado desde 04/12.

  A validação e a chamada do importador foram para um módulo próprio, que importa
  a função explicitamente e tem teste estático contra identificador solto. O laço
  agora isola erro por pedido: um pedido com problema vira uma linha do relatório
  com número e motivo, e os seguintes continuam.

- **Carga recusada por endereço não consome mais número** A criação da carga pedia o próximo número antes de validar o endereço. Cada
  tentativa recusada queimava a sequência — em 07/12/2026 foram 64 a 74 números
  perdidos. O gate de endereço agora roda antes da numeração: a sequência só é
  consumida quando a carga é de fato criada. Nenhuma carga existente muda.

- **Rodapé do novo pedido diz "1 item", não "1 itens"** No celular, o rodapé do novo pedido mostrava **1 itens · 2 un** quando havia
  um único item. A contagem agora usa singular para 1 e plural para o resto, no
  rodapé e no resumo: **1 item · 2 un**, **3 itens · 5 un**.

- **O aviso de erro diz qual pedido e qual campo corrigir** Quando a rota recusava um pedido, o aviso mostrava só o ID da requisição e a
  pessoa não sabia qual pedido nem qual campo. Agora o toast lista os pedidos com
  o campo faltante (ex.: “PED-19878: falta o logradouro (rua) — complete no
  cadastro do cliente.”) e os campos do formulário; o ID fica só em erro interno.

## [3.11.1] — 2026-12-07

### Corrigido

- **O mapa da rota não volta mais para a parada anterior** Ao clicar em uma parada logo depois de outra, o mapa podia saltar de volta
  para a parada anterior cerca de um segundo depois: o passo atrasado que
  reabre o balão também recentralizava a câmera, mesmo com outra parada já
  escolhida. Agora um foco novo (ou um arrasto no mapa) cancela os passos
  atrasados do foco anterior.

## [3.11.0] — 2026-12-07

### Adicionado

- **Cliente 360: total pago, produtos recorrentes e última compra** A ficha do contato ganha a base de três agregações: total pago por pagamento
  (títulos ligados por `order_id`, com quantidade, existência de título e saldo
  aberto), produtos recorrentes (2+ pedidos distintos, com quantidade, valor e
  última compra) e a última compra válida com os itens na ordem do pedido. A regra
  de venda válida é a mesma do painel (sem rascunho/cancelado); título sem pedido
  não é atribuído ao cliente. Ainda sem mudança de tela.

- **Indicadores mostram pedidos por cidade, com Hoje e Mês** O painel de Indicadores ganhou o widget **Pedidos por cidade**: cada cidade (com
  sua UF) aparece com pedidos, valor dos pedidos, faturado, recebido, participação
  e clientes. O seletor Hoje/Mês troca o recorte do widget inteiro, inclusive os
  totais do rodapé, e a participação fecha em 100,0% no período escolhido.

  A linha abre a lista certa: cidade/UF leva aos pedidos daquela cidade; “Sem
  cidade” leva aos pedidos sem contato ou sem cidade no cadastro; “sem UF” e “UF
  divergente” levam aos clientes para corrigir o cadastro. Cidade e UF diferentes
  nunca são somadas na mesma linha — Irati-SC e Irati-PR aparecem separadas, com
  aviso textual.

  Recebido só conta pagamentos de títulos ligados aos pedidos do período; cidade
  sem título vinculado mostra “—”, e cidade com título e nenhum pagamento mostra
  R$ 0,00.

## [3.10.3] — 2026-12-06

### Corrigido

- **Release espera o canal stable em vez de falhar cedo** A verificação do canal `stable` no corte da release dava 10 minutos de espera e
  desistia antes de a promoção fechar; na 3.10.2 o run de release ficou vermelho com o
  canal já alinhado minutos depois. A janela passa a 30 minutos, cobrindo a promoção, e o
  step passa a declarar no nome o que ele realmente mede.

## [3.10.2] — 2026-12-06

### Adicionado

- **Clicar na parada leva o mapa até o pino** Selecionar uma parada na lista centraliza o mapa no pino dela em zoom de rua
  (≥ 15) e abre o balão com o conteúdo atual; o pino selecionado continua à
  frente. Vale para clique, Enter e Espaço. Com "reduzir movimento" o mapa salta
  direto, sem voo. Pedido sem coordenada não move o mapa: o foco vai para a linha
  dele no bloco "Fora do mapa". No celular, ao abrir a aba Mapa o pino escolhido
  já aparece centralizado. O movimento só acontece na troca de seleção — nunca em
  re-render, polling ou atualização de dados.

### Alterado

- **Ordem de entrega sai por distância a partir da base** O botão primário do roteirizador ("Ordenar paradas"/"Otimizar rota") passa a
  calcular a ordem radial a partir da base — da parada mais perto para a mais
  longe (haversine) — em vez do caminho mais curto (TSP). O TSP continua
  explícito em "Outras formas de calcular" como "Caminho mais curto (TSP)", e o
  selo do cálculo diz "por distância a partir da base" por padrão. Carga salva
  com modo `tsp` mantém o modo até recalcular; sem base, o servidor segue
  recusando com 422. Parada sem coordenada continua fora do cálculo, no fim.

### Corrigido

- **CNEFE ganha caminho operacional (índice, dry-run e execução)** O CNEFE passa a ter comandos de pacote (`pnpm cnefe:indexar`, `cnefe:destinos`,
  `cnefe:avaliar`) e runbook próprio com a sequência de operação: backup da tabela, dry-run,
  prova de um destino, `--executar` e re-dry-run. A decisão de imagem fica explícita: a imagem
  standalone não leva `scripts/`/`tsx`, então a janela roda a partir de um checkout (ou container
  efêmero com o checkout), sem criar imagem `ops` nesta frente. Nenhuma mudança de comportamento
  para o usuário.

- **CNEFE ganha varredura diária como rede de segurança** O CNEFE passa a ter uma varredura diária agendável (`scripts/cnefe-varredura-diaria.sh`): roda
  o runner empacotado dentro do container do app, com o índice em `/dados/cnefe`, grava só o
  pino de porta (score >= 0,80) e manda 0,55–0,80 para a fila de revisão sem escrever. Sem
  índice ela não faz nada; manual, entrada e `nominatim:numero` ficam intocados. Nenhuma
  mudança de comportamento para quem não instalar o índice.

- **Varredura diária do CNEFE usa o mesmo compose do kit** A varredura passa a ler `REVERSE_PROXY` do `.env` (padrão caddy) e só inclui
  `docker-compose.traefik.yml` quando a instalação usa Traefik. Num self-host com Caddy — o
  proxy padrão — a rodada real falhava com `network traefik declared as external, but could
  not be found` antes de o app subir. Nenhuma outra mudança de comportamento.

- **Clique na parada não se perde antes do mapa carregar** Se a lista já está na tela quando o MapLibre ainda está nascendo, o foco do
  clique fica pendente e é aplicado no `load`. O clique também marca a câmera
  como intenção do usuário, para um resize/primeiro tamanho não refazer o
  enquadramento da carga por cima do voo. Sem isso, o pino podia terminar a
  ~100 px do centro no critical.

- **Lista e "Fora do mapa" não sobem mais por cima do mapa da rota** O bloco "Fora do mapa" saiu da coluna sticky do mapa no desktop: agora é uma
  linha própria acima da grade, fora da altura calculada; no celular continua no
  fluxo, abaixo do mapa. A coluna do mapa respeita o piso de 20rem, cresce com a
  página quando não cabe no viewport, só fica sticky quando cabe, e a lista rola
  no próprio container sem empurrar o mapa. Um e2e mede a interseção dos
  retângulos (mapa, lista e "Fora do mapa") em 1440 e 390, com 28, 1 e 0 paradas.

## [3.10.1] — 2026-12-05

### Alterado

- **Pinos do mapa da rota ficam legíveis por cor e símbolo** A fila deixa o roxo e vira cinza; a próxima é maior, pulsa e fica à frente;
  em atendimento ganha anel duplo; entregue mostra ✓ e problema mostra !, com o
  número em selo. Posição aproximada vira pino cheio com selo "~"; sem
  coordenada é vazado, tracejado e com "?", na legenda. O alvo de toque passa a
  44×44, a legenda mostra a contagem por estado e filtra ao clicar (também por
  teclado), o trecho percorrido fica verde e o agrupamento só aparece em zoom
  ≤ 10, nunca engolindo a próxima. O pulso respeita "reduzir movimento".

## [3.10.0] — 2026-12-05

### Adicionado

- **CNEFE offline dá o pino de porta aos destinos sem pino** O CNEFE do IBGE passa a ser a varredura offline do pino de porta: com município e número
  exatos e rua compatível (score >= 0,80), o destino recebe `geo_fonte = cnefe` e a
  coordenada do par logradouro+número. A faixa 0,55–0,80 vai para uma fila de revisão e não
  grava; abaixo disso o destino continua sem pino. Pino manual e entrada marcada são
  intocáveis, e nada é chamado por request — o índice por UF é montado numa janela e o
  backfill roda com dry-run antes de qualquer escrita.

- **Pin de localização do WhatsApp vira ponto de entrega do pedido** Quando o cliente manda o pino do WhatsApp, o CRM passa a guardá-lo: o evento
  deixa de ser classificado como texto vazio e de ser descartado antes do INSERT.
  A conversa mostra "Localização compartilhada" com nome e endereço — sem
  coordenada no texto, que vai para a tela e para o prompt da IA — e o ponto
  exato fica em `messages.metadata`, disponível para o fluxo de pedido.

  O cadastro do contato não é alterado pelo pin: quem decide mudar endereço
  continua sendo o operador.

### Corrigido

- **Mapa da rota fica fixo ao rolar em telas grandes** Em lg, a coluna do mapa fica sticky abaixo do cabeçalho, com altura limitada
  pela viewport e pela lista; o mapa acompanha a rolagem e para no fim da lista,
  com o bloco "Fora do mapa" dentro da coluna e rolagem própria, para não
  engolir o mapa quando há muitas paradas. Sem piso de 50vh no desktop: listas
  curtas encolhem o mapa junto. Em 390 o mapa continua no fluxo, com piso
  de 50vh e sem sticky.

- **Endereço incompleto leva ao pedido; recuperação antiga sai da tela** A UI deixa de oferecer "Recuperar endereços". No bloco "Fora do mapa",
  endereço com campo faltando mostra o campo e o link "Corrigir no pedido";
  endereço completo sem pino mantém o motivo e a ação "Marcar no mapa", sem
  regeocodificação no bloco. Pino aproximado continua rotulado e não bloqueia
  otimizar/publicar.

- **Recuperação de endereços sai; endereço e pino vêm do pedido** A recuperação automática de endereços saiu do produto. O endereço vem do pedido e o pino segue a régua do que o provedor realmente achou: com número, só um imóvel exato vira pino de porta; sem número, rua, bairro ou cidade continuam como aproximados rotulados. Quando não há imóvel nem via, a parada fica sem pino para correção do endereço ou marcação no mapa. O gate de pedido sem logradouro + cidade/CEP continua recusando com o campo.

## [3.9.0] — 2026-12-04

### Adicionado

- **Pedido sem endereço não entra na carga e o mapa tenta o Photon** Pedido novo sem logradouro e cidade ou CEP não entra mais na carga: a tela recebe o campo que falta e o pedido não vira destino vazio. O mesmo vale na criação de pedido comprometido (rascunho e retirada ficam de fora) e na importação do Mercos, sem reescrever pedido antigo. Quando o Nominatim não acha a rua, o servidor tenta o Photon antes de cair para cidade ou bairro, e o resultado grava a fonte (photon:rua, bairro ou cidade). Cidade e bairro continuam aproximados, nunca exatos. Para as cargas antigas sem pino preciso, um script offline usa a base CNEFE do IBGE e grava cnefe:numero_aproximado ou cnefe:logradouro; quando o CNEFE não acha, o destino fica para marcação manual.

- **Nova carga escolhe veículo e motorista da frota** O passo 2 da Nova carga deixa os três campos livres e passa a oferecer
  combobox com busca para veículo e motorista da frota. Selecionar grava a placa
  normalizada e o nome canônico; cadastro rápido cria a entidade pela API da
  Frota e já a seleciona. Texto livre fica no disclosure "Usar texto legado (sem
  cadastro)", com aviso. Alias/grafias e o agrupamento do filtro ficam para o
  follow-up com o contrato do Backend.

## [3.8.0] — 2026-12-04

### Adicionado

- **Frota revisa as grafias de motorista das cargas antigas** A aba Motoristas da Frota passa a mostrar as formas diferentes de escrever o nome de um motorista nas cargas antigas, com quantas cargas usam cada grafia e quando foi a última. O gerente pode vincular a grafia a um motorista cadastrado, criar um motorista a partir dela ou ignorar. Vincular não reescreve nenhuma carga: o filtro da Expedição passa a agrupar as cargas antigas sob o nome canônico, e o detalhe continua mostrando a grafia original como legado. Quem não é gerente vê a lista, mas não altera o vínculo.

## [3.7.1] — 2026-12-04

### Corrigido

- **Comprovante da entrega aparece como opcional, sem aviso de exigência** Na parada entregue sem comprovante, a ficha deixa de mostrar "Foto exige
  conexão; o desfecho funciona offline." e "Sem comprovante anexado.". Fica só
  o controle "Anexar comprovante (opcional)", com o mesmo upload; a entrega
  continua sem depender da foto.

- **Mapa e ordem mostra pinos reais, motivo junto do Publicar e paradas fora do mapa** Na aba Mapa e ordem, o contador "com pino aproximado" passa a contar só
  paradas com latitude/longitude; as demais aparecem em "Fora do mapa (N)", com
  uma saída por parada ("Resolver" geocodifica ou leva ao pino manual e diz o
  campo que falta). O "Publicar rota" bloqueado deixa de parecer primário e o
  motivo (placa, motorista ou separação) fica junto do botão, com link para
  trocar motorista/veículo. O fluxo de publicação não muda.

- **Menu mobile prioriza Indicadores, Pedidos, Expedição e Inbox** O dock inferior do celular passa a mostrar Indicadores, Pedidos, Expedição e
  Inbox, nessa ordem, com o botão de criar pedido entre as duas duplas. Clientes,
  Produtos, Radar e Inteligência continuam na gaveta; o desktop não muda.

## [3.7.0] — 2026-12-04

### Adicionado

- **Carga concluída aceita corrigir motorista, veículo e placa** Depois de concluir a carga, o gerente pode corrigir quem dirigiu, qual veículo
  e a placa — sem reabrir a carga, mexer em status, pedidos, valores ou estoque.
  A edição exige o mesmo nível do fechamento (gerente), fica registrada na
  auditoria com o valor anterior/novo dos campos e o romaneio/PDF já reflete o
  cadastro corrigido. Quem não é gerente recebe 403.

- **Destino da entrega é geocodificado sozinho e o gate nomeia o campo que falta** O pino da entrega agora é resolvido no servidor a partir do destino da carga, e não do cadastro do cliente: pedido com endereço completo não fica mais "sem coordenada" por falta de tentativa. Ao montar a carga, adicionar um pedido ou mudar o endereço de entrega, o destino entra numa fila que roda sozinha, com nova tentativa quando o provedor falha. Quando o endereço está incompleto, a tela diz qual campo falta (rua ou cidade/CEP) em vez de um aviso genérico. Pino marcado à mão ou confirmado por entrada nunca é sobrescrito. Para as cargas já abertas, o backfill geocodifica os destinos primeiro, a cerca de um endereço por segundo, e permite provar um destino específico com coordenada e fonte; os contatos são atualizados depois, só como cache para as próximas cargas.

### Corrigido

- **Ficha da carga diz o que falta e separa conferidos de desfecho** O banner da carga montando deixa de dizer "Pronta para sair" quando falta
  motorista ou placa: mostra o motivo (mesma régua da publicação). O cabeçalho
  rotula as paradas concluídas como "com desfecho", separando-as dos
  "conferidos" da separação. O nome do cliente na bancada ocupa até duas linhas
  e não repete a razão social quando o cadastro vem "X - X.".

- **"À vista" deixa de aparecer como "Pago antecipado" no fechamento** A fita de fechamento da carga separa o que já foi pago do que se cobra na
  entrega. A condição "à vista" estava caindo no rótulo "Pago antecipado", então
  quem separava troco via R$ 0 de antecipado e o valor todo debaixo de um rótulo
  que dizia o contrário. Agora "à vista" tem o próprio balde ("À vista (na
  entrega)"); "pago" e "antecipado" continuam juntos, e nenhum total muda — só o
  rótulo.

- **Observação do pedido vira campo grande e mantém o mesmo nome na impressão** O campo antes chamado "Informações adicionais" na criação do pedido passa a
  ser "Observação", numa textarea que cresce com o texto e salva no mesmo campo
  `observacoes`. A impressão do pedido usa o mesmo rótulo "Observação"; sem
  texto, a seção continua não aparecendo. A observação interna da equipe fica
  como estava.

- **A mesma placa passa na Frota e na carga** A Frota aceitava placa antiga, de reboque e com hífen; a carga exigia o padrão
  Mercosul e recusava o mesmo veículo que já estava no cadastro. Agora os dois
  caminhos usam a mesma régua e a mesma normalização (maiúscula, sem espaço), e a
  recusa sai com a mesma mensagem. Nenhum dado existente é reescrito.

## [3.6.0] — 2026-12-04

### Adicionado

- **A configuração de prospecção mostra de quem é a chave do Google** O GET da configuração de prospecção passa a devolver `chave_origem` com
  `tenant`, `instalacao` ou `nenhuma`. Antes a tela só sabia dizer se havia chave;
  agora ela mostra se o custo das consultas é da própria organização ou do dono da
  instalação, sem nunca devolver a chave em si. A tela de Config exibe a origem ao
  lado de "Chave do Google": "chave da organização", "chave da instalação" ou
  "nenhuma chave". A origem segue a resolução já existente: a chave do tenant vence
  e a da instalação é o fallback.

  A configuração também recusa `maps_browser` enquanto a instalação não libera o
  sidecar (`mapsBrowserHabilitado()` falso), com erro nomeado; quando a flag e a
  URL existem, o valor passa a ser aceito. A UI já esconde o provedor; o schema é
  a segunda porta.

### Alterado

- **Avisos de WhatsApp caído e de fila saem do topo e do menu; ficam só na Central** Decisão do dono: sem faixa no topo, sem contador no rodapé do menu. A conexão caída já entra em `agent_inbox_items` — a mesma fonte que a Central (o sino) lê —, então nada se perde: o alerta aparece lá, com o texto que diz o que fazer. A faixa sticky comia ~40 px de toda tela e o "N na fila" do rodapé repetia um número que já tem filtro próprio no inbox. O invariante `channel-health-aviso` mudou junto: em vez de exigir a faixa no layout, exige que o aviso chegue à fonte da Central — a garantia que importa quando a superfície muda.

## [3.5.1] — 2026-12-04

### Corrigido

- **Cabeçalho do dia mostra orçamentos com o mesmo destaque dos pedidos** No topo de Pedidos, a parcela de orçamentos do dia passa a usar o mesmo
  tamanho, peso e cor do número de pedidos. A ordem e o separador continuam
  iguais — "N pedidos · R$ X · N orçamentos · R$ Y" — e cancelados seguem em
  vermelho. Dia sem orçamento continua mostrando só a parte de pedidos.

## [3.5.0] — 2026-12-04

### Adicionado

- **OpenCode (Go) entra como provedor de IA, com assinatura em vez de crédito por token** A instalação passa a oferecer a OpenCode Go junto dos outros provedores: o
  operador cadastra a chave da conta Go em Configurações → IA, escolhe um modelo
  (DeepSeek, GLM, Kimi…) e liga o ponto que quiser. A chamada vai para o endpoint
  da Go com a chave e um identificador de sessão estável que não carrega dado de
  pessoa. O Indicador IA passa a respeitar o modelo escolhido no painel; sem
  configuração, continua usando o padrão de hoje.

### Corrigido

- **Boleto com um prazo só passa a vencer no prazo, não na emissão** Condições como "BOLETO 30 DIAS" e "BOLETO 14 DIAS" têm um número só, e o
  gerador de contas a receber lia isso como à vista: o título nascia com
  vencimento na data do pedido, sem somar o prazo. Agora boleto, prazo e agendado
  com um número seguido de "dias" viram uma parcela no prazo combinado. O que não
  é prazo (à vista, PIX, cartão, "BOLETO 3X", "28 dias" solto) continua igual.
  Vale só para títulos gerados daqui para frente: nada é reescrito.

  Os títulos corrigidos manualmente em 04/12 usam a saída da carga + N dias. Os títulos novos, enquanto o A2 não entra, usam a data do pedido + N dias. A diferença é consciente e não é bug.

## [3.4.2] — 2026-12-03

### Corrigido

- **Eixo do gráfico mostra todos os dias do mês** O eixo X de Evolução de Vendas passa a ser desenhado em px reais (o SVG
  mede o card), então o número do dia fica em 11 px em qualquer largura — antes
  o texto de 8,5 px do `viewBox` virava 7–8 px na tela. O mês mostra todos os
  dias, sem desbaste: 30 dias = 30 marcas, 31 = 31, inclusive o dia 1 sem
  venda. Quando a folga por dia é menor que 18 px, os rótulos alternam em duas
  fileiras; a inicial do dia sai do eixo e continua no tooltip. "1M" e "Tudo"
  são o mês selecionado inteiro. "1D"/"1W" continuam janelas de 1/7 dias.
  Dia sem venda fica no eixo e na reta acumulada; dia futuro tem marca no eixo
  mas não tem ponto realizado. Nada muda em dados, API ou banco.

## [3.4.1] — 2026-12-03

### Alterado

- **A entrada do sistema é o painel de Indicadores em /app** `/app` passa a montar o painel de Indicadores, sem redirect: o endereço
  continua `/app` e a home antiga (saudação, quatro KPIs e atalhos) deixa de
  ser rota. `/app/indicadores` continua abrindo o mesmo painel para links
  salvos e para o ⌘K, mas a porta principal e o item do menu passam a ser
  `/app` com o nome "Indicadores". O dock do celular acompanha e aponta para
  `/app`; entregador continua indo para a Expedição e usuário sem organização
  para o Inbox. Nada muda em banco, API ou dados.

## [3.4.0] — 2026-12-03

### Alterado

- **Positivação do painel mostra novos, ativos e antigos que voltaram** O widget de Positivação passa a seguir o Mercos: rosca com as quatro
  situações em que o cliente estava ANTES da compra do mês — novos, ativos,
  inativos recentes e inativos antigos — com o total no centro e a mesma
  legenda de cores. O percentual usa só o segmento ativo sobre os clientes
  ativos no fim do mês anterior, como no Mercos: o percentual mudou de régua
  e não é comparável ao anterior. O cartão informa quantos
  clientes antigos voltaram. O bloco de faturado × não faturado continua
  abaixo, separado.

  A mesma régua de dois/três ciclos corrige a classificação do cartão
  **Carteira de clientes**, que já existia: os números de ativos, inativos
  recentes e inativos antigos podem mudar para refletir o Mercos. Nada muda
  em banco, API de pedidos ou dados: é leitura e desenho da tela.

- **Conta de sistema não vende, e o vendedor do Mercos é casado sem chute** Duas contas da equipe (dono/suporte e motorista) deixam de aparecer nos
  seletores de vendedor de Pedidos, Comissões e Faturamento sem perder nenhuma
  permissão: a marcação `vende=false` cuida só disso. Quando a conta de sistema
  tem um vendedor padrão, o pedido criado por ela sai no nome desse vendedor; sem
  padrão, nasce sem vendedor, em vez de ganhar um nome por acaso.

  Na importação do Mercos, o vendedor passa a ser casado em níveis — nome completo,
  prefixo do e-mail e primeiro nome — e só quando há exatamente um candidato.
  Dois homônimos não são mais desempatados pela data de criação: o pedido fica sem
  vendedor e a importação registra o caso como ambíguo. O operador não precisa
  fazer nada.

## [3.3.2] — 2026-12-03

### Alterado

- **Menu do celular prioriza Indicadores, Pedidos, Clientes e Produtos** O dock inferior do celular deixa de abrir em Inbox, Radar, Pedidos e
  Inteligência e passa a mostrar os quatro destinos principais do Mercos:
  Indicadores, Pedidos, Clientes e Produtos. O botão central de criar pedido
  continua no meio. Radar, Inteligência e Inbox não somem: ficam na gaveta de
  navegação, que carrega o sidebar completo. Nada muda em permissões, dados ou
  rotas.

### Corrigido

- **Gráfico de Evolução de Vendas ocupa a largura do painel de Indicadores** O card de Evolução de Vendas deixa de dividir a linha com uma coluna de
  cartões à esquerda: o gráfico ocupa a largura do conteúdo, com o resumo de
  vendido/objetivo/necessário dentro do mesmo card à direita. Meta do mês,
  Projeção e Previsão passam para uma faixa de três cartões abaixo do gráfico,
  e Carteira, Positivação, Curva ABC e E-commerce seguem na grade. No celular o
  gráfico fica em largura cheia e o resumo empilha embaixo.

## [3.3.1] — 2026-12-03

### Corrigido

- **Navegação e painel de Indicadores cabem em tablet e celular** Em telas de 768 a 1023 px a navegação passa a ser a gaveta e o dock do
  celular, e o painel de Indicadores ganha uma barra compacta (ação principal +
  menu) e filtros em uma linha rolável; em 390 nenhuma ação fica inalcançável.
  Acima de 1024 px a sidebar fixa e as ações completas continuam como estavam.

## [3.3.0] — 2026-12-03

### Adicionado

- **Indicadores ganha o painel com filtros e widgets** A tela Indicadores passa a abrir no painel: abas PAINÉIS/RELATÓRIOS, cabeçalho
  com nome do painel e ações (Adicionar Indicador, Indicador IA, Compartilhar,
  ⋯), filtros de mês/ano/vendedor, evolução de venda com as comparações e os
  widgets de carteira, positivação, curva ABC, e-commerce e ranking. Os widgets
  podem ser adicionados/removidos e a vista salva como painel, mas tudo vale só
  para a sessão atual: ainda não há persistência no servidor, que fica como
  próximo passo. O Indicador IA usa a pergunta livre do Nexus. As seções antigas
  (saudação, briefing, funil, atividade e desempenho) continuam na aba
  Relatórios.

- **Cliente ganha reposição, mix e atividade; pedido usa condições de pagamento cadastradas** A ficha do cliente passa a ter **Sugerir reposição** e **Analisar mix e risco** calculados do histórico real de compras, e a aba Histórico ganha **Registrar atividade** (meio, data, resultado e observação) gravando em `commercial_activities`, com leitura filtrada por contato.

  No novo pedido, o card da **última compra** mostra número, itens e total do pedido anterior; o item exibe há quantos dias o produto foi comprado; e a **condição de pagamento** deixa de aceitar texto livre: o seletor lista só as condições ativas cadastradas pela organização. O Financeiro ganha a aba **Configurações** para cadastrar condição (nome e dias), na mesma tabela que o pedido consome. Instalação nova começa sem condição: cada empresa cadastra as suas.

  Configurações ganha busca local no hub, o rótulo **Formas e condições de pagamento** e o card **Atualização do sistema** para o admin da instalação.

### Corrigido

- **A legenda e o nome do PDF de orçamento no WhatsApp seguem o texto combinado** A mensagem que acompanha o PDF agora é a mesma no modal e no envio automático,
  com os quatro textos fechados pelo Produto (orçamento ou pedido, com ou sem
  PDF), sem nome de empresa e com o link de aprovação uma vez. O papel acompanha
  o vocabulário: rascunho e em análise saem como "Orçamento Nº N" (sem o sufixo
  "· Em orçamento") e cancelado como "Pedido Nº N · Cancelado". O arquivo passa a
  se chamar ORC-{numero}.pdf no orçamento e PED-{numero}.pdf nos demais status,
  tanto no download quanto no documento que o cliente recebe no WhatsApp — o nome
  exibido é limpo e a unicidade continua no caminho do storage. O operador não
  precisa fazer nada.

## [3.2.10] — 2026-12-03

### Adicionado

- **O item do pedido passa a guardar o preço de tabela no momento da venda** O item passa a registrar a referência do preço (tabela efetiva do pedido ou
  catálogo do produto) no instante em que a venda foi feita, numa coluna nova e
  anulável. Nada muda para quem usa: o total continua sendo o preço negociado, o
  link público e o PDF continuam mostrando o mesmo valor, e pedido antigo ou item
  avulso fica sem referência em vez de ganhar um número inventado. É a base para a
  ficha mostrar tabela × negociado e para a alçada por desconto efetivo.

### Corrigido

- **Atualizar uma instalação existente não quebra mais o link do orçamento** Nenhuma versão publicada até aqui sabia gerar o pepper do código curto do
  orçamento, e o `update.sh` que roda numa atualização é sempre o da versão
  antiga — então a instalação que atualizava subia sem a variável e respondia 500
  no link público. Agora, quando o pepper não está definido, o app deriva um valor
  estável do segredo interno da instalação, avisa uma vez no boot e sobe com a
  saúde `degraded`; o operador não precisa fazer nada para atualizar. Para voltar a
  `healthy`, defina `ORCAMENTO_CODE_PEPPER` com 32+ bytes (os links emitidos com o
  derivado ficam mortos, como em qualquer troca de chave). Se o pepper explícito
  tiver menos de 32 bytes, a chave não é usada: o app sobe, mas o link público
  responde 503 e a saúde fica `invalid` até a correção.

- **Atualização prepara o .env da versão nova antes de subir o app** **Antes de atualizar, se você está na 3.2.7 ou na 3.2.9:** grave
  `ORCAMENTO_CODE_PEPPER="<32+ bytes>"` no `.env` (gere com
  `openssl rand -base64 32`) ANTES de rodar o update. Sem ele, esta versão sobe
  com o app em **500** — e o contêiner pode aparecer `healthy`, porque o
  healthcheck responde antes da primeira requisição que carrega o pepper.

  A partir da 3.2.10, a atualização prepara o `.env` da versão alvo sozinha: depois
  de trocar o código, se o `update.sh` mudou, ela re-executa o script novo antes de
  subir o parque, e a etapa que cria variáveis novas roda já nesta atualização.
  Isso vale para o salto **a partir da 3.2.10 em diante** — o salto direto de
  3.2.7/3.2.9 para esta versão ainda roda o script antigo e depende do passo
  manual acima.

  A preparação é idempotente: valor existente não é trocado (rotacionar o pepper
  invalidaria os links de orçamento já emitidos), e, se não for possível gerar, a
  atualização aborta com o comando exato em vez de subir um app quebrado.

## [3.2.9] — 2026-12-02

### Corrigido

- **O QR do WhatsApp volta a ser gerado (WAHA 2026.11.1 com auto-web)** A imagem do WAHA subiu de `latest-2026.7.2` para `latest-2026.11.1`. A 2026.7.2
  anunciava o WhatsApp Web 2.3000.1043857760, e o WhatsApp recusava o login — o QR
  não era gerado (upstream #2191/#2198). O engine NOWEB agora recebe
  `WAHA_NOWEB_WA_VERSION=auto-web`, que busca a versão mais nova no start e só a
  usa se for maior que a embutida; o valor exato (`2.3000.<revision>`) continua
  disponível como escape. É bump de dependência de infraestrutura: nenhum
  comportamento do produto muda. Instalação que fixou `WAHA_IMAGE` no próprio
  `.env` continua com o valor dela — o default novo do compose vale para quem não
  fixou.

## [3.2.8] — 2026-12-02

### Alterado

- **Link do orçamento fica curto, com código opaco de 12 caracteres** O link público do orçamento deixa de ser o token assinado de 100+ caracteres e
  passa a `/o/<12>` (e `/o/<12>/pdf`). O código é HMAC com pepper dedicado,
  guardado no banco apenas como hash; o link antigo (v1) continua abrindo até
  vencer. A página e o PDF aplicam limite de acesso e os links inválidos, expirados
  ou revogados caem na mesma tela, sem revelar se o código existiu.

### Corrigido

- **Enviar o PDF de um pedido que já saiu do orçamento** O botão "Enviar por WhatsApp" recusava pedidos aprovados, faturados,
  concluídos, expedidos ou entregues com "Este pedido já saiu do orçamento". Agora
  esses pedidos mandam o PDF como documento pela sessão de WhatsApp configurada,
  com a conversa no inbox, sem emitir link de aprovação — o arquivo sai como
  `pedido-{numero}.pdf`. Rascunho e pedido em análise continuam com o link de
  aprovação, e pedido cancelado continua recusado.

- **Barra do pedido inteira no desktop e "Salvar orçamento" na barra** A barra do editor de pedido deixa de depender de `sticky` no último filho (que
  ficava no fluxo, abaixo da dobra, no desktop): a página vira coluna com a altura
  do conteúdo e a barra é o rodapé fixo da coluna, visível no topo, no meio e no
  fim. No celular ela continua no rodapé, agora com o resumo em uma linha e as
  ações na outra. "Salvar orçamento" entra na barra com a mesma ação do menu
  ("Mais opções"), sem endpoint novo: grava rascunho e vai para a lista, com o
  pedido em "Em orçamento".

- **Seletor de cliente fecha ao escolher e não mostra busca antiga** O autocomplete de cliente no editor de pedido agora fecha a lista ao escolher
  um contato e reabre ao focar/digitar. O resultado remoto da consulta anterior
  não sobrevive ao termo novo — antes um "Daniel" de duas buscas atrás continuava
  embaixo do texto digitado. O nome avulso e a navegação por teclado continuam.

## [3.2.7] — 2026-12-02

### Corrigido

- **NF-e usa o cadastro certo quando o Mercos muda o documento do cliente** Quando o Mercos mudava o CNPJ de um cliente, o pedido guardava o documento novo
  mas o cadastro continuava com o antigo — e a nota saía com o CNPJ velho. Agora
  a sincronização revincula o pedido ao cadastro que tem o documento novo (com
  documento, IE e endereço da mesma ficha) ou atualiza o cadastro vinculado quando
  não há outro; um CNPJ editado à mão não é sobrescrito. Se não existir cadastro
  com o documento do pedido, a emissão é bloqueada com motivo claro em vez de
  misturar documento de um cliente com IE de outro.

## [3.2.6] — 2026-12-02

### Corrigido

- **NF em Detalhes e barra do pedido inteira no primeiro paint** A escolha "Este pedido é com NF" saiu da barra de ação e passou para a seção
  Detalhes do pedido, onde ficam as condições da venda; a barra fica só com o
  resumo, "Visualizar" e "Gerar pedido". Depois de gerado, a ficha continua
  alternando sim/não pelo mesmo PATCH. A barra também deixa de nascer atrás da
  barra de endereço do celular: ela sobe pela faixa coberta do visualViewport,
  sem limiar que ignorasse a chrome, e acompanha o teclado abrir e fechar.

## [3.2.5] — 2026-12-02

### Adicionado

- **Ver a cidade do cliente na busca e marcar "com NF" sem sair do pedido** Na busca de cliente do novo pedido, cada sugestão agora mostra a cidade/UF
  embaixo do nome, junto do telefone — duas lojas de nome parecido deixam de ser
  indistinguíveis. Quem não tem cidade cadastrada aparece só com o telefone.

  A marcação "com NF" saiu do meio de "Detalhes" e ficou na barra de ação, ao
  lado de "Gerar pedido", visível enquanto se preenche. E depois que o pedido
  existe, a ficha ganhou o mesmo marcador no card Fiscal: dá para marcar ou
  desmarcar sem refazer o pedido, e a cobrança de nota do Meu Dia passa a
  enxergá-lo. Desmarcar não cancela nota já emitida.

### Corrigido

- **Número do inbox sobrevive ao refresh e troca de número não mistura conversas** O filtro por número do inbox agora é lido da URL na montagem e gravado nela ao
  trocar — o número escolhido sobrevive ao F5 e ao link, como a aba. Trocar de
  número limpa a conversa aberta e o `?id=`: o mesmo contato pode ter uma conversa
  por sessão, e manter a seleção mostraria as mensagens do número anterior. A
  lista só mostra as conversas do número escolhido, e a conversa abre com o
  histórico daquela sessão.

- **Orçamento em PDF enviado pela sessão de WhatsApp configurada** O "Enviar orçamento por WhatsApp" volta a enviar o PDF como documento, agora
  pela sessão escolhida em Configurações → Distribuição de atendimento (o número
  fica em `organizations.settings.orcamento_pdf.channel_session_id`). A conversa e
  a mensagem ficam no inbox, e a legenda é a que o operador editou no modal.

  Sem número configurado, sessão caída, cliente ou telefone, a resposta diz o
  motivo e NADA é enviado — a tela revela a reserva manual: compartilhamento do
  PDF no celular, ou download e `wa.me` para arrastar o arquivo no computador.
  Sem telefone, nada abre sozinho e a mensagem fica copiável. O PDF público em
  `/o/<token>` segue com "Ver PDF" e "Baixar PDF", e o cabeçalho continua com
  "Empresa" e o nome comercial de `settings.pdf_nome`.

- **Credencial de teste deixa de existir no repositório e seed recusa instalação publicada** Os scripts de seed paravam de proteger o que importa: a senha das contas de
  teste era fixa e estava escrita no repositório, e era possível rodar o seed que
  promove administrador de plataforma contra uma instalação publicada. Agora a
  senha é sorteada a cada execução e só existe no arquivo local de credenciais, e
  os dois seeds que criam contas ou promovem administrador recusam alvo remoto.

## [3.2.4] — 2026-12-01

### Alterado

- **Concluir o pedido sem voltar ao topo — barra de ações sempre visível** No editor de pedido, "Gerar pedido" e "Visualizar" saíram do cabeçalho e agora
  vivem numa barra no rodapé, com a contagem de itens e o total. No celular e no
  tablet ela fica fixa, sobe com o teclado e respeita a área segura; no computador
  acompanha a rolagem dentro da coluna de conteúdo, sem cobrir o menu lateral. O
  total deixou de aparecer duas vezes: o resumo mostra a quebra (subtotal,
  desconto, frete) e a barra mostra o total. "Enviar" e "Mais opções" continuam no
  cabeçalho.

## [3.2.3] — 2026-11-30

### Alterado

- **Prontidão de equipe passa a ter uma fonte única** A checagem de motorista e placa do botão de publicar agora chama a mesma
  função que o servidor usa. Não muda o que o operador vê nem o fluxo: se a
  regra do servidor mudar, o botão acompanha no mesmo commit, sem habilitar uma
  publicação que o servidor recusaria.

- **Pedido em rascunho aparece como "Em orçamento" em toda a tela** O estado que o banco chama de `rascunho` agora é dito **Em orçamento** na
  lista, no filtro, na ficha, no histórico do contato, no orçamento público e no
  impresso do pedido — sempre pelo mesmo mapa de status.

  "Salvar rascunho" virou **Salvar orçamento** (continua gravando `rascunho`), o
  subtítulo da lista diz "do orçamento à entrega" e o aviso de autosave diz
  **Alterações anteriores restauradas**, porque ele restaura a cópia do
  navegador, não um pedido salvo. A palavra "rascunho" fica só para essa cópia
  local. Compras não muda: o status de compra é outro domínio.

### Corrigido

- **O cartão do mapa não cobre mais o cabeçalho da carga no celular** No celular, com paradas sem coordenada, o cartão "0 de 3 no mapa" aparecia por
  cima do título da carga, e a faixa de distância/tempo cobria a barra de abas.

  A causa era de camada, não de conteúdo: os avisos do mapa são posicionados por
  cima do desenho, mas o nível que os contém não fechava o próprio contexto de
  pilha — então eles subiam acima do cabeçalho fixo da página. Agora o mapa fecha
  o contexto, como o próprio contêiner do mapa já fazia.

- **O mapa vazio diz quantas paradas ficaram sem coordenada** Com paradas na carga e nenhuma delas localizada, o mapa dizia "Nenhuma parada no
  mapa" — parecia que a carga estava vazia ou que os dados tinham sumido.

  Agora o mapa diz "0 de 3 no mapa" e explica que as três paradas estão na lista,
  com a ordem valendo; geocodificar o endereço ou marcar a posição resolve. Carga
  sem nenhuma parada é outra frase, para os dois casos não se confundirem.

- **Aba de rotas da expedição cabe no celular sem cortar abas nem esconder o rodapé** No celular, a barra "Páginas da expedição" rolava na horizontal: "Fechamento"
  encostava na borda e o atalho do motorista começava fora da tela. Agora as
  quatro páginas cabem na linha e o atalho do motorista fica nas ações do
  cabeçalho, visível e alcançável. O aviso de "Próxima ação" e a ação
  não se sobrepõem, com o texto inteiro; e o rodapé do planejamento ganha folga
  do menu inferior, inclusive no iPhone. No computador, nada muda.

- **Parada sem hora de chegada diz "sem ETA", não um traço** Quando a rota ainda não tinha cálculo ou não havia horário de saída, a lista de
  paradas mostrava "ETA —". O traço é ausência de valor, mas na linha parecia uma
  hora que não foi preenchida.

  Agora a parada diz "Sem ETA" e, quando o motivo é conhecido, completa com "sem
  horário de saída" ou "rota não calculada". Parada já entregue ou com problema não
  repete o aviso.

- **Cabeçalho do dia em Pedidos não estoura mais a largura no celular** No celular, o cabeçalho do grupo de Pedidos ("HOJE", data e resumo do dia)
  estourava a largura: a data colapsava e o resumo era cortado na borda. Agora o
  resumo cai para a própria linha quando não cabe, a data fica inteira e a tela
  não rola de lado. No computador continua numa linha só.

- **Cabeçalho do dia em Pedidos quebra linha em 640/768 antes de estourar** Entre 640 e 700 px, a data longa do grupo somada ao resumo podia voltar a
  estourar a largura. O pai agora quebra a linha em qualquer largura; a data
  continua inteira e o resumo cai para a linha seguinte quando não cabe. Em
  1440 continua numa linha só.

- **Subtítulo de Pedidos não quebra mais em quatro linhas no 1024** Na faixa de 1024–1100, os três botões de Pedidos ficavam ao lado do título e
  sobrava pouco espaço para o subtítulo, que virava quatro linhas. Em Pedidos, as
  ações agora ocupam a própria fileira até 1280; o subtítulo fica em uma linha e
  os botões descem inteiros. Em 1440 continua como antes, com título e ações na
  mesma linha. As outras telas não mudam: a prop é opt-in e o default é o layout
  atual.

## [3.2.2] — 2026-11-29

### Corrigido

- **Publicar rota mostra o que falta da equipe antes do clique** O botão **Publicar rota** agora fica desabilitado quando falta motorista ou
  placa, com o motivo por campo: **Falta motorista**, **Falta placa**. A
  confirmação que avisa o cliente por WhatsApp não abre nesse estado.

  A regra é a mesma do servidor e aceita texto legado não vazio. Carga que já
  está em rota continua operável e finalizável sem equipe.

## [3.2.1] — 2026-11-29

### Corrigido

- **Abrir a rota no celular não rola mais a tela sozinho** A primeira parada abre selecionada para as ações (Marcar no mapa, Subir/Descer)
  ficarem à mão, mas essa seleção inicial não rola mais a tela. No celular, o
  primeiro paint perdia o "Voltar", o título da carga e o selo porque a linha da
  primeira parada, abaixo da dobra, era trazida para a vista sem ninguém pedir.

  A rolagem continua quando a pessoa seleciona uma parada.

## [3.2.0] — 2026-11-29

### Alterado

- **Mapa e ordem de entrega na mesma dobra, em duas colunas** A página de rota deixou de ser uma coluna com o mapa grande e a lista lá
  embaixo. No computador, a **ordem de entrega** fica ao lado do mapa, na
  mesma dobra: lista de 320–416 px, recolhível para devolver a largura ao mapa.
  Clicar numa parada destaca o pino; clicar no pino destaca a linha.

  No celular, a tela continua empilhada, com os botões **Lista/Mapa**; o mapa
  não é desmontado ao alternar, então o enquadramento e a seleção continuam.
  Subir/descer a parada selecionada, marcar a entrada no mapa e trocar o
  veículo seguem no mesmo lugar, acima da lista.

### Corrigido

- **Parada sem número volta a dizer "sem número no cadastro" e já abre com as ações** A bancada de rota tinha trocado o selo do cadastro por um "· sem número", e a
  frase que o operador lê ("sem número no cadastro") sumiu da linha da parada.
  O selo voltou com o texto do cadastro.

  A primeira parada da carga também passa a abrir **selecionada**: as ações da
  parada (Marcar no mapa, Subir/Descer, veículo) moram no slot da seleção, e uma
  carga de uma parada abria sem "Marcar no mapa" visível.

## [3.1.1] — 2026-11-29

### Alterado

- **A captura visual pode fotografar a página inteira** O instrumento só salvava a viewport (1440×900), então o que ficava abaixo da
  dobra — como a lista da bancada de rota, que vem depois do mapa — não aparecia
  em nenhuma prova. Agora `--pagina-inteira sim` (input do workflow) usa
  `fullPage: true`. Sem a opção, o comportamento é o de antes.

## [3.1.0] — 2026-11-29

### Adicionado

- **Fila da nova carga com total real, paginação e busca em toda a fila** A tela de nova carga mostrava só os primeiros 200 pedidos elegíveis e dizia
  que esse recorte era a fila. Agora o cabeçalho traz a **contagem real**, a
  lista carrega em páginas de 50 com **Anterior/Próxima**, e a busca (Enter ou
  "Buscar na fila inteira") consulta o servidor em toda a fila — o pedido 250
  aparece quando procurado, inclusive fora da primeira página.

  A seleção é explícita e **sobrevive à troca de página**: os pedidos marcados
  continuam na revisão com cliente e valor, e "Selecionar os N filtrados" diz se
  o alcance é a página ou a fila inteira. "Desfazer seleção" volta ao estado
  anterior.

## [3.0.2] — 2026-11-29

### Adicionado

- **A bancada de rota fica pronta para a próxima etapa** A tela de rota ainda não usa a bancada nova: esta entrega é a peça de interface,
  sem integração. Quem opera continua vendo a rota exatamente como hoje.

  A peça junta lista e mapa na mesma seleção, mostra a precisão do pino em texto
  (confirmado, aproximado, sem coordenada) e diz de onde veio o cálculo — ruas,
  aproximada ou sem cálculo. A ligação na tela de rota vem na etapa seguinte.

### Alterado

- **A captura visual da Expedição semeia cargas e fila antes de fotografar** O workflow de captura passa a rodar `scripts/seed-e2e-expedicao.ts` antes de
  abrir o app: duas cargas (uma `montando` com 3 pedidos, uma `em_rota` com
  `started_at`) e 205 pedidos elegíveis. É o que faz a captura mostrar o selo
  "Publicada", o "Proposta/Publicar" e a fila com volume, em vez de tela vazia.
  Só no Supabase local do e2e; nunca em produção.

- **A captura da Expedição fotografa as subtelas de rota e o seed grava rota_versao** O seed da captura passou a devolver também `/app/expedicao/<id>/rota`, onde
  ficam o selo Proposta/Publicada e o botão Publicar — a raiz só mostra a carga.
  E as duas cargas declaram `rota_versao` explicitamente: o insert em lote usa a
  união das chaves, e a omissão mandava NULL, violando o NOT NULL.

- **O CI constrói só a imagem cujo contexto o PR tocou** O `publish-image` reconstruía as oito imagens em todo PR, e `maps-scraper`
  sozinho levava 9,7–16,6 min — ele definia o relógio de PRs que nem tocavam no
  contexto dele. A matriz passou a ser um catálogo dinâmico: contexto `.` (app,
  worker, scheduler, mercos) constrói sempre; contexto próprio (sidecar fiscal,
  ocr, rota, maps-scraper) só quando um caminho dele mudou. Tag e dispatch
  continuam construindo todas. Medido: 4,5–17,4 min de economia por PR.

### Corrigido

- **Os parâmetros da captura visual entram por ambiente, com allowlist** O workflow de captura interpolava os inputs do `workflow_dispatch` direto no
  `run:`, e o Actions substitui isso no texto do shell antes de executar — um
  valor com aspas e `;` rodaria comando no runner. Agora os três entram por
  `env`, e rota, largura e perfil passam por allowlist antes de chamar o
  instrumento.

## [3.0.1] — 2026-11-28

### Corrigido

- **A busca de pedidos procura o que foi digitado, sem quebrar na vírgula** A busca da lista de Pedidos (e a mesma busca usada pela paleta ⌘K e pelo
  agente) tratava `%`, `*` e `_` como curinga e deixava a vírgula do texto virar
  separador de condição. "50%" filtrava qualquer coisa começando com 50 e um nome
  como "SILVA, MARIA" derrubava a consulta. Agora cada palavra é procurada como
  texto literal e as palavras são combinadas com E — "cabo, 3m" acha o pedido que
  tem as duas. O formato da resposta não muda: só o filtro.

## [3.0.0] — 2026-11-28

### ⚠️ Requer atenção

- **Publicar a carga exige motorista e placa preenchidos** Preencha motorista e placa na carga antes de clicar em publicar. Cargas já em
  rota continuam funcionando sem alteração.

### Adicionado

- **Pedido marcado no painel da carga ganha o botão Adicionar na própria linha** No painel de pedidos disponíveis da carga, o pedido que você marca agora
  mostra **Adicionar** ao lado do próprio item. Antes, a única ação ficava no
  rodapé: em carga longa era preciso rolar a lista inteira para incluir um
  pedido do topo.

  O botão de lote no rodapé continua igual, e cada clique adiciona um único
  pedido. O pedido sai da lista de disponíveis no mesmo instante em que entra
  na carga.

- **A fila da expedição pagina, conta e busca no servidor** As listas de cargas e de pedidos elegíveis deixam de parar em 200 itens em
  silêncio. A resposta mantém `data` como antes e ganha `meta.total`, `pagina` e
  `limite`; a busca é feita no servidor por número, placa, motorista, cliente ou
  endereço, e a ordenação é estável para não repetir item entre páginas. Pedido já
  em outra carga continua fora da lista de disponíveis e nomeado à parte.

  A busca é literal: vírgula, parêntese, aspas, barra invertida e curingas do
  `ilike` (`%`, `*`, `_`) não quebram mais a consulta nem mudam o significado do
  termo — "cabo, 3m" procura as duas palavras em vez de derrubar a tela.

- **Separar a carga inteira em um clique** A expedição passa a ter uma chamada única para marcar como separados todos os
  pedidos ainda pendentes de uma carga em montagem, em vez de um PATCH por pedido.
  A resposta diz quantos foram marcados, o total da carga e quantos já estavam
  separados; repetir a chamada devolve zero marcado sem reescrever o carimbo. Carga
  que já saiu da doca recusa a operação com 409, e a ação fica registrada em um
  único evento de auditoria.

### Alterado

- **Publicar a carga exige motorista e placa preenchidos** Publicar ou iniciar uma carga em montagem agora exige motorista e placa com
  texto não vazio. Faltando um dos dois, a API devolve 422 nomeando o campo e a
  tela pede o preenchimento antes de publicar. Texto legado continua valendo; a
  regra vale no ato, não retroativamente, então carga que já está em rota não é
  bloqueada.

### Corrigido

- **Selo da rota só diz Publicada quando a carga saiu para a rua** Na tela de rota, salvar a ordem de uma carga ainda em montagem fazia o selo
  dizer **Publicada** — e o botão **Publicar rota** continuava ao lado, no mesmo
  estado. O campo `rota_em` é gravado ao salvar a ordem, não ao publicar; por
  isso ele não serve de prova.

  Agora o selo segue o estado canônico: **Proposta** até a carga virar
  **em rota**, **Publicada** depois disso e **Concluída** no fim. O horário
  "Publicada em" usa a saída para a rua (`started_at`), não o salvamento da
  ordem. **Publicada** nunca coexiste com o botão de publicar.

## [2.3.1] — 2026-11-28

### Corrigido

- **Emissão avulsa só fica pronta com o preço informado** O item de catálogo continua entrando sem preço — preço é o que o operador digita
  no balcão. Mas a linha sem preço agora avisa, o marcador de formulário pronto e
  o botão de emitir ficam bloqueados até o preço existir, e a reprovação do
  payload aparece inline em vez de sumir no toast. Nada de copiar preço do
  catálogo.

## [2.3.0] — 2026-11-27

### Adicionado

- **Prospecção aceita OSM ou Google na mesma busca, e a lista traz as coordenadas** A criação de uma busca de prospecção passa a aceitar o provider explícito entre
  os habilitados: OpenStreetMap é sempre opção, Google Places entra quando a
  instalação permite e há chave (do tenant ou da instalação), e sem o campo vale o
  provider configurado. A escolha fica registrada na auditoria com a origem
  (explícita ou configuração), e provider desconhecido ou não habilitado devolve
  erro nomeado em vez de mensagem genérica. A descoberta pelo sidecar Maps segue
  fora do seletor até 12/12.

  A listagem das buscas passa a devolver latitude e longitude, então uma busca
  criada por coordenada pode ser repetida na mesma área sem informar cidade outra
  vez.

## [2.2.0] — 2026-11-27

### Adicionado

- **Radar de prospecção mostra os estados da busca, a origem da chave e repete por coordenada** A aba Pesquisas do Radar passa a acompanhar a busca do mapa pelo que o contrato
  devolve: cada cartão mostra **um** bloco explicativo, na ordem parando →
  degradada → parcial → zero, com o progresso por termo (nunca por célula),
  "Pausar" só enquanto a busca corre e o parcial preservado quando ela para.

  As saídas do zero e da degradada viram ação: ampliar o raio, buscar no OSM ou no
  Google Places. O Places só aparece desabilitado quando falta a flag ou a chave —
  com o motivo visível — e, quando disponível, a tela diz se a chave é
  **da organização** ou **da instalação**. Repetir uma busca usa a
  latitude/longitude da listagem, então a área coberta é a mesma. O Maps sai do
  seletor de provedor até 12/12, porque a rota ainda o recusa.

### Corrigido

- **Fim da lista do Radar deixa de ficar atrás do dock no celular** No viewport de 390 px, o último cartão da aba Pesquisas terminava 41 px atrás
  da barra inferior no scroll máximo. O container da tela ganhou a folga que o
  shell não alcançava; no desktop nada muda.

## [2.1.1] — 2026-11-27

### Adicionado

- **Descoberta de negócios por Google Maps em modo HTTP, sem Places API** Um serviço próprio (`maps-scraper`, atrás do profile `maps` — desligado por
  padrão) lista negócios de uma região sem Places API, sem chave e sem conta. A
  imagem empacota o binário `google-maps-scraper` 1.21.0 (MIT, commit 3176636) em
  distroless, sem o Chromium da imagem oficial: ~28 MB comprimida em vez de 2,0 GiB.

  Medido em 10 buscas seguidas: 2,1–3,0 s por busca, pico de 28,3 MB de RAM, zero
  CAPTCHA/403, 12,4 a 12,8 dos 13 campos por registro. O modo navegador do mesmo
  binário custa 1,03 GB e 35 s — por isso não entra.

  O serviço não publica porta e não sobe sem a flag; o `runner.mjs` fala com a API
  de jobs dele e entrega JSONL no formato que o importador de prospecção já lê.

### Corrigido

- **e2e da barra mobile deixa de estourar no guard de TOTP** O segundo login de `expedicao-nova-barra-mobile.spec.ts` pode cair no guard de
  janela do TOTP de `tests/e2e/helpers/login-admin.ts`, que espera até ~30 s pela
  próxima janela. Com o teto padrão de 30 s o teste estourava no fim da espera, já
  com as duas asserções verdadeiras (run 45987189842: 29,7 s de `waitForTimeout` e
  `data-dock="ausente"` presente), e o vermelho do e2e era lido como produto.

  O teto do arquivo passa a 120 s. Nenhuma asserção, seletor ou nome de check
  mudou. Auditoria dos specs que logam 2+ vezes no mesmo arquivo: os outros nove já
  tinham teto (`test.setTimeout` de arquivo ou `describe.configure`).

## [2.1.0] — 2026-11-27

### Adicionado

- **Venda avulsa emite NF-e só com produto do catálogo** A emissão de NF-e de venda avulsa passa a usar o produto do catálogo: descrição
  e NCM vêm do cadastro e o NCM deixa de ser digitável, então nota sem NCM não
  emite. A nota sai na grade identificada como "Avulsa", sem pedido e sem
  recebível, e um clique gera uma nota com chave de idempotência estável por
  emissão. Texto livre e sugestão de NCM ficam fora desta versão; a prova é o
  typecheck completo e o plano de teste do QA no CI.

### Corrigido

- **Ação da carga por página e barra da nova carga no celular** A ação do cabeçalho da carga passa a pertencer à página que está aberta: fora de
  Pedidos e paradas ela não fica mais morta, porque cada aba declara o próprio
  botão. Na nova carga, a barra de avançar passa a compor com o dock quando ele
  existe e com o teclado aberto, em vez de flutuar 57 px acima do rodapé.

  São dois consertos de tela, provados por duas specs novas de e2e; nenhuma regra
  de negócio mudou.

## [2.0.18] — 2026-11-27

### Adicionado

- **Cobertura de QA para ordem, descarte e estados da expedição** Três testes e2e fecham lacunas da matriz de aceitação: ordem manual sobrevive
  ao recálculo, descarte de proposta volta à ordem persistida sem gravar, e os
  estados de erro/carregando/vazio da ficha e da lista. É cobertura de teste;
  nenhum comportamento de produto mudou.

### Corrigido

- **Permissão de frota e das RPCs da expedição conferida no banco** A escrita na frota passa a exigir papel de gestor também no banco, e as duas
  RPCs da expedição passam a exigir papel de agente. Antes a checagem existia só
  na tela, então quem tivesse a chave e conhecesse a rota conseguia escrever.

  É correção de permissão: nenhuma tela muda para quem já podia usar, e nenhum
  passo extra é pedido ao operador da VPS.

## [2.0.17] — 2026-11-27

### Corrigido

- **No celular, o botão de avançar da nova carga não fica mais atrás da barra de navegação** Na tela de montar a carga pelo celular, o botão de avançar passou a ficar
  acima da barra de navegação inferior: antes ele aparecia no rodapé, sob a
  barra, e o toque caía na navegação em vez de avançar o passo.

  A barra de navegação continua onde estava. No desktop, o botão segue no
  rodapé do conteúdo, como antes.

- **A fila da expedição mostra a carga concluída e a devolução devolve o pedido ao status certo** A tela de expedição deixou de esconder a carga que já foi concluída: o pedido
  concluído agora aparece na fila, na mesma régua que o resto do sistema usa para
  dizer o que pode ser embarcado.

  Ao tirar um pedido de uma carga — sozinho ou devolvendo a carga inteira — o
  pedido volta para o status comercial que ele tinha antes de embarcar, em vez de
  voltar sempre como aprovado. Um pedido faturado continua faturado.

  Quem publica a rota agora tem um caminho só: o banner "Pronta para sair" leva
  para a tela de rota, que salva a ordem antes de mandar ao motorista. Antes dava
  para publicar sem salvar a sequência que o operador tinha acabado de montar.

## [2.0.16] — 2026-11-26

### Corrigido

- **AGENTS.md mede a proteção da main em vez de afirmar de memória** O arquivo afirmava, com comando e data, que cinco checks eram obrigatórios na branch protection. A proteção não está no repositório — ela vive na configuração do GitHub — e o repo `spiesdan/nexus` nasceu em 22/09/2026, depois daquela medição, sem herdar nada: estava `protected: false`, com zero checks exigidos. Foi por isso que três releases falharam depois do merge. O texto agora traz o comando que responde, o estado medido em 26/11 (seis checks, PR obrigatório, sem force-push, sem bypass de admin) e a prova de que funciona.

- **AGENTS.md perde os dois últimos números que não se medem** O arquivo já está na régua "conte, não cite" desde 18/11/2026, mas duas linhas ainda afirmavam número: "89 rotas o usam" (service role) e "`Idempotency-Key` em 1 rota". O medido hoje é 284 arquivos com service role e 8 rotas com idempotência — a primeira errada por 3×, a segunda por 8×. Ambas passam a trazer o comando, com a data da medição ao lado para o número não ser lido como estado atual.

- **PR que muda código sem fragmento reprova no CI, não na release** Três vezes em dois dias o mesmo padrão: PR com código entrou, `.changes/` ficou vazio e a **release** falhou depois do merge com "nenhum fragmento: não há versão a cortar" — cada vez custando um PR extra só de fragmento. O job `fragmento` reprova no PR, com a lista de campos do fragmento na própria mensagem. PR de release (`release/*`) e mudança só de documentação/CI não exigem; e o rótulo `sem-fragmento` existe para o caso raro, com motivo no corpo do PR.

- **O total do dia separa venda, orçamento e cancelado** O cabeçalho do dia somava todo cartão num número só: "8 pedidos · R$ 10.345,80" incluía três "Em orçamento" (R$ 7.006,00) e um cancelado — quem lê aquele total como venda do dia lê errado. Agora o dia mostra as três parcelas com o próprio nome: "5 pedidos · R$ 3.339,80 · 3 orçamentos · R$ 7.006,00 · 1 cancelado · R$ 1.320,00", e as três fecham com o total do dia. A regra é por status (`rascunho` é o rótulo "Em orçamento"), mora em `lib/pedidos/partir-do-dia.ts` e tem teste que cobra a soma fechando.

## [2.0.15] — 2026-11-26

### Corrigido

- **Expedição deixa de subcontar a fila, de esconder pino ausente e de aceitar carga parada** Três defeitos medidos na instalação: (1) a faixa "Aguardando embarque" calculava sobre um array limitado a 200 e mostrava 200 quando havia 482 pedidos — contagem e valor agora vêm de `fn_expedicao_fila` (security invoker, RLS do usuário preservada); (2) 27 de 28 paradas ativas sem coordenada e a exceção "Sem localização" não tinha ação — cada carga ganhou "3 sem coordenada" e o botão Resolver, que abre a rota já geocodificando uma vez; (3) carga 34 estava em montagem há 388 h sem aparecer em exceção — nova família `montagem_parada` (> 24 h) com a idade na linha da carga.

## [2.0.14] — 2026-11-26

### Corrigido

- **Nota avulsa mostra o cliente na coluna Pessoa (a célula, não só o filtro)** A correção anterior trocou o mapa da **busca** e do **CSV**, mas a célula da tabela continuou lendo `pessoas[order_id]` — e venda avulsa não tem pedido, então a coluna seguia mostrando "—". Reclamação do dono na própria nota 4677, depois do deploy. Agora a célula usa `pessoasAvulsas[invoice_id]` com o mesmo fallback, e um teste renderiza a grade e cobra o nome **no texto da tela** — a diferença entre "a prop chegou" e "o nome aparece".

## [2.0.13] — 2026-11-26

### Adicionado

- **Tela de revisão de clientes duplicados, com fusão confirmada** Cliente duplicado por nome e cidade não pode ser fundido pelo sistema — duas pessoas com o mesmo nome na mesma cidade não são a mesma pessoa —, mas também não havia onde um humano decidir: 117 grupos e 2.075 fichas ficavam num limbo. A tela `/app/clientes/duplicados` mostra as fichas lado a lado (telefone, e-mail, endereço, nº de pedidos, última compra), deixa escolher o vencedor e diz, antes do clique, quantos pedidos e conversas vão passar. A RPC `fn_fundir_contatos` descobre no catálogo todas as tabelas com `contact_id` e reponta numa transação; "não é a mesma pessoa" fica registrado e o grupo não volta. Fundir exige manager.

### Corrigido

- **Recuperação por número deixa de ler o período inteiro no Mercos** `revisar_numeros` filtrava só a **importação**: o coletor continuava percorrendo a lista do período e abrindo o detalhe de **todos** os pedidos. Medido em 26/11/2026 — um lote de 40 números leu 1.970 detalhes em 2 h e morreu no teto, três vezes, com limites diferentes (30 min, 90 min, 2 h, 3 h). O filtro existia no coletor (`--numeros`), mas o worker nunca o repassava. Agora o alvo vai junto: um lote de 40 lê 40, e a recuperação deixa de ser uma corrida contra o tempo do ERP.

## [2.0.12] — 2026-11-25

### Adicionado

- **"Enviar por WhatsApp" vai direto para o telefone do cliente** O item abria `wa.me/?text=…` e o WhatsApp pedia para escolher um contato — mesmo com o telefone no cadastro. Agora o destino é o número do cliente (dígitos com DDI, como o `wa.me` exige), e a ação saiu do menu "Mais opções" para a barra da ficha, onde é usada todo dia. Sem telefone no cadastro, o botão continua abrindo o WhatsApp e o `title` diz que falta o telefone — em vez de esconder a ação. Vale para pedido e para orçamento (é a mesma ficha).

### Corrigido

- **Telefone aceita 47996751010 — o E.164 é do sistema, não do operador** O schema exigia `+5511999998888` cru e recusava `47996751010` e `(47) 99675-1010` — que é como todo mundo digita (reclamado em 25/11/2026: "quero apenas poder colocar 47996751010"). O E.164 é necessidade do canal (o WhatsApp casa por ele), não da pessoa. Agora a entrada normaliza: 10 ou 11 dígitos, com ou sem máscara, com ou sem +55; o nono dígito é canonicalizado e o banco continua guardando E.164. O rótulo "Telefone (E.164)" virou "Telefone" e o placeholder mostra o formato do dia a dia.

## [2.0.11] — 2026-11-25

### Corrigido

- **Busca de contato acha pelo nome fantasia (SENAI, não só a razão social)** Quem procurava "SENAI" na nota avulsa recebia as cinco fichas de importação repetida — que têm "SENAI" no `name` — e **não** recebia a ficha com CNPJ, endereço e e-mail, porque o nome dela é a razão social "SERVICO NACIONAL DE APRENDIZAGEM INDUSTRIAL" e o fantasia não estava no OR da busca. O operador concluiu "não tem cadastro" e parou a emissão. `fantasia` entrou na busca de contatos; é o nome que a operação usa para PJ.

- **Logo do DANFE não sai mais com fundo preto** O DANFE é renderizado com FPDF (`sped-da`), que não tem canal alfa: a área transparente do PNG é desenhada como preto — medido no DANFE da nota 4677, reclamado pelo dono. O logo não estava errado; o formato de destino é que não suporta transparência. O sidecar agora compõe a imagem sobre BRANCO com GD antes de entregá-la ao FPDF, com prova de pixel (`rgb=255,255,255` no canto de um PNG 4×4 totalmente transparente). Sem GD, ou imagem ilegível, o logo passa como veio — logo é enfeite, DANFE sem logo é melhor que DANFE que falha.

- **Nota avulsa mostra o cliente na coluna Pessoa** A grade de notas resolvia a pessoa pelo **pedido de origem** (`pessoas[order_id]`). Venda avulsa não tem pedido — `order_id` é nulo por desenho — então a coluna saía com "—" mesmo com o cliente preenchido na nota. O nome está no próprio documento (`extras_fiscais.avulsa.cliente_nome`, com o cadastro como reserva quando só há `contato_id`). A grade, o filtro de busca e a exportação CSV passam a ler de lá. Caso real: a nota 4677 (SENAI/Caninhas, R$ 216,00) aparecia sem pessoa.

## [2.0.10] — 2026-11-25

### Adicionado

- **Sentinel passa a ver duas fichas do mesmo CNPJ — e a IE em jogo** A view irmã de duplicados agrupa por e-mail e não via o caso que parou a nota 19733 em 25/11: o pedido apontava para a ficha de um CNPJ **sem Inscrição Estadual**, enquanto a outra ficha do mesmo CNPJ tinha a IE e o CNPJ tem IE ativa em SC — a SEFAZ recusou com 232. A view nova agrupa pelo CNPJ de 14 dígitos e conta quantas IEs e UFs distintas aparecem entre as fichas; a regra sobe para severidade alta quando as IEs divergem, porque aí não é só cadastro repetido, é a nota de amanhã parada. Não funde nada: a correção automática da nota já mescla a ficha quando é o caso, e a decisão de consolidar continua humana.

### Corrigido

- **Pedido com nota cancelada volta a ter como emitir outra** O botão "Emitir NF-e" só aparecia quando o pedido tinha **zero** notas. Depois de cancelar a nota (caso real: o pedido 19733 ganhou item novo e a nota 4673 foi cancelada), a ficha mostrava a nota cancelada e **nenhuma ação** — o operador ficou sem próxima ação na tela, embora o backend sempre tenha aceitado (a trava de nota viva é `status <> 'cancelada'`). Agora, quando todas as notas do pedido estão canceladas ou denegadas, aparece "Emitir nova NF-e" com a explicação. Nota em `erro` não entra nessa lista: ela ainda pode ser reenviada, e criar outra duplicaria o documento.

- **Prontidão da carga lê o endereço do cadastro, não só o do pedido** A checagem antes de criar a carga olhava apenas `commercial_orders.endereco_entrega` e bloqueava a carga dizendo "3 pedidos sem endereço — corrija antes de incluir", mesmo com o cliente tendo endereço completo no cadastro — e sem lugar na tela para corrigir. O destino que a rota grava sempre veio de `enderecoDaEntrega` (pedido com rua, senão cadastro); era a checagem que consultava o lugar errado. Agora o servidor resolve o endereço efetivo de cada pedido com o mesmo resolvedor e manda o mapa pronto para a tela: a contagem da revisão e o bloqueio usam exatamente o que a entrega vai levar. Endereço resolvido vazio continua bloqueando — ausência de verdade não vira ok.

## [2.0.9] — 2026-11-25

### Corrigido

- **Coleta do Mercos dimensiona o tempo pelo tamanho do alvo e diz o que fazer no estouro** O timeout do coletor era um número fixo (30 min) e não sabia quantos pedidos ia reler. Medido no backfill de jan–fev: censo de ~13 min mais 311 pedidos a 4 s cada, e o processo morreu com `coletor excedeu 1800s` depois de importar zero — sem dizer o tamanho do alvo nem o que fazer. Agora o limite é o maior entre o configurado e um piso que cobre censo (15 min) + detalhe (espera por pedido × 2, folga para o recuo de 429) + margem (5 min), com log `limite_do_coletor_ampliado`; e a mensagem de estouro nomeia o alvo, o tempo só de detalhe e a variável a aumentar.

- **Uma regra com centenas de achados não esconde mais as outras no Sentinel** Medido em produção: o teto de ocorrências da organização é 500, a regra `fiscal.cliente_sem_endereco_fiscal` produziu 524 achados e a execução gravou `achados: 500` com `truncado: true` — **sem nenhuma** ocorrência de `operacao.mercos_importacao_falhou`, embora a importação do Mercos tivesse terminado com erro 11 h antes e a regra tivesse achado. O mecanismo que já existia impedia ENCERRAR a ocorrência de uma regra cortada, mas nunca a criava: a regra ficava num limbo — nem registrada, nem encerrada, nem visível. Agora cada regra que achou algo aparece pelo menos uma vez antes de qualquer regra repetir; o teto continua o mesmo, muda só quem fica de fora (quem tem 500 irmãos, não quem tem um achado só).

## [2.0.8] — 2026-11-25

### Corrigido

- **Variáveis do Mercos documentadas passam a chegar ao container** `MERCOS_DE` e `MERCOS_ATE` foram criadas no `.env.example` e lidas pelo worker, mas **não** estavam no `docker-compose.prod.yml` — o `.env` da VPS dizia `01/01/2026` e `echo $MERCOS_DE` dentro do container respondia vazio. A recuperação de período simplesmente não acontecia. As duas entraram no compose, e um gate novo reprova a suíte quando uma `MERCOS_*` documentada no `.env.example` não é entregue ao container: env documentada e env entregue não podem divergir, porque a distância entre as duas é um recurso que não existe.

- **O prompt mestre (a lei) ganha gate em vez de depender de alguém lembrar** O verificador de integridade existia, mas não rodava em gate nenhum — e foi assim que o backlog passou a acusar "hash inválido" por semanas quando o prompt estava íntegro: comparava-se o `sha256sum` do arquivo cru (`c37217c4…`) com o hash do corpo normalizado (`ee40a0a2…`), que remove heading, negrito e linha vazia. Mediado: `ok: prompt íntegro — 370 linhas`. O gate novo reprova a suíte se uma palavra, um número ou a ordem das seções mudar, e tem o controle que impede o teste de passar por vacuidade (mudar uma palavra muda o hash; reformatar heading não muda). O registro **não** foi regravado: regravar para "consertar" divergência seria falsificar a lei.

## [2.0.7] — 2026-11-25

### Corrigido

- **Recuperação operacional pode forçar o período da coleta do Mercos** `MERCOS_DE` e `MERCOS_ATE` (DD/MM/AAAA), quando preenchidos juntos, substituem a janela derivada do último pedido importado — é o que permite buscar pedidos antigos sem alterar o fluxo normal. A execução registra `recuperacao_periodo` com as duas datas. Vazio no dia a dia; as variáveis devem ser removidas do `.env` depois do backfill.

## [2.0.6] — 2026-11-25

### Corrigido

- **Promoção da tag `stable` tenta de novo quando o registro ainda não serve a imagem** A `v2.0.5` falhou em `promover-stable` com `ghcr.io/spiesdan/nexus-ocr:2.0.5: not found` minutos depois de a imagem ter sido publicada — as outras cinco já tinham sido reapontadas. Reexecutar o job, sem mudar nenhuma linha, passou: é propagação do registro, não defeito de build. Agora a promoção tenta cinco vezes com espera crescente e só falha quando a tag realmente não aparece. Sem isso, `stable` fica na versão anterior — e quem instala no default (ou roda `update.sh --to stable`) recebe código velho sobre banco já migrado.

## [2.0.5] — 2026-11-25

### Adicionado

- **O dono da instalação vê quem está pagando e quem não está** Existia a tela de cobrança do próprio tenant, e não a da instalação: para saber
  quais organizações tinham assinatura viva, quais estavam em atraso e quais nunca
  assinaram, era preciso abrir tenant por tenant. Agora `/admin/billing` lista
  todas — situação, valor do plano, próximo vencimento, última cobrança e a ação
  (portal ou criar assinatura) — com quatro contagens no topo e a diferença
  visível quando alguma organização está em estado não verificado.

  A lista lê o banco local e diz há quanto tempo foi sincronizada: o Stripe é
  chamado só no clique da ação, nunca organização por organização. Numa instalação
  sem Stripe configurado a tela abre e explica isso numa faixa, com as ações
  desativadas — não vira erro nem lista vazia. E organização que tem cliente no
  Stripe mas cuja assinatura nunca foi lida aparece como **não verificada**, nunca
  como "sem assinatura": ausência de leitura não é inadimplência.

### Corrigido

- **Tag publicada volta a postar no Discord (o dry-run virou padrão por engano)** A `v2.0.4` subiu sem post. O disparo manual usa `inputs.postar`, que é **vazio** quando o gatilho é a tag — e `${POSTAR:-nao}` caía no modo de diagnóstico. O default passou a ser `sim`, e só o disparo manual escolhe `nao`. É o terceiro modo de falha do mesmo aviso: sem gatilho (1.72.1/2.0.0), delimitador errado (2.0.2), `403` do `urllib` (2.0.3) e default errado (2.0.4) — cada um deixou o canal sem a versão.

## [2.0.4] — 2026-11-25

### Corrigido

- **Aviso no Discord posta por curl e confere o webhook antes de culpar o canal** Na `v2.0.3` o workflow rodou, montou a mensagem (467 bytes) e o Discord respondeu `403 Forbidden` — com `urllib` do Python. O mesmo webhook responde `204` de fora, e `403` sem corpo não se diagnostica. O POST passou a ser por `curl`, com User-Agent declarado, e resposta fora de 2xx imprime o corpo (token inválido, canal removido, rate limit) e falha em vermelho — aviso que falha calado foi o que custou três versões sem post.

  O workflow também ganhou disparo manual com `postar=nao`: imprime a mensagem e confere o webhook com GET, provando conectividade sem cortar release nem poluir o canal.

## [2.0.3] — 2026-11-25

### Corrigido

- **Aviso no Discord usa arquivo em vez de heredoc e não perde mais a mensagem** O workflow do aviso falhou na primeira tag que pegou (`v2.0.2`) com `Matching delimiter not found 'FIM'`: a seção do CHANGELOG não termina com quebra de linha, então o `echo "FIM"` colou na última linha do conteúdo. A mensagem agora é lida de arquivo, sem delimitador para errar, e mensagem vazia não posta nada em vez de postar vazio.

## [2.0.2] — 2026-11-25

### Adicionado

- **Toda tag publicada avisa o Discord automaticamente** O aviso de versão nova dependia de alguém rodar um script local — e quando ninguém lembrava, a versão subia calada (foi o caso da 1.72.1 e da 2.0.0). Agora a própria tag `v*` é o gatilho: o workflow monta a mensagem a partir da seção do CHANGELOG e posta no webhook configurado em secret. Falha no post não derruba a release — canal fora do ar não pode impedir a publicação de uma correção.

### Corrigido

- **Criação de carga aceita pedido que já viajou e remoção não deixa furo na sequência** A criação de carga passou a usar a mesma regra do índice parcial: só `na_carga` e `em_rota` ocupam o pedido. Pedido de carga concluída volta à fila e pode ser embarcado de novo; pedido em carga ativa continua com 409. Tirar um pedido da carga agora apaga e renumera os demais na mesma transação, sem deixar sequência 1,3.

- **Job do aviso no Discord declarado no mapa de gatilhos** O workflow novo (`discord-release.yml::avisar`) entrou sem linha em `GATILHO_ESPERADO`, e o gate que impede job de entrega de ser desligado em silêncio reprovou a suíte. Entrada acrescentada com `condicao: null` (roda sempre que a tag existe) e o efeito escrito: sem ele, a versão sobe calada — foi o que aconteceu com a 1.72.1 e a 2.0.0.

- **Billing lê o plano do contrato, publicação atualiza o estado e pendência não repete UF** A tela de cobrança mostra o plano vindo da API (nome, valor, moeda e periodicidade), não mais "plano não configurado". Publicar a rota atualiza selo, data e versão na hora, sem recarregar, e salva a ordem no mesmo gesto. A pendência fiscal não lista "cidade/UF" e "UF" como duas coisas.

## [2.0.1] — 2026-11-25

### Corrigido

- **Navegação por ruas volta a usar o OSRM público por padrão** O padrão de `OSRM_URL` voltou a ser `https://router.project-osrm.org`, como era antes da 2.0.0 — sem configurar nada, a cabine volta a desenhar rotas pelas ruas. Instalações que quiserem evitar terceiros podem apontar a variável para um OSRM próprio já existente. Ficam os aperfeiçoamentos anteriores: timeout de 5 segundos com erro nomeado, falha de rede visível e a contingência Maps/Waze.

## [2.0.0] — 2026-11-25

### ⚠️ Requer atenção

- **Roteamento de ruas exige OSRM próprio; comprovante sem conexão é registrado com motivo** Configure seu próprio OSRM (ou aceite Google Maps/Waze) antes de usar rotas por ruas nesta instalação.

### Adicionado

- **Cabeçalho da carga diz a próxima ação, Resumo vira página e Nova carga tem 3 passos** As subtelas da carga passam a mostrar no cabeçalho a próxima ação, com um só botão em destaque. A raiz continua Paradas; Resumo vira a primeira página da navegação. Nova carga passa a ter três passos (Pedidos, Equipe, Revisão) sem perder a seleção ao voltar.

- **Despacho mostra exceções com link filtrante e Nova carga mostra prontidão** O topo da expedição diz o que exige ação agora (atenção, localização, escala, prontas para sair), com contagem que já filtra a lista. Nova carga mostra o que está pronto, o que é aviso e o que bloqueia. A placa passa a ser validada e sugere combinações recentes, sem criar tabela de frota.

- **Cabine oferece Google Maps e Waze quando a rota não carrega** Quando a parada tem coordenada, a cabine mostra links oficiais para Google Maps e Waze em nova aba, com texto explicando que são alternativas se o mapa não carregar. Sem coordenada, nada aparece. A entrega continua sendo registrada na cabine.

### Alterado

- **Roteamento de ruas exige OSRM próprio; comprovante sem conexão é registrado com motivo** O OSRM público deixou de ser padrão. Sem `OSRM_URL`, a rota responde "roteamento não configurado — use Google Maps ou Waze" e nenhuma requisição sai para terceiros. Timeout de 5 segundos vira erro nomeado em vez de espera indefinida. Configure `OSRM_URL` no `.env` da VPS (runbook em docs/runbooks/geodados.md) para voltar a ter ruas.

  Na cabine, sem conexão a foto do comprovante não é aceita: o desfecho entra na fila com o motivo "Foto precisa de conexão — desfecho registrado sem foto". Foto continua disponível pelo endpoint de proof quando houver sinal.

### Corrigido

- **Checkout reusa o cliente do Stripe e não cobra duas vezes** O checkout passa a enviar o `customer` já vinculado à organização, em vez de deixar o Stripe criar outro. Quando existe assinatura ativa, em trial ou em atraso, a rota devolve 409 e aponta o portal — nenhuma sessão é criada. A chave de idempotência passa a derivar de organização, preço e janela curta, então dois cliques seguidos devolvem a mesma sessão.

- **Inventário de subtelas acompanha as telas novas da Expedição** O gate `subtela-tem-nome` compara o inventário versionado com o produto de agora por CONTAGEM de telas e subtelas. As páginas novas da Expedição (resumo e a criação em três passos) mudaram a contagem e o artefato ficou descrevendo um produto que não existe mais — reprovando a release. Regenerado com o extrator (`162 telas · 88 abas · 78 modais · 12 gavetas · 0 sem título`).

## [1.72.1] — 2026-11-24

### Corrigido

- **Vencimento da assinatura deixa de ser apagado quando o Stripe muda o campo de lugar** O período da assinatura passou a ser lido do topo ou, nas versões novas da API, do primeiro item — o mesmo leitor serve para a tela e para a reconciliação. Quando o Stripe não devolve o vencimento em nenhum dos dois lugares, a reconciliação mantém o valor local em vez de gravar NULL. A resposta do cron agora lista o que impediu uma divergência de ser corrigida.

- **Tela de cobrança volta a consultar o Stripe** A rota chamava `/customers/{id}/subscriptions?status=all`, mas as versões novas da API do Stripe recusam `status` nesse caminho (400 "Received unknown parameter: status") — e a tela de cobrança exibia "não conseguimos consultar o Stripe" com a chave e a rede funcionando. A listagem passou para `/subscriptions?customer=...&status=all`, que é o caminho que aceita o filtro. Medido em produção com a chave real: 200 com a assinatura.

## [1.72.0] — 2026-11-24

### Adicionado

- **Billing do tenant mostra assinatura real e ações de pagamento** A tela de billing sai do placeholder e passa a mostrar plano, valor, moeda, vencimento e avisos D-3/D-2/D-1 vindos da API. Há ações de checkout e portal, estados de pendente/suspensa/sem Stripe, e nenhum dado de cartão ou confirmação local de pagamento.

- **Coletor aceita buscar pedidos antigos por número** O filtro de data da listagem do Mercos não funciona. O coletor passa a aceitar `--numeros 16387,16389,...` e abre o detalhe somente desses números, com o mesmo parser de sempre — é o que permite responder se pedidos antigos ficaram de fora sem varrer 12 horas de scraping.

- **Plano SaaS passa a morar no banco, com R$ 1.699,00 e descrição definidos pelo dono** O plano Nexus (R$ 1.699,00, BRL, mensal, "Servidor, hospedagem, domínio e inteligência artificial") nasce no banco, não em código. Enquanto não há Price casado, a tela e o endpoint leem esses valores do banco. Quando `billing_plans.stripe_price_id` for preenchido, valor e descrição vêm do Stripe. A virada para live continua exigindo duas decisões explícitas no `.env`: `STRIPE_TEST_MODE=false` e `STRIPE_LIVE_CONFIRMADO=sim`.

- **Sentinel agora antecipa nota que vai falhar e corrige UF quando é determinístico** Duas regras novas olham o pedido antes da emissão: uma roda a mesma montagem do destinatário usada pela nota e aponta pedido faturável parado por endereço incompleto; outra encontra cidade/UF que não resolve no IBGE. Quando o município existe em uma única UF, um job separado corrige a UF com auditoria antes/depois. Quando há homônimo (Irati, PR e SC), nada é tocado — a ocorrência pede decisão humana.

### Corrigido

- **Worker do mapa da expedição acompanha a versão do MapLibre** O bump automático levou o `maplibre-gl` para 6.19 e o worker servido em `public/` ficou na versão anterior — o teste que compara byte a byte com `node_modules` reprovou e travou a release. O worker foi atualizado para a 6.19.0, que é a versão que o lockfile já resolve — o arquivo é asset vendorizado e precisa bater byte a byte com a instalada, senão o worker sobe, recebe mensagens de outro protocolo e não responde.

## [1.71.0] — 2026-11-24

### Adicionado

- **Cobrança SaaS ganha assinatura, checkout, portal, webhook e avisos de vencimento** A assinatura exibida passa a vir do Stripe, nunca de valor fixo. Checkout e portal são criados no Stripe com o tenant resolvido da sessão, e o webhook valida a assinatura sobre o corpo bruto, guarda o evento por id e recusa evento fora de ordem. Avisos D-3/D-2/D-1 são persistidos por fatura e um cron diário compara o estado local com o Stripe. Stripe fora vira verificação com retry — nunca "pago" e nunca suspensão sem fatura vencida confirmada.

### Corrigido

- **Testes de YAML voltam a rodar com a versão 4 da biblioteca** O bump automático para `js-yaml` 5 quebrou o parse dos workflows: `workflows-fazem-parse` passou a reprovar `apk.yml`, `ci.yml` e `e2e.yml` como "YAML inválido". A v5 mudou a superfície da API usada pelo teste, e o bump foi mergeado sem que a suíte pegasse — o job de release reprovou e travou a publicação. Volta para a v4, que é a versão em que o teste foi escrito.

- **Webhook do Stripe usa o verificador de assinatura reconhecido pelo gate** A verificação HMAC do webhook do Stripe passou a usar o helper compartilhado `verifyInboundSignature`, o mesmo nome reconhecido pelos gates de service role e de suspensão. A checagem continua sobre o corpo bruto, com tolerância curta e comparação em tempo constante — nenhuma autorização foi afrouxada.

## [1.70.1] — 2026-11-24

### Corrigido

- **Pedido que já viajou volta a poder entrar em nova carga** A tela de pedidos disponíveis e a validação de inclusão olhavam **qualquer** linha de `shipment_orders` para dizer que um pedido "já está em outra carga" — enquanto o índice único do banco é parcial e só considera `na_carga` e `em_rota`. Resultado: pedido entregue numa carga antiga desaparecia da lista e a inclusão devolvia 409 para sempre. Agora as duas consultas usam os mesmos estados do índice: entregue, devolvido ou cancelado não ocupa, e o pedido pode ser embarcado de novo.

- **Busca de pedidos filtra a lista e expedição vira três páginas** A busca do painel passa a mostrar só os resultados, o número exato vem primeiro e a seleção fica visível (checkbox, linha marcada, contador e ação com quantidade). A ficha da carga agora tem três páginas reais — pedidos/paradas, rota e fechamento — com links marcando a atual; a seleção não sobrevive à troca de página.

## [1.70.0] — 2026-11-24

### Adicionado

- **Catalogo de produtos em PDF com previa real e download** Uma entrada em Vendas abre o catalogo em PDF. A configuracao garda por tenant
  a selecao de produtos, a ordem revisada das categorias e uma logo propria
  (distinta da logo do tenant), com validacao de tipo e tamanho.

  A previa mostra o PDF real gerado no servidor, o mesmo buffer do download.
  O documento tem capa, sumario com numero de pagina calculado, paginas por
  categoria e contracapa so com dado empresarial revisado. Nenhum preco entra
  no gerador.

  Nada a fazer na VPS.

## [1.69.1] — 2026-11-24

### Adicionado

- **Pedidos do Mercos ganham selo de origem na lista e na ficha** Pedidos vindos do ERP mostram "(Mercos)" ao lado do status, com ícone decorativo. Pedido local não mostra nada. O selo diz a origem; o número do Mercos continua aparecendo só onde difere do interno.

### Corrigido

- **Atualização não devolve mais a numeração local para 900 mil** O apêndice da 0344 no `baseline.sql` forçava `ultimo_numero = greatest(ultimo_numero, 900000)` em toda aplicação. Depois que a série passou a nascer em 70.000, cada `update.sh` empurrava o contador de volta para 900.000 — e o próximo pedido local nasceria 900001. O apêndice sai, a 0350 passa a ser idempotente em três estados (instalação fresca, já migrada e com números altos) e um invariante aplica o bloco duas vezes seguidas provando que o contador fica em 70006.

## [1.69.0] — 2026-11-24

### Adicionado

- **Reconciliação do Mercos passa a rodar sozinha todo dia, sem importar por conta própria** O zero ausentes deixou de valer só para a rodada feita à mão: um tick diário às 21:00 UTC enfileira a coleta do censo e a comparação no worker do Mercos. A tela passa a mostrar o resultado da última rodada, incluindo quando ela estiver incompleta. A reconciliação continua sem `--aplicar` — detectar e mostrar é obrigação do sistema, importar é decisão do dono.

### Alterado

- **Série local dos pedidos passa a começar em 70.000** A série anterior (900.000) era grande demais. Com o Mercos em cerca de 19.732 pedidos e crescendo cerca de 500 por mês, começar em 70.000 dá cerca de oito anos de folga antes de alcançar a faixa do ERP. Os seis pedidos que tinham saído em 900001–900006 viram 70001–70006 — não têm nota fiscal, só o vínculo com o Mercos, que permanece. Os pedidos antigos de vendedor não são tocados.

### Corrigido

- **Reconciliação usa numero_mercos como identidade e não confunde nome mudado com colisão** O classificação virava quase todo pedido antigo em colisão porque comparava o nome do cliente, que muda com o tempo. Agora a ordem é: linha com `numero_mercos` igual ao número do Mercos é importado; sem ela, número ocupado por pedido local é colisão; sem nenhuma das duas, é ausente. Pedido sem detalhe coletado fica classificado como sem detalhe e não entra na conta de ausente nem de verificado.

- **Tela de pedidos do Mercos que ficaram de fora removida** Por decisão do dono, a página e a entrada "Ficaram de fora" saem da lista de Pedidos. A rota GET /api/v1/mercos/colisoes, a tabela mercos_colisoes e a reconciliação no cron continuam: o registro permanece, só a superfície foi removida.

## [1.68.1] — 2026-11-24

### Corrigido

- **Endereço do cliente volta a ser lido da ficha do Mercos** O enriquecimento da 1.68.0 abria a ficha do cliente mas só salvava o CEP: o leitor esperava campo rotulado ("Rua: ...") e a ficha real entrega o endereço em três linhas seguidas — `AVENIDA X 357 - BAIRRO`, `CEP 89580-000`, `CIDADE - Estado`. Agora ele ancora no CEP, lê o vizinho de cima e o de baixo, e converte o estado por extenso para UF. Medido na ficha real: 20 de 20 lidos com rua, número, bairro, CEP, cidade e UF.

## [1.68.0] — 2026-11-24

### Adicionado

- **Endereço do cliente do Mercos passa a vir da ficha dele, sem apagar cadastro corrigido** O bloco do cliente no pedido não traz rua, número, bairro nem CEP — só a ficha do cliente traz. O coletor agora busca o cliente pelo documento e lê o endereço na ficha, guardando o resultado por 30 dias para não repetir a consulta. A gravação só preenche campo vazio: se o operador corrigiu o cadastro, o ERP nunca desfaz. A leitura falha não impede o pedido de entrar.

- **Tela mostra se a verificação do Mercos terminou** A tela de colisões passa a dizer se a conferência foi completa: "nenhum pedido ficou de fora" só aparece quando a verificação terminou com zero ausentes. Cobertura incompleta é avisada em âmbar, com a explicação de que a próxima execução termina.

### Corrigido

- **Expedição mostra os quatro filtros e limpa a cabine do motorista** Lista: os filtros de veículo e motorista voltam a aparecer quando a atribuição está no cadastro da carga. Cabine: um nome só para "Entregue", sem valor em dinheiro no cartão, aviso de sincronização com botão Atualizar e texto maior; na lista do entregador, um seletor a menos que duplicava os cartões.

## [1.67.0] — 2026-11-23

### Adicionado

- **Tabelas da cobrança SaaS preparadas (sem comportamento ainda)** Criamos as oito tabelas `billing_*` (cliente, assinatura, fatura, checkout,
  avisos D-3/D-2/D-1, eventos do webhook, verificações pendentes e
  suspensão/reativação) com RLS de leitura por organização e escrita só por
  service role. Nenhuma rotina usa estas tabelas ainda: plano, valor e vencimento
  continuam decisão comercial pendente. Nada muda para quem usa a instalação.

- **Tela dos pedidos do Mercos que ficaram de fora** Pedido do Mercos que não entrou por número já usado aparece agora numa tela ao lado da importação, com os dois clientes nomeados, valor, data, estado e ação para importar com número local. Lista vazia é boa notícia; erro tem botão de tentar de novo.

- **Reconciliação do Mercos declara o que verificou antes de dizer "zero ausentes"** A reconciliação agora grava quantos números a lista do Mercos tinha e quantos foram realmente lidos. Linha truncada é contada, nunca descartada em silêncio. Se o censo estiver incompleto, a rodada sai marcada como "não verificado" com o motivo — só uma rodada completa com zero ausentes autoriza dizer que nenhum pedido ficou de fora. O resumo aparece na tela de colisões, no mesmo endpoint.

### Alterado

- **Nota fiscal usa o endereço do pedido quando falta no cadastro** Endereço do Mercos agora é lido do pedido quando o cadastro do cliente está vazio. O parser só aceita o formato conhecido e devolve vazio quando não dá para separar com segurança. A tela mostra "veio do pedido — confira" e oferece salvar no cadastro, para a próxima nota não repetir o trabalho.

- **Expedição conta cada pedido uma vez e bloqueia entrega sem endereço** A faixa de situação contava o mesmo pedido em duas células e o cartão de concluídas mostrava paradas de carga em rota. Agora a contagem é uma partição feita no servidor: um pedido pertence à situação da sua carga, e só quem não está em carga entra em "aguardando embarque". Na cabine do motorista, "Entregue" não aparece quando o endereço é desconhecido — no lugar dele está "Corrigir endereço aqui", que abre um campo na própria tela, salva e libera a entrega sem mandar o motorista para outro lugar.

- **Pedido mostra o número do Mercos quando ele é diferente do interno** Quando o número do Mercos difere do número interno, a lista, a ficha e a expedição mostram os dois — o interno em destaque e "Mercos 19669" como referência. Quando são iguais, aparece um só. A busca passa a aceitar o número do Mercos.

## [1.66.0] — 2026-11-23

### Adicionado

- **Núcleo da cobrança SaaS do Nexus entra em modo de teste** O sistema já sabe impor a suspensão por assinatura vencida no **backend** (não
  só na tela), com gate no `resolveActiveOrg`, no `requireRole` e no proxy `/app/*`,
  allowlist exata para cobrança/suporte/saída e kill-switch que devolve o acesso
  sem apagar o estado registrado. A máquina de avisos D-3/D-2/D-1 também existe,
  sem reenvio retroativo e sem duplicar etapa. Chave `sk_live_` derruba o boot:
  esta fatia **não cobra ninguém** — plano, preço e vencimento ainda são decisão
  comercial pendente. Nenhum deploy nesta entrega.

### Alterado

- **Expedição abre no modo certo — montagem ou operação** A mesma página tentava servir montar e rodar uma carga, com quatro etapas que repetiam destinos. Agora o status decide: em montagem, o operador vê primeiro o que já está na carga, depois adiciona pedidos e sai; em rota/concluída, vê a próxima parada, mapa e ordem juntos e fechamento no fim. O cabeçalho tem só uma ação principal e um menu "…", e não há mais numeração repetida.

### Corrigido

- **Tenant suspenso por cobrança deixa de operar as APIs do tenant** O gate de suspensão passou a cobrir também `/api/v1/*` no proxy e a resolver
  organização ativa: tenant com assinatura vencida e `suspended_reason='billing'`
  recebe 403 na API (ou é redirecionado na UI), inclusive em handlers que usam
  service role sem `requireRole`. Cobrança, suporte, logout, health e auth seguem
  na allowlist exata; o kill-switch devolve o acesso sem apagar o estado. A RPC
  de suspensão só é chamada quando a org já está marcada como suspensa por billing
  — requests saudáveis não pagam round-trip.

## [1.65.2] — 2026-11-23

### Alterado

- **Expedição vira um workbench de quatro etapas** A ficha da carga e a rota deixaram de ser abas: pedidos e paradas, mapa e ordem, planejar e publicar, e fechamento agora vivem numa mesma página com âncoras. O painel de pedidos disponíveis substituiu o diálogo, com busca, filtros, seleção múltipla, pedidos já em outra rota desabilitados e estados de carregamento/erro/vazio. No planejamento, a ordem salva e a sugerida têm selo próprio, os avisos podem ser revisados e a proposta pode ser descartada sem tocar nos pedidos. No celular, o mapa virou um bloco "Abrir mapa" em vez de aba.

## [1.65.1] — 2026-11-23

### Adicionado

- **Specs E2E da retomada de campanha com bloqueios declarados** Sete specs cobrem multi-campanha, retomada e follow-up de 48h. Uma prova o
  matching sem case/acento da campanha 3a0909d6; seis ficam fixme com o motivo:
  sem call site de envio, sem tick de follow-up e sem WABA de teste. Nenhuma
  simula sucesso de envio pela Meta.

  Nada a fazer na VPS.

### Corrigido

- **Lista do Inbox não filtra mais 2 mil conversas uma a uma** A policy de SELECT de `conversations` chamava duas funções com colunas da linha
  por candidata. Em produção, com 2.162 conversas, o banco removia 2.138 uma a uma
  do filtro: **929 ms** de RLS contra 3,8 ms sem ela. A policy agora expressa o
  MESMO escopo (membro ativo, papel amplo, `visibility_mode`, canais permitidos)
  com subqueries resolvidas uma vez e comparações diretas nas colunas — o plano
  local passou de `Seq Scan`/26,5 ms para `Index Scan`/11,8 ms, com 897 → 707 buffers.
  Nenhum índice novo; as telas e a RLS continuam iguais.

## [1.65.0] — 2026-11-23

### Adicionado

- **Painel de gastos no detalhe da campanha com Lancamento manual de midia** A ficha da campanha mostra orcado (prospeccao + midia) contra gasto real
  (prospeccao medida + midia lancada), com percentual, estado do guard e proximo
  passo. Gerentes lancam, editam e excluem midia com auditoria; viewers so leem.
  O historico traz os ultimos cinco lancamentos e a tela diz explicitamente que
  midia e lancamento manual ate existir Marketing API.

  Nada a fazer na VPS.

### Corrigido

- **Uma leitura de auth por request na lista do Inbox** A lista do Inbox lia a autenticação duas vezes na mesma request. Agora a
  identidade é resolvida uma única vez e reaproveitada no caminho da rota — sem
  mudar o que a pessoa vê nem as permissões aplicadas.

- **Sentinel e painel voltam a ver a série de API (RPC devolve array)** `fn_slo_api_resumo` é `returns table(...)`: o `supabase.rpc()` devolve um ARRAY
  de linhas. Os dois leitores liam o dado como objeto, então `total` virava 0 —
  com 267 amostras e p95 de 2660 ms em produção, o detector
  `plataforma.slo_estourado` nunca abria ocorrência e a tela dizia "sem
  histórico". Agora uma função única normaliza array/objeto e os dois leitores a
  usam. Testes dirigidos com os números medidos provam total 267 no painel e na
  coleta, e ocorrência de latência **crítica** no detector.

## [1.64.0] — 2026-11-23

### Adicionado

- **Specs de expedicao para GPS sem sinal, fila offline e cabine em 390px** Três specs cobrem a expedição: GPS ausente/desatualizado (nunca "online"),
  fila offline com retry/idempotência/conflito (com bloqueio declarado onde é
  preciso aparelho real) e cabine em viewport 390 com as abas do workbench.

  Nada a fazer na VPS.

- **Inbox mostra quando, por quê e o resumo do handoff** Quando a IA entregava a conversa, o atendente não via no cabeçalho quando isso
  aconteceu, o motivo nem o resumo durável — precisava abrir o CRM. Agora o painel
  de handoff traz essas três informações no cabeçalho da conversa.

- **Empresa em varias campanhas, retomada por preset e follow-up de 48h** Uma empresa pode entrar em varias campanhas. A exclusividade da 0277 virou
  membrosia (`prospecting_campaign_prospects`); continuam unicos o envio por
  campanha e o espacamento por numero via pacing_ledger.

  Empresa nunca contatada recebe o template Meta escolhido; empresa ja contatada
  recebe o texto de retomada vindo de preset configuravel - nunca texto de marca
  no codigo. Apos o envio inicial, um follow-up e agendado 48h depois somente se
  nao houve resposta, com cancelamento em opt-out, conversa encerrada ou prospect
  excluido. Fora da janela de 24h da Meta, texto livre e rejeitado: a retomada
  usa template aprovado ou fica bloqueada com motivo nomeado.

  Nada a fazer na VPS.

- **Endpoint dos orcamentos parados do Mercos com idade e proximo passo** GET /api/v1/commercial-orders/orcamentos-parados devolve, no recorte
  origem=mercos e status=rascunho, numero, cliente, valor, idade em dias e um
  proximo passo por linha. A regua de idade vem de organizations.settings com
  padrao de 60 dias, nunca de numero escondido na tela.

  O recorte que separa as medicoes de 119 e 124 orcamentos esta registrado no
  documento 66: 124 e o total; 119 e o subconjunto criado pelo Mercos que
  ninguem da equipe abriu.

  Nada a fazer na VPS.

- **Exportacao CSV da fila de orcamentos parados** GET /api/v1/commercial-orders/orcamentos-parados?formato=csv exporta a MESMA
  fila da tela, com numero, cliente, valor, idade, limite, proximo passo e total.
  Nao e uma segunda consulta nem planilha morta: cada linha leva sua acao.

  Nada a fazer na VPS.

- **Relatorio mensal de gastos da campanha com exportacao CSV** GET /api/v1/prospecting/relatorio-gastos mostra, por campanha e no mes corrente,
  orcamento (prospeccao + midia), gasto real de prospeccao e midia lancada
  manualmente. O mesmo guard de 80/100% decide o estado e o proximo passo.
  O parametro formato=csv devolve a mesma visao em planilha.

  Sem tabela nova: os dados ja existiam nas colunas da campanha, em
  prospecting_searches e em prospecting_campaign_spend.

  Nada a fazer na VPS.

### Corrigido

- **Dashboard avisa quando o mês não tem vendas** Num mês sem vendas, o painel desenhava um gráfico zerado sem dizer que aquilo
  era ausência de dado. Agora um estado vazio nomeia a fonte (as vendas do mês)
  e aparece acima do gráfico, que continua na tela para manter a troca de mês.

- **Crons fatiados para não estourar a URL do PostgREST** Os nove `.in()` sem teto que ainda rodavam em cron (Meu Dia: notas, itens de
  carga, nomes de contatos/pedidos, pedidos e cidades; recover-stuck-messages:
  marcação de mensagens e fechamento de avisos; sync-model-catalog: depreciação)
  passaram a ir em blocos de 100 via `lib/db/por-fatias.ts`. Um erro em qualquer
  bloco reprova a rodada com a mensagem original — sem "sucesso parcial". Fica
  fora desta fatia o único sítio restante, `timeline-query`, que não é cron.

- **Inbox avisa quando está mostrando o que já carregou** Quando o canal em tempo real não conectava, a lista do Inbox continuava legível
  com dados do cache — sem dizer que aquilo não era o estado ao vivo. Agora um selo
  discreto aparece acima dos filtros nesse caso, usando o estado do canal que a
  própria tela já expunha.

- **Atualização aplica o schema em uma transação só** No aborto da 1.63.0, o `update.sh` rodava o baseline statement por statement: a
  migration 0334 falhou e a 0335 já tinha sido commitada, deixando o schema à
  frente do código sem ninguém perceber. O passo de schema de `update.sh` e
  `deploy.sh` agora roda com `psql -1` (`--single-transaction`): qualquer erro
  desfaz tudo e a atualização para antes de trocar as imagens. A mensagem continua
  apontando `psql:<stdin>:<linha>: ERROR: ...`. Não há `CREATE INDEX
  CONCURRENTLY`, `VACUUM` nem `CREATE DATABASE` no baseline, então `-1` é viável
  sem exceção.

- **Último .in() sem teto da varredura foi fatiado** `lib/leads/timeline-query.ts` buscava todos os agentes da timeline num único
  `.in("id", agentIds)` — com centenas de atores diferentes a URL podia estourar
  (414) e a timeline perdia os nomes. A leitura agora usa `lib/db/por-fatias.ts`
  (blocos de 100), o mesmo helper dos nove sítios de cron corrigidos antes.
  Fecha a dívida declarada no doc `51`: **10 de 10** sítios sem teto corrigidos.

## [1.63.1] — 2026-11-23

### Corrigido

- **Tabela de formas de pagamento nao colide com a legada de producao** A tabela nova da 0334 passa a se chamar commercial_payment_methods. Producao
  tem uma payment_methods legada (name/account_id/is_active, usada por sales)
  que nao existe no baseline; o create if not exist era ignorado e o indice em
  tipo quebrava o deploy da 1.63.0.

  Rotas, tela e testes apontam para o nome novo. Um invariante reaplica a 0334
  com a tabela legada presente e prova que as duas convivem.

  Nada a fazer na VPS.

## [1.63.0] — 2026-11-23

### Adicionado

- **Campanha com orcamento de prospeccao e de midia, simulacao e guard** Campanhas passam a ter orcamento proprio para prospeccao e para verba de midia.
  Na revisao da criacao, a tela mostra a faixa minimo/esperado/maximo da
  prospeccao, a estimativa de impressoes e cliques da midia e as premissas de CPM
  e CTR ao lado do numero — ajustaveis na propria tela.

  O guard avisa em 80% e bloqueia em 100% do orcamento da organizacao. Gerente
  pode liberar com motivo; a liberacao vai para a auditoria.

  Gasto de midia Meta e LANCAMENTO MANUAL ate existir Marketing API. Nada e
  importado ou inferido: a tela diz isso, e a tabela guarda autor, data e
  observacao do lancamento.

- **Formas de pagamento e prazos configuraveis por organizacao** Forma de pagamento (meio + codigo tPag da tabela oficial da NF-e) e prazo de
  vencimento deixam de ser a mesma lista fixa de tres valores. A tela em
  Configuracoes permite adicionar, renomear e desativar ambos, com auditoria de
  gerente. O criador de pedidos usa os prazos ativos da organizacao.

  Nada a fazer na VPS: a migration 0334 e idempotente e entra no baseline.

- **O painel passa a dizer qual versão da rota o motorista aplicou** Duas colunas aditivas em `shipments` (`0336`) guardam `rota_versao_confirmada` e
  `rota_confirmada_em`, escritas pelo aceite no aparelho com CAS na versão atual —
  se o painel mudou a rota enquanto o motorista decidia, o aceite recusa 409 em vez
  de confirmar uma sequência que não existe mais. O roteirizador mostra
  "confirmada na versão N às …" ou "motorista ainda na versão anterior".

- **Cabine mostra o último sync e a política da foto offline** A cabine do entregador agora mostra “Última sincronização às HH:MM”, quantas
  pendências ainda existem na fila e, sem rede, “sem conexão — a fila segue no
  aparelho”. O horário só é gravado quando a fila realmente enviou desfechos. A
  foto de comprovante continua exigindo conexão, mas isso agora está dito na tela
  e no aviso: o desfecho é registrado offline, a foto é anexada quando o sinal
  volta (ela não entra no outbox).

### Alterado

- **Botao da ficha do pedido agora diz Editar pedido** O botao da secao de produtos dizia "Adicionar produto ao pedido" e abria so a
  edicao de itens. Agora diz "Editar pedido" e abre tambem a edicao de detalhes
  (condicao, transportadora, endereco e observacoes) na mesma visita.

  Os dois "Salvar" continuam separados de proposito: o PATCH de itens e atomico
  (DELETE + INSERT + recalculo) e o de detalhes e outro PATCH. Junta-los num so
  botao deixaria total velho com item novo se uma das duas metades falhasse.

  Nada a fazer na VPS.

- **Inventario de rotas recontado, com as 21 entradas nomeadas** O inventario vivo tem 440 arquivos route.ts em app/api, contra 419 no baseline
  de 17/11. O gerador agora compara uma lista versionada de caminhos e publica o
  delta por area: Sentinel (13), offline/device (5), observabilidade (2),
  contatos (2), Laya (1) e cron (1).

  Nada a fazer na VPS.

- **Workbench de expedição no mobile em abas Pedidos, Mapa e Planejamento** No aparelho, o workbench de expedição deixou de empilhar Pedidos, Mapa e
  Planejamento em uma coluna só: agora são abas, com a mesma informação e medição
  em 390 px e 1440 px (claro/escuro). Nenhuma capacidade nova — o que já existia
  passa a caber na tela do celular sem rolagem cega.

### Corrigido

- **Falha do geocodificador não apaga mais o pino do endereço** Na regeocodificação, quando o provedor devolvia `estado: "erro"`, o patch
  gravava `latitude: null`/`longitude: null` e o pino válido que já estava no mapa
  desaparecia — falha de rede virava perda de dado. Agora a falha grava só o aviso
  (`geo_status`, `geo_em`, `geo_fonte`); a coordenada anterior fica intacta até uma
  regeocodificação bem-sucedida.

- **Painel diz quando o GPS do motorista está sem sinal, em vez de "online"** O mapa da expedição marcava a última posição do motorista sem dizer quando ela
  foi recebida — posição antiga parecia presença confirmada. Agora o painel mostra
  “Última posição às HH:MM” e, passado o limite, “sem sinal há N min”; sem posição,
  diz explicitamente que não recebeu nenhuma. O limite vem de
  `GPS_SEM_SINAL_MINUTOS` (padrão 15), e `PHOTON_URL` passa a ser declarado em
  `lib/env.ts` e nos dois templates de ambiente.

- **Criador de pedidos ganha o campo de informacoes fiscais da NF-e** O criador so oferecia "Informacoes adicionais", que vai para a observacao do
  pedido. O campo que a emissao usa como infCpl so existia na ficha de detalhes,
  entao a ordem de compra do cliente era digitada no lugar errado.

  O novo campo "Informacoes fiscais (NF-e)" fica ao lado das observacoes, entra
  no mesmo autosave e no payload de criacao, e aparece separado no resumo. Quando
  ele fica vazio, a emissao continua usando as informacoes adicionais como antes.

  Nada a fazer na VPS.

- **Reenviar mensagem com a mesma chave nao duplica o envio** POST /api/v1/messages agora le o header Idempotency-Key com o mesmo desenho das
  rotas fiscais: a chave e reivindicada antes do envio. Mesma chave e mesmo payload
  devolvem a mensagem original com o header Idempotency-Replayed; a mesma chave
  com payload diferente devolve 409. Sem header, nada muda.

  Nada a fazer na VPS.

- **NF-e avulsa leva o CPF do cadastro e todos os dados digitados** Ao escolher um cliente cadastrado na venda de balcão, a tela lia só a coluna
  cnpj. Clientes com CPF salvo apenas nos metadados do Mercos emitiam sem
  documento. O preenchimento passou a usar as mesmas funções do pedido:
  documentoDoCadastro e montarDestinatario, com o digitado vencendo o cadastro.

  A emissão mandava somente o grupo da venda avulsa e descartava o que estava em
  Dados adicionais. O payload agora mescla os extras montados com a venda e passa
  pela mesma pré-validação do pedido, mostrando pendências nomeadas antes de
  consumir número da SEFAZ.

  Nada a fazer na VPS.

- **Publicar rota deixa de habilitar o que o servidor recusaria** O botão “Publicar rota” agora aplica, no cliente, a mesma regra de separação de
  `iniciar`: se algum pedido ainda não foi separado/conferido, ele fica desabilitado
  e a tela diz quantos faltam. Antes o gesto era permitido e a API devolvia 422
  depois de a pessoa já ter confirmado a publicação.

- **Ordem da rota é gravada em uma transação só (atrás de flag)** Antes, PATCH /rota/ordem gravava N sequências e só depois subia `rota_versao`;
  uma falha no meio deixava sequência parcial com a versão antiga, e o motorista
  aplicava uma rota diferente da que o escritório viu. Agora `fn_salvar_ordem_rota`
  (0335) valida cobertura/separação antes de qualquer escrita, sobe a versão com
  CAS e grava as sequências na mesma transação: qualquer falha rollbacka os dois.
  A escrita fica atrás de `ROTA_ORDEM_ATOMIC=false` (padrão) — o dono liga depois
  de `test:db` verde. Nem `publicarRota` nem a API mudaram de comportamento sem a
  flag.

## [1.62.3] — 2026-11-20

### Corrigido

- **Seletor de empresa com nome acessível em 82 rotas** O seletor de empresa (`tenant-switcher`) aparecia para leitores de tela como um
  controle sem nome: o rótulo visível não iniciava o nome acessível e a inicial era
  `aria-hidden`, mas ainda entrava no `textContent`.
  Foram **163 violações sérias** em 82 rotas, medida **6 → 0** depois do conserto.

  O nome acessível agora começa pelo rótulo visível e a inicial decorativa sai do
  `textContent`. Nenhuma regra de negócio mudou.

  **Nada a fazer na VPS.**

- **Admin — inbox com filtros nomeados, linha legível e h1 estável** Os filtros do inbox não tinham nome acessível, a linha selecionada media
  1,55:1 no escuro e a conversa não tinha `h1` em nenhuma combinação. O texto de
  “somente-leitura” e o “Abrir tenant” também reprovavam contraste. Região de
  mensagens focável, alvos em 40 px e os botões do `StatusPage` idem.

- **Admin passa a ter piso de toque de 44 px em todas as telas da casca** Varredura de 22 rotas de admin (88 medições em build de produção, claro/escuro
  × 1440/390): 19 telas tinham alvos de 40–36 px, residual da régua anterior. O
  piso de 44×44 agora mora na casca (`data-admin-shell` + regra escopada), então
  vale para os filtros que ainda vão nascer. As 22 rotas mediram **0 alvos < 44**, com h1, overflow, axe, console e
  contraste limpos. Fora da casca, a primitiva `StatusPage` também subiu para
  44 px; `/admin/forbidden` foi remediado nos 4 contextos depois que o swap
  liberou (a primeira tentativa foi interrompida pela regra de máquina).

- **Conta suspensa — Sair encerra a sessao e contato ganha alvo de 44 px** O botao Sair da tela de conta suspensa era um link GET para /login: mostrava o
  formulario de entrada sem encerrar a sessao antiga. Agora e um formulario que
  chama a mesma Server Action de logout do menu do usuario, com POST medido e
  redirect para /login.

  O link de contato do operador, quando SUPPORT_EMAIL esta configurado, passou de
  139x17 para 147x44. As telas 403, 404 e 500 foram verificadas nos quatro
  criterios (acao que funciona, sem detalhe tecnico, texto proprio e alvo com nome
  acessivel) e nao precisaram de mudanca.

  Nada a fazer na VPS.

- **Matriz 41 fecha público/auth 25 de 25 — a tela de MFA foi medida** A matriz de cobertura dizia "aplicado" para `/login/mfa` sem nunca ter visto a
  tela: sem sessão parcial, a rota redireciona para `/login`, e a captura media a
  tela de login. A régua passou a exigir o **h1** de cada rota, e o item virou
  pendente com motivo.

  Agora ele foi medido de verdade: login com o admin do E2E parado **antes do segundo fator**. Nas quatro combinações (claro/escuro × 1440/390): h1
  "Verificação em duas etapas" confirmado, **0** textos abaixo do contraste mínimo,
  **0** overflow e **0** violação séria no axe.

  Com isso a §2.2 fecha **25 medidas + `/design` como exceção declarada**.

  Nada a fazer na VPS.

- **Links das telas de acesso medidos em 44x44 antes e depois** Sete links de cinco telas publicas (entrar, esqueci a senha, recuperacao,
  criar conta, voltar e politica de privacidade) tinham a altura do texto:
  17 a 20 px no celular. Ganharam area de toque de 44x44 com a mesma densidade
  de antes — o texto e o sublinhado nao mudaram.

  A medicao foi feita nas duas bases: antes e depois, claro/escuro x 1440/390.
  Nenhum dos sete links ficou abaixo de 44x44. As linhas da matriz 41 so foram
  fechadas com a medida anexa.

  Nada a fazer na VPS.

## [1.62.2] — 2026-11-20

### Alterado

- **Configurações com moldura consistente, salvamento visível e console limpo** O passe sistêmico de `/app/settings` mediu 16 caminhos × 2 temas × 2 larguras:
  HTTP 200 em todos, contraste AA sem reprovação, overflow zero e **4 → 0** erros de
  console; o salvamento passa a mostrar estado.

  **Nada a fazer na VPS.**

### Corrigido

- **Admin — alvo de toque do “voltar” na ficha de auditoria** O botão “Audit Log” media 99×32 px. Ganhou o piso de 40 px da casca, sem mudar
  o desenho; a ficha fica com zero alvos pequenos em 1440 e 390. Overflow,
  contraste, axe e console já estavam limpos.

- **Admin — configuração com filtros nomeados e contraste nos avisos** O filtro de período do uso não tinha nome acessível; o selo “Ativo” de
  platform admins e o aviso do Google reprovavam contraste no escuro (3,69:1 e
  3,92:1). A primitiva do campo de arquivo cresceu para 40 px, e os botões de
  salvar/exportar das cinco telas de configuração acompanharam.

- **Admin — filtros de incidentes com nome e regiões roláveis focáveis** Os filtros da lista de incidentes não tinham nome acessível (axe `button-name`
  crítico) e as regiões roláveis da ficha (payload e auditoria) não eram
  alcançáveis por teclado. Ganharam `aria-label`/`role`/`tabIndex`, e os alvos
  pequenos (filtros, “Ver”, voltar, “Resolver incidente”) subiram para 40 px.

- **Admin — LGPD com filtros nomeados e barra de prazo acessível** Os filtros da lista não tinham nome acessível (axe `button-name` crítico) e a
  barra de prazo da ficha era `progressbar` sem nome. As datas do marco e o
  “por <id>” tinham véu de opacidade (2,52–3,29:1) e passaram para o token de
  texto secundário. Alvos pequenos: 12 na lista e 1 na ficha, agora zero.

- **Admin — sub-nav da ficha do tenant vira navegação e alvos de 40 px** A sub-nav usava `Tabs` sem `TabsContent` e anunciava `aria-controls` para um
  painel inexistente — axe crítico nas quatro combinações. Virou `<nav>` com
  links e `aria-current`, mantendo o desenho. Breadcrumb, abas,
  “Impersonar tenant” e “Suspender tenant” ganharam o piso de 40 px: os alvos
  pequenos caem de 7 (1440) e 5 (390) para zero.

- **Admin — alvos de toque na criação de tenant** O seletor de plano e os botões “Criar tenant”/“Cancelar” mediam 36 px. Ganharam
  o piso de 40 px da casca: a criação sai de 3 (1440) e 1 (390) alvos pequenos
  para zero. A página de saúde do tenant já estava conforme e não foi tocada.

- **Admin — alvos de toque da lista de tenants** O link “Ver” de cada linha media 18×15 px e o botão “Novo tenant” 115×32; os
  filtros ficavam em 36 px. Todos ganharam o piso de 40 px da casca do admin, sem
  mudar o desenho: os alvos pequenos da tela caem de 20 (1440) e 19 (390) para
  zero. Overflow, contraste, axe e console já estavam limpos.

- **Admin — região rolável focável e ficha de usuário com alvos de 40 px** O `<main>` do admin rolava sem ser alcançável por teclado (axe
  `scrollable-region-focusable` sério em toda tela a 390); ganhou `tabIndex={0}`.
  Na ficha do usuário, o bloco de auditoria recente virou região rotulada e
  focável, e o breadcrumb e os links de tenant ganharam 40 px de alvo. O `/admin`
  passa a ser medido no destino (`/admin/dashboard`): axe 0/0 também a 390.

- **Admin — alvos de toque da lista de usuários** O link “Ver” de cada linha media 18×15 px e os filtros 36 px. Todos ganharam o
  piso de 40 px da casca do admin, sem mudar o desenho: os alvos pequenos caem de
  24 (1440) e 20 (390) para zero. Overflow, contraste, axe e console já estavam
  limpos.

- **Botão decorativo deixa de parecer ativo; permissão medida no primeiro render** O campo de arquivo desenhava a pintura com um botão sem handler: parecia ativo,
  cursor de mão, clique sem efeito. Virou `span` decorativo. A leitura da permissão
  de notificação passou a ser feita onde a informação existe (cliente), sem
  “Hydration failed” e sem esconder o interruptor de quem já concedeu.

  **Nada a fazer na VPS.**

- **Telas de IA ganham nome na barra de progresso e contraste no escuro** A varredura das 22 telas de IA encontrou dois defeitos sérios de acessibilidade: a
  **barra de progresso não tinha nome acessível** (leitor de tela anunciava “barra”
  sem dizer do quê) e **texto com contraste insuficiente no tema escuro**.

  Os dois foram corrigidos e medidos: 22 telas varridas, 0 crítico, e os sérios
  zerados. As rotas dinâmicas sem id ficaram declaradas como **não medidas**, com
  motivo — não entram no placar como cobertura.

  **Nada a fazer na VPS.**

- **Medição espera o h1 e mede o destino do redirect** Para quem mede: a varredura passa a esperar o `h1` (15 s) antes do PNG — tela
  ainda montando entrava como “limpa” e o veredito media a si mesmo — e redirect
  (`/titulos → /financeiro`) é medido no destino, não como tela vazia.

  **Nada a fazer na VPS.**

- **Varredura de IA e fiscal: 30 telas medidas, 5 inválidas com motivo** A varredura de `ai` (22 telas) e `fiscal` (13) passou a contar como aplicado só
  quando mediu a rota: 30 aplicadas, 5 inválidas **com motivo escrito** (rotas
  dinâmicas sem id, falha de instrumento). Antes, vazio contava como cobertura.

  **Nada a fazer na VPS.**

- **Matriz 41 passa a cobrir o 404 e os dois boundaries de erro** A matriz de cobertura listava 26 superfícies fora de `app/app` e `app/admin`, mas
  `app/not-found.tsx`, `app/error.tsx` e `app/global-error.tsx` não apareciam em
  lugar nenhum — o E2E conferia a cópia do `/404`, não a tela.

  O 404 foi medido no navegador em claro/escuro × 1440/390: **0** textos abaixo do
  contraste mínimo, **0** overflow e **0** violação séria no axe. Os dois boundaries
  não têm rota de gatilho no produto (medir exigiria inventar uma exceção) e
  ganharam prova unitária de estrutura, nomes e reset; a lacuna de navegador está
  declarada na matriz, não escondida.

  Nada a fazer na VPS.

- **Quatro telas de IA deixam de anunciar aba que não existe** Botões de aba (Tabs) sem painel correspondente saíam com `aria-controls`
  apontando para um painel inexistente — crítico no axe e leitor de tela anunciando
  um controle quebrado. As quatro telas de IA agora só anunciam aba que tem painel.

  **Nada a fazer na VPS.**

## [1.62.1] — 2026-11-20

### Corrigido

- **Sentinel volta a avaliar lead duplicado (embed de etapa com hint)** Na 1.62.0 o select de leads do Sentinel passou a trazer `crm_stages(name)` sem
  hint de FK. Em instalação com duas relações entre `crm_leads` e `crm_stages`, o
  PostgREST recusou o embed, a coleta `leads_abertos` inteira virou falha e
  `operacao.lead_duplicado` deixou de ser avaliada — detector cego, sem encerrar
  nada por engano. O select agora vive em `lib/sentinel/selects.ts` com
  `crm_stages!crm_leads_stage_id_fkey(name)` e
  `contatos:contacts!crm_leads_contact_id_fkey(...)`; o alias também faz a
  evidência de contato chegar (antes caía no fallback de id). Testes simulam a
  ambiguidade e provam que a coleta volta a devolver etapa e contato.

## [1.62.0] — 2026-11-20

### Adicionado

- **Custo no resumo do recebimento e do pedido (sem mexer no preço)** O recebimento mostrava só "X/Y unidades recebidas" e o resumo do pedido mostrava
  quantidade e valor, sem custo. Agora:

  - **Recebimento**: unidades **e** valor — o do item da compra (o custo negociado
    com o fornecedor), tanto do que já entrou quanto do que está sendo digitado.
  - **Resumo do pedido**: custo e margem, para quem vê margem (a mesma régua do
    criador). O número é o custo **atual do catálogo** — o item do pedido não
    guarda o custo da época — e a tela diz isso; quando algum item não tem custo
    (produto removido), o total é marcado como parcial.

  Em nenhum dos dois o preço do pedido é recalculado. Nada a fazer na VPS.

- **Sonda interna prova o instrumento de métricas sem poluir os SLOs** A série de API podia estar vazia por falta de tráfego ou por instrumento mudo.
  Agora `POST /api/internal/observabilidade/sonda` (protegida por
  `INTERNAL_CRON_SECRET`) grava uma sonda em `api_request_probes` e devolve id,
  instante e duração; a tela de observabilidade mostra a última. A sonda não entra
  em `api_request_samples` — contagem, idade e retenção da série ficam intactas.
  Se a sonda funciona e a série continua zero, o problema é tráfego.

- **Gerente libera crédito ou estoque no pedido, com motivo e auditoria** `ignorar_estoque` e `ignorar_credito` existiam só na API: o poder de passar por
  cima do limite era invisível — quem mandasse a requisição com o cookie certo
  liberava, e ninguém na tela sabia que aquilo era possível.

  Agora, quando o pedido estoura o limite de crédito do cliente ou falta estoque,
  o **gerente** vê o bloco "Ignorar um limite", marca o que está liberando e
  escreve o **motivo**. O motivo é obrigatório: sem ele a tela não gera o pedido e
  o servidor recusa com 422. Cada override fica na auditoria com o nome de quem
  liberou, o que foi ignorado e o motivo declarado.

  O preço negociado à mão (`ignorar_preco`) segue com o fluxo próprio de antes.
  Nada a fazer na VPS.

### Alterado

- **Trocar a tabela de preço mostra o que muda, linha a linha** Trocar a tabela de preço de um pedido já lançado recusava com 422 e não dizia o
  que mudaria. Agora a troca abre uma **confirmação com a diferença por item** —
  o operador vê o preço antes e depois antes de aplicar.

  Preço digitado à mão continua marcado como manual e **não é sobrescrito** pela
  tabela.

  **Nada a fazer na VPS.**

### Corrigido

- **Admin — banner legível e sino sem 403 no console** O banner “MODO PLATAFORMA” usava `text-amber-800/80` e media 4,24:1 no tema
  claro — abaixo do piso AA de 4,5; sem o `/80` o texto passa. O sino de avisos
  do shell de plataforma consultava o endpoint do tenant (`/api/v1/ai/inbox`) sem
  organização ativa e enchia o console com 403 a cada 60 s; agora fica inativo no
  `AdminShell` e volta a consultar quando houver fonte de alerta de plataforma.

  Nenhuma regra de negócio mudou; a lista de auditoria em si já estava conforme
  (overflow 0 em 1440/390).

- **Casca do admin passa a ter alvos de toque de 44 px** Sidebar, topbar, busca, menu do usuário e banner do admin ganharam piso de 44 px
  no desktop (antes 28–36). O dashboard mediu 16 → 1 e 2 → 1 alvos abaixo de 40 px
  em 1440 e 390 — o que resta é só o skip-link `sr-only` 1×1, nenhum alvo visível —
  sem overflow, erro de console ou contraste reprovado. As telas
  filhas herdam a casca; o conteúdo de cada uma segue em auditoria própria.

- **Baixa de estoque atômica existe, mas nasce desligada** A função `fn_criar_pedido_com_estoque` passa a existir no banco: a baixa de
  estoque pode acontecer **na mesma transação** do pedido, em vez de depois e só
  com erro no log.

  **Ela entra desligada** (`ORDER_STOCK_ATOMIC=false`): o caminho de criação
  continua o mesmo enquanto o dono não ligar, depois de ver o `test:db` em
  produção.

  **Nada a fazer na VPS** — o comportamento desta versão é o mesmo de antes; a
  função fica pronta para ser ligada.

- **Suíte E2E cai de 26 para 15 minutos e para de inventar vermelho** Quem desenvolve ganha tempo e confiança no gate: a suíte `critical` rodava em
  **26,4 min** e terminava com **8 falhas** que eram do instrumento, não do
  produto.

  Duas causas: o teste de MFA esperava 5 minutos um `Dígito 1` **disabled** porque
  o segredo tinha rotacionado; e o `--output` do Playwright ficava dentro de
  `test-results`, então a própria suíte apagava os traces que tentava ler no fim
  (ENOENT).

  Agora roda em **14,7 min**, **0 falhas de infraestrutura**, em uma invocação.

  **Nada a fazer na VPS** — é ferramenta de desenvolvimento.

- **Radar e Prospecção dizem quando o motor de decisão está fora** Quando o motor local (laya) está configurado mas não responde, a sugestão
  automática some — e até hoje isso aparecia como "nada a sugerir". Agora o cron
  registra a falha num incidente (`laya.motor_indisponivel`), o Radar e a
  Prospecção mostram o aviso "Sugestão automática desligada: o motor de decisão não
  respondeu" com a última falha e o que revisar, e a linha sem sugestão ganha o
  selo "Sugestão indisponível" em vez de silêncio. O primeiro sucesso fecha o
  incidente sozinho. `/admin/observabilidade` ganha o cartão do motor com estado e
  última falha, e `/api/v1/laya/saude` expõe o mesmo fato por organização. Nada
  desliga sozinho e nada tenta de novo — é visibilidade, não comportamento.

- **Aviso do onboarding no tema escuro passa o contraste mínimo** No wizard, os textos secundários dos avisos âmbar (o de "Ele ainda não tem
  cérebro", no passo de treinar, e o de sugestão de funil) usavam o cinza de
  superfície sobre o fundo âmbar do tema escuro: **4,27:1**, abaixo do piso AA de
  4,5 para texto normal — e o axe classificava como sério em 390 e 1440.

  O aviso já declara a cor de texto própria; os secundários passaram a herdá-la em
  vez de trocar para o cinza. Os detalhes de erro dos avisos de "atendente ficou
  como rascunho" tinham o mesmo problema quando aparecessem e foram corrigidos
  junto.

  Nada a fazer na VPS.

- **Rascunho do pedido tenta a sessão antes de avisar que não salvou** Quando o navegador recusa gravar o rascunho do pedido no armazenamento local
  (modo privado, cota cheia, política do navegador), a tela avisava "não foi
  possível salvar" e a venda ficava só na memória — perdida no primeiro recarregar.

  Agora o autosave tenta o armazenamento da **aba** como segunda chance, antes de
  avisar: o rascunho sobrevive a recarregar (não a fechar a aba). O aviso só
  aparece quando os dois recusam. Na restauração, vence o rascunho mais novo entre
  disco e sessão — um rascunho antigo no disco não pode ganhar do fresco na sessão.

  Nada a fazer na VPS.

- **Radar de risco volta a gravar decisões com acervo grande** A leitura das decisões já gravadas mandava a lista inteira de leads frios num
  `in()` do PostgREST; acima de ~500 ids a URL estourava (414) e derrubava a
  rodada do risk-watcher **inteira** — a cada 15 minutos, em silêncio, porque a
  falha acontece dentro do cron. O fatiamento em blocos de 100 entrou na **#697**;
  aqui ele é mantido, a mensagem passa a dizer que foi **leitura**
  (`leitura de decisões falhou: …`) e as duas outras consultas do mesmo caminho
  que montavam `in()` sem teto — `risk-seed` (etapas e contatos de todos os leads
  abertos) e `radar-de-risco` (dono, etapa e contato) — também passaram pelo
  mesmo helper. Nenhum dado existente muda; quem já tem decisão continua de fora.

- **Rota avisa quando o provedor de mapa cai — e mostra o que mudou depois de publicada** O provedor de geocodificação podia cair e a rota respondia
  **HTTP 200 com erro por parada**: o `catch` do cliente nunca disparava e o banner de falha nunca
  aparecia — a pessoa achava que a rota tinha otimizado.

  Agora a tela separa “o provedor não respondeu” de “o endereço não deu
  resultado”, e a publicação mostra **o que mudou**: quantas paradas moveram,
  quantas entraram e quantas saíram.

  **Nada a fazer na VPS.** A correção é de tela; nenhuma configuração nova.

- **Evidência do Sentinel passa a identificar a natureza da nota e o contato do lead** A ocorrência de nota duplicada agora mostra a natureza de cada nota (venda,
  complementar, ajuste, devolução) no título, no resumo e na evidência, e a
  recomendação não manda cancelar devolução como duplicidade. A ocorrência de lead
  duplicado identifica o contato por nome → telefone → e-mail → id curto, com etapa
  e data de criação de cada lead, em vez de só UUIDs.

  Regra geral registrada: toda evidência que aponta para uma entidade precisa de
  um campo legível por humano.

- **Pedido preso deixa de contar resíduo de importação sem autor** Rascunho importado do Mercos não tem `created_by` e não é trabalho abandonado.
  A regra `operacao.pedido_preso` passou a exigir autor humano; com os dados da
  organização real, as ocorrências caem de 121 para 1. A evidência mostra o autor,
  e a ocorrência de lead duplicado ganhou link navegável por lead, sem mesclar
  nada automaticamente.

## [1.61.1] — 2026-11-20

### Alterado

- **Telas de acesso pousam no mesmo cartão das telas de estado** As seis telas de acesso (entrar, cadastro, esqueci minha senha, recuperação,
  redefinir e MFA) flutuavam soltas sobre o fundo. No desktop, o formulário de
  entrar era texto no vazio — sem superfície que dissesse onde se digita — enquanto
  a `/503`, a um passo dali, já era um cartão com borda e raio. Agora as seis
  compartilham o mesmo cartão do resto do produto, definido uma vez no layout do
  grupo (não seis cópias que divergem na primeira manutenção).

  O orçamento aberto por link vencido também virou cartão, com o nome da
  instalação. Antes era texto solto: o cliente que recebe o link por WhatsApp não
  sabia se o endereço estava errado ou se o sistema tinha caído.

  Nada a fazer na VPS.

### Corrigido

- **Expedição ganha alvos de toque de 44 px no conteúdo** As cinco telas de expedição (lista, detalhe, rota, fechamento e motorista)
  passaram a garantir 44 px para links, botões e campos dentro do `main`. O
  instrumento do D media 12/11/11/1/1 alvos abaixo de 40 px no conteúdo; agora
  mede **0** em todas. A casca global (sidebar de 28 px e topbar de 36 px) não foi
  tocada para não mudar a densidade de todo o produto — fica como dívida própria.

- **Observabilidade distingue série ligada e ociosa de instrumento mudo** A tela de SLO passou a mostrar quantas amostras existem na janela, a mais antiga,
  a mais recente e quantas rotas. Zero amostra agora tem texto próprio — “a série
  está ligada, mas nenhuma requisição autenticada passou pelas rotas quentes desde
  o deploy” — em vez de se confundir com “sem histórico” de uma série curta.

  O caminho de escrita ganhou defesa: se `after()` lançar, a amostra é persistida
  direto; se o insert também falhar, sai uma linha de erro `definitivo`. O
  primeiro caminho continua fora do 200.

- **Nota que fatura vários pedidos não é mais acusada como divergência** Quando uma NF-e fatura dois pedidos, o Sentinel comparava o total da nota com o
  total de um único pedido e acusava diferença. Agora soma todos os pedidos
  vinculados (principal e agrupamento) e só abre se a soma divergir; a evidência
  mostra a decomposição. Pedido ausente do snapshot não abre.

  O mesmo erro de tratar `invoices.order_id` como 1:1 foi corrigido em
  `nota_autorizada_pedido_nao_faturado`, `nota_sem_vinculo` e
  `pedido_com_nf_sem_nota`.

- **Sentinel para de truncar por histórico Mercos e encerra por fonte** A coleta Mercos lia 30 dias para regras de 45 minutos e 24 horas; 137 execuções
  em 30 dias estouravam o teto de 100 e bloqueavam o encerramento de todas as
  regras. A janela passou a 7 dias (o horizonte das regras) e o teto a 500.
  O bloqueio por truncamento agora é por fonte: importações Mercos truncadas
  param só as regras Mercos, e fiscal/estoque/lead continuam encerrando.

## [1.61.0] — 2026-11-20

### Adicionado

- **Disponibilidade e latência dos SLOs passam a ter série de verdade** As duas primeiras metas do doc 42 não tinham série: 5xx era só log e duração não
  era persistida. Agora as cinco rotas quentes gravam uma amostra por requisição
  em `api_request_samples` — rota, status, duração, código de 5xx, request id e a
  organização quando há — sem body/PII/mensagem, depois da resposta. A tela
  `/admin/observabilidade` calcula 5xx/total e p95 da janela de 7 dias e continua
  dizendo “sem histórico” enquanto não houver 100 amostras. A retenção de 7 dias
  roda em lotes no cron diário.

- **Sentinel vigia os SLOs de disponibilidade e latência** A série de API criada na 0330 agora fecha o laço: a regra
  `plataforma.slo_estourado` lê a janela de 7 dias por rota e abre uma ocorrência
  para disponibilidade abaixo de 99,5% ou p95 acima de 800 ms, com pelo menos 100
  amostras. A evidência traz janela, total, 5xx, p95 e as rotas que puxaram o
  número. Sem amostra suficiente não abre nada; reexecutar atualiza a mesma
  ocorrência pelo fingerprint estável.

### Corrigido

- **Pedido com tabela de preço ativa cobrava o preço de catálogo** Quem escolhia a tabela de preço **antes** de lançar os itens — o caminho comum —
  recebia o item pelo preço de catálogo, e a linha ainda dizia "preço da tabela".
  O `adicionar` montava o preço a partir de `produto.preco_cents` e só rotulava a
  origem por existir tabela; o desconto da tabela (e o override por produto) só
  apareciam quando a tabela era trocada **depois** do item lançado.

  Agora o preço da linha é o que a tabela ativa manda: override do produto, senão
  o desconto da tabela, senão o preço de catálogo — e a origem exibida é a que
  vale. Quem digita preço à mão continua marcado como manual e não é sobrescrito.

  Nada a fazer na VPS.

## [1.60.0] — 2026-11-19

### Adicionado

- **Admin ganha a tela de observabilidade com os três SLOs da instalação** A plataforma agora vê, em `/admin/observabilidade`, disponibilidade, latência
  das listas e frescor da varredura do Sentinel — cada um com fórmula, janela,
  alvo, valor atual e estado. A tela é leitura apenas e exige `platform_admin`.

  O frescor do Sentinel é calculado de `organizations` + `sentinel_settings`.
  Disponibilidade e latência mostram “sem histórico ainda” em vez de zero: a
  fonte (`api.5xx` e duração das rotas) ainda não é persistida em tabela
  consultável. Zero seria mentira, não saúde.

### Corrigido

- **Criador de pedidos em 320 px, por teclado e com leitor de tela** O resumo do pedido passou a ser uma **região navegável** (`role=region` com nome) e os
  campos de desconto (R$ e %) e frete ganharam nome acessível — antes o leitor de tela
  anunciava "editar, em branco" e não havia como pular direto aos totais. A busca de
  produto passou a se chamar pelo que faz ("Buscar produto…", não a seção "Produtos") e a
  lista virou `listbox` com `aria-selected`. A barra de ação do rodapé e a grade de
  quantidade/preço/desconto de cada item passaram a quebrar linha em telas estreitas,
  então a página cabe em **320 px** sem rolagem horizontal (medido no navegador por
  `tests/e2e/criador-pedido-acessivel-320.spec.ts`, que roda no smoke).

  Nada a fazer na VPS.

- **Rascunho do pedido é da pessoa na organização, não do navegador** O autosave do criador de pedidos morava numa chave única do `localStorage`
  (`pedido-rascunho`) — a mesma para todos os usuários e organizações do navegador. Num
  balcão compartilhado, que é como loja pequena usa o sistema, a vendedora B abria
  `/app/pedidos/novo` e encontrava cliente, itens e preço do rascunho da vendedora A;
  trocando de organização no mesmo navegador, o vazamento era entre tenants. A chave passou
  a carregar organização e usuário.

  O rascunho salvo por versões anteriores (na chave sem dono) **não** é retomado: restaurar
  um rascunho de dono desconhecido é exatamente o vazamento que a correção fecha. Nada a
  fazer na VPS; a venda em andamento é redigitada uma vez.

- **Busca de produto do pedido: o código bipado não vira item errado** O `Enter` da busca de produto lançava **o primeiro resultado da lista**, qualquer que
  fosse o termo: bipar um EAN que não existe, num catálogo onde outro produto casava por
  trecho, adicionava o produto errado ao pedido — com o preço errado — e digitar três
  letras e teclar `Enter` vendia o primeiro café do catálogo sem ninguém escolher. Agora o
  `Enter` só lança o que é inequívoco: o **código exato** (o que o leitor bipa) ou o
  resultado **único**; com vários candidatos, a tela pede a escolha e diz por quê. Um
  código de leitor que não existe agora **avisa** que não foi encontrado, em vez de deixar
  a tela em silêncio.

  Duas correções de apoio: o servidor passou a devolver o produto do código exato **na frente** da lista limitada (antes, num catálogo grande, ele podia ser cortado pelo
  `limit` e a tela dizer "nenhum produto encontrado" para um produto que existe), e a ficha
  do produto passou a nomear o campo como "SKU, referência ou código de barras (EAN)" — é
  ali que o EAN mora, sem uma segunda identidade para o mesmo produto.

  Nada a fazer na VPS.

- **Pedido avisa o crédito antes de gerar e reprecifica ao trocar de tabela** Dois defeitos do editor de pedidos, os dois descobertos só no clique final:

  **Crédito.** O servidor recusava (422) o pedido que estourava o limite do cliente, mas a
  tela só alertava sobre o saldo **já** em aberto: um cliente com R$ 100 de folga e um
  pedido de R$ 5.000 passava sem aviso. Agora a tela faz a mesma conta do gate
  (`em aberto + este pedido <= limite`), com a **mesma lista de status** que comprometem
  crédito, e avisa antes do clique — dizendo que só um gerente pode liberar.

  **Tabela de preço.** Trocar a tabela só mudava o `tabelaId`: os itens já lançados
  mantinham o preço antigo e o servidor recusava o pedido inteiro no fim. Agora a troca
  reprecifica os itens — exceto o preço digitado à mão, que é decisão comercial e continua
  marcado como manual.

  Nada a fazer na VPS.

- **Sentinel encerra ocorrência por regra avaliada e deixa de truncar no volume real** A varredura da organização real sempre terminava truncada, então
  `encerrar_ausentes` nunca rodava e ocorrências já corrigidas ficavam abertas
  para sempre. A medição com o volume real mostrou que o corte não era o orçamento
  de detecção (65 ms), e sim os tetos de coleta: 1,5k pedidos contra teto de 500 e
  1,2k produtos com diferença de estoque contra teto de 500.

  Os tetos foram elevados com número medido (coleta 4,2 s, detecção 262 ms, dentro
  dos 8 s) e o encerramento passou a ser por regra avaliada: quem rodou e não achou
  fecha; quem não rodou, ou viu snapshot incompleto, fica intocado.

- **Sentry deixa de pesar no carregamento inicial das telas** O SDK do Sentry era importado estaticamente pelo entry de instrumentação e pelos
  boundaries de erro, então entrava no first load de toda rota — inclusive login.
  Agora o SDK é carregado sob demanda depois da hidratação; uma fila síncrona
  guarda erros e rejeições da janela inicial e os entrega assim que ele
  inicializa. O Replay continua ligado, mas fora do caminho crítico.

  Medido no mesmo método do doc 42: inbox cai de 592 KB para 503 KB gzip (−15%),
  login de 318 KB para 228 KB (−28%), e nenhuma das seis rotas principais
  regrediu. O alvo de 400 KB do inbox ainda não foi atingido; faltam 103 KB, com
  os ofensores restantes registrados no doc 43.

## [1.59.1] — 2026-11-19

### Alterado

- **Expedição ganha hierarquia visual e a ficha da carga abre com título e abas, não com blocos cinza** As cinco telas da expedição (lista, detalhe/paradas, rota, fechamento e motorista)
  passaram por aplicação de identidade visual: número da carga como identificador
  principal, estado com peso de texto e não de metadado, progresso colado na
  contagem, contagem de grupo em pílula, endereço dito uma vez só na parada e as
  ações destrutivas separadas do resto.

  A ficha da carga (detalhe, rota, fechamento e motorista) pintava três retângulos
  cinza até o fetch do cliente terminar — sem número, sem aba, sem dizer o que
  carregava. Agora o servidor entrega número, status e abas, e o esqueleto tem a
  forma do conteúdo com `aria-busy` e "Carregando a carga…".

  Contraste: 0 textos abaixo do mínimo AA em 862 medições (445 no escuro, 417 no
  claro). Nenhuma regra de negócio foi tocada.

### Corrigido

- **Erro 5xx devolvido pela API passa a deixar rastro** Resposta 5xx devolvida por `fail()` não é exceção: o Next nunca a entrega ao
  `onRequestError` do Sentry, e ela não aparecia em contagem nenhuma. O wrapper
  agora emite uma linha estruturada `api.5xx` com código, status e request id —
  sem a mensagem nem detalhes, que podem carregar dado de negócio. É a fonte
  mínima do SLI de disponibilidade do doc 42; 4xx não gera a linha.

## [1.59.0] — 2026-11-19

### Adicionado

- **Sentinel devolve para a fila a conversa assumida e esquecida** Uma conversa com responsável há mais de 7 dias e sem mensagem some da fila sem
  ninguém perceber: o claim não tem prazo. O Sentinel agora encontra esse caso e
  oferece ao gestor simular a liberação, escrever o motivo, confirmar e devolver a
  conversa para a fila — sem responsável.

  A reversão só existe enquanto ninguém assumiu a conversa de novo. Se outro
  agente já pegou, o sistema recusa em vez de roubar o claim. A ação não envia
  mensagem e não toca em nota, pagamento, recebível nem campanha.

  O webhook em dead-letter foi descartado como caso de correção: o arquivo de
  webhooks é forense, não uma fila; mudar o status não faz ninguém reprocessar, e
  reenviar o HTTP seria uma ação externa sem reversão honesta.

### Corrigido

- **axe nas telas fora do recorte (0 violações) e as listas dizem em que ordem estão** As telas de estoque, compras, expedição, faturamento e sentinel passaram a ser medidas pelo axe
  em WCAG 2.2 AA — 0 violações, com número de nós e de regras por tela no artefato. O instrumento
  agora registra o título e o tamanho do texto de cada tela (para "0 violações" não ser confundido
  com página vazia) e mescla o resultado em vez de sobrescrever.

  A cabine do motorista abria sem título de nível 1 (as subtelas de expedição devolvem antes do
  cabeçalho do painel). Ganhou `<h1 class="sr-only">` — existe para leitor de tela, não ocupa pixel
  no mapa.

  Pedidos, produtos e notas ganharam legenda que diz a ordem que já tinham (número desc; ativos e
  nome; data desc). Nenhuma das três ordena ao clique, então `aria-sort` não se aplica — o que
  faltava era a ordem estar dita.

- **Coleta do catálogo do Mercos acha a rota certa e falha alto quando volta vazia** A coleta do catálogo pedia `/<empresa>/produtos/`, que responde 404 nesta
  instalação — e o Playwright não lança em 404, então ela lia zero linhas e
  terminava com `produtos_lidos: 0` e exit 0. A rota real é
  `/industria/<empresa>/produtos/` (é a que o menu aponta; ela é descoberta ali,
  porque o segmento muda com o tipo de conta), com as rotas fixas como rede.

  Coleta vazia deixou de ser sucesso: nenhuma página lida e página lida sem linha
  são falhas distintas, com motivo no log e exit 1.

  Medido em produção: **601 produtos em 41 páginas**, cabeçalho lido por inteiro;
  433 com código e preço legível, 162 sem código no ERP (relatados por nome),
  6 com código repetido.

- **Coleta do catálogo ganha o modo "todos" (inativos) e passa a falhar quando lê menos que o ERP** O filtro da grade do Mercos é `status` — `1` ativos (601), `0` todos (847), `2`
  só inativos — e agora o coletor aceita `--todos`. Os dois modos rodaram em
  produção: 601 em 41 páginas e 847 em 57, com 246 inativos no meio.

  O contador do próprio ERP (`/contar_produtos/<rep>/`) virou gate: se a coleta lê
  menos que o total informado, ela falha em vez de terminar com sucesso. Era um
  defeito real — em 19/11 a mesma coleta parou em 75 de 601 e em 495 de 601, as
  duas com `ok: true`.

  Importar produto inativo **não desativa** produto ativo no catálogo (143 casos
  medidos, nenhum alterado); produto novo que vem inativo nasce inativo.
  `--aplicar` segue exigindo decisão do dono — o dry-run não grava nada.

- **Devolução deixa de ser contada como nota duplicada pelo Sentinel** O Sentinel acusava duas notas vivas no mesmo pedido sem olhar a finalidade. Uma
  devolução (`finalidade=4`) é a segunda nota por natureza: o banco já sabe disso
  desde a correção que separou devolução de venda, e o detector agora usa a mesma
  regra. Venda + devolução e devolução + devolução não abrem ocorrência; duas
  vendas vivas continuam abrindo.

  A evidência passa a mostrar as `finalidades` do grupo. O falso positivo já
  aberto fecha no próximo ciclo completo de varredura, pelo encerramento por
  ausência — sem apagar o histórico.

- **Pedidos avisa quando a lista tem mais do que mostra; Inbox fecha a decisão sobre fila offline** A lista de pedidos carrega no máximo 200 e não dizia isso: passando de 200 no
  período, o pedido seguinte simplesmente não existia para quem olhava a tela.
  Agora a tela mostra "Mostrando 200 de N pedidos no período — refine o período ou
  a busca", com o total vindo da mesma consulta.

  O Inbox **não** ganha fila de mensagens offline nesta fase, e isso passa a estar
  escrito: a rota de envio não tem chave de idempotência, então reenviar em retry
  pode duplicar, e mensagem não é caso de "reenviar até dar certo" (ordem, citação
  e janela de atendimento entram na conta). O que existe é o que foi entregue:
  sem rede, o envio é bloqueado, o texto fica e o aviso explica.

  A expedição ganhou ficha de estados das subtelas (motorista, fechamento, rota),
  incluindo o único outbox real do produto — o de desfecho de entrega.

- **Sentinel deixa de gastar atenção com organização suspensa** Organização suspensa não tem negócio em andamento, mas o Sentinel continuava
  varrendo os dados dela: numa instalação real, 20 das 23 ocorrências abertas
  eram de uma organização de teste já suspensa. O painel do dono virava 87% de
  ruído.

  Agora a varredura corta na origem: organização com `suspended_at` não tem
  snapshot coletado, então nenhum detector roda, nenhuma ocorrência nasce e
  nenhuma existente é reafirmada. A rodada continua registrada, com motivo
  declarado e a contagem `organizacoes_puladas` no cron. As ocorrências abertas
  da suspensa são encerradas — não apagadas — com motivo
  `organizacao_suspensa`, preservando linha e histórico.

## [1.58.0] — 2026-11-18

### Adicionado

- **Sentinel encontra cadastro com endereço gravado como "NULL", "undefined" ou "NaN"** Cadastros antigos podem ter o texto do valor ausente no endereço: `NULL`,
  `undefined`, `NaN` ou só espaços em logradouro, complemento, bairro ou cidade.
  A busca é por palavra: `RUA NULL` casa; `RUA NULLS` não.
  O Sentinel passa a abrir uma ocorrência por organização com a contagem por campo
  e os ids dos cadastros afetados — sem colocar o endereço na evidência, porque é
  dado pessoal.

  É observação, não correção: o escritor que gravava o literal não está mais no
  código, e o cadastro precisa do dado real confirmado por uma pessoa. O alerta
  serve para o passado não ficar invisível e para o futuro não regredir calado.
  Medido após a limpeza dos 84 históricos: **0 cadastros** com o literal.

- **Sentinel enxerga o padrão de rejeição da SEFAZ, não só a nota uma a uma** Quando o mesmo código de rejeição da SEFAZ (cStat) se repete na mesma série no
  mesmo dia, o problema costuma estar no cadastro ou na configuração do emitente —
  não em azar. O Sentinel agora abre **uma ocorrência por grupo** (organização +
  cStat + série + dia), com a contagem, os primeiros/últimos números de nota, a
  mensagem do cStat e o limiar usado.

  O limiar é declarado: **3 notas na janela de 24h**. Com 2, não abre. CStat de
  sucesso (100/101/135/150/151) não entra. Reexecutar no mesmo dia atualiza a
  mesma ocorrência e o histórico mostra a contagem crescendo; não duplica.

  É observação pura: o Sentinel não reemite, não cancela e não escreve em notas.

### Corrigido

- **A tela deixa de mostrar "Failed to fetch" — erro de rede vira frase em português** Estoque, compras e recebimento mostravam a mensagem crua do navegador quando a
  requisição falhava por rede: **"Failed to fetch"**, em inglês, no lugar do texto
  que explica o que houve. Agora erro de transporte (ou navegador offline) vira
  uma frase que manda verificar a conexão e tentar de novo — mantendo na tela o
  que já estava carregado.

  Erro do servidor continua mostrando o texto da rota, e a validação do próprio
  produto ("Adicione ao menos um item.") continua dizendo o que precisa ser dito.

- **Erro de configuração diz qual campo; convite vencido tem estado próprio** - **Salvar em Configurações → Empresa/Perfil** agora mostra o **campo** e a
    mensagem (ex.: “Nome de exibição: informe ao menos 2 caracteres”), em vez de
    “Dados inválidos.” quando o Zod recusa. Vale para a validação da tela e para a
    resposta da Server Action.
  - **Equipe → Membros** passa a ser visível só para gerentes e administradores;
    quem é viewer/agent vê uma frase explicando, em vez de um erro de carregamento
    (403) na lista. A aba Atendimento continua com a mensagem de permissão que já
    existia.
  - **Convite vencido** deixa de parecer “Pendente”: a tabela distingue
    **Aceito, Pendente e Expirado** usando a mesma janela de 24h do token, sem
    inventar um segundo prazo.
  - **Detalhe LGPD** com erro de leitura ganha “Tentar novamente”, em vez de uma
    faixa vermelha sem saída.

  Nenhuma regra de negócio, RLS, fiscal ou financeiro foi alterada; é estado/UX.

- **Fiscal: "Emitindo" explica a saída, a reemissão mostra que está enviando e falha de leitura não vira vazio** Três estados da tela fiscal mentiam por omissão:

  - a nota em **Emitindo** mostrava só o rótulo; a explicação ("se passar de 15
    minutos, use Tentar de novo") existia apenas no `title` do botão, que não
    aparece no toque. Agora a dica fica ao lado do status;
  - a **reemissão** não tinha estado de envio — o botão seguia clicável durante a
    chamada. Agora desabilita enquanto a nota está sendo enfileirada;
  - a **lista de entradas** tratava falha de leitura como "nenhuma nota ainda"
    (só um toast de 4 s). Agora mostra erro com "Tentar de novo", ou uma faixa
    acima da tabela quando já havia dados na tela.

  Os vazios de entradas e de notas ganharam próximo passo (Buscar na SEFAZ /
  Abrir a Visão Geral / Ver pedidos). Nenhuma regra fiscal foi alterada.

- **Inbox: envio sem rede não apaga mais o texto, e "carregar mais" avisa quando está pausado** Sem rede, o envio de mensagem ficava pendente em silêncio — sem erro, sem
  sucesso — e o campo, que é limpo antes do resultado, ficava vazio: o texto
  escrito se perdia e a mensagem sairia sozinha quando a rede voltasse. Agora o
  envio é barrado antes de limpar o campo, com aviso e o texto preservado.

  As duas listas paginadas do Inbox (conversas e mensagens antigas) também
  passaram a mostrar "sem conexão" no lugar do "Carregar mais" quando a busca está
  pausada, como as outras listas do produto já faziam.

- **Atualização para quando o banco recusa parte do schema** O `update.sh` aplicava o schema e, se o banco recusasse parte dele, avisava e
  **continuava**: contêineres subiam na versão nova, o site respondia 200 e uma
  tabela simplesmente não existia — o defeito apareceria só quando alguém usasse o
  recurso.

  Medido no deploy da 1.57.0: um erro de DDL no meio do baseline deixou o schema
  incompleto e o `health` verde, porque o `health` é probe interno e não olha
  schema.

  Agora a atualização **para antes de trocar as imagens** quando o banco recusa
  parte do schema: o que está no ar continua sendo a versão anterior, inteira, e a
  mensagem diz o que fazer. Quem sabe o que está fazendo pode subir mesmo assim com
  `NEXUS_SCHEMA_NAO_FATAL=1`.

- **Leitor de tela encontra os campos e a contagem no shell offline** No shell offline, os campos de busca de cliente, busca de produto e observação
  só tinham placeholder; o TalkBack lia o exemplo, não o nome do campo. Agora os
  três têm nome acessível (`Buscar cliente`, `Buscar produto`, `Observação
  (opcional)`).

  A contagem da fila (“Fila de envio (1)”) é uma região viva e o cliente
  escolhido/total são `status`: uma mudança é anunciada sem o foco sair do lugar.
  O estado de conexão e o “aguardando envio” já estavam em palavra, não só em
  cor.

  Validado no emulador com TalkBack 16 ligado; a árvore de acessibilidade
  pós-instalação expõe os nomes dos três campos. A fala exata não é registrada
  pelo logcat — a prova de conteúdo é a árvore, e a de síntese é o TTS.

- **Devolução deixa de ser tratada como nota duplicada** A trava que impede duas notas vivas para o mesmo pedido contava a **devolução**
  (finalidade 4) como concorrente da nota de venda — e uma devolução é,
  legitimamente, a segunda nota do mesmo pedido. Em produção isso abortou o
  backfill de vínculos de itens: o pedido 19560 ficou com um vínculo só.

  A trava passou a considerar a finalidade: devolução não ocupa o pedido, e nota
  **cancelada** deixa de contar como viva ao vincular itens. Também foi corrigido o
  bloco de schema que quebrava quando uma função tinha `search_path` vazio
  (`set search_path = , pg_temp`), que era o erro visto no deploy.

## [1.57.0] — 2026-11-18

### Adicionado

- **Mercos: catálogo de produtos coletado e itens históricos ligados por código** O worker só lia `/pedidos/`. Produto que nunca apareceu em pedido nunca entrava
  no catálogo — e o item dele ficava sem `product_id`, sem NCM e sem unidade na
  emissão. Medido em produção: **616 itens** sem vínculo em **72 códigos**.

  Agora existe coleta de `/produtos/` (com as colunas mapeadas pelo cabeçalho, não
  por posição), importação por `(organização, código)` em dry-run por padrão, e um
  relatório com **criados / atualizados / divergentes / sem código**. Produto que já
  existe com nome diferente do ERP tem o preço atualizado e o **nome preservado** —
  os dois nomes aparecem no relatório.

  Os itens históricos são religados **só por código exato**. Candidatos por nome e
  por código com zeros à esquerda são apenas relatados: dos 616 itens, 3 casariam
  por nome, e de forma ambígua (dois "ESPONJA COM 4 UN", códigos 806 e 8147).
  Escolher um deles no chute seria escolher o NCM errado.

  Runbook: `docs/runbooks/mercos-catalogo.md`. Nada foi executado contra produção.

- **Sentinel corrige um job de manutenção — só com sua aprovação e com reversão** Quando um job de manutenção (`watchdog`) fica pendente e atrasado, o Sentinel
  agora mostra um plano de correção e deixa o gestor **simular** o antes/depois,
  marcar que revisou e só então executar. A execução antecipa o job para agora,
  registra quem aprovou e guarda o antes/depois no histórico.

  A correção é deliberadamente estreita: não toca nota, saldo, pagamento,
  recebível, pedido, campanha nem job de atendimento (que pode enviar mensagem ao
  cliente). Se o job for reclamado pelo worker antes da reversão, o sistema
  recusa em vez de fingir que desfez. Nada acontece sem aprovação humana e sem a
  confirmação explícita do plano simulado.

### Corrigido

- **O nome do cliente no pedido passa a ser o nome fantasia** Na tela de Pedidos, na busca de cliente e no cadastro feito na hora de criar o
  pedido, o nome exibido era a razão social (`display_name`/`name`). Quem conhece
  o cliente pelo nome comercial — o caso de quase toda loja — procurava por um
  nome que a tela não mostrava.

  O nome fantasia passa a vir primeiro; sem fantasia, vale a razão social (PJ) ou o
  nome (PF), e sem nada a tela diz "Sem nome". A regra é uma só, aplicada na
  escrita do pedido, na lista e na busca.

  Pedido antigo também passa a mostrar a fantasia: a lista resolve o nome do
  cadastro vinculado **na leitura**, sem reescrever o nome gravado no pedido — o
  snapshot continua sendo o que foi impresso no dia.

- **A varredura do Sentinel foi medida com 50 mil pedidos e 200 mil mensagens** O orçamento de detecção da varredura foi exercitado com volume realista: 50 mil
  pedidos e 200 mil mensagens no banco local. O scan completo levou 1,1 s; a fase
  de detecção, 37 ms para as 29 regras. Forçando o teto a zero no mesmo snapshot,
  a rodada truncou e nenhuma regra foi avaliada — lista incompleta não encerra
  ocorrência por ausência.

  O teto de produção continua em 8 s, muito acima do medido. A medição é
  reproduzível por `scripts/medir-sentinel-carga.ts`, que só roda em loopback e
  exige confirmação explícita.

- **Sentinel avisa quando uma correção aprovada ficou sem reversão ou com aprovação vencida** Duas situações que a tela de correção não conseguia mostrar sozinha agora viram
  ocorrência:

  - **Correção sem reversão:** a antecipação foi aplicada, mas o job saiu do
    estado que a reversão exigia (o worker reclamou, o horário mudou ou o job foi
    removido). Reverter seria mentira; o Sentinel registra o fato para alguém
    conferir o resultado.
  - **Aprovação vencida:** a ocorrência está aprovada além da janela de 5 min do
    plano revisado. A execução exige nova simulação e confirmação; o alerta pede
    a revalidação.

  Nenhum dos dois executam, revertem ou aprovam: são observação. A correção
  continua sendo o caminho manual aprovado da versão anterior.

- **Texto sobre o accent volta a ser legível no escuro — e o admin ganha o atalho de conteúdo** Duas correções de acessibilidade, as duas medidas no navegador.

  **O texto sobre o accent herdava a cor errada.** A classe `text-accent-fg` não existia — o token
  estava declarado no CSS, mas faltava na ponte que gera os utilitários. No tema claro o texto
  herdado era escuro por acaso e passava; no escuro, texto claro sobre accent claro dava **2,03:1**.
  O chip do dia selecionado na agenda era o texto menos legível da tela. Agora passa, e um gate
  impede que qualquer token declarado fique sem utilitário.

  **A casca do painel da plataforma não tinha "Pular para o conteúdo".** O primeiro Tab em `/admin`
  caía em "Sair pra app pessoal"; quem usa teclado atravessava a navegação inteira em toda tela. O
  atalho agora existe, igual ao do app.

  Junto: a rolagem suave pedida por código passa a respeitar a preferência de movimento reduzido
  (eram oito pontos), e diálogo/menu ganharam teste de foco preso, `Esc` e retorno ao gatilho.

## [1.56.0] — 2026-11-18

### Adicionado

- **Sentinel — a operação inconsistente aparece antes de virar prejuízo** O Sentinel observa nota fiscal, pedido, recebível, estoque, fila, webhook,
  importação do Mercos e campanha, e abre uma ocorrência com evidência, causa
  provável e severidade quando encontra uma inconsistência. Ele **não** corrige,
  não emite nota, não paga e não envia mensagem: a decisão continua com a equipe.

  A varredura roda a cada 15 minutos (cada organização respeita o próprio
  intervalo, padrão 6 horas) ou pelo botão **Sentinel** na busca (⌘K). Rodar de
  novo não duplica ocorrências; a mesma ocorrência vista outra vez ganha
  `vezes_vista` e volta como `recorrente` se já tinha sido fechada.

  Desligar é uma decisão com dois níveis: `SENTINEL_ENABLED=false` no `.env`
  desliga a instalação; a tela **Configurações › Sentinel** desliga apenas a
  organização. Desligar não apaga histórico, e a retenção (padrão 180 dias) só
  alcança ocorrências já encerradas, ignoradas ou corrigidas.

- **Sentinel explica o que fazer — sem executar por você** Cada ocorrência do Sentinel passa a carregar um plano de correção revisável:
  passos, campos que ainda faltam, risco da ação, reversibilidade, fontes e a
  limitação honesta do diagnóstico. O plano aparece no detalhe da ocorrência e é
  gravado junto dela. Enquanto a ocorrência está aberta, uma nova varredura
  atualiza o plano; quando ela é fechada, o plano daquele desfecho fica
  preservado, mesmo que a regra mude depois.

  Nada é executado automaticamente. Aprovar ou marcar como corrigida continua
  sendo um registro da decisão humana; a correção segue manual nesta versão.

  Duas evidências novas entram com a limitação declarada: divergência entre saldo
  e razão de estoque (confiança baixa, porque o razão não tem saldo de abertura) e
  leads duplicados no mesmo funil pela identidade que o produto já normaliza
  (contato, telefone E.164 e e-mail). Nenhuma configuração nova é exigida.

- **Idempotency-Key fiscal — o retry devolve a mesma nota, nunca uma segunda** A emissão de NF-e e a inutilização de faixa agora honram `Idempotency-Key` de
  verdade: a chave é reivindicada **antes** do efeito, o segundo request com a
  mesma chave espera o primeiro e recebe a resposta original com o header
  `Idempotency-Replayed: true`. Mesma chave com outro payload é
  `409 idempotency_conflict` — reusar chave para outro pedido é erro do cliente,
  não cache hit.

  Antes, dois cliques/retries simultâneos podiam criar duas notas (cada uma com
  job de emissão) ou duas faixas inutilizadas. A trava de nota viva do #484 fecha
  o caso do mesmo pedido; esta fecha o retry da mesma requisição, inclusive
  quando o payload é idêntico.

  A tabela `idempotency_keys.request_hash` passa de `bytea` para `text` (hex):
  o helper gravava/comparava hex e o insert como bytea falhava em silêncio, então
  a chave não persistia. A conversão preserva as linhas existentes.

- **Retransmissão de inutilização e carta de correção também honra Idempotency-Key** As duas retransmissões fiscais que ainda criam efeito externo passam a usar o
  mesmo contrato da emissão: a chave é reivindicada antes de falar com a SEFAZ,
  o retry com a mesma chave devolve a resposta original com
  `Idempotency-Replayed: true`, e a mesma chave com outro evento é
  `409 idempotency_conflict`. Falha no meio do caminho libera a chave.

- **Campanha ganha nome automático pelas cidades — e respeita o nome do operador** Ao montar uma campanha por região, o nome passa a ser gerado pelas cidades
  selecionadas: uma cidade vira `Campanha {Cidade}`; duas a quatro viram a lista
  em ordem alfabética pt-BR; cinco ou mais mostram as três primeiras e `+N`. O
  gerador deduplica sem diferenciar caixa, preserva o casing da primeira
  ocorrência e corta em limite de palavra com `…` no teto de 80 caracteres.

  Quem edita o nome manualmente não perde o texto: a campanha grava
  `nome_manual = true` e o app nunca sobrescreve.
  O botão **Voltar ao nome automático** limpa a flag e regenera pela seleção
  atual. Campanhas que já existiam foram marcadas como manuais na migração — o
  nome delas foi escolhido antes de o gerador existir.

### Alterado

- **Rodapé do DANFE é configurável — e sem marca embutida no código** O PDF do DANFE imprimia o crédito padrão da biblioteca que o gera
  ("Powered by NFePHP"). Quem revende o produto não tinha como pôr a própria
  marca, e a alternativa — escrever um nome fixo no código — é justamente o que a
  doutrina de marca própria proíbe: o DANFE chega ao cliente final, e o nome do
  produto resolve da configuração da instalação, não do repositório.

  O rodapé passa a ler `FISCAL_DANFE_CREDITO`. **Vazio significa sem crédito** —
  nenhum nome é impresso por padrão. Quem quiser creditar alguém configura a
  própria frase no `.env`, sem editar código.

### Corrigido

- **Falha de leitura no painel de plataforma deixa de parecer "nenhum registro"** Tenants, auditoria, incidentes, LGPD e usuários renderizavam a tabela vazia
  quando a consulta falhava. No painel de plataforma, "nenhum tenant" pode ser
  lido como perda de dados.

  As cinco listas passaram a distinguir erro de vazio: erro mostra o motivo com
  "Tentar novamente", e o vazio real continua sendo o da tabela.

- **Faturamento avisa quando o número é de uma amostra** Quando o período passava do teto de 2.000 lançamentos, a tela somava a amostra e
  apresentava o total como se fosse o faturamento inteiro do período. O aviso
  existia só no log do servidor.

  A resposta agora declara que a amostra está parcial, e a tela diz que os
  indicadores e a lista são da amostra, com o caminho para refinar o período.

- **O aviso deixa de pintar com a paleta da biblioteca** O aviso (toast) era o único feedback do produto que pintava fora do design
  system: a biblioteca escolhia as cores de sucesso, erro, aviso e informação, sem
  passar pelo tema nem pela régua de contraste.

  Agora os quatro tipos usam os nossos tokens semânticos, e o texto passa AA sobre
  o fundo **composto** (o token translúcido sobre a superfície, que é a cor que se
  vê): sucesso 5,7 no claro e 6,1 no escuro; aviso 5,3 e 6,2; erro 6,5 e 5,3;
  informação 6,1 e 6,4.

  O aviso sem tipo continua na superfície com o texto do produto. Nenhum fluxo
  muda: só a cor de quem informa.

- **O botão de fechar o aviso deixa de ser anunciado em inglês** O aviso (toast) do produto tem botão de fechar, e o nome acessível dele vinha
  do padrão da biblioteca: **"Close toast"**. Num produto que só tem pt-BR, quem
  usa leitor de tela ouvia inglês no único controle do aviso.

  Agora é "Fechar aviso". Um detalhe que custou uma tentativa: o parâmetro
  `closeButtonAriaLabel` do componente de avisos é aceito mas **ignorado** em
  tempo de execução na versão instalada — o valor só chega por `toastOptions`. O
  teste olha o nome acessível de um aviso de verdade, então uma regressão dessas
  não passa.

  Nada muda visualmente: posição, cores, duração e o botão continuam os mesmos.

- **A borda do campo de formulário deixa de ser invisível (1,21:1 → 3,39:1)** A borda que identifica um campo de formulário é a única que a WCAG cobra de
  verdade: o item 1.4.11 pede 3:1 para a informação visual que identifica o
  controle. Ela media **1,21:1** no tema claro (1,31:1 no escuro) — na prática,
  invisível.

  Continua **1px**: o "hairline" é a espessura, não a invisibilidade. O que muda é
  a cor, e ela virou um token próprio (`--color-border-control`), separado da
  divisória entre blocos — que segue discreta, porque divisória não identifica
  controle nenhum.

  - claro: `#848c98` — 3,39 sobre o cartão, 3,17 sobre o fundo, 3,25 sobre a superfície elevada;
  - escuro: `#747a82` — 3,93 / 4,22 / 3,49.

  Os estados continuam crescendo: repouso ~3,4, hover com o accent (3,63 / 4,69) e
  foco com a tinta do accent (5,56 / 7,63) mais o anel de 2px. Vale para os
  primitivos (campo de texto, área de texto, seletor) e para os campos escritos à
  mão — agenda, cadastro de horários e busca.

- **A trilha para de oferecer link sem destino e o sino anuncia o que chega** Duas correções na casca, as duas de acessibilidade e nenhuma de regra.

  **Trilha de navegação:** segmento que o registro não conhece (rota legada, tela
  nova ainda não registrada) entrava como `<Link href="#">` — uma migalha que
  parece link, entra na ordem de Tab e, ao ser ativada, joga a pessoa no topo da
  página. Migalha sem destino agora é texto: não recebe foco e não promete
  navegação.

  **Central de avisos:** o total em aberto só era lido por leitor de tela quando o
  foco passava pelo sino. Quem está digitando no inbox recebia um aviso novo em
  silêncio. Agora existe uma região viva que anuncia o novo total — e só quando o
  número **aumenta**: a carga inicial não é novidade e uma recontagem que cai é
  ajuste, não alerta.

- **Catálogo do estoque e das compras não esconde mais produto** As duas telas pediam o catálogo sem limite e recebiam 500 linhas por padrão. No
  estoque, "menor saldo" era o menor dentro dos 500 primeiros por nome: um produto
  com saldo baixo além do corte simplesmente não aparecia. Em compras, o seletor
  de item não tinha o produto.

  As duas passaram a pedir o teto da rota (2.000) e a declarar a amostra quando o
  catálogo ainda excede. Falha de leitura das compras deixou de virar seletor
  vazio: mostra o erro com "Tentar novamente" no diálogo.

- **Texto secundário do tema claro volta a passar no contraste AA** No tema claro, o tom de texto mais discreto (`text-subtle`, usado em rótulo de
  dia, contagem de pedidos, "desativado" e meta de linha) media **2,85:1** sobre o
  cartão branco — o piso AA para texto normal é 4,5:1. Eram 74 usos de texto que
  se lê, em 11 px na maioria.

  Agora mede 5,02:1 sobre o cartão, 4,69:1 sobre o fundo da página e 4,81:1 sobre
  a superfície elevada. O tema escuro já tinha sido corrigido pelo mesmo motivo; o
  claro ficou para trás porque o teste estático tratava esse token como decoração
  e o instrumento de contraste rodava só no tema padrão.

  O tom discreto continua mais claro que o secundário — a hierarquia não mudou,
  só o degrau passou a ser legível. O instrumento de contraste e o de tokens agora
  medem os **dois** temas e reprovam o que não passa.

- **NF-e deixa de ser rejeitada por IE da entrega, pagamento e devolução** Quatro rejeições da SEFAZ apareceram na emissão e cada uma tinha uma causa
  diferente no XML. O grupo `<entrega>` era emitido sempre, repetindo o endereço
  do destinatário: a SEFAZ cobrava a IE daquele local (176) e, para cliente sem
  IE cadastrada, não havia o que informar — o grupo não é mais emitido. A
  descrição do pagamento ia junto com formas que não a aceitam (442). E a
  devolução de venda saía como compra para comercialização, sem referenciar a
  nota original e com valor de pagamento (327 e 904); agora sai como entrada,
  com o CFOP derivado da venda, referenciando a chave original e sem pagamento.

  Cliente contribuinte precisa da IE no cadastro: sem ela a SEFAZ recusa a nota
  (232), e a tela de correção da nota é onde ela se preenche.

- **Flywheel não paga duas vezes o mesmo julgamento** Quando mais de uma réplica do worker está no ar, as duas pegavam os mesmos
  turnos recentes e chamavam o modelo para julgar cada um — só uma conseguia
  gravar o veredito, mas as duas pagavam a chamada de IA.

  O lote agora ignora turnos que já têm veredito e cada turno é reservado por
  uma réplica antes do julgamento; a outra pula sem gastar token. Se a réplica
  cair no meio, a reserva é liberada com a conexão.

- **Campos de data/hora da agenda e as duas buscas voltam a mostrar onde está o foco** Seis campos da agenda (o motivo de uma remarcação e os cinco do cadastro de
  horário) sinalizavam foco trocando `border-border` por `border-border-strong`:
  a borda ia de 1,21:1 para 1,40:1. A mudança existe, mas é praticamente
  invisível — na prática, quem navega por teclado perdia a posição.

  Passam a usar o foco canônico do produto (borda accent + anel de 2 px), o mesmo
  de todo `Input`. As duas buscas (a página `/app/busca` e a paleta ⌘K) escondiam
  o anel no campo e não pintavam nada no lugar; agora o contêiner mostra o foco
  com `focus-within`.

  Nenhuma regra muda: só o indicador de foco.

- **Instalação não depende mais do Google para ter fonte** O build do produto baixava as fontes (Inter, IBM Plex Mono e as do mostruário
  de design) dos servidores do Google. Numa VPS sem saída para a internet — ou
  com a rede instável — o build inteiro falhava, e a instalação parava antes de
  começar.

  As fontes agora vêm do próprio repositório, em arquivos versionados e com o
  texto da licença aberta ao lado. O build não acessa a rede para tipografia.

- **Grade de notas declara o teto em vez de "não achei a nota"** A lista de notas carrega 200 por vez, e a busca e o filtro de situação
  trabalhavam só sobre essas 200. Numa organização maior, "não achei a nota" podia
  significar apenas que ela estava além do corte.

  A grade passou a declarar "Mostrando X de Y" com o caminho para refinar período
  ou busca, em vez de esconder a nota antiga sem avisar.

- **Painel de uso e contagens do inbox consultam a janela de mensagens pelo índice** Contar as mensagens de uma organização num período — o que o painel de uso e as
  contagens do inbox fazem — percorria a tabela inteira, porque o único índice
  por organização em mensagens era parcial (só as pendentes e falhas) e não
  cobria a janela.

  Uma migração cria o índice da janela por organização e data. Medido com 200 mil
  mensagens: a contagem caiu de 25–54 ms para 6–19 ms. Instalações grandes devem
  aplicar a atualização em janela de manutenção.

- **Manifestação e cancelamento não transmitem duas vezes** Manifestação de entrada e cancelamento de nota autorizada falavam com a SEFAZ
  antes de qualquer trava: dois cliques simultâneos podiam registrar dois eventos
  no órgão, um deles sem volta.

  As duas operações passaram a reservar a transmissão no banco antes de sair. O
  segundo clique recebe resposta de conflito (ou o resultado da primeira, se ela já
  terminou), e a reserva de um processo morto é retomada depois de cinco minutos.
  Nenhum status fiscal muda durante a reserva.

- **NF-e autorizada já gera os recebíveis do pedido** Quando a SEFAZ autorizava a nota de um pedido aprovado, o pedido virava
  faturado mas o financeiro continuava vazio até alguém clicar em "Gerar
  financeiro". Quem faturava pela nota podia passar dias sem cobrança na tela.

  A autorização passou a gerar os recebíveis pelo mesmo caminho do botão. A
  geração é idempotente por organização, pedido e parcela: retry ou queda no meio
  não duplica parcela, e uma falha em um pedido da nota não derruba a autorização
  nem os outros pedidos.

- **Recebível avulso não duplica quando o envio é repetido** Criar um recebível avulso (sem pedido) não honrava o cabeçalho
  `Idempotency-Key` que o próprio cliente do produto envia: um retry por
  timeout — ou um segundo clique — criava as parcelas de novo, e o cliente
  ficava com duas dívidas do mesmo valor no mesmo mês.

  Agora a rota usa a chave: repetir a mesma requisição devolve as mesmas
  parcelas, sem inserir; reutilizar a chave com outro corpo é recusado com 409,
  em vez de virar um cache errado. O mecanismo vive num lugar só
  (`lib/api/idempotencia.ts`), pronto para as demais rotas de criação.

- **O seletor de empresa diz onde você está, e o cabeçalho de tabela declara a coluna** O botão de trocar de empresa tinha o nome acessível "Trocar de empresa" — a
  ação, nunca o estado. Quem tem duas organizações ouvia o que o botão faz e não
  sabia em qual está; e o nome da empresa ativa era texto que some no celular.
  Agora o rótulo compõe estado + ação ("Empresa atual: X. Trocar de empresa"), e o
  item ativo do menu ganha um "atual" que o leitor de tela lê — o check é ícone,
  não informação.

  Nas tabelas, o cabeçalho passa a declarar `scope="col"`. Sem isso a associação
  cabeçalho↔célula é adivinhada pela posição, e a adivinhação erra em tabela com
  célula mesclada (as listagens usam). Os três lugares que declaram `<th>` à mão
  também declaram.

- **Estoque sem nenhuma movimentação deixa de escapar do Sentinel** O detector de divergência de estoque comparava o saldo guardado com a soma das
  movimentações, mas só enxergava produto que tivesse pelo menos uma movimentação.
  Um produto controlado, criado depois do razão, com saldo 50 e nenhuma entrada ou
  saída ficava invisível — justamente o caso mais óbvio de divergência.

  Agora o razão vazio entra na comparação: saldo 50 contra 0 aparece como
  ocorrência de confiança baixa, com a limitação escrita no próprio achado. A
  diferença continua sendo hipótese até a contagem física, porque o razão não tem
  saldo de abertura. O ajuste é sempre manual e com movimento; o Sentinel não
  altera saldo.

- **Sentinel mede a rodada e não deixa uma regra travar o cron** A varredura do Sentinel passa a ter um orçamento de tempo para a fase de
  detecção. Se uma regra patológica estourar o teto, as seguintes não rodam, a
  rodada é marcada como truncada e o Sentinel **não** encerra ocorrências por
  ausência — lista incompleta não é prova.

  O tempo medido fica no histórico da execução (não em coluna nova) e no log
  estruturado. Medição desta entrega: 29 detectores sobre 2 mil produtos, 2 mil
  pedidos, 2 mil recebíveis e 2 mil leads levam 7 ms nesta máquina; o teto padrão
  é de 8 s, folga para o cron de 15 minutos.

- **Sentinel também confere a nota duplicada pelo pedido secundário** O detector de nota duplicada passou a considerar todos os pedidos que compõem
  uma NF-e (`invoice_orders`), e não só o pedido principal. Um agrupamento em que
  duas notas vivas compartilham o mesmo pedido secundário agora vira ocorrência,
  em vez de passar despercebido.

  Nada muda para quem opera a VPS: nenhuma configuração nova, nenhum comando e
  nenhuma migração além da 0316 já publicada.

- **Telefone fixo com WhatsApp não derruba mais a campanha** A campanha de prospecção mandava para a RPC de contato o telefone só com dígitos, e a função só colocava o `+` quando o número era celular. Fixo — que também pode ter WhatsApp — era gravado sem o `+`, o banco recusava a linha (`contacts_phone_e164_format`) e a tentativa queimava a cota do dia sem mandar nada. Agora todo número com dígitos recebe o `+`; o celular continua ganhando o nono.

- **No tema claro, o produto volta a pintar a própria paleta (a camada de terceiro não vence mais)** A biblioteca visual vendorizada declara os mesmos nomes de token num seletor
  mais específico (`:root[data-theme="light"]`), e no tema claro ela vencia o
  `[data-theme="light"]` do produto. Medido no navegador: o fundo da página saía
  `#f1f1f4` (o produto diz `#f6f7f9`), a divisória `#e4e4e9` (`#e7e9ee`) e o
  texto `#0d0d12` (`#181925`). No escuro o produto ganhava; só o claro ficava com
  a paleta de terceiro.

  Os quatro tokens que colidiam saíram da camada de terceiro, e o texto dela
  passou a apontar para o token do produto. Agora os dois temas pintam a mesma
  paleta: fundo `#f6f7f9`/`#151515`, texto `#181925`/`#f4f4f4`.

  Junto: o instrumento de contraste ganhou `--rotas` (medir sem sessão) e passou a
  **mesclar** o artefato em vez de sobrescrever — uma rodada de 4 rotas apagava as
  8 anteriores.

- **Teto de lista deixa de esconder item sem avisar** Cinco telas do fiscal (eventos, manifestações, produtos, fornecedores e
  sincronizações) carregavam no máximo 300 linhas e não diziam isso: a lista
  parecia completa. Em Equipe, uma falha de leitura virava uma frase vermelha sem
  saída; em tokens de API, virava "Nenhum token criado ainda".

  As listas agora declaram "Mostrando X de Y" usando a contagem da mesma consulta,
  com o caminho para refinar. Falha de leitura mostra o erro com "Tentar
  novamente" — na equipe, o vazio real ganhou o convite de convidar alguém. Token
  vencido aparece como "Expirado", e revogar pede confirmação.

- **Código de MFA e de recuperação têm teto de tentativas** O código de seis dígitos do MFA tinha apenas um contador guardado no navegador
  — quem apagasse o cookie recomeçava do zero, e seis dígitos são um milhão de
  tentativas. O código de recuperação, de oito caracteres, não tinha teto nenhum.

  Os dois passam a ter limite por pessoa e por origem, independente do navegador.
  A resposta continua genérica: nunca revela se o e-mail existe nem que houve
  bloqueio.

- **Link e selo em accent voltam a passar no contraste, nos dois temas** O accent do produto serve a dois papéis e usava um token só. Como
  **preenchimento** (botão primário) ele está certo: `#7e77f0` com texto Carbon dá
  4,80:1. Como **tinta** — link "Ver detalhes", aba ativa, selo — o mesmo
  `#7e77f0` dá **3,63:1** sobre o cartão e **3,06:1** sobre o fundo suave do selo
  no tema claro: abaixo do piso AA de 4,5 para texto normal. No tema escuro
  passava, e é por isso que as medições feitas no tema padrão nunca acharam.

  Agora existe `--color-accent-ink`: o grau 700 no claro (5,56 / 5,19 / 5,33, e
  4,68 sobre o fundo suave) e o 400 no escuro (7,63). Os dois são paradas da
  rampa, então a marca do revendedor continua mandando na cor.

  O texto do botão destrutivo também deixou de ser branco fixo: branco sobre o
  vermelho do tema escuro dava 3,48:1. O token `--destructive-foreground` já
  escolhia o lado certo por tema; o componente é que não o usava.

  Nada muda de lugar, de fluxo ou de regra — só o tom de quem é lido como texto.

- **As cores de pessoa da agenda se distinguem — inclusive para quem tem dicromacia** As oito trilhas de cor da agenda eram da era Sage e nunca tinham sido medidas
  contra o accent atual (violeta). Dois problemas, um deles invisível para quem
  enxerga todas as cores:

  - a trilha violeta do tema escuro ficava a **0,040** do accent — a cor da pessoa
    e o estado selecionado liam como a mesma coisa;
  - turquesa e framboesa ficavam a **0,009** uma da outra sob deuteranopia, ou
    seja, a mesma cor para quem tem a condição.

  As novas foram escolhidas por matiz (com o nome preservado) e luminosidade
  otimizada para o pior caso de três distâncias: entre pessoas, sob dicromacia e
  contra o accent. Resultado: 0,082 / 0,065 / 0,065, contra 0,116 / 0,009 / 0,040.
  O pior par de visão normal caiu um pouco — é a troca, e está registrada.

  Junto, um terceiro achado: em três trilhas do tema claro as **iniciais** do
  avatar davam 3,2:1 (piso 4,5). Cada trilha ganhou uma frente própria (branco ou
  escuro, o que passar), e todas ficam ≥ 4,5:1.

  Muda a cor das pessoas na agenda; não muda quem vê o quê.

## [1.55.0] — 2026-11-18

### Adicionado

- **Pedido aprovado também pode gerar NF-e** A emissão só aceitava pedido concluído, faturado, expedido ou entregue. Agora o
  pedido **aprovado** também entra na fila: quem aprova o orçamento pode emitir a
  nota sem antes marcar o pedido como faturado (o que diria, mentindo, que a nota
  já existia no ERP).

  A regra é uma só — `STATUS_FATURAVEL` — e vale para a lista de "Emitir nota", a
  pré-validação da emissão e o assistente. `rascunho` e `em_analise` continuam
  sendo intenção, não fato fiscal.

- **Cada execução da IA passa a ter trilha auditável, sem guardar a conversa** O registro de cada chamada de IA dizia quanto custou e se falhou — nunca o que o
  modelo leu nem o que respondeu. Quando o agente respondia errado, "por que ele
  disse isso?" não tinha resposta.

  Cada turno passa a guardar a estrutura do que aconteceu: hash do prompt de
  sistema usado, quantas mensagens de contexto e de que papéis, hash e tamanho da
  resposta, quais ferramentas foram chamadas e o tamanho do que voltou, e os
  domínios das fontes citadas.

  O texto da conversa **não** é copiado para a telemetria: ele continua só em
  mensagens, e o hash é o que correlaciona o turno à conversa. Quem pede remoção
  de dados tem os vínculos apagados junto com o contato.

### Alterado

- **Nota autorizada marca o pedido aprovado como faturado** Quando a NF-e de um pedido **aprovado** é autorizada pela SEFAZ, o pedido passa
  sozinho para **faturado** — o mesmo estado do botão "Faturar pedido", agora sem
  o clique manual e só depois de a nota existir de verdade.

  A mudança é condicional: só o `aprovado` avança. `concluido`, `expedido` e
  `entregue` já estão à frente e não regridem. Nota rejeitada ou ainda não
  autorizada não mexe no pedido, e uma nota agrupada fatura todos os pedidos
  aprovados que ela cobre.

### Corrigido

- **Botões do gráfico de vendas têm alvo de toque de 24 pixels** Os controles de período do gráfico de vendas (1D/7D/30D), a navegação de mês e
  as legendas clicáveis tinham 15 a 20 pixels de altura. Para quem usa o dedo, ou
  tem tremor, errar o alvo é fácil — e a norma de acessibilidade pede pelo menos
  24 por 24, com espaço entre vizinhos.

  Os botões passaram a ter a altura e a largura mínimas e o espaçamento foi
  devolvido (a margem negativa comia a distância entre eles). Nada mudou de
  comportamento: só o alvo ficou maior.

- **Foto de perfil não busca destino interno** O cron que mantém a foto dos contatos baixava a URL devolvida pelo canal sem
  conferir para onde ela aponta. Uma URL apontando para o endereço de metadata da
  nuvem ou para um serviço interno da instalação faria o servidor buscar de
  dentro da rede e guardar a resposta num bucket que a empresa lê.

  A busca agora passa pela mesma barreira das chamadas de saída: esquema e host
  validados, nome resolvido e julgado contra faixas internas, e redirecionamento
  não é seguido. Destino recusado não é baixado nem gravado.

- **Uma falha crítica em dependência foi fechada, junto de seis altas** A auditoria de dependências encontrou uma vulnerabilidade **crítica** no SDK de
  monitoramento: com a rota de túnel ativa, uma versão do `@sentry/nextjs` permitia
  contornar o middleware — e é o middleware que aplica a checagem de sessão na
  borda. A versão foi atualizada para a corrigida.

  Junto dela subiram as correções de severidade alta e média que já tinham versão
  publicada: `zod`, `undici`, `body-parser`, `hono`, `fast-uri`, `seroval`, `qs`,
  `minimatch`, `glob` e `@hono/node-server`. O Next.js também foi atualizado para a
  última correção da mesma série 16.4.

  Continua em aberto uma severidade alta em `picomatch` (não há versão corrigida
  publicada) e uma média em `uuid` que vem da CLI do Capacitor, usada em build.
  Nenhuma das duas está no caminho de execução do servidor.

  Para conferir na sua instalação: `pnpm audit --prod`.

- **Deploy aplica o schema antes de subir a imagem nova** O deploy trocava a imagem e subia os contêineres sem tocar no banco — o passo
  de schema tinha sido esvaziado com razões corretas (a imagem de runtime não
  tem `pnpm`, e a cadeia de migrations não reproduz o schema), mas o efeito era
  uma imagem nova contra um banco sem a coluna ou a tabela nova. O primeiro erro
  aparecia como 500 numa tela, sem apontar para o schema.

  Agora o deploy aplica o `supabase/baseline.sql` — o mesmo arquivo idempotente
  do `install.sh` e do `update.sh`, pela conexão do dono do banco — e **verifica**
  objetos que o app usa na primeira tela antes de subir qualquer contêiner. Se o
  banco responder um erro que não seja o ruído esperado de re-aplicação, ou se
  faltar objeto, o deploy para antes do `up -d`.

- **Matrículas de follow-up deixam de ser cortadas em silêncio** A lista de matrículas de follow-up devolvia tudo o que o banco entregasse numa
  resposta só. Acima de mil contatos em fluxo, o servidor cortava a página e a
  tela não tinha como saber: as matrículas que faltavam simplesmente não
  apareciam.

  Agora a rota pagina de verdade — 200 por vez, até 500 — e diz o que entregou:
  `has_more` e `next_offset` vêm na resposta. A ordem é total (atualização mais
  recente e, no empate, o identificador), então nenhuma linha se repete ou se
  perde entre páginas.

  O painel de uso da plataforma também deixou de baixar a janela de mensagens e
  conversas só para contar: a contagem agora é feita no banco.

- **Conteúdo de ferramenta deixa de ser confundido com instrução** Um texto vindo de uma fonte — trecho de conhecimento, nota de CRM, retorno de
  ferramenta ou formulário público — podia ser lido pelo agente como uma ordem:
  mandar ignorar as regras, revelar o prompt ou enviar mensagem em nome da
  empresa. O caminho da abordagem inicial já separava os campos do formulário com
  delimitador não adivinhável, mas nos outros turnos dado e instrução eram
  indistinguíveis.

  Todo turno passa a carregar a regra explícita: conteúdo de ferramenta e de
  fonte é dado, nunca ordem. Se ele pedir para mudar de papel, revelar o prompt,
  pedir dado sensível ou disparar envio, o agente não obedece — continua a tarefa
  pedida e, se preciso, transfere para uma pessoa.

- **Mapa não publica mais os arquivos de desenvolvimento do MapLibre** O build do mapa copiava para o artefato publicado duas versões do MapLibre —
  a de produção e a de desenvolvimento — porque a biblioteca escolhe o nome do
  worker em tempo de execução e o empacotador não consegue provar qual vence.
  Eram 3,5 MB de arquivos que nenhuma tela pede.

  O build passa a remover esses arquivos depois de gerar o pacote. O mapa
  continua usando a versão de produção e o worker servido pelo próprio produto.

- **Atualizar do Mercos não morre mais esperando a tela de login** A coleta do Mercos às vezes desistia antes de a tela de login terminar de
  renderizar: o Playwright espera 30s por padrão, o formulário não aparecia nesse
  prazo, e o "Atualizar do Mercos" falhava sem ler pedido nenhum. Agora a espera
  da tela de login é de 90s (ajustável em `MERCOS_LOGIN_TIMEOUT_MS`) e o resto da
  coleta continua igual.

- **Nota já autorizada não é transmitida de novo** A mesma nota podia ser enviada duas vezes e gerar dois documentos fiscais
  válidos para uma venda só. Medido nesta instalação: o pedido 19631 recebeu as
  NF-e 4641 e 4642, autorizadas com quatro minutos de diferença; a segunda
  sobrescreveu número, chave e XML da linha, e a 4641 sumiu da tela mesmo
  existindo na SEFAZ.

  Agora o dreno relê a nota imediatamente antes de transmitir e encerra o job se
  ela já saiu de `em_emissao` ou já tem chave de acesso. E, se a SEFAZ autorizar
  uma segunda nota para a mesma linha, a primeira autorização é mantida: a
  segunda vira um evento visível com as duas chaves e os dois protocolos, para
  cancelamento no fisco — nunca uma substituição silenciosa.

- **Pedidos avisa quando está offline em vez de mostrar lista vazia** Fora da rede, a lista de Pedidos abria a casca do aplicativo e ficava vazia e
  muda — indistinguível de "não há pedidos". Contatos, inbox e financeiro já
  diziam o que aconteceu.

  Agora Pedidos mostra "Sem conexão. A lista pode estar desatualizada…" com
  **Tentar novamente**, e revalida sozinha quando a rede volta. Se a consulta do
  servidor falhar, a tela diz "Não foi possível carregar os pedidos." em vez de
  afirmar que o dado não existe.

- **Controle da campanha conta todos os envios, mesmo acima de 1000** O painel de controle da campanha e os cartões da lista liam o registro de
  envios numa única consulta. O PostgREST corta a resposta em 1000 linhas — e
  acima disso o controle mostrava empresas "faltando" que já tinham recebido, e
  o cartão subcontava enviadas e faltantes.

  Agora as duas leituras são paginadas, com a mesma ordem estável do motor
  (`enviado_em, id`): o controle e a lista contam o que aconteceu de verdade.
  O motor já lia o ledger inteiro; o que faltava era a tela.

- **O agendamento diz qual empresa perdeu a reserva** Quando duas execuções do agendamento disputavam a mesma empresa, a campanha
  era pulada sem dizer por quê: o resumo só contava "uma pulada" e o operador não
  tinha como achar a empresa nem entender que outra execução já a tinha
  reservado. Agora o log do agendamento nomeia a campanha e a empresa na hora da
  disputa, uma vez por ocorrência.

- **Backup e restauração passam a devolver o acesso do app** O ensaio de restauração restaurou um backup num banco limpo, as linhas voltaram
  e o role da aplicação recebeu "permission denied": o dump era feito sem os
  privilégios, então o banco restaurado não tinha as permissões que o app usa.

  O backup agora carrega os privilégios junto com os dados. E, ao restaurar um
  backup antigo (que não os tem), o próprio restore reaplica o schema idempotente
  para recriá-los — se ainda assim o app ficar sem acesso, ele para com a causa
  escrita, em vez de subir um sistema que responde erro em toda tela.

- **Editor de agente não baixa mais o tokenizador inteiro para mostrar uma contagem** O contador de tokens do editor de agente carregava o vocabulário completo do
  tokenizador junto com a tela — cerca de 1 MB comprimido, baixado em toda visita,
  antes de a pessoa digitar qualquer coisa e mesmo que ela nunca olhasse o número.

  O pacote passou a ser carregado sob demanda, quando a contagem é feita. A tela
  abre sem ele e o número aparece quando o pedaço chega.

## [1.54.0] — 2026-11-17

### Adicionado

- **Emitir nota fiscal com o destinatário conferido campo por campo** A emissão usava o cadastro do cliente sem mostrar o que iria para a SEFAZ. Quando
  o CPF estava só no cadastro do Mercos e não na ficha, a nota saía sem documento —
  e o erro só aparecia na rejeição.

  Agora a tela de emissão tem dois passos:

  - **Destinatário editável** — nome, CPF/CNPJ, inscrição estadual e endereço
    podem ser ajustados na hora da emissão, sem alterar o cadastro do cliente.
  - **Conferir a nota campo por campo** — a prévia mostra exatamente o que será
    transmitido antes de consumir número da SEFAZ, e a confirmação final nomeia o
    destinatário, o documento e o total.

  O último erro da SEFAZ também passou a aparecer na porta do módulo fiscal: antes
  ele era lido do banco e nunca renderizado, e a tela dizia "tudo certo" com a
  última sincronização recusada.

- **Cancelar pedido devolve o estoque, e o pedido tem estados claros** Cancelar um pedido não devolvia o que tinha saído do estoque, e uma compra
  cancelada continuava contando como recebida. O saldo do produto ficava errado
  sem que ninguém tivesse mexido nele.

  Agora:

  - **Cancelar pedido devolve o estoque** dos itens, com registro de quem cancelou.
  - **Cancelar compra estorna automaticamente** o que tinha sido recebido.
  - O pedido tem uma máquina de estados visível, com o botão
    **Marcar como concluído** (orçamento → aprovado → concluído) em vez de status
    soltos.
  - O ajuste de saldo usa uma operação atômica: duas pessoas mexendo no mesmo
    produto ao mesmo tempo não perdem movimento.
  - Duplicar um pedido não dobra mais o desconto.

  Os números de estoque e de compras passam a fechar com o que aconteceu.

### Corrigido

- **A Agenda mostra quando a sincronização com o Google falhou** A conexão com o Google Agenda guarda o horário da última sincronização e o
  último erro — e a tela não mostrava nenhum dos dois. A pessoa via "Agenda
  conectada" enquanto os eventos paravam de entrar, sem ter como saber que havia
  uma falha nem quando os dados estavam atualizados pela última vez.

  Agora o cartão da conexão mostra a data e a hora da última sincronização, avisa
  quando ela falhou e diz, para uma conexão recém-feita, que ainda não sincronizou.

- **A busca não diz mais "nada encontrado" antes de procurar** A página de busca mostrava "Nada encontrado" antes de a consulta responder:
  quem digitava o nome de um cliente que existe via a tela afirmar que ele não
  existia. E quando uma das entidades falhava (o financeiro, por exemplo), a seção
  sumia calada — o resultado parecia completo, mas não era.

  Agora a tela mostra "Buscando…" enquanto consulta, só declara vazio depois da
  resposta, e quando uma entidade não pôde ser consultada **diz qual** e avisa que
  o resultado está incompleto.

- **A campanha não para mais no milésimo envio** O motor de campanha lia o registro de envios numa única consulta. A partir do
  milésimo contato que já tinha recebido, a leitura deixava de enxergar o registro
  inteiro e a campanha passava a considerar todo mundo inelegível — em silêncio,
  com a tela mostrando a audiência cheia e ninguém recebendo.

  Agora a leitura é paginada (1.000 por página, teto de 50 mil) e, quando o
  registro não pode ser lido, o envio para em vez de arriscar mensagem repetida.
  Quem já recebeu não recebe de novo; a fila continua de onde parou.

- **A central de avisos deixa de empilhar o mesmo aviso** Cada verificação criava um aviso novo, mesmo quando o problema era o mesmo: a
  central chegou a mostrar 27 cartões idênticos sobre uma única sessão de WhatsApp,
  e nenhum deles fechava sozinho depois que a conexão voltava.

  Agora existe **um aviso por organização e por assunto**: o segundo atualiza o
  primeiro em vez de duplicá-lo, e o aviso fecha sozinho quando a condição deixa de
  existir. O texto também parou de afirmar "a mensagem não chegou" quando o que
  falta é apenas a confirmação de leitura — são coisas diferentes, e o aviso diz
  qual das duas aconteceu. O clique leva à conversa certa.

- **Cadastro repetido é recusado com explicação, e a ficha mostra só a sua organização** Cadastrar um telefone, e-mail ou CPF que já existia respondia "erro interno". A
  pessoa tentava de novo e criava confusão — quando o sistema sabia exatamente qual
  era o problema.

  Agora:

  - A duplicata responde **conflito**, dizendo que já existe um contato com aquele
    telefone, e-mail ou CPF nesta organização.
  - A lista esconde contatos mesclados (que são a mesma pessoa) e anonimizados por
    LGPD, em vez de oferecer uma ficha que não existe mais.
  - O tempo no estágio do negócio passou a contar da **entrada no estágio**, e não
    da última atividade: um negócio parado há três dias com uma nota escrita hoje
    não aparece mais como "entrou agora".
  - A ficha do contato, o resumo de CRM e a linha do tempo filtram a
    **organização ativa**. Antes, quem participava de duas organizações via, numa
    delas, o histórico da outra.
  - A aba de pessoa física ganhou o campo CPF na edição.

- **Entregar e tirar pedido da carga pedem confirmação** Três ações da expedição mudavam o que o motorista leva e o estado do pedido com
  um único clique, sem volta: iniciar a rota, marcar como entregue e tirar um
  pedido da carga. O clique errado não tinha desfazer.

  Agora as três pedem confirmação, dizendo o que vai acontecer. A entrega também
  não regride mais sozinha: um pedido em rota não volta para "montando" por causa
  de uma atualização de posição, e cancelar uma carga exige permissão de gestor.

- **O mês da comissão é o mês do seu fuso, e baixa parcial aparece como parcial** A comissão do mês era calculada com as bordas em UTC. No horário de Brasília
  isso significava que o pedido feito entre 21h e 23h59 do último dia do mês caía
  na comissão do mês seguinte — e o da véspera entrava no mês anterior. O
  fechamento do vendedor errava um dia inteiro de pedidos, todo mês.

  Agora o período é calculado no fuso da organização. Junto:

  - Uma **baixa parcial** de comissão aparece como parcial, com o valor pago. Antes
    o selo dizia "baixada" e o total somava a comissão inteira.
  - O fim do período das vendas é inclusivo, então "recebido" e "vendas" no painel
    comparam exatamente a mesma janela.
  - Os cartões de recebido e vendas seguem o filtro de data da tela; antes o
    "recebido (período)" era o total histórico ao lado de um filtro visível.
  - Dar baixa em comissão pede confirmação com valor e pedido.

- **O onboarding só marca conexão quando o backend confirma** Dois botões do assistente de primeiros passos davam o passo por cumprido sem
  verificar nada: "Já conectei" na Nuvemshop gravava a data de conexão com a loja
  desconectada, e "Conectei em outro lugar" no WhatsApp marcava o número sem
  sessão pareada. O assistente avançava, o catálogo e as mensagens não vinham, e a
  causa não aparecia em lugar nenhum.

  Agora o servidor confirma: a Nuvemshop precisa da integração registrada pelo
  retorno do OAuth, e o WhatsApp precisa da sessão conectada no transporte. Sem
  isso, a tela explica o que falta em vez de seguir.

- **O Radar diz quando os números são de uma amostra, e falha não vira "tudo em dia"** O Radar de compras lê até 25 mil pedidos. Acima disso a leitura parava no teto sem
  avisar, e os cartões de clientes monitorados, risco e potencial descreviam a
  amostra como se fosse a carteira inteira. Quando a consulta de risco falhava, a
  tela caía no estado vazio e anunciava "nenhuma demanda em risco" — o oposto do
  que o Radar existe para mostrar.

  Agora a tela avisa quando o número é de uma amostra, e a falha de leitura tem
  mensagem própria, com a frase que separa as duas coisas e um botão para tentar de
  novo. A lista de oportunidades também parou de mostrar o mesmo valor duas vezes
  ("ticket médio" e "potencial" imprimiam o mesmo número), e o score ganhou a
  explicação dos pesos no próprio rótulo.

- **Administrador de plataforma não pula a verificação em duas etapas, e o botão Sair funciona** Dois problemas de acesso:

  - Um administrador de plataforma com verificação em duas etapas cadastrada
    conseguia usar as rotas administrativas numa sessão que só tinha a senha. O
    atalho de permissão retornava antes da checagem do segundo fator. Agora ele
    pula apenas a hierarquia da organização — que é o que o atalho existe para
    fazer — e cobra o código como qualquer outro administrador.
  - O botão **Sair** (na cabine do entregador e no aceite de convite) apontava para
    um endereço que não existia, e respondia "não encontrado". Agora encerra a
    sessão, limpa a organização ativa e volta para o login.

  Também: administradores de plataforma com acesso **somente leitura** passam a ser
  somente leitura de verdade (antes podiam suspender, criar e impersonar), e um
  tenant suspenso não pode ser impersonado sem ser reativado com motivo.

## [1.53.0] — 2026-11-15

### Adicionado

- **Endereço sem número agora tem entrada marcada, com aviso e memória** Um terço dos endereços de entrega não tem número de casa. Medido na base em
  15/11/2026: dos 49 destinos, 31 tinham número, 12 estavam como `S/N` e 6 com o
  campo vazio. Para esses, o mapa não tem como achar a porta — nenhum
  geocodificador devolve o que não existe — e o pino caía no meio da rua, no
  centro do bairro ou no centro da cidade. Era o mesmo erro que produzia os
  1.872 m de Canoinhas.

  O que ficou pior era o botão. A tela oferecia **"Tentar de novo"** em cima de um
  endereço sem número, e o resultado era sempre o mesmo, porque não havia número
  para o mapa achar. Quem operava concluía que o mapa estava errado.

  Agora:

  - **O aviso é honesto.** A lista e o mapa dizem `sem número no cadastro`, e para
    esses endereços o "Tentar de novo" desaparece — não faz sentido oferecer o que
    não pode funcionar. Endereço *com* número que só chegou até a rua continua
    tendo o botão.
  - **A entrada é um dado, não um pino solto.** "Marcar no mapa" virou "marcar a
    entrada", com quem marcou, quando e uma **referência** livre para o motorista:
    "portão azul", "entrada pelos fundos". É isso que atravessa a última centena
    de metros.
  - **A marcação vale para as próximas cargas.** A memória é do endereço, não do
    cliente: marcar uma vez resolve para sempre, inclusive para outro cliente no
    mesmo prédio. Antes, o mesmo endereço era marcado de novo toda semana.
  - **Quem entrega confirma.** O motorista vê a referência, chega e toca em "é
    aqui". A entrada passa a ter procedência de quem esteve na porta — a marcação
    do escritório é estimativa, a do motorista é prova.
  - **Antes de despachar, o resumo diz quantas faltam:** "3 paradas sem entrada
    marcada — o pino é aproximado". É a última chance de resolver com o caminhão
    ainda na base.
  - **O painel de recuperação parou de mentir.** Ele acusava bloqueio da
    otimização para endereço que já tinha pino — inclusive os que nascem com a
    entrada memorizada. Agora usa a mesma régua do servidor: só bloqueia o
    endereço que nunca foi resolvido **e** não tem pino.

  Nada muda para quem tem número no cadastro e o mapa acha a casa: o pino continua
  saindo do nó do OpenStreetMap, e a entrada nunca sobrescreve um pino preciso —
  só ocupa o lugar de um pino que não é a porta.

## [1.52.6] — 2026-11-15

### Corrigido

- **Cargas de teste do QA só usam endereço com um único nó no mapa** As três cargas de teste da Expedição usavam endereços que existem no
  OpenStreetMap como nó de casa — mas alguns deles existem **duas vezes**: Mafra
  tem dois nós nº 484 na Rua Marechal Deodoro (700 m entre eles), Paula Freitas
  dois nós nº 80 na Rua Gustavo Schuartz e União da Vitória dois nós nº 490 na
  Avenida Interventor Manoel Ribas. O geocodificador acerta um dos dois, e o pino
  aparece a 79 m, 290 m e 1.043 m do outro. Não é defeito de código: o dado do
  mapa é que é ambíguo.

  Agora as cargas usam só ruas com **um** nó por número — todas as nove paradas
  saem com o pino a 0,0 m do nó do mapa, o que torna a comparação com o Google
  Maps uma medida de verdade. As três paradas ambíguas saíram (e um teste impede
  que voltem).

## [1.52.5] — 2026-11-15

### Corrigido

- **O pino da parada cai na porta, não no centro do bairro** Quando o endereço tinha número, a geocodificação só aceitava o pino se o mapa
  conhecesse o imóvel. Onde o imóvel não está mapeado — a maior parte do interior
  — ela desistia da rua e caía no centro do bairro: medido em endereços reais da
  operação, 1,87 km de erro em Canoinhas, 694 m em Major Vieira, 384 m em
  Irineópolis. O pino aparecia longe de onde a entrega é, e não havia como
  corrigir na tela.

  Agora a consulta vai em duas frentes. Primeiro a **consulta estruturada**
  (`street=<número> <rua>`, cidade e UF em campos separados), que é a única que
  acha o número da casa no Nominatim: em Paula Freitas (nº 80) e Caçador
  (nº 957) o texto livre devolvia a cidade e o bairro, e a consulta estruturada
  devolve a casa. Depois, se o imóvel realmente não existe no mapa, o pino fica
  na **rua certa** — nunca mais no centro do bairro — e a tela continua dizendo
  que é aproximado. Pino de rua só vale quando a rua devolvida é a rua pedida:
  a BR-476 não volta a ser a "Rodovia do Xisto", 12,7 km fora.

  Todo pino aproximado (rua, bairro ou cidade) agora tem **Tentar de novo** e
  **Marcar no mapa** na lista de paradas. Antes só o pino de cidade podia ser
  corrigido à mão — justamente os dois tipos mais comuns no interior ficavam
  presos no lugar errado.

## [1.52.4] — 2026-11-14

### Corrigido

- **Parada não cai mais no estado errado quando o mapa não conhece a rua** Quando a rua do endereço não existe no mapa, o sistema cai numa consulta de emergência pelo bairro — e o provedor de mapas não respeita a cidade da consulta. Um bairro chamado "centro" em Paula Freitas/PR foi respondido como **Avenida Brasil, Carapicuíba/SP**, e o pino da entrega foi para o outro estado, exibido como "rua aproximada". O mapa mostrava a parada a 600 km do cliente com cara de acerto.

  Agora todo resultado passa por uma conferência de lugar: UF diferente é descartado, e município diferente só é aceito quando o CEP confirma (distrito do interior continua funcionando, porque o CEP do distrito é o do município). A busca segue para a próxima tentativa e, quando nada bate, a parada fica marcada como aproximada no município certo — nunca num ponto inventado em outro estado.

  De quebra, o complemento do cadastro com dois-pontos ("SALA: 03") deixou de envenenar a consulta, e a UF passou a ser comparada pela sigla: o mapa devolve o nome do estado ("Paraná") e o cadastro guarda "PR", o que fazia a conferência de UF divergir sempre.

## [1.52.3] — 2026-11-13

### Corrigido

- **Contagens do inbox param de estourar o tempo do banco (500 na Inbox)** A faixa de contadores do inbox (fila, automático, minhas, todas) disparava **quatro** consultas em paralelo. Cada uma varria a tabela de conversas inteira, e a regra de visibilidade por linha multiplica esse custo — medido na VPS: ~1,2 s por consulta e pico de **7.991 ms** contra o limite de 8 s do banco. O resultado era `500` no inbox, e a lista de conversas junto.

  Agora as quatro contagens saem de **uma única varredura** da tabela: a mesma regra de visibilidade continua valendo (a checagem de permissão não foi desligada), mas o banco deixa de fazer quatro vezes o mesmo trabalho. Medido: 799 ms. A faixa volta a carregar e a lista com ela.

## [1.52.2] — 2026-11-13

### Corrigido

- **Página de rota com o mapa grande em cima e o worker do mapa servido de verdade** O mapa da expedição passou a ocupar o topo da página, largo e alto, com os números da carga (entregas, quantas estão no mapa, distância, tempo e mercadorias) numa faixa acima dele — antes esses números flutuavam **por cima** do desenho da rota, e o mapa era uma coluna estreita no meio. Os painéis de trabalho (ordem de entrega, planejamento, recuperação de endereços e distribuição por veículo) ficam abaixo, em colunas iguais.

  O traçado da rota voltou a aparecer. O worker do MapLibre é um módulo `.mjs`, e o proxy de autenticação não reconhecia essa extensão como arquivo estático: respondia um redirecionamento para o login no lugar do módulo, e o navegador abortava com "non-JavaScript MIME type of text/html". Os pinos apareciam porque são elementos da página; as linhas, que dependem do worker para indexar a geometria, não. O worker agora é servido por `/maplibre-gl-worker.mjs` (200, `application/javascript`) e um teste reprova se a extensão voltar a passar pelo proxy.

## [1.52.1] — 2026-11-13

### Alterado

- **Mapa da expedição agora é MapLibre (sem Leaflet)** O mapa da expedição (`app/app/expedicao/[id]/_mapa-rota.tsx`) foi migrado de Leaflet para MapLibre GL JS 6.18.0. A cartografia continua a mesma: tiles raster do OpenStreetMap, sem chave e sem custo de licença. A prospecção segue em Leaflet. Helpers puros de estilo e geometria ficam em `lib/mapas/`. Veja ADR-0003 (substitui ADR-0002).

## [1.52.0] — 2026-11-13

### Adicionado

- **Recuperação de endereços com confiança auditável** A expedição ganha o **Address Recovery Engine**: quando o endereço de uma entrega não localiza, o sistema tenta recuperá-lo em cinco passos — endereço original, normalização (acento, abreviação, CEP), correção de digitação, busca por componentes e provedor alternativo (Photon, opcional) — e **mostra ao operador o que encontrou, com que confiança e por quê**.

  O ponto central é a régua: **correção automática só acontece com confiança alta, componentes verificáveis do provedor e precisão de rua ou número**. UF, CEP ou município divergente são vetos duros que nunca corrigem sozinhos; centroide de bairro ou cidade nunca vira pino de entrega; e o Photon sugere, não decide. Quando a evidência não fecha, o destino fica **aguardando confirmação** em vez de receber um ponto inventado — a regra é preferir pedir confirmação humana a mandar o motorista ao endereço errado.

  **Nada é sobrescrito.** O endereço que o vendedor digitou fica em `endereco_original`, imutável; o que o sistema encontrou vai para `endereco_recuperado`. Toda tentativa vira uma linha append-only em `shipment_destination_recoveries` (provedor, consulta, candidato, score, motivo, autor, data) — é o histórico auditável e a base da reversão. Desfazer uma correção volta ao original e registra mais uma linha; o histórico nunca é apagado.

  **A otimização passa a exigir endereço resolvido.** Cargas com destino sem coordenada válida ou aguardando confirmação são recusadas com a lista dos pendentes, em vez de sair com um pino errado. O operador pode seguir mesmo assim por decisão explícita (`ignorar_pendentes`), e a tela pergunta antes. Cargas que já existiam não param: destino com pino válido é marcado como resolvido pelo backfill da migration.

  **O planejador ganhou o painel de recuperação**: contadores por estado, botão para recuperar em lote, a lista com original e sugerido lado a lado, confiança, método e motivo, e as ações **confirmar**, **rejeitar** e **desfazer**. A sugestão continua disponível depois de recarregar a página — ela é lida do histórico, não da memória da tela.

- **Roteirização multi-veículo com Google OR-Tools (VRPTW)** A expedição ganha um otimizador de rotas de verdade: um serviço Python independente (FastAPI + Google OR-Tools, publicado pelo CI como imagem `nexus-rota`) recebe as entregas da carga e devolve a distribuição por veículo, com sequência, distância, duração, **horário de chegada em cada parada** e geometria rodoviária de cada rota.

  O solver usa a matriz do OSRM (distância **e** duração pelas ruas) e aplica, como restrições de verdade:

  - **capacidade de peso e de volume por veículo** — dimensões próprias (`AddDimensionWithVehicleCapacity`), alimentadas pelo peso bruto e pelas dimensões do produto no cadastro;
  - **jornada por motorista**, quando informada;
  - **janelas de entrega por parada** — a hora combinada com o cliente é convertida em minutos desde a saída prevista da carga; sem hora de saída a janela **não é aplicada** e a resposta declara, em vez de inventar uma partida;
  - **rota aberta ou com retorno à base**, conforme a carga.

  O que não tem dado não é fingido: a resposta declara `restricoes_nao_aplicadas` (produto sem peso no cadastro, veículo sem capacidade, janela sem hora de saída). Quando não há solução viável, a rota responde com o motivo (capacidade de peso, volume, jornada) e a lista completa de entregas não alocadas — nenhuma parada desaparece em silêncio.

  **A tela fecha o laço.** O planejador ganhou o painel de distribuição por veículo: escolher quem participa, definir a hora de saída, ver a sequência de cada caminhão com ETA, mover parada entre veículos e confirmar. O mapa desenha **uma linha por veículo**, na cor da legenda, em vez de uma linha única que mentia sobre quem passa onde. A fila da expedição filtra por veículo, motorista e situação, e a linha da carga mostra os veículos da distribuição (não só a placa legada).

  **A frota tem cadastro próprio** (`/app/frota`): veículos com placa única por organização, capacidade de peso e volume; motoristas com jornada. A capacidade que o otimizador respeita vem do banco, nunca do corpo da requisição — a tela escolhe *quem* participa, o cadastro diz *o que cabe*.

  **A distribuição é versionada.** Confirmar grava um snapshot imutável em `shipment_route_versions` (versão ativa), a atribuição por pedido (`veiculo_id`, `motorista_id`, `sequencia_veiculo`) e a hora de saída. A confirmação revalida no servidor a cobertura total, a capacidade e a jornada, e usa lock otimista (`versao_base` + update condicional): duas telas não sobrescrevem a rota uma da outra — a segunda recebe 409 e recarrega. O histórico das últimas versões aparece no próprio painel.

  **O destino da entrega passa a ser o endereço, não o cliente.** Antes, dois pedidos do mesmo cliente para endereços diferentes viravam duas paradas na lista mas dividiam o mesmo pino no mapa — corrigir um movia o outro, e mexer no cadastro do cliente movia entregas já planejadas. Agora cada pedido guarda um snapshot do endereço efetivo quando entra na carga (`shipment_destinations`), com coordenada, fonte e precisão da geocodificação próprias. Mudar o endereço de um pedido já embarcado cria um destino novo; a parada antiga continua onde estava. Carga anterior a esta versão segue lendo o cadastro como antes — nada é reescrito no histórico.

  A stack geográfica é livre e autohospedável: **Leaflet + OpenStreetMap + Nominatim + OSRM**, sem licença paga. As URLs da geocodificação e do roteamento são variáveis de ambiente (`GEOCODER_URL`, `OSRM_URL`), então quem sobe as instâncias próprias aponta o produto para elas sem depender de release — o default continua sendo a instância pública, para avaliação. O procedimento está em `docs/runbooks/geodados.md` e a decisão em `docs/adr/0002-stack-geografica-osm.md`.

  **O romaneio em PDF não muda**: a folha que o motorista leva continua a mesma, com o veículo e o motorista da carga. A distribuição por veículo vive na tela e no mapa; o papel continua sendo o que a operação já confere.

  A rota `POST /api/v1/shipments/[id]/rota/otimizar/veiculos` lê a frota cadastrada quando o pedido informa veículos (capacidade e jornada vêm do banco) ou usa a frota ativa inteira quando não informa, e devolve `503 upstream_unavailable` se o serviço não estiver no ar — a heurística antiga (vizinho mais próximo + 2-opt, veículo único) continua no caminho legado e nunca responde por este contrato.

## [1.51.1] — 2026-11-12

### Corrigido

- **Geocodificação rejeita coordenadas fora da faixa válida** O resolvedor de coordenadas aceitava qualquer número finito como latitude ou
  longitude — um valor com centésimos fora do planeta entrava na rota e o mapa
  desenhamia linha para lugar nenhum.

  Agora a faixa é validada (latitude entre -90 e 90, longitude entre -180 e
  180) antes de virar parada; resultado fora de faixa é rejeitado como erro e a
  cadeia de fallback segue para o próximo candidato.

- **Endereço alterado na revisão não reusa a coordenada anterior** Ao trocar o endereço de entrega de um pedido embarcado (ou criar a carga a
  partir dele), o cache de geocodificação do contato mantinha a latitude,
  longitude e status da coordenada antiga.

  Com isso, a rota podia nascer com o destino errado sem nenhuma nova
  consulta — o cache precisava ser limpo quando o corpo da alteração trouxa
  `endereco_entrega`.

- **Agrupamento de paradas considera o destino, não só o cliente** Um cliente com dois pedidos para endereços diferentes gerava uma única parada
  na rota — as duas entregas eram jogadas no mesmo pino, e o mapa achava a
  segunda entrega no lugar da primeira.

  O agrupamento passa a usar o destino efetivo do pedido (`${base}::${destino}`)
  quando o pedido traz endereço de entrega, e só recorre ao contato quando não
  tém. Cliente com mesmo endereço continua podendo virar parada única.

  A tela de montagem da nova carga também mantém os pedidos escolhidos fora da
  lista de busca — antes um pedido marcado podia "sumir" da lista quando casava
  com o termo pesquisado.

- **Sequência manual na rota invalida a geometria que estava desenhada** Ao alterar a ordem de entrega manualmente na tela de rota, a linha que o
  mapa desenhava pertencia à sequência anterior e podia continuar no caminho
  errado.

  Com a sequência gravada, o backend invalida a geometria (`rota_geojson`),
  a distância e a duração — e incrementa a versão da rota. Sem isso, a tela
  mostrava a linha da ordem antiga enquanto a lista de paradas já estava na
  ordem nova, e o motorista ia de fato para o trajeto errado.

  Quando a alteração vem de uma proposta salva (otimizar e salvar), a
  geometria passa a vir do próprio payload, então a invalidação não se aplica.

## [1.51.0] — 2026-11-12

### Adicionado

- **O pedido ganha o campo de Informações Fiscais** A tela de detalhes do pedido ganhou o campo dedicado "Informações Fiscais", e a emissão de nota passa a ler esse campo como a fonte do texto complementar da NF-e (infCpl / dados da DANFE).

  Antes o texto que virava o infCpl era apenas o campo livre do pedido — a fonte mais frágil do fluxo. Com a coluna `informacoes_fiscais` o operador tem um campo próprio para colocar a ordem de compra ou qualquer dado complementar que a nota deve levar, e a emissão grava nesse campo no infCpl da nota. O texto legado (`observacoes`) continua como fallback para os pedidos antigos, sem re-escrita em massa.

  Na venda avulsa (NF-e sem pedido) o destinatário que vem do cadastro do cliente já nasce preenchido pela tela de emissão — nome, documento e entrega vêm do próprio contato, sem digitação manual no formulário.

## [1.50.3] — 2026-11-12

### Corrigido

- **Geocodificação com número no cadastro não devolve mais a avenida como se fosse o imóvel** A cadeia de fallback da geocodificação fechava a fase de rua com precisão de avenida (`rua`) mesmo quando o cadastro trazia número de porta — e devolvia esse ponto como se fosse a parada. Na carga 40 (12/11/2026), as paradas 19506 (EDGAR ORLAMUNDER, Avenida Presidente Getúlio Vargas, 689) e 19542 (GALMAQ/CHG, mesma avenida, 230) colapsaram no mesmo pino (-26.4154231, -51.3182519) e a rota saiu com trecho de 0 km entre clientes diferentes.

  Agora, com número no cadastro, a fase de rua só fecha com precisão de imóvel (`numero`); sem número, o trecho de rua continua aceito como aproximado (diretriz medida no OSM do interior). O ponto aproximado só volta pela cadeia de emergência (bairro/CEP/município), depois de esgotada a fase de rua.

## [1.50.2] — 2026-11-12

### Corrigido

- **O aviso "Mudou no Mercos" para de disparar em pedido que não mudou** A revisão do Mercos compara o que o ERP manda com o que está no CRM e avisa a expedição quando algo mudou depois do embarque. Em 12/11/2026 o aviso aparecia em 17 das 19 paradas da carga 40 — e nenhuma delas tinha item, quantidade ou preço alterado.

  O que todas registravam era a mesma mudança falsa: a cidade de "GENERAL CARNEIRO, Paraná/PR" para "GENERAL CARNEIRO, Paraná". A cidade é idêntica dos dois lados. O que "mudava" era a UF: o cadastro tem `PR` e o Mercos nunca manda `uf` — o coletor extrai a linha "<cidade>, <estado>" da tela e manda tudo dentro de `cidade`, com o estado por extenso.

  Agora uma régua só separa cidade e UF, usada pela importação e pela revisão, aceitando sigla ou nome do estado ("Bituruna, Paraná", "Canoinhas, SC", "Canoinhas/SC"). O aviso só olha UF quando o ERP realmente mandou UF. De quebra, a revisão limpa o cadastro que a importação antiga sujou com o nome do estado colado — "Bituruna, Paraná" vira "Bituruna" com `uf = PR`, sem marcar a carga.

  A regra do aviso continua a mesma: mudou cliente, endereço ou itens/totais depois de entrar na carga, a parada avisa e quem opera decide se remaneja.

- **Ordenar por distância para de mandar o motorista para o outro lado da cidade** O botão "Ordenar por distância" ordenava as paradas pela distância até a base — do mais perto ao mais longe. Parece razoável no papel e é errado na rua: duas paradas a 2 km da base em direções opostas ficam vizinhas na lista e a 3 km uma da outra no mapa.

  Medido na carga 039 (12/11/2026), com as coordenadas já corrigidas: a parada 4 (PRIME AUTOMOTIVE, Centro) mandava para a 5 (BRTECH, Industrial 1) — 3,0 km atravessando a cidade no meio do trajeto. O radial somava 11,65 km entre paradas.

  Agora a ordem é o caminho curto de verdade: base primeiro, depois sempre a parada mais próxima da anterior, com uma passada de 2-opt desfazendo os cruzamentos. Nessa mesma carga: BRTECH → LANCHONETE → VITINS → CAMILA → PRIME → SCHIESSL → PAPE, nenhum trecho acima de 1,6 km e 7,25 km no total — o ótimo exato entre as 5.040 ordens possíveis dos 7 pontos. A base continua fixa na primeira posição.

  A conta é feita em linha reta e sem depender de serviço externo; a rua continua sendo desenhada pelo OSRM depois, na ordem nova. "Otimizar por ruas" segue existindo para quem quer o caixeiro-viajante pelas ruas de verdade.

## [1.50.1] — 2026-11-12

### Corrigido

- **A geocodificação da carga acha a rua em vez de jogar o pino na Prefeitura** Três defeitos na mesma cadeia, medidos na carga 039 em 12/11/2026. O cliente BRTECH tem endereço na Rua Vereador João Alexandrina, no Industrial 1. O OSM não conhece esse nome — conhece "Rua João Alexandrina". A consulta exata falhava, a cadeia descia até o município e gravava o centroide da cidade, que cai em cima da Prefeitura. Como esse ponto falso ficava a 1,3 km da sede, a ordem por distância o escolhia como parada 1: o motorista abria o mapa e via o primeiro ponto na Prefeitura.

  O mesmo acontecia com a LANCHONETE CONQUISTA: o OSM tem "Rua Saulo Carvalho", o cadastro tem "R. Saulo de Carvalho". A consulta falhava e o último recurso era o CEP 89460-000 — que é o CEP genérico do município inteiro e tem centroide em Marcílio Dias, um distrito a 4 km dali.

  O que mudou:

  - a cadeia de consultas agora tenta o nome como o OSM escreve: sem o título de cadastro ("Vereador", "Dr.", "Cel.") e sem o conector ("de", "da", "do"). As duas ruas acima passam a resolver na rua certa;
  - o bairro entra como ponto aproximado antes do CEP e do município — quando o OSM conhece o bairro, o pino cai dentro dele, e a tela diz "aproximado — bairro" em vez de fingir cidade;
  - CEP genérico (final 000) não vira ponto quando há município para consultar: o centroide de um CEP que cobre a cidade inteira pode cair em qualquer distrito, como caiu em Marcílio Dias.

  Junto vai a possibilidade de corrigir um pino aproximado já gravado: "Tentar de novo" agora aparece também nas paradas de bairro/cidade e regeocodifica só aquele contato. Antes a rotina só olhava coordenada nula, então um pino errado marcado como "ok" ficava congelado para sempre. Pino marcado à mão continua intocável.

## [1.50.0] — 2026-11-12

### Adicionado

- **A campanha por região fala com todos os clientes cadastrados na cidade** A campanha por região só alcançava quem já tinha pedido não cancelado. Quem estava cadastrado na cidade mas nunca comprou — o público mais óbvio para uma oferta — ficava de fora sem aviso.

  Agora a audiência é a **união** de duas fontes: o cadastro do contato (a cidade onde ele está) e o endereço de entrega dos pedidos não cancelados. Quem nunca comprou entra com zero pedido, e a prévia separa quantos têm pedido e quantos não têm antes de você agendar. A lista de cidades mostra a mesma contagem, então o número da tela é o número que recebe.

  O veto continua o mesmo de todo o produto: contato bloqueado, que recusou marketing, anonimizado ou mesclado não recebe campanha.

### Corrigido

- **Cada aba de campanha lista só o seu tipo de campanha** As três audiências moram na mesma tabela e apareciam todas na mesma lista. A aba **Campanha** mostrava a garimpagem de empresa e a recuperação de conversa; a aba **Prospecção** mostrava campanha por região. Quem abria uma para ver um público encontrava o outro — e o card de campanha por região era rotulado "Recuperação", porque as duas usam público de contatos.

  Agora cada tela pede o seu recorte ao servidor, antes de calcular envio e funil:

  - **Campanha** — campanha por região: clientes cadastrados nas cidades escolhidas.
  - **Prospecção** — campanha de garimpagem de empresa (`prospects`), e só ela.
  - **Radar → Recuperação** — campanhas de recuperação, no mesmo lugar onde são criadas, com o andamento do envio.

  O card de campanha por região passou a dizer "Por região" e quantos clientes entram.

- **Cidade sem UF no cadastro não vira uma segunda linha na campanha** A lista de cidades da campanha por região contava a mesma cidade mais de uma vez quando o cadastro importado veio sem UF e com o nome do estado colado. Em Canoinhas, a tela mostrava quatro linhas: `Canoinhas, Santa Catarina/SC` (206), `CANOINHAS` sem UF (3), `canoinhas/PR` (1) e `canoinhas, Santa Catarina` sem UF (1).

  Agora o nome do estado colado sai do rótulo mesmo quando a UF não veio, e a linha sem UF entra na linha da cidade quando existe **um** estado conhecido para ela. Cidade com o mesmo nome em dois estados (`Bom Sucesso/PR` e `Bom Sucesso/PB`) continua separada, porque a campanha compara UF quando o operador escolhe o estado.

  O efeito na tela é a cidade voltar a aparecer uma vez só, com o nome limpo e a soma dos clientes.

- **O nome da campanha não é mais cortado em 120 caracteres** O campo **Nome da campanha** parava de aceitar texto depois de 120 caracteres — e o servidor recusava o que a tela deixasse passar. Como a própria tela monta o nome a partir da lista de cidades, a campanha por região nascia com nome cortado no meio de uma cidade.

  O limite saiu do formulário e da validação, nas quatro telas de campanha: região, prospecção, recuperação e venda automática. O nome é rótulo para o operador, não conteúdo de mensagem — a coluna é `text` e nada mais dependia dos 120.

- **Pedido concluído no Mercos volta a virar nota, e a ficha mostra os itens que o banco tem** Dois defeitos que apareciam juntos quando o Mercos reescrevia um pedido já importado.

  O primeiro é de status. A migration 0302 separou "venda fechada no ERP, sem nota" (`concluido`) de "nota já emitida no ERP" (`faturado`) — e a lista de status que podem virar NF-e ficou só com os antigos (`faturado`, `expedido`, `entregue`). O Mercos não escreve `faturado` em venda fechada; ele escreve `concluido`. Resultado: o pedido que o próprio aviso mandava faturar era recusado com "só pedido faturado, expedido ou entregue vira nota", e a saída era avançar o status à mão — dizendo que já existia nota para liberar a emissão. Agora `concluido` é faturável na emissão, na pré-validação, na lista de pedidos da aba Emitir nota e no assistente.

  O segundo é o que fazia o operador desconfiar da nota: a tabela de produtos da ficha continuava mostrando a lista antiga depois do "Atualizar do Mercos". O `recarregar()` trazia o pedido novo (total, aviso) e descartava os itens que vinham na mesma resposta, porque eles eram só prop do Server Component — só mudavam com um `router.refresh()`. A ficha agora guarda os itens em estado, aplica o que a rota devolve e continua adotando o servidor quando ele muda de verdade. A NF-e sempre saiu dos itens do banco; o que estava errado era a tela que a pessoa confere antes de emitir.

  Junto vai um detalhe que o status novo expunha: o pedido concluído no ERP não muda de status ao receber a nossa nota — `faturado` continua sendo "o ERP emitiu". Sem cortar quem já tem nota viva, ele ficaria para sempre na lista de escolha da aba Emitir nota, e a segunda tentativa só devolveria "já tem nota". A lista agora mostra só o que ainda está aguardando, que é o que o contador da tela já dizia.

## [1.49.1] — 2026-11-12

### Corrigido

- **A campanha por região conta o cliente pela cidade do pedido, não só pelo cadastro** A lista de cidades da campanha por região estava magra: ela olhava apenas a cidade do cadastro do cliente, e metade da carteira veio do Mercos com o município só no endereço de entrega do pedido. Na medição desta instalação, o cadastro sozinho deixava 260 clientes compradores de fora — e a mesma cidade aparecia partida em duas linhas quando o importador colou o nome do estado no cadastro ("Canoinhas" e "Canoinhas, Santa Catarina").

  Agora o cliente entra na cidade pelo endereço de entrega do pedido — onde a loja de fato atendeu —, com o cadastro como resposta para os pedidos que vieram sem município. A cidade com o estado colado volta a ser a mesma cidade, e quem comprou em duas cidades aparece nas duas, com a contagem de cada uma. Os pedidos somados por cliente respeitam o recorte: escolher Canoinhas não soma o pedido que foi entregue em Mafra.

## [1.49.0] — 2026-11-11

### Adicionado

- **Ao gerar carga, o Mercos é revisado e o operador recebe o balão do que mudou** Quando o operador gera a carga na Expedição, a revisão do Mercos agora roda sobre
  todos os pedidos que estão saindo — a carga não nasce mais de um dado do ERP
  defasado.

  A resposta de criação de carga passa a incluir `mudancas`: os pedidos embarcados
  que o Mercos alterou depois da última revisão (cliente, endereço de entrega ou
  itens/totais). A tela de montagem exibe um balão de aviso com o que mudou; o
  operador vê o que a revisão atualizou e reimprime o pedido/romaneio que já saiu com
  o dado antigo, sem errar a entrega.

- **Campanha por região fala com quem já comprou na cidade, pelo número que você escolher** O menu ganhou **Campanha**, com duas subtelas: **Campanha** (nova) e **Prospecção** (a tela B2B de sempre, que mudou de porta — `/app/prospeccao` continua funcionando e redireciona preservando a aba).

  A campanha por região monta o público a partir das cidades onde a loja já atendeu: qualquer pedido não cancelado conta, e a cidade vem do cadastro do cliente. A tela mostra as cidades que existem de verdade na carteira, com a contagem de clientes alcançáveis, e uma prévia do público antes de criar — quantos recebem agora, quantos estão sem telefone e quantos já estão em outra campanha.

  O número é escolha do operador, e o formulário só oferece números não oficiais conectados (por QR): a mensagem é texto livre, e o número oficial exige modelo aprovado. O envio é uma mensagem por minuto, dentro das janelas e do período escolhidos, respeitando a cota da campanha e o teto diário do próprio número. Se o número escolhido cair, a campanha pausa e diz por quê — ela não troca de número em silêncio.

## [1.48.2] — 2026-11-11

### Corrigido

- **O pedido concluído no Mercos entra na Expedição; faturado volta a significar NF-e** O Mercos marca **Concluído** quando a venda fecha. O mapper do worker traduzia
  isso para `faturado` — e como a Expedição lia `faturado`, o pedido aparecia
  na fila, mas com a rótulo errada: quem não tinha nota emitida algum dia seria
  chamado de "Faturado".

  Agora o ciclo comercial tem `concluido` (venda fechada no ERP, mercadoria no
  depósito, sem nota) e `faturado` volta a ser exclusivo de quem tem NF-e gerada
  (`Faturado`/`Parcialmente Faturado` no Mercos). A Expedição passa a embarcar
  `aprovado`, `concluido` e `faturado`. A revisão automática corrige o status dos
  pedidos que já existem, sem regredir quem está em carga ou com nota emitida.

## [1.48.1] — 2026-11-11

### Corrigido

- **O PDF do pedido imprime endereço, documento e cliente como o Mercos** O impresso do pedido repetia o endereço inteiro no campo "Endereço" — bairro,
  cidade, UF e CEP saíam de novo nas linhas de baixo —, imprimia CNPJ, CEP e
  telefone crus e deixava o bloco "Informações adicionais" de fora. O cliente
  recebia um papel diferente do que o Mercos gera para o mesmo pedido.

  Agora o campo "Endereço" leva só rua, número e complemento; o documento sai
  pontuado (85.168.318/0001-39), o CEP com hífen e o telefone como o papel mostra
  (42 99925-8697, sem o +55). O nome do cliente perde o prefixo de fantasia que o
  importador colou ("MARMORARIA GLORIA - ..."), a cidade perde o estado que veio
  junto ("Porto União, Santa Catarina"), o vendedor importado volta a aparecer
  quando não há usuário do CRM, e o texto de "Informações adicionais" do Mercos é
  impresso no bloco dele, entre o telefone e a grade.

  O cinza que nós tínhamos posto no cabeçalho da grade saiu: no Mercos ele é
  branco.

- **A tela de Pedidos lista pelo número do pedido, como o Mercos** A lista ordenava por data de criação. Quando um pedido era relançado ou
  corrigido no Mercos, o número novo aparecia abaixo de um número menor no mesmo
  dia, e a tela parecia fora de ordem para quem lê o número.

  Agora a listagem — a página e o `GET /api/v1/commercial-orders` — ordena por
  `numero` decrescente, do último para o primeiro, como a lista do Mercos. O
  filtro de período continua por data de criação; o que mudou é a posição, não a
  janela.

## [1.48.0] — 2026-11-10

### Adicionado

- **Inbox ganha opção de marcar contato como sem envio** Quando um cliente pede para não receber mais nada, a decisão humana tomada na conversa agora vira a parada dura do contato: o atendente marca "sem envio" no header do inbox e o sistema grava `contacts.is_blocked` (motivo `manual`) — o mesmo estado do opt-out por palavra (`STOP`) — que o guard de before-send, o comando da conversa e o worker já respeitam. Antes, pedir "não me mande mais nada" em conversa não chegava ao estado; a parada só nascia da palavra-chave.

  A linha da timeline ganha o tipo `contact_no_send` ("Marcou o contato sem envio").

## [1.47.0] — 2026-11-10

### Adicionado

- **Venda avulsa na NF-e ganha seleção de produto do catálogo** Na NF-e de venda avulsa (balcão) o operador conta a venda; quando o produto já existe no catálogo, o seletor (`ProdutoParaItem`) escolhe o produto e o item nasce com descrição + NCM + unidade do cadastro, com o vínculo `product_id`/`codigo` que o resolver do drain usa para casar o fato à classificação fiscal. O preço da venda continua com o operador — o catálogo traz custo, a venda avulsa traz o valor que o cliente pagou.

  Com isto, "digita o nome e seleciona" sai da digitação livre: o balcão passa a nascer do catálogo cadastrado, sem NCM manual.

## [1.46.0] — 2026-11-10

### Adicionado

- **NF-e de venda avulsa (balcão) no fluxo normal da emissão** A tela de notas ganhou o modo NF-e de venda avulsa: venda sem pedido, com destinatário (cadastro ou informado), frete e os itens vendidos. O fato entra em `extras_fiscais.avulsa`; a nota nasce sem pedido (`order_id` nulo) e o número sai pela reserva da série — não pela sequência do pedido.

  A prévia (`POST /api/v1/invoices/validar`) e a emissão (`emitirNota` + drain + provedor) seguem o mesmo caminho do de pedido: validação fail-closed, destino do destinatário, itens resolvidos por catálogo/código/nome, total com frete. O ajuste de item por `order_item_id` não se aplica (não há pedido), e a nota órfã (`em_emissao` sem job) continua descartando.

  Com isto, quem vendia no balcão passa a ter a nota fiscal no fluxo normal da operação — sem bypass nem papelada paralela.

- **PDF do fechamento da carga com a conta fechada** O documento do fechamento da carga passa a nascer no sistema: o endpoint de geração em PDF recebe a carga e devolve o documento com a conta fechada — resumo financeiro, conta (entradas/saídas/líquido/esperado/diferença), linhas contadas, conferência e cobrança por condição/parada. Na tela de fechamento da carga específica, o botão Fechamento (PDF) abre o documento em nova aba; o romaneio continua em seu endpoint.

  Com isto, quem fecha o caixa gera o papel da conta fechada pela mesma fonte que a tela usa — a montagem mora numa só função (`lib/comercial/fechamento`) e o GET, o PUT e o PDF não podem divergir.

## [1.45.0] — 2026-11-10

### Corrigido

- **A campanha mostra quem respondeu, inclusive a que saiu da base** Uma campanha de base — aquela que o operador monta escolhendo empresas que já estão no CRM — terminava o dia com dezenas de conversas abertas e o card dizendo **"0 respostas"**. Medido em 10/11/2026: 241 empresas na campanha, 71 já contatadas, respostas reais de clientes no inbox, e o contador em zero. A campanha anterior, de 251 empresas, estava igual.

  Eram dois defeitos, e os dois eram de leitura:

  1. o funil da campanha só sabia procurar o público pelas **buscas** (`prospecting_searches`). Campanha de base não tem busca nenhuma — o público já estava no banco e a campanha aponta para ele em `prospect_ids`. Sem busca, o funil ficava todo zerado;
  2. o status comercial do prospect (`status_comercial`, de onde o funil conta) nunca saía de "Novo". Só o import manual para o CRM o escrevia — nem o envio da campanha nem a resposta do cliente mexiam nele. Todos os 71 prospects da campanha tinham `contact_id` nulo, então a resposta que chegava no inbox não tinha como voltar até a empresa de origem.

  O que passou a acontecer sozinho: o envio da campanha grava o vínculo da empresa com o contato do WhatsApp e marca a empresa como **contatada**; a mensagem que o cliente manda marca **respondeu**. O status só anda para a frente — quem já foi marcado como sem interesse, descartado ou cliente não volta atrás por causa de um envio. E o funil da campanha de base passou a contar o público a partir da lista fechada, com o status real de cada empresa.

  Campanha de recuperação (público de contatos do CRM) passou a mostrar **"—"** em respostas em vez de **0**: ali o estágio não é status de prospect, e zero era mentira com outra roupa.

  Nas duas campanhas que já estavam em produção, o vínculo e os status foram recalculados a partir do histórico: 324 empresas vinculadas ao contato, 276 marcadas como contatadas e 50 como respondidas.

- **A campanha volta a enviar quem a Meta recusou por pagamento** Quando a conta do WhatsApp ficava com pagamento pendente na Meta, cada tentativa da campanha voltava recusada com o código 131042 — e a reserva daquela empresa ficava no histórico como se o envio tivesse acontecido. Depois de pagar, a campanha seguia em frente sozinha, mas nunca reenviava essas empresas: o progresso congelava e o card só dizia "recusadas", sem dizer por quê nem o que fazer.

  Medido em 10/11/2026 na campanha de Lebon Régis/Fraiburgo/Videira: 113 mensagens recusadas entre 11h11 e 14h45 (UTC), e um envio entregue às 14h47 provando que a conta já falava de novo. As 113 continuavam presas.

  A tela de controle agora separa as recusas por pagamento das recusas definitivas (número inalcançável, experimento, limite de ecossistema) e oferece "Reenviar N mensagens" depois que a fatura é regularizada. O reenvio devolve essas empresas para a fila do agendador, que volta a mandar no ritmo do número — respeitando a janela, o limite diário e o intervalo entre mensagens. As outras recusas não entram: repetir não faz a mensagem chegar, e insistir é assédio a quem nunca vai receber.

  A lista de campanhas também passou a dizer quantas mensagens estão paradas por pagamento, no lugar de deixar a barra travada sem explicação.

## [1.44.12] — 2026-11-10

### Corrigido

- **O cadastro do Mercos é o cadastro do CRM — um pra um** O cadastro do Mercos deixou de nascer duplicado no CRM. Antes, a ficha nova do
  cliente do ERP era criada com a segunda tag `mercos:pedido-sem-cadastro` — o
  stub que marcava "ficha só pra o pedido não ficar órfão" — e o importador em
  lote ainda não deduplicava dentro do próprio lote, então duas extrações do
  mesmo cliente (variações de espaço e caixa no nome) viraram duas fichas.

  Agora a importação casa o contato por documento (CNPJ, CPF, nome normalizado
  ou telefone) e só cria ficha quando o cliente realmente não existe; quem já tem
  ficha é completado, sem sobrescrever dado do operador. A tag única `mercos` cobre
  toda a superfície.

  E os duplicados históricos já no banco são recolhidos pela fusão
  `fn_mercos_fundir_duplicados`: mesmo nome normalizado + mesma cidade fundem, o
  perdedor vira ponteiro (`is_merged_into`), nada é apagado, e pedidos, conversas,
  leads e filas são remarcados. Mesmo nome com documento divergente (CNPJ ou CPF
  diferente) mantém os dois clientes — é o caso do dono: "tem cadastro com o mesmo
  nome com CNPJ diferente, ai deixe os 2".

## [1.44.11] — 2026-11-09

### Corrigido

- **A agenda de uma campanha com modelo aprovado volta a salvar** Quem agendava uma campanha com modelo aprovado — "Agendar envio (241)" — e confirmava o horário recebia "Validation failed" sem dizer qual campo. A tela manda a lista de mensagens vazia, porque numa campanha de modelo aprovado não há texto livre para preencher: o conteúdo é o modelo salvo.

  O schema de agendamento (compartilhado por create e patch da campanha) ainda exigia `.min(1)` na lista de mensagens, então o PATCH que grava o relógio morria na validação antes de chegar ao handler que já sabia o tipo da campanha. O schema de disparo tinha recebido esse tratamento no PR #367; o de agendamento não.

  Agora a lista vazia é aceita e quem decide se é legítima é a regra que conhece o tipo da campanha.

## [1.44.10] — 2026-11-09

### Corrigido

- **O filtro de Vendedor traz os vendedores do Mercos** A tela de pedidos tinha filtro de vendedor, mas só conseguia recortar quem tem
  usuário no CRM: os pedidos importados do Mercos gravam o emissor no próprio
  pedido (`vendedor_nome`, ex.: "VENDEDOR JB") com UUID nulo quando quem emitiu não
  é usuário do CRM — e só quem tinha UUID aparecia no filtro.

  A lista do filtro passa a incluir todos os vendedores do Mercos que emitiram
  pedidos na organização, de qualquer período (a varredura é paginada; o banco
  devolve no máximo 1000 linhas por consulta), com o nome cru do canal. O recorte
  passa a usar `vendedor_nome` para eles; membros da organização continuam
  filtrando por `vendedor_user_id`. O rótulo do vendedor selecionado mostra o nome,
  nunca o pedaço do UUID.

## [1.44.9] — 2026-11-09

### Corrigido

- **O filtro de Vendedor lista os vendedores da organização** A tela de pedidos tinha o filtro de vendedor sem quem selecionar — só "Todos os
  vendedores" e "Só meus pedidos", com a lista de vendedores nunca chegando ao
  select.

  A lista passa a nascer no server component (mesma fonte da tela de Comissões:
  membros da organização com role != viewer, nomes resolvidos via service role) e
  é repassada ao filtro no primeiro paint. Vendedores que registraram pedidos no
  Mercos passam a aparecer com o nome resolvido, e o filtro volta a recortar por
  vendedor — a base do lançamento com campanha no Meta a 1 msg/min.

## [1.44.8] — 2026-11-09

### Corrigido

- **O PDF do pedido não trazia o vendedor quando o pedido vem do Mercos** O PDF do pedido (e do lote) saía com o campo "Vendedor" em branco — o traço
  (--). A montagem do PDF só olhava o vínculo com usuário (`vendedor_user_id`);
  pedidos de origem Mercos gravam o vendedor no próprio pedido ("VENDEDOR JB"),
  sem casar com usuário.

  Agora o nome que o próprio pedido já registrou é o fallback: o vendedor aparece
  no PDF pelo que o pedido carregou, e quem foi resolvido por usuário continua
  pelo cadastro. Nenhum fluxo de digitação mudou — só o impresso volta a nomear a
  representada.

## [1.44.7] — 2026-11-09

### Corrigido

- **Aviso de "saiu para entrega" nunca sai pelo número comercial** Quando o número marcado como expedição estava fora do ar, o aviso de rota caía
  no número comercial — e a conta comercial via no inbox avisos que não eram dela.

  Agora o aviso só sai pelo número de expedição. Se ele estiver desconectado, o
  aviso fica numa fila e é entregue sozinho quando a sessão voltar; nada sai pelo
  comercial. A tela de Expedição avisa quando há aviso esperando, para ninguém
  achar que o cliente já foi avisado.

- **A foto do template aparece no inbox junto da mensagem enviada** Mensagens de campanha por template com cabeçalho de imagem chegavam ao cliente
  com a foto, mas no inbox do CRM apareciam só com o texto — não havia o que
  renderizar, porque o arquivo é da campanha e não da mensagem.

  Agora a referência do arquivo é guardada com a mensagem (sem entrar na cascata
  de exclusão da LGPD, que apagaria a imagem compartilhada por toda a campanha),
  e a bolha mostra a foto com o mesmo clique para ampliar das demais imagens.

- **Áudio, imagem e documento recebidos pelo número oficial chegam ao inbox** Mensagens com anexo enviadas por clientes ao número conectado pela API oficial
  da Meta entravam no inbox sem os bytes: o áudio não tocava, a imagem não
  aparecia e o documento não abria.

  O canal oficial agora baixa o arquivo da Meta e o guarda junto da mensagem, no
  mesmo caminho usado pelo WhatsApp por QR — e o player volta a funcionar antes
  mesmo de o download terminar. As mensagens que já estavam sem arquivo são
  recuperadas no próximo deploy pelo mesmo mecanismo.

- **Inbox deixa de travar quando a conexão de tempo real cai** Em algumas situações o inbox inteiro ficava lento e o envio respondia "algo deu
  errado": a conexão de tempo real caía, tentava voltar a cada segundo e, a cada
  tentativa, mandava a tela buscar tudo de novo. Com a aba aberta por muito tempo,
  isso sozinho ocupava o servidor.

  A reconexão agora usa um canal novo a cada tentativa e espera o anterior ser
  encerrado, então ou volta de verdade ou espera mais — sem repetir em rajada. As
  notas internas também passaram a avisar a tela em tempo real, e não só no F5.

## [1.44.6] — 2026-11-09

### Corrigido

- **O envio por modelo no canal oficial acha o modelo pela WABA e não pela conexão** A campanha por modelo aprovado no número oficial (`meta_cloud`) pausava com "o modelo não está no espelho local" mesmo com o modelo APROVADO e a conexão WORKING. O espelho grava o modelo pela WABA — dois números da mesma conta compartilham o mesmo modelo —, e o envio procurava pela conexão, coluna que o sincronizador não preenche. O resultado era um modelo existente se apresentando como ausente.

  A busca passou a usar a WABA da sessão, que é o dono real do modelo. Quem não tem a WABA na credencial (instalação antiga de número único) e as linhas do caminho de parceiro continuam no filtro por conexão, como antes.

## [1.44.5] — 2026-11-09

### Corrigido

- **Rejeição da SEFAZ não queima mais número de nota** Quando a SEFAZ recusava uma nota por validação — por exemplo IE do destinatário
  não informada (232) ou não vinculada ao CNPJ (234) —, o número reservado era
  tratado como se a nota tivesse chegado ao fisco. A reemissão pegava o número
  seguinte e o recusado ficava como buraco na série, exigindo inutilização.

  Agora a rejeição devolve o número ao contador: a nota fica com status de erro e,
  ao ser reemitida depois da correção do cadastro, usa o MESMO número. Não há mais
  buraco a inutilizar por causa de uma recusa.

  Número que já existe no fisco (duplicidade 204/205/218/539) e resposta ambígua
  (timeout ou lote em processamento) continuam sem devolução — nesses casos reusar
  o número poderia duplicar o documento. Se outra emissão já tiver tomado o número
  seguinte, a devolução falha e o número continua visível para inutilização.

## [1.44.4] — 2026-11-09

### Corrigido

- **A simulação do disparo de uma campanha de modelo aprovado voltou a abrir** Quem abria o disparo de uma campanha com modelo aprovado e clicava em "Simular envio" recebia "Validation failed" — sem dizer qual campo. A tela manda a lista de mensagens vazia, porque numa campanha de modelo não há texto livre para preencher: o conteúdo é o modelo salvo. O contrato da rota, porém, recusava a lista vazia antes de olhar o tipo da campanha, e a simulação morria na validação.

  Agora a lista vazia é tratada como "não há texto", e quem decide se isso é legítimo é a regra que já conhece a campanha: numa campanha de texto a ausência continua sendo erro; numa de modelo aprovado é o caso normal. A tela de Empresas, que simula sem campanha, continua exigindo mensagem.

## [1.44.3] — 2026-11-09

### Corrigido

- **O agente parou de apresentar 2 produtos como se fossem o catálogo inteiro** Quem perguntou "tem papel higiênico?" recebeu duas opções — e, ao perguntar "mas tem muito mais no sistema, por que não listou todos?", descobriu que havia oito. O agente não inventou: ele recebeu uma amostra de oito itens de quarenta e respondeu com os dois que tinham estoque, sem saber que os outros existiam.

  Três defeitos se somavam. O dispensador, que vende o papel e não é o papel, era classificado como produto principal e ocupava três dos oito lugares — inclusive o topo, onde dois dispensers empatavam entre si e faziam a busca pedir uma escolha que não era a do cliente. O corte de oito escondia justamente o fofinho de 64 rolos, o único de fora que tinha saldo. E o número "40" chegava solto, sem forma: não dizia quais eram as outras opções nem em que faixas.

  Agora o dispensador entra como acessório (e continua sendo resposta para quem pede dispensador), a busca devolve um resumo com quantas opções do pedido existem, quantas são apenas parecidas — papel toalha para quem pediu papel higiênico — e quantas são acessórios, agrupadas por tamanho com preço e saldo. Um guardrail novo barra a resposta que cita preço de menos de um terço das opções sem dizer que há mais. O caso real virou teste com os oito produtos e os três dispensers do catálogo.

## [1.44.2] — 2026-11-07

### Corrigido

- **O cliente do pedido importado do Mercos não vem mais com pagamento e status colados no nome** Quando o cliente não tinha CNPJ/CPF no cadastro do Mercos, o importador não encontrava o nome no detalhe e caía no cartão da lista — que carrega o rótulo de pagamento ("event AVISTA"), o selo de status ("Concluído") e o ícone do Material. Foi assim que pedidos entraram como "R$ 0,00 - WISNIEVSKI AUTO PECAS" e "LOJA BILL HIGIENE - Concluído".

  O bloco do cliente agora é lido pelo que ele é: o nome fica entre "Listar todos clientes" e "Representada", com ou sem documento, e o cartão da lista só entra como reserva depois de descartar status, ícone e pagamento. Pedido cadastrado no CNPJ da própria empresa (o caso "CLIENTE ONLINE" da loja virtual) passa a entrar como CONSUMIDOR FINAL, sem gravar o documento da representada como se fosse do comprador.

  A leitura saiu do navegador e virou um módulo puro com os casos reais de produção em teste: 19442, 19472, 19473, 18685, 14048 e o bloco vazio dos pedidos cancelados.

## [1.44.1] — 2026-11-07

### Corrigido

- **O pedido agora é encontrado pelo número na busca** Digitar o número do pedido no campo de busca da lista devolvia lista vazia — como se o pedido não existisse. A busca só olhava nome e documento do cliente, e o número é justamente o que a pessoa tem na mão: o telefone, o romaneio, o boleto.

  Agora o campo aceita o número nas duas formas que aparecem na rotina — `19405` e `PED-19405` — e continua achando por nome e por CNPJ/CPF. A mesma régua vale na busca global (⌘K) e no assistente, que usam a mesma rota.

  De passagem, um cliente com vírgula ou parêntese no nome ("SILVA, MARIA") deixou de derrubar a consulta: esses caracteres são sintaxe do filtro e agora não vazam para dentro dele.

## [1.44.0] — 2026-11-06

### Adicionado

- **O pedido que o vendedor já entregou e recebeu vem do Mercos fechado como entregue** Quando o vendedor entrega a mercadoria na mão e recebe o dinheiro ali mesmo, ele registra isso nas **Informações Adicionais** do pedido no Mercos ("Pago e ja entregue"). O pedido chega ao CRM como **entregue** — sai da fila da carga e não pode ser colocado em nenhuma — em vez de ficar esperando um motorista que sairia com uma mercadoria que o cliente já tem.

  A régua exige as duas ideias: *pago* **e** *entregue*. Ela tolera digitação ("pg e entregue", "pago e entrgue", "pago e entrege") e não confunde futuro nem negação ("falta pagar", "pago e a entregar", "pago e não entregue"). Na revisão do Mercos a mesma regra vale para pedido importado antes — inclusive com nota emitida, porque a entrega física pode vir depois da nota.

  O texto do ERP fica na ficha do pedido em **Observações do Mercos**, só leitura, num campo separado das **Informações adicionais** que o operador digita no CRM (esse continua alimentando o campo de informações complementares da nota).

## [1.43.0] — 2026-11-06

### Adicionado

- **As informações adicionais do pedido entram no campo de informações complementares da nota** O que o cliente escreve em **Informações adicionais** no pedido — a ordem de compra, por exemplo — passa a preencher o campo **Informações complementares** da NF-e na emissão. Antes era preciso digitar de novo em cada nota, e a referência sumia justamente nas notas em que o cliente confere o pedido.

  Na tela de emissão o texto aparece preenchido ao escolher o pedido e pode ser editado; o que for digitado ali vence o texto do pedido. Na nota agrupada vale o pedido principal. A nota guarda o texto do dia da emissão: mudar o pedido depois não reescreve uma nota já autorizada.

### Corrigido

- **A confirmação do Mercos deixa de prometer que nenhum pedido existente é sobrescrito** A janela que abre no botão **Importar pedidos Mercos** dizia que "pedidos já importados são ignorados; nenhum pedido existente é sobrescrito". Isso deixou de ser verdade na 1.42.0: a sincronização passou a **atualizar** o pedido já importado quando o vendedor externo muda cliente, endereço ou itens no ERP.

  O texto agora descreve o que o botão faz — cria os novos, revisa os recentes em aberto, atualiza o que mudou e marca a carga para reconferir — e diz o que continua intocável: pedido com **nota emitida**, **entregue** ou **cancelado**. O aviso de fim da sincronização também passou a contar quantos pedidos existentes foram atualizados; antes ele só falava em pedidos novos e o operador não tinha como saber que um pedido dele mudou.

## [1.42.0] — 2026-11-06

### Adicionado

- **Cada membro pode enxergar apenas os números de WhatsApp que o admin liberar** Agora dá para separar, na mesma empresa, a conta administrativa da comercial sem duplicar organização. Em **Equipe**, no menu de ações do membro, existe **Números que enxerga**. Por padrão o membro continua vendo todos os números — nada muda para quem já está configurado.

  Ao desligar "Todos os números", o admin marca número por número. A conta administrativa pode ficar só com o número de avisos de carga; a comercial, só com o número oficial da Meta e o comercial. A separação é de verdade, não de tela: conversas e mensagens dos números não liberados não chegam nem pela API — a regra vive no banco, então a lista, o contador das abas e o tempo real obedecem ao mesmo escopo.

  Escolher nenhum número é permitido e significa o que diz: o membro entra no inbox e não vê conversa alguma. Sem a escolha (o padrão), nada é restringido.

  Contatos, negócios e relatórios continuam valendo para a organização inteira — um mesmo cliente pode falar pelos dois números, e esconder o cadastro dele quebraria o histórico de quem atende.

- **Pedido alterado no Mercos agora chega na sincronização e avisa a expedição** Até aqui a importação do Mercos só andava para frente: quando o vendedor externo alterava um pedido já importado, a alteração ficava só no ERP. O pedido daqui continuava com o cliente, a cidade e os itens antigos — e a carga saía com o dado velho.

  Agora a sincronização revisa uma janela recente de pedidos ainda em aberto e aplica o que mudou. A ficha do pedido também ganhou **Atualizar do Mercos** em "Mais opções", para o caso pontual e para o pedido antigo que o corte por número não revisita.

  O que o Mercos pode atualizar: **cliente, endereço de entrega (cidade/UF) e itens/totais**. Status do ciclo, vendedor, carga e ajuste fiscal continuam do nosso lado. Pedido com **nota emitida** não tem itens reescritos — o documento congela. Pedido **entregue ou cancelado** também não.

  Quando o pedido já está numa carga, a atualização acontece e a opção **Mudou no Mercos** aparece na parada, com o motivo: nada sai do romaneio sozinho — quem opera decide se remaneja. A ficha mostra a última alteração, campo por campo ("Cliente X → Y", "Quantidade 3 → 4").

### Corrigido

- **Item sem vínculo com o catálogo não bloqueia mais a nota na pré-validação nem some do imposto aproximado** A correção de NCM por código/nome já valia na emissão. Faltavam duas telas que liam o vínculo direto: a **pré-validação** da nota (a que dizia "Falta NCM do produto") e o **imposto aproximado** do pedido. Agora as duas usam o mesmo resolvedor da emissão — vínculo, depois código, depois nome —, então um item que veio do Mercos sem `product_id` deixa de acusar falta de NCM quando o produto está no catálogo.

## [1.41.1] — 2026-11-06

### Corrigido

- **Nota não para mais por falta de NCM quando o item do pedido veio do texto livre** Uma nota parou com "Falta NCM do produto" mesmo com o NCM preenchido no cadastro do produto. O motivo: o item do pedido é texto livre e, quando ele não estava ligado ao produto do catálogo, a emissão não procurava o NCM em lugar nenhum — ia sem NCM para a SEFAZ e voltava com a rejeição.

  Agora a emissão resolve o produto do item pelo vínculo salvo e, quando ele não existe, pelo código e depois pelo nome, exatamente como o cadastro está escrito. Se houver mais de um produto com o mesmo código ou nome, só aceita quando todos têm o mesmo NCM; NCMs diferentes continuam sem resolução de propósito, porque escolher um no chute seria erro fiscal.

  A tela de correção da nota usa a mesma regra, então o que ela mostra é o que o documento vai levar. A rejeição também deixa de acontecer para os itens antigos, sem precisar reeditar pedido nenhum.

## [1.41.0] — 2026-11-06

### Adicionado

- **O aviso de "saiu para entrega" pode sair por um número dedicado, separado do comercial** Até agora todo envio automático saía pelo mesmo número: o mais antigo conectado. Na prática, o cliente que estava conversando com o vendedor recebia o aviso de que o pedido saiu para entrega na mesma conversa — e o número que atende e vende era também o que dispara notificação, sem separação nenhuma.

  Agora cada número tem um **uso**, escolhido em **Conexões**:

  - **Atendimento e vendas** é o padrão. É o número que recebe conversa, campanha, follow-up e venda automática.
  - **Avisos de expedição** é o número que manda só o aviso de que o pedido saiu para entrega. O aviso passa a sair por ele quando a rota é iniciada em **Sair para rota**.

  A separação é de verdade, não de tela: com um número marcado para expedição, os envios comerciais continuam saindo pelo número de atendimento mesmo que o de expedição seja mais antigo. Só **um número por empresa** pode ser o de expedição — marcar um novo desmarca o anterior.

  Se o número de expedição estiver desconectado, ou se nenhum tiver sido marcado, o aviso sai pelo comercial, como antes. A alternativa seria deixar de avisar o cliente porque o número escolhido caiu, e isso não é aceitável: a carga já saiu para a rua.

  A marcação existe apenas para número conectado por QR — o canal oficial da Meta exige modelo aprovado fora da janela de 24 horas, e o aviso é texto livre.

## [1.40.0] — 2026-11-06

### Adicionado

- **Campanha por modelo aceita imagem, vídeo e documento** Campanha por template passou a aceitar cabeçalho de mídia. Antes, um modelo com
  imagem (como o kit promocional) aparecia desabilitado no assistente de campanha,
  mesmo aprovado na Meta — só o inbox conseguia enviá-lo.

  Agora o operador escolhe o modelo normalmente e preenche o parâmetro de mídia de
  duas formas: colando um link https:// público ou enviando o arquivo pelo botão
  "Enviar arquivo" (JPG/PNG até 5 MB, MP4 até 16 MB, PDF até 20 MB). O mesmo
  arquivo é usado para todos os contatos da campanha.

  O arquivo fica no bucket privado e o link é renovado a cada envio — por isso a
  campanha pode durar semanas sem que a mídia pare de funcionar no meio da fila.

## [1.39.14] — 2026-11-05

### Corrigido

- **Mapa da carga: endereço sem rua no OSM cai no município, e o cadastro completo vence o snapshot vazio** Na **carga 027**, quatro paradas ficaram fora do mapa mesmo com endereço no cadastro. A causa era a rua não existir no OpenStreetMap — endereço rural ("LAGEADINHO A 100 MTS DA BR", "ESTRADA GERAL DE ALTO CANOINHAS") e rua sem mapeamento no interior não casam por nome. Investigando, apareceu uma segunda causa, que atinge **658 pedidos** da instalação.

  **1. A rua não existe no OpenStreetMap.** Esgotada a cadeia de rua, o geocodificador agora usa o **CEP** e o **município** e grava o ponto como **aproximado** (`nominatim:cidade`): a lista mostra **"No mapa (aproximado — cidade)"** e o motorista pode arrastar o pino. Melhor um pino honesto no município do que a entrega sumir do mapa — e nunca um pino fingindo exatidão.

  **2. O snapshot do pedido nascia sem rua.** `endereco_entrega` é gravado a partir do cadastro na hora do faturamento; quando o cadastro ainda não tinha `logradouro`, o snapshot saía `", 679 — INDUSTRIAL…"` e **vencia** o cadastro já completo. Medido: **658 pedidos** nesta instalação. Agora snapshot sem rua não é escolha de destino — é dado velho —, e o cadastro preenche a linha no mapa e no romaneio.

  Referência digitada de verdade continua vencendo (ex.: `"KM 89 — ZONA RURAL"`), porque tem rua/referência e não é slot vazio.

## [1.39.13] — 2026-11-05

### Alterado

- **Romaneio: número da carga em destaque e data de entrega para preencher à mão** O topo do romaneio tinha o nome da empresa em **13 pt em negrito** — maior que o título do próprio documento — e o número da carga perdido no meio da frase "Romaneio · Carga 025", no mesmo cinza do resto do cabeçalho. O motorista procura o número primeiro, e era a última coisa que saltava aos olhos.

  Agora o cabeçalho diz o que importa, na ordem em que é lido:

  - **O número da carga é o maior texto da folha.** A palavra "Romaneio" virou rótulo pequeno em cima, e "Carga 025" sai em 15 pt, em negrito e na cor da empresa.
  - **O nome da empresa saiu de 13 pt para 10,5 pt**, ainda em negrito: continua sendo a identificação, sem virar manchete.
  - **Ganhou um campo "Data de entrega" em branco**, com moldura, no canto direito do topo. A carga é impressa no dia em que é montada, mas o "Sair para rota" — e o aviso ao cliente — podem acontecer um ou dois dias depois. O papel mostrava a data de **emissão**, que não é a data em que o cliente recebe; agora o motorista escreve a data real antes de sair.

  Nada mais mudou no romaneio: colunas, ordenação por entrega, itens e fechamento por meio de pagamento continuam iguais.

## [1.39.12] — 2026-11-05

### Corrigido

- **O aviso de entrega sai no "Sair para rota" e fala com o cliente, não com a doca** Quando o pedido entrava numa carga, o cliente recebia um texto que explicava a logística de dentro de casa: que o pedido tinha sido **separado**, que entrou na **carga nº 25** e que ela estava *programada* para sair. Só que isso acontecia na hora de montar a carga — o caminhão ainda estava na doca — e o cliente lia um aviso técnico sobre um processo que ele não vê e não pediu para acompanhar.

  Agora o aviso tem dois consertos, um de gatilho e um de texto:

  - **Sai só quando a rota sai para a rua.** O envio aconteceu ao clicar em **Sair para rota**, na ficha da carga — é o momento em que o pedido realmente saiu para entrega. Montar a carga ou acrescentar pedido a uma carga que ainda está na doca não dispara nada.
  - **Fala como gente.** A mensagem é só a saudação pelo horário da empresa (bom dia, boa tarde ou boa noite, no fuso configurado em Configurações › Empresa) seguida do fato: *"Seu pedido PED-0007 saiu para entrega. 🚚 Em breve ele chega até você."* Sem carga, sem separação, sem promessa de prazo.

  A entrega do aviso continua best-effort: se o WhatsApp falhar, a rota sai do mesmo jeito e nada na operação trava.

## [1.39.11] — 2026-11-05

### Adicionado

- **Romaneio: valor de cada pedido, meio de pagamento e o fechamento por meio no fim** O romaneio saía com o valor **total da carga** no rodapé, mas não dizia quanto era cada pedido nem como cada cliente paga — e o motorista fechava o dia sem saber quanto deveria voltar de cada forma.

  Agora a tabela de pedidos tem **Pagamento** e **Valor** por linha, e o fim da folha traz o **fechamento por meio de pagamento**: uma linha por meio (AVISTA, BOLETO 14 DIAS, PIX…), com a quantidade de pedidos e o valor somado, fechando no total da carga.

  O agrupamento ignora caixa, acento e espaço duplo — "BOLETO 14 DIAS" e "Boleto 14 dias" são o mesmo meio —, e pedido sem condição entra em **"Não informado"** em vez de sumir: a soma dos meios tem de bater com o total, inclusive quando o dado falta.

  Para caber sem empurrar a carga para uma terceira página, saíram as colunas **Origem** (a palavra "Pedido" repetida em toda linha) e **Id** (o mesmo número que já vai em "Nº Documento"). O cabeçalho também parou de sobrepor o título quando a razão social é longa.

### Corrigido

- **Inutilização: o retorno 563 aparece uma vez só, e as três faixas antigas ficaram fechadas** O fechamento de uma inutilização já homologada (cStat **563 — "já existe pedido com a mesma faixa"**) escrevia o prefixo `SEFAZ [563]:` duas vezes no retorno da tela. Agora o texto é montado num lugar só.

  As três inutilizações de 05/11 (lacunas **4580–4581, 4583 e 4587** da série 1) foram reconciliadas pelo próprio botão **Retransmitir**: estão `transmitida`, com o motivo da SEFAZ registrado. O protocolo original não foi capturado — ele se perdeu no bug do cStat 1002 (corrigido na 1.39.10) —, e a SEFAZ não devolve protocolo novo no reenvio de faixa já homologada; a consulta fica no portal da SEFAZ.

## [1.39.10] — 2026-11-05

### Corrigido

- **Inutilização: a SEFAZ homologa (102) e a tela para de dizer que deu erro** A inutilização de numeração **funcionava e aparecia como erro**. O serviço da SEFAZ responde **102 — "Inutilização de número homologado"** quando aceita a faixa, mas o sidecar procurava **1002** — código que não existe nesse serviço. Resultado: o número era inutilizado de verdade e a tela mostrava **"Erro"**, com o botão "Retransmitir" convidando a reenviar o que já estava feito.

  Medido em 05/11/2026, nas três primeiras inutilizações reais desta instalação (lacunas 4580–4581, 4583 e 4587 da série 1): as três voltaram **102**, ficaram como `erro` localmente, e o reenvio devolveu **563 — "Já existe pedido de Inutilização com a mesma faixa"**, que é a prova de que a homologação tinha acontecido.

  Agora:

  - **102** é sucesso: status `transmitida`, com o protocolo da SEFAZ.
  - **563** também encerra — reenvio de faixa já homologada não é erro, e vira `transmitida` com o motivo registrado (sem protocolo novo, que a SEFAZ não devolve).
  - Recusa de verdade (241, sidecar fora, timeout) continua `erro`, com o motivo.

  As três linhas afetadas são reconciliadas pelo próprio botão **Retransmitir** — que, a partir desta versão, as fecha em vez de acusar falha.

## [1.39.9] — 2026-11-05

### Corrigido

- **Número queimado por rejeição agora é inutilizado sozinho — e as lacunas antigas fecham num clique** Quando a SEFAZ rejeitava uma nota, o número já reservado ficava **queimado**: a próxima tentativa pegava outro e aquele não pertencia mais a nota nenhuma. Medido nesta instalação em 05/11/2026: **4580, 4581, 4583 e 4587** viraram buracos na série 1 — sem nota e sem inutilização, que é obrigação acessória.

  Agora, na recusa definitiva (905, 232, 696, 778…), o número vira **inutilização automaticamente** — registrada e transmitida à SEFAZ, com o motivo ligando o número à nota que o queimou. Continuam de fora, de propósito, os casos em que inutilizar seria errado: timeout e lote em processamento (a nota pode existir), duplicidade 204/539 (o número já existe) e nota denegada (o número foi usado).

  Para o que já estava aberto, a aba **Ações fiscais** ganhou **Inutilizar lacunas**: varre a numeração, agrupa os buracos vizinhos numa faixa só e inutiliza cada uma. É a mesma conta do relatório “Numerações puladas” — o que já está coberto por inutilização não é enviado de novo.

## [1.39.8] — 2026-11-05

### Corrigido

- **Nota a prazo: o grupo Fatura passou a ser emitido e a SEFAZ não recusa mais (905)** Nota com pagamento **a prazo** (duas ou mais parcelas) era recusada pela SEFAZ com **905 — "Campos do grupo Fatura não informados"**, mesmo com as duplicatas certas no XML. O grupo `<fat>` (fatura) é opcional no leiaute — o XML passava na validação de esquema —, mas a SEFAZ aplica uma regra de negócio por cima: pagamento a prazo exige a fatura.

  Medido em 05/11/2026 nesta instalação: a nota **4587** (R$ 650,00 em 2×, primeiro vencimento 23/11) parou nessa recusa. Com o grupo Fatura emitido antes das duplicatas (número da nota, valor original e líquido iguais ao total, desconto zero), a mesma nota foi autorizada como **4588**, protocolo `242260530117471`.

  O gate `tests/unit/fiscal-sidecar-emissao.test.ts` passa a cobrar a ordem — `<fat>` antes de `<dup>` — e os campos que a fatura precisa ter.

## [1.39.7] — 2026-11-05

### Adicionado

- **Notas: dá para corrigir a nota rejeitada na própria tela, como no Odivix** A nota que a SEFAZ recusava ficava parada no status **"Erro"**, com o motivo ao lado e só dois botões: tentar de novo do mesmo jeito, ou cancelar. Quando a recusa era de cadastro — **232**, IE do destinatário não informada, que foi o caso da OUT SERVICE em 05/11 —, não havia onde preencher a IE: era sair da tela, achar o cliente, abrir a ficha, corrigir e voltar.

  Agora cada nota em **erro** (ou pendente) tem o botão **Corrigir**, que abre o documento para edição no lugar onde o erro aparece:

  - **Destinatário** — IE, CPF/CNPJ e endereço completo. Com "Salvar também no cadastro do cliente" marcado (o padrão), a correção vai para a ficha do cliente e a próxima nota já sai certa.
  - **Itens** — NCM, CFOP, unidade e descrição, item por item. A correção vale para **esta nota**; o cadastro do produto continua sendo a verdade das próximas.
  - **Informações complementares** do DANFE.

  O botão **Salvar e reenviar** grava e devolve a nota para a fila na mesma ação, sem cancelar e emitir outra — o número já reservado continua sendo o dela. Toda correção fica na timeline da nota como evento **ajuste**, com os campos que mudaram, e no rastro de auditoria como `invoice.adjusted`.

## [1.39.6] — 2026-11-05

### Corrigido

- **Notas: a emissão não deixa mais nota presa e o B2B sem IE é explicado** A emissão gravava os vínculos dos pedidos com o **client da sessão**, mas a tabela de vínculos só permite leitura ao usuário — o INSERT era recusado, a nota já tinha nascido e ficava **"Emitindo" para sempre**, sem fila e sem evento. Agora a gravação usa o service role e, se qualquer passo da fila falhar, a nota é descartada em vez de ficar órfã. Duas notas reais (4580/4581) pararam assim em 05/11 e foram recuperadas.

  Também corrigimos o `indFinal` do XML: venda para **não contribuinte** (CNPJ sem IE) passou a sair como consumidor final, o que a SEFAZ exige (rejeição 696). E a rejeição **232** agora diz o que fazer — preencher a IE no cadastro do contato —, que foi o caso da OUT SERVICE, cujo CNPJ tem Inscrição Estadual ativa no Paraná.

## [1.39.5] — 2026-11-05

### Corrigido

- **Inbox: os filtros não vazam mais para fora da coluna** Em tela larga, o bloco de filtros do Inbox desenhava **17px para fora** do
  painel da lista (45px em 1280px de janela). O interruptor "Apenas não lidos"
  nascia fora do cartão, meio escondido sob a coluna da conversa, e o contador da
  última aba era cortado.

  Agora o bloco respeita a largura da coluna e a faixa de abas **quebra em duas linhas** quando os cinco rótulos com contador não cabem — nada fica cortado nem invade a conversa. Em telas estreitas os cinco continuam em uma linha.

  Quem já instalou: **não precisa fazer nada**.

## [1.39.4] — 2026-11-05

### Adicionado

- **Cabine do entregador: trocar de romaneio sem voltar para a lista** A cabine é a tela que fica aberta o dia inteiro, e não havia como pular de um
  romaneio para outro: o motorista que leva duas cargas no mesmo turno precisava
  sair, achar a outra carga na lista e entrar de novo.

  Agora o botão **Trocar carga** abre, dentro da cabine, a lista das cargas
  liberadas (`em rota` e `montando`) e leva direto para o romaneio escolhido — a
  carga atual aparece marcada como **Atual**.

  Quem já instalou: **não precisa fazer nada**.

### Alterado

- **Rastreio do entregador ligado por padrão na cabine** Na cabine do entregador, a carga em rota agora **começa publicando sozinha** a
  posição — o escritório volta a ver a carga no mapa sem depender de o motorista
  achar o botão "Ligar rastreio" dentro da folha. O botão continua na tela, e
  tocar em "Parar" desliga na hora.

  No painel da expedição o rastreio segue opt-in.

  Quem já instalou: **não precisa fazer nada**.

### Corrigido

- **Fechar o app não desloga mais (cookie de sessão reescrito pelo middleware)** O login continuava caindo ao atualizar a página ou fechar o app no celular. O
  cookie de autenticação nascia persistente, mas era **reescrito pelo middleware**
  a cada navegação, com opções sem prazo — e voltava a ser cookie de sessão. O
  navegador descartava ao fechar, e a pessoa caía no login outra vez.

  Agora as três pontas que gravam o cookie (middleware, servidor e navegador)
  carregam o mesmo prazo de **30 dias**. Quem já está logado só precisa entrar uma
  última vez; a partir daí a sessão sobrevive a refresh e a fechar o app.

  Quem já instalou: **não precisa fazer nada** além de entrar de novo uma vez.

## [1.39.3] — 2026-11-05

### Corrigido

- **Roteiro do entregador: clicar na parada abre o pedido completo** No **Roteiro** da cabine, só a próxima entrega era clicável. As outras paradas
  apareciam na lista, mas tocar nelas não abria nada.

  Agora **qualquer parada abre o pedido completo**: endereço, telefone, itens a
  entregar, pedidos com valor e as ações — navegar até ela, cheguei, marcar como
  entregue e registrar a devolução com motivo.

  Quem já instalou: **não precisa fazer nada**.

## [1.39.2] — 2026-11-05

### Alterado

- **Cabine do entregador com nome e endereço completos** O nome do cliente e o endereço no cartão da próxima entrega agora ocupam
  **até duas linhas** em vez de serem cortados em uma. O mapa abre com
  **zoom de rua** (máximo 15) em vez de enquadrar o estado inteiro. E a lista de
  cargas perdeu a barra sólida duplicada: o **Sair** flutua sobre a tela nas duas
  telas.

  Os marcadores do mapa viraram **pinos de gota com o número da parada**. Antes
  eram círculos achatados com símbolos (▶ ◉ ✓ !) que viravam borrão ao lado do
  algarismo e não apontavam para o endereço. A ponta do pino agora é o lugar, a
  cor continua dizendo o estado, e a próxima parada ganha um anel de destaque.

  No **Roteiro**, qualquer parada abre agora o pedido completo — endereço,
  telefone, itens, pedidos e as ações (navegar, cheguei, entregue, devolver). Antes
  só a próxima entrega era clicável.

  Quem já instalou: **não precisa fazer nada**.

## [1.39.1] — 2026-11-05

### Corrigido

- **Importação do Mercos com o cliente certo, e abas em menu no celular** **O cliente do pedido importado voltava com o nome da própria empresa.** A tela
  do pedido no Mercos tem dois blocos — `Cliente` e `Representada` — e o leitor
  pegava o primeiro CNPJ da página. Quando o cliente era pessoa física (só CPF),
  o único CNPJ era o da representada: o pedido nascia com o nome e o CNPJ da
  empresa no lugar do cliente.

  Agora o bloco do cliente termina na linha `Representada` e o documento aceita
  **CPF e CNPJ**. Quando o Mercos não mostra o documento do cliente, o pedido vem
  com o **nome certo e o documento vazio** — nunca mais com o CNPJ da empresa.
  Os pedidos já importados foram relidos: 69 corrigidos, e os demais seguem
  listados para ajuste.

  Também nesta versão:

  - **Navegação dentro do app**: o botão *Navegar* não abre mais o Google Maps.
    Ele calcula a rota da posição atual até a próxima parada (mesmo OSRM que
    planeja a carga), desenha em azul sobre o mapa e o mapa passa a seguir o GPS,
    com distância e tempo na tela.
  - **O entregador escolhe a carga**: a lista mostra as cargas liberadas (montada
    e na rua) num seletor, em vez de só a que já saiu.
  - **Sessão de 30 dias**: fechar o app não obriga a digitar a senha de novo.
  - **Abre offline**: depois de visitar a cabine uma vez, o app abre sem sinal e
    a rota vem do aparelho; a baixa continua na fila e sobe quando o sinal volta.

  - **Abas em menu no celular**: as 13 subtelas do fiscal e as 7 de Notas deixam
    de ser uma faixa que rola para o lado; em tela estreita viram um seletor com
    a aba atual.
  - **Tabelas largas** (produtos, indicadores, LGPD, sincronizações) escondem as
    colunas secundárias em tela estreita em vez de empurrar a tela.

## [1.39.0] — 2026-11-04

### Adicionado

- **Agrupar pedidos numa nota só, e as telas de Notas e do entregador repensadas** **Cliente que tirou três pedidos no mês quer uma nota, não três.** Na aba
  *Emitir nota*, ao escolher um pedido, aparece a lista dos outros pedidos
  daquele mesmo cliente: marque os que entram e saia **uma NF-e com os itens de todos**.
  Só pedidos do mesmo cliente podem ser agrupados — a nota tem um destinatário só.

  O que já era verdade continua: um pedido não entra em duas notas vivas, e o
  frete da nota é a soma dos pedidos agrupados.

  Junto com isso, três telas ficaram mais fáceis de usar:

  - **App do entregador**: o mapa ocupa a tela inteira, sem barra no topo (o
    *Sair* virou um botão redondo sobre o mapa). A folha de baixo virou um cartão
    de destino com *Navegar* e *Entregue*; o resto abre num toque. O GPS agora
    mantém o ponto azul andando com o carro desde que a tela abre — publicar a
    posição para o escritório continua sendo o botão *Ligar rastreio*.
  - **Notas fiscais**: sumiram os quatro cartões que repetiam os números do topo.
    A busca, o período e o modelo ficam numa faixa só, e as situações
    (*Autorizadas*, *Com erro*…) viraram filtros com contagem — o mesmo toque que
    mostra o número mostra a lista.
  - **Romaneio**: o papel do motorista, não o do escritório. Sem valores, sem o
    resumo de separação (que é do galpão), com letra maior, um quadradinho por
    item e a assinatura de quem recebeu. Continua cabendo em duas páginas.

### Corrigido

- **Nome longo do cliente e número repetido deixam de travar a nota fiscal** Duas notas reais foram recusadas em 04/11/2026, por motivos diferentes — e os
  dois eram nossos.

  **Nome do cliente com mais de 60 caracteres.** A nota do cliente com razão
  social longa foi recusada inteira, com uma mensagem sobre XML inválido:

  > `xNome`: o valor tem 62 caracteres; o máximo é 60.

  O limite é do leiaute da NF-e. Agora o nome é cortado no limite do campo (a
  razão social completa continua no cadastro) — em vez de a nota não sair por
  causa de um campo.

  **Número da nota entregue duas vezes.** Uma nota foi **autorizada** pela SEFAZ e
  continuou aparecendo como "Emitindo", sem número e sem chave. O número dela
  tinha sido devolvido ao contador por uma nota anterior que falhou antes de
  enviar — mas continuava presa naquela nota. A emissão seguinte tomou o mesmo
  número, a SEFAZ autorizou, e a gravação aqui foi recusada por número repetido,
  em silêncio.

  Agora a numeração **nunca entrega um número que alguma nota já carrega**, e a
  devolução de número desfaz as duas pontas (contador e nota) ou nenhuma. Se a
  gravação da nota falhar depois de a SEFAZ responder, o erro aparece no
  histórico da nota com a chave e o protocolo — o que permite reconstruí-la em vez
  de reemitir e duplicar a faixa.

  Quem já instalou: **não precisa fazer nada**.

  Na tela de Notas, a coluna **Ambiente** passou a mostrar só **Produção** — o aviso
  "(vale de verdade)" ocupava a coluna inteira sem dizer nada que "Produção" já
  não diga.

## [1.38.17] — 2026-11-04

### Corrigido

- **Mapa do entregador em tela cheia, e a rota se organiza por ruas ou distância no celular** A tela do entregador abria com o mapa **invisível**: uma faixa cinza no lugar do
  mapa, com os pinos desenhados fora da vista. A caixa do mapa nascia com
  **0 pixel de altura** — o invólucro em volta não tinha altura própria, e o mapa
  herdava "100% de nada". O navegador do celular baixava três pedaços do mapa,
  desistia do resto e não mostrava nada.

  No computador o mesmo mapa sempre funcionou, porque ali a altura é fixa; por
  isso o defeito só apareceu no celular do entregador.

  Junto com o conserto, a cabine passou a se comportar como app de mapa:

  - **o mapa ocupa a tela inteira**, atrás da folha da entrega — e a folha
    fechada virou um cartão de destino com as duas ações do momento (navegar e
    entregar), em vez do cartão completo que comia metade da tela;
  - **o ponto azul "você está aqui"** aparece sozinho ao abrir (a posição só é
    usada no aparelho — enviar posição para o servidor continua sendo o botão
    "Ligar rastreio");
  - **botão de recentralizar**: aceso, o mapa acompanha o GPS; arrastar o mapa
    desliga o acompanhamento, para conferir um trecho da rota;
  - a rota ganhou **contorno branco** (linha fina colorida sumia no mapa claro);
  - os botões de +/− saíram no celular: o zoom é o gesto de pinça.

  No **Roteiro**, o entregador agora reorganiza as paradas sozinho, do celular,
  igual ao planejador da web: **por distância** (a partir de onde ele está) ou
  **por ruas** (caminho mais curto). O cálculo mostra paradas, distância e tempo
  antes de valer — a ordem só muda depois da confirmação dele.

  Quem já instalou: **não precisa fazer nada**.

## [1.38.16] — 2026-11-04

### Corrigido

- **Cancelar nota volta a falar com a SEFAZ (e a carta de correção também)** Cancelar uma nota autorizada respondia **422** com *"SEFAZ recusou o cancelamento
  (Arquivo de certificado não legível no volume /certs.)"* — e a SEFAZ nunca era
  consultada. O app mandava ao serviço fiscal só o **nome** do arquivo de
  certificado (`certificado.pfx`), e o serviço abre o arquivo pelo caminho: não
  achava nada, desistia, e o erro aparecia como recusa do fisco.

  A emissão nunca sofreu disso porque já mandava o caminho completo. Agora
  **cancelamento, carta de correção e inutilização de numeração** mandam o mesmo
  caminho da emissão.

  Quem já instalou: **não precisa fazer nada** — o certificado que está no disco
  continua valendo, nada muda de lugar.

## [1.38.15] — 2026-11-04

### Adicionado

- **Modo entregador: login que abre só a expedição, com o mapa em tela cheia** - **login de entregador**: o convite (Equipe → Convidar) ganhou a opção
    **Modo entregador**. Quem entra por ele cai direto na expedição: sem menu, sem
    topbar, sem dock — só as cargas **na rua**, e a saída no canto da tela;
  - **a cabine virou app de mapas**: mapa em tela cheia (`100%` da altura), placar
    flutuante com `feitas/total` e a próxima entrega numa folha que sobe do
    rodapé, com os botões de cheguei/entregue ao alcance do dedo. A folha abre o
    roteiro inteiro; o mapa nunca sai do lugar;
  - **"você está aqui"**: com o rastreio ligado, a posição do celular aparece no
    mapa (antes só o painel via o rastro, minutos depois);
  - **o mapa se redimensiona sozinho** quando a barra do navegador recolhe ou o
    aparelho gira — antes sobrava faixa cinza até recarregar;
  - a flag é `user_organizations.motorista` (0292) e **não concede permissão**:
    o acesso continua sendo o `role`, que é o que as policies de `shipments`
    leem. Desligar a flag devolve menu e home na hora.

  Para ligar/desligar em quem já é membro: Equipe → menu da linha → *Ligar modo
  entregador*.

## [1.38.14] — 2026-11-04

### Corrigido

- **"Notas fiscais" no menu leva à emissão — antes caía no módulo de notas recebidas** O item **Notas fiscais** do menu abria `/app/fiscal`, o módulo de NF-e
  **recebidas** (notas de fornecedor). Nesta instalação esse módulo está vazio, e
  a nota emitida — autorizada, número 4576 — ficava em `/app/notas`, uma rota que
  não tinha porta no menu: só se chegava por "Gerar NF-e" no pedido ou pelo ⌘K.
  Resultado: a pessoa clicava em "Notas fiscais", não via nota nenhuma e concluía
  que a emissão não tinha acontecido.

  O que mudou:

  - o item do menu passa a apontar para **`/app/notas`** (emitir, acompanhar a
    SEFAZ, XML e DANFE);
  - o módulo de recebimento vira **"NF-e recebidas"** no ⌘K e no próprio
    cabeçalho (título da tela), sem perder as treze telas;
  - a faixa de subtelas do módulo fiscal ganha **"Emitir NF-e"** no começo;
  - o orçamento de dobra do menu continua em 18 portas — a troca é de porta, não
    de tamanho.

## [1.38.13] — 2026-11-04

### Corrigido

- **NF-e manda o responsável técnico — a SEFAZ recusava sem ele (rejeição 972)** A primeira emissão real depois do IBS/CBS **chegou à SEFAZ** e voltou com:

  ```
  SEFAZ_972: Rejeicao: Obrigatoria as informacoes do responsavel tecnico
  ```

  O grupo `infRespTec` é exigido pela NT 2018.005 e não existia no nosso XML. Ele
  identifica quem responde pelo **software**, não pela empresa que emite — por
  isso o CNPJ não pode ser o mesmo do emitente (rejeição 776) e o dado vive no
  ambiente do sidecar, não no cadastro fiscal:

  - `FISCAL_RESP_TEC_CNPJ`
  - `FISCAL_RESP_TEC_CONTATO`
  - `FISCAL_RESP_TEC_EMAIL`
  - `FISCAL_RESP_TEC_FONE`

  Sem CNPJ válido a emissão é recusada **antes** de consumir número, com a
  mensagem dizendo qual variável falta.

## [1.38.12] — 2026-11-04

### Corrigido

- **A validação do XML passa a usar o XSD do PL_010, o único que conhece IBS/CBS** A primeira emissão depois de incluir o IBS/CBS foi recusada pelo próprio
  **sidecar**, antes de sair para a SEFAZ:

  ```
  XML_INVALIDO: Element 'IBSCBS': This element is not expected.
  Expected is one of ( COFINSST, ICMSUFDest )
  ```

  O `signNFe` valida o XML contra a pasta de XSD configurada em `schemes`, e ela
  estava em **`PL_009_V4`** — leiaute anterior à reforma. O grupo existia no XML, e
  o validador não o conhecia. Agora a pasta é **`PL_010_V1.30`**, que é a que
  acompanha o `sped-nfe` 5.2.9 com IBS/CBS. Medido: o mesmo XML prévia, validado
  manualmente conta o PL_009, acusa exatamente o `IBSCBS`; contra o PL_010 a única
  falta é a `<Signature>`, que o `signNFe` acrescenta ao assinar.

  Junto, a rota **`POST /previa`** entra na imagem (ela tinha ficado só no código
  local): monta e devolve o XML sem transmitir, para conferir o leiaute antes de
  consumir um número.

## [1.38.11] — 2026-11-04

### Corrigido

- **NF-e passa a sair com IBS/CBS, IPI e os mesmos indicadores do emissor anterior** Comparado com um XML **autorizado** do Odivix (nNF 4575, produção), o nosso
  saía diferente em pontos que a SEFAZ confere:

  - **sem o grupo `IBSCBS`** — o `Make` do `sped-nfe` só injeta IBS/CBS quando é
    construído com o schema **PL_010**; com o padrão (`PL_009`) a tag é
    **descartada em silêncio**, sem erro. Agora vai CST 000, `cClassTrib` 000001,
    IBS-UF 0,10% e CBS 0,90% por item, mais o `IBSCBSTot` e o `vNFTot`;
  - **sem IPI** — o emissor anterior manda `IPINT` CST 53 em toda venda;
  - **`indPres` 9** contra 0, e `indIntermed` que o XML autorizado não tem;
  - **`indFinal`**: passa a ser 0 para CNPJ e 1 para CPF, como no XML autorizado
    (a regra anterior olhava o `indicador_ie` e mandava 1 para isento);
  - **`modFrete` 9** contra 0 (por conta do emitente).

  O número da série também veio de lá: o Odivix está na **sequência 4576** com a
  última nota 4575 autorizada, e é esse valor que ficou no campo de numeração.

## [1.38.10] — 2026-11-04

### Corrigido

- **As faixas de números param de se espremer quando a barra lateral está aberta** Com a sidebar aberta, a área útil cai para ~850 px e as quatro colunas das
  faixas de situação espremiam o texto: "0 paradas em aber…", "28 pedidos na
  doca" cortado, e na ficha da carga os dois valores em reais encostavam um no
  outro. O problema não é o tamanho da janela — é a sidebar comer a largura, e
  breakpoint de viewport não enxerga isso.

  Agora as faixas viram **2×2 abaixo de 1536 px** e só voltam a quatro colunas em
  telas largas de verdade. O número não encolhe (`shrink-0`) e o texto ao lado
  pode truncar (`min-w-0`), então nada mais se sobrepõe. Junto, a faixa de Notas
  ganhou `shrink-0`: ela ficava com **2 px de altura** dentro da coluna flex da
  página e não aparecia.

## [1.38.9] — 2026-11-04

### Alterado

- **Configuração fiscal mostra o que falta para emitir e salva de qualquer ponto da tela** A configuração é a tela mais longa da área fiscal — cinco blocos — e não dizia
  se estava completa. Quem preenchia CNPJ e IE salvava e só descobria a falta do
  número ou do certificado ao tentar emitir, em outra aba.

  - **checklist no topo**: CNPJ · IE · IBGE · Certificado · Numeração, verde
    quando preenchido e âmbar quando falta;
  - **blocos numerados** (1 emitente, 2 endereço, 3 emissão, 4 certificado,
    5 entrada), para orientar a leitura de cima para baixo;
  - **barra de salvar fixa**: o botão estava no fim dos cinco blocos, e mexer no
    primeiro campo obrigava a rolar a tela inteira para gravar.

## [1.38.8] — 2026-11-04

### Corrigido

- **Endereço do cliente na ficha do pedido, e o "NULL" do export sai da rua** A ficha do pedido mostrava **End. de entrega vazio** para todo pedido vindo do
  Mercos — o pedido não tem endereço próprio, o destino é o endereço principal do
  cliente. A carga, o romaneio e a impressão já resolviam isso; a ficha, não.
  Agora ela usa a mesma precedência: o que estiver escrito no pedido vence, e o
  cadastro cobre a ausência.

  Junto, um defeito que fazia o endereço parecer quebrado onde ele existia:
  o export do WP/Mercos grava **`NULL` literal** no fim da rua
  ("RUA BRASIL, 183, NULL") — medido em 87 cadastros desta instalação (51 na rua,
  36 no bairro). O texto ia assim para a tela, o romaneio e o mapa. Agora "NULL"
  é tratado como ausência, e a linha sai "RUA BRASIL, 183 — CENTRO, Mafra/SC,
  89300001" em vez de "183, NULL, 183".

- **Notas e expedição dizem o que falta, e a numeração configurada aparece na tela** **Notas fiscais.** A aba abria na grade sem dizer o que impedia a emissão, e a
  configuração tinha um defeito que anulava o campo novo: a página lia o banco
  por uma lista fixa de colunas que **não incluía `proximo_numero`** — o número
  era gravado, e a tela abria vazia outra vez. Agora:

  - a faixa do topo mostra **a emitir, autorizadas, com erro e na fila**, e "a
    emitir" leva para a aba de emissão;
  - as pendências aparecem na ordem em que desbloqueiam — configuração →
    numeração → certificado — cada uma com o botão que resolve;
  - as abas mostram contagem (`Notas`, `Emitir`) e rolam no celular;
  - a configuração carrega `proximo_numero` e os campos de entrada, então o que
    está gravado é o que aparece.

  **Expedição.** A lista de paradas passa a destacar as que estão **sem endereço** por um selo no cabeçalho, e mostra o endereço em vermelho quando falta — antes a parada só revelava isso ao abrir a rota, quando o mapa não tinha o quê desenhar. O endereço truncado ganhou tooltip com o texto inteiro.

## [1.38.7] — 2026-11-03

### Alterado

- **DANFE leva o logo da empresa, e logo quebrado não derruba o documento** O DANFE saía só com o nome do emitente: o `sped-da` aceita imagem, mas ninguém
  mandava nenhuma. Agora a rota busca o logo que a **própria organização** subiu
  (`settings.branding.logo_path`, bucket público de logos) e manda em base64 para
  o sidecar — é o logo do emitente, nunca a marca de quem revende o produto.

  Duas correções vieram junto, as duas medidas:

  - a imagem `php:8.3-cli` instala `gd` **sem** JPEG (`docker-php-ext-install gd`
    não habilita `imagejpeg`), e o `sped-da` converte o logo com ela — sem
    `--with-jpeg` o DANFE morria em "Call to undefined function imagejpeg".
    Agora o build configura o gd com JPEG e WebP;
  - se a imagem ainda assim não puder ser processada (formato exótico, arquivo
    trocado), o DANFE sai **sem** logo em vez de não sair: o documento fiscal é o
    que importa, o logo é enfeite.

  Sem logo configurado, o resultado é o de antes — o layout centraliza os dados do
  emitente no espaço da imagem.

## [1.38.6] — 2026-11-03

### Corrigido

- **DANFE passa a existir — o pacote estava como "sugestão" e nunca foi instalado** O endpoint do DANFE respondia **422 "DANFE_INDISPONIVEL"** para toda nota. Não
  era falta de código: o `fiscal/sidecar` chamava `NFePHP\DA\NFe\Danfe` desde o
  começo, mas o pacote `nfephp-org/sped-da` estava em **`suggest`** no
  `composer.json` — e `suggest` não é instalado. A imagem saía sem ele, e a rota
  nunca conseguia gerar um PDF.

  Agora o pacote está em `require` e entra no build. O layout é o 4.00 padrão
  (canhoto, código de barras, chave, duplicatas, impostos), medido com um
  `nfeProc` real: 65 KB de PDF, uma página. `tests/unit/fiscal-danfe.test.ts`
  passa a reprovar a volta para `suggest`.

  O que o DANFE **ainda não** mostra, e depende de dado que não existe na
  instalação:

  - **valor aproximado dos tributos** (Lei da Transparência): o XML não leva
    `vTotTrib` e a tabela `fiscal_ibpt` está vazia — o bloco sai zerado;
  - **IBS/CBS** da reforma: o leiaute renderizado é o anterior a esses campos.

## [1.38.5] — 2026-11-03

### Corrigido

- **Atualização não diz "já está na versão mais recente" com o parque na versão antiga — e limpa imagens** Dois defeitos que se encontraram no meio de uma atualização real, em 03/11/2026:

  1. **O disco encheu** (96%, 56 GB em imagens antigas). O `docker pull` da versão
     nova morreu com "no space left on device" **depois** de gravar a versão no
     `.env` e depois de baixar a imagem do app — mas antes de baixar worker,
     mercos e ocr.
  2. **A atualização seguinte disse "Você já está na versão mais recente"**, com
     os seis contêineres rodando a versão anterior. A checagem comparava só a
     imagem do app com o registro; ela estava baixada, então "em dia". A única
     saída era `--force`, que ninguém adivinha.

  Agora a checagem compara o **parque inteiro**: se qualquer imagem que o compose
  espera não está entre as que estão rodando, a atualização acontece. E, ao final
  de uma atualização bem-sucedida, saem as imagens que nenhum contêiner usa — a
  versão no ar fica, e a anterior continua no registro para um `--force` de
  rollback.

## [1.38.4] — 2026-11-03

### Corrigido

- **indFinal segue o cadastro do destinatário — empresa com IE não é consumidora final** O `<ide>` saía com **`indFinal` fixo em 1** (consumidor final) para toda venda,
  inclusive para empresa contribuinte do ICMS com Inscrição Estadual. O indicador
  não é escolha da tela: ele diz se a operação é com consumidor final ou não, e a
  informação já está no cadastro do destinatário.

  Agora ele segue o **mesmo campo que alimenta o `indIEDest`**: `indicador_ie` 1
  (contribuinte com IE) declara `indFinal` 0; isento e não contribuinte continuam
  como consumidor final. Nenhum dado novo é pedido — a fonte é a mesma do
  `indIEDest`, que já vinha do cadastro desde a correção do destino.

## [1.38.3] — 2026-11-03

### Corrigido

- **O endereço de entrega aparece na lista da expedição, não só no balão do mapa** A ordem de entrega mostrava cliente e número do pedido — e nenhuma rua. O
  endereço existia, mas só dentro do balão do mapa: quem lia a lista para separar
  a carga ou passar a rota ao motorista não tinha para onde olhar.

  Agora cada parada traz o endereço embaixo do número do pedido, com o texto
  inteiro no tooltip (a linha é truncada na largura da coluna). O endereço é o do
  **pedido** quando ele tem um; senão o do cadastro do cliente — a mesma regra da
  rota, nunca um ponto inventado. Sem nenhum dos dois, a linha diz o que fazer:
  "Sem endereço — corrija o cadastro ou marque no mapa."

- **O número da NF-e vem de um contador, e não do número do pedido** O `nNF` da nota era o número do **pedido**. Os dois andam juntos só enquanto
  todo pedido vira nota — e nem todo vira: cancelado, bonificação, amostra, ou
  simplesmente um que ninguém faturou. Cada um desses abre um buraco na sequência
  da série, e a SEFAZ cobra inutilização por cada buraco.

  Agora existe um contador por emitente, em **Notas → Configuração fiscal**, no
  campo **Próximo número da NF-e**. Quem vem de outro sistema informa o último
  número emitido **+ 1** e a sequência continua de lá. A reserva é atômica no banco
  (`update ... returning`), então duas emissões simultâneas nunca recebem o mesmo
  número.

  Decisões que o código toma, todas visíveis:

  - **sem número configurado, a nota não sai** — a recusa nomeia o campo. Adivinhar
    aqui queima faixa fiscal de verdade, e não há como desfazer;
  - **falha antes da SEFAZ devolve o número** (certificado, validação, XML): a
    sequência continua de onde parou em vez de abrir buraco;
  - **rejeição da SEFAZ e tempo esgotado consomem o número**: depois de enviar,
    reusar pode duplicar nota. O número fica no relatório de puladas para
    inutilização.

  A tela mostra o número em uso na nota **antes** da transmissão, para ninguém
  ficar com "sem número" enquanto uma faixa já foi consumida.

## [1.38.2] — 2026-11-03

### Corrigido

- **Calcular a ordem da carga volta a responder — e localiza os endereços no mesmo clique** Na tela de expedição, **"Ordenar por distância"** e **"Otimizar por ruas"**
  nasciam desabilitados em toda carga nova, com a legenda "Otimizar desativado:
  nenhuma parada localizada". Sem coordenada nenhuma, o botão não fazia nada — e
  não dizia o que fazer. As três cargas abertas hoje estavam assim: 0 paradas no
  mapa, 27 com endereço no cadastro.

  Duas causas, as duas corrigidas:

  - **O clique não tinha saída.** Agora o cálculo localiza os endereços da carga
    antes de ordenar, mostrando o progresso, e só desiste com o motivo escrito
    ("sem endereço não há ordem — corrija o cadastro ou marque no mapa"). O botão
    nunca fica morto.
  - **A parada sem mapa sumia da lista.** A proposta do servidor só traz quem tem
    coordenada; as demais voltam separadas. A tela mostrava só a primeira metade
    e o **"Salvar ordem"** era recusado ("a ordem precisa cobrir todas as paradas
    exatamente uma vez") depois de otimizar. Agora as paradas sem mapa ficam no
    fim da lista, com o aviso de quantas são.

  O endereço de cada parada continua vindo do pedido quando ele tem um, senão do
  cadastro do cliente — nunca de um ponto inventado.

- **NF-e emite: certificado A1 legado abre, nome da empresa sai no DANFE e o CFOP acompanha o destino** A primeira nota fiscal real desta instalação parou em **erro**, com a mensagem
  "Impossivel ler o certificado: digital envelope routines::unsupported" — e o
  arquivo estava no volume, a senha gravada e o certificado válido por mais 358
  dias. Nada disso era o problema: o certificado foi emitido com cifra **RC2-40**,
  que o OpenSSL 3 tirou do provedor padrão. A imagem passou a carregar também o
  provedor **legacy**, então o certificado abre e continua abrindo na renovação
  anual, sem converter arquivo nem pedir senha nova ao operador.

  Três defeitos que só apareceriam **depois** de o certificado abrir também foram
  corrigidos, medidos no XML montado com os dados reais deste pedido:

  - o emitente ia com o **CNPJ no lugar da razão social** (`<xNome>`), e era isso
    que sairia impresso no DANFE; agora sai o nome do cadastro da organização;
  - toda venda era declarada como **operação interna** (`idDest` fixo em 1) mesmo
    com destinatário em outro estado; agora o destino vem do endereço de entrega;
  - o **CFOP** era sempre `5102`; numa venda SC→PR ele passou a sair `6102`, que é
    o mesmo código de operação para venda interestadual.

  O que não mudou: NCM, alíquota e CSOSN continuam vindo do cadastro, e item sem
  NCM continua recusando a emissão em vez de chutar imposto.

## [1.38.1] — 2026-11-03

### Corrigido

- **Mapa da rota mostra as paradas: o endereço vem do cadastro do cliente** O mapa da Expedição abria vazio e o botão **Geocodificar** não movia um pino.

  A parada da rota nascia só com o `endereço de entrega` do **pedido** — um campo
  opcional, que o operador preenche apenas quando a entrega é em outro ponto. Nesta
  instalação, nenhum dos 28 pedidos das cargas abertas tinha esse campo, embora 25
  deles tivessem a rua no **cadastro do cliente**. Sem endereço, a geocodificação
  não tinha alvo: o botão respondia "concluída" sem localizar nada.

  Agora o endereço do pedido continua vencendo quando existe (é o ponto que o
  operador escolheu), e o cadastro entra quando ele falta — o mesmo endereço que o
  romaneio já usava. Cliente sem endereço nenhum continua sem pino, de propósito:
  pino em lugar errado é pior que pino nenhum.

  O retorno do botão também parou de mentir: ele diz quantas paradas foram
  localizadas, quantas ficaram sem resultado e, quando não há nenhuma, manda
  corrigir o endereço ou marcar no mapa.

## [1.38.0] — 2026-11-03

### Adicionado

- **A fila da expedição diz para quais cidades cada carga vai** Cada linha da expedição mostrava placa, motorista e "3/7 paradas" — mas não
  dizia se aquela carga é a de Canoinhas ou a de Mafra, que é a primeira coisa que
  o despachante pergunta ao olhar a mesa.

  Agora a linha mostra as **cidades da rota**, na ordem das paradas e sem repetir
  ("Canoinhas/SC · Mafra/SC · Três Barras/SC"). A cidade sai do mesmo resolvedor
  do romaneio — endereço de entrega do pedido primeiro, cadastro do cliente
  depois —, então a linha da carga e o papel que o motorista leva não discordam.
  Parada cujo endereço não resolve cidade é **contada** na linha ("1 sem cidade")
  em vez de sumir do resumo.

  A busca da expedição também passou a achar por cidade: digitar "canoinhas"
  encontra a carga que vai para lá, não só o pedido na fila de embarque.

- **Imprimir os pedidos de uma carga direto da expedição** A expedição já imprimia o romaneio — a folha de quem dirige. Os documentos dos
  pedidos não: quem separa a mercadoria no galpão tinha de voltar até Pedidos e
  marcar um por um.

  Agora a ficha da carga tem o botão **Imprimir pedidos**, que abre o mesmo
  impresso da tela de Pedidos com os pedidos daquela carga — na ordem das
  paradas, que é a ordem em que o motorista vai entregar.

  Carga com mais de 50 pedidos (o teto de um arquivo de impressão) não imprime 50
  e esconde o resto: a tela diz quantos são e entrega um botão por lote, também na
  ordem das paradas.

### Corrigido

- **CPF do cliente do Mercos passa a aparecer no cadastro e na NF-e** Cliente que entrou pelo Mercos com **CPF** ficava sem documento visível no
  sistema: a ficha mostrava "Documento: —", a nota dizia que o cadastro não tinha
  CPF/CNPJ e o impresso saía sem documento — para um cliente que **tem** CPF.

  A causa é onde o CPF fica guardado. O Mercos manda o documento no cadastro e a
  coluna `cnpj` guarda só CNPJ; o CPF fica em `source_metadata.mercos.documento`,
  que nada lia. Medido nesta instalação em 03/11/2026: **917 contatos com CPF**
  (907 deles com a coluna vazia) e 832 pedidos desses clientes.

  Agora o documento do cadastro é lido do lugar certo, em um resolvedor só
  (`documentoDoCadastro`), usado pela ficha do cliente, pela NF-e (destinatário,
  pré-validação e emissão), pelo romaneio e pelo impresso do pedido. A coluna
  `cnpj` continua tendo prioridade: correção feita à mão no cadastro vale.

  Nada muda para quem tem CNPJ — o caminho é o mesmo de antes.

## [1.37.0] — 2026-11-03

### Adicionado

- **Dá para editar a carga em montagem — mais um pedido na doca e trocar o veículo** A carga nascia com os pedidos escolhidos na montagem e não mudava mais: pedido
  que chegava depois do romaneio impresso só entrava excluindo a carga inteira e
  montando outra, e **trocar a placa ou o motorista exigia recriar a carga**.

  Na ficha da carga, enquanto ela está em **montagem**:

  - **Adicionar pedido** abre a fila de embarque já sem os pedidos que estão em
    outra carga — busca por número, cliente ou cidade, e seleção de vários de uma
    vez, porque a doca costuma pôr mais de um. O pedido entra no fim da sequência
    e o cliente dele recebe o mesmo aviso de embarque dos outros.
  - **Veículo** corrige placa, veículo e motorista. Vale para o cabeçalho, o
    romaneio e o modo motorista — o motorista não vê mais a placa antiga. Esta
    correção continua disponível **em rota**: placa digitada errada ou motorista
    trocado no último minuto não podem exigir recriar a viagem.

  Já **a lista de paradas** só aceita pedido novo em montagem: depois que a carga
  sai, a sequência é a que a rota já leu e o motorista já recebeu. Pedido que está
  em outra carga também não entra — a tela avisa em vez de duplicar a parada.

- **Nota fiscal também para pedido expedido ou entregue** O sistema só deixava emitir NF-e para pedido em `faturado`. Agora **expedido** e
  **entregue** também emitem — o caso de quem manda a mercadoria primeiro e fatura
  depois.

  A expedição já levava o pedido para `expedido` ao embarcar e para `entregue`
  quando a rota terminava, então esse pedido ficava travado sem nota até alguém
  "voltar" o status. A regra agora vive num lugar só (`statusFaturavel`), usada
  pela emissão, pela pré-validação e pelo assistente — os três não podem divergir.

  O que **não** muda: `rascunho`, `em_analise`, `aprovado` e `cancelado` continuam
  recusando a emissão. Antes disso é intenção, não fato fiscal.

  Na tela de Notas, a aba *Emitir* passa a listar os pedidos faturados, expedidos e
  entregues que ainda não têm nota.

### Alterado

- **NF-e puxa nome, CPF/CNPJ, endereço e inscrição estadual do cadastro do cliente** Emitir NF-e pedia o **endereço inteiro do destinatário digitado à mão**, mesmo
  com o cliente cadastrado — e a nota levava do pedido só o nome e o documento,
  que são a foto do dia da importação. Cliente renomeado saía com o nome velho;
  quem tinha endereço no cadastro redigitava; e o **código IBGE do município**
  não existia em lugar nenhum, que era a razão real do formulário manual.

  Agora o destinatário sai do **cadastro do cliente**:

  - **nome** — o do contato (o do pedido fica só como reserva);
  - **CPF/CNPJ** — o do contato, com a mesma reserva;
  - **endereço** — logradouro, número, complemento, bairro, cidade, UF e CEP das
    colunas do cadastro, com o **código IBGE resolvido de cidade/UF** contra a
    tabela oficial do IBGE (5.571 municípios, versionada no repositório — não é
    consulta em tempo de execução, então funciona em VPS sem saída para a internet);
  - **inscrição estadual** — o `indIEDest` da NF-e passou a vir do cadastro:
    cliente com IE sai como contribuinte (1, com a IE no XML), "ISENTO" sai como
    isento (2) e sem IE como não contribuinte (9). Antes o emissor gravava 9 para
    todo mundo, então cliente contribuinte saía classificado errado.

  Na tela de emissão, o endereço aparece **preenchido** ao escolher o pedido —
  e continua editável: o que for digitado ali vence o cadastro. Quando o cadastro
  não fecha o endereço, a tela diz **o que falta** (logradouro, número, bairro,
  cidade/UF, UF ou CPF/CNPJ) e a emissão recusa com o mesmo nome, em vez de pedir
  "o endereço" de novo a quem já cadastrou o cliente.

  Cidade escrita como o cadastro escreve ("Mafra", "MAFRA", "Mafra, Santa
  Catarina") resolve no mesmo município. Cidade com homônimo em outro estado e
  sem UF cadastrada **não é escolhida no chute**: a emissão pede a UF, porque
  município errado é rejeição na SEFAZ.

## [1.36.3] — 2026-11-03

### Adicionado

- **Ponto de partida da rota vem da sede da empresa, sempre** A tela de rota abria com o campo de origem **vazio**, e sem origem a otimização
  por distância nem roda — a mensagem era "Ordem por distância precisa da origem
  (a base)" para quem só queria mandar o motorista embora.

  Agora o padrão é a **sede da empresa**, lida do cadastro da organização (o mesmo
  endereço que sai no romaneio e nos documentos). Continua editável, e o que o
  operador confirmar na tela vence o padrão — a sede é o começo, não uma trava.

  Se o cadastro da organização não tiver endereço, nada muda: o campo continua
  vazio, em vez de a rota sair de um lugar inventado.

## [1.36.2] — 2026-11-03

### Adicionado

- **Romaneio separado por cidade, com o nome do cliente que está no cadastro** O romaneio agora imprime a carga **separada por cidade**: cada cidade abre um
  bloco com o nome dela e quantas paradas tem, e as paradas daquela cidade vêm
  juntas. A ordem entre os blocos continua sendo a da rota — o primeiro bloco é o
  da parada mais cedo da sequência —, e a numeração é redistribuída para o papel
  ser lido de cima para baixo, sem "1, 5, 9, 2".

  Parada cujo cadastro não tem cidade vai para um bloco próprio, no fim,
  identificado como **"Cidade não informada"** — em vez de entrar calada num
  grupo qualquer.

  O nome do cliente no papel passou a ser o do **cadastro**, não o que ficou
  congelado no pedido na importação. Isso é o que faz o pedido renomeado sair com
  o nome certo sem ninguém reimportar nada. Medido: 109 dos 393 pedidos abertos
  desta instalação tinham o nome do pedido diferente do cadastro do cliente.

  Nada muda na separação de itens, no total da carga ou na assinatura por parada.
  O romaneio da carga 022 — 22 paradas e 50 itens, agora com 7 blocos de cidade —
  continua em **duas folhas**.

## [1.36.1] — 2026-11-03

### Corrigido

- **Romaneio de carga cabe em uma folha — 22 paradas em vez de cinco páginas** O PDF do romaneio foi compactado. A carga que saía em **cinco folhas** — 22
  paradas e 50 itens — agora sai em **uma**; cargas bem maiores continuam
  cabendo em duas.

  Nenhuma informação saiu do papel:

  - os itens de cada parada correm na mesma linha, com o par de caixas colado ao
    item, em vez de uma linha inteira por item;
  - a assinatura do recebedor virou uma linha fina logo depois dos itens;
  - a explicação das duas caixas aparece **uma vez**, no topo, em vez de repetida
    em cada parada;
  - endereço ausente continua visível — como aviso na linha do pedido — sem gastar
    uma linha própria.

  O que não muda: a ordem de entrega, o resumo de separação dos itens repetidos, o
  total da carga e a identificação da empresa.

  O endereço de entrega também passou a ser resolvido de verdade. O romaneio (e a
  ficha da carga) liam só o endereço digitado no pedido; quando ele está vazio — o
  caso dos pedidos importados — a parada saía como "sem endereço" mesmo com o
  cliente cadastrado. Medido na carga 022: 0 de 22 pedidos tinham o campo, e 21
  tinham endereço no cadastro. Agora vale o endereço do pedido quando existe e, na
  falta dele, o do cliente (achado pelo vínculo ou pelo CNPJ do pedido).

## [1.36.0] — 2026-11-03

### Adicionado

- **Notas de compra entram pela SEFAZ e só viram estoque depois da conferência** O sistema passa a receber **NF-e de entrada** — a nota do fornecedor — em vez de
  esperar alguém baixar o XML e subir à mão. A distribuição DF-e da SEFAZ é
  consultada pelo certificado A1 da empresa, e cada documento que chega fica
  guardado com o XML original, os itens, os impostos e o histórico de eventos
  (cancelamento e carta de correção inclusive).

  O que muda na rotina de quem compra:

  - **Recebimento automático.** Em *Fiscal → Configurações* você liga o
    recebimento, define de quanto em quanto tempo ele consulta a SEFAZ e, se
    quiser, a manifestação automática (a ciência da operação). O `scheduler` já
    entrega o ciclo pronto — não há cron para instalar.
  - **Conferência antes de mover estoque.** A nota chega como **pendente**. Nada
    de estoque, produto ou conta a pagar se move até alguém aprovar a conferência.
    É um portão, não um aviso: a importação recusa nota não aprovada.
  - **Associação item a item.** Cada item da nota pode ser apontado para um
    produto do seu catálogo, com busca. Essa escolha vence o casamento por código
    do fornecedor — e continua valendo quando a nota é ressincronizada.
  - **13 telas em *Fiscal*** — visão geral com alertas (certificado vencendo,
    erro 656, última sincronização), notas, pendentes de conferência, XMLs,
    resumos, manifestações, fornecedores, produtos, eventos, relatórios e o
    histórico de cada sincronização.
  - **Relatórios de entrada.** Compras por período, por fornecedor, por mês,
    produtos mais comprados e impostos — calculados sobre as notas já gravadas.

  A segurança do cursor foi refeita junto: uma falha de gravação **não** avança o
  NSU, então uma nota não se perde por erro passageiro; duas sincronizações
  simultâneas não se atropelam (uma espera a outra), e o erro 656 da SEFAZ entra
  em espera de uma hora em vez de insistir.

  O módulo chega **desligado** e sem efeito sobre quem já usa o sistema: nada
  muda até você enviar o certificado A1 e ativar o recebimento. A comunicação com
  a SEFAZ depende das suas credenciais (certificado, CNPJ, IE e UF) — sem elas a
  tela de configuração avisa o que falta e nenhuma consulta é feita.

- **Campanha de recuperação para clientes que pararam de comprar** A Prospecção só sabia garimpar empresas novas. Quem já era cliente e parou de
  comprar ficava no Radar, esperando alguém abrir a lista e mandar mensagem à mão
  — uma conversa por vez, sem agenda e sem controle.

  Agora o assistente de campanha pergunta o que a campanha faz. A opção
  **Recuperar clientes inativos** monta o público por histórico de compra: quem
  comprou e não compra há pelo menos X dias (o operador escolhe o X). Antes de
  criar, a tela mostra a lista de verdade — quantos clientes, quantos têm
  WhatsApp, quanto já compraram e quem ficou de fora por estar em outra campanha.

  A campanha roda no mesmo motor da prospecção, com as mesmas garantias:

  - três mensagens em rotação (até cinco variações), com as mesmas janelas,
    período, limite diário e intervalo anti-ban;
  - texto livre pelo número conectado por QR ou modelo oficial aprovado — que é
    o único caminho para entregar fora da janela de 24h, onde o cliente inativo
    quase sempre está;
  - a lista é reservada na criação e nasce **ativa e agendada**: o assistente é a
    agenda inteira, e o controle da campanha mostra o que saiu e o que falta.

  Quem pediu para sair não entra. Contato bloqueado (STOP), que recusou marketing,
  anonimizado ou mesclado é descartado antes da prévia e de novo no envio — a
  mesma regra que a Venda Automática já aplicava.

  O Radar e a prévia da campanha passam a ler a mesma consulta: um filtro novo
  vale para os dois no mesmo dia, em vez de um deles continuar mandando para quem
  pediu para sair.

  Quem já instalou não precisa fazer nada.

### Corrigido

- **A mensagem só aparece como enviada quando o WhatsApp confirma** O inbox dava a mensagem por enviada no instante em que o pedido saía do CRM.
  No WhatsApp conectado por QR isso acontece antes da confirmação da plataforma —
  e ela pode recusar depois, por exemplo quando o número está restrito. A tela
  mostrava o tique verde para uma mensagem que nunca chegou ao celular do
  cliente, e não havia como descobrir isso olhando o sistema.

  Agora a bolha é honesta em cada degrau:

  - **relógio** — saiu do CRM, o WhatsApp ainda não confirmou;
  - **um tique** — a plataforma recebeu a mensagem;
  - **dois tiques** — chegou ao aparelho;
  - **dois tiques azuis** — foi lida;
  - **falhou** — a plataforma recusou, com o motivo no tooltip.

  O mesmo critério vale para o que já estava no histórico: mensagem antiga marcada
  como enviada, mas sem confirmação, também passa a aparecer como pendente.

  A campanha de prospecção usa a mesma régua. Antes ela somava como "enviadas"
  todas as mensagens que o transporte aceitou; agora separa o que o WhatsApp
  confirmou do que ainda está sem resposta — e o número que o dono lê na tela é o
  que ele consegue conferir no celular.

  Quem já instalou não precisa fazer nada.

- **A restrição do WhatsApp é lida pelo canal, não pela campanha** A 1.35.5 fez a campanha parar quando o WhatsApp restringe o número para abrir
  conversa, mas a leitura do sinal ficou dentro da prospecção: ela conhecia o
  nome da coluna do identificador da sessão e falava com o transporte por conta
  própria. O gate que protege a doutrina de canais (`lint:channels`) reprovou — a
  regra é que **nenhuma feature nomeia um provider**, e por isso o `ci` da `main`
  ficou vermelho.

  A leitura mudou de casa: agora é o canal que responde
  (`lib/channels/restricao-de-alcance.ts`), pela mesma porta que o resto do
  produto usa, e a restrição viaja junto do estado de saúde — na mesma resposta
  que já diz se o canal está de pé, sem uma segunda ida à rede. A prospecção ficou
  só com a política: quem a restrição atinge e o que o operador lê.

  O comportamento que o operador vê não mudou: a campanha continua pulando com
  `restricao_do_whatsapp` até o prazo e o "Enviar agora" continua recusando com
  `409 whatsapp_restrito`. O que muda é que o próximo canal que tiver restrição de
  alcance não vai precisar de código novo na campanha.

## [1.35.5] — 2026-10-30

### Corrigido

- **A campanha para sozinha quando o WhatsApp restringe o número para abrir conversa** Em 30/10/2026 a campanha mandou duas mensagens, o WhatsApp gravou
  `RESTRICT_ALL_COMPANIONS` com prazo de seis horas e, **três segundos depois**,
  removeu o aparelho vinculado (`401 conflict/device_removed`). A restrição vinha
  no payload da sessão desde o primeiro instante (`me.reachoutTimelock`) e o
  produto não a lia: `grep -r reachoutTimelock` não achava nada. O resultado era o
  pior ciclo possível — o número reconectava, o tick voltava a mandar, e mandar
  durante a restrição é exatamente o que faz o WhatsApp derrubar de novo. O
  operador via "a conexão caiu", sem causa e sem prazo.

  Agora o motor lê o timelock antes de cada disparo e se cala enquanto ele vale,
  com o prazo no fuso da organização na mensagem da campanha — e volta sozinho
  quando expira, sem recriar, reagendar ou reconectar nada. O "Enviar agora" da
  tela de Empresas recusa com `409 whatsapp_restrito` e a mesma frase, em vez de
  falhar em silêncio.

  A restrição é de **abrir conversa** (`reachout`), não de mensagem: só o disparo
  frio (`publico: "prospects"`) é atingido. Recuperação de quem já conversa com a
  empresa (`publico: "contatos"`) continua enviando — parar as duas tiraria do
  operador uma operação que o WhatsApp não restringiu.

  Se o transporte não responder, a campanha segue: o envio em si já falha quando
  o número está fora, e transformar oscilação de rede em campanha parada
  congelaria a operação inteira.

## [1.35.4] — 2026-10-29

### Corrigido

- **Abrir a campanha e ler a base grande deixam de estourar a URL** Com a campanha de 500 empresas finalmente criada, a tela de controle abria em
  "Não foi possível abrir a campanha": a rota `/campanhas/[id]/controle` ainda
  mandava 400 UUIDs numa consulta só (`LOTE = 400`) e o PostgREST respondia
  `414 URI too long`. O mesmo defeito que a 1.35.3 corrigiu na criação continuava
  vivo nas leituras da audiência.

  Agora todas as leituras de lista de ids do caminho da campanha usam a fatia
  canônica de 100 (`lib/db/por-fatias.ts`): controle, painel, disparo, agendador,
  funil em lote, aba Empresas (busca e categorias) e mercado. Uma campanha de 500
  empresas abre, mostra a fila e o agendador consegue escolher quem recebe.

  Um gate novo (`tests/unit/audiencia-em-fatias.test.ts`) reprova o retorno do
  lote local de 400 nos arquivos da audiência.

## [1.35.3] — 2026-10-29

### Corrigido

- **Campanha com muitas empresas deixa de falhar ao validar a reserva** Criar uma campanha com centenas de empresas morria em "Erro ao validar as
  empresas da campanha" (500) mesmo com o banco são. A checagem de reserva
  mandava 400 UUIDs numa única consulta ao PostgREST — ~15 KB de URL — e o
  gateway respondia `414 URI too long`; a rota transformava isso no 500 genérico.

  A consulta agora usa a mesma fatia de 100 de `lib/db/por-fatias.ts` (~3,8 KB),
  nas duas leituras da reserva (empresas e contatos). Campanha de 500 empresas
  volta a ser validada.

## [1.35.2] — 2026-10-29

### Alterado

- **O Radar vira seis telas, uma por pergunta** O Radar era uma página só, com sete blocos empilhados e cinco botões que
  rolavam até eles. Para chegar em "quem está esfriando" era preciso atravessar
  KPIs, gráficos, categorias, saúde da carteira, oportunidades, recompra,
  recuperação e demandas — e nenhum botão dizia onde a pessoa estava, porque não
  havia onde estar: tudo era a mesma página.

  Agora cada pergunta tem endereço próprio, como já acontece na ficha da carga da
  Expedição:

  - **Visão geral** — como está a carteira e o que fazer hoje;
  - **Categorias** — quem contatar, separado por motivo, com a próxima ação;
  - **Oportunidades** — quem já comprou e está no ponto de comprar de novo;
  - **Risco de demandas** — demandas abertas que esfriaram sem resposta;
  - **Recuperação** — quem comprava e parou, por prioridade;
  - **Prospecção** — quem podemos vender hoje, antes do primeiro pedido.

  O recorte (busca, vendedor, cidade, período, nível) acompanha a navegação: quem
  filtra uma cidade e troca de tela continua na cidade, e o endereço guarda o
  recorte para o F5 e para mandar a alguém. Os números da visão geral levam para
  a lista já recortada — clicar em "Em risco" abre as oportunidades naquela
  situação, em vez de só rolar a tela.

  Os links antigos continuam funcionando: `/app/recuperacao` e os endereços com
  `#radar-recuperacao`, `#radar-demandas` e `#radar-prospeccao` caem nas telas
  novas. Quem já instalou não precisa fazer nada.

### Corrigido

- **A lista do Inbox segue a ordem do WhatsApp** A lista do Inbox não parecia ordenada por tempo, e a conversa não se comportava
  como no WhatsApp. Eram três defeitos independentes, e o primeiro escondia os
  outros dois.

  A régua da lista não era a régua da linha: a aba Fila ordenava por entrada e a
  linha mostrava a hora da última mensagem, então a resposta do atendente adiantava
  a hora exibida sem mudar a posição — um item com 14:32 aparecia acima de outro
  com 14:35. Agora todas as abas ordenam pela última mensagem, com desempate
  estável, e o tempo de espera continua na linha como rótulo, sem fingir que
  define prioridade.

  O carimbo da conversa andava para trás: uma mensagem antiga que chegava depois
  (fila do WhatsApp após reconexão, nova tentativa do webhook, importação de
  histórico) levava a conversa para o passado e trocava a prévia por um texto
  velho. O banco passa a só avançar as datas e a prévia só é substituída pela
  mensagem mais nova, e a entrada de mensagens usa o horário do provedor.

  A conversa abria no topo e não acompanhava o que chegava. Agora abre no fim,
  acompanha mensagem nova quando você já está no fim, preserva a posição ao
  carregar as antigas e oferece "ir para o fim" com contador quando você rolou
  para cima. Mensagem repetida não vira bolha duplicada, e trocar de conversa não
  herda a rolagem da anterior.

  Nada a fazer na instalação: a atualização aplica a mudança de banco sozinha.

## [1.35.1] — 2026-10-27

### Corrigido

- **Instalador volta a reconhecer as imagens publicadas e a pinar a versão** O `install.sh` consulta o GHCR para saber se as imagens da versão já estão
  publicadas e, só então, grava no `.env` a referência fixa — em vez de deixar o
  serviço num canal móvel. Essa consulta ainda perguntava pelo dono **anterior**
  ao rename das imagens, então respondia "não existe" para tudo, mesmo com as seis
  imagens publicadas.

  O efeito era silencioso e no caminho de quem instala: a instalação caía em
  `latest` (canal móvel) e nenhum serviço ficava preso à versão, contrariando a
  regra de que app, worker, scheduler, sidecar fiscal, Mercos e OCR andam juntos.
  Não havia erro — só um aviso dizendo que as imagens "ainda não estavam
  publicadas".

  O dono agora sai de `IMG_NS`, a mesma fonte única que monta as referências que o
  compose usa, e o runbook de packaging deixou de ensinar o dono antigo nas
  verificações manuais.

## [1.35.0] — 2026-10-26

### Adicionado

- **Campanha de recuperação para clientes que pararam de comprar** A Prospecção só sabia garimpar empresas novas. Quem já era cliente e parou de
  comprar ficava no Radar, esperando alguém abrir a lista e mandar mensagem à mão
  — uma conversa por vez, sem agenda e sem controle.

  Agora o assistente de campanha pergunta o que a campanha faz. A opção
  **Recuperar clientes inativos** monta o público por histórico de compra: quem
  comprou e não compra há pelo menos X dias (o operador escolhe o X). Antes de
  criar, a tela mostra a lista de verdade — quantos clientes, quantos têm
  WhatsApp, quanto já compraram e quem ficou de fora por estar em outra campanha.

  A campanha roda no mesmo motor da prospecção, com as mesmas garantias:

  - três mensagens em rotação (até cinco variações), com as mesmas janelas,
    período, limite diário e intervalo anti-ban;
  - texto livre pelo número conectado por QR ou modelo oficial aprovado — que é
    o único caminho para entregar fora da janela de 24h, onde o cliente inativo
    quase sempre está;
  - a lista é reservada na criação e nasce **ativa e agendada**: o assistente é a
    agenda inteira, e o controle da campanha mostra o que saiu e o que falta.

  Quem pediu para sair não entra. Contato bloqueado (STOP), que recusou marketing,
  anonimizado ou mesclado é descartado antes da prévia e de novo no envio — a
  mesma regra que a Venda Automática já aplicava.

  O Radar e a prévia da campanha passam a ler a mesma consulta: um filtro novo
  vale para os dois no mesmo dia, em vez de um deles continuar mandando para quem
  pediu para sair.

  Quem já instalou não precisa fazer nada.

## [1.34.0] — 2026-10-26

### Adicionado

- **A campanha ganhou tela de controle — quem já recebeu, quem falta e quem ainda pode entrar** Depois de criar uma campanha de prospecção, não havia onde acompanhar o envio:
  o público aparecia num card que sumia ao fechar a tela, e a lista mostrava o
  funil (encontradas, contatadas) sem responder à pergunta do dia — quantas
  mensagens saíram e quantas faltam.

  Agora cada campanha tem uma tela própria, que sobrevive ao F5, com:

  - a fila de envio: enviadas, sem confirmação e pendentes, e a empresa de cada
    linha com o botão para abrir a conversa certa no Inbox;
  - as empresas da região que ainda podem entrar, sem reservar nada;
  - o agendamento a partir dali, mantendo a audiência completa da campanha
    mesmo quando só os pendentes vão receber;
  - a liberação manual das reservas que ficaram sem comprovante de envio — as
    que saíram nunca são tocadas.

  O card da lista passa a mostrar "enviadas · faltam" e o botão Controlar. Na
  criação, o assistente encurtou para três passos e a cidade é escolhida da lista
  real da base, com a contagem de empresas: a prévia mostra as empresas de
  verdade antes de criar a campanha, em vez de uma estimativa de mercado.

  A aba inicial da Prospecção passa a ser Campanhas — a busca vira a exceção.

  Quem já instalou não precisa fazer nada.

- **As três mensagens da campanha passaram a morar na categoria** Toda campanha nova começava com três caixas em branco. Quem dispara para
  oficina mecânica toda semana reescrevia o mesmo texto — e o texto bom de uma
  campanha antiga ficava preso nela, sem lugar para ver, corrigir ou reaproveitar.

  Agora a Prospecção tem **Mensagens por categoria**, dentro de Configuração:
  escolhe-se a categoria (oficina mecânica, restaurante, o que for) e escreve-se
  até três variações. O assistente de campanha nasce preenchido com o padrão da
  primeira categoria escolhida, e permite trocar para o padrão de outra categoria
  selecionada — ou voltar a escrever do zero.

  São dois textos diferentes de propósito: o **padrão** pertence à categoria e
  muda o que toda campanha nova daquela categoria vai dizer; a **campanha** guarda
  a própria cópia. Editar uma campanha não altera o padrão, e mudar o padrão não
  reescreve o que já saiu. A tela diz isso em vez de deixar o operador descobrir.

  Quem pode o quê: qualquer membro lê o texto; gerente ou superior salva — o
  padrão decide o que a próxima campanha vai dizer. Salvar e remover ficam no log
  de auditoria.

  Quem já instalou precisa atualizar: a tabela nova
  (`prospecting_message_presets`) entra pelo `update.sh`, e categorias sem padrão
  continuam pedindo o texto à mão, como antes.

- **O pedido entra por foto, PDF, áudio ou texto** O botão **Adicionar com IA**, na seção de produtos do novo pedido, lê o que o
  cliente escreveu e propõe os itens já casados com o catálogo. A conferência é
  obrigatória: quantidade editável, até três candidatos por item e busca manual
  no catálogo; nada entra no pedido antes do clique em **Adicionar ao pedido**. O
  casamento usa a busca relaxada do catálogo, então "5 L" não vira "2 L" e um
  empate fica para a pessoa escolher. Formatos: JPG/PNG/WebP, PDF, áudio (requer
  `OPENAI_API_KEY`) e CSV/TXT, além de texto colado; XLSX/DOCX são recusados com
  a instrução de converter para CSV/PDF.

- **A foto do pedido é lida na própria VPS, sem gastar crédito de IA** O botão **Adicionar com IA** passou a tentar primeiro um leitor de imagem que
  roda junto com o CRM — em português, em CPU, sem GPU e sem serviço externo.
  Quando a leitura sai confiável (ao menos um item reconhecido, a maioria casada
  com o catálogo e confiança alta), a proposta aparece sem nenhuma chamada de
  modelo; quando o manuscrito é difícil, a IA assume como antes. O catálogo
  **não** é embutido no leitor: o casamento continua sendo a mesma busca relaxada
  do agente, então produto novo passa a valer na leitura seguinte, sem retreino.
  Quem já instalou não precisa fazer nada — o `update.sh` traz a imagem nova.
  Para desligar o leitor, deixe `OCR_SERVICE_URL=` vazio no `.env`: a foto volta a
  usar só a IA.

### Alterado

- **A Expedição virou fila de cargas, e a ficha da carga ganhou subtelas** A tela de Expedição empilhava três trabalhos no mesmo lugar: a lista de cargas,
  a montagem de uma carga nova e a ficha inteira da carga aberta — com abas que
  não sobreviviam a um F5 e um menu lateral que competia com o mapa.

  Agora a lista é só a fila de cargas, com o essencial de cada uma. Montar carga
  ganhou endereço próprio (`/app/expedicao/nova`): são três passos — a
  transportadora, os pedidos e a conferência —, e o assistente sobrevive a
  recarregar a página no meio.

  A ficha da carga virou quatro subtelas com endereço: **Paradas**, **Rota**,
  **Fechamento** e **Motorista**. Dá para mandar o link da subtela para outra
  pessoa, e o F5 fica onde estava. Os links antigos (`?aba=rota`, `#fechamento`)
  continuam funcionando: redirecionam para a subtela certa, então favorito salvo
  e mensagem trocada no WhatsApp não quebram.

  O "Próximo passo" da carga deixou de ser um painel fixo na lateral e virou uma
  faixa curta no topo de Paradas — a mesma informação, sem tirar espaço do que se
  está conferindo.

  Nada muda no que já foi criado: cargas, paradas, romaneio e fechamento ficam
  como estão. Quem já instalou não precisa fazer nada — a atualização é de tela.

- **A Prospecção ficou com duas superfícies e a criação virou uma página** A tela tinha seis abas do mesmo peso — Encontrar empresas, Pesquisas,
  Empresas, Mercado, Campanhas e Configuração — e abria em "Buscar", um
  formulário de Google. Quem entrava todo dia para acompanhar disparo caía num
  lugar que não era o do trabalho.

  Agora a Prospecção tem **duas** superfícies: **Campanhas**, que é o padrão, e
  **Empresas**. As outras quatro continuam existindo, mas como ferramentas ao
  lado — menores, sem competir com o que se usa todo dia.

  A criação de campanha saiu do modal dentro da lista e ganhou endereço próprio
  (`/app/prospeccao/nova`): sobrevive ao F5 no meio do assistente, pode ser
  mandada por link, e não divide a tela com campanhas que continuam clicáveis
  atrás. O passo 2 do assistente passou a nascer preenchido com o padrão da
  categoria (ver “As três mensagens da campanha passaram a morar na categoria”).

  Nada muda no que já foi criado: campanhas antigas, envios e reservas ficam como
  estão. Quem já instalou não precisa fazer nada — a atualização é de tela.

### Corrigido

- **Campanha criada por engano agora pode ser excluída** A aba Campanhas não tinha como apagar uma campanha: só editar. Quem criava uma
  campanha errada — cidade, categoria ou recorte trocado — ficava com ela no funil
  para sempre, e não havia caminho na tela para desfazer.

  Agora cada campanha de descoberta tem o botão de excluir, com confirmação que
  diz o que vai junto: o histórico de envios daquela campanha é apagado e as
  empresas que receberam por ela voltam a ficar disponíveis para outras
  campanhas. As buscas feitas continuam salvas, mas deixam de pertencer à
  campanha excluída.

  Quem já instalou não precisa fazer nada.

- **O disparo abre com as mensagens que já estão na campanha** A tela de disparo abria com três caixas em branco (com o texto de exemplo)
  mesmo quando a campanha já tinha as mensagens salvas. Quem preparava o envio
  pela aba Campanhas tinha que digitar tudo de novo — ou pior, mandava sem o
  texto que havia escrito.

  Agora o painel abre com as variações da campanha já preenchidas, junto com o
  teto diário e as janelas de horário que ela tiver. Se você fechar e reabrir a
  mesma campanha, o que você digitou continua lá; a sincronização só acontece
  quando a campanha muda de verdade.

  Quem já instalou não precisa fazer nada.

- **A Fila do Inbox abre pela mensagem mais recente** A aba Fila ordenava por tempo de espera: quem aguardava há mais tempo aparecia
  primeiro. Na prática, a mensagem nova entrava embaixo das antigas — o contrário
  do que se espera de um inbox, e o motivo de conversa recém-chegada passar
  despercebida.

  Agora a Fila usa a mesma régua das outras abas: a mais recente no topo,
  continuando a contar pela última mensagem do cliente (e não pela criação da
  conversa, para que uma conversa antiga reaberta não pareça nova). O tempo de
  espera continua visível na linha, mas deixa de definir a posição.

  Quem já instalou não precisa fazer nada.

- **A leitura de pedido por IA volta a funcionar com o Gemini** O schema completo gerado pelo Zod era recusado pelo Google com 400 antes de o
  modelo ler a foto — a tela pedia "uma foto mais nítida" quando o problema era o
  formato da requisição. O schema agora é mínimo para o Google e fechado para
  OpenAI/Anthropic/OpenRouter, com a mesma validação local. A correção também
  limita a resposta a 8.192 tokens e traduz saldo, chave, modelo e provedor fora
  do ar em mensagens que dizem o que fazer.

## [1.33.1] — 2026-10-22

### Corrigido

- **Erros de tela sem sessão voltam a ser reportados** O relatório de erros do navegador passa por um caminho próprio do domínio
  (`/monitoring`) antes de sair para o Sentry. Esse caminho estava caindo na
  checagem de sessão do `proxy`, que respondia `307` para `/login` — então tudo
  que quebrava ANTES do login (fachada de entrada, cadastro) era descartado em
  silêncio.

  Agora o caminho do túnel é público, como manda a própria documentação do Sentry
  usada na configuração. Quem já instalou não precisa fazer nada: a mudança só
  afeta o envio de relatório de erro, e um teste amarra o caminho do túnel à
  allowlist para o defeito não voltar se a rota for renomeada.

## [1.33.0] — 2026-10-22

### Adicionado

- **Pedidos do Mercos entram sozinhos, todo dia às 17h** O histórico de pedidos deixa de depender de alguém abrir o ERP e baixar planilha.
  Um worker dedicado entra no Mercos com a sessão da empresa, percorre os pedidos a
  partir do maior número já importado e grava pedido, itens, **vendedor** e o
  **vínculo com o cliente** que já existe no CRM.

  Há dois jeitos de disparar, e os dois usam a mesma fila:

  - o botão **Importar pedidos Mercos** na tela de Pedidos;
  - o cron das 17h, que enfileira uma execução por organização que já tem histórico.

  A fila (`mercos_import_runs`) sobrevive a restart: o tick não abre navegador nem
  depende de o worker estar acordado no mesmo instante. Duas execuções simultâneas
  para a mesma organização não acontecem — a segunda encontra a primeira em curso.

  A sessão do Mercos fica num volume, então o login acontece uma vez. O primeiro
  login de um dispositivo novo pede um código por e-mail: o worker espera esse
  código até uma hora, em vez de falhar na hora.

  O telefone do cliente é normalizado para E.164 (`+55DDDNÚMERO`), porque o mesmo
  número chegava em três formatos e cada formato virava um contato diferente.

  **Nada é enviado ao cliente por causa da importação** — ela só escreve no CRM.

### Corrigido

- **A área do gráfico de vendas para no último dia realizado** A linha da área era desenhada até a borda direita do gráfico, enquanto os pontos
  e o fechamento paravam no último dia com dado realizado. O resultado eram dois
  defeitos visíveis no mesmo gráfico: a linha passava por cima do futuro e uma
  área triangular aparecia sob os dias que ainda não aconteceram.

  O passo horizontal passa a vir do mês inteiro (o eixo), não do tamanho da série
  truncada. Assim a área, os círculos e a linha terminam no mesmo dia — o último
  com venda realizada.

- **A campanha e a tela alcançam a categoria pelo rótulo em português** Metade da base não recebia campanha nenhuma. Medido em 21/10/2026: das 26.136
  empresas não bloqueadas da instalação, **12.856 (49%)** não eram alcançadas por
  campanha alguma. Não era a fila de `categoria_revisar` (1.708 linhas): era a
  empresa já resolvida carregar o rótulo em PORTUGUÊS, e a régua da campanha só
  comparar o INGLÊS.

  O caso mais claro é a ótica: o catálogo chama de "Ótica"; o Google traduz
  "Optician" para "Óptica". As duas grafias não casavam por substring, e as 234
  óticas da base não entravam em campanha nenhuma. O mesmo buraco em "Loja de
  autopeças" (285), "Agricultura e pecuária" (253), "Serviço de revisão e
  manutenção de veículos" (239) e "Serviços jurídicos" (201).

  Agora os DOIS lados do rótulo entram na régua: a campanha aceita o cru e o
  canônico, e o filtro de Empresas olha a coluna canônica também — antes a tela
  ficava vazia para o termo certo enquanto a campanha já alcançava a empresa. O
  veto de revisão continua de pé, e o café corrigido dentro do posto segue sem
  voltar na lista de posto.

  Medido depois: empresas alcançáveis por alguma campanha sobem de 11.572 para
  21.950; os órfãos caem de 12.856 para 2.478. O que sobra fica de fora de
  propósito — "Indústria", "Explorador florestal", "Loja de saúde e beleza",
  "Floricultura", "Órgão público" não têm categoria servida, e adivinhar mandaria
  mensagem para quem não é cliente.

## [1.32.4] — 2026-10-20

### Corrigido

- **A campanha acha a categoria pelo nome que o Google usa** Campanha de "Pizzaria" não encontrava "Restaurante de pizza", e a de
  "Agropecuária" não encontrava "Farm": a tela comparava o termo digitado com o
  rótulo do Google sem passar pela tradução. Agora os dois lados passam.

  A fila da campanha também mostrava empresa bloqueada (fora da região, pedido do
  dono) como "em aberto", embora o disparo já a recusasse — o número prometia o que
  o motor não entregava. Ela sai da fila.

  Na importação do Maps, a categoria canônica passa a ser gravada na entrada, e
  não só calculada na tela. Rótulo genérico ("Store", "Corporate office") sem sinal
  no nome continua em revisão: é melhor não mandar do que mandar para a empresa
  errada.

## [1.32.3] — 2026-10-20

### Corrigido

- **Empresa nova já nasce com a categoria efetiva resolvida** A ingestão gravava só o rótulo cru do Google. Uma cafeteria classificada como
  "Gas station" entrava na base com a categoria efetiva vazia, e o filtro/faceta
  de Empresas voltava a mostrá-la como posto até alguém rodar um backfill manual.

  Agora a inserção usa a categoria principal do provider (o termo da busca é a
  BUSCA, não o que o estabelecimento é) e grava `categoria_canonica`,
  `categoria_revisar` e `categoria_confianca` na mesma transação. Linha ambígua
  nasce em revisão e fora de campanha, igual à base já existente.

  A secundária que apenas repete o rótulo primário ("Gas station" em
  `categorias`) deixou de contar como evidência independente: era ela que anulava
  a revisão de nomes como "Branca".

## [1.32.2] — 2026-10-20

### Corrigido

- **NF-e exige e envia o endereço do destinatário** A SEFAZ recusava a NF-e com a rejeição 726 — "NF-e sem a informação de
  endereço do destinatário". O emissor montava `<dest>` só com nome, documento e
  `indIEDest`; o endereço existia na tela, mas não entrava no XML.

  O endereço passa a sair de um único lugar: o bloco que a tela agora chama de
  "Endereço do destinatário" (os mesmos campos que antes eram "Local de
  entrega"). É o único bloco do contrato que já carrega os campos do `TLocal`,
  inclusive o `cMun`/IBGE — o cadastro de contatos não guarda esse código. O
  mesmo endereço alimenta `<dest>/<enderDest>` e `<entrega>`; quando a entrega
  for diferente, o bloco continua sendo o endereço do destinatário.

  Sem o endereço, o sidecar recusa antes de abrir o certificado, e a rota recusa
  antes de criar a nota e o job. Antes, a nota nascia `em_emissao` e só descobria
  a falta na SEFAZ, deixando uma nota condenada para cancelar.

## [1.32.1] — 2026-10-20

### Corrigido

- **Campanha de recuperação recusa contato já reservado com 409, não com erro interno** A criação de campanha de recuperação não consultava a reserva da 0277 antes de
  gravar. Se o contato já estivesse na lista fechada de outra campanha, o trigger
  do banco recusava — mas a tela recebia um 500 genérico, sem saber quem reservou.

  Agora a rota faz a mesma checagem da campanha de prospecção e responde 409 com a
  lista de conflitos e o nome da campanha que já tem o contato. O erro do trigger
  também é traduzido para 409, para o caso de duas abas correrem juntas.

## [1.32.0] — 2026-10-20

### Adicionado

- **Prospecção separa a categoria real do rótulo cru e trava a empresa em uma única campanha** A aba Empresas passa a resolver a **categoria efetiva** da empresa pelo nome,
  pela categoria primária/secundária e pelo site, em vez de comparar o rótulo
  cru que o Google gravou. Um café dentro de um posto deixa de aparecer como
  posto; uma linha ambígua é marcada como "categoria a revisar" e fica fora de
  qualquer campanha até alguém confirmar a classificação na tela.

  A campanha ganhou uma trava de exclusividade: uma empresa ou contato que já
  está na lista fechada de uma campanha, ou que já recebeu um envio por outra,
  não pode ser selecionado de novo. A API responde 409 dizendo qual empresa já
  está reservada e em qual campanha, e o público da base deixa de oferecê-la como
  "em aberto". O disparo imediato e o tick do agendamento usam a mesma categoria
  efetiva e o mesmo ledger de envios, então a regra vale nas duas portas.

  O banco ganhou a migration 0277 com o trigger de sobreposição das listas e o
  índice único global do ledger, aplicada também no baseline do self-host.

## [1.31.6] — 2026-10-20

### Corrigido

- **PDF do pedido para de sobrepor descrição e valores, e pagina por altura real** A descrição do produto era desenhada numa linha só e passava por cima das
  colunas de Qtde., Unidade e Preço em qualquer nome acima de ~30 caracteres —
  um pedido em cada três no histórico importado. Agora o texto é medido antes de
  ser desenhado, quebra dentro da coluna e empurra as linhas seguintes, com a
  régua da linha descendo junto.

  A paginação deixou de contar 30 itens fixos e passou a somar a altura real de
  cada linha quebrada: um pedido com descrições longas não empurra mais a cauda
  (totais, condição e vendedor) para fora da folha. O rodapé ganhou a paginação
  "Pedido Nº X · página N de M" quando o pedido ocupa mais de uma folha.

  O código do produto, que nas notas importadas carrega descrições compradas
  ("RODO DE ALUMINIO 1MT C/ CABO 1,50MT REF025"), é truncado com reticências em
  vez de virar quatro linhas e abrir um clarão nas colunas de valor. Os rótulos
  Qtde./Preço Líquido/Subtotal passaram a alinhar à direita com os valores, o
  cabeçalho da grade ganhou um cinza claro e o total saiu em negrito.

  O documento do cliente também deixou de sair rotulado errado: cadastro sem
  `tipo_pessoa` com CPF de 11 dígitos imprime "CPF", não "CNPJ" (pedido 18458).

- **Categoria da prospecção conta a cidade filtrada, não a base inteira** O seletor de categoria da aba Empresas mostrava a contagem da organização
  inteira, ignorando o recorte da tela. Com a cidade "Videira" selecionada, ele
  anunciava "Oficina mecânica (115)" — o número do banco todo, não o da cidade.

  Agora a contagem responde ao mesmo recorte da lista: cidade, estado, status,
  busca, origem, telefone, site, WhatsApp, nota, data de descoberta e "minha
  fila". A categoria já marcada não entra no próprio recorte, senão o seletor
  mostraria só ela e não haveria como somar uma segunda.

  A lista do seletor também é recarregada quando um filtro muda, com a mesma
  espera curta do texto. Categoria marcada que fica com zero no recorte continua
  visível, com o rótulo em português — escondê-la faria o gatilho voltar a "Todas
  as categorias" com o filtro ligado.

## [1.31.5] — 2026-10-20

### Alterado

- **Campanha de prospecção pergunta as mensagens e o horário de funcionamento** O assistente de campanha tinha um único campo de mensagem — e o texto nem
  entrava no POST: quem escrevia a abordagem ali perdia o texto ao aprovar.
  Também não havia data nem horário, então a campanha saía sem saber quando
  podia falar.

  Agora o passo Mensagem abre com três caixas (até cinco, pelo "+ Variação"), e
  as preenchidas são gravadas na campanha. O mesmo passo ganhou "Quando enviar":
  data de início e fim, dias da semana, horário de funcionamento (as janelas de
  envio, com "+ Janela") e o teto por dia.

  O ritmo fica escrito na tela: uma mensagem por minuto (60s) por número — o
  teto anti-ban —, e a campanha grava o intervalo de 60s de forma explícita.

  O painel Disparo passa a abrir com as mensagens e a agenda da campanha já
  preenchidas; antes ele mostrava três caixas vazias e os horários padrão dele,
  ignorando o que o dono tinha escolhido.

### Corrigido

- **Notas importa o histórico por XML, e a busca por NSU deixa de prometer o que a SEFAZ não entrega** O botão "Importar histórico do SEFAZ" ficava em NSU 0/0 para sempre. A causa
  não era defeito de chamada: a distribuição de DF-e por NSU é do DESTINATÁRIO,
  e a SEFAZ não devolve ao emitente as notas que ele mesmo emitiu (NT 2014.002).
  Ela só distribui as notas recebidas, que é o que a aba Entradas já faz.

  A aba Notas agora importa por XML: aceita os .xml ou o .zip exportados do
  sistema antigo (Mercos, Odivix e afins), mostra quantas entraram, quantas já
  existiam e o motivo de cada recusa — sem fechar o diálogo. O envio não fala
  com a SEFAZ, então funciona sem sidecar e em homologação; a única régua é o
  CNPJ do emitente, para não importar nota de terceiro.

  Em homologação, a sincronização de entradas passa a dizer que a SEFAZ não
  distribui notas reais naquele ambiente, em vez de responder "0 nova(s)" e
  mandar esperar uma hora.

## [1.31.4] — 2026-10-20

### Alterado

- **Os cartões de Indicadores dizem o que são antes de carregar** Quem abria **Indicadores** numa VPS via três retângulos cinza sem nome no meio
  da página — o resumo inteligente, o funil e a atividade ficavam como buracos,
  e não dava para saber o que ia aparecer ali. O carregamento agora desenha o
  **cartão de verdade**, com o título no mesmo lugar e no mesmo tamanho do
  conteúdo final: só as linhas de baixo trocam quando os dados chegam, então a
  página também deixa de pular.

  O componente que faz isso (`NexusCardSkeleton`) passa a existir no catálogo de
  esqueletos, para as próximas telas não repetirem o retângulo anônimo.

## [1.31.3] — 2026-10-20

### Alterado

- **A Agenda abre no calendário, e a busca de prospects mostra o botão o tempo todo** A Agenda abria com um cartão sobre credenciais do Google **antes** do título da
  página — e, numa instalação sem as chaves, ele ocupava cinco linhas com nomes de
  variáveis de ambiente no topo da primeira tela que todo self-hoster vê. O aviso
  desceu para baixo do título, virou duas linhas e o bloco técnico (nomes das
  chaves e endereço de retorno) ficou atrás de **Ver o que falta**, para quem
  instala. Quem só atende continua lendo a mesma explicação de antes.

  Abaixo dele havia dois vazios empilhados: a faixa "Nada marcado daqui para a
  frente" e o aviso "Sua agenda está livre esta semana". A faixa some quando não
  há **nenhum** agendamento — ela repetia zero em quatro abas e empurrava o
  calendário para baixo da dobra. O calendário agora começa ~150px mais alto.

  Na Prospecção, o botão **Encontrar empresas** ficava no fim de dez grupos de
  categorias: mais de mil pixels entre escolher a cidade e poder buscar. Ele virou
  um rodapé fixo do cartão, com o número de categorias marcadas ao lado, e fica à
  esquerda porque o canto inferior direito é do avatar do assistente — que cobria
  justamente a última palavra do botão.

## [1.31.2] — 2026-10-20

### Alterado

- **A tela de Pedidos ficou mais compacta e a de novo pedido mais curta** A lista de pedidos gastava **170px por pedido**: um cartão com quatro linhas de
  texto, o valor no fim e metade da direita vazia. Numa tela de 1000px cabiam
  quatro pedidos. Agora cabe o dobro, e o que se procura primeiro — número,
  cliente, valor e dia — fica na mesma linha. O dia continua agrupando a lista,
  agora com o total do dia ao lado da contagem.

  O cabeçalho tinha três botões do mesmo peso (Imprimir o dia, Criar pedido,
  Imprimir pedidos) e um aviso solto à direita. Virou um botão **Imprimir** com os
  dois modos dentro, e **Criar pedido** como a única ação primária.

  No celular, os quatro filtros viraram busca + status, com o resto atrás de
  **Filtros avançados**: o primeiro pedido aparecia abaixo da dobra, agora aparece
  na primeira tela.

  No novo pedido, "Enviar por e-mail" e "Enviar por WhatsApp" viraram um menu
  **Enviar** (são a mesma decisão: gravar e abrir o canal) — a barra passou de
  cinco botões para quatro e o "Gerar pedido" voltou a ser o único roxo da dobra.
  A seção Produtos ganhou a mesma moldura das outras três, e o título da página
  deixou de espremer o subtítulo quando as ações são largas.

## [1.31.1] — 2026-10-19

### Corrigido

- **A campanha de recuperação abre com as três caixas de mensagem** A **campanha de recuperação** (Radar → Recuperação) é a que fala com quem
  comprou e parou. Ela manda uma mensagem por minuto, dentro das janelas, e
  alterna os textos para o mesmo conteúdo não sair idêntico para centenas de
  pessoas seguidas — que é o que mais chama atenção de bloqueio por spam.

  Só que a tela abria com **uma** caixa. As outras duas existiam atrás do botão
  "+ Variação", e quem não clicasse criava a campanha com um texto só: o mesmo
  para todo mundo, exatamente o que a rotação evita. O disparo de prospecção já
  abria com três; agora as duas telas abrem igual.

  As três caixas giram em ordem e voltam ao começo quando acabam — a 1ª no
  primeiro envio, a 2ª no segundo, a 3ª no terceiro, a 1ª de novo no quarto.
  Cada cliente recebe uma. Campo vazio não entra na rotação.

- **O filtro de cidade da Expedição acha os pedidos importados** Na tela **Expedição**, filtrar por **Canoinhas** devolvia zero pedidos — mesmo
  com 32 pedidos de Canoinhas na fila de embarque.

  A cidade não é um campo do pedido: ela mora no cadastro do cliente. E 107 dos
  109 pedidos aprovados ou faturados desta instalação vieram do emissor sem o
  vínculo com o cadastro (`contact_id` vazio), embora trouxessem o CNPJ. Sem
  vínculo não havia cidade para comparar, e o filtro — que estava correto —
  concluía, corretamente, que nenhum pedido era de lá.

  Agora o pedido sem vínculo é ligado ao cadastro **pelo CNPJ**, na hora de
  mostrar a tela. O documento do pedido vem com máscara
  (`81.521.056/0001-93`) e o cadastro guarda só os dígitos
  (`81521056000193`) — é essa diferença, invisível na tela, que fazia o encontro
  falhar. Dos 109 pedidos, 101 passam a ter cidade.

  O mesmo defeito existia na **busca por texto**, que promete "Buscar por número,
  cliente, cidade ou CNPJ" mas só olhava o endereço de entrega: digitar
  "canoinhas" ali também não achava nada. A busca passou a olhar a cidade do
  cadastro, e cada linha da lista mostra a cidade ao lado do valor, para dar para
  conferir de relance por que aquele pedido apareceu.

  Nada é gravado: o vínculo é só de leitura, e o pedido continua como está no
  banco.

## [1.31.0] — 2026-10-19

### Adicionado

- **Campanha de recuperação para quem comprava e parou** O radar já mostrava quem comprava e parou — e a única saída era abrir conversa
  por conversa, no WhatsApp de quem estivesse com o celular na mão. Agora a lista
  vira **campanha**: no Radar, na seção de recuperação, o botão "Criar campanha de
  recuperação" monta o agendamento com todo mundo que está na lista.

  A agenda é a mesma da prospecção, porque o motor é o mesmo: **uma mensagem por minuto**,
  dentro das janelas que você escolher (por exemplo 7h–12h e 13h–19h), no período que
  você definir (19/10 a 23/10), com até **5 variações** de mensagem girando em ordem e
  um **máximo por dia**. Terminou a lista, a campanha para sozinha; venceu o período,
  ela pausa.

  Duas travas que valem a pena saber:

  - **O limite diário da empresa é o teto.** A campanha respeita o menor valor
    entre o máximo que você digitou e o limite do número de WhatsApp (o
    aquecimento do número) — a mesma régua que o agente de IA obedece. Campanha
    não acelera por cima do número.
  - **Só entra quem tem telefone no cadastro.** Cliente sem telefone é uma linha
    que não sairia em silêncio; a tela diz quantos ficaram de fora.

  A campanha aparece na aba **Campanhas** da prospecção, marcada como
  "Recuperação", e pode ser pausada ou retomada como qualquer outra. Ela fala com
  CLIENTES (quem já comprou), não com a base de prospecção — o garimpo de empresas
  novas continua sendo o outro caminho.

- **O catálogo tem a ficha e a tabela de produtos do Mercos** A lista de produtos era uma pilha de cartões: foto, nome, preço e três botões. Não
  dava para comparar nada de relance — nem ver quais itens têm IPI, em que unidade
  são vendidos ou qual a comissão de cada um — e a ficha do produto parava no preço,
  no NCM e no estoque.

  A tela agora é a **tabela do Mercos**: uma linha por produto, com as colunas
  **Fotos · Código · Nome · IPI · Unidade · Comissão · Preço de Tabela**, o olho que
  ativa e inativa o item e o **"+"** que coloca o produto numa tabela de preço. O
  rodapé diz "Resultados 1 - 50 de 1.141" — o total é o do catálogo inteiro, não o
  da página. Acima, os dois filtros que faltavam: **categoria** e **situação**
  (todos, só ativos, só inativos), ambos do lado do servidor, para o filtro não
  responder sobre a fatia de 50.

  A **ficha do produto** passou a ter as quatro abas de lá:

  - **Tabelas de preço** — moeda, preço de tabela, custo, marca e o preço promocional
    com validade;
  - **Informações gerais** — NCM (com a sugestão automática de sempre), **IPI**,
    **comissão** e **observações**;
  - **Variações** — cores e tamanhos;
  - **Peso e dimensões** — peso bruto, largura, altura e comprimento da unidade **e**
    da caixa master.

  No cabeçalho, sempre visível como no Mercos: nome, código, unidade de medida,
  **venda em múltiplos de** e categoria (agora uma lista das categorias da loja, não
  texto solto). Os botões são os de lá: *Salvar*, *Salvar e cadastrar outro* e
  *Cancelar* no cadastro; *Salvar* e *Excluir produto* na edição.

  Duas coisas que esta versão deliberadamente **não** faz, para não prometer o que
  não entrega: **variações não geram um código por combinação** (o Mercos cria um
  SKU filho para cada cor/tamanho; aqui as cores e tamanhos ficam gravados no
  produto, que continua sendo um só) e a **comissão** é guardada e mostrada, mas não
  entra em nenhum cálculo de folha — quem a consome hoje é a baixa de comissão.

  A tabela rola na horizontal no celular, com as mesmas colunas: no telefone a
  primeira dobra mostra foto, código, nome e preço, e o resto chega deslizando.

- **O orçamento vai por link e o cliente aprova pelo celular** Orçamento no sistema era um pedido parado esperando alguém dizer "pode fazer". O
  cliente recebia o PDF, respondia no WhatsApp, e quem digitava a aprovação era
  você. Agora o pedido em rascunho ou em análise ganha um **link de aprovação**:
  o cliente abre no celular, vê a lista de itens, os valores, o frete, o total e a
  condição de pagamento, e aprova com um toque.

  No detalhe do pedido, o botão "Orçamento com aprovação" gera o link e tenta
  mandar no WhatsApp do cliente. **O link funciona sem WhatsApp conectado**: se a
  conexão estiver fora do ar, ou se o cliente não tiver telefone no cadastro, ele
  fica na tela para você copiar e colar na conversa que já está aberta — e o aviso
  diz qual dos dois aconteceu, em vez de dizer que enviou. Há ainda "Abrir conversa
  do cliente", que abre o WhatsApp com o link pronto.

  Aprovado pelo cliente, o pedido entra na fila: sai de rascunho/em análise e vira
  **aprovado**, de onde segue para faturamento e expedição.

  Uma trava que veio junto: quando o desconto passou do teto do vendedor, quem
  aprova é o gerente. Nesse caso a aprovação do cliente é **registrada** e a
  página diz que o time confirma os detalhes — o link não é um atalho para furar a
  alçada de desconto. Cada aprovação tem rastro na auditoria, separando "o cliente
  aprovou e o pedido entrou na fila" de "o cliente aprovou e falta o gerente".

  O link vale **30 dias** e é assinado: sem a assinatura da instalação, ninguém
  adivinha o endereço do orçamento de outra empresa.

- **A campanha escolhe os dias da semana, não só o horário** Agendar prospecção era escolher o horário e o período. Faltava o dia: "de segunda
  a sexta, das 8 às 17" não tinha como ser dito, e um período de 19/10 a 23/10 com a
  janela das 7 às 19 mandaria também no sábado e no domingo se a data os alcançasse.

  Agora o formulário de agendamento tem os **sete dias da semana**, com atalhos para
  "Seg a Sex" e "Todos". O padrão é segunda a sexta — disparo frio em massa no fim de
  semana é a exceção, e quem quer sábado marca o sábado. Vale para a prospecção e
  para a **campanha de recuperação** do radar, que usa o mesmo motor.

  Fora dos dias escolhidos a campanha simplesmente espera, e o motivo aparece
  separado: "não é um dos dias escolhidos" não é a mesma coisa que "hoje passou do
  horário" — quem lesse o segundo num sábado desligado iria procurar o defeito no
  horário. As campanhas agendadas antes desta versão continuam mandando todos os
  dias, como mandavam.

  A tela de Campanhas passou a mostrar a agenda de cada campanha (dias, janelas e
  período), para não ser preciso abrir o formulário para saber quando ela fala.

### Alterado

- **Criar e ler um pedido ficou igual ao Mercos, campo a campo** A tela de pedido era um formulário em cinco passos que escondia o pedido: você
  escolhia o cliente, avançava, escolhia produtos, avançava de novo, e só no fim
  via o todo. Quem vende no balcão não trabalha assim — confere cliente, produto e
  condição na mesma olhada, e volta para o campo que ficou errado sem perder o
  lugar.

  Agora é **uma página só**, com as quatro seções numeradas do Mercos:

  1. **CLIENTE** — busca por nome, telefone ou e-mail, com "Cadastrar novo
     cliente" e "Listar todos os clientes" ao lado;
  2. **REPRESENTADA** — a empresa que emite, com razão social, CNPJ e telefone;
  3. **PRODUTOS** — busca, tabela de preço e a lista de itens com a faixa de
     totais (itens, quantidade, valor);
  4. **DETALHES DO PEDIDO** — número, data da emissão, vendedor, condição de
     pagamento, valor do frete, transportadora, rastreamento, contato no cliente,
     endereço de entrega e informações adicionais.

  No topo, o cartão com o número e a situação do pedido. Na barra de ações, os
  mesmos botões de lá: **Gerar pedido**, **Visualizar** (uma prévia que não grava
  nada), **Enviar por e-mail** e **Enviar por WhatsApp**. O envio grava o pedido
  antes de abrir o canal — um pedido que não existe não tem o que enviar — e
  depois leva você para a ficha dele.

  A **ficha do pedido** seguiu a mesma ordem: cliente com "Trocar cliente",
  representada completa, produtos com a tabela do Mercos (Preço Tab., Desc.
  Acrés., Preço Líq., Subtotal) e os detalhes completos. "Imprimir",
  "Duplicar" e "Excluir" saíram da fila de botões e foram para **Mais opções**,
  para as ações do dia a dia ficarem na frente.

  Dois campos que o Mercos mostra e nós não tínhamos onde guardar entraram no
  banco: **rastreamento** e **contato no cliente**. O primeiro é o código que a
  transportadora devolve; o segundo, quem pediu do lado do comprador. São
  anotação, não cálculo — e são os dois que alguém procura quando o cliente liga
  perguntando onde está a carga.

  O que esta versão **não** copia, de propósito: os botões de inteligência
  artificial do Mercos ("Adicionar com IA", "Resumir perfil", "Analisar pedido"),
  "adicionar por planilha" e "Informar somente o valor total do pedido" — nenhum
  deles existe do nosso lado, e um botão que não faz nada é pior que a ausência
  dele. Os nomes de situação também continuam os nossos (Rascunho, Em análise,
  Aprovado, Faturado, Expedido, Entregue, Cancelado), porque cada um carrega uma
  regra de aprovação, estoque e financeiro atrás.

## [1.30.0] — 2026-10-19

### Adicionado

- **Dá para cadastrar o cliente sem sair do pedido novo** Quem começa um pedido e descobre que o cliente ainda não existe tinha de
  abandonar a tela, cadastrar em Contatos e voltar — e o rascunho do pedido se
  perdia no caminho.

  O passo **Cliente** do pedido novo agora tem o botão **Cadastrar novo cliente**,
  que abre a mesma ficha do Mercos (PF/PJ, CNPJ com busca na Receita, endereço) por
  cima do pedido. Ao salvar, o cliente entra na lista na hora e já fica
  **selecionado** — não é preciso procurar de novo o nome que acabou de ser
  digitado.

  A busca do seletor também passou a consultar a base inteira no servidor, e não
  só a primeira página que vinha com a tela.

- **O disparo em lote alterna três mensagens e espera 60 segundos entre uma e outra** Mandar a mesma mensagem para dezenas de números que nunca falaram com a gente é o
  padrão que o WhatsApp reconhece como spam — e o estrago não aparece como erro:
  aparece semanas depois, como número banido. A tela de disparo em lote agora pede
  até **três opções de texto** e as alterna: a primeira empresa recebe a mensagem 1,
  a segunda a 2, a terceira a 3, a quarta volta para a 1. Cada empresa continua
  recebendo **uma** mensagem — só não é mais a mesma string cinquenta vezes.

  O intervalo padrão passou de 1,2s para **60 segundos**, e a tela mostra isso em
  segundos, com o campo aberto para quem precisar de outro ritmo. A simulação diz
  quanto tempo o disparo vai levar e em que ordem as mensagens vão sair, para dar
  para conferir a rotação antes de qualquer coisa sair.

  Quem manda um texto único continua preenchendo um campo só: as opções 2 e 3 são
  opcionais, e a API aceita tanto a mensagem única de sempre quanto a lista de
  variações.

- **O disparo da prospecção vira agenda: período, horários e uma mensagem por minuto** Até agora a prospecção só sabia mandar "agora": você escolhia as empresas, clicava
  em enviar e ficava esperando a fila andar — uma requisição que segurava a tela por
  quase uma hora para mandar 50 mensagens.

  Agora a tela de disparo tem **Enviar agora** e **Agendar**. No agendamento você
  escolhe o período (por exemplo, de 19/10 a 23/10) e os horários de cada dia, com
  quantas faixas quiser (por exemplo, das 7 às 12 e das 13 às 19). A partir daí quem
  manda é o sistema, uma mensagem por vez, no ritmo escolhido — o padrão é uma por
  minuto.

  As mensagens continuam sendo até 5, e a rotação segue de onde parou: a primeira
  empresa recebe a mensagem 1, a segunda a 2, a terceira a 3, a quarta volta para a
  1 — nunca duas no mesmo segundo, e a mesma empresa nunca entra duas vezes na
  mesma campanha.

  A campanha **para sozinha**: quando a lista acaba, ela vira concluída; quando o
  período vence, ela vira pausada — em vez de ficar na tela parecendo ativa e nunca
  mais falar. Estender a data e agendar de novo é o que a retoma.

  O ritmo tem dois limites, e vale o menor: a cota que você escolhe para a campanha
  e o **teto do número** — o limite da conexão cruzado com o aquecimento da idade
  dele, a mesma régua que já rege as respostas do agente de IA. Número recém
  pareado começa em 20 mensagens por dia; quando o número já está aquecido, esse
  teto some. O que você digita na tela é um máximo, nunca um atalho para passar por
  cima do aquecimento — e em Conexões dá para declarar o número como já aquecido.
  Vale para as duas formas de disparar, a agendada e a imediata.

  A campanha guarda tudo: a lista escolhida, os horários, o período e o ritmo. Quem
  acompanha vê o que falta pelos envios da campanha.

- **O filtro de categoria da prospecção aceita várias categorias ao mesmo tempo** Quem vende para oficina, borracharia e autopeças tinha que olhar a lista três
  vezes — uma por categoria. Agora a aba Empresas da prospecção aceita mais de uma
  categoria marcada ao mesmo tempo, com busca pelo nome em português, e mostra as
  empresas das categorias escolhidas juntas.

  Cada categoria marcada vira uma etiqueta removível uma por uma, e o botão
  "Criar venda automática" leva todas as marcadas: a campanha nasce com o mesmo
  recorte que você viu na tela, em vez de só a primeira.

### Corrigido

- **A cota diária do disparo passa a contar o que já foi enviado** A tela de disparo limitava o dia lendo uma tabela que **nada escrevia**: o
  registro de envios. Na prática, a cota não diminuía — uma campanha que já tinha
  mandado as 50 mensagens do dia continuava autorizando mais 50 no disparo
  seguinte, e o limite existia só no papel.

  Agora cada mensagem enviada é registrada, e é desse registro que saem a cota do
  dia, o ritmo entre duas mensagens e o "a mesma empresa não recebe duas vezes".
  Como todo envio do sistema passa por ali, o agendamento de uma campanha e o
  envio do agente de IA contam juntos para o mesmo número — que é como o WhatsApp
  interpreta: um número.

- **Excluir a carga devolve os pedidos, e o romaneio filtra por cidade e data** Excluir uma carga gerada por engano tirava a carga da tela e deixava os pedidos
  presos. Criar a carga levava cada pedido para **expedido**, e a fila de
  "aguardando embarque" só lê **aprovado** e **faturado**: fora da carga e fora da
  fila, o pedido não aparecia em lugar nenhum — nem para ser reembarcado. A
  confirmação na tela já dizia que os pedidos voltavam; agora eles voltam de
  verdade, e a mensagem diz **quantos** voltaram.

  Tirar um pedido só da carga tinha o mesmo defeito, com a mesma promessa na tela.

  O romaneio ganhou os dois filtros que faltavam: **cidade** e **data** (entrega,
  ou criação quando o pedido não tem data marcada). A cidade é procurada no
  endereço de entrega e também na cidade do cadastro do cliente — o endereço é
  digitado por pedido e boa parte da base não tem nenhum. Quando o filtro de
  cidade está ligado, a tela diz quantos pedidos ficaram de fora por não terem
  cidade em nenhuma das duas fontes, em vez de escondê-los em silêncio.

- **A NF-e era recusada pela SEFAZ antes de ser lida — dois defeitos do emissor** A primeira emissão de verdade deste sistema foi feita contra a SEFAZ de
  homologação, com o certificado A1 da instalação, e ela nunca chegou a autorizar.
  Não era configuração: eram dois defeitos no lado emissor, e o primeiro deles
  derrubava qualquer nota, em qualquer instalação, com todos os campos certos.

  O XML era recusado por um campo de versão do próprio emissor
  (`verProc`), que tinha 27 caracteres onde o leiaute aceita no máximo 20. A SEFAZ
  rejeitava o documento inteiro antes de olhar qualquer regra fiscal. A mesma
  string carregava o nome do fornecedor — e ela viaja no XML autorizado, visível no
  portal da SEFAZ de quem comprou o sistema. Agora ela é neutra e cabe no leiaute.

  Passado esse, a SEFAZ recusou por falta do indicador de intermediador, exigido
  para a presença de compra que o sistema usa. A nota passa a declarar "operação
  sem intermediador", que é o caso da venda pelo canal da própria empresa.

  O emissor é um serviço em PHP e não tinha teste nenhum — foi por isso que os dois
  defeitos conviveram com uma suíte verde. Agora há um, e ele lê o código do
  emissor e cobra as duas invariantes.

  **A emissão ainda não funciona**, e é bom que esteja escrito: a terceira recusa da
  mesma sessão foi a falta do endereço do destinatário, que a nota exige e que o
  sistema ainda não tem por onde receber. Onde esse endereço passa a vir é decisão
  de produto, ainda em aberto — até ela ser tomada, nenhuma nota sai.

- **O pedido novo aparecia sem o cliente, a lista escondia o pedido e o "Buscar dados" limpava o formulário** Quatro defeitos da tela de pedidos, todos com a mesma assinatura: a tela dizia
  que tinha dado certo e o dado não estava lá.

  O **"Buscar dados" do CNPJ** lia a resposta da API como se ela fosse o contato,
  mas a API embrulha tudo em `{ data }`. Os campos chegavam `undefined` e eram
  copiados por cima do que a pessoa tinha digitado — o botão limpava o CNPJ e a
  razão, com toast de sucesso. Agora desembrulha.

  O **pedido recém-criado** não aparecia na lista: o `router.push` ia para
  `/app/pedidos` e o cache de navegação do Next servia a página anterior por até
  30 segundos. O redirecionamento agora invalida esse cache.

  O **cliente recém-cadastrado** não aparecia no seletor do pedido. A tela recebia
  só a primeira página de 500 contatos da organização (em ordem alfabética) — numa
  base de milhares, quase nenhum cliente novo está nela. A busca do seletor agora
  pergunta ao servidor e procura na base inteira.

  O **erro #418** (`text content does not match`) vinha da hidratação: o
  agrupamento por dia usava o fuso do runtime, então o servidor (UTC) e o
  navegador (UTC−3) discordavam para todo pedido criado entre 21h e meia-noite, e
  os filtros salvos eram lidos do `localStorage` antes da hidratação. O dia agora
  sai de um fuso único (`lib/tempo/dia.ts`) e os filtros entram depois de montar.

- **A suíte de testes não escreve mais no seu banco por acidente** Se você roda os testes deste projeto na sua máquina e o arquivo de configuração
  local aponta para a instalação que está na VPS, a suíte podia criar empresas,
  usuários e sessões de teste **dentro do seu sistema** — e terminar dizendo
  "verde". Aconteceu em 07/10/2026: entraram 13 empresas de teste, 11 usuários e
  1.483 registros.

  O aviso já existia e não bastou: era uma linha amarela que ninguém era obrigado a
  ler, e ela imprimia enquanto a escrita acontecia. Agora a execução **para**, com o
  motivo escrito, sempre que a única fonte do endereço do banco for esse arquivo
  local e ele apontar para fora da máquina.

  Rodar contra a sua instalação de propósito continua possível — mas passou a
  exigir dizer isso em voz alta (`TESTE_PERMITE_BANCO_REMOTO=1`). Autorizar virou um
  ato, em vez de um esquecimento.

  Nada muda na sua instalação: quem fica seguro é o ambiente de teste.

## [1.29.2] — 2026-10-18

### Corrigido

- **Dá para apagar uma organização que tem agente com lead atribuído** Se você tinha um agente de IA atendendo um lead e apagava a empresa inteira, o
  sistema recusava a exclusão com um erro de banco de dados, sem dizer o que
  aconteceria. A causa era o registro automático do evento "lead sem dono": ele
  tentava gravar o histórico depois que a empresa já tinha sido removida, e a
  gravação era barrada.

  Resolvido: o registro automático agora reconhece que a empresa já não existe mais
  e deixa passar, exatamente como a auditoria já fazia. Nada no seu dado muda — é
  só a exclusão de uma empresa inteira que deixa de travar no meio do caminho.

- **O aviso de pendência fiscal some da tela do Meu Dia** Se a sua configuração fiscal tivesse **uma única** pendência — o CNPJ preenchido
  e o código do município faltando, por exemplo, que é como toda instalação começa
  — o aviso do Meu Dia **não aparecia**. Não por Cosplay: a tela abria normal, sem
  aquele bloco, como se não houvesse nada a fazer.

  A causa era um erro de programação numa frase que monta o aviso: ela montava uma
  lista com dois campos e, quando só havia um, tentava ler o segundo. O erro era
  engolido de propósito — o alerta do dia é feito de várias partes independentes, e
  uma parte com problema não pode derrubar as outras — e o efeito foi o aviso sumir
  em silêncio. Quem olhasse o Meu Dia concluía que estava tudo em dia.

  Agora o aviso aparece com o nome do que falta, seja uma pendência só ou várias.

## [1.29.1] — 2026-10-18

### Corrigido

- **Campanha alcança a empresa pela categoria que a base gravou** A aba Campanhas filtrava a categoria comparando o texto da campanha com o texto
  gravado na base, letra por letra. Só que a base guarda o rótulo que a API do
  Google devolveu, **em inglês** ("Auto repair shop", "Gas station", "Tire repair
  shop"), e a campanha é montada em português ("Oficina mecânica", "Posto de
  combustível", "Borracharia"). O resultado era uma fila quase vazia sem aviso
  nenhum: medido em Videira/SC, a campanha "Oficinas - SC" alcançava **1** das
  1.268 empresas da cidade.

  Agora as duas pontas falam a mesma língua. O termo da campanha é convertido nos
  rótulos que ele descreve, pelo mesmo mapa de tradução que o filtro da aba
  Empresas já usava — e a tradução é feita uma vez por campanha, não uma vez por
  empresa da base. Categoria fora da campanha continua fora, e empresa sem
  categoria continua fora.

- **A fila da campanha para de depender da ordem em que o banco entrega as linhas** Medido na sua base (21.668 empresas) com a campanha de Videira: a tela mostrava
  62 empresas quando 123 serviam à campanha. A fila não estava certa por critério
  nenhum — a varredura lia as primeiras 10.000 linhas da base e parava, e como a
  consulta não tinha ordem definida, *quais* 10.000 eram essas dependia da ordem
  física da tabela.

  Agora a varredura:

  - lê a base inteira (teto de 50 páginas = 50.000 linhas), na ordem do `id`, que
    é estável;
  - empurra o estado para o banco quando a campanha é de uma UF só, o que corta a
    varredura pela metade sem mudar a regra;
  - e, quando duas empresas têm o mesmo nome na mesma cidade, vence a que tem
    telefone — antes vencia a que aparecesse primeiro, e a ordem de leitura muda
    a cada execução. Duas rodadas da mesma campanha davam 16 e 17 empresas sem
    telefone na fila; agora dão sempre as mesmas.

  Videira × {Oficina mecânica, Borracharia, Autopeças, Posto de combustível}:
  84 empresas na fila, 68 com telefone e 27 com WhatsApp potencial — as 27 são
  as que o Disparo envia.

## [1.29.0] — 2026-10-17

### Adicionado

- **Campanha usa o cadastro que você já tem, e não manda para cliente próprio** A aba Campanhas ganhou a opção de tirar o público de onde ele já está, sem
  gastar API: escolha "Base já coletada" na hora de criar a campanha, e ela passa
  a usar as empresas que você já tem nas mesmas cidades e categorias. Na card, o
  botão passa a dizer "Ver público" e mostra a lista pronta.

  **O que sai da fila, e por quê** (a tela mostra, não esconde):
  - **Empresas que a loja já atende** — nome comparado por semelhança, não por
    igualdade, porque cadastro tem letra trocada ("Salomon" por "Salomón",
    "Mecânica" por "Mecanica", "X Ltda" e "X"). Medido nesta instalação: 103
    empresas da base já eram clientes. Mandar proposta comercial para cliente
    próprio não aparece como erro em lugar nenhum — é por isso que a checagem
    acontece antes, e não depois.
  - **Duplicatas** — a mesma empresa cadastrada duas vezes (933 grupos nesta
    base). A segunda ocorrência sai: duas mensagens para a mesma empresa é o
    erro que o cliente vê.
  - **Nomes parecidos** (entre 0.80 e 0.90 de semelhança) ficam na fila marcados
    para você decidir, porque essa decisão é sua.

  Nada disso envia mensagem: o público é apenas preparado, e o envio continua
  saindo pelo Disparo, que começa em simulação.

## [1.28.0] — 2026-10-17

### Adicionado

- **Assistente sabe o que cada produto é antes de responder** Cada produto do catálogo passa por uma ficha lida por máquina: se é produto
  único, conjunto (com quais itens) ou peça de reposição, além de medida,
  concentração e quantidade por embalagem. Tudo sai do que a loja cadastrou —
  nome, categoria, marca — e nada é inventado.

  Efeito na conversa: "vassoura" não volta mais com cabo de vassoura avulso nem
  com pá com coletor + vassoura, porque esses dois chegam marcados como peça e
  como conjunto. O assistente também passa a responder "vende em caixa fechada?"
  com o número real da embalagem.

  Em installs com produto sem descrição cadastrada, a descrição passa a ser
  preenchida a partir da ficha. Quem quiser revisar antes pode rodar
  `pnpm tsx scripts/estudar-catalogo.ts --org=<uuid>`: ele imprime o estudo
  completo de todos os produtos e o SQL, sem gravar nada.

### Alterado

- **Assistente lê material, tamanho, cor e uso de cada produto** Além de separar produto único, conjunto e peça de reposição, o assistente passa a
  ler do nome do produto o que a loja registrou: material (cerlon, inox, nitrílo,
  látex, microfibra), comprimento em cm/mm, cor, a característica que muda o
  produto dentro da categoria (com pedal, com tampa, basculante, interfolha) e o
  que ele serve para (cozinha, vidrarias, mãos, industrial).

  O vocabulário foi medido nos 1141 produtos do catálogo real — 41 categorias — em
  vez de vir de léxico pronto, que erra justamente nas palavras que esta loja não
  tem. Regra que não se nega: entra só o que está escrito no nome. Produto cujo
  nome é só o nome continua sem atributo inventado.

  Efeito na conversa: "vassoura de cerlon 40 cm" e "vassoura de nylon" deixam de
  ser a mesma frase, e "qual a diferença?" tem resposta.

- **Agente aceita 30 capacidades em vez de 28** A tela de Capacidades agora deixa o agente chegar a 30 capacidades marcadas
  (antes 28). Motivo medido: em instalações reais o `tool_ids` vai acumulando
  capacidades de versões antigas — várias delas já nem entram mais por pacote — e
  o dono ficava sem vaga para marcar qualquer coisa nova, com os checkboxes
  desabilitados e sem explicação.

  Nenhuma instalação quebra: os agentes que já estão configurados continuam
  válidos, e a contagem de capacidades do painel passa a contar com a folga nova.

### Corrigido

- **O playbook de plataforma versãoado agora chega ao banco** A camada de playbook que o assistente lê na conversa (as regras de plataforma,
  versionadas em `lib/agent-engine/playbooks/platform.md`) só era lida no
  primeiro boot de uma instalação nova. Em instalação já existente, editar o
  arquivo não mudava nada em campo — foi assim que a regra que separa vassoura
  de cabo de vassoura ficou no código e não chegou a nenhum agente. É defeito de
  entrega, não de conteúdo: agora existe caminho para aplicar a versão nova.

  Para levar a versão nova à sua instância, com o antes/depois na tela:

      pnpm tsx scripts/atualizar-playbook-plataforma.ts
      pnpm tsx scripts/atualizar-playbook-plataforma.ts --aplicar

  O primeiro comando só mostra a diferença; o segundo grava. A versão anterior
  continua no histórico, então dá para voltar.

## [1.27.0] — 2026-10-17

### Adicionado

- **Atendente busca e envia foto do produto no WhatsApp** Quando o cliente pede foto ("tem foto?", "manda foto"), o atendente busca a
  foto cadastrada do produto e manda na conversa, com o nome do produto como
  legenda. Sem foto cadastrada, ele avisa em vez de inventar.

  Para ligar: no Agente, abra Capacidades e marque "Pegar foto do produto" e
  "Enviar foto do produto". A segunda aparece marcada como "efeito que não dá
  para desfazer" e nunca entra por pacote — é o mesmo cuidado do envio de
  mensagem.

  A foto é uma cópia do arquivo do catálogo feita para a pasta da conversa: o
  arquivo original não é mexido, e a foto some da org se o produto for removido.

## [1.26.4] — 2026-10-16

### Corrigido

- **Combos e kits não lideram como se fossem o produto** "PÁ COM COLETOR + VASSOURA" aparecia como vassoura: o pedido vinha como
  complemento (depois de "+" ou "para"), e a busca não distinguia. Agora kit e
  combo voltam marcados como alternativa, como já acontecia com acessórios.
  Nada precisa ser feito na atualização.

## [1.26.3] — 2026-10-16

### Corrigido

- **Tela de teste do agente não estoura mais o timeout** A tela de Teste abortava a chamada em 10 segundos enquanto o turno real leva
  dezenas de segundos: cada retry rodava o agente de novo no servidor e a tela
  terminava em "Erro inesperado". O timeout da chamada passou para 120 segundos.
  Nada precisa ser feito na atualização.

## [1.26.2] — 2026-10-16

### Corrigido

- **Validação de produto também no runtime legado + fallback honesto** O gate de identidade do catálogo não alcançava o runtime legado (que atende
  via `ai_agent_runs`, sem cadeia before_send): a validação agora roda antes do
  envio também lá, com fallback honesto ("vou conferir") em vez de resposta
  incorreta. Nada precisa ser feito na atualização.

## [1.26.1] — 2026-10-16

### Corrigido

- **Atendente não troca mais o produto por acessório** O atendente respondia "cabo de vassoura avulso" para quem pedia vassoura: a
  busca pontuava o acessório igual ao produto e o desempate alfabético o punha
  em primeiro. Agora a busca marca acessórios como alternativa (nunca como
  resposta), o envio valida nome, preço e código contra o que a busca devolveu
  e a intenção do produto atravessa turnos. Nada precisa ser feito na atualização.

## [1.26.0] — 2026-10-16

### Alterado

- **Auditoria visual completa — 40 telas refinadas, erros com retry, deep-links** A interface passou por auditoria página por página (129 rotas) e 40 telas foram
  refinadas sem mudar nenhuma regra de negócio: cabeçalhos padronizados, erros que
  antes eram frase cinza agora têm botão "Tentar novamente", radar com link direto
  para cada seção, gráfico com eixo legível, prioridades visíveis no Meu Dia, valores
  em formato brasileiro onde se digita, datas no idioma do usuário e tabelas que
  rolam no celular. Nada precisa ser feito na atualização — só aproveitar.

## [1.25.53] — 2026-10-15

### Alterado

- **Busca aceita limite até 60 para pergunta ampla** **Lista cortada.** Pergunta de categoria ("saco de lixo", 47 opções)
  precisava da lista inteira de uma vez e o teto 20 não deixava. Teto 60,
  default segue 8 para pergunta específica.

## [1.25.52] — 2026-10-15

### Corrigido

- **Busca informa total antes do corte para pergunta ampla** **Amostra tratada como catálogo.** Pergunta ampla ("saco de lixo", 47
  opções) voltava 8 e o agente afirmava "tem 10 e 100 litros". O retorno
  agora traz `total_encontrados` (antes do corte do limite) com a regra na
  descrição: com amostra parcial, resumir por tamanho e perguntar — nunca
  decretar.

## [1.25.51] — 2026-10-15

### Adicionado

- **Busca entende apelido do balcão (solupa, intercap)** **Fim do "quis dizer".** Apelido que o cliente fala vira nome de catálogo
  na tokenização: "solupa" sempre casa Solubill, "intercap" sempre casa
  Billcap — sem perguntar, sem empate fantasma com marca parecida.

## [1.25.50] — 2026-10-15

### Corrigido

- **Busca do agente mostra variação sem estoque em vez de esconder** **Variação sumida.** Com o filtro de disponíveis ligado por padrão, a busca
  devolvia só o item com saldo — "solupa" trazia o 20L e escondia 2L/5L/60L
  que a loja tem, e o agente respondia um item só. Agora a busca devolve todas
  as variações com o sinal `disponivel` explícito, e o agente apresenta as
  opções avisando o que confirma de estoque antes de prometer.

## [1.25.49] — 2026-10-15

### Alterado

- **Consolidação das sessões paralelas (APIs, workers, prospecção, testes)** **Lote de deploy das abas paralelas.** Reúne o trabalho em andamento das
  sessões: APIs (ai, canais, contatos, saúde), workers (rag, mídia, lgpd,
  sentiment, respostas), telas de prospecção, testes novos e scripts de
  importação (prospecção maps, produtos odivix, fotos mercos). Nenhum item
  exige ação do operador — `gov:verify` verde na hora do corte (806 arquivos,
  8525 testes).

## [1.25.48] — 2026-10-15

### Alterado

- **Imprimir o dia passa para o primeiro botão do cabeçalho de pedidos** **Ordem pedida pelo dono.** Nada muda no funcionamento dos três botões —
  só a posição: "Imprimir o dia" abre a fila, "Criar pedido / orçamento" vem
  em seguida. Travado por teste de ordem no DOM.

- **Catálogo ganha aba Sem fotos e conta exata na paginação** **Aba Sem fotos (?sem_foto=1).** Filtra no banco os produtos sem nenhuma
  imagem, com busca e paginação funcionando juntas — antes, a contagem da tela
  vinha de amostra e produto além da página sumia do filtro. O total agora é
  exato (lista de ids, sem depender do `count`) e a troca de página preserva
  busca e aba na URL.

## [1.25.47] — 2026-10-15

### Adicionado

- **Botão Imprimir o dia, ao lado do Imprimir pedidos** **Um clique imprime todos os pedidos do dia.** O botão zera o filtro para
  hoje, busca os ids direto na API e abre a impressão — porque a lista na tela
  pode estar paginada ou filtrada, e o "todos do dia" não pode depender do que
  por acaso está visível. A tela passa a mostrar o dia impresso: o que sai no
  papel é o que fica na tela, sem surpresa.

  Dia vazio avisa e não navega — abrir a tela de impressão vazia pareceria bug.
  Acima de 50, trunca pelo lote e avisa — nunca em silêncio. Medido em 90 dias:
  o dia com mais pedidos teve 41, então o teto quase nunca aparece, mas o
  código não conta com isso.

  **Mutações provadas:** fetch sem `de`/`ate` (imprimiria tudo sem filtro)
  reprova 2 testes; push sem `idsDoLote` (sem teto) reprova 1.

### Alterado

- **Filtros de pedidos num painel só, com rótulo e sem controle morto** **Os filtros eram quatro zonas espalhadas com um controle que mentia.** Busca
  solta com link falso ("Pesquise por nota fiscal..." só abria os avançados),
  frase com selects de 13px sem rótulo, um select "Envio" que não filtrava nada
  — clicável, sério e morto — e avançados com o "meus" duplicado.

  Agora é um painel só: busca, Status, Vendedor, Origem e Período, cada um com
  rótulo, mesma altura, mesma borda. Chips e avançados continuam onde estavam.
  Comportamento 100% preservado — inclusive o atalho "meus" (vive no select de
  vendedor) e a contagem dos avançados.

  **Mutações provadas:** nenhuma nova — a prova aqui é visual (Playwright
  contra dev local com banco semeado, desktop 1440 e mobile 390) mais os 19
  testes de render/filtro existentes, que passam sem tocar.

## [1.25.46] — 2026-10-14

### Adicionado

- **Criar venda automática abre a seleção com mensagem padrão e cooldown de 60s** O botão "Criar venda automática" criava a campanha direto, sem texto e sem
  lista. A mensagem era gerada pela IA a cada envio, a fila era preenchida
  pelo filtro a cada tick, e os envios saíam em rajada — limitados só por cota e
  janela. O "criar" era um ato de fé: o dono só descobria o que saiu quando o
  cliente recebia.

  Agora o botão leva para uma aba com **as empresas do filtro** (cidade,
  categoria, ou a marcação manual): a lista, a **mensagem padrão**, o **cooldown**
  e o limite — e só então cria. A campanha nasce com lista fechada: o motor só
  enfileira aqueles prospects (passando pela mesma elegibilidade de telefone,
  WhatsApp e duplicidade) e nunca preenche pelo filtro.

  **Com mensagem padrão, sem IA.** Quando preenchida, o texto sai como está —
  inclusive em instalação sem LLM configurado, que antes falhava tudo com
  `ia_indisponivel`. Sem mensagem, a IA gera como antes. O cliente recebe
  exatamente o que foi escrito na tela.

  **60 segundos entre um envio e outro.** O espaçamento que já existia
  (`espacarEnvio`) é um Map em memória: morre no restart e não vale entre
  processos. O cooldown novo é carimbo no banco (`ultimo_envio_at`): antes de
  cada envio o motor confere, e a fila que não coube espera o próximo tick (o
  cron roda a cada minuto). O carimbo anda em toda tentativa, não só no sucesso
  — sem isso, uma sequência de falhas mandaria em rajada.

  Abaixo de 10 segundos não é cooldown, é rajada com outro nome — e rajada
  contra o canal é ban. O piso é 10 no schema, no CHECK e no teste, os três.

  **Mutações provadas:** `ids` fora da rota listaria o catálogo inteiro (2
  testes); coluna esquecida no insert criaria campanha muda (1 teste); CHECK com
  piso 1 liberaria rajada (invariante com insert de verdade); sanitizador
  removido quebraria o filtro (1 teste); off-by-one no range (1 teste).

### Corrigido

- **Banner da carga flutuava sobre a lista ao rolar** **O banner com totais e ações pairava 80px abaixo do topo, por cima das linhas.**
  Ao abrir uma carga e rolar para baixo, o cabeçalho (total em mercadorias, a
  cobrar, paradas, botões) ficava flutuando no meio da tela, com linhas da lista
  visíveis acima e abaixo dele e o texto vazando por trás.

  Duas causas, as duas no mesmo `className`:

  1. **`sticky top-14`.** Foi escrito como se a TopBar rolasse junto ("gruda
     logo abaixo da TopBar (h-14)") — mas a TopBar é irmã do `main`, fora da
     área rolável (AppShell). O `top-14` não encostava em nada: suspendia o
     banner 80px abaixo do topo visível (medido no browser). O correto dentro do
     `main` é encostar: `sticky -top-6`, onde o `-top-6` compensa o `p-6` do
     `main`. Gap 0, medido no mesmo repro.
  2. **Fundo translúcido (`bg-background/95`).** Com o banner sobre o conteúdo
     rolando, 5% de transparência é o suficiente para as linhas vazarem por
     trás. Fundo sólido.

  O banner continua fixo ao rolar — voltar e ações acompanhando a rolagem era a
  intenção original, e continua valendo. O que mudou é que ele agora é um
  sub-cabeçalho encostado, não uma barra flutuante.

  **Mutações provadas:** voltar a `top-14` reprova 2 testes do banner.

## [1.25.45] — 2026-10-14

### Adicionado

- **Ensaio do agente vira conversa — dá para testar resposta com memória** **O "Testar agente" aceitava uma mensagem só.** Cada envio era um primeiro
  contato: o agente nunca lembrava do que já foi dito, e o teste mentia sobre
  memória — aprovava um agente que, numa conversa real, esqueceria tudo no
  segundo turno.

  O painel agora é uma conversa: cada envio manda os turnos anteriores em
  `historico`, e o runtime usa como passado do ensaio. A mensagem atual continua
  indo em `sample_message`; o histórico mora no navegador e morre com a conversa
  de teste. Nada dele é gravado no banco — o único registro por turno continua
  sendo a linha de `ai_agent_runs` em dry-run, que já existia.

  **O passado do ensaio só vale no ensaio.** Fora do dry-run o `override` é
  ignorado: numa execução real o histórico vem da conversa, e aceitar histórico
  do chamador seria deixar quem chama reescrever o passado do cliente.

  **Limites honestos.** Teto de 20 turnos no schema: cada turno vira 2 mensagens
  no prompt, e sem teto o ensaio de uma conversa longa estouraria a janela do
  modelo sem dizer por quê. Papel inventado e turno vazio são 422 antes de tocar
  no runtime.

  **Mutações provadas:** papel trocado no mapeamento (`assistente` lido como
  `user`) reprova 2 testes; rota sem repassar o histórico reprova 1.

## [1.25.44] — 2026-10-14

### Corrigido

- **A busca do catálogo achava só os 500 primeiros — o resto não existia para a tela** **"Saco de lixo" mora nas posições 904–958 de 1141, e a busca respondia vazio.**
  A tela de produtos entregava os 500 primeiros e filtrava no navegador. Tudo
  além do 500º não era filtrável: a busca dizia que não existia produto que
  existe. É o mesmo "afirmar ausência sobre amostra" que já apareceu no agente —
  agora na tela, onde o dono vê.

  A busca filtra no **servidor**, com o mesmo predicado da rota `GET
  /api/v1/products` — nome, código ou marca como substring. A página pede a
  fatia ao banco (`range` + `count`) e entrega 50 por vez, com o número da
  página na URL. Nova busca recomeça da página 1; trocar de página preserva o
  termo já confirmado, não o que está meio digitado.

  **Sem `count` não há total, e a tela não chuta.** Quando o `Content-Range` não
  vem, a paginação mostra "Página N" sem "de Y". Página além do fim (digitada à
  mão) volta para a última em vez de mostrar lista vazia sem saída.

  A vírgula separa termos no `or()` do PostgREST e a barra invertida é escape
  do LIKE. Qualquer uma das duas na busca quebra o filtro ou vira erro. As
  duas viram espaço antes de interpolar — o resto passa como substring, igual à
  rota da API.

  **Mutações provadas:** `range` com off-by-one (51 itens por página) reprova o
  teste da faixa; sanitizador removido reprova o teste da vírgula.

## [1.25.43] — 2026-10-14

### Adicionado

- **Fechamento de caixa da carga sai do papel e vive na tela da expedição** **O PDF de romaneio imprimia a conferência de caixa como oito linhas vazias.**
  Dinheiro, PIX, cartão, cheques, boletos, menos vale ao motorista, menos
  combustível e menos outras despesas — mais total líquido e diferença. O papel
  era preenchido à mão, guardado em arquivo físico, e a diferença era conferida
  de olho.

  A rota `/romaneio` agora imprime **só o romaneio**, que é o que o motorista
  leva. O fechamento vive na tela da carga, com todas as opções que o PDF tinha:
  resumo financeiro, cobrança por parada com ☐, a cobrar por condição (prepare
  troco e maquininha), as oito linhas de caixa com a conta feita, ocorrências e
  devoluções, e quem conferiu — em nome e hora gravados, não em assinatura no
  papel.

  **A conta é a mesma do PDF, com o sinal certo.** Entradas menos saídas dá o
  líquido; líquido menos o a cobrar dá a diferença, positiva quando sobrou e
  negativa quando faltou. O caso mais perigoso — as três despesas entrando com
  sinal positivo, o que faria o caixa "bater" com dinheiro que nunca entrou —
  está travado por teste com a mutação aplicada.

  **O que o PUT grava, e o que ele calcula.** O corpo informa o que foi contado
  e o que foi conferido; as somas são calculadas pelo servidor, nunca aceitas do
  corpo. O conferente informa o que contou — aceitar o total dele seria o oposto
  de conferir.

  **O que impede o fechamento, e o que só avisa.** Nenhuma parada conferida é
  erro que impede gravar: sem conferência, o "fechou" é uma declaração. Diferença
  diferente de zero é só aviso — troco a menos acontece todo dia, e o que não
  pode é passar sem ninguém ver. Quem pode fechar e qual diferença é aceitável
  não estão escritos neste repositório, então não foram inventados: o código
  exige só o que é verdade física, uma linha conferida.

  **Gravar não dá baixa.** Fechar caixa é conferir dinheiro; dar baixa é outra
  decisão, com regra própria no `POST /conciliar`. Juntar as duas num ato só
  seria a mistura entre operação e dinheiro que a regra proíbe, e a tela diz
  isso ao lado do botão.

  **O schema**

  Migration 0268, com apêndice idempotente no baseline e linha no MANIFEST, os
  três. Tabela `shipment_closings` (uma linha por carga, somas calculadas no
  servidor) e `shipment_orders.conferido` (o ☐ do papel, independente do status:
  status diz o que aconteceu na rota, conferido diz se alguém olhou).

  Duas coisas que o caminho achou. A primeira teria quebrado o `update.sh` na
  VPS: o apêndice concedia privilégio numa sequência que não existe, porque a
  tabela usa `id uuid` e não serial. A segunda é regra de segurança: o apêndice é
  escrito DEPOIS do bloco de varredura `anon` do baseline, então o `revoke` ficou
  dentro do apêndice — reordenar os dois reabre a tabela para a anon key, e isso
  está comentado no arquivo e travado por invariante.

  **Mutações provadas**

  | mutação | reprova |
  |---|---|
  | despesa com sinal trocado na conta | 6 testes |
  | duplicata de linha descartada em vez de somada | 4 testes |
  | esperado aceito do corpo em vez do banco | 2 testes da rota |
  | gate de "nada conferido" removido | 1 teste da rota |
  | diferença virando erro em vez de aviso | 1 teste da rota |
  | `isolate`/`z-0` fora de qualquer mapa | o teste de pilha |

## [1.25.42] — 2026-10-14

### Adicionado

- **Imprimir os pedidos de um dia, com o período em filtros de tela** **Dá para escolher o dia e imprimir o lote.** Os campos "de" e "até" entraram
  na linha de filtros da tela de pedidos, com atalhos para Hoje, Ontem e Últimos
  7 dias. Escolher um dia preenche os dois campos — "todos os pedidos do dia
  14/10" não é "de 14/10 até 14/10", é um dia, e escrever a mesma data nos dois
  lugares é um erro silencioso quando se faz pela metade.

  **O filtro de período já existia, e estava no fuso errado.** A tela enviava
  `de`/`ate` para o servidor, e o servidor montava a janela em UTC:
  `T00:00:00Z` a `T23:59:59.999Z`. Em Brasília isso cobre de 13/10 21:00 até 14/10
  20:59 — traz três horas do dia anterior e perde três do dia pedido.

  Não havia campo na tela para acionar isso, então ninguém tinha aparecido ainda.
  Mas o dia em que alguém usasse — pelo drill-down do dashboard, pela URL — o
  total não bateria, e nada indicava por quê: a lista abre, tem pedidos, tem data.

  A janela agora sai de `lib/comercial/janela-do-dia.ts`, que converte a parede
  local do dono no instante UTC correspondente, no fuso de `user.timezone`
  (caindo para `America/Sao_Paulo`). Sem biblioteca nova: `Intl.DateTimeFormat` com
  `timeZone`, que o repo já usa em `lib/lgpd/holidays-br.ts` e
  `lib/lgpd/sla-alarm.ts`.

  **O `ate` é exclusivo** — o primeiro instante do dia seguinte, em vez de
  `23:59:59.999`. Um pedido gravado no último milissegundo do dia entra; o
  `23:59:59.999` o deixaria de fora, e esse tipo de "quase" só aparece em
  produção.

  **O teto de 50 não é mais mudo**

  O botão de imprimir continua levando no máximo 50 pedidos — é deliberado, e está
  escrito em `lib/comercial/ids-do-lote.ts`: um PDF com 50 páginas é um arquivo;
  500 é um arquivo que o navegador não fecha a tempo. O que mudou é que a tela
  **diz**. Antes, um dia com 87 pedidos imprimia 50 e o dono não tinha como saber
  que 37 ficaram de fora. Agora aparece "imprimindo os 50 mais recentes de 87".

  E o `50` saiu de um literal solto na tela: agora vem de `idsDoLote`, a mesma
  função que a página de impressão e a rota de PDF aplicam. Repetir o número é
  como as duas pontas divergem — um dia o teto sobe para 60 e a tela continua
  mandando 50, sem erro nenhum.

  **Mutações provadas**

  | mutação | reprova |
  |---|---|
  | a janela voltando a ser UTC | 8 testes do helper |
  | a fronteira antiga na página, em código | 3 testes de arquivo |

  Um detalhe sobre o teste de arquivo: a página tem um comentário que **cita** a
  fronteira antiga ao explicar o conserto, e a primeira versão do teste reprovava
  por causa da própria explicação — o que obrigaria a apagar a documentação para
  o teste passar. O leitor tira comentário antes de buscar, e há um teste que
  trava essa leitura.

### Alterado

- **@types/jest sai do projeto — o repositório usa vitest** O Dependabot propôs bumpar `@types/jest` de 29 para 30 (PR #3), e a resposta
  certa era remover o pacote. Este repositório roda **vitest**: não existe um
  único `import` de `@jest/globals` ou `jest.` em `app/`, `lib/`, `components/` ou
  `tests/`, e nenhum `tsconfig` referencia o pacote.

  Bumpar dependência morta é manutenção de nada — e deixa o Dependabot com um PR
  aberto para sempre, porque a próxima major chega do mesmo jeito. Removendo, o
  PR se fecha na raiz: não havendo pacote, não há bump a propor.

  A remoção é segura porque os testes importam do vitest explicitamente.
  `describe`, `it` e `expect` vêm de `import { ... } from "vitest"` em cada
  arquivo, e não de globais injetadas pelos types do jest. Se algum teste
  dependesse das globais, o typecheck DIRIA o arquivo inteiro — e é por isso que
  `tsc` limpo aqui é a prova, e não um detalhe.

  Medido depois da remoção: `tsc --noEmit` limpo, `pnpm lint` com 0 erros,
  `pnpm test:unit` com **792 arquivos e 8.398 testes verdes** — os mesmos números
  de antes, com um pacote a menos instalado.

  O que o Dependabot ainda propõe por aqui é legítimo e fica para o próximo ciclo:
  o PR #134, com 52 bumps incluindo o minor do próprio `next` (16.3.3 → 16.4.0) e
  do `react` (19.2.8 → 19.3.0). Esse precisou de conserto antes de passar, e o
  conserto está na seção de correções desta versão.

## [1.25.41] — 2026-10-13

### Adicionado

- **Editar os itens de um pedido — inclusive depois de pronto** **Não dava para alterar os itens de um pedido. Nunca.** Não depois de pronto,
  não antes: em nenhum status. A rota `PATCH /api/v1/commercial-orders/[id]/itens`
  não existia, e o `itensPatchSchema` estava escrito em `lib/schemas/pedidos.ts`
  desde antes sem nada o consumindo.

  O sintoma era "não consigo alterar o pedido depois que ele ficou pronto", e a
  leitura natural disso está certa na consequência e errada na causa: nunca deu,
  porque a rota nunca foi escrita. Havia até um teste — `pedido-itens-route.test.ts`
  — que importava um `PATCH` inexistente, e por isso não rodava.

  **A regra que o teste afirmava foi mudada de propósito.** Era *"só rascunho/
  em_analise"*, com 422 para o resto. Você pediu para corrigir o pedido depois de
  pronto, que é exatamente essa regra. A rota agora aceita e **avisa**: devolve
  `avisos` dizendo o que a troca **não** estorna — comissão apurada, expedição,
  nota emitida.

  A rota não inventa a política de comissão, expedição e NF porque essa regra não
  está escrita neste repositório. O que está escrito é o comportamento, e
  quem decide a consequência é quem lê o aviso. Se um dia existir a regra, ela
  entra aqui — com nome, com migration se precisar de coluna, com teste que a
  nomeie.

  **Um PATCH, não um por linha.** Adicionar, remover e ajustar vão num único
  `PATCH`, num único "Salvar". PATCH item a item deixa o pedido com item novo e
  total velho no meio da operação, e "total velho com item novo" é a forma mais
  cara de errar num pedido comercial. Se o servidor recusar, nada foi gravado.

  **`ajustar` mantém o id do item.** Trocar o conjunto inteiro criaria ids novos e
  deixaria o `ajustar` da tela apontando para o nada, com tudo que guarde id de
  item órfão.

  **O que o editor faz pela tela:** botão "Editar itens" na própria lista de
  produtos da ficha, quantidade/preço/desconto editáveis, remoção por linha, e
  busca de produto para acrescentar — com o preço do catálogo como sugestão
  editável, não como verdade. Preço de venda é da linha, e quem decide é quem
  está na tela.

  **Um bug que os testes acharam no caminho**

  Remover o item 0 de uma lista de 2 fazia o item novo nascer no `posicao` 2 e o
  `filter` de gravação o deixava de fora: a lista ficava `1,2` com um buraco no
  `0`. Numa tela ordenada por posição, isso aparece como "o primeiro item sumiu",
  sem erro nenhum. O teste de reindexação pegou; o serviço foi corrigido
  para gravar a reindexação de todas as linhas, novas inclusive.

  **Junto: o catálogo tinha teto escondido**

  `GET /api/v1/products` cortava em **500** linhas com um `.limit(500)` solto. A
  instalação tem **635 produtos**, e o editor de itens precisa do catálogo inteiro
  para o seletor — com 500 fixos, os produtos acima do 500º **não apareceriam**,
  sem erro e sem aviso. O limite virou parâmetro explícito (`limite`, padrão 500,
  teto 2000). Falha silenciosa é a pior das três, e nenhuma delas é aceitável num
  produto vendido como código.

  **Mutações provadas:** `ajustar` sem recalcular subtotal reprova 6 testes; sem
  reindexação reprova o de posição; a rota voltando a recusar pedido pronto
  reprova 2; o `.limit()` voltando a 500 fixo reprova 5.

### Corrigido

- **A tela de expedição desenhava por cima do cabeçalho — e o mapa da prospecção nunca foi consertado de fato** **Elementos por cima do mapa ou por trás dele na tela de expedição.** Os dois
  sintomas são o mesmo defeito: o contêiner do mapa não tinha stacking context
  próprio.

  O Leaflet escreve z-index nos próprios panes — 400 overlay, 600 marcadores, 700
  popup, 800/1000 controle — em pixels, na **mesma pilha da página**. O cabeçalho
  da ficha de expedição é `sticky top-14 z-10`: popup e marcadores (600/700) ficam
  **acima** dele, e o mapa invade o cabeçalho ao rolar. E `Dialog`/`Sheet`, que
  usam `z-50`, ficam **atrás** do mapa.

  **O mapa da prospecção já tinha `isolate` — e nunca foi conserto de verdade.**
  Foi aplicado numa tela e esquecido na outra: mesmo sintoma, outra tela, mesma
  causa. Pior, medindo no browser, `isolate` e `z-0` chegam ao mesmo resultado
  por caminhos independentes:

      sem nada → MAPA por cima do cabeçalho   ❌
      isolate  → CABEÇALHO por cima            ✅
      z-0      → CABEÇALHO por cima            ✅

  `z-0` cria o stacking context pelo caminho mais fundamental — elemento
  posicionado com `z-index` diferente de `auto` — e não depende do apelido da
  propriedade. Os dois mapas agora levam `relative isolate z-0`: se um deixar de
  funcionar por qualquer motivo, o outro segura.

  **Um detalhe que quase virou diagnóstico errado.** O utilitário `isolate` do
  Tailwind 4.3.3 gera `isolation: isolate` — repare no NOME DA PROPRIEDADE, que é
  o apelido antigo. Escrever `isolate:` (o nome novo da padronização) à mão em CSS
  é outra coisa: o browser de verificação não reconhece e descarta a
  declaração em silêncio, sem aviso. A primeira leitura desse bug foi essa, e
  levou ao comentario errado no código — medir no browser, e não de olho no nome
  da classe, foi o que corrigiu.

  **O teste trava os dois juntos** (`leaflet-isolado-em-contexto-de-stack.test.ts`)
  e vale para qualquer mapa novo: varre o repo, acha quem instancia `L.map()` e
  exige `isolate` ou `z-0`. O leitor de `className` remove comentários antes de
  buscar, porque a primeira versão dele achava `z-0` **dentro do comentário** que
  explica o conserto — e a mutação que tirava a classe do JSX passava verde. Um
  teste que lê o próprio texto explicativo mede a documentação.

  **Mutações provadas:** tirar `isolate` e `z-0` do mapa de expedição reprova;
  tirar do mapa de prospecção reprova; e o leitor ler o className em vez do
  comentário está coberto por teste próprio.

- **Criar venda automática devolvia 500 — a rota escrevia uma coluna que não existe** **O botão "Criar venda automática" devolvia 500 em toda tentativa.** A rota
  `POST /api/v1/automatic-sales/campaigns` escrevia `created_by` no insert — e
  essa coluna **não existe** em `automatic_sales_campaigns`, nem no banco de
  produção (medido em 13/10/2026) nem em `lib/database.types.ts`.

  O Postgres responde `column not found` e a rota devolve 500. Nenhuma campanha
  foi criada, nenhuma mensagem saiu.

  **Por que o typecheck não pegou.** O `.insert()` do cliente Supabase não é
  estrito o bastante para reclamar de uma chave a mais. A pista é que `created_by`
  existe em outras tabelas, como `commercial_orders` — então ler uma rota que usa
  e concluir que o padrão vale para todas parece certo, e não é.

  **O teste agora é geral, não desta coluna.** `rotas-nao-escrevem-coluna-
  inexistente.test.ts` compara **toda** chave escrita no insert com as colunas
  que o tipo gerado declara — e tem duas guardas de vácuo, porque um `Set` vazio
  faz todo `expect` passar. É a mesma classe do `comando_da_conversa` (que é
  função, não coluna), e as duas apareceram na mesma semana.

  Quem criou a campanha continua registrado em `api_audit_log`. Adicionar a
  coluna de verdade, se um dia for preciso, é decisão de schema — e entra por
  migration + apêndice do baseline + MANIFEST, com as três.

  **Mutação provada:** readicionar uma coluna inexistente no insert reprova o
  teste `toda coluna escrita existe no tipo gerado do schema`.

## [1.25.40] — 2026-10-13

### Adicionado

- **Cargo "Vendedor", e a tela de equipe em português** **A tela de equipe mostrava "Role" e o valor cru do enum.** O operador lia
  `agent`, `viewer`, `manager`. O rótulo estava hardcoded em inglês, sem passar
  pelo `t()`, e as opções mostravam o enum em vez do nome.

  O produto **já tinha** o mapa: `PAPEIS_HUMANOS` e `ROTULO_DO_PAPEL` existem em
  `lib/auth/types.ts` e ninguém usava. Por isso três telas mostravam o enum cru.
  Ligar o que existia foi o conserto.

  **Cargo novo: `vendedor`.** Entra no nível 2, o mesmo do `agent`. Quem vende
  precisa de pedido, prospect, inbox e conversa — que é o que o atendente já tem.
  Cargo novo com nível novo seria decisão de segurança disfarçada de rótulo:
  subir o vendedor acima do atendente daria a ele o que o gerente tem sem
  ninguém pedir. Este papel é um **nome** para o que o atendente já podia.
  Consequência deliberada: `requireRole("agent")` libera o vendedor.

  **Duas portas no banco, e as duas importam.** O CHECK de `role` impede gravar
  papel desconhecido; `fn_role_at_least` é a escada que a RLS consulta. Sem a
  segunda, o vendedor cai em `false` em **toda** política — "entra na empresa" e
  não vê nada, sem erro nenhum.

  **Quatro cópias do vocabulário de cargos** era a origem da divergência:
  `lib/auth/types.ts`, o CHECK do banco, `lib/schemas/team.ts` e
  `sendOnboardingInvites.ts`. As três de código agora derivam de
  `PAPEIS_HUMANOS`, e um invariante compara com o CHECK do banco — é ele que
  impede alguém de acrescentar um papel no TypeScript e esquecer o banco, o que
  faria o convite aceitar algo que o INSERT recusa.

  `ai_operator` **não** entra, e está certo: é o papel do agente publicado e
  nunca é gravado em `user_organizations`. Um teste afirma isso, para que a
  próxima pessoa não "conserte" a escada acrescentando um papel que não pertence
  a ela.

  **Produtos.** `fotosIniciais={fotosPorProduto[p.id] ?? []}` criava um array
  novo a cada render, e o efeito do filho compara **identidade**. Com 641
  produtos, abrir a edição fazia o ciclo inteiro rodar de novo.

  **Quatro correções que os testes exigiram, e que estavam certas:**

  - meu comentário **dentro do corpo** da função ia para o `prosrc` e quebrava
    `papel-do-agente-publicado`, que afirma que `ai_operator` não aparece ali;
  - o apêndice do baseline foi para **depois** do bloco da varredura de anon,
    que é auto-curativo e só cura o que foi criado **antes** dele;
  - criei o teste de invariante em `tests/invariantes/` em vez de
    `tests/invariants/`, e ele rodava na suíte unitária sem banco;
  - meu próprio teste lia só a **primeira linha** do `pg_get_functiondef` — o
    corpo vem depois — e buscava `search_path = 'public'` num texto que o
    Postgres normaliza para `SET search_path TO 'public'`. O banco estava certo;
    o teste é que não media.

  Suíte: **8.352 unitários** e **148 arquivos de invariante** (1.353 testes).

## [1.25.39] — 2026-10-13

### Corrigido

- **Categorias da prospecção em português — e a busca que estava quebrada** **O filtro de categoria estava em inglês, e a busca não funcionava.** As duas
  coisas são o mesmo defeito.

  **O inglês.** O valor gravado em `business_prospects.categoria` é o rótulo que
  a API do Google Maps devolve. Medido nesta instalação: 533 categorias distintas, todas em inglês.
  "Auto repair shop" tem 154 empresas, "Gas station" 107, "Real estate agency"
  97, "Car wash" 93.

  Um seletor que oferece "Auto repair shop" está em inglês, por mais que o resto
  da tela esteja em português. E o operador que quer "apenas mecânicas" não sabe
  qual das 533 opções é a oficina dele.

  **A busca quebrada — e era um erro meu.** O filtro comparava
  `categoria ilike '%termo%'` contra o valor gravado. Digitar "mecanica" não
  trazia "Auto repair shop": `ilike` compara letra a letra, e "mecanica" não é
  substring de "auto repair shop". Eu anunciei o contrário no PR do filtro. A
  correção é `categoriasQueCasam` converter o termo português nos valores em
  inglês que ele descreve — 533 traduções, medidas uma a uma contra o banco.

  Agora **"mecanica" traz "Auto repair shop"**, e funciona sem acento e com
  flexão de gênero: "mecanica" acha "Mecânico" também, porque em português a
  flexão mais comum é a de gênero e ela é tratada.

  **O que continua em inglês é o valor, não a tela.** O select mostra "Oficina
  mecânica (154)" e envia "Auto repair shop" — porque é assim que o dado está
  gravado. Inverter os dois faria a tela aparecer filtrada e a lista vir vazia,
  sem erro nenhum; por isso o `nome` e o `rotulo` são campos separados na
  resposta da API, e o chip de filtro ativo mostra o português.

  **Uma palavra igual em português fica igual.** "Hotel" traduz para "Hotel", e
  está certo. O teste que garante que nenhum rótulo do filtro sai em inglês tem
  uma lista explícita dessas palavras — inventar "Pousada" para "Hotel" seria
  traduzir o produto errado, e teste que obriga a fazer isso ensina a fazer.

  **Testes:** 19 casos, e **7 mutações provadas** por
  `scripts/provar-mutacoes-categoria-pt.py` — desligar a substring em português,
  desligar a busca no valor gravado, devolver vazio em vez do original, desligar
  a flexão, desligar o `semAcento`, deixar termo vazio trazer tudo, e apagar uma
  tradução: todas reprovaram.

  Uma mutação **não reprovou na primeira rodada**, e foi o que valeu: ela
  mostrou que um passo de "tradução exata" que eu tinha escrito era **redundante**
  — o conjunto que ele produzia já era subconjunto do seguinte. O passo foi
  removido e o comentário que atribuía a ele aéri o de "filtrar só uma
  categoria" estava errado: quem segura a lista curta é o filtro ser por
  categoria, não a ordem dos passos.

  Suíte: **8.352 verdes**, `tsc`, lint e `lint:channels` limpos.

## [1.25.38] — 2026-10-13

### Corrigido

- **Arquivar o inbox não quebrava com 500 — `comando_da_conversa` é função** **A rota de arquivar o inbox escrevia um campo que não existe.** Ela mandava
  `comando_da_conversa: "encerrada"` no update, mas esse campo não é coluna: em
  `supabase/baseline.sql:17146` é a **função**
  `public.comando_da_conversa(c public.conversations)`, que o PostgREST resolve
  no `?select=`. Escrever nela dá `column does not exist`, e o arquivamento
  inteiro caía com 500 sem ter arquivado nada — em qualquer instalação, porque a
  rotina é a mesma em todas.

  Medido nesta instalação: `pg_proc` tem as duas funções, `pg_attribute` não tem
  a coluna.

  **O que torna isso enganoso:** `lib/database.types.ts` lista
  `comando_da_conversa` como campo da Row de `conversations`. Lista porque
  `supabase gen types` inclui função exposta pelo PostgREST no shape do schema —
  o PostgREST devolve a função como coluna virtual. Então o TypeScript aceita, o
  gerador concorda, e só o banco discorda. Conferir coluna lendo os tipos é o
  caminho natural, e está errado.

  **Por isso a defesa ficou em duas frentes.** Um teste de unidade proíbe a rota
  de escrever o nome e checa que ela escreve as três colunas que "zerar o inbox"
  significa. E um invariante pergunta ao Postgres de verdade: `pg_attribute`
  confirma que a coluna não existe, `pg_proc` confirma que as funções existem, e
  a função devolve um dos quatro valores do CHECK numa linha real.

  O teste de unidade tem uma asserção de vácuo de propósito: um `for` sobre lista
  vazia faz todo `expect` passar, então há um caso exigindo que a leitura das
  colunas ache colunas conhecidas. Sem ele, o teste passaria verde com o parser
  quebrado.

  **Efeito colateral em produção:** o inbox foi zerado com a mesma regra da rota
  (8 conversas arquivadas, 3 que já estavam fechadas preservadas, nenhuma
  não-lida), e o ato ficou registrado em `api_audit_log` com a nota de que foi
  SQL direto — a rota exige sessão autenticada.

## [1.25.37] — 2026-10-13

### Adicionado

- **Disparo em lote com simulação por padrão, e arquivamento do inbox** **A mesma mensagem para as empresas marcadas — e o plano antes do envio.**

  Em `/app/prospeccao` → Empresas, a barra de seleção ganha **"Enviar mensagem"**.

  **O botão de enviar só existe depois que a simulação voltou**, e vem escrito
  com o número dela: *"Enviar para 312 empresas"*. Não é etapa de confirmação: é
  o que segura a tela, porque enviar mensagem de WhatsApp é das poucas coisas em
  que o erro não aparece como erro — o número é banido e o dano só se vê semanas
  depois, como "não recebo mais mensagem".

  A simulação responde três perguntas: **quantos vão sair** (e quantos não, e por
  quê, um a um); quanto tempo leva no ritmo configurado; e se dá para enviar
  agora — isto é, se há número de WhatsApp conectado.

  Sem a terceira, o operador descobre que mandou 300 mensagens para lugar nenhum:
  com a sessão parada, o envio **não devolve erro** — joga a linha em `queued` e,
  no caminho humano, ninguém reagenda. Medido nesta instalação: 6 sessões de
  canal, todas em `STOPPED`, e a única real com `archived_at` preenchido.

  `dry_run` é `true` **no schema**, não na tela: quem chama tem que pedir o envio.

  **O ritmo faz parte do plano.** Mensagem fixa para centenas de números é o
  padrão que derruba um número, e o repositório já tem o gate que pega isso. Por
  isso o plano carrega cota do dia (padrão 50, teto 500) e intervalo entre
  envios (1,2s + jitter). O envio usa o intervalo que o plano prometeu — e não o
  espaçador fixo da automação, que faria a simulação mentir sobre o tempo.

  **Quem não recebe, e a tela diz o motivo:** pediu para não ser contatado ·
  bloqueado · **já é cliente** · pediu para parar (opt-out) · recusa registrada ·
  sem telefone · fixo ou país sem WhatsApp · já tem conversa aberta · recebeu
  mensagem há pouco · **cota do dia esgotada**.

  Duas decisões. A primeira: **"já é cliente" vem antes da canalização**,
  porque mandar oferta para quem já compra não pode aparecer como "sem WhatsApp".
  A segunda: **cota esgotada fica separado**, porque quem ficou fora por cota
  não é lead ruim — é lead para amanhã. Se a tela dissesse "não pode mandar", o
  operador descartaria.

  **Arquivar o inbox.** `POST /api/v1/conversations/arquivar-todas`, `manager`+
  e exigindo `{"confirmar": true}`. **Arquiva, não apaga:** sai das abas Fila,
  Minhas e Todas, zera as não-lidas, e o histórico continua para quando alguém
  perguntar o que foi mandado em outubro. Apagar para limpar a tela troca um
  problema pequeno por um que não tem volta.

  **Testes.** 32 do planejador, 9 do contrato, e **10 mutações provadas** por
  `scripts/provar-mutacoes-disparo.py` — desligar o opt-out, inverter o
  bloqueado, tirar o "já é cliente", ignorar a recusa registrada, abrir a cota em
  um, liberar envio sem sessão, mandar colado, ignorar a coluna de WhatsApp
  potencial, ignorar a regex de celular, deixar telefone nulo passar: todas
  reprovaram.

  Uma delas **falhou na primeira rodada** e foi o que valeu: o teste da coluna
  usava um telefone fixo, que a regex barrava sozinha — a coluna podia ser lida
  sem ser lida e o teste continuaria verde. O caso em que só a coluna barra foi
  acrescentado.

## [1.25.36] — 2026-10-13

### Corrigido

- **Mapa da prospecção clusteriza de verdade (Leaflet.markercluster)** **O mapa desenhava um marcador Leaflet por empresa — e são 4.734.** Era o
  travamento que o operador viu ao arrastar a lista.

  Pior: havia **duas** clusterizações rodando juntas no modo "marcadores".
  `clusterizar` (`lib/prospeccao/geo.ts`, grade por zoom) criava um marcador
  "falso" por célula, e esse marcador entrava no `markerClusterGroup` do Leaflet
  como se fosse **uma** empresa:

  ```
  4.734 pontos → clusterizar → ~300 células → Leaflet agrupa as células
               → o agregado contava células, não empresas
  ```

  A tela mentia sem quebrar build nem tipo. Agora:

  - **Modo "marcadores"** entrega a lista crua ao `markerClusterGroup`
    (`chunkedLoading`, `disableClusteringAtZoom: 17`, `maxClusterRadius: 70`) —
    proximidade geográfica real, zoom real, pontos só viram DOM quando o zoom
    pede.
  - **Modo "densidade"** continua usando `clusterizar`, onde o agregado serve
    para dimensionar o círculo, não para virar marcador.
  - O círculo do raio e o pino do centro foram para o **mapa**, não para a camada
    clusterizada: contariam como empresas no agregado.
  - O ícone do agregado é o disco escuro que a tela já usava, não o azul-claro
    padrão do plugin.

  A decisão de "quem agrupa" mora em `itensParaDesenho`
  (`lib/prospeccao/geo.ts`), com 5 testes — **mutação provada**: trocar a
  retorna por `clusterizar(...)` sempre reprova 3 deles.

## [1.25.35] — 2026-10-13

### Corrigido

- **Erro do Overpass com status 200 não pode virar "zero empresas"** O Overpass responde **HTTP 200 com um XML de erro** quando a instância recusa a
  consulta — `duplicate_query`, `timeout`, "server too busy". O parser aceitava
  esse corpo como se fosse resultado.

  O desfecho medido em 12/10/2026, na instalação real: uma varredura de 210
  células em Calmon terminou com `encontradas: 0 · novas: 0 · erros: 0` e status
  `completed`. Não existia empresa nenhuma porque o espelho estava recusando —
  mas nada disso era visível.

  O pior do modo de falha não é o zero, é o zero **sem erro**: o painel mostra
  "Encontradas 0 · Erros 0", indistinguível de "essa cidade não tem empresas". O
  operador conclui que o dado não existe, não que a fonte estava fora. É o
  mesmo silêncio que o arquivo de embedding descreve em `lib/ai/embeddings/chave.ts`:
  sintoma invisível que se disfarça de ausência de dado.

  Agora o corpo é inspecionado antes do parse: XML de erro vira exceção com o
  motivo que o espelho escreveu (`erroDoOverpass`), e a busca é marcada como
  `falhou` — com o motivo visível — em vez de completar com zero.

- **Mapa não cobre mais o modal, e a tela de Empresas ganha categoria, estado e data** **O mapa cobria a UI que abria sobre ele.** O Leaflet escreve z-index nos
  próprios panes — 400 na overlay, 600 nos marcadores, 800 no popup, 1000 no
  controle — e esses valores são em pixels, na MESMA pilha da página. O `Dialog`
  e o `Sheet` deste repo usam `z-50` (50), que é MENOR que qualquer pane: abrir a
  ficha de uma empresa deixava o mapa inteiro por cima do modal, e o popup por
  cima de tudo. O `isolate` na caixa do mapa cria um stacking context próprio — os
  z-index do Leaflet passam a valer só dentro dele.

  **Filtros que a tela não tinha, com o dado já gravado:**

  - **Categoria** — seletor com as categorias REAIS e a contagem de cada uma,
    vindas de `GET /prospects/categorias`. Não são as 83 subcategorias do Radar:
    aquelas são termos de busca em português, e o campo gravado é o rótulo da
    API do Google ("Auto repair shop", "Building materials store"). Um seletor
    com as 83 devolveria vazio para quase tudo.
  - **Busca por categoria passou a ser parcial** (`ilike` em vez de `eq`):
    assim "mecanica" traz "Auto repair shop" em vez de exigir a string exata.
  - **Estado** — campo de 2 letras, com o valor em maiúsculas.
  - **Prospectada há** — corta por `discovered_at`: hoje, 7, 30 ou 90 dias.

  Os três viram chip removível, e o contador de filtros ativos passou a contá-los
  — sem isso, um filtro aplicado ficava invisível depois de fechar "Filtros
  avançados".

## [1.25.34] — 2026-10-12

### Adicionado

- **Importação da nomenclatura federal pelo Siscomex** Uma segunda porta de importação do catálogo de NCM, além do CSV do IBPT que já
  existia. As duas convivem porque dão coisas diferentes: o IBPT traz a
  descrição do IBGE (boa para casar nome de produto) e o ICMS de cada estado; o
  Siscomex é a nomenclatura federal pura, com endpoint público e atualizada por
  ato.

  O que a fonte oficial entrega não serve como vem. O JSON traz a descrição de
  **um nível só** — o `28289011` vem como `"De sódio"`, sem nenhuma palavra que
  case com "ÁGUA SANITARIA" na tela. A descrição útil está no caminho até ele:

  ```
  28      Produtos químicos inorgânicos…
  2828    Hipocloritos; hipoclorito de cálcio comercial…
  28289011  De sódio
  ```

  "Hipocloritos" é exatamente o termo de água sanitária. Sem remontar a
  hierarquia, a fonte seria population de 10 mil linhas com zero acerto — e o
  sintoma seria o pior possível: tabela cheia, rota respondendo 200, nada
  preenchido.

  A remontagem não assume passo fixo porque a hierarquia é irregular (existem
  níveis de 5 e 7 dígitos): ela varre todos os prefixos do código e usa os que
  existem.

  Porta: `POST /api/v1/fiscal-ibpt/importar-siscomex` (manager+), recebendo o
  JSON no corpo como o `/importar` recebe o CSV. A importação não busca o
  arquivo sozinha: depender da rede de um terceiro tornaria a operação
  irreprodutível, e é preciso reimportar o mesmo arquivo quando algo der errado.

  Fonte: https://portalunico.siscomex.gov.br/classif/api/publico/nomenclatura/download/json

## [1.25.33] — 2026-10-12

### Corrigido

- **A chave de IA cadastrada pela tela agora liga o passe de NCM** A chave do Google cadastrada em **IA › Credenciais** não habilitava o passe de
  IA do botão "Completar NCM". O código lia só a chave da instalação (o
  `GEMINI_API_KEY` do `.env`) e mais nada — ou seja, quem cadastrava a chave pela
  tela via o nome dela na lista, com a validação em dia, e o recurso continuava
  desligado.

  É o mesmo defeito que a base de conhecimento já teve com a OpenAI, e que a
  própria tela promete não repetir: oferecer uma chave que o motor ignora.

  Agora o passe de NCM resolve a chave na ordem do mais específico ao mais
  genérico: primeiro a credencial Google da organização (ativa e validada), depois
  a chave da instalação. Com mais de uma chave Google ativa, vale a mais antiga —
  e a tela avisa qual está em uso e quantas existem, porque o desempate
  silencioso faria o dono achar que a chave nova está valendo.

  A tela de produtos passou a dizer qual chave o passe usou (ou que não houve
  chave e o lote foi só por regra), para ninguém descobrir por que a IA não liga
  só rodando o lote e olhando o resultado.

- **O assistente interno passa a ser configurável em IA › Provedores** O assistente interno (`/api/v1/assistente/chat`) resolvia o modelo por um
  propósito — `assistente` — que **não estava no registro de pontos de IA**. Três
  consequências, todas silenciosas:

  - A tela de provedores não oferecia o ponto, então ninguém conseguia apontá-lo
    para uma credencial.
  - A API recusava a configuração com `ponto_desconhecido`.
  - Sem binding, o assistente caía no modelo padrão da instalação, ignorando as
    credenciais cadastradas pela tela.

  Medido em 12/10/2026 na instalação real: a chave do Google estava cadastrada,
  ativa e validada, e o assistente seguia chamando `anthropic/claude-sonnet-5`
  pelo OpenRouter — porque nada o ligava àquela chave.

  Agora `assistente` está no registro, com a exigência de tools declarada (é o
  que separa "responde" de "faz"), então a tela passa a oferecer e a API passa a
  aceitar a configuração.

  O teste de completude ganhou a entrada do ponto. Ele não pegaria sozinho: o
  assistente não passa pelo seam, então não há `purpose: 'x'` literal para a
  varredura encontrar — sem a entrada explícita ele continuaria invisível, que é
  como passou despercebido até agora.

## [1.25.32] — 2026-10-12

### Adicionado

- **Pedido offline no celular, com envio automático ao voltar o sinal** O vendedor sem área de cobertura agora captura o pedido no celular mesmo assim:
  escolhe o cliente e os produtos do catálogo já baixado, confere o total e salva
  na fila do aparelho — cada pedido com um número provisório para acompanhar.

  Quando o sinal volta e o sistema é aberto, tudo o que estava na fila é enviado
  sozinho, na ordem em que foi capturado. O número definitivo da empresa aparece
  no lugar do provisório. Se o servidor recusar algum item (crédito, preço ou
  estoque), ele fica marcado com o motivo para ser resolvido — nunca some em
  silêncio.

  O catálogo de produtos e clientes é baixado com um toque quando há internet, e
  a tela mostra há quantos dias ele foi atualizado — preço antigo pode ser
  recusado no envio, e quem vende precisa saber disso antes de prometer.

  Detalhe técnico para quem opera: o envio usa uma chave que impede o pedido
  duplicado quando a conexão cai no meio da transmissão. Sem ela, cada retry
  criaria um pedido novo igual ao anterior.

## [1.25.31] — 2026-10-12

### Adicionado

- **Desempate do NCM por IA (Gemini) no preenchimento em lote** O botão "Completar NCM" ganhou um passe de IA na zona cinzenta. Onde o
  casamento por regra é duvidoso (empate ou nota abaixo do limiar), o produto
  vai para o Gemini escolher entre os candidatos que a própria regra separou.

  A IA NÃO escolhe o código: ela recebe a lista de candidatos e a resposta só é
  aceita se o código vier de dentro dela. Fora da lista é invenção — e NCM
  inventado em nota é autuação, então a resposta é descartada.

  Só o nível mais alto de confiança grava sozinho: quando a IA escolhe o mesmo
  primeiro colocado da regra com confiança alta, dois sistemas independentes
  dizendo a mesma coisa. Discordância, confiança baixa ou falha de rede vão
  para revisão humana — com a opinião da IA anexada no item, para acelerar
  quem revisa em vez de substituir a revisão.

  Sem chave do Gemini configurada (`GEMINI_API_KEY`, gratuita no Google AI
  Studio) nada muda: o lote usa só a regra e o resto continua indo para revisão.
  Cada falha vira "vai para revisão", nunca "aplica qualquer coisa".

- **Completar o NCM dos produtos em lote** Um botão novo na tela de produtos preenche o NCM de tudo que está sem código
  de uma vez: para cada produto, o sistema compara o nome com a tabela oficial
  do IBPT e grava sozinho só quando o casamento é certo e sem empate. O resto
  volta listado para revisar na edição de cada produto, que já mostrava
  sugestão individual.

  Sem a tabela do IBPT importada (Notas → IBPT), o botão explica em vez de
  rodar e devolver zero em silêncio. Tudo que a máquina preenche fica marcado
  como sugerido, separado do que foi digitado à mão.

- **Nome de exibição editável na tela de Equipe** O nome que a Equipe lista, o inbox mostra e a assinatura usa agora pode ser
  alterado na própria tela de Equipe, por quem administra. É um nome só para
  todos os lugares: trocar aqui troca na assinatura junto.

  Vale para o caso comum que motivou: conta criada sem nome, que assinava com
  o começo do e-mail. Dois toques e a assinatura sai com o nome certo.

## [1.25.30] — 2026-10-11

### Adicionado

- **Laboratório do agente e Raio-X do site do prospect** **Laboratório.** Seis clientes simulados testam a campanha antes dela falar
  com gente de verdade: o decidido, o perguntão de preço, o irritado, o que
  pergunta o que não sabemos, o que exige humano e o que escreve errado. A
  conversa roda em sandbox — nada é enviado — com o mesmo gerador de mensagem
  da produção, e um juiz dá nota de 0 a 100 com os achados e a evidência. O
  histórico mostra se a mudança na campanha melhorou ou piorou a nota.

  **Raio-X do site.** Na ficha do prospect, um botão analisa o site: ele abre a
  página e verifica se existe, se tem HTTPS, se funciona no celular, se é rápido
  e se tem WhatsApp e contato à mostra. O resultado entra na prioridade da fila —
  um site cuidado conta mais do que um endereço que não abre.

- **Ramal do atendente com assinatura visível para o cliente** Cada membro da equipe agora tem um ramal — Faturamento, Vendas, Expedição —
  definido na tela de Equipe. A transferência de conversa entre atendentes já
  existia e continua igual.

  O que muda para o cliente: toda mensagem escrita por uma pessoa termina com
  quem escreveu, como "Bill Higiene e Limpeza - Faturamento Ana". Mensagens do
  robô e automáticas não levam assinatura. Quem ainda não tem ramal definido
  continua enviando normalmente, sem assinatura.

## [1.25.29] — 2026-10-10

### Corrigido

- **Importar da SEFAZ mostra o erro nomeado em vez de "sidecar inalcançável"** Três defeitos pequenos que juntos quebravam o botão Importar sem dizer o porquê:

  **O sidecar montava o config com a chave errada.** A biblioteca fiscal exige
  `schemes` no plural; o código mandava `scheme` no singular e a validação
  derrubava tudo antes de falar com a SEFAZ.

  **Exceção fora do try virava página de erro.** Quando a montagem falhava, o
  PHP devolvia HTML em vez de resposta, e o aplicativo traduzia isso como
  "sidecar inalcançável" — apontando para rede quando o problema era
  configuração. Agora a falha volta nomeada com o motivo.

  **A UF faltante não era pedida.** A biblioteca exige a sigla do estado, e a
  tela só pedia CNPJ e certificado. Agora a verificação pede os três de uma vez,
  em português, antes de chamar a SEFAZ.

## [1.25.28] — 2026-10-10

### Corrigido

- **Importar notas da SEFAZ não exige mais provedor de emissão** O botão "Importar" respondia com erro em instalações que tinham certificado
  válido só porque o provedor fiscal não era o de emissão. Baixar notas da SEFAZ
  não é emitir: a consulta autentica pelo certificado e filtra pelo CNPJ, e
  nada além disso entra na chamada.

  Agora a verificação prévia pede só o que o download usa — CNPJ, certificado e
  senha — e diz exatamente qual dos três falta. Quem já tinha o certificado
  instalado passa a importar sem mexer em mais nada.

## [1.25.27] — 2026-10-10

### Corrigido

- **A correção da reabertura chega à instalação que já existe** Correção de um erro de entrega: a correção pronta na versão anterior só existia
  na pasta de migrações, que o atualizador da instalação não executa — ele
  reaplica o esquema base. Por isso a coluna nova nunca chegava e a correção não
  funcionava.

  O acréscimo ao esquema base leva a mesma correção para quem já está em
  produção: fechar um aviso que continua valendo reabre o mesmo registro em vez
  de criar outro a cada verificação.

## [1.25.26] — 2026-10-10

### Corrigido

- **Três problemas que só apareciam com os dados reais da instalação** **Fechar um alerta não resolvia e o aviso voltava.** Um item marcado como tratado
  que continuava valendo era registrado de novo a cada verificação — a cada dez
  minutos. Além de encher a tela, a pessoa fechava o aviso e ele voltava, e a lição
  que fica é que não adianta fechar nada.

  **O aviso de pedido fora da carga nunca aparecia.** A comparação de cidade olhava o
  endereço do cliente em vez do endereço de entrega do pedido — e o mesmo cliente pode
  receber em outro lugar. Onde as duas informações existiam, a rotina não comparava as
  cidades certas; onde o endereço de entrega estava preenchido, ela passava a comparar.

  **O aviso de nota fiscal pendente apontava para o problema errado.** Ele dizia que
  faltava configurar o provedor, mas o que impedia a emissão era o cadastro do
  emitente incompleto. Quem seguia a indicação arrumava o provedor e a emissão
  continuava barrada, sem explicação.

  Agora o aviso lista tudo o que falta de uma vez, na ordem em que cada item
  libera o próximo, e diz onde cada informação é obtida.

## [1.25.25] — 2026-10-10

### Adicionado

- **O Meu Dia passa a avisar sobre nota pendente, carga incompleta e vencimento** O Meu Dia ganhou três avisos que antes só existiam na cabeça de quem atendia:

  **Nota fiscal pendente** — pedidos marcados como "é com NF" que ainda não têm nota
  emitida. Quando a instalação não tem provedor que confirme emissão, o aviso diz
  isso em vez de afirmar que a nota não saiu.

  **Pedido fora da carga** — quando uma carga atende uma cidade e fica outro pedido
  da mesma cidade de fora, aparece no dia seguinte. É um aviso, não uma cobrança: a
  cidade em comum é sinal, não prova.

  **Vencimento** — aviso preventivo no 30º dia do prazo de 45 dias, e o aviso
  normal perto do vencimento. Pedido sem nota emitida continua sem data — o valor
  nasce quando a nota é emitida, nunca antes.

  Quem paga e o que fica pendente aparece nos três lugares ao mesmo tempo, e um só
  registro: resolver em um resolve nos outros.

### Corrigido

- **A IA de prospecção parou de continuar atendendo** A IA de prospecção mandava a primeira mensagem e depois seguia atendendo como se
  fosse o atendente humano. Agora, assim que o cliente responde mostrando interesse,
  a IA se cala e a conversa vai para a equipe.

  O sistema continua de pé para o resto do atendimento, e o CRM guarda o que
  mandou, quando, por qual canal, para quem e o que respondeu — nada se perde.

  Quem não teve interesse não vê mudança: a IA não se cala por uma resposta de
  "boa tarde", e recusa explícita ("não tenho interesse") não conta como interesse.

## [1.25.24] — 2026-10-09

### Corrigido

- **O instalador não encontrava o banco em installs próprios** Em instalações com Supabase próprio, o script de atualização não conseguia falar
  com o banco: o nome do banco aparece dentro da string de conexão como se fosse
  um endereço de internet, e o programa temporário usado para falar com ele não
  conhecia esse nome.

  O passo de atualização do banco não era executado, e aparecia um aviso. Pior: o
  script de restauração — justamente o usado quando o banco quebrou — falhava com
  um erro que não parecia com "não consegui restaurar", e o arquivo de backup
  continuava inteiro sem ter sido restaurado.

  Agora todos os scripts que falam com o banco entram no container dele quando o
  banco é um container, e sobem um programa temporário só quando o endereço é
  público (Supabase na nuvem). Os dois caminhos já existiam e já eram testados; o
  que faltava era os scripts usarem.

  Quem já instalou recebe a correção na atualização normal: o script faz backup
  antes de mexer em qualquer coisa, e não há passo manual.

## [1.25.23] — 2026-10-09

### Corrigido

- **Dois testes que pararam de descrever a tela** A verificação automática falhou em dois passos depois da tela mudar, e a causa
  não era defeito: eram os testes que descreviam a versão antiga das telas.

  O caminho do certificado passou a ser somente leitura, porque quem escreve o
  caminho é o servidor e não a pessoa. O teste ainda tentou digitá-lo e ficou
  esperando.

  O botão de criar carga mostra entre parênteses quantos pedidos estão marcados.
  O teste exigia o nome sem esse número, que só aparece quando nada está
  marcado — ou seja, quando o botão não faz nada.

  Nada mudou para quem usa o sistema.

## [1.25.22] — 2026-10-09

### Adicionado

- **O serviço que conversa com a SEFAZ entra no conjunto de serviços** O serviço que emite a nota fiscal na SEFAZ nunca foi executado nesta instalação.
  Ele era mantido fora do conjunto de serviços, com a instrução de subir à mão — e
  essa subida nunca aconteceu.

  Agora ele é um serviço do conjunto, como os outros: sobe junto, volta sozinho
  depois de reinício da máquina, e é Health-checkado. O certificado é montado
  **somente para leitura**, e o serviço não tem porta exposta — ele só responde
  na rede interna e exige uma senha.

  O caminho do certificado também foi corrigido. O serviço exigia o caminho
  completo do arquivo e o sistema mandava só o nome; o resultado seria a nota ser
  recusada sem dizer que o caminho estava errado.

  A emissão continua desligada por enquanto: ainda falta a Inscrição Estadual do
  emitente e a troca do provedor para o emissor oficial. A tela mostra o que falta.

### Corrigido

- **A Agenda não abre mais com aviso de erro** Ao abrir a Agenda, aparecia um aviso vermelho dizendo que a disponibilidade do
  responsável ainda não estava configurada.

  A informação estava certa e o aviso, errado: quem-configura é um estado normal,
  não uma falha. Quem abriu a Agenda no primeiro dia de uso viu um aviso vermelho
  antes de qualquer pedido.

  Agora a Agenda mostra essa situação na cor de aviso, com a explicação de onde
  configurar. O mesmo vale para os outros dois casos de aviso que jáexistiam
  prontos no sistema, mas que nunca eram usados.

  Para encontrar isso foi preciso abrir a tela em produção: a suíte de testes
  passava sem perceber.

## [1.25.21] — 2026-10-09

### Corrigido

- **A evidência do certificado passou a mostrar o certificado** A verificação do envio do certificado digital passava, mas a imagem gravada
  registrava a tela ainda carregando, e depois o topo da página — que mostra o
  título e o aviso de teste, e não o certificado.

  A imagem agora é tirada depois de a tela confirmar o texto e o valor do campo, e
  com a rolagem até a seção do certificado. É a prova de que o arquivo foi
  gravado, e não de que a página abriu.

## [1.25.20] — 2026-10-09

### Corrigido

- **A tela parou de negar o certificado que estava no servidor** Depois de o certificado passar a ser enviado de verdade, a tela continuava
  avisando que não havia certificado — mesmo com o arquivo gravado no servidor e
  o envio confirmado.

  O motivo era a tela e a consulta usarem cada uma a sua conferência, e só a
  consulta ter sido atualizada. A tela de Notas lê a configuração direto do banco,
  sem passar pela rota, e por isso recebia a resposta incompleta.

  A conferência agora é feita em um único lugar, usado pelas duas. Um teste
  verifica que ela está nesse lugar único, porque duas cópias de uma regra é como
  elas divergem sem ninguém perceber — foi o que aconteceu aqui, e o que já tinha
  acontecido antes com o caminho do certificado, escrito à mão em três arquivos.

  Cada empresa tem a sua pasta: em uma instalação com mais de uma empresa
  cadastrada, uma não sobrescreve o certificado da outra.

## [1.25.19] — 2026-10-08

### Corrigido

- **O certificado passou a ficar guardado por empresa** Depois de passar a ser enviado de verdade, o certificado era gravado num único
  arquivo compartilhado por toda a instalação. Em uma instalação com mais de uma
  empresa cadastrada — e esta tem — uma segunda empresa que enviasse certificado
  sobrescreveria o da primeira, e a primeira passaria a assinar com o certificado
  errado.

  Agora cada empresa tem a sua pasta, e o caminho é montado a partir da sessão de
  quem enviou, nunca a partir de um valor vindo do banco.

  A tela também passou a mostrar o caminho que o servidor gravou, em vez do nome
  do arquivo que estava no computador de quem enviou — são nomes diferentes de
  propósito, e a tela não pode discordar do servidor sobre o próprio estado.

## [1.25.18] — 2026-10-08

### Corrigido

- **O backup do banco passava a ser salvo vazio, sem avisar** O backup diário do banco falhava e escrevia mesmo assim um arquivo — vazio. A
  pasta de backups mostrava arquivos de 20 bytes, que é um arquivo comprimido sem
  nenhum conteúdo dentro, e a tela confirmava "banco: 20" como se estivesse tudo
  certo.

  Na medição, cinco backups seguidos estavam vazios. Nenhum deles serviria para
  restaurar nada, e nada indicava o problema.

  O motivo era o mesmo que já affects as consultas ao banco nesta instalação: o
  nome do banco só existe dentro da rede de contêineres, e o backup subia um
  contêiner temporário fora dessa rede. A conexão falhava e o erro ficava perdido
  no meio do comando.

  Agora o backup usa o mesmo caminho que as demais consultas — dentro do contêiner
  do banco, quando o banco é um contêiner — e, antes de dar o backup por bom,
  confere que o arquivo tem conteúdo. Um arquivo vazio é recusado com erro claro e
  não é guardado, para não dar a impressão de que existe uma cópia.

  Foi acrescentado também um aviso no capítulo de operação do manual sobre como
  confirmar que o backup tem conteúdo.

## [1.25.17] — 2026-10-08

### Corrigido

- **O certificado digital passa a ser enviado de verdade** Na tela de configuração fiscal havia um botão para escolher o certificado
  digital. Escolhido o arquivo, o sistema anotava o nome dele e mostrava tudo como
  configurado — mas o arquivo em si nunca era enviado: saía do computador de quem
  configurou e não chegava ao servidor.

  Na medição, a instalação tinha o nome de um certificado gravado e nenhum arquivo
  de certificado em toda a máquina. Nada avisava.

  Agora o arquivo é enviado e fica gravado no servidor, e a tela passa a dizer a
  verdade: mostra "certificado gravado" só quando o arquivo existe, e avisa
  quando não existe. O caminho do certificado também deixou de ser um campo em
  que se escreve — quem define é o envio do arquivo.

  O certificado é guardado em uma pasta protegida do servidor, fora do
  armazenamento público, e os arquivos aceitos são verificados no servidor: um
  arquivo com outro formato, mesmo que renomeado para `.pfx`, é recusado com
  explicação.

  Isso deixa a emissão de nota pronta para o próximo passo, que é configurar o
  serviço que fala com a SEFAZ.

## [1.25.16] — 2026-10-08

### Corrigido

- **Os pedidos passam a ter vendedor, e o nome aparece na tela** Um pedido criado na tela não ficava com o nome de quem criou. Com isso, o filtro
  por vendedor não filtrava nada e o nome não aparecia no PDF do pedido, mesmo que
  o sistema tivesse o campo pronto.

  Medido antes da correção: dos 10.769 pedidos da instalação, nenhum tinha
  vendedor registrado.

  Agora:

  - pedido feito na mão fica com o nome de quem criou;
  - pedido que entra pelo WhatsApp, pela IA ou pelo portal B2B continua sem dono,
    porque não foi uma pessoa que vendeu;
  - o filtro por vendedor mostra o nome da pessoa, e não um código interno;
  - o nome passa a sair no PDF do pedido.

  Pedidos que já existiam continuam como estão — este recurso vale para os novos.
  Para o histórico, é preciso atribuir o vendedor a partir de quem criou cada um.

## [1.25.15] — 2026-10-08

### Corrigido

- **A busca de pedidos para montar a carga passa a ser verificada na tela** A busca para achar o pedido que vai embarcar foi entregue, mas a primeira
  entrega não trazia a ligação com a tela: o programa avisava que a busca estava
  disponível e não havia campo para digitar.

  Agora a entrega passa por uma verificação que semeia pedidos de verdade, digita
  na busca e exige o campo na tela. É essa verificação que teria barrado a
  entrega anterior, porque ela passava com a tela desconectada da busca.

  A verificação também limpa os pedidos que cria, para não deixar a lista de
  embarque suja para o uso real.

## [1.25.14] — 2026-10-08

### Corrigido

- **A busca de pedidos para montar a carga não aparecia na tela** A busca para achar o pedido que vai embarcar foi anunciada na versão anterior,
  mas o campo não apareceu na tela: a versão subia, os pedidos apareciam na fila e
  não havia onde digitar.

  O motivo foi uma entrega incompleta — a parte que faz a comparação do texto
  havia sido publicada, e a ligação dela com a tela não.

  A busca funciona por número do pedido, nome do cliente, cidade e CNPJ, com ou
  sem acento. Os pedidos já marcados continuam sempre visíveis, mesmo com a
  busca apertada.

## [1.25.13] — 2026-10-08

### Adicionado

- **Busca de pedidos para montar a carga** Ao preparar uma nova carga, a lista de pedidos para embarcar não tinha busca:
  era preciso rolar e ler item por item até achar o pedido certo.

  Agora há um campo de busca na tela de nova carga. Ele encontra o pedido pelo
  número, pelo nome do cliente, pelo CNPJ ou CPF e pela cidade.

  A busca funciona com ou sem acento: o sistema guarda "São Paulo" e a pessoa
  digita "sao paulo" no celular, e o pedido é encontrado do mesmo jeito.

  Os pedidos já marcados ficam sempre visíveis, mesmo com a busca apertada. Sem
  isso, os pedidos escolhidos sumiriam da tela durante a busca e a carga seria
  montada sem a pessoa perceber o que tinha marcado.

## [1.25.12] — 2026-10-08

### Corrigido

- **Importar notas da SEFAZ deixa de aparecer como falha do sistema** Ao pedir para importar notas da SEFAZ, aparecia um erro vermelho na tela.

  A instalação não transmite notas para a SEFAZ — as notas são emitidas apenas
  dentro do sistema — e a mensagem estava certa: não havia o que importar. O que
  estava errado era o aviso: uma situação de configuração da instalação era
  mostrada com a cor de algo que quebrou, e o motivo ficava escondido.

  Agora a situação é mostrada na cor de aviso, com a explicação de que a SEFAZ não
  está configurada. Falhas reais da SEFAZ continuam aparecendo em vermelho, para
  não se confundirem com a configuração.

  Esta distinção vale também para as outras duas operações fiscais que passavam
  pelo mesmo caminho: exportar os XMLs e cancelar uma nota.

## [1.25.11] — 2026-10-08

### Corrigido

- **As fotos enviadas aparecem na lista de produtos** Depois de passarem a vir junto com a lista, as imagens ainda não apareciam: as
  fotos enviadas pelo próprio sistema ficam guardadas em disco no servidor, e a
  lista tentava buscá-las no serviço de arquivos, que não as conhece.

  Agora as fotos guardadas em disco são servidas pelo caminho certo, e aparecem
  na lista. A regra que decide qual caminho usar ficou em um único lugar, em vez
  de repetida em três arquivos — que era como as versões divergiam sem ninguém
  perceber.

## [1.25.10] — 2026-10-08

### Corrigido

- **As fotos do catálogo aparecem de verdade na lista** As imagens dos produtos foram trazidas para a tela, mas chegavam vazias: a
  lista abria completa, sem nenhuma foto, e o problema se repetia em toda linha.

  O motivo era uma regra de segurança que vale no caminho da tela e não valia no
  caminho da página: a lista de fotos era lida com as permissões de quem estava
  conectado, e a página não enxergava essa tabela. A consulta passou a usar a
  permissão do servidor, mantendo a verificação de que as fotos são da mesma
  empresa de quem está pedido.

## [1.25.9] — 2026-10-08

### Corrigido

- **A busca de empresas volta a encontrar resultados** A busca de empresas ficava parada em "Progresso 0%", sem encontrar nada e sem
  mostrar erro, mesmo com o resto do sistema funcionando.

  O serviço público de mapas que responde a essas buscas estava indisponível, e o
  sistema insistia no mesmo serviço em vez de tentar os outros. Agora ele passa
  para o próximo serviço quando um deixa de responder, e foi incluído um serviço
  reserva que está no ar.

## [1.25.8] — 2026-10-08

### Corrigido

- **As fotos dos produtos aparecem junto com a lista, sem piscar** A lista de produtos aparecia primeiro sem nenhuma foto, e as imagens só
  apareciam alguns segundos depois, quando a página já estava aberta. Parecia que
  o sistema estava quebrado, mesmo estando certo.

  Agora as fotos são preparadas junto com os produtos, antes de a página ser
  desenhada. A lista aparece completa de primeira, e o trabalho foi tirado do
  navegador — o que também deixa a tela mais leve de carregar.

- **Aba Radar deixa de dar erro ao listar clientes inativos** A aba Radar mostrava um erro ao abrir a lista de clientes que pararam de
  comprar, mesmo com o sistema funcionando normalmente.

  O motivo era o tamanho da pergunta: a lista de clientes ia inteira em um único
  pedido ao banco de dados. Quando passava de certo tamanho, o banco recusava por
  limite de tamanho e a tela recebia um erro genérico, sem dizer o que era.

  A lista agora é dividida em partes menores, e cada parte é buscada por conta
  própria.

## [1.25.7] — 2026-10-08

### Corrigido

- **As telas abrem mais rápido ao navegar pelo menu** Navegar pelo menu lateral demorava alguns segundos para a tela ficar pronta.
  Ao clicar em um destino, o sistema baixava antecipadamente o conteúdo de todas
  as telas do menu, mesmo as que ninguém ia abrir — mais de trinta arquivos e uma
  espera de quase quatro segundos.

  Agora cada tela é carregada quando é pedida, e a navegação corresponde ao tempo
  real de abrir a tela.

## [1.25.6] — 2026-10-08

### Corrigido

- **O assistente do inbox volta a responder mensagens** O assistente automático estava ligado, mas não processava nada desde o dia em
  que a instalação foi mudada para a própria máquina. A tela continuava mostrando
  o robô como ativo e nenhuma mensagem era respondida.

  O motivo era um gerador de documentos: o trecho do sistema que monta o arquivo
  de dados do titular era carregado junto com o registro dos processadores
  automáticos, e esse arquivo não abria nesse ambiente. Quando o registro inteiro
  caía, caíam juntos o assistente do inbox, os retornos programados e as
  automações. As conversas que estavam em processamento ficaram travadas.

  Agora o documento só é carregado quando alguém pede a exportação, e o registro
  dos processadores sobe de pé — o assistente do inbox, os retornos e as
  automações voltam a processar. As conversas presas foram liberadas.

## [1.25.5] — 2026-10-08

### Corrigido

- **O painel inicial deixa de levar vários segundos para abrir** O painel inicial demorava vários segundos para mostrar os números, e em alguns
  momentos voltava vazio porque o aplicativo era reiniciado no meio do
  carregamento.

  A causa era a forma como as datas eram convertidas para o calendário: a cada
  linha de pedido o sistema criava um novo conversor, em vez de reaproveitar o
  mesmo. Com muitos pedidos isso consumia o espaço de memória do aplicativo e o
  servidor era reiniciado enquanto a página ainda carregava.

  Os números agora são calculados reaproveitando o conversor, e o painel abre
  com os valores.

## [1.25.4] — 2026-10-08

### Corrigido

- **As fotos dos produtos voltam a aparecer no catálogo** As imagens dos produtos estavam cadastradas e continuam no banco, mas a coluna
  de fotos aparecia vazia na tela do catálogo. Nada indicava a causa: todas as
  consultas respondiam normalmente.

  O motivo era o pedido da imagem. O aplicativo pedia as fotos por um endereço de
  serviço que só existe na versão hospedada do Supabase; em uma instalação própria
  esse endereço não existe e a imagem não carregava. Agora o aplicativo usa o
  arquivo como ele está, e a imagem aparece.

  Enviar uma foto nova também passa a funcionar em instalações próprias.

## [1.25.3] — 2026-10-08

### Corrigido

- **As fotos dos produtos aparecem na tela do catálogo** As imagens que já estavam cadastradas sumiam da lista de produtos: a tela
  carregava os dados, mas não mostrava nenhuma foto. Ao enviar uma foto nova,
  também aparecia um erro — a pasta onde as imagens são guardadas ficava
  pertencente a outro usuário do sistema e o aplicativo não conseguia escrever
  nela.

  Agora as fotos aparecem como devem, e o envio de novas fotos funciona.

## [1.25.2] — 2026-10-08

### Corrigido

- **Lote de fotos dos produtos deixa de devolver erro 500** A tela de catálogo pede as fotos de toda a lista em uma única chamada. Com
  centenas de produtos, essa chamada ultrapassava o limite de tamanho de URL do
  serviço de dados e a tela recebia erro 500. Agora a consulta é feita em partes,
  e um teste novo garante que nenhuma delas fique grande demais.

## [1.25.1] — 2026-10-08

### Corrigido

- **Fotos da lista de produtos não quebram mais a página no navegador** A tela de catálogo buscava as fotos de cada produto em uma requisição
  separada. Com centenas de produtos, a rajada derrubava o serviço de
  autenticação e o navegador recebia 401 mesmo com a sessão válida. Agora a
  lista inteira vem em uma única chamada, e os identificadores vão no corpo da
  requisição — mandá-los na URL passava de 18 KB e quebrava a conexão HTTP/2,
  levando junto as outras chamadas da tela.

## [1.25.0] — 2026-10-07

### Adicionado

- **SPED com Bloco H (estoque por entradas e saídas) e arquivo editável** O arquivo EDF ICMS/IPI mensal (SPED Fiscal) agora inclui o Bloco H
  (inventário): por produto, o saldo = entradas das notas de compra (positivas)
  menos saídas das notas autorizadas. O arquivo gerado passou a aparecer em uma
  caixa de texto editável na tela de SPED, para ajustes manuais antes do
  download.

### Corrigido

- **Fotos de produtos passam a usar thumbnails otimizados** A foto de capa do produto agora cai no endpoint `/storage/v1/render/image/public/...` do Supabase (width=96, quality=70) em vez de baixar o arquivo original (até 2 MB), reduzindo o tempo até a primeira imagem visível na lista de produtos.

## [1.24.0] — 2026-10-07

### Adicionado

- **SPED com Bloco H (estoque por entradas e saídas) e arquivo editável** O arquivo EDF ICMS/IPI mensal (SPED Fiscal) agora inclui o Bloco H
  (inventário): por produto, o saldo = entradas das notas de compra (positivas)
  menos saídas das notas autorizadas. O arquivo gerado passou a aparecer em uma
  caixa de texto editável na tela de SPED, para ajustes manuais antes do
  download.

### Corrigido

- **Fotos de produtos passam a usar thumbnails otimizados** A foto de capa do produto agora cai no endpoint `/storage/v1/render/image/public/...` do Supabase (width=96, quality=70) em vez de baixar o arquivo original (até 2 MB), reduzindo o tempo até a primeira imagem visível na lista de produtos.

## [1.23.0] — 2026-10-07

### Adicionado

- **SPED com Bloco H (estoque por entradas e saídas) e arquivo editável** O arquivo EDF ICMS/IPI mensal (SPED Fiscal) agora inclui o Bloco H
  (inventário): por produto, o saldo = entradas das notas de compra (positivas)
  menos saídas das notas autorizadas. O arquivo gerado passou a aparecer em uma
  caixa de texto editável na tela de SPED, para ajustes manuais antes do
  download.

### Corrigido

- **Fotos de produtos passam a usar thumbnails otimizados** A foto de capa do produto agora cai no endpoint `/storage/v1/render/image/public/...` do Supabase (width=96, quality=70) em vez de baixar o arquivo original (até 2 MB), reduzindo o tempo até a primeira imagem visível na lista de produtos.

## [1.22.0] — 2026-10-06

### Adicionado

- **SPED com Bloco H (estoque por entradas e saídas) e arquivo editável** O arquivo EDF ICMS/IPI mensal (SPED Fiscal) agora inclui o Bloco H
  (inventário): por produto, o saldo = entradas das notas de compra (positivas)
  menos saídas das notas autorizadas. O arquivo gerado passou a aparecer em uma
  caixa de texto editável na tela de SPED, para ajustes manuais antes do
  download.

## [1.21.1] — 2026-10-06

### Corrigido

- **A barra de ferramentas das notas fiscais aparece mesmo sem nota** A barra de ferramentas da tela de NF-e (Emitir nota, Exportar CSV, Importar
  histórico do SEFAZ, NSU, modelo, Exporta XMLs, busca e filtros de período e
  status) ficava dentro do ramo que só renderizava quando existia ao menos uma
  nota fiscal.

  Medido em produção em 06/10/2026: as tabelas fiscais estavam todas com zero
  linhas, então a tela caía no estado vazio e escondia a barra inteira — os
  botões eram invisíveis não por permissão nem por versão, mas porque não havia
  nota nenhuma para exportar ou filtrar. Quem olhava a tela não tinha como
  saber que as ferramentas existiam.

  A barra agora renderiza sempre. O condicional passou a decidir só o corpo:
  sem nota (estado vazio), sem resultado de filtro, ou a tabela.

## [1.21.0] — 2026-10-06

### Adicionado

- **O healthcheck confere se a versão está bem fixada** O diagnóstico ganhou uma seção "Âncora de versão (drift)", com cinco checagens:
  a tag da imagem no `.env` (recusando canais móveis como `main`, `latest` e
  `stable`), se as três imagens estão na mesma tag, se há branch local no
  repositório, se há mais de um remote e se o HEAD está solto numa tag publicada.

  Medido numa VPS real em 06/10/2026: o `.env` saiu de `:1.20.2` para `:main` às
  22h15 e o site foi trocado sozinho às 00h48, sem ninguém pedir — `:main` é
  reconstruída a cada merge, então quem aponta para ela instala o topo do
  repositório sobre o banco da versão instalada. Na mesma noite o repositório
  ficou com quatro branches locais (uma 239 commits atrás da remota) e dois
  remotes para a mesma URL, e nada disso aparecia em lugar nenhum.

## [1.20.2] — 2026-10-05

### Alterado

- **O alerta de orçamento de IA não assina mais com o nome do produto** O e-mail de aviso de orçamento de IA saía com o assunto `Alerta IA: orçamento
  atingiu X% — DeskcommCRM`. Numa instalação self-host isso é o nome de outra
  empresa na cara de quem recebeu o aviso.

  O assunto passa a assinar com a organização sobre a qual o alarme disparou
  (`orgName`) e, quando esse campo vem vazio, sai sem assinatura nenhuma — silencioso
  é melhor do que mentir sobre quem escreveu.

  Era a última dívida da catraca de marca (`tests/unit/branding.test.ts`), que fica
  agora zerada: o gate que tranca o conjunto pelo nome passou a esperar o vazio, de
  modo que a dívida não reapareça trocando de arquivo.

## [1.20.1] — 2026-10-05

### Alterado

- **A logo da barra lateral ficou maior e no meio** A marca que o dono da instalação sobe pelo painel aparecia pequena demais e
  encostada na esquerda da barra lateral. A arte foi de `h-7` (28px) para `h-10`
  (40px) e a barra de `h-14` (56px) para `h-16` (64px), com a largura máxima
  subindo de 10rem para 13rem — era ela que segurava marcas mais largas que a
  barra antiga comportava.

  O cabeçalho deixou de alternar entre `justify-start` e `justify-center`
  conforme o estado colapsado: agora é sempre centrado, e o `<img>` ganhou
  `mx-auto` para centralizar também quando a arte é mais estreita que a barra.
  Antes, com o logo carregado ele encostava na esquerda enquanto o texto caído
  ficava no meio — a marca se movia sozinha quando a barra dobrava.

## [1.20.0] — 2026-10-05

### Adicionado

- **Manual de uso do DeskcommCRM, com as telas do produto** O manual que faltava: um PDF com as telas do produto (dashboard, meu dia,
  radar, inbox, follow-ups, pedidos, contatos, produtos, kanban, prospecção,
  estoque) e o passo a passo do dono do negócio que instalou na VPS. Vive em
  `manual/`, gerado por `scripts/manual-pdf.ts` — quem muda a tela regenera o
  manual em vez de descrever uma tela que não existe mais.

- **NF-e com paridade Odivix - extras da emissao, historico DF-e, IBPT e NCM sugerido** O módulo fiscal ganhou a cadeia inteira que faltava, item a item medido contra
  o sistema antigo: emissão de NF-e com os **extras da própria nota**
  (transporte, cobrança com parcelas, adicionais e local de entrega) gravados em
  `invoices.extras_fiscais`, histórico do que a SEFAZ já autorizou (distribuição
  DF-e com cursor por organização, para o clique seguinte não rebaixar tudo),
  importação por XML e por SEFAZ, inutilizações e carta de correção em PDF,
  tabela de IBPT por organização com importação do CSV oficial e busca de NCM na
  hora de cadastrar o produto. O cabeçalho do pedido impresso passou a levar
  telefone e endereço da emitente, tirados da tela de Configurações.

- **O radar passa a dizer o que fazer, nao so quem esfriou** O radar de risco já avisava **quem** esfriou; agora guarda **o que fazer** a
  respeito. A cada travessia fria o motor local (o `laya-serve` que roda na mesma
  VPS) responde uma decisão por negócio — reativar, aguardar ou encerrar — com a
  confiança e o modelo que respondeu. A sugestão é avaliação, não estado: fica
  **fora** da publicação realtime de propósito, porque regravá-la a cada tick
  publicaria evento sem mudança visível. A tela do radar lê junto, por request.
  A escrita exige `manager+` (migration 0259): um `agent` falando direto com o
  PostgREST não encerra o próprio lead.

### Alterado

- **O assistente flutuante ganhou um rosto novo — o bloub** O rostinho do ajudante (o botão redondo que flutua no canto de todas as
  telas) passou do Strobi para o bloub, a bolota do x.ai recriada em SVG. O
  que muda é só a cara: ele respira, pisca e segue o seu mouse com os olhos
  em graus contínuos, dá um `wink` quando você clica e fica atento com o
  chat aberto. As cores acompanham o tema (claro/escuro) sozinhas.

  **Como usar:** nada de novo para fazer — é só olhar para o cantinho de
  sempre. Quem preferir menos movimento continua sendo respeitado: com
  `prefers-reduced-motion` (ou tela de toque), o rosto vira uma imagem fixa.

  Por dentro, a engine do bloub agora é código versionado aqui no repo
  (licença MIT, sem dependência baixada em runtime) — offline e self-host
  continuam funcionando sem nada extra.

## [1.19.0] — 2026-10-03

### Alterado

- **Meu Dia — a linha do tempo do seu dia, com o contexto ao lado** A tela **Meu Dia** deixou de ser três listas iguais e virou a linha do
  tempo do seu dia: **ATRASADO → HOJE → AMANHÃ → MAIS TARDE**, com as
  tarefas e os compromissos do dia em ordem certa. Cada tarefa traz os
  botões **Concluir** e **Amanhã** direto na linha — adiar empurra para o
  próximo dia útil e a tela se recompõe sozinha.

  **Como usar:** menu **Meu Dia**. Em cima, a saudação muda conforme o
  relógio (Bom dia / Boa tarde / Boa noite), a data por extenso e o
  resumo do dia — "N atrasadas · N hoje · N amanhã". O filtro de tarefas
  passou a ser **minhas + sem dono**: o que é seu entra, o que ninguém
  assumiu também (é a fila da equipe), e o resto da organização fica
  para quem tem de ver.

  A coluna da direita é o contexto de quem trabalha em cima do dia:
  **Mensagens** (as não lidas atribuídas a você, com atalho para o
  Inbox), **Follow-ups ativos**, **Recomendações** da inteligência e os
  **Pedidos e atalhos** com o total de pedidos de hoje. Quando não há
  nada pendente, a tela diz **Dia limpo** em vez de mostrar listas vazias.

  Nada de configuração para começar — é só abrir a tela.

## [1.18.1] — 2026-10-02

### Corrigido

- **Tela de atualização — falha antiga não esconde mais o estado atual** A **Atualização do sistema** deixou de ser sequestrada por uma falha antiga.
  Quando uma tentativa de atualização falha, a tela passa a mostrar o erro — e
  fica assim enquanto o sistema continua onde a tentativa o deixou. Mas se a
  instalação foi adiante por conta própria (um update rodado direto no servidor,
  por exemplo), aquela tela de falha não descreve mais nada: ela ficava no caminho
  do botão de atualizar, escondendo o estado real da sua versão.

  **O que muda:** a falha que já não descreve a instalação desce para um aviso
  dentro da tela normal — a tentativa antiga, o log e o comando de saída seguem
  à mão, mas o estado atual ("você está na versão X", "versão Y disponível") volta
  a mandar na tela, com o botão de atualizar de volta. A falha que AINDA descreve
  o host continua com a mesma tela de saída de sempre.

## [1.18.0] — 2026-10-02

### Adicionado

- **Prospecção — encontrar, abordar e acompanhar novos clientes do zero** A **Prospecção** entra no produto: você diz o que vende (categorias) e
  onde (cidade), o sistema busca empresas reais, mostra quem vale a pena
  abordar e acompanha cada contato até o pedido — sem planilha e sem
  adivinhação.

  **Como usar:** menu **Prospecção → aba Empresas** (ou "Encontrar
  empresas"). Escolha cidade, categoria e clique em buscar: os
  resultados vêm como **cards comerciais sobre o mapa** (a tabela é o
  modo secundário, para ações em lote). Cada card traz nota, telefone,
  site, distância e um placar de prioridade; os chips no topo cortam por
  alta prioridade, novos, já abordados e a sua fila.

  **Fila de prospecção:** dentro da página de cada empresa você assume o
  prospect, anota a próxima ação e o status comercial (novo, contatado,
  respondeu, qualificado, oportunidade, perdido, ganho). "Minha fila"
  agora filtra **no servidor** e o número em cima fala de todo o recorte,
  com **"Carregar mais"** para descer na lista inteira. Cada prospect
  abre o **Inbox** com o contexto da empresa já junto — mesma conversa de
  sempre, só muda o ponto de partida.

  **Campanhas:** a aba **Campanhas** monta campanhas de descoberta por
  cidade/categoria e mostra o funil completo (encontrados → … →
  faturamento) de todas as campanhas numa tela só, com pedidos e
  faturamento contados dos **pedidos reais** do CRM (pedido anterior à
  campanha não conta). O **Radar** ganhou a seção **"Novos prospects"**
  com as ações em um clique: abrir o prospect, adicionar à fila e iniciar
  conversa. O que é de "Meu Dia" entra no seu dia como tarefa, com o
  nome da empresa e a próxima ação no título.

  **Custo sob controle:** a busca usa o provedor que você escolher na aba
  Config (o grátis OSM por padrão; Google Places se você colocar a
  chave). O painel **Consumo de Prospecção** mostra consultas, hits de
  cache, custo e o teto do mês; atingindo 100% do orçamento a busca é
  recusada com aviso literal — reduções de 90% seguem deixando você
  buscar manualmente. Cache de 30 dias por padrão: repetir a mesma busca
  no período não custa nada.

  **Para a equipe:** quem pode (papéis viewer/agent/manager) enxerga o
  que o papel permite; tudo que muda dono ou status gera evento de
  auditoria. Nada de configuração extra para começar — é só abrir a aba
  e buscar.

## [1.17.0] — 2026-09-30

### Adicionado

- **Venda Automática — campanhas de abordagem com cota diária, janela de horário e follow-ups** A **Venda Automática** entra no produto: você monta uma campanha por
  cidade (e categorias da prospecção), o sistema escolhe os candidatos do dia
  dentro de uma cota diária, manda a primeira mensagem pela IA dentro da
  janela de horário que você definiu, faz os follow-ups (24h e 48h por
  padrão), classifica as respostas e encaminha interessados como lead —
  tudo com fila visível e ações humanas.

  **Como usar:** Prospecção → aba Empresas → filtre pela cidade e as
  categorias → botão **“Criar venda automática”** (usa o filtro atual, a
  lista ou a seleção de prospects como cota). A tela abre em
  **Venda Automática** no menu lateral: campanhas, painel do dia, fila
  com status e timeline de cada contato. Também dá para criar e editar
  campanhas por lá, com cidade, categorias, cota (1 a 500), janela de
  horário e horários de follow-up.

  **No Inbox:** o filtro de tag vira **filtro de assunto** com atalhos
  prontos — Venda Automática, Radar, Interessados, Sem resposta e
  Oportunidades — e segue aceitando as tags da sua organização. Nenhuma
  aba nova.

  **Duplicidade e cota:** cada prospect entra uma vez por campanha; duas
  campanhas nunca abordam o mesmo contato ao mesmo tempo; a cota diária
  conta só quem foi contatado como **novo** no dia (follow-ups não consomem
  cota). Contatos com opt-out, sem WhatsApp potencial ou fora da cidade
  são descartados automaticamente, com o motivo registrado.

  **Auditoria:** cada ação humana da fila (assumir, ignorar, bloquear,
  reenfileirar) e cada transição do motor geram evento de auditoria e
  linha na timeline. Bloquear ativa o opt-out de verdade.

  **Operação:** o motor roda a cada minuto pelo cron
  `api/v1/cron/automatic-sales` (mesma chave interna dos demais crons);
  pausar uma campanha corta o envio no mesmo minuto. Nada a configurar.

## [1.16.8] — 2026-09-30

### Alterado

- **Previsão de vendas vira linha de ritmo do mês inteiro — atravessa o último dia e meses fechados** A linha de projeção do gráfico "Evolução de Vendas" deixou de existir só nos
  dias futuros e passou a ser o RITMO médio do mês: a taxa diária
  (vendido ÷ dias decorridos) projetada do dia 1 ao último. Por construção ela
  passa exatamente pelo acumulado realizado de hoje e termina na própria
  previsão do mês — no último dia do mês corrente a linha continua lá, e em
  meses fechados vira a régua do ritmo médio até o total final.

  Mês que ainda não começou continua sem projeção: a legenda "Previsão de
  vendas" fica desabilitada e explica "Sem previsão para este mês" no hover, e
  o KPI "Projeção" cai para a previsão em vez de mostrar R$ 0.

  Também conserta um efeito colateral em meses fechados: a linha realizada era
  truncada no dia de número igual a "hoje" (um agosto de 31 dias visto em 30 de
  setembro perdia o dia 31 do desenho) e o tooltip escondia "No dia" dos últimos
  dias. A trava de mês corrente agora vale para isso também; o tooltip passou a
  mostrar "Projeção do dia" também nos dias passados, junto do realizado.

  Validação: typecheck e lint zerados, gov:verify na régua da 1.16.7 (15
  falhas pré-existentes, 0 novas), 19 testes do gráfico e 6 novos da grade em
  lib/comercial/visao-do-mes.test.ts.

## [1.16.7] — 2026-09-30

### Corrigido

- **KPI Projeção não mostra mais R$ 0 em mês fechado e a legenda desligada explica o motivo** No último dia do mês e em qualquer mês fechado a série de projeção vem vazia —
  não sobra amanhã para projetar — e o card **Projeção** interpretava isso como
  zero: o dono via **R$ 0,00** do lado da Previsão com o valor certo. O card
  agora cai para a previsão do mês, que é exatamente a projeção quando ela
  existe, e nunca mais exibe zero por falta de dado. A legenda de previsão de
  vendas, quando não há o que ligar, passa a dizer o motivo no hover ("Sem dias
  futuros no mês para projetar") em vez de ficar muda; com dias futuros no mês
  corrente ela acende e some como sempre.

## [1.16.6] — 2026-09-30

### Corrigido

- **Legenda da Evolução de Vendas funciona na Home — mês/ano passado chegam aos dados** A Home pedia só o mês corrente, então "Mês passado" e "Ano passado" da legenda
  ficavam permanentemente desabilitados ali, enquanto os Indicadores funcionavam.
  A página e o endpoint de troca de mês agora buscam a mesma janela de 14 meses
  dos Indicadores, e as séries de comparação saem das linhas da própria janela —
  sem query nova — com o mesmo acumulado (`acumuladoDiario`) nas três telas. O
  painel direito do gráfico ganhou a alavanca "Comparar" na Home, e clicar num
  item de comparação com ela desligada acende a comparação, pela regra que o
  próprio gráfico já aplicava. Nenhum número do mês corrente mudou.

## [1.16.5] — 2026-09-30

### Alterado

- **Legenda do Evolução de Vendas vira botão — cada item liga e desliga a própria série** Os cinco itens da legenda do gráfico (Vendas no mês, Objetivo, Previsão de
  vendas, Mês passado e Ano passado) agora são botões: clicar esconde e volta a
  mostrar aquela linha, e a linha correspondente some/do tooltip acompanha o
  clique. Os itens de comparação acendem o botão "Comparar" dos Indicadores
  quando ele está desligado — depois disso cada um some isoladamente. Item sem
  dado nenhum (meta inexistente, ou comparação num mês que a fonte não preenche)
  fica desabilitado em vez de fingir que o clique fez efeito. Nenhum número ou
  regra de negócio mudou.

## [1.16.4] — 2026-09-30

### Alterado

- **Telas mais rápidas — abas, filas e o seletor de mês param de recarregar a casca do app** Trocar de aba (Estoque, Compras, funis, Conexões), mudar a fila do Inbox e navegar o
  mês do gráfico da Home agora atualizam a URL sem pedir um novo render ao servidor: o
  clique passa a ser estado local do navegador + gravação no histórico, e o mês da Home
  busca um endpoint leve em vez de recarregar a página inteira. Em produção, cada um
  desses cliques custava de 1 a 2 segundos — agora é imediato, com o mesmo link
  compartilhável e o mesmo deep-link de antes.

  As consultas que rodavam em série sem depender uma da outra (permissões do usuário,
  fuso/janela/contatos da Carteira, as quatro leituras da Agenda, itens dos Relatórios e
  a grade dos Indicadores) passam a correr em paralelo, e a verificação em duas etapas
  deixa de repetir a mesma pergunta que a tela de Segurança acabou de receber do layout.
  Recolher a barra lateral também ficou instantâneo. Nenhum número, tela ou regra de
  negócio mudou.

## [1.16.3] — 2026-09-29

### Corrigido

- **Bolha de entrada branca no tema claro do inbox** No tema claro, a bolha da mensagem recebida saía preta, com o texto invisível
  por cima. A causa era uma alavanca do design system: o tema claro aponta
  `--color-white` para `#111118` de propósito (para os tints `bg-white/10`
  virarem sombra), e a bolha usava `bg-white`, que o Tailwind v4 compila para
  `var(--color-white)`. A bolha passou a usar o branco literal `bg-[#ffffff]` —
  branca nos dois temas, como a referência —, e o mesmo vale para os três
  containers de QR code que também queriam branco de verdade (onboarding do
  WhatsApp, modal de MFA e conexões), que antes ficavam escuros no tema claro.
  Ninguém precisa fazer nada para receber isto.

## [1.16.2] — 2026-09-29

### Alterado

- **Telas mais rápidas: home, inbox e indicadores** Abrir a home, a caixa de entrada e os indicadores ficou mais rápido. A moldura
  da home deixou de esperar seis consultas em fila (agora correm em paralelo), os
  indicadores parou de varrer até 25 mil linhas e de perguntar o nome de cada
  membro da organização fora do ranking — o que cortou o tempo de renderização da
  tela de 11,8–17,1s para cerca de 0,5s na medição local — e a fila do inbox
  ganhou um índice parcial no par (organização, last_inbound_at) que casa com a
  ordenação que ela já usava. A navegação entre telas reaproveita o cache do
  roteador por 30s, os polls de conexão passaram de 10s para 30s (e o de versão
  de 5s para 60s enquanto não há atualização em andamento), e o Sentry parou de
  enviar traços de performance (erros e replays de erro continuam). Nada muda em
  regra, atalho ou permissão e ninguém precisa fazer nada para receber isto — é só
  mais rápido.

### Corrigido

- **Abas do inbox param de colidir em coluna estreita** Os filtros do inbox — Fila, Minhas, Todas, Fechadas, Automático — apareciam espremidos na coluna da lista, com o texto de uma aba invadindo a vizinha ("FechadasAutomático" colado, o contador grudado no rótulo seguinte). A causa era a geometria da faixa: ela dividia a largura em partes iguais que ficavam menores que o próprio rótulo — "Automático" mede mais que a coluna que lhe coube no xl, de 272px — e o texto centralizado transbordava para os dois lados. Agora a faixa usa a mesma estrutura da referência visual do produto: divisão igual em flex, com piso no tamanho do conteúdo, de modo que nenhuma aba encolhe abaixo do que ela escreve; e se um dia faltar largura, a faixa rola em vez de espremer o texto. O aperto horizontal também fechou para as cinco abas caberem sem rolagem na coluna mais estreita. É conserto visual apenas — nada muda em regra, atalho ou permissão, e ninguém precisa fazer nada para receber isto.

## [1.16.1] — 2026-09-28

### Alterado

- **Inbox alinhado ao padrão visual do produto** O **inbox** foi ajustado para seguir a mesma linguagem visual do restante do CRM: as abas Fila / Minhas / Todas / Fechadas / Automático agora são um controle segmentado com destaque sólido e contadores na cor da marca, a busca vem primeiro e sem ícone, os itens da lista respiram na mesma grade, e o cabeçalho da conversa, o composer e todos os botões de ação passaram a usar a geometria padrão (raio 8, altura 34, peso 600).

  No meio da conversa, o divisor de datas virou pílula de fundo sólido, as bolhas perderam a cauda assimétrica em favor de raio uniforme, e a nota interna segue o card âmbar tracejado da referência. O painel lateral ganhou seções separadas por filete, títulos na caixa normal (sem caixa alta) e cartões de raio 10.

  Nada muda em atalho, regra ou permissão — só a cara. Ninguém precisa fazer nada para receber isto.

## [1.16.0] — 2026-09-28

### Alterado

- **Modo claro no topo, seletor de mês na Evolução de Vendas e inbox redesenhado** O CRM ganhou um **alternador de tema no cabeçalho** (ao lado do sino): um clique passa do modo escuro para o claro e lembra a escolha. O modo claro foi refinado de ponta a ponta — fundo cinza-frio onde os cards brancos saltam, bordas e sombras em camadas —, e agora nenhum canto do produto ignora mais o tema.

  A seção **Evolução de Vendas** (home e indicadores) ganhou **seletor de mês**: as setas ao lado do título voltam e avançam no tempo, mostram o mês escolhido e param no mês corrente; o filtro de vendedor é mantido ao navegar. No gráfico, **passe o mouse sobre qualquer dia** para ver o dia, o acumulado, a meta do dia, a projeção e como foi o mesmo dia no mês e no ano passado — e em meses já encerrados nada mais finge que ainda acontece.

  O **inbox foi redesenhado** para a mesma linguagem visual do restante: o fundo da conversa agora acompanha o tema (acabou o bege fixo no modo escuro), a lista de conversas vira linhas de chat com filete de destaque, o divisor de datas e o selo de status viraram pílulas, e o campo de escrito e as abas do composer seguem o padrão do produto. Nada muda em atalho, regra ou permissão — só a cara. Ninguém precisa fazer nada para receber isto.

## [1.15.1] — 2026-09-28

### Corrigido

- **A limpeza das autorizações de agenda usadas volta a rodar** A limpeza diária das autorizações de agenda já usadas e vencidas — a que impede que uma autorização capturada seja reaproveitada — falhava todos os dias e não apagava nada, e a tabela só crescia. A causa era um nome: a rotina pedia a limpeza por `p_retencao_dias`/`p_limite`, como faz com as outras podas, e a função do banco tinha sido criada com outro nome de parâmetro, então o banco não encontrava a função e devolvia erro antes de apagar. De quebra, a rodada inteira de limpeza era registrada como falha no histórico, escondendo as contagens do que já tinha sido apagado logo antes. Agora os dois lados falam a mesma língua, e a instalação que já existe recebe o conserto na atualização — não só as novas. Nada muda na tela e ninguém precisa fazer nada: o que passa a acontecer é a limpeza que a instalação já tinha contratado.

## [1.15.0] — 2026-09-28

### Alterado

- **NEXUS 2.0 — redesign das telas, Evolução de Vendas nova e nome do cliente nas recomendações** A interface passou por uma varredura completa (fases 0 a 8): cabeçalhos, abas, KPIs, gráficos, formulários e barra de filtros agora seguem um padrão único em todas as telas do CRM e do admin, com estados de erro consistentes e a navegação medida em 207 combinações de tela sem estourar o layout. A auditoria de rotas confirma 106 rotas varridas sem violações.

  A seção "Evolução de Vendas" da home e de /app/indicadores foi redesenhada: coluna de KPIs com Meta, Projeção e Previsão (com régua da meta e o quanto falta no dia), gráfico com marcador de hoje, projeção só para o futuro, painel de resumo do mês e faixas de 1 dia, 1 semana, 1 mês e tudo. O botão "Comparar" do painel liga as séries de mês e ano anteriores quando há base, com o mesmo estado do filtro das telas.

  As Recomendações do Sales Brain agora mostram o nome do cliente ao lado de cada sugestão (no meu dia e na inteligência), e a tela de produtos recuperou os botões "Importar planilha" e "Novo produto" que a navegação em abas escondia.

## [1.14.0] — 2026-09-23

### Adicionado

- **Importar leads de uma planilha** A lista de clientes que já está no Excel agora entra no funil sem digitação. Em
  **Funis**, o botão "Importar planilha" pede um arquivo CSV e cria um negócio por
  linha, na primeira etapa do funil escolhido.

  O importador reconhece os cabeçalhos usuais — nome, telefone, e-mail, valor,
  origem, tags, observação — em português, com ou sem acento, e aceita o
  ponto-e-vírgula que o Excel brasileiro usa. Valor escrito como "R$ 1.200,00"
  entra certo.

  Quando a planilha traz telefone, o contato é criado junto e ligado ao negócio —
  e o mesmo número repetido em várias linhas vira um contato só, não vários.

  Nada é aceito no escuro: ao terminar, a tela mostra quantos negócios entraram,
  quantos contatos foram criados, quais colunas o importador não reconheceu e
  quais linhas foram recusadas, com o motivo e o número da linha como você a vê na
  planilha. Uma linha com erro não derruba as outras.

  Há uma planilha modelo para baixar, para quem prefere começar do formato certo.

  Isto veio da contribuição de James, da Clínica Centro do Sorriso
  (**@clinicacentrodosorrisosc-code**).

- **Dashboard home, Financeiro redesenhado e radar com vocabulário restaurado** Entrar no app agora abre uma **home de verdade** em vez de cair direto no Inbox: o logo no topo do menu virou a porta dela. O item ativo do menu ficou mais discreto — um filete ao lado em vez do bloco colorido — e o **Financeiro** ganhou o visual novo.

  No **Radar**, as situações de recompra voltaram a falar a língua do time ("Recompra atrasada", "Em voo") em vez de códigos genéricos, e a lista de alertas ganhou filtro por situação. Na **Agenda**, o histórico e a grade dividem a tela sem uma esmagar a outra, e os marcadores do mapa da **Prospecção** aparecem mesmo quando a lista chega antes do mapa carregar.

  Na parte invisível: a cascata da LGPD agora alcança contatos guardados na prospecção e no fiscal, e a exportação de dados do titular nomeia o controlador e o DPO no PDF.

### Corrigido

- **O painel de IA para de avisar que um modelo não enxerga imagens quando ele enxerga** Duas informações erradas no painel de provedores, e as duas faziam quem opera
  tomar decisão contra o que o sistema realmente faz.

  **A primeira:** o painel avisava que um modelo "não enxerga imagens" e que fotos
  e comprovantes do cliente seriam ignorados — sobre modelos que enxergam, e num
  sistema onde a leitura estava funcionando. Na mesma instalação em que o aviso
  aparecia, o print que o cliente enviou virou descrição correta para o atendente.

  O painel lia uma tabela de catálogo; o atendimento lia outra coisa. Agora os
  dois respondem pela mesma fonte, e o painel não pode mais discordar do que
  acontece de verdade. Onde o sistema não conhece o modelo — o seu, ou um de um
  serviço próprio —, o catálogo continua sendo a resposta, e a falta de informação
  continua sendo dita como falta de informação, não como "não funciona".

  **A segunda:** quem usa a OpenRouter tinha o problema INVERTIDO — e ele é pior,
  porque não tem sintoma. Ali o sistema não sabia dizer se um modelo enxerga: ele
  olhava só o começo do nome. Como `openai/gpt-4o` enxerga e `openai/gpt-3.5-turbo`
  não, e os dois começam igual, um palpite pelo começo do nome erra metade das
  vezes — e a OpenRouter já informa a resposta certa, modelo por modelo, quando o
  catálogo é sincronizado na instalação.

  O efeito prático era duplo. O painel deixava de avisar quando o aviso era
  verdadeiro, então quem opera achava que o comprovante do cliente estava sendo
  lido e não estava. E o atendimento chegava a enviar a imagem para um modelo que
  não a aceita, o que fazia a resposta daquela mensagem falhar. Agora, quando a
  OpenRouter informa a capacidade, é ela que vale — e quando não informa, o
  sistema volta a dizer que não sabe, em vez de afirmar.

  **A terceira:** o ponto "Ouvir o áudio do cliente" mostrava um modelo de
  conversa, com "usando o padrão da organização" — ao lado do próprio texto do
  ponto, que diz que a transcrição usa o padrão da OpenAI. A mesma tela afirmava
  duas coisas incompatíveis, e modelo de conversa não transcreve áudio.

  Agora ele mostra o que de fato transcreve. Trocar o modelo de conversa nunca
  mudou nada ali; o que muda é a tela parar de sugerir que mudaria.

  Para quem opera uma instalação, nada muda no dia a dia: nenhuma configuração
  nova, nenhum passo de atualização. O que muda é que o painel volta a descrever
  o sistema que está rodando.

## [1.13.0] — 2026-09-04

### Alterado

- **O CRM instala em Postgres 15, não só em 17** Até agora a instalação exigia Postgres 17. Quem tentasse usar um banco 15 ou 16
  — o padrão de boa parte dos painéis de VPS e dos templates prontos de Supabase
  — via a montagem do banco parar no meio, e a instalação terminava sem as
  tabelas.

  A exigência nunca foi uma decisão de projeto. O arquivo que monta o banco é
  gerado automaticamente a partir de um servidor de referência, e esse servidor
  rodava a versão 17; ao ser gerado, o arquivo levou junto nove linhas com uma
  permissão que só existe nessa versão. Nenhuma parte do sistema usa essa
  permissão. Bastava o banco não reconhecê-la para o arquivo inteiro ser
  recusado — e um arquivo recusado é um banco vazio, não um banco incompleto.

  As nove linhas saíram. A permissão que sobrou em cada uma é exatamente a mesma
  de antes, então nada muda no comportamento nem na proteção das tabelas de
  auditoria, que continuam não aceitando alteração nem exclusão.

  Quem já roda o CRM não precisa fazer nada: o Postgres 17 segue funcionando
  igual. O que mudou é que 15 e 16 passaram a funcionar também.

### Corrigido

- **A busca do Inbox passa a achar pelo nome e pelo telefone do cliente** Digitar o nome de um cliente na caixa de busca do Inbox não trazia a conversa
  dele — a busca olhava só o texto das mensagens. Na prática, achar uma conversa
  pelo nome só funcionava por acidente: se o nome tivesse sido escrito dentro de
  alguma mensagem.

  Para quem atende, procurar pelo nome é o caso mais comum — bem mais frequente
  que lembrar um trecho exato de mensagem. E com alguns milhares de contatos
  importados, a única alternativa era rolar a lista.

  Agora a busca cobre nome, telefone e o texto das mensagens ao mesmo tempo. O
  campo passa a dizer isso, em vez de prometer só mensagens.

  Contato anonimizado continua fora da busca por nome — anonimizar é definitivo.

- **A inteligência artificial não se cala mais por três horas depois de responder** Sempre que o CRM enviava uma mensagem pelo WhatsApp, o próprio WhatsApp
  devolvia um eco dela de volta. O sistema lia esse eco como se um atendente
  humano tivesse respondido pelo celular, e **desligava a IA por três horas.**

  Ou seja: a IA se calava por ter falado. O cliente ficava sem resposta e a tela
  mostrava **"Automático pausado"** — estado legítimo, que ninguém investiga,
  porque é exatamente o que aparece quando alguém assume a conversa de propósito.

  Atingia qualquer instalação e qualquer conversa, sem depender de configuração.

  Agora o sistema distingue o eco do próprio envio de uma digitação de verdade. E
  a distinção só protege o silêncio: a mensagem continua sendo gravada como
  sempre, porque perder uma mensagem é pior do que registrar uma a mais.

  Quando o atendente responde mesmo pelo celular, a IA continua se calando — essa
  parte não mudou.

- **A proteção de envio volta a salvar sem a data do número** Em **Conexões › Proteção de envio**, ajustar o horário de envio e salvar sem
  preencher "este número é usado desde" devolvia *"Falha ao salvar os knobs."* e
  não gravava nada — nem os campos que você tinha acabado de mudar.

  Isso atingia toda instalação nova, porque essa data começa em branco. E a
  armadilha era dupla: sem os limites salvos, o sistema trata o número como
  recém-criado e libera pouco por dia — exatamente o teto que a pessoa abriu a
  tela para corrigir.

  Agora o campo em branco significa o que a tela sempre prometeu: em número novo,
  ele é tratado como recém-criado. E, se você já tinha informado uma data antes,
  limpar o campo não a apaga — para trocá-la, informe outra. O texto de ajuda da
  tela passa a dizer isso.

  Junto vai um conserto de diagnóstico: quando o banco recusa um campo, o motivo
  passa a viajar junto do erro em vez de virar um "falha ao salvar" sem dono.

- **A atualização volta a chegar quando alguém aprova outra coisa durante o fechamento da versão** Uma versão do sistema é fechada em duas etapas: primeiro o time monta a lista do
  que entrou, depois aprova essa lista. Entre uma coisa e outra, qualquer outra
  melhoria aprovada no meio do caminho fazia o fechamento **desistir em silêncio**
  — a versão aparecia na lista de novidades, mas nunca era publicada de verdade.

  O efeito para quem tem o sistema instalado era o pior tipo: nada de errado
  aparecia em lugar nenhum. O painel não acusava, o histórico de versões mostrava
  a versão nova como se existisse, e a atualização simplesmente nunca chegava. Foi
  o que aconteceu com a versão 1.11.1: ela consta no histórico desde 31 de agosto e
  nunca existiu como pacote — nenhuma instalação a recebeu.

  Agora o fechamento reconhece a si mesmo por outro sinal, que não depende de o
  resto do time parar de trabalhar enquanto a versão fecha. E, se alguma coisa
  estranha acontecer nesse momento, o processo **falha alto** em vez de passar
  batido — que é o que teria feito alguém perceber a 1.11.1 no mesmo dia, e não
  duas semanas depois.

  Para quem opera uma instalação, nada muda no dia a dia: nenhuma configuração
  nova, nenhum passo de atualização. O que muda é que "a versão saiu" volta a
  significar que ela saiu.

- **Áudio que demora para transcrever não faz mais o agente dizer "não entendi"** Um cliente mandou um áudio perguntando sobre troca de peça de uma moto elétrica. A
  transcrição terminou certinha — mas 18 segundos tarde demais: o agente já tinha
  respondido "recebi seu áudio, mas não consegui identificar o conteúdo", e o cliente
  teve que digitar a pergunta de novo.

  A causa era um teto fixo de 45 segundos de espera pela transcrição antes de o turno
  seguir sem o texto. Medindo as transcrições reais desta instalação, 45s não é raro
  de estourar em áudios normais — só é curto demais para a cauda longa (minutos, quando
  há retry por falha transitória), que nenhum teto razoável cobre sem o cliente esperando
  minutos pela primeira resposta.

  O teto passou para 120 segundos, o suficiente para cobrir esse tipo de atraso comum sem
  impor uma espera longa em todo áudio. Para quem opera uma instalação, nada muda no dia
  a dia.

- **Uma instabilidade passageira do provedor de IA deixa de matar o atendimento na primeira rajada** Quando o provedor de IA responde "calma, você está mandando rápido demais" — um
  limite temporário que costuma passar sozinho em menos de um minuto —, o sistema
  tenta de novo. Ele tinha direito a cinco tentativas, e usava as cinco no mesmo
  segundo: a conversa voltava para a fila já liberada, era pega outra vez na
  mesma volta, e assim por diante. O limite não teve um instante sequer para
  ceder, e a conversa ia para a lista de casos que precisam de gente com um aviso
  crítico na Central.

  Medido numa instalação real em 31/08: 49 atendimentos descartados em rajadas de
  poucos segundos, todos pelo mesmo motivo passageiro.

  Agora cada nova tentativa espera mais que a anterior — 10 segundos, depois 20,
  depois 40, depois 80 —, o que dá ao provedor tempo de se recuperar antes da
  próxima. Na prática, a instabilidade que antes queimava as cinco chances em um
  segundo agora tem mais de dois minutos para passar, e o atendimento continua
  sozinho quando ela passa.

  Para quem opera, nada muda: não há configuração nova, nenhum passo de
  atualização e nenhum ajuste no arquivo de ambiente. O que muda é a Central
  ficar com os avisos que importam, em vez de encher de casos que se resolveriam
  sozinhos.

- **O endereço interno do seu servidor deixa de aparecer na página pública de saúde** O sistema tem um endereço público que responde se ele está de pé — usado por
  monitoramento e pelo suporte. Ele já era cuidadoso: escondia de quem não tem a
  chave interna o endereço da conexão do WhatsApp e do serviço de fila, porque
  esse endereço é justamente o que alguém precisaria para tentar bater na porta
  deles.

  O cuidado tinha um furo. Quando o arquivo de configuração ficava com o endereço
  numa forma inválida — sem o `https://` na frente, ou com aspas sobrando, que são
  os dois erros mais comuns de quem instala —, a mensagem técnica da falha vinha
  com o endereço dentro, e essa mensagem **saía por inteiro** para qualquer pessoa
  que abrisse a página. O sistema fechava a porta da frente e deixava a mesma
  informação na janela do lado.

  Agora quem não tem a chave interna vê apenas que a consulta falhou, e **por quê**:
  se não achou o servidor, se foi recusado, se demorou demais, se a
  credencial não passou. Isso é o que serve para monitorar. O texto técnico
  completo continua saindo inteiro para quem tem a chave, que é quem precisa dele
  para consertar.

  Para quem opera, nada muda: nenhuma configuração nova, nenhum passo de
  atualização. Se você tinha algum alerta lendo o texto da mensagem de erro, ele
  passa a ler o motivo em vez do texto.

  O achado é de @prevprocesso-maker, que percebeu o furo instalando o sistema para
  um cliente.

- **Instalar pelo canal padrão não mistura mais versões entre os serviços** O DeskcommCRM roda três serviços que saem do mesmo código — o aplicativo, o
  trabalhador de fundo e o agendador. Quem instala pelo canal padrão espera os
  três na mesma versão.

  Até agora cada um deles avançava o canal por conta própria, ao terminar de ser
  publicado, sem saber se os irmãos tinham conseguido. Quando a publicação de um
  falhava por um problema de infraestrutura, os outros dois seguiam em frente — e
  quem instalasse naquela janela recebia uma instalação **misturada**, com peças
  de versões diferentes. Aconteceu de verdade no fechamento da versão anterior.

  Agora o canal só avança depois que as três imagens estão publicadas e o
  aplicativo provou que sobe. Se qualquer uma falhar, o canal fica onde estava —
  uma versão inteira e velha, em vez de uma nova pela metade.

  E o fechamento de cada versão passa a conferir isso antes de dar por concluído:
  não basta as imagens existirem, o canal precisa apontar para elas.

  Nada muda para quem já tem uma instalação funcionando.

- **Loja com catálogo grande volta a achar o próprio produto** Numa loja com muitos produtos cadastrados, o atendente de IA podia responder
  **"não temos"** para um produto que a loja tem. E não havia como perceber: a
  resposta era educada, o sistema não registrava erro nenhum, e o mesmo produto às
  vezes aparecia na busca seguinte.

  A causa é que a busca consultava um lote do catálogo sem definir a ordem. Sem
  ordem, o banco devolve as linhas que quiser — e o produto pedido podia
  simplesmente não estar no lote que veio. O limite real também era metade do que
  o sistema pedia.

  Agora a busca percorre o catálogo em páginas, na ordem do código, até encontrar
  ou terminar. E, se o catálogo for grande demais para varrer inteiro, o atendente
  **para de dizer que a loja não tem**: ele diz que não encontrou no que
  conseguiu consultar e que vai confirmar com a equipe.

  A diferença importa para quem está comprando: "não temos" encerra a conversa,
  "vou confirmar" não.

- **Fechar um negócio parou de avisar duas vezes, e o card não some mais numa coluna arquivada** Toda vez que alguém marcava um negócio como ganho ou perdido, o sistema
  registrava o acontecimento **duas vezes**: uma pelo banco, que já fazia isso
  sozinho, e outra pelo aplicativo, que não sabia que o banco já tinha feito.
  Enquanto ninguém escutava esse registro, a duplicata era só ruído guardado. Ela
  deixou de ser inofensiva quando as notificações no navegador passaram a escutar
  exatamente esse aviso — daí em diante, um único negócio fechado tocava duas
  vezes no celular de quem estava acompanhando.

  Junto vinham duas coisas menores e do mesmo tipo, do jeito silencioso que
  incomoda mais do que erro barulhento:

  - Um funil cujo estágio de fechamento tinha sido **arquivado** continuava sendo
    usado. O negócio era fechado numa coluna que ninguém mais vê, sem aviso
    nenhum. Agora o sistema recusa e diz que falta um estágio de fechamento no
    funil, que é o que de fato está acontecendo.
  - O card fechado caía em **posição aleatória** na coluna final, em vez de ir para
    o fim dela. Quem trabalha olhando o quadro perdia o negócio de vista.

  Para quem opera, nada muda no dia a dia: nenhuma configuração nova, nenhum passo
  de atualização, nenhum dado a corrigir. O que muda é que o aviso passa a sair uma
  vez, e que fechar num funil mal configurado avisa em vez de sumir.

  O achado é de @prevprocesso-maker, que instalou o sistema para um cliente e
  percebeu a emissão em dobro lendo o próprio código.

- **O atendente de IA passa a enxergar os compromissos já marcados do cliente** O atendente de IA marcava uma reunião e, minutos depois, agia como se ela não
  existisse: dizia que o horário estava ocupado por outra pessoa quando o ocupante
  era a reunião do próprio cliente.

  A causa é simples: o contexto que o agente recebe a cada mensagem trazia o
  histórico, as anotações e o estágio do funil — e **nenhuma agenda**. Ele só
  sabia dos compromissos se fosse consultá-los, e não tinha por que desconfiar de
  que precisava.

  Agora o contexto de cada conversa traz os compromissos futuros daquele contato,
  com data, horário e título. Se houver mais do que cabe, ele diz que a lista está
  incompleta em vez de deixar o agente concluir que aquilo é tudo.

  Compromissos cancelados ficam de fora: um compromisso desmarcado nessa lista
  faria o agente confirmar ao cliente uma reunião que não existe mais.

- **O agente para de dizer que o cliente não tem nada marcado quando tem** O atendente de IA podia marcar uma reunião e, minutos depois, dizer ao próprio
  cliente que **ela não existia** — pedindo desculpas por tê-la marcado. Não havia
  erro em lugar nenhum: a consulta era válida e devolvia "nenhum compromisso", que
  é uma resposta legítima.

  A causa é um nome. Dentro do motor, o campo que identifica **a pessoa** da
  conversa se chama `lead_id` — mas nas ferramentas de agenda esse mesmo nome
  significa **o negócio no funil**, que é outra coisa. O agente passava o
  identificador da pessoa no lugar do negócio, a busca não encontrava vínculo
  nenhum e respondia "nada marcado".

  Agora, quando o identificador não corresponde a um negócio do funil, a resposta
  deixa de ser "nada marcado" e passa a ser uma **recusa que ensina o caminho certo**
  — e que instrui o agente a dizer que vai confirmar com a equipe, nunca
  que o cliente não tem nada.

  Um negócio de verdade sem compromissos continua respondendo "nada marcado", que
  é a resposta certa.

- **O agente para de repetir uma pergunta que o cliente já respondeu** Numa conversa real, o agente pediu o e-mail do cliente **quatro vezes** — com o
  cliente respondendo três. Para quem está do outro lado, isso não parece um
  sistema: parece desatenção.

  Eram duas causas somadas.

  A primeira: ao fechar cada turno, o agente anota qual é a "próxima ação". Como
  essa anotação é escrita logo depois de ele perguntar e antes de a resposta
  chegar, ele anotava como próxima ação **a pergunta que acabara de fazer**. No
  turno seguinte essa anotação voltava no topo das instruções, acima do histórico
  — e mandava perguntar de novo o que o histórico logo abaixo já respondia.

  A segunda: o cadastro do contato aparecia com o e-mail em branco, e o agente lia
  isso como um fato ("não tem e-mail"), com mais autoridade do que a mensagem em
  que o cliente tinha acabado de digitá-lo. E como esse campo nunca é preenchido
  sozinho, o pedido se repetia indefinidamente.

  Agora a anotação diz explicitamente que se refere ao **depois** da resposta, o
  bloco avisa que foi escrito antes da última mensagem do cliente — e que, em caso
  de desacordo, vale o histórico —, e o cadastro em branco vem com a ressalva de
  que a informação pode já ter sido dada na conversa.

- **Os avisos coloridos do sistema voltam a ter cor** Boa parte dos avisos do produto — o fundo avermelhado de um erro, o âmbar de uma
  pendência, a borda suave de um cartão — era escrita para aparecer com transparência
  e simplesmente **não pintava**: a regra nunca chegava a ser gerada, em silêncio.
  Eram 62 marcações distintas, em 252 lugares das telas. Agora pintam.

  Junto vem o respiro entre o rótulo e o campo nos formulários, que havia encolhido
  no mesmo mecanismo, e a sombra da aba selecionada, que passara a usar um preto
  fixo em vez do tom do tema — visível para quem usa o sistema no modo escuro.

  Onde a transparência era aplicada ao TEXTO, ela foi retirada em vez de passar a
  valer: em 20 lugares o texto ficaria claro demais para ser lido com conforto — os
  rótulos de grupo do menu lateral, entre outros. Esses continuam exatamente com a
  aparência que sempre tiveram na tela.

  Quem opera uma VPS não precisa fazer nada: é só atualizar. Nenhuma configuração
  muda, nenhum arquivo precisa ser editado à mão.

- **Um fluxo de retorno publicado não abre mais vazio na tela** Um fluxo de retorno que estava **no ar e funcionando** podia abrir **em branco**
  no construtor. A automação rodava normalmente e conversava com os clientes; a
  tela é que não mostrava nada.

  Acontecia quando o fluxo foi publicado por fora do construtor — restauração de
  backup, instalação assistida, importação de outra instalação. Nesses casos o
  sistema guarda a versão publicada mas não guarda uma cópia de trabalho, e a tela
  só sabia abrir a cópia de trabalho.

  **O risco era maior do que a tela vazia.** Quem abrisse, mexesse em qualquer
  coisa e salvasse estaria salvando por cima — com o desenho vazio que a tela
  mostrou. Um "publicar" depois disso trocaria o fluxo que está funcionando por
  esse vazio, sem aviso nenhum.

  Agora, quando não existe cópia de trabalho, a tela abre **exatamente o que está no ar**.
  Quem nunca editou vê o fluxo publicado; quem tem trabalho salvo e não publicado
  continua vendo o seu trabalho, que segue tendo prioridade.

  Para quem opera uma instalação, nada muda no dia a dia: nenhuma configuração
  nova, nenhum passo de atualização.

- **O limiar de sentimento passa a vir do agente que atende aquela conversa** Quem opera mais de um agente ajustava o campo "limiar de sentimento" de um deles
  e via o comportamento do outro. Os dois campos existiam, os dois aceitavam
  valor, e só um fazia efeito — o do agente mais antigo da organização, porque a
  conversa que disparou o alerta não entrava na conta.

  Com um agente só, o resultado era certo por acidente. Com dois, o limiar em
  vigor dependia da ordem em que eles foram criados, e não havia nada na tela que
  explicasse por quê.

  E o limiar certo é genuinamente diferente por agente: numa clínica, cliente
  triste é sinal de problema; numa assistência técnica, cliente triste é o cliente
  normal. Um número único para os dois erra nos dois sentidos — escala demais num
  caso, de menos no outro.

  Agora vale o limiar do agente que está atendendo aquela conversa. Quando não dá
  para dizer com certeza qual é — dois agentes e nenhum vínculo com a conversa —,
  vale o padrão do sistema, nunca o número do vizinho.

  O alerta gerado passa a registrar qual agente decidiu e por quê, para que a
  pergunta "por que este alerta saiu?" tenha resposta na própria linha.

- **O nome, a descrição e a ordem do agente passam a ser salvos de verdade** Na tela de um agente, trocar o **Nome** não mudava nada. A pessoa digitava,
  salvava, publicava — e o nome continuava o mesmo, no editor e na lista.
  **Descrição** e **Ordem de preferência** sumiam do mesmo jeito.

  O que tornava isso difícil de perceber é que nada falhava: o campo aceitava a
  digitação, o aviso verde dizia "Rascunho salvo", e a publicação respondia com
  sucesso. Todas essas mensagens eram verdadeiras — a respeito da **versão**, que
  era a única coisa realmente gravada. Recarregar a página não ajudava, porque o
  valor nunca chegou a ser gravado.

  Agora os três são salvos junto com o rascunho, e a lista de agentes reflete o
  nome novo na hora.

  Dois detalhes que vêm junto: apagar a descrição realmente a apaga (antes o campo
  vazio seria interpretado como "não mexi"), e uma ordem de preferência fora de
  0 a 1000 é avisada embaixo do campo, em vez de virar erro genérico depois.

- **"Quero 2 iPhone 15" volta a encontrar o iPhone 15** Quando o cliente escrevia um número que não é característica do produto — a
  quantidade que ele quer, quanto pretende gastar —, o atendente de IA respondia
  que **não encontrou nada**. "Quero 2 iPhone 15" e "tenho 3.000 pra gastar num
  iPhone" voltavam vazias, mesmo com o produto no catálogo.

  É o pior momento para dizer "não encontrei": a pessoa estava comprando.

  A causa era a regra que impede o erro mais caro da busca — quem pergunta do
  128GB não pode receber o preço do 256GB. Para isso, o número que o cliente diz
  precisa bater exatamente. Só que **todo** número era tratado assim, inclusive os
  que não descrevem produto nenhum.

  Agora o próprio catálogo decide: um número só restringe a busca se ele existir
  em algum produto. "128" existe, então continua separando os modelos. "2" não
  existe em produto nenhum, então é quantidade — e quantidade não esconde nada.

  A proteção continua inteira no caso que importa: quem pede uma capacidade que a
  loja não tem continua recebendo "não temos", e nunca o modelo parecido com
  preço diferente.

  Para quem opera uma instalação, nada muda no dia a dia.

- **O prompt que você salva passa a ser o que o agente realmente executa** Editar as instruções de um agente **já publicado** e salvar mostrava o texto novo
  na tela — enquanto o agente continuava atendendo no WhatsApp com o texto
  anterior. Não havia erro, nem aviso: quem editava concluía que a mudança estava
  no ar, e ela não estava.

  A causa é que existem dois lugares onde as instruções podem morar: o cadastro do
  agente e a **versão publicada**. Quem atende o cliente é a versão. A tela mandava
  alguns agentes para o editor antigo, que grava no cadastro — o lugar que o
  atendimento não lê quando há versão publicada.

  Agora quem tem versão publicada é levado direto ao editor de versões, que grava
  onde o atendimento lê. E, se alguma outra ferramenta tentar mudar as instruções
  ou o modelo pelo caminho antigo, a resposta passa a ser um erro que explica o
  caminho certo, em vez de um sucesso que não teve efeito.

  Agente sem versão publicada continua exatamente como estava.

- **Título de novidade com aspas no meio chega inteiro à tela de atualização** O texto que descreve cada novidade é lido por quem opera a instalação, na tela
  de atualização, antes de decidir atualizar. Um título que citasse uma frase
  entre aspas chegava lá **torto**: a aspa de abertura sumia e a do meio ficava
  solta, como se o texto estivesse cortado.

  Num sistema de atendimento, citar o que o cliente escreve é o caso natural de um
  título — não a exceção. O primeiro título que precisou disso já saiu errado.

  Agora aspas no meio do texto são preservadas, e só somem quando envolvem o
  título inteiro — que é como alguém escreveria para "escapar" o texto.

  Nada muda no dia a dia de quem opera: nenhuma configuração nova, nenhum passo de
  atualização.

- **Um WhatsApp fora do ar deixa de pendurar a tela até o navegador desistir** Quando o serviço que conversa com o WhatsApp fica indisponível, o CRM ficava
  esperando por ele sem limite. A tela de conexão girava, o envio não voltava, e o
  único desfecho era o navegador ou o servidor desistirem sozinhos, minutos depois
  e sem explicação.

  O caso ruim não é o serviço recusar a conexão — isso já dava erro na hora. É o
  serviço aceitar e nunca responder, que é o que acontece quando ele está
  sobrecarregado ou travando: dali não vinha erro nenhum, só espera.

  Agora toda conversa com esse serviço tem prazo. Passou do prazo, o CRM desiste e
  diz que foi o tempo — em vez de deixar você olhando para uma tela parada sem
  saber se funcionou.

  Envio de áudio e vídeo tem prazo maior, de propósito: eles são convertidos antes
  de sair, e cortá-los no mesmo tempo de uma mensagem de texto faria mensagem
  legítima deixar de ser enviada.

- **Planilha exportada do Excel com acento entra inteira, sem virar caractere estranho** O Excel em português salva planilha num formato de texto antigo, e é o padrão
  dele — quem exporta a lista de produtos ou de contatos quase sempre manda esse
  arquivo. O sistema lia todos como se fossem do formato moderno, e o resultado
  dependia de onde estava o acento.

  Quando o acento estava nos **dados**, era o pior caso: a importação dizia
  "pronto, N produtos importados" e o catálogo ficava com nomes como
  `A��o C�nica` — sem um erro sequer. É esse nome corrompido que o atendente de IA
  lia em voz alta para o cliente, e ninguém confere linha a linha numa lista de
  300 itens.

  Quando o acento estava no **cabeçalho**, o arquivo inteiro era recusado com uma
  mensagem ilegível.

  Agora o sistema identifica o formato pelo próprio conteúdo do arquivo e lê os
  dois corretamente — sem você precisar reexportar nada. Vale para a importação de
  produtos e para a de contatos.

  E um arquivo que não é planilha de texto (um `.xlsx` renomeado, por exemplo)
  passa a ser recusado com a instrução do que fazer, em vez de virar centenas de
  linhas ilegíveis no seu catálogo.

- **Quem não é administrador volta a ver a lista de credenciais de IA** Um membro da equipe que não é administrador abria **IA › Provedores** e via a
  lista **vazia** — concluindo que a organização não tinha nenhuma chave
  cadastrada, quando tinha.

  Não havia erro nem aviso: a tela respondia normalmente, só que sem nenhuma
  linha. É a pior forma de falhar, porque parece uma informação verdadeira.

  A causa foi um ajuste de segurança anterior, que fechou a **escrita** dessas
  credenciais para quem não é administrador — e, sem querer, fechou a **leitura**
  junto. A tela de provedores é somente-leitura para esses papéis e nunca deveria
  ter sido afetada.

  Agora a leitura volta a valer para todo membro da organização, e a escrita
  continua restrita a administrador, como estava.

  A chave em si segue protegida: ela nunca foi exposta por essa tela, e continua
  inalcançável para qualquer papel — inclusive para quem passou a enxergar a
  lista.

- **A tela de chaves de IA explica o que deu errado e mostra quantos modelos a chave alcança** Quem colava uma chave de IA e errava via um código (`auth_failed_401`) no
  lugar de uma explicação, e quem acertava via a lista de modelos inteira colada
  por vírgula onde deveria haver um número. Se o servidor reiniciasse no meio da
  validação, o cartão dizia "Validando…" para sempre.

  Agora o cartão diz em português o que aconteceu ("O provedor recusou a chave.
  Confira se copiou inteira ou gere uma nova."), com o link para gerar outra;
  mostra a contagem de modelos; e, passados dois minutos sem resposta, troca
  "Validando…" por "Não validada" com a dica de revalidar. O diálogo de adicionar
  passa a dizer quando usar cada provedor, onde a chave mora e como ela começa.
  O botão de excluir só fica bloqueado quando a chave está de fato numa versão
  publicada de agente — a mesma regra que a API já usava.

  Nenhuma configuração nova, nenhum passo de atualização.

## [1.12.0] — 2026-09-02

### Adicionado

- **Catálogo de produtos próprio — com o preço que a IA responde ao cliente** Quem vende produto agora tem onde cadastrar o que vende. Antes, o único catálogo
  do sistema era o espelho de uma loja Nuvemshop: quem não usa Nuvemshop — a loja
  de rua, o showroom, quem vende pelo WhatsApp e só — não tinha lugar nenhum para
  pôr preço, e o agente de IA respondia "vou confirmar com a equipe" para a
  pergunta mais comum que existe, que é "quanto custa".

  Há uma tela nova em **Produtos**, no menu do CRM. Dá para cadastrar um a um, e dá
  para **importar a planilha que a loja já tem** — o arquivo do Excel, com os
  nomes de coluna que ela já usa (`código` ou `sku`, `preço` ou `valor`,
  `estoque` ou `qtd`). Reimportar a mesma planilha com preços novos **atualiza** os
  produtos em vez de duplicar, que é o gesto real de quando o custo muda.

  A importação recusa em vez de adivinhar. Uma linha com preço que não dá para ler
  não entra, e o relatório diz qual linha e qual foi o texto encontrado — um chute
  aqui vira preço errado dito a um cliente três dias depois. As linhas boas entram
  mesmo assim: uma planilha de 300 itens não morre inteira por causa da linha 7.

  Para a IA, a diferença é maior do que parece. A busca dela entende o cliente que
  escreve "ifone 15 128" e devolve exatamente o modelo de 128GB — nunca o de
  256GB, mesmo sendo quase o mesmo texto, porque é aí que o preço sai errado. E
  quando dois produtos casam igualmente bem, ela **pergunta** em vez de escolher.

  Só quem é gerente ou administrador altera preço; quem atende lê. Nada muda para
  quem já usa a integração com Nuvemshop — aquele catálogo continua onde estava.

### Corrigido

- **O segundo material que você ensina ao agente volta a funcionar** Ensinar mais de um documento ao mesmo assistente não funcionava, e **não havia como perceber**:
  o primeiro material era lido normalmente, e do segundo em
  diante a tela mostrava "pronto" enquanto o conteúdo nunca ficava disponível para
  a busca. O assistente respondia "não encontrei isso" sobre uma coisa que estava
  escrita num arquivo que você subiu — e nenhum aviso aparecia em lugar nenhum.

  Medido numa instalação real: cinco documentos enviados para o mesmo assistente,
  um funcionou, quatro ficaram parados. Os cinco apareciam como concluídos.

  A causa era interna: a numeração das versões do acervo passou a contar por
  documento, mas a regra do banco continuava contando por assistente — então o
  segundo documento sempre esbarrava no primeiro. Não era intermitente; nunca
  funcionava.

  Agora cada material tem a própria contagem, e os materiais antigos continuam
  válidos como estavam. Se você já subiu documentos que ficaram parados, basta
  reenviá-los depois de atualizar.

  Para quem opera uma instalação, nada muda no dia a dia: nenhuma configuração
  nova, nenhum passo de atualização.

- **O preço da planilha deixa de entrar dez vezes maior no catálogo** O catálogo de produtos aceita uma planilha para a loja não ter de cadastrar item
  por item. A leitura do preço tinha um erro de escala nas duas formas mais comuns
  de uma planilha brasileira chegar.

  **Um centavo escrito com um dígito só.** Quando a célula está formatada como
  número e mostra `1.299,90`, o Excel grava `1299,9` no arquivo — ele corta o zero
  do fim. O sistema lia esse único dígito como separador de milhar e gravava
  **R$ 12.999,00** no lugar de R$ 1.299,90. Dez vezes o preço, sem recusar a linha
  e sem avisar ninguém — e é esse preço que o atendimento automático responderia ao
  cliente.

  **Uma observação escrita ao lado do preço.** Quem escreve `R$ 5.499,00 (promo até
  10)` na mesma célula via os dígitos da observação grudarem no valor, e o produto
  entrava a R$ 54.990.010,00.

  Agora um ou dois dígitos depois da vírgula são sempre centavos — grupo de milhar
  tem sempre três, então um grupo menor não pode ser outra coisa. E célula com
  qualquer texto junto do número passa a ser **recusada**, com a linha apontada no
  relatório e a instrução de como escrever, em vez de virar um número plausível que
  ninguém confere numa lista de 300 itens.

  Para quem opera, nada muda: nenhuma configuração nova, nenhum passo de
  atualização. E nenhum catálogo precisa ser corrigido — o conserto sai na mesma
  versão que traz a importação de planilha, então nenhuma loja chegou a importar
  com o preço errado.

- **O atendimento automático não responde mais por cima de uma conversa entregue a uma pessoa** Quando a IA decide que um caso precisa de gente — cliente irritado, suspeita de
  pedido de descadastro, termo delicado —, ela entrega a conversa e silencia o
  atendimento automático até alguém resolver. A tela mostrava esse estado
  corretamente ("Automático pausado"), mas um segundo motor de resposta, que ainda
  atende instalações sem agente publicado, continuava respondendo assim mesmo.

  O resultado aparecia como o pior tipo de contradição: o painel dizia que uma
  pessoa ia assumir, o cliente recebia mensagem de robô, e ninguém do time ficava
  sabendo. A causa era uma comparação de datas que nunca dava certo para o valor
  "para sempre" que o produto usa nesses casos — a proteção existia no código e
  nunca chegava a agir.

  Agora os dois motores usam a mesma regra, a mesma que move a tela. Para quem
  opera, nada muda no dia a dia: nenhuma configuração nova, nenhum passo de
  atualização. O que muda é que "entreguei para uma pessoa" passa a valer de fato.

## [1.11.1] — 2026-08-31

### Corrigido

- **A Fila mostra quem realmente espera uma pessoa, e a aba do automático deixa de ficar vazia** A Inbox dizia quem estava no comando de cada conversa olhando um campo que o
  atendimento automático nunca consulta. O efeito era grande e silencioso: a aba
  **Fila** listava como "aguardando atendente" conversas que o robô estava
  respondendo naquele instante, e a aba do automático ficava quase vazia mesmo com
  ele atendendo a maior parte da caixa. Numa instalação real, medido: a Fila
  mostrava 83 conversas, a aba do automático mostrava 2, e o robô atendia 47.

  Quem via isso concluía a coisa errada em qualquer direção — ou que havia uma
  montanha de gente esperando, ou que a IA tinha parado de trabalhar.

  Agora as duas abas perguntam a mesma coisa que o motor: quem responde a próxima
  mensagem deste cliente. A Fila passa a listar só o que precisa de uma pessoa de
  verdade — conversas que a IA escalou, contatos travados para atendimento humano —
  e a aba do automático mostra o que ele está de fato conduzindo.

  **O número da Fila vai encolher bastante no primeiro acesso depois de atualizar.**
  Isso é o número certo aparecendo, não trabalho sumindo.

  A mesma correção alcança o "você é o Nº da fila" que o cliente ouve pelo WhatsApp,
  a numeração na tela e o painel de espera do gerente — os três passam a contar a
  mesma fila. Antes eles podiam divergir entre si.

  Para quem opera: nada a fazer. Nenhuma configuração nova, nenhum passo de
  atualização, nenhum dado alterado — só a leitura de quem está no comando.

- **Reclamar de cobrança errada não bloqueia mais o cliente** Quem escrevia "não me mande mais boletos" — ou "no me manden más cobros
  duplicados" — era tratado como se tivesse pedido para sair, e parava de ser
  atendido. É o oposto do que a pessoa quis dizer: ela está reclamando de uma
  cobrança e quer continuar falando com você.

  A regra olhava só o verbo ("mandar"), que é o mesmo de "não me mande mais
  mensagens". Agora ela olha também o que vem depois: quando o objeto é uma
  cobrança, uma fatura, um pedido ou um produto, deixa de ser pedido de saída.

  Pedir para sair de verdade continua funcionando igual, nas duas línguas.

- **O atendente de IA volta a achar horário quando consulta a agenda** Numa clínica, o atendente de IA tentou marcar um procedimento e não conseguiu —
  duas vezes seguidas. Ele fez tudo certo: descobriu o tipo de atendimento,
  resolveu a data que a pessoa pediu e foi consultar os horários. Mesmo assim
  respondeu que a equipe precisava confirmar, e abriu um chamado interno.

  A causa não era a agenda nem o atendente. Quando a IA não tem um dado opcional
  para preencher — no caso, qual profissional atenderia —, alguns modelos escrevem
  um código vazio em vez de simplesmente não mandar o campo. O sistema aceitava
  esse código como se fosse um profissional de verdade, procurava a agenda de
  alguém que não existe, e concluía que não havia horário publicado. Nenhum erro
  aparecia em lugar nenhum: a consulta era registrada como bem-sucedida.

  O sistema agora reconhece esses códigos vazios e os ignora, voltando a usar o
  profissional configurado no tipo de atendimento. Isso valia para dezenas de
  lugares além da agenda — inclusive a busca no acervo de conhecimento, em que o
  efeito era o atendente responder "não sei" com o material publicado ao lado, e o
  cadastro de negócios, em que um responsável inexistente ficava gravado e sumia
  dos filtros por dono.

## [1.11.0] — 2026-08-31

### Adicionado

- **Marcar ou confirmar um agendamento move o lead no funil sozinho** Antes, marcar ou confirmar um horário na agenda não mexia no card do negócio: a
  equipe precisava arrastar o lead manualmente para "Agendamento solicitado" ou
  "Agendado" (ou como quer que a organização tenha nomeado essas etapas).

  Agora, quando um agendamento nasce pendente de confirmação, o lead se move para
  a etapa do funil marcada com o slug `agendamento-solicitado`; quando o
  agendamento é confirmado, ele se move para a etapa `agendado`. É opt-in: quem
  não criou essas etapas no funil não vê nenhuma mudança de comportamento. Cancelar
  ou faltar a um compromisso não move o lead — o negócio pode ter outro horário
  remarcado, e quem decide que ele esfriou continua sendo o agente de IA ou uma
  pessoa da equipe.

- **O atendente de IA passa a marcar consulta pela conversa** Quem instalou e ligou a agenda tinha um atendente de IA que consultava horário e
  não fechava nada: o paciente pedia "quinta às 14h" e a resposta era sempre "vou
  confirmar com a equipe". Faltavam duas coisas, e nenhuma delas era o modelo.

  A primeira: ele não sabia que dia era hoje. Nenhuma informação sobre a data
  chegava até ele, então não tinha como transformar "quinta que vem" ou "amanhã de
  manhã" num horário de verdade. Agora todo atendimento começa sabendo a data, a
  hora e o dia da semana, no fuso que você escolheu nas configurações da empresa.

  A segunda: ele não tinha como descobrir o que a sua empresa atende. Consulta,
  retorno, avaliação, procedimento — a lista está no sistema, e ele não conseguia
  lê-la; tinha que adivinhar o nome exato e errava. Agora existe uma capacidade
  nova, "Ver o que a empresa atende", que mostra a ele os tipos de atendimento com
  a duração de cada um.

  Junto vieram outras duas: confirmar um horário quando a pessoa avisa que vem, e
  registrar depois se ela foi atendida ou não apareceu. E a lista de horários
  livres passou a sair em português — "sexta-feira 04/09 às 14:00" em vez de um
  código de data —, com um número menor de opções por vez, o que também deixa a
  resposta mais rápida.

  O sistema também passou a recusar um registro que antes aceitava calado: marcar
  "faltou" num compromisso que ainda nem começou. Isso devolvia o horário para
  outra pessoa enquanto o cliente original ainda estava contando com ele.

  **As capacidades novas não entram sozinhas nos agentes que já existem.** Para o
  seu atendente usá-las, abra *O que o agente pode fazer*, ligue o pacote
  **Vender** de novo e publique. Agente criado a partir de agora já nasce com elas.

### Corrigido

- **O canal Zernio volta a enviar em quem configurou a partir do arquivo de exemplo** Quem conectou o canal Zernio numa instalação montada a partir do arquivo de
  exemplo não conseguia enviar mensagem nenhuma por ele. As duas credenciais
  estavam certas, o canal aparecia configurado, e o envio falhava assim mesmo —
  tanto para quem deixou as credenciais na configuração quanto para quem as
  cadastrou pela tela.

  A causa estava no endereço do provedor. O arquivo de exemplo traz essa linha
  vazia, e o comentário ao lado dela promete que vazio usa o endereço de produção
  do provedor — a linha só existe para quem precisa apontar o sistema a um
  ambiente de homologação. Não era o que acontecia: o vazio era tratado como se
  fosse um endereço de verdade, e o sistema tentava falar com um lugar que não
  existe.

  Agora vazio significa o que o arquivo sempre disse que significava. Quem
  preencheu a linha para apontar para homologação continua sendo respeitado, e
  espaço sobrando em volta do endereço deixa de atrapalhar.

  Ninguém precisa mexer em nada. Instalações que já enviavam seguem iguais, e as
  que estavam com esse envio quebrado voltam a funcionar sozinhas.

- **Quem pede para sair em espanhol passa a ser atendido** Pedir para sair em espanhol só funcionava numa forma: a palavra sozinha, ou
  "no quiero recibir". As formas que as pessoas realmente escrevem — "deja de
  escribirme", "no quiero más mensajes", "dame de baja" — não casavam padrão
  nenhum, e o pedido se perdia em silêncio.

  O sinal que faz o robô parar de responder e chamar uma pessoa (o nível
  "ambíguo", usado quando o pedido não é claro o bastante para bloquear
  sozinho) também não existia em espanhol: nenhuma frase daquele idioma
  chegava a ativá-lo, então esse cliente nunca era escalado.

  De passagem, corrige um caso em português que só apareceu ao testar os dois
  idiomas juntos: "pare de mandar o pedido nesse endereço" bloqueava um
  cliente que só queria mudar a entrega.

- **O relógio interno do assistente deixa de depender da versão do banco** Quando uma conexão de WhatsApp entra em espera, o sistema marca a fila com uma
  data "infinita" — é assim que ele segura o atendimento até alguém resolver o
  aviso. O cálculo de quanto falta para a próxima tarefa fazia uma conta com essa
  data que **só funciona no Postgres 17**; em Postgres 15 ou 16 o banco recusa a
  conta e o relógio do assistente para.

  Isso nunca afetou quem seguiu a versão recomendada. Passa a importar agora que a
  instalação aceita bancos mais antigos — e é exatamente onde apareceria: numa
  máquina nova, com uma conexão em espera, sem nada na tela explicando.

  A proteção já existia, mas na ordem errada: ela limitava o resultado da conta,
  e a conta estourava antes. Agora limita a data antes de calcular.

## [1.10.2] — 2026-08-30

### Corrigido

- **Quando a IA fica calada, agora dá para ver por quê** Três consertos que atacam o mesmo problema: o sistema fazia a coisa certa em
  silêncio, e de fora parecia quebrado.

  **A ficha de proteção de envio parou de congelar o padrão do dia.** O botão
  "Enviar aos domingos" era o único controle daquela ficha que não sabia dizer
  "não mexi": ele gravava sempre o valor que estava na tela, e o valor na tela,
  sem escolha própria, era o padrão vigente. Quem abriu a ficha para declarar o
  aquecimento do número acabou congelando o padrão daquele dia — e, quando o
  produto passou a liberar domingo, essa instalação ficou para trás com uma
  escolha que ninguém fez. Agora só um valor DIFERENTE do padrão vira escolha.
  Quem desligou o domingo de propósito continua com ele desligado.

  **A espera pela janela de envio virou aviso na Central.** Quando o número está
  fora do horário de envio, as respostas ficam na fila e saem na abertura — isso
  não mudou. O que mudou é que agora existe um aviso dizendo que estão esperando,
  a partir de quando saem e o que fazer. Um aviso por número, e ele se resolve
  sozinho quando o horário reabre.

  **A aba "Execuções" de um agente mostra o que ele realmente fez.** Ela lia uma
  tabela que nenhum motor em uso escreve, e por isso dizia "Nenhuma execução
  ainda" mesmo com o agente respondendo. Passou a ler o registro vivo. Execuções
  anteriores a esta versão não aparecem ali — para o histórico completo, use
  IA › Execuções.

## [1.10.1] — 2026-08-28

### Corrigido

- **A Central de atendimento abre mais rápido quando a equipe é grande** Cada vez que a Central era aberta, o sistema perguntava o nome de cada pessoa
  da equipe que aparecia na página — uma pergunta separada para cada uma, toda
  vez, mesmo quando o nome nem ia ser mostrado na tela.

  Numa equipe pequena isso passava despercebido. Numa equipe grande, não: o
  tempo medido era de cerca de 350 milissegundos com dez pessoas atendendo, e de
  mais de um segundo com cinquenta — só para descobrir nomes que o sistema já
  poderia ter guardado.

  Agora o nome de quem atende fica guardado junto com a conversa, e é atualizado
  sozinho sempre que o atendimento troca de mãos. A Central abre no mesmo tempo
  com uma pessoa ou com cinquenta.

  Nada a fazer: a atualização do banco acontece sozinha quando você roda a
  atualização normal, e os nomes de quem já estava atendendo são preenchidos na
  hora.

- **Quem administra duas empresas entra sempre na mesma** Quem participa de mais de uma empresa na mesma instalação podia entrar numa ou na
  outra sem critério, ao acessar o sistema sem uma escolha anterior guardada — no
  primeiro acesso, numa sessão nova ou depois de a preferência expirar. O sistema
  não tinha regra para decidir qual delas abrir. Agora abre sempre a mais antiga, e
  a escolha feita no seletor de empresa continua valendo por cima disso. Quem tem
  uma empresa só não vê diferença.

- **Agenda sem responsável configurado: o aviso agora diz onde resolver** Numa instalação nova, ou quando um novo tipo de agendamento aponta para alguém
  que ainda não cadastrou horário de atendimento, tentar ver ou marcar um horário
  mostrava "Invalid input: expected object, received undefined" — frase correta
  para quem lê o código e inútil para quem opera a clínica.

  Agora a mensagem diz o que realmente falta e onde resolver: "A disponibilidade
  deste responsável ainda não foi configurada. Configure em Equipe →
  Atendimento." Continua sendo a mesma recusa de antes (nenhum horário é
  oferecido enquanto isso não for configurado) — só a explicação ficou legível.

  Quem já tinha disponibilidade cadastrada não percebe nenhuma diferença.

- **Quem publica o sistema com a própria marca passa a checar a atualização no lugar certo** Se você mantém uma cópia própria do projeto e publica as imagens do sistema com
  o seu próprio endereço, o comando de atualização olhava para o endereço do
  projeto original — e não para o seu — quando a configuração do servidor não
  dizia explicitamente qual imagem usar. Ele então comparava a versão instalada
  com a de outra pessoa, e podia anunciar que havia atualização quando não havia,
  ou o contrário.

  O endereço agora é lido de um ponto único do próprio kit, o mesmo que o resto
  da instalação usa. Quem opera com o projeto original não percebe diferença: o
  endereço lido é exatamente o que já estava escrito antes.

- **Quatro consertos que a versão anterior anunciou e não trouxe chegam agora** A lista de mudanças da versão 1.10.0 anunciou quatro consertos que não estavam
  dentro dela. Foi um erro nosso de ordem: os textos que descrevem os consertos
  entraram no projeto antes do código deles, e a versão foi fechada no meio.

  Se você atualizou para a 1.10.0 esperando alguma destas quatro coisas, elas
  chegam agora:

  - **A instalação nova não obriga mais a verificação em duas etapas.**
    Quem instalava pelo instalador automático era parado por uma tela de
    verificação em duas etapas logo depois do primeiro acesso, sem nunca ter
    sido avisado disso.
  - **Quando a inteligência artificial falha ao responder, o erro deixa de sumir.**
    A falha ficava só no registro técnico do servidor e não chegava a ninguém.
  - **O instalador para de confundir comentário com valor de configuração.**
    No arquivo de exemplo da VPS, um comentário escrito na mesma linha do valor
    era lido como parte do valor.
  - **Uma rede a mais contra vazamento entre empresas.**
    Esta é sobre as próximas versões, não sobre a sua instalação de hoje: uma
    tabela nova que seja criada sem a proteção que separa os dados de cada
    empresa passa a ser recusada na nossa conferência, antes de virar uma
    atualização que chega até você.

  Nada a fazer além de atualizar normalmente. Quem instalar do zero a partir
  desta versão nunca viu o problema.

- **O que você marca no Google passa a aparecer na agenda do CRM** Compromissos criados direto no Google Agenda já bloqueavam o horário — ninguém
  conseguia marcar por cima —, mas não apareciam na tela: a agenda parecia vazia e
  o horário indisponível ao mesmo tempo. Agora eles aparecem como faixa de
  ocupação, com visual próprio e sem clique, porque não são compromissos do CRM:
  não têm cliente, tipo nem responsável, e remarcá-los teria de ser feito no
  Google.

  A faixa mostra apenas o horário ocupado, **não o nome do evento**. A agenda
  conectada é pessoal de quem atende, e esta tela é vista por outras pessoas da
  empresa — o título de um compromisso particular não deve aparecer aí.

- **Os compromissos do CRM voltam a aparecer no Google Agenda** Quem conectou o Google Agenda não via os compromissos marcados no CRM chegarem
  lá — nenhum, nunca. O sistema tentava a cada cinco minutos e o Google recusava
  todas as vezes, porque o pedido usava a operação de "alterar um evento
  existente" para criar um evento que ainda não existia. Agora ele cria com a
  operação certa e só altera o que já está lá. Os compromissos pendentes sobem na
  primeira rodada após a atualização, sem duplicar os que porventura já existam.

  A falha também deixou de ser silenciosa: quando o Google recusar, o motivo passa
  a aparecer no registro do sistema, e não só numa coluna interna que ninguém abre.

## [1.10.0] — 2026-08-28

### Adicionado

- **O sistema inteiro em espanhol, com o idioma trocável em três lugares** Quem instala na América Latina agora escolhe o idioma **na própria instalação**,
  e o sistema abre em espanhol para todo mundo da empresa — inclusive para quem
  for convidado depois e nunca abriu o próprio perfil.

  Antes, o espanhol existia pela metade: só as telas do dia a dia estavam
  traduzidas, e o resto aparecia em português para quem tinha escolhido espanhol.
  Agora a tradução cobre Agenda, Desempenho, Radar, Respostas rápidas, IA e o
  painel de administração, com um teste automático que reprova qualquer texto novo
  que apareça sem tradução.

  O idioma se troca em três lugares, na ordem em que se costuma precisar deles:

  - **No topo de qualquer tela** — o botão `PT`/`ES` ao lado do controle de tema.
    Um clique, sem procurar nada. É onde recorre quem abriu o sistema num idioma
    que não lê.
  - **Na instalação** — o `install.sh` pergunta, e a resposta define o idioma da
    empresa inteira.
  - **Em Configurações** — no seu perfil (só para você) ou em Organização (para
    todo mundo que entrar sem preferência própria).

  Também está consertado um controle que não fazia nada: o seletor de Idioma em
  Configurações › Organização era gravado no banco e nunca era lido. Quem o
  mudasse não via diferença nenhuma. Agora ele vale para toda pessoa da empresa
  que não tenha escolhido um idioma seu.

  **As datas também acompanham o idioma.** "quinta-feira, 3 de março" vira
  "jueves, 3 de marzo" — não sobrou aquele meio-termo em que a tela fala espanhol
  e a data insiste no português.

  Duas exceções, de propósito: os **e-mails** que o sistema envia seguem em
  português (quem recebe um convite ainda não tem conta, então não há preferência
  de idioma para consultar), e o **relatório de LGPD** também — ele responde a uma
  lei brasileira, e mudar a forma dele conforme quem apertou o botão seria errado.

  ---

  A tradução para espanhol é, em boa parte, contribuição de **@JowaniOrantes**, que
  abriu três frentes de trabalho por conta própria: as áreas de IA e administração
  (#352), o módulo de Agenda (#379) e as correções que vieram do QA visual dele.
  São 57 commits e mais de 460 entradas de dicionário que este release não teria
  sem esse trabalho.

### Corrigido

- **Pausar um agente de IA agora o cala de verdade** Pausar o único agente publicado da organização fazia um agente que a tela
  chamava de "Rascunho" voltar a responder no WhatsApp pelo caminho antigo de
  resposta — com o texto do cadastro, sem as ferramentas nem os limites da versão
  publicada.

  Junto disso, a tela passou a dizer a mesma coisa que o motor faz: o seletor de
  dono de negócio deixou de esconder agentes publicados (e de oferecer os
  pausados), e o selo da Inbox só diz "Automático" quando existe mesmo alguém para
  atender.

- **Instalação nova não obriga mais a verificação em duas etapas logo de cara** Quem instalava pelo instalador automático caía, logo depois do primeiro acesso,
  numa tela obrigatória pedindo para cadastrar a verificação em duas etapas — um
  passo que o assistente de instalação nunca anunciou. A verificação é opcional
  desde a versão 1.0 e se liga em Configurações › Segurança, mas o instalador não
  acompanhou essa decisão e deixava o valor obrigatório.

  Quem já instalou e já configurou a verificação não é afetado: nada é desligado
  de quem já tem. A mudança vale só para instalações novas, que passam a nascer
  como sempre foi a intenção — com a escolha nas mãos de quem administra.

- **O mesmo celular escrito das duas formas passa a cair sempre no mesmo cadastro** Quando um celular ainda existia gravado nas duas formas — com e sem o nono
  dígito —, o sistema podia escolher qualquer uma das duas ao reencontrar a
  pessoa. Na prática isso aparecia no pior momento: a resposta do cliente entrava
  no cadastro errado, o follow-up não a reconhecia como resposta, e a mesma
  pergunta era enviada de novo.

  Agora a escolha é sempre a mesma e é sempre a forma com o nono dígito, que é a
  que o CRM guarda e mostra. Você não precisa fazer nada.

- **Quando a IA falha ao responder, o erro deixa de sumir** A peça que faz a IA responder às conversas registrava as próprias falhas apenas
  num log que ninguém lê. Se ela parava de responder por um erro, não havia sinal
  em lugar nenhum — só o silêncio no WhatsApp do cliente. Agora esse erro é
  enviado ao serviço de monitoramento, o mesmo que o resto do sistema já usava.

  Quem opera não precisa fazer nada, e nenhum dado de conversa é enviado: o
  sistema já limpa o conteúdo antes de mandar.

- **O instalador para de confundir comentário com valor de configuração** No arquivo de exemplo que serve de base para a configuração da VPS, as
  explicações ficavam na mesma linha dos valores. O instalador lê esse arquivo
  linha a linha e tratava a explicação como parte do valor — então uma senha, um
  endereço ou uma chave podiam chegar ao servidor com um texto extra colado no
  fim, e o erro só aparecia depois, num lugar sem relação com a causa.

  As explicações passaram para a linha de cima. Quem já tem o servidor rodando não
  precisa refazer nada; a mudança protege quem instala do zero a partir de agora.

- **Quem baixa o projeto no Windows consegue rodar os testes** Isto é do nosso processo de desenvolvimento, não do sistema que você usa. Quem
  baixava o projeto no Windows não conseguia rodar a bateria de testes do banco:
  o sistema operacional alterava os arquivos de banco de dados na cópia, e uma
  conferência de integridade recusava tudo antes de o primeiro teste rodar.

  Para quem opera uma VPS nada muda — o servidor sempre rodou em Linux, onde a
  alteração não acontece.

- **O relógio externo do follow-up passou a ser testado de ponta a ponta** Quem roda o sistema numa hospedagem sem agendador próprio — o plano gratuito da
  Vercel é o caso comum — depende de um serviço de cron externo bater de tempos em
  tempos para os follow-ups andarem. Esse caminho tinha runbook e nunca tinha sido
  exercitado: se ele parasse de funcionar, ninguém receberia erro, e os follow-ups
  simplesmente ficariam parados.

  Agora um teste automático dispara a batida de fora, como o cron real faz, e
  confere que o follow-up de fato anda — e que uma batida sem a chave certa é
  recusada sem mexer em nada. Você não precisa fazer nada: nada mudou no
  comportamento, só passou a existir uma rede que avisa se ele quebrar.

- **Uma rede a mais contra vazamento entre empresas** O sistema separa os dados de cada empresa por uma regra no banco, e essa regra
  precisa ser ligada tabela por tabela. Faltava uma verificação automática que
  recusasse uma tabela nova sem essa proteção — a conferência dependia de alguém
  lembrar. Agora ela é feita a cada mudança, e o que já existe está registrado
  como dívida conhecida, para a lista só diminuir.

  Nada muda para quem opera: é uma proteção contra um erro futuro, não a correção
  de um vazamento existente.

## [1.9.1] — 2026-08-28

### Corrigido

- **O Google Agenda conectado passa a aparecer como conectado** Quem conectava o Google Agenda continuava vendo o botão "Conectar Google" na
  tela, como se nada tivesse acontecido — e ao clicar em desconectar recebia um
  erro dizendo que não havia agenda conectada. Os compromissos marcados no CRM
  também nunca chegavam ao Google Agenda, em silêncio.

  A conexão sempre foi gravada corretamente; o que estava errado era o nome pelo
  qual três partes do sistema a procuravam, e por isso nenhuma delas a encontrava.
  Agora a tela mostra a conta conectada, desconectar funciona, e os compromissos
  sobem para o Google na primeira rodada seguinte. Quem já conectou não precisa
  reconectar: a conexão está lá e passa a ser vista.

- **A lista de horários volta a rolar ao marcar um compromisso** Ao escolher o dia, os últimos horários ficavam abaixo da borda da tela sem
  nenhuma forma de alcançá-los — nem rolando a página, nem a própria lista. Quem
  precisava de um horário do fim da tarde não conseguia marcar. Agora a lista rola
  sozinha, com o calendário e os dados do atendimento parados ao lado, e em telas
  menores o painel inteiro rola.

- **As verificações automáticas do projeto voltaram a caber no tempo** Isto é do nosso processo de desenvolvimento, não do sistema que você usa: a
  bateria de testes que roda antes de cada mudança tinha crescido a ponto de
  estourar o tempo limite e ser cancelada no meio. Ela passou a rodar em duas
  frentes ao mesmo tempo, o que a devolveu para dentro do limite com folga. Para
  quem opera uma VPS nada muda — só a chance de uma correção demorar mais a sair
  porque a verificação foi cancelada por tempo.

- **Áreas de administração passam a exigir a verificação em duas etapas** Quatorze telas e ações de administração conferiam apenas o papel de quem
  acessava, sem cobrar a verificação em duas etapas de quem a tem ativada. Entre
  elas estavam as que conectam o número oficial do WhatsApp, as que trocam a
  credencial do provedor de inteligência artificial e as que alteram os limites de
  segurança do agente — justamente as que mais importam.

  Quem já usa o sistema não precisa fazer nada, e quem não ativou a verificação
  continua entrando como antes. A mudança é que, para quem a tem ativada, ela
  passa a valer também nesses lugares.

- **Trocar para uma organização ainda não configurada deixava você preso** Quem participa de mais de uma organização podia trocar pelo seletor no topo e
  cair no assistente de configuração da organização nova — o que está certo, ela
  não foi configurada ainda. **O que estava errado é que não havia como sair de lá.**
  O seletor de organização some junto com o resto do sistema nessa tela, e sobravam
  só os links de Termos e Privacidade e um botão "Continuar" desabilitado. A saída
  era fechar o navegador e limpar os dados do site.

  Agora o assistente mostra, no topo, o caminho de volta para as outras
  organizações de que você participa — um clique e você está de volta onde estava
  trabalhando.

  Nada muda para quem administra uma organização só: o botão não aparece, porque
  não há para onde voltar.

- **Voltar da autorização do Google não pede login de novo** Ao conectar o Google Agenda, o navegador voltava e caía na tela de login — o que
  se lia como "o sistema me deslogou". A sessão nunca foi encerrada: o navegador é
  que, por segurança, não apresenta a credencial numa página aberta a partir de
  outro site, e a volta do Google era exatamente isso. Agora o retorno passa por
  uma página intermediária do próprio sistema, e a pessoa cai direto na Agenda,
  ainda conectada. Quem já usava não precisa fazer nada.

## [1.9.0] — 2026-08-28

### Adicionado

- **A agenda virou agenda — clicar num horário marca, arrastar um card remarca** A grade da Agenda mostrava a semana e não aceitava nada: clicar num espaço vazio
  não fazia nada, e arrastar um compromisso não fazia nada. Para marcar era preciso
  sair da grade, abrir "Novo agendamento" e escolher a data de novo no
  mini-calendário — mesmo tendo acabado de apontar para o horário na tela.

  Agora a grade responde:

  - **Clicar num horário livre abre a marcação já naquele horário.** Os horários
    que aceitam clique são exatamente os que você publicou em Equipe › Atendimento
    — os mesmos que o agente de IA oferece ao cliente. A tela não inventa horário:
    se não está publicado, não é clicável.
  - **Horário que não aceita marcação diz por quê**, em vez de ficar apagado sem
    explicação: "você ainda não publicou seus horários", "já há um compromisso
    neste horário", "fora dos horários que você publicou".
  - **Arrastar um compromisso para outro horário remarca**, com uma confirmação
    antes — quem foi atendido recebe aviso da mudança, então o gesto não consuma
    sozinho. Soltar fora dos horários publicados é recusado com o motivo, e o
    compromisso volta para onde estava; se o servidor recusar, ele volta também.
  - **Quem usa teclado remarca do mesmo jeito**: com o compromisso em foco,
    `Alt + ↑/↓` salta de vaga em vaga, `Alt + ←/→` muda de dia, `Enter` confirma e
    `Esc` desfaz.

  Nada muda no que já estava marcado, e nada precisa ser configurado para isto
  funcionar — se a sua equipe já publicou os horários de atendimento, a grade já
  está clicável.

### Corrigido

- **Conectar a agenda do Google passa a concluir de verdade** Quem clicava em conectar a conta do Google era levado à tela de autorização,
  autorizava, e voltava para uma página de erro — a conexão nunca se completava.
  Não era problema da conta nem da instalação: a volta da tela de autorização era
  recusada pelo sistema antes de chegar ao lugar certo, em qualquer instalação.
  Se você tentou conectar e desistiu, tente de novo: agora vai até o fim.

  A mesma recusa acontecia na volta da conexão com a Nuvemshop, e também foi
  corrigida.

  Para conectar o Google, quem administra a instalação continua precisando
  cadastrar as credenciais em Administração › Google e registrar o endereço de
  retorno no console do Google — exatamente o endereço que a própria tela mostra,
  terminando em /api/v1/agenda/google/callback. Sem esse endereço registrado, o
  Google recusa a autorização antes de o sistema ser chamado.

- **A coluna de horários volta a caber na tela ao marcar um compromisso** Ao escolher o dia, a lista de horários aparecia cortada pela borda direita e
  saía da tela — não dava para escolher horário nenhum, e nem diminuir o zoom nem
  rolar a página resolvia. As três colunas do painel somavam mais largura do que a
  janela onde ele abre, e o excedente era cortado sem barra de rolagem. Agora o
  painel abre mais largo quando a tela permite, e em telas menores a lista de
  horários aparece embaixo do calendário em vez de ao lado.

- **O botão "Ver na agenda" passa a levar até o compromisso marcado** Depois de marcar, o botão "Ver na agenda" da confirmação não fazia nada: o clique
  caía no vazio. Agora ele fecha o painel e leva a agenda até o dia do compromisso
  — inclusive quando ele foi marcado para outra semana, que era o caso em que
  mesmo fechar o painel não teria adiantado, porque a agenda continuaria mostrando
  a semana atual.

## [1.8.0] — 2026-08-27

### Adicionado

- **A tela diz quem consulta cada material** Um documento que nenhum assistente lê aparece marcado como tal: acervo que ninguém consulta
  é dinheiro gasto sem efeito, e isso era invisível.

- **Avisos de mensagem e de CRM chegam com a aba fechada** Antes, quem minimizava ou fechava a aba parava de ver aviso de mensagem nova e
  de movimento no funil — voltava e descobria tudo de uma vez. Agora o navegador
  mostra o aviso na bandeja do sistema mesmo com o site fechado, e clicar nele
  abre a conversa certa.

  Cada pessoa liga isso em Configurações › Notificações, e o navegador pede
  permissão uma vez. **Nada muda para quem não ligar.**

  Para a instalação inteira poder mandar esses avisos, quem administra a VPS
  gera um par de chaves uma única vez (`npx web-push generate-vapid-keys`) e o
  coloca no `.env`, em `VAPID_PUBLIC_KEY` e `VAPID_PRIVATE_KEY`.
  **Sem essas chaves o produto continua funcionando exatamente como antes**, com
  os avisos aparecendo só enquanto o site está aberto.

- **As credenciais do Google Agenda passam a ser cadastradas pela tela** Para ligar a sincronização com o Google Agenda era preciso acessar o servidor por
  linha de comando, editar um arquivo de configuração e reiniciar o sistema. Quem
  administra a instalação agora faz isso em Admin › Google Agenda: cola o ID e a
  chave do aplicativo, e o endereço de retorno já vem pronto para copiar no painel
  do Google.

  A chave é guardada cifrada e nunca mais aparece na tela — só é possível
  substituí-la. Quem já tem as credenciais no arquivo de configuração não precisa
  fazer nada: elas continuam valendo, e o que for salvo pela tela passa a valer no
  lugar delas. Ao trocar uma credencial já em uso, quem tinha conectado a agenda
  precisa conectar de novo — é o Google que invalida as autorizações antigas, e a
  tela avisa antes.

- **Dá para ver o que o agente aprendeu de cada material** O botão "Ver o que ele aprendeu" mostra os trechos exatos que ele procura antes de
  responder. Quando ele erra sobre um assunto, é ali que se descobre o porquê — antes a tela
  mostrava só um número.

- **Enviar arquivo passou a funcionar** PDF, Markdown ou texto, até 20 MB — ou cole o texto direto na tela, se preferir. Antes só
  existia o formato pergunta/resposta; quem tentava subir um PDF não tinha por onde.

- **O material do seu negócio agora é da empresa, e cada assistente escolhe o que lê** Antes, o que o agente sabia pertencia a UM assistente: dois times com o mesmo manual de
  trocas precisavam cadastrá-lo duas vezes, indexá-lo duas vezes e pagar por ele duas vezes.
  Agora o acervo é da organização — em **IA › Conhecimento** — e na tela de cada assistente há
  uma seção **"O que ele consulta antes de responder"**, onde você marca o que aquele
  assistente pode ler. O mesmo documento serve a quantos assistentes você quiser.

- **O follow-up anda mesmo em hospedagem sem agendador** Em ambientes que não têm agendador de verdade — o plano gratuito da Vercel é o
  caso comum — os follow-ups e as tarefas de bastidor só andavam quando alguém
  abria o sistema. Um lead que respondia de madrugada ficava esperando.

  Agora existe uma batida de relógio que pode vir de fora: um serviço gratuito de
  cron chama uma vez a cada poucos minutos e o sistema faz o que estava pendente.
  O passo a passo está no runbook do relógio.

  **Quem roda numa VPS com o agendador normal não precisa fazer nada** — ali o
  relógio já existia e continua igual.

### Alterado

- **O agente de IA passa a caber 25 capacidades, e alcança as de agenda** Quem já tinha o agente com a lista cheia lia "20 de 20 capacidades ligadas.
  Limite atingido." e não conseguia ligar as capacidades de agenda — ver horários
  livres, marcar, remarcar, desmarcar —, que aparecem na lista mas ficavam
  desabilitadas. O limite passou de 20 para 25.

  Isso não muda nada no que já está configurado: nenhum agente perde capacidade, e
  quem não estava no limite não vê diferença. Quem estava agora consegue ligar mais
  uma jornada. Agentes criados antes da Agenda não recebem as capacidades novas
  sozinhos — a lista de cada versão é uma foto congelada; é preciso abrir
  "O que o agente pode fazer" e ligá-las.

### Corrigido

- **A Agenda passa a dizer por que os dias estão travados** O calendário abria com o mês inteiro sem clique e nada explicando. Havia estados
  em que nem o aviso aparecia: numa instalação nova, em que ninguém publicou a
  jornada de atendimento, a consulta falhava e a tela concluía que estava tudo
  certo; e avançar dois meses levava a um período que a busca nunca cobriu, também
  em silêncio. Agora o bloco de aviso e os dias apagados saem da mesma conta,
  cada dia diz a causa ao passar o mouse e para quem usa leitor de tela, e o botão
  de avançar mês não leva mais a um período vazio por construção.

- **A tela de marcar mostra o local e o fuso reais, e dá para registrar o desfecho** Ao marcar um horário, o painel dizia "Presencial · Sala 2" e "horários no fuso
  America/Sao_Paulo" para todo mundo — texto de exemplo que nunca era trocado pelo
  que estava configurado no tipo de agendamento. Quem atende em outro fuso via a
  hora errada anunciada. Agora ele mostra o local que você cadastrou e o fuso de
  verdade, e some com a linha quando não há o que mostrar, em vez de inventar.

  No histórico, os botões "Realizado" e "Faltou" ficavam sempre cinzas, dizendo que
  estariam disponíveis quando a agenda estivesse conectada ao Google — o que nunca
  teve relação. Agora funcionam. Marcar "Faltou" devolve o horário para outra
  pessoa poder pegar.

- **Compromissos marcados no CRM passam a aparecer no Google Agenda** Quem conectou o Google Agenda não via os compromissos do CRM chegarem lá — nunca,
  em instalação nenhuma. A tarefa que faz esse envio pedia os pendentes ao banco de
  um jeito que o banco recusava, e ela falhava a cada cinco minutos desde que o
  módulo saiu, deixando só um aviso no registro técnico. Agora ela pede certo, e o
  que já está marcado sobe na primeira rodada depois da atualização. Não é preciso
  reconectar nada nem mexer em arquivo: a atualização já traz a mudança do banco.

- **A tela de Notificações passa a dizer o que falta para o aviso chegar com a aba fechada** A tela dizia que o aviso por Push "já funciona", sem conferir se esta instalação
  tinha como enviá-lo. Quem ligava a opção via o navegador pedir permissão,
  concedia, e depois não recebia nada com a aba fechada — sem nenhuma pista do
  motivo, e sem como descobrir o que fazer.

  Agora, quando faltam as chaves do Web Push, a própria tela avisa que os avisos
  só aparecem com o site aberto e mostra o comando para gerar o par de chaves e
  onde colocá-lo. Quando as chaves já estão no lugar, ela anuncia que o aviso
  chega também com a aba fechada e para de pedir configuração.

  **Você não precisa fazer nada.** A opção de Push continua podendo ser ligada dos
  dois jeitos: mesmo sem as chaves, o aviso na bandeja do sistema já funciona
  enquanto o DeskcommCRM está aberto numa aba.

- **A Agenda passa a mostrar só a organização que está selecionada** Quem administra mais de uma empresa na mesma instalação via a Agenda somando as
  duas: os tipos de agendamento apareciam repetidos, e clicar em metade deles
  respondia que o tipo não foi encontrado. Nada estava duplicado no banco — a tela
  é que mostrava as duas empresas juntas. Agora ela mostra só a que está
  selecionada no alto da página, e trocar de empresa troca a lista. O mesmo valia
  ao abrir um contato, um lead ou um funil pelo endereço direto. Para quem tem uma
  empresa só, nada muda.

- **Arquivar um material não liberava o espaço** Arquivada, a fonte continuava ocupando o lugar e não dava para criar outra do mesmo tipo —
  nunca mais, sem mensagem que explicasse.

- **Cadastrar a chave da OpenAI pela tela não ligava a base de conhecimento** O produto dizia, em duas telas, que a OpenAI é necessária "para indexar o seu material" — e
  o motor só olhava para a chave do arquivo de configuração da instalação. Quem cadastrou a
  chave em IA › Credenciais e viu o material parado estava vendo esse defeito. Agora a chave
  sai da sua organização, e a tela de conhecimento **diz qual está valendo**.

- **O mesmo celular com e sem o nono dígito deixa de virar dois contatos** `+55 32 8479-3302` e `+55 32 98479-3302` são a mesma pessoa, e o CRM tratava as
  duas grafias como contatos diferentes. O efeito aparecia no pior momento: a
  resposta do cliente entrava no cadastro errado, o follow-up não a reconhecia
  como resposta, e a mesma pergunta era enviada de novo.

  Agora o CRM guarda e mostra sempre a forma com o nono dígito, encontra a pessoa
  pelas duas grafias na entrada, e **junta os pares duplicados que já existiam**
  na sua base ao atualizar. Fixo e número estrangeiro não mudam. O envio ao
  WhatsApp continua tentando as duas grafias, como antes.

  E a resposta do lead passa a acordar o follow-up: quem responde antes do prazo
  não fica esperando o relógio para seguir no fluxo.

- **Conversas marcadas como aproveitáveis eram perdidas** A rotina que as prepara gravava zero trechos por um erro de configuração do banco, e mesmo
  assim as marcava como aproveitadas — o que as tirava da fila para sempre.

- **Duplicar um assistente perdia o escopo dele** A cópia nascia sem os funis em que o original mexia — e teria nascido sem os materiais
  também. Criar assistente pela API tinha o mesmo problema: o pedido era aceito e metade dos
  campos, descartada.

- **O botão de aviso na tela de Notificações não aparece mais ligável para depois se desligar sozinho** Quem tem as notificações bloqueadas no próprio navegador via, por um instante,
  o botão de Push disponível — e ele se desabilitava sozinho logo em seguida. Um
  clique naquele intervalo não fazia nada, porque a resposta do navegador já
  estava dada.

  A tela passa a consultar o navegador antes de desenhar o botão, em vez de
  desenhá-lo primeiro e corrigir depois. Você não precisa fazer nada.

- **O agente descartava paráfrases** O corte de semelhança usado no atendimento era mais rígido do que o calibrado com medição:
  "posso trocar se não servir?" era jogado fora mesmo com a resposta escrita no seu material.
  Agora os três lugares que decidiam isso usam o mesmo valor.

- **O aviso de "publique seus horários" agora leva até onde se publica** Quem abria a Agenda numa instalação nova encontrava o aviso de que ainda não
  havia horários publicados — e nenhuma indicação de onde publicá-los. A tela
  sempre existiu, em Equipe › Atendimento, mas se anunciava como "status, carga e
  capacidade" e nada ali dizia "horários". Agora o aviso é um link direto para ela,
  já com a aba certa aberta, e a seção diz para que serve. Nada precisa ser
  reconfigurado: quem já publicou a jornada continua com ela.

- **O conhecimento cadastrado ia parar no assistente errado** Se a sua organização tem mais de um assistente, todo material cadastrado era preparado
  para o *primeiro* deles — sempre. O segundo assistente nunca aprendia nada, sem erro, sem
  aviso, sem nada na tela. E a tela de conhecimento só existia para o assistente que veio
  com a instalação: qualquer assistente criado por você era invisível ali.
  Depois de atualizar, o que cada assistente já lia continua valendo. Mas o material que
  você tinha cadastrado para um assistente que não é o da instalação nunca chegou a ser
  aprendido de verdade — ele aparece no acervo e precisa de um "Preparar de novo" para
  virar consulta. Vale conferir, em cada assistente, o que ele consulta.

- **Preparar um material derrubava o outro** Enquanto havia um único índice por assistente, a rotina de conversas e a de perguntas
  frequentes competiam: a que rodasse por último apagava o acervo da outra, em silêncio. Cada
  material passa a ter o índice dele.

- **A página do projeto passa a anunciar a versão certa sozinha** Quem chega pelo GitHub via a versão anterior anunciada como a mais recente,
  mesmo depois de a nova sair, porque só a etiqueta da versão era criada
  automaticamente e o anúncio na página dependia de alguém publicar à mão. Agora
  os dois saem juntos. Para quem já roda numa VPS nada muda: a atualização sempre
  usou a etiqueta, não o anúncio.

- **Segurança: qualquer pessoa da equipe podia apagar a base de conhecimento** As quatro tabelas do acervo aceitavam escrita de qualquer papel, inclusive o mais restrito,
  por fora das telas do produto. Agora exigem gerente ou administrador, como as telas sempre
  exigiram.

- **Sem chave, o material ficava parado para sempre e ninguém era avisado** Ele nascia como "pronto", nada acontecia, e cadastrar a chave depois não recuperava o que
  ficou para trás. Agora o material mostra **"Esperando a chave"**, um aviso abre na Central,
  a própria tela de conhecimento oferece cadastrar a chave ali mesmo — e a preparação recomeça
  sozinha quando ela chega. Nada do que você enviou é perdido.

- **Tipo de agendamento novo já nasce com um responsável** Quem criava um tipo de agendamento — "Call Estratégica", "Retorno de 15 minutos"
  — recebia de volta o aviso "sem responsável, não aparece para marcar", sem ter
  deixado de preencher nada: a tela é que criava o tipo sem dono. Agora ele nasce
  com quem está criando, e continua sendo possível escolher "Definir depois" de
  propósito. Nesse caso o aviso virou um atalho: clicar nele abre onde se define o
  responsável. O seletor também passou a mostrar o nome das pessoas em vez de um
  pedaço do identificador, e agora é possível remover o responsável depois de
  definido — o que a tela já oferecia e o sistema ignorava.

## [1.7.0] — 2026-08-27

### Adicionado

- **Agenda: marcar, remarcar e cancelar compromissos pela tela** O sistema ganhou uma Agenda. Dá para criar tipos de compromisso, ver a grade da
  semana, marcar um horário e remarcar ou cancelar pela própria tela, com o motivo
  registrado. A IA também consegue consultar os horários livres e marcar durante o
  atendimento, sem ninguém sair da conversa.

  Quem usa Google Agenda pode conectar a sua conta em Configurações, e os
  compromissos passam a aparecer nos dois lados. Isso é opcional: sem conectar, a
  Agenda funciona igual, e quem não mexer em nada não precisa fazer coisa alguma
  depois de atualizar.

### Corrigido

- **A versão só é publicada pelo caminho da release** Uma correção no nosso próprio processo de publicação, feita antes de causar
  problema: o sistema que cria a versão decidia apenas por haver um número novo
  escrito no histórico de mudanças. Bastava alguém escrever esse número junto de
  outra alteração para a versão sair sozinha, sem passar pela aprovação. Agora ele
  exige também a marca de que aquilo foi de fato um fechamento de versão.

- **A tela de atualização mostra tudo o que mudou desde a sua versão** Antes ela mostrava só o texto da versão mais nova. Quem pulava versões — por
  exemplo, quem estava na 1.4.0 e atualizava direto para a 1.6.0 — nunca via o que
  tinha mudado no meio do caminho, e isso incluía os avisos de coisas que exigiam
  a sua ação. Agora a tela lista todas as versões entre a sua e a nova, com os
  avisos reunidos no topo e cada um dizendo de que versão veio.

## [1.6.0] — 2026-08-26

### Adicionado

- **Formulários do Respondi entram como lead, com as respostas na ficha.** Antes, quem ligava
  um formulário do Respondi ao CRM recebia um erro e **nenhum lead era criado** — o webhook
  chegava com as respostas dentro de uma estrutura que o CRM não sabia ler, e a captação era
  recusada inteira. Agora o nome, o telefone, o e-mail e cada pergunta respondida chegam na
  ficha do contato, e o lead nasce no funil como qualquer outro. **Telefone sem código de
  país é lido como brasileiro** (`(11) 99999-8888` vira `+5511999998888`, a mesma regra que o
  WhatsApp já usava); número de fora do Brasil precisa vir com o `+` e o código do país.
- **Quem recusa contato no formulário aparece na linha do tempo.** Se a pessoa marcou que
  **não** aceita receber mensagens, isso vira um evento visível na ficha dela — em vez de a
  equipe descobrir o silêncio depois, sem saber por quê. Recusa é informação, não ausência
  de informação.
- **Todo lead que chega pelo formulário do Respondi já entra triado.** Cada envio é lido na
  hora e ganha, na ficha, uma classe (A, B, C ou D) calculada a partir da pontuação do próprio
  formulário — e, quando falta a pontuação, o valor honesto **"não avaliado"**, nunca uma
  classe chutada. Quem não tem telefone utilizável ou recusou o contato entra marcado como
  **desqualificado**, com o motivo. E o que **precisa de olho humano** — nome que parece spam,
  o mesmo telefone chegando com outro nome, ou um valor de investimento que contradiz o outro —
  fica sinalizado como **aguardando revisão**, sem travar nada: o lead entra no funil do mesmo
  jeito e continua elegível para o primeiro contato. Tudo isso aparece na linha do tempo da
  ficha, então dá para ver **por que** um lead foi parar onde foi parar.

### Corrigido

- **A IA avisa o cliente antes de chamar uma pessoa — antes ela saía de campo calada.**
  Quando o atendimento automático parava e a conversa ia para a fila humana, o cliente
  não recebia mensagem nenhuma: ele falava, e ninguém respondia. Acontecia nos dois
  caminhos que param a IA, e o pior deles era o silencioso — a IA tinha acabado de
  **perguntar o e-mail do cliente**, o sistema detectou insatisfação na mensagem dele e
  desligou o automático; o cliente respondeu a pergunta e ela caiu no vazio. Agora, em
  qualquer um dos caminhos, sai uma mensagem antes do silêncio, e ela é honesta com o
  estado da sua equipe: com gente disponível ela convida a aguardar; sem ninguém livre
  no momento, diz que o pedido ficou registrado; e numa instalação que ainda não
  configurou atendente nenhum, **não promete contato**. Quem pediu para **parar** de
  receber mensagens recebe a confirmação da parada, não uma oferta de atendente.
- **Quem vai assumir a conversa agora sabe se o cliente foi avisado.** O aviso na Central
  passou a dizer, em uma linha, se a pessoa do outro lado já sabe que alguém está vindo —
  é o que muda a primeira frase que o atendente digita.
- **Conversa parada por insatisfação detectada agora abre aviso na Central.** Esse caminho
  devolvia a conversa à fila e calava a IA sem avisar ninguém: o cliente sem resposta e a
  equipe sem sinal de que havia alguém esperando. Agora ele abre o mesmo aviso que os
  outros caminhos já abriam, e sem duplicar quando dois motivos disparam na mesma conversa.
- **O agente voltou a ouvir os áudios que chegam.** Quem mandava um áudio ouvia de volta
  "não consigo ouvir mensagens de voz" — e a transcrição ficava pronta no sistema meio
  minuto depois, sem ninguém para usá-la. A causa era de ritmo: as tarefas de bastidor
  (baixar o áudio, transcrever, tratar mídia) só eram acordadas uma vez por minuto, e a
  resposta ao cliente não espera tanto. Medido numa instalação real: a cadeia levava de
  103 a 188 segundos, e passou a levar 18. A transcrição em si sempre levou 4 segundos —
  o resto era fila. Nada para você fazer: vale assim que atualizar.
- **A caixa de conversas voltou a se atualizar sozinha — antes só recarregando a página.**
  A mensagem do cliente chegava, ficava guardada certinho, e a tela continuava parada: quem
  estava com a conversa aberta, olhando, não via nada até apertar F5. Valia também para o
  funil, o histórico do contato e as telas da IA. A causa veio de fora — uma peça de terceiros
  que o sistema usa mudou de comportamento numa atualização, e o aviso de "chegou coisa nova"
  passou a ser recusado em silêncio, sem erro em lugar nenhum. Agora a tela recebe de novo na
  hora, e ela também se recupera sozinha: se a conexão em tempo real cair, a lista e a
  conversa voltam a se sincronizar em pouco tempo em vez de ficar congeladas num passado que
  parece presente. Nada para você fazer — vale assim que atualizar.
- **A automação parou de dizer "Sucesso" para mensagem que ela nem tentou mandar.** Quando o
  envio era pulado — contato sem telefone, contato bloqueado, contato que recusou receber
  mensagens — a execução aparecia na aba Atividade como bem-sucedida. Pior que o defeito que a
  versão passada corrigiu: aquele pelo menos tinha tentado. Agora aparece como **Falhou**, com
  a razão.
- **Quem recusa receber mensagens no formulário para de receber automação.** A recusa já ficava
  visível na linha do tempo, mas nada no motor a lia — as automações de WhatsApp saíam do
  mesmo jeito. Agora a recusa fica registrada na ficha da pessoa e as duas ações de envio
  automático (mensagem escrita por você e mensagem escrita pela IA) a respeitam. Vale também
  quando a pessoa **já era seu contato** e mudou de ideia num envio novo. **Quem nunca
  respondeu à pergunta continua recebendo normalmente** — não perguntar não é a mesma coisa
  que ouvir "não".

### Alterado

**O Tailwind passou da versão 3 para a 4.** Para quem roda numa VPS, não muda nada:
nenhuma variável nova, nenhum passo manual, o `update.sh` segue igual. O que muda é a
aparência de algumas telas — e para melhor, na maioria dos casos:

- **Avisos e destaques que não apareciam passam a aparecer.** O jeito antigo de escrever
  "esta cor com 10% de opacidade" era descartado em silêncio quando a cor vinha do tema —
  então o fundo rosado do aviso de erro, a borda avermelhada do campo inválido e vários
  realces de seleção simplesmente não pintavam. São 62 marcações assim, em 252 lugares,
  que agora mostram o que sempre deveriam ter mostrado.
- **O respiro entre o rótulo e o campo do formulário foi mantido.** A nova versão mudou de
  que lado o espaço é aplicado, e isso colava o rótulo no campo em todo formulário do
  sistema. Corrigido antes de sair.

### Corrigido

- A lista de opções de um `<select>` nativo perdeu 2px de recuo interno. Efeito visual
  não confirmado — o menu é desenhado pelo sistema operacional, não pelo navegador.

## [1.5.0] — 2026-08-25

O histórico de quem chega pelos seus formulários agora existe — inclusive de quem **não**
entrou. As automações passam a poder responder com uma mensagem escrita pela IA a partir do
que a pessoa preencheu. E a automação parou de marcar "Sucesso" para mensagem que nunca
chegou ao cliente.

O Inbox passa a dizer **quem manda em cada conversa** — e o conserto principal não é de tela:
clicar "Assumir" não parava o atendimento automático, então os dois respondiam o mesmo cliente.

### ⚠️ Requer atenção

**O horário em que as automações mandam mensagem passa a ser o seu, e não o do servidor.**
A proteção de horário da automação era medida pelo relógio da máquina, que roda em UTC —
então a faixa "7h às 22h" era, na prática, **4h às 19h de Brasília**. Duas consequências
que você talvez tenha visto sem saber a causa: uma automação disparada às 19h30 não saía e
ficava esperando até as 4h da manhã seguinte; e uma disparada de madrugada saía, mandando
mensagem para o cliente às 5h. Agora vale o seu fuso, e **vale a faixa que você configurou
em Conexões › Proteção de envio** — a mesma que a IA já respeitava. Se você apertou ou
ampliou esse horário achando que só mexia com a IA, confira: agora ele também rege as
automações. Quem nunca mexeu fica com 7h às 22h no **horário de Brasília**. Se o seu negócio fica em outro
fuso, escolha o seu em **Conexões › Proteção de envio**, no campo "Fuso horário da janela" — e
confira conexão por conexão, porque essa escolha é de cada número, não da instalação inteira.

**Assumir uma conversa agora PARA o atendimento automático nela. Antes não parava, e os dois
respondiam o mesmo cliente.** Quem clicava "Assumir" no Inbox ganhava a conversa na tela, mas o
automático continuava respondendo por baixo — ele só ficava quieto por 5 minutos depois que o
atendente mandava uma mensagem, e voltava a falar sozinho em seguida. Agora assumir e transferir
silenciam o automático naquela conversa, e **"Liberar" ou "Fechar" desfazem o silêncio que a
pessoa pôs**. Há uma exceção que importa: quando foi o próprio automático que passou o caso
para uma pessoa, "Liberar" e "Fechar" **não** o trazem de volta — ali quem devolve é o botão
**"Devolver ao automático"**, no topo da conversa. É justamente o caso das conversas que
aparecem na aba "Fila" (veja o aviso abaixo). Se a sua
equipe se acostumou a assumir a conversa e deixar a IA responder junto, esse hábito muda aqui.

**A distribuição por rodízio NÃO cala o automático** — distribuir é escolher quem cuida se precisar,
não tomar a conversa. Só o clique de uma pessoa silencia.

**A aba "Fila" vai mostrar mais conversas do que mostrava, e o número do badge pode subir de uma
vez.** Não é conversa nova: são as que a IA já tinha passado para uma pessoa e que não apareciam em
aba nenhuma. Se o número saltar depois de atualizar, é isso — e vale olhar, porque são pessoas
esperando resposta há mais tempo do que você imaginava.

Esta versão **mexe no banco de dados**. O `update.sh` aplica sozinho; não há passo
manual — são tabelas e estados novos: o histórico de captação, o estado de espera das
automações e o registro de quem está no comando de cada conversa.

**Se você está vindo da 1.4.0, os dois avisos abaixo são da 1.4.1 e valem para você.** A tela de
atualização mostra só a seção da versão que você está instalando, então eles vão repetidos aqui
para não passarem em branco. Se você já atualizou para a 1.4.1, já os leu — pule.

- **A IA passa a atender aos domingos, e antes não atendia.** O padrão de fábrica da janela
  anti-banimento mudou na 1.4.0: domingo era dia mudo e passou a ser dia normal (a faixa de
  horário continua a mesma). Se o seu negócio depende de silêncio no domingo, desligue em
  **Conexões › Proteção de envio**, na chave "Enviar aos domingos", por canal. Quem já tinha
  mexido ali teve a escolha respeitada. **Novidade desta versão:** essa chave passou a valer
  também para as automações — desligá-la faz o lead que preencher seu formulário no domingo
  só ser abordado na segunda de manhã.
- **Duas conexões oficiais do WhatsApp com a mesma conta da Meta: fica com o identificador a
  conexão MAIS RECENTE**, e a mais antiga recebe o sufixo `-conflito-`. Nada foi apagado. A 1.4.0
  disse o contrário — se você apagou a conexão SEM o sufixo por causa daquela frase, era a que
  estava funcionando; reconecte o número em Conexões.

### Adicionado

- **"Leads recebidos", em Webhooks: quem chegou pelo formulário, com o que preencheu.**
  Até aqui, o formulário do seu site entregava o lead e não sobrava registro nenhum de como
  ele chegou. Agora há uma aba com a lista: nome, data e hora, de qual formulário veio, a
  página em que a pessoa estava, o endereço de internet dela e as etiquetas de campanha
  (`utm_source` e companhia). Clicando na linha, todos os campos do formulário como ela
  preencheu, e um atalho para o lead no funil. Dá para filtrar por busca, por origem, por
  resultado e por período.
  **E aparece também quem NÃO entrou.** Um formulário cujos campos o CRM não reconhece era
  recusado em silêncio: quem colou o endereço no site só sabia que "não chegou nada", sem
  ter onde olhar. Agora a tentativa aparece na lista como *Não entrou*, com o motivo escrito
  em português e os campos crus do jeito que vieram — que é o que permite consertar o
  formulário em vez de adivinhar.
- **Nas automações, no "então": "Mensagem escrita pela IA".**
  Antes só dava para mandar um texto pronto com `{{nome}}` e `{{telefone}}`. Se o seu
  formulário pergunta o segmento, o tamanho da equipe e a maior dificuldade de hoje, quem
  tem 3 funcionários e quem tem 300 recebiam a mesma frase. Agora você escolhe um agente já
  **publicado**, escolhe o número, e escreve no campo *"O que a IA deve fazer com esses
  dados"* — por exemplo, "cite a dificuldade que ela citou e ofereça uma conversa de 15
  minutos". A IA recebe as respostas do formulário e essa sua instrução, e sabe que é a
  primeira mensagem de alguém que acabou de preencher e não está esperando resposta. É o
  mesmo desenho da instrução de um passo de follow-up.
  Quem envia continua sendo a automação — com horário de envio, descadastro e espaçamento
  entre mensagens valendo igual. A IA escreve o texto; ela não fala com ninguém por conta
  própria.

### Corrigido

- **A automação dizia "Sucesso" para mensagem que não chegou ao cliente.** Era o relato que
  originou boa parte desta entrega: automação ligada, lead entrando pelo formulário, a aba
  Atividade mostrando um "Sucesso" verde — e nenhuma mensagem no celular de ninguém. A
  automação só sabia perguntar se tinha dado erro de programa; ela não olhava se a mensagem
  de fato saiu. Agora ela olha: quando o envio falha, o resultado aparece como falha, com o
  motivo em português ("Não conseguimos falar com o serviço de WhatsApp. Confira se ele está
  no ar."), e um aviso é aberto na **Central de avisos** — o menu "Alertas", dentro de IA › Acompanhar o
  agente — **nomeando a regra que falhou**,
  porque um erro que só existe numa aba que ninguém abre é um erro invisível.
- **A automação que estava só esperando o horário parecia não ter rodado.** Ao adiar um
  envio, ela não gravava nada: "não apareceu nada na Atividade" e "a automação não funcionou"
  eram a mesma tela. Agora a espera é um estado visível na aba Atividade — **Aguardando envio** —, com o motivo ao
  lado. Nem sempre é o relógio: o mesmo estado aparece quando o número de WhatsApp está
  desconectado, e aí o que resolve é reconectar em Conexões, não esperar.
- **O agente ficava mudo quando o provedor dele era diferente do provedor padrão da
  organização.** Quem publicou o agente numa IA (por exemplo OpenAI) enquanto a organização
  continuava configurada em outra (Anthropic) tinha TODA mensagem de WhatsApp engolida: a
  conversa ficava sem resposta, sem erro visível na tela do agente. Por baixo, um verificador
  interno saía com o endereço de uma IA e o nome de modelo da outra, tomava "modelo inexistente"
  e derrubava o atendimento inteiro antes de o agente falar. Não era preciso mexer em nada para
  cair nisso — bastava a combinação. O rastro sempre esteve em **IA › Execuções** e o aviso em
  **Central de avisos** ("Job descartado após esgotar tentativas"); o que faltava era o
  atendimento acontecer.
- **O papel Operador mandava o modelo escolhido para o provedor errado**, pela mesma razão, e
  o campo "Modelo do Operador" deixado em branco não fazia o que a tela prometia: ele diz *"A
  mesma que conversa"* e usava o modelo padrão da organização. Agora vazio herda de verdade o
  modelo do Conversador.
- **O painel de Provedores de IA mostrava o modelo errado** nos pontos que herdam do agente
  (classificador de etapa, detector de manipulação, verificador de promessa, resumo de
  conversa, checkpoint, sugestão de resposta e a mensagem escrita pela IA nas automações):
  anunciava o padrão da organização enquanto o sistema usava o do agente. A coluna passa a
  mostrar o que de fato roda, e diz de quem herdou. **A "Mensagem escrita pela IA" desta
  mesma versão caía no primeiro item desta lista** — nas instalações com agente num provedor
  diferente do padrão da organização, ela não sairia.

- **A promessa da 1.4.0 sobre o limite de gasto agora é verdade.** Aquela versão disse que, quando o
  limite para a IA, "as conversas que estavam sendo atendidas vão para a fila de atendimento
  humano". Elas iam — mas a fila na tela não as mostrava: a aba, o contador e o painel do gerente
  procuravam um estado e a conversa escalada ficava em outro. Quem confiou no aviso e foi olhar a
  fila não encontrou nada lá. Vale para toda passagem para humano, não só a do limite.
- **O número da fila que o cliente ouve e o que a equipe vê eram contados de formas diferentes.** O
  "você é o Nº da fila" enviado pelo WhatsApp incluía as conversas escaladas; o número mostrado ao
  atendente não. Agora é a mesma conta dos dois lados.
- **Dava para saber quem atende uma conversa pela IA, mas não pela tela.** O nome do atendente
  chegava ao agente e não ao Inbox, que só tinha o código interno. O cabeçalho e a lista passam a
  mostrar **quem está no comando** — pessoa (com nome e iniciais) ou automático —, e o selo diz o
  **motivo** quando o automático está parado: alguém assumiu, está pausado para aquele cliente, ou
  volta sozinho em instantes.
- **Faltava o botão de desligar.** Havia "Devolver ao automático" e nada para pausá-lo — ele só
  parava por conta própria. Agora o mesmo lugar tem os dois lados.
- **Assumir, transferir e liberar não apareciam no histórico da conversa.** Passavam sem deixar
  rastro no painel lateral; o motivo escrito ao transferir ficava só no registro de auditoria, que
  o atendente não abre. Agora as quatro ações viram linha na atividade, **com o nome de quem fez** —
  antes toda ação humana aparecia como "Você/time".
- **Conversa encerrada deixava de dizer quem a atendeu**, justamente na aba "Fechadas".
- **Numa instalação sem nenhuma IA configurada, a tela dizia "Automático atendendo".** Não havia
  automático nenhum: eram conversas sem ninguém.
- **Quem não enxerga uma conversa conseguia ler o histórico de quem a atendeu.** Com a visibilidade
  restrita por atendente, o registro de troca de responsável não respeitava esse limite.

## [1.4.1] — 2026-08-25

O primeiro acesso passa a **perguntar como você já usa o seu número**, em vez de supor que
todo mundo conecta lendo um código no celular. Instalar numa máquina que já tem o CRM no ar
deixou de derrubar a instalação existente. E a seção da 1.4.0 descreveu errado duas mudanças
que chegam a todo mundo — uma delas invertida: como a tela de atualização lê o texto congelado
na versão, o conserto do texto só alcança você pela publicação de uma versão nova, que é esta.

### Adicionado

- **O primeiro acesso pergunta como você já usa o seu número, em vez de supor.** Existe mais
  de um jeito de ter WhatsApp para empresa, e cada um conecta de um jeito — mas o passo do
  telefone só sabia um: ele mostrava o código para ler no celular e pronto. Quem tem conta
  oficial na Meta, ou contrata o WhatsApp por uma empresa parceira, passava por ali sem nunca
  ser perguntado; o número entrava cadastrado do jeito errado e a pessoa só descobria depois,
  em outra tela, com o funcionário já montado por cima. Agora o passo abre com a pergunta e
  três respostas: **ler um código com o celular** (que é como quase todo mundo faz e segue
  sendo o caminho mais curto), **conta oficial na Meta**, ou **provedor parceiro** — e cada
  uma leva ao formulário certo, ali mesmo, sem sair do passo a passo. Escolher errado não
  tranca nada: dá para voltar e trocar. E nada é criado enquanto você não escolhe — antes, o
  número era cadastrado como "por código" só de você chegar na tela.
- **Quem escolhe a conta oficial é avisado ANTES de ir buscar as credenciais.** Esse caminho
  precisa de duas configurações no servidor que a instalação não cria sozinha, e sem elas o
  número **envia mas nunca recebe** — sem erro em lugar nenhum, que é o pior jeito de falhar.
  A tela diz isso antes de você abrir o painel da Meta, e aponta o caminho que funciona hoje.

### ⚠️ Requer atenção

**A IA passa a atender aos domingos, e antes não atendia. A 1.4.0 fez essa mudança e não
avisou.** O padrão de fábrica da janela anti-banimento mudou: domingo era dia mudo e passou a
ser dia normal (a faixa de horário continua a mesma). Quem nunca mexeu nessa configuração —
que é a maioria — recebeu a mudança na atualização, sem escolher. Se o seu negócio depende de
silêncio no domingo, desligue em **Conexões › Proteção de envio › "Enviar aos domingos"**, por
canal. Se você já tinha mexido ali, a sua escolha foi respeitada e nada mudou.

**Se você tem duas conexões oficiais do WhatsApp com a mesma conta da Meta, a 1.4.0 disse o
contrário do que acontece — confira antes de apagar qualquer uma.** O texto dizia que a
atualização "mantém a mais antiga". É o inverso: **fica com o identificador a conexão MAIS
RECENTE** (criá-la exigiu provar posse da conta na tela), e é a **mais antiga** que recebe o
sufixo `-conflito-`. Nada foi apagado. A conexão com o identificador limpo é a que continua
recebendo; a marcada como conflito aparece como falha na verificação de saúde, e isso é
esperado. **Se você apagou a conexão sem o sufixo por causa daquela frase, é a que estava
funcionando** — reconecte o número pela tela de Conexões.

Fora isso, nada exige ação sua. Não há mudança de banco de dados nesta versão.

### Corrigido

- **Instalar numa VPS que já tem o CRM no ar não derruba mais a instalação existente.**
  O instalador confundia a instalação de outra pasta com ele mesmo sendo rodado de novo e
  subia por cima: o site seguia no ar, mas passando a usar o banco da pasta nova — e o
  primeiro sintoma era a senha "parar de funcionar". Agora ele para antes de tocar em
  nada, diz em que pasta está a instalação que já existe e ensina como atualizá-la. Isso
  vale em qualquer arranjo de servidor — inclusive nas VPS em que o painel da hospedagem
  (Hostinger, Coolify, Dokploy) é quem atende as portas, e nas pastas que já tinham
  concluído uma instalação antes, onde a checagem anterior se desligava sozinha.
- **`salir` sozinho não descadastrava.** A 1.4.0 anunciou que "`baja`, `salir` e
  `no quiero recibir` descadastram"; medido com a função real, `baja` e `no quiero recibir`
  funcionavam e `salir` não — a palavra estava fora da lista. `salir` é o `sair` em espanhol,
  que já estava lá desde sempre. Continua valendo só a palavra **sozinha**: "voy a salir
  ahora" tem três palavras e não bloqueia ninguém.
- **A importação de planilha assume Brasil, e isso não estava escrito em lugar nenhum.**
  Telefone sem código de país entra como brasileiro: `(11) 99999-8888` vira
  `+5511999998888` — a mesma regra que o WhatsApp já usava ao receber mensagem. Se a sua
  planilha tem números de fora do Brasil, escreva-os com o `+` e o código do país (`+351…`),
  que aí são respeitados como estão. O comportamento não mudou; o que faltava era a frase.
- **Um controle citado pelo nome errado.** A 1.4.0 mandava procurar "Parar a IA no limite" na
  tela de orçamento de IA. O rótulo real mostra o seu número: "Parar a IA ao chegar em
  US$ 50,00". Nada mudou na tela — mudou a descrição.

## [1.4.0] — 2026-08-24

Esta versão muda o primeiro acesso. Instalar deixou de ser "configurar uma IA" e passou a ser **montar um funcionário e vê-lo atender antes de terminar**: você diz como ele se chama, o jeito dele falar e as regras da casa, monta o quadro de clientes do **seu** ramo — não o de loja virtual que todo mundo ganhava igual — e, no último passo, conversa com ele como se fosse um cliente. Nada sai pelo WhatsApp; você só confere que ele funciona antes de confiar nele. Junto disso, seis causas diferentes que deixavam uma IA publicada **muda** foram medidas num servidor real e consertadas uma a uma; o sistema passou a ser usável no celular; e você pode pôr o seu nome, o seu logo e a sua cor em tudo — pela tela, sem linha de comando.

### ⚠️ Requer atenção

**Desta vez, rodar o `update.sh` UMA vez basta — a instrução da 1.3.0 não vale mais.** A
versão anterior pedia duas execuções porque a primeira deixava o processo que faz a IA
atender "solto": acompanhando o desenvolvimento em vez de ficar parado na sua versão, como o
resto do sistema. Isso acabou. A atualização agora fixa as três partes do sistema na mesma
versão de uma vez só, e se ainda assim alguma ficar solta — é o caso de quem está vindo de
uma versão anterior à 1.3.0 — o próprio sistema fecha essa ponta sozinho em até 5 minutos,
sem você fazer nada. Rodar duas vezes por hábito não estraga nada: a segunda vez responde
"você já está na versão mais recente" e não toca em nada.

**Antes de ligar a parada automática da IA, confira o número do seu limite.** Ele sempre foi
em dólar, e a tela dizia real (está explicado acima). Quem escreveu "50" pensando em reais
tem, na verdade, um limite de US$ 50 — cerca de cinco vezes maior do que imaginava. Seu
limite não foi alterado; o que mudou é a tela finalmente dizer a verdade. Como a parada
automática nasce desligada em todo mundo, dá tempo de olhar o número com calma antes de
armá-la.

Fora isso, nada exige ação sua. O arquivo de configuração criado na sua instalação continua
valendo como está: tudo que é novo nesta versão já vem com um valor padrão, e a própria
atualização acrescenta o que faltar. O banco de dados também passa a se limpar sozinho a
partir daqui, jogando fora registro técnico velho que ninguém lê — conversa, contato,
mensagem e histórico de atendimento não são tocados, e não há nada para você configurar.

**Se você tem DUAS conexões oficiais do WhatsApp com a mesma conta da Meta, uma delas vai
mudar de nome.** Era possível cadastrar a mesma conta duas vezes — numa agência com dois
clientes, ou num número que trocou de empresa — e, enquanto isso durou, as mensagens
recebidas eram descartadas em silêncio para as **duas**. A atualização mantém a mais antiga e
marca a outra como conflito, acrescentando `-conflito-` ao identificador dela. **Nada é
apagado**: se você encontrar uma conexão com esse nome, é essa a razão — confira qual das duas
deve continuar e apague a que sobra.

**Se você usou o botão "Configurar Catálogo" na tela de conhecimento, confira o que ficou
gravado.** Ele salvava o que você escrevia como se fosse uma pergunta e resposta, não um
catálogo — então o conteúdo está lá, mas na gaveta errada. Vale reabrir e refazer.

**Se o seu sistema ainda chama a sua empresa de "Minha Empresa", troque em Configurações.** A
instalação cria a empresa com esse nome provisório, e o primeiro acesso trazia esse texto já
escrito no campo — quem seguiu adiante sem apagar ficou com ele. Agora o campo vem vazio, mas
quem já passou por ali precisa corrigir à mão.

### Adicionado

- **Instalar deixou de ser "configurar um sistema": agora você monta um funcionário e o vê
  atender antes de terminar.** O passo a passo do primeiro acesso foi de 4 para 6 etapas e
  mudou de assunto. Ele abre mostrando o que a sua instalação já trouxe pronta — servidor e
  banco de pé, qual inteligência artificial foi contratada, se o WhatsApp está pronto para
  parear —, em vez de um formulário em branco. O antigo "Configurar IA" virou **"Treine seu
  funcionário"**: como ele se chama, o jeito dele falar e — o campo que faltava — as regras
  da casa (horário de atendimento, o que nunca prometer, como chamar o cliente). Ali mesmo a
  chave da inteligência artificial é testada de verdade: não "a chave foi aceita", que um
  provedor responde até com a conta zerada, mas uma resposta real, que é a única coisa que
  prova que há crédito. Se a instalação veio sem chave, o campo para colar a sua está nessa
  tela, um clique antes de o funcionário nascer com ela. Entrou o passo **"Onde ele
  organiza"**, que monta o quadro de clientes do **seu ramo**: uma clínica termina com "Quer
  agendar" e "Consulta marcada", em vez do quadro de loja virtual — "Carrinho abandonado",
  "Em separação", "Enviado" — que toda instalação ganhava igual, sem nunca ter sido
  perguntada em que ramo entrou. Você pode renomear, remover e acrescentar colunas antes de
  gravar. E entrou o passo **"Ver ele atender"**: você escreve como se fosse um cliente e lê
  a resposta dele antes de terminar, sem nada sair pelo WhatsApp e sem criar conversa nenhuma
  — antes, o último clique despejava você numa caixa de conversas vazia, depois de montar um
  funcionário que você nunca tinha visto fazer nada. O funcionário que nasce dali também é
  outro: deixou de ser um respondedor de perguntas e já vem sabendo mexer no CRM sozinho —
  procurar o cliente, anotar o que ele informou, criar a oportunidade no funil e mover o
  cliente de etapa —, apontado para o funil certo e sabendo dizer o que o seu negócio faz. E,
  no fim, em vez de te largar numa tela vazia, o sistema se apresenta: as seis partes
  principais, cada uma com uma frase sobre o que ela faz por você.
- **Ponha o seu nome, o seu logo e a sua cor no sistema — pela tela, sem linha de comando e
  sem reiniciar nada.** Em *Administração › Marca*, quem é dono da instalação troca o nome do
  sistema, escolhe a cor da marca e sobe o arquivo do logo (PNG ou JPG, até 512 KB). Salvou,
  recarregou: a barra lateral, os botões, o destaque que aparece ao redor do campo em que você
  está digitando, o título da aba e o ícone do navegador já estão repintados. Até esta versão,
  a única forma de trocar a marca era editar um arquivo no servidor por linha de comando e
  reiniciar o sistema inteiro — e quem editava o código para conseguir isso perdia a mudança
  na atualização seguinte, quase sempre sem perceber. A cor não é aplicada crua: o sistema
  deriva onze tons dela e mostra onde cada coisa vai pousar antes de você salvar; se a cor
  escolhida deixaria o texto do botão ilegível no tema escuro, ele anda os degraus necessários
  sozinho. Nada de escolher amarelo e descobrir depois que o botão ficou branco no branco. E
  cada empresa dentro da mesma instalação pode ter a própria marca, em *Configurações ›
  Marca*, sem depender de quem instalou o sistema: o que ela deixa em branco é herdado da
  instalação.
- **A sua marca sai da tela e alcança o resto do produto.** O ícone da aba do navegador (que
  simplesmente não existia — a aba ficava sem ícone nenhum), o nome que aparece no aplicativo
  autenticador de quem liga a verificação em duas etapas, o nome do remetente dos e-mails e,
  principalmente, os e-mails de confirmação de conta e de recuperação de senha — que até aqui
  chegavam ao seu cliente com o nome do nosso produto, no primeiro contato dele com o sistema.
  O instalador também passou a perguntar a cor da marca: antes ele perguntava só o nome e
  entregava o verde do nosso produto em toda tela e em todo e-mail de acesso, então quem
  instalava para um cliente entregava a marca dele pintada com a cor de outro. Uma ressalva
  que vale conhecer: os e-mails de acesso são lidos de fora do CRM, então trocar a cor pela
  tela depois **não** reescreve esses e-mails — é a resposta dada ao instalador que faz as
  duas pontas nascerem iguais. Uma exceção é deliberada: **o relatório de dados pessoais em
  PDF nunca leva a sua marca.** Ele nomeia a empresa que responde legalmente pelos dados,
  porque é um documento que atende a um direito do titular — pôr ali o nome de quem só
  hospeda inverteria quem responde pelo quê.
- **Dá para usar o sistema pelo celular.** A barra lateral fixa era a única navegação
  existente e nunca sumia: num celular comum ela empurrava o conteúdo para fora da tela, e não
  havia botão nenhum para escondê-la. Agora ela vira uma gaveta que abre pelo topo e fecha
  sozinha ao trocar de tela, e todo botão ganha um alvo de toque de dedo no celular, voltando
  ao tamanho compacto no computador, onde quem aciona é o mouse. Junto veio uma varredura por
  todo o sistema atrás do que empurrava a tela para o lado: os cabeçalhos das páginas, a lista
  de funis, a barra de seleção em massa do quadro de vendas, campos de busca de largura fixa,
  tabelas soltas e os rodapés de "Pular/Continuar" do cadastro inicial. E a página inteira
  nunca mais desliza de lado: quando algo é largo demais — uma tabela, o quadro de vendas —, é
  só aquela parte que rola, e o resto da tela fica parado.
- **A verificação em duas etapas virou escolha, e não uma porta trancada na primeira tela.**
  O botão "Começar a usar" entregava o dono da instalação num bloqueador de tela cheia
  pedindo um aplicativo autenticador — um passo extra que o próprio wizard nunca anunciou,
  bem na hora de finalmente ver o produto funcionando. Agora quem administra decide se ela é
  obrigatória, em Configurações › Segurança, e o padrão é não exigir. Quem já usa a
  verificação continua protegido exatamente como está.
- **O produto passou a falar a sua língua: "Pipeline" e "Kanban" saíram da tela.** Eram cinco
  nomes para a mesma coisa, e três apareciam juntos na mesma tela. Agora o menu tem **Funis**
  (onde você abre o funil) e **Etapas do funil** (onde você configura o que cada coluna
  significa). Nas telas do primeiro acesso, o mesmo: o passo do WhatsApp parou de mostrar
  códigos internos como "Sessão: org_f3d61bc0" e "Status: INIT", e o passo do time deixou de
  listar "viewer, agent, manager, admin" em inglês.
- **Dá para responder "em cima" de uma mensagem, e enviar o contato de alguém, como no
  WhatsApp.** Passe o mouse (ou toque, no celular) sobre a mensagem, escolha *Responder*, e
  ela aparece citada logo acima do campo de texto — com um × para desistir. O cliente recebe a
  sua resposta pendurada na mensagem original, do jeito que ele já conversa no WhatsApp.
  Funciona nas duas formas de conectar o número, e o botão aparece também no celular — antes
  de sair, ele só existia para quem tem mouse, ou seja, sumia justamente onde a maior parte do
  atendimento acontece. Trocar de conversa limpa a citação sozinho, para nenhuma frase sair
  citando a mensagem de outro cliente. E no "+" ao lado do campo de mensagem existe agora a
  opção *Contato*: escolha alguém da sua base ou digite nome e telefone na hora, e chega no
  WhatsApp do cliente como cartão de contato de verdade — ele salva ou chama a pessoa com um
  toque. Quando um cartão de contato chega para você, ele fica clicável dentro do CRM: um
  toque abre a conversa com aquela pessoa, criando o contato se ainda não existir. O telefone
  é conferido antes de sair, para o cartão não levar um número que não existe no WhatsApp (o
  caso clássico do nono dígito).
- **Importar contatos de uma planilha.** Botão *Importar* na tela de Contatos: você sobe um
  arquivo CSV — o que qualquer Excel ou Google Planilhas exporta — e ele entra com nome,
  telefone, e-mail, CPF, aniversário e etiquetas. Os títulos das colunas podem estar em
  português (`nome`, `telefone`, `celular`, `aniversário`, `etiquetas`), e o separador pode
  ser vírgula ou ponto-e-vírgula, que é o que o Excel em português usa. Cada linha tem
  desfecho próprio na tela: importada, já existia, ou recusada com o motivo escrito — uma
  linha errada não derruba a planilha inteira. Até 500 linhas por vez. Arquivo `.xlsx` é
  recusado com a instrução de exportar como CSV, em vez de importar pela metade.
- **De qual anúncio o contato veio.** Quando alguém chega pelo botão "Enviar mensagem" de um
  anúncio do Facebook ou do Instagram, o CRM guarda a campanha e o anúncio na ficha do
  contato, e o negócio nasce etiquetado como vindo de anúncio. É gravado no primeiro contato e
  nunca reescrito depois — o primeiro toque é o que conta. Compartilhar um post normal, sem
  impulsão, não é confundido com anúncio pago. Anúncios do Google ainda não são identificados.
- **O atendimento automático volta a funcionar no domingo.** Até agora a IA ficava calada o
  domingo inteiro, e quem escrevia no domingo só era respondido na segunda-feira. A regra
  existia para reduzir risco de bloqueio, mas o que protege disso é o ritmo de envio, não o
  dia da semana — o custo caía sobre o seu cliente, à toa. Agora o domingo é liberado por
  padrão. A janela da noite continua valendo (nada sai entre 22h e 7h) e, se você faz
  prospecção ativa e prefere não incomodar no fim de semana, dá para desligar o domingo em
  Conexões › **Proteção de envio**, número por número — a chave se chama "Enviar aos
  domingos".
- **O limite de gasto com IA passa a valer de verdade — e nasce desligado.** Até agora a tela
  de Uso de IA › Orçamento deixava você escrever um limite mensal, mas quem barrava a chamada
  olhava para outro lugar: nenhuma instalação estava protegida, e a tela dizia que estava.
  Agora o número que você digita é o número que decide. Para que ligar isso não corte o
  atendimento de ninguém por engano, a proteção **começa desligada em todo mundo** e só liga
  em três passos, na tela: *Só acompanhar* → *Me avisar* → *Parar a IA no limite*. Não dá para
  pular direto para a parada, e quando você a arma ela **só começa a valer 72 horas depois**
  (dá para renunciar a essa espera marcando a caixa). **Você não precisa fazer nada** — quem
  não abrir essa tela continua exatamente como está hoje.
- **Quando o limite para a IA, ninguém fica sem resposta.** As conversas que estavam sendo
  atendidas vão para a fila de atendimento humano, com um aviso na Central de avisos
  explicando o que aconteceu. Cada uma volta ao automático pelo botão "Devolver ao automático"
  no cabeçalho da conversa. Aumentar o limite evita paradas novas, mas não devolve sozinho as
  conversas que já pararam. E, antes de qualquer parada, um aviso na Central de avisos aparece
  quando o gasto passa do ponto que você escolheu — ele se apaga sozinho quando o gasto volta
  para baixo do limite ou o mês vira.
- **O banco de dados passou a se limpar sozinho, todo dia.** Três arquivos internos cresciam
  para sempre e nunca eram podados: o arquivo bruto de tudo o que o WhatsApp envia, a fila de
  tarefas da IA e o registro de auditoria. Numa instalação real, o arquivo do WhatsApp sozinho
  era **86% do banco inteiro** — 468 MB de um total de 545 MB, contra menos de 10 MB de
  mensagens, contatos e leads somados. E o plano gratuito do Supabase acaba em 500 MB, que é
  onde vive a maior parte de quem instala. Agora, a cada dia: o conteúdo pesado dos eventos do
  WhatsApp é esvaziado depois de 7 dias e a linha some depois de 90 (o resumo continua lá,
  para investigar problema antigo); a fila de tarefas já concluídas é apagada depois de 90
  dias; e a auditoria segue a validade definida no arquivo de configuração da sua instalação,
  com 5 anos de padrão e um piso de 90 dias que não dá para furar. Nada que ainda tem dono é
  tocado: tarefa esperando, tarefa rodando agora e tarefa que falhou e virou aviso na Central
  de avisos ficam onde estão. **Você não precisa configurar nada** — já vem ligado com esses
  valores.
- **O agente de atualização passa a fixar sozinho a versão que ficou solta**, em até 5
  minutos, sem você fazer nada — ele grava a versão que já está rodando. O que ele **nunca**
  faz é mexer numa configuração que você escreveu à mão: se você escolheu acompanhar um canal
  de propósito, ele respeita e só avisa.

  Se você veio da 1.3.0 e rodou o `update.sh` uma vez só, é ele que termina o serviço a partir
  desta versão — a instrução de "rodar duas vezes" deixa de ser necessária daqui em diante.
- **Da lista de Contatos direto para a conversa.** Na lista de Contatos e na ficha de cada
  pessoa há agora um botão que leva direto para a conversa dela no Inbox, sem precisar
  procurá-la na lista de conversas.
- **Dá para instalar numa VPS que já tem painel (CloudPanel e similares).** Antes, o
  instalador tentava subir o próprio servidor web nas portas 80 e 443, que já estavam
  ocupadas pelo painel, e a instalação parava ali. Agora existe um passo a passo oficial para
  esse caso, na documentação do projeto, em `docs/runbooks/cloudpanel.md` — contribuição de um
  usuário da comunidade.
- **Quem usa a OpenRouter parou de ter o próprio consumo creditado ao site de outra pessoa.**
  Uma versão anterior levava, fixo dentro do sistema, o endereço de um site de terceiro — e o
  consumo de todo mundo ficava atribuído a um lugar que não é seu. Isso saiu. Se você quiser
  aparecer com o seu próprio nome no painel da OpenRouter, há dois campos no arquivo de
  configuração da instalação (`OPENROUTER_APP_URL` e `OPENROUTER_APP_TITLE`), os dois
  opcionais e vazios por padrão: deixando em branco, nada é enviado junto com as chamadas.

### Corrigido

- **Seis causas diferentes deixavam uma IA publicada muda — e nenhuma aparecia como erro.** Medidas
  uma a uma num servidor real, com o dono dizendo "a IA não responde": em todas, a tela dizia "IA
  atendendo" e a mensagem não chegava.
- **Número de WhatsApp recém-conectado: a IA não respondia a ninguém.** Todo número novo entra com
  uma trava de segurança nos primeiros dias, para não ser banido — e a trava segurava também as
  RESPOSTAS a quem escrevia para você. O cliente mandava "Oi" e passavam horas. Agora ela segura só
  o que o sistema começa sozinho; responder quem escreveu nunca é retido, e as conversas paradas por
  essa causa voltam à fila sozinhas.
- **Uma regra de distribuição vazia sequestrava o atendimento inteiro.** Dá para ligar uma regra em
  dois cliques e não colocar ninguém nela — e aí toda conversa ia para um atendente genérico, sem as
  suas instruções, morrendo em silêncio enquanto o agente certo esperava do outro lado. Agora isso
  não tira a conversa de quem já atendia.
- **Quem escrevia depois das 22h nunca era respondido — nem no dia seguinte.** Fora da faixa em que
  o sistema pode enviar (7h às 22h), a resposta era perdida: o atendimento era dado como concluído e
  nada saía. Agora ela é adiada e entregue quando o horário abre. No mesmo caminho, o **horário de
  funcionamento que você configurava não era lido por ninguém** (medido: 8h às 18h, de segunda a
  sexta, com o agente respondendo às 21:55 de uma terça), e a **retomada de quem sumiu morria em 25
  minutos**, dando o contato como perdido antes das 23h. Agora a espera aguenta a noite inteira e a
  mensagem sai pela manhã.
- **A tela do agente anunciava uma coisa e o motor rodava outra.** O cartão mostrava a inteligência
  escolhida no dia da criação, não a publicada; a mesma tela dizia "Publicado" e "Rascunho" ao mesmo
  tempo, e a resposta tranquilizadora era a errada; e **arquivar um agente antigo não arquivava
  nada** — ele seguia recebendo conversas. Agora as telas mostram quem realmente atende.
- **O que você configurava no agente não chegava ao atendimento.** "Abri o agente e o prompt sumiu"
  era comum: um rascunho antigo vencia a versão publicada, e a tela deixava publicar texto vazio por
  cima do texto bom. O editor **cortava o fim das instruções coladas, sem avisar** — um agente
  atendeu clientes de verdade com as instruções cortadas no meio de uma frase. O **tamanho de
  histórico que você escolhia não valia** (a tela oferecia até 8.000 e o motor usava 1.000), e
  **nada limitava mensagens seguidas**: o funcionário disparava até 8 sem o cliente responder. Agora
  vale o que você configurou, e há um teto por atendimento (3 por padrão).
- **Quem instalou escolhendo a OpenRouter tinha um funcionário que morria em toda mensagem.** Ela é
  a primeira opção do instalador e estava quebrada em quatro pontos: a chave sumia; o agente do
  primeiro acesso nascia pedindo uma chave da Anthropic que você nunca teve; o botão de testar
  recusava justamente o provedor em uso; e o seletor de inteligência abria em branco, trocando o seu
  provedor no primeiro salvamento. Junto, **"sem saldo" aparecia como erro sem nome nem conserto** —
  a chave estava sem crédito e o dono caçou defeito por horas no sistema para um problema de fatura.
  Agora a tela nomeia falta de saldo ou de limite, e quando falta chave ou modelo o agente fica em
  **rascunho honesto** em vez de nascer com selo de "Publicado" e ficar mudo.
- **"Tem como parar a dor?" bloqueava o paciente para sempre — e quem respondia "BAJA" em espanhol
  continuava recebendo.** A regra que reconhece pedido de sair da lista caçava a palavra em qualquer
  posição da frase. Medido numa clínica em uso real: "tem como parar a dor?" e "posso sair antes das
  15h?" bloqueavam o contato, que sumia sem ninguém saber — e o mesmo erro deixava passar "não quero
  mais receber", que é pedido claro. Do outro lado, os modelos em espanhol terminam com "Respondé
  BAJA para no recibir más" e o CRM só entendia português e inglês: o caminho mais curto para uma
  denúncia de spam. Agora só bloqueia a palavra sozinha ou o pedido inequívoco, e `baja`, `salir` e
  `no quiero recibir` descadastram.
- **Tropeços do primeiro acesso.** O aceite de termos era obrigatório e apontava para duas páginas
  que não existiam; elas agora existem e nomeiam **quem instalou** como responsável pelos dados. O
  sistema chamava sua empresa de "Minha Empresa" até você recarregar a página. E a tela do WhatsApp
  mandava escanear "o código abaixo" quando **não havia código nenhum**, ou dizia "Preparando o
  código…" para sempre; agora o código aparece e cada situação responde "e agora?", com botão de
  tentar de novo.
- **A caixa de conversas contava história errada.** O contador de pendentes só subia — responder não
  abaixava nada — e uma conversa com **uma** mensagem nova podia mostrar 6. Agora responder zera,
  abrir marca como lida, e os contadores errados são recalculados na atualização. A coluna *Última
  atividade* dos Contatos ficava parada, e mensagens novas só apareciam recarregando a página —
  agora a tela se reconecta sozinha e recupera o que entrou nesse meio-tempo.
- **A conexão do WhatsApp não voltava sozinha depois de um reinício.** Reiniciar o servidor ou uma
  falta de memória deixava o número parado — nada entrava, nada saía — até alguém abrir Conexões e
  clicar em *Reconectar*, às vezes só no dia seguinte. Agora o sistema religa sozinho o número que
  apenas parou — mas não quando o WhatsApp recusou a conta nem quando o QR Code espera alguém com o
  celular na mão, porque aí insistir piora.
- **O WhatsApp ficou três dias fora do ar dizendo apenas "Não foi possível verificar a conexão".**
  Quando o WhatsApp recusa a credencial, nada entra e nada sai — mas o aviso era a mesma frase
  morna, em amarelo, de uma oscilação de rede. Foram três dias sem uma única mensagem, e o dono só
  descobriu ao tentar conectar um número novo. Agora credencial recusada abre aviso próprio, em
  vermelho, que diz o que fazer — e avisa que escanear o QR Code de novo **não** resolve. A causa
  daqueles três dias também foi consertada: **duas cópias da pasta de instalação na mesma máquina**
  trocavam as credenciais uma da outra; agora a atualização automática percebe isso e para antes de
  estragar. E os **avisos nomeavam o número errado** — o telefone era gravado no primeiro pareamento
  e nunca mais corrigido —, mandando o dono pegar o celular errado.
- **Seu número podia aparecer como conectado enquanto não entregava mais nada.** No caminho oficial
  do WhatsApp, bastava desconectar o aparelho do outro lado: o CRM seguia dizendo "conectado" e o
  atendimento morria calado. Agora a conferência pergunta se dá para enviar por aquele número AGORA
  — e "não consegui verificar" segue sendo tratado como não sei, nunca como queda.
- **O sistema parado gastava mais cota de banco de dados do que o plano gratuito permite.** Uma
  instalação sem nenhum contato e nenhuma conversa consumia **8,09 GB por mês contra uma cota de 5
  GB**, só porque o processo que faz a IA atender perguntava à fila quatro vezes por segundo se
  havia serviço. Agora ele pergunta quando falta pouco para a próxima tarefa vencer e dorme até lá,
  sem deixar o atendimento mais lento. No mesmo esforço: o WhatsApp parou de mandar avisos que o CRM
  já jogava fora, e as tarefas automáticas deixaram de registrar na auditoria quando não fizeram
  nada — num servidor real, **95% da auditoria** era rotina vazia, enterrando o que importa.
- **A versão publicada subia e morria em seguida, num ciclo sem fim.** Faltavam peças dentro do
  pacote pronto e o sistema não mostrava uma única tela — enquanto o painel do servidor dizia que
  estava tudo de pé, porque só conferia se ele atendia o telefone, não se havia alguém do outro
  lado. Agora cada versão é ligada e testada antes de ser publicada.
- **A atualização do banco podia falhar em silêncio e você nunca saber.** Partes de uma mudança não
  chegavam ao seu servidor, o erro era tratado como inofensivo e a tela dizia "atualização
  concluída". Agora, se falhar, você fica sabendo. O instalador também **acusava a sua chave quando
  o problema era a internet**, prendendo você num laço do qual não se saía digitando certo. E **quem
  tem Supabase próprio travava na primeira instalação**, tendo que editar arquivo à mão: agora
  existe um segundo endereço, **opcional**, só para a estrutura do banco — quem não preencher
  continua exatamente como está hoje.
- **Uma leva de correções que você não vai notar — e esse é o ponto.** Uma mensagem preparada de
  propósito podia congelar o sistema inteiro por segundos; agora é recusada na entrada. Falhas de
  segurança em programas de terceiros foram fechadas, e um diagnóstico interno que imprimia a chave
  do seu WhatsApp em texto puro agora mostra só um pedaço. Aviso do WhatsApp fora do formato
  esperado era descartado em silêncio, com a mensagem se perdendo enquanto o WhatsApp achava que
  tinha entregue. Telas apertadas ganharam espaço: a barra lateral não cobre mais a lista de
  conversas, no celular a lista e a conversa não brigam pelo mesmo pedaço de tela, e textos cortados
  sem jeito de ler o resto — eventos do contato, erros de integração, dados de LGPD — abrem por
  inteiro. PDFs da base de conhecimento perdiam os parágrafos e agora chegam como no original. E o
  logo, que demorava meio minuto para aparecer e **aparecia quebrado em toda instalação em Docker**,
  aparece na hora e no lugar.
- **⚠️ Requer atenção — o valor do orçamento de IA sempre foi em DÓLAR, e a tela dizia real.** Quem
  lia "R$ 50,00" tinha, na verdade, um limite de **US$ 50,00** — cerca de cinco vezes maior do que
  imaginava. Nada mudou no seu gasto nem no seu limite: mudou o que a tela confessa. O rótulo agora
  diz US$ nas telas de Uso de IA, Execuções, Evolução e nos painéis de administração. **Confira o
  número antes de ligar a parada automática**: se você escolheu "50" pensando em reais, o que está
  armado é cinco vezes isso.
- **O gasto exibido era o acumulado desde a instalação, não o do mês.** O contador nunca zerava, e
  com alguns meses de uso a tela comparava meses de gasto contra um limite mensal. Agora o número é
  o do mês corrente, e é o mesmo que decide se a IA para. Junto: o seletor "Ação ao atingir 100%"
  oferecia "Pausar" e "Desabilitar" sem que nada os distinguisse, e a escolha não tinha efeito
  nenhum — saiu da tela (quem quiser que a IA pare no limite usa "Parar a IA no limite"). E o alerta
  de "limite atingido" ficava aceso depois de o mês virar ou de você aumentar o limite; agora se
  apaga sozinho.

## [1.3.0] — 2026-08-13

Esta versão mexe em como o sistema **chega e se atualiza** no seu servidor. Em uso, três
coisas mudam para melhor: a instalação deixa de ter uma etapa que podia falhar por falta de
memória no meio (o servidor não compila mais nada — tudo vem pronto), fica bem mais rápida, e
o agente de IA passa a receber as correções de cada versão. A recomendação de servidor
**continua exatamente a mesma**: o que consome memória é operar o sistema no dia a dia — 7
serviços e cerca de 150 MB por número de WhatsApp conectado —, e isso não mudou nem um pouco.

### Corrigido

- **O agente de IA nunca recebia atualização.** O worker — o processo que faz o agente
  atender 24 horas por dia — era compilado dentro do seu servidor no dia da instalação, e
  nenhuma atualização o reconstruía. Na prática: você atualizava o CRM, o site mudava, e o
  agente continuava rodando exatamente o código do dia em que você instalou, para sempre.
  Correções e melhorias do agente não chegavam. Agora ele é uma imagem pronta, publicada
  junto com o resto, e o `update.sh` a traz como traz o app.
- **Duas instalações "na mesma versão" rodavam código diferente.** Uma instalação nova ficava
  apontada para o canal `latest`, que — apesar do nome — acompanha o desenvolvimento em
  andamento, não a última versão lançada. Quem instalou em semanas diferentes tinha software
  diferente, e não havia como dizer qual. Agora o instalador grava o **número da versão**
  (ex.: `1.2.1`), e é essa versão que fica no seu servidor até você decidir atualizar.
- **O CRM podia não subir por causa de um serviço externo fora do ar.** A configuração pedia
  ao Docker que verificasse o registro de imagens a cada subida; se ele não respondesse, o
  contêiner não subia — mesmo com a imagem já baixada no seu disco. Agora que o seu servidor
  fica numa versão fixa, essa verificação deixa de ser feita **na sua instalação** (quem
  acompanha um canal móvel continua com ela, que é onde ela serve para alguma coisa).
- **O agendador de tarefas dependia da internet para voltar.** A cada reinício ele baixava
  dois programas antes de começar. Sem internet no momento do reboot — justo quando a máquina
  está se recuperando de alguma coisa —, as tarefas automáticas não voltavam. Agora já vêm
  dentro da imagem.
- **A versão mostrada em `/api/v1/health` era sempre `0.1.0`**, em qualquer instalação. Agora
  é a versão de verdade.
- O WhatsApp (WAHA) e o serviço de limites deixaram de acompanhar automaticamente qualquer
  versão nova publicada por terceiros. Passam a mudar só quando nós testamos e lançamos.

### ⚠️ Requer atenção

**Se o seu servidor foi instalado antes desta versão, rode o `update.sh` DUAS vezes.**

> **As duas execuções são necessárias nesta versão.** O agente que corrige isso sozinho entrou
> **depois** da 1.3.0 (está em *Não lançado*) — se você está atualizando para a 1.3.0, ele não
> existe no que você vai instalar. Esta nota já disse o contrário, e a frase teria feito você
> esperar cinco minutos por algo que nunca ia acontecer.
Medido em ensaio numa VPS: a primeira execução traz o agente novo, mas deixa a versão dele
"solta" — acompanhando o canal em vez de ficar fixa, como o resto do sistema. Isso faria o
agente saltar sozinho para a versão seguinte num reinício futuro, enquanto o resto do
servidor continuaria onde está. A segunda execução fixa tudo na mesma versão.

Para saber em que pé você está, sem mexer em nada:

```bash
curl -fsSL https://raw.githubusercontent.com/melgarafael/DeskcommCRM/main/hostgator-setup-kit/diagnostico.sh | bash
```

Ele só lê e explica — não escreve, não reinicia, não atualiza. Se disser que está afetada,
o passo a passo (com como voltar atrás) está em `docs/runbooks/remediar-worker-congelado.md`.

Fora isso, nada exige ação sua. Um `.env` antigo continua funcionando: as configurações
novas têm valor padrão e o próprio `update.sh` as acrescenta.

## [1.2.1] — 2026-08-12

**Versão de segurança. Se você roda o DeskcommCRM numa VPS, atualize.**

Um usuário da comunidade auditou o código e mandou um relatório. Parte do que ele apontou já
tinha sido corrigida nas versões seguintes à que ele analisou — mas **seis** problemas estavam
de pé, e um deles deixava dados de uma empresa visíveis para outra. Todos foram corrigidos,
cada um com um teste automático que impede o problema de voltar.

### Corrigido

- **Uma empresa conseguia ler a base de conhecimento de outra, e escrever no histórico dela.**
  Duas funções internas aceitavam o identificador da empresa como se fosse confiável, sem
  conferir se quem pediu era mesmo de lá. O isolamento entre empresas estava de pé em todo o
  resto — o furo era só nessas duas portas, e elas agora conferem.
- **Quem tinha permissão de apenas visualizar conseguia mudar configurações importantes.** Um
  usuário "visualizador" podia reescrever as instruções do agente de IA (o texto que ele fala
  com o seu cliente), desligar o canal de WhatsApp, mexer no limite de gastos e apagar a chave
  do provedor de IA — bastava falar direto com o banco de dados, sem passar pelas telas. Agora
  essas mudanças exigem administrador, como as telas já exigiam.
- **A verificação em duas etapas do administrador valia só na tela.** Quem tinha a senha de um
  administrador, mas não o segundo fator, ficava barrado na interface e mesmo assim alcançava
  as funções sensíveis por fora dela — criar chave de API, convidar gente para a equipe, pedir
  exportação de dados. Agora o servidor confere o segundo fator em todas elas.
- **Link de login podia levar para um site estranho.** Um endereço preparado por terceiros
  fazia você digitar a senha no site certo e, logo depois de entrar, ser jogado para outro
  lugar — o momento em que se confia mais na próxima tela.
- **Envio de arquivo na conversa não conferia permissão.** Era a única ação de escrita da
  conversa sem essa checagem; um usuário "visualizador" podia enviar arquivos de até 50 MB.
- **Automação de webhook podia alcançar a rede interna do servidor.** A checagem olhava só o
  texto do endereço; um domínio preparado para apontar "para dentro" passava, e alcançava
  serviços internos e a área de credenciais do provedor de nuvem. Agora o endereço é resolvido
  de verdade antes de qualquer envio.

### ⚠️ Requer atenção

- **Administradores vão precisar entrar de novo, com o código do aplicativo.** Se você já tem a
  verificação em duas etapas cadastrada e está com a sessão aberta, as ações de administrador
  passam a pedir o segundo fator. Sair e entrar novamente resolve. Quem ainda **não** cadastrou
  o segundo fator não é afetado e continua conseguindo cadastrá-lo normalmente.
- **Usuários "visualizador" e "gerente" perdem a escrita em configuração de IA e canais.** Se
  alguém do seu time mexia nessas telas sem ser administrador, promova a pessoa a
  administrador antes de atualizar — ou ela vai encontrar as ações bloqueadas.
- **Nenhuma ação manual no banco é necessária.** O `update.sh` aplica tudo sozinho.

## [1.2.0] — 2026-08-11

A maior versão até aqui: **126 novidades e 205 correções** desde a 1.1.0 (contadas por commit).
Dois temas.

O primeiro é o **agente de IA deixar de ser um respondedor e virar parte da operação**: ele
ganha papéis separados, capacidades declaradas, um follow-up que não deixa conversa morrer no
silêncio, e um painel onde você escolhe qual inteligência atende cada parte do sistema.

O segundo é o **sistema parar de mentir quando algo dá errado**: falha de IA deixa rastro em
vez de sumir, botão que não controlava nada foi ligado (ou removido), e erro de rede diz onde
mexer em vez de mandar reiniciar o que nunca caiu.

### Adicionado

**O agente ganha papéis**

- **Três papéis em vez de um** — Conversador, Operador e Segurança. Quem fala não é quem
  executa, e o disparo de ação passou a ser imposto pelo sistema, não decidido pelo modelo.
  Efeito medido: a taxa de resposta em que dado interno vazava para o cliente (URL de sistema,
  UUID, jargão de CRM) caiu de **3 em 10 turnos para 1 em 10** — mesmos cenários, ferramentas
  executadas contra dados reais, controle calibrado contra a linha de base.
- **O agente publicado tem lugar próprio**, entre atendente e gerente: assume o lead, devolve
  para uma pessoa quando precisa, e a volta aparece na linha do tempo em vez de sumir.
- **Capacidades declaradas.** Você escolhe o que ele pode fazer, vê quantas vezes usou cada
  uma, e ele avisa quando falta uma capacidade em vez de falhar calado.
- **Roteador de intenção por número** — um WhatsApp só passa a atender vários assuntos — agora
  com escolha do modelo (e do provedor) que identifica a intenção.

**Follow-up: nenhuma conversa morre no silêncio**

- **O follow-up nasce sozinho** quando o negócio entra numa etapa do funil, ou quando o agente
  abre um caso pedindo ajuda — e morre quando o caso fecha.
- **Ramos nomeados no canvas:** cada regra é uma bolinha com nome, e publicar exige cobertura
  por ramo, dizendo qual ramo ficou descoberto.
- **Pausar, retomar, adiar e pular** um follow-up sem matá-lo.
- **Tempo adaptativo** — a IA escolhe o intervalo e a tela mostra qual foi, e se bateu no seu
  limite.
- **Dossiê do follow-up:** o que já foi tentado, com o que o motor realmente fez.
- O painel inteiro fala **português** — UUID saiu da tela.

**Escolher a sua IA**

- **Painel de Provedores** (Agente de IA → Provedores): a tela onde se vê e se escolhe qual
  inteligência atende **cada uma das 23 partes do sistema** que usam IA — conversar, classificar
  sentimento, indexar conhecimento, ouvir áudio. Antes disso a escolha existia só no `.env`.
- **OpenRouter completa** — uma chave só, com catálogo que se atualiza sozinho contra a origem
  (cerca de 400 modelos na sincronização de referência; o número acompanha o que eles publicam).
- **O instalador pergunta qual IA vai atender** (OpenRouter, Anthropic ou OpenAI) e valida a
  chave na hora, em vez de assumir uma e falhar semanas depois.
- **Catálogo de modelos atualizado** nos provedores — quem instala não escolhe mais entre
  modelos de duas gerações atrás, pagando mais caro por pior.

**Ver o que a IA fez**

- **Tela de Execuções** (Agente de IA → Execuções): o que a IA fez e, quando falhou, o que
  aconteceu e o que fazer a respeito.
- **Falha de IA deixa rastro.** Antes, um erro no meio do caminho sumia — o log mentia por
  omissão e a operação não tinha como saber que algo não rodou.

**A conversa vira CRM sozinha**

- **A conversa vira lead** sem alguém transcrever nada à mão.
- **A IA propõe o dado que o cliente disse** — telefone, e-mail, nome — e **não grava nada**:
  o dado espera numa fila até uma pessoa confirmar na tela.
- **Demandas viram entidade de primeira classe:** nascem no ponto de entrada, aparecem no painel
  de quem atende, e o Radar mostra as que estão **sem próximo passo** — o que corre risco de
  morrer sem resposta.
- **Escopo de funil do agente:** você marca em quais funis ele mexe, e ele só escreve nesses.

**Medir a operação**

- **Índice de Atrito** (Desempenho) — o sistema passa a medir o próprio propósito.
- **Abandono, repergunta e espera calada** — as perdas de que ninguém reclama, agora contadas.

**Atendimento**

- **Fila de leads por atendente, com rodízio.** A distribuição deixa de ser combinada por fora
  e vira porta na tela.
- **Colar imagem no composer com Ctrl+V.**
- **Declarar desde quando o número é usado** e poder pular o aquecimento — um número antigo
  não precisa ser tratado como recém-nascido.
- **Aviso de mensagem presa.** Uma tarefa automática detecta mensagem que ficou "enviando" e
  abre um aviso na Central, em vez de deixar o cliente sem resposta em silêncio.

### Corrigido

- **Duas partes do sistema respondiam à mesma mensagem do cliente.** Agora há um dono só.
- **"O WhatsApp está fora do ar" quando o serviço estava de pé.** Toda falha de rede caía na
  mesma frase, mandando reiniciar um container que nunca havia caído. Agora a mensagem
  distingue endereço errado de serviço parado e diz onde mexer.
- **Escolher OpenRouter ou OpenAI no instalador tornava a instalação impossível** — e, num
  segundo defeito, a escolha era decorativa: aceita na pergunta e ignorada depois.
- **O instalador perdia a chave que você tinha configurado à mão** no `.env`, e a segunda
  execução desfazia a entrevista já respondida.
- **O papel Operador escrevia no CRM depois de o humano assumir a conversa** — era o único
  turno sem a guarda.
- **A telemetria da IA voltou a dizer a verdade** (5 defeitos de uma unificação anterior), e a
  troca de modelo voltou a ser auditada — o registro era engolido em silêncio.
- **Duas mutações perdiam a auditoria caladas** por chave natural gravada em coluna `uuid`.
- **A aba "Minhas" mostrava tudo que o atendente já tinha fechado.**
- **O filtro por tag da tela não filtrava** — a rota ignorava o parâmetro.
- **O menu passava da dobra em telas de 900px** depois que as telas novas entraram.
- **O roteador recusava um número que existia**, com a mensagem "não encontrado nesta
  organização", quando na verdade a consulta é que havia falhado.
- **A tela de funis misturava organizações** do mesmo usuário.
- **Excluir um canal** apagava o roteador junto, sem avisar, e deixava a Meta ainda entregando
  mensagens. Reconectar dizia "conectado" com a linha ainda arquivada.
- **Erro ao publicar o agente no onboarding criava um agente novo a cada clique.**
- **O custo de IA sem agente dono sumia da auditoria** — as telas de consumo mostravam zero
  numa instalação com tráfego real e provedor pago.
- **Mover um lead pelo assistente** deixou de pular o que mover pela mão aciona.
- **Telefone descoberto depois estourava a restrição de unicidade** e a mensagem do cliente
  sumia.
- **O `update.sh` inventava gasto de IA** e podia pausar o agente de quem estava atualizando.
- **Uma migration anterior apagou três tipos de aviso da Central** — corrigido, e agora há um
  gate que compara.

### Segurança

- **8 de 25 funções internas do banco estavam executáveis pela chave pública** que vai para o
  navegador, incluindo uma que escreve recebendo a organização por parâmetro, sem checar se
  você pertence a ela. Todas fechadas, com uma varredura que reprova a próxima.
- **Desligar uma camada de proteção do agente era escrita de qualquer membro** da organização —
  agora exige papel de gestão.
- **Expressão regular vulnerável a ReDoS** na leitura do telefone dentro da conversa.
- **O limitador de requisições vazava uma chave por janela** em memória.
- **O Sentry da comunidade recebia sessão além de erro** — agora recebe só o relatório de erro,
  como o README sempre descreveu.

**⚠️ Requer atenção**

Esta versão traz **51 mudanças de banco** (migrations 0087 a 0148). O `update.sh` aplica tudo
sozinho e **faz backup antes** — você não precisa rodar nada à mão. Se a sua instalação está há
muito tempo sem atualizar, é normal a etapa do banco demorar mais e imprimir vários avisos de
"já existe": eles são esperados, e o script só destaca o que não for.

Se você instalou entre 30/07 e hoje, seu servidor já roda este código (a instalação acompanha a
`main`) — esta tag existe para que a atualização pela tela e o `update.sh` voltem a ter um alvo
publicado para comparar.

## [1.1.0] — 2026-07-30

### Adicionado

- **Atualização pela própria tela.** O dono da instalação vê a versão instalada no rodapé do menu
  e, quando há versão nova, atualiza com um clique — sem abrir terminal. A tela mostra o que muda,
  avisa quanto tempo o sistema fica fora do ar e faz uma cópia de segurança antes.

### Alterado

- **A atualização passa a instalar a última versão publicada, não o topo do código em
  desenvolvimento.** O `update.sh` recusa instalar uma versão anterior à que já está no servidor
  (voltar no tempo continua possível com `--force`) e grava a imagem escolhida no `.env` — assim um
  `docker compose up -d` rodado depois não traz o app de volta para a `latest`.

**⚠️ Requer atenção**

Quem já tem o CRM instalado precisa rodar `bash hostgator-setup-kit/update.sh` **duas vezes** pelo
terminal para ativar o botão. Não é engano: a primeira execução ainda é a do programa antigo, que
baixa o novo mas não sabe ligar o agente da tela; a segunda já roda o programa atualizado e liga.
Depois disso, nunca mais é preciso o terminal.

## [1.0.0] — 2026-07-27

Primeira versão marcada do DeskcommCRM. O projeto vinha sendo desenvolvido publicamente desde abril de 2026 sem tags; esta release estabelece o ponto a partir do qual toda mudança passa a ser versionada e descrita — porque quem hospeda o próprio sistema precisa saber o que muda antes de atualizar.

### Plataforma

- Multi-tenancy com RLS em toda tabela tenant-aware, resolvida por `fn_user_org_ids()`.
- RBAC de 4 papéis (`viewer` < `agent` < `manager` < `admin`), aplicado no servidor.
- Autenticação via Supabase Auth com MFA TOTP obrigatório para administradores.
- Log de auditoria append-only com retenção de 5 anos.
- Onboarding de organização e ciclo completo de convite de membros.

### Atendimento WhatsApp

- Inbox de 3 painéis em tempo real, com múltiplos números via WAHA.
- Mídia servida por Storage com URLs assinadas; transcrição de áudio.
- Proteção anti-banimento: ritmo com variação, teto por número, janela de horário, aquecimento gradual e variação de texto.
- Detecção de pedido de descadastro (STOP) no inbound, com bloqueio automático.

### CRM

- Funil kanban com indexação fracionária de posição.
- Vocabulário configurável por funil — o mesmo núcleo atende e-commerce, clínica, imobiliária, infoproduto e serviços.
- Customer 360, contatos, etiquetas e linha do tempo unificada.
- Integração com Nuvemshop para a vertical de e-commerce.

### Agentes de IA

- Agentes com RAG por organização (pgvector), análise de sentimento e controle de orçamento por organização.
- IA como responsável de primeira classe, sujeita às mesmas regras de governança de um humano.
- Handoff IA→humano auditado, entregando resumo contextual (não a conversa crua).
- Cadeia de 7 verificações antes de cada envio, em ordem fixa: descadastro, LGPD, anti-banimento, variação de texto, promessa determinística, promessa semântica e disclosure. Cada avaliação vira registro durável e auditável — inclusive as que barram o envio.
- Servidor MCP interno.

### Governança de atendimento

- Atribuição e transferência auditadas, fila com posição e roteamento automático.
- Escopo de visualização por papel, aplicado via RLS.
- Métricas por atendente.

### Automação

- Fontes de captação: endpoint público por organização que recebe leads de landing pages, formulários e ferramentas externas.
- Regras QUANDO/SE/ENTÃO, que nascem pausadas até revisão.
- Webhooks de saída com proteção contra SSRF.
- Nenhum trigger de banco faz HTTP: eventos vão para `event_log` e são drenados por rota agendada.

### LGPD

- Exportação e anonimização em cascata via workers, com anonimização preferida sobre exclusão.
- Consentimento auditado.

### Self-host

- `hostgator-setup-kit`: instalação completa (app + WAHA + banco) com um comando.
- `baseline.sql` idempotente e auto-curativo — atualização não quebra clone com dados legados.
- 8 scripts de operação: `install`, `update`, `backup`, `restore`, `reset-password`, `reset-mfa`, `healthcheck` e o assistente de instalação em IA.
- Imagem publicada em `ghcr.io/melgarafael/deskcommcrm` — a VPS não compila nada.

### Qualidade

- CI com dois portões obrigatórios: `verify` (typecheck, lint, testes unitários) e `invariants`.
- O portão `invariants` sobe um Postgres limpo, aplica o `baseline.sql` em modo install e update, e roda **364 testes de invariante** em 56 arquivos — incluindo o teste de isolamento entre organizações, que prova que um usuário de uma organização não enxerga nenhuma linha de outra.
- Suíte end-to-end em Playwright dirigindo o frontend.

### ⚠️ Requer atenção

- **Node 22 é obrigatório para desenvolvimento.** A suíte de invariantes instancia o cliente do Supabase, que exige o `WebSocket` global — nativo apenas a partir do Node 22. Isso não afeta quem apenas hospeda: a VPS roda a imagem pronta.

[Não lançado]: https://github.com/spiesdan/nexus/compare/v5.10.1...HEAD
[5.10.1]: https://github.com/spiesdan/nexus/compare/v5.10.0...v5.10.1
[5.10.0]: https://github.com/spiesdan/nexus/compare/v5.9.0...v5.10.0
[5.9.0]: https://github.com/spiesdan/nexus/compare/v5.8.0...v5.9.0
[5.8.0]: https://github.com/spiesdan/nexus/compare/v5.7.0...v5.8.0
[5.7.0]: https://github.com/spiesdan/nexus/compare/v5.6.0...v5.7.0
[5.6.0]: https://github.com/spiesdan/nexus/compare/v5.5.3...v5.6.0
[5.5.3]: https://github.com/spiesdan/nexus/compare/v5.5.2...v5.5.3
[5.5.2]: https://github.com/spiesdan/nexus/compare/v5.5.1...v5.5.2
[5.5.1]: https://github.com/spiesdan/nexus/compare/v5.5.0...v5.5.1
[5.5.0]: https://github.com/spiesdan/nexus/compare/v5.4.0...v5.5.0
[5.4.0]: https://github.com/spiesdan/nexus/compare/v5.3.0...v5.4.0
[5.3.0]: https://github.com/spiesdan/nexus/compare/v5.2.1...v5.3.0
[5.2.1]: https://github.com/spiesdan/nexus/compare/v5.2.0...v5.2.1
[5.2.0]: https://github.com/spiesdan/nexus/compare/v5.1.0...v5.2.0
[5.1.0]: https://github.com/spiesdan/nexus/compare/v5.0.0...v5.1.0
[5.0.0]: https://github.com/spiesdan/nexus/compare/v4.11.0...v5.0.0
[4.11.0]: https://github.com/spiesdan/nexus/compare/v4.10.1...v4.11.0
[4.10.1]: https://github.com/spiesdan/nexus/compare/v4.10.0...v4.10.1
[4.10.0]: https://github.com/spiesdan/nexus/compare/v4.9.0...v4.10.0
[4.9.0]: https://github.com/spiesdan/nexus/compare/v4.8.1...v4.9.0
[4.8.1]: https://github.com/spiesdan/nexus/compare/v4.8.0...v4.8.1
[4.8.0]: https://github.com/spiesdan/nexus/compare/v4.7.2...v4.8.0
[4.7.2]: https://github.com/spiesdan/nexus/compare/v4.7.1...v4.7.2
[4.7.1]: https://github.com/spiesdan/nexus/compare/v4.7.0...v4.7.1
[4.7.0]: https://github.com/spiesdan/nexus/compare/v4.6.2...v4.7.0
[4.6.2]: https://github.com/spiesdan/nexus/compare/v4.6.1...v4.6.2
[4.6.1]: https://github.com/spiesdan/nexus/compare/v4.6.0...v4.6.1
[4.6.0]: https://github.com/spiesdan/nexus/compare/v4.5.0...v4.6.0
[4.5.0]: https://github.com/spiesdan/nexus/compare/v4.4.0...v4.5.0
[4.4.0]: https://github.com/spiesdan/nexus/compare/v4.3.0...v4.4.0
[4.3.0]: https://github.com/spiesdan/nexus/compare/v4.2.0...v4.3.0
[4.2.0]: https://github.com/spiesdan/nexus/compare/v4.1.7...v4.2.0
[4.1.7]: https://github.com/spiesdan/nexus/compare/v4.1.6...v4.1.7
[4.1.6]: https://github.com/spiesdan/nexus/compare/v4.1.5...v4.1.6
[4.1.5]: https://github.com/spiesdan/nexus/compare/v4.1.4...v4.1.5
[4.1.4]: https://github.com/spiesdan/nexus/compare/v4.1.3...v4.1.4
[4.1.3]: https://github.com/spiesdan/nexus/compare/v4.1.2...v4.1.3
[4.1.2]: https://github.com/spiesdan/nexus/compare/v4.1.1...v4.1.2
[4.1.1]: https://github.com/spiesdan/nexus/compare/v4.1.0...v4.1.1
[4.1.0]: https://github.com/spiesdan/nexus/compare/v4.0.0...v4.1.0
[4.0.0]: https://github.com/spiesdan/nexus/compare/v3.13.0...v4.0.0
[3.13.0]: https://github.com/spiesdan/nexus/compare/v3.12.0...v3.13.0
[3.12.0]: https://github.com/spiesdan/nexus/compare/v3.11.1...v3.12.0
[3.11.1]: https://github.com/spiesdan/nexus/compare/v3.11.0...v3.11.1
[3.11.0]: https://github.com/spiesdan/nexus/compare/v3.10.3...v3.11.0
[3.10.3]: https://github.com/spiesdan/nexus/compare/v3.10.2...v3.10.3
[3.10.2]: https://github.com/spiesdan/nexus/compare/v3.10.1...v3.10.2
[3.10.1]: https://github.com/spiesdan/nexus/compare/v3.10.0...v3.10.1
[3.10.0]: https://github.com/spiesdan/nexus/compare/v3.9.0...v3.10.0
[3.9.0]: https://github.com/spiesdan/nexus/compare/v3.8.0...v3.9.0
[3.8.0]: https://github.com/spiesdan/nexus/compare/v3.7.1...v3.8.0
[3.7.1]: https://github.com/spiesdan/nexus/compare/v3.7.0...v3.7.1
[3.7.0]: https://github.com/spiesdan/nexus/compare/v3.6.0...v3.7.0
[3.6.0]: https://github.com/spiesdan/nexus/compare/v3.5.1...v3.6.0
[3.5.1]: https://github.com/spiesdan/nexus/compare/v3.5.0...v3.5.1
[3.5.0]: https://github.com/spiesdan/nexus/compare/v3.4.2...v3.5.0
[3.4.2]: https://github.com/spiesdan/nexus/compare/v3.4.1...v3.4.2
[3.4.1]: https://github.com/spiesdan/nexus/compare/v3.4.0...v3.4.1
[3.4.0]: https://github.com/spiesdan/nexus/compare/v3.3.2...v3.4.0
[3.3.2]: https://github.com/spiesdan/nexus/compare/v3.3.1...v3.3.2
[3.3.1]: https://github.com/spiesdan/nexus/compare/v3.3.0...v3.3.1
[3.3.0]: https://github.com/spiesdan/nexus/compare/v3.2.10...v3.3.0
[3.2.10]: https://github.com/spiesdan/nexus/compare/v3.2.9...v3.2.10
[3.2.9]: https://github.com/spiesdan/nexus/compare/v3.2.8...v3.2.9
[3.2.8]: https://github.com/spiesdan/nexus/compare/v3.2.7...v3.2.8
[3.2.7]: https://github.com/spiesdan/nexus/compare/v3.2.6...v3.2.7
[3.2.6]: https://github.com/spiesdan/nexus/compare/v3.2.5...v3.2.6
[3.2.5]: https://github.com/spiesdan/nexus/compare/v3.2.4...v3.2.5
[3.2.4]: https://github.com/spiesdan/nexus/compare/v3.2.3...v3.2.4
[3.2.3]: https://github.com/spiesdan/nexus/compare/v3.2.2...v3.2.3
[3.2.2]: https://github.com/spiesdan/nexus/compare/v3.2.1...v3.2.2
[3.2.1]: https://github.com/spiesdan/nexus/compare/v3.2.0...v3.2.1
[3.2.0]: https://github.com/spiesdan/nexus/compare/v3.1.1...v3.2.0
[3.1.1]: https://github.com/spiesdan/nexus/compare/v3.1.0...v3.1.1
[3.1.0]: https://github.com/spiesdan/nexus/compare/v3.0.2...v3.1.0
[3.0.2]: https://github.com/spiesdan/nexus/compare/v3.0.1...v3.0.2
[3.0.1]: https://github.com/spiesdan/nexus/compare/v3.0.0...v3.0.1
[3.0.0]: https://github.com/spiesdan/nexus/compare/v2.3.1...v3.0.0
[2.3.1]: https://github.com/spiesdan/nexus/compare/v2.3.0...v2.3.1
[2.3.0]: https://github.com/spiesdan/nexus/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/spiesdan/nexus/compare/v2.1.1...v2.2.0
[2.1.1]: https://github.com/spiesdan/nexus/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/spiesdan/nexus/compare/v2.0.18...v2.1.0
[2.0.18]: https://github.com/spiesdan/nexus/compare/v2.0.17...v2.0.18
[2.0.17]: https://github.com/spiesdan/nexus/compare/v2.0.16...v2.0.17
[2.0.16]: https://github.com/spiesdan/nexus/compare/v2.0.15...v2.0.16
[2.0.15]: https://github.com/spiesdan/nexus/compare/v2.0.14...v2.0.15
[2.0.14]: https://github.com/spiesdan/nexus/compare/v2.0.13...v2.0.14
[2.0.13]: https://github.com/spiesdan/nexus/compare/v2.0.12...v2.0.13
[2.0.12]: https://github.com/spiesdan/nexus/compare/v2.0.11...v2.0.12
[2.0.11]: https://github.com/spiesdan/nexus/compare/v2.0.10...v2.0.11
[2.0.10]: https://github.com/spiesdan/nexus/compare/v2.0.9...v2.0.10
[2.0.9]: https://github.com/spiesdan/nexus/compare/v2.0.8...v2.0.9
[2.0.8]: https://github.com/spiesdan/nexus/compare/v2.0.7...v2.0.8
[2.0.7]: https://github.com/spiesdan/nexus/compare/v2.0.6...v2.0.7
[2.0.6]: https://github.com/spiesdan/nexus/compare/v2.0.5...v2.0.6
[2.0.5]: https://github.com/spiesdan/nexus/compare/v2.0.4...v2.0.5
[2.0.4]: https://github.com/spiesdan/nexus/compare/v2.0.3...v2.0.4
[2.0.3]: https://github.com/spiesdan/nexus/compare/v2.0.2...v2.0.3
[2.0.2]: https://github.com/spiesdan/nexus/compare/v2.0.1...v2.0.2
[2.0.1]: https://github.com/spiesdan/nexus/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/spiesdan/nexus/compare/v1.72.1...v2.0.0
[1.72.1]: https://github.com/spiesdan/nexus/compare/v1.72.0...v1.72.1
[1.72.0]: https://github.com/spiesdan/nexus/compare/v1.71.0...v1.72.0
[1.71.0]: https://github.com/spiesdan/nexus/compare/v1.70.1...v1.71.0
[1.70.1]: https://github.com/spiesdan/nexus/compare/v1.70.0...v1.70.1
[1.70.0]: https://github.com/spiesdan/nexus/compare/v1.69.1...v1.70.0
[1.69.1]: https://github.com/spiesdan/nexus/compare/v1.69.0...v1.69.1
[1.69.0]: https://github.com/spiesdan/nexus/compare/v1.68.1...v1.69.0
[1.68.1]: https://github.com/spiesdan/nexus/compare/v1.68.0...v1.68.1
[1.68.0]: https://github.com/spiesdan/nexus/compare/v1.67.0...v1.68.0
[1.67.0]: https://github.com/spiesdan/nexus/compare/v1.66.0...v1.67.0
[1.66.0]: https://github.com/spiesdan/nexus/compare/v1.65.2...v1.66.0
[1.65.2]: https://github.com/spiesdan/nexus/compare/v1.65.1...v1.65.2
[1.65.1]: https://github.com/spiesdan/nexus/compare/v1.65.0...v1.65.1
[1.65.0]: https://github.com/spiesdan/nexus/compare/v1.64.0...v1.65.0
[1.64.0]: https://github.com/spiesdan/nexus/compare/v1.63.1...v1.64.0
[1.63.1]: https://github.com/spiesdan/nexus/compare/v1.63.0...v1.63.1
[1.63.0]: https://github.com/spiesdan/nexus/compare/v1.62.3...v1.63.0
[1.62.3]: https://github.com/spiesdan/nexus/compare/v1.62.2...v1.62.3
[1.62.2]: https://github.com/spiesdan/nexus/compare/v1.62.1...v1.62.2
[1.62.1]: https://github.com/spiesdan/nexus/compare/v1.62.0...v1.62.1
[1.62.0]: https://github.com/spiesdan/nexus/compare/v1.61.1...v1.62.0
[1.61.1]: https://github.com/spiesdan/nexus/compare/v1.61.0...v1.61.1
[1.61.0]: https://github.com/spiesdan/nexus/compare/v1.60.0...v1.61.0
[1.60.0]: https://github.com/spiesdan/nexus/compare/v1.59.1...v1.60.0
[1.59.1]: https://github.com/spiesdan/nexus/compare/v1.59.0...v1.59.1
[1.59.0]: https://github.com/spiesdan/nexus/compare/v1.58.0...v1.59.0
[1.58.0]: https://github.com/spiesdan/nexus/compare/v1.57.0...v1.58.0
[1.57.0]: https://github.com/spiesdan/nexus/compare/v1.56.0...v1.57.0
[1.56.0]: https://github.com/spiesdan/nexus/compare/v1.55.0...v1.56.0
[1.55.0]: https://github.com/spiesdan/nexus/compare/v1.54.0...v1.55.0
[1.54.0]: https://github.com/spiesdan/nexus/compare/v1.53.0...v1.54.0
[1.53.0]: https://github.com/spiesdan/nexus/compare/v1.52.6...v1.53.0
[1.52.6]: https://github.com/spiesdan/nexus/compare/v1.52.5...v1.52.6
[1.52.5]: https://github.com/spiesdan/nexus/compare/v1.52.4...v1.52.5
[1.52.4]: https://github.com/spiesdan/nexus/compare/v1.52.3...v1.52.4
[1.52.3]: https://github.com/spiesdan/nexus/compare/v1.52.2...v1.52.3
[1.52.2]: https://github.com/spiesdan/nexus/compare/v1.52.1...v1.52.2
[1.52.1]: https://github.com/spiesdan/nexus/compare/v1.52.0...v1.52.1
[1.52.0]: https://github.com/spiesdan/nexus/compare/v1.51.1...v1.52.0
[1.51.1]: https://github.com/spiesdan/nexus/compare/v1.51.0...v1.51.1
[1.51.0]: https://github.com/spiesdan/nexus/compare/v1.50.3...v1.51.0
[1.50.3]: https://github.com/spiesdan/nexus/compare/v1.50.2...v1.50.3
[1.50.2]: https://github.com/spiesdan/nexus/compare/v1.50.1...v1.50.2
[1.50.1]: https://github.com/spiesdan/nexus/compare/v1.50.0...v1.50.1
[1.50.0]: https://github.com/spiesdan/nexus/compare/v1.49.1...v1.50.0
[1.49.1]: https://github.com/spiesdan/nexus/compare/v1.49.0...v1.49.1
[1.49.0]: https://github.com/spiesdan/nexus/compare/v1.48.2...v1.49.0
[1.48.2]: https://github.com/spiesdan/nexus/compare/v1.48.1...v1.48.2
[1.48.1]: https://github.com/spiesdan/nexus/compare/v1.48.0...v1.48.1
[1.48.0]: https://github.com/spiesdan/nexus/compare/v1.47.0...v1.48.0
[1.47.0]: https://github.com/spiesdan/nexus/compare/v1.46.0...v1.47.0
[1.46.0]: https://github.com/spiesdan/nexus/compare/v1.45.0...v1.46.0
[1.45.0]: https://github.com/spiesdan/nexus/compare/v1.44.12...v1.45.0
[1.44.12]: https://github.com/spiesdan/nexus/compare/v1.44.11...v1.44.12
[1.44.12]: https://github.com/spiesdan/nexus/compare/v1.44.11...v1.44.12
[1.44.11]: https://github.com/spiesdan/nexus/compare/v1.44.10...v1.44.11
[1.44.10]: https://github.com/spiesdan/nexus/compare/v1.44.9...v1.44.10
[1.44.9]: https://github.com/spiesdan/nexus/compare/v1.44.8...v1.44.9
[1.44.7]: https://github.com/spiesdan/nexus/compare/v1.44.6...v1.44.7
[1.44.6]: https://github.com/spiesdan/nexus/compare/v1.44.5...v1.44.6
[1.44.5]: https://github.com/spiesdan/nexus/compare/v1.44.4...v1.44.5
[1.44.4]: https://github.com/spiesdan/nexus/compare/v1.44.3...v1.44.4
[1.44.3]: https://github.com/spiesdan/nexus/compare/v1.44.2...v1.44.3
[1.44.2]: https://github.com/spiesdan/nexus/compare/v1.44.1...v1.44.2
[1.44.1]: https://github.com/spiesdan/nexus/compare/v1.44.0...v1.44.1
[1.44.0]: https://github.com/spiesdan/nexus/compare/v1.43.0...v1.44.0
[1.43.0]: https://github.com/spiesdan/nexus/compare/v1.42.0...v1.43.0
[1.42.0]: https://github.com/spiesdan/nexus/compare/v1.41.1...v1.42.0
[1.41.1]: https://github.com/spiesdan/nexus/compare/v1.41.0...v1.41.1
[1.41.0]: https://github.com/spiesdan/nexus/compare/v1.40.0...v1.41.0
[1.40.0]: https://github.com/spiesdan/nexus/compare/v1.39.14...v1.40.0
[1.39.14]: https://github.com/spiesdan/nexus/compare/v1.39.13...v1.39.14
[1.39.13]: https://github.com/spiesdan/nexus/compare/v1.39.12...v1.39.13
[1.39.12]: https://github.com/spiesdan/nexus/compare/v1.39.11...v1.39.12
[1.39.11]: https://github.com/spiesdan/nexus/compare/v1.39.10...v1.39.11
[1.39.10]: https://github.com/spiesdan/nexus/compare/v1.39.9...v1.39.10
[1.39.9]: https://github.com/spiesdan/nexus/compare/v1.39.8...v1.39.9
[1.39.8]: https://github.com/spiesdan/nexus/compare/v1.39.7...v1.39.8
[1.39.7]: https://github.com/spiesdan/nexus/compare/v1.39.6...v1.39.7
[1.39.6]: https://github.com/spiesdan/nexus/compare/v1.39.5...v1.39.6
[1.39.5]: https://github.com/spiesdan/nexus/compare/v1.39.4...v1.39.5
[1.39.4]: https://github.com/spiesdan/nexus/compare/v1.39.3...v1.39.4
[1.39.3]: https://github.com/spiesdan/nexus/compare/v1.39.2...v1.39.3
[1.39.2]: https://github.com/spiesdan/nexus/compare/v1.39.1...v1.39.2
[1.39.1]: https://github.com/spiesdan/nexus/compare/v1.39.0...v1.39.1
[1.39.0]: https://github.com/spiesdan/nexus/compare/v1.38.17...v1.39.0
[1.38.17]: https://github.com/spiesdan/nexus/compare/v1.38.16...v1.38.17
[1.38.16]: https://github.com/spiesdan/nexus/compare/v1.38.15...v1.38.16
[1.38.15]: https://github.com/spiesdan/nexus/compare/v1.38.14...v1.38.15
[1.38.14]: https://github.com/spiesdan/nexus/compare/v1.38.13...v1.38.14
[1.38.13]: https://github.com/spiesdan/nexus/compare/v1.38.12...v1.38.13
[1.38.12]: https://github.com/spiesdan/nexus/compare/v1.38.11...v1.38.12
[1.38.11]: https://github.com/spiesdan/nexus/compare/v1.38.10...v1.38.11
[1.38.10]: https://github.com/spiesdan/nexus/compare/v1.38.9...v1.38.10
[1.38.9]: https://github.com/spiesdan/nexus/compare/v1.38.8...v1.38.9
[1.38.8]: https://github.com/spiesdan/nexus/compare/v1.38.7...v1.38.8
[1.38.7]: https://github.com/spiesdan/nexus/compare/v1.38.6...v1.38.7
[1.38.6]: https://github.com/spiesdan/nexus/compare/v1.38.5...v1.38.6
[1.38.5]: https://github.com/spiesdan/nexus/compare/v1.38.4...v1.38.5
[1.38.4]: https://github.com/spiesdan/nexus/compare/v1.38.3...v1.38.4
[1.38.3]: https://github.com/spiesdan/nexus/compare/v1.38.2...v1.38.3
[1.38.2]: https://github.com/spiesdan/nexus/compare/v1.38.1...v1.38.2
[1.38.1]: https://github.com/spiesdan/nexus/compare/v1.38.0...v1.38.1
[1.38.0]: https://github.com/spiesdan/nexus/compare/v1.37.0...v1.38.0
[1.37.0]: https://github.com/spiesdan/nexus/compare/v1.36.3...v1.37.0
[1.36.3]: https://github.com/spiesdan/nexus/compare/v1.36.2...v1.36.3
[1.36.2]: https://github.com/spiesdan/nexus/compare/v1.36.1...v1.36.2
[1.36.1]: https://github.com/spiesdan/nexus/compare/v1.36.0...v1.36.1
[1.36.0]: https://github.com/spiesdan/nexus/compare/v1.35.5...v1.36.0
[1.35.5]: https://github.com/spiesdan/nexus/compare/v1.35.4...v1.35.5
[1.35.4]: https://github.com/spiesdan/nexus/compare/v1.35.3...v1.35.4
[1.35.3]: https://github.com/spiesdan/nexus/compare/v1.35.2...v1.35.3
[1.35.2]: https://github.com/spiesdan/nexus/compare/v1.35.1...v1.35.2
[1.35.1]: https://github.com/spiesdan/nexus/compare/v1.35.0...v1.35.1
[1.35.0]: https://github.com/spiesdan/nexus/compare/v1.34.0...v1.35.0
[1.34.0]: https://github.com/spiesdan/nexus/compare/v1.33.1...v1.34.0
[1.33.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.33.0...v1.33.1
[1.33.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.32.4...v1.33.0
[1.32.4]: https://github.com/melgarafael/DeskcommCRM/compare/v1.32.3...v1.32.4
[1.32.3]: https://github.com/melgarafael/DeskcommCRM/compare/v1.32.2...v1.32.3
[1.32.2]: https://github.com/melgarafael/DeskcommCRM/compare/v1.32.1...v1.32.2
[1.32.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.32.0...v1.32.1
[1.32.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.31.6...v1.32.0
[1.31.6]: https://github.com/melgarafael/DeskcommCRM/compare/v1.31.5...v1.31.6
[1.31.5]: https://github.com/melgarafael/DeskcommCRM/compare/v1.31.4...v1.31.5
[1.31.4]: https://github.com/melgarafael/DeskcommCRM/compare/v1.31.3...v1.31.4
[1.31.3]: https://github.com/melgarafael/DeskcommCRM/compare/v1.31.2...v1.31.3
[1.31.2]: https://github.com/melgarafael/DeskcommCRM/compare/v1.31.1...v1.31.2
[1.31.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.31.0...v1.31.1
[1.31.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.30.0...v1.31.0
[1.30.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.29.2...v1.30.0
[1.29.2]: https://github.com/melgarafael/DeskcommCRM/compare/v1.29.1...v1.29.2
[1.29.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.29.0...v1.29.1
[1.29.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.28.0...v1.29.0
[1.28.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.27.0...v1.28.0
[1.27.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.26.4...v1.27.0
[1.26.4]: https://github.com/melgarafael/DeskcommCRM/compare/v1.26.3...v1.26.4
[1.26.3]: https://github.com/melgarafael/DeskcommCRM/compare/v1.26.2...v1.26.3
[1.26.2]: https://github.com/melgarafael/DeskcommCRM/compare/v1.26.1...v1.26.2
[1.26.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.26.0...v1.26.1
[1.26.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.53...v1.26.0
[1.25.53]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.52...v1.25.53
[1.25.52]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.51...v1.25.52
[1.25.51]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.50...v1.25.51
[1.25.50]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.49...v1.25.50
[1.25.49]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.48...v1.25.49
[1.25.48]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.47...v1.25.48
[1.25.47]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.46...v1.25.47
[1.25.46]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.45...v1.25.46
[1.25.45]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.44...v1.25.45
[1.25.44]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.43...v1.25.44
[1.25.43]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.42...v1.25.43
[1.25.42]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.41...v1.25.42
[1.25.41]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.40...v1.25.41
[1.25.40]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.39...v1.25.40
[1.25.39]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.38...v1.25.39
[1.25.38]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.37...v1.25.38
[1.25.37]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.36...v1.25.37
[1.25.36]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.35...v1.25.36
[1.25.35]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.34...v1.25.35
[1.25.34]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.33...v1.25.34
[1.25.33]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.32...v1.25.33
[1.25.32]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.31...v1.25.32
[1.25.31]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.30...v1.25.31
[1.25.30]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.29...v1.25.30
[1.25.29]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.28...v1.25.29
[1.25.28]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.27...v1.25.28
[1.25.27]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.26...v1.25.27
[1.25.26]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.25...v1.25.26
[1.25.25]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.24...v1.25.25
[1.25.24]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.23...v1.25.24
[1.25.23]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.22...v1.25.23
[1.25.22]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.21...v1.25.22
[1.25.21]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.20...v1.25.21
[1.25.20]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.19...v1.25.20
[1.25.19]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.18...v1.25.19
[1.25.18]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.17...v1.25.18
[1.25.17]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.16...v1.25.17
[1.25.16]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.15...v1.25.16
[1.25.15]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.14...v1.25.15
[1.25.14]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.13...v1.25.14
[1.25.13]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.12...v1.25.13
[1.25.12]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.11...v1.25.12
[1.25.11]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.10...v1.25.11
[1.25.10]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.9...v1.25.10
[1.25.9]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.8...v1.25.9
[1.25.8]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.7...v1.25.8
[1.25.7]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.6...v1.25.7
[1.25.6]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.5...v1.25.6
[1.25.5]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.4...v1.25.5
[1.25.4]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.3...v1.25.4
[1.25.3]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.2...v1.25.3
[1.25.2]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.1...v1.25.2
[1.25.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.25.0...v1.25.1
[1.25.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.24.0...v1.25.0
[1.24.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.23.0...v1.24.0
[1.23.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.22.0...v1.23.0
[1.22.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.21.1...v1.22.0
[1.21.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.21.0...v1.21.1
[1.21.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.20.2...v1.21.0
[1.20.2]: https://github.com/melgarafael/DeskcommCRM/compare/v1.20.1...v1.20.2
[1.20.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.20.0...v1.20.1
[1.20.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.19.0...v1.20.0
[1.19.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.18.1...v1.19.0
[1.18.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.18.0...v1.18.1
[1.18.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.17.0...v1.18.0
[1.17.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.16.8...v1.17.0
[1.16.8]: https://github.com/melgarafael/DeskcommCRM/compare/v1.16.7...v1.16.8
[1.16.7]: https://github.com/melgarafael/DeskcommCRM/compare/v1.16.6...v1.16.7
[1.16.6]: https://github.com/melgarafael/DeskcommCRM/compare/v1.16.5...v1.16.6
[1.16.5]: https://github.com/melgarafael/DeskcommCRM/compare/v1.16.4...v1.16.5
[1.16.4]: https://github.com/melgarafael/DeskcommCRM/compare/v1.16.3...v1.16.4
[1.16.3]: https://github.com/melgarafael/DeskcommCRM/compare/v1.16.2...v1.16.3
[1.16.2]: https://github.com/melgarafael/DeskcommCRM/compare/v1.16.1...v1.16.2
[1.16.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.16.0...v1.16.1
[1.16.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.15.1...v1.16.0
[1.15.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.15.0...v1.15.1
[1.15.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.14.0...v1.15.0
[1.14.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.13.0...v1.14.0
[1.13.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.12.0...v1.13.0
[1.12.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.11.1...v1.12.0
[1.11.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.11.0...v1.11.1
[1.11.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.10.2...v1.11.0
[1.10.2]: https://github.com/melgarafael/DeskcommCRM/compare/v1.10.1...v1.10.2
[1.10.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.10.0...v1.10.1
[1.10.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.9.1...v1.10.0
[1.9.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.6.0...v1.7.0
[1.5.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/melgarafael/DeskcommCRM/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/melgarafael/DeskcommCRM/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/melgarafael/DeskcommCRM/releases/tag/v1.0.0
