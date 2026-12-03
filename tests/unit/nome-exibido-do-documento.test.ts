/**
 * O NOME EXIBIDO DO DOCUMENTO — separado do path que carrega o hash.
 *
 * O cliente tem de ver "ORC-70027.pdf", não "ORC-70027-a1b2c3d4.pdf"; o path
 * segue único. Um valor com barra não pode virar caminho.
 */
import { describe, expect, it } from "vitest";

import { nomeDeArquivoExibido } from "@/lib/messaging/media/upload-validation";

describe("nomeDeArquivoExibido", () => {
  it("usa o nome explícito quando ele é um basename", () => {
    expect(nomeDeArquivoExibido("ORC-70027.pdf", "hash.pdf")).toBe("ORC-70027.pdf");
  });

  it("cai no basename do path quando o nome falta ou é vazio", () => {
    expect(nomeDeArquivoExibido(undefined, "ORC-70027-a1b2c3d4.pdf")).toBe(
      "ORC-70027-a1b2c3d4.pdf",
    );
    expect(nomeDeArquivoExibido("   ", "hash.pdf")).toBe("hash.pdf");
  });

  it("não deixa barra virar caminho", () => {
    expect(nomeDeArquivoExibido("../../etc/passwd", "hash.pdf")).toBe("passwd");
    expect(nomeDeArquivoExibido("a\\b\\PED-0007.pdf", "hash.pdf")).toBe("PED-0007.pdf");
  });
});
