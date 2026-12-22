import { describe, expect, it } from "vitest";

import tabela from "./municipios-ibge.json";
import { municipioIbge, normalizarMunicipio } from "./municipio-ibge";

/**
 * A tabela é dado oficial do IBGE (5.571 municípios, baixado em 2026-11-03).
 * O que se testa aqui é a RESOLUÇÃO — o cadastro escreve cidade de vários
 * jeitos e o `cMun` da NF-e é um só. Errar o município é rejeição na SEFAZ.
 */
describe("normalizarMunicipio", () => {
  it("tira acento, caixa e espaço repetido", () => {
    expect(normalizarMunicipio("  São   Bento do Sul ")).toBe("SAO BENTO DO SUL");
    expect(normalizarMunicipio("Mafra")).toBe("MAFRA");
  });
});

describe("municipioIbge", () => {
  it("resolve a cidade com UF no código de 7 dígitos e no nome oficial", () => {
    expect(municipioIbge("Mafra", "SC")).toEqual({ codigo: "4210100", nome: "Mafra", uf: "SC" });
    expect(municipioIbge("Canoinhas", "sc")).toEqual({
      codigo: "4203808",
      nome: "Canoinhas",
      uf: "SC",
    });
  });

  it("aceita o cadastro como ele vem: maiúsculo, com acento e com estado depois da vírgula", () => {
    const esperado = { codigo: "4215802", nome: "São Bento do Sul", uf: "SC" };
    expect(municipioIbge("SÃO BENTO DO SUL", "SC")).toEqual(esperado);
    expect(municipioIbge("Sao Bento do Sul", "SC")).toEqual(esperado);
    // "Mafra, Santa Catarina" — o estado escrito por extenso não é lido como UF,
    // mas a cidade antes da vírgula resolve.
    expect(municipioIbge("Mafra, Santa Catarina", null)).toEqual({
      codigo: "4210100",
      nome: "Mafra",
      uf: "SC",
    });
  });

  it("estado escrito por extenso depois da vírgula vira UF", () => {
    // Medido nesta instalação: o Mercos grava "Cidade, Estado" e deixa a UF
    // vazia. Sem ler o estado, "Irati" ficava ambíguo (PR e SC) e a emissão
    // pedia uma UF que o cadastro já tinha escrito.
    expect(municipioIbge("Irati, Paraná", null)).toEqual({
      codigo: "4110706",
      nome: "Irati",
      uf: "PR",
    });
    expect(municipioIbge("Canoinhas, Santa Catarina", "")?.codigo).toBe("4203808");
    // UF declarada vence o texto: Canoinhas só existe em SC, então com UF "PR"
    // não resolve — em vez de aceitar um par cidade/UF que a SEFAZ recusaria.
    expect(municipioIbge("Canoinhas, Santa Catarina", "PR")).toBeNull();
  });

  it("sem UF só resolve quando o nome é único no país", () => {
    expect(municipioIbge("Canoinhas", null)?.codigo).toBe("4203808");
    expect(municipioIbge("Canoinhas", "")?.codigo).toBe("4203808");
  });

  it("sem UF e com homônimo devolve null — não escolhe no chute", () => {
    // Bom Jesus existe em PI, RN, RS e SC; escolher um seria rejeição na SEFAZ.
    expect(municipioIbge("Bom Jesus", null)).toBeNull();
    expect(municipioIbge("Bom Jesus", "RS")?.codigo).toBe("4302303");
  });

  it("nome colado na mesma UF resolve só com casamento único ('majorvieira'/SC → MAJOR VIEIRA/SC)", () => {
    expect(municipioIbge("majorvieira", "SC")).toEqual({
      codigo: "4210308",
      nome: "Major Vieira",
      uf: "SC",
    });
    expect(municipioIbge("Majorvieira", "sc")).toEqual({
      codigo: "4210308",
      nome: "Major Vieira",
      uf: "SC",
    });
    // Só na MESMA UF: não troca a UF do cadastro nem resolve sem UF.
    expect(municipioIbge("majorvieira", "PR")).toBeNull();
    expect(municipioIbge("majorvieira", null)).toBeNull();
    // "Rio Negro" existe em PR e MS, não em SC: mesmo colado, não inventa UF.
    expect(municipioIbge("rio negro", "SC")).toBeNull();
    expect(municipioIbge("rionegro", "SC")).toBeNull();
    expect(municipioIbge("rio negro", null)).toBeNull();
    expect(municipioIbge("rio negro", "PR")).toEqual({
      codigo: "4122305",
      nome: "Rio Negro",
      uf: "PR",
    });
  });

  it("homônimos Irati e Palmeira continuam separados por UF", () => {
    expect(municipioIbge("Irati", "PR")?.codigo).toBe("4110706");
    expect(municipioIbge("Irati", "SC")?.codigo).toBe("4207858");
    expect(municipioIbge("Palmeira", "PR")?.codigo).toBe("4117701");
    expect(municipioIbge("Palmeira", "SC")?.codigo).toBe("4212056");
  });

  it("nenhum nome distinto colide ao tirar o espaço dentro da mesma UF (guarda do fallback)", () => {
    const porUfSemEspaco = new Map<string, Set<string>>();
    for (const chave of Object.keys(tabela)) {
      const [nome, uf] = chave.split("/");
      if (!nome || !uf) continue;
      const k = `${uf}|${nome.replace(/ /g, "")}`;
      const nomes = porUfSemEspaco.get(k) ?? new Set<string>();
      nomes.add(nome);
      porUfSemEspaco.set(k, nomes);
    }
    const colisoes = [...porUfSemEspaco.entries()]
      .filter(([, nomes]) => nomes.size > 1)
      .map(([k, nomes]) => `${k}: ${[...nomes].sort().join(" × ")}`);
    expect(colisoes).toEqual([]);
    // A chave do caso real existe e é única.
    expect(porUfSemEspaco.get("SC|MAJORVIEIRA")?.size).toBe(1);
  });

  it("cidade desconhecida, vazia ou UF inválida devolve null", () => {
    expect(municipioIbge("Cidade Que Não Existe", "SC")).toBeNull();
    expect(municipioIbge("", "SC")).toBeNull();
    expect(municipioIbge(null, "SC")).toBeNull();
    expect(municipioIbge("Mafra", "XX")).toBeNull();
  });

  it("a tabela cobre os 5.571 municípios do IBGE", () => {
    // Guarda contra JSON truncado na regeneração: o serviço devolve 5.571.
    expect(Object.keys(tabela)).toHaveLength(5571);
  });
});
