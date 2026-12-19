"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import type { ResumoHistorico } from "@/lib/contatos/resumo-historico";
import {
  buscarResumoHistorico,
  enviarResumoIncorreto,
  type MotivoResumoIncorreto,
} from "@/lib/contatos/resumo-historico-api";
import { buscarFlagsIaFase1 } from "@/lib/ia-fase1/flags-cliente";

const MOTIVOS: Array<{ id: MotivoResumoIncorreto; rotulo: string }> = [
  { id: "dado_errado", rotulo: "Dado errado" },
  { id: "faltou_informacao", rotulo: "Faltou informação" },
  { id: "confuso", rotulo: "Confuso" },
  { id: "outro", rotulo: "Outro motivo" },
];

/**
 * Botão + cartão do resumo efêmero (O-02 / Plano 05).
 *
 * ZERO persistência: o resumo só vive no estado React; o feedback de erro usa
 * motivos fechados e o servidor registra só hash + metadados no log. A cópia
 * não finge ser IA generativa enquanto P-4 bloqueia o provedor.
 */
export function ResumirHistorico({
  contactId,
  variante = "cartao",
}: {
  contactId: string;
  variante?: "cartao" | "compacto";
}) {
  const t = useT();
  const locale = useLocaleDeData();
  const [resumo, setResumo] = useState<ResumoHistorico | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [motivoAberto, setMotivoAberto] = useState(false);
  const [feedback, setFeedback] = useState<"enviando" | "ok" | "erro" | null>(null);
  const [ativo, setAtivo] = useState<boolean | null>(null);

  useEffect(() => {
    let vivo = true;
    void buscarFlagsIaFase1().then((f) => {
      if (vivo) setAtivo(f.o02);
    });
    return () => {
      vivo = false;
    };
  }, []);

  async function gerar() {
    if (carregando) return;
    setCarregando(true);
    setErro(null);
    setFeedback(null);
    setMotivoAberto(false);
    try {
      setResumo(await buscarResumoHistorico(contactId));
    } catch {
      setErro(t("Não consegui montar o resumo agora. Tente de novo em instantes."));
    } finally {
      setCarregando(false);
    }
  }

  async function registrarFeedback(motivo: MotivoResumoIncorreto) {
    setFeedback("enviando");
    try {
      await enviarResumoIncorreto(contactId, motivo);
      setFeedback("ok");
      setMotivoAberto(false);
    } catch {
      setFeedback("erro");
    }
  }

  // Flag por tenant (default desligada): fica invisível até manager+ ligar.
  if (!ativo) return null;

  return (
    <div className={variante === "cartao" ? "rounded-card border border-border bg-card p-4" : "space-y-2"}>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={() => void gerar()} disabled={carregando}>
          {carregando ? t("Montando resumo…") : t("Resumir histórico")}
        </Button>
        <span className="text-xs text-muted-foreground">
          {t("Resumo efêmero: nada é salvo.")}
        </span>
      </div>

      {erro ? <p className="mt-2 text-sm text-error-fg">{erro}</p> : null}

      {resumo ? (
        <div className="mt-3 space-y-3">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-text">{resumo.nome}</p>
            <p className="text-xs text-muted-foreground">
              {t("Montado em")}{" "}
              {format(new Date(resumo.gerado_em), "dd/MM/yyyy HH:mm", { locale })}
            </p>
            <p className="text-xs text-muted-foreground">{t(resumo.aviso)}</p>
          </div>

          {resumo.blocos.map((bloco) => (
            <section key={bloco.id} aria-label={t(bloco.titulo)} className="space-y-1">
              <h3 className="text-xs font-semibold tracking-wide text-text uppercase">
                {t(bloco.titulo)}
              </h3>
              <ul className="space-y-1 text-sm">
                {bloco.linhas.map((linha, i) => (
                  <li key={`${linha.referencia}-${i}`} className="flex flex-wrap gap-x-2">
                    {variante === "cartao" ? (
                      <Link
                        href={linha.href}
                        className="text-text underline decoration-border underline-offset-2 hover:decoration-accent"
                      >
                        {linha.texto}
                      </Link>
                    ) : (
                      <span className="text-text">{linha.texto}</span>
                    )}
                    <span className="text-[11px] text-muted-foreground">[{linha.referencia}]</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}

          <div className="border-t border-border pt-2">
            {!motivoAberto ? (
              <button
                type="button"
                onClick={() => setMotivoAberto(true)}
                className="text-xs text-muted-foreground underline underline-offset-2 hover:text-text"
              >
                {t("Resumo incorreto")}
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">{t("O que houve?")}</span>
                {MOTIVOS.map((m) => (
                  <Button
                    key={m.id}
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={feedback === "enviando"}
                    onClick={() => void registrarFeedback(m.id)}
                  >
                    {t(m.rotulo)}
                  </Button>
                ))}
                <button
                  type="button"
                  onClick={() => setMotivoAberto(false)}
                  className="text-xs text-muted-foreground underline underline-offset-2"
                >
                  {t("Cancelar")}
                </button>
              </div>
            )}
            {feedback === "ok" ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {t("Feedback registrado sem salvar o resumo nem texto livre.")}
              </p>
            ) : null}
            {feedback === "erro" ? (
              <p className="mt-1 text-xs text-error-fg">
                {t("Não consegui registrar o feedback agora.")}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
