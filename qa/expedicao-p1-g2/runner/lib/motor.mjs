import { chavesCobertura } from "./catalogo.mjs";
import { compararSnapshots, lerSnapshot } from "./contagens.mjs";
import { ErroMedicao, FalhaCasoError, SemAmbienteError } from "./erros.mjs";
import { avaliarTempos, LIMITES_UNIFORMIDADE } from "./estatistica.mjs";
import { montarCredenciais, requisitar, resolverAuth } from "./http.mjs";
import { lerPosCondicoes } from "./pos-condicoes.mjs";

function temCabecalho(headers, nome) {
  const alvo = nome.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === alvo);
}

function arredondar(n, casas = 1) {
  const f = 10 ** casas;
  return Math.round(n * f) / f;
}

function normalizarCabecalhos(headers) {
  const copia = {};
  for (const [k, v] of Object.entries(headers)) {
    const chave = k.toLowerCase();
    if (chave === "date" || chave === "x-request-id") continue;
    copia[chave] = v;
  }
  return copia;
}

function normalizarCorpo(texto, valores) {
  let s = texto;
  const ordenados = [...new Set(valores.filter((v) => typeof v === "string" && v.length >= 4))].sort((a, b) => b.length - a.length);
  for (const v of ordenados) s = s.split(v).join("{id}");
  return s;
}

/**
 * O contexto resolve rotas SEMPRE pelo manifesto (planejado ou real).
 * - `rota`: chave "METODO padrao" do manifesto; ausente => NAO_MEDIDO (evita PASS vazio em rota inexistente).
 * - `caminho`: literal, só para rotas que DEVEM estar fechadas (ex.: /oauth/register) e páginas públicas.
 * O resto (URL base, credencial, query, corpo, asserções) vem do descritor do probe.
 */
export function criarMotor({ env, fx, rotasDoc, heads, operador, redator, fixtures }) {
  const credenciais = montarCredenciais(fixtures);
  const cobertura = chavesCobertura(rotasDoc);

  function resolverRequisicao(espec) {
    let padrao;
    let origem;
    let metodo;
    let rotaChave = null;
    if (espec.rota) {
      const info = cobertura.get(espec.rota);
      if (!info) throw new SemAmbienteError(`rota_ausente_no_manifesto:${espec.rota}`);
      const espaco = espec.rota.indexOf(" ");
      const metodoChave = espec.rota.slice(0, espaco);
      padrao = espec.rota.slice(espaco + 1);
      origem = info.origem;
      metodo = espec.metodo ?? metodoChave;
      rotaChave = espec.rota;
      if (!["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"].includes(metodo)) {
        throw new SemAmbienteError(`rota_nao_http:${espec.rota}`);
      }
    } else if (espec.caminho) {
      padrao = espec.caminho;
      origem = espec.origem;
      metodo = espec.metodo ?? "GET";
      if (!origem) throw new Error("probe com caminho literal exige origem (zona|bff|publico)");
    } else {
      throw new Error("probe precisa de rota ou caminho");
    }
    const params = espec.params ?? {};
    const interpolado = padrao.replace(/:([A-Za-z0-9_]+)/g, (_, nome) => {
      if (params[nome] === undefined || params[nome] === null) throw new Error(`parametro_ausente_no_probe:${nome}`);
      return encodeURIComponent(String(params[nome]));
    });
    const baseKey = espec.base ?? (origem === "zona" ? "zona" : "bff");
    // G2_URL_EXCHANGE (opcional) só vale para rotas internas `/api/internal/**`;
    // todo o resto do plano BFF (`/api/v1/**`, páginas) segue em G2_URL_BFF.
    // Sem G2_URL_EXCHANGE o default continua G2_URL_BFF (ingress principal -> 404).
    const usaBaseExchange = baseKey === "bff" && interpolado.startsWith("/api/internal/");
    let urlBase;
    if (baseKey === "zona") urlBase = env.G2_URL_ZONA;
    else if (baseKey === "bff") urlBase = usaBaseExchange ? env.G2_URL_EXCHANGE || env.G2_URL_BFF : env.G2_URL_BFF;
    else if (baseKey === "publico") urlBase = env.G2_URL_PUBLICO ?? env.G2_URL_BFF;
    else throw new Error(`base_desconhecida:${baseKey}`);
    if (!urlBase) throw new SemAmbienteError(`ambiente_nao_configurado:url_${baseKey}`);
    let url = `${String(urlBase).replace(/\/+$/, "")}${interpolado.startsWith("/") ? "" : "/"}${interpolado}`;
    if (espec.query !== undefined) {
      if (typeof espec.query === "string") {
        url += (espec.query.startsWith("?") ? "" : "?") + espec.query.replace(/^\?/, "");
      } else {
        const sp = new URLSearchParams();
        for (const [k, v] of Object.entries(espec.query)) {
          if (v === undefined || v === null) continue;
          if (Array.isArray(v)) for (const item of v) sp.append(k, String(item));
          else sp.append(k, String(v));
        }
        const qs = sp.toString();
        if (qs) url += (url.includes("?") ? "&" : "?") + qs;
      }
    }
    const headers = { Accept: "application/json" };
    let cred = null;
    if (espec.ator) cred = resolverAuth(espec.ator, { credenciais, env });
    if (cred) Object.assign(headers, cred.headers);
    if (cred?.tipo === "sessao_console" && baseKey !== "zona") {
      const metodoFinal = metodo.toUpperCase();
      const mutante = !["GET", "HEAD", "OPTIONS"].includes(metodoFinal);
      if (mutante && espec.ignorarPreRequisitoCsrf !== true && (!env.G2_ORIGEM_BFF || !env.G2_CSRF_TOKEN)) {
        throw new SemAmbienteError("ambiente_nao_configurado:origem_e_csrf_bff");
      }
      if (env.G2_ORIGEM_BFF) headers.Origin ??= env.G2_ORIGEM_BFF;
      if (env.G2_CSRF_TOKEN) headers["X-CSRF-Token"] ??= env.G2_CSRF_TOKEN;
    }
    for (const [k, v] of Object.entries(espec.cabecalhos ?? {})) {
      if (v !== undefined && v !== null) headers[k] = v;
    }
    let body;
    if (espec.corpo !== undefined) {
      if (Buffer.isBuffer(espec.corpo) || espec.corpo instanceof Uint8Array) {
        body = espec.corpo;
      } else if (typeof espec.corpo === "string") {
        body = espec.corpo;
      } else {
        body = JSON.stringify(espec.corpo);
        if (!temCabecalho(headers, "content-type")) headers["Content-Type"] = "application/json";
      }
    }
    if (espec.tipoConteudo && !temCabecalho(headers, "content-type")) headers["Content-Type"] = espec.tipoConteudo;
    return {
      url,
      metodo: metodo.toUpperCase(),
      headers,
      body,
      rotaChave,
      baseKey,
      ator: espec.ator ?? "anonimo",
      timeoutMs: espec.timeoutMs ?? 15000,
    };
  }

  function resumirProbe(espec, req, resp, extra = {}) {
    const registro = {
      nome: espec.nome ?? espec.rota ?? espec.caminho ?? "probe",
      rota: espec.rota ?? "(caminho literal)",
      metodo: req.metodo,
      url: redator.texto(req.url),
      ator: req.ator,
      status: resp?.status ?? null,
      bytes: resp?.bytes ?? null,
      ms: resp ? arredondar(resp.ms) : null,
      cabecalhos: req.headers,
      ...extra,
    };
    return redator.valor(registro);
  }

  function verificarSemSegredos(espec, resp) {
    if (espec.respostaSemSegredos === false) return;
    const cabecalhos = Object.values(resp.headers).join("\n");
    if (redator.contemSegredo(resp.texto) || redator.contemSegredo(cabecalhos)) {
      throw new FalhaCasoError("segredo_vazado_na_resposta");
    }
  }

  function verificarProibidos(espec, resp) {
    const alvo = `${resp.texto}\n${JSON.stringify(resp.headers)}`;
    const proibidos = espec.naoConter ?? [];
    for (let i = 0; i < proibidos.length; i += 1) {
      const marcador = String(proibidos[i]);
      if (marcador.length > 0 && alvo.includes(marcador)) {
        throw new FalhaCasoError(`marcador_proibido_no_corpo#${i + 1}`, [`marcador#${i + 1}`]);
      }
    }
  }

  function verificarStatus(espec, resp) {
    const esperados = espec.status ?? (espec.statusUnico !== undefined ? [espec.statusUnico] : null);
    if (!Array.isArray(esperados) || esperados.length === 0) throw new Error("probe sem status esperado");
    if (!esperados.includes(resp.status)) {
      throw new FalhaCasoError(`status_inesperado:${resp.status}_esperado:${esperados.join("|")}`);
    }
  }

  async function probe(ctx, espec) {
    const req = resolverRequisicao(espec);
    const resp = await requisitar({ ...req });
    let uniforme = null;
    try {
      verificarStatus(espec, resp);
      verificarProibidos(espec, resp);
      verificarSemSegredos(espec, resp);
      if (espec.uniformeCom) {
        uniforme = await verificarUniformidade(ctx, espec, req, resp);
      }
    } catch (e) {
      ctx.provas.push(resumirProbe(espec, req, resp, { falhou: e instanceof FalhaCasoError ? e.message : "erro" }));
      throw e;
    }
    ctx.provas.push(resumirProbe(espec, req, resp, uniforme ? { uniforme } : {}));
    return { status: resp.status, bytes: resp.bytes, ms: resp.ms, headers: resp.headers, texto: resp.texto };
  }

  async function verificarUniformidade(ctx, espec, reqBase, respBase) {
    const cfg = { ...LIMITES_UNIFORMIDADE, ...(espec.limitesUniformidade ?? {}) };
    const contraparte = {
      ...espec,
      ...espec.uniformeCom,
      cabecalhos: { ...(espec.cabecalhos ?? {}), ...(espec.uniformeCom.cabecalhos ?? {}) },
      uniformeCom: undefined,
      limitesUniformidade: undefined,
    };
    const reqContra = resolverRequisicao(contraparte);
    const respContra = await requisitar({ ...reqContra });
    verificarStatus(contraparte, respContra);
    verificarProibidos(contraparte, respContra);
    verificarSemSegredos(contraparte, respContra);

    const motivos = [];
    if (respBase.status !== respContra.status) motivos.push(`status_divergente:${respBase.status}x${respContra.status}`);
    const hb = normalizarCabecalhos(respBase.headers);
    const hc = normalizarCabecalhos(respContra.headers);
    const chaves = [...new Set([...Object.keys(hb), ...Object.keys(hc)])].sort();
    const headersDiferentes = chaves.filter((k) => hb[k] !== hc[k]);
    if (headersDiferentes.length) motivos.push(`cabecalhos_divergentes:${headersDiferentes.join(",")}`);
    let corpoIgual = respBase.buffer.equals(respContra.buffer);
    let templateIgual = corpoIgual;
    if (!corpoIgual) {
      const valores = [
        ...Object.values(espec.params ?? {}),
        ...Object.values(espec.uniformeCom.params ?? {}),
      ].map(String);
      const nb = normalizarCorpo(respBase.texto, valores);
      const nc = normalizarCorpo(respContra.texto, valores);
      templateIgual = nb === nc;
      if (respBase.bytes !== respContra.bytes) motivos.push(`tamanho_corpo_divergente:${respBase.bytes}x${respContra.bytes}`);
      if (!templateIgual) motivos.push("corpo_fora_do_mesmo_template");
    }
    const base = {
      statusIgual: respBase.status === respContra.status,
      cabecalhosIguais: headersDiferentes.length === 0,
      corpoByteIgual: corpoIgual,
      corpoMesmoTemplate: templateIgual,
      tamanhoIgual: respBase.bytes === respContra.bytes,
    };
    if (motivos.length) {
      throw new FalhaCasoError(`uniformidade_estatica_violada:${motivos.join("|")}`, motivos);
    }
    // Critério numérico §1.2: warmups + pares intercalados.
    for (let i = 0; i < cfg.warmups; i += 1) {
      if (i % 2 === 0) {
        await requisitar({ ...reqBase });
        await requisitar({ ...reqContra });
      } else {
        await requisitar({ ...reqContra });
        await requisitar({ ...reqBase });
      }
    }
    const temposBase = [];
    const temposContra = [];
    for (let i = 0; i < cfg.pares; i += 1) {
      let a;
      let b;
      if (i % 2 === 0) {
        a = await requisitar({ ...reqBase });
        b = await requisitar({ ...reqContra });
      } else {
        b = await requisitar({ ...reqContra });
        a = await requisitar({ ...reqBase });
      }
      temposBase.push(a.ms);
      temposContra.push(b.ms);
    }
    const stats = avaliarTempos(temposBase, temposContra, cfg);
    const tempos = {
      pares: cfg.pares,
      medianaB_ms: arredondar(stats.medianaB, 2),
      medianaInexistente_ms: arredondar(stats.medianaInexistente, 2),
      diferencaMediana_ms: arredondar(stats.diferencaMediana, 2),
      ic95_ms: stats.ic95.map((n) => arredondar(n, 2)),
      p: arredondar(stats.p, 4),
      cliff: arredondar(stats.cliff, 3),
    };
    if (!stats.ok) {
      throw new FalhaCasoError(`uniformidade_de_tempo_violada:${stats.motivos.join("|")}`, stats.motivos);
    }
    return { ...base, tempo: tempos };
  }

  function criarContexto(caso) {
    const pruebas = [];
    const ctx = {
      id: caso.id,
      caso,
      env,
      fx,
      rotasDoc,
      heads,
      operador,
      provas: pruebas,
      probe: (espec) => probe(ctx, espec),
      token: (ref) => {
        const v = env[ref];
        if (typeof v !== "string" || v.length === 0) throw new SemAmbienteError(`ref_ausente:${ref}`);
        return v;
      },
      temRota: (chave) => cobertura.has(chave),
      requisitoRota: (chave) => {
        if (!cobertura.has(chave)) throw new SemAmbienteError(`rota_ausente_no_manifesto:${chave}`);
      },
      requisito: (codigo) => {
        throw new SemAmbienteError(codigo);
      },
      lerContagens: async () => {
        const s = await lerSnapshot(env);
        if (!s.disponivel) throw new SemAmbienteError(s.motivo);
        return s;
      },
      posCondicoes: async (opcoes = {}) => {
        const s = await lerPosCondicoes(env, opcoes);
        if (!s.disponivel) throw new SemAmbienteError(s.motivo);
        return s.doc;
      },
      registrarSegredo: (valor) => {
        if (typeof redator?.registrar === "function") redator.registrar(valor);
        return valor;
      },
    };
    return ctx;
  }

  async function executarCaso(caso, entry) {
    const base = {
      id: caso.id,
      superficie: caso.superficie,
      tipo: caso.tipo,
      head_zona: heads.zona,
      head_nexus: heads.nexus,
      head_base: heads.base,
      operador,
      verificador: "Testes",
      comando: `g2-runner v1.5 caso=${caso.id}`,
    };
    if (!entry) {
      return {
        record: { ...base, status: "NAO_MEDIDO", resultado: "NAO_MEDIDO: spec_sem_caso", ressalva: "spec_sem_caso", saida: "sem definição na spec da superfície", delta_B: { medido: false, motivo: "caso_nao_executado" }, provas: [] },
        log: `[${caso.id}] NAO_MEDIDO: spec_sem_caso\n`,
      };
    }
    if (entry.naoMedido) {
      const motivo = entry.naoMedido;
      const record = {
        ...base,
        status: "NAO_MEDIDO",
        resultado: `NAO_MEDIDO: ${motivo}`,
        ressalva: motivo,
        saida: "sem requisições HTTP executadas (dependência registrada na spec)",
        delta_B: { medido: false, motivo: "caso_nao_executado" },
        provas: [],
      };
      return { record, log: `[${caso.id}] superfície=${caso.superficie} tipo=${caso.tipo}\nstatus=NAO_MEDIDO motivo=${motivo}\n` };
    }

    const antes = await lerSnapshot(env);
    const ctx = criarContexto(caso);
    let status = "PASS";
    let motivo = null;
    let detalhes = [];
    let resumo = "asserções atendidas";
    try {
      const r = await entry.executar(ctx);
      if (r && typeof r.resultado === "string" && r.resultado.length > 0) resumo = r.resultado;
    } catch (e) {
      if (e instanceof SemAmbienteError) {
        status = "NAO_MEDIDO";
        motivo = e.codigo;
      } else if (e instanceof ErroMedicao) {
        status = "NAO_MEDIDO";
        motivo = e.codigo;
      } else if (e instanceof FalhaCasoError) {
        status = "FAIL";
        motivo = e.message;
        detalhes = e.detalhes ?? [];
      } else {
        status = "NAO_MEDIDO";
        motivo = `erro_inesperado_do_runner:${e?.name ?? "Error"}`;
        detalhes = [redator.texto(e?.message ?? "")];
      }
    }
    const depois = await lerSnapshot(env);
    const protegidas = entry.protegidas ?? (caso.tipo === "positivo" || caso.tipo === "readiness" ? ["B", "SUSPENSA"] : ["A", "B", "SUSPENSA"]);
    const delta = compararSnapshots(antes, depois, protegidas);
    if (delta.medido && !delta.zero) {
      const empresas = delta.alteradas.map((a) => a.empresa).join(",");
      const p0 = delta.alteradas.some((a) => a.empresa === "B" || a.empresa === "SUSPENSA");
      if (status !== "FAIL") {
        status = "FAIL";
        motivo = `${p0 ? "delta_cross_company_p0" : "delta_inesperado"}:${empresas}`;
      } else if (!motivo.includes("delta")) {
        motivo = `${motivo}+delta_inesperado:${empresas}`;
      }
    }
    if (status === "PASS" && !delta.medido) {
      status = "NAO_MEDIDO";
      motivo = delta.motivo ?? "sem_fonte_de_contagens";
    }
    if (status === "PASS" && ctx.provas.length === 0 && entry.permiteSemProbes !== true) {
      status = "NAO_MEDIDO";
      motivo = "sem_prova_executada";
    }

    const linhasSaida = ctx.provas.map((p) => {
      const partes = [`${p.metodo} ${p.url}`, `status=${p.status}`, `bytes=${p.bytes}`, `ms=${p.ms}`];
      if (p.uniforme) {
        const u = p.uniforme;
        partes.push(`uniforme=${u.statusIgual && u.cabecalhosIguais && u.corpoMesmoTemplate && u.tamanhoIgual ? "ok" : "falhou"}`);
        if (u.tempo) partes.push(`difMediana=${u.tempo.diferencaMediana_ms}ms ic95=[${u.tempo.ic95_ms.join(",")}] p=${u.tempo.p} cliff=${u.tempo.cliff}`);
      }
      if (p.falhou) partes.push(`falhou=${p.falhou}`);
      return partes.join(" ");
    });
    if (linhasSaida.length === 0) linhasSaida.push("sem requisições HTTP executadas");
    let resultado;
    if (status === "PASS") resultado = `PASS: ${resumo}`;
    else if (status === "FAIL") resultado = `FAIL: ${motivo}${detalhes.length ? ` (${detalhes.join("; ")})` : ""}`;
    else resultado = `NAO_MEDIDO: ${motivo}`;
    if (status !== "PASS" && ctx.provas.length > 0) linhasSaida.push(`motivo=${motivo}`);

    const deltaPersistido = delta.medido
      ? { medido: true, protegidas: delta.protegidas, zero: delta.zero, alteradas: delta.alteradas }
      : { medido: false, motivo: delta.motivo ?? "sem_fonte_de_contagens" };

    const record = {
      ...base,
      status,
      resultado,
      ressalva: status === "PASS" ? null : motivo,
      saida: linhasSaida.join("\n"),
      delta_B: deltaPersistido,
      provas: ctx.provas,
    };
    const log = [
      `[${caso.id}] superfície=${caso.superficie} tipo=${caso.tipo}`,
      `head_zona=${heads.zona} head_nexus=${heads.nexus} head_base=${heads.base}`,
      `operador=${operador} verificador=Testes`,
      ...linhasSaida.map((l) => `  ${l}`),
      `status=${status}`,
      `resultado=${resultado}`,
      `delta_B=${JSON.stringify(deltaPersistido)}`,
      "",
    ].join("\n");
    return { record, log };
  }

  function aplicarGatingDaSuperficie(resultados, casosDaSuperficie) {
    const positivoPassou = casosDaSuperficie.some(
      (c) => c.tipo === "positivo" && resultados.get(c.id)?.record.status === "PASS",
    );
    if (positivoPassou) return;
    for (const c of casosDaSuperficie) {
      if (c.tipo === "positivo") continue;
      const item = resultados.get(c.id);
      if (!item || item.record.status !== "PASS") continue;
      const motivo = "controle_positivo_da_superficie_nao_passou";
      item.record.status = "NAO_MEDIDO";
      item.record.ressalva = motivo;
      item.record.resultado = `NAO_MEDIDO: ${motivo}`;
      item.record.saida = `${item.record.saida}\ngating: PASS rebaixado a NAO_MEDIDO — ${motivo}`;
      item.log = `${item.log}status_final=NAO_MEDIDO motivo=${motivo}\n`;
    }
  }

  function resultadoPendente(caso, motivo = "fora_do_escopo_desta_rodada") {
    const record = {
      id: caso.id,
      superficie: caso.superficie,
      tipo: caso.tipo,
      head_zona: heads.zona,
      head_nexus: heads.nexus,
      head_base: heads.base,
      operador,
      verificador: "Testes",
      comando: `g2-runner v1.5 caso=${caso.id}`,
      status: "PENDENTE",
      resultado: `PENDENTE: ${motivo}`,
      ressalva: motivo,
      saida: "caso não executado nesta rodada",
      delta_B: { medido: false, motivo },
      provas: [],
    };
    return { record, log: `[${caso.id}] status=PENDENTE motivo=${motivo}\n` };
  }

  return { probe, criarContexto, executarCaso, aplicarGatingDaSuperficie, resultadoPendente, credenciais, cobertura };
}

export function marcarDataUtc(record, data = new Date()) {
  return { ...record, data_utc: data.toISOString().replace(/\.\d{3}Z$/, "Z") };
}
