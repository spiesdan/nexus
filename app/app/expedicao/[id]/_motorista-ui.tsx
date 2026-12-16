"use client";

import * as React from "react";
import { createPortal } from "react-dom";

import { CheckCircle, CircleNotch, Warning, X } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

export const BOTAO_PRIMARIO =
  "flex h-14 min-h-14 w-full items-center justify-center gap-2 rounded-[16px] px-4 text-[17px] font-semibold leading-none text-white transition-colors disabled:pointer-events-none disabled:opacity-60";
export const BOTAO_SECUNDARIO =
  "flex h-12 min-h-12 items-center justify-center gap-2 rounded-[14px] border-[1.5px] px-3 text-[15px] font-semibold leading-none transition-colors disabled:pointer-events-none disabled:opacity-50";
export const ALVO_48 =
  "inline-flex h-12 min-h-12 min-w-12 items-center justify-center";

export function Spinner({ className }: { className?: string }) {
  return <CircleNotch size={18} aria-hidden className={cn("animate-spin", className)} />;
}

/**
 * Folha inferior única da cabine (T4/T5/sync/menu/confirmações).
 *
 * `role="dialog"`, `aria-modal`, foco preso, Esc fecha e o foco volta ao
 * gatilho ao fechar (AC-24). O scrim é um botão sem foco para fechar no toque.
 */
export function BottomSheet({
  aberto,
  aoFechar,
  titulo,
  descricao,
  children,
  rodape,
  larguraAltura = "",
  testId = "bottom-sheet",
  fecharNoScrim = true,
}: {
  aberto: boolean;
  aoFechar: () => void;
  titulo: string;
  descricao?: React.ReactNode;
  children: React.ReactNode;
  rodape?: React.ReactNode;
  /** Ex.: `h-[86dvh]` para o Roteiro. Vazio = altura pelo conteúdo. */
  larguraAltura?: string;
  testId?: string;
  fecharNoScrim?: boolean;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const anterior = React.useRef<HTMLElement | null>(null);
  const titleId = React.useId();

  React.useEffect(() => {
    if (!aberto) return;
    anterior.current = document.activeElement as HTMLElement | null;
    const timer = window.setTimeout(() => {
      const primeiro = ref.current?.querySelector<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      (primeiro ?? ref.current)?.focus();
    }, 0);
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key === "Escape") {
        evento.preventDefault();
        aoFechar();
        return;
      }
      if (evento.key !== "Tab" || !ref.current) return;
      const focaveis = Array.from(
        ref.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.getClientRects().length > 0 || el === document.activeElement);
      if (focaveis.length === 0) {
        evento.preventDefault();
        ref.current.focus();
        return;
      }
      const primeiro = focaveis[0]!;
      const ultimo = focaveis[focaveis.length - 1]!;
      if (evento.shiftKey && document.activeElement === primeiro) {
        evento.preventDefault();
        ultimo.focus();
      } else if (!evento.shiftKey && document.activeElement === ultimo) {
        evento.preventDefault();
        primeiro.focus();
      }
    };
    document.addEventListener("keydown", aoTeclar);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", aoTeclar);
      anterior.current?.focus?.();
    };
  }, [aberto, aoFechar]);

  if (!aberto || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex flex-col justify-end" data-testid={testId}>
      {fecharNoScrim ? (
        <button
          type="button"
          aria-label="Fechar"
          tabIndex={-1}
          onClick={aoFechar}
          className="absolute inset-0 h-full w-full cursor-default bg-black/60"
        />
      ) : (
        <div aria-hidden className="absolute inset-0 bg-black/60" />
      )}
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          "relative mx-auto flex w-full max-w-xl flex-col rounded-t-[24px] border-t shadow-2xl outline-hidden",
          larguraAltura,
        )}
        style={{
          background: "var(--driver-surface)",
          color: "var(--driver-text)",
          borderColor: "var(--driver-border)",
          maxHeight: "calc(100dvh - 8px)",
          paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))",
        }}
      >
        <div className="flex shrink-0 justify-center pt-2 pb-1">
          <span
            aria-hidden
            className="h-1 w-10 rounded-full"
            style={{ background: "var(--driver-border-strong)" }}
          />
        </div>
        <header className="flex shrink-0 items-start gap-3 px-4 pb-3">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-[20px] leading-tight font-semibold">
              {titulo}
            </h2>
            {descricao ? (
              <p className="mt-1 text-[14px] leading-snug" style={{ color: "var(--driver-muted)" }}>
                {descricao}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={aoFechar}
            aria-label="Fechar"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-full border"
            style={{
              borderColor: "var(--driver-border-strong)",
              color: "var(--driver-text)",
            }}
          >
            <X size={20} aria-hidden />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-1">{children}</div>
        {rodape ? (
          <div
            className="shrink-0 space-y-2 border-t px-4 pt-3"
            style={{ borderColor: "var(--driver-border)" }}
          >
            {rodape}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

export function SnackbarMotorista({
  texto,
  bottom,
  tom = "ok",
}: {
  texto: string;
  bottom: number;
  tom?: "ok" | "erro";
}) {
  const cor = tom === "erro" ? "var(--driver-danger)" : "var(--driver-primary)";
  return (
    <div
      role="status"
      aria-live="assertive"
      data-testid="snackbar-motorista"
      className="pointer-events-none fixed inset-x-3 z-[80] mx-auto flex max-w-lg items-center gap-2 rounded-[14px] px-4 py-3 text-[15px] leading-snug font-semibold text-white shadow-2xl"
      style={{ bottom: Math.max(16, bottom), background: cor }}
    >
      {tom === "erro" ? (
        <Warning size={20} aria-hidden className="shrink-0" />
      ) : (
        <CheckCircle size={20} aria-hidden className="shrink-0" />
      )}
      <span className="min-w-0 flex-1">{texto}</span>
    </div>
  );
}
