import type { ReactNode } from "react";

/**
 * Cabeçalho de página Nexus: título + descrição + ações contextuais + slot
 * opcional de navegação (breadcrumb / tabs). Identidade única, sem reaprender.
 *
 * Absorveu o antigo `components/layout/PageHeader` (Fase 5a) — o markup interno
 * é o mesmo dele: no mobile empilha (título em cima, ações embaixo); a ação
 * principal é o primeiro filho de `actions` com variant default; as demais são
 * secundárias.
 *
 * `headingLevel` existe para cabeçalho EMBUTIDO (painel dentro de página que
 * já tem o seu): um `h1` por página, e o nível desce sem mudar o visual.
 */
export function NexusPageHeader({
  title,
  subtitle,
  actions,
  navigation,
  headingLevel = 1,
  actionsBelowTitle = false,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  navigation?: ReactNode;
  headingLevel?: 1 | 2;
  /**
   * As ações ganham a própria fileira até `xl` (1280) e voltam para a linha do
   * título a partir de `xl`. Opt-in: o default continua `lg` (1024), para as
   * outras telas não mudarem de aparência. Existe para telas com três ações
   * largas (Pedidos): em 1024 a linha de ações esmagava o subtítulo em quatro
   * linhas. Desligado por default — a regra geral, tela por tela, é a F4.
   */
  actionsBelowTitle?: boolean;
}) {
  const Titulo = headingLevel === 2 ? "h2" : "h1";
  /**
   * O miolo é o mesmo nos dois layouts; só o wrapper muda. Manter a string
   * default (`lg:flex-row`) literal no ramo de baixo é o que o gate
   * `cabecalho-nao-esmaga-no-tablet` mede — e o que garante que as outras 84
   * telas não mudaram.
   */
  const conteudo = (
    <>
      {/* `min-w-0 flex-1`: sem isso o bloco de título e o de ações encolhiam
          JUNTOS (flex-shrink proporcional ao conteúdo). Em Pedidos o subtítulo
          virava três linhas e "Mais opções" caía para a segunda fileira, com
          a barra de ações começando no meio da tela. Agora o título cede e as
          ações ficam inteiras. */}
      <div className="min-w-0 flex-1">
        <Titulo className="text-2xl font-medium tracking-tight text-text">{title}</Titulo>
        {subtitle ? <p className="text-sm text-pretty text-muted-foreground">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2 lg:justify-end">{actions}</div> : null}
    </>
  );
  return (
    <div className="space-y-3">
      {navigation ? <div className="text-sm text-muted-foreground">{navigation}</div> : null}
      {/* Em linha só a partir de `lg`. No tablet (834) o título ficava com
          ~40 px de largura: os botões de ação ocupavam a linha e o bloco do
          título encolhia até o subtítulo virar uma coluna de uma palavra por
          linha — medido em 17/11/2026 com o `<h1>` de `/app/pedidos` a 0 px de
          largura. Empilhado no tablet, título e ações não disputam. */}
      {actionsBelowTitle ? (
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          {conteudo}
        </div>
      ) : (
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {conteudo}
        </div>
      )}
    </div>
  );
}
