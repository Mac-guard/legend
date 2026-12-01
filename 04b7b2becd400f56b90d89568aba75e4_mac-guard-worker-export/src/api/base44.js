// Cliente Base44 — usa @base44/sdk com Personal Access Token (PAT).
// O SDK é o mesmo usado pelo app, garantindo 100% de compatibilidade de API.
// Em SHADOW MODE, isWriteMode() retorna false e todas as escritas são suprimidas.

import { createClient } from "@base44/sdk";
import { config, isWriteMode } from "../config/settings.js";
import { log } from "../logs.js";

let _client = null;

export function getBase44() {
  if (_client) return _client;
  if (!config.base44AppId || !config.base44Pat) {
    throw new Error("BASE44_APP_ID e BASE44_PAT são obrigatórios no .env");
  }
  _client = createClient({
    appId: config.base44AppId,
    token: config.base44Pat,
    serverUrl: "",
    appBaseUrl: config.base44ApiUrl,
  });
  log.info("Base44 client inicializado", { appId: config.base44AppId, mode: config.workerMode });
  return _client;
}

// Wrapper que suprime escritas em SHADOW MODE.
// Em SHADOW, retorna um objeto com os mesmos métodos mas que não faz nada (apenas loga).
function shadowGuard(entityName) {
  const noop = async () => ({ _shadow: true, entity: entityName });
  return {
    filter: (query, opts) => getBase44().entities[entityName].filter(query, opts),
    get: (id) => getBase44().entities[entityName].get(id),
    list: (opts) => getBase44().entities[entityName].list(opts),
    count: (query) => getBase44().entities[entityName].count(query),
    aggregate: (opts) => getBase44().entities[entityName].aggregate(opts),
    // Escritas — suprimidas em SHADOW
    create: async (data) => {
      if (!isWriteMode()) { log.shadow("CREATE suprimido", entityName, data); return { _shadow: true }; }
      return getBase44().entities[entityName].create(data);
    },
    bulkCreate: async (data) => {
      if (!isWriteMode()) { log.shadow("BULK_CREATE suprimido", entityName, `${Array.isArray(data) ? data.length : 1} registros`); return { _shadow: true }; }
      return getBase44().entities[entityName].bulkCreate(data);
    },
    update: async (id, data) => {
      if (!isWriteMode()) { log.shadow("UPDATE suprimido", entityName, id); return { _shadow: true }; }
      return getBase44().entities[entityName].update(id, data);
    },
    bulkUpdate: async (data) => {
      if (!isWriteMode()) { log.shadow("BULK_UPDATE suprimido", entityName, `${Array.isArray(data) ? data.length : 1} registros`); return { _shadow: true }; }
      return getBase44().entities[entityName].bulkUpdate(data);
    },
    updateMany: async (query, update) => {
      if (!isWriteMode()) { log.shadow("UPDATE_MANY suprimido", entityName); return { _shadow: true }; }
      return getBase44().entities[entityName].updateMany(query, update);
    },
    deleteMany: async (query) => {
      if (!isWriteMode()) { log.shadow("DELETE_MANY suprimido", entityName); return { _shadow: true }; }
      return getBase44().entities[entityName].deleteMany(query);
    },
    delete: async (id) => {
      if (!isWriteMode()) { log.shadow("DELETE suprimido", entityName, id); return { _shadow: true }; }
      return getBase44().entities[entityName].delete(id);
    },
  };
}

// Entities proxy — mesmo interface do app (base44.entities.SignalLog.filter(...) etc.)
export const base44 = {
  get entities() {
    return new Proxy({}, {
      get(_, entityName) {
        return shadowGuard(entityName);
      },
    });
  },
  // Acesso direto ao client bruto (para operações especiais)
  get raw() { return getBase44(); },
};

// Helper para leituras (sempre permitidas, mesmo em SHADOW)
export async function readEntities(entityName, query, opts) {
  return getBase44().entities[entityName].filter(query, opts);
}

export async function getEntity(entityName, id) {
  return getBase44().entities[entityName].get(id);
}

export async function countEntities(entityName, query) {
  return getBase44().entities[entityName].count(query);
}