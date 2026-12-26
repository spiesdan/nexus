/**
 * Arquivos/provas da Expedição via BFF (P1, C-04): upload validado em bucket
 * PRIVADO `expedicao-provas` + metadados por organização; download só por
 * proxy BFF com posse da org (ID de outra org → null/404 uniforme).
 */
import { randomUUID } from "node:crypto";

import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import {
  interpretarRetencao,
  RETENCAO_EXPEDICAO_BFF_ARQUIVOS_DIAS_PADRAO,
  RETENCAO_EXPEDICAO_BFF_ARQUIVOS_DIAS_PISO,
} from "@/lib/retencao/politica";
import { createAdminClient } from "@/lib/supabase/admin";

import { validarArquivo, type ResultadoValidacaoArquivo } from "./arquivo-seguro";
import type { SessaoSsoValidada } from "./sessao";

export const BUCKET_PROVAS = "expedicao-provas";

/** Prazo L5 configurável: todo arquivo nasce com `expira_em` (nunca sem prazo). */
export function prazoRetencaoArquivosBff(): number {
  return interpretarRetencao(env.EXPEDICAO_BFF_ARQUIVOS_RETENTION_DAYS, {
    chave: "EXPEDICAO_BFF_ARQUIVOS_RETENTION_DAYS",
    padrao: RETENCAO_EXPEDICAO_BFF_ARQUIVOS_DIAS_PADRAO,
    piso: RETENCAO_EXPEDICAO_BFF_ARQUIVOS_DIAS_PISO,
  }).dias;
}

export interface ArquivoEnviado {
  id: string;
  mime: string;
  tamanho_bytes: number;
  sha256: string;
  nome_sanitizado: string;
}

export type ResultadoEnvioArquivo =
  | { ok: true; arquivo: ArquivoEnviado }
  | { ok: false; status: 413 | 415 | 422; motivo: string };

export interface ArquivoBaixado {
  bytes: Buffer;
  mime: string;
  nome_sanitizado: string;
  tamanho_bytes: number;
  sha256: string;
}

interface ArquivoRow {
  id: string;
  bucket: string;
  storage_path: string;
  nome_sanitizado: string;
  mime: string;
  tamanho_bytes: number;
  sha256: string;
  status: string;
}

export async function enviarArquivoBff(input: {
  sessao: SessaoSsoValidada;
  bytes: Buffer;
  mimeDeclarado: string;
  nome: string;
  requestId: string;
}): Promise<ResultadoEnvioArquivo> {
  const { sessao, requestId } = input;
  const validado: ResultadoValidacaoArquivo = validarArquivo({
    bytes: input.bytes,
    mimeDeclarado: input.mimeDeclarado,
    nome: input.nome,
  });
  if (!validado.ok) return { ok: false, status: validado.status, motivo: validado.motivo };

  const admin = createAdminClient();
  const storagePath = `${sessao.organizationId}/${randomUUID()}${validado.extensao}`;
  const expiraEm = new Date(Date.now() + prazoRetencaoArquivosBff() * 86_400_000).toISOString();
  const { error: erroUpload } = await admin.storage
    .from(BUCKET_PROVAS)
    .upload(storagePath, validado.bytesLimpos, {
      contentType: validado.mime,
      upsert: false,
    });
  if (erroUpload) throw new Error("falha_upload_privado");

  const { data: inserido, error: erroInsert } = await admin
    .from("expedicao_bff_arquivos")
    .insert({
      organization_id: sessao.organizationId,
      session_id: sessao.id,
      enviado_por: sessao.userId,
      bucket: BUCKET_PROVAS,
      storage_path: storagePath,
      nome_sanitizado: validado.nomeSanitizado,
      mime: validado.mime,
      tamanho_bytes: validado.tamanhoBytes,
      sha256: validado.sha256,
      status: "ativo",
      expira_em: expiraEm,
    })
    .select("id")
    .maybeSingle();
  if (erroInsert || !inserido) {
    try {
      await admin.storage.from(BUCKET_PROVAS).remove([storagePath]);
    } catch {
      // best-effort: o objeto fica órfão no bucket privado, sem metadado.
    }
    throw new Error("falha_metadado_arquivo");
  }
  const id = (inserido as { id: string }).id;
  await audit({
    action: "expedicao.bff_arquivo_enviado",
    actorUserId: sessao.userId,
    organizationId: sessao.organizationId,
    resourceType: "expedicao_bff_arquivos",
    resourceId: id,
    requestId,
    metadata: { mime: validado.mime, tamanho_bytes: validado.tamanhoBytes, sha256: validado.sha256 },
  });
  return {
    ok: true,
    arquivo: {
      id,
      mime: validado.mime,
      tamanho_bytes: validado.tamanhoBytes,
      sha256: validado.sha256,
      nome_sanitizado: validado.nomeSanitizado,
    },
  };
}

export async function baixarArquivoBff(input: {
  sessao: SessaoSsoValidada;
  arquivoId: string;
  requestId: string;
}): Promise<ArquivoBaixado | null> {
  const { sessao, arquivoId, requestId } = input;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("expedicao_bff_arquivos")
    .select("id, bucket, storage_path, nome_sanitizado, mime, tamanho_bytes, sha256, status")
    .eq("organization_id", sessao.organizationId)
    .eq("id", arquivoId)
    .maybeSingle();
  if (error) throw new Error("falha_lookup_arquivo");
  const row = data as ArquivoRow | null;
  if (!row || row.status !== "ativo" || row.bucket !== BUCKET_PROVAS) return null;

  const { data: blob, error: erroDownload } = await admin.storage
    .from(BUCKET_PROVAS)
    .download(row.storage_path);
  if (erroDownload || !blob) return null;
  const bytes = Buffer.from(await blob.arrayBuffer());
  await audit({
    action: "expedicao.bff_arquivo_baixado",
    actorUserId: sessao.userId,
    organizationId: sessao.organizationId,
    resourceType: "expedicao_bff_arquivos",
    resourceId: row.id,
    requestId,
    metadata: { mime: row.mime, tamanho_bytes: row.tamanho_bytes },
  });
  return {
    bytes,
    mime: row.mime,
    nome_sanitizado: row.nome_sanitizado,
    tamanho_bytes: row.tamanho_bytes,
    sha256: row.sha256,
  };
}
