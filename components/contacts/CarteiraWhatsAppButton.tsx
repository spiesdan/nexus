"use client";

import { Button } from "@/components/ui/button";
import { whatsappDoContato } from "@/lib/contacts/carteira-acoes";
import { ChatCircle } from "@/lib/ui/icons";

export interface CarteiraWhatsAppButtonProps {
  contato: { phone_number?: string | null; is_anonymized?: boolean | null };
  nome: string;
  /** Disparado no clique do próprio link (que abre em nova aba). Nunca grava nada por si. */
  aoClicar?: () => void;
  variante?: "icone" | "botao";
  className?: string;
}

const ROTULO_CURTO: Record<string, string> = {
  anonimizado: "WhatsApp indisponível",
  sem_telefone: "Sem telefone",
  invalido: "Telefone inválido",
};

/**
 * O WHATSAPP DA CARTEIRA — um link de verdade, em nova aba.
 *
 * Regras do dono (briefing, decisões fixas):
 *  - `<a href="https://wa.me/<E164>" target="_blank" rel="noopener noreferrer">`,
 *    sem `text=`/mensagem pronta e sem `window.open` (bloqueador de pop-up e
 *    gesto real);
 *  - sem telefone válido (ou anonimizado por LGPD) não há link: botão
 *    desabilitado com o motivo escrito;
 *  - abrir o WhatsApp NÃO marca ninguém como contatado. O clique só avisa a
 *    tela, que pergunta à pessoa antes de gravar qualquer coisa.
 */
export function CarteiraWhatsAppButton({
  contato,
  nome,
  aoClicar,
  variante = "icone",
  className,
}: CarteiraWhatsAppButtonProps) {
  const alvo = whatsappDoContato(contato);

  if (!alvo.ok) {
    const rotuloIndisponivel = `WhatsApp indisponível: ${alvo.explicacao}`;
    if (variante === "botao") {
      return (
        <Button
          type="button"
          variant="outline"
          disabled
          className={className ?? "min-h-11 w-full"}
          aria-label={rotuloIndisponivel}
          title={alvo.explicacao}
        >
          <ChatCircle size={16} aria-hidden />
          <span>{ROTULO_CURTO[alvo.motivo] ?? "WhatsApp indisponível"}</span>
        </Button>
      );
    }
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled
        className={className ?? "h-10 w-10"}
        aria-label={rotuloIndisponivel}
        title={alvo.explicacao}
      >
        <ChatCircle size={18} aria-hidden />
      </Button>
    );
  }

  if (variante === "botao") {
    return (
      <Button asChild variant="outline" className={className ?? "min-h-11 w-full"}>
        <a
          href={alvo.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Abrir WhatsApp de ${nome}`}
          onClick={() => aoClicar?.()}
        >
          <ChatCircle size={16} aria-hidden />
          <span>WhatsApp</span>
        </a>
      </Button>
    );
  }

  return (
    <Button asChild variant="ghost" size="icon" className={className ?? "h-10 w-10"}>
      <a
        href={alvo.href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Abrir WhatsApp de ${nome}`}
        title="Abrir WhatsApp em nova aba"
        onClick={() => aoClicar?.()}
      >
        <ChatCircle size={18} aria-hidden />
      </a>
    </Button>
  );
}
