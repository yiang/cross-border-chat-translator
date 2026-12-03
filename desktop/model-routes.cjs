'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { validateSettings } = require('./model-client.cjs');

function createModelRoutes(file, safeStorage) {
  let routes = [];
  if (fs.existsSync(file)) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('无法读取加密模型线路。');
    const stored = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
    if (!Array.isArray(stored) || stored.length > 12) throw new Error('模型线路文件格式不正确。');
    routes = stored.map(route => checked(route, route.id));
    if (new Set(routes.map(route => route.id)).size !== routes.length) throw new Error('模型线路标识重复。');
  }

  function checked(value, id) {
    const name = typeof value?.name === 'string' ? value.name.trim() : '';
    if (!name || name.length > 48) throw new Error('线路名称应为 1 到 48 个字符。');
    if (!/^route-[a-f0-9-]{36}$/.test(id)) throw new Error('模型线路标识无效。');
    const validated = validateSettings({ ...value, receiveLang:'zh-CN', sendLang:'en' });
    return { id, name, endpoint:validated.endpoint, model:validated.model, apiKey:validated.apiKey };
  }

  function store(next) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密不可用，模型线路未保存。');
    fs.mkdirSync(path.dirname(file), { recursive:true });
    fs.writeFileSync(file + '.tmp', safeStorage.encryptString(JSON.stringify(next)), { mode:0o600 });
    fs.renameSync(file + '.tmp', file);
    routes = next;
  }

  return {
    get(id) { return routes.find(route => route.id === id); },
    list() { return routes.map(({ id, name, model, endpoint }) => ({ id, name, model, endpoint })); },
    save(value) {
      const current = routes.find(route => route.id === value.id);
      if (value.id && !current) throw new Error('模型线路不存在。');
      if (!current && routes.length >= 12) throw new Error('最多保存 12 条额外模型线路。');
      const endpoint = globalThis.WATCore.parseEndpoint(value.endpoint).endpoint;
      const apiKey = value.apiKey || (current?.endpoint === endpoint ? current.apiKey : '');
      const next = checked({ ...value, endpoint, apiKey }, current?.id || 'route-' + randomUUID());
      store(current ? routes.map(route => route.id === next.id ? next : route) : [...routes, next]);
    },
    remove(id) {
      if (!routes.some(route => route.id === id)) throw new Error('模型线路不存在。');
      store(routes.filter(route => route.id !== id));
    }
  };
}
module.exports = { createModelRoutes };
