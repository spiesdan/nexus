import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Não encontrado",
  robots: { index: false, follow: false },
};

/**
 * 404 uniforme das páginas públicas (`/public/tracking` e `/public/inspection`).
 *
 * O corpo não depende do número, do token nem do motivo: credencial inválida,
 * token de outra organização, PIN errado e número inexistente caem todos aqui,
 * com o mesmo HTML e os mesmos cabeçalhos. Assim a resposta não enumera cargas
 * nem tokens válidos.
 */
export default function PublicoNaoEncontrado() {
  return (
    <main id="conteudo" className="min-h-dvh bg-bg px-4 py-10 text-text sm:px-6">
      <div className="mx-auto w-full max-w-lg space-y-2">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">404</p>
        <h1 className="text-2xl font-medium tracking-tight">Não encontrado</h1>
        <p className="text-sm text-muted-foreground">
          Este link não existe, expirou ou não está disponível.
        </p>
      </div>
    </main>
  );
}
