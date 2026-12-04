"use client";

import * as React from "react";
import Link from "next/link";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { NexusFormDialog } from "@/components/nexus-ui/forms/NexusFormDialog";
import { nexusToast } from "@/components/nexus-ui/feedback/nexus-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import {
  normalizarPlaca,
  type MotoristaDaFrota,
  type VeiculoDaFrota,
} from "@/lib/schemas/frota";

type Opcao = {
  id: string;
  rotulo: string;
  detalhe?: string;
  busca: string;
  inativo?: boolean;
};

/**
 * EQUIPE DA CARGA — a frota é a fonte.
 *
 * O passo 2 escolhe veículo e motorista da frota, com busca. Texto livre fica
 * no disclosure "Usar texto legado", com aviso; não cria nem vincula frota.
 * Cadastro rápido usa os endpoints existentes e já devolve o registro
 * selecionado. Alias/grafias não entram aqui (contrato do Backend).
 */
export function EquipeDaCarga({
  placa,
  veiculoTipo,
  motorista,
  aoMudarVeiculo,
  aoMudarMotorista,
  podeGerenciar,
}: {
  placa: string;
  veiculoTipo: string;
  motorista: string;
  aoMudarVeiculo: (placa: string, tipo: string) => void;
  aoMudarMotorista: (nome: string) => void;
  podeGerenciar: boolean;
}) {
  const t = useT();
  const [veiculos, setVeiculos] = React.useState<VeiculoDaFrota[]>([]);
  const [motoristas, setMotoristas] = React.useState<MotoristaDaFrota[]>([]);
  const [carregando, setCarregando] = React.useState(true);
  const [erro, setErro] = React.useState(false);
  const [cadastro, setCadastro] = React.useState<"veiculo" | "motorista" | null>(null);

  const carregarFrota = React.useCallback(async () => {
    setCarregando(true);
    setErro(false);
    try {
      const corpo = await apiClient.get<{
        data: { veiculos: VeiculoDaFrota[]; motoristas: MotoristaDaFrota[] };
      }>("/api/v1/fleet");
      setVeiculos(corpo.data?.veiculos ?? []);
      setMotoristas(corpo.data?.motoristas ?? []);
    } catch {
      setErro(true);
    } finally {
      setCarregando(false);
    }
  }, []);

  React.useEffect(() => {
    void carregarFrota();
  }, [carregarFrota]);

  const placaNormalizada = normalizarPlaca(placa);
  const veiculoSelecionado =
    veiculos.find((v) => normalizarPlaca(v.placa) === placaNormalizada) ?? null;
  const motoristaSelecionado =
    motoristas.find((m) => m.nome.toLocaleLowerCase() === motorista.trim().toLocaleLowerCase()) ??
    null;

  const opcoesDeVeiculo: Opcao[] = veiculos
    .filter((v) => v.ativo || v.id === veiculoSelecionado?.id)
    .map((v) => ({
      id: v.id,
      rotulo: rotuloDoVeiculo(v.placa, v.veiculo_tipo),
      detalhe: capacidadeDoVeiculo(v, t),
      busca: `${v.placa} ${v.veiculo_tipo ?? ""}`,
      inativo: !v.ativo,
    }));

  const opcoesDeMotorista: Opcao[] = motoristas
    .filter((m) => m.ativo || m.id === motoristaSelecionado?.id)
    .map((m) => ({
      id: m.id,
      rotulo: m.nome,
      detalhe: m.telefone?.trim() || t("sem telefone"),
      busca: `${m.nome} ${m.telefone ?? ""}`,
      inativo: !m.ativo,
    }));

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <CampoDaFrota
          label={t("Veículo")}
          ajuda={t("Necessário para publicar. Escolha da frota para o romaneio e o filtro.")}
          placeholder={t("Placa ou modelo (ex.: ABC8X58)")}
          opcoes={opcoesDeVeiculo}
          selecionado={veiculoSelecionado?.id ?? null}
          rotuloSelecionado={
            veiculoSelecionado
              ? rotuloDoVeiculo(veiculoSelecionado.placa, veiculoSelecionado.veiculo_tipo)
              : null
          }
          detalheSelecionado={veiculoSelecionado ? capacidadeDoVeiculo(veiculoSelecionado, t) : null}
          carregando={carregando}
          erro={erro}
          vazio={t("Nenhum veículo cadastrado ainda.")}
          semResultado={(termo) => t(`Nenhum veículo para “${termo}”.`)}
          cadastrarLabel={t("Cadastrar veículo")}
          cadastrarComTermo={(termo) => t(`Cadastrar “${termo}”`)}
          podeCadastrar={podeGerenciar}
          semPermissao={t("Peça a um administrador para cadastrar")}
          aoSelecionar={(id) => {
            const v = veiculos.find((x) => x.id === id);
            if (v) aoMudarVeiculo(v.placa, v.veiculo_tipo ?? "");
          }}
          aoLimpar={() => aoMudarVeiculo("", "")}
          aoCadastrar={() => setCadastro("veiculo")}
          aoTentarDeNovo={() => void carregarFrota()}
          testId="equipe-veiculo"
        />
        <CampoDaFrota
          label={t("Motorista")}
          ajuda={t("Necessário para publicar. Escolha da frota para o filtro e a jornada.")}
          placeholder={t("Nome ou telefone")}
          opcoes={opcoesDeMotorista}
          selecionado={motoristaSelecionado?.id ?? null}
          rotuloSelecionado={motoristaSelecionado?.nome ?? null}
          detalheSelecionado={
            motoristaSelecionado
              ? motoristaSelecionado.telefone?.trim() || t("sem telefone")
              : null
          }
          carregando={carregando}
          erro={erro}
          vazio={t("Nenhum motorista cadastrado ainda.")}
          semResultado={(termo) => t(`Nenhum motorista para “${termo}”.`)}
          cadastrarLabel={t("Cadastrar motorista")}
          cadastrarComTermo={(termo) => t(`Cadastrar “${termo}”`)}
          podeCadastrar={podeGerenciar}
          semPermissao={t("Peça a um administrador para cadastrar")}
          aoSelecionar={(id) => {
            const m = motoristas.find((x) => x.id === id);
            if (m) aoMudarMotorista(m.nome);
          }}
          aoLimpar={() => aoMudarMotorista("")}
          aoCadastrar={() => setCadastro("motorista")}
          aoTentarDeNovo={() => void carregarFrota()}
          testId="equipe-motorista"
        />
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {placa.trim() ? (
          <span className="text-success-fg">
            ✓ {t("Veículo")} {rotuloDoVeiculo(placa, veiculoTipo)}
          </span>
        ) : (
          <span className="text-warning-fg">
            ✗ {t("Veículo não informado — necessário para publicar")}
          </span>
        )}
        {motorista.trim() ? (
          <span className="text-success-fg">✓ {t("Motorista")} {motorista}</span>
        ) : (
          <span className="text-warning-fg">
            ✗ {t("Motorista não informado — necessário para publicar")}
          </span>
        )}
        <span>{t("Você pode criar a carga e publicar depois.")}</span>
      </div>

      <details className="rounded-lg border border-border bg-surface px-3 py-2">
        <summary className="cursor-pointer text-xs font-medium text-text-muted">
          {t("Usar texto legado (sem cadastro)")}
        </summary>
        <p className="mt-1 text-[11px] text-warning-fg">
          {t("Não vincula à frota. Use só para carga antiga ou equipe sem cadastro.")}
        </p>
        <div className="mt-2 grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="placa" className="text-xs">
              {t("Placa")}
            </Label>
            <Input
              id="placa"
              value={placa}
              onChange={(e) => aoMudarVeiculo(e.target.value, veiculoTipo)}
              placeholder="ABC1D23"
              autoComplete="off"
              className="h-10"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="veiculo" className="text-xs">
              {t("Tipo")}
            </Label>
            <Input
              id="veiculo"
              value={veiculoTipo}
              onChange={(e) => aoMudarVeiculo(placa, e.target.value)}
              placeholder={t("Ex.: HR")}
              autoComplete="off"
              className="h-10"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="motorista" className="text-xs">
              {t("Motorista")}
            </Label>
            <Input
              id="motorista"
              value={motorista}
              onChange={(e) => aoMudarMotorista(e.target.value)}
              autoComplete="off"
              className="h-10"
            />
          </div>
        </div>
      </details>

      <CadastroRapido
        tipo={cadastro}
        termoInicial=""
        aoFechar={() => setCadastro(null)}
        aoSalvar={(registro) => {
          if (registro.tipo === "veiculo") {
            setVeiculos((prev) => [...prev, registro.veiculo]);
            aoMudarVeiculo(registro.veiculo.placa, registro.veiculo.veiculo_tipo ?? "");
          } else {
            setMotoristas((prev) => [...prev, registro.motorista]);
            aoMudarMotorista(registro.motorista.nome);
          }
          setCadastro(null);
          nexusToast.success(
            registro.tipo === "veiculo"
              ? t("Veículo cadastrado e selecionado.")
              : t("Motorista cadastrado e selecionado."),
          );
        }}
      />
    </div>
  );
}

export function rotuloDoVeiculo(placa: string, tipo: string | null | undefined): string {
  const p = normalizarPlaca(placa);
  return tipo?.trim() ? `${p} · ${tipo.trim()}` : p;
}

function capacidadeDoVeiculo(v: VeiculoDaFrota, t: (texto: string) => string): string {
  const partes: string[] = [];
  if (v.capacidade_kg > 0) partes.push(`${v.capacidade_kg.toLocaleString("pt-BR")} kg`);
  if (v.capacidade_m3 > 0) partes.push(`${v.capacidade_m3.toLocaleString("pt-BR")} m³`);
  return partes.length > 0 ? `${t("Capacidade")} ${partes.join(" · ")}` : t("Capacidade não informada");
}

function normalizarBusca(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase();
}

function CampoDaFrota({
  label,
  ajuda,
  placeholder,
  opcoes,
  selecionado,
  rotuloSelecionado,
  detalheSelecionado,
  carregando,
  erro,
  vazio,
  semResultado,
  cadastrarLabel,
  cadastrarComTermo,
  podeCadastrar,
  semPermissao,
  aoSelecionar,
  aoLimpar,
  aoCadastrar,
  aoTentarDeNovo,
  testId,
}: {
  label: string;
  ajuda: string;
  placeholder: string;
  opcoes: Opcao[];
  selecionado: string | null;
  rotuloSelecionado: string | null;
  detalheSelecionado: string | null;
  carregando: boolean;
  erro: boolean;
  vazio: string;
  semResultado: (termo: string) => string;
  cadastrarLabel: string;
  cadastrarComTermo: (termo: string) => string;
  podeCadastrar: boolean;
  semPermissao: string;
  aoSelecionar: (id: string) => void;
  aoLimpar: () => void;
  aoCadastrar: () => void;
  aoTentarDeNovo: () => void;
  testId: string;
}) {
  const t = useT();
  const [aberto, setAberto] = React.useState(false);
  const [trocando, setTrocando] = React.useState(false);
  const [termo, setTermo] = React.useState("");
  const [indice, setIndice] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const idLista = `${testId}-lista`;

  const filtradas = opcoes.filter((o) =>
    normalizarBusca(o.busca).includes(normalizarBusca(termo.trim())),
  );

  React.useEffect(() => {
    if (aberto) {
      setIndice(0);
      const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [aberto]);

  function escolher(opcao: Opcao) {
    aoSelecionar(opcao.id);
    setAberto(false);
    setTrocando(false);
    setTermo("");
  }

  return (
    <div className="min-w-0 space-y-1.5" data-testid={testId}>
      <Label className="text-xs">{label}</Label>
      <p className="text-[11px] text-muted-foreground">{ajuda}</p>
      {selecionado && rotuloSelecionado && !trocando ? (
        <div className="rounded-lg border border-border bg-surface px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 truncate text-sm font-medium text-text">
              {rotuloSelecionado}
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setTrocando(true);
                  setAberto(true);
                }}
              >
                {t("Trocar")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  aoLimpar();
                  setTrocando(false);
                }}
              >
                {t("Limpar")}
              </Button>
            </div>
          </div>
          {detalheSelecionado ? (
            <p className="mt-0.5 text-[11px] text-muted-foreground">{detalheSelecionado}</p>
          ) : null}
        </div>
      ) : (
        <div className="relative">
          <button
            type="button"
            role="combobox"
            aria-expanded={aberto}
            aria-controls={idLista}
            aria-busy={carregando}
            disabled={carregando && !erro}
            className="flex h-10 w-full items-center justify-between rounded-lg border border-border bg-background px-3 text-left text-sm text-text disabled:opacity-60"
            onClick={() => setAberto((v) => !v)}
          >
            <span className="truncate">
              {carregando && !erro ? t("Carregando frota…") : placeholder}
            </span>
            <span aria-hidden>⌄</span>
          </button>
          {aberto ? (
            <div className="absolute inset-x-0 z-30 mt-1 rounded-lg border border-border bg-background p-2 shadow-lg">
              <Input
                ref={inputRef}
                value={termo}
                onChange={(e) => {
                  setTermo(e.target.value);
                  setIndice(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setIndice((i) => Math.min(filtradas.length - 1, i + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setIndice((i) => Math.max(0, i - 1));
                  } else if (e.key === "Enter" && filtradas[indice]) {
                    e.preventDefault();
                    escolher(filtradas[indice]!);
                  } else if (e.key === "Escape") {
                    setAberto(false);
                  }
                }}
                placeholder={placeholder}
                aria-label={label}
                className="h-9"
              />
              <ul id={idLista} role="listbox" className="mt-1 max-h-56 overflow-y-auto">
                {erro ? (
                  <li className="px-2 py-2 text-xs text-error-fg">
                    {t("Não foi possível carregar a frota.")}
                    <button type="button" className="ml-2 underline" onClick={aoTentarDeNovo}>
                      {t("Tentar de novo")}
                    </button>
                  </li>
                ) : filtradas.length === 0 ? (
                  <li className="px-2 py-2 text-xs text-muted-foreground">
                    {opcoes.length === 0 ? vazio : semResultado(termo)}
                  </li>
                ) : (
                  filtradas.map((o, i) => (
                    <li key={o.id} role="option" aria-selected={i === indice}>
                      <button
                        type="button"
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-muted ${
                          i === indice ? "bg-muted" : ""
                        }`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => escolher(o)}
                      >
                        <span className="min-w-0 truncate">
                          {o.rotulo}
                          {o.detalhe ? (
                            <span className="block truncate text-[11px] text-muted-foreground">
                              {o.detalhe}
                            </span>
                          ) : null}
                        </span>
                        {o.inativo ? <span className="text-[10px] text-warning-fg">{t("Inativo")}</span> : null}
                      </button>
                    </li>
                  ))
                )}
              </ul>
              {podeCadastrar ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="mt-1 w-full justify-start"
                  onClick={() => {
                    setAberto(false);
                    aoCadastrar();
                  }}
                >
                  {termo.trim() ? cadastrarComTermo(termo.trim()) : cadastrarLabel}
                </Button>
              ) : (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {semPermissao}{" "}
                  <Link href="/app/frota" className="underline">
                    {t("Abrir Frota")}
                  </Link>
                </p>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

type RegistroCriado =
  | { tipo: "veiculo"; veiculo: VeiculoDaFrota }
  | { tipo: "motorista"; motorista: MotoristaDaFrota };

function CadastroRapido({
  tipo,
  termoInicial,
  aoFechar,
  aoSalvar,
}: {
  tipo: "veiculo" | "motorista" | null;
  termoInicial: string;
  aoFechar: () => void;
  aoSalvar: (registro: RegistroCriado) => void;
}) {
  const t = useT();
  const [salvando, setSalvando] = React.useState(false);
  const [placa, setPlaca] = React.useState(termoInicial);
  const [tipoVeiculo, setTipoVeiculo] = React.useState("");
  const [capacidadeKg, setCapacidadeKg] = React.useState("");
  const [capacidadeM3, setCapacidadeM3] = React.useState("");
  const [nome, setNome] = React.useState(termoInicial);
  const [telefone, setTelefone] = React.useState("");
  const [jornada, setJornada] = React.useState("8");

  React.useEffect(() => {
    if (!tipo) return;
    setPlaca(termoInicial);
    setNome(termoInicial);
  }, [tipo, termoInicial]);

  async function salvar() {
    if (!tipo || salvando) return;
    setSalvando(true);
    try {
      if (tipo === "veiculo") {
        const corpo = await apiClient.post<{ data: VeiculoDaFrota }>(
          "/api/v1/fleet/vehicles",
          {
            placa: placa.trim(),
            veiculo_tipo: tipoVeiculo.trim() || null,
            capacidade_kg: Number(capacidadeKg) || 0,
            capacidade_m3: Number(capacidadeM3) || 0,
          },
        );
        aoSalvar({ tipo: "veiculo", veiculo: corpo.data });
      } else {
        const corpo = await apiClient.post<{ data: MotoristaDaFrota }>(
          "/api/v1/fleet/drivers",
          {
            nome: nome.trim(),
            telefone: telefone.trim() || null,
            capacidade_jornada_min: Math.round((Number(jornada) || 8) * 60),
          },
        );
        aoSalvar({ tipo: "motorista", motorista: corpo.data });
      }
    } catch (e) {
      showApiError(e);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <NexusFormDialog
      open={tipo !== null}
      onOpenChange={(aberto) => {
        if (!aberto) aoFechar();
      }}
      title={tipo === "veiculo" ? t("Cadastrar veículo") : t("Cadastrar motorista")}
      description={t("O cadastro entra na frota e já fica selecionado nesta carga.")}
      submitLabel={t("Cadastrar e selecionar")}
      busy={salvando}
      onSubmit={() => void salvar()}
    >
      {tipo === "veiculo" ? (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="frota-placa">{t("Placa")}</Label>
            <Input
              id="frota-placa"
              value={placa}
              onChange={(e) => setPlaca(e.target.value)}
              placeholder="ABC1D23"
              autoComplete="off"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="frota-tipo">{t("Tipo")}</Label>
            <Input
              id="frota-tipo"
              value={tipoVeiculo}
              onChange={(e) => setTipoVeiculo(e.target.value)}
              placeholder={t("Ex.: HR")}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="frota-kg">{t("Capacidade kg")}</Label>
              <Input
                id="frota-kg"
                inputMode="numeric"
                value={capacidadeKg}
                onChange={(e) => setCapacidadeKg(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="frota-m3">{t("Capacidade m³")}</Label>
              <Input
                id="frota-m3"
                inputMode="decimal"
                value={capacidadeM3}
                onChange={(e) => setCapacidadeM3(e.target.value)}
              />
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="frota-nome">{t("Nome")}</Label>
            <Input
              id="frota-nome"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="frota-telefone">{t("Telefone")}</Label>
            <Input
              id="frota-telefone"
              value={telefone}
              onChange={(e) => setTelefone(e.target.value)}
              inputMode="tel"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="frota-jornada">{t("Jornada (horas)")}</Label>
            <Input
              id="frota-jornada"
              inputMode="decimal"
              value={jornada}
              onChange={(e) => setJornada(e.target.value)}
            />
          </div>
        </>
      )}
    </NexusFormDialog>
  );
}
