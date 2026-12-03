/* Runs only inside the sandboxed WhatsApp preload. It receives no model credentials. */
(() => {
  'use strict';
  if (window.top !== window || document.getElementById('wacn-toolbar')) return;
  const dom = createWhatsAppDOM();
  const qa = typeof process !== 'undefined' && process.argv.includes('--qa');
  dom.watchContactDetails(qa);
  const languageNames = { 'zh-CN': '简体中文', 'zh-TW': '繁体中文', en: '英语', id: '印度尼西亚语', ms: '马来语', vi: '越南语', th: '泰语', es: '西班牙语', pt: '葡萄牙语', fr: '法语', de: '德语', it: '意大利语', ru: '俄语', ar: '阿拉伯语', ja: '日语', ko: '韩语', hi: '印地语', tr: '土耳其语', nl: '荷兰语', pl: '波兰语' };
  let settings = { configured: false, active: false, requiresSendDecision: false, sendEnabled: true, sendLang: 'en' };
  let currentContext, contextReady = false, configVersion = 0, draftVersion = 0;
  let composerProgress, composerFooter, composerEditor, nativePlaceholder, progressTimer;
  let customerView, customerTools, titleReplaced, observedCustomerDate, provisionalDate;
  let composerGeneration = 0;
  let scanTimer, workTimer, preview, draftBusy = false, sending = false, committingSend, nativeGate;
  let mediaProgress, mediaProgressOwner, mediaEditor, mediaNativePlaceholder, mediaBusy = false, mediaCommit;
  let viewToken = null;
  let contextReport = 0;
  let reportInFlight = 0;
  let contextRetryTimer = null;
  let contextAcknowledgement = Promise.resolve();
  let selectedIntent = null, lastActivatedRow = null;
  let reading = 0;
  let activeLookup = null;
  let previousTail = null;
  let untranslatedArrivals = new WeakSet();
  const untranslatedArrivalIds = new Set();
  const nativeInputs = new WeakSet();
  const mediaCaptionInputs = new WeakSet();
  const composingInputs = new WeakSet();
  const messageStates = new Map();
  const justSent = new Map();
  const observedScrollers = new WeakSet();
  let scrollSources = [];
  let scrollSignature = '';
  const retryDelays = [350, 900];
  const cacheBatchSize = 60;

  const toolbar = document.createElement('div');
  toolbar.id = 'wacn-toolbar';
  toolbar.style.cssText = 'position:fixed;right:18px;top:16px;z-index:2147483000;max-width:calc(100vw - 24px);';
  toolbar.hidden = true;
  const ui = toolbar.attachShadow({ mode: 'open' });
  ui.innerHTML = `<style>
    :host{all:initial;font:13px/1.6 "Microsoft YaHei","Segoe UI",sans-serif;color:#19392d}
    *{box-sizing:border-box}button,textarea{font:inherit}button{cursor:pointer;border:0;border-radius:8px;padding:8px 12px;background:#087e60;color:#fff}
    button:disabled{opacity:.55;cursor:wait}button.alt{background:#edf3ef;color:#375b49}button.close{padding:2px 8px;background:transparent;color:#697c70;font-size:20px}
    .panel{width:350px;max-width:calc(100vw - 30px);background:#fff;border:1px solid #d5e4db;box-shadow:0 5px 28px #132d2320;border-radius:12px;padding:15px}
    .heading{display:flex;justify-content:space-between;align-items:center;font-weight:700}.heading span{color:#087e60}
    textarea{display:block;width:100%;min-height:100px;max-height:210px;resize:vertical;border:1px solid #e0e8e2;border-radius:8px;padding:10px;margin:10px 0;color:#183d2c;background:#f9fbf9;line-height:1.7}
    .actions{display:flex;flex-wrap:wrap;gap:8px}.note{font-size:12px;margin:9px 0 0;color:#536d5e}.note.error{color:#a63737} [hidden]{display:none!important}
  </style>
  <section class="panel" id="panel" aria-label="发送译文预览">
    <div class="heading"><div>译文预览 · <span id="target"></span></div><button class="close" id="close" type="button" aria-label="关闭预览">×</button></div>
    <textarea id="result" readonly aria-label="译文"></textarea>
    <div class="actions"><button id="confirm" type="button">确认发送</button><button class="alt" id="raw" type="button" hidden>发送原文</button><button class="alt" id="copy" type="button">复制译文</button></div>
    <p class="note" id="fallback" hidden>本次使用当前聊天选择的语言。</p>
    <p class="note" id="status" role="status" hidden></p>
  </section>`;
  const $ = id => ui.getElementById(id);
  $('panel').hidden = true;
  document.body.append(toolbar);

  async function request(message) {
    const result = await chrome.runtime.sendMessage(message);
    if (!result?.ok) {
      const error = new Error(result?.error || '客户端未返回结果，请刷新聊天。');
      error.retryable = result?.retryable === true;
      error.retryAfterMs = Number.isFinite(result?.retryAfterMs) ? result.retryAfterMs : 0;
      throw error;
    }
    return result.data;
  }

  function status(text, error = false) {
    const note = $('status');
    note.textContent = text;
    note.hidden = !text;
    note.classList.toggle('error', error);
    request({ type: 'uiStatus', text, error }).catch(() => {});
  }

  const composerStyles = new CSSStyleSheet();
  composerStyles.replaceSync(`
    footer[data-wacn-progress-wrap]{flex-wrap:wrap}
    [data-wacn-send-progress][hidden],[data-wacn-media-progress][hidden]{display:none!important}
    [data-wacn-caption-field][data-wacn-send-language]{position:relative}
    [data-wacn-send-language]::before{content:attr(data-wacn-send-language)!important;position:absolute;display:block;color:inherit;opacity:.66;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;width:max-content;pointer-events:none;user-select:none}
    [data-wacn-native-placeholder]{visibility:hidden!important}
    [data-wacn-customer-title-replaced]{position:absolute!important;inline-size:1px!important;block-size:1px!important;overflow:hidden!important;clip-path:inset(50%)}
  `);
  document.adoptedStyleSheets.push(composerStyles);

  function getContext() {
    const chat = dom.context();
    const media=dom.mediaPreview();
    return { ...chat, media, editor: chat.detailsView || media ? null : dom.input(chat.root) };
  }

  function openCustomerPanel(type, extra = {}) {
    if (!contextReady || !settings.active || !customerView || !matchesReportedView(getContext())) return;
    request({ type, viewToken, ...extra }).catch(error => status(error.message,true));
  }

  function renderCustomerHeader(context = currentContext) {
    const attached = context?.header && !context.detailsView && customerView?.viewToken === viewToken && contextReady && settings.active;
    if (!attached) {
      titleReplaced?.removeAttribute('data-wacn-customer-title-replaced');
      titleReplaced = null;
      customerTools?.remove();
      return;
    }
    if (!customerTools) {
      customerTools = document.createElement('span');
      customerTools.className = 'wacn-customer-tools';
      customerTools.style.cssText = 'display:inline-flex;max-width:min(100%,52vw);min-width:0;flex:0 1 auto;vertical-align:middle;';
      const shadow = customerTools.attachShadow({ mode:'open' });
      shadow.innerHTML = `<style>
        :host{color:inherit;font:13px/1.5 "Microsoft YaHei","Segoe UI",sans-serif}
        .group{display:grid;gap:2px;justify-items:start;max-width:100%;min-width:0}
        .first{display:flex;gap:5px;align-items:center;min-width:0}
        button{font:inherit;border:0;padding:0;background:transparent;color:inherit;cursor:pointer}
        button:focus-visible{outline:2px solid #187356;outline-offset:1px}
        [data-customer-day]{padding:1px 6px;line-height:18px;background:#087740;color:white;border-radius:4px;white-space:nowrap;font-weight:600}
        [data-customer-memo]{color:#086d50;background:#e6f3ea;border-radius:4px;padding:1px 5px;white-space:nowrap}
        [data-customer-open]{display:block;text-align:start;max-width:100%;min-width:0}
        [data-customer-name]{display:block;font-weight:600;font-size:15px;line-height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        [hidden]{display:none!important}
        @media(prefers-color-scheme:dark){[data-customer-memo]{background:#254136;color:#c2efda}}
      </style><span class="group"><span class="first"><button type="button" data-customer-day></button><button type="button" data-customer-memo hidden>加入备忘录</button></span><button type="button" data-customer-open><span data-customer-name></span></button></span>`;
      const bind = (selector, action) => {
        shadow.querySelector(selector).addEventListener('pointerdown', event => event.preventDefault());
        shadow.querySelector(selector).addEventListener('click', event => {
          event.stopPropagation();
          if (event.isTrusted || qa) action();
        });
      };
      bind('[data-customer-open]', () => openCustomerPanel('openCustomer'));
      bind('[data-customer-day]', () => openCustomerPanel('openCustomer',{focusDate:true}));
      bind('[data-customer-memo]', () => {
        const text=dom.selectedMessageText(currentContext.root);
        if (text) openCustomerPanel('openCustomerMemo',{text});
      });
    }
    const title = dom.chatTitle(context.header);
    const caption = customerView.displayName || customerView.note || context.name || '客户备注';
    const safeTitle = title && !title.matches('button,[role="button"],a') && !title.querySelector('button,[role="button"],a,img,svg');
    const replacement = safeTitle ? title : null;
    if (titleReplaced !== replacement) {
      titleReplaced?.removeAttribute('data-wacn-customer-title-replaced');
      replacement?.setAttribute('data-wacn-customer-title-replaced','');
      titleReplaced = replacement;
    }
    if (safeTitle) {
      if (title.nextSibling !== customerTools) title.after(customerTools);
    } else if (customerTools.parentNode !== context.header) {
      const avatar = context.header.querySelector('img,[data-testid="chat-avatar"],[data-testid="default-user"]');
      let avatarGroup = avatar;
      while (avatarGroup && avatarGroup.parentNode !== context.header) avatarGroup=avatarGroup.parentElement;
      if (avatarGroup) avatarGroup.after(customerTools);
      else context.header.prepend(customerTools);
    }
    const buttons = customerTools.shadowRoot;
    const name=buttons.querySelector('[data-customer-name]');
    name.textContent=caption;
    name.title=caption;
    buttons.querySelector('[data-customer-open]').setAttribute('aria-label', '打开客户备注：' + caption);
    const day=buttons.querySelector('[data-customer-day]');
    const dates=customerView.dates || customerDates.describeDates({earliestMessageDate:provisionalDate});
    day.textContent=dates.days || customerView.contactId ? dates.label : '起始日待确认';
    day.title=dates.startDate ? `${dates.startDate} · ${dates.source==='confirmed' ? '已确认起始日' : '最早可见消息'}` : '查看开始聊天日期';
    buttons.querySelector('[data-customer-memo]').hidden=!dom.selectedMessageText(context.root);
  }

  function observeCustomerDate(context, rows) {
    if (!customerView || customerView.viewToken!==viewToken) return;
    const today=customerView.dates?.today || customerDates.shanghaiDate();
    const ids=new Set([context.settingsId,context.settingsAlias]);
    let date=(customerView.contactId ? customerView.earliestMessageDate : provisionalDate) || '';
    for (const {row,identity} of rows) {
      if ((identity && (!customerView.contactId || !ids.has(identity.chatId))) || !visible(row)) continue;
      const observed=dom.messageDateMetadata(row).map(customerDates.metadataDate).find(value => value>='2009-01-01' && value<=today);
      if (observed && (!date || observed<date)) date=observed;
    }
    if (!customerView.contactId) {
      if (date && provisionalDate!==date) { provisionalDate=date; renderCustomerHeader(context); }
      return;
    }
    if (!date || date===customerView.earliestMessageDate || observedCustomerDate===date) return;
    observedCustomerDate=date;
    const token=viewToken;
    request({type:'observeCustomerDate',viewToken:token,date}).catch(() => {
      if (viewToken===token && observedCustomerDate===date) observedCustomerDate=null;
    });
  }

  function applyCustomer(next) {
    if (next?.viewToken !== viewToken || !contextReady || !matchesReportedView(getContext())) return;
    customerView=next;
    renderCustomerHeader();
  }

  function contextHeaderScope(context) {
    return context?.detailsHeaderScope ?? context?.header?.getAttribute('data-wacn-chat-header') ?? null;
  }

  function contextSelectionScope(context) {
    return context?.detailsSelectionScope ?? context?.selected?.getAttribute('data-wacn-chat-selection') ?? null;
  }

  function sameSelectedRow(a, b) {
    const aSelection=contextSelectionScope(a);
    const bSelection=contextSelectionScope(b);
    if (a.selected===b.selected || Boolean(aSelection && aSelection===bSelection)) return true;
    // 左侧 #pane-side 虚拟列表在来新消息置顶、滚动或筛选时会回收重建选中行节点；
    // 只要不是两行同时存在于 DOM 中且切换到另一行，且未出现矛盾的 selectedIds，就不视作切换了右侧聊天。
    if (a.selectedIds?.length || b.selectedIds?.length) return false;
    if (a.selected?.isConnected && b.selected?.isConnected) return false;
    return Boolean(!a.messageAnchors?.length || !b.messageAnchors?.length ||
      a.messageAnchors.some(id => b.messageAnchors.includes(id)));
  }

  function sameView(a, b) {
    if (!a || !b || a.root!==b.root || a.name!==b.name) return false;
    if (!sameSelectedRow(a,b) || (a.selectedIds?.length && b.selectedIds?.length && !a.selectedIds.some(id=>b.selectedIds.includes(id)))) return false;
    if ((a.detailsView || b.detailsView) && a.root && contextHeaderScope(a) && contextHeaderScope(a)===contextHeaderScope(b)) return true;
    if ((a.media || b.media) && a.root && a.header && a.header===b.header) return true;
    return Boolean(a.pane===b.pane && a.header===b.header &&
      ((a.settingsId && b.settingsId) || a.editor===b.editor ||
        ((!a.editor || !b.editor) && Boolean(a.detailsConfirmed || b.detailsConfirmed))));
  }

  function sameContext(a, b) {
    return sameView(a,b) && a.editor === b.editor && a.media?.node===b.media?.node && a.contact === b.contact;
  }

  function sameChatIds(a,b) {
    return (a?.chatIds || []).join() === (b?.chatIds || []).join();
  }

  function samePolicyIdentity(a, b) {
    return a?.settingsId === b?.settingsId && a?.settingsAlias === b?.settingsAlias &&
      a?.identityConflict === b?.identityConflict && (a?.identityCandidates || []).join() === (b?.identityCandidates || []).join() &&
      (a?.currentIdentityCandidates || []).join() === (b?.currentIdentityCandidates || []).join();
  }

  function matchesReportedView(context) {
    return sameView(currentContext,context) && currentContext.chatId===context.chatId &&
      sameChatIds(currentContext,context) && samePolicyIdentity(currentContext,context) &&
      (context.settingsId || !currentContext.messageAnchors?.length || !context.messageAnchors?.length ||
        currentContext.messageAnchors.some(id=>context.messageAnchors.includes(id)));
  }

  function closePreview() {
    preview = null;
    $('panel').hidden = true;
    toolbar.hidden = true;
    $('result').value = '';
  }

  function canUseDraft(candidate) {
    if (!settings.active || settings.requiresSendDecision || settings.sendEnabled === false || !contextReady || !candidate ||
      candidate.configVersion !== configVersion || candidate.draftVersion !== draftVersion || !candidate.context.editor?.isConnected) return false;
    const context = getContext();
    return matchesReportedView(context) && sameContext(candidate.context,context) && dom.inputText(context.editor) === candidate.original;
  }

  function clearPlaceholder() {
    composerEditor?.removeAttribute('data-wacn-send-language');
    nativePlaceholder?.removeAttribute('data-wacn-native-placeholder');
    nativePlaceholder = null;
  }

  function updateComposerPlaceholder() {
    const editor = composerEditor;
    if (!editor?.isConnected || !contextReady || !settings.active ||
        composingInputs.has(editor) || editor.textContent.replace(/[\u200b\ufeff]/g, '') ||
        editor.querySelector('img,[data-lexical-decorator]')) {
      clearPlaceholder();
      return;
    }
    const language = settings.sendEnabled ? languageNames[settings.sendLang] || settings.sendLang : '中文';
    const hint = settings.requiresSendDecision ? (settings.sendBlockReason==='conflict' ? '会话编号冲突，发送已暂缓' : '正在核对联系人规则') :
        settings.sendEnabled ? `以${language}发送` : '原文发送（中文直接发送）';
    if (editor.getAttribute('data-wacn-send-language') !== hint) editor.setAttribute('data-wacn-send-language', hint);
    // WhatsApp can render its empty label as an aria-hidden sibling of the editor.
    if (nativePlaceholder?.isConnected) return;
    const defaultLabel = editor.getAttribute('aria-placeholder') || editor.getAttribute('data-placeholder');
    const labels = defaultLabel ? [defaultLabel.trim()] : ['输入消息', '輸入訊息', 'Type a message'];
    nativePlaceholder = [...composerFooter.querySelectorAll('[aria-hidden="true"],[data-testid*="placeholder" i]')].find(node =>
      !node.contains(editor) && !editor.contains(node) && !node.closest('button,[role="button"]') && labels.includes(node.textContent.trim()));
    nativePlaceholder?.setAttribute('data-wacn-native-placeholder', '');
  }

  function renderComposer(context) {
    const footer = context.editor?.closest('footer');
    const active = footer && contextReady && settings.active;
    if (!active || composerEditor !== context.editor || composerFooter !== footer) {
      clearPlaceholder();
      composerFooter?.removeAttribute('data-wacn-progress-wrap');
      composerProgress?.remove();
      composerEditor = composerFooter = null;
    }
    if (!active) return;
    composerEditor = context.editor;
    composerFooter = footer;
    if (!composerProgress) {
      composerProgress = document.createElement('div');
      composerProgress.dataset.wacnSendProgress = '';
      composerProgress.style.cssText = 'display:block;box-sizing:border-box;min-width:0;width:100%;flex:0 0 100%;grid-column:1/-1;';
      composerProgress.attachShadow({ mode: 'open' }).innerHTML = `<style>
        .row{display:flex;align-items:center;flex-wrap:wrap;column-gap:8px;font-family:"Microsoft YaHei","Segoe UI",sans-serif}
        p{box-sizing:border-box;display:flex;align-items:center;gap:7px;min-height:26px;padding:3px 0 4px 18px;margin:0;color:#176648;font-size:12px;font-weight:500;line-height:1.5;overflow-wrap:anywhere}
        button{font:500 12px/1.5 "Microsoft YaHei","Segoe UI",sans-serif;background:#e6f3ec;color:#136641;border:0;border-radius:5px;padding:2px 8px;cursor:pointer}
        p:not([data-state="idle"])::before{content:"";background:currentColor;border-radius:50%;width:6px;height:6px;flex:0 0 6px}
        p[data-state="idle"]{display:none}
        p[data-state="busy"]::before{animation:pulse .72s ease-in-out infinite alternate}
        p[data-state="error"]{color:#a63232}
        @keyframes pulse{from{opacity:.4;transform:scale(.8)}to{opacity:1;transform:scale(1.12)}}
        @media(prefers-reduced-motion:reduce){p[data-state="busy"]::before{animation:none}}
        @media(prefers-color-scheme:dark){p{color:#a2ebc4}p[data-state="error"]{color:#ffacac}button{background:#203e33;color:#a2ebc4}}
      </style><div class="row"><p data-state="idle" role="status" aria-live="polite" aria-atomic="true"></p><button type="button" hidden>打开翻译设置</button></div>`;
      composerProgress.shadowRoot.querySelector('button').addEventListener('click', event => {
        if ((!event.isTrusted && !qa) || !settings.requiresSendDecision || !contextReady || !matchesReportedView(getContext())) return;
        request({type:'openTranslation'}).catch(error => composerStatus(error.message));
      });
    }
    if (composerProgress.parentNode !== footer) {
      const layout = getComputedStyle(footer);
      if (layout.display.includes('flex') && layout.flexDirection.startsWith('row')) footer.setAttribute('data-wacn-progress-wrap', '');
      footer.prepend(composerProgress);
    }
    updateComposerPlaceholder();
    const activity = composerProgress.shadowRoot.querySelector('[role="status"]');
    composerProgress.hidden = activity.dataset.state === 'idle';
  }

  function composerStatus(text, state = 'error') {
    clearTimeout(progressTimer);
    const activity = composerProgress?.shadowRoot.querySelector('[role="status"]');
    if (!activity || (text && !composerProgress.isConnected)) {
      if (text && state === 'error') status(text, true);
      return;
    }
    activity.dataset.state = text ? state : 'idle';
    composerProgress.hidden = !text;
    activity.textContent = text;
    composerProgress.shadowRoot.querySelector('button').hidden = state !== 'decision';
    if (state === 'done') progressTimer = setTimeout(() => composerStatus(''), 2200);
  }

  function clearComposerStatus() {
    composerGeneration++;
    composerStatus('');
  }

  function canShowComposerStatus(candidate) {
    const context = getContext();
    return candidate.composerGeneration === composerGeneration && viewToken === candidate.viewToken &&
      sameView(candidate.context, context) && candidate.context.editor === context.editor;
  }

  async function commitDraft(candidate) {
    if (!canUseDraft(candidate)) {
      closePreview();
      if (canShowComposerStatus(candidate)) composerStatus('聊天或草稿已经变化，本次发送已取消。');
      return;
    }
    sending = true;
    committingSend = candidate;
    closePreview();
    composerStatus('正在提交给 WhatsApp…', 'busy');
    try {
      const result = await request({ type: 'commitSend', ticket: candidate.ticket, chatId: candidate.context.chatId, viewToken });
      if (result?.submitted && result?.messageId && result?.chatId === candidate.context.chatId && result.text !== candidate.original) {
        acceptOriginal({viewToken,chatId:result.chatId,messageId:result.messageId,text:result.text,original:candidate.original});
      }
      draftVersion++;
      if (canShowComposerStatus(candidate)) {
        if (result?.recordError) composerStatus('消息已提交，中文对照暂未保存到本机。');
        else if (result?.submitted) composerStatus('已提交', 'done');
        else composerStatus('发送状态未确认，请查看聊天。');
      }
    } catch (error) {
      if (canShowComposerStatus(candidate)) composerStatus(error.message);
    } finally {
      sending = false;
      committingSend = null;
      nativeGate = null;
      scheduleScan();
    }
  }

  function showPreview(candidate) {
    preview = candidate;
    $('target').textContent = languageNames[settings.sendLang] || settings.sendLang;
    $('result').value = candidate.text;
    $('raw').hidden = settings.contactVerified;
    $('fallback').hidden = settings.contactVerified;
    $('panel').hidden = false;
    toolbar.hidden = false;
    composerStatus('');
  }

  async function waitForContextReady(timeoutMs = 750) {
    const deadline = Date.now() + timeoutMs;
    while (!contextReady && Date.now() < deadline) {
      if (selectedIntent && Date.now() - selectedIntent.startedAt >= 450) selectedIntent.expired = true;
      if (!reportInFlight) scan();
      const remaining = deadline - Date.now();
      if (contextReady || remaining <= 0) break;
      const step = Math.min(60, remaining);
      await (reportInFlight
        ? Promise.race([contextAcknowledgement, new Promise(resolve => setTimeout(resolve, step))])
        : new Promise(resolve => setTimeout(resolve, step)));
    }
    return contextReady;
  }

  async function prepareDraft(previewOnly = false, originalOnly = false) {
    if (sending || draftBusy || !settings.active) return;
    if (!contextReady) {
      await waitForContextReady(750);
      if (sending || draftBusy || !settings.active) return;
    }
    if (!contextReady) {
      scheduleScan();
      composerStatus('正在读取当前聊天设置，请稍后重试。');
      return;
    }
    let context = getContext();
    if (!matchesReportedView(context)) {
      scan();
      await waitForContextReady(500);
      context = getContext();
      if (!contextReady || !matchesReportedView(context)) { scheduleScan(); return; }
    }
    if (settings.requiresSendDecision) {
      composerStatus(settings.sendBlockReason==='unverified'
        ? '正在核对联系人规则。请读取 WhatsApp 联系人资料，草稿已保留。'
        : '会话编号存在冲突，请重新打开该聊天。草稿已保留。', 'decision');
      return;
    }
    if (settings.sendEnabled === false) { if (previewOnly) composerStatus('请先开启发送翻译。'); return; }
    const original = dom.inputText(context.editor);
    if (!original) { composerStatus('请先在聊天输入框中输入文字。'); return; }
    if (!originalOnly && !settings.configured) { composerStatus('请在右侧「模型连接」中填写 API 设置。草稿已保留。'); return; }
    if (!originalOnly && preview && canUseDraft(preview)) return;
    const candidate = { context, original, draftVersion, configVersion, composerGeneration, viewToken };
    draftBusy = true;
    if (!originalOnly) composerStatus('正在翻译草稿…', 'busy');
    try {
      const prepared = await request({ type: originalOnly ? 'prepareOriginal' : 'prepareSend', text: original, chatId: context.chatId, viewToken });
      if (!canUseDraft(candidate)) throw new Error('聊天或草稿已经变化，本次发送已取消。');
      const ready = { ...candidate, text: prepared.text, ticket: prepared.ticket };
      if (!originalOnly && (previewOnly || settings.sendPreview)) showPreview(ready);
      else await commitDraft(ready);
    } catch (error) {
      if (canShowComposerStatus(candidate)) composerStatus(error.message);
    } finally {
      draftBusy = false;
    }
  }

  function validGate(gate) {
    const chat = getContext();
    return Boolean(settings.active && !settings.requiresSendDecision && settings.sendEnabled !== false && contextReady && matchesReportedView(chat) && gate && chat.editor && dom.inputText(chat.editor) === gate.text &&
      chat.editor.getAttribute('data-wacn-composer') === gate.composer && chat.root?.getAttribute('data-wacn-context') === gate.root && chat.contact === gate.contact);
  }

  function rawSendAllowed() {
    return !sending && settings.active && !settings.requiresSendDecision && settings.sendEnabled === false && contextReady && matchesReportedView(getContext());
  }

  function clearMediaPlaceholder() {
    mediaEditor?.removeAttribute('data-wacn-send-language');
    mediaNativePlaceholder?.removeAttribute('data-wacn-native-placeholder');
    mediaNativePlaceholder = null;
  }

  function editorBlank(editor) {
    if (!editor?.isConnected) return false;
    const raw = 'value' in editor ? editor.value : editor.textContent;
    return !raw.replace(/[\u200b\ufeff\r\n]/g, '') && !editor.querySelector('img,[data-lexical-decorator]');
  }

  function updateMediaPlaceholder(media = dom.mediaPreview()) {
    const editor = media?.editor;
    if (mediaEditor && mediaEditor !== editor) clearMediaPlaceholder();
    mediaEditor = editor || null;
    if (!editor?.isConnected || !contextReady || !settings.active || composingInputs.has(editor) || !editorBlank(editor)) {
      clearMediaPlaceholder();
      return;
    }
    const language = languageNames[settings.sendLang] || settings.sendLang;
    const hint = settings.requiresSendDecision
      ? '会话编号冲突，发送已暂缓'
      : settings.sendEnabled ? `以${language}发送` : '原文发送';
    if (editor.getAttribute('data-wacn-send-language') !== hint) editor.setAttribute('data-wacn-send-language', hint);
    if (!mediaNativePlaceholder?.isConnected) {
      mediaNativePlaceholder = dom.captionPlaceholder(editor);
    }
    mediaNativePlaceholder?.setAttribute('data-wacn-native-placeholder', '');
  }

  function positionMediaProgress(media) {
    if (!mediaProgress || !media?.editor?.isConnected || mediaProgress.hidden) return;
    const rect = media.editor.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    mediaProgress.style.left = `${Math.max(12, Math.round(rect.left))}px`;
    mediaProgress.style.top = `${Math.max(12, Math.round(rect.top - 32))}px`;
    mediaProgress.style.maxWidth = `${Math.max(220, Math.round(rect.width))}px`;
  }

  function renderMediaProgress(media) {
    if (!media?.editor || !settings.active) {
      clearMediaPlaceholder();
      mediaEditor = null;
      mediaProgress?.remove();
      mediaProgressOwner = null;
      return;
    }
    if (!mediaCaptionInputs.has(media.editor)) {
      mediaCaptionInputs.add(media.editor);
      const editor = media.editor;
      editor.addEventListener('input', () => {
        if (editor === mediaEditor) updateMediaPlaceholder(dom.mediaPreview());
        if (!mediaBusy && preview?.media) closePreview();
      });
      editor.addEventListener('compositionstart', () => {
        composingInputs.add(editor);
        if (editor === mediaEditor) updateMediaPlaceholder(dom.mediaPreview());
      });
      editor.addEventListener('compositionend', () => {
        composingInputs.delete(editor);
        if (editor === mediaEditor) updateMediaPlaceholder(dom.mediaPreview());
      });
    }
    if (!mediaProgress) {
      mediaProgress=document.createElement('p');
      mediaProgress.setAttribute('role','status');
      mediaProgress.dataset.wacnMediaProgress='';
      mediaProgress.style.cssText='position:fixed;z-index:2147482999;margin:0;padding:4px 10px;border-radius:6px;background:rgba(255,255,255,.96);border:1px solid #d5e4db;box-shadow:0 2px 10px rgba(19,45,35,.12);color:#176648;font:12px/1.45 "Microsoft YaHei",sans-serif;pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      mediaProgress.hidden=true;
    }
    if (mediaProgressOwner!==media.node) {
      mediaProgressOwner=media.node;
      delete mediaProgress.dataset.message;
      mediaProgress.textContent='';
      mediaProgress.hidden=true;
    }
    if (mediaProgress.parentElement!==media.node) media.node.append(mediaProgress);
    if (!mediaBusy && !mediaProgress.dataset.message) {
      mediaProgress.textContent='';
      mediaProgress.hidden=true;
    } else if (!mediaBusy && mediaProgress.dataset.message && !settings.requiresSendDecision && contextReady &&
        mediaProgress.textContent.includes('会话编号')) {
      delete mediaProgress.dataset.message;
      mediaProgress.textContent='';
      mediaProgress.hidden=true;
    }
    updateMediaPlaceholder(media);
    positionMediaProgress(media);
  }

  function setMediaStatus(media,message,retain=false,error=false) {
    if (dom.mediaPreview()?.node!==media.node) return;
    renderMediaProgress(media);
    if (!mediaProgress?.isConnected) { status(message,true); return; }
    mediaProgress.textContent=message;
    mediaProgress.style.color=error?'#a63232':'#176648';
    mediaProgress.dataset.message=retain?'1':'';
    mediaProgress.hidden=!message;
    positionMediaProgress(media);
  }

  function canBypassMediaTranslation(media) {
    if (mediaBusy || sending || draftBusy || !settings.active || !contextReady || settings.requiresSendDecision) return false;
    if (!matchesReportedView(getContext())) return false;
    if (settings.sendEnabled === false) return true;
    if (!media?.editor) return false;
    const thumbs = media.node.querySelectorAll('[data-testid="media-editor-attachment-thumb"],' + dom.mediaThumbnailSelector);
    const declared = dom.mediaSendCount(media.button);
    return thumbs.length <= 1 && declared <= 1 && !dom.inputText(media.editor);
  }

  function canUseMediaDraft(candidate) {
    const context=getContext();
    return Boolean(candidate && contextReady && settings.active && !settings.requiresSendDecision && settings.sendEnabled &&
      candidate.viewToken===viewToken && candidate.configVersion===configVersion && context.media?.node===candidate.node &&
      matchesReportedView(context));
  }

  async function commitMediaDraft(candidate) {
    if (!canUseMediaDraft(candidate)) {
      closePreview();
      if (candidate?.media) setMediaStatus(candidate.media,'聊天或规则已变化，图片和配文已保留。',true,true);
      return;
    }
    mediaCommit=candidate;
    mediaBusy=true;
    closePreview();
    setMediaStatus(candidate.media,'正在提交图片…');
    try {
      const result=await request({type:'commitMediaCaption',ticket:candidate.ticket,chatId:candidate.chatId,viewToken:candidate.viewToken});
      if (!result.submitted) {
        setMediaStatus(candidate.media,'发送状态未确认，请查看聊天记录。',true,true);
        status('图片发送状态未确认，请查看聊天记录。',true);
      }
    } catch(error) { setMediaStatus(candidate.media,error.message,true,true); }
    finally {
      mediaCommit=null;
      mediaBusy=false;
      nativeGate=null;
      scheduleScan();
    }
  }

  async function prepareMediaDraft(media,previewOnly=false) {
    if (mediaBusy || sending || draftBusy || !settings.active) return;
    if (!contextReady) {
      await waitForContextReady(750);
      if (mediaBusy || sending || draftBusy || !settings.active) return;
    }
    const context=getContext();
    if (!contextReady || !matchesReportedView(context) || context.media?.node!==media.node) {
      setMediaStatus(media,'正在读取当前聊天设置，图片和配文已保留。',true,true);
      scheduleScan();
      return;
    }
    if (settings.requiresSendDecision) {
      setMediaStatus(media,'当前会话编号存在冲突，请重新打开该聊天。图片和配文已保留。',true,true);
      return;
    }
    if (!settings.sendEnabled) return;
    if (!media.editor) { status('暂时无法读取图片配文，请保留预览后重试。',true); return; }
    if (preview?.media && canUseMediaDraft(preview)) return;
    const candidate={media,node:media.node,viewToken,chatId:context.chatId,configVersion};
    mediaBusy=true;
    setMediaStatus(media,'正在处理图片配文…');
    try {
      const prepared=await request({type:'prepareMediaCaption',chatId:candidate.chatId,viewToken:candidate.viewToken});
      if (!canUseMediaDraft(candidate)) throw new Error('聊天或规则已变化，图片和配文已保留。');
      Object.assign(candidate,prepared);
      if (prepared.hasCaption && (settings.sendPreview || previewOnly)) {
        candidate.text=prepared.outputs.length===1 ? prepared.outputs[0] :
          prepared.outputs.map((caption,index)=>caption ? '第 '+(index+1)+' 张\n'+caption : '').filter(Boolean).join('\n\n');
        showPreview(candidate);
        $('raw').hidden=true;
        $('fallback').hidden=true;
        setMediaStatus(media,'请确认图片配文后发送。',true);
      } else if (!previewOnly) await commitMediaDraft(candidate);
      else setMediaStatus(media,'当前图片没有配文。',true);
    } catch(error) { setMediaStatus(media,error.message,true,true); }
    finally { mediaBusy=false; }
  }

  function validMediaGate(gate) {
    const context=getContext();
    return Boolean(gate?.kind==='media' && mediaCommit?.ticket===gate.ticket && canUseMediaDraft(mediaCommit) &&
      context.media?.node.getAttribute('data-wacn-media-preview')===gate.previewId &&
      context.media.button.getAttribute('data-wacn-media-send')===gate.previewId &&
      context.root?.getAttribute('data-wacn-context')===gate.root && context.contact===gate.contact);
  }

  window.addEventListener('keydown', event => {
    const media=dom.mediaPreview();
    const editor = media?.editor || dom.input();
    if (!editor || !(event.target === editor || editor.contains(event.target)) || event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    if (media ? canBypassMediaTranslation(media) : rawSendAllowed()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat && (event.isTrusted || qa)) {
      if (media) { if (!preview?.media) prepareMediaDraft(media); }
      else prepareDraft();
    }
  }, true);

  function handleSendIntent(event) {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('button,[role="button"]');
    const media=dom.mediaPreview();
    if (media && button===media.button) {
      if (event.type==='click' && !event.isTrusted && validMediaGate(nativeGate)) { nativeGate=null; return; }
      if (canBypassMediaTranslation(media)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type==='click' && (event.isTrusted || qa)) prepareMediaDraft(media);
      return;
    }
    const footer = dom.input()?.closest('footer');
    if (!footer || !button || !footer.contains(button)) return;
    if (!dom.isNativeSend(button)) return;
    if (event.type === 'click' && !event.isTrusted && nativeGate && validGate(nativeGate)) { nativeGate = null; return; }
    if (rawSendAllowed()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'click' && (event.isTrusted || qa)) prepareDraft();
  }

  for (const eventName of ['pointerdown', 'mousedown', 'click']) window.addEventListener(eventName, handleSendIntent, true);
  $('close').addEventListener('click', closePreview);
  $('confirm').addEventListener('click', event => {
    if ((event.isTrusted || qa) && preview && !sending && !draftBusy && !mediaBusy) {
      if (preview.media) commitMediaDraft(preview);
      else commitDraft(preview);
    }
  });
  $('raw').addEventListener('click', event => {
    if ((event.isTrusted || qa) && !settings.contactVerified && preview && canUseDraft(preview)) prepareDraft(false, true);
  });
  $('copy').addEventListener('click', async () => {
    if (!preview) return;
    try { await request({ type: 'copyText', text: preview.text }); status('已复制译文。'); }
    catch { $('result').focus(); $('result').select(); status('请按 Ctrl+C 复制选中的译文。', true); }
  });

  function fillReply({ chatId, text }) {
    const chat = getContext();
    if (!contextReady || !settings.active || sending || draftBusy || chatId !== chat.chatId || typeof text !== 'string' || !text || text.length > 6000 || !chat.editor) return;
    if (dom.inputText(chat.editor)) { status('输入框已有草稿，请先处理草稿，再填入快捷回复。', true); return; }
    chat.editor.focus();
    if (!sameContext(chat, getContext()) || dom.inputText(chat.editor)) return;
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(chat.editor);
    selection.removeAllRanges();
    selection.addRange(range);
    if (!document.execCommand('insertText', false, text)) { status('无法填入快捷回复，请手动粘贴。', true); return; }
    status('快捷回复已填入输入框。');
  }

  function makeMessageState(message, text, element, fresh) {
    const host = document.createElement('div');
    host.className = message.outgoing ? 'wacn-sent' : 'wacn-received';
    host.style.cssText = 'display:block;max-width:100%;min-width:0;min-height:0;pointer-events:auto;';
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `:host{all:initial;display:block;font:14px/1.65 "Microsoft YaHei",sans-serif;color:inherit}p{margin:8px 0 2px;padding:7px 0 0;border-top:1px dashed color-mix(in srgb,currentColor 22%,transparent);white-space:pre-wrap;overflow-wrap:anywhere}button{font:12px/1.4 "Microsoft YaHei",sans-serif;border:0;background:transparent;color:#107b57;padding:3px 0;cursor:pointer}button[disabled]{opacity:.65;cursor:wait}small{display:block;font:11px/1.45 "Microsoft YaHei",sans-serif;opacity:.75;padding-top:3px}@media(prefers-color-scheme:dark){button{color:#a2ebc4}}[hidden]{display:none!important}`;
    const output = document.createElement('div');
    output.hidden = !settings.autoReceive;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '翻译';
    button.hidden = true;
    const progress = document.createElement('small');
    progress.setAttribute('role','status');
    progress.textContent = '翻译中…';
    progress.hidden = true;
    shadow.append(style, output, progress, button);
    const textGroup = element.closest('[data-pre-plain-text]');
    const anchor = textGroup !== message.row && message.row.contains(textGroup) ? textGroup : element;
    if (anchor === message.row) message.row.append(host);
    else anchor.after(host);
    const state = { ...message, text, host, button, output, progress, viewToken, fresh,
      attempts: 0, retryAt: 0, manual: false, loading: false, done: false, exhausted: false,
      cacheStatus: 'unchecked', cacheAttempts:0, cacheRetryAt:0 };
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      if (!settings.autoReceive || !contextReady || !matchesReportedView(getContext())) return;
      state.attempts = 0;
      state.retryAt = 0;
      state.exhausted = false;
      state.manual = true;
      if (!state.loading && state.cacheStatus !== 'checking') resetCacheCheck(state);
      pumpReads();
    });
    messageStates.set(message.row, state);
    visibility.observe(message.row);
    return state;
  }

  function liveMessageMap() {
    const current = getContext();
    if (!matchesReportedView(current)) return null;
    return new Map(dom.messageRows(current.root).map(message=>[message.row,message]));
  }

  function statePresent(state, liveRows = liveMessageMap()) {
    if (!contextReady || !settings.active || state.viewToken!==viewToken || messageStates.get(state.row)!==state || !state.row.isConnected) return false;
    const live=liveRows?.get(state.row);
    return Boolean(live && live.rawId===state.rawId && live.outgoing===state.outgoing && dom.messageText(state.row).text===state.text);
  }

  function writeTranslation(state,text) {
    state.done = true;
    state.output.hidden = !state.isOriginal && !settings.autoReceive;
    state.button.hidden = true;
    state.progress.hidden = true;
    if (!text || state.text === text) { state.output.replaceChildren(); return; }
    const paragraph = document.createElement('p');
    paragraph.textContent = text;
    state.output.replaceChildren(paragraph);
  }

  function showTranslation(state,text) {
    keepScrollPosition(state.row,()=>writeTranslation(state,text));
  }

  function isTranslatable(text, isOutgoing) {
    const prose = text.replace(/(?:https?:\/\/|www\.)\S+/gi,'').replace(/(?:mailto:)?\b[^@\s]+@[^@\s]+\.[^@\s]+\b/g,'');
    if (/^\s*\d{1,2}:\d{2}(?:\s*[ap]m)?\s*$/i.test(prose) ||
      /^\s*\d+(?:[.,]\d+)?\s*(?:B|K[i]?B|M[i]?B|G[i]?B|T[i]?B)\s*$/i.test(prose)) return false;
    const chinese = isOutgoing || ['zh-CN','zh-TW'].includes(settings.receiveLang);
    const letters = prose.match(/\p{L}/gu) || [];
    return letters.some(letter=>!chinese || !/\p{Script=Han}/u.test(letter));
  }

  function canAutoTranslate(state) {
    const group = currentContext.isGroup || state.identity?.isGroup;
    return settings.autoReceive && (!group || settings.autoGroups);
  }

  function originalFor(state) {
    if (!state.outgoing) return null;
    const rowToken = state.row.getAttribute('data-wacn-row-token');
    const original = state.messageId && justSent.get(state.messageId) || rowToken && justSent.get(rowToken);
    if (!original || original.sentText !== state.text || (state.messageId && original.messageId && state.messageId !== original.messageId)) return null;
    if (!original.messageId && original.viewToken !== viewToken) return null;
    if (original.messageId && original.chatId !== state.identity?.chatId && original.rowToken !== rowToken) return null;
    return original;
  }

  function acceptOriginal({ chatId, messageId, text, original, rowToken, viewToken:token }) {
    if (token !== viewToken || (!messageId && !rowToken) || typeof text!=='string' || typeof original!=='string' || text===original) return;
    const value = { chatId,messageId,rowToken,viewToken:token,text:original,sentText:text };
    if (messageId) justSent.set(messageId,value);
    if (rowToken) justSent.set(rowToken,value);
    while (justSent.size>150) justSent.delete(justSent.keys().next().value);
    const liveRows = liveMessageMap();
    for (const state of messageStates.values()) {
      if (originalFor(state) === value && statePresent(state,liveRows)) {
        state.isOriginal = true;
        showTranslation(state,original);
      }
    }
    scheduleScan();
  }

  function canReadFromModel(state) {
    return settings.autoReceive && (settings.readConfigured ?? settings.configured) && (state.manual || canAutoTranslate(state));
  }

  function readRow(state) {
    return {messageId:state.messageId,text:state.text,direction:state.outgoing?'history':'receive'};
  }

  function readContext() {
    return {chatId:currentContext.chatId??null,viewToken};
  }

  function showReadResult(state, result) {
    if (state.isOriginal) return;
    if (result?.pendingOriginal === true) { markOriginalPending(state); return; }
    if (result?.original === true) state.isOriginal = true;
    showTranslation(state, result?.text);
  }

  function markOriginalPending(state) {
    if (state.isOriginal) return;
    state.cacheStatus = 'original-pending';
    state.button.hidden = true;
    state.progress.hidden = true;
    if (state.output.firstElementChild) keepScrollPosition(state.row,()=>state.output.replaceChildren());
  }

  function resetCacheCheck(state) {
    state.cacheStatus = 'unchecked';
    state.cacheAttempts = 0;
    state.cacheRetryAt = 0;
  }

  function resetPendingReads() {
    activeLookup = null;
    for (const state of messageStates.values()) {
      if (!state.done && !state.loading) {
        resetCacheCheck(state);
        state.retryAt = 0;
        state.attempts = 0;
        state.exhausted = false;
      }
    }
  }

  function failCacheCheck(state) {
    const delay = retryDelays[state.cacheAttempts++];
    state.cacheStatus = delay ? 'unchecked' : 'unavailable';
    state.cacheRetryAt = delay ? Date.now()+delay : 0;
  }

  function updateReadButton(state) {
    const unavailable = state.cacheStatus === 'unavailable';
    const manualAvailable = state.cacheStatus === 'miss' && (settings.readConfigured ?? settings.configured) && !canAutoTranslate(state);
    state.button.hidden = !settings.autoReceive || settings.cleanMode || state.done || state.loading || !(unavailable || state.exhausted || manualAvailable);
    const label = unavailable ? '重查本机译文' : state.exhausted ? '重试翻译' : '翻译';
    if (state.button.textContent !== label) state.button.textContent = label;
    if (!state.exhausted) state.button.removeAttribute('title');
  }

  async function lookupCachedMessages(states) {
    const lookup = {};
    activeLookup = lookup;
    for (const state of states) state.cacheStatus = 'checking';
    try {
      const result = await request({type:'lookupMessages',...readContext(),rows:states.map(readRow)});
      if (activeLookup!==lookup) return;
      if (!Array.isArray(result?.rows) || result.rows.length!==states.length) throw new Error('本机译文批量读取结果无效。');
      const liveRows = liveMessageMap();
      const hits = [];
      for (const [index,state] of states.entries()) {
        if (!statePresent(state,liveRows)) continue;
        const cached = result.rows[index];
        if (cached?.unavailable) { failCacheCheck(state); continue; }
        if (cached?.pendingOriginal) { markOriginalPending(state); continue; }
        state.cacheStatus = 'miss';
        if (cached?.text && !state.isOriginal) hits.push({state,cached});
        else if (state.output.firstElementChild) state.done = true;
      }
      if (hits.length) keepScrollPosition(hits[0].state.row,()=>{
        for (const {state,cached} of hits) {
          if (cached.original === true) state.isOriginal = true;
          writeTranslation(state,cached.text);
        }
      });
    } catch {
      // An unreadable archive does not prove a cache miss and must not trigger a paid retry.
      if (activeLookup === lookup) for (const state of states) failCacheCheck(state);
    } finally {
      if (activeLookup === lookup) {
        activeLookup = null;
        for (const state of states) if (state.cacheStatus === 'checking') resetCacheCheck(state);
        pumpReads();
      }
    }
  }

  async function loadMessage(state) {
    const requestingVersion = configVersion;
    state.loading = true;
    state.attempts++;
    state.button.disabled = true;
    let inView = false;
    const pending = setTimeout(()=>{
      if (requestingVersion===configVersion && statePresent(state) && state.loading && !state.done) keepScrollPosition(state.row,()=>{state.progress.hidden=false;});
    },180);
    try {
      const result = await request({ type: 'messageTranslation', ...readContext(), ...readRow(state),
        priority: state.fresh ? 'fresh' : 'history', manual: state.manual });
      inView = requestingVersion===configVersion && statePresent(state);
      if (inView) showReadResult(state, result);
    } catch (error) {
      inView = requestingVersion===configVersion && statePresent(state);
      if (inView && !state.done) {
        const delay = error.retryable && retryDelays[state.attempts-1];
        if (delay) state.retryAt = Date.now() + Math.max(delay, error.retryAfterMs);
        else { state.exhausted = true; state.button.title=error.message; }
      }
    } finally {
      clearTimeout(pending);
      state.loading = false;
      state.button.disabled = false;
      if (state.progress.isConnected && !state.progress.hidden) keepScrollPosition(state.row,()=>{state.progress.hidden=true;});
      if (!inView && !state.done) {
        resetCacheCheck(state);
        state.retryAt = Date.now() + 70;
        state.attempts = 0;
        scheduleScan();
      }
    }
  }

  function pumpReads() {
    clearTimeout(workTimer);
    workTimer=null;
    if (!contextReady || !settings.active) return;
    if (!matchesReportedView(getContext())) { scheduleScan(); return; }
    const candidates = [];
    const unchecked = [];
    let nextTick = Infinity;
    for (const state of messageStates.values()) {
      if (!state.row.isConnected || state.viewToken!==viewToken || !visible(state.row)) continue;
      const local=originalFor(state);
      if (local && !state.isOriginal) { state.isOriginal=true; showTranslation(state,local.text); }
      updateReadButton(state);
      if (state.done || state.exhausted || state.loading) continue;
      const waitUntil = state.retryAt;
      if (waitUntil > Date.now()) { nextTick = Math.min(nextTick, waitUntil); continue; }
      if (state.cacheStatus === 'unchecked') {
        if (state.cacheRetryAt > Date.now()) nextTick = Math.min(nextTick,state.cacheRetryAt);
        else unchecked.push(state);
      } else if (state.cacheStatus === 'miss' && canReadFromModel(state)) candidates.push(state);
    }
    if (!activeLookup && unchecked.length) void lookupCachedMessages(unchecked.slice(0,cacheBatchSize));
    if (!activeLookup) {
      candidates.sort((a, b) => Number(b.manual) - Number(a.manual) || Number(b.fresh) - Number(a.fresh));
      for (const state of candidates) {
        if (reading >= 3) break;
        // The model's two receive slots are shared between views. A third IPC lets a fresh message
        // queue there ahead of waiting history without starting a third provider request.
        if (reading >= 2 && !state.fresh) continue;
        reading++;
        void loadMessage(state).finally(() => { reading--; pumpReads(); });
      }
    }
    if (Number.isFinite(nextTick)) workTimer=setTimeout(pumpReads,Math.max(1,nextTick-Date.now()));
  }

  const visibility = new IntersectionObserver(()=>pumpReads());

  function removeMessageState(state) {
    visibility.unobserve(state.row);
    state.host.remove();
    messageStates.delete(state.row);
  }

  function clearMessages() {
    for (const state of messageStates.values()) removeMessageState(state);
  }

  function scrollParent(row) {
    for (let node=row.parentElement;node&&node!==document.documentElement;node=node.parentElement) {
      if (/(auto|scroll|overlay)/.test(getComputedStyle(node).overflowY)) return node;
    }
    return document.scrollingElement;
  }

  function newlyReceived(rows) {
    const tail = rows.at(-1);
    const older = previousTail;
    if (!tail) { previousTail = {row:null,nearBottom:true}; return []; }
    const scroller = scrollParent(tail.row);
    const nearBottom = scroller && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 48;
    previousTail = { ...tail, nearBottom };
    if (!older || settings.autoReceive && !older.nearBottom) return [];
    const index = rows.findIndex(message => message.row === older.row || older.rawId && message.rawId === older.rawId);
    // Opening a chat, prepending older history, and rebuilding its full DOM are all baselines.
    return index < 0 && older.row ? [] : rows.slice(index + 1).filter(message => !message.outgoing);
  }

  function rememberUntranslatedArrival(message) {
    untranslatedArrivals.add(message.row);
    if (message.rawId) untranslatedArrivalIds.add(message.rawId);
    while (untranslatedArrivalIds.size>500) untranslatedArrivalIds.delete(untranslatedArrivalIds.values().next().value);
  }

  function observeScrollSources(context, rows) {
    const scrollers=new Set([context.pane,document.scrollingElement]);
    for (const message of rows) {
      const scroller=scrollParent(message.row);
      if (scroller) scrollers.add(scroller);
    }
    scrollSources=[...scrollers].filter(Boolean);
    for (const scroller of scrollSources) {
      if (observedScrollers.has(scroller)) continue;
      observedScrollers.add(scroller);
      scroller.addEventListener('scroll',scheduleScan,{passive:true});
    }
    scrollSignature=readScrollSignature();
  }

  function readScrollSignature() {
    return scrollSources.map(node=>node.scrollTop+':'+node.clientHeight).join('|');
  }

  function viewport(row) {
    let top=0, bottom=window.innerHeight;
    for (let parent=row.parentElement;parent && parent!==document.body;parent=parent.parentElement) {
      if (/(auto|scroll|hidden|clip|overlay)/.test(getComputedStyle(parent).overflowY)) {
        const bounds=parent.getBoundingClientRect();
        top=Math.max(top,bounds.top+parent.clientTop);
        bottom=Math.min(bottom,bounds.top+parent.clientTop+parent.clientHeight);
      }
      if (parent===currentContext?.root) break;
    }
    const root=currentContext?.root;
    const footer=root?.querySelector('footer')?.getBoundingClientRect();
    if (footer?.height>0 && footer.top>top && footer.top<bottom) bottom=footer.top;
    const header=root?.querySelector('header')?.getBoundingClientRect();
    if (header?.height>0 && header.bottom>top && header.bottom<bottom) top=header.bottom;
    return {top,bottom};
  }

  function visible(row) {
    const rect = row.getBoundingClientRect();
    if (rect.width<=0 || rect.height<=0 || rect.bottom<=0 || rect.top>=window.innerHeight) return false;
    const range=viewport(row);
    return range.bottom>range.top && rect.bottom>range.top && rect.top<range.bottom;
  }

  function keepScrollPosition(row, update) {
    const scroller=scrollParent(row);
    if (!scroller) { update(); return; }
    const max=Math.max(0,scroller.scrollHeight-scroller.clientHeight);
    const atBottom=max>0 && max-scroller.scrollTop<6;
    const range=viewport(row);
    const anchor=[...messageStates.keys()].find(node=>node.isConnected && node.getBoundingClientRect().top>=range.top && node.getBoundingClientRect().top<range.bottom);
    const before=anchor?.getBoundingClientRect().top;
    update();
    if (atBottom) scroller.scrollTop=scroller.scrollHeight-scroller.clientHeight;
    else if (before!==undefined && anchor.isConnected) {
      const shift=anchor.getBoundingClientRect().top-before;
      if (Math.abs(shift)>=1) scroller.scrollTop+=shift;
    }
  }

  function applySettings(next) {
    if (!next || next.viewToken !== viewToken || !matchesReportedView(getContext()) ||
        (next.chatId ?? null) !== currentContext.chatId || currentContext.settingsId!==(next.reportedSettingsId ?? null) ||
        currentContext.settingsAlias!==(next.reportedAlias ?? null)) {
      // 响应在瞬态 DOM 波动期间被跳过时立即触发重扫自愈，防止 contextReady 永久卡死在 false。
      if (!contextReady && document.querySelector('#main')) scheduleScan();
      return;
    }
    const changed = JSON.stringify(settings) !== JSON.stringify(next);
    const targetChanged = settings.receiveLang !== next.receiveLang;
    const readFields=['receiveLang','receiveSource','readRouteId','readPrompt','autoGroups','autoReceive','readConfigured','active'];
    const readingChanged=readFields.some(key=>settings[key]!==next[key]);
    const sendFields=['active','contactVerified','configured','sendBlockReason','sendEnabled','sendLang','sendSource','routeId','prompt','sendPreview','blockChinese'];
    if (sendFields.some(key => settings[key] !== next[key])) clearComposerStatus();
    settings = next;
    contextReady = true;
    clearTimeout(contextRetryTimer);
    contextRetryTimer = null;
    if (changed) {
      configVersion++;
      closePreview();
      if (targetChanged) {
        for (const state of messageStates.values()) if (!state.outgoing) removeMessageState(state);
      }
      if (readingChanged) {
        resetPendingReads();
        if (settings.autoReceive) {
          untranslatedArrivals = new WeakSet();
          untranslatedArrivalIds.clear();
        }
        const rows=[...messageStates.values()];
        if (rows.length) keepScrollPosition(rows[0].row,()=>{
          for (const state of rows) {
            state.output.hidden = !state.isOriginal && !settings.autoReceive;
            if (!settings.autoReceive) {
              state.manual=false;
              state.progress.hidden=true;
              state.button.hidden=true;
            }
          }
        });
      }
    }
    renderComposer(currentContext);
    renderMediaProgress(currentContext.media);
    renderCustomerHeader(currentContext);
    scheduleScan();
  }

  function reportContext(context, anchorsOnly = false) {
    if (!anchorsOnly) contextReady = false;
    clearTimeout(contextRetryTimer);
    contextRetryTimer = null;
    const report=++contextReport;
    reportInFlight = report;
    const { chatId, chatIds, name, isGroup, settingsId, settingsAlias, hasNativeDomId, selectedHasId, candidatePair, detailsConfirmed, detailsPhone, detailsAlias,
      currentIdentityCandidates, identityCandidates, identityConflict, messageAnchors } = context;
    const headerScope=contextHeaderScope(context);
    const selectionScope=contextSelectionScope(context);
    contextAcknowledgement = request({ type:'chatContext',chatId,chatIds,name,isGroup,settingsId,settingsAlias,hasNativeDomId,selectedHasId,candidatePair,detailsConfirmed,
      detailsPhone,detailsAlias,viewToken,headerScope,selectionScope,currentIdentityCandidates,identityCandidates,identityConflict,messageAnchors }).then(data => {
      if (reportInFlight===report) reportInFlight=0;
      if (contextReport===report) {
        if (data?.knownPolicyPair && context.root && context.root.getAttribute('data-wacn-linked-pair')!==data.knownPolicyPair) {
          context.root.setAttribute('data-wacn-linked-pair', data.knownPolicyPair);
          scheduleScan();
        }
        applySettings(data?.settings || data);
        applyCustomer(data?.customer);
      }
    }).catch(error => {
      if (reportInFlight===report) reportInFlight=0;
      if (contextReport===report) {
        status(error.message,true);
        if (!contextReady && document.querySelector('#main')) {
          contextRetryTimer = setTimeout(() => { contextRetryTimer = null; scheduleScan(); }, 350);
        }
      }
    });
  }

  function scan() {
    let nextContext = getContext();
    if (selectedIntent) {
      const intentExpired = selectedIntent.expired || (Date.now() - selectedIntent.startedAt >= 450);
      if (intentExpired) {
        selectedIntent = null;
      } else {
        const headerPending = selectedIntent.previous === nextContext.name && selectedIntent.title && selectedIntent.title !== nextContext.name;
        const sameNamePending = selectedIntent.sameName && selectedIntent.anchors.length > 0 &&
          selectedIntent.anchors.some(id=>nextContext.messageAnchors?.includes(id));
        if (headerPending || sameNamePending) return;
        selectedIntent = null;
      }
    }
    for (const [node, attribute] of [[nextContext.header,'data-wacn-chat-header'], [nextContext.selected,'data-wacn-chat-selection']]) {
      if (node && !node.hasAttribute(attribute)) node.setAttribute(attribute, crypto.randomUUID());
    }
    const identityChanged = currentContext?.chatId!==nextContext.chatId;
    const identitiesChanged = !sameChatIds(currentContext,nextContext);
    const policyIdentityChanged = !samePolicyIdentity(currentContext,nextContext);
    const proofChanged = currentContext?.detailsView !== nextContext.detailsView ||
      currentContext?.detailsConfirmed !== nextContext.detailsConfirmed ||
      currentContext?.detailsPhone !== nextContext.detailsPhone || currentContext?.detailsAlias !== nextContext.detailsAlias ||
      (currentContext?.candidatePair || []).join() !== (nextContext.candidatePair || []).join();
    const anchorsChanged = (currentContext?.messageAnchors || []).join() !== (nextContext.messageAnchors || []).join();
    const selectionScopeChanged = contextSelectionScope(currentContext) !== contextSelectionScope(nextContext);
    const sameCustomer = Boolean(currentContext?.settingsId && nextContext.settingsId &&
      [nextContext.settingsId,nextContext.settingsAlias].some(id => id && (id===currentContext.settingsId || id===currentContext.settingsAlias)));
    const revisedContact = policyIdentityChanged && currentContext?.settingsId && nextContext.settingsId && !sameCustomer;
    const switched = !sameView(currentContext,nextContext) || Boolean(identityChanged && currentContext?.chatId && nextContext.chatId && !sameCustomer || revisedContact);
    if (switched || identitiesChanged || policyIdentityChanged || proofChanged || !sameContext(currentContext,nextContext)) {
      if (switched || currentContext?.editor !== nextContext.editor) clearComposerStatus();
      configVersion++;
      draftVersion++;
      closePreview();
      if (switched) {
        clearMessages();
        previousTail = null;
        untranslatedArrivals = new WeakSet();
        untranslatedArrivalIds.clear();
        provisionalDate=null;
        const cachedProof = nextContext.root?.hasAttribute('data-wacn-linked-pair') || nextContext.root?.hasAttribute('data-wacn-verified-phone');
        nextContext.root?.removeAttribute('data-wacn-linked-pair');
        nextContext.root?.removeAttribute('data-wacn-verified-phone');
        viewToken=nextContext.root?crypto.randomUUID():null;
        if (viewToken) nextContext.root.setAttribute('data-wacn-context',viewToken);
        if (cachedProof) nextContext = getContext();
      }
      currentContext = nextContext;
      if (switched || identityChanged || identitiesChanged || policyIdentityChanged || proofChanged || (nextContext.root && !contextReady && !reportInFlight)) {
        customerView=null;
        observedCustomerDate=null;
        resetPendingReads();
        reportContext(nextContext);
      }
    } else if (nextContext.root && !contextReady && !reportInFlight) {
      currentContext=nextContext;
      reportContext(nextContext);
    } else if (anchorsChanged || selectionScopeChanged) {
      currentContext=nextContext;
      reportContext(nextContext,true);
    }
    const editor = nextContext.editor;
    if (editor && !nativeInputs.has(editor)) {
      nativeInputs.add(editor);
      editor.setAttribute('data-wacn-composer', crypto.randomUUID());
      request({ type: 'sessionReady' }).catch(() => {});
      editor.addEventListener('input', () => {
        if (editor === composerEditor) updateComposerPlaceholder();
        if (sending) return;
        draftVersion++;
        closePreview();
      });
      editor.addEventListener('compositionstart', () => {
        composingInputs.add(editor);
        if (editor === composerEditor) updateComposerPlaceholder();
      });
      editor.addEventListener('compositionend', () => {
        composingInputs.delete(editor);
        if (editor === composerEditor) updateComposerPlaceholder();
      });
    }
    renderComposer(nextContext);
    renderMediaProgress(nextContext.media);
    renderCustomerHeader(nextContext);
    if (!contextReady || !viewToken || !settings.active || nextContext.detailsView) return;
    const rows = dom.messageRows(nextContext.root);
    observeCustomerDate(nextContext,rows);
    const arrivals = newlyReceived(rows);
    const freshRows = new Set(arrivals.map(message => message.row));
    if (!settings.autoReceive) for (const message of arrivals) rememberUntranslatedArrival(message);
    observeScrollSources(nextContext,rows);
    const presentRows = new Set(rows.map(message => message.row));
    for (const state of messageStates.values()) {
      if (!presentRows.has(state.row) || !state.host.isConnected) removeMessageState(state);
    }
    for (const message of rows) {
      if (!settings.autoReceive && !message.outgoing && (untranslatedArrivals.has(message.row) || untranslatedArrivalIds.has(message.rawId))) {
        rememberUntranslatedArrival(message);
        const state=messageStates.get(message.row);
        if (state && !state.done) removeMessageState(state);
        continue;
      }
      if (!messageStates.has(message.row) && !visible(message.row)) continue;
      const { element, text } = dom.messageText(message.row);
      let state = messageStates.get(message.row);
      if (state && (state.text!==text || state.outgoing!==message.outgoing || state.rawId!==message.rawId && (!state.done || state.isOriginal))) {
        removeMessageState(state);
        state=null;
      }
      if (state && state.rawId!==message.rawId) {
        Object.assign(state,message);
        state.done=false;
        resetCacheCheck(state);
      }
      if (!element || !text || text.length>6000 || !isTranslatable(text,message.outgoing)) continue;
      if (!state) state = makeMessageState(message, text, element, freshRows.has(message.row));
    }
    pumpReads();
  }

  function scheduleScan() { if (!scanTimer) scanTimer = setTimeout(() => { scanTimer = null; scan(); }, 55); }
  function selectingConversation(event) {
    if ((!event.isTrusted && !qa) ||
        (event.type==='click' && event.button!==0) ||
        (event.type==='keydown' && (event.repeat || !['Enter',' '].includes(event.key)))) return;
    if (!(event.target instanceof Element)) return;
    const side = event.target.closest('#pane-side');
    const row = side && event.target.closest('[role="row"],[role="listitem"],[data-testid="cell-frame-container"]');
    if (!row || !side.contains(row)) return;
    const actionControl = event.target.closest('button,[aria-haspopup],[data-icon*="down" i],[data-icon*="menu" i]');
    if (actionControl && row.contains(actionControl) && actionControl !== row) return;
    const title = row.querySelector('[data-testid="cell-frame-title"] [title],[data-testid="cell-frame-title"],span[title]');
    const name = (title?.getAttribute('title') || title?.textContent || '').trim().slice(0,180);
    const selected = currentContext?.selected;
    const rowIsSelected = Boolean(row.matches('[aria-selected="true"]') || row.querySelector('[aria-selected="true"]'));
    if (selectedIntent?.row===row || (selected && (selected.contains(row) || row.contains(selected)) && (!name || currentContext.name===name)) ||
        (rowIsSelected && name && currentContext?.name===name) ||
        (!selected && lastActivatedRow===row && name && currentContext?.name===name)) return;
    const prior = currentContext;
    lastActivatedRow=row;
    const intent = { row, title:name, previous:prior?.name, sameName:Boolean(name && name===prior?.name),
      anchors:prior?.messageAnchors || [], startedAt:Date.now(), expired:false };
    selectedIntent=intent;
    // Clear the dispatch gate before the native list handler can reuse a header or an editor for a namesake.
    contextReady=false;
    contextReport++;
    reportInFlight=0;
    draftVersion++;
    configVersion++;
    clearPlaceholder();
    clearMediaPlaceholder();
    clearComposerStatus();
    closePreview();
    renderCustomerHeader();
    prior?.root?.removeAttribute('data-wacn-context');
    prior?.root?.removeAttribute('data-wacn-linked-pair');
    currentContext=null;
    viewToken=null;
    customerView=null;
    request({type:'chatContext',chatIds:[],viewToken:null}).catch(()=>{});
    scheduleScan();
    setTimeout(()=>{ if (selectedIntent===intent) { intent.expired=true; scheduleScan(); } },450);
  }
  window.addEventListener('click',selectingConversation,true);
  window.addEventListener('keydown',selectingConversation,true);
  document.addEventListener('scroll',scheduleScan,{capture:true,passive:true});
  document.addEventListener('selectionchange', () => renderCustomerHeader());
  window.addEventListener('resize',scheduleScan,{passive:true});
  // A virtualized or hidden web view may move its viewport before Chromium delivers a scroll event.
  // 同时兜底自愈：若已有活跃聊天且 contextReady 为 false 且无在途上报，自动触发一次重扫。
  setInterval(()=>{
    if (settings.active && contextReady && scrollSources.length && readScrollSignature()!==scrollSignature) scheduleScan();
    else if (!contextReady && !reportInFlight && !selectedIntent && document.querySelector('#main')) scheduleScan();
  },180);
  const observer = new MutationObserver(records => {
    const isOwnNode = node => node instanceof Element && node.matches('.wacn-sent,.wacn-received,.wacn-customer-tools,[data-wacn-send-progress],[data-wacn-media-progress],#wacn-toolbar');
    if (records.some(record => record.type !== 'childList' || [...record.addedNodes, ...record.removedNodes].some(node => !isOwnNode(node)))) scheduleScan();
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: dom.contextAttributes });

  async function confirmContactProbe(message) {
    const requestedToken = message.viewToken;
    const reply = reason => request({type:'contactConfirmationResult',viewToken:requestedToken,probeId:message.probeId,reason}).catch(()=>{});
    if (requestedToken!==viewToken) return reply('view-changed');
    let context=getContext();
    if (!contextReady || !matchesReportedView(context)) {
      scan();
      await contextAcknowledgement;
      context=getContext();
    }
    if (requestedToken!==viewToken || !contextReady || !matchesReportedView(context)) return reply('view-changed');
    dom.openContactDetails(context, async (verified,reason) => {
      if (requestedToken!==viewToken) { reply('view-changed'); return; }
      if (!verified) { reply(reason || 'unavailable'); return; }
      scan();
      await contextAcknowledgement;
      const verifiedContext=getContext();
      reply(requestedToken!==viewToken ? 'view-changed' : verifiedContext.identityConflict ? 'identity-conflict'
        : verifiedContext.detailsConfirmed && settings.contactVerified ? 'verified' : 'unavailable');
    });
  }

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === 'settingsChanged') applySettings(message.settings);
    if (message.type === 'sentOriginal') acceptOriginal(message.result || {});
    if (message.type === 'toolbarAction' && message.action === 'preview') {
      const media=dom.mediaPreview();
      if (media) prepareMediaDraft(media,true);
      else prepareDraft(true);
    }
    if (message.type === 'toolbarAction' && message.action === 'confirmContact') void confirmContactProbe(message).catch(()=>{});
    if (message.type === 'toolbarAction' && message.action === 'insertReply') fillReply(message);
    if (message.type === 'toolbarAction' && message.action === 'customerState') applyCustomer(message.customer);
    if (message.type === 'allowNativeSend' && (validMediaGate(message.gate) ||
      (sending && committingSend?.ticket === message.gate?.ticket && committingSend.text === message.gate.text && validGate(message.gate)))) {
      nativeGate = message.gate;
      request({ type: 'sendGateReady', ticket: message.gate.ticket }).catch(() => { nativeGate = null; });
    }
    if (message.type === 'clearNativeSend' && nativeGate?.ticket === message.ticket) nativeGate = null;
  });

  scan();
})();
