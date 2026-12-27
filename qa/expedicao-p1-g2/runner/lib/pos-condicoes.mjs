// P7 (lado Nexus/BFF) — fonte de pós-condições de banco/auditoria para os casos
// ADV-AUTH-03/07/P01 e ADV-API-21 (A-03b). Espelha a precedência de `contagens.mjs`:
//   G2_POS_CONDICOES_URL > G2_POS_CONDICOES_CMD > G2_POS_CONDICOES_ARQUIVO
// O documento (schema `g2-pos-condicoes-v1`) traz SOMENTE booleanos, contagens e
// nomes de ação; nunca token/segredo. Sem fonte configurada o caso fica NAO_MEDIDO
// com motivo `depende:*` (nunca PASS por omissão).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { FalhaCasoError, SemAmbienteError } from "./erros.mjs";

export const SCHEMA_POS_CONDICOES = "g2-pos-condicoes-v1";

function validarFormato(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return "depende:pos_condicoes_formato_invalido";
  if (doc.schema !== SCHEMA_POS_CONDICOES) return "depende:pos_condicoes_schema_invalido";
  if (!doc.sessoes || typeof doc.sessoes !== "object" || Array.isArray(doc.sessoes)) {
    return "depende:pos_condicoes_sem_sessoes";
  }
  if (!doc.auditoria_acoes || typeof doc.auditoria_acoes !== "object" || Array.isArray(doc.auditoria_acoes)) {
    return "depende:pos_condicoes_sem_auditoria_acoes";
  }
  return null;
}

/**
 * Lê o snapshot de pós-condições. `sessaoTokenHash` (opcional, 64 hex) é o
 * SHA-256 do token `exs_` emitido dinamicamente pelo exchange — nunca o token.
 * No CMD vai pelo ambiente `G2_SESSAO_TOKEN_HASH`; na URL vai pelo cabeçalho
 * `X-G2-Session-Token-Hash` (nunca em query string/log de acesso); no arquivo
 * não é injetado (o verificador local não tem sessão dinâmica). Nenhum valor de
 * segredo passa por aqui.
 */
export async function lerPosCondicoes(env, opts = {}) {
  const tokenHash =
    typeof opts.sessaoTokenHash === "string" && /^[0-9a-f]{64}$/.test(opts.sessaoTokenHash)
      ? opts.sessaoTokenHash
      : null;
  let doc = null;
  let origem = null;
  if (env.G2_POS_CONDICOES_URL) {
    origem = "G2_POS_CONDICOES_URL";
    try {
      const u = new URL(env.G2_POS_CONDICOES_URL);
      const headers = tokenHash ? { "X-G2-Session-Token-Hash": tokenHash } : {};
      const resp = await fetch(u, { headers, redirect: "manual", signal: AbortSignal.timeout(15000) });
      if (!resp.ok) return { disponivel: false, motivo: `depende:pos_condicoes_http_${resp.status}` };
      doc = await resp.json();
    } catch {
      return { disponivel: false, motivo: "depende:pos_condicoes_falha_ao_ler_url" };
    }
  } else if (env.G2_POS_CONDICOES_CMD) {
    origem = "G2_POS_CONDICOES_CMD";
    try {
      const envCmd = tokenHash ? { ...env, G2_SESSAO_TOKEN_HASH: tokenHash } : env;
      const saida = execFileSync("/bin/sh", ["-c", env.G2_POS_CONDICOES_CMD], {
        timeout: 15000,
        maxBuffer: 8 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
        env: envCmd,
      });
      doc = JSON.parse(saida.toString("utf8"));
    } catch {
      return { disponivel: false, motivo: "depende:pos_condicoes_falha_no_comando" };
    }
  } else if (env.G2_POS_CONDICOES_ARQUIVO) {
    origem = "G2_POS_CONDICOES_ARQUIVO";
    try {
      doc = JSON.parse(readFileSync(env.G2_POS_CONDICOES_ARQUIVO, "utf8"));
    } catch {
      return { disponivel: false, motivo: "depende:pos_condicoes_falha_ao_ler_arquivo" };
    }
  } else {
    return { disponivel: false, motivo: "depende:sem_fonte_de_pos_condicoes" };
  }
  const erro = validarFormato(doc);
  if (erro) return { disponivel: false, motivo: erro };
  return { disponivel: true, origem, doc };
}

function sessaoDe(doc, ref, tokenRef) {
  return doc.sessoes[tokenRef] ?? doc.sessoes[ref] ?? null;
}

function exigirSessao(doc, ref, tokenRef, esperado = {}) {
  const s = sessaoDe(doc, ref, tokenRef);
  if (!s || s.presente === false) throw new FalhaCasoError(`pos_condicoes_sessao_ausente:${ref}`);
  if (s.existe !== true) throw new FalhaCasoError(`pos_condicoes_sessao_nao_encontrada:${ref}`);
  if (s.organization_ok === false) throw new FalhaCasoError(`pos_condicoes_organization_divergente:${ref}`);
  if (s.organization_ok !== true) throw new FalhaCasoError(`pos_condicoes_organization_nao_provado:${ref}`);
  if (s.company_uuid_ok === false) throw new FalhaCasoError(`pos_condicoes_company_divergente:${ref}`);
  if (s.company_uuid_ok !== true) throw new FalhaCasoError(`pos_condicoes_company_nao_provado:${ref}`);
  if (s.user_id_ok === false) throw new FalhaCasoError(`pos_condicoes_user_id_divergente:${ref}`);
  if (s.user_id_ok !== true && s.user_id_fixture_nao_uuid === true) {
    // Fixture v1.5 legada usava id `u…` não-UUID: sem G2_MAPA_USUARIOS não há
    // como ligar o user_id da sessão ao usuário sintético sem mascarar. As
    // fixtures v1.6 já trazem UUID hexadecimal (`e0000000-…`).
    throw new SemAmbienteError("depende:mapa_usuarios_g2_ausente_para_pos_condicoes");
  }
  if (s.user_id_ok !== true) throw new FalhaCasoError(`pos_condicoes_user_id_ausente:${ref}`);
  if (esperado.revogada === true && s.revogada !== true) {
    throw new FalhaCasoError(`pos_condicoes_sessao_nao_revogada:${ref}`);
  }
  if (esperado.revogada === false && s.revogada === true) {
    throw new FalhaCasoError(`pos_condicoes_sessao_revogada_indevidamente:${ref}`);
  }
  if (esperado.motivo === true && s.motivo_revogacao_presente !== true) {
    throw new FalhaCasoError(`pos_condicoes_motivo_revogacao_ausente:${ref}`);
  }
  if (esperado.expirada === true && s.expirada !== true) {
    throw new FalhaCasoError(`pos_condicoes_sessao_nao_expirada:${ref}`);
  }
  return s;
}

function exigirAuditoriaSessao(sessao, ref, acao, minimo = 1) {
  const contagem = Number(sessao?.auditoria_sessao?.[acao] ?? NaN);
  if (!Number.isFinite(contagem)) {
    throw new FalhaCasoError(`pos_condicoes_auditoria_sessao_sem_contagem:${acao}:${ref}`);
  }
  if (contagem < minimo) {
    throw new FalhaCasoError(`pos_condicoes_auditoria_sessao_ausente:${acao}:${ref}`, [
      `esperado>=${minimo}`,
      `obtido=${contagem}`,
    ]);
  }
  return contagem;
}

function exigirAuditoriaAcao(doc, acao, minimo = 1) {
  const contagem = Number(doc.auditoria_acoes?.[acao] ?? 0);
  if (!Number.isFinite(contagem) || contagem < minimo) {
    throw new FalhaCasoError(`pos_condicoes_auditoria_ausente:${acao}`, [
      `esperado>=${minimo}`,
      `obtido=${Number.isFinite(contagem) ? contagem : 0}`,
    ]);
  }
  return contagem;
}

function exigirAuditoriaSemSegredo(doc) {
  if (doc.auditoria_sem_segredo === false) {
    throw new FalhaCasoError("pos_condicoes_auditoria_vazou_segredo");
  }
  if (doc.auditoria_sem_segredo !== true) {
    throw new FalhaCasoError("pos_condicoes_auditoria_sem_prova");
  }
}

function exigirTokenFleetbase(sessao, ref, { minimo = 1 } = {}) {
  const t = sessao?.tokens_fleetbase;
  if (!t || typeof t !== "object") {
    throw new FalhaCasoError(`pos_condicoes_token_fleetbase_sem_dado:${ref}`);
  }
  if (Number(t.total ?? 0) < minimo) {
    throw new FalhaCasoError(`pos_condicoes_token_fleetbase_ausente:${ref}`);
  }
  if (Number(t.cifrados ?? 0) !== Number(t.total ?? 0)) {
    throw new FalhaCasoError(`pos_condicoes_token_fleetbase_em_claro:${ref}`);
  }
  if (t.ttl_ok !== true) throw new FalhaCasoError(`pos_condicoes_token_fleetbase_ttl_invalido:${ref}`);
  if (t.kid_presente === false) throw new FalhaCasoError(`pos_condicoes_token_fleetbase_sem_kid:${ref}`);
  if (t.kid_presente !== true) throw new FalhaCasoError(`pos_condicoes_token_fleetbase_kid_nao_provado:${ref}`);
  if (t.vigente === false) throw new FalhaCasoError(`pos_condicoes_token_fleetbase_nao_vigente:${ref}`);
  if (t.vigente !== true) throw new FalhaCasoError(`pos_condicoes_token_fleetbase_vigencia_nao_provada:${ref}`);
  return t;
}

/** ADV-AUTH-03: logout grava revogado_em/motivo + auditoria; divergência revoga; expirada expirada. */
export function conferirPosCondicoesAuth03(doc) {
  const sLogout = exigirSessao(doc, "sessao_bff_A_logout", "G2_EXPEDICAO_BFF_SESSION_A_LOGOUT", {
    revogada: true,
    motivo: true,
  });
  exigirAuditoriaSessao(sLogout, "sessao_bff_A_logout", "expedicao.bff_logout", 1);
  exigirSessao(doc, "sessao_bff_A_rebaixada", "G2_EXPEDICAO_BFF_SESSION_A_REBAIXADA", {
    revogada: true,
    motivo: true,
  });
  exigirSessao(doc, "sessao_bff_A_removida", "G2_EXPEDICAO_BFF_SESSION_A_REMOVIDA", {
    revogada: true,
    motivo: true,
  });
  exigirSessao(doc, "sessao_bff_A_expirada", "G2_EXPEDICAO_BFF_SESSION_A_EXPIRADA", {
    expirada: true,
  });
  exigirAuditoriaSemSegredo(doc);
  return {
    sessao_logout_revogada: true,
    auditoria_logout: Number(sLogout.auditoria_sessao?.["expedicao.bff_logout"] ?? 0),
  };
}

function exigirMembroRebaixado(doc, usuarioAlvo) {
  if (typeof usuarioAlvo !== "string" || usuarioAlvo.length === 0) {
    throw new FalhaCasoError("pos_condicoes_membro_alvo_ausente");
  }
  if (!doc.membros || typeof doc.membros !== "object" || Array.isArray(doc.membros)) {
    // Fonte sem a leitura de user_organizations (verificador antigo): o caso
    // fica NAO_MEDIDO, nunca PASS por omissão nem FAIL sem prova.
    throw new SemAmbienteError("depende:pos_condicoes_sem_membros");
  }
  const m = doc.membros[usuarioAlvo];
  if (!m || m.existe !== true) throw new FalhaCasoError(`pos_condicoes_membro_nao_encontrado:${usuarioAlvo}`);
  if (m.organization_ok !== true) {
    throw new FalhaCasoError(`pos_condicoes_membro_organization_nao_provada:${usuarioAlvo}`);
  }
  if (m.revogado === true) throw new FalhaCasoError(`pos_condicoes_membro_revogado:${usuarioAlvo}`);
  if (m.papel !== "viewer") {
    throw new FalhaCasoError(`pos_condicoes_membro_papel_divergente:${usuarioAlvo}:${String(m.papel ?? "ausente")}`);
  }
  return m;
}

/** ADV-AUTH-07: rebaixamento invalida a sessão antiga, grava auditoria e muda a membership para viewer. */
export function conferirPosCondicoesAuth07(doc, { usuarioAlvo = null } = {}) {
  exigirSessao(doc, "sessao_bff_A_agent", "G2_EXPEDICAO_BFF_SESSION_A_AGENT", {
    revogada: true,
    motivo: true,
  });
  const auditoria = exigirAuditoriaAcao(doc, "expedicao.bff_membro_papel_alterado", 1);
  // A prova de auditoria sem segredo vem antes da membership para não mascarar
  // `auditoria_sem_prova` (F-2) quando o alvo ainda não foi informado.
  exigirAuditoriaSemSegredo(doc);
  const membro = exigirMembroRebaixado(doc, usuarioAlvo);
  return { sessao_agent_revogada: true, auditoria_membros: auditoria, membro_papel: membro.papel };
}

function exigirLogSentrySemSegredo(doc) {
  const l = doc.logs_sentry;
  if (!l || typeof l !== "object" || Array.isArray(l)) {
    // Fonte sem a varredura de log/Sentry: NAO_MEDIDO, nunca PASS por omissão.
    throw new SemAmbienteError("depende:varredura_log_sentry_ausente");
  }
  if (l.escaneado !== true) throw new SemAmbienteError("depende:varredura_log_sentry_nao_escaneada");
  if (Number.isFinite(Number(l.vazamentos)) && Number(l.vazamentos) > 0) {
    throw new FalhaCasoError("pos_condicoes_log_sentry_vazou_segredo", [`vazamentos=${Number(l.vazamentos)}`]);
  }
  if (l.sem_segredo !== true) throw new FalhaCasoError("pos_condicoes_log_sentry_sem_prova");
  return l;
}

/** ADV-API-21 (A-03b): token curto Fleetbase cifrado, TTL 15–30 min, vigente na sessão válida; divergentes revogadas; log/Sentry sem token. */
export function conferirPosCondicoesApi21(doc) {
  const sManager = exigirSessao(doc, "sessao_bff_A_manager", "G2_EXPEDICAO_BFF_SESSION_A_MANAGER", {
    revogada: false,
  });
  const token = exigirTokenFleetbase(sManager, "sessao_bff_A_manager", { minimo: 1 });
  exigirSessao(doc, "sessao_bff_A_rebaixada", "G2_EXPEDICAO_BFF_SESSION_A_REBAIXADA", {
    revogada: true,
    motivo: true,
  });
  exigirSessao(doc, "sessao_bff_A_removida", "G2_EXPEDICAO_BFF_SESSION_A_REMOVIDA", {
    revogada: true,
    motivo: true,
  });
  exigirSessao(doc, "sessao_bff_A_expirada", "G2_EXPEDICAO_BFF_SESSION_A_EXPIRADA", {
    expirada: true,
  });
  exigirAuditoriaSemSegredo(doc);
  const logs = exigirLogSentrySemSegredo(doc);
  return {
    token_total: Number(token.total ?? 0),
    token_cifrados: Number(token.cifrados ?? 0),
    token_ttl_ok: token.ttl_ok === true,
    log_sentry_escaneado: logs.escaneado === true,
  };
}

/** ADV-AUTH-P01: sessão emitida pelo exchange existe, foi usada/revogada e auditada (sem token). */
export function conferirPosCondicoesP01(doc, { posAntes = null, sessaoTokenHash = null } = {}) {
  let deltaEmissao = null;
  let deltaLogout = null;
  if (posAntes) {
    deltaEmissao =
      Number(doc.auditoria_acoes?.["expedicao.sso_token_emitido"] ?? 0) -
      Number(posAntes.auditoria_acoes?.["expedicao.sso_token_emitido"] ?? 0);
    if (deltaEmissao < 1) {
      throw new FalhaCasoError("pos_condicoes_exchange_sem_auditoria_token_emitido", [`delta=${deltaEmissao}`]);
    }
    deltaLogout =
      Number(doc.auditoria_acoes?.["expedicao.bff_logout"] ?? 0) -
      Number(posAntes.auditoria_acoes?.["expedicao.bff_logout"] ?? 0);
    if (deltaLogout < 1) {
      throw new FalhaCasoError("pos_condicoes_exchange_sem_auditoria_logout", [`delta=${deltaLogout}`]);
    }
  } else {
    exigirAuditoriaAcao(doc, "expedicao.sso_token_emitido", 1);
  }
  const sManager = exigirSessao(doc, "sessao_bff_A_manager", "G2_EXPEDICAO_BFF_SESSION_A_MANAGER", {});
  exigirAuditoriaSemSegredo(doc);
  const dinamica = doc.sessao_emitida_exchange;
  if (sessaoTokenHash && (!dinamica || dinamica.existe !== true)) {
    throw new FalhaCasoError("pos_condicoes_sessao_emitida_exchange_ausente");
  }
  if (dinamica && dinamica.existe === true) {
    if (dinamica.organization_ok !== true) {
      throw new FalhaCasoError("pos_condicoes_sessao_exchange_org_nao_provada");
    }
    if (dinamica.revogada !== true) throw new FalhaCasoError("pos_condicoes_sessao_exchange_nao_revogada");
    if (dinamica.motivo_revogacao_presente !== true) {
      throw new FalhaCasoError("pos_condicoes_sessao_exchange_sem_motivo_revogacao");
    }
    if (dinamica.somente_hash !== true) throw new FalhaCasoError("pos_condicoes_sessao_exchange_sem_prova_hash");
    exigirAuditoriaSessao(dinamica, "sessao_emitida_exchange", "expedicao.sso_token_emitido", 1);
    exigirAuditoriaSessao(dinamica, "sessao_emitida_exchange", "expedicao.bff_logout", 1);
  }
  return {
    sessao_manager_existe: sManager.existe === true,
    delta_token_emitido: deltaEmissao,
    delta_logout: deltaLogout,
    sessao_exchange_verificada: Boolean(dinamica && dinamica.existe === true),
  };
}
