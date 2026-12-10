import { z } from "zod";

/**
 * Corpo das mutações do vínculo: só o id.
 *
 * A prova de MFA nunca vem daqui (vem da sessão `aal2`), e organização/usuário
 * também não: os dois saem do cookie resolvido pelo guard. O id do corpo existe
 * para o contrato da tela; a rota usa o `id` do caminho e exige que os dois
 * coincidam, para um cliente trocado não operar silenciosamente sobre outro
 * vínculo.
 */
export const vinculoDeTelefoneSchema = z.object({
  id: z.string().uuid(),
});

export type VinculoDeTelefoneInput = z.infer<typeof vinculoDeTelefoneSchema>;
