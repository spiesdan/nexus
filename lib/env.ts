/**
 * Validação de env vars com Zod.
 *
 * Chamada implicitamente no startup do Next via import. Se variável crítica
 * está faltando, lança erro com mensagem clara antes do app subir.
 *
 * Uso: import { env } from "@/lib/env";
 */

import { z } from "zod";

const isProd = process.env.NODE_ENV === "production";

/**
 * Durante `next build` (NEXT_PHASE=phase-production-build) os segredos de runtime
 * ainda não existem — só as NEXT_PUBLIC_* são embutidas no bundle. Nessa fase
 * afrouxamos a validação (via seed de placeholders no parse abaixo) pra gerar a
 * imagem Docker (self-host) sem passar segredos como ARG, que vazariam nas
 * camadas. O boot real (sem essa fase) cobra os valores verdadeiros.
 *
 * A leniência é feita SÓ no parse — os validadores continuam com tipos Zod
 * estáveis, senão `z.infer` degrada `env.*` pra `{}` (uniões quebram `.url()`).
 */
const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build";

/**
 * Em produção exigimos todas as vars críticas. Em dev, algumas são opcionais
 * pra permitir setup parcial (ex: dev sem WAHA quando trabalhando só na UI).
 */
const required = (name: string) =>
  isProd ? z.string().min(1, `${name} é obrigatória em produção`) : z.string().default("");

const requiredAlways = (name: string) => z.string().min(1, `${name} é obrigatória`);

/**
 * Knob de retenção em dias: NUNCA derruba o app.
 *
 * `z.coerce.number().int().positive()` lança para `=0`, que é justamente o que
 * o operador da VPS escreve quando quer desligar a poda — e `lib/env.ts` roda
 * no import do Next, então o throw vira 500 em TODAS as telas, com o contêiner
 * `healthy` e nada dizendo o porquê. Falha fechada na AÇÃO (o valor inválido
 * não vale) e aberta na INFORMAÇÃO (o app sobe e diz alto o que ignorou).
 *
 * Desligar a poda não é isto: se tiver de existir, é decisão de produto e vem
 * com nome próprio, não com um zero que o schema recusa.
 */
const diasDeRetencao = (nome: string, padrao: number) =>
  z.coerce
    .number()
    .int()
    .positive()
    .default(padrao)
    .catch(({ error }) => {
      console.warn(
        `[env] ${nome} inválida (${JSON.stringify(process.env[nome])}) — usando o padrão ${padrao} dias. ` +
          `Só número inteiro maior que zero vale aqui; "0" não desliga a poda. ` +
          `(${error.issues[0]?.message ?? "valor recusado"})`,
      );
      return padrao;
    });

/**
 * Knob de TETO por passada, mesmo contrato do acima: nunca derruba o app.
 *
 * O caso é o de um orçamento de inferência local (`LAYA_DECISAO_POR_TICK`),
 * lido pelo cron de risco. Um valor fora da faixa vira o padrão com aviso —
 * um zero ou um "abc" não pode nem desligar a sugestão em silêncio nem parar
 * o observador de travessia, que é quem grava o estado do radar.
 */
const contagemComTeto = (nome: string, padrao: number, teto: number) =>
  z.coerce
    .number()
    .int()
    .min(1)
    .max(teto)
    .default(padrao)
    .catch(({ error }) => {
      console.warn(
        `[env] ${nome} inválida (${JSON.stringify(process.env[nome])}) — usando o padrão ${padrao}. ` +
          `Vale inteiro de 1 a ${teto}. (${error.issues[0]?.message ?? "valor recusado"})`,
      );
      return padrao;
    });

const schema = z.object({
  // Node
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Supabase — obrigatórias sempre (até pra dev local)
  NEXT_PUBLIC_SUPABASE_URL: requiredAlways("NEXT_PUBLIC_SUPABASE_URL").url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: requiredAlways("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  SUPABASE_SERVICE_ROLE_KEY: requiredAlways("SUPABASE_SERVICE_ROLE_KEY"),

  // Cron / interno
  INTERNAL_SECRET: required("INTERNAL_SECRET"),
  /** Optional dedicated secret for cron endpoints (S-06.07 onwards). */
  INTERNAL_CRON_SECRET: z.string().optional().default(""),

  // RTC/IBS-CBS (fiscal, 0380/#1248): gancho manual com a API da RFB para a
  // alíquota efetiva do Simples. Opcionais e server-only; vazio = indisponível
  // (o cadastro manual pela tela é o caminho). NUNCA NEXT_PUBLIC_.
  RFB_RTC_ALIQUOTAS_URL: z.string().trim().optional().default(""),
  RFB_RTC_ALIQUOTAS_TOKEN: z.string().optional().default(""),

  /**
   * Segredo do HMAC do código de vínculo telefone↔usuário.
   *
   * Vazio = recurso DESLIGADO (não emite e não consome, falha fechado). Quando
   * definido, exige 32+ caracteres de verdade: um valor curto não protege o
   * hash e recusa o boot em vez de degradar calado. NUNCA cai para
   * `INTERNAL_SECRET` — um segredo emprestado faria trocar o interno invalidar
   * os códigos pendentes sem ninguém pedir.
   */
  PHONE_LINK_CODE_SECRET: z
    .string()
    .optional()
    .default("")
    .refine((v) => v.trim() === "" || v.trim().length >= 32, {
      message: "PHONE_LINK_CODE_SECRET precisa de 32+ caracteres quando definida (vazio desliga o vínculo)",
    }),

  /**
   * Transformação de imagem do Storage: `on` liga, qualquer outra coisa (e o
   * padrão) deixa DESLIGADA.
   *
   * Por que o padrão é desligado, e não ligado: o caminho
   * `/storage/v1/render/image/public/…` só existe no Supabase **Cloud**. Na
   * instalação self-host o serviço depende do imgproxy, e o CLI do Supabase
   * entrega o stack com `IMAGE_TRANSFORMATION_ENABLED=false` — medido na VPS:
   * a rota responde `404 … Route GET:/render/image/public/… not found`.
   *
   * Ou seja: com a transformação ligada, as fotos dos produtos davam 404 no
   * `<img>` e a tela mostrava "sem foto" — com a API respondendo 200, que é o
   * pior tipo de falha, a que não aparece em nenhum log de erro.
   *
   * Desligar entrega o arquivo original (35 KB num produto real, medido). Uma
   * miniatura de 40 px paga isso de bom grado; e no Cloud, quem quiser
   * transformar de novo liga com `SUPABASE_IMAGE_TRANSFORM=on`.
   */
  SUPABASE_IMAGE_TRANSFORM: z.enum(["on", "off"]).optional().default("off"),

  /**
   * Retenção do arquivo do corpo cru dos webhooks (`webhook_events_log`).
   *
   * O default de 7 dias não é gosto: numa instalação real esse arquivo era 86%
   * do banco (468 MB de 545 MB) e crescia ~23 MB/dia, contra os 500 MB do plano
   * gratuito do Supabase — onde a maioria dos clones vive. Com 7 dias o regime
   * estável fica em ~160 MB de corpo mais ~11 MB de índice forense; com 14 já
   * não cabe. Quem tem plano pago sobe o número e fica com mais corpo à mão.
   */
  WEBHOOK_LOG_BODY_RETENTION_DAYS: diasDeRetencao("WEBHOOK_LOG_BODY_RETENTION_DAYS", 7),
  /**
   * Quando a LINHA some, e não só o corpo. Horizonte longo de propósito: até
   * aqui a linha custa ~200 B e ainda responde "quantos eventos de que tipo
   * chegaram, quando, e a assinatura conferia?", que é a pergunta de depois do
   * incidente.
   */
  WEBHOOK_LOG_ROW_RETENTION_DAYS: diasDeRetencao("WEBHOOK_LOG_ROW_RETENTION_DAYS", 90),
  /**
   * Retenção do HISTÓRICO de leads captados (`webhook_lead_captures`).
   *
   * Horizonte muito mais longo que o do arquivo forense acima, e a diferença é
   * de natureza: lá a linha é despejo de depuração, aqui ela É o produto — é o
   * que a aba "Leads recebidos" mostra quando alguém pergunta de qual campanha
   * vieram os clientes que fecharam. Uma linha custa ~1 kB, então 300
   * leads/dia por um ano dão ~110 MB; o ano fiscal cabe.
   *
   * Entra como `z.string()` — e não pelo `diasDeRetencao` acima — porque quem
   * a interpreta é `lib/retencao/politica.ts`, o mesmo módulo da poda da fila e
   * do expurgo da auditoria. Ele resolve lixo para o lado seguro E devolve a
   * frase de aviso, que é o que faz o operador saber que o número dele foi
   * elevado ao piso de 30 dias, em vez de descobrir pela ausência de efeito.
   */
  LEAD_CAPTURE_RETENTION_DAYS: z.string().optional().default(""),

  // Encryption keys (pgcrypto)
  CPF_ENCRYPTION_KEY: required("CPF_ENCRYPTION_KEY"),
  // Opcional (template genérico) — só necessária ao ligar NUVEMSHOP_ENABLED.
  NUVEMSHOP_OAUTH_ENCRYPTION_KEY: z.string().optional().default(""),
  WAHA_BYO_ENCRYPTION_KEY: required("WAHA_BYO_ENCRYPTION_KEY"),
  /**
   * AES-256-GCM key (32 bytes em base64) usada pra cifrar API keys em
   * `ai_provider_credentials`. Em produção é obrigatória; em dev a default vazia
   * é tolerada — `lib/crypto/aes_gcm.ts` lança se a key não bate em runtime.
   */
  AI_CRED_AES_KEY: required("AI_CRED_AES_KEY"),
  /**
   * Cifra das credenciais/segredos da ponte MIT da Expedição (P1, C-11).
   * JSON `{ "<kid>": "<32 bytes em base64>" }`, chave FORA do banco; o `kid`
   * ativo sai de `EXPEDICAO_CRED_AES_KID`. Opcional e vazio por padrão para
   * não derrubar instalação que ainda não usa a Expedição: `lib/expedicao-bff/
   * cripto.ts` falha fechado (lança) quando a chave falta.
   */
  EXPEDICAO_CRED_AES_KEYS: z.string().optional().default(""),
  EXPEDICAO_CRED_AES_KID: z.string().optional().default(""),
  /**
   * SSO da Expedição (P1, A-03): chaves privadas assimétricas para a
   * asserção JWT curta Nexus→zona. JSON `{ "<kid>": { "alg": "EdDSA"|"ES256",
   * "private_key_pem": "..." } }`; a chave privada fica só no servidor e fora
   * do banco. `EXPEDICAO_SSO_JWT_KID` é o `kid` ativo (default `v1`). Opcional
   * e vazio por padrão: `lib/expedicao-bff/sso.ts` falha fechado (503) quando
   * falta chave, sem derrubar o boot da instalação que não usa a Expedição.
   */
  EXPEDICAO_SSO_JWT_KEYS: z.string().optional().default(""),
  EXPEDICAO_SSO_JWT_KID: z.string().optional().default(""),
  /**
   * Segredo de serviço (servidor-a-servidor) do endpoint interno de troca SSO
   * `POST /api/internal/expedicao/sso/exchange`. Mínimo 32 caracteres; vazio
   * ou curto = endpoint fechado (503), nunca cai para INTERNAL_SECRET.
   */
  EXPEDICAO_SSO_SERVICE_SECRET: z.string().optional().default(""),
  /**
   * Segredo anterior aceito SÓ na verificação durante a janela de rotação
   * (F-6, ≤24 h): se presente, também precisa ter >=32 caracteres; nunca
   * substitui o atual ausente/curto (que segue 503 fail-closed).
   */
  EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS: z.string().optional().default(""),
  /**
   * Retenção L5 (dias após `expira_em`) para o expurgo de
   * `expedicao_sso_replay` e `expedicao_sso_sessoes` pelo cron data-retention.
   * Vazio = padrão da política (`lib/retencao/politica.ts`).
   */
  EXPEDICAO_SSO_RETENTION_DAYS: z.string().optional().default(""),
  /**
   * Retenção L5 (dias após `expira_em`/`revogado_em`) para o expurgo de
   * `expedicao_bff_tokens_fleetbase` pelo cron data-retention. Vazio = padrão
   * da política (7 dias, piso 1).
   */
  EXPEDICAO_BFF_TOKENS_RETENTION_DAYS: z.string().optional().default(""),
  /**
   * Tempo de vida dos arquivos/provas do BFF (`expedicao_bff_arquivos`) no
   * bucket privado `expedicao-provas`: vira `expira_em` no upload e é expurgado
   * pelo cron data-retention. Vazio = padrão da política (30 dias, piso 1).
   */
  EXPEDICAO_BFF_ARQUIVOS_RETENTION_DAYS: z.string().optional().default(""),
  /**
   * Origem padrão da zona AGPL usada pelo BFF quando a conexão da org não
   * define `origem_url` (P1, R-1/T2-READY-01). HTTPS obrigatório, validada por
   * `lib/expedicao-bff/origem.ts` a cada conexão (sem SSRF/DNS privado).
   */
  EXPEDICAO_ZONA_ORIGEM_PADRAO: z.string().optional().default(""),
  /**
   * Segredo HMAC (>=32 chars) do grant de publicação assinado pelo BFF para o
   * gate fail-closed C-08. Vazio/curto = gate fechado (503), nunca fallback.
   */
  EXPEDICAO_GATE_SIGNING_SECRET: z.string().optional().default(""),
  /**
   * Complemento Nexus do gate de publicação (C-08) e segredo de serviço
   * (>=32) enviado em `x-internal-secret`. Sem URL/segredo o gate fecha (503).
   */
  EXPEDICAO_GATE_COMPLEMENTO_URL: z.string().optional().default(""),
  EXPEDICAO_GATE_COMPLEMENTO_SECRET: z.string().optional().default(""),
  /**
   * P4.2-08 (rastreio/portal): segredo HMAC (>=32 chars) das rotas internas
   * BFF→zona `/int/v1/expedicao/rastreio/publico/{consultar,verificar-pin}`
   * (`X-Expedicao-P4208`); `_PREVIOUS` aceito na rotação. Vazio/curto = 503
   * fail-closed (sem fallback inseguro). Segredos nunca em log/resposta.
   */
  /**
   * P4.2-04 (turnos/horas): segredo HMAC interno (>=32 chars) BFF→zona
   * `/v1/expedicao/turnos/**` (headers `X-Expedicao-P4204` + `X-Expedicao-P4204-Ator`);
   * domínio `expedicao:p4204:hmac:v1:`; `_PREVIOUS` só verificação na zona.
   * Ausente (ambas) = fallback unsigned permitido (flag off → 404 repassado);
   * presente curta/inválida = 503 sem chamar a zona. Segredos nunca em log.
   */
  EXPEDICAO_P4204_BFF_SECRET: z.string().optional().default(""),
  EXPEDICAO_P4204_BFF_SECRET_PREVIOUS: z.string().optional().default(""),
  /**
   * P4.2-04 (C-05/C-13): segredo de rate do BFF (>=32 chars; fallback só com
   * a variável AUSENTE para `EXPEDICAO_P4204_BFF_SECRET`), domínio
   * `expedicao:p4204:rate:v1:`; buckets HMAC de sessão/org; sem segredo -> 503.
   */
  EXPEDICAO_P4204_RATE_SECRET: z.string().optional().default(""),
  EXPEDICAO_P4208_BFF_SECRET: z.string().optional().default(""),
  EXPEDICAO_P4208_BFF_SECRET_PREVIOUS: z.string().optional().default(""),
  /**
   * P4.2-08 (C-04): segredo dedicado (>=32 chars) do `ip_hmac` = HMAC-SHA256
   * do IP normalizado enviado à zona no corpo (nunca IP cru); `_PREVIOUS`
   * para rotação e `IP_KEY_ID` como identificador da chave (1..32 chars).
   */
  EXPEDICAO_P4208_IP_HMAC_SECRET: z.string().optional().default(""),
  EXPEDICAO_P4208_IP_HMAC_SECRET_PREVIOUS: z.string().optional().default(""),
  EXPEDICAO_P4208_IP_KEY_ID: z.string().optional().default(""),
  /**
   * Token anti-CSRF do console (cabeçalho `X-CSRF-Token` exigido nas mutações
   * com cookie de sessão quando configurado). Ausente = valida só same-origin.
   */
  EXPEDICAO_CONSOLE_CSRF_TOKEN: z.string().optional().default(""),
  /**
   * Chave HS256 do SocketCluster da zona (>=32) usada por
   * `GET /api/v1/expedicao/socket/auth` para cunhar o JWT curto do console.
   */
  EXPEDICAO_SOCKET_AUTH_KEY: z.string().optional().default(""),
  /**
   * Origin exato do console (ex.: `https://console...`) e token anti-CSRF
   * esperado em `X-CSRF-Token` nas mutações com cookie `nexus_session`
   * (mesmo contrato de `lib/expedicao-bff/console-sessao.ts`). Vazios =
   * gate same-origin da própria requisição.
   */
  EXPEDICAO_BFF_ORIGEM: z.string().optional().default(""),
  EXPEDICAO_BFF_CSRF_TOKEN: z.string().optional().default(""),
  /**
   * Segredo HMAC (>=32 chars) do CSRF por sessão do console P3.1
   * (`X-CSRF-Token` derivado do cookie `nexus_session`). Vazio/curto =
   * bootstrap/context/mutações do console fecham (503 fail-closed).
   */
  EXPEDICAO_CONSOLE_CSRF_SECRET: z.string().optional().default(""),
  /**
   * Porta do console Ember (`/app/expedicao/console`) atrás de flag+allowlist.
   * `false`/ausente/inválido = 404 uniforme; `true` só libera organização da
   * allowlist `EXPEDICAO_CONSOLE_EMBER_ORGS` (UUIDs separados por vírgula,
   * vazio = ninguém). Lida só no servidor.
   */
  EXPEDICAO_CONSOLE_EMBER_ENABLED: z
    .enum(["true", "false"])
    .optional()
    .default("false")
    .catch("false"),
  EXPEDICAO_CONSOLE_EMBER_ORGS: z.string().optional().default(""),
  /**
   * URL pública da zona (`nexus-expedicao`) para onde o item "Expedição" do
   * menu do Nexus aponta quando o console novo está ativo (flag acima + org na
   * allowlist). Ex.: `https://expedicao.exemplo.com` — NUNCA hardcoded no
   * código (white-label/multi-tenant). Vazio/inválida → item cai no fallback
   * interno `/app/expedicao`. Lida só no servidor.
   */
  EXPEDICAO_CONSOLE_EMBER_URL: z.string().optional().default(""),
  /**
   * Prévia F2 — montagem e despacho em `/app/expedicao/preview/montagem`
   * (e `/[id]`). 1 liga; ausente/0/inválido = 404 (fail-closed). Lida só no
   * servidor; a UI antiga de `/app/expedicao` continua sendo a de produção.
   */
  EXPEDICAO_F2_PREVIEW: z.enum(["0", "1"]).optional().default("0").catch("0"),

  // Postgres direto do Supabase (Settings → Database) — só as rotas de skills
  // instaláveis (import/install) usam `pg` cru (mesmo pool do agent-engine).
  SUPABASE_DB_URL: required("SUPABASE_DB_URL"),
  /**
   * A conexão de DDL do KIT (install.sh/update.sh/backup.sh), não do app —
   * declarada aqui só porque o `docker-compose.prod.yml` entrega o `.env`
   * inteiro ao app e ao worker (`env_file`), e uma chave que chega ao processo
   * merece estar no contrato em vez de ser um desconhecido tolerado.
   *
   * NENHUM código de app pode lê-la: ela é o DONO do banco quando a instalação
   * é num Supabase próprio, e `SUPABASE_DB_URL` é a role menor de propósito
   * (issue #192). Vigiado por `tests/unit/env-ddl-fora-do-app.test.ts`.
   */
  SUPABASE_DB_ADMIN_URL: z.string().optional().default(""),

  // WAHA
  WAHA_API_BASE_URL: required("WAHA_API_BASE_URL"),
  WAHA_API_KEY: required("WAHA_API_KEY"),
  WAHA_WEBHOOK_BASE_URL: required("WAHA_WEBHOOK_BASE_URL"),
  // Segredo com que o WAHA assina os webhooks. O compose já o entrega ao
  // contêiner do WAHA; o app precisa dele para CONFERIR a assinatura — e não o
  // declarava aqui, então nunca teve como verificar nada.
  WAHA_HMAC_SECRET: z.string().optional().default(""),
  // "true" exige assinatura válida em todo webhook do WAHA. Fica desligado por
  // padrão porque o WAHA Core não assina (medido: 2026.7.2 CORE manda os
  // eventos sem header mesmo com WHATSAPP_HOOK_HMAC configurado), e exigir
  // derrubaria a ingestão de mensagens. Ligue se usa WAHA Plus ou um proxy que
  // assine — aí a verificação passa a ser obrigatória.
  WAHA_WEBHOOK_REQUIRE_SIGNATURE: z.string().optional().default("false"),

  // Upstash Redis
  UPSTASH_REDIS_REST_URL: required("UPSTASH_REDIS_REST_URL"),
  UPSTASH_REDIS_REST_TOKEN: required("UPSTASH_REDIS_REST_TOKEN"),

  // AI providers — env-gated. Worker no-ops with skip="ai_gateway_key_missing"
  // when AI_GATEWAY_API_KEY is absent, so production boot must not be fatal.
  AI_GATEWAY_API_KEY: z.string().optional().default(""),
  AI_GATEWAY_BASE_URL: z.string().optional().default(""),
  // OpenRouter: alternativa ao gateway da Vercel, compatível com a API da
  // OpenAI. Opcional — sem ela nada muda; com ela o chat passa a ser roteado
  // por lá. Ver resolveLanguageModel() em lib/ai/gateway.ts.
  OPENROUTER_API_KEY: z.string().optional().default(""),
  OPENROUTER_BASE_URL: z.string().optional().default(""),
  // Atribuição OPCIONAL da OpenRouter (`HTTP-Referer` / `X-Title`): identifica a
  // instalação no painel e no ranking público DELES. A doc da OpenRouter chama
  // os dois de opcionais e a chamada funciona sem — por isso default vazio e
  // nenhum header enviado quando não preenchidos. Quem lê é
  // `cabecalhosDeAtribuicaoOpenRouter()`, em edge/llm/providers.ts.
  OPENROUTER_APP_URL: z.string().optional().default(""),
  OPENROUTER_APP_TITLE: z.string().optional().default(""),
  VERCEL_AI_GATEWAY_URL: z.string().optional().default(""),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  OPENAI_API_KEY: z.string().optional().default(""),
  // Gemini direto (0267, passe de IA do NCM): gratuito no tier free do Google
  // AI Studio, e o modelo default é o flash (rápido e barato). Opcional como
  // as outras chaves — sem ela, o lote usa só regra e o resto vai para
  // revisão; nada quebra, nada finge.
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().optional().default("gemini-2.0-flash"),

  // Motor de decisão do RADAR — `laya-serve`, rodando na mesma VPS (rede
  // interna, nunca exposto). As duas são OPCIONAIS e sem elas o recurso fica
  // desligado: o observador de travessia continua gravando estado, linha na
  // timeline e proposta de reativação, e só NÃO sugere ação — decisão
  // atrasada é melhor que decisão segurando o cron inteiro.
  LAYA_URL: z.string().optional().default(""),
  LAYA_API_KEY: z.string().optional().default(""),

  /**
   * OCR do pedido — o serviço `ocr/` do compose, na rede interna.
   *
   * Vazio = DESLIGADO, e a leitura de foto cai na IA (comportamento anterior).
   * É opcional de propósito: uma instalação que não subiu o serviço continua
   * funcionando, só paga a chamada de modelo. Com ele no ar, a foto é lida
   * sem gastar crédito e a IA vira fallback para manuscrito difícil.
   *
   * A URL não tem validação de `.url()` porque o valor vazio é o desligado e
   * um `http://ocr:8790` só resolve dentro da rede Docker — validar aqui
   * derrubaria o boot por um erro que só aparece em runtime.
   */
  OCR_SERVICE_URL: z.string().optional().default(""),
  /** Teto de uma leitura de OCR. CPU em 2 vCPUs leva segundos; 60 s é folga. */
  OCR_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(60_000).catch(60_000),
  /**
   * Solver de rotas (serviço Python/OR-Tools). Opcional de propósito: sem ele
   * no ar a rota de otimização responde 503, mas o resto da expedição continua
   * funcionando — derrubar o boot por um serviço de uma tela seria trocar um
   * recurso por todos.
   */
  ROTA_SOLVER_URL: z.string().optional().default(""),
  ROTA_SOLVER_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(30_000).catch(30_000),
  /**
   * Geocodificação (Nominatim): endereço → coordenada.
   *
   * O default é a instância pública, suficiente para avaliação e para quem
   * ainda não subiu a sua. Em produção COM volume, aponte para instância
   * própria (docs/runbooks/geodados.md): a política do Nominatim público não
   * permite consulta em massa e não existe SLA. Trocar é só esta variável —
   * o resto do módulo não conhece o provedor.
   */
  GEOCODER_URL: z
    .string()
    .optional()
    .default("https://nominatim.openstreetmap.org/search"),
  /**
   * Intervalo mínimo entre chamadas ao geocodificador, por processo.
   *
   * 1100 ms é o ritmo que respeita a instância pública (serializa o processo).
   * Instância própria não tem esse limite: `0` desliga a espera artificial e
   * uma carga de 20 paradas deixa de gastar 22 s só na fila.
   */
  GEOCODER_MIN_INTERVALO_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(60_000)
    .default(1_100)
    .catch(1_100),
  /** User-Agent identificável — exigência da política de uso do Nominatim. */
  GEOCODER_UA: z.string().optional().default("Nexus-Rotas/1.0"),
  /**
   * Limiar do indicador de GPS do motorista no escritório, em minutos.
   * Acima disto a tela diz "sem sinal há N min" — nunca "online" por default:
   * posição antiga sem disclaimer é afirmação falsa de presença.
   */
  GPS_SEM_SINAL_MINUTOS: z.coerce
    .number()
    .int()
    .min(1)
    .max(1440)
    .default(15)
    .catch(15),
  /**
   * Teto de NEGÓCIOS decididos por passada do cron de risco (15 min).
   *
   * O custo é medido, não estimado: 64 estados com uma pergunta custam ~12,5 s
   * de inferência na VPS (196 ms por linha), e a rota do cron tem orçamento de
   * 60 s para TODAS as organizações. O padrão de 32 deixa ~6 s de inferência —
   * folga para o resto do tick e alcance de 128 decisões por hora, que varre
   * qualquer acervo frio em poucas passadas.
   */
  LAYA_DECISAO_POR_TICK: contagemComTeto("LAYA_DECISAO_POR_TICK", 32, 128),
  /** Prospects novos qualificados pelo laya por PASSADA do cron de prospecção. */
  LAYA_FIT_POR_TICK: contagemComTeto("LAYA_FIT_POR_TICK", 32, 128),
  /**
   * Timeout de UMA chamada ao motor, em milissegundos. Estourou = fail-soft:
   * a passada segue sem sugestão e o próximo tick tenta de novo. Não pode
   * passar do orçamento da rota (60 s) senão o abort vem de fora, sem log.
   */
  LAYA_TIMEOUT_MS: contagemComTeto("LAYA_TIMEOUT_MS", 45_000, 55_000),

  // Prospecção (§2 do plano): chave de INSTALAÇÃO (fallback quando o tenant
  // não tem a própria em prospecting_settings). Opcional — sem ela, buscas
  // com provider google_places falham nomeando a configuração, nunca 500 mudo.
  GOOGLE_MAPS_API_KEY: z.string().optional().default(""),
  GOOGLE_PLACES_ENABLED: z.enum(["true", "false"]).optional().default("true"),
  MAPS_BROWSER_ENABLED: z.enum(["true", "false"]).optional().default("false"),
  // Endereço do sidecar (ex.: http://maps-browser:8080). Vazio = desligado;
  // a rota recusa maps_browser e a tela oferece OSM/Places (degradada).
  MAPS_BROWSER_URL: z.string().optional().default(""),
  // Token opcional do sidecar (Authorization: Bearer), nunca no browser.
  MAPS_BROWSER_TOKEN: z.string().optional().default(""),
  // App motorista (N1): chave browser do Google Maps, restrita por HTTP referrer
  // e pela API Maps JavaScript no console Google. Pública por natureza (entregue
  // só em GET /api/v1/motorista-app/config, nunca no bundle do app AGPL).
  MOTORISTA_APP_GOOGLE_MAPS_BROWSER_KEY: z.string().optional().default(""),
  // Expedição F1 (prévia, atrás de EXPEDICAO_F1_PREVIEW): chave de NAVEGADOR do
  // Google Maps, restrita por HTTP referrer do domínio Nexus + Maps JavaScript
  // API. Pública por natureza, mas entregue por prop do servidor só na prévia;
  // NUNCA reutilizar GOOGLE_MAPS_API_KEY (servidor/Places) aqui.
  EXPEDICAO_F1_GOOGLE_MAPS_BROWSER_KEY: z.string().optional().default(""),
  // Expedição P4.1 (contrato p4.1.1): chave Google Maps Platform do dono para
  // Geocoding/Places/Distância/Mapa chamadas SOMENTE pelo BFF/zona. Server-side
  // por definição — nunca no bundle/DOM/localStorage/log/URL; distinta de
  // GOOGLE_MAPS_API_KEY (Prospecção) e das chaves browser. Vazia = fallback
  // OSM/OpenFreeMap (degradado), nunca tela branca.
  EXPEDICAO_GOOGLE_MAPS_SERVER_KEY: z.string().optional().default(""),
  // Prévia F1 Live Ops (/app/expedicao/preview): 1 liga, 0/ausente = 404
  // (fail-closed). Validada no schema (DoD 9) e lida só no servidor.
  EXPEDICAO_F1_PREVIEW: z.enum(["0", "1"]).optional().default("0").catch("0"),
  // Fonte de leitura da prévia F1: "api" (padrão — endpoints reais do #1371,
  // somente GET/RLS por sessão) ou "fixtures" (dados sintéticos para medição
  // visual/estados; o E2E usa fixtures por padrão e ?fonte=api exercita a API).
  // `.catch("api")`: valor vazio/typo (ex.: "api-real") cai no padrão real,
  // nunca derruba o boot (mesmo padrão da O-4 em EXPEDICAO_F1_PREVIEW).
  EXPEDICAO_F1_FONTE: z.enum(["api", "fixtures"]).optional().default("api").catch("api"),
  // URL de tiles/fallback declarada para o mapa do app motorista (opcional).
  MOTORISTA_APP_TILES_URL: z.string().optional().default(""),
  // Identidade de fonte/versão do app AGPL exposta em config (link nunca vazio).
  MOTORISTA_APP_SOURCE_URL: z
    .string()
    .optional()
    .default("https://github.com/spiesdan/nexus-motorista"),
  MOTORISTA_APP_VERSION: z.string().optional().default(""),
  MOTORISTA_APP_COMMIT: z.string().optional().default(""),
  // Origem separada opcional (ex.: https://motorista.exemplo.com). Vazio = o app
  // é servido same-origin em /motorista/ (decisão N0-1). Quando preenchido,
  // aceita somente igualdade exata (sem curinga) em CORS, sem credenciais.
  MOTORISTA_APP_ORIGIN: z
    .string()
    .optional()
    .default("")
    .refine((v) => v.trim() === "" || /^https:\/\/[^\s/*]+$/i.test(v.trim()), {
      message: "MOTORISTA_APP_ORIGIN deve ser vazia ou uma origem https exata (sem wildcard/caminho).",
    }),
  // Overpass: espelho público padrão; trocar sem código (uso justo do espelho).
  OSM_OVERPASS_URL: z.string().optional().default(""),
  // Expansão de categoria (§5 da spec 19): "true" faz o motor varrer termos
  // relacionados da família escolhida (cada termo extra = 1 chamada paga por
  // célula). Default "false" = 1:1 — custo (§6) pesa mais que expansão até o
  // budget guard da FASE 13. Leitura direta em lib/prospeccao/expansao.ts.
  PROSPECCAO_EXPANSAO: z.enum(["true", "false"]).optional().default("false"),
  // Dias de validade da cache de descoberta (§7 da spec 19) quando a
  // organização ainda não tem linha em prospecting_settings — por org o TTL
  // mora em Configurações → Prospecção ("Cache (dias, 0 desliga)"), que SEMPRE
  // vence. "0" desliga a cache; 7/15/30 são os exemplos do plano. Leitura em
  // app/api/v1/prospecting/searches/route.ts.
  DISCOVERY_CACHE_TTL: z.string().optional().default("30"),

  // Fusão (Fase 4): DONO ÚNICO dos eventos ai_agent.dispatch_requested.
  // 'engine' (default) = o worker agent-engine é o único consumidor (o cron
  // agent-dispatcher vira no-op mecânico); 'native' = o dispatcher EPIC-13
  // consome (deploy sem worker). NUNCA os dois — dois consumidores = turno
  // duplicado ou perdido (bug real da fusão).
  AGENT_DISPATCH_CONSUMER: z.enum(["engine", "native"]).optional().default("engine"),

  /**
   * Kill switch do teto de gasto de IA — a alavanca que o operador da VPS puxa
   * às 2h da manhã quando a IA parou e ele não sabe SQL.
   *
   * `on` (default) NÃO LIGA NADA: significa "respeite o que cada organização
   * escolheu na tela". A chave só sabe AFROUXAR — `avisar` rebaixa qualquer
   * bloqueio a aviso, e `off|false|0|no|nao|não|disabled` cala a proteção
   * inteira. É essa monotonicidade que a torna um kill switch de verdade.
   *
   * ⚠️ `z.string()` E JAMAIS `z.enum`, e o motivo é o modo de falha deste
   * arquivo: `safeParse` abaixo LANÇA quando o schema recusa, e no Next isso
   * acontece na primeira requisição — com healthcheck TCP puro, o contêiner
   * fica `healthy` com 100% das requisições em 500. Um `z.enum` transformaria a
   * alavanca de EMERGÊNCIA no derrubador do app inteiro no dia em que o
   * operador escrevesse `false`. A normalização (que aceita as grafias falsas
   * comuns como desligado, e resolve lixo para o lado seguro) mora em
   * `normalizarChaveDeOrcamento`, em lib/agent-engine/edge/llm/orcamento.ts.
   * Mesmo raciocínio de APP_ACCENT_HEX, algumas linhas abaixo.
   */
  AI_BUDGET_ENFORCEMENT: z.string().optional().default("on"),

  // `EVENT_LOG_WORKER_ENABLED` viveu aqui até 2026-08-25 e NUNCA teve leitor: o
  // campo era declarado, documentado no `.env.example` com `false` e lido por
  // ninguém (medido: zero ocorrências fora da própria declaração). Saiu junto
  // com a chegada do laço de verdade (`lib/event-log/drain-loop.ts`), e o ritmo
  // dele agora mora nos `EVENT_LOG_DRAIN_*` de `lib/agent-engine/env.ts` — o
  // schema do processo que roda o laço, e não o do app.
  //
  // Não virou o liga/desliga do laço novo de propósito: o default publicado era
  // `false`, então respeitá-lo faria o conserto não chegar a NENHUMA instalação
  // já existente — que é o item 15 do Definition of Done ("a mudança chega a
  // quem já instalou"). O worker existe para rodar laços; este liga sempre.

  // O endpoint :test devolve um trace fake quando esta flag = 'true'.
  // Default 'false' desde que a S-13.08 landou: `callInternalRuntime` executa
  // o `runAgent` real, então quem instala do zero testa o agente de verdade.
  // Ligue 'true' só para exercitar o render da UI sem gastar token.
  INTERNAL_AGENT_RUN_STUB: z
    .enum(["true", "false"])
    .optional()
    .default("false")
    .transform((v) => v === "true"),

  // Sentry
  SENTRY_DSN: z.string().optional().default(""),

  /**
   * Resend — o transporte de TODO e-mail transacional (convite, LGPD, alarme).
   *
   * Estavam lidas de `process.env` CRU dentro de `lib/email/resend.ts`, fora do
   * Zod e fora do `.env.example` (medido: `grep -n RESEND lib/env.ts` → nada;
   * `grep -c -i resend .env.example` → 0). Duas consequências que só apareciam
   * na VPS: o `env-example-sync` nunca cobrou a documentação da chave, e o
   * `install.sh` não a gravava — como o `.env` é escrito com truncamento
   * (`} > .env`), a chave posta à mão era DESCARTADA na instalação seguinte,
   * num script que o README vende como idempotente.
   *
   * `RESEND_FROM_EMAIL` vazio NÃO cai num domínio nosso: ver `fromAddress()`.
   */
  RESEND_API_KEY: z.string().optional().default(""),
  RESEND_FROM_EMAIL: z.string().optional().default(""),

  /**
   * E-mail de suporte que a instalação mostra ao CLIENTE FINAL (tela de conta
   * suspensa, tela de cobrança).
   *
   * Vazio = a tela não mostra endereço nenhum. É deliberado: cair no nosso
   * endereço numa tela de suspensão manda o cliente do revendedor escrever
   * para quem não suspendeu a conta dele e não tem como resolvê-la.
   */
  SUPPORT_EMAIL: z.string().optional().default(""),

  // EPIC-11 Impersonate cookie HMAC secret. Optional at boot (route returns
  // 503 at runtime if missing/short); required in prod for the feature to
  // function. Min 32 chars when present is enforced at use site.
  IMPERSONATE_COOKIE_SECRET: z.string().optional().default(""),

  /**
   * Retenção do histórico que o cron `data-retention` poda (issue #261).
   *
   * As DUAS entram como `z.string()` e nunca como `z.coerce.number()`, pelo
   * mesmo motivo de `AI_BUDGET_ENFORCEMENT` algumas linhas acima: o `safeParse`
   * deste arquivo LANÇA quando o schema recusa, e no Next isso derruba toda
   * requisição com 500 num contêiner que segue `healthy` (o healthcheck é probe
   * TCP). Quem digita `noventa` às 2h da manhã tentando liberar espaço não pode
   * derrubar o produto. A interpretação — com padrão, piso e AVISO quando o
   * valor não vale como escrito — mora em `lib/retencao/politica.ts`.
   *
   * Ausentes = o comportamento default (90 dias de fila, 5 anos de auditoria).
   * Nenhuma instalação precisa editar `.env` para a poda funcionar.
   */
  JOB_QUEUE_RETENTION_DAYS: z.string().optional().default(""),
  AUDIT_LOG_RETENTION_DAYS: z.string().optional().default(""),
  /**
   * Retenção da telemetria de IA (knowledge_searches/flywheel_*) e da linha
   * resumida de agent_step_approvals. z.string() pelo mesmo motivo das demais:
   * `interpretarRetencao` em lib/retencao/politica.ts resolve lixo para o lado
   * seguro com aviso, sem derrubar o boot.
   */
  AI_TELEMETRY_RETENTION_DAYS: z.string().optional().default(""),
  AGENT_APPROVALS_RETENTION_DAYS: z.string().optional().default(""),

  /**
   * Kill switch da INSTALAÇÃO para o Nexus Sentinel (0313). `false` desliga
   * todas as varreduras — cron e execução manual respondem desligado em vez de
   * rodar em silêncio. A decisão por organização vive em `sentinel_settings`.
   *
   * `z.enum` com default e `catch`: valor inválido degrada para o default em
   * vez de derrubar o boot, porque a alavanca de emergência não pode ser ela
   * mesma a causa do 500.
   */
  SENTINEL_ENABLED: z.enum(["true", "false"]).optional().default("true").catch("true"),

  /**
   * Pausa oficial do Mercos (decisão do dono, 15/12/2026): ausente = pausado;
   * só `false`/`0`/`no`/`off` reativa. Lida pelo worker e pelas rotas/cron;
   * não derruba o boot com valor estranho (mantém a pausa).
   */
  MERCOS_PAUSADO: z.string().optional().default("true"),

  /**
   * Kill switch global do roteamento automático (Plano 04 / B-6).
   *
   * Default `"false"` = NÃO acionado (o default do produto já é `mode: manual`;
   * round_robin é opt-in de manager+). `true`/`1`/`on` acionam e o worker não
   * reivindica/atribui/consome eventos. Como `MERCOS_PAUSADO`, é string: valor
   * inválido é interpretado em `lib/routing/kill-switch.ts`, que avisa e mantém
   * o default sem derrubar o boot.
   */
  ROUTING_AUTO_KILL_SWITCH: z.string().optional().default("false"),

  // LGPD export (S-08.04)
  LGPD_SIGNING_KEY: z.string().optional().default(""),
  /**
   * Pepper do código curto do orçamento (3.2.8). 32+ bytes quando definido.
   * Ausente ou curto, o pepper é DERIVADO do INTERNAL_SECRET em
   * `lib/comercial/pepper.ts` (instalação existente não sobe quebrada por uma
   * variável que a release anterior não sabia gerar). O valor explícito sempre
   * vence e nunca é sobrescrito.
   */
  ORCAMENTO_CODE_PEPPER: z.string().optional().default(""),
  /**
   * Pepper do log de consultas de IA (P-3). 32+ bytes quando definido.
   * Ausente/vazio, deriva via HKDF-SHA256 do INTERNAL_SECRET em
   * `lib/ai/log-de-consulta.ts` (salt/info próprios). Curto é inválido e o
   * registro da consulta é omitido (fail-closed): nunca cai para texto cru.
   */
  AI_QUERY_LOG_PEPPER: z.string().optional().default(""),
  LGPD_EXPORT_EXPIRES_HOURS: z.string().optional().default("72"),
  LGPD_DPO_EMAIL: z.string().optional().default(""),
  // Controlador da instalação (apps público/pré-login). Em produção o login do
  // app motorista exige nome + DPO (ou agente de pequeno porte declarado com
  // canal de contato) e política/termos identificáveis.
  LGPD_CONTROLLER_NAME: z.string().optional().default(""),
  LGPD_CONTROLLER_CNPJ: z.string().optional().default(""),
  LGPD_DPO_NAME: z.string().optional().default(""),
  LGPD_CONTROLLER_CONTACT_CHANNEL: z.string().optional().default(""),
  LGPD_SMALL_AGENT_DECLARED: z.enum(["true", "false"]).optional().default("false"),
  LGPD_PRIVACY_URL: z.string().optional().default(""),
  LGPD_TERMS_URL: z.string().optional().default(""),
  LGPD_SUPPORT_URL: z.string().optional().default(""),

  // Google Agenda — opcional, e é a DECISÃO 3.1 em forma de schema. Sem as
  // duas, o módulo de agenda funciona INTEIRO: some o botão "Conectar Google" e
  // a tela explica em uma linha o que falta e onde obter. É o estado real de um
  // primeiro deploy, e é onde moram os piores bugs de primeira impressão.
  //
  // NÃO há flag de "enabled" de propósito. Estar configurado É ter as duas
  // chaves; uma flag seria um terceiro estado para o operador errar — e
  // `z.enum` sobre valor que ele digita transforma a alavanca em derrubador do
  // app inteiro no dia em que alguém escrever `TRUE`.
  GOOGLE_CALENDAR_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CALENDAR_CLIENT_SECRET: z.string().optional().default(""),

  // Nuvemshop — opcional (template genérico). Só exigidas quando
  // NUVEMSHOP_ENABLED=true; o runtime já degrada via getConfig()==null.
  NUVEMSHOP_APP_ID: z.string().optional().default(""),
  NUVEMSHOP_CLIENT_ID: z.string().optional().default(""),
  NUVEMSHOP_CLIENT_SECRET: z.string().optional().default(""),
  NUVEMSHOP_ENABLED: z
    .enum(["true", "false"])
    .optional()
    .default("false")
    .transform((v) => v === "true"),

  // App URLs
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  NEXT_PUBLIC_ADMIN_URL: z.string().url().default("http://localhost:3000"),

  // Marca da instalação (white-label) — ver lib/branding.ts.
  // Sem prefixo NEXT_PUBLIC_ de propósito: essas seriam queimadas no bundle
  // durante o build da imagem, e o self-hoster roda uma imagem pré-buildada.
  // O <PublicEnvScript/> injeta os valores em runtime.
  APP_NAME: z.string().optional().default(""),
  APP_LOGO_URL: z.string().optional().default(""),
  /**
   * Cor da marca — um hex (`#506d48`), do qual `lib/branding/` deriva a rampa
   * inteira. Vazio = o produto se pinta com a cor dele.
   *
   * `optional().default("")` e NUNCA `required()`, e o motivo é o modo de falha,
   * não a preguiça: `lib/env.ts` lança no import do módulo, que no Next
   * acontece na PRIMEIRA REQUISIÇÃO, não no boot. E o healthcheck do contêiner é
   * um probe TCP puro (`docker-compose.prod.yml:44`, deliberadamente — /health
   * derrubaria o app quando o WAHA cai). Somando os dois: o Docker mostraria
   * `healthy` com 100% das requisições em 500. Uma var de COR não pode ter esse
   * poder; a validação do valor é do resolvedor, que degrada e diz o motivo.
   */
  APP_ACCENT_HEX: z.string().optional().default(""),

  /**
   * Par VAPID do Web Push. Opcionais: sem elas a bandeja só funciona com a aba
   * viva (Notification API + SW local). Gerar: `npx web-push generate-vapid-keys`.
   */
  VAPID_PUBLIC_KEY: z.string().optional().default(""),
  VAPID_PRIVATE_KEY: z.string().optional().default(""),
});

let parsed = schema.safeParse(process.env);

// Na fase de build da imagem Docker, semeia placeholders pras vars que faltam
// (URL válida, passa .url()/.min(1)) e revalida — permite `next build` sem os
// segredos de runtime. NUNCA acontece em runtime: lá process.env está completo
// e este bloco não roda, então o boot real continua cobrando tudo.
if (!parsed.success && isBuildPhase) {
  const seeded: Record<string, string | undefined> = { ...process.env };
  for (const key of Object.keys(parsed.error.flatten().fieldErrors)) {
    if (!seeded[key]) seeded[key] = "https://build-placeholder.invalid";
  }
  parsed = schema.safeParse(seeded);
}

if (!parsed.success) {
  // Log estruturado pra debug. Sentry capturaria via uncaught.
  console.error("[env] Falha de validação de variáveis de ambiente:");
  console.error(parsed.error.flatten().fieldErrors);
  throw new Error(
    "Variáveis de ambiente inválidas. Veja o erro acima e ajuste .env.local / Vercel.",
  );
}

export const env = parsed.data;

// O pepper do link curto NÃO derruba o boot: sem valor explícito ele é derivado
// do INTERNAL_SECRET em `lib/comercial/pepper.ts`; se o segredo for curto, a
// derivação falha fechada (link público 503 + health invalid) em vez de tirar a
// instalação inteira do ar. `INTERNAL_SECRET` vazio continua `required()`.

// Soft warning for env-gated AI keys (worker degrades gracefully but operators
// should know when the bot is silent for config reasons).
// `OPENROUTER_API_KEY` entra na condição porque `isAiGatewayConfigured()`
// (lib/ai/gateway.ts) e `resolveLanguageModel` a tratam como configuração
// VÁLIDA. Sem ela aqui, a instalação que escolhe OpenRouter — a primeira opção
// que o `install.sh` oferece — gritava no primeiro boot que a IA ia ficar muda,
// e ela não ia. O operador ia atrás de um problema que não existe, ou pior:
// cadastrava uma chave da Anthropic que não precisava, só para calar o aviso.
// O texto era verdadeiro enquanto a Anthropic era a única chave que o
// instalador pedia; o menu novo o tornou falso.
if (!env.AI_GATEWAY_API_KEY && !env.ANTHROPIC_API_KEY && !env.OPENROUTER_API_KEY) {
  console.warn(
    "[env] Nenhuma chave de IA configurada (AI_GATEWAY_API_KEY, ANTHROPIC_API_KEY ou OPENROUTER_API_KEY) — " +
      "o agente vai pular toda resposta com reason='ai_gateway_key_missing'.",
  );
}
// Este aviso ANUNCIAVA UM DESFECHO que o boot não tem como saber, e a correção
// aqui é a mesma que o bloco de cima já pagou uma vez. Ele dizia "RAG embedding
// unavailable" e "voice-note transcription is off" — as duas afirmações são
// falsas numa instalação onde a organização cadastrou a chave PELA TELA:
// o preparo de material resolve a chave por uma escada (ponto de IA →
// credencial da organização → gateway → este env — `lib/ai/embeddings/chave.ts`),
// e a transcrição já caía na credencial da org antes disso
// (`workers/media-derive-worker.ts`).
//
// Quem lê um aviso de boot não consegue conferir o desfecho; ele acredita. E
// acreditar em "está desligado" quando está ligado faz a pessoa ir cadastrar
// uma chave que ela já tem — ou, pior, desistir do recurso. Então o aviso passou
// a dizer só o que ESTE processo sabe: o que a variável é, e o que fazer se não
// houver chave em lugar nenhum.
if (!env.OPENAI_API_KEY) {
  console.warn(
    "[env] OPENAI_API_KEY ausente — ela é o ÚLTIMO degrau da escada de chave da OpenAI " +
      "(preparo de material do acervo e transcrição de áudio). Se alguma organização já " +
      "cadastrou a chave em IA › Credenciais, os dois seguem funcionando por ela; se não " +
      "cadastrou nenhuma, ambos ficam parados até que alguém cadastre — pela tela ou aqui.",
  );
}
if (!env.IMPERSONATE_COOKIE_SECRET || env.IMPERSONATE_COOKIE_SECRET.length < 32) {
  console.warn(
    "[env] IMPERSONATE_COOKIE_SECRET not set or shorter than 32 chars — impersonate flow will return 503 at runtime.",
  );
}

export type Env = typeof env;
