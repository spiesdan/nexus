import { describe, expect, it } from "vitest";

import { LIMITE_ARQUIVO_BYTES, validarArquivo } from "./arquivo-seguro";

function jpegComExif(): Buffer {
  const app1 = Buffer.concat([
    Buffer.from([0xff, 0xe1, 0x00, 0x0c]),
    Buffer.from("Exif\0\0GPS!", "ascii"),
  ]);
  const jfif = Buffer.from([0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x00, 0x00, 0x12, 0x34]);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, jfif, sos, eoi]);
}

function pngComTexto(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (tipo: string, dados: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(dados.length, 0);
    return Buffer.concat([len, Buffer.from(tipo, "ascii"), dados, Buffer.alloc(4)]);
  };
  return Buffer.concat([
    sig,
    chunk("IHDR", Buffer.alloc(13, 0)),
    chunk("tEXt", Buffer.from("GPS=segredo-sintetico", "ascii")),
    chunk("IDAT", Buffer.from([0x00, 0x01])),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("C-04: validação segura de arquivos do BFF", () => {
  it("aceita JPEG/PNG/PDF válidos, sanitiza nome e remove EXIF/GPS e metadados", () => {
    const jpeg = validarArquivo({
      bytes: jpegComExif(),
      mimeDeclarado: "image/jpeg",
      nome: "prova-sintetica.jpg",
    });
    expect(jpeg.ok).toBe(true);
    if (jpeg.ok) {
      expect(jpeg.mime).toBe("image/jpeg");
      expect(jpeg.bytesLimpos.toString("latin1")).not.toContain("Exif");
      expect(jpeg.bytesLimpos.toString("latin1")).not.toContain("GPS!");
      expect(jpeg.bytesLimpos.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(jpeg.sha256).toMatch(/^[0-9a-f]{64}$/);
    }

    const png = validarArquivo({
      bytes: pngComTexto(),
      mimeDeclarado: "image/png",
      nome: "prova.png",
    });
    expect(png.ok).toBe(true);
    if (png.ok) {
      expect(png.bytesLimpos.toString("latin1")).not.toContain("GPS=segredo");
      expect(png.bytesLimpos.toString("latin1")).toContain("IHDR");
    }

    const pdf = validarArquivo({
      bytes: Buffer.from("%PDF-1.4\n%%EOF\n", "ascii"),
      mimeDeclarado: "application/pdf",
      nome: "documento.pdf",
    });
    expect(pdf.ok).toBe(true);
  });

  it("rejeita SVG/HTML/JS/pkcs12/octet-stream com 415", () => {
    for (const mime of [
      "image/svg+xml",
      "text/html",
      "text/javascript",
      "application/x-pkcs12",
      "application/octet-stream",
      "application/x-php",
    ]) {
      const r = validarArquivo({
        bytes: Buffer.from("<svg></svg>", "ascii"),
        mimeDeclarado: mime,
        nome: "x.svg",
      });
      expect(r.ok, mime).toBe(false);
      if (!r.ok) expect(r.status, mime).toBe(415);
    }
  });

  it("rejeita polyglot (magic ≠ MIME declarado), nome perigoso, path traversal e byte nulo", () => {
    const polyglot = validarArquivo({
      bytes: pngComTexto(),
      mimeDeclarado: "image/jpeg",
      nome: "foto.jpg",
    });
    expect(polyglot.ok).toBe(false);
    if (!polyglot.ok) expect(polyglot.status).toBe(422);

    const samples = [
      { mime: "image/png", nome: "x.php.png" },
      { mime: "image/png", nome: "x.html" },
      { mime: "image/png", nome: "x.svg" },
      { mime: "image/png", nome: "x.png\0.exe" },
      { mime: "image/png", nome: ".." },
      { mime: "image/jpeg", nome: "foto.png" },
    ];
    for (const s of samples) {
      const r = validarArquivo({
        bytes: s.mime === "image/jpeg" ? jpegComExif() : pngComTexto(),
        mimeDeclarado: s.mime,
        nome: s.nome,
      });
      expect(r.ok, JSON.stringify(s)).toBe(false);
    }
    const traversal = validarArquivo({
      bytes: pngComTexto(),
      mimeDeclarado: "image/png",
      nome: "../../fora/prova.png",
    });
    expect(traversal.ok).toBe(true);
    if (traversal.ok) expect(traversal.nomeSanitizado).toBe("prova.png");
  });

  it("rejeita arquivo vazio e acima de 8 MiB com 413", () => {
    const vazio = validarArquivo({ bytes: Buffer.alloc(0), mimeDeclarado: "image/jpeg", nome: "a.jpg" });
    expect(vazio.ok).toBe(false);
    if (!vazio.ok) expect(vazio.status).toBe(422);

    const grande = Buffer.alloc(LIMITE_ARQUIVO_BYTES + 1, 0);
    grande[0] = 0xff;
    grande[1] = 0xd8;
    grande[2] = 0xff;
    const r = validarArquivo({ bytes: grande, mimeDeclarado: "image/jpeg", nome: "grande.jpg" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(413);
  });
});
