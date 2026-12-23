/**
 * S3-B — telas do RTC/IBS-CBS (#1248).
 *
 * Cobre o que o operador vê e o que a rota recebe:
 *  - ativação incompleta bloqueada e com o que falta nomeado (prova negativa:
 *    sem o disabled o clique dispararia o PUT);
 *  - 422 do servidor exibido sem sucesso fingido;
 *  - salvar com "Não configurado" preserva os campos;
 *  - preview ao vivo com a mesma conta do servidor + PUT estrito sem campos
 *    calculados;
 *  - Buscar na Receita indisponível não inventa número;
 *  - produto: herança do padrão, opções de cAtivSN sem serviço, redução só no
 *    regular, aviso do 90 com 000001, aviso do NCM 9619 e status do servidor.
 */
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/lib/api/client", () => ({ apiClient: apiMock }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({ nexusToast: toastMock }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { ApiError } from "@/lib/api/types";
import type { ConfigFiscalSalva } from "@/lib/schemas/fiscal";
import type { Categoria } from "@/lib/schemas/precos";

import { ConfigFiscal } from "@/app/app/notas/_components/ConfigFiscal";
import { RtcFiscal } from "@/app/app/notas/_components/RtcFiscal";
import {
  CATIVSN_NA_TELA,
  MENSAGEM_CATIVSN_90,
  RTC_CONFIG_VAZIA,
  type LinhaAliquotaRtc,
  type ProntidaoRtc,
  type RtcConfigForm,
} from "@/app/app/notas/_components/rtc-referencia";
import {
  FichaDoProduto,
  RASCUNHO_VAZIO,
  type PadraoRtcEmpresa,
  type Rascunho,
  type StatusRtcProduto,
} from "@/app/app/products/_ficha";
import { doRascunho } from "@/app/app/products/_client";

const TEXTOS = {
  titulo: "Notas fiscais",
  subtitulo: "",
  emitir: "Emitir",
  subtituloEmitir: "",
  escolherPedido: "",
  selecione: "",
  notas: "",
  vazias: "",
  semFaturados: "",
  semConfig: "",
  config: "Configuração",
  serie: "",
  natureza: "",
  cfop: "",
  documento: "",
  salvarConfig: "Salvar configuração",
  cancelar: "",
  motivo: "",
  reemitir: "",
  timeline: "",
  baixarXml: "",
  verDanfe: "",
  verPedido: "",
  enfileirada: "",
  detalhe: "",
  pendencias: "",
  fila: "",
  tentativa: "",
  semNumero: "",
  logradouro: "",
  numeroEnd: "",
  bairro: "",
  municipio: "",
  codMun: "",
  ambiente: "",
  homologacao: "",
  producao: "",
  provedorFiscal: "",
  provedorStub: "",
  provedorSped: "",
  certPath: "",
  certSenha: "",
  certSenhaVazia: "",
  total: "",
  venda: "",
  devolucao: "",
  incluiDevolucao: "",
  devolveA: "",
  valor: "",
  autorizadas: "",
  pendentes: "",
  comErro: "",
  pendente: "",
  emitindo: "",
  autorizada: "",
  denegada: "",
  cancelada: "",
  erro: "",
  todos: "",
  data: "",
  colunaDoc: "",
  chaveAcesso: "",
  status: "",
  acoes: "",
  protocolo: "",
  provedor: "",
  retornoSefaz: "",
  buscarNota: "",
  nenhumaNotaEncontrada: "",
  limparFiltros: "",
  emitente: "Emitente",
  enderecoEmitente: "Endereço",
  emissaoSefaz: "Emissão",
  certificado: "Certificado",
  avisoHomologacao: "",
  operacao: "",
  pessoa: "",
  numNota: "",
  valorTotal: "",
  esteAno: "",
  esteMes: "",
  ultimos30: "",
  tudo: "",
  filtrandoPor: "",
  exportarCsv: "",
  exportaXmls: "",
  cartaCorrecao: "",
  correcao: "",
  dicaCorrecao: "",
  registrarCarta: "",
  registradaLocal: "",
  inutilizarNum: "",
  inutilizarFaixa: "",
  notasInutilizadas: "",
  nenhumaInutilizacao: "",
  faixa: "",
  numInicial: "",
  numFinal: "",
  motivoSimples: "",
  dicaMotivo: "",
  ibpt: "",
  semIbpt: "",
  sped: "",
  cfopsEq: "",
  nenhumaEquiv: "",
  novaEquiv: "",
  origem: "",
  destino: "",
  apagar: "",
  editar: "",
  salvar: "",
  cancelarBtn: "",
  ano: "",
  mes: "",
  gerarArquivo: "",
  rascunhoPva: "",
  baixarArquivo: "",
  oQueFalta: "",
  itensLabel: "",
  linhasLabel: "",
  manutencao: "",
  filaVazia: "",
  proxTentativa: "",
  acoesFiscais: "",
  entradas: "",
  buscarSefaz: "",
  nenhumaEntrada: "",
  manifestar: "",
  manifestadaOk: "",
  importarEntrada: "",
  importadaOk: "",
  ignorarEntrada: "",
  ignoradaOk: "",
  fornecedor: "",
  duplicatas: "",
  contasPagar: "",
  aguardarSefaz: "",
  semXmlEntrada: "",
  transmitida: "",
  registrada: "",
  processando: "",
  concluido: "",
  cliente: "",
  buscarCliente: "",
  clienteAvulso: "",
  modelo: "",
  modeloNfe: "",
  modeloNfce: "",
  retransmitir: "",
  retransmitidoOk: "",
  inutilizaNota: "",
  numPuladas: "",
  cartasCorrecao: "",
  nenhumaCarta: "",
  sequencia: "",
  buscarCarta: "",
  importarXmls: "",
  importarXmlsAjuda: "",
  importarXmlsNsu: "",
  escolherXmls: "",
  ncm: "",
  ex: "",
  consultarIbpt: "",
  importarIbpt: "",
  importadaOkIbpt: "",
  semArquivoIbpt: "",
  ncmInvalido: "",
  nenhumaLinhaIbpt: "",
  impostoAproximado: "",
  vigencia: "",
  fonte: "",
  nacional: "",
  importado: "",
  estadual: "",
  municipal: "",
} as const;

const CONFIG_BASE: ConfigFiscalSalva = {
  serie: "1",
  proximo_numero: 1942,
  natureza_operacao: "Venda de mercadoria",
  cfop_padrao: "5102",
  emitente_documento: "11222333000181",
  ie: "123456789",
  crt: "1",
  logradouro: "Rua das Nações",
  numero_end: "1000",
  bairro: "Centro",
  municipio: "Mafra",
  codigo_municipio: "4209102",
  uf: "SC",
  cep: "89300000",
  ambiente: "homologacao",
  provedor: "stub",
  certificado_path: null,
  certificado_presente: false,
  entrada_ativa: false,
  frequencia_minutos: 60,
  manifestacao_automatica: false,
  rtc_modo: null,
  rtc_cativsn: "01",
  rtc_cst: "000",
  rtc_cclass_trib: "000001",
  rtc_p_ibs_uf: null,
  rtc_p_ibs_mun: null,
  rtc_p_cbs: null,
};

const PRONTIDAO_OK: ProntidaoRtc = {
  ok: true,
  competencia_alvo: "2027-01-01",
  rtc_configurado: false,
  modo: null,
  pendencias_org: [],
  aliquota: {
    competencia: "2027-01-01",
    necessaria: true,
    presente: true,
    p_ibs_sn: 0.0161,
    p_cbs_sn: 1.4487,
  },
  produtos_ativos: 2,
  produtos_pendentes: [],
};

const PRONTIDAO_PENDENTE: ProntidaoRtc = {
  ok: false,
  competencia_alvo: "2027-01-01",
  rtc_configurado: false,
  modo: null,
  pendencias_org: [
    { campo: "rtc_cst", motivo: "Informe o CST do IBS/CBS (3 dígitos)." },
  ],
  aliquota: {
    competencia: "2027-01-01",
    necessaria: true,
    presente: false,
    p_ibs_sn: null,
    p_cbs_sn: null,
  },
  produtos_ativos: 12,
  produtos_pendentes: [
    {
      id: "p-1",
      codigo: "SABAO-1",
      nome: "Sabão em barra",
      ncm: "34011900",
      cst_efetivo: null,
      cclass_trib_efetivo: null,
      cativsn_efetivo: null,
      classificacao_ncm: { cst: "200", cclassTrib: "200035", reducao: 60 },
      pendencias: [{ campo: "cst_ibscbs", motivo: "Produto ativo sem CST/cClassTrib efetivo." }],
    },
  ],
};

const LINHA_ALIQUOTA: LinhaAliquotaRtc = {
  competencia: "2027-01-01",
  aliquota_das: 9.45,
  anexo: 1,
  faixa: 1,
  p_ibs_partilha: 0.17,
  p_cbs_partilha: 15.33,
  p_ibs_sn: 0.0161,
  p_cbs_sn: 1.4487,
  memoria_calculo:
    "9.45% × 0.17% = 0.0161% (IBS); 9.45% × 15.33% = 1.4487% (CBS) Anexo 1, faixa 1",
  fonte: "manual",
  observacao: "RBT12 informado pela contadora",
  created_at: "2026-12-17T12:00:00.000Z",
  updated_at: "2026-12-17T12:00:00.000Z",
};

const PADRAO_EMPRESA: PadraoRtcEmpresa = {
  modo: "simples",
  cst: "000",
  cclassTrib: "000001",
  cativsn: "01",
};

const CATEGORIAS: Categoria[] = [];

function configurarApi(opcoes: {
  prontidao?: ProntidaoRtc;
  aliquotas?: LinhaAliquotaRtc[];
  aliquotasDepois?: LinhaAliquotaRtc[];
} = {}) {
  let leuAliquotas = 0;
  apiMock.get.mockImplementation((url: string) => {
    if (url.includes("/fiscal-rtc/prontidao")) {
      return Promise.resolve({ data: opcoes.prontidao ?? PRONTIDAO_OK });
    }
    if (url.includes("/fiscal-rtc-aliquotas")) {
      const lista =
        leuAliquotas > 0 && opcoes.aliquotasDepois
          ? opcoes.aliquotasDepois
          : (opcoes.aliquotas ?? []);
      leuAliquotas += 1;
      return Promise.resolve({ data: lista });
    }
    return Promise.resolve({ data: null });
  });
}

function WrapperRtc({
  inicial,
  onAtivar,
  erroServidor,
}: {
  inicial: RtcConfigForm;
  onAtivar?: () => Promise<unknown>;
  erroServidor?: string | null;
}) {
  const [valor, setValor] = React.useState<RtcConfigForm>(inicial);
  return (
    <RtcFiscal
      valor={valor}
      aoMudar={(patch) => setValor((atual) => ({ ...atual, ...patch }))}
      aoAtivarRtc={onAtivar ?? (async () => ({ ok: true }))}
      salvando={false}
      erroServidor={erroServidor ?? null}
      versao={0}
    />
  );
}

function MontarRtc({
  inicial = {
    modo: "simples",
    cativsn: "01",
    cst: "000",
    cclassTrib: "000001",
    pIbsUf: "",
    pIbsMun: "",
    pCbs: "",
  },
  onAtivar,
  erroServidor,
}: {
  inicial?: RtcConfigForm;
  onAtivar?: () => Promise<unknown>;
  erroServidor?: string | null;
} = {}) {
  return render(
    <WrapperRtc inicial={inicial} onAtivar={onAtivar} erroServidor={erroServidor} />,
  );
}

beforeEach(() => {
  apiMock.get.mockReset();
  apiMock.put.mockReset();
  apiMock.post.mockReset();
  apiMock.patch.mockReset();
  apiMock.delete.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  toastMock.warning.mockReset();
  toastMock.info.mockReset();
});

afterEach(cleanup);

describe("RTC/IBS-CBS — ativação e prontidão", () => {
  it("bloqueia a ativação enquanto há pendência e nomeia o que falta (inclui o link do produto)", async () => {
    configurarApi({ prontidao: PRONTIDAO_PENDENTE, aliquotas: [] });
    const onAtivar = vi.fn().mockResolvedValue({ ok: true });
    MontarRtc({ onAtivar });

    const botao = screen.getByTestId("rtc-ativar");
    await waitFor(() => expect(screen.queryByText("Carregando pendências…")).toBeNull());
    expect(botao).toBeDisabled();

    const pendencias = screen.getByTestId("rtc-pendencias");
    expect(pendencias).toHaveTextContent("Informe o CST do IBS/CBS (3 dígitos).");
    expect(pendencias).toHaveTextContent("Sabão em barra");
    expect(pendencias).toHaveTextContent("Produto ativo sem CST/cClassTrib efetivo.");
    expect(pendencias).toHaveTextContent("Alíquota efetiva do Simples de 01/2027 ainda não cadastrada.");
    const link = within(pendencias).getByRole("link", { name: "Sabão em barra" });
    expect(link).toHaveAttribute("href", "/app/products?busca=SABAO-1");

    // Prova negativa: mesmo forçando o clique no botão desabilitado, nenhum
    // PUT sai. Se a guarda de disabled sumir, o clique chama aoAtivarRtc e o
    // teste quebra.
    fireEvent.click(botao);
    expect(onAtivar).not.toHaveBeenCalled();
  });

  it("mostra os avisos de revisão da prontidão sem bloquear a ativação", async () => {
    configurarApi({
      prontidao: {
        ...PRONTIDAO_OK,
        avisos: [
          {
            produto_id: "p-9",
            codigo: "FRALDA-1",
            nome: "Fralda",
            ncm: "96190000",
            mensagem:
              "NCM 9619.00.00 depende da descrição (fraldas 200035 x absorventes 200013); revisar.",
          },
        ],
      },
      aliquotas: [LINHA_ALIQUOTA],
    });
    MontarRtc();
    await waitFor(() => expect(screen.queryByText("Carregando pendências…")).toBeNull());
    const avisos = screen.getByTestId("rtc-avisos-prontidao");
    expect(avisos).toHaveTextContent("Fralda · NCM 96190000");
    expect(avisos).toHaveTextContent("200035 x absorventes 200013");
    expect(screen.getByTestId("rtc-ativar")).not.toBeDisabled();
  });

  it("exibe o 422 do servidor sem fingir sucesso e sem alterar o estado", async () => {
    configurarApi({ prontidao: PRONTIDAO_OK, aliquotas: [LINHA_ALIQUOTA] });
    apiMock.put.mockRejectedValue(
      new ApiError(
        422,
        "validation_failed",
        {
          fieldErrors: { rtc_cst: ["Informe o CST do IBS/CBS (3 dígitos)."] },
          prontidao: {
            ...PRONTIDAO_PENDENTE,
            pendencias_org: [{ campo: "rtc_cst", motivo: "Informe o CST do IBS/CBS (3 dígitos)." }],
          },
        },
        "req-1",
        "Não foi possível ativar o RTC: há pendências na configuração.",
      ),
    );
    render(
      <ConfigFiscal
        configInicial={{ ...CONFIG_BASE, rtc_modo: "simples" }}
        textos={TEXTOS as never}
      />,
    );

    const botao = screen.getByTestId("rtc-ativar");
    await waitFor(() => expect(botao).not.toBeDisabled());
    fireEvent.click(botao);

    const erro = await screen.findByTestId("rtc-erro-servidor");
    expect(erro).toHaveTextContent("Não foi possível ativar o RTC: há pendências na configuração.");
    expect(erro).toHaveTextContent("rtc_cst: Informe o CST do IBS/CBS (3 dígitos).");
    expect(erro).toHaveTextContent(
      "Sabão em barra (SABAO-1): Produto ativo sem CST/cClassTrib efetivo.",
    );
    expect(toastMock.success).not.toHaveBeenCalledWith("RTC ativado");
    expect(apiMock.put).toHaveBeenCalledTimes(1);
    const [, corpo] = apiMock.put.mock.calls[0] as [string, Record<string, unknown>];
    expect(corpo.rtc_modo).toBe("simples");
    expect(corpo.rtc_cst).toBe("000");
  });

  it("mantém a ativação bloqueada quando falta a linha da competência alvo, mesmo com prontidão salva em modo não configurado", async () => {
    configurarApi({
      prontidao: {
        ...PRONTIDAO_OK,
        pendencias_org: [{ campo: "rtc_modo", motivo: "Escolha o modo do IBS/CBS." }],
        aliquota: {
          competencia: "2027-01-01",
          necessaria: false,
          presente: false,
          p_ibs_sn: null,
          p_cbs_sn: null,
        },
      },
      aliquotas: [],
    });
    const onAtivar = vi.fn().mockResolvedValue({ ok: true });
    MontarRtc({ onAtivar });
    await waitFor(() => expect(screen.queryByText("Carregando pendências…")).toBeNull());
    await waitFor(() => expect(screen.getByTestId("rtc-pendencia-aliquota")).toBeInTheDocument());
    const botao = screen.getByTestId("rtc-ativar");
    expect(botao).toBeDisabled();
    fireEvent.click(botao);
    expect(onAtivar).not.toHaveBeenCalled();
  });

  it("permite salvar com modo Não configurado mantendo os campos para depois", async () => {
    configurarApi({ prontidao: PRONTIDAO_PENDENTE, aliquotas: [] });
    apiMock.put.mockResolvedValue({ data: CONFIG_BASE });
    render(
      <ConfigFiscal
        configInicial={{ ...CONFIG_BASE, rtc_modo: null }}
        textos={TEXTOS as never}
      />,
    );
    await waitFor(() => expect(screen.queryByText("Carregando pendências…")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Salvar configuração" }));
    await waitFor(() => expect(apiMock.put).toHaveBeenCalledTimes(1));
    const [, corpo] = apiMock.put.mock.calls[0] as [string, Record<string, unknown>];
    expect(corpo.rtc_modo).toBeNull();
    expect(corpo.rtc_cativsn).toBe("01");
    expect(corpo.rtc_cst).toBe("000");
    expect(corpo.rtc_cclass_trib).toBe("000001");
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("Configuração salva"));
  });

  it("oferece só cAtivSN de mercadoria (01 a 04) e 90, e avisa do 90 com o padrão 000001", async () => {
    configurarApi({ prontidao: PRONTIDAO_OK, aliquotas: [] });
    MontarRtc();
    await waitFor(() => expect(screen.queryByText("Carregando pendências…")).toBeNull());

    const select = screen.getByTestId("rtc-cativsn") as HTMLSelectElement;
    const valores = [...select.options].map((o) => o.value);
    expect(valores).toEqual(["", ...CATIVSN_NA_TELA]);
    expect(valores).toEqual(["", "01", "02", "03", "04", "90"]);

    fireEvent.change(select, { target: { value: "90" } });
    const aviso = screen.getByTestId("rtc-aviso-cativsn-90");
    expect(aviso).toHaveTextContent(MENSAGEM_CATIVSN_90);
    expect(aviso).toHaveTextContent("000001");
    expect(aviso).toHaveTextContent("VSN-023");
    // 90 + 000001 não pode ativar: o botão fica bloqueado e explica.
    expect(screen.getByTestId("rtc-ativar")).toBeDisabled();
  });

  it("explica que o Simples puro não aplica redutor de 60% no 200035 e mostra os limites do CRT 1", async () => {
    configurarApi({ prontidao: PRONTIDAO_OK, aliquotas: [] });
    MontarRtc();
    await waitFor(() => expect(screen.queryByText("Carregando pendências…")).toBeNull());
    expect(screen.getByTestId("rtc-secao")).toHaveTextContent("sem redução de 60% e sem gRed");
    expect(screen.getByTestId("rtc-secao")).toHaveTextContent("CRT 1");
    expect(screen.getByTestId("rtc-secao")).toHaveTextContent("Não cobre CRT 2 / excesso de sublimite");
    expect(screen.getByTestId("rtc-secao")).toHaveTextContent("receitas segregadas por anexo no mesmo mês");
  });
});

describe("RTC/IBS-CBS — alíquota mensal", () => {
  it("pré-visualiza p_ibs_sn/p_cbs_sn e a memória com a mesma conta do servidor", async () => {
    configurarApi({ prontidao: PRONTIDAO_OK, aliquotas: [] });
    MontarRtc();
    await waitFor(() => expect(screen.queryByText("Carregando pendências…")).toBeNull());

    fireEvent.change(screen.getByTestId("rtc-aliquota-competencia"), {
      target: { value: "2027-01" },
    });
    fireEvent.change(screen.getByTestId("rtc-aliquota-das"), { target: { value: "9,45" } });
    fireEvent.change(screen.getByTestId("rtc-aliquota-anexo"), { target: { value: "1" } });
    fireEvent.change(screen.getByTestId("rtc-aliquota-faixa"), { target: { value: "1" } });

    // Anexo I, faixa 1 → partilha oficial 0,17 / 15,33.
    expect((screen.getByTestId("rtc-aliquota-partilha-ibs") as HTMLInputElement).value).toBe("0.17");
    expect((screen.getByTestId("rtc-aliquota-partilha-cbs") as HTMLInputElement).value).toBe("15.33");
    expect(screen.getByTestId("rtc-aliquota-partilha-oficial")).toHaveTextContent("CBS 15,33%");
    expect(screen.getByTestId("rtc-aliquota-partilha-oficial")).toHaveTextContent("IBS 0,17%");

    const memoria = screen.getByTestId("rtc-aliquota-memoria");
    expect(memoria).toHaveTextContent("pIBS_SN 0,0161%");
    expect(memoria).toHaveTextContent("pCBS_SN 1,4487%");
    expect(memoria).toHaveTextContent("9.45% × 0.17% = 0.0161% (IBS)");
    expect(memoria).toHaveTextContent("9.45% × 15.33% = 1.4487% (CBS)");
  });

  it("pré-preenche a 6ª faixa do Anexo I, sinaliza divergência e não inventa partilha de outros anexos", async () => {
    configurarApi({ prontidao: PRONTIDAO_OK, aliquotas: [] });
    MontarRtc();
    await waitFor(() => expect(screen.queryByText("Carregando pendências…")).toBeNull());

    fireEvent.change(screen.getByTestId("rtc-aliquota-anexo"), { target: { value: "1" } });
    fireEvent.change(screen.getByTestId("rtc-aliquota-faixa"), { target: { value: "6" } });
    expect((screen.getByTestId("rtc-aliquota-partilha-ibs") as HTMLInputElement).value).toBe("0");
    expect((screen.getByTestId("rtc-aliquota-partilha-cbs") as HTMLInputElement).value).toBe("34.02");

    fireEvent.change(screen.getByTestId("rtc-aliquota-partilha-cbs"), {
      target: { value: "30" },
    });
    expect(screen.getByTestId("rtc-aliquota-partilha-divergencia")).toHaveTextContent("CBS 34,02%");
    fireEvent.click(screen.getByRole("button", { name: "Usar partilha oficial" }));
    expect((screen.getByTestId("rtc-aliquota-partilha-cbs") as HTMLInputElement).value).toBe("34.02");

    fireEvent.change(screen.getByTestId("rtc-aliquota-anexo"), { target: { value: "2" } });
    expect(screen.getByTestId("rtc-aliquota-partilha-nao-confirmada")).toHaveTextContent(
      "A partilha oficial dos Anexos II a V não está confirmada nesta tela.",
    );
  });

  it("salva com o corpo estrito do PUT (sem p_ibs_sn/p_cbs_sn/fonte) e recarrega a lista com a memória", async () => {
    configurarApi({
      prontidao: PRONTIDAO_OK,
      aliquotas: [],
      aliquotasDepois: [LINHA_ALIQUOTA],
    });
    apiMock.put.mockResolvedValue({ data: LINHA_ALIQUOTA });
    MontarRtc();
    await waitFor(() => expect(screen.getByTestId("rtc-aliquota-vazia")).toBeInTheDocument());

    fireEvent.change(screen.getByTestId("rtc-aliquota-competencia"), {
      target: { value: "2027-01" },
    });
    fireEvent.change(screen.getByTestId("rtc-aliquota-das"), { target: { value: "9,45" } });
    fireEvent.change(screen.getByTestId("rtc-aliquota-anexo"), { target: { value: "1" } });
    fireEvent.change(screen.getByTestId("rtc-aliquota-faixa"), { target: { value: "1" } });
    fireEvent.change(screen.getByTestId("rtc-aliquota-observacao"), {
      target: { value: "RBT12 informado pela contadora" },
    });
    fireEvent.click(screen.getByTestId("rtc-aliquota-salvar"));

    await waitFor(() => expect(apiMock.put).toHaveBeenCalledTimes(1));
    const [url, corpo] = apiMock.put.mock.calls[0] as [string, Record<string, unknown>];
    expect(url).toBe("/api/v1/fiscal-rtc-aliquotas");
    expect(corpo).toEqual({
      competencia: "2027-01-01",
      aliquota_das: 9.45,
      anexo: 1,
      faixa: 1,
      p_ibs_partilha: 0.17,
      p_cbs_partilha: 15.33,
      observacao: "RBT12 informado pela contadora",
    });
    expect(corpo).not.toHaveProperty("p_ibs_sn");
    expect(corpo).not.toHaveProperty("p_cbs_sn");
    expect(corpo).not.toHaveProperty("fonte");
    expect(corpo).not.toHaveProperty("memoria_calculo");

    const lista = await screen.findByTestId("rtc-aliquota-lista");
    await waitFor(() => expect(within(lista).getByText("01/2027")).toBeInTheDocument());
    expect(within(lista).getByTestId("rtc-aliquota-item-2027-01")).toHaveTextContent(
      "9.45% × 0.17% = 0.0161% (IBS); 9.45% × 15.33% = 1.4487% (CBS)",
    );
    expect(within(lista).getByTestId("rtc-aliquota-item-2027-01")).toHaveTextContent("Manual");
    expect(toastMock.success).toHaveBeenCalledWith("Alíquota de 01/2027 salva");
  });

  it("mostra a indisponibilidade da Receita sem criar número", async () => {
    configurarApi({ prontidao: PRONTIDAO_OK, aliquotas: [] });
    apiMock.post.mockRejectedValue(
      new ApiError(
        422,
        "fiscal_nao_configurado",
        { status: "indisponivel", motivo: "RFB_RTC_ALIQUOTAS_URL ausente" },
        "req-2",
        "A busca automática na Receita está indisponível: cadastre a linha manualmente com a memória de cálculo.",
      ),
    );
    MontarRtc();
    await waitFor(() => expect(screen.getByTestId("rtc-aliquota-vazia")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("rtc-aliquota-buscar-rfb"));
    const erro = await screen.findByTestId("rtc-aliquota-rfb-erro");
    expect(erro).toHaveTextContent(
      "A busca automática na Receita está indisponível: cadastre a linha manualmente com a memória de cálculo.",
    );
    const [, corpo] = apiMock.post.mock.calls[0] as [string, Record<string, unknown>];
    expect(corpo).toEqual({ competencia: expect.stringMatching(/^\d{4}-\d{2}-01$/) });
    expect(screen.getByTestId("rtc-aliquota-vazia")).toBeInTheDocument();
    expect(apiMock.put).not.toHaveBeenCalled();
  });

  it("mostra o aviso claro quando falta a linha da competência alvo", async () => {
    configurarApi({
      prontidao: {
        ...PRONTIDAO_OK,
        aliquota: {
          competencia: "2027-01-01",
          necessaria: true,
          presente: false,
          p_ibs_sn: null,
          p_cbs_sn: null,
        },
      },
      aliquotas: [],
    });
    MontarRtc();
    const aviso = await screen.findByTestId("rtc-aliquota-aviso");
    expect(aviso).toHaveTextContent("Sem a alíquota efetiva de 01/2027 cadastrada.");
    expect(aviso).toHaveTextContent("sai SEM o destaque de IBS/CBS");
  });
});

describe("RTC/IBS-CBS — ficha do produto", () => {
  function WrapperFicha({
    inicial,
    padrao,
    status,
  }: {
    inicial: Rascunho;
    padrao: PadraoRtcEmpresa | null;
    status?: StatusRtcProduto | null;
  }) {
    const [rascunho, setRascunho] = React.useState<Rascunho>(inicial);
    return (
      <FichaDoProduto
        prefixo="produto"
        rascunho={rascunho}
        setRascunho={setRascunho}
        categorias={CATEGORIAS}
        aoMudarNome={() => {}}
        aoMudarNcm={() => {}}
        badgeNcm={null}
        padraoRtc={padrao}
        statusRtc={status}
      />
    );
  }

  function MontarFicha({
    inicial = { ...RASCUNHO_VAZIO, nome: "Sabão", preco: "10,00" },
    padrao = PADRAO_EMPRESA,
    status,
  }: {
    inicial?: Rascunho;
    padrao?: PadraoRtcEmpresa | null;
    status?: StatusRtcProduto | null;
  }) {
    const resultado = render(<WrapperFicha inicial={inicial} padrao={padrao} status={status} />);
    fireEvent.click(screen.getByTestId("produto-bloco-fiscais"));
    return resultado;
  }

  it("mostra a herança do padrão da empresa e as opções de cAtivSN sem códigos de serviço", () => {
    MontarFicha({
      status: { completo: false, pendencias: [{ campo: "cst_ibscbs", motivo: "Informe o CST do IBS/CBS." }] },
    });
    expect(screen.getByTestId("produto-rtc-heranca")).toHaveTextContent(
      "Herda o padrão da empresa: cAtivSN 01 · CST 000 · cClassTrib 000001",
    );
    const select = screen.getByTestId("produto-rtc-cativsn") as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["", "01", "02", "03", "04", "90"]);
    // Prova negativa: nenhum código de serviço existe em opção/valor.
    for (const opcao of [...select.options]) {
      expect(["", "01", "02", "03", "04", "90"]).toContain(opcao.value);
    }
    const status = screen.getByTestId("produto-rtc-status");
    expect(status).toHaveTextContent("produto com pendência para ativar");
    expect(status).toHaveTextContent("Informe o CST do IBS/CBS.");
  });

  it("mostra completo quando a prontidão não lista pendência e exibe redução só no regime regular", () => {
    MontarFicha({ status: { completo: true, pendencias: [] } });
    expect(screen.getByTestId("produto-rtc-status")).toHaveTextContent("completo para este produto");
    expect(screen.queryByTestId("produto-rtc-p-red-ibs")).toBeNull();
    expect(screen.getByTestId("produto-rtc-reducao-aviso")).toHaveTextContent(
      "A redução de IBS/CBS (%) só se aplica no regime regular",
    );
    cleanup();

    MontarFicha({ padrao: { ...PADRAO_EMPRESA, modo: "regular" } });
    expect(screen.getByTestId("produto-rtc-p-red-ibs")).toBeInTheDocument();
    expect(screen.getByTestId("produto-rtc-p-red-cbs")).toBeInTheDocument();
  });

  it("avisa do cAtivSN 90 com cClassTrib 000001 (herdado ou do item) e do NCM 9619.00.00", () => {
    MontarFicha({ inicial: { ...RASCUNHO_VAZIO, nome: "Fralda", preco: "10,00", ncm: "96190000" } });
    expect(screen.getByTestId("produto-rtc-aviso-ncm-9619")).toHaveTextContent("200035");
    expect(screen.getByTestId("produto-rtc-aviso-ncm-9619")).toHaveTextContent("200013");
    expect(screen.getByTestId("produto-rtc-aviso-ncm-9619")).toHaveTextContent(
      "A classificação atual não é alterada automaticamente",
    );

    fireEvent.change(screen.getByTestId("produto-rtc-cativsn"), { target: { value: "90" } });
    const aviso = screen.getByTestId("produto-rtc-aviso-cativsn-90");
    expect(aviso).toHaveTextContent(MENSAGEM_CATIVSN_90);

    fireEvent.change(screen.getByTestId("produto-rtc-cclass-trib"), {
      target: { value: "200035" },
    });
    // Enquanto a lista compatível não vier da contadora, 90 segue avisado
    // mesmo com um cClassTrib diferente de 000001 (o servidor recusa 422).
    expect(screen.getByTestId("produto-rtc-aviso-cativsn-90")).toHaveTextContent(
      "enquanto a lista compatível não vier, 90 não está liberado em nenhuma combinação",
    );
  });

  it("doRascunho envia os campos RTC (vazios viram null/herda) e recusa 90 com 000001", () => {
    const t = (s: string) => s;
    const base: Rascunho = { ...RASCUNHO_VAZIO, nome: "Sabão", preco: "10,00" };

    const herda = doRascunho(base, t, null, PADRAO_EMPRESA);
    expect("erro" in herda).toBe(false);
    if (!("erro" in herda)) {
      expect(herda.cst_ibscbs).toBeNull();
      expect(herda.cclass_trib).toBeNull();
      expect(herda.cativsn).toBeNull();
      expect(herda.p_red_ibs).toBeNull();
      expect(herda.p_red_cbs).toBeNull();
    }

    const proprio = doRascunho(
      {
        ...base,
        rtcCst: "200",
        rtcCclassTrib: "200035",
        rtcCativsn: "01",
        rtcPRedIbs: "60",
        rtcPRedCbs: "60",
      },
      t,
      null,
      { ...PADRAO_EMPRESA, modo: "regular" },
    );
    expect("erro" in proprio).toBe(false);
    if (!("erro" in proprio)) {
      expect(proprio.cst_ibscbs).toBe("200");
      expect(proprio.cclass_trib).toBe("200035");
      expect(proprio.cativsn).toBe("01");
      expect(proprio.p_red_ibs).toBe(60);
      expect(proprio.p_red_cbs).toBe(60);
    }

    const conflito = doRascunho(
      { ...base, rtcCativsn: "90" },
      t,
      null,
      PADRAO_EMPRESA,
    );
    expect("erro" in conflito && conflito.erro).toContain("VSN-023");

    const parIncoerente = doRascunho(
      { ...base, rtcCst: "200", rtcCclassTrib: "000001" },
      t,
      null,
      PADRAO_EMPRESA,
    );
    expect("erro" in parIncoerente && parIncoerente.erro).toContain("começar com o CST");
  });

  it("config inicial vazia não inventa valores default", () => {
    expect(RTC_CONFIG_VAZIA).toEqual({
      modo: "",
      cativsn: "",
      cst: "",
      cclassTrib: "",
      pIbsUf: "",
      pIbsMun: "",
      pCbs: "",
    });
  });
});
