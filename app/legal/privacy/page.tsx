import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { resolverOperador } from "@/lib/legal/operador";
import { createClient } from "@/lib/supabase/server";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Política de Privacidade" };

export default async function PrivacyPage() {
  const op = await resolverOperador();

  // O operador publicou a política dele: é a dele que vale. Sem isto, o campo
  // `privacy_policy_url` da tela de Organização continuaria sendo um controle
  // que o produto oferece e o código ignora. A URL já vem checada — valor cru
  // do banco nunca chega a um redirect.
  if (op.politicaPropria) redirect(op.politicaPropria);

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
        <h1 className="text-2xl font-medium tracking-tight text-text">
          {t("Política de Privacidade")}
        </h1>
        <p className="text-muted-foreground">Bill Higiene e Limpeza — CNPJ 56.997.074/0001-07</p>
        <p className="text-muted-foreground">Versão 1.0 — Data de vigência: 01/01/2027.</p>
      </header>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">
          1. Quem somos e o que esta Política cobre
        </h2>
        <p>
          Bill Higiene e Limpeza, inscrita no CNPJ 56.997.074/0001-07, com sede na Rua Caetano
          Costa, 425, Canoinhas/SC, CEP 89460-098, é a <strong>controladora</strong> dos dados
          pessoais tratados nesta plataforma de gestão de expedição e entregas (a
          &quot;Plataforma&quot;), usada para planejar e acompanhar entregas, organizar rotas,
          registrar provas de entrega, documentos, inspeções e comunicações com motoristas, clientes
          e destinatários.
        </p>
        <p>
          Esta Política explica quais dados pessoais tratamos, para quê, com base em qual fundamento
          legal (art. 7º e art. 11 da Lei nº 13.709/2018 — LGPD), com quem compartilhamos, por
          quanto tempo guardamos, como protegemos e como você exerce seus direitos.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">2. Dados pessoais que tratamos</h2>

        <h3 className="font-medium text-text">2.1 Motoristas e profissionais de entrega</h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Identificação e contato: nome, CPF, CNH (categoria, validade e imagem quando enviada),
            telefone, e-mail, foto de perfil quando houver.
          </li>
          <li>
            Vínculo: empresa/transportadora, veículo, turnos e escalas, ganhos/valores de frete e
            caixa/COD quando aplicável.
          </li>
          <li>
            Localização e rotas: <strong>posição GPS e trajeto durante a rota</strong> (inclusive em
            segundo plano quando o recurso estiver ativo e autorizado no aparelho), horários de
            início/fim, paradas, comprovantes de entrega.
          </li>
          <li>
            Documentos e inspeções: fotos de documentos e de veículos/cargas, checklists,
            ocorrências e comunicações.
          </li>
        </ul>

        <h3 className="font-medium text-text">2.2 Destinatários e representantes de clientes</h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Nome, endereço de entrega, telefone/e-mail quando informados, assinatura, foto e
            comprovante de entrega (POD), observações e comunicações.
          </li>
          <li>
            Em <strong>acompanhamento público</strong> (link de rastreio): informações estritamente
            necessárias para acompanhar a entrega (por exemplo, status e previsão), sem exibir
            outros dados do destinatário além do necessário.
          </li>
        </ul>

        <h3 className="font-medium text-text">2.3 Usuários internos e administradores</h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Nome, e-mail, papel/permissões, registros de acesso, logs de auditoria e ações na
            Plataforma.
          </li>
        </ul>

        <h3 className="font-medium text-text">2.4 Dados de uso e registros</h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Endereço IP, data/hora, identificadores de sessão e token, registros de auditoria, logs
            de segurança e de erro (sem conteúdo de senha).
          </li>
          <li>
            <strong>Não tratamos dados pessoais sensíveis</strong> (art. 5º, II, da LGPD) de forma
            intencional. Se algum documento enviado contiver dado sensível, ele será tratado apenas
            para a finalidade operacional da entrega e com a base legal aplicável (art. 11), com
            acesso restrito.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">3. Finalidades e bases legais</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] border-collapse text-left align-top">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-3 font-medium">Finalidade</th>
                <th className="py-2 pr-3 font-medium">Dados principais</th>
                <th className="py-2 font-medium">Base legal (LGPD)</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b">
                <td className="py-2 pr-3 align-top">
                  Planejar, executar e comprovar entregas e rotas
                </td>
                <td className="py-2 pr-3 align-top">
                  motoristas, destinatários, POD, posição/GPS em rota, documentos
                </td>
                <td className="py-2 align-top">
                  Execução de contrato ou procedimentos preliminares (art. 7º, V)
                </td>
              </tr>
              <tr className="border-b">
                <td className="py-2 pr-3 align-top">
                  Segurança, prevenção a fraude e registro de ocorrências
                </td>
                <td className="py-2 pr-3 align-top">posição, fotos, logs, auditoria</td>
                <td className="py-2 align-top">
                  Legítimo interesse (art. 7º, IX) com avaliação registrada (LIA/RIPD) e/ou
                  exercício regular de direitos (art. 7º, VI)
                </td>
              </tr>
              <tr className="border-b">
                <td className="py-2 pr-3 align-top">
                  Acompanhamento público da entrega pelo destinatário/remetente
                </td>
                <td className="py-2 pr-3 align-top">status, previsão, dados mínimos da entrega</td>
                <td className="py-2 align-top">
                  Execução de contrato (art. 7º, V) e/ou legítimo interesse (art. 7º, IX)
                </td>
              </tr>
              <tr className="border-b">
                <td className="py-2 pr-3 align-top">Comunicações e notificações operacionais</td>
                <td className="py-2 pr-3 align-top">nome, contato, mensagens</td>
                <td className="py-2 align-top">Execução de contrato (art. 7º, V)</td>
              </tr>
              <tr className="border-b">
                <td className="py-2 pr-3 align-top">
                  Obrigações legais e regulatórias (fiscais, contábeis, trabalhistas e de guarda de
                  registros)
                </td>
                <td className="py-2 pr-3 align-top">documentos, valores, logs</td>
                <td className="py-2 align-top">
                  Cumprimento de obrigação legal ou regulatória (art. 7º, II)
                </td>
              </tr>
              <tr className="border-b">
                <td className="py-2 pr-3 align-top">
                  Exercício regular de direitos em processos e auditorias
                </td>
                <td className="py-2 pr-3 align-top">provas, logs, comunicações</td>
                <td className="py-2 align-top">Exercício regular de direitos (art. 7º, VI)</td>
              </tr>
              <tr>
                <td className="py-2 pr-3 align-top">
                  Gestão de pessoas, turnos e pagamentos de motoristas/equipe
                </td>
                <td className="py-2 pr-3 align-top">cadastro, turnos, ganhos, caixa/COD</td>
                <td className="py-2 align-top">
                  Execução de contrato (art. 7º, V) e obrigação legal (art. 7º, II) quando aplicável
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Os fundamentos de <strong>legítimo interesse</strong> estão avaliados em documento próprio
          (LIA/RIPD — L4) e asseguram o equilíbrio entre o interesse legítimo do controlador e os
          direitos e liberdades do titular, com salvaguardas como minimização, prazos curtos de
          retenção e acesso restrito.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">4. Compartilhamento de dados</h2>
        <p>Compartilhamos dados apenas quando necessário e com salvaguardas contratuais:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Operadores e subprocessadores</strong> que prestam serviços à operação
            (hospedagem, comunicação, mapas/geocoding, envio de mensagens, suporte técnico do
            software), conforme lista atualizada em L8-subprocessadores-DPA-transferencia.md e
            disponível mediante solicitação ao Encarregado.
          </li>
          <li>
            <strong>Clientes e remetentes</strong> envolvidos na entrega, na medida necessária para
            acompanhamento e comprovação.
          </li>
          <li>
            <strong>Autoridades públicas</strong> quando houver obrigação legal ou ordem judicial.
          </li>
          <li>
            <strong>Terceiros</strong> em caso de reorganização societária, com comunicação quando
            cabível.
          </li>
        </ul>
        <p>
          <strong>Transferência internacional:</strong> alguns fornecedores podem armazenar ou
          acessar dados fora do Brasil. Nesses casos, adotamos as hipóteses e salvaguardas do art.
          33 da LGPD e da Resolução CD/ANPD nº 19/2024 (por exemplo, cláusulas contratuais
          específicas e avaliação de impacto quando exigida), e limitamos os dados ao mínimo
          necessário.
        </p>
        <p>
          <strong>Não vendemos dados pessoais</strong> e{" "}
          <strong>
            não usamos dados dessa operação para treinar modelos de inteligência artificial
          </strong>{" "}
          ou para publicidade de terceiros.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">5. Retenção e eliminação</h2>
        <p>
          Guardamos os dados somente pelo prazo necessário às finalidades e às obrigações legais,
          conforme a tabela de retenção do controlador (L5-politica-retencao-e-expurgo.md). Em
          resumo:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            posições/GPS, trajetos, telemetria e chat/mensagens:{" "}
            <strong>90 dias após a conclusão da entrega/rota</strong>;
          </li>
          <li>
            credenciais de acesso: <strong>30 dias</strong>; sessões e tokens:{" "}
            <strong>7 dias</strong> após a expiração ou revogação;
          </li>
          <li>
            endereço IP: <strong>90 dias</strong>;
          </li>
          <li>
            fila/idempotência de mensagens: <strong>7 dias</strong>;
          </li>
          <li>
            fotos, provas/POD, documentos e inspeções:{" "}
            <strong>30 dias após a conclusão da entrega/rota</strong>, prorrogáveis apenas se houver
            obrigação legal ou exercício de direitos;
          </li>
          <li>
            registros de auditoria e segurança: <strong>5 anos</strong>;
          </li>
          <li>
            logs de aplicação: <strong>30 dias</strong>;
          </li>
          <li>
            backups: <strong>rotação de 30 dias</strong>;
          </li>
          <li>
            registros fiscais: <strong>5 anos</strong>;
          </li>
          <li>
            cópias temporárias de migração: <strong>30 dias após a virada</strong>.
          </li>
        </ul>
        <p>
          Após o prazo, os dados são eliminados ou anonimizados, ressalvadas as hipóteses de guarda
          obrigatória (art. 16 da LGPD).
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">6. Segurança e incidentes</h2>
        <p>
          Adotamos medidas técnicas e administrativas para proteger os dados, inclusive controle de
          acesso por perfil, armazenamento privado de arquivos, transmissão segura, registro de
          auditoria, backups e segregação de ambientes. Se ocorrer incidente de segurança que possa
          acarretar risco ou dano relevante aos titulares, o controlador comunicará a Autoridade
          Nacional de Proteção de Dados (ANPD) e os titulares afetados, nos termos do art. 48 da
          LGPD e da Resolução CD/ANPD nº 15/2024 — em até <strong>3 dias úteis</strong> a contar do
          conhecimento, com avaliação interna registrada em até <strong>24 horas</strong>.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">7. Seus direitos como titular</h2>
        <p>Você pode solicitar, a qualquer tempo:</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>confirmação da existência de tratamento;</li>
          <li>acesso aos dados;</li>
          <li>correção de dados incompletos, inexatos ou desatualizados;</li>
          <li>
            anonimização, bloqueio ou eliminação de dados desnecessários, excessivos ou tratados em
            desconformidade;
          </li>
          <li>portabilidade quando aplicável;</li>
          <li>eliminação de dados tratados com base no consentimento;</li>
          <li>
            informação sobre compartilhamentos e sobre a possibilidade de não fornecer
            consentimento;
          </li>
          <li>revogação do consentimento, quando a base for consentimento;</li>
          <li>
            oposição a tratamentos fundados em legítimo interesse, quando houver descumprimento da
            LGPD;
          </li>
          <li>petição à ANPD.</li>
        </ol>
        <p>
          <strong>Canal do Encarregado (DPO):</strong>{" "}
          <a className="underline underline-offset-2" href="mailto:daniel.sspies@gmail.com">
            daniel.sspies@gmail.com
          </a>
          .
        </p>
        <p>
          Responderemos nos prazos da LGPD (art. 19 — em regra, até 15 dias para
          acesso/correção/eliminação, com possibilidade de prorrogação mediante justificativa) e
          poderemos pedir informações mínimas para confirmar sua identidade, evitando fraude e
          acesso indevido.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">8. Menores de idade</h2>
        <p>
          A Plataforma é destinada a uso profissional e operacional; não é dirigida a menores de 18
          anos. Se houver dados de menores (por exemplo, destinatário criança em uma entrega), eles
          serão tratados apenas para a finalidade da entrega, com a base legal aplicável (art. 14 da
          LGPD).
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">9. Alterações desta Política</h2>
        <p>
          Podemos atualizar esta Política para refletir mudanças na operação ou na legislação.
          Publicaremos a versão vigente nesta página com data e número de versão; quando a mudança
          for relevante, daremos destaque no acesso à Plataforma.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-medium text-text">10. Contato</h2>
        <p>
          Controlador: Bill Higiene e Limpeza — CNPJ 56.997.074/0001-07 — Rua Caetano Costa, 425,
          Canoinhas/SC, CEP 89460-098 — billhigieneelimpeza@bol.com.br — (47) 3622-7025.
        </p>
        <p>
          Encarregado (DPO):{" "}
          <a className="underline underline-offset-2" href="mailto:daniel.sspies@gmail.com">
            daniel.sspies@gmail.com
          </a>
          .
        </p>
        <p>
          <strong>Domínio da instalação e URL desta página:</strong>{" "}
          <a
            className="underline underline-offset-2"
            href="https://crm.billhigiene.tech/legal/privacy"
          >
            https://crm.billhigiene.tech/legal/privacy
          </a>
          .
        </p>
        <p>
          <strong>Data de vigência/atualização:</strong> 01/01/2027.
        </p>
      </section>

      <p className="text-muted-foreground">
        <em>
          Software e licenças: a Plataforma utiliza componentes de código aberto; consulte a página
          &quot;Sobre e licenças&quot; da instalação para atribuições e link do código-fonte.
        </em>
      </p>
    </>
  );
}
