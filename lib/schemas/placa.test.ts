/**
 * A MESMA PLACA PASSA NA FROTA E NA CARGA.
 *
 * O defeito medido: a Frota aceitava placa antiga/hífen; a carga recusava com
 * o regex Mercosul. O mesmo veículo existia no cadastro e não podia abrir
 * carga. A régua agora é uma só, e a mensagem de recusa também.
 */
import { describe, expect, it } from "vitest";

import { cargaCreateSchema, cargaPatchSchema } from "./expedicao";
import { veiculoCreateSchema } from "./frota";
import { MENSAGEM_PLACA, normalizarPlaca } from "./placa";

const VALIDAS = ["ABC1D23", "abc 1d23", "ABC-1234", "RIO2A18", "12345"];

describe("placa na Frota × na carga", () => {
  it.each(VALIDAS)("'%s' passa nos dois e normaliza igual", (valor) => {
    const naFrota = veiculoCreateSchema.parse({ placa: valor });
    const naCarga = cargaCreateSchema.parse({ placa: valor });
    expect(naFrota.placa).toBe(normalizarPlaca(valor));
    expect(naCarga.placa).toBe(normalizarPlaca(valor));
  });

  it("a placa editável da carga concluída usa a mesma régua", () => {
    expect(cargaPatchSchema.parse({ placa: "ABC-1234" }).placa).toBe("ABC-1234");
    expect(cargaPatchSchema.parse({ placa: null }).placa).toBeNull();
  });

  it("o que não é placa é recusado nos dois com a mesma mensagem", () => {
    for (const invalida of ["ABC", "ABCDEFGHIJK", "ABC@1D23"]) {
      const frota = veiculoCreateSchema.safeParse({ placa: invalida });
      const carga = cargaCreateSchema.safeParse({ placa: invalida });
      expect(frota.success).toBe(false);
      expect(carga.success).toBe(false);
      const mensagemFrota = frota.success ? "" : frota.error.issues[0]?.message;
      const mensagemCarga = carga.success ? "" : carga.error.issues[0]?.message;
      expect(mensagemCarga).toBe(mensagemFrota);
    }
    // A mensagem de formato é a compartilhada; as de tamanho também vêm daqui.
    expect(MENSAGEM_PLACA).toContain("ABC1D23");
  });

  it("carga sem placa continua aceita (o veículo pode entrar depois)", () => {
    expect(cargaCreateSchema.parse({}).placa).toBeUndefined();
    expect(cargaCreateSchema.parse({ placa: "" }).placa).toBe("");
  });
});
