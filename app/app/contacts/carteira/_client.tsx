"use client";

import { useMemo, useState } from "react";

import { CarteiraClientes } from "@/components/contacts/CarteiraClientes";
import { useCarteira, useCarteiraResumo, useCidadesDaCarteira } from "@/hooks/contacts/useCarteira";
import { useCarteiraAcoes } from "@/hooks/contacts/useCarteiraAcoes";
import {
  FILTROS_CARTEIRA_PADRAO,
  SEM_CIDADE_UF_VALOR,
  montarFiltrosApiCarteira,
  montarQueryCarteira,
  type EstadoFiltrosCarteira,
} from "@/lib/contacts/carteira";
import { substituirQueryDaUrl } from "@/lib/navigation/shallow";

/**
 * Casca cliente da Carteira de Clientes: o estado dos filtros vive aqui, a URL
 * é espelho (replace shallow, sem roundtrip RSC). O recorte é preservado em
 * reload/voltar/avançar ao ler os searchParams no servidor.
 */
export function CarteiraClient({ inicial }: { inicial: EstadoFiltrosCarteira }) {
  const [filtros, setFiltros] = useState<EstadoFiltrosCarteira>(inicial);
  const cidadesQ = useCidadesDaCarteira();
  const cidades = useMemo(() => cidadesQ.data?.cidades ?? [], [cidadesQ.data]);
  const semMunicipio = cidadesQ.data?.semMunicipio ?? 0;

  const precisaDeCidades =
    Boolean(filtros.cidade) && filtros.cidade !== SEM_CIDADE_UF_VALOR;
  const aguardandoCidades = precisaDeCidades && cidadesQ.isLoading;

  const filtrosApi = useMemo(
    () => montarFiltrosApiCarteira(filtros, cidades),
    [filtros, cidades],
  );

  const listaQ = useCarteira(filtrosApi, { enabled: !aguardandoCidades });
  const resumoQ = useCarteiraResumo(filtrosApi, { enabled: !aguardandoCidades });
  const acoes = useCarteiraAcoes();

  const contatos = useMemo(
    () => listaQ.data?.pages.flatMap((pagina) => pagina.data ?? []) ?? [],
    [listaQ.data],
  );

  function aoMudarFiltros(patch: Partial<EstadoFiltrosCarteira>) {
    const novo = { ...filtros, ...patch };
    setFiltros(novo);
    substituirQueryDaUrl(montarQueryCarteira(novo));
  }

  function aoLimparFiltros() {
    // Limpar filtros preserva o modo de agrupamento escolhido.
    const novo: EstadoFiltrosCarteira = {
      ...FILTROS_CARTEIRA_PADRAO,
      agrupar: filtros.agrupar,
    };
    setFiltros(novo);
    substituirQueryDaUrl(montarQueryCarteira(novo));
  }

  return (
    <CarteiraClientes
      filtros={filtros}
      cidades={cidades}
      semMunicipio={semMunicipio}
      contatos={contatos}
      resumo={resumoQ.data ?? null}
      isLoading={Boolean(listaQ.isLoading) || aguardandoCidades}
      isError={Boolean(listaQ.isError) && !aguardandoCidades}
      isFetching={Boolean(listaQ.isFetching) && !aguardandoCidades}
      isFetchingNextPage={Boolean(listaQ.isFetchingNextPage)}
      hasNextPage={Boolean(listaQ.hasNextPage)}
      isPaused={Boolean(listaQ.isPaused)}
      onRetry={() => void listaQ.refetch()}
      onCarregarMais={() => void listaQ.fetchNextPage()}
      onMudarFiltros={aoMudarFiltros}
      onLimparFiltros={aoLimparFiltros}
      acoes={acoes}
    />
  );
}
