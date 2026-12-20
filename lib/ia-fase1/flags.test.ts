import { describe, expect, it } from "vitest";

import {
  FLAGS_IA_FASE1_PADRAO,
  lerFlagsIaFase1,
  mesclarFlagsNosSettings,
} from "./flags";

describe("flags da IA Fase 1 (default seguro)", () => {
  it("sem configuração, todas desligadas", () => {
    expect(lerFlagsIaFase1(null)).toEqual(FLAGS_IA_FASE1_PADRAO);
    expect(lerFlagsIaFase1({})).toEqual({ o01: false, o02: false, o08: false });
    expect(lerFlagsIaFase1({ ia_fase1: { o01: "true", o02: 1, o08: null } })).toEqual({
      o01: false,
      o02: false,
      o08: false,
    });
  });

  it("só true explícito liga cada recurso", () => {
    expect(lerFlagsIaFase1({ ia_fase1: { o01: true, o08: true } })).toEqual({
      o01: true,
      o02: false,
      o08: true,
    });
  });

  it("merge preserva o resto de settings e só substitui o bloco ia_fase1", () => {
    const settings = { branding: { name: "Marca do Cliente" }, ia_fase1: { o01: true } };
    expect(mesclarFlagsNosSettings(settings, { o01: false, o02: true, o08: false })).toEqual({
      branding: { name: "Marca do Cliente" },
      ia_fase1: { o01: false, o02: true, o08: false },
    });
  });
});
