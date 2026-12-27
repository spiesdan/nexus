/**
 * Fonte pública de versão/código (Z3/C-06). Sem configuração válida devolve
 * `null` — a tela mostra "Não configurado" e nunca inventa URL/placeholder.
 */
export type FontePublica = {
  readonly url: string;
  readonly versao: string;
  readonly commit: string;
  readonly data: string;
};

type EnvFonte = Record<string, string | undefined>;

export function resolverFontePublica(env: EnvFonte = process.env): FontePublica | null {
  const url = env.EXPEDICAO_CODIGO_FONTE_URL?.trim() ?? "";
  const versao = env.EXPEDICAO_VERSAO?.trim() ?? "";
  const commit = env.EXPEDICAO_COMMIT?.trim() ?? "";
  const data = env.EXPEDICAO_DATA_BUILD?.trim() ?? "";
  if (!url || !versao) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  // Commit/tag não são inventados: vazio vira "Não configurado" na tela.
  return {
    url: parsed.toString(),
    versao,
    commit: /^[0-9a-f]{7,40}$/i.test(commit) ? commit : "",
    data: /^\d{4}-\d{2}-\d{2}(T[\d:.Z-]+)?$/.test(data) ? data : "",
  };
}
