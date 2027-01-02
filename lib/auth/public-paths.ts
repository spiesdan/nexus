/**
 * Paths that bypass auth check in middleware.
 * Match precedence: array order. First match wins.
 */
export const PUBLIC_PATHS: RegExp[] = [
  /^\/$/,
  /^\/login(\/.*)?$/,
  /^\/signup$/,
  /^\/auth\/confirm$/,
  /^\/403$/,
  /^\/admin\/forbidden$/,
  /^\/404$/,
  /^\/500$/,
  /^\/503$/,
  /^\/api\/v1\/health$/,
  /^\/api\/v1\/webhooks\//,
  // PONTE MIT DA EXPEDIÇÃO (P1, C-05): ingress de webhook da zona AGPL. Sem
  // cookie/sessão por definição (quem entrega é o servidor da zona); a auth é
  // HMAC `X-Fleetbase-Signature` + segredo do endpoint/org conferidos DENTRO
  // da rota, e a org vem do hash do token opaco da rota — nunca do payload.
  // Ancorado em UM segmento (`[rota]`): um sub-path novo não nasce público de
  // carona (F-4).
  /^\/api\/v1\/expedicao\/webhooks\/fleetbase\/[^/]+$/,
  /^\/api\/v1\/cron\//,
  // Heartbeat do agente do host (bearer INTERNAL_SECRET/INTERNAL_CRON_SECRET,
  // checado dentro da própria rota) — sem cookie de sessão, igual /cron/.
  /^\/api\/v1\/system\/agent$/,
  // CREDENCIAL DE APARELHO (0322). O shell do APK não tem cookie de sessão: ele
  // autentica com Bearer `nod_...` conferido DENTRO da rota (hash no banco,
  // escopo, expiração, revogação). Sem esta linha o proxy responde 401 antes de
  // a rota existir — mesmo modo de falha do callback do Google (v1.8.0).
  // Ancorado em `/device/` de propósito: `/offline-devices` (gestão, com
  // sessão) NÃO é público.
  /^\/api\/v1\/device\//,
  // APP MOTORISTA (0397): namespace bearer próprio (`ndm_`). O guard
  // `requireMotoristaApp` é chamado DENTRO de cada rota; a allowlist pública
  // real é só `POST drivers/login` e `GET config`. Ancorado no namespace:
  // `/motorista/` é estático fora do Next e não entra aqui. Sem esta linha o
  // proxy responderia 401 antes de a rota existir.
  /^\/api\/v1\/motorista-app\//,
  // BFF DA EXPEDIÇÃO (P1, #1382): servidor-a-servidor com `Authorization:
  // Bearer exs_...` (sessão SSO curta revalidada DENTRO de cada rota por
  // `autenticarSessaoBff`; o gate de cobrança também mora ali). Não é cookie
  // de sessão e o token nunca vai ao browser; sem esta linha o `proxy` responde
  // 401 por falta de cookie ANTES de a rota existir — medido no HOLD F-1.
  // Ancorado no namespace (`/expedicao-bff/`): `/expedicao-bff` sem barra ou
  // qualquer prefixo vizinho NÃO entra.
  /^\/api\/v1\/expedicao-bff\//,
  // BFF DE CONSOLE E P2+ DA EXPEDIÇÃO (#1403 e #1400). Estas rotas não usam
  // cookie Supabase: o console manda o cookie opaco `nexus_session` (com
  // Origin/CSRF nas mutações), o motorista manda Bearer `ndm_` ou token
  // Fleetbase no header, o admin manda token de console ou sessão `exs_` de
  // platform admin — e cada handler valida a própria credencial (fail-closed)
  // DENTRO da rota. Sem estas linhas o `proxy` responde 401 antes de a rota
  // existir, mesmo com o guard correto no handler (b6 da rodada G2).
  //
  // Ancoradas por namespace com `$` e no conjunto EXATO de segmentos de cada
  // rota — NADA de catch-all em `/api/v1/expedicao/`: sub-path novo, prefixo
  // vizinho ou `/../` não nascem públicos de carona. Webhooks (acima) e
  // `/api/v1/expedicao-bff/` seguem com as entradas próprias.
  // BFF DO MOTORISTA (D-24/P5, #1393): fachada fina que reexporta o contrato
  // N1 de `/api/v1/motorista-app/**`; o guard `requireMotoristaApp` (Bearer
  // `ndm_`, vínculo, org e cobrança) mora dentro de cada handler original e a
  // rota `avisos/ciencia` aplica o mesmo guard. Ancorado no namespace inteiro
  // (`/motorista-app/`), sem pegar prefixo vizinho; o proxy só libera a borda.
  /^\/api\/v1\/expedicao\/motorista-app\//,
  /^\/api\/v1\/expedicao\/admin\/(audit|impersonate|login)$/,
  /^\/api\/v1\/expedicao\/driver\/(logout|orders|switch-organization)$/,
  /^\/api\/v1\/expedicao\/notifications(\/[^/]+)?$/,
  /^\/api\/v1\/expedicao\/orders(\/[^/]+(\/(dispatch|publish|tracker))?)?$/,
  /^\/api\/v1\/expedicao\/files(\/[^/]+)?$/,
  /^\/api\/v1\/expedicao\/members\/[^/]+$/,
  /^\/api\/v1\/expedicao\/reports\/[^/]+$/,
  /^\/api\/v1\/expedicao\/exports\/[^/]+\/download$/,
  /^\/api\/v1\/expedicao\/socket\/auth$/,
  // P4.2-01: cadastros de Frota/contatos/local do console (drivers, vehicles,
  // fleets, places, contacts). O proxy só libera a borda; cada handler exige
  // sessão de console + escopo via `autenticarConsole` na fábrica
  // `lib/expedicao-bff/frota-cadastros-rotas.ts` (fail-closed dentro da rota).
  // Ancorado no conjunto fechado de recursos, sem sub-path extra.
  /^\/api\/v1\/expedicao\/(drivers|vehicles|fleets|places|contacts)(\/[^/]+)?$/,
  // P3.1a: bootstrap/context/logout do console (cookie opaco nexus_session,
  // Origin exato + CSRF por sessão; guard P3 dentro de cada handler).
  /^\/api\/v1\/expedicao\/console\/(bootstrap|context|logout)$/,
  // PORTA DO CONSOLE EMBER (PR-N): `/app/expedicao/console` e subcaminhos têm
  // guarda própria DENTRO do route handler (flag+allowlist, sessão Nexus viva,
  // MFA/vínculo/org/conexão, sessão opaca e proxy interno). Sem esta linha o
  // proxy redireciona/barra antes de o handler aplicar o 404 uniforme da flag
  // desligada, o redirect de login e o 403 de Bearer/API key. Ancorada e sem
  // dot-segment/percent-encoding/barra invertida/barra dupla: travessia não
  // nasce pública de carona.
  /^\/app\/expedicao\/console(?:\/(?!\.{1,2}(?:\/|$))[^\/%\\]+)*\/?$/,
  // P4.2-08 (rastreio): Live Operations do console (6 rotas em
  // `app/api/v1/expedicao/rastreio/**`). O proxy só libera a borda; cada
  // handler exige sessão de console + escopo `expedicao:read`/`expedicao:manage`
  // via `autenticarConsole` (fail-closed dentro da rota). Ancorado no conjunto
  // fechado de segmentos — nenhum sub-path nasce público de carona.
  /^\/api\/v1\/expedicao\/rastreio\/(live(\/[^/]+\/posicoes)?|pedidos\/[^/]+\/links|links(\/[^/]+)?|auditoria)$/,
  // P4.2-04 (turnos/horas): 24 operações do console em
  // `app/api/v1/expedicao/turnos/**` (C-01). Regex ANCORADA no conjunto fechado
  // das 24 operações (nunca prefixo/catch-all); cada handler chama
  // `executarRotaP4204`, que exige sessão de console via `autenticarConsole`
  // (`expedicao:read`/`expedicao:manage`) — sub-path novo, prefixo vizinho,
  // barra dupla e `/../` ficam fora.
  // C-01 (G5 Segurança): o segmento dinâmico (`:id`/`:motorista`) NÃO aceita
  // `.`/`..` (dot-segments) nem `%` (percent-encoded `%2e`/`%2f`/`%5c`) nem
  // barra invertida; id malformado comum (ex.: `a`) continua chegando ao
  // handler autenticado, que responde 404 uniforme.
  /^\/api\/v1\/expedicao\/turnos(?:\/(?:auditoria|horas|intervalos(?:\/(?:(?!\.{1,2}(?:\/|$))[^\/%\\]+))?|jornadas(?:\/(?:(?!\.{1,2}(?:\/|$))[^\/%\\]+))?|disponibilidade(?:\/(?:(?!\.{1,2}(?:\/|$))[^\/%\\]+)(?:\/(?:aprovar|recusar))?)?|ausencias(?:\/(?:(?!\.{1,2}(?:\/|$))[^\/%\\]+)(?:\/(?:aprovar|recusar))?)?|(?:(?!\.{1,2}(?:\/|$))[^\/%\\]+)(?:\/(?:publicar|cancelar))?))?$/,
  // LOGIN HTTP DO CONSOLE (ADV-AUTH-11): o contrato de erros do login precisa
  // ser medível sem sessão; a rota responde 401 uniforme (sem eco de e-mail,
  // no-store, piso de tempo) e, no sucesso, mantém o cookie de sessão do login
  // do console. Ancorado com `$` para nenhum sub-path nascer público.
  /^\/api\/v1\/auth\/login$/,
  // PÁGINA PÚBLICA "SOBRE E LICENÇAS" (LIC-01/03/05/P01): transparência de
  // licença/versão/controlador, linkada do rodapé do /login, sem sessão.
  /^\/sobre-e-licencas$/,
  // Relógio Hobby (GitHub Actions / cron-job.org). Auth é Bearer na própria
  // rota — sem isto o proxy devolve 401 e o follow-up waiting_reply nunca anda.
  /^\/api\/v1\/system\/relogio\/tick$/,
  // VOLTAS DE CONSENTIMENTO OAuth. O provedor devolve o NAVEGADOR para cá, e
  // essa navegação vem de outro site — o cookie de sessão é `sameSite: "strict"`
  // e, por definição, não viaja nela. Sem estas duas linhas o `proxy` responde
  // 401 antes de a rota existir, e o fluxo NUNCA completa: medido na v1.8.0, em
  // produção, `GET /api/v1/agenda/google/callback` → 401 `unauthenticated`.
  //
  // A identidade não vem da sessão e sim do `state` assinado (HMAC de
  // `INTERNAL_SECRET`), com nonce de uso único; no caso do Google, somado a um
  // cookie de vínculo `SameSite=Lax` (`lib/agenda/google/vinculo.ts`) que prova
  // que o navegador que volta é o que saiu. Mesma natureza de
  // `/api/v1/system/relogio/tick`, logo acima: a auth mora DENTRO da rota.
  //
  // Ancorados com `$` de propósito — `/^\/api\/v1\/agenda\/google\// deixaria
  // qualquer sub-path futuro nascer público de carona.
  /^\/api\/v1\/agenda\/google\/callback$/,
  /^\/api\/v1\/integrations\/nuvemshop\/callback$/,
  /^\/api\/internal\//,
  /^\/api\/mcp(\/.*)?$/,
  /^\/_next\//,
  /^\/favicon\.ico$/,
  // O ícone da aba (`app/icon.tsx`), que o `<head>` de TODA página pede —
  // inclusive o do `/login`, antes de existir sessão. Precisa de entrada
  // própria porque o matcher do `proxy.ts:128` só dispensa caminho COM
  // extensão: `/favicon.ico` passa por ele, `/icon` não. Medido em produção
  // antes desta linha: `GET /icon` → 307 para `/login?next=%2Ficon`, enquanto
  // `/icon.png` (inexistente) devolvia 404 — a diferença é só a extensão.
  /^\/icon$/,
  // O ícone grande do PWA (`app/icone-512/route.ts`), mesma natureza do
  // `/icon`: o navegador pede sem sessão ao avaliar a instalação.
  /^\/icone-512$/,
  /^\/manifest\.webmanifest$/,
  // TÚNEL DO SENTRY (`next.config.ts` → `tunnelRoute`). O SDK do navegador manda
  // os envelopes para cá e o rewrite do `withSentryConfig` repassa pro ingest.
  // Sem esta linha o `proxy.ts` responde 307 para `/login` ANTES do rewrite, e o
  // erro de quem ainda NÃO TEM sessão (a fachada `/login`, o `/signup`) nunca
  // chega. O próprio `next.config.ts` avisa: "Check that the configured route
  // will not match with your Next.js middleware". Medido em 2026-10-22:
  // `POST /monitoring` → 307 `/login?next=%2Fmonitoring...`. O caminho é público
  // por natureza (é encaminhador de envelope, sem dado de sessão); quem barra
  // abuso é o rate limit do próprio Sentry, não o cookie.
  /^\/monitoring$/,
  /^\/team\/accept-invite\/.+$/,
  /^\/account-suspended$/,
  // ORÇAMENTO PÚBLICO. O cliente não tem sessão nesta instalação: ele recebe o
  // link no WhatsApp e abre no celular. A credencial é o TOKEN ASSINADO
  // (HMAC-SHA256 de pedido + organização + validade) que vai no path — sem a
  // assinatura não se forja, e sem esta linha o `proxy` responderia 401 antes de
  // a página existir. Ancorados com `$` e com UM segmento só: um sub-path novo
  // não nasce público de carona.
  /^\/o\/[^/]+$/,
  /^\/api\/v1\/public\/orcamento\/[^/]+$/,
  // Sobre e licenças da Fase 0 (Z3/C-06). Página pública de leitura: não pede
  // login e não recebe dado de sessão. Ancorada no path EXATO de propósito:
  // um sub-path novo em `/ajuda/` não nasce público de carona.
  /^\/ajuda\/sobre$/,
  // Documentos legais. O checkbox obrigatório de `/onboarding/welcome` linka os
  // dois, e o aceite acontece antes de a pessoa ter qualquer coisa no sistema —
  // exigir sessão para LER o que se está aceitando inverte a ordem. Âncorado nos
  // dois nomes de propósito: `/^\/legal/` deixaria qualquer sub-path futuro
  // nascer público de carona.
  /^\/legal\/(terms|privacy)$/,
  // TRACKING E INSPEÇÃO PÚBLICOS DA EXPEDIÇÃO (ADV-PUB-01..08, ADV-PUB-P01).
  // O token/PIN é a credencial e vai na URL (destinatário sem sessão). Cada
  // rota é ancorada com UM segmento (`[^/]+`) e com `$`: sub-path novo ou
  // prefixo vizinho não nasce público de carona. A validação do token e o 404
  // uniforme acontecem DENTRO da página/rota; nada aqui libera dado por si.
  /^\/public\/tracking\/[^/]+$/,
  /^\/public\/tracking\/[^/]+\/verify$/,
  /^\/public\/inspection\/[^/]+$/,
  /^\/public\/inspection\/[^/]+\/resposta$/,
];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((re) => re.test(pathname));
}
