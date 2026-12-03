import * as Sentry from "@sentry/nextjs";
import { validarConfiguracaoStripe } from "@/lib/billing/config";

export async function register() {
  // Cobrança SaaS: chave live derruba o boot nos DOIS runtimes, antes de
  // qualquer request. Nenhuma decisão comercial foi tomada — não cobrar.
  validarConfiguracaoStripe();
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
    // Resolve o pepper do link curto no BOOT: se ele vier derivado do
    // INTERNAL_SECRET, o aviso único sai aqui e não no primeiro link emitido.
    // Import dinâmico de propósito — o módulo usa `node:crypto` e não pode
    // entrar no bundle do runtime edge.
    const { aquecerPepperDoOrcamento } = await import("./lib/comercial/pepper");
    aquecerPepperDoOrcamento();
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

export const onRequestError = Sentry.captureRequestError;
