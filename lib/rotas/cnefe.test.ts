import { describe, expect, it } from "vitest";

import {
  avaliarCnefe,
  consultaDeDestino,
  canonizarLogradouro,
  canonizarMunicipio,
  cnefeJaEhPorta,
  cnefePodeMelhorar,
  cnefeTravado,
  filtroGeoFonteCnefe,
  patchCnefe,
  numeroDePorta,
  similaridadeDeTokens,
  type LinhaCnefe,
} from "./cnefe";
import { FONTE_POI_GOOGLE } from "./entradas";

function linha(parcial: Partial<LinhaCnefe> & Pick<LinhaCnefe, "logradouro" | "numero">): LinhaCnefe {
  return {
    municipio: "CANOINHAS",
    cep: "89460-000",
    latitude: -26.195,
    longitude: -50.367,
    nCasos: 1,
    desvioM: 6,
    ...parcial,
  };
}

describe("normalização do CNEFE", () => {
  it("expande tipo e abreviação e corta o KM", () => {
    expect(canonizarLogradouro("R. PREF. João Silva", "1275")).toBe(
      "RUA PREFEITO JOAO SILVA",
    );
    expect(canonizarLogradouro("RODOVIA SC 477 KM 01", "1069")).toBe("RODOVIA SC 477");
    expect(canonizarLogradouro("AV. BRASIL, 100", "100")).toBe("AVENIDA BRASIL");
  });

  it("tira complemento colado, acento e caixa", () => {
    expect(canonizarLogradouro("RUA ADOLFO SCHILLER 43 CASA 03", "43")).toBe(
      "RUA ADOLFO SCHILLER",
    );
    expect(canonizarLogradouro("Rua José Pscheidt", "55")).toBe("RUA JOSE PSCHEIDT");
  });

  it("município ignora espaço e acento (MAJOR VIEIRA = MAJORVIEIRA)", () => {
    expect(canonizarMunicipio("Major Vieira")).toBe(canonizarMunicipio("MAJORVIEIRA"));
    expect(canonizarMunicipio("São Bento do Sul")).toBe(canonizarMunicipio("SAO BENTO DO SUL"));
  });

  it("só dígito é porta; S/N, vazio e KM não são", () => {
    expect(numeroDePorta("053")).toBe(53);
    expect(numeroDePorta("S/N")).toBeNull();
    expect(numeroDePorta("")).toBeNull();
    expect(numeroDePorta("KM 452")).toBeNull();
  });
});

describe("avaliarCnefe — a régua do pino", () => {
  it("rua exata + número exato + município = porta", () => {
    const r = avaliarCnefe(
      { logradouro: "RUA DAS ACACIAS", numero: "530", cidade: "Canoinhas", uf: "SC" },
      [linha({ logradouro: "RUA DAS ACACIAS", numero: 530 })],
    );
    expect(r.decisao).toBe("porta");
    expect(r.score).toBe(1);
    expect(r.candidato?.logradouro).toBe("RUA DAS ACACIAS");
  });

  it("a linha formatada do destino vira consulta limpa (não entra inteira como rua)", () => {
    const consulta = consultaDeDestino({
      endereco: "Rua das Acacias, 900 — Centro, Mafra/SC, 89460-000",
      numero: "530",
      cidade: "Canoinhas",
      uf: "SC",
      cep: "89460-000",
    });
    expect(consulta).toMatchObject({
      logradouro: "Rua das Acacias",
      numero: "900",
      cidade: "Mafra",
      uf: "SC",
    });
    const r = avaliarCnefe(consulta, [
      linha({ municipio: "MAFRA", logradouro: "RUA DAS ACACIAS", numero: 900, cep: "89460-000" }),
    ]);
    expect(r.decisao).toBe("porta");
    expect(r.score).toBeGreaterThanOrEqual(0.8);
  });

  it("abreviação do cadastro não perde a rua", () => {
    const r = avaliarCnefe(
      { logradouro: "AV PREF. JOAO SILVA", numero: "1275", cidade: "Bituruna", uf: "PR" },
      [linha({ municipio: "BITURUNA", logradouro: "AVENIDA PREFEITO JOAO SILVA", numero: 1275 })],
    );
    expect(r.decisao).toBe("porta");
    expect(r.score).toBe(1);
  });

  it("CEP diferente NÃO derruba rua exata (erro de cadastro não é veto)", () => {
    const r = avaliarCnefe(
      { logradouro: "RUA DAS ACACIAS", numero: "530", cidade: "Canoinhas", cep: "89460-000" },
      [linha({ logradouro: "RUA DAS ACACIAS", numero: 530, cep: "89200-000" })],
    );
    expect(r.decisao).toBe("porta");
  });

  it("erro de digitação na rua ainda fecha o par", () => {
    const r = avaliarCnefe(
      { logradouro: "RUA TRANCREDO SILVA", numero: "270", cidade: "Bituruna" },
      [linha({ municipio: "BITURUNA", logradouro: "RUA TANCREDO SILVA", numero: 270 })],
    );
    expect(r.decisao).toBe("porta");
    expect(r.score).toBeGreaterThanOrEqual(0.8);
  });

  it("escrita na faixa de revisão NÃO vira pino", () => {
    const r = avaliarCnefe(
      { logradouro: "RUA SÃO JOSÉ", numero: "100", cidade: "Canoinhas" },
      [linha({ logradouro: "RUA SAO JOSE OPERARIO", numero: 100 })],
    );
    expect(r.decisao).toBe("revisar");
    expect(r.motivo).toBe("score_revisar");
    expect(r.score).toBeGreaterThanOrEqual(0.55);
    expect(r.score).toBeLessThan(0.8);
  });

  it("não cruza município: homônimo de cidade vizinha fica sem pino", () => {
    const r = avaliarCnefe(
      { logradouro: "RUA SÃO JOSÉ", numero: "100", cidade: "Mafra", uf: "SC" },
      [linha({ municipio: "RIO NEGRINHO", logradouro: "RUA SAO JOSE", numero: 100 })],
    );
    expect(r.decisao).toBe("sem_pino");
    expect(r.motivo).toBe("sem_par_no_cnefe");
  });

  it("duas ruas diferentes, mesmo número e mesma força = revisão", () => {
    const r = avaliarCnefe(
      { logradouro: "RUA FRANCISCO RAMOS CABRAL", numero: "100", cidade: "Canoinhas" },
      [
        linha({ logradouro: "RUA FRANCISCO RAMOS CABRAL", numero: 100, latitude: -26.19, longitude: -50.36 }),
        linha({ logradouro: "RUA FRANSISCO RAMOS CABRAL", numero: 100, latitude: -26.25, longitude: -50.42 }),
      ],
    );
    expect(r.decisao).toBe("revisar");
    expect(r.motivo).toBe("ambiguo");
  });

  it("segundo candidato mais fraco não impede o pino do topo", () => {
    const r = avaliarCnefe(
      { logradouro: "RODOVIA BR 373", numero: "295", cidade: "Prudentópolis" },
      [
        linha({ municipio: "PRUDENTOPOLIS", logradouro: "RODOVIA BR-373", numero: 295 }),
        linha({ municipio: "PRUDENTOPOLIS", logradouro: "RODOVIA BR-277", numero: 295 }),
      ],
    );
    expect(r.decisao).toBe("porta");
    expect(r.candidato?.logradouro).toBe("RODOVIA BR-373");
  });

  it("endereço incompleto nomeia o campo e não inventa pino", () => {
    const r = avaliarCnefe(
      { logradouro: "RUA X", numero: "10", cidade: "" },
      [linha({ logradouro: "RUA X", numero: 10 })],
    );
    expect(r.decisao).toBe("sem_pino");
    expect(r.motivo).toBe("endereco_incompleto");
    expect(r.campos_faltando).toEqual(["cidade"]);
  });

  it("sem número de porta não há CNEFE: S/N fica para o manual", () => {
    const r = avaliarCnefe(
      { logradouro: "RUA X", numero: "S/N", cidade: "Canoinhas" },
      [linha({ logradouro: "RUA X", numero: 10 })],
    );
    expect(r.decisao).toBe("sem_pino");
    expect(r.motivo).toBe("numero_nao_porta");
    expect(r.candidato).toBeUndefined();
  });

  it("CEP desempata entre ruas tecnicamente próximas", () => {
    const r = avaliarCnefe(
      { logradouro: "RUA DAS ACACIAS", numero: "530", cidade: "Canoinhas", cep: "89460-000" },
      [
        linha({ logradouro: "RUA DAS ACACIAS", numero: 530, cep: "89200-000" }),
        linha({ logradouro: "RUA DAS ACACIAS", numero: 530, cep: "89460-164", latitude: -26.196 }),
      ],
    );
    expect(r.decisao).toBe("porta");
    expect(r.candidato?.cep).toBe("89460-164");
  });

  it("similaridade distingue rua de rua com qualificador", () => {
    expect(
      similaridadeDeTokens(
        canonizarLogradouro("RUA SAO JOSE"),
        canonizarLogradouro("RUA SAO JOSE OPERARIO"),
      ),
    ).toBeLessThan(0.8);
  });
});

describe("CNEFE em destinos com endereço em vírgulas", () => {
  it("consultaDeDestino lê cidade/UF/número do snapshot em vírgulas", () => {
    expect(
      consultaDeDestino({
        endereco: "RUA SAGY NAKED, 208, 208, VILA IGUAÇU, Prudentópolis/PR",
        numero: "208",
        cidade: "Prudentópolis",
        uf: "PR",
        cep: "84400000",
      }),
    ).toMatchObject({
      logradouro: "RUA SAGY NAKED",
      numero: "208",
      cidade: "Prudentópolis",
      uf: "PR",
    });
  });

  it("AVENIDA 7 DE SETEMBRO 893 casa AVENIDA SETE DE SETEMBRO 893", () => {
    const consulta = consultaDeDestino({
      endereco: "AVENIDA 7 DE SETEMBRO, 893, POSTO, 893, CENTRO, IMBITUVA/PR",
      numero: "893",
      cidade: "IMBITUVA",
      uf: "PR",
      cep: "84430000",
    });
    const r = avaliarCnefe(consulta, [
      linha({
        municipio: "Imbituva",
        logradouro: "AVENIDA SETE DE SETEMBRO",
        numero: 893,
        latitude: -25.2282143,
        longitude: -50.6144257,
      }),
    ]);
    expect(r.decisao).toBe("porta");
    expect(r.candidato?.latitude).toBe(-25.2282143);
  });
  it("as 5 portas da Carga 087 casam com o candidato CNEFE citado", () => {
    const casos = [
      {
        endereco: "RUA 7 DE SETEMBRO, 1067, 1067, CENTRO, Imbituva/PR",
        numero: "1067",
        cidade: "Imbituva",
        cnefe: { logradouro: "AVENIDA SETE DE SETEMBRO", numero: 1067, latitude: -25.2275848, longitude: -50.6157684 },
      },
      {
        endereco: "RUA SAGY NAKED, 208, 208, VILA IGUAÇU, Prudentópolis/PR",
        numero: "208",
        cidade: "Prudentópolis",
        cnefe: { logradouro: "RUA SAGY NAKED", numero: 208, latitude: -25.2029133, longitude: -50.9906769 },
      },
      {
        endereco: "RUA JACOB BRENNER, 243, 243, CENTRO, IMBITUVA/PR",
        numero: "243",
        cidade: "Imbituva",
        cnefe: { logradouro: "RUA JACOB BRENNER", numero: 243, latitude: -25.2299671, longitude: -50.6027222 },
      },
      {
        endereco: "RUA J J DE ALMEIDA, 200, CENTRO, IMBITUVA/SC",
        numero: "200",
        cidade: "Imbituva",
        cnefe: { logradouro: "RUA J J DE ALMEIDA", numero: 200, latitude: -25.2324562, longitude: -50.6017876 },
      },
      {
        endereco: "AVENIDA 7 DE SETEMBRO, 893, POSTO, 893, CENTRO, IMBITUVA/PR",
        numero: "893",
        cidade: "Imbituva",
        cnefe: { logradouro: "AVENIDA SETE DE SETEMBRO", numero: 893, latitude: -25.2282143, longitude: -50.6144257 },
      },
    ];
    for (const caso of casos) {
      const consulta = consultaDeDestino({ ...caso, uf: "PR", cep: "84430000" });
      const r = avaliarCnefe(consulta, [
        linha({ municipio: caso.cidade, ...caso.cnefe, cep: "84430000" }),
      ]);
      expect(r.decisao, caso.endereco).toBe("porta");
      expect(r.candidato?.latitude, caso.endereco).toBeCloseTo(caso.cnefe.latitude);
    }
  });
});

describe("patchCnefe — a precisão medida vai para a coluna", () => {
  it("porta grava geo_precisao_m do desvio do índice", () => {
    const patch = patchCnefe(
      linha({ logradouro: "RODOVIA SC-477", numero: 892, desvioM: 6 }),
      "2026-12-05T12:00:00.000Z",
    );
    expect(patch).toMatchObject({
      geo_status: "ok",
      geo_fonte: "cnefe",
      geo_precisao_m: 6,
      geo_em: "2026-12-05T12:00:00.000Z",
    });
  });

  it("sem desvio medido a coluna fica null, não zero", () => {
    const patch = patchCnefe(
      linha({ logradouro: "RUA X", numero: 1, desvioM: null }),
      "2026-12-05T12:00:00.000Z",
    );
    expect(patch.geo_precisao_m).toBeNull();
  });
});

describe("cnefePodeMelhorar — o que a varredura não toca", () => {
  it("manual e entrada marcada são intocáveis", () => {
    expect(cnefePodeMelhorar({ geo_fonte: "manual" })).toBe(false);
    expect(cnefePodeMelhorar({ geo_fonte: "entrada" })).toBe(false);
    expect(cnefePodeMelhorar({ geo_fonte: null, entrada_id: "0311" })).toBe(false);
  });

  it("ponto confirmado do Google (google:poi) não é sobrescrito pelo CNEFE", () => {
    expect(cnefePodeMelhorar({ geo_fonte: FONTE_POI_GOOGLE })).toBe(false);
    expect(cnefePodeMelhorar({ geo_fonte: "google:poi", entrada_id: null })).toBe(false);
  });

  it("nominatim:numero e cnefe já são porta", () => {
    expect(cnefePodeMelhorar({ geo_fonte: "nominatim:numero" })).toBe(false);
    expect(cnefePodeMelhorar({ geo_fonte: "cnefe" })).toBe(false);
  });

  it("idempotência: uma segunda execução não reprocessa quem já é cnefe", () => {
    expect(cnefePodeMelhorar({ geo_fonte: "cnefe", entrada_id: null })).toBe(false);
  });

  it("aproximado e vazio entram na varredura", () => {
    expect(cnefePodeMelhorar({ geo_fonte: "nominatim:rua" })).toBe(true);
    expect(cnefePodeMelhorar({ geo_fonte: "nominatim:cidade" })).toBe(true);
    expect(cnefePodeMelhorar({ geo_fonte: null })).toBe(true);
  });
});

describe("backfill CNEFE — trava de google:poi, entrada e manual", () => {
  it("travado reconhece manual, entrada, entrada_id e google:poi; aproximado não é travado", () => {
    expect(cnefeTravado({ geo_fonte: "manual" })).toBe(true);
    expect(cnefeTravado({ geo_fonte: "entrada" })).toBe(true);
    expect(cnefeTravado({ geo_fonte: FONTE_POI_GOOGLE })).toBe(true);
    expect(cnefeTravado({ geo_fonte: "google:poi" })).toBe(true);
    expect(cnefeTravado({ geo_fonte: null, entrada_id: "e1" })).toBe(true);
    expect(cnefeTravado({ geo_fonte: "nominatim:rua" })).toBe(false);
    expect(cnefeTravado({ geo_fonte: "cnefe" })).toBe(false);
    expect(cnefeTravado({ geo_fonte: null })).toBe(false);
  });

  it("jaEhPorta reconhece google:poi e as demais fontes confirmadas; rua/bairro/cidade não", () => {
    expect(cnefeJaEhPorta({ geo_fonte: FONTE_POI_GOOGLE })).toBe(true);
    expect(cnefeJaEhPorta({ geo_fonte: "manual" })).toBe(true);
    expect(cnefeJaEhPorta({ geo_fonte: "entrada" })).toBe(true);
    expect(cnefeJaEhPorta({ geo_fonte: "nominatim:numero" })).toBe(true);
    expect(cnefeJaEhPorta({ geo_fonte: "cnefe" })).toBe(true);
    expect(cnefeJaEhPorta({ geo_fonte: "nominatim:rua" })).toBe(false);
    expect(cnefeJaEhPorta({ geo_fonte: null })).toBe(false);
  });

  it("filtro do UPDATE grava só em null/aproximado e exclui manual, entrada e google:poi", () => {
    const filtro = filtroGeoFonteCnefe();
    expect(filtro).toBe(
      'geo_fonte.is.null,geo_fonte.not.in.("manual","entrada","google:poi")',
    );
    expect(filtro).toContain("google:poi");
    expect(filtro).not.toContain("nominatim:rua");
  });
});
