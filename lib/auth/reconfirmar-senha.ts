/**
 * RECONFIRMAÇÃO DE SENHA — o mínimo explícito para quem ainda não cadastrou
 * segundo fator.
 *
 * O desenho do vínculo de telefone exige prova de identidade no turno. Quem tem
 * TOTP prova com o aplicativo; quem não tem não pode ser tratado como se
 * tivesse. A alternativa aceita é reconfirmar a senha AGORA.
 *
 * A verificação usa um client PRÓPRIO, sem cookies e sem persistência: o
 * objetivo é perguntar ao GoTrue "esta senha é desta conta?", não criar uma
 * sessão nova nem mexer na sessão do navegador. A sessão devolvida é descartada
 * no fim da função.
 */
import { createClient } from "@supabase/supabase-js";

import { env } from "@/lib/env";

/**
 * `true` só quando o GoTrue aceitou a senha para ESTE e-mail. Qualquer erro
 * (senha errada, conta sem senha, GoTrue fora) devolve `false` e o chamador
 * responde a mesma recusa genérica.
 */
export async function senhaConfere(email: string, senha: string): Promise<boolean> {
  if (!email || !senha) return false;

  try {
    const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });
    const { data, error } = await client.auth.signInWithPassword({ email, password: senha });
    // Sem `error` e com usuário: a senha confere. O client é local e morre aqui.
    return !error && Boolean(data.user);
  } catch {
    return false;
  }
}
