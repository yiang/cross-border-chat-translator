'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, protocol, net, session, safeStorage, clipboard, Menu } = require('electron');
const fs = require('node:fs'); const path = require('node:path'); const { pathToFileURL } = require('node:url');
const { DEFAULTS, validateSettings, publicSettings, createModelClient } = require('./model-client.cjs');
const { createEditorBridge } = require('./editor-bridge.cjs');
const C = globalThis.WATCore;
const qa = process.argv.includes('--qa');
app.setName('CrossBorderTranslatorDirect');
if (qa && process.env.CHAT_TRANSLATOR_QA_DIR) app.setPath('userData', process.env.CHAT_TRANSLATOR_QA_DIR);
if (!app.requestSingleInstanceLock()) app.exit(0);
let win, chat; let settings = { ...DEFAULTS }; let revision = 0;
app.on('second-instance', () => { if (win && !qa) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
protocol.registerSchemesAsPrivileged([{ scheme: 'localapp', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const shellURL = 'localapp://ui/index.html'; let chatURL = 'https://web.whatsapp.com/';
if (qa && process.env.CHAT_TRANSLATOR_QA_URL) {
  const url = new URL(process.env.CHAT_TRANSLATOR_QA_URL);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.protocol !== 'http:') throw new Error('QA URL must be local.');
  chatURL = url.href;
}
const chatOrigin = new URL(chatURL).origin;
const model = createModelClient(() => settings);
const editor = createEditorBridge(() => chat.webContents, () => revision);
function loadSettings() {
  const file = path.join(app.getPath('userData'), 'model-connection.json');
  if (!fs.existsSync(file)) return;
  try {
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统密钥存储不可用。');
    settings = validateSettings({ ...stored, apiKey: safeStorage.decryptString(Buffer.from(stored.encryptedKey, 'base64')) });
  } catch { settings = { ...DEFAULTS }; }
}
function saveSettings(next) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统密钥加密当前不可用，设置未保存。');
  const stored = { ...next, encryptedKey: safeStorage.encryptString(next.apiKey).toString('base64') }; delete stored.apiKey;
  const dir = app.getPath('userData'); fs.mkdirSync(dir, { recursive: true });
  const temporary = path.join(dir, 'model-connection.json.tmp');
  fs.writeFileSync(temporary, JSON.stringify(stored, null, 2), { mode: 0o600 });
  fs.renameSync(temporary, path.join(dir, 'model-connection.json'));
  settings = next; revision++; model.invalidate(); editor.invalidate();
  chat?.webContents.send('translation:settings', publicSettings(settings));
}
function allowedChat(event) { return event.sender === chat?.webContents && event.senderFrame === event.sender.mainFrame && new URL(event.senderFrame.url).origin === chatOrigin; }
function allowedShell(event) { return event.sender === win?.webContents && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === shellURL; }
ipcMain.handle('translation:request', async (event, message) => {
  try {
    if (!allowedChat(event)) throw new Error('无效的聊天请求来源。');
    if (message?.type === 'getPublicSettings') return { ok: true, data: publicSettings(settings) };
    if (message?.type === 'translate') return { ok: true, data: await model.translate(message) };
    if (message?.type === 'prepareSend') {
      const validated = C.validateTranslation({ text: message.text, direction: 'send' });
      const expected = await editor.snapshot(validated.text);
      const result = await model.translate({ direction: 'send', text: validated.text });
      if (expected.revision !== revision) throw new Error('设置已改变，请重新发送。');
      return { ok: true, data: { text: result.text, ticket: editor.issue(expected, result.text) } };
    }
    if (message?.type === 'commitSend' && typeof message.ticket === 'string') return { ok: true, data: await editor.commit(message.ticket) };
    if (message?.type === 'sendGateReady' && typeof message.ticket === 'string') { editor.acknowledge(message.ticket); return { ok: true, data: {} }; }
    if (message?.type === 'copyText' && typeof message.text === 'string' && message.text.length <= 24000) { clipboard.writeText(message.text); return { ok: true, data: {} }; }
    throw new Error('不支持的聊天操作。');
  } catch (error) { return { ok: false, error: error.message || '操作失败。' }; }
});
ipcMain.handle('app:request', async (event, message) => {
  try {
    if (!allowedShell(event)) throw new Error('无效的设置请求来源。');
    if (message?.type === 'getSettings') return { ok: true, data: { ...settings, languages: C.LANGUAGES, version: app.getVersion() } };
    if (message?.type === 'saveSettings') { saveSettings(validateSettings(message.settings)); return { ok: true, data: publicSettings(settings) }; }
    if (message?.type === 'testModel') return { ok: true, data: await model.translate({ text: 'Hello, thank you for your message.', direction: 'receive' }) };
    if (message?.type === 'reloadChat') { chat.webContents.reload(); return { ok: true, data: {} }; }
    if (qa && message?.type === 'qaCapture') { const image = await win.capturePage(undefined, { stayHidden: true, stayAwake: true }); return { ok: true, data: { image: image.toPNG().toString('base64') } }; }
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
    const url = new URL(request.url); const file = url.hostname === 'ui' ? resources[url.pathname] : null;
    return file ? net.fetch(pathToFileURL(path.join(__dirname, file)).href) : new Response('Not found', { status: 404 });
  });
  win = new BrowserWindow({ width: 1380, height: 920, minWidth: 1080, minHeight: 720, title: '跨境聊天翻译 · 直连版', show: !qa, backgroundColor: '#f4f7f4',
    webPreferences: { preload: path.join(__dirname, 'shell-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true } });
  const chatSession = session.fromPartition('persist:whatsapp-chat');
  chatSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false)); chatSession.setPermissionCheckHandler(() => false);
  chat = new WebContentsView({ webPreferences: { partition: 'persist:whatsapp-chat', preload: path.join(__dirname, 'chat-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, navigateOnDragDrop: false, additionalArguments: qa ? ['--qa'] : [] } });
  win.contentView.addChildView(chat);
  chat.webContents.setUserAgent(chat.webContents.getUserAgent().replace(/\sElectron\/\S+/g, '').replace(/\sCrossBorderTranslatorDirect\/\S+/g, '').replace(/\scross-border-chat-translator\/\S+/g, ''));
  chat.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (url !== shellURL) event.preventDefault(); });
  chat.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== chatOrigin) event.preventDefault(); });
  chat.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => { if (isMainFrame && code !== -3) win.webContents.send('app:status', 'WhatsApp 页面暂未加载成功，请检查电脑网络后点击“刷新聊天”。'); });
  win.on('resize', layout);
  win.on('closed', () => { if (chat && !chat.webContents.isDestroyed()) chat.webContents.close(); chat = null; win = null; });
  await win.loadURL(shellURL); layout(); await chat.webContents.loadURL(chatURL).catch(() => {});
}
app.whenReady().then(createWindow).catch(() => { console.error('应用初始化失败。'); app.exit(1); });
app.on('window-all-closed', () => app.quit());
