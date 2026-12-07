import * as React from "react";
import { createRoot } from "react-dom/client";

import { AvisoIbscbs, SeloIbscbs } from "@/components/fiscal/AvisoIbscbs";
import { Badge } from "@/components/ui/badge";

const MENSAGEM =
  "Nota de competência 2027 emitida sem o grupo IBSCBS porque o RTC não está configurado. O cliente não poderá tomar o crédito de IBS/CBS desta nota.";

function Linha({ comEvento }: { comEvento: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-3 text-sm">
      <Badge variant="success">Autorizada</Badge>
      <Badge variant="neutral">Venda</Badge>
      {comEvento ? <SeloIbscbs mensagem={MENSAGEM} /> : null}
      <span className="ml-auto text-xs text-muted-foreground">
        {comEvento ? "Nota 1042/1" : "Nota 1043/1"}
      </span>
    </div>
  );
}

function Bancada() {
  return (
    <main className="mx-auto max-w-4xl space-y-6 p-6">
      <section className="space-y-2">
        <h1 className="text-sm font-semibold text-text">Lista de notas — com e sem o evento</h1>
        <Linha comEvento />
        <Linha comEvento={false} />
      </section>
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2 rounded-xl border border-border bg-card p-3">
          <p className="text-xs font-medium text-muted-foreground">Detalhe com o evento</p>
          <AvisoIbscbs mensagem={MENSAGEM} />
        </div>
        <div className="space-y-2 rounded-xl border border-border bg-card p-3">
          <p className="text-xs font-medium text-muted-foreground">Detalhe sem o evento</p>
          <AvisoIbscbs />
        </div>
      </section>
    </main>
  );
}

createRoot(document.getElementById("raiz")!).render(<Bancada />);
