import { describe, expect, it } from "vitest";

import { resolverProvedor } from "@/lib/fiscal/provedor";
import { montarPayloadSped, type EmitenteSped, type ItemSped } from "@/lib/fiscal/sped-payload";
import {
  avulsaSchema,
  extrasFiscaisSchema,
  notaCreateSchema,
  type ExtrasFiscais,
} from "@/lib/schemas/fiscal";

/**
 * O CONTRATO SPED — cerca do ATT.txt F3 (fiscal via sidecar).
 *
 * Imposto presumido é crime fiscal: o que falta volta nomeando o campo.
 */
const EMITENTE: EmitenteSped = {
  serie: "1",
  natureza_operacao: "Venda",
  cfop_padrao: "5102",
  emitente_documento: "12345678000190",
  razao_social: "Água Sanitária do Zé LTDA",
  ie: "123456789",
  crt: "1",
  logradouro: "Rua A",
  numero_end: "100",
  bairro: "Centro",
  municipio: "São Paulo",
  codigo_municipio: "3550308",
  uf: "SP",
  cep: "01001000",
  ambiente: "homologacao",
  certificado_path: "/certs/empresa.pfx",
};

const ITEM: ItemSped = {
  codigo: "AG-5L",
  descricao: "Água Sanitária",
  ncm: "28289011",
  cfop: null,
  unidade: null,
  quantidade: 2,
  preco_cents: 5000,
  desconto_pct: 0,
};

const PEDIDO = { numero: 1, nome: "Mercado", documento: null, frete_cents: 0 };

/**
 * O caminho do certificado é DERIVADO da organização, não lido do emitente.
 *
 * O sidecar valida que `certificado_arquivo` está dentro de `/certs/`, e o
 * `certificado_path` guardado no banco é só o NOME do arquivo (é o que a tela
 * mostra). Com o certificado por organização, o nome não basta: o arquivo está
 * em `/certs/{organization_id}/certificado.pfx`.
 *
 * `montarPayloadSped` recebe a organização por isso — o segundo caminho de
 * `/certs/...` que o teste cobria vinha do `certificado_path` do emitente, e foi
 * justamente esse caminho que o sidecar recusaria.
 */
const ORG = "4bc721ce-157a-41b9-97ae-ba633650859c";
const CERT_DO_SIDECAR = `/certs/${ORG}/certificado.pfx`;

describe("montarPayloadSped", () => {
  it("monta quando está tudo presente", () => {
    const r = montarPayloadSped(EMITENTE, "senha", ORG, PEDIDO, [ITEM]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.payload.certificado_arquivo).toBe(CERT_DO_SIDECAR);
      expect((r.payload.itens[0] as { unidade: string }).unidade).toBe("UN");
    }
  });

  it("o emitente leva a RAZÃO SOCIAL no xNome — nunca o CNPJ", () => {
    // A 1ª NF-e real sairia com `35.233.142/0001-83` impresso no lugar do nome
    // da empresa, porque `razao` recebia `emitente_documento`. O nome existe no
    // cadastro da organização; é ele que vai ao DANFE.
    const r = montarPayloadSped(EMITENTE, "senha", ORG, PEDIDO, [ITEM]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.payload.config.razao).toBe("Água Sanitária do Zé LTDA");
      expect(r.payload.config.razao).not.toBe(EMITENTE.emitente_documento);
    }
  });

  it("sem razão social recusa — não imprime CNPJ como nome", () => {
    expect(
      montarPayloadSped({ ...EMITENTE, razao_social: null }, "s", ORG, PEDIDO, [ITEM]),
    ).toEqual({
      ok: false,
      falta: "Razão social do emitente (cadastro da organização)",
    });
    expect(
      montarPayloadSped({ ...EMITENTE, razao_social: "   " }, "s", ORG, PEDIDO, [ITEM]),
    ).toEqual({
      ok: false,
      falta: "Razão social do emitente (cadastro da organização)",
    });
  });

  it("nomeia o NCM ausente em vez de presumir", () => {
    const r = montarPayloadSped(EMITENTE, "senha", ORG, PEDIDO, [{ ...ITEM, ncm: null }]);
    expect(r).toEqual({ ok: false, falta: 'NCM do produto "Água Sanitária"' });
  });

  it("nomeia cada ausência na ordem de dependência", () => {
    expect(
      montarPayloadSped({ ...EMITENTE, emitente_documento: null }, "s", ORG, PEDIDO, [ITEM]),
    ).toEqual({
      ok: false,
      falta: "CNPJ do emitente (configuração fiscal)",
    });
    expect(
      montarPayloadSped({ ...EMITENTE, codigo_municipio: null }, "s", ORG, PEDIDO, [ITEM]),
    ).toEqual({
      ok: false,
      falta: "Código IBGE do município (configuração fiscal)",
    });
    expect(montarPayloadSped(EMITENTE, "", ORG, PEDIDO, [ITEM])).toEqual({
      ok: false,
      falta: "Senha do certificado",
    });
    expect(montarPayloadSped(EMITENTE, "s", ORG, PEDIDO, [])).toEqual({
      ok: false,
      falta: "Ao menos 1 item",
    });
  });

  it("nomeia o CPF/CNPJ que falta quando o endereço de entrega é enviado", () => {
    const entrega = {
      logradouro: "Av. Central",
      numero: "500",
      bairro: "Centro",
      municipio: "São Paulo",
      codigo_municipio: "3550308",
      uf: "SP",
      cep: "01001000",
    };
    const semDocumento = montarPayloadSped(EMITENTE, "senha", ORG, PEDIDO, [ITEM], { entrega });
    expect(semDocumento).toEqual({
      ok: false,
      falta: "CPF/CNPJ do destinatário para o local de entrega",
    });

    const comDocumento = montarPayloadSped(
      EMITENTE,
      "senha",
      ORG,
      { ...PEDIDO, documento: "12987654000100" },
      [ITEM],
      { entrega },
    );
    expect(comDocumento.ok).toBe(true);
    if (comDocumento.ok) {
      expect(comDocumento.payload.extras).toEqual({ entrega });
    }
  });

  it("sem extras deixa extras null — o sidecar usa o padrão", () => {
    const r = montarPayloadSped(EMITENTE, "senha", ORG, PEDIDO, [ITEM]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.payload.extras).toBeNull();
  });

  it("o ajuste da nota não vaza para o contrato do sidecar", () => {
    // `destinatario` e `itens` são a correção feita na tela (0295). Eles já
    // foram aplicados neste payload — o destinatário em `pedido`, os itens na
    // lista. Mandá-los adiante seria pedir ao emissor que entendesse um campo
    // que ele não conhece.
    const r = montarPayloadSped(
      EMITENTE,
      "senha",
      ORG,
      { ...PEDIDO, documento: "12987654000100" },
      [ITEM],
      {
        destinatario: { ie: "123456789" },
        itens: [
          {
            order_item_id: "11111111-1111-4111-8111-111111111111",
            ncm: "28289011",
          },
        ],
      },
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.payload.extras).toBeNull();
  });
});

describe("extrasFiscaisSchema", () => {
  const EXTRAS: ExtrasFiscais = {
    transporte: {
      modalidade_frete: "9",
      transportador: {
        nome: "Transportes X",
        documento: "12345678000190",
        ie: "123456789",
        endereco: "Rua B, 200",
        municipio: "São Paulo",
        uf: "SP",
      },
      volumes: { quantidade: 2, especie: "CAIXAS", peso_liquido_kg: 12.5, peso_bruto_kg: 13 },
    },
    cobranca: {
      forma_pagamento: "15",
      descricao: "Boleto bancário",
      parcelas: 3,
      primeiro_vencimento: "2026-10-20",
      dias_entre: 30,
    },
    adicionais: { informacoes_complementares: "Pedido 456", informacoes_fisco: "" },
    entrega: {
      logradouro: "Av. Central",
      numero: "500",
      bairro: "Centro",
      municipio: "São Paulo",
      codigo_municipio: "3550308",
      uf: "SP",
      cep: "01001000",
    },
  };

  it("aceita os quatro grupos e repassa sem transformar", () => {
    const r = extrasFiscaisSchema.safeParse(EXTRAS);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data).toEqual(EXTRAS);
  });

  it("devolução exige a chave da nota original", () => {
    const chave = "42261135233142000183550010000046341282750794";
    expect(extrasFiscaisSchema.safeParse({ finalidade: 4, ref_nfe: chave }).success).toBe(true);
    expect(extrasFiscaisSchema.safeParse({ finalidade: 4 }).success).toBe(false);
    expect(extrasFiscaisSchema.safeParse({ finalidade: 4, ref_nfe: "123" }).success).toBe(false);
  });

  it("finalidade fora de 1/4 é recusada", () => {
    expect(extrasFiscaisSchema.safeParse({ finalidade: 2 }).success).toBe(false);
  });

  it("modalidade de frete default é 9 (sem transportador)", () => {
    const r = extrasFiscaisSchema.safeParse({ transporte: {} });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data?.transporte?.modalidade_frete).toBe("9");
  });

  const recusa = (valor: unknown, campo: string) => {
    const r = extrasFiscaisSchema.safeParse(valor);
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.path.join(".")).toBe(campo);
  };

  it("nomeia o campo fora do leiaute", () => {
    recusa({ transporte: { modalidade_frete: "7" } }, "transporte.modalidade_frete");
    recusa({ cobranca: { forma_pagamento: "00" } }, "cobranca.forma_pagamento");
    recusa(
      { transporte: { transportador: { nome: "Transportes X", documento: "123456789012" } } },
      "transporte.transportador.documento",
    );
    recusa(
      {
        entrega: {
          logradouro: "Rua A",
          bairro: "Centro",
          municipio: "SP",
          uf: "SP",
          cep: "01001000",
        },
      },
      "entrega.numero",
    );
    recusa(
      { adicionais: { informacoes_complementares: "x".repeat(5001) } },
      "adicionais.informacoes_complementares",
    );
    recusa({ transporte: { volumes: { quantidade: 0 } } }, "transporte.volumes.quantidade");
  });

  it("parcelas a prazo exigem 1º vencimento e dias entre parcelas", () => {
    recusa(
      { cobranca: { forma_pagamento: "15", parcelas: 3, dias_entre: 30 } },
      "cobranca.primeiro_vencimento",
    );
    recusa(
      { cobranca: { forma_pagamento: "15", parcelas: 3, primeiro_vencimento: "2026-10-20" } },
      "cobranca.dias_entre",
    );
    recusa(
      {
        cobranca: {
          forma_pagamento: "15",
          parcelas: 3,
          primeiro_vencimento: "2026-10-20",
          dias_entre: 400,
        },
      },
      "cobranca.dias_entre",
    );
    recusa({ cobranca: { forma_pagamento: "15", parcelas: 121 } }, "cobranca.parcelas");
  });

  it("tPag 99 exige descrição — mas cartão não pede tpIntegra", () => {
    recusa(
      { cobranca: { forma_pagamento: "99", parcelas: 1, dias_entre: 0 } },
      "cobranca.descricao",
    );
    // descrição vazia não é "sem descrição": min(2) recusa antes do Zod chegar no superRefine
    recusa(
      { cobranca: { forma_pagamento: "03", descricao: "", parcelas: 1, dias_entre: 0 } },
      "cobranca.descricao",
    );
    const r = extrasFiscaisSchema.safeParse({
      cobranca: { forma_pagamento: "03", parcelas: 1, dias_entre: 0 },
    });
    expect(r.success).toBe(true);
  });
});

describe("avulsa — nome longo não bloqueia a emissão", () => {
  const item = {
    descricao: "Pão",
    ncm: "19059090",
    quantidade: 1,
    preco_cents: 1000,
    desconto_pct: 0,
  };

  it("121 caracteres passam; o corte em 60 é do XML, não do contrato", () => {
    const nome = "A".repeat(121);
    const r = avulsaSchema.safeParse({ cliente_nome: nome, itens: [item] });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.cliente_nome).toBe(nome);
  });

  it("200 é o teto do CRM, com mensagem em português", () => {
    const ok = avulsaSchema.safeParse({ cliente_nome: "A".repeat(200), itens: [item] });
    expect(ok.success).toBe(true);

    const recusado = avulsaSchema.safeParse({ cliente_nome: "A".repeat(201), itens: [item] });
    expect(recusado.success).toBe(false);
    if (!recusado.success) {
      expect(recusado.error.issues[0]?.message).toBe("Nome do cliente: máximo 200 caracteres");
      expect(recusado.error.issues[0]?.message).not.toMatch(/Too big|expected string/i);
    }
  });

  it("NCM com 7 dígitos nomeia o campo em português", () => {
    const r = extrasFiscaisSchema.safeParse({
      avulsa: { cliente_nome: "Cliente", itens: [{ ...item, ncm: "1234567" }] },
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues[0]?.message).toBe("NCM tem 8 dígitos");
      expect(r.error.issues[0]?.message).not.toMatch(/Too big|expected string|Invalid/i);
    }
  });

  it("o mesmo payload cheio passa no contrato da emissão e no da pré-validação", () => {
    const payload = {
      extras: {
        avulsa: {
          cliente_nome: "A".repeat(121),
          cliente_documento: "42040906991",
          contato_id: null,
          frete_cents: 0,
          itens: [{ ...item }],
        },
      },
    };
    expect(notaCreateSchema.safeParse(payload).success).toBe(true);
    // /api/v1/invoices/validar lê `extrasFiscaisSchema`; a emissão, o
    // `notaCreateSchema`. O mesmo objeto tem de passar nos dois.
    expect(extrasFiscaisSchema.safeParse(payload.extras).success).toBe(true);
  });
});

describe("mensagens dos campos de texto", () => {
  type Def = {
    type?: string;
    shape?: Record<string, unknown>;
    innerType?: unknown;
    element?: unknown;
    options?: unknown[];
    checks?: Array<{
      _zod?: {
        def?: {
          check?: string;
          error?: (issue: unknown) => string;
          minimum?: number;
          maximum?: number;
          length?: number;
          format?: string;
        };
      };
    }>;
  };

  function defDe(schema: unknown): Def | undefined {
    return (schema as { _zod?: { def?: Def } })._zod?.def;
  }

  function varrer(
    schema: unknown,
    path: string,
    vistos: Set<unknown>,
    achados: Array<{ path: string; check: string; mensagem: string }>,
  ) {
    if (!schema || typeof schema !== "object" || vistos.has(schema)) return;
    vistos.add(schema);
    const def = defDe(schema);
    if (!def) return;

    if (def.type === "object") {
      for (const [chave, filho] of Object.entries(def.shape ?? {})) {
        varrer(filho, path ? `${path}.${chave}` : chave, vistos, achados);
      }
      return;
    }
    if (["optional", "nullable", "default", "readonly"].includes(def.type ?? "")) {
      varrer(def.innerType, path, vistos, achados);
      return;
    }
    if (def.type === "array") {
      varrer(def.element, path ? `${path}[]` : "[]", vistos, achados);
      return;
    }
    if (def.type === "union") {
      for (const opcao of def.options ?? []) varrer(opcao, path, vistos, achados);
      return;
    }
    if (def.type === "pipe") {
      const pipe = def as unknown as { in?: unknown; out?: unknown };
      varrer(pipe.in, path, vistos, achados);
      varrer(pipe.out, path, vistos, achados);
      return;
    }
    if (def.type !== "string") return;

    for (const check of def.checks ?? []) {
      const c = check._zod?.def;
      if (!c?.check) continue;
      if (!["min_length", "max_length", "string_format", "length_equals"].includes(c.check)) {
        continue;
      }
      const mensagem = c.error?.({});
      achados.push({ path, check: c.check, mensagem: mensagem ?? "" });
    }
  }

  function mensagensDe(schema: unknown) {
    const achados: Array<{ path: string; check: string; mensagem: string }> = [];
    varrer(schema, "", new Set(), achados);
    return achados;
  }

  it("nenhum limite de texto fica com a mensagem padrão do Zod", () => {
    const achados = [
      ...mensagensDe(extrasFiscaisSchema),
      ...mensagensDe(avulsaSchema),
    ];
    // Trava a premissa: se o walker deixar de achar os checks, o teste não
    // passa vazio.
    expect(achados.length).toBeGreaterThan(25);

    const semMensagem = achados.filter(
      (a) =>
        !a.mensagem ||
        /Too (big|small)|expected (string|number|array)|Invalid (input|uuid|string|enum)/i.test(
          a.mensagem,
        ),
    );
    expect(semMensagem).toEqual([]);
  });

  it("os campos citados na tela têm a mensagem que o operador lê", () => {
    const porCampo = Object.fromEntries(
      mensagensDe(extrasFiscaisSchema).map((a) => [a.path, a.mensagem]),
    );
    expect(porCampo["transporte.transportador.endereco"]).toBe(
      "Endereço do transportador: máximo 60 caracteres",
    );
    expect(porCampo["transporte.transportador.municipio"]).toBe(
      "Município do transportador: máximo 60 caracteres",
    );
    expect(porCampo["transporte.volumes.especie"]).toBe(
      "Espécie do volume: máximo 60 caracteres",
    );
    expect(porCampo["transporte.volumes.marca"]).toBe("Marca do volume: máximo 60 caracteres");
    expect(porCampo["transporte.volumes.numeracao"]).toBe(
      "Numeração do volume: máximo 60 caracteres",
    );
    expect(porCampo["cobranca.descricao"]).toBe(
      "Descrição da forma de pagamento: máximo 60 caracteres",
    );
    expect(porCampo["entrega.complemento"]).toBe(
      "Complemento do endereço de entrega: máximo 60 caracteres",
    );
    expect(porCampo["avulsa.cliente_nome"]).toBe(
      "Nome do cliente: máximo 200 caracteres",
    );
  });
});

describe("resolverProvedor", () => {
  it("default é stub, mesmo com sidecar no ar", () => {
    process.env.FISCAL_SIDECAR_URL = "http://fiscal:8080";
    process.env.FISCAL_SIDECAR_SECRET = "x";
    expect(resolverProvedor({ provedor: "stub" })).toBe("stub");
    expect(resolverProvedor({ provedor: null })).toBe("stub");
    delete process.env.FISCAL_SIDECAR_URL;
    delete process.env.FISCAL_SIDECAR_SECRET;
  });

  it("spednfe sem sidecar cai no stub — nunca em emissão pela metade", () => {
    delete process.env.FISCAL_SIDECAR_URL;
    delete process.env.FISCAL_SIDECAR_SECRET;
    expect(resolverProvedor({ provedor: "spednfe" })).toBe("stub");
  });

  it("spednfe com config + sidecar vai ao sidecar", () => {
    process.env.FISCAL_SIDECAR_URL = "http://fiscal:8080";
    process.env.FISCAL_SIDECAR_SECRET = "x";
    expect(resolverProvedor({ provedor: "spednfe" })).toBe("spednfe");
    delete process.env.FISCAL_SIDECAR_URL;
    delete process.env.FISCAL_SIDECAR_SECRET;
  });
});
