"use client";

import * as React from "react";
import Link from "next/link";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import { STATUS_EM_ABERTO } from "@/lib/comercial/credito";
import {
  cnpjDoCadastro,
  cnpjFormatadoDoCadastro,
} from "@/lib/contacts/documento-do-cadastro";
import { municipioDoContato } from "@/lib/contacts/endereco-em-linha";
import { nomeDeExibicao } from "@/lib/contacts/nome-de-exibicao";
import { comoMoeda } from "@/lib/format/moeda";

export interface ContatoOpcao {
  id: string;
  /** Nome fantasia (PJ). Regra do dono: é ele que aparece primeiro. */
  fantasia: string | null;
  display_name: string | null;
  name: string | null;
  phone_number: string | null;
  email: string | null;
  /**
   * Cidade/UF do cadastro. Duas lojas de nome parecido, com telefones vizinhos,
   * eram indistinguíveis; a cidade é o que o vendedor usa para saber qual é
   * qual. Opcional porque o diálogo de cliente novo pode chegar sem endereço —
   * a segunda linha só aparece com o que existe.
   */
  cidade?: string | null;
  uf?: string | null;
  /**
   * CNPJ do cadastro (dígitos ou formatado). Opcional porque nem toda origem
   * tem o campo (contato criado no diálogo inline, importação antiga) e a
   * segunda linha só mostra o que existe.
   */
  cnpj?: string | null;
  /** Tipo declarado no cadastro; o resolvedor de documento manda nele. */
  tipo_pessoa?: string | null;
  /** Metadados de origem (Mercos); documentoDoCadastro lê o CNPJ de lá. */
  source_metadata?: unknown;
}

export interface ResumoDoCliente {
  limite_cents: number | null;
  condicao: string | null;
  emAberto_cents: number;
  diasSemCompra: number | null;
  ultimoTotal_cents: number | null;
}

/**
 * O CNPJ do contato, só dígitos, quando o cadastro tem um CNPJ de verdade.
 *
 * Reusa `documentoDoCadastro`: a coluna `cnpj` vence; na falta dela, o
 * importador do Mercos pode ter deixado o número em
 * `source_metadata.mercos.documento`. Só aceita tipo CNPJ, exatamente 14
 * dígitos e dígitos verificadores válidos — CPF (11 dígitos), lixo, documento
 * pela metade ou CNPJ de 14 dígitos com DV inválido ficam de fora.
 */
export function cnpjDoContato(contato: ContatoOpcao | null | undefined): string | null {
  return cnpjDoCadastro(contato);
}

/** O CNPJ pronto para leitura humana, ou `null` quando não há um válido. */
export function cnpjFormatadoDoContato(
  contato: ContatoOpcao | null | undefined,
): string | null {
  return cnpjFormatadoDoCadastro(contato);
}

/**
 * O termo digitado é uma busca de CNPJ? Devolve só os dígitos (8 a 14), ou
 * `null`. Aceita CNPJ formatado (`12.345.678/0001-90`) ou dígitos; recusa
 * 11 dígitos puros para não confundir com CPF/telefone.
 */
export function termoDeCnpjDaBusca(termo: string): string | null {
  const limpo = termo.trim();
  if (!limpo || !/^[\d./\-\s]+$/.test(limpo)) return null;
  const digitos = limpo.replace(/\D/g, "");
  if (digitos.length < 8 || digitos.length > 14 || digitos.length === 11) return null;
  return digitos;
}

/**
 * A régua do seletor — pura e exportada para ser MEDIDA (matriz E · 2).
 *
 * A lista local (primeira página, até 500) responde primeiro; o que veio da
 * busca do servidor entra depois, sem duplicar por id. O teto de 8 é da tela.
 */
export function filtrarContatos(
  contatos: ContatoOpcao[],
  remotos: ContatoOpcao[],
  termo: string,
  limite = 8,
): ContatoOpcao[] {
  const b = termo.trim().toLowerCase();
  if (!b) return [];
  const cnpjBuscado = termoDeCnpjDaBusca(termo);
  const combina = (c: ContatoOpcao) =>
    [c.fantasia, c.display_name, c.name, c.phone_number, c.email]
      .filter(Boolean)
      .some((v) => (v as string).toLowerCase().includes(b)) ||
    (cnpjBuscado !== null && (cnpjDoContato(c)?.includes(cnpjBuscado) ?? false));
  const locais = contatos.filter(combina);
  const vistos = new Set(locais.map((c) => c.id));
  // O remoto também passa pelo termo VIGENTE: a resposta da busca anterior
  // continuava na lista depois de a pessoa digitar outra coisa, e um "Daniel"
  // de duas consultas atrás aparecia embaixo do termo novo.
  return [...locais, ...remotos.filter((c) => !vistos.has(c.id) && combina(c))].slice(0, limite);
}

/**
 * Seletor de cliente (§5–6): autocomplete rápido + resumo que carrega junto
 * (tabela, condição, limite, em aberto) + alertas contextuais (crédito,
 * dias sem compra). Alertas informam, nunca bloqueiam — o bloqueio mora no
 * backend, que recusa com 422 nomeando o motivo.
 *
 * O nome exibido é `rotuloDoContato` (canônico): identificador técnico não é
 * nome de gente, e o telefone sai formatado — não uma cópia local da cadeia.
 */
export function CustomerSelector({
  contatos,
  contatoId,
  clienteNome,
  aoEscolher,
  aoCriarNovo,
  textos,
  mostrarResumo,
  aoMudarResumo,
}: {
  contatos: ContatoOpcao[];
  contatoId: string | null;
  clienteNome: string;
  aoEscolher: (id: string | null, nome: string) => void;
  /** Abre o cadastro de cliente sem sair do pedido (só quando o pai oferece). */
  aoCriarNovo?: () => void;
  textos: { cliente: string; buscarCliente: string; clienteAvulso: string };
  /** Só na tela de NF-e avulsa: o resumo de pedidos/comércio não se aplica. */
  mostrarResumo?: boolean;
  /**
   * O que o seletor descobriu sobre o cliente (limite, em aberto). O editor usa
   * para avisar ANTES de gerar que o pedido vai estourar o crédito — o número
   * já é buscado aqui, e duplicar a busca para a mesma pergunta seria uma
   * segunda régua esperando para divergir.
   */
  aoMudarResumo?: (resumo: ResumoDoCliente | null) => void;
}) {
  const t = useT();
  const [busca, setBusca] = React.useState(clienteNome);
  // A lista abre ao focar/digitar e fecha ao escolher. Antes não havia estado:
  // o resultado da busca anterior ficava na tela depois do clique.
  const [aberto, setAberto] = React.useState(false);
  const [resumo, setResumo] = React.useState<ResumoDoCliente | null>(null);
  // O contato clicado na lista some de `remotos` logo após a escolha; guardar
  // o escolhido mantém CNPJ/cidade visíveis no estado selecionado mesmo quando
  // ele veio da busca do servidor e não da primeira página local.
  const [escolhido, setEscolhido] = React.useState<ContatoOpcao | null>(null);

  // Espelha a prop (restauração de rascunho / escolha externa).
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBusca(clienteNome);
  }, [clienteNome]);

  React.useEffect(() => {
    if (!contatoId || mostrarResumo === false) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setResumo(null);
      aoMudarResumo?.(null);
      return;
    }
    let vivo = true;
    (async () => {
      try {
        const [contato, pedidos, credito] = await Promise.all([
          apiClient
            .get<{ data: { limite_credito_cents: number | null; condicao_pagamento: string | null } }>(
              `/api/v1/contacts/${contatoId}`,
            )
            .then((r) => r.data),
          apiClient
            .get<{ data: { total_cents: number; status: string; created_at: string }[] }>(
              `/api/v1/commercial-orders?contact_id=${contatoId}`,
            )
            .then((r) => (Array.isArray(r.data) ? r.data : [])),
          // A conta do gate, feita no servidor. A lista de pedidos acima vem
          // limitada a 200 linhas: num cliente com histórico maior, somar dali
          // subestimava o "em aberto" e o aviso ficava mudo.
          apiClient
            .get<{
              data: { tem_limite: boolean; limite_cents: number | null; em_aberto_cents: number };
            }>(`/api/v1/contacts/${contatoId}/credito`)
            .then((r) => r.data)
            .catch(() => null),
        ]);
        if (!vivo) return;
        const validos = pedidos.filter((p) => p.status !== "cancelado");
        // Plano B quando a rota de crédito não responde (servidor antigo ou
        // rede): a MESMA lista de status do gate. Nunca é a régua preferida.
        const emAbertoPorLista = validos
          .filter((p) => (STATUS_EM_ABERTO as readonly string[]).includes(p.status))
          .reduce((s, p) => s + p.total_cents, 0);
        const emAberto = credito?.em_aberto_cents ?? emAbertoPorLista;
        const ultimo = validos.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
        const novo: ResumoDoCliente = {
          limite_cents: credito?.limite_cents ?? contato.limite_credito_cents,
          condicao: contato.condicao_pagamento,
          emAberto_cents: emAberto,
          diasSemCompra: ultimo
            ? Math.floor((Date.now() - new Date(ultimo.created_at).getTime()) / 86400000)
            : null,
          ultimoTotal_cents: ultimo?.total_cents ?? null,
        };
        setResumo(novo);
        aoMudarResumo?.(novo);
      } catch (e) {
        if (vivo) showApiError(e);
      }
    })();
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contatoId]);


  const [remotos, setRemotos] = React.useState<ContatoOpcao[]>([]);
  const [buscando, setBuscando] = React.useState(false);

  // A lista que chega por PROP é a primeira página da organização (500
  // contatos, em ordem alfabética). Numa base de milhares, o cliente
  // recém-cadastrado quase nunca está nela — e era exatamente por isso que ele
  // "não aparecia" no seletor. A busca agora pergunta ao servidor, que procura
  // na base inteira; a lista local continua valendo como resposta imediata.
  React.useEffect(() => {
    const b = busca.trim();
    if (b.length < 2) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRemotos([]);
      return;
    }
    let vivo = true;
    const timer = setTimeout(() => {
      setBuscando(true);
      apiClient
        .get<{ data: ContatoOpcao[] }>(
          `/api/v1/contacts?search=${encodeURIComponent(b)}&limit=12`,
        )
        .then((r) => {
          if (vivo) setRemotos(Array.isArray(r.data) ? r.data : []);
        })
        .catch(() => {
          // A lista local continua valendo: busca remota é reforço, não gate.
        })
        .finally(() => {
          if (vivo) setBuscando(false);
        });
    }, 250);
    return () => {
      vivo = false;
      clearTimeout(timer);
    };
  }, [busca]);

  const filtrados = React.useMemo(
    () => filtrarContatos(contatos, remotos, busca),
    [busca, contatos, remotos],
  );

  // O contato selecionado: a lista local tem a versão canônica; se a escolha
  // veio da busca remota, o snapshot guardado no clique é quem manda.
  const selecionado = contatoId
    ? (contatos.find((c) => c.id === contatoId) ??
      (escolhido?.id === contatoId ? escolhido : null))
    : null;
  const selecionadoCnpj = cnpjFormatadoDoContato(selecionado);
  const selecionadoCnpjRotulo = selecionadoCnpj ? `CNPJ ${selecionadoCnpj}` : null;
  const selecionadoMunicipio = selecionado ? municipioDoContato(selecionado) : "";
  // Só CNPJ + Cidade/UF (pedido do dono); sem nenhum dos dois, não há linha
  // vazia nem "null" abaixo do campo.
  const selecionadoResumo = [selecionadoCnpjRotulo, selecionadoMunicipio]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      className="space-y-2"
      onBlur={(e) => {
        // Fechar só quando o foco sai do seletor: clicar numa opção mantém a
        // lista viva até o clique fechar por escolha (Tab entre as opções
        // continua funcionando).
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAberto(false);
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="busca-cliente">{textos.cliente}</Label>
        <Input
          id="busca-cliente"
          value={busca}
          onFocus={() => setAberto(true)}
          onChange={(e) => {
            setBusca(e.target.value);
            setAberto(true);
            aoEscolher(null, e.target.value);
          }}
          placeholder={textos.buscarCliente}
          autoComplete="off"
          aria-describedby={selecionadoResumo ? "cliente-selecionado-dados" : undefined}
        />
        {selecionadoResumo && (
          <p
            id="cliente-selecionado-dados"
            className="px-1 text-xs text-muted-foreground"
            data-cliente-selecionado=""
          >
            {selecionadoResumo}
          </p>
        )}
        {aberto && filtrados.length > 0 && (
          <ul className="rounded-lg border bg-background shadow-sm">
            {filtrados.map((c) => {
              // Nome na primeira linha; CNPJ, telefone e cidade na segunda. O
              // CNPJ só entra quando é CNPJ válido de 14 dígitos (nunca CPF);
              // cada campo só aparece quando o cadastro tem — nunca "null" nem
              // separador solto.
              const nome = nomeDeExibicao(c, t);
              const municipio = municipioDoContato(c);
              const cnpj = cnpjFormatadoDoContato(c);
              const cnpjRotulo = cnpj ? `CNPJ ${cnpj}` : null;
              const secundaria = [cnpjRotulo, c.phone_number, municipio]
                .filter(Boolean)
                .join(" · ");
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-sm hover:bg-muted"
                    onClick={() => {
                      setBusca(nome);
                      setRemotos([]);
                      setEscolhido(c);
                      setAberto(false);
                      aoEscolher(c.id, nome);
                    }}
                    aria-label={[nome, cnpjRotulo, c.phone_number, municipio]
                      .filter(Boolean)
                      .join(" — ")}
                  >
                    <span>{nome}</span>
                    {secundaria && (
                      <span className="text-xs text-muted-foreground">{secundaria}</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {/* Nenhum contato com esse nome não é erro: o campo aceita nome
            avulso. Mas o operador precisa SABER que nada foi encontrado, em
            vez de supor que a busca falhou. */}
        {aberto && filtrados.length === 0 && busca.trim() !== "" && (
          <p className="px-1 text-xs text-muted-foreground">
            {t("Nenhum contato encontrado — o nome digitado será usado como cliente avulso.")}
          </p>
        )}
        <p className="text-xs text-muted-foreground">{textos.clienteAvulso}</p>
        {buscando && (
          <p className="text-xs text-muted-foreground">{t("Buscando…")}</p>
        )}
        {/* O par do Mercos: "Novo cliente" ao lado de "Listar todos clientes".
            O segundo abre a base inteira — é para quem não sabe o nome de
            cor e prefere procurar na lista, em vez de digitar e esperar. */}
        <div className="flex flex-wrap items-center gap-3">
          {aoCriarNovo && (
            // Quem chega aqui com um cliente que ainda não existe não pode ser
            // obrigado a abandonar o pedido, cadastrar em outra tela e voltar:
            // o rascunho se perde no caminho. O diálogo cria e devolve o
            // contato já escolhido (ver `OrderEditor`).
            <Button type="button" variant="outline" size="sm" onClick={aoCriarNovo}>
              {t("Cadastrar novo cliente")}
            </Button>
          )}
          <Link
            href="/app/contacts"
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-accent-ink underline underline-offset-4"
          >
            {t("Listar todos os clientes")}
          </Link>
        </div>
      </div>

      {mostrarResumo && resumo && (
        <dl className="space-y-1 rounded-2xl border bg-muted/40 p-3 text-sm">
          {resumo.limite_cents !== null && (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">{t("Limite")}</dt>
              <dd>{comoMoeda(resumo.limite_cents, "BRL")}</dd>
            </div>
          )}
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{t("Em aberto")}</dt>
            <dd>{comoMoeda(resumo.emAberto_cents, "BRL")}</dd>
          </div>
          {resumo.condicao && (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">{t("Condição")}</dt>
              <dd>{resumo.condicao}</dd>
            </div>
          )}
          {resumo.diasSemCompra !== null && resumo.diasSemCompra >= 30 && (
            <p className="text-orange-600">
              ⚠ {resumo.diasSemCompra} {t("dias sem comprar")}
            </p>
          )}
          {resumo.limite_cents !== null && resumo.emAberto_cents >= resumo.limite_cents && (
            <p className="text-orange-600">{t("Limite de crédito atingido — o pedido pode ser barrado.")}</p>
          )}
        </dl>
      )}
    </div>
  );
}
