/**
 * O QUE A TELA DIZ SOBRE A ORIGEM E A PRECISÃO DO PINO.
 *
 * Duas informações diferentes, que não podem virar a mesma frase:
 *
 *   - **fonte**: de onde o pino veio. `entrada`, `manual` e `cnefe` são a
 *     PORTA; `nominatim:rua|bairro|cidade` são aproximações e continuam com o
 *     vocabulário que o operador já lê.
 *   - **precisão**: o raio em metros (`geo_precisao_m`), quando o servidor
 *     manda. Sem número, a tela NÃO inventa: só omite.
 *
 * O rótulo é compartilhado pela lista, pelo popup e pelo detalhe da parada.
 * Função pura, sem React — o teste mede cada vocabulário.
 */

/** "Porta" = o pino é a entrada; os nominatim continuam "Pino de rua" etc. */
export function rotuloDaFonte(fonte: string | null | undefined): string | null {
  if (!fonte) return null;
  if (fonte === "nominatim:rua") return "Pino de rua";
  if (fonte === "nominatim:bairro") return "Pino de bairro";
  if (fonte === "nominatim:cidade") return "Pino de cidade";
  if (fonte === "entrada" || fonte === "manual" || fonte === "cnefe") return "Porta";
  return null;
}

/**
 * Metros como a operação lê ("6 m"). `null` quando não há número — ausência de
 * precisão não é "0 m" e não vira estimativa.
 */
export function rotuloDaPrecisao(metros: number | null | undefined): string | null {
  if (typeof metros !== "number" || !Number.isFinite(metros) || metros <= 0) return null;
  return `${Math.max(1, Math.round(metros))} m`;
}

/** A frase da parada: "Porta · 6 m", "Pino de rua", etc. */
export function rotuloDaFonteEPrecisao(
  fonte: string | null | undefined,
  metros: number | null | undefined,
): string | null {
  const partes = [rotuloDaFonte(fonte), rotuloDaPrecisao(metros)].filter((p): p is string =>
    Boolean(p),
  );
  return partes.length > 0 ? partes.join(" · ") : null;
}
