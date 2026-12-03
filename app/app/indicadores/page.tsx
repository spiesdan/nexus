import { IndicadoresPainel } from "./_pagina";

export const dynamic = "force-dynamic";

/**
 * LINK DIRETO DO PAINEL — a porta canônica agora é `/app`; esta rota fica
 * para links salvos, ⌘K e quem já conhece `/app/indicadores`. As duas montam
 * o MESMO componente, sem cálculo duplicado.
 */
export default IndicadoresPainel;
