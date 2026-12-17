"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import type { ConfigFiscalSalva } from "@/lib/schemas/fiscal";

import { RtcFiscal } from "./RtcFiscal";
import {
  CATIVSN_NA_TELA,
  conflitoCativsn90,
  MENSAGEM_CATIVSN_90,
  numeroDoTexto,
  rtcConfigDeInicial,
  textoDoErroApi,
  type RtcConfigForm,
} from "./rtc-referencia";
import type { Textos } from "./textos";

/**
 * A configuração RTC tem duas caras: campos livres para guardar depois (modo
 * "não configurado") e campos completos para ativar. Devolve a primeira frase
 * legível que impede salvar/ativar — a mesma que o servidor cobra de novo.
 */
function validarCamposRtc(rtc: RtcConfigForm, exigirCompleto: boolean): string | null {
  const cativsn = rtc.cativsn.trim();
  const cst = rtc.cst.trim();
  const cclass = rtc.cclassTrib.trim();
  if (cativsn !== "" && !CATIVSN_NA_TELA.includes(cativsn as (typeof CATIVSN_NA_TELA)[number])) {
    return "cAtivSN inválido: use 01 a 04 (mercadoria) ou 90 (não tributável).";
  }
  if (cst !== "" && !/^\d{3}$/.test(cst)) return "Informe o CST do IBS/CBS (3 dígitos).";
  if (cclass !== "" && !/^\d{6}$/.test(cclass)) return "Informe o cClassTrib do IBS/CBS (6 dígitos).";
  if (cst !== "" && cclass !== "" && cclass.slice(0, 3) !== cst) {
    return "cClassTrib do IBS/CBS coerente com o CST (os 3 primeiros dígitos são o CST).";
  }
  if (conflitoCativsn90(cativsn, cclass) && cativsn === "90" && cclass !== "") {
    return MENSAGEM_CATIVSN_90;
  }
  for (const [nome, texto] of [
    ["pIBSUF", rtc.pIbsUf],
    ["pIBSMun", rtc.pIbsMun],
    ["pCBS", rtc.pCbs],
  ] as const) {
    if (texto.trim() !== "") {
      const n = numeroDoTexto(texto);
      if (n === null || n < 0 || n > 100) {
        return `${nome} deve estar entre 0 e 100%.`;
      }
    }
  }
  if (!exigirCompleto) return null;
  if (cativsn === "") {
    return "Informe o cAtivSN da empresa (01 a 04 para mercadoria, 90 para não tributável).";
  }
  if (cst === "") return "Informe o CST do IBS/CBS (3 dígitos).";
  if (cclass === "") return "Informe o cClassTrib do IBS/CBS (6 dígitos).";
  if (rtc.modo === "regular") {
    const pi = numeroDoTexto(rtc.pIbsUf);
    const pm = numeroDoTexto(rtc.pIbsMun);
    const pc = numeroDoTexto(rtc.pCbs);
    if (pi === null || pm === null || pc === null) {
      return "No regime regular, informe pIBSUF, pIBSMun e pCBS.";
    }
  }
  return null;
}

/**
 * Aba "Configuração" — os dados do emitente em seções (emitente, endereço,
 * emissão/SEFAZ, certificado), como a ficha cadastral dos ERPs. Uma tela só
 * para isso: série/CFOP errado contamina todas as notas.
 */
export function ConfigFiscal({
  configInicial,
  textos,
}: {
  configInicial: ConfigFiscalSalva | null;
  textos: Textos;
}) {
  const t = useT();
  const router = useRouter();
  const [serie, setSerie] = React.useState(configInicial?.serie ?? "1");
  // O contador da série (0291). Vazio = não configurado, e a emissão recusa
  // com o motivo escrito — adivinhar número queima faixa fiscal de verdade.
  const [proximoNumero, setProximoNumero] = React.useState(
    configInicial?.proximo_numero != null ? String(configInicial.proximo_numero) : "",
  );
  const [natureza, setNatureza] = React.useState(
    configInicial?.natureza_operacao ?? "Venda de mercadoria",
  );
  const [cfop, setCfop] = React.useState(configInicial?.cfop_padrao ?? "5102");
  const [documento, setDocumento] = React.useState(configInicial?.emitente_documento ?? "");
  const [ie, setIe] = React.useState(configInicial?.ie ?? "");
  const [crt, setCrt] = React.useState(configInicial?.crt ?? "1");
  const [logradouro, setLogradouro] = React.useState(configInicial?.logradouro ?? "");
  const [numeroEnd, setNumeroEnd] = React.useState(configInicial?.numero_end ?? "");
  const [bairro, setBairro] = React.useState(configInicial?.bairro ?? "");
  const [municipio, setMunicipio] = React.useState(configInicial?.municipio ?? "");
  const [codMun, setCodMun] = React.useState(configInicial?.codigo_municipio ?? "");
  const [uf, setUf] = React.useState(configInicial?.uf ?? "");
  const [cep, setCep] = React.useState(configInicial?.cep ?? "");
  const [ambiente, setAmbiente] = React.useState(configInicial?.ambiente ?? "homologacao");
  const [provedor, setProvedor] = React.useState(configInicial?.provedor ?? "stub");
  const [certPath, setCertPath] = React.useState(configInicial?.certificado_path ?? "");
  const [certSenha, setCertSenha] = React.useState("");
  // ── Recebimento de NF-e (entrada) — 0290 ────────────────────────────────
  // Estes três campos vivem em `fiscal_settings` porque a sincronização é da
  // MESMA configuração fiscal da emissão. A tela de emissão não os inventa:
  // ela os reapresenta para que quem configura o CNPJ também decida se quer
  // receber notas automaticamente.
  const [entradaAtiva, setEntradaAtiva] = React.useState(
    configInicial?.entrada_ativa ?? false,
  );
  const [frequencia, setFrequencia] = React.useState(
    String(configInicial?.frequencia_minutos ?? 60),
  );
  const [manifestacaoAuto, setManifestacaoAuto] = React.useState(
    configInicial?.manifestacao_automatica ?? false,
  );
  const [salvandoConfig, setSalvandoConfig] = React.useState(false);
  const [enviandoCert, setEnviandoCert] = React.useState(false);
  const [rtc, setRtc] = React.useState<RtcConfigForm>(() => rtcConfigDeInicial(configInicial));
  const [erroRtc, setErroRtc] = React.useState<string | null>(null);
  const [versaoProntidao, setVersaoProntidao] = React.useState(0);

  function alterarRtc(patch: Partial<RtcConfigForm>) {
    setErroRtc(null);
    setRtc((atual) => ({ ...atual, ...patch }));
  }
  /**
   * O certificado está NO SERVIDOR?
   *
   * Não vem de `certificado_path`: aquele campo é um texto, e foi exatamente
   * ele que mentiu — carregava o nome de um arquivo que ninguém tinha. A
   * verdade é o arquivo existir em disco, e quem responde isso é o servidor
   * (`certificado_presente` no GET). Ver a rota.
   */
  const [certEnviado, setCertEnviado] = React.useState(
    configInicial?.certificado_presente ?? false,
  );

  /**
   * O certificado é ENVIADO, não só nomeado.
   *
   * Antes disto o seletor de arquivo fazia `setCertPath(f.name)`: pegava o
   * `.pfx` do computador de quem configurou, guardava o NOME, e o arquivo nunca
   * saía do navegador. A tela ficava com cara de configurada — nome, senha,
   * ambiente — apontando para um arquivo que não existia em lugar nenhum. Foi o
   * que aconteceu na instalação real: `certificado_path` gravado e zero `.pfx`
   * na VPS.
   *
   * Por isso o caminho agora é **resultado do envio**, e não algo que a pessoa
   * escreve: o campo de texto virou leitura do que o servidor já gravou.
   */
  async function enviarCertificado(arquivo: File) {
    setEnviandoCert(true);
    try {
      const corpo = new FormData();
      corpo.append("arquivo", arquivo);
      const resposta = await fetch("/api/v1/fiscal-settings/certificado", {
        method: "POST",
        credentials: "include",
        body: corpo,
      });
      const payload = (await resposta.json().catch(() => null)) as {
        data?: { certificado_path?: string };
        error?: { message?: string };
      } | null;
      if (!resposta.ok) {
        throw new Error(payload?.error?.message || `Falha no envio (${resposta.status}).`);
      }
      // O caminho que a tela mostra é o que o SERVIDOR gravou, não o nome do
      // arquivo que estava no computador de quem enviou. Os dois são diferentes
      // de propósito: o servidor grava com nome fixo, para que o sidecar tenha
      // um caminho estável e um nome vindo do cliente não vire caminho em disco.
      // Mostrar `arquivo.name` aqui era a tela discordindo do servidor sobre o
      // próprio estado — a mesma classe de defeito que o `certificado_path`
      // inventado.
      setCertPath(payload?.data?.certificado_path ?? "");
      setCertEnviado(true);
      toast.success(t("Certificado enviado"));
    } catch (e) {
      showApiError(e);
    } finally {
      setEnviandoCert(false);
    }
  }

  async function salvarConfig(opcoes?: {
    ativarRtc?: boolean;
  }): Promise<{ ok: boolean; erro?: string }> {
    const ativarRtc = opcoes?.ativarRtc === true;
    if (ativarRtc && rtc.modo === "") {
      const msg = t(
        "Escolha o modo do RTC (Simples Nacional no DAS ou Regime regular) para ativar.",
      );
      setErroRtc(msg);
      toast.error(msg);
      return { ok: false, erro: msg };
    }
    const erroValidacao = validarCamposRtc(rtc, rtc.modo !== "");
    if (erroValidacao) {
      const msg = t(erroValidacao);
      setErroRtc(msg);
      toast.error(msg);
      return { ok: false, erro: msg };
    }

    setSalvandoConfig(true);
    setErroRtc(null);
    try {
      await apiClient.put("/api/v1/fiscal-settings", {
        serie: serie.trim() || "1",
        proximo_numero: proximoNumero.trim() === "" ? null : Number(proximoNumero),
        natureza_operacao: natureza.trim() || "Venda de mercadoria",
        cfop_padrao: cfop.trim() || "5102",
        emitente_documento: documento.trim() === "" ? null : documento.trim(),
        ie: ie.trim() === "" ? null : ie.trim(),
        crt,
        logradouro: logradouro.trim() === "" ? null : logradouro.trim(),
        numero_end: numeroEnd.trim() === "" ? null : numeroEnd.trim(),
        bairro: bairro.trim() === "" ? null : bairro.trim(),
        municipio: municipio.trim() === "" ? null : municipio.trim(),
        codigo_municipio: codMun.trim() === "" ? null : codMun.trim(),
        uf: uf.trim() === "" ? null : uf.trim().toUpperCase(),
        cep: cep.trim() === "" ? null : cep.trim(),
        ambiente,
        provedor,
        entrada_ativa: entradaAtiva,
        frequencia_minutos: Math.min(1440, Math.max(1, Number(frequencia) || 60)),
        manifestacao_automatica: manifestacaoAuto,
        // RTC/IBS-CBS (S3-A). `undefined` preserva o salvo, `null` limpa; modo
        // "Não configurado" guarda os campos com `rtc_modo: null` sem ativar.
        rtc_modo: rtc.modo === "" ? null : rtc.modo,
        rtc_cativsn: rtc.cativsn.trim() === "" ? null : rtc.cativsn.trim(),
        rtc_cst: rtc.cst.trim() === "" ? null : rtc.cst.trim(),
        rtc_cclass_trib: rtc.cclassTrib.trim() === "" ? null : rtc.cclassTrib.trim(),
        rtc_p_ibs_uf: numeroDoTexto(rtc.pIbsUf),
        rtc_p_ibs_mun: numeroDoTexto(rtc.pIbsMun),
        rtc_p_cbs: numeroDoTexto(rtc.pCbs),
        // `certificado_path` NÃO é enviado aqui, de propósito. Ele é do
        // servidor: a rota de upload grava o arquivo e o caminho, juntos. Este
        // formulário já aceitou texto livre nesse campo, e foi assim que a
        // instalação ficou com `certificado_path` apontando para um `.pfx`
        // inexistente — configuração que parecia pronta e não servia para nada.
        // Quem muda o caminho agora é o envio do arquivo, e só ele.
        ...(certSenha !== "" ? { certificado_senha: certSenha } : {}),
      });
      toast.success(t(ativarRtc ? "RTC ativado" : "Configuração salva"));
      setErroRtc(null);
      setCertSenha("");
      setVersaoProntidao((v) => v + 1);
      router.refresh();
      return { ok: true };
    } catch (e) {
      // Sem sucesso fingido: a mensagem do servidor (422 com pendência/schema,
      // 500 etc.) aparece na seção RTC e o estado salvo não muda.
      const msg = textoDoErroApi(e);
      setErroRtc(msg);
      return { ok: false, erro: msg };
    } finally {
      setSalvandoConfig(false);
    }
  }

  return (
    <Card className="hover-raise space-y-5 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-medium text-text">{textos.config}</h2>
        {ambiente === "homologacao" && <Badge variant="warning">{textos.homologacao}</Badge>}
      </div>

      {ambiente === "homologacao" && (
        <p className="rounded-lg border border-warning/40 bg-warning-bg p-3 text-sm text-warning-fg">
          {textos.avisoHomologacao}
        </p>
      )}

      {/* O QUE FALTA PARA EMITIR, em uma linha. A tela tem cinco blocos e o
          que impede a nota ficava espalhado entre eles — a pessoa preenchia,
          salvava e só descobria o que faltava ao tentar emitir. */}
      <div className="flex flex-wrap gap-1.5">
        {[
          { ok: documento.trim() !== "", rotulo: t("CNPJ") },
          { ok: ie.trim() !== "", rotulo: t("IE") },
          { ok: codMun.trim() !== "", rotulo: t("IBGE") },
          { ok: certPath !== "", rotulo: t("Certificado") },
          { ok: proximoNumero.trim() !== "", rotulo: t("Numeração") },
        ].map((item) => (
          <span
            key={item.rotulo}
            className={
              item.ok
                ? "inline-flex items-center gap-1 rounded-full border border-success/40 bg-success-bg px-2 py-0.5 text-[11px] font-medium text-success-fg"
                : "inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning-bg px-2 py-0.5 text-[11px] font-medium text-warning-fg"
            }
          >
            <span aria-hidden>{item.ok ? "✓" : "!"}</span>
            {item.rotulo}
          </span>
        ))}
      </div>

      <fieldset className="space-y-3">
        <legend className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          <span className="mr-1.5 text-accent-ink">1</span> {textos.emitente}
        </legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="serie">{textos.serie}</Label>
            <Input id="serie" value={serie} onChange={(e) => setSerie(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="proximo-numero">{t("Próximo número da NF-e")}</Label>
            <Input
              id="proximo-numero"
              inputMode="numeric"
              placeholder={t("Ex.: 1942")}
              value={proximoNumero}
              onChange={(e) => setProximoNumero(e.target.value.replace(/\D/g, ""))}
            />
            <p className="text-[11px] text-text-subtle">
              {t(
                "O número que a próxima nota vai usar. Quem vem de outro sistema põe o último número emitido + 1 — a sequência continua de lá. Vazio = a emissão recusa.",
              )}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="crt">CRT</Label>
            <select
              id="crt"
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
              value={crt}
              onChange={(e) => setCrt(e.target.value)}
            >
              <option value="1">1 — Simples Nacional</option>
              <option value="2">2 — Simples, excesso</option>
              <option value="3">3 — Regime normal</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="doc">{textos.documento}</Label>
            <Input id="doc" value={documento} onChange={(e) => setDocumento(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ie">IE</Label>
            <Input id="ie" value={ie} onChange={(e) => setIe(e.target.value)} />
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          <span className="mr-1.5 text-accent-ink">2</span> {textos.enderecoEmitente}
        </legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="logradouro">{textos.logradouro}</Label>
            <Input
              id="logradouro"
              value={logradouro}
              onChange={(e) => setLogradouro(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="numero-end">{textos.numeroEnd}</Label>
            <Input
              id="numero-end"
              value={numeroEnd}
              onChange={(e) => setNumeroEnd(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bairro">{textos.bairro}</Label>
            <Input id="bairro" value={bairro} onChange={(e) => setBairro(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="municipio">{textos.municipio}</Label>
            <Input
              id="municipio"
              value={municipio}
              onChange={(e) => setMunicipio(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="codmun">{textos.codMun}</Label>
            <Input
              id="codmun"
              value={codMun}
              onChange={(e) => setCodMun(e.target.value)}
              placeholder="3550308"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="uf">UF</Label>
              <Input id="uf" value={uf} onChange={(e) => setUf(e.target.value)} maxLength={2} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cep">CEP</Label>
              <Input id="cep" value={cep} onChange={(e) => setCep(e.target.value)} />
            </div>
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          <span className="mr-1.5 text-accent-ink">3</span> {textos.emissaoSefaz}
        </legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="natureza">{textos.natureza}</Label>
            <Input id="natureza" value={natureza} onChange={(e) => setNatureza(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cfop">{textos.cfop}</Label>
            <Input id="cfop" value={cfop} onChange={(e) => setCfop(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ambiente">{textos.ambiente}</Label>
            <select
              id="ambiente"
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
              value={ambiente}
              onChange={(e) => setAmbiente(e.target.value)}
            >
              <option value="homologacao">{textos.homologacao}</option>
              <option value="producao">{textos.producao}</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="provedor">{textos.provedorFiscal}</Label>
            <select
              id="provedor"
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
              value={provedor}
              onChange={(e) => setProvedor(e.target.value)}
            >
              <option value="stub">{textos.provedorStub}</option>
              <option value="spednfe">{textos.provedorSped}</option>
            </select>
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          <span className="mr-1.5 text-accent-ink">4</span> {textos.certificado}
        </legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="cert-path">{textos.certPath}</Label>
            <div className="flex items-center gap-2">
              {/*
                O caminho é LEITURA, não edição. O campo acceptava texto livre e
                gravava o que a pessoa escrevesse — a origem do
                `certificado_path` apontando para arquivo inexistente. Quem
                decide o caminho agora é o envio, no servidor.
              */}
              <Input
                id="cert-path"
                value={certEnviado ? certPath : ""}
                readOnly
                placeholder={t("Nenhum certificado no servidor")}
                data-testid="fiscal-cert-path"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={enviandoCert}
                onClick={() => document.getElementById("cert-file-input")?.click()}
              >
                {enviandoCert ? t("Enviando…") : t("Enviar certificado")}
              </Button>
              <input
                id="cert-file-input"
                type="file"
                accept=".pfx,.p12"
                className="hidden"
                data-testid="fiscal-cert-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void enviarCertificado(f);
                  // Limpa para reenviar o MESMO arquivo depois de corrigir a
                  // senha — sem isso, `change` não dispara e o botão parece
                  // quebrado na segunda tentativa.
                  e.target.value = "";
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground" data-testid="fiscal-cert-situacao">
              {certEnviado
                ? t("Certificado gravado no servidor.")
                : t(
                    "O certificado não está no servidor. Envie o arquivo .pfx — sem ele a nota não é transmitida.",
                  )}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cert-senha">{textos.certSenha}</Label>
            <Input
              id="cert-senha"
              type="password"
              value={certSenha}
              onChange={(e) => setCertSenha(e.target.value)}
              placeholder={textos.certSenhaVazia}
              autoComplete="off"
            />
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          <span className="mr-1.5 text-accent-ink">5</span> {t("Recebimento de NF-e (entrada)")}
        </legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={entradaAtiva}
              onChange={(e) => setEntradaAtiva(e.target.checked)}
            />
            <span>
              <span className="block font-medium">{t("Buscar notas automaticamente")}</span>
              <span className="block text-xs text-muted-foreground">
                {t(
                  "Consulta a distribuição DF-e no intervalo abaixo. Desligado, só o botão Sincronizar busca.",
                )}
              </span>
            </span>
          </label>
          <div className="space-y-1.5">
            <Label htmlFor="frequencia-entrada">{t("Intervalo entre buscas (minutos)")}</Label>
            <Input
              id="frequencia-entrada"
              type="number"
              min={1}
              max={1440}
              value={frequencia}
              onChange={(e) => setFrequencia(e.target.value)}
            />
          </div>
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={manifestacaoAuto}
              onChange={(e) => setManifestacaoAuto(e.target.checked)}
            />
            <span>
              <span className="block font-medium">{t("Manifestar ciência automaticamente")}</span>
              <span className="block text-xs text-muted-foreground">
                {t(
                  "Só a ciência (210210) é automática. Confirmação, desconhecimento e não realizada continuam exigindo decisão de um gerente — a spec 21 §12 proíbe manifestar sozinho.",
                )}
              </span>
            </span>
          </label>
        </div>
      </fieldset>

      {/* RTC/IBS-CBS — seção 6 (configuração) e 7 (alíquota mensal). */}
      <RtcFiscal
        valor={rtc}
        aoMudar={alterarRtc}
        aoAtivarRtc={() => salvarConfig({ ativarRtc: true })}
        salvando={salvandoConfig}
        erroServidor={erroRtc}
        versao={versaoProntidao}
        crt={crt}
      />

      {/* Barra fixa: o formulário tem sete blocos, e o botão de salvar ficava
          no fim de todos eles — quem mexia no primeiro campo tinha de rolar a
          tela inteira para gravar. */}
      <div className="sticky bottom-0 z-10 -mx-4 flex items-center justify-between gap-3 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur sm:-mx-5 sm:px-5">
        <p className="text-[11px] text-text-subtle">
          {t("As alterações só valem depois de salvar.")}
        </p>
        <Button onClick={() => void salvarConfig()} disabled={salvandoConfig}>
          {salvandoConfig ? t("Salvando…") : textos.salvarConfig}
        </Button>
      </div>
    </Card>
  );
}
