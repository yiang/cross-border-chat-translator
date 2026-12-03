'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, protocol, net, session, safeStorage, clipboard, Menu } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('../shared/core.js');
const C = globalThis.WATCore;
const qa = process.argv.includes('--qa');
app.setName('CrossBorderTranslator');
if (qa && process.env.CHAT_TRANSLATOR_QA_DIR) app.setPath('userData', process.env.CHAT_TRANSLATOR_QA_DIR);
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => { if (win && !qa) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
protocol.registerSchemesAsPrivileged([{ scheme: 'localapp', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const shellURL = 'localapp://ui/index.html';
let chatURL = 'https://web.whatsapp.com/';
if (qa && process.env.CHAT_TRANSLATOR_QA_URL) {
  const fixture = new URL(process.env.CHAT_TRANSLATOR_QA_URL);
  if (!['127.0.0.1', 'localhost'].includes(fixture.hostname) || fixture.protocol !== 'http:') throw new Error('QA URL must be local.');
  chatURL = fixture.href;
}
const chatOrigin = new URL(chatURL).origin;
const defaults = { relayURL: '', accessToken: '', receiveLang: 'zh-CN', sendLang: 'en', autoReceive: false };
let settings = { ...defaults };
let win, chat;
let configurationVersion = 0;
const waiting = []; let active = 0;
function parseRelayURL(value) {
  let parsed;
  try { parsed = new URL(String(value).trim()); } catch { throw new Error('请填写有效的中转服务地址。'); }
  const local = ['127.0.0.1', 'localhost'].includes(parsed.hostname);
  if ((parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('公网中转必须使用 HTTPS，地址中不能包含账号、密码或查询参数。');
  return parsed.href.replace(/\/+$/, '');
}
function validate(input) {
  if (!input || typeof input !== 'object') throw new Error('设置格式不正确。');
  const s = { ...defaults };
  s.relayURL = parseRelayURL(input.relayURL);
  s.accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (s.accessToken.length < 32 || s.accessToken.length > 512 || /\s/.test(s.accessToken)) throw new Error('中转访问令牌至少 32 位，不能包含空格。');
  const languages = new Set(C.LANGUAGES.map(([code]) => code));
  if (!languages.has(input.receiveLang) || !languages.has(input.sendLang)) throw new Error('请选择列表中的目标语言。');
  s.receiveLang = input.receiveLang; s.sendLang = input.sendLang; s.autoReceive = input.autoReceive === true;
  return s;
}
function publicSettings() { return { receiveLang: settings.receiveLang, sendLang: settings.sendLang, autoReceive: settings.autoReceive, configured: Boolean(settings.relayURL && settings.accessToken) }; }
function loadSettings() {
  const file = path.join(app.getPath('userData'), 'connection.json');
  if (!fs.existsSync(file)) return;
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统密钥存储当前不可用，请重新填写中转令牌。');
    settings = validate({ ...saved, accessToken: safeStorage.decryptString(Buffer.from(saved.encryptedToken, 'base64')) });
  } catch { settings = { ...defaults }; }
}
function saveSettings(next) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统密钥加密当前不可用，设置未保存。');
  const saved = { ...next, encryptedToken: safeStorage.encryptString(next.accessToken).toString('base64') }; delete saved.accessToken;
  const dir = app.getPath('userData'); fs.mkdirSync(dir, { recursive: true });
  const temporary = path.join(dir, 'connection.json.tmp');
  fs.writeFileSync(temporary, JSON.stringify(saved, null, 2), { mode: 0o600 });
  fs.renameSync(temporary, path.join(dir, 'connection.json')); settings = next; configurationVersion++;
  if (chat && !chat.webContents.isDestroyed()) chat.webContents.send('translation:settings', publicSettings());
}
async function relayRequest(route, body, config = settings) {
  if (!config.relayURL || !config.accessToken) throw new Error('请先在左侧配置 VPS 中转地址和访问令牌。');
  const abort = new AbortController(); const timer = setTimeout(() => abort.abort(), 65000);
  try {
    const response = await fetch(`${config.relayURL}${route}`, {
      method: 'POST', redirect: 'error', credentials: 'omit', signal: abort.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.accessToken}` }, body: JSON.stringify(body)
    });
    let json;
    try { json = await response.json(); } catch { throw new Error('中转未返回有效 JSON，请确认地址和部署状态。'); }
    if (!response.ok || !json?.ok) {
      const message = typeof json?.error === 'string' ? json.error : `中转返回 HTTP ${response.status}。`;
      throw new Error(message.split(config.accessToken).join('[已隐藏]').slice(0, 240));
    }
    if (typeof json.data?.text !== 'string' || !json.data.text || json.data.text.length > 24000) throw new Error('中转没有返回有效的文字译文。');
    return { text: json.data.text, cached: json.data.cached === true };
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('连接中转超时，请检查 VPS。');
    if (error instanceof TypeError) throw new Error('无法连接 VPS，请检查地址、HTTPS 证书和网络。');
    throw error;
  } finally { clearTimeout(timer); }
}
function queuedTranslation(message) {
  const request = C.validateTranslation(message);
  if (waiting.length >= 24) return Promise.reject(new Error('待翻译消息较多，请稍后重试。'));
  const version = configurationVersion;
  const config = { ...settings };
  const target = request.direction === 'receive' ? config.receiveLang : config.sendLang;
  return new Promise((resolve, reject) => { waiting.push({ resolve, reject, run: async () => {
    if (version !== configurationVersion) throw new Error('连接设置已改变，请重新翻译。');
    const result = await relayRequest('/v1/translate', { text: request.text, target }, config);
    if (version !== configurationVersion) throw new Error('连接设置已改变，请重新翻译。');
    return result;
  } }); drain(); });
}
function drain() {
  while (active < 2 && waiting.length) {
    const job = waiting.shift(); active++;
    Promise.resolve().then(job.run).then(job.resolve, job.reject).finally(() => { active--; drain(); });
  }
}
function allowedChat(event) { return event.sender === chat?.webContents && event.senderFrame === event.sender.mainFrame && new URL(event.senderFrame.url).origin === chatOrigin; }
function allowedShell(event) { return event.sender === win?.webContents && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === shellURL; }
ipcMain.handle('translation:request', async (event, message) => {
  try {
    if (!allowedChat(event)) throw new Error('无效的聊天请求来源。');
    if (message?.type === 'getPublicSettings') return { ok: true, data: publicSettings() };
    if (message?.type === 'translate') return { ok: true, data: await queuedTranslation(message) };
    if (message?.type === 'copyText' && typeof message.text === 'string' && message.text.length <= 24000) {
      clipboard.writeText(message.text); return { ok: true, data: {} };
    }
    throw new Error('不支持的聊天操作。');
  } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('app:request', async (event, message) => {
  try {
    if (!allowedShell(event)) throw new Error('无效的设置请求来源。');
    if (message?.type === 'getSettings') return { ok: true, data: { ...settings, languages: C.LANGUAGES, version: app.getVersion() } };
    if (message?.type === 'saveSettings') { saveSettings(validate(message.settings)); return { ok: true, data: publicSettings() }; }
    if (message?.type === 'testRelay') return { ok: true, data: await relayRequest('/v1/test', { target: settings.receiveLang }) };
    if (message?.type === 'reloadChat') { chat.webContents.reload(); return { ok: true, data: {} }; }
    if (qa && message?.type === 'qaCapture') {
      const image = await win.capturePage(undefined, { stayHidden: true, stayAwake: true });
      return { ok: true, data: { image: image.toPNG().toString('base64') } };
    }
    throw new Error('不支持的设置操作。');
  } catch (error) { return { ok: false, error: error.message || '操作失败。' }; }
});
function layout() {
  if (!win || !chat) return;
  const [width, height] = win.getContentSize(); chat.setBounds({ x: 316, y: 72, width: Math.max(400, width - 316), height: Math.max(400, height - 72) });
}
async function createWindow() {
  loadSettings(); Menu.setApplicationMenu(null);
  const resources = { '/index.html': 'index.html', '/renderer.js': 'renderer.js', '/style.css': 'style.css' };
  protocol.handle('localapp', request => {
    const parsed = new URL(request.url); const file = parsed.hostname === 'ui' ? resources[parsed.pathname] : null;
    return file ? net.fetch(pathToFileURL(path.join(__dirname, file)).href) : new Response('Not found', { status: 404 });
  });
  win = new BrowserWindow({ width: 1380, height: 920, minWidth: 1080, minHeight: 720, title: '跨境聊天翻译', show: !qa,
    backgroundColor: '#f4f7f4', webPreferences: { preload: path.join(__dirname, 'shell-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true } });
  const chatSession = session.fromPartition('persist:whatsapp-chat');
  chatSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  chatSession.setPermissionCheckHandler(() => false);
  chat = new WebContentsView({ webPreferences: { partition: 'persist:whatsapp-chat', preload: path.join(__dirname, 'chat-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, navigateOnDragDrop: false, additionalArguments: qa ? ['--qa'] : [] } });
  win.contentView.addChildView(chat);
  chat.webContents.setUserAgent(chat.webContents.getUserAgent().replace(/\sElectron\/\S+/g, '').replace(/\sCrossBorderTranslator\/\S+/g, '').replace(/\scross-border-chat-translator\/\S+/g, ''));
  chat.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (url !== shellURL) event.preventDefault(); });
  chat.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== chatOrigin) event.preventDefault(); });
  chat.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) win.webContents.send('app:status', 'WhatsApp 页面暂未加载成功，请检查电脑网络后点击“刷新聊天”。');
  });
  win.on('resize', layout);
  win.on('closed', () => { chat?.webContents.close(); chat = null; win = null; });
  await win.loadURL(shellURL); layout();
  await chat.webContents.loadURL(chatURL).catch(() => {});
}
app.whenReady().then(createWindow).catch(() => { console.error('应用初始化失败。'); app.exit(1); });
app.on('window-all-closed', () => app.quit());
