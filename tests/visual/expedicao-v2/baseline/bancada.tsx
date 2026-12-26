/**
 * BANCADA DE BASELINE — Expedição atual, lista de cargas.
 *
 * Monta o componente REAL `ExpedicaoClient` (o mesmo de `/app/expedicao`) com
 * fixtures. Sem Supabase, sem auth, sem banco: é um retrato fiel do componente
 * de produção com dado sintético, não uma maquete.
 */
import * as React from "react";
import { createRoot } from "react-dom/client";

import { ExpedicaoClient } from "@/app/app/expedicao/_client";
import { ConfirmacaoProvider } from "@/components/nexus-ui/forms/ConfirmacaoProvider";

import { CARGAS, EXCECOES, PROGRESSO, SITUACAO, TEXTOS } from "./fixtures";

const raiz = document.getElementById("raiz");
if (!raiz) throw new Error("bancada baseline: #raiz ausente");

createRoot(raiz).render(
  <ConfirmacaoProvider>
    <div className="min-h-screen bg-background text-text">
      <ExpedicaoClient
        inicial={CARGAS}
        situacao={SITUACAO}
        excecoes={EXCECOES}
        progresso={PROGRESSO}
        podeCriar
        textos={TEXTOS}
      />
    </div>
  </ConfirmacaoProvider>,
);
