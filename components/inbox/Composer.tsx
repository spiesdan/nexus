"use client";
import { useT } from "@/hooks/i18n/useT";
import { nexusToast } from "@/components/nexus-ui/feedback/nexus-toast";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import dynamic from "next/dynamic";
import { Microphone, PaperPlaneTilt } from "@/lib/ui/icons";
import { Button } from "@/components/ui/button";
import { AttachMenu } from "@/components/inbox/composer/AttachMenu";
import { AttachmentPreviewDialog } from "@/components/inbox/composer/AttachmentPreviewDialog";
import { ContactPickerDialog } from "@/components/inbox/composer/ContactPickerDialog";
import { DraftReplyButton } from "@/components/inbox/composer/DraftReplyButton";
import { NexusAiSuggestion } from "@/components/nexus-ui/ai/NexusAi";
import { EmojiButton } from "@/components/inbox/composer/EmojiButton";
import { resolveSlash, TemplateMenu } from "@/components/inbox/composer/TemplateMenu";
import { useCreateNote } from "@/hooks/inbox/useCreateNote";
import { useMessageTemplates, type MessageTemplate } from "@/hooks/inbox/useMessageTemplates";
import { X } from "lucide-react";
import { useSendMessage } from "@/hooks/inbox/useSendMessage";
import { useUploadMedia } from "@/hooks/inbox/useUploadMedia";
import { imagemDoClipboard } from "@/lib/inbox/clipboard-image";
import { interpolateTemplate } from "@/lib/inbox/template-vars";
import { cn } from "@/lib/utils";

// P2: o gravador (MediaRecorder + upload + envio) sai do first load da inbox;
// o botão de microfone estático só carrega o chunk quando o usuário aciona.
const AudioRecorderLazy = dynamic(
  () => import("@/components/inbox/composer/AudioRecorder").then((m) => m.AudioRecorder),
  {
    ssr: false,
    loading: () => <CarregandoGravador />,
  },
);

function CarregandoGravador() {
  const t = useT();
  return (
    <Button
      type="button"
      size="icon"
      className="h-10 w-10 shrink-0 lg:h-10 lg:w-10"
      aria-label={t("Gravar áudio")}
      title={t("Carregando o gravador de áudio…")}
      disabled
    >
      <Microphone size={16} weight="fill" aria-hidden />
    </Button>
  );
}

export interface ComposerHandle {
  focus: () => void;
}

interface Props {
  conversationId: string;
  disabled?: boolean;
  /** Set true when contact is blocked / anonymized — explanation shown. */
  blockedReason?: string | null;
  /**
   * Janela de 24h fechada: barra a RESPOSTA, e só ela.
   *
   * Separado de `blockedReason` porque a nota interna nunca chega ao cliente —
   * a regra da plataforma não a alcança, e barrá-la tira do atendente
   * justamente o lugar onde ele registra por que a conversa esfriou. A primeira
   * versão deste bloqueio usava `blockedReason` e levou a nota junto.
   */
  janelaFechada?: string | null;
  /**
   * A mensagem que esta resposta CITA, quando o atendente escolheu responder
   * "em cima" de uma. `null` = envio solto, o caso comum.
   *
   * Vem de fora e não daqui porque quem escolhe é a lista de mensagens: o
   * composer só precisa mostrar o que foi escolhido e mandá-lo junto.
   */
  respondendo?: { id: string; body: string | null; direction: string } | null;
  /** Desfaz a escolha — o `x` da faixa de citação. */
  onCancelarResposta?: () => void;
  /** Nome do contato da conversa, para interpolar {{nome}}/{{primeiro_nome}} do template escolhido. */
  contactName?: string | null;
  /** Contato da conversa — excluído do seletor de cartão compartilhado. */
  currentContactId?: string | null;
}

export const Composer = forwardRef<ComposerHandle, Props>(function Composer(
  {
    conversationId,
    disabled,
    blockedReason,
    janelaFechada,
    contactName,
    currentContactId,
    respondendo,
    onCancelarResposta,
  },
  ref,
) {
  const t = useT();
  const [text, setText] = useState("");
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const [audioSolicitado, setAudioSolicitado] = useState(false);
  // Sugestão da IA aguardando decisão explícita: nunca entra no campo sozinha
  // (o botão gerava e aplicava direto). Aprovar preenche para editar/enviar;
  // descartar some sem tocar no que já foi digitado.
  const [sugestao, setSugestao] = useState<string | null>(null);
  // Sair do estado "sem texto" (digitar ou trocar para nota) descarta o pedido
  // de áudio; ao voltar a ficar vazio o botão estático volta, sem auto-gravar.
  useEffect(() => {
    if (text.trim() || mode === "note") {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAudioSolicitado(false);
    }
  }, [text, mode]);
  // Sugestão vale para UMA conversa: trocar de conversa com ela aberta
  // responderia a pessoa errada com o contexto da anterior.
  useEffect(() => {
    setSugestao(null);
  }, [conversationId]);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const send = useSendMessage();
  const upload = useUploadMedia();
  const createNote = useCreateNote();
  const templates = useMessageTemplates();
  const slash = resolveSlash(text);
  const menuOpen = mode === "reply" && slash.open && !menuDismissed;

  useImperativeHandle(ref, () => ({
    focus: () => taRef.current?.focus(),
  }));

  // send/createNote fora do disable: o texto some na hora do envio; travar o campo
  // até a API voltar impedia digitar a próxima mensagem com o campo ainda cheio.
  const isDisabled = disabled || !!blockedReason || upload.isPending;
  // A janela só alcança o que SAI. Em modo nota o composer segue liberado: a
  // nota interna nunca chega ao cliente, e é onde o atendente registra por que
  // a conversa esfriou — barrá-la tira exatamente o que ainda dá para fazer.
  const respostaBarrada = isDisabled || (mode === "reply" && !!janelaFechada);

  function autoresize() {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
  }

  function handleSubmit() {
    const body = text.trim();
    if (!body || (mode === "note" ? isDisabled : respostaBarrada)) return;

    /*
     * OFFLINE, O ENVIO NÃO SAI — E O TEXTO NÃO PODE SUMIR.
     *
     * O TanStack Query pausa MUTATIONS quando o navegador está sem rede (o
     * mesmo modo `online` que pausa as queries). Não é erro, não é sucesso: a
     * mutation fica pendente. Como este composer limpa o campo ANTES de saber
     * o resultado — de propósito, para dar para digitar a próxima —, sem esta
     * guarda o parágrafo escrito ficava perdido, sem toast e sem aviso, e a
     * mensagem sairia sozinha quando a rede voltasse.
     *
     * A checagem é `navigator.onLine === false`, e não a mutation: é a única
     * que responde ANTES de o texto ser apagado. Wi-Fi sem internet
     * (`onLine: true`) cai no erro normal, que restaura o texto.
     */
    const semRede = typeof navigator !== "undefined" && navigator.onLine === false;
    if (semRede) {
      nexusToast.warning(
        t(
          "Sem conexão: a mensagem não saiu. Ela continua aqui para você enviar quando a rede voltar.",
        ),
      );
      return;
    }

    setText("");
    requestAnimationFrame(() => autoresize());

    const restoreOnError = () => {
      setText(body);
      requestAnimationFrame(() => autoresize());
    };

    if (mode === "note") {
      createNote.mutate({ conversation_id: conversationId, body }, { onError: restoreOnError });
      return;
    }
    send.mutate(
      {
        conversation_id: conversationId,
        body,
        type: "text",
        ...(respondendo ? { reply_to_message_id: respondendo.id } : {}),
      },
      {
        onSuccess: () => {
          setText("");
          // A citação vale para UMA mensagem. Mantê-la depois do envio faria a
          // próxima frase sair citando algo que o atendente já respondeu.
          onCancelarResposta?.();
          requestAnimationFrame(() => autoresize());
        },
        // Do upstream, e fica: sem isto o texto some quando o envio falha, e
        // quem escreveu um parágrafo o perde sem ter como recuperá-lo.
        onError: restoreOnError,
      },
    );
  }

  function applyTemplate(t: MessageTemplate) {
    const filled = interpolateTemplate(t.body, { name: contactName ?? null });
    setText(filled);
    setMenuDismissed(true);
    const ta = taRef.current;
    if (!ta) return;
    requestAnimationFrame(() => {
      ta.focus();
      ta.selectionStart = ta.selectionEnd = filled.length;
      autoresize();
    });
  }

  function applyDraft(draft: string) {
    // O rascunho é uma resposta COMPLETA sugerida — substitui o conteúdo, nunca
    // concatena (inserir no cursor grudaria dois textos completos, gerando uma
    // mensagem sem sentido). O vendedor edita/envia a partir daqui.
    setText(draft);
    requestAnimationFrame(() => {
      taRef.current?.focus();
      autoresize();
    });
  }

  /**
   * Ctrl/Cmd+V com imagem no clipboard cai no MESMO caminho do menu "+":
   * abre o preview com legenda e envia por ali. Nada de atalho paralelo — a
   * validação, o toast de erro e o retry já vivem lá.
   *
   * As três guardas antes de olhar o clipboard não são zelo: em "Nota interna"
   * não existe anexo (a nota é só texto e o envio nem passa pelo upload), com
   * um anexo já em preview a colagem substituiria em silêncio o que o operador
   * escolheu, e desabilitado é desabilitado. Em qualquer um desses casos o
   * Ctrl+V precisa continuar sendo o Ctrl+V de sempre.
   */
  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (mode !== "reply" || respostaBarrada || pendingFile) return;
    const imagem = imagemDoClipboard(e.clipboardData, new Date());
    if (!imagem) return; // colagem de texto segue o caminho normal do browser
    e.preventDefault();
    setPendingFile(imagem);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Escape" && menuOpen) {
      setMenuDismissed(true);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (menuOpen) return; // deixa o Enter pro menu; não envia /query como mensagem
      handleSubmit();
    }
  }

  if (blockedReason) {
    return (
      <div className="border-t border-border bg-muted/40 px-4 py-3 text-center text-xs text-muted-foreground">
        {blockedReason}
      </div>
    );
  }

  return (
    <>
      <div
        className={cn(
          // `.composer` da referência: filete em cima, 10/18/14 de respiro
          // (grade §15: 16 de lateral), fundo de painel — e o campo em
          // `--surface`, um degrau acima.
          "relative border-t border-border bg-card px-4 pt-2.5 pb-3.5",
          mode === "note" && "border-warning/40 bg-warning-bg",
        )}
      >
        <TemplateMenu
          open={menuOpen}
          query={slash.query}
          templates={templates.data ?? []}
          onPick={applyTemplate}
          onClose={() => setMenuDismissed(true)}
        />
        {/*
          ABAS DE MODO — sublinhado da referência, não pílula.
          Pílula cheia aqui brigava com a cor do fundo inteiro (em "Nota
          interna" o composer já tinta `warning-bg`, e a pílula `warning`
          em cima virava um bloco de cor sólido dentro do outro). O
          sublinhado diz o mesmo com 2px: qual modo está ativo, pela cor
          da marca (responder) e do aviso (nota).
        */}
        <div className="mb-2 flex gap-4">
          <button
            type="button"
            onClick={() => setMode("reply")}
            className={cn(
              "border-b-2 px-0 py-1 text-sm font-semibold transition-colors",
              mode === "reply"
                ? "border-accent text-accent-ink"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t("Responder")}
          </button>
          <button
            type="button"
            onClick={() => setMode("note")}
            className={cn(
              "border-b-2 px-0 py-1 text-sm font-semibold transition-colors",
              mode === "note"
                ? "border-warning text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t("Nota interna")}
          </button>
        </div>
        {/*
          A FAIXA DA CITAÇÃO — o que o atendente escolheu responder.

          Fica ACIMA do campo, como no WhatsApp, e não dentro dele: o texto
          citado pode ter várias linhas, e empurrá-lo para dentro do campo faria
          o que se digita disputar espaço com o que se cita.

          `line-clamp-2` porque o objetivo é reconhecer qual mensagem é, não
          relê-la — ela está logo acima, no fio.
        */}
        {respondendo && mode === "reply" && (
          <div className="mb-1 flex items-start gap-2 rounded-lg border-l-2 border-primary bg-muted/60 px-2 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-medium text-primary">
                {respondendo.direction === "outbound" ? t("Você") : t("Cliente")}
              </div>
              <div className="line-clamp-2 text-xs text-muted-foreground">
                {respondendo.body?.trim() || t("(sem texto)")}
              </div>
            </div>
            <button
              type="button"
              onClick={onCancelarResposta}
              aria-label={t("Cancelar resposta")}
              className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </div>
        )}
        {sugestao && mode === "reply" && (
          <div className="mb-1.5">
            <NexusAiSuggestion
              text={sugestao}
              sourceLabel={t("rascunho do agente")}
              approveLabel={t("Usar no campo")}
              onApprove={() => {
                applyDraft(sugestao);
                setSugestao(null);
              }}
              onDismiss={() => setSugestao(null)}
            />
          </div>
        )}
        <div className="flex items-end gap-2">
          {mode === "reply" && (
            <AttachMenu
              disabled={respostaBarrada}
              onPick={setPendingFile}
              onPickContact={() => setContactPickerOpen(true)}
            />
          )}
          {mode === "reply" && (
            <DraftReplyButton
              conversationId={conversationId}
              disabled={isDisabled}
              onDraft={setSugestao}
            />
          )}
          <EmojiButton
            disabled={isDisabled}
            onPick={(emoji) => {
              const ta = taRef.current;
              if (!ta) {
                setText((t) => t + emoji);
                return;
              }
              const start = ta.selectionStart ?? text.length;
              const end = ta.selectionEnd ?? text.length;
              const next = text.slice(0, start) + emoji + text.slice(end);
              setText(next);
              requestAnimationFrame(() => {
                ta.focus();
                ta.selectionStart = ta.selectionEnd = start + emoji.length;
                autoresize();
              });
            }}
          />
          <textarea
            ref={taRef}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (!resolveSlash(e.target.value).open) setMenuDismissed(false);
              autoresize();
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            rows={1}
            // O atalho saiu do placeholder e foi para o diálogo de atalhos (`?`)
            // e para o `title` aqui. Dois motivos, nesta ordem: ele some assim
            // que se digita a primeira letra — isto é, some justamente quando
            // você ia quebrar linha —; e, com a coluna do inbox mais estreita
            // depois do conserto do layout, a frase quebrava em duas linhas
            // dentro de um campo de uma linha só.
            //
            // "(só o time vê)" FICA: não é atalho, é consequência. Quem escreve
            // uma nota interna precisa saber que ela não vai para o cliente, e
            // essa informação não pode depender de abrir um diálogo.
            placeholder={
              mode === "note"
                ? t("Escreva uma nota interna… (só o time vê)")
                : t("Escreva uma mensagem…")
            }
            title={
              mode === "note"
                ? t("Enter salva a nota · Shift+Enter quebra linha")
                : t("Enter envia · Shift+Enter quebra linha")
            }
            className={cn(
              // Campo `.input` da referência a 40px: raio 8, 12px de recuo,
              // fundo `--surface` (um degrau acima do painel do composer) — o
              // `bg-white` fixo virava pílula branca no tema escuro, e o
              // `bg-card` igual ao do painel sumia com a borda do campo.
              "max-h-40 min-h-10 flex-1 resize-none rounded-lg border border-input bg-muted px-3 py-2.5 text-sm",
              "placeholder:text-muted-foreground focus:ring-1 focus:ring-ring focus:outline-hidden",
            )}
            disabled={mode === "note" ? isDisabled : respostaBarrada}
            aria-label={t("Mensagem")}
          />
          {text.trim() || mode === "note" ? (
            <Button
              type="button"
              size="icon"
              // `.send` da referência: 40px redondo na cor da marca.
              className="h-10 w-10 shrink-0 rounded-full lg:h-10 lg:w-10"
              onClick={handleSubmit}
              disabled={(mode === "note" ? isDisabled : respostaBarrada) || !text.trim()}
              aria-label={t("Enviar")}
            >
              <PaperPlaneTilt size={16} weight="fill" aria-hidden />
            </Button>
          ) : (
            audioSolicitado ? (
              <AudioRecorderLazy
                conversationId={conversationId}
                disabled={respostaBarrada}
                autoStart
                onClose={() => setAudioSolicitado(false)}
              />
            ) : (
              <Button
                type="button"
                size="icon"
                className="h-10 w-10 shrink-0 lg:h-10 lg:w-10"
                aria-label={t("Gravar áudio")}
                onClick={() => setAudioSolicitado(true)}
                disabled={respostaBarrada}
              >
                <Microphone size={16} weight="fill" aria-hidden />
              </Button>
            )
          )}
        </div>
      </div>
      <AttachmentPreviewDialog
        file={pendingFile}
        sending={upload.isPending || send.isPending}
        onCancel={() => setPendingFile(null)}
        onSend={async (caption) => {
          if (!pendingFile) return;
          try {
            const uploaded = await upload.mutateAsync({ conversationId, file: pendingFile });
            send.mutate(
              {
                conversation_id: conversationId,
                type: uploaded.kind,
                body: caption || undefined,
                media_storage_path: uploaded.storage_path,
                media_mime: uploaded.media_mime,
                media_size_bytes: uploaded.media_size_bytes,
              },
              { onSuccess: () => setPendingFile(null) },
            );
          } catch {
            // toast já disparado pelo onError de useUploadMedia; dialog fica aberto p/ retry
            return;
          }
        }}
      />
      <ContactPickerDialog
        open={contactPickerOpen}
        onOpenChange={setContactPickerOpen}
        excludeContactId={currentContactId}
        sending={send.isPending}
        onPick={(payload) => {
          send.mutate(
            {
              conversation_id: conversationId,
              type: "contact",
              metadata: payload.contactId
                ? { shared_contact_id: payload.contactId }
                : {
                    shared_contact: {
                      name: payload.name,
                      phone_number: payload.phone_number,
                    },
                  },
            },
            { onSuccess: () => setContactPickerOpen(false) },
          );
        }}
      />
    </>
  );
});
