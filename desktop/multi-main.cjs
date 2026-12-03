'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, protocol, net, session, safeStorage, clipboard, Menu, dialog, powerMonitor } = require('electron');
const fs = require('node:fs'); const path = require('node:path'); const { pathToFileURL } = require('node:url');
const { createHash, randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { DEFAULTS, validateSettings, publicSettings, createModelClient } = require('./model-client.cjs');
const { createEditorBridge } = require('./editor-bridge.cjs');
const { PLATFORMS, partitionFor, platformURLAllowed, loginPopupAllowed, createAccountStore } = require('./accounts.cjs');
const { createSessionKeeper, createRecovery, isTransientLoadError } = require('./session-keeper.cjs');
const { createNotificationPreferences, createAlertGate } = require('./notification-manager.cjs');
const { createChatStore, isChatId:validChatId, validatePolicy } = require('./chat-store.cjs');
const { createModelRoutes } = require('./model-routes.cjs');
const { createWhatsAppDOM } = require('./whatsapp-dom.cjs');
const { describeDates, nextDayDelay, shanghaiDate, validDate } = require('./customer-dates.cjs');
const { parseMessageId } = createWhatsAppDOM();
const C = globalThis.WATCore;
const qa = process.argv.includes('--qa');
// Keep the exact 0.3 application name and first partition to preserve existing login and settings.
app.setName('CrossBorderTranslatorDirect');
if (qa && process.env.CHAT_TRANSLATOR_QA_DIR) app.setPath('userData', process.env.CHAT_TRANSLATOR_QA_DIR);
if (!app.requestSingleInstanceLock()) app.exit(0);
let win, store, notificationPreferences, chats, modelRoutes;
let settings = { ...DEFAULTS };
let configurationVersion = 0;
let overlayOpen = false;
let drawer = null;
let notesOpenId, noteTab, noteFocus, memoSelection, customerDayTimer, qaCustomerTime;
let modelComparisonRunning = false;
const drawers = new Set(['translation','notes','replies','notifications','model','protection']);
const alertGate = createAlertGate(); let lastAlert = null; let audioError = null;
let closing = false; let quitAllowed = false;
const entries = new Map(); const byContents = new Map();
const qaSendSamples = [];
const translationDiagnostics = {cacheHits:0,saveFailures:0,apiRequests:0};
const pendingSaves = new Map();
const pendingSaveLimit = 250;
let diagnosticsTimer, saveTimer;
const HEADER_HEIGHT = 88, RAIL_WIDTH = 76, DRAWER_WIDTH = 350;
const cleanText = (value, maximum) => typeof value === 'string' ? value.trim().slice(0,maximum) : '';
const validViewToken = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
const arraysEqual = (left,right) => left.length===right?.length && left.every((value,index)=>value===right[index]);
app.on('second-instance', () => { if (win && !qa) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
protocol.registerSchemesAsPrivileged([{ scheme: 'localapp', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const shellURL = 'localapp://ui/shell.html';
let qaBase = null;
if (qa && process.env.CHAT_TRANSLATOR_QA_URL) {
  const url = new URL(process.env.CHAT_TRANSLATOR_QA_URL);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.protocol !== 'http:') throw new Error('QA URL must be local.');
  qaBase = url.origin;
}
const model = createModelClient(() => settings,{onRequest:()=>countDiagnostic('apiRequests')});
const keeper = createSessionKeeper({ onStats: () => { if (win && store) broadcast(); } });
const SLOW_LOAD_NOTICE_MS = qa && Number(process.env.CHAT_TRANSLATOR_QA_BOOT_MS) > 0
  ? Number(process.env.CHAT_TRANSLATOR_QA_BOOT_MS) : 60000;
let backgroundStarter = null;
function clearLoadTimers(entry) {
  if (!entry) return;
  clearTimeout(entry.loadTimer);
  clearTimeout(entry.bootTimer);
  entry.loadTimer = null;
  entry.bootTimer = null;
}
function markWhatsAppReady(entry) {
  if (!entry) return;
  const hadSlowNotice = entry.slowNoticeShown === true;
  entry.appReady = true;
  entry.slowNoticeShown = false;
  clearTimeout(entry.bootTimer);
  entry.bootTimer = null;
  if (hadSlowNotice && !entry.notice?.error) {
    entry.notice = { text: '', error: false };
    if (entry.id === store?.snapshot().activeId) broadcast();
  }
}
function armLoadWatch(entry) {
  clearLoadTimers(entry);
  if (closing || entry.view.webContents.isDestroyed()) return;
  // 慢代理或首次下载完整资源包时可能需要数十秒；仅做温和提示，绝不强行打断或清空缓存重载。
  entry.loadTimer = setTimeout(() => {
    entry.loadTimer = null;
    if (!closing && entries.get(entry.id) === entry && entry.loading && !entry.loaded && !entry.navigationFailed) {
      entry.slowNoticeShown = true;
      notice(entry, '当前网络加载较慢，仍在继续加载中；如长时间无变化可点击右侧「刷新页面」。', false);
    }
  }, SLOW_LOAD_NOTICE_MS);
  entry.loadTimer.unref?.();
}
function armWhatsAppBootWatch(entry) {
  clearTimeout(entry.bootTimer);
  entry.bootTimer = null;
  if (closing || entry.platform !== 'whatsapp' || entry.appReady || entry.view.webContents.isDestroyed()) return;
  entry.bootTimer = setTimeout(async () => {
    entry.bootTimer = null;
    if (closing || entries.get(entry.id) !== entry || entry.appReady || entry.view.webContents.isDestroyed()) return;
    try {
      const booted = await entry.view.webContents.executeJavaScript(
        `Boolean(document.querySelector('#pane-side,#main,[data-ref],canvas,footer [contenteditable="true"]'))`
      );
      if (booted) { markWhatsAppReady(entry); return; }
    } catch { return; }
    entry.slowNoticeShown = true;
    notice(entry, 'WhatsApp 仍在加载历史记录或连接网络；如长时间无变化可点击右侧「刷新页面」。', false);
  }, SLOW_LOAD_NOTICE_MS);
  entry.bootTimer.unref?.();
}
const recovery = createRecovery({
  canRun: id => !closing && Boolean(entries.get(id)) && !entries.get(id).view.webContents.isDestroyed(),
  reload: id => { const entry = entries.get(id); if (!entry) return; invalidateTranslation(entry); entry.navigationFailed = false; entry.loading = true; entry.loaded = false; entry.appReady = false; armLoadWatch(entry); entry.view.webContents.reload(); broadcast(); },
  onRetry: (id, attempt, delay) => { const entry = entries.get(id); if (entry) notice(entry, `页面连接中断，${Math.ceil(delay / 1000)} 秒后尝试恢复（${attempt}/5）。登录数据保留。`, true); },
  onGiveUp: id => { const entry = entries.get(id); if (entry) notice(entry, '自动恢复已暂停，请检查网络后点击顶部刷新。登录数据保留。', true); }
});
function activeRecord() { const state = store.snapshot(); return state.accounts.find(account => account.id === state.activeId); }
function activeEntry() { return entries.get(store.snapshot().activeId); }
function canTranslate(entry) { return !closing && entry?.platform === 'whatsapp' && entry.id === store.snapshot().activeId && !overlayOpen; }
function legacyPreferences() { return { receiveLang:settings.receiveLang, sendLang:settings.sendLang, autoReceive:settings.autoReceive }; }
function translationPolicy(entry) {
  const conflict = entry.identityConflict === true;
  const contactId=entry.chat?.settingsId;
  const policy = chats.contactPolicy(entry.id,contactId,entry.settingsAlias,legacyPreferences());
  const sendBlockReason=conflict?'conflict':null;
  return {...policy,requiresSendDecision:conflict,sendBlockReason};
}
function resetContactBinding(entry) {
  entry.bindingProbe?.finish('view-changed');
  entry.confirmedBinding = null;
  entry.pendingDraftId = null;
  entry.pendingDraftCreatedInView = null;
}
function modelConnection(routeId) { return routeId === 'default' ? settings : modelRoutes.get(routeId); }
function customerScope(entry) {
  if (entry?.platform !== 'whatsapp' || !entry.chat || !entry.viewToken) return null;
  const { settingsId } = entry.chat;
  let contactId = null;
  if (settingsId) {
    try { contactId = chats.canonicalContactId(entry.id,settingsId,entry.settingsAlias); }
    catch { /* Keep the draft isolated when two verified aliases conflict. */ }
  }
  return { accountId:entry.id,contactId,viewToken:entry.viewToken };
}
function currentCustomer(scope) {
  return scope?.contactId ? chats.getContact(scope.accountId,scope.contactId) : null;
}
function customerTime() { return qaCustomerTime ?? Date.now(); }
function customerHeader(entry) {
  const scope = customerScope(entry);
  if (!scope) return null;
  const customer = currentCustomer(scope);
  return { ...scope, displayName:customer?.displayName || '', note:customer?.note || '',
    earliestMessageDate:customer?.earliestMessageDate || '', dates: customer ? describeDates(customer,customerTime()) : null };
}
function announceCustomer(entry) {
  if (entry?.platform === 'whatsapp' && !entry.view.webContents.isDestroyed()) {
    entry.view.webContents.send('translation:toolbar-action',{ action:'customerState', customer:customerHeader(entry) });
  }
}
function refreshCustomerDay() {
  clearTimeout(customerDayTimer);
  for (const entry of entries.values()) announceCustomer(entry);
  broadcast();
  if (qaCustomerTime === undefined) {
    customerDayTimer = setTimeout(refreshCustomerDay,nextDayDelay() + 25);
    customerDayTimer.unref();
  }
}
function contactReidentifiable(entry, contactId = entry.chat?.settingsId, anchors = entry.trustedAnchors || []) {
  if (!contactId || !entry.viewToken || entry.identityConflict) return false;
  if (entry.hasNativeDomId || entry.settingsAlias || anchors.length > 0) return true;
  try {
    const summary = chats.contactIdentitySummary(entry.id, contactId, entry.settingsAlias);
    return Boolean(summary.linkedId || summary.anchorCount > 0);
  } catch { return false; }
}
function entrySettings(entry, forShell = false) {
  const policy = translationPolicy(entry);
  const connection = modelConnection(policy.routeId);
  const configured = Boolean(connection && publicSettings(connection).configured);
  const contactVerified = Boolean(entry.chat?.settingsId && entry.viewToken);
  const reidentifiable = contactVerified && contactReidentifiable(entry);
  const draft = forShell && entry.pendingDraftId ? chats.translationDraft(entry.id,entry.pendingDraftId) : null;
  return { ...policy, chatId:entry.chat?.id ?? null, viewToken:entry.viewToken, configured, readConfigured:configured,
    settingsId:entry.chat?.settingsId ?? null, settingsAlias:entry.settingsAlias ?? null, contactVerified,
    contactReidentifiable: reidentifiable,
    reportedSettingsId:entry.reportedSettingsId ?? null, reportedAlias:entry.reportedAlias ?? null,
    bindingConflict:entry.identityConflict===true,
    ...(forShell && {pendingOverride:draft?.settings ?? null,pendingDraftId:draft ? entry.pendingDraftId : null}),
    readRouteId:policy.routeId,readPrompt:policy.prompt,active:canTranslate(entry) };
}
function cacheContext(policy, connection, direction) {
  const source=direction==='receive'?policy.receiveSource:direction==='history'?'auto':policy.sendSource;
  const target=direction==='history'?'zh-CN':direction==='receive'?policy.receiveLang:policy.sendLang;
  return createHash('sha256').update(JSON.stringify([policy.routeId,connection.endpoint,connection.model,source,target,policy.prompt,direction])).digest('hex');
}
async function translateFor(entry, { text, direction, priority }, policy = translationPolicy(entry), signal) {
  const connection = modelConnection(policy.routeId);
  if (!connection || !publicSettings(connection).configured) throw new Error('请在右侧「模型连接」配置当前翻译线路。');
  const source = direction === 'receive' ? policy.receiveSource : direction === 'history' ? 'auto' : policy.sendSource;
  const translated = await model.translate({ text, direction:direction==='send'?'send':'receive' }, {
    connection: { ...connection, receiveLang:direction==='history'?'zh-CN':policy.receiveLang, sendLang:policy.sendLang },
    source, tone:policy.prompt, scope:`${entry.id}:${policy.routeId}`, signal,
    priority:priority==='fresh'&&direction==='receive'?'fresh':'history'
  });
  return translated;
}
function stateForShell() {
  const state = store.snapshot(); const current = activeRecord(); const entry = activeEntry();
  const whatsapp = current?.platform === 'whatsapp';
  const chat = whatsapp && entry?.chat ? {...entry.chat,scopeToken:entry.viewToken} : null;
  const scope = customerScope(entry);
  const customer = currentCustomer(scope);
  const summary = !current ? '点击「账号管理」打开账号' : whatsapp ? 'WhatsApp' : current.platform === 'tiktok' ? 'TikTok' : 'Facebook';
  return {
    version: app.getVersion(), activeId: state.activeId, overlayOpen, drawer,
    accounts: state.accounts.map(account => ({ ...account, closed:account.status==='closed', removed:account.status==='removed', label: PLATFORMS[account.platform].label, badge: PLATFORMS[account.platform].badge, loaded: Boolean(entries.get(account.id)?.loaded), newMessages: entries.get(account.id)?.newMessages || 0 })),
    platforms: Object.entries(PLATFORMS).map(([id, p]) => ({ id, label: p.label, badge: p.badge })),
    languages:C.LANGUAGES, chat, translation:whatsapp&&entry?entrySettings(entry,true):null,
    accountTranslation:whatsapp?chats.getSettings(current.id,null,legacyPreferences()):null,
    pendingTranslationDrafts:whatsapp&&drawer==='translation'?chats.listTranslationDrafts(current.id):[],
    customer, customerScope:scope, customerDates:customer ? describeDates(customer,customerTime()) : null,
    noteTab:drawer==='notes' ? noteTab : null, notesOpenId:drawer==='notes' ? notesOpenId : null,
    noteFocus:drawer==='notes' ? noteFocus : null,
    memoSelection:drawer==='notes' && memoSelection?.accountId===scope?.accountId && memoSelection?.viewToken===scope?.viewToken ? memoSelection : null,
    quickReplies:whatsapp ? chats.getQuickReplies(current.id) : [],
    modelRoutes:[{ id:'default',name:'默认模型连接',model:settings.model,endpoint:settings.endpoint },...modelRoutes.list()]
      .map(route=>({...route,configured:publicSettings(modelConnection(route.id)).configured})),
    lastSendTiming:entry?.lastSendTiming ?? null,
    translationDiagnostics:{...translationDiagnostics,pendingSaves:pendingSaves.size},
    summary, configured: publicSettings(settings).configured, sessionProtection: keeper.stats(),
    notifications: notificationPreferences.snapshot(), lastAlert, audioError, qaMuted: qa,
    notice: entry?.notice?.text ? entry.notice : { text: entry?.loading ? `正在打开 ${current.name}…` : summary, error: false }
  };
}
function broadcast() { if (win && !win.webContents.isDestroyed()) win.webContents.send('app:state', stateForShell()); }
function queueDiagnostics() {
  if (diagnosticsTimer) return;
  diagnosticsTimer=setTimeout(()=>{diagnosticsTimer=null; if(win&&store)broadcast();},200);
  diagnosticsTimer.unref();
}
function countDiagnostic(key, amount=1) { translationDiagnostics[key]+=amount; queueDiagnostics(); }
function notice(entry, text, error = false) { entry.notice = { text: String(text).slice(0, 500), error: error === true }; if (entry.id === store.snapshot().activeId) broadcast(); }
function announce(entry) { if (entry?.platform === 'whatsapp' && !entry.view.webContents.isDestroyed()) entry.view.webContents.send('translation:settings', entrySettings(entry)); }
function invalidateTranslation(entry, {send=true,receive=true} = {}) {
  if (send) {
    entry.epoch++;
    entry.sendWork?.abort();
    if (entry.sendWork) entry.sendWork=new AbortController();
    entry.editor?.invalidate();
  }
  if (receive && entry.readWork) {
    entry.readWork.abort();
    entry.readWork=new AbortController();
  }
}
function changeActivation(entry) { invalidateTranslation(entry); announce(entry); }

function applyPolicyChange(entry,previous) {
  const current=translationPolicy(entry);
  const changed=keys=>keys.some(key=>previous[key]!==current[key]);
  invalidateTranslation(entry,{
    send:changed(['sendBlockReason','sendEnabled','sendSource','sendLang','sendPreview','blockChinese','routeId','prompt']),
    receive:changed(['autoReceive','receiveSource','receiveLang','autoGroups','routeId','prompt'])
  });
  announce(entry);
  broadcast();
}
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
  const temp = path.join(dir, 'model-connection.json.tmp');
  fs.writeFileSync(temp, JSON.stringify(stored, null, 2), { mode: 0o600 }); fs.renameSync(temp, path.join(dir, 'model-connection.json'));
  settings = next; configurationVersion++; model.invalidate();
  for (const entry of entries.values()) { entry.editor?.invalidate(); announce(entry); }
  broadcast();
}
function permitted(entry, value, popup = false) {
  if (qaBase) { try { return new URL(value).origin === qaBase; } catch { return false; } }
  return popup ? loginPopupAllowed(entry.platform, value) : platformURLAllowed(entry.platform, value);
}
function protectContents(contents, entry) {
  contents.setWindowOpenHandler(details => {
    if (!permitted(entry, details.url, true)) { notice(entry, '该外部链接未在应用内打开。'); return { action: 'deny' }; }
    return { action: 'allow', overrideBrowserWindowOptions: { parent: win, show: !qa, width: 620, height: 780,
      webPreferences: { partition: partitionFor(entry), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } } };
  });
  contents.on('will-navigate', (event, url) => { if (!permitted(entry, url, true)) { event.preventDefault(); notice(entry, '该页面跳转未在应用内打开。'); } });
  contents.on('will-redirect', (event, url, _inPlace, isMainFrame) => { if (isMainFrame && !permitted(entry, url, true)) event.preventDefault(); });
  contents.on('did-create-window', popup => {
    entry.popups.add(popup);
    popup.once('closed',()=>entry.popups.delete(popup));
    popup.setMenu(null);
    popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    popup.webContents.on('will-navigate', (event, url) => { if (!permitted(entry, url, true)) event.preventDefault(); });
  });
}
function ensureEntry(record) {
  if (!record) return null;
  if (entries.has(record.id)) return entries.get(record.id);
  const prefs = { partition: partitionFor(record), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, backgroundThrottling: false, navigateOnDragDrop: false, additionalArguments: [`--social-platform=${record.platform}`, ...(qa ? ['--qa'] : [])] };
  prefs.preload = path.join(__dirname, record.platform === 'whatsapp' ? 'chat-preload.cjs' : 'social-preload.cjs');
  const view = new WebContentsView({ webPreferences: prefs });
  const entry = { ...record, view, chat:null, viewToken:null, popups:new Set(), epoch: 0, newMessages: 0, loading: true, loaded: false, appReady: false, slowNoticeShown: false, loadTimer: null, bootTimer: null, navigationFailed: false, attached: false, notice: { text: '', error: false } };
  entry.revision = () => `${configurationVersion}:${entry.epoch}`;
  if (record.platform === 'whatsapp') {
    entry.sendSampleTimes = new Map();
    entry.originalTracking = new Map();
    entry.sendWork = new AbortController();
    entry.readWork = new AbortController();
    entry.editor = createEditorBridge(() => view.webContents,entry.revision,{
      onOriginalTracking(record) {
        const tracking = entry.originalTracking;
        if (record.oldMessageIds) {
          const current = tracking.get(record.ticket);
          if (current) current.oldMessageIds = new Set(record.oldMessageIds);
          return;
        }
        while (tracking.size >= 100) tracking.delete(tracking.keys().next().value);
        tracking.set(record.ticket,{viewToken:record.viewToken,contactId:entry.verifiedViewId,text:normalizedOutgoing(record.text),oldMessageIds:new Set()});
      },
      onOriginalTrackingEnd(record) { entry.originalTracking.delete(record.ticket); },
      onSentOriginal(record) {
        if(entries.get(entry.id)!==entry || view.webContents.isDestroyed())return;
        // Display as soon as the row is identified. Store only a proven stable message match.
        if(entry.viewToken===record.viewToken) view.webContents.send('translation:sent-original',record);
        if(record.original===record.text || !validMessageId(record.chatId,record.messageId,'history'))return;
        const key=originalSaveKey(entry.id,record.chatId,record.messageId,record.text);
        const saved=saveLocal(key,record.original,()=>chats.putSentDraft(entry.id,record.chatId,record.messageId,record.text,record.original));
        if (saved || pendingSaves.has(key)) entry.originalTracking.delete(record.ticket);
        if(!saved)notice(entry,'消息已提交，中文对照正在重试保存。',true);
      }
    });
  }
  entries.set(record.id, entry); byContents.set(view.webContents.id, entry);
  const ses = session.fromPartition(partitionFor(record));
  keeper.track(record.id, ses);
  function notificationAllowed(wc, permission, origin, details = {}) {
    const config = notificationPreferences.snapshot();
    return permission === 'notifications' && entries.get(entry.id)===entry && config.enabled && config.platforms[entry.platform] &&
      (!wc || wc === view.webContents) && details.isMainFrame !== false && permitted(entry, origin) &&
      (!details.embeddingOrigin || permitted(entry, details.embeddingOrigin));
  }
  ses.setPermissionRequestHandler((wc, permission, callback, details = {}) => callback(notificationAllowed(wc,permission,details.requestingUrl || wc?.getURL(),details)));
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details = {}) => notificationAllowed(wc,permission,requestingOrigin,details));
  view.webContents.setUserAgent(view.webContents.getUserAgent().replace(/\sElectron\/\S+/g, '').replace(/\sCrossBorderTranslatorDirect\/\S+/g, '').replace(/\scross-border-chat-translator\/\S+/g, ''));
  protectContents(view.webContents, entry);
  view.webContents.on('did-finish-load', () => {
    clearTimeout(entry.loadTimer); entry.loadTimer = null;
    if (entry.navigationFailed) return;
    if (recovery.status(entry.id) || entry.slowNoticeShown) { entry.notice = { text: '', error: false }; entry.slowNoticeShown = false; }
    recovery.success(entry.id);
    entry.loading = false; entry.loaded = true;
    keeper.flushSoon(entry.id);
    announce(entry);
    broadcast();
    if (entry.platform === 'whatsapp') armWhatsAppBootWatch(entry);
    if (backgroundStarter && entry.id === store.snapshot().activeId) { const start = backgroundStarter; backgroundStarter = null; start(); }
  });
  view.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    if (!isMainFrame || code === -3 || closing) return;
    clearLoadTimers(entry);
    entry.loading = false; entry.loaded = false; entry.appReady = false; entry.navigationFailed = true;
    if (isTransientLoadError(code, description)) recovery.failure(entry.id, description);
    else notice(entry, `${PLATFORMS[entry.platform].label} 页面暂未加载成功，请检查网络后刷新。登录数据保留。`, true);
    if (backgroundStarter && entry.id === store.snapshot().activeId) { const start = backgroundStarter; backgroundStarter = null; start(); }
  });
  view.webContents.on('render-process-gone', (_event, details) => { if (!closing && ['crashed','oom','killed'].includes(details.reason)) { clearLoadTimers(entry); invalidateTranslation(entry); entry.navigationFailed = true; entry.loading = false; entry.loaded = false; entry.appReady = false; recovery.failure(entry.id, details.reason); } });
  const url = qaBase ? `${qaBase}/${record.platform}/${record.id}` : PLATFORMS[record.platform].url;
  armLoadWatch(entry);
  view.webContents.loadURL(url).catch(() => {});
  return entry;
}
function layout() {
  if (!win) return;
  const [width, height] = win.getContentSize();
  const chatWidth = width - RAIL_WIDTH - (drawer ? DRAWER_WIDTH : 0);
  for (const entry of entries.values()) {
    const visible = !overlayOpen && entry.id === store.snapshot().activeId;
    if (!visible && entry.attached) { win.contentView.removeChildView(entry.view); entry.attached = false; }
    if (visible && !entry.attached) { win.contentView.addChildView(entry.view); entry.attached = true; }
    if (visible) entry.view.setBounds({ x: 0, y: HEADER_HEIGHT, width:Math.max(1,chatWidth), height: Math.max(200, height - HEADER_HEIGHT) });
    entry.view.webContents.setAudioMuted(!visible);
    if (!visible && entry.loaded) entry.view.webContents.executeJavaScript("document.querySelectorAll('video,audio').forEach(media => media.pause())").catch(() => {});
  }
}
function activate(id, allowRemoved = false) {
  const record=store.snapshot().accounts.find(account=>account.id===id);
  if (!record || (record.status==='removed'&&!allowRemoved)) throw new Error('请先从账号管理恢复此账号。');
  const previous = activeEntry();
  if (record.status==='open') store.activate(id); else store.reopen(id);
  if (previous && previous.id!==id) {
    previous.bindingProbe?.finish('view-changed');
    previous.confirmedBinding = null;
    invalidateTranslation(previous);
  }
  overlayOpen = false; drawer = null;
  const entry = ensureEntry(activeRecord());
  entry.newMessages = 0;
  layout();
  if (previous && previous !== entry) announce(previous);
  changeActivation(entry); broadcast(); return stateForShell();
}
function setOverlay(open) {
  if (overlayOpen !== Boolean(open)) { overlayOpen = Boolean(open); if(open)drawer=null; const entry = activeEntry(); if (entry) changeActivation(entry); layout(); broadcast(); }
  return stateForShell();
}
function setDrawer(next) {
  if (next !== null && !drawers.has(next)) throw new Error('无效的工具面板。');
  if (['translation','notes','replies'].includes(next) && activeRecord()?.platform!=='whatsapp') throw new Error('请先打开 WhatsApp。');
  if(overlayOpen)setOverlay(false);
  if (next !== 'notes') { notesOpenId = noteTab = noteFocus = memoSelection = null; }
  drawer=next; layout(); broadcast(); return stateForShell();
}
async function closeAccount(id, remove) {
  if (remove) store.remove(id); else store.close(id);
  const entry=entries.get(id);
  if(entry){
    clearLoadTimers(entry);
    invalidateTranslation(entry); recovery.reset(id);
    if(entry.attached)win.contentView.removeChildView(entry.view);
    const contents=entry.view.webContents;
    byContents.delete(contents.id); entries.delete(id);
    for(const popup of entry.popups)if(!popup.isDestroyed())popup.destroy();
    const accountSession=contents.session;
    const flushed=keeper.untrack(id);
    if(!contents.isDestroyed())contents.close();
    await flushed;
    if(!entries.has(id))accountSession.closeAllConnections().catch(()=>{});
  }
  const current=ensureEntry(activeRecord());
  if(!current || current.platform!=='whatsapp')if(['translation','notes','replies'].includes(drawer))drawer=null;
  layout(); announce(current); broadcast(); return stateForShell();
}
function trustedEntry(event) {
  const entry = byContents.get(event.sender.id);
  if (!entry || event.sender !== entry.view.webContents || event.senderFrame !== event.sender.mainFrame || !permitted(entry, event.senderFrame.url)) throw new Error('无效的账号页面请求来源。');
  return entry;
}
function allowedShell(event) { return event.sender === win?.webContents && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === shellURL; }
function ok(data = {}) { return { ok:true, data }; }
function matchesChat(entry, id) { return (entry.chat?.id ?? null)===(id ?? null); }
function assertChat(entry, id) {
  if (!canTranslate(entry) || !matchesChat(entry,id)) throw new Error('账号或聊天已切换，请在当前聊天重试。');
}
function assertReadView(entry, message) {
  assertChat(entry,message.chatId);
  if(!validViewToken(message.viewToken) || entry.viewToken!==message.viewToken)throw new Error('聊天已切换，请在当前聊天重试。');
}
const SEND_CONFLICT = '当前会话编号存在冲突，请重新打开该聊天。草稿已保留。';
function requireSendPolicy(entry) {
  const policy=translationPolicy(entry);
  if (policy.sendBlockReason==='conflict') throw new Error(SEND_CONFLICT);
  if (policy.requiresSendDecision) throw new Error('正在核对联系人规则。请读取当前 WhatsApp 联系人资料，草稿已保留。');
  return policy;
}
function messageAnchorHashes(values, acceptOwner = () => true) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.slice(0,16).filter(value=>{
    if (typeof value!=='string') return false;
    const parsed=parseMessageId(value);
    return parsed ? acceptOwner(parsed.chatId) : /^[A-Za-z0-9_-]{16,128}$/.test(value) && /[A-Za-z]/.test(value) && /\d/.test(value);
  }))]
    .map(value=>createHash('sha256').update('whatsapp-translation-context\0').update(value).digest('hex'));
}
function resolvePolicyIdentity(accountId, evidence, retainedId = null) {
  const reportedId = validChatId(evidence.settingsId) ? evidence.settingsId : null;
  const reportedAlias = reportedId?.endsWith('@c.us') && validChatId(evidence.settingsAlias) && evidence.settingsAlias.endsWith('@lid')
    ? evidence.settingsAlias : null;
  const anchors = messageAnchorHashes(evidence.messageAnchors);
  let conflict = evidence.identityConflict === true;
  let direct = null;
  try { if (reportedId) direct = chats.canonicalContactId(accountId,reportedId,reportedAlias); }
  catch { conflict = true; }
  const canonical = id => id===reportedAlias ? direct : chats.canonicalContactId(accountId,id);
  const nativeProof=Boolean(direct && evidence.detailsConfirmed===true && evidence.detailsPhone===reportedId &&
    (reportedAlias===null || evidence.detailsAlias===reportedAlias));
  const observed = [...new Set(chats.translationContactsForAnchors(accountId,anchors).map(canonical))];
  const identityCandidates=nativeProof?evidence.currentIdentityCandidates:evidence.identityCandidates;
  const candidates=Array.isArray(identityCandidates)?identityCandidates.slice(0,12).filter(validChatId):[];
  const resolved = direct ?? observed[0] ?? (retainedId ? canonical(retainedId) : null);
  // A current native profile can reconcile the two forms of the same contact.
  // Old message anchors never overturn that proof or get attached to the verified record.
  if (!nativeProof && (observed.length>1 || (resolved && observed.some(id=>id!==resolved)))) conflict = true;
  const kind = id => id?.split('@')[1];
  if (resolved && candidates.some(id=>{
    const mapped=canonical(id);
    // A phone and an unlinked LID can coexist in a thread's history.
    return mapped!==resolved && (mapped!==id || kind(mapped)===kind(resolved) || kind(mapped)==='g.us' || kind(resolved)==='g.us');
  })) conflict = true;
  if (!nativeProof && retainedId && resolved && canonical(retainedId)!==resolved) conflict = true;
  const trustedAnchors = conflict ? [] : messageAnchorHashes(evidence.messageAnchors,id=>
    Boolean(resolved && validChatId(id) && (canonical(id)===resolved ||
      (nativeProof && id.endsWith('@lid') && !reportedAlias && chats.canonicalContactId(accountId,id)===id))))
    .filter(hash=>!nativeProof || chats.translationContactsForAnchors(accountId,[hash]).every(id=>canonical(id)===resolved));
  return { reportedId, reportedAlias, anchors, trustedAnchors, observed, conflict, settingsId:conflict?null:(reportedId ?? resolved),
    alias:conflict?null:reportedAlias, canonicalId:conflict?null:resolved };
}
function matchingIdentity(entry, actual) {
  const identity = resolvePolicyIdentity(entry.id,actual,entry.verifiedViewId);
  if (identity.conflict !== Boolean(entry.identityConflict) || identity.canonicalId!==entry.verifiedViewId ||
      identity.reportedId!==entry.reportedSettingsId || identity.reportedAlias!==entry.reportedAlias) {
    throw new Error('会话编号已变化，请在当前聊天重试。');
  }
  return identity;
}
async function requireActiveChat(message, stable = true) {
  const entry=activeEntry();
  if (!entry || message.accountId!==entry.id || (stable&&!validChatId(message.chatId))) throw new Error('请先打开相应的 WhatsApp 聊天。');
  assertChat(entry,message.chatId);
  if(message.chatId){
    const composer=await entry.editor.read();
    assertChat(entry,message.chatId);
    if(composer?.chatId!==message.chatId)throw new Error('聊天已切换，请重新打开面板。');
  }
  return entry;
}
function sameSelectionScope(entry, actual) {
  return actual.selectionScope === entry.customerSelectionScope || (!entry.selectedHasId && !actual.selectedHasId);
}
async function requireCustomerView(entry, viewToken, requireDetailsProof = false) {
  const scope = customerScope(entry);
  if (!canTranslate(entry) || !scope || scope.viewToken !== viewToken) throw new Error('聊天已切换，请在当前会话重试。');
  const chat = entry.chat;
  const actual = await entry.editor.read();
  const current = customerScope(entry);
  if (!canTranslate(entry) || current?.viewToken !== viewToken || entry.chat !== chat || current.contactId !== scope.contactId ||
      actual?.root !== viewToken || actual.settingsId !== entry.reportedSettingsId || actual.settingsAlias !== entry.reportedAlias ||
      actual.headerScope !== entry.customerHeaderScope || !sameSelectionScope(entry, actual) ||
      (requireDetailsProof && actual.detailsConfirmed !== true)) {
    throw new Error('聊天已切换，请在当前会话重试。');
  }
  const identity = matchingIdentity(entry,actual);
  return { ...scope,anchors:identity.trustedAnchors };
}
function validMessageId(chatId,messageId,direction) {
  const parsed=parseMessageId(messageId);
  return Boolean(parsed&&parsed.chatId===chatId&&parsed.outgoing===(direction!=='receive'));
}
async function requireTranslationScope(message) {
  const entry=activeEntry();
  const current=()=>canTranslate(entry)&&activeEntry()===entry&&entry.id===message.accountId;
  if(!current())throw new Error('账号已切换，请重新打开翻译设置。');
  if(message.scope==='account' && message.contactId===null && message.viewToken===null)return {entry,anchors:[]};
  if(message.scope!=='contact' || !entry.chat || (message.contactId!==null && !validChatId(message.contactId)) ||
      !validViewToken(message.viewToken) || entry.chat.settingsId!==message.contactId){
    throw new Error('联系人已切换，请在当前聊天重试。');
  }
  const scope = await requireCustomerView(entry,message.viewToken);
  if (!current() || entry.chat?.settingsId!==message.contactId || entry.viewToken!==message.viewToken) throw new Error('联系人已切换，请在当前聊天重试。');
  if (entry.identityConflict && !['confirmTranslationContact','verifyTranslationContact'].includes(message.type)) throw new Error(SEND_CONFLICT);
  return {entry,anchors:scope.anchors};
}
function probeContactDetails(entry, token) {
  if (entry.bindingProbe) throw new Error('正在核实当前联系人，请稍候。');
  return new Promise(resolve=>{
    const id=randomUUID();
    const finish=reason=>{
      if (entry.bindingProbe?.id!==id) return;
      clearTimeout(timer);
      entry.bindingProbe=null;
      resolve(reason);
    };
    const timer=setTimeout(()=>finish('unavailable'),6600);
    entry.bindingProbe={id,token,finish};
    try { entry.view.webContents.send('translation:toolbar-action',{action:'confirmContact',viewToken:token,probeId:id}); }
    catch { finish('unavailable'); }
  });
}
async function confirmPendingContact(entry) {
  const token=entry.viewToken;
  const draftId=entry.pendingDraftId;
  if (!chats.translationDraft(entry.id,draftId)) throw new Error('请先为此联系人保存一份独立设置草稿。');
  entry.confirmedBinding=null;
  const hadIdentity=Boolean(entry.chat?.settingsId && !entry.identityConflict && entry.reportedSettingsId);
  const reason=hadIdentity?'verified':await probeContactDetails(entry,token);
  if (!canTranslate(entry) || entry.viewToken!==token || entry.pendingDraftId!==draftId) return {status:'unavailable',reason:'view-changed'};
  if (reason!=='verified') return {status:'unavailable',reason};
  if (entry.identityConflict) return {status:'unavailable',reason:'identity-conflict'};
  const scope=await requireCustomerView(entry,token,!hadIdentity);
  if (!scope.contactId) return {status:'unavailable',reason:'unavailable'};
  const draft=chats.translationDraft(entry.id,draftId);
  const draftAnchors=(draft?.anchors || []).filter(hash=>chats.translationContactsForAnchors(entry.id,[hash]).every(id=>id===scope.contactId));
  const reidentifiable=contactReidentifiable(entry,scope.contactId,[...scope.anchors,...draftAnchors]);
  entry.confirmedBinding={token,draftId,contactId:scope.contactId,reidentifiable};
  return {status:'verified',phoneLast4:entry.chat.phone?.slice(-4) || null,reidentifiable};
}
function assertDraftRecipient(entry,draft,contactId) {
  const priorContacts=[...new Set(chats.translationContactsForAnchors(entry.id,draft.anchors)
    .map(id=>id===entry.settingsAlias && contactId ? contactId : id))];
  if (priorContacts.length>1 || (contactId && priorContacts.some(id=>id!==contactId))) {
    throw new Error('这份草稿已有其他会话编号，请返回原联系人后再恢复。');
  }
}
function visibleRowChat(entry,{chatId,messageId,direction}) {
  const parsed=parseMessageId(messageId);
  if (!parsed || !validChatId(parsed.chatId) || parsed.outgoing!==(direction==='history')) return null;
  if (!chatId || parsed.chatId===chatId) return parsed.chatId;
  const sameContact = chats.canonicalContactId(entry.id,parsed.chatId)===chats.canonicalContactId(entry.id,chatId);
  return sameContact ? parsed.chatId : null;
}
function findKnownPolicyPair(accountId,candidates) {
  if (!Array.isArray(candidates) || candidates.length!==2 || !candidates.every(validChatId)) return null;
  const phone = candidates.find(id=>id.endsWith('@c.us'));
  const lid = candidates.find(id=>id.endsWith('@lid'));
  return phone && lid && chats.canonicalContactId(accountId,lid)===phone ? phone+'|'+lid : null;
}
function localSaveKey(parts) { return createHash('sha256').update(JSON.stringify(parts)).digest('hex'); }
const normalizedOutgoing = value => value.replace(/\r\n/g,'\n').normalize();
function originalSaveKey(accountId, chatId, messageId, text) {
  return localSaveKey(['original',accountId,chatId,messageId,normalizedOutgoing(text)]);
}
function pendingSentDraft(entry, messageId, text) {
  const normalized=normalizedOutgoing(text);
  for (const pending of entry.originalTracking.values()) {
    if (pending.text!==normalized || pending.oldMessageIds.has(messageId)) continue;
    if (pending.viewToken===entry.viewToken) return true;
    if (!pending.contactId || !entry.verifiedViewId || chats.canonicalContactId(entry.id,pending.contactId)!==entry.verifiedViewId) continue;
    const row=parseMessageId(messageId);
    if (!messageId || (row?.outgoing && validChatId(row.chatId) &&
        chats.canonicalContactId(entry.id,row.chatId)===entry.verifiedViewId)) return true;
  }
  return false;
}
function displaySaveKey(accountId,direction,text,target) {
  return localSaveKey(['display',accountId,direction,text.replace(/\r\n/g,'\n').trim(),target]);
}
function processLocalSaves(finalAttempt=false) {
  saveTimer=null;
  const now=Date.now();
  for (const [key,task] of pendingSaves) {
    if (!finalAttempt && task.due>now) continue;
    try {
      task.write();
      pendingSaves.delete(key);
    } catch {
      if (task.failures===0) countDiagnostic('saveFailures');
      task.failures++;
      task.due=task.failures<4 ? now+[550,2000,6500][task.failures-1] : Infinity;
    }
  }
  if (!finalAttempt) scheduleLocalSaves();
  queueDiagnostics();
}
function scheduleLocalSaves() {
  clearTimeout(saveTimer);
  const next=Math.min(...Array.from(pendingSaves.values(),task=>task.due));
  if (Number.isFinite(next)) {
    saveTimer=setTimeout(processLocalSaves,Math.max(0,next-Date.now()));
    saveTimer.unref();
  }
}
function saveLocal(key,text,write,defer=false) {
  if (pendingSaves.has(key)) return false;
  if (!defer) {
    try { write(); return true; }
    catch { countDiagnostic('saveFailures'); }
  }
  if (pendingSaves.size>=pendingSaveLimit) {
    // Make immediate saves visible to diagnostics, and leave still-readable legacy data alone.
    if (defer) return false;
    const inactive=[...pendingSaves].find(([,task])=>!Number.isFinite(task.due));
    if (!inactive) return false;
    pendingSaves.delete(inactive[0]);
  }
  pendingSaves.set(key,{text,write,failures:defer?0:1,due:Date.now()+(defer?80:550)});
  scheduleLocalSaves();
  queueDiagnostics();
  return false;
}
function activeLegacyContexts(entry,policy,direction,target) {
  const base=chats.getSettings(entry.id,null,legacyPreferences());
  const routes=['default',...modelRoutes.list().map(route=>route.id)];
  const contexts=new Set();
  for (const candidate of [policy,base]) {
    if (direction==='receive'&&candidate.receiveLang!==target) continue;
    for (const id of new Set([candidate.routeId,...routes])) {
      const connection=modelConnection(id);
      if (connection?.endpoint&&connection.model) contexts.add(cacheContext({...candidate,routeId:id},connection,direction));
    }
  }
  return contexts;
}
function readSpec(entry,message) {
  const {direction,messageId,text}=message;
  if(!['receive','history'].includes(direction))throw new Error('消息翻译方向无效。');
  C.validateTranslation({text,direction:'receive'});
  const rowChatId=visibleRowChat(entry,message);
  const policy=translationPolicy(entry);
  const target=direction==='history'?'zh-CN':policy.receiveLang;
  return {direction,messageId,text,rowChatId,policy,target};
}
function saveDisplay(entry,spec,value,defer=false) {
  const {rowChatId,messageId,direction,text,target}=spec;
  return saveLocal(displaySaveKey(entry.id,direction,text,target),value,
    ()=>chats.putDisplayTranslation(entry.id,rowChatId,messageId,direction,text,target,value),defer);
}
function findVisibleTranslation(entry,spec) {
  const {direction,messageId,text,rowChatId,policy,target}=spec;
  let originalUnavailable=false;
  if (direction==='history'&&rowChatId) {
    const pending=pendingSaves.get(originalSaveKey(entry.id,rowChatId,messageId,text));
    let original=pending?.text;
    if (!original) {
      try { original=chats.getSentDraft(entry.id,rowChatId,messageId,text); }
      catch { originalUnavailable=true; }
    }
    original ||= chats.getOriginal(entry.id,rowChatId,messageId,text);
    if(original)return {text:original,cached:true,original:true,saved:!pending};
  }
  if (direction==='history' && pendingSentDraft(entry,messageId,text)) return {pendingOriginal:true};
  if (originalUnavailable) return {unavailable:true};
  let stored, unavailable=false;
  try { stored=chats.getDisplayTranslation(entry.id,rowChatId,messageId,direction,text,target); }
  catch { unavailable=true; }
  if (stored) return {text:stored,cached:true};
  const pending=pendingSaves.get(displaySaveKey(entry.id,direction,text,target));
  if (pending) return {text:pending.text,cached:true,saved:pending.failures===0};
  for (const context of activeLegacyContexts(entry,policy,direction,target)) {
    const stable=rowChatId?chats.getTranslation(entry.id,rowChatId,messageId,context,text):null;
    const older=stable||chats.getTextTranslation(entry.id,context,text);
    if (older) {
      saveDisplay(entry,spec,older,true);
      return {text:older,cached:true};
    }
  }
  return unavailable?{unavailable:true}:null;
}
function guardOutgoing(policy, text) {
  if (!policy.blockChinese || ['zh-CN','zh-TW','ja','ko'].includes(policy.sendLang)) return;
  const simplified = text.replace(/https?:\/\/\S+/gi,'');
  if (/\p{Script=Han}/u.test(simplified)) throw new Error('译文仍有中文，请核对后重试。草稿已保留。');
}
async function compareModelRoutes(ids) {
  if(modelComparisonRunning)throw new Error('模型对比正在运行。');
  if(!Array.isArray(ids)||ids.length!==2||ids[0]===ids[1]||ids.some(id=>typeof id!=='string'))throw new Error('请选择两个不同的已保存连接。');
  const connections=ids.map(modelConnection);
  if(connections.some(connection=>!connection||!publicSettings(connection).configured))throw new Error('请选择两个已配置的连接。');
  const samples=[
    {text:'您好，请问明天方便收件吗？',direction:'send',source:'zh-CN'},
    {text:'Baik, pesanan sudah siap.',direction:'receive',source:'id'}
  ];
  modelComparisonRunning=true;
  try {
    const results=[];
    for(const [index,connection] of connections.entries()){
      const id=ids[index];
      const translations=[];
      for(const {text,direction,source} of samples){
        try {
          const result=await model.translate({text,direction},{
            connection:{...connection,receiveLang:'zh-CN',sendLang:'id'},source,scope:`comparison:${id}`,bypassCache:true
          });
          translations.push({text:result.text,apiMs:result.apiMs,queueMs:result.queueMs});
        } catch(error){ translations.push({error:error.message}); }
      }
      results.push({id,translations});
    }
    return results;
  } finally { modelComparisonRunning=false; }
}
ipcMain.on('notifications:signal', (event, signal) => {
  try {
    if(closing || !win || win.webContents.isDestroyed())return;
    const entry = trustedEntry(event); const config = notificationPreferences.snapshot();
    if(!alertGate.accept(entry.id,signal,config,entry.platform))return;
    const foreground = entry.id === store.snapshot().activeId && !overlayOpen && win.isFocused() && !win.isMinimized();
    if(!foreground)entry.newMessages = Math.min(99,entry.newMessages+1);
    lastAlert = {accountId:entry.id,accountName:entry.name,platform:entry.platform,at:Date.now()};
    win.webContents.send('notifications:alert',{...lastAlert,volume:config.volume,quiet:qa});
    if(!qa && !win.isFocused())win.flashFrame(true);
    broadcast();
  } catch { /* Ignore untrusted frames and stale pages. No privileged response is exposed. */ }
});
ipcMain.handle('translation:request', async (event, message) => {
  try {
    const entry = trustedEntry(event);
    if (entry.platform !== 'whatsapp') throw new Error('当前平台只提供登录和浏览。');
    if (message?.type === 'getPublicSettings') return ok(entrySettings(entry));
    if (message?.type === 'chatContext') {
      const viewToken=validViewToken(message.viewToken)?message.viewToken:null;
      if (viewToken) markWhatsAppReady(entry);
      const id=validChatId(message.chatId)?message.chatId:null;
      const ids=Array.isArray(message.chatIds)?[...new Set(message.chatIds.slice(0,12).filter(validChatId))].sort():[];
      const stableIds=id?[id]:ids;
      const name=cleanText(message.name,140);
      const headerScope=validViewToken(message.headerScope)?message.headerScope:null;
      const selectionScope=validViewToken(message.selectionScope)?message.selectionScope:null;
      const hasNativeDomId = message.hasNativeDomId === true;
      const selectedHasId = message.selectedHasId === true;
      const sameView=Boolean(viewToken && viewToken===entry.viewToken && headerScope && headerScope===entry.customerHeaderScope &&
        (selectionScope===entry.customerSelectionScope || (!entry.selectedHasId && !selectedHasId)) && entry.chat?.name===name);
      if (!sameView) resetContactBinding(entry);
      const identity = resolvePolicyIdentity(entry.id,message,sameView?entry.verifiedViewId:null);
      const {reportedId:reportedSettingsId,reportedAlias,canonicalId,settingsId,alias,conflict,anchors,trustedAnchors,observed}=identity;
      const knownPolicyPair = reportedSettingsId ? null :
        findKnownPolicyPair(entry.id,message.candidatePair) ?? findKnownPolicyPair(entry.id,ids);
      const confirmedInDetails = message.detailsConfirmed===true && Boolean(settingsId?.endsWith('@c.us'));
      const phoneId=settingsId?.endsWith('@c.us') ? settingsId : id;
      const phone=phoneId?.endsWith('@c.us')&&/^\d{6,18}@/.test(phoneId)?'+'+phoneId.split('@')[0]:'';
      const next=viewToken && (name||id||settingsId||headerScope)?{id,name,phone,settingsId,group:stableIds.some(chatId=>chatId.endsWith('@g.us'))||message.isGroup===true,accountId:entry.id}:null;
      const previousDraftId=entry.pendingDraftId;
      const previousReidentifiable=contactReidentifiable(entry);
      if (next && !conflict && !entry.pendingDraftId) {
        const drafts=chats.translationDraftsForAnchors(entry.id,anchors);
        if (drafts.length===1) entry.pendingDraftId=drafts[0];
      }
      const coreViewChanged=viewToken!==entry.viewToken || headerScope!==entry.customerHeaderScope ||
          reportedSettingsId!==entry.reportedSettingsId || reportedAlias!==entry.reportedAlias || alias!==entry.settingsAlias ||
          hasNativeDomId!==entry.hasNativeDomId || selectedHasId!==entry.selectedHasId ||
          confirmedInDetails!==entry.confirmedInDetails || conflict!==entry.identityConflict || canonicalId!==entry.verifiedViewId ||
          JSON.stringify(next)!==JSON.stringify(entry.chat) || JSON.stringify(stableIds)!==JSON.stringify(entry.chatIds);
      const selectionOnlyChanged = !coreViewChanged && selectionScope!==entry.customerSelectionScope;
      const viewChanged = coreViewChanged || (selectionOnlyChanged && selectedHasId);
      if (selectionOnlyChanged && !selectedHasId) {
        entry.customerSelectionScope = selectionScope;
      }
      if(viewChanged){
        if (memoSelection?.accountId===entry.id && memoSelection.viewToken!==viewToken) memoSelection=null;
        if (conflict) entry.confirmedBinding=null;
        entry.customerHeaderScope=headerScope;
        entry.customerSelectionScope=selectionScope;
        entry.reportedSettingsId=reportedSettingsId;
        entry.reportedAlias=reportedAlias;
        entry.hasNativeDomId=hasNativeDomId;
        entry.selectedHasId=selectedHasId;
        entry.confirmedInDetails=confirmedInDetails;
        entry.identityConflict=conflict;
        entry.verifiedViewId=canonicalId;
        entry.chat=next; entry.chatIds=stableIds; entry.settingsAlias=alias; entry.viewToken=viewToken; invalidateTranslation(entry);
        if (settingsId && alias) {
          try { chats.observeContact(entry.id,settingsId,alias); }
          catch { notice(entry,'联系人编号关联暂未保存。',true); }
        }
      }
      entry.trustedAnchors=trustedAnchors;
      const established = Boolean(reportedSettingsId || (canonicalId && observed.length===1 && observed[0]===canonicalId));
      if (next && !conflict && established && canTranslate(entry) && (viewChanged || !arraysEqual(anchors,entry.messageAnchors))) {
        try {
          chats.rememberTranslationAnchors(entry.id,settingsId,alias,trustedAnchors,{allowKnownContact:confirmedInDetails || Boolean(currentCustomer(customerScope(entry)))});
        } catch { notice(entry,'本地会话编号记录暂未更新。可在翻译设置重新保存。',true); }
      }
      entry.messageAnchors=anchors;
      const reidentifiableChanged=contactReidentifiable(entry)!==previousReidentifiable;
      if ((viewChanged || previousDraftId!==entry.pendingDraftId || reidentifiableChanged) && entry.id===store.snapshot().activeId) broadcast();
      return ok({settings:entrySettings(entry),customer:customerHeader(entry),knownPolicyPair});
    }
    if (message?.type === 'contactConfirmationResult') {
      const probe=entry.bindingProbe;
      if (probe?.id===message.probeId && probe.token===message.viewToken) {
        probe.finish(['verified','unavailable','view-changed','not-supported','identity-conflict','profile-not-found','phone-not-found','profile-owner-unconfirmed'].includes(message.reason)?message.reason:'unavailable');
      }
      return ok();
    }
    if (message?.type === 'uiStatus') { notice(entry, message.text || '', message.error); return { ok: true, data: {} }; }
    if (message?.type === 'sessionReady') { markWhatsAppReady(entry); keeper.flushSoon(entry.id); return { ok: true, data: {} }; }
    if (!canTranslate(entry)) throw new Error('账号已切换或设置已打开，本次操作已取消。');
    if (message?.type === 'openTranslation') return ok(setDrawer('translation'));
    if (message?.type === 'observeCustomerDate') {
      if (!validDate(message.date) || message.date<'2009-01-01' || message.date>shanghaiDate()) throw new Error('消息日期无效。');
      const scope = await requireCustomerView(entry,message.viewToken);
      if (!scope.contactId) return ok();
      if (chats.observeContact(entry.id,entry.chat.settingsId,entry.settingsAlias,message.date)) {
        if (scope.anchors.length) {
          try { chats.rememberTranslationAnchors(entry.id,entry.chat.settingsId,entry.settingsAlias,scope.anchors,{allowKnownContact:true}); } catch {}
        }
        announceCustomer(entry);
        broadcast();
      }
      return ok();
    }
    if (message?.type === 'openCustomer' || message?.type === 'openCustomerMemo') {
      const scope = await requireCustomerView(entry,message.viewToken);
      notesOpenId=randomUUID();
      noteTab=message.type==='openCustomerMemo' ? 'memo' : 'info';
      noteFocus=noteTab==='info' && message.focusDate===true ? 'startDate' : null;
      memoSelection=null;
      if (noteTab==='memo') {
        const text=cleanText(message.text,2000);
        if (!text) throw new Error('请先选中一条消息的文字。');
        memoSelection={accountId:scope.accountId,viewToken:scope.viewToken,text,requestId:notesOpenId};
      }
      return ok(setDrawer('notes'));
    }
    if (message?.type === 'outgoingOriginal') {
      assertReadView(entry,message);
      const rowChatId=visibleRowChat(entry,{...message,direction:'history'});
      const original=rowChatId?(chats.getSentDraft(entry.id,rowChatId,message.messageId,message.text) ||
        chats.getOriginal(entry.id,rowChatId,message.messageId,message.text)):null;
      return ok(original?{text:original}:null);
    }
    if (message?.type === 'lookupMessages') {
      assertReadView(entry,message);
      if(!Array.isArray(message.rows)||message.rows.length>60)throw new Error('可见消息读取请求无效。');
      const rows=message.rows.map(row=>{
        const requested={chatId:message.chatId,messageId:row?.messageId,text:row?.text,direction:row?.direction};
        try { return findVisibleTranslation(entry,readSpec(entry,requested)); }
        catch { return {unavailable:true}; }
      });
      const hits=rows.filter(row=>row?.cached).length;
      if(hits)countDiagnostic('cacheHits',hits);
      return ok({rows});
    }
    if (message?.type === 'messageTranslation') {
      assertReadView(entry,message);
      const spec=readSpec(entry,message);
      if(!spec.policy.autoReceive || (!message.manual && entry.chat?.group && !spec.policy.autoGroups)) {
        throw new Error('接收翻译已关闭。');
      }
      const cached=findVisibleTranslation(entry,spec);
      if(cached?.unavailable)throw new Error('本机译文暂时无法读取，请重新查找。');
      if(cached){countDiagnostic('cacheHits');return ok(cached);}
      const {signal}=entry.readWork;
      const result=await translateFor(entry,message,spec.policy,signal);
      assertReadView(entry,message);
      if(signal.aborted)throw new Error('翻译设置已变更。');
      const saved=!closing&&saveDisplay(entry,spec,result.text);
      if(!saved)notice(entry,'译文已生成，本机记录暂未保存。请查看翻译诊断。',true);
      return ok({...result,saved});
    }
    if (message?.type === 'prepareSend' || message?.type === 'prepareOriginal') {
      const preparingAt=performance.now();
      assertReadView(entry,message);
      requireSendPolicy(entry);
      const validated = C.validateTranslation({ text: message.text, direction: 'send' });
      const expected = await entry.editor.snapshot(validated.text);
      assertReadView(entry,message);
      if((expected.chatId??null)!==(message.chatId??null) || expected.root!==message.viewToken ||
          expected.settingsId!==entry.reportedSettingsId || expected.settingsAlias!==entry.reportedAlias ||
          expected.headerScope!==entry.customerHeaderScope || !sameSelectionScope(entry, expected))throw new Error('聊天已切换，请重新发送。');
      matchingIdentity(entry,expected);
      const policy=requireSendPolicy(entry);
      if(!policy.sendEnabled)throw new Error('发送翻译已关闭，请直接发送原文。');
      const originalOnly = message.type === 'prepareOriginal';
      if(originalOnly && entry.chat?.settingsId)throw new Error('联系人规则已就绪，请重新发送。');
      const modelStarted=performance.now();
      const result=originalOnly ? {text:validated.text} : await translateFor(entry,{direction:'send',text:validated.text},policy,entry.sendWork.signal);
      const modelMs=performance.now()-modelStarted;
      if(!originalOnly)guardOutgoing(policy,result.text);
      if (expected.revision !== entry.revision() || !canTranslate(entry)) throw new Error('账号、聊天或设置已改变，请重新发送。');
      const preserveOriginal = !originalOnly && !['zh-CN','zh-TW'].includes(policy.sendLang) &&
        ['auto','zh-CN','zh-TW'].includes(policy.sendSource) && /\p{Script=Han}/u.test(validated.text);
      const ticket=entry.editor.issue(expected,result.text,{preserveOriginal});
      if(entry.sendSampleTimes.size>=20)entry.sendSampleTimes.delete(entry.sendSampleTimes.keys().next().value);
      entry.sendSampleTimes.set(ticket,{
        modelMs, queueMs:result.queueMs??0, apiMs:result.apiMs??0, cached:result.cached===true,
        translated:!originalOnly, prepareMs:Math.round(performance.now()-preparingAt)
      });
      return ok({text:result.text,ticket});
    }
    if (message?.type === 'prepareMediaCaption') {
      assertReadView(entry,message);
      requireSendPolicy(entry);
      await requireCustomerView(entry,message.viewToken);
      const expected=await entry.editor.snapshotMedia();
      assertReadView(entry,message);
      await requireCustomerView(entry,message.viewToken);
      if (expected.scope.root!==message.viewToken || expected.scope.chatId!==entry.chat?.id ||
          expected.scope.headerScope!==entry.customerHeaderScope || !sameSelectionScope(entry, expected.scope) ||
          expected.scope.settingsId!==entry.reportedSettingsId || expected.scope.settingsAlias!==entry.reportedAlias) {
        throw new Error('当前图片预览的会话已变化，图片和配文已保留。');
      }
      const policy=requireSendPolicy(entry);
      if (!policy.sendEnabled) throw new Error('当前规则已改为原文发送，请重新点击发送。');
      const signal=entry.sendWork.signal;
      const outputs=[];
      for (const caption of expected.captions) {
        if (signal.aborted || expected.revision!==entry.revision()) throw new Error('聊天或规则已变化，图片和配文已保留。');
        if (!caption.trim()) { outputs.push(caption); continue; }
        const {text}=C.validateTranslation({text:caption,direction:'send'});
        const translated=await translateFor(entry,{text,direction:'send'},policy,signal);
        guardOutgoing(policy,translated.text);
        outputs.push(translated.text);
      }
      assertReadView(entry,message);
      await requireCustomerView(entry,message.viewToken);
      requireSendPolicy(entry);
      if (signal.aborted || expected.revision!==entry.revision()) throw new Error('聊天或规则已变化，图片和配文已保留。');
      return ok({ticket:entry.editor.issueMedia(expected,outputs),previewId:expected.previewId,outputs,hasCaption:expected.captions.some(caption=>caption.trim())});
    }
    if (message?.type === 'commitMediaCaption' && typeof message.ticket==='string') {
      assertReadView(entry,message);
      await requireCustomerView(entry,message.viewToken);
      if (!requireSendPolicy(entry).sendEnabled) throw new Error('发送规则已变化，图片和配文已保留。');
      return ok(await entry.editor.commitMedia(message.ticket));
    }
    if (message?.type === 'commitSend' && typeof message.ticket === 'string') {
      assertReadView(entry,message);
      await requireCustomerView(entry,message.viewToken);
      requireSendPolicy(entry);
      const sample=entry.sendSampleTimes.get(message.ticket);
      entry.sendSampleTimes?.delete(message.ticket);
      const result=await entry.editor.commit(message.ticket);
      if(sample&&result.timings){
        entry.lastSendTiming={
          queueMs:sample.queueMs, apiMs:sample.apiMs, cached:sample.cached, translated:sample.translated,
          submitMs:result.timings.totalMs, totalMs:sample.prepareMs+result.timings.totalMs, submitted:result.submitted
        };
        if(qa && result.submitted){
          qaSendSamples.push({modelMs:sample.modelMs,...result.timings});
          if(qaSendSamples.length>30)qaSendSamples.shift();
        }
        if(entry.id===store.snapshot().activeId)broadcast();
      }
      return ok(result);
    }
    if (message?.type === 'sendGateReady' && typeof message.ticket === 'string') { entry.editor.acknowledge(message.ticket); return { ok: true, data: {} }; }
    if (message?.type === 'copyText' && typeof message.text === 'string' && message.text.length <= 24000) { clipboard.writeText(message.text); return { ok: true, data: {} }; }
    throw new Error('不支持的聊天操作。');
  } catch (error) {
    return { ok:false, error:error.message || '操作失败。', retryable:error.retryable===true, retryAfterMs:error.retryAfterMs };
  }
});
ipcMain.handle('app:request', async (event, message) => {
  try {
    if (!allowedShell(event)) throw new Error('无效的设置请求来源。');
    if (message?.type === 'getState') return { ok: true, data: stateForShell() };
    if (qa && message?.type === 'qaSendTimings') return ok({samples:qaSendSamples});
    if (message?.type === 'setDrawer') return ok(setDrawer(message.drawer??null));
    if (message?.type === 'verifyTranslationContact' && message.scope==='contact') {
      const {entry}=await requireTranslationScope(message);
      const token=entry.viewToken;
      const reason=await probeContactDetails(entry,token);
      if (!canTranslate(entry) || entry.viewToken!==token) throw new Error('聊天已切换，草稿已保留。');
      const status=reason==='verified' && !translationPolicy(entry).requiresSendDecision ? 'verified' : 'unavailable';
      return ok({...stateForShell(),bindingResult:{status,reason:reason==='verified'&&status!=='verified'?'identity-unlinked':reason,phoneLast4:entry.chat?.phone?.slice(-4)||null}});
    }
    if (['beginTranslationOverride','restoreTranslationDraft','confirmTranslationContact','bindTranslationOverride'].includes(message?.type)) {
      const {entry,anchors}=await requireTranslationScope(message);
      if (message.scope!=='contact') throw new Error('请选择当前联系人。');
      const previous=translationPolicy(entry);
      const draftId=entry.pendingDraftId;
      if (message.type==='confirmTranslationContact') {
        const bindingResult=await confirmPendingContact(entry);
        return ok({...stateForShell(),bindingResult});
      }
      if (message.type==='beginTranslationOverride' && !previous.independent && !draftId) {
        const snapshot=validatePolicy(previous);
        if (message.contactId) chats.updateContactPolicy(entry.id,message.contactId,entry.settingsAlias,snapshot,legacyPreferences(),{anchors});
        else {
          entry.pendingDraftId=chats.saveTranslationDraft(entry.id,null,entry.chat.name,anchors,snapshot);
          entry.pendingDraftCreatedInView=entry.viewToken;
        }
      }
      if (message.type==='restoreTranslationDraft') {
        const draft=chats.translationDraft(entry.id,message.draftId);
        if (!draft) throw new Error('未找到这份待绑定草稿。');
        assertDraftRecipient(entry,draft,entry.verifiedViewId);
        const candidates=chats.translationDraftsForAnchors(entry.id,anchors);
        if (candidates.length && !candidates.includes(message.draftId)) throw new Error('当前聊天匹配到另一份已保存草稿。');
        entry.pendingDraftId=message.draftId;
        entry.pendingDraftCreatedInView=null;
        entry.confirmedBinding=null;
      }
      if (message.type==='bindTranslationOverride') {
        const draft=chats.translationDraft(entry.id,draftId);
        const proof=entry.confirmedBinding;
        if (!draft || message.draftId!==draftId || proof?.draftId!==draftId || proof.token!==entry.viewToken ||
            proof.contactId!==entry.verifiedViewId || !message.contactId) throw new Error('请先核实当前联系人的会话编号。');
        const sameProvenView=entry.confirmedInDetails && entry.pendingDraftCreatedInView===entry.viewToken;
        if (!sameProvenView) assertDraftRecipient(entry,draft,proof.contactId);
        const draftAnchors=draft.anchors.filter(hash=>chats.translationContactsForAnchors(entry.id,[hash]).every(id=>id===proof.contactId));
        const verifiedAnchors=[...new Set([...anchors,...draftAnchors])].slice(0,64);
        const reidentifiable=contactReidentifiable(entry,message.contactId,verifiedAnchors);
        chats.updateContactPolicy(entry.id,message.contactId,entry.settingsAlias,draft.settings,legacyPreferences(),
          {anchors:verifiedAnchors,draftId,reuseDraftAnchors:false});
        resetContactBinding(entry);
        applyPolicyChange(entry,previous);
        return ok({...stateForShell(),bindingReidentifiable:reidentifiable});
      }
      applyPolicyChange(entry,previous);
      return ok(stateForShell());
    }
    if (message?.type === 'setTranslationSwitch' || message?.type === 'clearTranslationOverride' || (message?.type === 'saveTranslation' && message.scope)) {
      const {entry,anchors}=await requireTranslationScope(message);
      const previous=translationPolicy(entry);
      const draftId=entry.pendingDraftId;
      const draft=draftId?chats.translationDraft(entry.id,draftId):null;
      if (message.type==='clearTranslationOverride') {
        if (message.scope!=='contact') throw new Error('请选择当前联系人。');
        if (message.contactId) chats.updateContactPolicy(entry.id,message.contactId,entry.settingsAlias,null,legacyPreferences(),{draftId:draft?draftId:null});
        else if (draft) chats.removeTranslationDraft(entry.id,draftId);
        resetContactBinding(entry);
      } else {
        let changes=message.settings;
        if (message.type==='setTranslationSwitch') {
          const switches=Object.entries(message.changes??{});
          const liveFields=['autoReceive','sendEnabled','sendSource','sendLang','receiveSource','receiveLang'];
          if (!switches.length||switches.some(([key])=>!liveFields.includes(key))) throw new Error('翻译开关或语言字段无效。');
          changes=Object.fromEntries(switches);
        } else if (Object.hasOwn(changes ?? {},'routeId') && !modelConnection(changes.routeId)) throw new Error('请选择可用的模型线路。');
        const editing=message.scope==='account'?chats.getSettings(entry.id,null,legacyPreferences()):(draft?.settings ?? previous);
        const applied=validatePolicy(changes,editing);
        const explicit=Object.keys(applied).filter(key=>Object.hasOwn(changes,key) &&
          (message.type==='setTranslationSwitch' || editing[key]!==applied[key]));
        const overrides=Object.fromEntries(explicit.map(key=>[key,applied[key]]));
        if (message.scope==='account') {
          chats.saveSettings(entry.id,null,{...changes,independent:false},legacyPreferences());
        } else if (draft || !message.contactId) {
          if (explicit.length) {
            entry.pendingDraftId=chats.saveTranslationDraft(entry.id,draftId,entry.chat.name,anchors,applied);
            if (!draft) entry.pendingDraftCreatedInView=entry.viewToken;
          }
        } else if (explicit.length) {
          chats.updateContactPolicy(entry.id,message.contactId,entry.settingsAlias,previous.independent?overrides:applied,legacyPreferences(),{anchors});
        }
      }
      applyPolicyChange(entry,previous);
      return ok(stateForShell());
    }
    if (qa && message?.type === 'saveTranslation') {
      const entry=await requireActiveChat(message,false);
      const preferences=message.settings;
      if(message.chatId&&translationPolicy(entry).independent&&preferences?.independent===false){
        chats.clearOverride(entry.id,message.chatId,legacyPreferences());
      }else{
        if(!modelConnection(preferences?.routeId))throw new Error('请选择可用的模型线路。');
        chats.saveSettings(entry.id,message.chatId??null,preferences,legacyPreferences());
      }
      changeActivation(entry); broadcast(); return ok(stateForShell());
    }
    if (message?.type === 'saveCustomer' || message?.type === 'addMemo') {
      const entry=activeEntry();
      const scope=await requireCustomerView(entry,message.viewToken);
      if (!scope.contactId || scope.contactId!==message.contactId || scope.accountId!==message.accountId) {
        throw new Error('尚未确认当前联系人，草稿已保留。');
      }
      if(message.type==='addMemo')chats.addMemo(entry.id,entry.chat.settingsId,message.text,entry.settingsAlias);
      else chats.saveContact(entry.id,entry.chat.settingsId,message.customer,entry.settingsAlias);
      if (scope.anchors.length) {
        try { chats.rememberTranslationAnchors(entry.id,entry.chat.settingsId,entry.settingsAlias,scope.anchors,{allowKnownContact:true}); } catch {}
      }
      announceCustomer(entry);
      broadcast(); return ok(stateForShell());
    }
    if (message?.type === 'saveQuickReply' || message?.type === 'deleteQuickReply') {
      const entry=activeEntry();
      if(!canTranslate(entry)||entry.id!==message.accountId)throw new Error('账号已切换，请重新打开快捷回复。');
      if(message.type==='saveQuickReply')chats.saveQuickReply(entry.id,{id:message.id,title:message.title,text:message.text});
      else chats.removeQuickReply(entry.id,message.id);
      broadcast(); return ok(stateForShell());
    }
    if (message?.type === 'insertQuickReply') {
      const entry=await requireActiveChat(message);
      const reply=chats.getQuickReplies(entry.id).find(item=>item.id===message.id);
      if(!reply)throw new Error('快捷回复不存在。');
      entry.view.webContents.send('translation:toolbar-action',{action:'insertReply',text:reply.text,chatId:message.chatId});
      return ok();
    }
    if (message?.type === 'saveModelRoute' || message?.type === 'deleteModelRoute') {
      if(message.type==='saveModelRoute')modelRoutes.save(message);
      else modelRoutes.remove(message.id);
      configurationVersion++; model.invalidate();
      for(const entry of entries.values()){entry.editor?.invalidate();announce(entry);}
      broadcast(); return ok(stateForShell());
    }
    if (message?.type === 'setNotificationSettings') { notificationPreferences.save(message.settings); broadcast(); return {ok:true,data:stateForShell()}; }
    if (message?.type === 'notificationAudioStatus') { audioError = message.error ? '声音播放失败，请检查音量后点击试听重试。' : null; broadcast(); return {ok:true,data:{}}; }
    if (message?.type === 'getSettings') return ok({ ...settings, apiKey:'', hasApiKey:Boolean(settings.apiKey), languages:C.LANGUAGES,version:app.getVersion() });
    if (message?.type === 'saveSettings') {
      const incoming=message.settings;
      const keepKey=C.parseEndpoint(incoming?.endpoint).endpoint===settings.endpoint;
      saveSettings(validateSettings({...settings,...incoming,apiKey:incoming?.apiKey || (keepKey?settings.apiKey:'')}));
      return ok(stateForShell());
    }
    if (message?.type === 'testModel') {
      const connection=modelConnection(message.id||'default');
      if(!connection)throw new Error('模型线路不存在。');
      return ok(await model.translate({text:'Hello, thank you for your message.',direction:'receive'},{
        connection:{...connection,receiveLang:'zh-CN',sendLang:'en'},scope:message.id||'default',bypassCache:true
      }));
    }
    if (message?.type === 'compareModels') return ok(await compareModelRoutes(message.ids));
    if (message?.type === 'setOverlay') return { ok: true, data: setOverlay(message.open === true) };
    if (message?.type === 'activateAccount') return { ok: true, data: activate(message.id) };
    if (message?.type === 'restoreAccount') return ok(activate(message.id,true));
    if (message?.type === 'closeAccount' || message?.type === 'removeAccount') return ok(await closeAccount(message.id,message.type==='removeAccount'));
    if (message?.type === 'addAccount') { const account = store.add(message.platform, message.name); return { ok: true, data: activate(account.id) }; }
    if (message?.type === 'renameAccount') { store.rename(message.id, message.name); const entry = entries.get(message.id); if (entry) entry.name = message.name.trim(); broadcast(); return { ok: true, data: stateForShell() }; }
    if (message?.type === 'reloadChat') { const entry = activeEntry(); if(!entry)throw new Error('请先打开一个账号。'); recovery.reset(entry.id); clearLoadTimers(entry); invalidateTranslation(entry); entry.navigationFailed = false; entry.loading = true; entry.loaded = false; entry.appReady = false; entry.slowNoticeShown = false; entry.notice = { text: '', error: false }; armLoadWatch(entry); entry.view.webContents.reload(); broadcast(); return { ok: true, data: {} }; }
    if (message?.type === 'networkOnline') { if (!closing) recovery.retryFailed(); return { ok: true, data: {} }; }
    if (message?.type === 'previewTranslation') {
      const entry = activeEntry();
      if (!canTranslate(entry)) throw new Error('请先切换到 WhatsApp 账号并关闭设置。');
      if (!entry.chat || !entry.viewToken) throw new Error('请先打开一段 WhatsApp 聊天。');
      const policy=requireSendPolicy(entry);
      if (!policy.sendEnabled) throw new Error('发送翻译已关闭。');
      entry.view.webContents.send('translation:toolbar-action', { action: 'preview' });
      return ok({});
    }
    if (qa && message?.type === 'qaAccountInfo') return { ok: true, data: [...entries.values()].map(entry => ({ id: entry.id, platform: entry.platform, partition: partitionFor(entry), attached: entry.attached, revision: entry.revision(), bounds: entry.view.getBounds(), audioMuted:entry.view.webContents.isAudioMuted() })) };
    if (qa && message?.type === 'qaFlush') { for (const entry of entries.values()) { await entry.view.webContents.session.cookies.flushStore(); entry.view.webContents.session.flushStorageData(); } return { ok: true, data: {} }; }
    if (qa && message?.type === 'qaCustomerTime' && Number.isFinite(message.at)) { qaCustomerTime=message.at; refreshCustomerDay(); return ok(stateForShell()); }
    if (qa && message?.type === 'qaQuit') { setTimeout(() => app.quit(), 100); return { ok: true, data: {} }; }
    if (qa && message?.type === 'qaCapture') { const image = await win.capturePage(undefined, { stayHidden: true, stayAwake: true }); return { ok: true, data: { image: image.toPNG().toString('base64') } }; }
    throw new Error('不支持的设置操作。');
  } catch (error) { return { ok: false, error: error.message || '操作失败。' }; }
});
async function createWindow() {
  const profile=app.getPath('userData');
  loadSettings();
  store=createAccountStore(path.join(profile,'accounts.json'));
  notificationPreferences=createNotificationPreferences(path.join(profile,'notification-settings.json'));
  modelRoutes=createModelRoutes(path.join(profile,'model-routes.enc'),safeStorage);
  chats=createChatStore(path.join(profile,'chat-records.enc'),{codec:{
    encode:value=>safeStorage.encryptString(value),decode:bytes=>safeStorage.decryptString(bytes)
  }});
  Menu.setApplicationMenu(null);
  const resources = { '/shell.html': 'shell.html', '/shell.js': 'shell.js', '/shell.css': 'shell.css', '/message-sounds.js':'message-sounds.js',
    '/account-cat.png':'account-cat.png', '/brand-dog.png':'brand-dog.png' };
  protocol.handle('localapp', request => { const url = new URL(request.url); const file = url.hostname === 'ui' ? resources[url.pathname] : null; return file ? net.fetch(pathToFileURL(path.join(__dirname, file)).href) : new Response('Not found', { status: 404 }); });
  win = new BrowserWindow({ width: 1380, height: 920, minWidth: 1000, minHeight: 680, title: '跨境聊天翻译', icon:path.join(__dirname,'app-dog.ico'), show: !qa, backgroundColor: '#f4f7f4',
    webPreferences: { preload: path.join(__dirname, 'shell-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false, autoplayPolicy:'no-user-gesture-required' } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (url !== shellURL) event.preventDefault(); });
  win.on('resize', layout);
  win.on('focus',()=>{win?.flashFrame(false);const entry=activeEntry();if(entry&&!overlayOpen){entry.newMessages=0;refreshCustomerDay();}});
  win.on('closed', () => { for (const entry of entries.values()) if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close(); entries.clear(); byContents.clear(); win = null; });
  await win.loadURL(shellURL);
  ensureEntry(activeRecord()); layout(); announce(activeEntry()); refreshCustomerDay();
  // 错峰加载后台账号：优先等前台激活账号完成主文档加载（或最长兜底 8 秒），再逐个唤醒其余打开的账号，
  // 避免多 WhatsApp 冷启动同时争抢代理带宽与本地 IndexedDB 磁盘 I/O。
  const initial=store.snapshot();
  const background=initial.accounts.filter(account=>account.status==='open'&&account.id!==initial.activeId);
  if (background.length) {
    let started = false;
    const stepDelay = qa ? 220 : 2000;
    const launchBackground = () => {
      if (started || closing) return;
      started = true;
      background.forEach((account,index)=>{
        const timer=setTimeout(()=>{
          const current=store.snapshot().accounts.find(record=>record.id===account.id);
          if(!closing&&win&&current?.status==='open'){ensureEntry(current);layout();broadcast();}
        },stepDelay*(index+1));
        timer.unref?.();
      });
    };
    backgroundStarter = launchBackground;
    const fallbackTimer = setTimeout(() => {
      if (backgroundStarter === launchBackground) { backgroundStarter = null; launchBackground(); }
    }, qa ? 450 : 8000);
    fallbackTimer.unref?.();
  }
  powerMonitor.on('suspend', () => keeper.flushAll().catch(() => {}));
  powerMonitor.on('lock-screen', () => keeper.flushAll().catch(() => {}));
  powerMonitor.on('resume', () => { refreshCustomerDay(); keeper.flushAll().catch(() => {}); const timer = setTimeout(() => { if (!closing) recovery.retryFailed(); }, 5000); timer.unref?.(); });
}
app.on('before-quit', event => {
  if (quitAllowed) return;
  event.preventDefault(); if (closing) return; closing = true; backgroundStarter = null; recovery.stop(); model.invalidate();
  clearTimeout(saveTimer);
  clearTimeout(customerDayTimer);
  processLocalSaves(true);
  for (const entry of entries.values()) { clearLoadTimers(entry); invalidateTranslation(entry); }
  keeper.shutdown(1800).finally(() => {
    quitAllowed = true;
    // 在 Electron 45 中若主窗口与 WebContentsView 仍未关闭时直接第二次 app.quit()，会在 will-quit 阶段卡死进程；
    // 先关闭主窗口，让 win.on('closed') 顺序销毁所有子视图并经 window-all-closed 干净退出，立即释放单实例锁与磁盘分区锁。
    if (win && !win.isDestroyed()) win.close();
    else app.quit();
  });
});
app.whenReady().then(createWindow).catch(() => { if (!qa) dialog.showErrorBox('应用初始化失败', '账号列表或应用数据无法读取。原文件已保留，请检查后重试。'); console.error('应用初始化失败，原数据已保留。'); app.exit(1); });
app.on('window-all-closed', () => app.quit());
