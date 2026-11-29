import { camposDeEquipeFaltando } from "@/lib/expedicao/equipe";

/**
 * O QUE O BOTÃO DE PUBLICAR PODE FAZER — e o que ele NÃO pode.
 *
 * Publicar a rota é o gesto irreversível da tela: a carga sai de `montando`,
 * vira `em_rota` e os clientes são avisados (a rota também passa a existir no
 * aparelho do entregador). Hoje esse gesto mora numa tela vizinha, como botão
 * de STATUS ("Iniciar rota"), e a tela da rota — onde o operador está quando
 * termina de ordenar — só tem "Salvar ordem".
 *
 * A decisão de O QUE mostrar não é de componente: é uma tabela pequena, e é
 * ela que este módulo publica, testável sem browser. Quatro respostas:
 *
 *   - `publicar`   — há proposta a salvar e/ou a carga está montando;
 *   - `publicada`  — já está na rua: não se publica duas vezes;
 *   - `encerrada`  — concluída: o gesto não existe mais;
 *   - `vazia`      — sem parada, publicar não teria o que enviar.
 *
 * A ordem dos testes importa: `concluida` vence `em_rota` (uma carga concluída
 * já esteve em rota), e "sem parada" vence "publicar" — um botão que promete
 * publicar uma rota vazia é promessa que o servidor recusa (422 "Carga sem
 * pedidos").
 */

export type EstadoDaPublicacao =
  | { tipo: "publicar"; precisaSalvar: boolean }
  | { tipo: "publicada" }
  | { tipo: "encerrada" }
  | { tipo: "vazia" };

export function estadoDaPublicacao(entrada: {
  statusDaCarga: string;
  /** A ordem na tela difere da salva (proposta pendente). */
  ordemMudou: boolean;
  paradas: number;
}): EstadoDaPublicacao {
  if (entrada.statusDaCarga === "concluida") return { tipo: "encerrada" };
  if (entrada.paradas === 0) return { tipo: "vazia" };
  // A PUBLICAÇÃO É O STATUS, NÃO `rota_em`.
  //
  // `rota_em` é gravado quando a ORDEM é salva (`rota/ordem/route.ts`), não
  // quando a rota sai para a rua. Deduzir publicação dele — ou da ordem salva —
  // fazia a carga em montagem dizer "Publicada" e oferecer "Publicar rota" ao
  // mesmo tempo. O ato de publicar é o que leva a carga a `em_rota` e carimba
  // `started_at`.
  if (entrada.statusDaCarga === "em_rota") return { tipo: "publicada" };
  // `montando` (e qualquer estado anterior à rua que o produto venha a ter):
  // publicar é o caminho. Se a ordem na tela ainda não foi salva, publicar
  // primeiro salva — senão o entregador receberia a ordem anterior.
  return { tipo: "publicar", precisaSalvar: entrada.ordemMudou };
}

/** O selo da rota — a mesma fonte canônica do botão, sem deduzir de rascunho. */
export type SeloDaRota = {
  chave: "concluida" | "publicada" | "proposta";
  variante: "success" | "warning";
};

export function seloDaRota(entrada: { statusDaCarga: string }): SeloDaRota {
  if (entrada.statusDaCarga === "concluida") return { chave: "concluida", variante: "success" };
  if (entrada.statusDaCarga === "em_rota") return { chave: "publicada", variante: "success" };
  return { chave: "proposta", variante: "warning" };
}

/**
 * A EQUIPE QUE O ATO DE PUBLICAR EXIGE — e o motivo por campo.
 *
 * O servidor já recusa (422, `details.campos`) sem motorista e placa; a tela
 * precisa dizer o mesmo ANTES do clique, por campo, para o operador não
 * descobrir a pendência num toast depois de confirmar o aviso ao cliente.
 * Texto legado não vazio vale: a regra é presença, não formato nem UUID.
 */

export type PendenciaDaEquipe = "motorista" | "placa";

export const ROTULO_DA_PENDENCIA: Record<PendenciaDaEquipe, string> = {
  motorista: "Falta motorista",
  placa: "Falta placa",
};

export function pendenciasDaEquipe(entrada: {
  motorista?: string | null;
  placa?: string | null;
}): PendenciaDaEquipe[] {
  // FONTE ÚNICA: a MESMA função que o servidor usa no publicar/iniciar. Se a
  // regra endurecer lá, o botão endurece aqui no mesmo commit — sem janela em
  // que a tela habilita, o WhatsApp avisa o cliente e o 422 chega depois.
  return camposDeEquipeFaltando({
    motorista_nome: entrada.motorista,
    placa: entrada.placa,
  }).map((campo) => (campo === "placa" ? "placa" : "motorista"));
}
