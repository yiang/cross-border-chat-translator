'use strict';

const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { createWhatsAppDOM } = require('./whatsapp-dom.cjs');

function readComposerInPage() { return createWhatsAppDOM().readComposer(); }

function sameComposer(a, b) {
  return Boolean(a && b && a.root && a.composer && a.root === b.root && a.composer === b.composer &&
    a.contact === b.contact && a.settingsId===b.settingsId && a.settingsAlias===b.settingsAlias &&
    !a.identityConflict && !b.identityConflict &&
    a.headerScope===b.headerScope &&
    (a.selectionScope===b.selectionScope || (!a.selectedHasId && !b.selectedHasId)));
}

// Serialized into an isolated world with access to the rendered page.
function createMediaEditor(dom) {
  const ids = new WeakMap();
  let serial=0, userVersion=0, syntheticEdit=false;
  const applied=new Map();
  const changedByUser=event=>{
    if (!event.isTrusted || !(event.target instanceof Node)) return;
    if (syntheticEdit && event.type==='keydown' &&
        ((event.ctrlKey && event.key?.toLowerCase()==='a') || event.key==='Backspace' || event.key==='Control' || event.key==='Delete')) {
      return;
    }
    const preview=dom.mediaPreview();
    if (preview?.node.contains(event.target) && !preview.button.contains(event.target) &&
        !(event.type==='keydown' && event.key==='Enter' && !event.shiftKey && !event.isComposing)) userVersion++;
  };
  for (const type of ['pointerdown','keydown','paste','cut','drop','compositionstart']) {
    document.addEventListener(type,changedByUser,true);
  }
  const delay = ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const text = editor=>{
    const raw = ('value' in editor ? editor.value : editor.innerText ?? editor.textContent ?? '').replace(/\r\n/g,'\n').replace(/[\u200b\ufeff]/g,'');
    return raw.trim() ? raw.replace(/\n+$/,'') : '';
  };
  const key = (node,source) => {
    const old=ids.get(node);
    if (old?.source===source) return old.id;
    const id=String(++serial);
    ids.set(node,{source,id});
    return id;
  };
  const enabled = node => node && !node.disabled && node.getAttribute('aria-disabled')!=='true';
  const itemSelected = node => node.matches('[aria-selected="true"],[aria-pressed="true"],[aria-current="true"],[data-selected="true"],[data-state="active"],.selected,.active') ||
    Boolean(node.closest('[aria-selected="true"],[data-selected="true"],[data-state="active"]'));

  function setSyntheticEdit(active) { syntheticEdit = active === true; return true; }

  function inspect() {
    const preview=dom.mediaPreview();
    const scope=dom.readComposer();
    if (!preview?.editor || !scope?.root || scope.identityConflict) throw new Error('暂时无法确认图片预览或联系人，附件和配文已保留。');
    const {node,button,editor}=preview;
    const exactThumbs=[...node.querySelectorAll('[data-testid="media-editor-attachment-thumb"]')]
      .filter(el=>el!==button && el.getClientRects().length);
    let thumbnails;
    if (exactThumbs.length) {
      thumbnails = exactThumbs;
    } else {
      const controls=new Set();
      const candidates=node.querySelectorAll(dom.mediaThumbnailSelector+',button[aria-pressed],button[aria-current],[role="button"][aria-pressed]');
      for (const candidate of candidates) {
        const control=candidate.closest('[data-testid="media-editor-attachment-thumb"],[role="tab"],button,[role="button"],[tabindex="0"],[data-media-item]') || candidate;
        if (control!==button && node.contains(control) && control.getClientRects().length &&
            (control.matches('[data-media-item],[data-media-id],[data-testid="media-editor-attachment-thumb"]') || control.querySelector('img,video,canvas'))) controls.add(control);
      }
      thumbnails=[...controls].filter(control=>![...controls].some(other=>other!==control && control.contains(other)));
    }
    const declaredCount=dom.mediaSendCount(button);
    if (thumbnails.length>30 || (declaredCount>1 && declaredCount!==thumbnails.length)) {
      throw new Error('暂时无法区分每张图片的配文，附件和配文已保留。');
    }
    const items=thumbnails.map(control=>{
      const previewMedia=control.querySelector('img,video,canvas');
      const source=control.getAttribute('data-media-id') || previewMedia?.currentSrc || previewMedia?.getAttribute('src') || control.getAttribute('aria-label') || '';
      return {id:key(control,source),control,selected:itemSelected(control)};
    });
    if (!items.length) {
      const media=node.querySelector('img,video,canvas');
      items.push({id:key(media || node,media?.currentSrc || media?.getAttribute('src') || ''),control:null,selected:true});
    }
    const selected=items.filter(item=>item.selected);
    if (items.length===1 && !selected.length) selected.push(items[0]);
    if (selected.length!==1 || (items.length>1 && selected.some(item=>!enabled(item.control)))) {
      throw new Error('暂时无法确认正在编辑哪张图片，附件和配文已保留。');
    }
    const previewId=key(node,'preview');
    node.setAttribute('data-wacn-media-preview',previewId);
    button.setAttribute('data-wacn-media-send',previewId);
    return {preview,scope,items,ids:items.map(item=>item.id),selected:selected[0].id,previewId,caption:text(editor)};
  }

  function sameOwner(a,b) {
    return a.root===b.root && a.headerScope===b.headerScope &&
      (a.selectionScope===b.selectionScope || (!a.selectedHasId && !b.selectedHasId)) &&
      a.settingsId===b.settingsId && a.settingsAlias===b.settingsAlias && a.contact===b.contact;
  }
  function checkBatch(expected, version = expected.version) {
    const current=inspect();
    if (version!==userVersion || current.previewId!==expected.previewId || !sameOwner(expected.scope,current.scope) ||
        current.ids.join()!==expected.ids.join()) throw new Error('聊天、图片或配文已经变化，请检查后再发送。');
    return current;
  }
  async function choose(expected,id,version) {
    let current=checkBatch(expected,version);
    if (current.selected===id) return current;
    const item=current.items.find(item=>item.id===id);
    if (!enabled(item?.control)) throw new Error('图片预览已经变化，配文已保留。');
    item.control.click();
    for(let attempt=0;attempt<10;attempt++){
      await delay(70);
      current=checkBatch(expected,version);
      if (current.selected!==id) continue;
      await delay(55);
      current=checkBatch(expected,version);
      if (current.selected===id) return current;
    }
    throw new Error('无法读取所选图片的配文，图片仍在预览中。');
  }

  async function capture() {
    const initial=inspect();
    if (!enabled(initial.preview.button)) throw new Error('请等图片加载后再发送。');
    const expected={scope:initial.scope,ids:initial.ids,selected:initial.selected,previewId:initial.previewId,version:userVersion};
    const captions=[];
    try {
      for (const id of expected.ids) captions.push((await choose(expected,id)).caption);
    } finally {
      await choose(expected,expected.selected).catch(()=>{});
    }
    const restored=checkBatch(expected);
    if (restored.selected!==expected.selected) throw new Error('图片预览已经变化，请检查后再发送。');
    const {root,contact,headerScope,selectionScope,settingsId,settingsAlias,chatId,hasNativeDomId,selectedHasId}=expected.scope;
    return {...expected,scope:{root,contact,headerScope,selectionScope,settingsId,settingsAlias,chatId,hasNativeDomId,selectedHasId},captions};
  }

  function focusAndSelect(editor) {
    editor.focus();
    if (typeof editor.select==='function') editor.select();
    else {
      const range=document.createRange();
      range.selectNodeContents(editor);
      const selection=window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return editor===document.activeElement || editor.contains(document.activeElement);
  }

  async function beginApply(ticket,expected) {
    const latest=await capture();
    if (latest.version!==expected.version || latest.previewId!==expected.previewId || !sameOwner(expected.scope,latest.scope) ||
        latest.ids.join()!==expected.ids.join() || latest.selected!==expected.selected ||
        latest.captions.some((value,index)=>value!==expected.captions[index])) throw new Error('图片或配文已修改，本次发送已取消。');
    applied.set(ticket,{expected,previous:expected.captions,writes:new Map(),rollbackVersion:null});
    return true;
  }

  async function prepareWrite(ticket,index,expectedBefore) {
    const action=applied.get(ticket);
    if (!action) throw new Error('图片发送已失效，请检查后重试。');
    const current=await choose(action.expected,action.expected.ids[index]);
    if (current.caption!==expectedBefore) throw new Error('配文已修改，本次发送已取消。');
    action.writes.set(index,null);
    const focused=focusAndSelect(current.preview.editor);
    if (!focused) throw new Error('无法聚焦图片配文输入框，发送已暂停。');
    return {hasContent:Boolean(current.caption)};
  }

  async function verifyWrite(ticket,index,expectedAfter) {
    const action=applied.get(ticket);
    if (!action) return false;
    const expectedId=action.expected.ids[index];
    for (let attempt=0;attempt<12;attempt++) {
      const current=checkBatch(action.expected);
      if (current.selected===expectedId && text(current.preview.editor)===expectedAfter) {
        action.writes.set(index,expectedAfter);
        return true;
      }
      await delay(35);
    }
    return false;
  }

  async function finishApply(ticket,outputs) {
    const action=applied.get(ticket);
    if (!action) throw new Error('图片发送已失效，请检查后重试。');
    const {expected}=action;
    const final=await choose(expected,expected.selected);
    const selectedIndex=expected.ids.indexOf(expected.selected);
    if (final.caption!==outputs[selectedIndex]) throw new Error('图片配文发生变化，发送已暂停。');
    return true;
  }

  function rollbackPlan(ticket) {
    const action=applied.get(ticket);
    if (!action) return [];
    action.rollbackVersion=userVersion;
    return [...action.writes.entries()].reverse().map(([index,written])=>({index,written,original:action.previous[index]}));
  }

  async function prepareRollbackItem(ticket,index,written) {
    const action=applied.get(ticket);
    if (!action) return null;
    try {
      const current=await choose(action.expected,action.expected.ids[index],action.rollbackVersion);
      if (written!==null && current.caption!==written && current.caption===action.previous[index]) return null;
      if (current.caption===action.previous[index]) return null;
      if (!focusAndSelect(current.preview.editor)) return null;
      return {hasContent:Boolean(current.caption)};
    } catch { return null; }
  }

  async function finishRollback(ticket) {
    const action=applied.get(ticket);
    if (!action) return;
    applied.delete(ticket);
    await choose(action.expected,action.expected.selected,action.rollbackVersion ?? userVersion).catch(()=>{});
  }

  async function send(ticket) {
    const action=applied.get(ticket);
    if (!action) return {issued:false,submitted:false};
    const current=checkBatch(action.expected);
    if (current.selected!==action.expected.selected || !enabled(current.preview.button)) return {issued:false,submitted:false};
    applied.delete(ticket);
    current.preview.button.click();
    for(let attempt=0;attempt<20;attempt++){
      if (!current.preview.node.isConnected || dom.mediaPreview()?.node!==current.preview.node) return {issued:true,submitted:true};
      await delay(60);
    }
    return {issued:true,submitted:false};
  }
  return {capture,setSyntheticEdit,beginApply,prepareWrite,verifyWrite,finishApply,rollbackPlan,prepareRollbackItem,finishRollback,send};
}

function createNativeEditor(dom, makeMediaEditor) {
  const pending = new Map();
  const unmatchedTexts = new Set();
  let unmatchedView = null;
  const rowAttribute = 'data-wacn-row-token';
  const rootNode = () => document.querySelector('#main');

  function matches(expected, current = dom.readComposer()) {
    return Boolean(current && current.root === expected.root && current.composer === expected.composer &&
      current.contact === expected.contact && current.chatId === expected.chatId && current.settingsId===expected.settingsId &&
      !current.identityConflict &&
      current.settingsAlias===expected.settingsAlias && current.headerScope===expected.headerScope &&
      (current.selectionScope===expected.selectionScope || (!expected.selectedHasId && !current.selectedHasId)));
  }

  function sendButton() {
    const footer = rootNode()?.querySelector('footer');
    const button = footer && [...footer.querySelectorAll('button,[role="button"]')].find(candidate => dom.isNativeSend(candidate));
    return button && !button.disabled && button.getAttribute('aria-disabled') !== 'true' ? button : null;
  }

  function select(expected, selectText) {
    const composer = dom.readComposer();
    if (!matches(expected, composer) || composer.text !== expected.text) return false;
    const editor = dom.input();
    if (!editor) return false;
    editor.focus();
    if (selectText) {
      const range = document.createRange();
      range.selectNodeContents(editor);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return editor === document.activeElement || editor.contains(document.activeElement);
  }

  function ready(expected, timeoutMs) {
    return new Promise(resolve => {
      const editor = dom.input();
      const root = rootNode();
      if (!editor || !root) { resolve(false); return; }
      let timer;
      const observer = new MutationObserver(check);
      function finish(confirmed) {
        observer.disconnect();
        clearTimeout(timer);
        editor.removeEventListener('input', check);
        resolve(confirmed);
      }
      function check() {
        const current = dom.readComposer();
        if (!matches(expected, current)) finish(false);
        else if (current.focused && current.text === expected.text && sendButton()) finish(true);
      }
      observer.observe(root, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['aria-disabled','disabled','aria-label','data-icon']});
      editor.addEventListener('input', check);
      timer = setTimeout(() => finish(false), timeoutMs);
      check();
    });
  }

  function deferred() {
    let resolvePromise;
    const promise = new Promise(resolve => { resolvePromise = resolve; });
    return { promise, resolve:resolvePromise };
  }

  function rowId(message) {
    const id = message.messageId || message.rawId || message.row.getAttribute('data-id');
    return typeof id === 'string' && id.length <= 300 ? id : null;
  }

  function normalizedMessage(text) { return text.replace(/\r\n/g,'\n').normalize(); }

  function read() {
    const composer = dom.readComposer();
    if (!composer) return composer;
    const editor = dom.input();
    const rawText = editor?.innerText ?? editor?.textContent;
    const originalText = typeof rawText === 'string' && rawText.length<=6000 && rawText.trim()===composer.text ? rawText : composer.text;
    return { ...composer, originalText };
  }

  function start(expected, ticket, rowToken, trackOriginal) {
    const current = dom.readComposer();
    const root = rootNode();
    const editor = dom.input(root);
    const button = sendButton();
    if (!root || !editor || !button || !matches(expected, current) || current.text !== expected.text || !current.focused) return null;

    const initialChat = dom.context(root);
    const header = dom.chatHeader(root);
    const before = trackOriginal ? dom.messageRows(root) : [];
    const oldRows = new Set(before.map(message => message.row));
    const oldIds = new Set(before.map(rowId).filter(Boolean));
    const knownAddresses = new Set([expected.chatId,expected.settingsId,expected.settingsAlias].filter(Boolean));
    if (unmatchedView !== expected.root) {
      unmatchedTexts.clear();
      unmatchedView = expected.root;
    }
    const comparable = normalizedMessage(expected.text);
    const rememberUnmatched = () => {
      if (unmatchedView !== expected.root) return;
      unmatchedTexts.add(comparable);
      if (unmatchedTexts.size>128) unmatchedTexts.delete(unmatchedTexts.values().next().value);
    };
    const transaction = {
      expected, submission:deferred(), original:deferred(), stable:deferred(),
      confirmed:false, local:null, wrapper:null, closed:false, submitting:true,
      trackOriginal:trackOriginal && !unmatchedTexts.has(comparable)
    };
    // If an identical prior send has no row yet, a future row cannot safely be assigned.
    // Assign neither draft to an ambiguous row.
    for (const other of pending.values()) {
      if (!other.closed && other.trackOriginal && !other.local &&
          other.expected.root === expected.root && other.expected.contact === expected.contact &&
          normalizedMessage(other.expected.text) === comparable) {
        other.trackOriginal = false;
        transaction.trackOriginal = false;
        other.stopOriginal();
        rememberUnmatched();
      }
    }
    pending.set(ticket, transaction);
    const started = performance.now();
    let clickMs = 0;
    let confirmationTimer, matchingTimer;
    const observer = new MutationObserver(scan);

    function settleOriginal() {
      if (transaction.closed) return;
      observer.disconnect();
      editor.removeEventListener('input', scan);
      clearTimeout(matchingTimer);
      transaction.closed = true;
      if (transaction.trackOriginal && !transaction.local) rememberUnmatched();
      transaction.original.resolve(null);
      transaction.stable.resolve(null);
    }
    transaction.stopOriginal = settleOriginal;

    function settleSubmission(confirmed) {
      if (confirmed) transaction.confirmed = true;
      if (!transaction.submitting) return;
      transaction.submitting = false;
      clearTimeout(confirmationTimer);
      transaction.submission.resolve({confirmed, clickMs, submissionMs:performance.now()-started});
      if (!transaction.trackOriginal) settleOriginal();
    }

    function scan() {
      const moved = root !== rootNode() || root.getAttribute('data-wacn-context') !== expected.root ||
        header !== dom.chatHeader(root);
      const chat = moved ? null : dom.context(root);
      const selectedSwitched = initialChat.selected !== chat.selected &&
        ((initialChat.selectedHasId || chat.selectedHasId) ||
          Boolean(initialChat.selected && chat.selected && initialChat.selected.isConnected && chat.selected.isConnected));
      if (!chat || chat.pane !== initialChat.pane || chat.name !== initialChat.name ||
          selectedSwitched ||
          chat.identityConflict || (knownAddresses.size && chat.chatId && !knownAddresses.has(chat.chatId))) {
        settleSubmission(false);
        settleOriginal();
        return;
      }
      if (!transaction.confirmed) {
        const activeEditor = dom.input(root);
        if (!activeEditor || dom.inputText(activeEditor) !== '') return;
        settleSubmission(true);
      }
      if (!transaction.trackOriginal || !transaction.confirmed || transaction.closed) return;
      const rows = dom.messageRows(root);
      const belongsToCurrentView = message => message.outgoing &&
        (!knownAddresses.size || !message.identity || knownAddresses.has(message.identity.chatId));
      if (transaction.local) {
        let matched = rows.find(message => message.row === transaction.local && belongsToCurrentView(message));
        if (!matched && !transaction.local.isConnected && transaction.wrapper?.isConnected) {
          const replacements = rows.filter(message => message.row !== transaction.wrapper && transaction.wrapper.contains(message.row));
          if (replacements.length === 1 && belongsToCurrentView(replacements[0]) && !replacements[0].row.hasAttribute(rowAttribute)) {
            matched = replacements[0];
            matched.row.setAttribute(rowAttribute,rowToken);
            transaction.local = matched.row;
          }
        }
        const text = matched ? dom.messageText(matched.row).text : '';
        if (!matched || matched.row.getAttribute(rowAttribute) !== rowToken || normalizedMessage(text) !== comparable) {
          settleOriginal();
          return;
        }
        if (matched.messageId && matched.identity) {
          transaction.stable.resolve({chatId:matched.identity.chatId,messageId:matched.messageId,rowToken,text});
          settleOriginal();
        }
        return;
      }

      const knownOld = message => oldRows.has(message.row) || oldIds.has(rowId(message));
      const anchor = rows.findLastIndex(knownOld);
      if (before.length && anchor === -1) return;
      const fresh = rows.slice(anchor + 1).filter(message => !knownOld(message) &&
        belongsToCurrentView(message) && !message.row.hasAttribute(rowAttribute) &&
        normalizedMessage(dom.messageText(message.row).text) === comparable);
      if (fresh.length > 1) { settleOriginal(); return; }
      if (fresh.length !== 1) return;
      const matched = fresh[0];
      // With no pre-send rows to anchor to, don't guess if other history just loaded.
      if (!before.length && rows.length !== 1) { settleOriginal(); return; }
      matched.row.setAttribute(rowAttribute, rowToken);
      transaction.local = matched.row;
      const wrapper = matched.row.parentElement?.closest('[data-id^="true_"]');
      transaction.wrapper = wrapper && initialChat.pane.contains(wrapper) ? wrapper : null;
      const messageId = matched.messageId;
      transaction.original.resolve({chatId:matched.identity?.chatId??expected.chatId,messageId,rowToken,text:dom.messageText(matched.row).text});
      if (messageId) {
        transaction.stable.resolve(null);
        settleOriginal();
      }
    }

    observer.observe(root, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['data-id','data-testid','class','data-wacn-context']});
    editor.addEventListener('input', scan);
    confirmationTimer = setTimeout(() => settleSubmission(false), 450);
    matchingTimer = setTimeout(settleOriginal, 12000);
    // Native click may synchronously dispatch an input event. Defer that observer check until
    // the handler returned, so the submit timing is complete before the result is delivered.
    editor.removeEventListener('input', scan);
    const clickStarted = performance.now();
    try {
      button.click();
      clickMs = performance.now() - clickStarted;
      editor.addEventListener('input', scan);
      scan();
    } catch {
      // The click was attempted. Its listeners can already have sent the message.
      settleSubmission(false);
    }
    return {issued:true,oldMessageIds:[...oldIds].filter(id=>dom.parseMessageId(id)).slice(-512)};
  }

  function result(ticket, phase) { return pending.get(ticket)?.[phase]?.promise ?? null; }
  function release(ticket) { pending.delete(ticket); }
  const media=makeMediaEditor(dom);
  return {
    read, select, ready, start, result, release,
    mediaCapture:media.capture, mediaSetSyntheticEdit:media.setSyntheticEdit,
    mediaBeginApply:media.beginApply, mediaPrepareWrite:media.prepareWrite,
    mediaVerifyWrite:media.verifyWrite, mediaFinishApply:media.finishApply,
    mediaRollbackPlan:media.rollbackPlan, mediaPrepareRollbackItem:media.prepareRollbackItem,
    mediaFinishRollback:media.finishRollback, mediaSend:media.send
  };
}

function createEditorBridge(getContents, getRevision, {
  onSentOriginal = () => {}, onOriginalTracking = () => {}, onOriginalTrackingEnd = () => {}
} = {}) {
  const tickets = new Map();
  const gates = new Map();
  let committing = false;
  const stateKey = JSON.stringify('native-editor-' + randomUUID());
  const setup = 'globalThis[' + stateKey + '] ||= (' + createNativeEditor.toString() + ')((' + createWhatsAppDOM.toString() + ')(),(' + createMediaEditor.toString() + '))';

  async function run(method, ...args) {
    const code = '(' + setup + ').' + method + '(' + args.map(value => JSON.stringify(value)).join(',') + ')';
    return getContents().executeJavaScriptInIsolatedWorld(947, [{ code }], true);
  }

  async function read() { return run('read'); }

  function notify(channel, value) {
    const contents = getContents();
    if (!contents.isDestroyed()) contents.send(channel, value);
  }

  function invalidate() {
    tickets.clear();
    for (const [ticket, gate] of gates) {
      gate.reject(new Error('设置已改变，发送已取消。'));
      notify('translation:clear-gate', { ticket });
    }
    gates.clear();
  }

  async function snapshot(original) {
    const current = await read();
    if (!current?.composer || !current.root || current.text !== original.trim()) {
      throw new Error('聊天或输入内容已变化，请重新发送。');
    }
    return { ...current, revision:getRevision() };
  }

  function issue(expected, translated, { preserveOriginal = false } = {}) {
    const ticket = randomUUID();
    for (const [id, entry] of tickets) if (Date.now() - entry.created > 90000) tickets.delete(id);
    if (tickets.size >= 20) tickets.delete(tickets.keys().next().value);
    tickets.set(ticket, { expected, translated, preserveOriginal, created:Date.now() });
    return ticket;
  }

  function acknowledge(ticket) { gates.get(ticket)?.resolve(); }

  async function selectDraft(expected, currentText, selectText) {
    const contents = getContents();
    contents.focus();
    if (!await run('select', { ...expected, text:currentText }, selectText)) {
      throw new Error('聊天或草稿发生变化，发送已取消。');
    }
    if (selectText) {
      contents.sendInputEvent({type:'keyDown', keyCode:'A', modifiers:['control']});
      contents.sendInputEvent({type:'keyUp', keyCode:'A', modifiers:['control']});
    }
  }

  function openNativeGate(ticket, expected) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('发送校验超时，消息未自动发送。')), 1500);
      gates.set(ticket, {
        resolve:() => { clearTimeout(timer); resolve(); },
        reject:error => { clearTimeout(timer); reject(error); }
      });
      const gate=expected.previewId ? {kind:'media',previewId:expected.previewId,root:expected.scope.root,contact:expected.scope.contact} :
        {text:expected.text,composer:expected.composer,root:expected.root,contact:expected.contact};
      notify('translation:native-gate', {ticket,...gate});
    });
  }

  async function publishOriginal(ticket, expected, translated) {
    try {
      const local = await run('result', ticket, 'original');
      if (!local) return;
      const payload = { ticket, chatId:expected.chatId, text:translated, original:expected.originalText ?? expected.text, viewToken:expected.root };
      await onSentOriginal({ ...payload, ...local });
      if (!local.messageId) {
        const stable = await run('result', ticket, 'stable');
        if (stable) await onSentOriginal({ ...payload, ...stable });
      }
    } catch { /* WhatsApp was closed or navigated. Unverified originals are not saved. */ }
    finally { await run('release', ticket).catch(() => {}); }
  }

  async function commit(ticket) {
    const entry = tickets.get(ticket);
    tickets.delete(ticket);
    if (!entry || entry.outputs || Date.now() - entry.created > 90000) throw new Error('该次发送已失效，请重新发送。');
    if (committing) throw new Error('另一条消息正在发送，请稍后重试。');
    committing = true;
    const { expected, translated, preserveOriginal } = entry;
    const changed = translated !== expected.text;
    const outgoing = { ...expected, text:translated };
    const timings = {};
    const started = performance.now();
    let sendIssued = false;
    let tracking = null;
    let nativeStarted = false;
    const elapsed = time => Math.round(performance.now() - time);
    try {
      if (expected.revision !== getRevision()) throw new Error('设置已改变，发送已取消。');
      await selectDraft(expected, expected.text, changed);
      timings.focusMs = elapsed(started);
      const prepareStarted = performance.now();
      if (expected.revision !== getRevision()) throw new Error('聊天或设置已变化，发送已取消。');
      if (changed) await getContents().insertText(translated);
      if (!await run('ready', outgoing, 600) || expected.revision !== getRevision()) {
        throw new Error('未能确认译文已正确写入，发送已取消。');
      }
      timings.composerReadyMs = elapsed(prepareStarted);
      const gateStarted = performance.now();
      await openNativeGate(ticket,outgoing);
      timings.gateMs = elapsed(gateStarted);
      if (expected.revision !== getRevision()) throw new Error('聊天或草稿发生变化，发送已取消。');

      if (changed && preserveOriginal) {
        tracking = { ticket, viewToken:expected.root, chatId:expected.chatId, contactId:expected.settingsId,
          text:translated, original:expected.originalText ?? expected.text };
        onOriginalTracking(tracking);
      }
      nativeStarted = true;
      const result = await run('start', outgoing, ticket, randomUUID(), changed);
      sendIssued = Boolean(result?.issued);
      if (!sendIssued) {
        if (tracking) onOriginalTrackingEnd(tracking);
        throw new Error('找不到可用的发送按钮，消息未自动发送。');
      }
      if (tracking) onOriginalTracking({ticket,oldMessageIds:result.oldMessageIds});
      const submissionResult = run('result', ticket, 'submission');
      if (changed) void publishOriginal(ticket,expected,translated);
      const submission = await submissionResult;
      timings.nativeClickMs = Math.round(submission?.clickMs || 0);
      timings.submissionMs = Math.round(submission?.submissionMs || 0);
      timings.totalMs = elapsed(started);
      const submitted = Boolean(submission?.confirmed);
      if (!changed) void run('release', ticket).catch(() => {});
      return { submitted, text:translated, original:expected.text, messageId:null, chatId:expected.chatId, timings };
    } catch (error) {
      if (!sendIssued && changed) {
        if (tracking && !nativeStarted) onOriginalTrackingEnd(tracking);
        try {
          const current = await read();
          if (sameComposer(expected,current) && current.text === translated) {
            await selectDraft(expected,translated,true);
            const selected = await read();
            if (sameComposer(expected,selected) && selected.focused && selected.text===translated) {
              await getContents().insertText(expected.originalText ?? expected.text);
            }
          }
        } catch { /* A moved or edited draft must never be overwritten. */ }
      }
      throw error;
    } finally {
      gates.delete(ticket);
      committing = false;
      notify('translation:clear-gate', { ticket });
    }
  }

  async function snapshotMedia() {
    const revision=getRevision();
    const expected=await run('mediaCapture');
    if (revision!==getRevision()) throw new Error('聊天或翻译设置已变化，图片和配文已保留。');
    return {...expected,revision};
  }

  function issueMedia(expected,outputs) {
    const ticket=issue(expected,null);
    tickets.get(ticket).outputs=outputs;
    return ticket;
  }

  async function writeMediaCaption(value, hasContent) {
    const contents = getContents();
    await run('mediaSetSyntheticEdit', true);
    try {
      contents.focus();
      if (hasContent) {
        contents.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers: ['control'] });
        contents.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers: ['control'] });
      }
      if (value) {
        await contents.insertText(value);
      } else if (hasContent) {
        contents.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' });
        contents.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' });
      }
    } finally {
      await run('mediaSetSyntheticEdit', false).catch(() => {});
    }
  }

  async function rollbackMedia(ticket) {
    try {
      const steps = await run('mediaRollbackPlan', ticket);
      for (const step of steps || []) {
        const prep = await run('mediaPrepareRollbackItem', ticket, step.index, step.written);
        if (!prep) continue;
        await writeMediaCaption(step.original, prep.hasContent);
      }
    } catch { /* 保持现场，避免覆盖用户已改动的配文。 */ }
    finally {
      await run('mediaFinishRollback', ticket).catch(() => {});
    }
  }

  async function commitMedia(ticket) {
    const entry=tickets.get(ticket);
    tickets.delete(ticket);
    if (!entry?.outputs || Date.now()-entry.created>90000 || committing) throw new Error('图片发送已失效，请检查后重试。');
    committing=true;
    const {expected,outputs}=entry;
    let issued=false;
    try {
      if (getRevision()!==expected.revision) throw new Error('联系人规则已变化，图片和配文已保留。');
      await run('mediaBeginApply',ticket,expected);
      for (const [index,value] of outputs.entries()) {
        if (value===expected.captions[index]) continue;
        if (getRevision()!==expected.revision) throw new Error('联系人规则已变化，图片和配文已保留。');
        const prep=await run('mediaPrepareWrite',ticket,index,expected.captions[index]);
        await writeMediaCaption(value,prep.hasContent);
        const ok=await run('mediaVerifyWrite',ticket,index,value);
        if (!ok) throw new Error('未能把译文写入对应图片，发送已暂停。');
      }
      await run('mediaFinishApply',ticket,outputs);
      if (getRevision()!==expected.revision) throw new Error('联系人规则已变化，图片和配文已保留。');
      await openNativeGate(ticket,expected);
      if (getRevision()!==expected.revision) throw new Error('联系人规则已变化，图片和配文已保留。');
      const result=await run('mediaSend',ticket);
      issued=result?.issued===true;
      if (!issued) throw new Error('未能核对图片发送按钮，图片和配文已保留。');
      return result;
    } finally {
      if (!issued) await rollbackMedia(ticket);
      gates.delete(ticket);
      committing=false;
      notify('translation:clear-gate',{ticket});
    }
  }

  return { read, snapshot, issue, commit, snapshotMedia, issueMedia, commitMedia, acknowledge, invalidate };
}

module.exports = { createEditorBridge, readComposerInPage, sameComposer };
