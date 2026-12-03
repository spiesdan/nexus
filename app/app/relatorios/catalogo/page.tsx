import { Card } from "@/components/ui/card";

export const metadata = { title: "Catálogo de relatórios" };
import { Badge } from "@/components/ui/badge";

/**
 * CATÁLOGO DE RELATÓRIOS — o mapa nominal do Mercos para o Nexus.
 *
 * O Mercos lista 22 relatórios por nome; o Nexus tem funções equivalentes
 * espalhadas em rotas. Esta página é o índice que faltava: cada nome aponta
 * para a rota que resolve, ou diz honestamente que ainda não existe.
 * Nothing here computes: é um mapa, para o time não procurar no escuro.
 */

type Estado = "ok" | "parcial" | "falta";

interface LinhaDoCatalogo {
  nome: string;
  grupo: string;
  nexus: string | null;
  estado: Estado;
  nota?: string;
}

const CATALOGO: LinhaDoCatalogo[] = [
  { nome: "Resumo de vendas", grupo: "Vendas", nexus: "/app/relatorios", estado: "ok" },
  { nome: "Vendas detalhadas", grupo: "Vendas", nexus: "/app/relatorios", estado: "ok" },
  { nome: "Ranking de vendedor / Meta", grupo: "Vendas", nexus: "/app/indicadores", estado: "parcial", nota: "metas por vendedor" },
  { nome: "Relatório gerencial para representada", grupo: "Vendas", nexus: "/app/relatorios", estado: "ok" },
  { nome: "Pedidos faturados", grupo: "Faturamento", nexus: "/app/pedidos", estado: "parcial", nota: "filtro por status; falta coluna faturado x não faturado" },
  { nome: "Faturamento", grupo: "Faturamento", nexus: "/app/faturamento", estado: "ok" },
  { nome: "Títulos", grupo: "Faturamento", nexus: "/app/financeiro", estado: "ok" },
  { nome: "Clientes", grupo: "Clientes", nexus: "/app/clientes", estado: "ok" },
  { nome: "Situação da carteira de clientes", grupo: "Clientes", nexus: "/app/carteira", estado: "ok" },
  { nome: "Situação da carteira por vendedor", grupo: "Clientes", nexus: "/app/carteira", estado: "parcial", nota: "visão por vendedor" },
  { nome: "Positivação de clientes", grupo: "Clientes", nexus: null, estado: "falta" },
  { nome: "Curva ABC de clientes", grupo: "Clientes", nexus: "/app/relatorios", estado: "ok" },
  { nome: "Acessos e atividades do Portal", grupo: "Clientes", nexus: null, estado: "falta", nota: "portal B2B fora de escopo" },
  { nome: "Relatório de tarefas realizadas", grupo: "Clientes", nexus: "/app/tarefas", estado: "parcial", nota: "sem contagem por período" },
  { nome: "Relatório de comissões", grupo: "Comissões", nexus: "/app/comissoes", estado: "ok" },
  { nome: "Comissões por pedido", grupo: "Comissões", nexus: "/app/comissoes", estado: "parcial" },
  { nome: "Produtos mais vendidos", grupo: "Produtos", nexus: "/app/relatorios", estado: "ok" },
  { nome: "Positivação de produtos por cliente", grupo: "Produtos", nexus: null, estado: "falta" },
  { nome: "Produtos por pedido", grupo: "Produtos", nexus: "/app/relatorios", estado: "ok" },
  { nome: "Estoque", grupo: "Produtos", nexus: "/app/estoque", estado: "ok" },
  { nome: "E-mails enviados", grupo: "Outros", nexus: null, estado: "falta" },
  { nome: "Vendas (ANTIGO)", grupo: "Outros", nexus: "/app/relatorios", estado: "ok" },
];

const ROTULO: Record<Estado, string> = {
  ok: "Coberto",
  parcial: "Parcial",
  falta: "Não existe",
};

export default function CatalogoDeRelatoriosPage() {
  const cobertos = CATALOGO.filter((r) => r.estado === "ok").length;
  const parciais = CATALOGO.filter((r) => r.estado === "parcial").length;
  const faltam = CATALOGO.filter((r) => r.estado === "falta").length;

  return (
    <div className="space-y-4 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-medium text-text">Catálogo de relatórios</h1>
        <p className="text-sm text-muted-foreground">
          O mapa dos 22 relatórios do Mercos para as rotas equivalentes do Nexus.
        </p>
      </header>

      <div className="flex flex-wrap gap-2 text-sm">
        <Badge variant="success">{cobertos} cobertos</Badge>
        <Badge variant="warning">{parciais} parciais</Badge>
        <Badge variant="destructive">{faltam} sem equivalente</Badge>
      </div>

      <Card className="overflow-hidden p-0">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th scope="col" className="p-3 font-medium">Relatório do Mercos</th>
              <th scope="col" className="p-3 font-medium">Grupo</th>
              <th scope="col" className="p-3 font-medium">No Nexus</th>
              <th scope="col" className="p-3 font-medium">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {CATALOGO.map((r) => (
              <tr key={r.nome}>
                <td className="p-3">
                  <p className="font-medium text-text">{r.nome}</p>
                  {r.nota && <p className="text-xs text-muted-foreground">{r.nota}</p>}
                </td>
                <td className="p-3 text-muted-foreground">{r.grupo}</td>
                <td className="p-3">
                  {r.nexus ? (
                    <a className="text-accent-ink underline" href={r.nexus}>
                      {r.nexus}
                    </a>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="p-3">
                  <Badge
                    variant={
                      r.estado === "ok" ? "success" : r.estado === "parcial" ? "warning" : "destructive"
                    }
                  >
                    {ROTULO[r.estado]}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
