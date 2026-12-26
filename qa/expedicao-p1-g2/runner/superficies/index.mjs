import { spec as api } from "./api_v1_int_v1.mjs";
import { spec as auth } from "./auth_iam.mjs";
import { spec as driver } from "./driver_customer.mjs";
import { spec as webhooks } from "./webhooks.mjs";
import { spec as arquivos } from "./arquivos_provas.mjs";
import { spec as relatorios } from "./relatorios_exports.mjs";
import { spec as jobs } from "./jobs_fila_scheduler.mjs";
import { spec as socket } from "./socket.mjs";
import { spec as notificacoes } from "./notificacoes.mjs";
import { spec as publico } from "./publico.mjs";
import { spec as gate } from "./gate_publicacao.mjs";
import { spec as admin } from "./admin_console.mjs";
import { spec as config } from "./config_egress_auditoria.mjs";
import { spec as licenca } from "./licenca_marca_agpl.mjs";

// Uma spec por superfície do catálogo v1.7 (14 superfícies, 144 registros).
export const SPECS = [api, auth, driver, webhooks, arquivos, relatorios, jobs, socket, notificacoes, publico, gate, admin, config, licenca];
