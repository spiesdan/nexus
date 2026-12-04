import { notFound, redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

/**
 * O contexto comum das subtelas da carga.
 *
 * A ficha da carga virou quatro endereços — paradas (a raiz), rota, fechamento
 * e motorista — e cada um precisa da mesma guarda: a carga existe NESTA
 * organização, o papel pode operar, excluir e fechar. Duplicar isso em quatro
 * `page.tsx` é como as permissões divergem sem ninguém notar.
 */
export async function contextoDaCarga(id: string) {
  const user = await requireAuth();
  const t = (texto: string) => traduzir(texto, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const podeOperar = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent;
  const podeExcluir = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  // Equipe da carga concluída: mesma régua do PATCH do #1103 (manager+).
  const podeEditarEquipe = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  // Fechar caixa é mexer em dinheiro: o mesmo nível do PUT do fechamento e do
  // POST /conciliar. Nível próprio em vez de reaproveitar `podeExcluir` —
  // excluir carga e fechar caixa são permissões diferentes que hoje coincidem.
  const podeFechar = user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  const supabase = await createClient();
  /*
   * A MOLDURA PRECISA DA CARGA ANTES DO FETCH DO CLIENTE.
   *
   * Antes vinha só `id`: a ficha inteira (número, status, abas) esperava o
   * `detalhe`, que o cliente busca depois de hidratar. Resultado medido em
   * 19/11/2026: `/expedicao/<id>`, `/rota`, `/fechamento` e `/motorista`
   * abriam como **três retângulos cinza sem título** — sem número, sem aba, sem
   * dizer o que estava carregando. O servidor já tem a linha; agora ela vai
   * junto para a moldura pintar de primeira.
   */
  // As duas consultas só dependem da organização e do id: vão JUNTAS. A
  // sugestão de veículo não precisa esperar a carga para começar.
  const [{ data: carga }, { data: recentes }] = await Promise.all([
    supabase
      .from("shipments")
      .select("id, numero, placa, veiculo_tipo, motorista_nome, status, created_at")
      .eq("organization_id", activeOrg.orgId)
      .eq("id", id)
      .maybeSingle(),
    // Sugestões: as últimas combinações já usadas nesta organização.
    // É `distinct` no que existe — nenhuma tabela de frota foi criada.
    supabase
      .from("shipments")
      .select("placa, motorista_nome")
      .eq("organization_id", activeOrg.orgId)
      .order("created_at", { ascending: false })
      .limit(40),
  ]);
  if (!carga) notFound();
  const vistas = new Set<string>();
  const veiculosRecentes: Array<{ placa: string; motorista: string }> = [];
  for (const linha of (recentes ?? []) as Array<{
    placa: string | null;
    motorista_nome: string | null;
  }>) {
    if (!linha.placa?.trim() && !linha.motorista_nome?.trim()) continue;
    const chave = `${linha.placa ?? ""}|${linha.motorista_nome ?? ""}`;
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    veiculosRecentes.push({
      placa: linha.placa ?? "",
      motorista: linha.motorista_nome ?? "",
    });
    if (veiculosRecentes.length === 5) break;
  }

  return {
    veiculosRecentes,
    cargaInicial: carga,
    // Modo entregador (0292): a cabine vira tela cheia, sem o cabeçalho da ficha.
    motorista: activeOrg.motorista === true,
    podeOperar,
    podeExcluir,
    podeEditarEquipe,
    podeFechar,
    textos: {
      voltar: t("Voltar para expedição"),
      rota: t("Rota"),
      // O fechamento saiu do papel: o PDF é só romaneio agora. O nome do
      // botão diz isso para ninguém procurar o fechamento no impresso.
      romaneio: t("Romaneio (PDF)"),
      // O romaneio é a folha de quem dirige. O documento de cada pedido é o
      // que o galpão usa para separar a mercadoria — sem sair da carga.
      imprimirPedidos: t("Imprimir pedidos"),
      totalMercadorias: t("Total em mercadorias"),
      aCobrar: t("A cobrar na entrega"),
      paradasConcluidas: t("Paradas concluídas"),
      sairRota: t("Sair para rota"),
      concluir: t("Concluir carga"),
      entregue: t("Entregue"),
      devolvido: t("Devolvido"),
      semEndereco: t("Endereço não informado"),
      verComprovante: t("Ver comprovante"),
      escolherFoto: t("Escolher foto da entrega"),
      excluirCarga: t("Excluir romaneio"),
      confirmarExcluir: t("Excluir este romaneio? Os pedidos voltam para a fila de embarque."),
      tirarDaCarga: t("Tirar da carga"),
      modoMotorista: t("Motorista"),
      cheguei: t("Cheguei"),
      motivo: t("Motivo da devolução"),
      confirmar: t("Confirmar"),
      cancelar: t("Cancelar"),
    },
  };
}
