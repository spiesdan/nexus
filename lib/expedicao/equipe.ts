/**
 * A EQUIPE MÍNIMA PARA A CARGA SAIR — motorista e placa.
 *
 * A regra vale no ATO de publicar/iniciar, não retroativamente: carga que já
 * está em rota não é bloqueada por um campo que ninguém exigia quando ela saiu.
 * Texto legado conta: o que não pode é vazio/só espaço; não há formato novo de
 * placa nem UUID de motorista nesta checagem.
 */
export interface CargaComEquipe {
  motorista_nome?: string | null;
  placa?: string | null;
}

export function camposDeEquipeFaltando(carga: CargaComEquipe): string[] {
  const faltando: string[] = [];
  if (!(carga.motorista_nome ?? "").trim()) faltando.push("motorista_nome");
  if (!(carga.placa ?? "").trim()) faltando.push("placa");
  return faltando;
}

export function mensagemEquipeFaltando(campos: string[]): string {
  const nomes = campos.map((c) => (c === "placa" ? "placa" : "motorista")).join(" e ");
  return `Informe ${nomes} antes de iniciar a rota. Preencha a equipe da carga e publique de novo.`;
}
