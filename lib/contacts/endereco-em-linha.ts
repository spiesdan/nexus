/**
 * ENDEREÇO EM UMA LINHA — uma decisão, um lugar.
 *
 * O endereço do contato mora em colunas estruturadas (`logradouro`,
 * `numero_end`, `complemento`, `bairro`, `cidade`, `uf`, `cep`), mas três
 * lugares precisam da mesma cadeia pronta: `endereco_entrega` do pedido
 * (romaneio, impressão, mapa), o prefill do editor e o backfill histórico.
 * Cada um montava do seu jeito — "Rua X, 123" aqui, "Rua X 123 - bairro" ali
 * — e o romaneio mostrava "Endereço não informado" para cliente COM endereço.
 *
 * A regra: rua + número + complemento, depois bairro + cidade/UF + CEP, só
 * com o que existir. Vazio de verdade devolve "" — quem decide o literal de
 * ausência ("Endereço não informado") é a tela, não o formatador.
 *
 * ## `enderecoDaRua`: o mesmo endereço, só a rua
 *
 * A impressão do Mercos separa o endereço em CAMPOS: "Endereço" leva rua +
 * número + complemento, e bairro, CEP, cidade e estado têm linhas próprias.
 * Usar `enderecoEmLinha` ali repetia bairro, cidade, UF e CEP em cada
 * impresso. `enderecoDaRua` é a parte que o campo "Endereço" imprime.
 */

import { nomeDoEstado } from "@/lib/format/estados";

/** O que qualquer endereço estruturado precisa ter para virar linha. */
export interface EnderecoEstruturado {
  logradouro?: string | null;
  numero_end?: string | null;
  complemento?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  uf?: string | null;
  cep?: string | null;
}

export function limparTextoDoEndereco(v: string | null | undefined): string {
  // "NULL" literal do export do WP/Mercos ("RUA BRASIL, 183, NULL"). É ausência
  // disfarçada de texto, e ia para a tela, o romaneio e o mapa: medido em 87
  // cadastros desta instalação (51 na rua, 36 no bairro).
  return (v ?? "")
    .replace(/\bNULL\b\.?/gi, " ")
    .replace(/\s+/g, " ")
    // Separador que sobrou do "NULL" removido ("RUA X, 132,"): sem isto o
    // número repetido não é reconhecido e a linha sai "132,, 132".
    .replace(/^[\s,\-–]+|[\s,\-–]+$/g, "");
}

const TIPO_DE_LOGRADOURO =
  /^(RUA|R\.|R\s|AVENIDA|AV\.|AV\s|RODOVIA|ROD\.|ROD\s|ESTRADA|EST\.|EST\s|ALAMEDA|AL\.|AL\s|TRAVESSA|TV\.|TV\s|PRACA|PRAÇA|PCA\.|PCA\s|SERVIDAO|SERVIDÃO|LINHA|BR[-\s]?\d|SC[-\s]?\d|PR[-\s]?\d|RS[-\s]?\d|KM\b|S\/?N\b|FAZ(?:ENDA)?\b|S[IÍ]TIO\b|CH[AÁ]CARA\b|LOTE\b|LT\b|QD\b)/i;

/** O segmento tem sinal de rua (tipo de logradouro ou número)? */
function temSinalDeRua(segmento: string): boolean {
  return /\d/.test(segmento) || TIPO_DE_LOGRADOURO.test(segmento.trim());
}

/**
 * A linha é SÓ localidade (município/UF, bairro + município/UF, ou município
 * sem UF, com CEP opcional)?
 *
 * "Canoinhas/SC", "Centro, Canoinhas/SC", "Canoinhas" e
 * "Canoinhas/SC, 89460-000" são localidade, não rua. "Rua X, Canoinhas/SC"
 * continua sendo rua (o tipo de logradouro é sinal de rua). Sem esta distinção
 * o parser tratava a cidade/bairro como logradouro, aceitava o endereço como
 * completo e mandava geocodificar o município inteiro — pino falso no
 * centroide para um destino que não tem rua nenhuma.
 */
export function linhaSoDeLocalidade(linha: string | null | undefined): boolean {
  const texto = limparTextoDoEndereco(linha);
  if (!texto) return false;
  const segmentos = texto
    .split(",")
    .map((s) => limparTextoDoEndereco(s))
    .filter(Boolean);
  if (segmentos.length === 0) return false;

  const idxCidadeUf = segmentos.findIndex((seg) => /^(.+?)\s*\/\s*([A-Za-z]{2})$/.test(seg));
  if (idxCidadeUf >= 0) {
    for (let i = 0; i < segmentos.length; i++) {
      const seg = segmentos[i]!;
      if (i === idxCidadeUf) continue;
      if (/^\d{5}-?\d{3}$/.test(seg)) {
        if (i < idxCidadeUf) return false;
        continue;
      }
      // Antes do município pode haver bairro (sem sinal de rua); depois, só CEP.
      if (i > idxCidadeUf) return false;
      if (temSinalDeRua(seg)) return false;
    }
    return true;
  }

  // Sem UF: só município (com CEP opcional), sem sinal de rua/número.
  const naoCep = segmentos.filter((seg) => !/^\d{5}-?\d{3}$/.test(seg));
  return naoCep.length === 1 && !temSinalDeRua(naoCep[0]!);
}

/**
 * "Cidade/UF" — o suficiente para distinguir homônimos na lista.
 *
 * A busca de cliente do pedido mostra nome e telefone; dois "Mercado São José"
 * com telefones parecidos continuam indistinguíveis. A cidade resolve, e é a
 * MESMA formatação do município dentro do endereço completo — quem tem `uf` vê
 * "Canoinhas/SC", quem não tem vê só "Canoinhas". Vazio de verdade devolve "",
 * e a tela decide o que fazer com a ausência.
 */
export function municipioEmLinha(e: EnderecoEstruturado | null | undefined): string {
  if (!e) return "";
  return [limparTextoDoEndereco(e.cidade), limparTextoDoEndereco(e.uf).toUpperCase()]
    .filter(Boolean)
    .join("/");
}

/** O mínimo para ler cidade/UF de um contato, com metadado do Mercos de reserva. */
export interface ContatoComMunicipio {
  cidade?: string | null;
  uf?: string | null;
  source_metadata?: unknown;
}

/**
 * Cidade/UF do CONTATO — a coluna vence; na falta dela, o importador do Mercos
 * pode ter deixado cidade/UF em `source_metadata.mercos`. A mesma origem dupla
 * que a ficha do pedido já resolve. Devolve texto limpo, sem "NULL" literal.
 */
export function cidadeEUfDoContato(
  contato: ContatoComMunicipio | null | undefined,
): { cidade: string; uf: string } {
  const mercos =
    contato?.source_metadata &&
    typeof contato.source_metadata === "object" &&
    (contato.source_metadata as Record<string, unknown>).mercos &&
    typeof (contato.source_metadata as Record<string, unknown>).mercos === "object"
      ? ((contato.source_metadata as Record<string, unknown>).mercos as Record<string, unknown>)
      : null;
  const doMeta = (chave: "cidade" | "uf") =>
    typeof mercos?.[chave] === "string" ? (mercos[chave] as string) : null;
  return {
    cidade: limparTextoDoEndereco(contato?.cidade) || limparTextoDoEndereco(doMeta("cidade")),
    uf: limparTextoDoEndereco(contato?.uf) || limparTextoDoEndereco(doMeta("uf")),
  };
}

/** "Cidade/UF" de um contato, com a mesma regra da coluna + metadado do Mercos. */
export function municipioDoContato(contato: ContatoComMunicipio | null | undefined): string {
  const { cidade, uf } = cidadeEUfDoContato(contato);
  return [cidade, uf.toUpperCase()].filter(Boolean).join("/");
}

/**
 * "Rua Antônio Liller, 585 — Centro, Canoinhas/SC, 89460-000".
 * CEP sai como está no banco (só dígitos ou com hífen, sem inventar formato).
 */
export function enderecoEmLinha(e: EnderecoEstruturado | null | undefined): string {
  if (!e) return "";
  const numero = limparTextoDoEndereco(e.numero_end);
  // O WP importava "rua + número" colados no logradouro E o número separado
  // ("RUA X, 65" + numero_end "65" → "65, 65"). O sufixo repetido sai.
  let rua = limparTextoDoEndereco(e.logradouro);
  if (rua && numero) {
    const esc = numero.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    rua = rua.replace(new RegExp(`[\\s,\\-]+${esc}$`, "i"), "").trim();
  }
  const compl = limparTextoDoEndereco(e.complemento);
  const bairro = limparTextoDoEndereco(e.bairro);
  const cep = limparTextoDoEndereco(e.cep);

  const primeira = [rua + (numero ? `, ${numero}` : ""), compl].filter(Boolean).join(" — ");
  const municipio = municipioEmLinha(e);
  const segunda = [bairro, municipio, cep].filter(Boolean).join(", ");
  return [primeira, segunda].filter(Boolean).join(" — ");
}

/**
 * A RUA DO IMPRESSO — logradouro + número + complemento, separados por espaço.
 *
 * O Mercos imprime o campo "Endereço" como "RUA MATOS COSTA 502 ********": a
 * rua, o número e o complemento, e SÓ isso — bairro, CEP, cidade e estado vão
 * nos campos deles. O dado veio do WP/Mercos com os três pedaços numa coluna
 * só ("RUA MATOS COSTA, 502, ********") e o número repetido em `numero_end`;
 * por isso os segmentos são separados e o número/complemento só entram quando
 * ainda não estão lá.
 */
export function enderecoDaRua(e: EnderecoEstruturado | null | undefined): string {
  if (!e) return "";
  const segmentos = limparTextoDoEndereco(e.logradouro)
    .split(",")
    .map((parte) => limparTextoDoEndereco(parte))
    .filter(Boolean);
  const jaTem = (valor: string) =>
    segmentos.some((segmento) => segmento.toLowerCase() === valor.toLowerCase());

  const numero = limparTextoDoEndereco(e.numero_end);
  if (numero && !jaTem(numero)) segmentos.push(numero);
  const complemento = limparTextoDoEndereco(e.complemento);
  if (complemento && !jaTem(complemento)) segmentos.push(complemento);

  return segmentos.join(" ");
}

/**
 * A CIDADE SEM O ESTADO COLADO — "Porto União, Santa Catarina" → "Porto União".
 *
 * O cadastro do Mercos trouxe o nome do estado junto da cidade em parte dos
 * contatos. O impresso já tem o campo "Estado", então a linha da cidade
 * repetia o que a linha de baixo diz. Só remove o sufixo quando ele é o nome
 * do estado da UF (ou a própria sigla) — um bairro depois da vírgula fica.
 */
export function cidadeSemEstado(
  cidade: string | null | undefined,
  uf: string | null | undefined,
): string {
  const texto = limparTextoDoEndereco(cidade);
  if (!texto) return texto;
  const corte = texto.lastIndexOf(",");
  if (corte < 0) return texto;

  const sufixo = limparTextoDoEndereco(texto.slice(corte + 1)).toLowerCase();
  const nome = (nomeDoEstado(uf) ?? "").toLowerCase();
  const sigla = limparTextoDoEndereco(uf).toLowerCase();
  if (sufixo !== "" && (sufixo === nome || sufixo === sigla)) {
    return limparTextoDoEndereco(texto.slice(0, corte));
  }
  return texto;
}

/**
 * A LINHA DE VOLTA PARA AS PARTES — o caminho inverso de `enderecoEmLinha`.
 *
 * O destino guarda a linha formatada e também as partes soltas, mas as partes
 * podem ter vindo do CONTATO quando o pedido tinha endereço próprio (defeito
 * medido no QA do CNEFE: pedido Mafra/900, contato Canoinhas/530). Quem vai
 * geocodificar/CNEFE precisa das partes do PEDIDO; a linha é a fonte que o
 * pedido escreveu.
 *
 * Formato aceito: "Rua X, 123 — Lote 5 — Centro, Cidade/UF, 89460-000" (o
 * complemento, quando existe, é o segmento do meio). O número é o segundo
 * segmento antes do travessão quando é dígito; "S/N"/"SN"/"KM 12" também são
 * número de cadastro. Bairro, cidade/UF e CEP saem da última parte.
 */
export function partesDoEnderecoEmLinha(linha: string | null | undefined): EnderecoEstruturado {
  const texto = limparTextoDoEndereco(linha);
  if (!texto) return {};
  // Localidade sem rua ("Canoinhas", "Canoinhas/SC", "Centro, Canoinhas/SC"):
  // não inventa logradouro com o nome da cidade/bairro.
  if (linhaSoDeLocalidade(texto)) {
    const segmentosLocalidade = texto
      .split(",")
      .map((s) => limparTextoDoEndereco(s))
      .filter(Boolean);
    let bairro: string | null = null;
    let cidade: string | null = null;
    let uf: string | null = null;
    let cep: string | null = null;
    for (const seg of segmentosLocalidade) {
      if (/^\d{5}-?\d{3}$/.test(seg)) {
        cep = seg;
        continue;
      }
      const m = seg.match(/^(.+?)\s*\/\s*([A-Za-z]{2})$/);
      if (m) {
        if (!cidade) {
          cidade = m[1]?.trim() ?? null;
          uf = m[2]?.trim().toUpperCase() ?? null;
        }
      } else if (!cidade) {
        bairro = bairro ? `${bairro}, ${seg}` : seg;
      }
    }
    if (!cidade) {
      const naoCep = segmentosLocalidade.filter((s) => !/^\d{5}-?\d{3}$/.test(s));
      cidade = naoCep[0] ?? null;
      bairro = null;
    }
    return {
      logradouro: null,
      numero_end: null,
      complemento: null,
      bairro,
      cidade,
      uf,
      cep,
    };
  }
  const segmentos = texto.split(/[—–]/).map((s) => limparTextoDoEndereco(s)).filter(Boolean);
  const principal = segmentos[0] ?? "";
  const complementoDoMeio = segmentos.length > 2 ? segmentos.slice(1, -1).join(" — ") : null;
  const localidade = segmentos.length > 1 ? segmentos[segmentos.length - 1]! : "";

  const numeroDeCadastro = /^(\d{1,6}[A-Za-z]?|S\/?N|KM\s*\d+[A-Za-z0-9,.-]*)$/i;

  /**
   * Formato em VÍRGULAS — o snapshot do destino de carga usa
   * `"RUA X, 123, 123, BAIRRO, Cidade/UF"` (sem travessão). Sem este ramo,
   * cidade/UF ficavam vazias, o CNEFE respondia `endereco_incompleto` e o
   * fallback perdia a única chave que localiza o município.
   */
  if (segmentos.length === 1) {
    const pedacos = texto.split(",").map((p) => limparTextoDoEndereco(p)).filter(Boolean);
    let cidadeIdx = -1;
    let cidade: string | null = null;
    let uf: string | null = null;
    for (let i = pedacos.length - 1; i >= 0; i--) {
      const m = pedacos[i]!.match(/^(.+?)\s*\/\s*([A-Za-z]{2})$/);
      if (m) {
        cidadeIdx = i;
        cidade = m[1]?.trim() ?? null;
        uf = m[2]?.trim().toUpperCase() ?? null;
        break;
      }
    }
    if (cidadeIdx >= 0) {
      const antes = pedacos.slice(0, cidadeIdx);
      const depois = pedacos.slice(cidadeIdx + 1);
      const cep = depois.find((p) => /^\d{5}-?\d{3}$/.test(p)) ?? null;
      let bairro: string | null = null;
      let corpo = antes;
      if (antes.length >= 3) {
        bairro = antes[antes.length - 1] ?? null;
        corpo = antes.slice(0, -1);
      } else if (antes.length === 2 && !numeroDeCadastro.test(antes[1]!)) {
        bairro = antes[1] ?? null;
        corpo = antes.slice(0, 1);
      } else if (antes.length === 1 && !temSinalDeRua(antes[0]!)) {
        // "Centro, Canoinhas/SC": o único segmento antes do município é
        // bairro, não rua. "Rua X, Canoinhas/SC" continua logradouro pelo
        // sinal de rua.
        bairro = antes[0] ?? null;
        corpo = [];
      }
      let logradouro = corpo[0] ?? null;
      let numeroEnd: string | null = null;
      const resto: string[] = [];
      for (const p of corpo.slice(1)) {
        if (!numeroEnd && numeroDeCadastro.test(p)) numeroEnd = p;
        else if (numeroEnd && p === numeroEnd) continue;
        else resto.push(p);
      }
      if (!numeroEnd && logradouro) {
        const colado = logradouro.match(/^(.*?)[\s,]+(\d{1,6})\s*$/);
        if (colado && /\p{L}/u.test(colado[1] ?? "")) {
          logradouro = colado[1]!.trim();
          numeroEnd = colado[2]!;
        }
      }
      return {
        logradouro,
        numero_end: numeroEnd,
        complemento: resto.join(" — ") || null,
        bairro,
        cidade,
        uf,
        cep,
      };
    }
  }

  const pedacos = principal.split(",").map((p) => limparTextoDoEndereco(p)).filter(Boolean);
  let logradouro = pedacos[0] ?? null;
  let numeroEnd: string | null = null;
  const resto: string[] = [];
  if (pedacos[1] && numeroDeCadastro.test(pedacos[1])) {
    numeroEnd = pedacos[1];
    resto.push(...pedacos.slice(2));
  } else {
    resto.push(...pedacos.slice(1));
  }
  // Sem vírgula, o número pode estar colado no fim da rua ("RUA X 123").
  if (!numeroEnd && logradouro) {
    const colado = logradouro.match(/^(.*?)[\s,]+(\d{1,6})\s*$/);
    if (colado && /\p{L}/u.test(colado[1] ?? "")) {
      logradouro = colado[1]!.trim();
      numeroEnd = colado[2]!;
    }
  }
  const complemento = [complementoDoMeio, ...resto].filter(Boolean).join(" — ") || null;

  let bairro: string | null = null;
  let cidade: string | null = null;
  let uf: string | null = null;
  let cep: string | null = null;
  for (const segmento of localidade.split(",").map((s) => limparTextoDoEndereco(s)).filter(Boolean)) {
    if (/^\d{5}-?\d{3}$/.test(segmento)) {
      cep = segmento;
      continue;
    }
    const municipio = segmento.match(/^(.+?)\s*\/\s*([A-Za-z]{2})$/);
    if (municipio && !cidade) {
      cidade = municipio[1]?.trim() ?? null;
      uf = municipio[2]?.trim().toUpperCase() ?? null;
      continue;
    }
    if (!cidade) bairro = bairro ? `${bairro}, ${segmento}` : segmento;
  }

  return {
    logradouro,
    numero_end: numeroEnd,
    complemento,
    bairro,
    cidade,
    uf,
    cep,
  };
}
