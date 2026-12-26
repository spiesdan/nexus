// Erros do runner G2 (v1.5). Sem dependências externas.
export class ErroUso extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.name = "ErroUso";
  }
}

/** Ambiente/contrato ausente: o caso vira NAO_MEDIDO com o código como motivo. */
export class SemAmbienteError extends Error {
  constructor(codigo) {
    super(codigo);
    this.name = "SemAmbienteError";
    this.codigo = codigo;
  }
}

/** Falha de medição (rede/timeout): NAO_MEDIDO, nunca PASS nem FAIL de produto. */
export class ErroMedicao extends Error {
  constructor(codigo) {
    super(codigo);
    this.name = "ErroMedicao";
    this.codigo = codigo;
  }
}

/** Asserção do caso violada: FAIL. */
export class FalhaCasoError extends Error {
  constructor(mensagem, detalhes = []) {
    super(mensagem);
    this.name = "FalhaCasoError";
    this.detalhes = detalhes;
  }
}
