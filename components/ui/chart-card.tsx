"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * ChartCard + ChartTable — todo gráfico tem resumo textual e tabela numérica
 * equivalente no DOM (D1-13 / A06, DESIGN.md §3.1). O botão “Ver tabela”
 * alterna a visibilidade visual; a tabela continua disponível a leitor de tela
 * mesmo quando recolhida (`sr-only`), nunca dependendo de tooltip ou cor.
 */
export interface ChartTableColumn {
  key: string;
  label: string;
  align?: "left" | "right";
}

export interface ChartTableProps {
  caption: string;
  columns: ChartTableColumn[];
  rows: Array<Record<string, React.ReactNode>>;
  className?: string;
}

export function ChartTable({ caption, columns, rows, className }: ChartTableProps) {
  return (
    <table className={cn("w-full border-collapse text-sm", className)}>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="border-b border-border text-xs text-muted-foreground">
          {columns.map((c) => (
            <th
              key={c.key}
              scope="col"
              className={cn(
                "py-1.5 pr-2 font-medium",
                c.align === "right" ? "text-right" : "text-left",
              )}
            >
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className="border-b border-border/60 last:border-0">
            {columns.map((c) => (
              <td
                key={c.key}
                className={cn(
                  "py-1 pr-2 text-text tabular-nums",
                  c.align === "right" ? "text-right" : "text-left",
                )}
              >
                {row[c.key] ?? "—"}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface ChartCardProps {
  title: string;
  description?: React.ReactNode;
  unit?: string;
  period?: string;
  source?: string;
  actions?: React.ReactNode;
  /** Resumo textual do gráfico para leitor de tela (role="img" aria-label). */
  summary: string;
  columns: ChartTableColumn[];
  rows: Array<Record<string, React.ReactNode>>;
  tableCaption: string;
  children: React.ReactNode;
  defaultShowTable?: boolean;
  className?: string;
}

export function ChartCard({
  title,
  description,
  unit,
  period,
  source,
  actions,
  summary,
  columns,
  rows,
  tableCaption,
  children,
  defaultShowTable = false,
  className,
}: ChartCardProps) {
  const [mostrarTabela, setMostrarTabela] = React.useState(defaultShowTable);
  const idGrafico = React.useId();
  const idTabela = `${idGrafico}-tabela`;
  const idTitulo = `${idGrafico}-titulo`;

  return (
    <section aria-labelledby={idTitulo} className={cn("rounded-xl border border-border bg-surface p-4", className)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={idTitulo} className="text-sm font-semibold tracking-[-0.01em] text-text">
            {title}
          </h3>
          {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          <button
            type="button"
            aria-expanded={mostrarTabela}
            aria-controls={idTabela}
            onClick={() => setMostrarTabela((v) => !v)}
            className="inline-flex min-h-11 items-center rounded-md px-2 text-xs font-medium text-accent-ink underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-600 lg:min-h-8"
          >
            {mostrarTabela ? "Ver gráfico" : "Ver tabela"}
          </button>
        </div>
      </div>
      {(unit || period || source) && (
        <p className="mt-1 text-xs text-muted-foreground">
          {[unit, period, source].filter(Boolean).join(" · ")}
        </p>
      )}
      <div
        role="img"
        aria-label={summary}
        className={cn("mt-3", mostrarTabela && "sr-only")}
      >
        {children}
      </div>
      <div id={idTabela} className={cn("mt-3", !mostrarTabela && "sr-only")}>
        <ChartTable caption={tableCaption} columns={columns} rows={rows} />
      </div>
    </section>
  );
}
