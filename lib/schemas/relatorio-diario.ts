/**
 * Contrato do relatório diário das 18:00 em `organizations.settings.relatorio_diario`.
 *
 * O motor (#1199) só envia para quem tem `{ ativo, telefone, nome }` — e até
 * aqui não havia porta no produto para gravar essa chave. Sem a rota, a
 * capacidade existia e nenhuma organização conseguia ligar (0 em produção).
 *
 * PATCH é PARCIAL de propósito: a tela manda só o que mudou. Desligar ou
 * renomear não pode exigir redigitar o celular; campo ausente preserva o que
 * está salvo. Quem valida a combinação (ligar exige telefone) é a rota, porque
 * o schema não vê o estado salvo.
 *
 * Telefone: o E.164 é necessidade do canal (o WhatsApp casa por ele), não da
 * pessoa. Por isso aceitamos o que se digita — `+5547996751010`,
 * `(47) 99675-1010`, `47996751010` — e gravamos sempre canônico, com o nono
 * dígito do celular, pelo mesmo `normalizePhoneBR` do cadastro de contatos.
 * Um número fora do E.164 é recusado, não "corrigido" no chute: o relatório
 * sairia para o telefone errado e ninguém saberia.
 */
import { z } from "zod";

import { normalizePhoneBR } from "@/lib/webhooks/inbound";

export const relatorioDiarioPatchSchema = z.object({
  ativo: z.boolean().optional(),
  telefone: z
    .string()
    .trim()
    .min(1, "Informe o telefone do dono")
    .max(20)
    .refine(
      (v) => normalizePhoneBR(v) !== null,
      "Telefone inválido — use +55DDDNÚMERO, (DD) NÚMERO ou DDD+NÚMERO",
    )
    .transform((v) => normalizePhoneBR(v) as string)
    .optional(),
  nome: z
    .string()
    .trim()
    .min(1, "Informe o nome de quem recebe")
    .max(80, "O nome tem no máximo 80 caracteres")
    .optional(),
});

export type RelatorioDiarioPatch = z.infer<typeof relatorioDiarioPatchSchema>;
