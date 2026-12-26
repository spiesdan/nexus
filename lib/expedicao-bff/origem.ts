/**
 * Validação de `expedicao_conexoes.origem_url` antes de qualquer uso no BFF
 * (P1, R-1/T2-READY-01): impede SSRF para loopback, link-local, RFC1918,
 * metadata, CGNAT e reservados.
 *
 * Regras:
 *  - somente `https://`, sem userinfo (`user:pass@`), sem espaços, 8..500 chars;
 *  - host literal (IPv4/IPv6) precisa ser público;
 *  - hostname é resolvido por DNS (injetável nos testes) e TODOS os endereços
 *    retornados precisam ser públicos; `localhost`, `.localhost`, `.internal`,
 *    `.local` e `metadata.google.internal` são recusados antes do DNS;
 *  - o cliente HTTP do BFF deve usar `redirect: "error"` e revalidar a origem
 *    em qualquer nova requisição (nunca seguir redirect).
 */
import { BlockList, isIP } from "node:net";
import { promises as dns } from "node:dns";

export class OrigemInvalidaError extends Error {
  readonly motivo: string;
  constructor(motivo: string, message = "Origem da zona inválida.") {
    super(message);
    this.name = "OrigemInvalidaError";
    this.motivo = motivo;
  }
}

const BLOQUEADOS = new BlockList();
for (const [rede, prefixo] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  BLOQUEADOS.addSubnet(rede, prefixo, "ipv4");
}
for (const [rede, prefixo] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  BLOQUEADOS.addSubnet(rede, prefixo, "ipv6");
}

function ipv4Mapeado(ip: string): string | null {
  const texto = ip.toLowerCase();
  const direto = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(texto);
  if (direto) return direto[1] ?? null;
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(texto);
  if (hex) {
    const alto = parseInt(hex[1]!, 16);
    const baixo = parseInt(hex[2]!, 16);
    return `${(alto >> 8) & 0xff}.${alto & 0xff}.${(baixo >> 8) & 0xff}.${baixo & 0xff}`;
  }
  return null;
}

/** true se o IP é loopback/link-local/RFC1918/CGNAT/metadata/reservado. */
export function ipPrivadoOuReservado(ip: string): boolean {
  const limpo = ip.trim().replace(/^\[|\]$/g, "");
  const familia = isIP(limpo);
  if (familia === 4) return BLOQUEADOS.check(limpo, "ipv4");
  if (familia === 6) {
    const mapeado = ipv4Mapeado(limpo);
    if (mapeado && isIP(mapeado) === 4) return BLOQUEADOS.check(mapeado, "ipv4");
    return BLOQUEADOS.check(limpo.toLowerCase(), "ipv6");
  }
  return true;
}

export type ResolvedorDns = (host: string) => Promise<string[]>;

const resolverDnsPadrao: ResolvedorDns = async (host) => {
  const respostas = await dns.lookup(host, { all: true, verbatim: true });
  return respostas.map((r) => r.address);
};

function hostProibido(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "metadata.google.internal"
  ) {
    return true;
  }
  return false;
}

export interface OrigemValidada {
  url: URL;
  host: string;
  enderecos: string[];
}

export async function validarOrigemUrl(
  origem: string,
  opts: { resolverDns?: ResolvedorDns } = {},
): Promise<OrigemValidada> {
  if (typeof origem !== "string") throw new OrigemInvalidaError("tipo");
  const bruto = origem.trim();
  if (bruto.length < 8 || bruto.length > 500) throw new OrigemInvalidaError("tamanho");
  if (/[\s@]/.test(bruto)) throw new OrigemInvalidaError("userinfo_ou_espaco");

  let url: URL;
  try {
    url = new URL(bruto);
  } catch {
    throw new OrigemInvalidaError("url_invalida");
  }
  if (url.protocol !== "https:") throw new OrigemInvalidaError("somente_https");
  if (url.username || url.password) throw new OrigemInvalidaError("userinfo");
  if (!url.hostname) throw new OrigemInvalidaError("host_ausente");

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (hostProibido(host)) throw new OrigemInvalidaError("host_proibido");

  const literal = isIP(host);
  if (literal !== 0) {
    if (ipPrivadoOuReservado(host)) throw new OrigemInvalidaError("ip_privado");
    return { url, host, enderecos: [host] };
  }

  const resolver = opts.resolverDns ?? resolverDnsPadrao;
  let enderecos: string[];
  try {
    enderecos = await resolver(host);
  } catch {
    throw new OrigemInvalidaError("dns_falhou");
  }
  if (!Array.isArray(enderecos) || enderecos.length === 0) {
    throw new OrigemInvalidaError("dns_vazio");
  }
  for (const endereco of enderecos) {
    if (isIP(endereco) === 0 || ipPrivadoOuReservado(endereco)) {
      throw new OrigemInvalidaError("dns_para_ip_privado");
    }
  }
  return { url, host, enderecos };
}
