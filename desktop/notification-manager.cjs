'use strict';
const fs = require('node:fs'); const path = require('node:path');
const PLATFORMS = ['whatsapp','tiktok','facebook'];
const DEFAULT_NOTIFICATIONS = Object.freeze({ enabled: true, volume: 0.65, platforms: Object.freeze({ whatsapp: true, tiktok: true, facebook: true }) });
function validateNotifications(value) {
  if (!value || typeof value.enabled !== 'boolean' || !Number.isFinite(value.volume) || value.volume < 0 || value.volume > 1 || !value.platforms || PLATFORMS.some(p => typeof value.platforms[p] !== 'boolean')) throw new Error('提示音设置无效，请重新选择。');
  return { enabled: value.enabled, volume: value.volume, platforms: Object.fromEntries(PLATFORMS.map(p => [p,value.platforms[p]])) };
}
function createNotificationPreferences(file) {
  let state = fs.existsSync(file) ? validateNotifications(JSON.parse(fs.readFileSync(file,'utf8'))) : structuredClone(DEFAULT_NOTIFICATIONS);
  return { snapshot: () => structuredClone(state), save(value) {
    const next = validateNotifications(value); fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(`${file}.tmp`,JSON.stringify(next,null,2),{mode:0o600}); fs.renameSync(`${file}.tmp`,file); state = next; return structuredClone(state);
  } };
}
function createAlertGate({ now = Date.now, cooldownMs = 2200 } = {}) {
  const last = new Map();
  return { accept(accountId, signal, settings, platform) {
    if (!settings.enabled || !settings.platforms[platform] || !signal || !['incoming','unread'].includes(signal.kind)) return false;
    const time = now(); const previous = last.get(accountId);
    if (previous !== undefined && time - previous < cooldownMs) return false;
    last.set(accountId,time); return true;
  } };
}
module.exports = { DEFAULT_NOTIFICATIONS, validateNotifications, createNotificationPreferences, createAlertGate };
