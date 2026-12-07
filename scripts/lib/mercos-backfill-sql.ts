/**
 * O SQL DO BACKFILL — geração pura, sem banco.
 *
 * Separado do script (que lê a produção) para o teste poder provar o SQL sem
 * Docker: cast de uuid, escape, org validada e o caso vazio sem `values ()`.
 * O Verificador reprovou o head anterior porque o script gerava SQL que não
 * rodava (`uuid = text`) e, com 0 candidatos, um `from (values )` inválido.
 */
export interface CandidatoDoBackfill {
  id: string;
  depois: {
    logradouro: string | null;
    numero_end: string | null;
    bairro: string | null;
    cidade: string | null;
    uf: string | null;
    cep: string | null;
  };
}

export const SQL_VAZIO = "-- Backfill do endereço legado do Mercos: nenhum contato a preencher. Nada a fazer.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Só UUID entra no WHERE e no nome do arquivo; qualquer outra coisa é recusa. */
export function validarOrg(org: string): string {
  const valor = org.trim();
  if (!UUID.test(valor)) {
    throw new Error(`--org inválido: "${org}". Informe o UUID da organização (8-4-4-4-12).`);
  }
  return valor.toLowerCase();
}

function sqlTexto(valor: string | null | undefined): string {
  if (valor == null || valor === "") return "null";
  return `'${valor.replace(/'/g, "''")}'`;
}

export function gerarSqlBackfill(input: {
  org: string;
  candidatos: readonly CandidatoDoBackfill[];
}): { sql: string } {
  const org = validarOrg(input.org);
  const { candidatos } = input;

  if (candidatos.length === 0) {
    return { sql: `-- org ${org}\n${SQL_VAZIO}\n` };
  }

  const valores = candidatos
    .map(
      (c) =>
        `(${sqlTexto(c.id)}::uuid, ${sqlTexto(c.depois.logradouro)}, ${sqlTexto(c.depois.numero_end)}, ` +
        `${sqlTexto(c.depois.bairro)}, ${sqlTexto(c.depois.cidade)}, ${sqlTexto(c.depois.uf)}, ${sqlTexto(c.depois.cep)})`,
    )
    .join(",\n  ");

  return {
    sql: `-- Backfill do endereço legado do Mercos (org ${org})
-- ${candidatos.length} contatos; só preenche coluna vazia.
begin;
update public.contacts as c set
  logradouro = case when c.logradouro is null or btrim(c.logradouro) = '' then v.logradouro else c.logradouro end,
  numero_end = case when c.numero_end is null or btrim(c.numero_end) = '' then v.numero_end else c.numero_end end,
  bairro     = case when c.bairro is null or btrim(c.bairro) = '' then v.bairro else c.bairro end,
  cidade     = case when c.cidade is null or btrim(c.cidade) = '' then v.cidade else c.cidade end,
  uf         = case when c.uf is null or btrim(c.uf) = '' then v.uf else c.uf end,
  cep        = case when c.cep is null or btrim(c.cep) = '' then v.cep else c.cep end
from (values
  ${valores}
) as v(id, logradouro, numero_end, bairro, cidade, uf, cep)
where c.id = v.id and c.organization_id = ${sqlTexto(org)};
commit;
`,
  };
}
