/**
 * EAN/GTIN DO CADASTRO DE PRODUTO — 8, 12, 13 ou 14 dígitos, com dígito
 * verificador. A coluna `catalog_products.ean` guarda SÓ os dígitos.
 *
 * O código de barras é uma identidade global do produto, mas a unicidade aqui
 * é POR ORGANIZAÇÃO (`(organization_id, ean)` parcial). O formato é aceito com
 * separadores comuns de leitor/planilha (espaço, ponto e hífen) e normalizado
 * antes de validar e gravar; letras continuam inválidas — não são "ruído".
 */
export const TAMANHOS_GTIN = [8, 12, 13, 14] as const;

/** Tira só a formatação de leitura; letras permanecem e reprovam na validação. */
export function normalizarEan(entrada: string): string {
  return entrada.trim().replace(/[\s.-]+/g, "");
}

/**
 * O dígito verificador do GTIN: pesos 3 e 1 alternados a partir do dígito
 * mais à direita dos DADOS (o último é o verificador). Vale para os quatro
 * tamanhos porque a paridade é sempre ancorada na direita.
 */
export function eanValido(entrada: string): boolean {
  const digitos = normalizarEan(entrada);
  if (!/^\d+$/.test(digitos)) return false;
  if (!(TAMANHOS_GTIN as readonly number[]).includes(digitos.length)) return false;

  const ultimo = digitos.length - 1;
  let soma = 0;
  for (let i = 0; i < ultimo; i += 1) {
    const distanciaDaDireita = ultimo - 1 - i;
    const peso = distanciaDaDireita % 2 === 0 ? 3 : 1;
    soma += Number(digitos[i]) * peso;
  }
  const verificador = (10 - (soma % 10)) % 10;
  return verificador === Number(digitos[ultimo]);
}
