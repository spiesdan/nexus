/**
 * Validação segura de upload de provas/documentos da Expedição (P1, C-04).
 *
 * Allowlist fechada de MIME (JPEG, PNG, WebP, PDF), assinatura mágica real
 * (polyglot é recusado quando magic ≠ MIME declarado), limite de 8 MiB, nome
 * sanitizado (sem path traversal, byte nulo, controle ou extensão perigosa):
 * SVG/HTML/JS/PHP/pkcs12/octet-stream e extensão dupla perigosa são recusados.
 * JPEG/PNG/WebP têm metadados (EXIF/GPS/XMP/COM) removidos antes de gravar.
 * Nada é escrito em disco público; o chamador guarda só no bucket privado.
 */
import { createHash } from "node:crypto";

export const LIMITE_ARQUIVO_BYTES = 8 * 1024 * 1024;

export type MimePermitido = "image/jpeg" | "image/png" | "image/webp" | "application/pdf";

const EXTENSOES_POR_MIME: Record<MimePermitido, string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "application/pdf": [".pdf"],
};

const EXTENSOES_PERIGOSAS = new Set([
  "svg",
  "svgz",
  "html",
  "htm",
  "xhtml",
  "js",
  "mjs",
  "cjs",
  "php",
  "phtml",
  "php5",
  "phar",
  "sh",
  "bash",
  "bat",
  "cmd",
  "exe",
  "dll",
  "com",
  "p12",
  "pfx",
  "pkcs12",
  "jar",
  "wasm",
]);

export type MotivoArquivoInvalido =
  | "vazio"
  | "muito_grande"
  | "mime_nao_permitido"
  | "conteudo_nao_confere"
  | "nome_invalido";

export type ResultadoValidacaoArquivo =
  | {
      ok: true;
      mime: MimePermitido;
      extensao: string;
      nomeSanitizado: string;
      bytesLimpos: Buffer;
      tamanhoBytes: number;
      sha256: string;
    }
  | { ok: false; status: 413 | 415 | 422; motivo: MotivoArquivoInvalido };

function magicConfere(mime: MimePermitido, b: Buffer): boolean {
  if (mime === "image/jpeg") return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (mime === "image/png") {
    return (
      b.length >= 8 &&
      b[0] === 0x89 &&
      b[1] === 0x50 &&
      b[2] === 0x4e &&
      b[3] === 0x47 &&
      b[4] === 0x0d &&
      b[5] === 0x0a &&
      b[6] === 0x1a &&
      b[7] === 0x0a
    );
  }
  if (mime === "image/webp") {
    return (
      b.length >= 12 &&
      b.subarray(0, 4).toString("ascii") === "RIFF" &&
      b.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mime === "application/pdf") return b.length >= 5 && b.subarray(0, 5).toString("ascii") === "%PDF-";
  return false;
}

function limparNome(bruto: string): string | null {
  if (typeof bruto !== "string") return null;
  let nome = bruto;
  try {
    nome = decodeURIComponent(bruto);
  } catch {
    return null;
  }
  if (nome.includes("\0")) return null;
  const base = nome.split(/[\\/]/).pop() ?? "";
  const limpo = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!limpo || limpo === "." || limpo === "..") return null;
  if (limpo.length > 180) return null;
  const partes = limpo.split(".");
  if (partes.length < 2) return null;
  const extensao = partes[partes.length - 1]!.toLowerCase();
  if (EXTENSOES_PERIGOSAS.has(extensao)) return null;
  // Extensão dupla suspeita: qualquer parte antes da final que seja perigosa.
  for (const parte of partes.slice(0, -1)) {
    if (EXTENSOES_PERIGOSAS.has(parte.toLowerCase())) return null;
  }
  return limpo;
}

function removerMetadataJpeg(b: Buffer): Buffer {
  if (b.length < 4) return b;
  const saida: Buffer[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) {
      saida.push(b.subarray(i));
      break;
    }
    const marcador = b[i + 1]!;
    if (marcador === 0xda) {
      saida.push(b.subarray(i));
      break;
    }
    if (marcador === 0xd9) {
      saida.push(b.subarray(i));
      break;
    }
    if (marcador >= 0xd0 && marcador <= 0xd7) {
      saida.push(b.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 3 >= b.length) {
      saida.push(b.subarray(i));
      break;
    }
    const tamanho = b.readUInt16BE(i + 2);
    const fim = i + 2 + tamanho;
    if (tamanho < 2 || fim > b.length) {
      saida.push(b.subarray(i));
      break;
    }
    const remover =
      marcador === 0xe1 || // APP1 (EXIF/XMP)
      marcador === 0xe2 || // APP2 (ICC/MPF)
      marcador === 0xed || // APP13 (IPTC)
      marcador === 0xfe; // COM
    if (!remover) saida.push(b.subarray(i, fim));
    i = fim;
  }
  return Buffer.concat(saida);
}

function removerMetadataPng(b: Buffer): Buffer {
  if (b.length < 8) return b;
  const saida: Buffer[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const tamanho = b.readUInt32BE(i);
    const tipo = b.subarray(i + 4, i + 8).toString("ascii");
    const fim = i + 12 + tamanho;
    if (fim > b.length) {
      saida.push(b.subarray(i));
      break;
    }
    const remover = ["tEXt", "zTXt", "iTXt", "eXIf", "tIME"].includes(tipo);
    if (!remover) saida.push(b.subarray(i, fim));
    i = fim;
    if (tipo === "IEND") break;
  }
  return Buffer.concat(saida);
}

function removerMetadataWebp(b: Buffer): Buffer {
  if (b.length < 12) return b;
  const saida: Buffer[] = [b.subarray(0, 12)];
  const chunks: Buffer[] = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const tipo = b.subarray(i, i + 4).toString("ascii");
    const tamanho = b.readUInt32LE(i + 4);
    const fim = i + 8 + tamanho + (tamanho % 2);
    if (fim > b.length) break;
    const buf = Buffer.from(b.subarray(i, fim));
    if (tipo === "VP8X" && buf.length >= 9) {
      // limpa bits EXIF (0x08) e XMP (0x04) do byte de flags
      buf[8] = (buf[8]! & ~0x0c) & 0xff;
    }
    if (tipo !== "EXIF" && tipo !== "XMP ") chunks.push(buf);
    i = fim;
  }
  const corpo = Buffer.concat(chunks);
  const total = Buffer.alloc(4);
  total.writeUInt32LE(4 + corpo.length, 0);
  saida.push(total, Buffer.from("WEBP"), corpo);
  return Buffer.concat(saida);
}

export function validarArquivo(input: {
  bytes: Buffer;
  mimeDeclarado: string;
  nome: string;
}): ResultadoValidacaoArquivo {
  const mimeLimpo = (input.mimeDeclarado ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  const mimes = Object.keys(EXTENSOES_POR_MIME) as MimePermitido[];
  if (!mimes.includes(mimeLimpo as MimePermitido)) {
    return { ok: false, status: 415, motivo: "mime_nao_permitido" };
  }
  const mime = mimeLimpo as MimePermitido;
  if (!Buffer.isBuffer(input.bytes) || input.bytes.length === 0) {
    return { ok: false, status: 422, motivo: "vazio" };
  }
  if (input.bytes.length > LIMITE_ARQUIVO_BYTES) {
    return { ok: false, status: 413, motivo: "muito_grande" };
  }
  if (!magicConfere(mime, input.bytes)) {
    return { ok: false, status: 422, motivo: "conteudo_nao_confere" };
  }
  const nome = limparNome(input.nome);
  if (!nome) return { ok: false, status: 422, motivo: "nome_invalido" };
  const extensao = `.${nome.split(".").pop()!.toLowerCase()}`;
  if (!EXTENSOES_POR_MIME[mime].includes(extensao)) {
    return { ok: false, status: 422, motivo: "nome_invalido" };
  }

  let bytesLimpos = input.bytes;
  if (mime === "image/jpeg") bytesLimpos = removerMetadataJpeg(input.bytes);
  else if (mime === "image/png") bytesLimpos = removerMetadataPng(input.bytes);
  else if (mime === "image/webp") bytesLimpos = removerMetadataWebp(input.bytes);
  if (bytesLimpos.length === 0) {
    return { ok: false, status: 422, motivo: "conteudo_nao_confere" };
  }
  const sha256 = createHash("sha256").update(bytesLimpos).digest("hex");
  return {
    ok: true,
    mime,
    extensao: EXTENSOES_POR_MIME[mime][0]!,
    nomeSanitizado: nome,
    bytesLimpos,
    tamanhoBytes: bytesLimpos.length,
    sha256,
  };
}
