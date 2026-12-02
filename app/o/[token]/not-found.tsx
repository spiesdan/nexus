import { branding } from "@/lib/branding";

/**
 * A TELA DO LINK QUE NÃO VALE — agora com status 404 de verdade.
 *
 * O link chega pelo WhatsApp e é aberto no celular, às vezes dias depois. Antes,
 * o vencido era texto solto no canvas: sem a marca de quem mandou, sem cartão,
 * sem nada que dissesse "isto é o orçamento de alguém" — e o cliente não tinha
 * como saber se o link estava errado ou se o sistema tinha caído. O cartão e o
 * nome da instalação dão o mesmo contexto que a página válida (que já usa
 * `bg-card` e o nome da organização).
 *
 * O status HTTP vem do `notFound()` lançado por `page.tsx`; este arquivo só
 * desenha. O Next injeta `<meta name="robots" content="noindex">` em toda tela
 * de not-found, então o robots da página continua valendo aqui.
 */
export default function OrcamentoNaoEncontrado() {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-lg flex-col items-center justify-center px-5 py-8">
      <div className="w-full rounded-xl border bg-card p-6 text-center">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {branding().name}
        </p>
        <h1 className="mt-2 text-xl font-semibold">Link inválido ou vencido</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Peça um novo link para quem enviou o orçamento. Links antigos param de funcionar por
          segurança.
        </p>
      </div>
    </main>
  );
}
