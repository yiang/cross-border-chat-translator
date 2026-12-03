'use strict';
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto');
const PLATFORMS = Object.freeze({
  whatsapp: { label: 'WhatsApp', url: 'https://web.whatsapp.com/', hosts: ['web.whatsapp.com'], badge: 'WA' },
  tiktok: { label: 'TikTok', url: 'https://www.tiktok.com/login', hosts: ['tiktok.com'], badge: '♪' },
  facebook: { label: 'Facebook', url: 'https://www.facebook.com/', hosts: ['facebook.com', 'messenger.com'], badge: 'f' }
});
const FIRST_ACCOUNT = Object.freeze({ id: 'wa-main', platform: 'whatsapp', name: 'WhatsApp 1', status: 'open' });
const ACCOUNT_STATUSES = new Set(['open', 'closed', 'removed']);
function partitionFor(account) { return account.id === 'wa-main' ? 'persist:whatsapp-chat' : `persist:social-${account.id}`; }
function validName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 32 || /[\x00-\x1f\x7f]/.test(name)) throw new Error('账号名称需要 1 至 32 个字符。');
  return name;
}
function validateState(value) {
  if (!value || !Array.isArray(value.accounts) || !value.accounts.length || value.accounts.length > 30) throw new Error('账号列表格式不正确。原数据已保留。');
  const ids = new Set();
  const accounts = value.accounts.map(account => {
    if (!account || !Object.hasOwn(PLATFORMS, account.platform) || !/^(wa-main|account-[a-f0-9-]{36})$/.test(account.id) || ids.has(account.id) || (account.id === 'wa-main' && account.platform !== 'whatsapp')) throw new Error('账号列表包含无效或重复项目。原数据已保留。');
    const status = account.status === undefined ? 'open' : account.status;
    if (!ACCOUNT_STATUSES.has(status)) throw new Error('账号状态无效。原数据已保留。');
    ids.add(account.id);
    return { id: account.id, platform: account.platform, name: validName(account.name), status };
  });
  const opened = accounts.filter(account => account.status === 'open');
  const activeId = opened.some(account => account.id === value.activeId) ? value.activeId : (opened[0]?.id ?? null);
  return { accounts, activeId };
}
function platformURLAllowed(platform, value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && Boolean(PLATFORMS[platform]?.hosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`)));
  } catch { return false; }
}
function loginPopupAllowed(platform, value) {
  if (platformURLAllowed(platform, value)) return true;
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && ['accounts.google.com', 'appleid.apple.com', 'www.facebook.com'].includes(u.hostname); } catch { return false; }
}
function createAccountStore(file) {
  let state = fs.existsSync(file) ? validateState(JSON.parse(fs.readFileSync(file, 'utf8'))) : { accounts: [{ ...FIRST_ACCOUNT }], activeId: FIRST_ACCOUNT.id };
  function snapshot() { return structuredClone(state); }
  function write(next) {
    const validated = validateState(next); fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(validated, null, 2), { mode: 0o600 }); fs.renameSync(`${file}.tmp`, file); state = validated;
    return snapshot();
  }
  function add(platform, requestedName) {
    if (!Object.hasOwn(PLATFORMS, platform)) throw new Error('请选择 WhatsApp、TikTok 或 Facebook。');
    if (state.accounts.length >= 30) throw new Error('最多可保留 30 个账号入口。');
    const count = state.accounts.filter(account => account.platform === platform).length + 1;
    const record = { id: `account-${crypto.randomUUID()}`, platform, name: validName(requestedName || `${PLATFORMS[platform].label} ${count}`), status: 'open' };
    write({ accounts: [...state.accounts, record], activeId: state.activeId });
    return { ...record };
  }
  function accountIndex(id) {
    const index = state.accounts.findIndex(account => account.id === id);
    if (index < 0) throw new Error('账号不存在。');
    return index;
  }
  function activate(id) {
    if (state.accounts[accountIndex(id)].status !== 'open') throw new Error('请先在账号管理中打开该账号。');
    return state.activeId === id ? snapshot() : write({ ...state, activeId: id });
  }
  function rename(id, name) {
    const index = accountIndex(id);
    const accounts = [...state.accounts];
    accounts[index] = { ...accounts[index], name: validName(name) };
    return write({ ...state, accounts });
  }
  function changeStatus(id, status) {
    const index = accountIndex(id);
    const account = state.accounts[index];
    if (status === 'closed' && account.status !== 'open') return snapshot();
    const accounts = [...state.accounts];
    accounts[index] = { ...account, status };
    let activeId = state.activeId;
    if (status === 'open') activeId = id;
    else if (activeId === id) {
      const remaining = [...accounts.slice(index + 1), ...accounts.slice(0, index).reverse()];
      activeId = remaining.find(candidate => candidate.status === 'open')?.id ?? null;
    }
    return write({ accounts, activeId });
  }
  return {
    snapshot, add, activate, rename,
    close: id => changeStatus(id, 'closed'),
    remove: id => changeStatus(id, 'removed'),
    reopen: id => changeStatus(id, 'open')
  };
}
module.exports = { PLATFORMS, FIRST_ACCOUNT, partitionFor, validName, validateState, platformURLAllowed, loginPopupAllowed, createAccountStore };
