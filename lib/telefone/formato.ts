/**
 * TELEFONE NA TELA — legível para conferir, mascarado para listar.
 *
 * O vínculo de telefone tem duas exigências que puxam em direções opostas:
 *
 *   - para APROVAR, o dono precisa ver o número inteiro e legível. Aprovar sem
 *     ver não vale (é a regra do desenho, não enfeite);
 *   - em qualquer outro lugar, telefone é PII. A listagem mostra mascarado, e
 *     log/auditoria nunca veem o número em claro.
 *
 * O banco guarda E.164 (`+5511987654321`). Esta camada é só de apresentação:
 * não valida, não normaliza, não decide se o número existe. Número fora do
 * formato esperado volta como veio — inventar um agrupamento bonito em cima de
 * dado estranho esconderia justamente o que a pessoa precisa conferir.
 */

/** Só os dígitos, sem `+`, espaços ou pontuação. */
export function digitosDoTelefone(telefone: string): string {
  return telefone.replace(/\D/g, "");
}

/**
 * `+5511987654321` → `+55 11 98765-4321`.
 *
 * Brasil (DDI 55) tem dois formatos: fixo com 8 dígitos e celular com 9. Fora
 * do Brasil não existe regra única, então o resto do mundo fica `+DDI resto`
 * com espaço depois do DDI — legível sem fingir conhecer o plano de numeração
 * de cada país.
 */
export function telefoneLegivel(telefone: string): string {
  const digitos = digitosDoTelefone(telefone);
  if (digitos.length < 8) return telefone;

  // Brasil: 55 + DDD (2) + assinante (8 ou 9).
  if (digitos.startsWith("55") && (digitos.length === 12 || digitos.length === 13)) {
    const ddd = digitos.slice(2, 4);
    const assinante = digitos.slice(4);
    const corte = assinante.length - 4;
    return `+55 ${ddd} ${assinante.slice(0, corte)}-${assinante.slice(corte)}`;
  }

  // Genérico: DDI de 1 a 3 dígitos, o resto em grupos de 4 a partir do fim.
  const ddi = digitos.slice(0, digitos.length > 11 ? 2 : 1);
  const resto = digitos.slice(ddi.length);
  const grupos: string[] = [];
  for (let fim = resto.length; fim > 0; fim -= 4) {
    grupos.unshift(resto.slice(Math.max(0, fim - 4), fim));
  }
  return `+${ddi} ${grupos.join(" ")}`;
}

/**
 * `+5511987654321` → `+55 11 *****-4321`.
 *
 * Mantém DDI, DDD e os quatro últimos dígitos: é o suficiente para o dono
 * reconhecer o próprio celular na lista, e insuficiente para o número vazar
 * inteiro numa tela compartilhada ou num print.
 */
export function telefoneMascarado(telefone: string): string {
  const legivel = telefoneLegivel(telefone);
  const posicoesDosDigitos: number[] = [];
  legivel.split("").forEach((caractere, indice) => {
    if (/\d/.test(caractere)) posicoesDosDigitos.push(indice);
  });

  // Menos de 8 dígitos não tem "meio" para esconder com utilidade: mascara tudo.
  if (posicoesDosDigitos.length < 8) return "***";

  // Ficam visíveis o DDI+DDD (4 primeiros) e os 4 últimos. O resto vira `*`,
  // preservando os separadores para o número continuar reconhecível.
  const visiveis = new Set([
    ...posicoesDosDigitos.slice(0, 4),
    ...posicoesDosDigitos.slice(-4),
  ]);
  const caracteres = legivel.split("");
  for (const posicao of posicoesDosDigitos) {
    if (!visiveis.has(posicao)) caracteres[posicao] = "*";
  }
  return caracteres.join("");
}

/**
 * `123456` → `123 456`. O código é lido e digitado no WhatsApp; o espaço no
 * meio evita a leitura corrida de seis dígitos.
 */
export function codigoEmGrupos(codigo: string): string {
  const limpo = codigo.trim();
  if (limpo.length !== 6) return limpo;
  return `${limpo.slice(0, 3)} ${limpo.slice(3)}`;
}
