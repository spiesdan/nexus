/**
 * A EQUIPE MÍNIMA PARA A CARGA SAIR — só o motorista.
 *
 * A placa é opcional: quem dirige pode usar um veículo que ainda não está na
 * frota, e o campo vazio não pode impedir a saída. O formato da placa, quando
 * preenchida, continua validado em `./prontidao` e no contrato da expedição.
 *
 * A regra vale no ATO de publicar/iniciar, não retroativamente: carga que já
 * está em rota não é bloqueada por um campo que ninguém exigia quando ela saiu.
 * Texto legado conta: o que não pode é vazio/só espaço; não há formato novo de
 * placa nem UUID de motorista nesta checagem.
 */
export interface CargaComEquipe {
  motorista_nome?: string | null;
}

export function camposDeEquipeFaltando(
  carga: CargaComEquipe,
): Array<"motorista_nome"> {
  // O retorno é a LISTA FECHADA de campos: um campo novo sem entrar no tipo
  // reprova aqui, em vez de cair no `else` de quem traduz o rótulo e aparecer
  // na tela como "Falta motorista".
  const faltando: Array<"motorista_nome"> = [];
  if (!(carga.motorista_nome ?? "").trim()) faltando.push("motorista_nome");
  return faltando;
}

export function mensagemEquipeFaltando(): string {
  return "Informe o motorista antes de iniciar a rota. Preencha a equipe da carga e publique de novo.";
}
