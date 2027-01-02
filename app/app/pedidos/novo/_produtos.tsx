"use client";

import * as React from "react";

import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Produto } from "@/lib/schemas/produtos";
import { precoEfetivo } from "@/lib/schemas/precos";
import { comoMoeda } from "@/lib/format/moeda";
import { Package } from "@/lib/ui/icons";
import { ordenarProdutosDaBusca } from "@/lib/catalogo/busca-para-pedido";

export interface PrecoDeTabela {
  desconto_pct: number;
  overrides: Map<string, number | null>;
}

export interface UltimoPreco {
  preco_cents: number;
  em: string;
}

/**
 * A régua da busca — pura e exportada para ser MEDIDA.
 *
 * Filtrar 600 produtos a cada tecla é barato; o que não pode é a tela travar.
 * Deixar a conta dentro do componente tornava a medida refém do `waitFor` e da
 * carga da máquina (medido: 3 s num run com outros processos compilando, para
 * uma conta de microssegundos). Aqui a mesma função que a tela usa é medida
 * sem React no meio — e o teto diz respeito ao algoritmo, não ao CI.
 *
 * A regra NÃO mora aqui: `lib/catalogo/busca-para-pedido.ts` usa a busca por
 * token do agente (palavra difusa, número exato, sufixo de unidade, sinônimo
 * de balcão) e põe o código exato/EAN primeiro — a mesma ordem que a rota
 * aplica no servidor. Esta função é só o ponto de medida e de chamada.
 *
 * Sem corte: quem exibe decide o teto da lista e diz quando há mais. Cortar
 * por ordem alfabética era o defeito — "saco" casava 73 itens e o 100L ficava
 * fora dos 8 primeiros.
 */
export function filtrarProdutos(produtos: Produto[], termo: string): Produto[] {
  return ordenarProdutosDaBusca(produtos, termo);
}

/** Teto de linhas da lista do seletor. Acima disso a tela pede para refinar. */
export const LIMITE_DA_LISTA = 100;
/** Teto do que a busca remota pede ao servidor — o mesmo da lista exibida. */
export const LIMITE_DA_BUSCA_REMOTA = 100;

/**
 * Busca as fotos de vários produtos numa ida (`POST /api/v1/products/images`).
 *
 * Usa `fetch` (e não `apiClient.post`) de propósito: é uma leitura em lote,
 * não uma mutação do pedido — e não deve disputar com POSTs de salvamento
 * (inclusive em testes que contam chamadas de API). A rota já valida a sessão
 * e o `organization_id`; falha aqui vira fallback silencioso na miniatura.
 */
async function buscarFotosEmLote(ids: string[]): Promise<Record<string, { url?: string }[]>> {
  const resposta = await fetch("/api/v1/products/images", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ ids }),
  });
  if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
  const corpo = (await resposta.json()) as { data?: Record<string, { url?: string }[]> };
  return corpo?.data ?? {};
}

/**
 * Miniatura da foto principal do produto na lista de resultados.
 *
 * O quadro é SEMPRE 40×40 (foto ou placeholder): a foto chega depois, em
 * lote, e não pode empurrar nome/código/preço nem mudar a altura da linha.
 * A imagem é decorativa (`alt=""`, o nome já está no botão da opção); sem
 * foto, lote pendente/falho ou `onError`, cai no mesmo placeholder Package.
 */
function ThumbDoProduto({
  id,
  url,
  pendente = false,
  falhou = false,
  destacado = false,
}: {
  id: string;
  url?: string | null;
  pendente?: boolean;
  falhou?: boolean;
  destacado?: boolean;
}) {
  // Guarda PARA QUAL url a imagem falhou: quando a URL muda, o estado zera
  // sem efeito/setState síncrono.
  const [quebradaPara, setQuebradaPara] = React.useState<string | null>(null);
  const quebrada = Boolean(url) && quebradaPara === url;
  const estado =
    url && !quebrada
      ? "foto"
      : quebrada || falhou
        ? "falhou"
        : pendente
          ? "carregando"
          : "sem-foto";
  return (
    <span
      data-testid={`produto-foto-${id}`}
      data-estado={estado}
      className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border ${
        destacado ? "bg-background" : "bg-muted"
      }`}
    >
      {estado === "foto" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url ?? undefined}
          alt=""
          width={40}
          height={40}
          loading="lazy"
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
          onError={() => setQuebradaPara(url ?? null)}
        />
      ) : (
        <Package size={20} aria-hidden className="h-5 w-5 text-muted-foreground" />
      )}
    </span>
  );
}

/**
 * Busca de produto (§7–9): nome/SKU/código de barras (EAN), parcial, com debounce.
 *
 * ─── O SERVIDOR É A FONTE DO RESULTADO POR PALAVRA-CHAVE ──────────────────
 *
 * O lote local da página é limitado e o PostgREST corta cada leitura em 1.000
 * linhas: numa loja com 1.132 ativos, "verdinha" (posições 1.128–1.130) não
 * está no pool. Por isso o resultado do termo digitado é o que
 * `GET /api/v1/products?busca=<termo>&limite=100` devolve, já filtrado no
 * banco e ranqueado pela mesma régua (`ordenarProdutosDaBusca` /
 * `buscarComRelaxamento`). A resposta NÃO é re-filtrada nem re-ordenada em
 * memória — isso poderia esconder um casamento que só o banco viu (marca,
 * sinônimo de balcão) ou derrubar o topo que o servidor calculou. O pool local
 * responde na frente enquanto a resposta não chega, quando o servidor falha,
 * e completa ids que o limite remoto não trouxe.
 *
 * - Código exato (o que o scanner bipa) vai para o topo e é o ÚNICO que o Enter
 *   aceita quando há mais de um resultado: digitar "CAF" e teclar Enter não pode
 *   lançar o primeiro café da lista, e bipar um EAN que não existe não pode
 *   virar item nenhum;
 * - Enter adiciona o resultado quando ele é inequívoco (código exato ou
 *   resultado único); ↑↓ escolhem explicitamente; Esc limpa;
 * - mostra preço efetivo da tabela aplicada + estoque + último preço do
 *   cliente (§19) quando houver histórico.
 *
 * ─── EAN: por que ele mora em `codigo` ────────────────────────────────────
 *
 * Não existe coluna `ean` em `catalog_products`, e criar uma segunda
 * identidade para o mesmo produto é justamente o "D — Duplicar" que a doutrina
 * DIRC proíbe: `codigo` já é a identidade do produto dentro da organização
 * (índice único `catalog_products_org_codigo_key`), é por ela que a planilha
 * reconhece "isto é o mesmo produto" e é o campo que a ficha do produto
 * preenche. Quem vende com leitor de código de barras cadastra o EAN ali.
 * O que faltava não era a coluna: era o Enter não escolher o item errado.
 */
export function ProductSearch({
  produtos,
  tabela,
  ultimosPrecos,
  inputRef,
  aoAdicionar,
  textos,
}: {
  produtos: Produto[];
  tabela: PrecoDeTabela | null;
  ultimosPrecos: Map<string, UltimoPreco>;
  inputRef: React.RefObject<HTMLInputElement | null>;
  aoAdicionar: (produto: Produto, quantidade: number) => void;
  textos: { produtos: string; buscarProduto: string };
}) {
  const t = useT();
  const [busca, setBusca] = React.useState("");
  const [debounced, setDebounced] = React.useState("");
  const [destaque, setDestaque] = React.useState(0);
  // Acima do lote carregado (2.000), o produto existe no banco e não existe na
  // tela. A busca remota é a FONTE do resultado por palavra-chave: o servidor
  // filtra no banco antes do limite e devolve ranqueado; o pool local é o
  // fallback imediato/offline. `termo` diz a qual consulta a resposta pertence
  // — resposta atrasada de outro termo não pode aparecer na lista atual.
  const [remoto, setRemoto] = React.useState<{ termo: string; itens: Produto[] } | null>(null);
  const [buscandoRemoto, setBuscandoRemoto] = React.useState(false);
  const [erroRemoto, setErroRemoto] = React.useState(false);
  // Enter com vários candidatos e nenhum código exato: a tela precisa dizer por
  // que nada foi lançado, senão o vendedor aperta Enter de novo achando que a
  // busca travou.
  const [ambiguo, setAmbiguo] = React.useState(false);
  // ↑↓ é escolha explícita: depois dela o Enter confirma o destacado mesmo com
  // vários candidatos. Sem isso, escolher com o teclado deixaria de funcionar.
  const [navegou, setNavegou] = React.useState(false);
  // O código do leitor não existe: a tela precisa dizer isso. Um EAN que casa
  // por trecho deixa UM produto na lista; sem esta mensagem, o Enter "não faz
  // nada" e o vendedor acha que a busca travou (ou pior, clica no produto).
  const [codigoInexistente, setCodigoInexistente] = React.useState(false);
  // O termo da vez, para a resposta atrasada do servidor não acusar "código não
  // encontrado" de um código que a pessoa já trocou (o await não é instantâneo).
  const termoDaVez = React.useRef("");

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(busca);
      setDestaque(0);
    }, 150);
    return () => clearTimeout(timer);
  }, [busca]);

  React.useEffect(() => {
    const b = debounced.trim();
    if (b.length < 2) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRemoto(null);
      setBuscandoRemoto(false);
      setErroRemoto(false);
      return;
    }
    let vivo = true;
    setBuscandoRemoto(true);
    setErroRemoto(false);
    apiClient
      .get<{ data: Produto[] }>(`/api/v1/products?busca=${encodeURIComponent(b)}&limite=100`)
      .then((r) => {
        if (vivo) {
          setRemoto({ termo: b, itens: Array.isArray(r.data) ? r.data : [] });
        }
      })
      .catch(() => {
        // Busca remota é a fonte, mas sem rede a lista local continua valendo —
        // e a tela DIZ que a busca no catálogo inteiro falhou.
        if (vivo) {
          setRemoto(null);
          setErroRemoto(true);
        }
      })
      .finally(() => {
        if (vivo) setBuscandoRemoto(false);
      });
    return () => {
      vivo = false;
    };
  }, [debounced]);

  // Inativo nunca entra no pedido — o endpoint devolve inativos também (o
  // catálogo os mostra) e a tela de venda não.
  const produtosAtivos = React.useMemo(() => produtos.filter((p) => p.ativo !== false), [produtos]);

  // O resultado do servidor já chega ranqueado pela mesma régua local; não se
  // re-filtra nem se re-ordena em memória. O pool local completa ids ausentes
  // (fallback enquanto a resposta não chega, erro de rede ou corte remoto).
  const resultados = React.useCallback(
    (termo: string): Produto[] => {
      const chave = termo.trim();
      const locais = filtrarProdutos(produtosAtivos, termo);
      if (chave.length < 2 || erroRemoto || remoto === null || remoto.termo !== chave) {
        return locais;
      }
      const vistos = new Set<string>();
      const combinados: Produto[] = [];
      for (const p of remoto.itens) {
        if (p.ativo === false || vistos.has(p.id)) continue;
        vistos.add(p.id);
        combinados.push(p);
      }
      if (combinados.length === 0) return locais;
      for (const p of locais) {
        if (vistos.has(p.id)) continue;
        vistos.add(p.id);
        combinados.push(p);
      }
      return combinados;
    },
    [produtosAtivos, erroRemoto, remoto],
  );

  // A lista local é filtrada com o texto ATUAL, não com o debounced: o
  // debounce existe para a consulta remota, não para a resposta da tela. Com
  // ele aqui, `Esc` limpava o campo e a lista continuava aberta por 150 ms —
  // e o Enter logo depois de digitar lia um termo que já não era o da tela.
  const filtrados = React.useMemo(() => resultados(busca), [resultados, busca]);
  // A lista exibida tem teto para não despejar o catálogo inteiro no DOM, mas
  // o teto é DEPOIS da relevância — e a tela diz quando há mais.
  const visiveis = React.useMemo(() => filtrados.slice(0, LIMITE_DA_LISTA), [filtrados]);

  // Foto principal dos resultados visíveis: um lote por lista exibida, cobrindo
  // tanto o pool local quanto os produtos que só a busca remota trouxe. A rota
  // `POST /api/v1/products/images` já aplica o organization_id da sessão e usa
  // `urlDeExibicaoDaFoto` (inclusive para foto em disco). Falha ou produto sem
  // foto cai no placeholder; a busca nunca depende da foto para funcionar.
  const [fotoPrincipal, setFotoPrincipal] = React.useState<Record<string, string>>({});
  const [fotosPendentes, setFotosPendentes] = React.useState<ReadonlySet<string>>(new Set());
  const [fotosFalhas, setFotosFalhas] = React.useState<ReadonlySet<string>>(new Set());
  const fotosSolicitadas = React.useRef<Set<string>>(new Set());
  const conjuntosFalhos = React.useRef<Set<string>>(new Set());
  const idsVisiveisRef = React.useRef<string[]>([]);
  const idsVisiveis = React.useMemo(
    () => [...new Set(visiveis.map((p) => p.id))].slice(0, LIMITE_DA_LISTA),
    [visiveis],
  );
  React.useEffect(() => {
    idsVisiveisRef.current = idsVisiveis;
    const faltam = idsVisiveis.filter((id) => !fotosSolicitadas.current.has(id));
    if (faltam.length === 0) return;
    const chaveDoConjunto = [...faltam].sort().join(",");
    // Falha do lote no mesmo conjunto não fica repetindo chamada; um conjunto
    // diferente (busca nova) pode tentar de novo.
    if (conjuntosFalhos.current.has(chaveDoConjunto)) return;
    for (const id of faltam) fotosSolicitadas.current.add(id);
    setFotosPendentes((atual) => new Set([...atual, ...faltam]));
    setFotosFalhas((atual) => {
      const proximo = new Set(atual);
      for (const id of faltam) proximo.delete(id);
      return proximo;
    });
    void buscarFotosEmLote(faltam)
      .then((mapa) => {
        const atuais = new Set(idsVisiveisRef.current);
        const relevantes = faltam.filter((id) => atuais.has(id));
        if (relevantes.length === 0) {
          // Resposta de um termo/conjunto antigo: ignora e libera para uma
          // próxima busca pedir de novo em vez de guardar foto fora de contexto.
          for (const id of faltam) fotosSolicitadas.current.delete(id);
          return;
        }
        const novas: Record<string, string> = {};
        for (const id of relevantes) {
          const url = mapa[id]?.[0]?.url;
          if (url) novas[id] = url;
        }
        // Ids que saíram da tela durante a resposta não viram cache.
        for (const id of faltam) {
          if (!atuais.has(id)) fotosSolicitadas.current.delete(id);
        }
        if (Object.keys(novas).length > 0) {
          setFotoPrincipal((atual) => ({ ...atual, ...novas }));
        }
      })
      .catch(() => {
        const atuais = new Set(idsVisiveisRef.current);
        const relevantes = faltam.filter((id) => atuais.has(id));
        for (const id of faltam) fotosSolicitadas.current.delete(id);
        if (relevantes.length === 0) return;
        conjuntosFalhos.current.add([...relevantes].sort().join(","));
        setFotosFalhas((atual) => new Set([...atual, ...relevantes]));
      })
      .finally(() => {
        setFotosPendentes((atual) => {
          const proximo = new Set(atual);
          for (const id of faltam) proximo.delete(id);
          return proximo;
        });
      });
  }, [idsVisiveis]);
  // Aviso de corte: mais de 100 no pool, ou o servidor devolveu o teto remoto
  // cheio (pode haver mais no banco; a resposta já vem cortada no limite).
  const listaCortada =
    filtrados.length > LIMITE_DA_LISTA ||
    (busca.trim().length >= 2 &&
      !erroRemoto &&
      remoto !== null &&
      remoto.termo === busca.trim() &&
      remoto.itens.filter((p) => p.ativo !== false).length >= LIMITE_DA_BUSCA_REMOTA);
  // "Buscando…" cobre também os 150 ms do debounce: sem isso a tela pisca
  // "Nenhum produto encontrado." antes de a consulta ao servidor começar.
  const buscandoNoCatalogo =
    busca.trim().length >= 2 && (buscandoRemoto || debounced.trim() !== busca.trim());

  function efetivo(p: Produto): { valor: number; origem: string } {
    if (!tabela) return { valor: p.preco_cents, origem: t("Base") };
    const v = precoEfetivo(p.preco_cents, tabela.desconto_pct, tabela.overrides.get(p.id) ?? null);
    if (v !== p.preco_cents) return { valor: v, origem: t("Tabela") };
    return { valor: v, origem: t("Base") };
  }

  function adicionar(p: Produto) {
    aoAdicionar(p, 1);
    setBusca("");
    setAmbiguo(false);
    setNavegou(false);
    setCodigoInexistente(false);
  }

  /**
   * O lote local é limitado (2.000 produtos). O código que o scanner bipa pode
   * estar FORA dele — e aí o Enter não pode responder "não existe" para um
   * produto que existe. Esta leitura é por chave no servidor (código exato),
   * não a busca por trecho: só aceita identidade, nunca semelhança.
   */
  async function buscarExatoNoServidor(termo: string): Promise<Produto | null> {
    try {
      const { data } = await apiClient.get<{ data: Produto[] }>(
        `/api/v1/products?busca=${encodeURIComponent(termo)}&limite=100`,
      );
      const alvo = termo.trim().toLowerCase();
      return (
        (Array.isArray(data) ? data : []).find(
          (p) => p.ativo !== false && p.codigo.trim().toLowerCase() === alvo,
        ) ?? null
      );
    } catch {
      // A busca remota é reforço: sem rede, a lista local e a mensagem
      // "nenhum produto encontrado" continuam valendo.
      return null;
    }
  }

  function aoTeclar(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setNavegou(true);
      setDestaque((d) => Math.min(d + 1, visiveis.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setNavegou(true);
      setDestaque((d) => Math.max(d - 1, 0));
    } else if (e.key === "Enter") {
      const termo = busca.trim();
      if (termo === "") return;
      e.preventDefault();
      // O Enter de scanner só pode lançar o que é INEQUÍVOCO. Antes ele lançava
      // `filtrados[destaque]` — o primeiro da lista — então bipar um código que
      // casa por trecho com dois produtos (ou uma busca de três letras)
      // adicionava o item errado sem ninguém ver, e o pedido saía com o preço
      // do produto errado.
      const lista = resultados(termo);
      const chave = termo.toLowerCase();
      const exato = lista.find((p) => p.codigo.trim().toLowerCase() === chave);
      if (exato) {
        adicionar(exato);
        return;
      }
      // Um leitor de código de barras digita só dígitos e aperta Enter. Nesse
      // caso, semelhança NÃO é identidade: um EAN inexistente que casa por
      // trecho com o nome de um produto não pode virar item. Só código exato
      // (local ou do servidor) entra.
      const veioDeLeitor = /^\d{8,14}$/.test(termo);
      // Termo só de dígitos é código/EAN: zeros à esquerda são identidade, não
      // formatação. Um resultado único que só casa por semelhança (ex.: "123"
      // diante de "00123") não pode ser lançado sem a pessoa clicar nele.
      const soDigitos = /^\d+$/.test(termo);
      if (lista.length === 1 && !veioDeLeitor && !soDigitos) {
        adicionar(lista[0]!);
        return;
      }
      // Ambíguo: quem escolhe é a pessoa (↑↓ ou clique), não o primeiro da lista.
      if (navegou) {
        const destacado = visiveis[destaque];
        if (destacado) {
          adicionar(destacado);
          return;
        }
      }
      setAmbiguo(true);
      // Sem código exato no lote, o servidor ainda pode ter o produto. Só um
      // código EXATO vindo de lá é aceito — a semelhança continua exigindo
      // escolha humana.
      void buscarExatoNoServidor(termo).then((p) => {
        if (p) adicionar(p);
        // Só acusa o código que ainda está na tela: a resposta pode chegar
        // depois de a pessoa digitar outra coisa.
        else if (veioDeLeitor && termoDaVez.current.trim() === termo) setCodigoInexistente(true);
      });
    } else if (e.key === "Escape") {
      setBusca("");
      setAmbiguo(false);
      setNavegou(false);
      setCodigoInexistente(false);
      (e.target as HTMLInputElement).blur();
    }
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor="busca-produto">{textos.produtos}</Label>
      <Input
        id="busca-produto"
        ref={inputRef}
        value={busca}
        onChange={(e) => {
          setBusca(e.target.value);
          termoDaVez.current = e.target.value;
          setAmbiguo(false);
          setNavegou(false);
          setCodigoInexistente(false);
        }}
        onKeyDown={aoTeclar}
        placeholder={textos.buscarProduto}
        // A dica do atalho fica no `title` (mouse), não no nome acessível:
        // "/ foca" dentro do placeholder era lido em todo foco do leitor.
        title={`${textos.buscarProduto} (/ ${t("foca")})`}
        // O `<Label>` acima nomeia a SEÇÃO ("Produtos"); quem chega pelo
        // leitor de tela ou pelo Tab precisa saber que este campo BUSCA. Sem
        // o `aria-label`, o nome acessível do campo era "Produtos" — e um
        // campo chamado "Produtos" não diz que aceita nome, código ou EAN.
        aria-label={textos.buscarProduto}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={filtrados.length > 0}
        aria-controls="resultados-produto"
        aria-describedby={
          ambiguo
            ? "busca-produto-ambiguo"
            : codigoInexistente
              ? "busca-produto-codigo"
              : filtrados.length === 0 && busca.trim() !== ""
                ? "busca-produto-ajuda"
                : undefined
        }
        autoComplete="off"
      />
      {filtrados.length > 0 && (
        <ul
          id="resultados-produto"
          data-testid="produto-resultados"
          role="listbox"
          aria-label={t("Resultados da busca de produtos")}
          className="max-h-80 overflow-y-auto rounded-lg border bg-background shadow-sm"
        >
          {visiveis.map((p, i) => {
            const ef = efetivo(p);
            const ultimo = ultimosPrecos.get(p.id);
            return (
              <li key={p.id} role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={i === destaque}
                  className={`flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm ${
                    i === destaque ? "bg-muted ring-1 ring-inset ring-ring" : "hover:bg-muted/50"
                  }`}
                  onMouseEnter={() => setDestaque(i)}
                  onClick={() => adicionar(p)}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-3">
                    <ThumbDoProduto
                      id={p.id}
                      url={fotoPrincipal[p.id]}
                      pendente={fotosPendentes.has(p.id)}
                      falhou={fotosFalhas.has(p.id)}
                      destacado={i === destaque}
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{p.nome}</span>
                      <span className="block text-xs text-muted-foreground">
                        {p.codigo}
                        {p.controla_estoque ? ` · ${t("estoque")}: ${p.quantidade}` : ""}
                        {` · ${ef.origem}`}
                      </span>
                      {ultimo && (
                        <span className="block text-xs text-muted-foreground">
                          {t("Último")}: {comoMoeda(ultimo.preco_cents, p.moeda)}
                          {ultimo.preco_cents !== ef.valor && (
                            <> ({ef.valor > ultimo.preco_cents ? "↑" : "↓"})</>
                          )}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-medium tabular-nums">
                    {comoMoeda(ef.valor, p.moeda)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {listaCortada && (
        <p data-testid="produto-busca-cortada" className="px-1 text-xs text-muted-foreground">
          {`${t("Mostrando os")} ${LIMITE_DA_LISTA} ${t("mais relevantes; refine a busca para ver os demais.")}`}
        </p>
      )}
      {/* Busca sem resultado não é catálogo vazio: sem esta linha, o operador
          não distingue "não existe produto com esse termo" de "a lista ainda
          não carregou" — e digita de novo achando que errou. */}
      {buscandoNoCatalogo ? (
        <p className="px-1 text-xs text-muted-foreground">{t("Buscando no catálogo…")}</p>
      ) : null}
      {erroRemoto && busca.trim() !== "" ? (
        <p role="status" className="px-1 text-xs text-muted-foreground">
          {t("Não foi possível buscar no catálogo inteiro; mostrando os produtos já carregados.")}
        </p>
      ) : null}
      {filtrados.length === 0 && busca.trim() !== "" && !buscandoNoCatalogo && (
        <p
          id="busca-produto-ajuda"
          data-testid="produto-busca-vazia"
          className="px-1 text-xs text-muted-foreground"
        >
          {t("Nenhum produto encontrado.")}
        </p>
      )}
      {/* Enter com vários candidatos e nenhum código exato: nada é lançado, e
          a tela diz por quê. Silêncio aqui ensinaria o vendedor a apertar Enter
          de novo — ou a clicar no primeiro e vender o produto errado. */}
      {ambiguo && filtrados.length > 1 ? (
        <p
          role="status"
          id="busca-produto-ambiguo"
          className="px-1 text-xs text-orange-600"
        >
          {t("Vários produtos encontrados — escolha um na lista para não lançar o item errado.")}
        </p>
      ) : null}
      {codigoInexistente ? (
        <p role="status" id="busca-produto-codigo" className="px-1 text-xs text-orange-600">
          {t("Código não encontrado — confira o cadastro do produto.")}
        </p>
      ) : null}
    </div>
  );
}
