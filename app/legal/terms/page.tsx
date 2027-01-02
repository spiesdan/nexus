import type { Metadata } from "next";

import { createClient } from "@/lib/supabase/server";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Termos de Uso" };

export default async function TermsPage() {
  // Rota fora da árvore de `app/app/layout.tsx` — sem `IdiomaProvider`, então
  // resolve o idioma direto, como `admin/forbidden/page.tsx`. Página legal
  // pública: pode ser lida sem sessão, por isso `user` é opcional.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const idioma = normalizarIdioma((user?.user_metadata?.locale as string | undefined) ?? null);
  const t = (texto: string) => traduzir(texto, idioma);

  return (
    <>
      <header className="space-y-1">
        <h1 className="text-2xl font-medium tracking-tight text-text">{t("Termos de Uso")}</h1>
        <p className="text-muted-foreground">Bill Higiene e Limpeza — CNPJ 56.997.074/0001-07</p>
        <p className="text-muted-foreground">Versão 1.0 — Data de vigência: 01/01/2027.</p>
      </header>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">1. Aceitação e objeto</h2>
        <p>
          Estes Termos de Uso (&quot;Termos&quot;) disciplinam o acesso e o uso da plataforma de
          gestão de expedição e entregas (&quot;Plataforma&quot;) operada por{" "}
          <strong>Bill Higiene e Limpeza</strong>, CNPJ 56.997.074/0001-07, com sede em Canoinhas/SC
          (&quot;Operadora&quot;). O uso da Plataforma por empresas contratantes, motoristas,
          colaboradores, clientes, remetentes ou destinatários implica concordância com estes Termos
          e com a Política de Privacidade vigente.
        </p>
        <p>
          A Plataforma oferece recursos de cadastro de clientes, cargas, rotas, motoristas e
          veículos; registro de posições e trajetos; provas de entrega (fotos, assinatura,
          comprovantes); inspeções e documentos; comunicações; acompanhamento de entrega e painéis
          de gestão, conforme os módulos contratados ou habilitados.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">2. Perfis de acesso e responsabilidades</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Administradores/gestores:</strong> respondem pelo cadastro correto de usuários,
            permissões e configurações da sua organização.
          </li>
          <li>
            <strong>Motoristas/equipe de entrega:</strong> usam suas credenciais pessoais e
            intransferíveis; devem fornecer informações verdadeiras e cumprir as orientações de
            segurança e de tratamento de dados.
          </li>
          <li>
            <strong>Clientes/remetentes e destinatários:</strong> podem receber comprovantes,
            notificações e acesso público de acompanhamento da entrega, quando habilitado.
          </li>
        </ul>
        <p>
          É vedado compartilhar senha, tentar acessar dados de outra organização, interferir na
          segurança da Plataforma ou usar dados pessoais a que tiver acesso para finalidade diversa
          da entrega.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">3. Dados pessoais e privacidade</h2>
        <p>
          O tratamento de dados pessoais é regido pela{" "}
          <a className="underline underline-offset-2" href="/legal/privacy">
            Política de Privacidade
          </a>{" "}
          (/legal/privacy), parte integrante destes Termos, e pelo Anexo LGPD do contrato entre a
          Operadora e o fornecedor do software, quando aplicável. Destacam-se:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            o motorista poderá ser solicitado a compartilhar <strong>localização em rota</strong>{" "}
            para registro e prova da entrega; o aplicativo informa quando o recurso está ativo e
            permite a recusa, com as consequências operacionais descritas no aviso;
          </li>
          <li>
            a <strong>foto/prova de entrega é opcional</strong>, ainda que a ausência possa ser
            registrada como ocorrência para o cliente;
          </li>
          <li>
            o acompanhamento público exibe apenas dados mínimos da entrega; não divulga endereço
            completo ou dados além do necessário;
          </li>
          <li>
            o titular pode exercer seus direitos pelo canal do Encarregado:{" "}
            <a className="underline underline-offset-2" href="mailto:daniel.sspies@gmail.com">
              daniel.sspies@gmail.com
            </a>
            .
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">4. Uso aceitável e suspensão</h2>
        <p>
          A Operadora pode suspender ou encerrar acessos em caso de uso indevido, fraude, violação
          destes Termos ou da legislação, após análise e, quando possível, aviso prévio. O uso para
          finalidade ilícita, discriminação, assédio ou coleta não autorizada de dados é proibido.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">5. Conteúdo e propriedade intelectual</h2>
        <p>
          A Operadora e seus clientes mantêm a titularidade de seus dados e conteúdos. A Plataforma
          inclui componentes de código aberto, licenciados sob <strong>AGPL-3.0-or-later</strong> e
          outras licenças; atribuições, avisos e link do código-fonte estão na página{" "}
          <strong>&quot;Sobre e licenças&quot;</strong> da instalação. O uso não transfere
          titularidade de software, marca ou código.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">
          6. Disponibilidade, suporte e limitações
        </h2>
        <p>
          A Operadora busca manter a Plataforma disponível e segura, mas não garante funcionamento
          ininterrupto nem ausência de erros, especialmente em caso de manutenção, falhas de
          terceiros, conectividade ou uso de dispositivos fora dos requisitos. A disponibilidade, o
          suporte e eventuais níveis de serviço seguem o contrato aplicável entre as partes.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">7. Encerramento e devolução de dados</h2>
        <p>
          Ao término do uso ou do contrato, os dados são devolvidos/eliminados conforme o Anexo LGPD
          e a Política de Privacidade, ressalvadas as obrigações legais de guarda.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">8. Foro e legislação aplicável</h2>
        <p>
          Aplica-se a legislação brasileira, incluindo a LGPD (Lei nº 13.709/2018) e o Marco Civil
          da Internet (Lei nº 12.965/2014). Fica eleito o foro da comarca de Canoinhas/SC para
          dirimir controvérsias, salvo regra especial aplicável ao consumidor.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">9. Contato</h2>
        <p>
          Bill Higiene e Limpeza — CNPJ 56.997.074/0001-07 — Rua Caetano Costa, 425, Canoinhas/SC,
          CEP 89460-098 — billhigieneelimpeza@bol.com.br — (47) 3622-7025.
        </p>
        <p>
          Encarregado (DPO):{" "}
          <a className="underline underline-offset-2" href="mailto:daniel.sspies@gmail.com">
            daniel.sspies@gmail.com
          </a>
          .
        </p>
        <p>
          <strong>Domínio e URL dos Termos:</strong>{" "}
          <a
            className="underline underline-offset-2"
            href="https://crm.billhigiene.tech/legal/terms"
          >
            https://crm.billhigiene.tech/legal/terms
          </a>
          .
        </p>
        <p>
          <strong>Data de vigência/atualização:</strong> 01/01/2027.
        </p>
      </section>
    </>
  );
}
