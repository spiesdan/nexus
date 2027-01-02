# Porta do console Ember no Nexus — `/app/expedicao/console`

**Versão:** `console-ember-porta-v2` · **Data:** 02/01/2027 · **Base:** `spiesdan/nexus` `main` `952e968e` (v5.10.1) · **Donos:** Backend (rotas/proxy/sessão/flag/env/testes) e Frontend (item "Expedição" do menu do Nexus, PR-F) · **Fora deste contrato:** menu restrito e link de volta do Ember (PR-C, zona `spiesdan/nexus-expedicao`), build com prefixo e rede `expedicao-bff` na zona (PR-Z/Backend 2), redirect do ingress da zona (PR-Z).

## 1. Fronteira e entrada única

- A entrada canônica do console novo é **`https://crm.billhigiene.tech/app/expedicao/console`** (host do Nexus, mesma origem de `/api/v1/expedicao/console/**` e `/api/v1/expedicao-bff/**`). O subdomínio da zona (`expedicao.billhigiene.tech`) não ganha login, console nem logout: o ingress da zona (PR-Z) responde 302 fixo de `/`, `/console*`, `/app*` para `https://crm.billhigiene.tech/app/expedicao/console` e mantém `/source*`, `/licenses*`, `/legal/*`.
- O container `console` da zona continua **sem porta pública**; o proxy interno do Nexus fala somente com `http://expedicao-console:4200` na rede Docker interna `expedicao-bff` (PR-Z põe o container nessa rede com o alias `expedicao-console`).
- Duas rotas route handler Node runtime (sem UI Next, sem migration, sem schema novo):
  - `GET/HEAD /app/expedicao/console` (`app/app/expedicao/console/route.ts`);
  - `GET/HEAD /app/expedicao/console/[...caminho]` (`app/app/expedicao/console/[...caminho]/route.ts`).
- `/app/expedicao/console` foi incluído em `PUBLIC_PATHS` com regex ancorada (sem dot-segment, `%`, `\`, barra dupla ou prefixo vizinho) **porque o guarda mora dentro do handler**; sem isso o proxy barraria o 404 uniforme da flag desligada, o redirect de login e o 403 de Bearer/API key.

## 2. Flag e allowlist (default desligado)

| Env | Default | Efeito |
|---|---|---|
| `EXPEDICAO_CONSOLE_EMBER_ENABLED` | `false` | `false`/ausente/inválido → **404 uniforme** em qualquer método/organização, sem revelar existência. Só `true` habilita. |
| `EXPEDICAO_CONSOLE_EMBER_ORGS` | `""` | UUIDs de organização separados por vírgula (allowlist estrita; entradas inválidas ignoradas). Vazio/só inválidos → **404 uniforme** mesmo com `ENABLED=true`. |

As duas estão em `.env.example` e `lib/env.ts` (item 9 do DoD). A allowlist compara o `organization_id` da **sessão** (nunca header/query/body); a ativação em produção é ligar a flag e incluir o UUID da org autorizada (ex.: Bill Higiene `4bc721ce…`) no `.env` e reiniciar o container.

**As APIs do console também obedecem à flag e à allowlist** (mesmas funções `portaConsoleEmberHabilitada`/`allowlistConsoleEmber`, em `lib/expedicao-bff/console-ember-escopo.ts`):

- `GET /api/v1/expedicao/console/context` e `POST /api/v1/expedicao/console/bootstrap`: flag desligada/ausente/inválida → **404 uniforme** (`text/plain`, corpo `Não encontrado.`, `Cache-Control: no-store`, mesmos headers de segurança da porta) **antes de qualquer leitura/efeito** (sem tocar banco). Com a flag ligada, a organização precisa estar em `EXPEDICAO_CONSOLE_EMBER_ORGS`: no `context`, a org vem SEMPRE da linha de sessão (`validarSessaoOpaca`); no `bootstrap`, de `resolveActiveOrg` (sessão Nexus/org ativa), conferida depois de resolver a org e **antes de qualquer escrita/auditoria**; fora da allowlist → mesmo **404 uniforme**. Erro de leitura → fail-closed (não autoriza).
- `POST /api/v1/expedicao/console/logout`: flag desligada → **404 uniforme** sem efeito (não revoga nem limpa cookie). Com a flag ligada, segue idempotente como antes: revoga a própria linha pelo token e limpa o cookie `nexus_session`, mesmo que a org esteja fora da allowlist (sair é sempre permitido e não vaza dado).

## 3. Envelope único — sessão Nexus sempre viva (decisão do dono §1-A)

Para qualquer GET/HEAD (documento ou asset) o handler exige, nesta ordem:

1. flag ligada + allowlist não vazia; método GET/HEAD (outro método → **405** com `Allow: GET, HEAD`); caminho válido/seguro; ausência de `Authorization` (qualquer Bearer/API key, incluindo `flb_`/`exs_` → **403**).
2. **Sessão Nexus viva** via `loadAuthUser()` (que usa `supabase.auth.getUser()` — nunca `getSession()`). Sem sessão → **307** para `/login?next=<pathname>` (ex.: `/login?next=%2Fapp%2Fexpedicao%2Fconsole`). O `Location` é **relativo** (`/login?next=...`, `/login/mfa?next=...`), nunca construído a partir de `req.url` (atrás do proxy reverso `req.url` é a origem interna do container, ex.: `http://0.0.0.0:3000`) nem de `Host`/`X-Forwarded-Host`. Um cookie `nexus_session` ainda válido **não** substitui a sessão Nexus: sem `getUser()` a resposta é redirect ao login, nunca 200.
3. **MFA em dia**: `mfaEmDivida()` verdadeiro → **307** `/login/mfa?next=<pathname>`; na emissão/revalidação da sessão opaca, `verificarUsuarioMfa()` confere fatores ao vivo (fator pendente → `/login/mfa`; usuário inválido → `/login`; backend indisponível → 503).
4. **Org ativa + vínculo/papel `viewer+`**: `resolveActiveOrg()`; vínculo aceito e não revogado em `user_organizations`; org não suspensa/cancelada; papel efetivo `viewer`, `agent`, `vendedor`, `manager` ou `admin` (`mapearPapelSso`; `motorista`/`ai_operator` negados); cobrança bloqueada → negado.
5. **Org na allowlist** e **`expedicao_conexoes.ativa = true`** (`organization_id` da sessão).

Qualquer negação dos itens 4–5 (incluindo erro/ausência na leitura de vínculo/conexão) responde **404 uniforme** (`text/plain`, corpo `Não encontrado.`, `Cache-Control: no-store`, mesmos headers de segurança), sem chamar o upstream e sem revelar existência.

## 4. Sessão opaca `nexus_session`

- **Emitida/renovada** apenas no **GET do documento** (não em HEAD, não em assets), depois de auth/MFA/vínculo/allowlist/conexão e somente se o proxy interno responder 2xx. Reutiliza `lib/expedicao-bff/console-p3.ts`:
  - token ≥256 bits (`randomBytes(32)` base64url, ≥43 chars); no banco (`expedicao_console_sessoes`) só o SHA-256 (`token_hash`), mais `organization_id`, `user_id`, `expira_em` e `mfa_hash` (fingerprint dos fatores MFA);
  - cookie `nexus_session` **host-only** (sem `Domain`): `HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=1200` (20 min absolutos); nunca `Domain=.billhigiene.tech`, nunca em HTML/JS/URL/storage;
  - se já existir cookie válido para o mesmo usuário/org (não revogado, não expirado, `mfa_hash` igual ao fingerprint atual), é reusado sem nova linha e sem novo `Set-Cookie`; cookie revogado/expirado/de outro usuário ou org é substituído.
- As APIs same-origin do console (`/api/v1/expedicao/console/context`, `/api/v1/expedicao-bff/**`) continuam validando o cookie opaco ao vivo (`validarSessaoOpaca`/`autenticarConsole`: MFA fingerprint, membership, revogação, cobrança e conexão). O nome da organização no contexto vem de `organizations.display_name` (NOT NULL), com fallback em `legal_name`; o schema não tem coluna `name` (pedir `name` ao PostgREST gera erro 42703 e derrubava o contexto com 503).
- **Logout único:** sair no Nexus encerra o console. `app/actions/auth/signOut.ts`, `app/api/auth/signout/route.ts` e `app/actions/settings/signOutEverywhere.ts` revogam todas as linhas ativas de `expedicao_console_sessoes` do usuário (`revogado_em`, `revogado_motivo='logout'`) e limpam o cookie `nexus_session` (além de `active_org`); `POST /api/v1/expedicao/console/logout` continua revogando a própria linha pelo token. Após o signout, um `nexus_session` antes válido responde **401** no BFF do console e a página volta ao login (pois exige `getUser()`). `updatePassword` também revoga as sessões opacas ao encerrar a sessão (`revogado_motivo='senha_alterada'`). A revogação complementar é best-effort para não impedir a saída.

## 5. Proxy interno, SPA fallback e cache

- Somente GET/HEAD; o fetch interno é sempre `GET`/`HEAD http://expedicao-console:4200...` com `redirect: "manual"`, `cache: "no-store"`, timeout de 4 s e **sem encaminhar cookie, Authorization, query ou headers do cliente**. Nada de token/segredo vai ao upstream.
- Mapeamento: `/app/expedicao/console` e caminhos **sem extensão** → `/index.html` (SPA fallback; o router do Ember cuida da rota no cliente); caminhos com extensão → `/<caminho>` no upstream (ex.: `/app/expedicao/console/assets/app-1234abcd.js` → `/assets/app-1234abcd.js`).
- `Cache-Control`:
  - documento/SPA, erros e redirects: `no-store` + `Pragma: no-cache` + `Expires: 0`;
  - asset com hash em `/assets/` (`nome-<hash ≥8>.<ext>`): `public, max-age=31536000, immutable` (sem `no-store`);
  - asset sem hash: `no-store`.
- Cabeçalhos do upstream copiados: apenas `Content-Type` (fallback `text/html; charset=utf-8` no documento / `application/octet-stream` em asset). **Nunca** repassa `Set-Cookie`, `Cache-Control`, CSP, CORS ou `Location` do upstream.
- Upstream 404 → 404 uniforme; outro status não-2xx, erro de rede ou timeout → **502** `Console indisponível.` (sem detalhe interno). Sessão só é gravada/cookie só é emitido após upstream 2xx.

## 6. Cabeçalhos de segurança (todas as respostas)

```
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Cache-Control: no-store | public, max-age=31536000, immutable  (ver §5)
X-Request-Id: <uuid>
```

Sem CORS (nenhum `Access-Control-*`). Sem log de token, cookie, query, corpo, PII ou URL completa; erros internos não vazam stack/detalhe. `Pragma: no-cache` e `Expires: 0` acompanham o `no-store`.

## 7. Bloqueios de entrada

| Situação | Resposta |
|---|---|
| Flag `false`/ausente/inválida, allowlist vazia/só inválida | 404 uniforme (qualquer método) |
| Método diferente de GET/HEAD (flag ligada) | 405 `Allow: GET, HEAD` |
| `Authorization` presente (Bearer/API key `flb_`/`exs_`/outro) | 403 |
| Sem sessão Nexus | 307 `/login?next=<pathname>` |
| MFA em dívida/pendente | 307 `/login/mfa?next=<pathname>` |
| Caminho com `%`, `\`, controle/espaço, `//`, segmento `.`/`..`, charset fora de `[A-Za-z0-9._~@+-]`, params decodificados divergentes | 400 |
| Caminho > 512 chars (após prefixo), segmento > 128, > 32 segmentos | 414 |
| Org fora da allowlist, sem vínculo aceito, papel < viewer/não mapeável, org suspensa, cobrança bloqueada, `expedicao_conexoes.ativa != true` | 404 uniforme |
| Upstream fora/erro/timeout/não-2xx (exceto 404) | 502 |
| Sessão opaca não gravável / MFA backend indisponível / erro interno | 503 |

## 7-bis. Item "Expedição" do menu do Nexus quando o console novo está ativo (PR-F)

Decisão do dono (02/01/2027, via CTO): `/app/expedicao` **continua sendo a tela antiga, sem redirect** (fallback para bug na tela nova; o link "Abrir o console atual" do console segue apontando para `/app/expedicao`, sem loop). O item **"Expedição" do menu do Nexus (crm)** passa a levar para a URL pública da zona quando o console novo está ativo.

- **Regra (idêntica à da porta):** `EXPEDICAO_CONSOLE_EMBER_ENABLED=true` **e** o `organization_id` da sessão (`resolveActiveOrg`) em `EXPEDICAO_CONSOLE_EMBER_ORGS`. Reusa os mesmos parsers da porta (`lib/expedicao/menu-expedicao.ts` → `portaConsoleEmberHabilitada`/`allowlistConsoleEmber` de `lib/expedicao-bff/console-ember-porta.ts`), sem duplicar a regra.
- **Configuração da URL (sem hardcode):** `EXPEDICAO_CONSOLE_EMBER_URL` (`.env.example` + `lib/env.ts`, default vazio). Ex.: `EXPEDICAO_CONSOLE_EMBER_URL=https://expedicao.exemplo.com` na VPS. Aceita só `https:` válido, sem usuário/senha, query ou fragmento; barra final é normalizada. O host da zona **nunca** aparece no código (white-label/multi-tenant).
- **Estados do href (`hrefDoMenuExpedicao`):** flag ligada + org na allowlist + URL válida → URL da zona; flag desligada/ausente/inválida → `/app/expedicao`; org fora da allowlist/allowlist vazia/sem org → `/app/expedicao`; URL ausente/inválida → `/app/expedicao`. Rollback seguro: desligar a flag ou esvaziar a allowlist devolve o item à tela antiga.
- **Resolução e superfície:** o servidor resolve o href em `app/app/layout.tsx` (`hrefDoMenuExpedicao(activeOrg?.orgId ?? null)`) e o entrega via `AuthProvider` (`expedicaoHref`). O cliente recebe só o href final — nunca flag, allowlist ou id da organização. O mesmo href resolvido é usado no sidebar (`Sidebar`), no dock mobile (`MobileDock`), na paleta ⌘K (`CommandPalette`) e na busca (`/app/busca`); `sidebarGroups`, `searchable` e `destinosDoDock` aceitam o override opcional e só trocam o item Expedição. O item continua ativo (e o dock também) quando a pessoa está em `/app/expedicao` (`hrefParaAtivo`).
- **Botão "Novo console" na tela antiga `/app/expedicao` (decisão final do dono via CTO):** visível somente sob a mesma condição completa — flag ligada + org da sessão na allowlist + `EXPEDICAO_CONSOLE_EMBER_URL` válida — e aponta para a mesma URL da zona (`hrefDoBotaoNovoConsole`, que reusa `hrefDoMenuExpedicao`; sem hardcode), na mesma aba (sem `target=_blank`). Com flag OFF, org fora da allowlist ou URL ausente/inválida o botão não é renderizado (`null`), a tela antiga continua normal e `/app/expedicao` nunca redireciona. O servidor resolve em `app/app/expedicao/page.tsx` e passa `novoConsoleHref` ao cliente; o cliente recebe só o href final ou `null`, nunca flag/allowlist/org. (No modo entregador o cabeçalho do motorista não exibe ações.)
- **Navegação:** same-tab, padrão do menu (`<Link>`; na paleta/busca um href absoluto usa `window.location.assign`; botão "Novo console" com `<a href>` same-tab). Sem nova aba.
- **Testes:** `tests/unit/expedicao-menu-expedicao.test.ts` (flag on+allowlist+URL → href da zona; flag off/ausente/inválida → `/app/expedicao`; org fora/allowlist vazia/sem org → `/app/expedicao`; URL ausente/inválida/esquema não-https → `/app/expedicao`; default do env; projeções do menu sem afetar os demais itens; botão "Novo console" com a mesma regra — presente só com flag+allowlist+URL, `null` nos demais casos; fiação layout/AuthProvider/menu e página/cliente; ausência de hardcode; `/app/expedicao` sem redirect), `tests/unit/expedicao-estados.test.tsx` (botão ausente sem href, presente com href da zona na mesma aba, some no modo entregador), `tests/unit/sidebar-grupos.test.tsx`, `tests/unit/mobile-dock.test.ts` e `tests/unit/command-palette.test.tsx` (link do item com o href resolvido).

## 8. Escopo fora deste PR e rollback

- **Frontend:** o item "Expedição" do menu do Nexus e o botão "Novo console" da tela antiga estão descritos em §7-bis; o menu restrito do Ember mora no PR-C da zona. `/app/expedicao` continua sendo a UI antiga, sem redirect; o botão aparece somente sob a condição completa (flag + allowlist + URL válida) e some nos demais casos.
- **Zona (PR-Z/Backend 2):** `rootURL=/app/expedicao/console/` no build Ember, container `console` na rede `expedicao-bff` com alias `expedicao-console`, redirect do ingress da zona. O menu restrito das telas com BFF same-origin (Pedidos F1) é PR-C.
- **Rollback:** desligar `EXPEDICAO_CONSOLE_EMBER_ENABLED` (ou esvaziar a allowlist) → 404 uniforme imediato no console e o item "Expedição" do menu volta para `/app/expedicao`; o console some sem migration/limpeza. As sessões opacas expiram em 20 min ou podem ser revogadas pelo logout. `EXPEDICAO_CONSOLE_EMBER_URL` vazia também cai em `/app/expedicao`.
- **Não medido:** runtime real do Ember sob `/app/expedicao/console` em Chromium com a CSP acima (Design/QA Visual após PR-Z/PR-C); proxy até o container real (testes mockam `fetch`); carga. Testes unitários cobrem: flag/allowlist 404, sessão Nexus obrigatória mesmo com cookie opaco, redirect login/MFA, vínculo/papel/org/conexão, emissão/reuso/expiração de sessão, CSP em todas as respostas, SPA fallback, assets hashed/não-hashed, 405, 403 Bearer, travessia/encoded/limites, logout único (revogação → 401 no context) e `PUBLIC_PATHS`.

## 9. Sistema Vivo (checklist da peça)

- **Alimenta-se de:** sessão Nexus viva (`getUser`/MFA/org/vínculo), allowlist `EXPEDICAO_CONSOLE_EMBER_ORGS`, `expedicao_conexoes.ativa` e do build estático do console Ember (`http://expedicao-console:4200`).
- **Alimenta:** o console Ember same-origin e as APIs `/api/v1/expedicao/console/**` + `/api/v1/expedicao-bff/**` (que recebem o cookie opaco emitido no documento).
- **Registro que emite:** linha em `expedicao_console_sessoes` (só SHA-256 do token) + `audit()` `expedicao.console_ember_sessao_emitida` (ator/org/requestId, sem token/PII); revogação registrada em `revogado_em`/`revogado_motivo` (inclusive `logout` no signout único).
- **Onde aparece na tela:** o próprio console Ember servido em `/app/expedicao/console`; o item "Expedição" do menu do Nexus e o botão "Novo console" da tela antiga levam à URL da zona quando flag + allowlist + `EXPEDICAO_CONSOLE_EMBER_URL` (§7-bis), e `/app/expedicao` segue como tela antiga/fallback (sem redirect).
- **Porta de entrada:** route handlers `app/app/expedicao/console/route.ts` e `[...caminho]/route.ts`, liberados em `PUBLIC_PATHS` com guarda próprio; flag+allowlist documentadas em `.env.example`/`lib/env.ts`.
- **Anti-morte:** não é demanda; é porta de acesso. Em falha, nega fechado (404 uniforme/redirect/403/502/503) sem expor existência, token ou stack.
- **Configuração:** `EXPEDICAO_CONSOLE_EMBER_ENABLED` (default `false`) e `EXPEDICAO_CONSOLE_EMBER_ORGS` (UUIDs, vazio = ninguém); desligar é o rollback imediato.
- **Laço de retorno:** a sessão opaca é revalidada ao vivo a cada request do BFF (MFA fingerprint, membership, revogação, cobrança, conexão) e o logout do Nexus revoga todas as linhas do usuário; o 404 uniforme/redirect não revela qual condição falhou.
- **Mapa:** este contrato (`docs/expedicao/console-ember-porta.md`) + `.changes/expedicao-console-ember-porta.md` (porta) + `.changes/expedicao-menu-console-zona.md` (menu); sem migration/schema novo.
