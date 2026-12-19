"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { BadgeStatusDaCarteira, ProximaAcaoDaCarteira, UltimaTentativaDaCarteira } from "@/components/contacts/CarteiraCampos";
import { CarteiraProximaAcaoDialog } from "@/components/contacts/CarteiraProximaAcaoDialog";
import { nexusToast } from "@/components/nexus-ui/feedback/nexus-toast";
import { Button } from "@/components/ui/button";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { useCarteiraAcoes } from "@/hooks/contacts/useCarteiraAcoes";
import { apiClient } from "@/lib/api/client";
import {
  nomeDaCarteira,
  statusDaCarteira,
  type ContatoDaCarteira,
} from "@/lib/contacts/carteira";
import type { DadosDaProximaAcao } from "@/lib/contacts/carteira-acoes";

interface AtividadeDaCarteira {
  id: string;
  tipo: string;
  resultado: string | null;
  observacao: string | null;
  ocorrida_em: string;
  created_at: string | null;
}

/**
 * FICHA DO CLIENTE — o bloco da Carteira de Clientes no 360°.
 *
 * Mostra o que a lista mostra (status rápido, última tentativa e próxima
 * ação) e permite editar/limpar a próxima ação pelo mesmo
 * `PATCH /api/v1/contacts/[id]` da lista. Contato anonimizado (LGPD) fica
 * somente leitura: a mesma regra que o servidor aplica.
 */
export function CarteiraDoContato({
  contactId,
  contato,
  aoMudar,
}: {
  contactId: string;
  contato: ContatoDaCarteira;
  aoMudar: () => void;
}) {
  const t = useT();
  const locale = useLocaleDeData();
  const acoes = useCarteiraAcoes();
  const [aberto, setAberto] = useState(false);
  const [executando, setExecutando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // Mesma chave da aba Histórico: os dois leem a mesma lista de atividades.
  const atividades = useQuery({
    queryKey: ["contato", contactId, "atividades"],
    queryFn: () =>
      apiClient
        .get<{ data: AtividadeDaCarteira[] }>(`/api/v1/atividades?contact_id=${contactId}`)
        .then((r) => (Array.isArray(r.data) ? r.data : [])),
  });

  const ultimaAtividade = atividades.data?.[0] ?? null;
  const contatoComTentativa: ContatoDaCarteira = {
    ...contato,
    ultima_tentativa:
      contato.ultima_tentativa ??
      (ultimaAtividade
        ? {
            id: ultimaAtividade.id,
            tipo: ultimaAtividade.tipo,
            resultado: ultimaAtividade.resultado,
            observacao: ultimaAtividade.observacao,
            ocorrida_em: ultimaAtividade.ocorrida_em,
            created_at: ultimaAtividade.created_at,
            user_id: null,
          }
        : null),
  };
  const nome = nomeDaCarteira(contato, t);
  const anonimizado = Boolean(contato.is_anonymized);

  async function salvarProxima(dados: DadosDaProximaAcao) {
    if (executando) return;
    setExecutando(true);
    setErro(null);
    const r = await acoes.atualizarProximaAcao([contactId], dados);
    setExecutando(false);
    if (!r.ok) {
      setErro(r.erro ?? t("Não foi possível salvar a próxima ação. Tente novamente."));
      return;
    }
    nexusToast.success(
      dados.em ? t("Próxima ação atualizada") : t("Próxima ação removida"),
      nome,
    );
    setAberto(false);
    aoMudar();
  }

  return (
    <section
      aria-label={t("Carteira de Clientes")}
      data-testid="carteira-do-contato"
      className="rounded-lg border border-border bg-card px-4 py-3"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="min-w-0">
          <p className="text-[12px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
            {t("Status na carteira")}
          </p>
          <div className="mt-1">
            <BadgeStatusDaCarteira status={statusDaCarteira(contato)} t={t} />
          </div>
        </div>
        <div className="min-w-0">
          <p className="text-[12px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
            {t("Próxima ação")}
          </p>
          <div className="mt-1">
            <ProximaAcaoDaCarteira contato={contatoComTentativa} locale={locale} t={t} />
          </div>
          {!anonimizado ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-1 h-8 px-1 text-xs text-accent-ink underline underline-offset-2"
              onClick={() => {
                setErro(null);
                setAberto(true);
              }}
            >
              {t("Editar próxima ação")}
            </Button>
          ) : null}
        </div>
        <div className="min-w-0">
          <p className="text-[12px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
            {t("Última tentativa")}
          </p>
          <div className="mt-1">
            <UltimaTentativaDaCarteira contato={contatoComTentativa} locale={locale} t={t} />
          </div>
        </div>
      </div>

      {aberto ? (
        <CarteiraProximaAcaoDialog
          contato={contato}
          nome={nome}
          pendente={executando}
          erro={erro}
          onCancelar={() => {
            if (executando) return;
            setAberto(false);
            setErro(null);
          }}
          onConfirmar={(dados) => void salvarProxima(dados)}
        />
      ) : null}
    </section>
  );
}
