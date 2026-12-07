import * as React from "react";
import { createRoot } from "react-dom/client";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { ToasterDoProduto } from "@/components/feedback/ToasterDoProduto";
import { ApiError } from "@/lib/api/types";

function Bancada() {
  React.useEffect(() => {
    showApiError(
      new ApiError(
        422,
        "validation_failed",
        {
          pedidos: [
            { numero: 19878, campos_faltando: ["logradouro", "cidade"] },
            { numero: 19879, campos_faltando: ["logradouro"] },
            { numero: 19880, campos_faltando: ["cidade"] },
          ],
        },
        "req-demo",
        "Não foi possível incluir os pedidos na carga.",
      ),
    );
  }, []);
  return (
    <>
      <ToasterDoProduto />
      <main
        className="mx-auto max-w-3xl p-6 text-sm text-muted-foreground"
        style={{ paddingTop: 320 }}
      >
        Aviso de erro com pedidos e campos faltantes.
      </main>
    </>
  );
}

createRoot(document.getElementById("raiz")!).render(<Bancada />);
