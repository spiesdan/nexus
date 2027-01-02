"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { NexusPageHeader } from "@/components/nexus-ui/layout/NexusPageHeader";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { useDebouncedCallback } from "@/hooks/useDebouncedCallback";
import {
  buscarEntidadesComFalhas,
  MINIMO_DE_LETRAS,
  ROTULOS,
  SECAO_IDS,
  sugestoesDeRefino,
  telasQueCasam,
  type FiltrosDeBusca,
  type ItemDeBusca,
  type SecaoDeBusca,
  type SecaoId,
} from "@/lib/busca/global";
import { MagnifyingGlass } from "@/lib/ui/icons";
import { ehHrefExterno, NAV_GROUPS, searchable, type NavDestination } from "@/lib/navigation/registry";
import { cn } from "@/lib/utils";

/**
 * Os resultados da busca global, com o termo que veio na URL já no campo.
 *
 * Diferente da paleta, cada linha aqui é um `<a>` de verdade: a página é para
 * quem quer OLHAR os resultados (ler, escolher com o Tab, compartilhar a URL),
 * não para quem está lançando para a próxima tela — Enter no campo pega o
 * primeiro resultado, e o resto se navega como qualquer lista.
 */

const ROTULO_GRUPO = new Map(NAV_GROUPS.map((g) => [g.id, g.label]));

/**
 * Status válidos por entidade (os mesmos CHECKs do banco), com RÓTULO legível
 * para a tela. `valor` cru é o que vai na query; o usuário nunca lê `snake_case`
 * ou token em inglês.
 */
const STATUS_POR_ENTIDADE: Partial<
  Record<SecaoId, ReadonlyArray<{ valor: string; rotulo: string }>>
> = {
  conversas: [
    { valor: "open", rotulo: "Aberta" },
    { valor: "pending", rotulo: "Pendente" },
    { valor: "resolved", rotulo: "Resolvida" },
    { valor: "claimed", rotulo: "Atendida" },
    { valor: "ai_handling", rotulo: "Com a IA" },
    { valor: "closed", rotulo: "Fechada" },
    { valor: "archived", rotulo: "Arquivada" },
  ],
  pedidos: [
    { valor: "rascunho", rotulo: "Em orçamento" },
    { valor: "em_analise", rotulo: "Em análise" },
    { valor: "aprovado", rotulo: "Aprovado" },
    { valor: "faturado", rotulo: "Faturado" },
    { valor: "concluido", rotulo: "Em aberto" },
    { valor: "expedido", rotulo: "Expedido" },
    { valor: "entregue", rotulo: "Entregue" },
    { valor: "cancelado", rotulo: "Cancelado" },
  ],
  leads: [
    { valor: "open", rotulo: "Aberto" },
    { valor: "won", rotulo: "Ganho" },
    { valor: "lost", rotulo: "Perdido" },
  ],
};

interface Bloco {
  rotulo: string;
  itens: ItemDeBusca[];
}

export function BuscaClient({ q }: { q: string }) {
  const t = useT();
  const router = useRouter();
  const { user, activeOrg, expedicaoHref } = useAuth();
  const [busca, setBusca] = useState(q);
  const [secoes, setSecoes] = useState<SecaoDeBusca[]>([]);
  const [entidade, setEntidade] = useState<SecaoId | "">("");
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [status, setStatus] = useState("");
  /**
   * A busca é assíncrona e a tela mostrava "Nada encontrado" ANTES da resposta:
   * o `blocos.length === 0` do primeiro render era lido como ausência de
   * resultado. Quem digitava "maria" e tinha 40 clientes via a página afirmar
   * que não existia nada. Só se declara vazio depois que a consulta DESTE termo
   * terminou.
   */
  const [carregando, setCarregando] = useState(false);
  // Entidades que NÃO puderam ser consultadas nesta busca. Sem isto, a seção
  // ausente virava "nada encontrado" — uma afirmação sobre o negócio em cima de
  // uma falha de rede.
  const [falharam, setFalharam] = useState<string[]>([]);
  const consultaAtual = useRef(0);

  const visiveis = useMemo(
    () => searchable(user.is_platform_admin, activeOrg?.role ?? null, expedicaoHref),
    [user.is_platform_admin, activeOrg?.role, expedicaoHref],
  );

  const telas = useMemo(() => telasQueCasam(visiveis, busca), [busca, visiveis]);

  const intervaloInvalido = de !== "" && ate !== "" && de > ate;
  const filtros = useMemo<FiltrosDeBusca>(
    () => ({
      ...(entidade ? { entidade } : {}),
      ...(de ? { de } : {}),
      ...(ate ? { ate } : {}),
      ...(status ? { status } : {}),
    }),
    [entidade, de, ate, status],
  );

  const buscar = useDebouncedCallback((termo: string) => {
    const seq = ++consultaAtual.current;
    if (termo.trim().length < MINIMO_DE_LETRAS || intervaloInvalido) {
      setSecoes([]);
      setFalharam([]);
      setCarregando(false);
      return;
    }
    setCarregando(true);
    void buscarEntidadesComFalhas(termo, 10, filtros)
      .then((r) => {
        // Resposta de um termo antigo não sobrescreve a do termo atual.
        if (seq !== consultaAtual.current) return;
        setSecoes(r.secoes);
        setFalharam(r.falharam);
      })
      .finally(() => {
        if (seq === consultaAtual.current) setCarregando(false);
      });
  }, 300);

  useEffect(() => {
    buscar(busca);
  }, [busca, entidade, de, ate, status, intervaloInvalido, buscar]);

  const blocos = useMemo<Bloco[]>(() => {
    const saida: Bloco[] = [];
    if (telas.length > 0) {
      saida.push({
        rotulo: "Telas",
        itens: telas.map((d: NavDestination) => ({
          id: d.href,
          href: d.href,
          titulo: t(d.label),
          subtitulo: `${t(ROTULO_GRUPO.get(d.group) ?? "")} — ${t(d.description)}`,
        })),
      });
    }
    for (const secao of secoes) saida.push({ rotulo: t(secao.rotulo), itens: secao.itens });
    return saida;
  }, [telas, secoes, t]);

  // "Vazio" só depois da resposta, e só se o termo tem tamanho para buscar.
  const vazia =
    busca.trim().length >= MINIMO_DE_LETRAS &&
    !carregando &&
    blocos.length === 0 &&
    falharam.length === 0;
  // Nomes legíveis do que falhou — a chave crua não diz nada a quem lê.
  const ROTULO_FALHA: Record<string, string> = {
    conversas: t("conversas"),
    clientes: t("clientes"),
    pedidos: t("pedidos"),
    leads: t("leads"),
    produtos: t("produtos"),
    titulos: t("títulos"),
  };
  const curta = busca.trim().length > 0 && busca.trim().length < MINIMO_DE_LETRAS;

  function aoTeclar(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const primeiro = blocos[0]?.itens[0];
    if (primeiro) {
      // Item Expedição pode apontar para a zona (URL absoluta configurada no servidor).
      if (ehHrefExterno(primeiro.href)) window.location.assign(primeiro.href);
      else router.push(primeiro.href);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 py-6">
      <NexusPageHeader
        title={t("Busca")}
        subtitle={t("Telas, conversas, clientes, pedidos, leads, produtos e títulos num lugar só.")}
      />

      <div className="flex items-center gap-3 rounded-card border border-border-control px-4 transition-shadow focus-within:border-accent-ink focus-within:ring-2 focus-within:ring-ring">
        <MagnifyingGlass size={16} aria-hidden className="shrink-0 text-muted-foreground" />
        <input
          autoFocus
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          onKeyDown={aoTeclar}
          aria-label={t("Buscar no sistema")}
          placeholder={t("Buscar telas, clientes, conversas…")}
          className="h-12 w-full bg-transparent text-sm outline-hidden placeholder:text-muted-foreground"
        />
      </div>

      <div className="grid gap-3 rounded-card border border-border bg-card p-3 sm:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          <span>{t("Tipo")}</span>
          <select
            value={entidade}
            onChange={(e) => {
              const proxima = e.target.value as SecaoId | "";
              setEntidade(proxima);
              if (!proxima || !STATUS_POR_ENTIDADE[proxima]) setStatus("");
            }}
            className="h-9 rounded-lg border border-border-control bg-background px-2 text-sm text-text"
            aria-label={t("Filtrar por tipo")}
          >
            <option value="">{t("Todos")}</option>
            {SECAO_IDS.map((id) => (
              <option key={id} value={id}>
                {t(ROTULOS[id])}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          <span>{t("De")}</span>
          <input
            type="date"
            value={de}
            onChange={(e) => setDe(e.target.value)}
            max={ate || undefined}
            className="h-9 rounded-lg border border-border-control bg-background px-2 text-sm text-text"
            aria-label={t("Data inicial")}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          <span>{t("Até")}</span>
          <input
            type="date"
            value={ate}
            onChange={(e) => setAte(e.target.value)}
            min={de || undefined}
            className="h-9 rounded-lg border border-border-control bg-background px-2 text-sm text-text"
            aria-label={t("Data final")}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          <span>{t("Status")}</span>
          <select
            value={status}
            disabled={!entidade || !STATUS_POR_ENTIDADE[entidade]}
            onChange={(e) => setStatus(e.target.value)}
            className="h-9 rounded-lg border border-border-control bg-background px-2 text-sm text-text disabled:opacity-50"
            aria-label={t("Filtrar por status")}
          >
            <option value="">{t("Qualquer")}</option>
            {(entidade && STATUS_POR_ENTIDADE[entidade] ? STATUS_POR_ENTIDADE[entidade]! : []).map(
              (opcao) => (
                <option key={opcao.valor} value={opcao.valor}>
                  {t(opcao.rotulo)}
                </option>
              ),
            )}
          </select>
        </label>
      </div>

      {intervaloInvalido ? (
        <p className="text-sm text-error-fg">{t("A data inicial não pode ser posterior à final.")}</p>
      ) : null}

      {busca.trim() === "" || curta ? (
        <p className="text-sm text-muted-foreground">
          {t("Digite ao menos 2 letras para varrer o sistema inteiro.")}
        </p>
      ) : null}

      {!carregando && falharam.length > 0 ? (
        <p className="rounded-lg border border-warning/40 bg-warning-bg px-4 py-3 text-sm text-warning-fg">
          {t("Não consegui buscar em:")} {falharam.map((f) => ROTULO_FALHA[f] ?? f).join(", ")}.{" "}
          {t("O resultado acima está incompleto — tente de novo.")}
        </p>
      ) : null}

      {carregando ? (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {t("Buscando…")}
        </p>
      ) : null}

      {vazia && !intervaloInvalido ? (
        <div className="rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          <p className="text-text">{t("Não encontrei com esses termos.")}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {sugestoesDeRefino(filtros).map((dica) => (
              <li key={dica}>{t(dica)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-col gap-4">
        {blocos.map((bloco) => (
          <section key={bloco.rotulo} aria-label={bloco.rotulo}>
            <p className="pb-1 text-[12px] tracking-wider text-muted-foreground uppercase">
              {bloco.rotulo}
            </p>
            <ul>
              {bloco.itens.map((item) => (
                <li key={`${item.href}#${item.id}`}>
                  <Link
                    href={item.href}
                    className={cn(
                      "row-hover interactive flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span className="text-sm font-medium">{item.titulo}</span>
                        {item.subtitulo ? (
                          <span className="truncate text-xs text-muted-foreground">
                            {item.subtitulo}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
