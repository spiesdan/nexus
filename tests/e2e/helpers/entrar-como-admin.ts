/**
 * Login de admin — fachada do helper canônico (`login-admin`).
 *
 * A versão anterior mantinha um TOTP próprio, com espera fixa e sem tratar o
 * teto por usuário. Na suíte full a conta `admin` é compartilhada por várias
 * specs: ao bater `AUTH_LIMITS.mfa` (10 verificações em 300s) o campo fica
 * `disabled` com o alerta "Muitas tentativas", e o laço local terminava em
 * `waitForURL` de 90s — sintoma lido como falha de tela, não como teto.
 *
 * `loginComoAdmin` já aceita os dois mundos da política de MFA (desafio
 * obrigatório ou app direto), trata `mfa_locked` esperando a janela indicada,
 * estende o timeout do caso, cuida do relógio servidor↔host, do código único
 * de 30s e do fator rotacionado por outro seed. Aqui fica só o nome usado
 * pelas specs desta família.
 */
import { type Page } from "@playwright/test";

import { loginComoAdmin, lerCreds, type CredsE2E } from "./login-admin";

export async function entrarComoAdmin(page: Page, creds: CredsE2E = lerCreds()): Promise<CredsE2E> {
  return loginComoAdmin(page, creds);
}
