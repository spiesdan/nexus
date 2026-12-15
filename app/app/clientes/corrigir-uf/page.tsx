import { CorrigirUfClient } from "./_client";

export const dynamic = "force-dynamic";

/**
 * CORRIGIR UF DOS CLIENTES — ensaio, aplicação, confirmação e reversão.
 *
 * Não há leitura no Server Component: a tela é de trabalho contínuo (um ensaio
 * ou uma reversão muda o próximo número) e a fonte única são as rotas manager
 * `/api/v1/contacts/uf/*`, que o cliente relê depois de cada mutação.
 */
export default function CorrigirUfPage() {
  return <CorrigirUfClient />;
}
