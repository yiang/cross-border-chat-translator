'use strict';
const { ipcRenderer } = require('electron');
window.addEventListener('DOMContentLoaded', () => {
  (function(root,factory){const api=factory();root.MessageWatchCore=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,()=>{
  'use strict';
  function unreadNumber(value) {
    const text=String(value||'').trim();
    if (!/^(?:\(\s*)?\d{1,4}\+?(?:\s*\))?$/.test(text) && !/unread|未读|未讀|belum dibaca|non lu|no le[ií]do|未読/i.test(text)) return 0;
    const match=text.match(/\d{1,4}/); return match?Math.min(9999,Number(match[0])):0;
  }
  function createCountTracker(){let previous=null;return {update(count,quiet=false){const next=Math.max(0,Number(count)||0),changed=previous!==null&&next>previous;previous=next;return !quiet&&changed;}};}
  function createIncomingTracker(){let context=null,previous=[],seen=new Set();return {update(key,ids,quiet=false){
    ids=ids.filter(id=>typeof id==='string'&&id.length<=300).slice(-300);
    if(key!==context){context=key;previous=ids;seen=new Set(ids);return false;}
    const anchor=previous.at(-1),index=anchor?ids.lastIndexOf(anchor):-1;
    const fresh=index>=0&&ids.slice(index+1).some(id=>!seen.has(id));
    for(const id of ids)seen.add(id);if(seen.size>800)seen=new Set([...seen].slice(-500));previous=ids;
    return !quiet&&fresh;
  } };}
  return {unreadNumber,createCountTracker,createIncomingTracker};
});

/* Sandboxed, read-only notification observer. Never reads message bodies or credentials. */
(() => {
  'use strict';
  if(window.top!==window)return;
  const platformArgument=process.argv.find(arg=>arg.startsWith('--social-platform='));
  const platform=platformArgument?.slice('--social-platform='.length);
  const qa=process.argv.includes('--qa');
  const hosts={whatsapp:['web.whatsapp.com'],tiktok:['tiktok.com'],facebook:['facebook.com','messenger.com']};
  const hostname=location.hostname;
  if(!hosts[platform]||!(qa&&['localhost','127.0.0.1'].includes(hostname))&&!(location.protocol==='https:'&&hosts[platform].some(host=>hostname===host||hostname.endsWith('.'+host))))return;
  const {unreadNumber,createCountTracker,createIncomingTracker}=globalThis.MessageWatchCore;
  const counts=createCountTracker(),incoming=createIncomingTracker();
  const quietUntil=Date.now()+(qa?350:3500);let scheduled=null;
  const countSelectors={
    whatsapp:['#pane-side [aria-label*="unread" i]','#pane-side [aria-label*="未读"]','#pane-side [aria-label*="未讀"]'],
    tiktok:['[data-e2e="message-icon"]','[data-e2e="top-dm-icon"]','a[href*="/messages"]','[data-e2e="chat-unread-count"]','[data-e2e="message-unread-count"]','[data-e2e*="chat-item"] [data-e2e*="unread"]','[data-e2e*="chat-list"] [data-e2e*="unread"]'],
    facebook:['a[href*="/messages"]','a[href*="/messenger"]','[role="button"][aria-label*="Messenger"]','[aria-label*="unread message" i]','[aria-label*="未读消息"]','[aria-label*="未讀訊息"]','a[href*="/t/"] [aria-label*="unread" i]']
  };
  function unreadCount(){
    const nodes=new Set(countSelectors[platform].flatMap(selector=>[...document.querySelectorAll(selector)]));let total=0;
    for(const node of nodes){
      // Ignore nested candidates already included by a surrounding message navigation item.
      if([...nodes].some(other=>other!==node&&other.contains(node)))continue;
      let count=unreadNumber(node.getAttribute('aria-label'));
      const leaves=[node,...node.querySelectorAll('span,[aria-label],[data-e2e*="unread"]')];
      for(const leaf of leaves){if(leaf.children.length===0)count=Math.max(count,unreadNumber(leaf.textContent));count=Math.max(count,unreadNumber(leaf.getAttribute('aria-label')));}
      total+=count;
    }
    if(platform==='whatsapp'){const title=document.title.match(/^\s*\((\d+)\)/);if(title)total=Math.max(total,Number(title[1]));}
    return total;
  }
  function scan(){
    scheduled=null;const quiet=Date.now()<quietUntil;let newIncoming=false;
    if(platform==='whatsapp'){
      const main=document.querySelector('#main');const header=main?.querySelector('header [title]');
      const key=main?(header?.getAttribute('title')||'current-chat'):null;
      const ids=main?[...main.querySelectorAll('.message-in[data-id],[data-id^="false_"]')].map(row=>row.getAttribute('data-id')):[];
      newIncoming=incoming.update(key,[...new Set(ids)],quiet);
    }
    const increased=counts.update(unreadCount(),quiet);
    if(newIncoming||increased)ipcRenderer.send('notifications:signal',{kind:newIncoming?'incoming':'unread'});
  }
  function schedule(){if(!scheduled)scheduled=setTimeout(scan,150);}
  new MutationObserver(schedule).observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['aria-label','data-e2e','data-id','title']});
  scan();const periodic=setInterval(scan,2000);window.addEventListener('pagehide',()=>{clearInterval(periodic);clearTimeout(scheduled);},{once:true});
})();

  if (window.top !== window || !(location.origin === 'https://web.whatsapp.com' || (process.argv.includes('--qa') && ['127.0.0.1', 'localhost'].includes(location.hostname)))) return;
  const listeners = [];
  const runtime = { id: 'desktop-bridge', sendMessage: message => ipcRenderer.invoke('translation:request', message), onMessage: { addListener: callback => listeners.push(callback) } };
  globalThis.chrome = { runtime };
  ipcRenderer.on('translation:settings', (_event, settings) => listeners.forEach(fn => fn({ type: 'settingsChanged', settings }, { id: 'desktop-bridge' })));
  ipcRenderer.on('translation:native-gate', (_event, gate) => listeners.forEach(fn => fn({ type: 'allowNativeSend', gate }, { id: 'desktop-bridge' })));
  ipcRenderer.on('translation:clear-gate', (_event, gate) => listeners.forEach(fn => fn({ type: 'clearNativeSend', ticket: gate.ticket }, { id: 'desktop-bridge' })));
  ipcRenderer.on('translation:sent-original', (_event, result) => listeners.forEach(fn => fn({ type: 'sentOriginal', result }, { id: 'desktop-bridge' })));
  ipcRenderer.on('translation:toolbar-action', (_event, action) => listeners.forEach(fn => fn({ ...action, type: 'toolbarAction' }, { id: 'desktop-bridge' })));
  const createWhatsAppDOM = function createWhatsAppDOM() {
  const messageSelector = '[data-id^="true_"],[data-id^="false_"]';
  const rowSelector = '.message-in,.message-out,[data-message-direction],[data-testid="msg-container"],[data-testid="message-container"]';
  const quotedSelector = 'blockquote,[data-testid*="quoted" i],[data-testid*="reply-preview" i],[data-icon="quoted"],[data-quoted-message]';
  const forwardedPreviewSelector = '[data-testid*="forward-preview" i],[data-testid*="forwarded-preview" i],[data-forward-preview]';
  const metadataSelector = '[data-testid*="timestamp" i],[data-testid="msg-meta"],[data-testid*="reaction" i],[data-testid*="status" i],button,time,[aria-hidden="true"],.wacn-received,.wacn-sent';
  const textSelector = '[data-testid="msg-text"],[data-testid="message-text"],[data-testid="msg-text-inner"],[data-testid="media-caption"],[data-testid="caption-text"],.selectable-text.copyable-text,.selectable-text';
  const attachmentSelector = '[data-testid="document-card"],[data-testid="media-download"],[data-testid="audio-message"],[data-testid="video-content"],[data-testid="sticker"],[data-icon*="download" i],audio,video';
  const identityAttributes = ['data-chat-id', 'data-jid', 'data-chat-jid', 'data-contact-jid', 'data-remote-jid', 'data-contact-id', 'data-id'];
  const identitySelector = identityAttributes.map(attribute => `[${attribute}]`).join(',');
  const selectionAttributes = ['aria-selected', 'aria-current', 'data-selected'];
  const activeRowSelector = '[aria-selected="true"],[aria-current="true"],[aria-current="page"],[data-selected="true"]';
  const chatRowSelector = '[role="row"],[role="listitem"],[data-testid="cell-frame-container"]';

  function parseMessageId(id) {
    if (typeof id !== 'string' || id.length > 300) return null;
    const match = /^(true|false)_([\d-]+(?::\d+)?@(?:c\.us|s\.whatsapp\.net|lid|g\.us))_([A-Za-z0-9_-]+)(?:_[\d-]+(?::\d+)?@(?:c\.us|s\.whatsapp\.net|lid))?$/i.exec(id);
    if (!match) return null;
    const contactId = match[2].toLowerCase().replace(/:\d+@/, '@').replace(/@s\.whatsapp\.net$/, '@c.us');
    return { messageId: id, chatId: contactId, isGroup: contactId.endsWith('@g.us'), outgoing: match[1].toLowerCase() === 'true' };
  }

  function input(root = document.querySelector('#main')) {
    return root?.querySelector('footer [contenteditable="true"][role="textbox"]') || root?.querySelector('footer [contenteditable="true"]') || null;
  }

  function inputText(element) { return (element?.innerText || element?.textContent || '').trim(); }

  const nativeSendSelector='button,[role="button"]';
  const namedMediaSelector='[data-testid*="media-preview" i],[data-testid*="attachment-preview" i],[data-testid="media-editor"]';
  const mediaScopeSelector=namedMediaSelector+',[role="dialog"],[aria-modal="true"]';
  const captionEditorSelector='[data-testid="media-caption-input-container"],[contenteditable="true"],textarea,input[type="text"]';
  const captionLabel=/^(?:添加配文|添加说明|添加說明|新增說明|输入配文|輸入配文|add (?:a )?caption|tambah(?:kan)? keterangan)(?:[…\. ]*)$/i;
  const mediaThumbnailSelector='[data-testid="media-editor-attachment-thumb"],[data-testid*="thumbnail" i],[data-testid*="media-thumb" i],[data-media-item],[data-media-id][role="tab"],[role="tab"][aria-selected]';
  const sendLabel=/^(?:send|发送|傳送|kirim)(?:\s*[（(]?\d+[）)]?(?:\s*(?:项|項|张|張|个|個|条|條|selected|items?|files?|photos?|media|gambar|item)[^\n]{0,16})?)?$/i;
  const sendSvgTitle=/^(?:(?:wds-)?ic-)?send(?:-filled)?$/i;

  function isNativeSend(node) {
    if (!node?.matches(nativeSendSelector)) return false;
    if (node.matches('[data-testid="send"],[data-testid="media-send"],[data-testid="send-media"]')) return true;
    if (node.querySelector('[data-icon="send"],[data-icon="wds-ic-send-filled"],[data-icon="ic-send-filled"],[data-testid="send"]')) return true;
    if ([...node.querySelectorAll('svg title')].some(title => sendSvgTitle.test((title.textContent || '').trim()))) return true;
    return sendLabel.test((node.getAttribute('aria-label') || '').trim());
  }

  function mediaSendCount(button) {
    if (!button) return 0;
    const text = (button.textContent || '').trim();
    if (/^\d+$/.test(text)) return Number(text);
    const label = (button.getAttribute('aria-label') || '').trim();
    const match = /^(?:send|发送|傳送|kirim)\s*[（(]?(\d+)[）)]?/i.exec(label);
    return match ? Number(match[1]) : 0;
  }

  function shown(node) {
    return visible(node) && !node.closest('[hidden],[inert],[aria-hidden="true"]');
  }

  function hasMediaVisual(node) {
    return Boolean(node?.querySelector('img,video,canvas,[style*="blob:"],' + mediaThumbnailSelector));
  }

  function isCaptionEditor(editor) {
    if (!shown(editor) || editor.closest(rowSelector) || editor.closest('#pane-side,footer')) return false;
    if (editor.hasAttribute('data-wacn-caption-field') || editor.matches('[data-testid="media-caption-input-container"]')) return true;
    for (let node=editor,depth=0; node && depth<6; node=node.parentElement,depth++) {
      if (node.matches('#main,body')) break;
      const labels=['aria-label','aria-placeholder','data-placeholder','placeholder','title'].map(attr=>node.getAttribute(attr)||'');
      if (labels.some(label=>captionLabel.test(label.trim())) || /caption/i.test(node.getAttribute('data-testid')||'')) return true;
      if ([...node.querySelectorAll('[data-placeholder],div,span,label')].some(label=>label!==node && label!==editor && !editor.contains(label) && !label.contains(editor) && !label.closest(rowSelector) && label.childElementCount===0 &&
        captionLabel.test((label.getAttribute('data-placeholder')||label.textContent||'').trim()))) return true;
    }
    return false;
  }

  function captionPlaceholder(editor) {
    if (!editor?.isConnected) return null;
    for (let box=editor.parentElement,depth=0; box && depth<3 && !box.matches('#main,body'); box=box.parentElement,depth++) {
      const found=[...box.querySelectorAll('[data-placeholder],div,span,label')].find(node =>
        node!==editor && !node.contains(editor) && !editor.contains(node) && !node.closest('button,[role="button"]') &&
        node.childElementCount===0 && captionLabel.test((node.getAttribute('data-placeholder')||node.textContent||'').trim()));
      if (found) return found;
    }
    return null;
  }

  function mediaPreview() {
    const side = document.querySelector('#pane-side');
    const mainFooter = document.querySelector('#main footer');
    const validMediaSend = candidate => shown(candidate) && isNativeSend(candidate) && !candidate.closest('footer,#pane-side');
    const named=[...document.querySelectorAll(mediaScopeSelector)].filter(node => shown(node) && (!side || !node.contains(side)));
    const editors=[...document.querySelectorAll(captionEditorSelector)].filter(isCaptionEditor);
    const discovered=new Set();
    for (const editor of editors) {
      for(let node=editor.parentElement;node && node!==document.body;node=node.parentElement) {
        if (side && node.contains(side)) break;
        if ([...node.querySelectorAll(nativeSendSelector)].some(validMediaSend) &&
            (node.matches(mediaScopeSelector) || hasMediaVisual(node))) {
          discovered.add(node);
          break;
        }
      }
    }
    for (const node of new Set([...named.filter(node=>node.matches(namedMediaSelector)),...discovered,...named])) {
      if (side && node.contains(side)) continue;
      const button=[...node.querySelectorAll(nativeSendSelector)].find(validMediaSend);
      if (!button || !hasMediaVisual(node)) continue;
      if (mainFooter && node.contains(mainFooter) && !node.matches(mediaScopeSelector) && !editors.some(ed => node.contains(ed))) continue;
      const contained=editors.filter(editor=>node.contains(editor));
      const dialogEditors=[...node.querySelectorAll(captionEditorSelector)].filter(editor=>shown(editor)&&!editor.closest(rowSelector)&&!editor.closest('footer,#pane-side'));
      const explicitlyMedia = node.matches(namedMediaSelector);
      const editor=contained[0] || (explicitlyMedia && dialogEditors.length===1 ? dialogEditors[0] : null);
      if (!editor && !explicitlyMedia) continue;
      if (editor && !editor.hasAttribute('data-wacn-caption-field')) editor.setAttribute('data-wacn-caption-field','');
      return { node,button,editor };
    }
    return null;
  }

  function chatHeader(root) {
    return root?.querySelector('[data-testid="conversation-info-header"]') ||
      [...(root?.querySelectorAll('header') || [])].find(header => !header.closest(detailsSelector) && !isContactInfoHeader(header)) || null;
  }

  function chatTitle(header) {
    return header?.querySelector('[data-testid="conversation-info-header-chat-title"],[data-testid="chat-title"]') ||
      [...(header?.querySelectorAll('span[title],[dir="auto"][title],div[title]') || [])].find(node =>
        !node.closest('button,a,.wacn-customer-tools') && node.textContent.trim() &&
        node.getAttribute('title').trim() === node.textContent.trim()) ||
      [...(header?.querySelectorAll('span[title]') || [])].find(node => !node.closest('button,a,.wacn-customer-tools')) ||
      header?.querySelector('span[dir="auto"]:not([aria-hidden="true"])');
  }

  function messagePane(root) {
    return root?.querySelector('[data-testid="conversation-panel-messages"]') ||
      root?.querySelector('[data-testid="conversation-panel-body"]') ||
      root?.querySelector('.messages') || root || null;
  }

  function messageRows(root) {
    const pane = messagePane(root);
    if (!pane) return [];
    const rows = new Map();
    for (const node of pane.querySelectorAll(`${messageSelector},${rowSelector}`)) {
      if (node.closest(`${quotedSelector},header,footer`)) continue;
      // A WhatsApp wrapper can own the ID while its visual message bubble is a child.
      // Prefer the bubble and collapse nested wrappers to one result in DOM order.
      const row = node.closest('.message-in,.message-out,[data-message-direction]') || node.querySelector('.message-in,.message-out,[data-message-direction]') ||
        node.closest('[data-testid="msg-container"],[data-testid="message-container"]') ||
        node.querySelector('[data-testid="msg-container"],[data-testid="message-container"]') || node;
      if (!pane.contains(row)) continue;
      const idNode = node.matches(messageSelector) ? node : row.closest(messageSelector);
      const rawId = idNode && pane.contains(idNode) ? idNode.getAttribute('data-id') : null;
      if (!rows.has(row) || (!rows.get(row) && rawId)) rows.set(row, rawId);
    }
    return [...rows].map(([row, rawId]) => {
      const identity = parseMessageId(rawId);
      const visualDirection = row.closest('.message-out,.message-in,[data-message-direction]');
      const outgoing = identity?.outgoing ?? Boolean(rawId?.startsWith('true_') ||
        visualDirection?.matches('.message-out,[data-message-direction="outgoing"]'));
      return { row, rawId, messageId: identity?.messageId || null, identity, outgoing };
    });
  }

  function readMessagePart(element) {
    if (!element.querySelector(`${quotedSelector},${metadataSelector}`)) return inputText(element);
    const copy = element.cloneNode(true);
    for (const ignored of copy.querySelectorAll(`${quotedSelector},${metadataSelector}`)) ignored.remove();
    for (const br of copy.querySelectorAll('br')) br.replaceWith('\n');
    return copy.textContent.trim();
  }

  function messageText(row) {
    function parts(selector) {
      const candidates = [...row.querySelectorAll(selector)].filter(element =>
        !element.closest(`${quotedSelector},${metadataSelector}`));
      if (row.matches(selector) && !row.closest(`${quotedSelector},${metadataSelector}`)) candidates.unshift(row);
      return candidates.filter(element => !candidates.some(other => other !== element && other.contains(element)));
    }
    let elements = parts(textSelector);
    if (!elements.length) elements = parts('[data-pre-plain-text]').filter(element=>!element.querySelector(attachmentSelector));
    const nonempty = elements.map(element => ({ element, text:readMessagePart(element) })).filter(part => part.text);
    const element = nonempty.at(-1)?.element;
    return { element, text:nonempty.map(part => part.text).join('\n') };
  }

  function messageDateMetadata(row) {
    const idNode = row.closest(messageSelector);
    const elements = [idNode, row, ...row.querySelectorAll('[data-timestamp],time[datetime],[data-pre-plain-text]')];
    const metadata = elements.filter(node => node && !node.closest(quotedSelector));
    return [...metadata.map(node => node.getAttribute('data-timestamp') || node.getAttribute('datetime')),
      ...metadata.map(node => node.getAttribute('data-pre-plain-text'))].filter(Boolean);
  }

  function selectedMessageText(root) {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return '';
    const range = selection.getRangeAt(0);
    const element = node => node.nodeType === 1 ? node : node.parentElement;
    const start = element(range.startContainer)?.closest(`${rowSelector},${messageSelector}`);
    const end = element(range.endContainer)?.closest(`${rowSelector},${messageSelector}`);
    if (!start || start !== end || !messagePane(root)?.contains(start)) return '';
    return selection.toString().trim().slice(0, 2000);
  }

  function normalizeChatId(value) {
    if (typeof value !== 'string' || !/^[\d-]{1,90}(?::\d+)?@(?:c\.us|s\.whatsapp\.net|lid|g\.us)$/i.test(value)) return null;
    return value.toLowerCase().replace(/:\d+@/, '@').replace(/@s\.whatsapp\.net$/, '@c.us');
  }

  function explicitChatIds(nodes) {
    return new Set(nodes.flatMap(node => identityAttributes.map(attribute => normalizeChatId(node?.getAttribute(attribute)))).filter(Boolean));
  }

  function ownsSingleMessage(node, pane) {
    if (!node || node === pane || !pane.contains(node)) return false;
    if (node.matches(rowSelector)) return true;
    const outerRows = [...node.querySelectorAll(rowSelector)].filter(row =>
      !node.contains(row.parentElement?.closest(rowSelector)));
    return outerRows.length === 1;
  }

  function nativeMessageAnchors(pane, header, allowOpaque) {
    const anchors = new Set();
    const nodes = pane?.querySelectorAll(allowOpaque ? `${messageSelector},${rowSelector},[data-message-id],[data-testid^="conv-msg-"]` : messageSelector) || [];
    for (let index=nodes.length-1; index>=0 && anchors.size<16; index--) {
      const node = nodes[index];
      if (header?.contains(node) || node.closest(`${quotedSelector},${forwardedPreviewSelector},header,footer`)) continue;
      // Opaque IDs must belong to a real outer message, not a displayed reply or
      // an ID from an arbitrary element that happens to be in the chat pane.
      const wrapper = allowOpaque && node.matches(rowSelector) ? node.parentElement?.closest('[data-id],[data-message-id],[data-testid^="conv-msg-"]') : null;
      for (const owner of [node,wrapper]) {
        if (!owner || owner === pane || !pane.contains(owner)) continue;
        const candidates = [owner.getAttribute('data-message-id'), owner.getAttribute('data-id')];
        const testId = owner.getAttribute('data-testid');
        if (testId?.startsWith('conv-msg-')) candidates.push(testId.slice(9));
        for (const id of candidates) {
          if (parseMessageId(id) || (allowOpaque && typeof id === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(id) &&
              /[A-Za-z]/.test(id) && /\d/.test(id) && ownsSingleMessage(owner,pane))) anchors.add(id);
        }
      }
    }
    return [...anchors].slice(0,16).sort();
  }

  function selectedChatRow() {
    const side = document.querySelector('#pane-side');
    if (!side) return null;
    const rows = new Set([...side.querySelectorAll(activeRowSelector)].map(node => node.closest(chatRowSelector) ||
      (node.matches(identitySelector) ? node : null)).filter(row => row && side.contains(row)));
    return rows.size === 1 ? rows.values().next().value : null;
  }

  function policyIdentity(ids) {
    if (ids.size === 1) return { settingsId: ids.values().next().value, settingsAlias: null };
    if (ids.size !== 2) return null;
    const addresses = [...ids];
    const number = addresses.find(id => id.endsWith('@c.us'));
    const internal = addresses.find(id => id.endsWith('@lid'));
    return number && internal ? { settingsId: number, settingsAlias: internal } : null;
  }

  function internationalNumber(value) {
    const text = normalizedLabel(value).replace(/[\u2010-\u2015\u2212]/g,'-');
    if (!/^\+[\d ()-]+$/.test(text)) return null;
    const digits = text.replace(/\D/g,'');
    return /^[1-9]\d{6,14}$/.test(digits) ? digits + '@c.us' : null;
  }

  function textWithEmoji(node) {
    if (!node) return '';
    if (!node.querySelector('img[alt]')) return node.textContent || '';
    let out = '';
    for (const child of node.childNodes) {
      if (child.nodeType === 3) out += child.nodeValue || '';
      else if (child.nodeType === 1) out += child.tagName === 'IMG' ? (child.getAttribute('alt') || '') : textWithEmoji(child);
    }
    return out;
  }

  function rowLabel(row) {
    const element = row?.querySelector('[data-testid="cell-frame-title"] [title],[data-testid="cell-frame-title"],span[title],span[dir="auto"]');
    return (element?.getAttribute('title') || textWithEmoji(element) || '').trim();
  }

  function normalizedLabel(value) {
    return (value || '').normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'').replace(/\s+/g,' ').trim();
  }

  function uniqueSelectedTitle(selected, name) {
    const normalized = normalizedLabel(name);
    if (!normalized || !selected || normalizedLabel(rowLabel(selected)) !== normalized) return false;
    const side = selected.closest('#pane-side');
    return !!side && ![...side.querySelectorAll(chatRowSelector)].some(other =>
      !other.contains(selected) && !selected.contains(other) && normalizedLabel(rowLabel(other)) === normalized);
  }

  const detailsSelector = '[data-testid="contact-info-drawer"],[data-testid="contact-info-panel"],[data-testid="chat-info-drawer"]';
  const verifiedPhone = 'data-wacn-verified-phone';
  const detailsScopeAttribute = 'data-wacn-contact-profile-scope';
  const detailsHeading = /^(?:联系人信息|联系人资料|聯絡人信息|聯絡人資訊|聯絡人資料|contact info(?:rmation)?|info kontak|maklumat kenalan|информация о контакте)$/i;
  const closeDetailsSelector = 'button[data-testid="drawer-close"],[role="button"][data-testid="drawer-close"],button[aria-label="Close" i],[role="button"][aria-label="Close" i],[role="button"][aria-label="关闭"],button[aria-label="关闭"],[role="button"][aria-label="關閉"],button[aria-label="關閉"]';
  const visible = node => Boolean(node?.getClientRects().length && !node.closest('[aria-hidden="true"],[hidden]'));

  function closeDetailsButton(panel) {
    return panel.querySelector(closeDetailsSelector) ||
      panel.querySelector('[data-icon="x"],[data-icon^="x-"],[data-icon="close"]')?.closest('button,[role="button"]');
  }

  function isContactInfoHeader(header) {
    return Boolean(closeDetailsButton(header) && [...header.querySelectorAll('span,div,p,bdi,h1,h2,h3,[role="heading"]')]
      .some(node=>detailsHeading.test(normalizedLabel(node.textContent))));
  }

  function contactInfoPanels(root) {
    const semantic = '[data-testid*="drawer" i],[data-testid*="contact-info" i],[role="dialog"],[role="complementary"],aside';
    const panels = new Set(document.querySelectorAll(detailsSelector));
    const header = chatHeader(root);
    // Narrow layouts can replace the area inside #main rather than opening a sibling drawer.
    const outsideChat = panel => panel!==root && !panel.contains(root) && !header?.contains(panel) &&
      !panel.closest(`${rowSelector},${quotedSelector},#pane-side,footer`) && !panel.querySelector(rowSelector);
    const headingSelector = '[role="heading"],h1,h2,h3,[data-testid*="title" i],header span,header div';
    for (const panel of document.querySelectorAll(semantic)) {
      if (!outsideChat(panel)) continue;
      const headings = panel.querySelectorAll(headingSelector);
      if (detailsHeading.test(normalizedLabel(panel.getAttribute('aria-label'))) ||
          [...headings].some(heading=>visible(heading) && detailsHeading.test(normalizedLabel(heading.textContent)))) panels.add(panel);
    }
    if (![...panels].some(panel=>visible(panel) && outsideChat(panel))) {
      // The narrow Chinese layout can use a generic, unlabeled slide-over.
      for (const heading of document.querySelectorAll(`${headingSelector},span,bdi,div,p`)) {
        if (!visible(heading) || !detailsHeading.test(normalizedLabel(heading.textContent))) continue;
        for (let panel=heading.parentElement, depth=0; panel && depth<8 && outsideChat(panel); panel=panel.parentElement, depth++) {
          if (panel!==document.body && closeDetailsButton(panel)) panels.add(panel);
        }
      }
    }
    return [...panels].filter(panel=>visible(panel) && outsideChat(panel));
  }

  function contactInfoTitle(panel,name) {
    const titleSelector='[data-testid="contact-info-name"],[data-testid="contact-info-header-name"]';
    const key = normalizedLabel(name);
    const nameMatches = node => visible(node) && normalizedLabel(node.getAttribute('title') || node.textContent)===key;
    return [...panel.querySelectorAll(titleSelector)].find(nameMatches) ||
      [...panel.querySelectorAll('[dir="auto"],[role="heading"],span[title],h1,h2,h3,span,div,bdi,p')]
        .find(node=>nameMatches(node) && ![...node.children].some(nameMatches)) || null;
  }

  function nativeChatName(header) {
    const label = chatTitle(header);
    const name=(label?.getAttribute('title') || textWithEmoji(label) || header?.innerText?.trim().split('\n')[0] || '').trim().slice(0,180);
    return detailsHeading.test(normalizedLabel(name)) ? '' : name;
  }

  function currentDetailsScope(root, header, selected, name) {
    if (!root?.hasAttribute(detailsScopeAttribute)) return null;
    try {
      const scope = JSON.parse(root.getAttribute(detailsScopeAttribute));
      if (!scope.token || scope.token!==root.getAttribute('data-wacn-context') ||
          scope.selectionScope!==(selected?.getAttribute('data-wacn-chat-selection') ?? null) ||
          (name && (normalizedLabel(name)!==normalizedLabel(scope.name) ||
            !scope.headerScope || header?.getAttribute('data-wacn-chat-header')!==scope.headerScope)) ||
          (!scope.verified && Date.now()>scope.until)) return null;
      return scope;
    } catch { return null; }
  }

  function contactInfoNumbers(panel,title) {
    const numbers = new Set();
    for (const node of panel.querySelectorAll('[data-testid="contact-info-phone"],[data-testid="contact-info-phone-number"],a[href^="tel:"]')) {
      if (!visible(node)) continue;
      const address = internationalNumber(node.matches('a[href^="tel:"]') ? node.getAttribute('href').slice(4) : node.textContent);
      if (address) numbers.add(address);
    }
    if (!numbers.size) {
      // A plain phone field must be in the same compact visible profile block.
      for (let profile=title.parentElement, depth=0; profile && depth<4 && panel.contains(profile); profile=profile.parentElement, depth++) {
        if (profile.textContent.length > 1500) break;
        for (const node of profile.querySelectorAll('span,div,bdi,p,[role="heading"]')) {
          if (node.childElementCount || !visible(node) || node.closest('button,[role="button"],[contenteditable="true"]')) continue;
          const address = internationalNumber(node.textContent);
          if (address) numbers.add(address);
        }
        if (numbers.size || profile===panel) break;
      }
    }
    return numbers;
  }

  function matchingProfiles(panels,name) {
    const profiles = new Map();
    for (const panel of panels) {
      const title=contactInfoTitle(panel,name);
      if (!title) continue;
      const profile = profiles.get(title) || { title, panels:[], numbers:new Set() };
      profile.panels.push(panel);
      for (const number of contactInfoNumbers(panel,title)) profile.numbers.add(number);
      profiles.set(title,profile);
    }
    return [...profiles.values()];
  }

  const avatarSelector = 'img,[data-testid="default-user"],[data-testid="chat-avatar"],[data-icon="default-user"],[data-icon*="avatar" i]';
  const profileOpenerSelector = '[data-testid="conversation-info-header-chat-title"],[data-testid="chat-avatar"],[aria-label="联系人信息"],[aria-label="联系人资料"],[aria-label="Contact info" i]';
  const interactive = 'button,[role="button"],[tabindex="0"]';
  let detailsWatch;
  let programmaticDetailsClick = false;

  function profileOpener(header) {
    const title=chatTitle(header);
    for (const target of [...header.querySelectorAll(profileOpenerSelector), title, ...header.querySelectorAll(avatarSelector)]) {
      const action=target?.closest(interactive);
      if (action && header.contains(action) && visible(action) && !action.closest('.wacn-customer-tools')) return action;
    }
    return visible(title) ? title : null;
  }

  function observeContactDetails(chat, {onComplete, manual = false} = {}) {
    const {root,header,name,selected,isGroup}=chat;
    const token=root?.getAttribute('data-wacn-context');
    if (!token || !name || isGroup) { onComplete?.(false,'not-supported'); return; }
    if (detailsWatch?.root===root && detailsWatch.token===token) {
      if (onComplete) detailsWatch.listeners.push(onComplete);
      if (manual) detailsWatch.refreshManualAttempt();
      detailsWatch.check();
      return;
    }
    detailsWatch?.finish(false,'view-changed');
    const panels=contactInfoPanels(root);
    const opened=matchingProfiles(panels,name);
    const existing=new Set(opened.map(profile=>profile.title));
    const selectionScope=chat.detailsSelectionScope ?? selected?.getAttribute('data-wacn-chat-selection') ?? null;
    const scope={token,name,selectionScope,headerScope:chat.detailsHeaderScope ?? header?.getAttribute('data-wacn-chat-header') ?? null,
      activeIds:chat.currentIdentityCandidates, anchors:chat.messageAnchors, chatIds:chat.chatIds, until:Date.now()+7000, verified:false};
    const listeners=onComplete ? [onComplete] : [];
    let foundProfile=false;
    let timer;
    const writeScope=()=>root.setAttribute(detailsScopeAttribute,JSON.stringify(scope));
    const ownsActiveView=()=> {
      if (root!==document.querySelector('#main') || root.getAttribute('data-wacn-context')!==token ||
          selectedChatRow()!==selected) return false;
      const currentHeader=chatHeader(root);
      return Boolean(currentDetailsScope(root,currentHeader,selected,nativeChatName(currentHeader)));
    };
    const finish=(confirmed,reason)=>{
      observer.disconnect();
      clearTimeout(timer);
      if (detailsWatch?.finish===finish) detailsWatch=null;
      for (const listener of listeners) listener(confirmed,reason);
    };
    const startTimeout=()=>{
      clearTimeout(timer);
      timer=setTimeout(()=>finish(false,foundProfile?'phone-not-found':'profile-not-found'),5000);
    };
    const accept=profile=>{
      if (profile.numbers.size>1) { finish(false,'identity-conflict'); return; }
      const number=profile.numbers.values().next().value;
      if (!number) return;
      root.setAttribute(verifiedPhone,token+'|'+number);
      const verification=context(root);
      if (verification.detailsConfirmed) {
        scope.verified=true;
        writeScope();
        finish(true,'verified');
      } else if (verification.identityConflict) {
        scope.verified=true;
        writeScope();
        finish(false,'identity-conflict');
      } else {
        root.removeAttribute(verifiedPhone);
        finish(false,'view-changed');
      }
    };
    const check=()=>{
      if (detailsWatch?.finish!==finish) return;
      if (!ownsActiveView()) { finish(false,'view-changed'); return; }
      const fresh=matchingProfiles(contactInfoPanels(root),name).filter(profile=>!existing.has(profile.title));
      if (fresh.length) foundProfile=true;
      if (fresh.length===1) accept(fresh[0]);
      else if (new Set(fresh.flatMap(profile=>[...profile.numbers])).size>1) finish(false,'identity-conflict');
    };
    const refreshManualAttempt=()=>{
      scope.until=Date.now()+7000;
      writeScope();
      startTimeout();
    };
    const observer=new MutationObserver(check);
    detailsWatch={root,token,listeners,finish,check,refreshManualAttempt};
    observer.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,
      attributeFilter:['hidden','style','class','href','title','aria-label','aria-hidden','data-testid',...identityAttributes,...selectionAttributes]});
    startTimeout();

    if (manual) { writeScope(); return; }
    if (opened.length>1) {
      const numbers=new Set(opened.flatMap(profile=>[...profile.numbers]));
      finish(false,numbers.size>1?'identity-conflict':'profile-owner-unconfirmed');
      return;
    }
    const profile=opened[0];
    if (profile) {
      const profileRegion=profile.title.parentElement?.parentElement;
      const profileIds=explicitChatIds([...profile.panels,profile.title,profile.title.parentElement,
        profile.panels.some(panel=>panel.contains(profileRegion)) ? profileRegion : null]);
      const provenOwner=scope.activeIds.some(id=>profile.numbers.has(id) || profileIds.has(id));
      if (!provenOwner) { finish(false,'profile-owner-unconfirmed'); return; }
      existing.delete(profile.title);
      writeScope();
      check();
      return;
    }
    if (panels.length) { finish(false,'profile-owner-unconfirmed'); return; }
    const opener=header && profileOpener(header);
    if (!opener) { finish(false,'profile-not-found'); return; }
    writeScope();
    programmaticDetailsClick=true;
    try { opener.click(); } finally { programmaticDetailsClick=false; }
    check();
  }

  function watchContactDetails(allowFixture = false) {
    function capture(event) {
      if (programmaticDetailsClick || (!event.isTrusted && !allowFixture) ||
          (event.type==='pointerdown' && event.button!==0) ||
          (event.type==='keydown' && (event.repeat || !['Enter',' '].includes(event.key)))) return;
      const root=document.querySelector('#main');
      const header=chatHeader(root);
      const label=chatTitle(header);
      const target=event.target;
      if (!(target instanceof Element) || !label || !header.contains(target) || target.closest('.wacn-customer-tools') ||
          !(label.contains(target) || target.contains(label) || target.closest(`${avatarSelector},${profileOpenerSelector}`))) return;
      observeContactDetails(context(root),{manual:true});
    }
    for (const event of ['pointerdown','click','keydown']) document.addEventListener(event,capture,true);
  }

  function openContactDetails(chat, onComplete) {
    if (chat.detailsConfirmed) { onComplete(true,'verified'); return; }
    observeContactDetails(chat,{onComplete});
  }

  function detailsNumber(root) {
    const token = root?.getAttribute('data-wacn-context');
    const [owner,number] = root?.getAttribute(verifiedPhone)?.split('|') || [];
    return token && owner === token && number?.endsWith('@c.us') ? normalizeChatId(number) : null;
  }

  function context(root = document.querySelector('#main')) {
    const header = chatHeader(root);
    const liveName = nativeChatName(header);
    const selected = root && selectedChatRow();
    const editor = input(root);
    const detailsScope = currentDetailsScope(root,header,selected,liveName);
    const shown = element => visible(element) &&
      !['hidden','collapse'].includes(element.ownerDocument?.defaultView?.getComputedStyle(element).visibility);
    const detailsView = Boolean(detailsScope && (!shown(editor) || !shown(header)));
    const name = detailsScope?.name || liveName;
    const pane = messagePane(root);
    const identities = new Set(detailsView ? detailsScope.chatIds : []);
    if (!detailsView) {
      for (const node of pane?.querySelectorAll(messageSelector) || []) {
        if (header?.contains(node) || node.closest(`${quotedSelector},${forwardedPreviewSelector},header,footer`)) continue;
        const identity = parseMessageId(node.getAttribute('data-id'));
        if (identity) identities.add(identity.chatId);
        if (identities.size >= 12) break;
      }
    }
    const chatId = identities.size === 1 ? [...identities][0] : null;
    const direct = explicitChatIds([root, pane, editor, header, ...(header?.querySelectorAll(identitySelector) || [])]);
    if (detailsView) for (const id of detailsScope.activeIds) direct.add(id);
    const markedParent = selected?.closest(identitySelector);
    const rowIds = selected ? explicitChatIds([selected, ...selected.querySelectorAll(identitySelector),
      markedParent?.closest('#pane-side') ? markedParent : null]) : new Set();
    const titlePhone = internationalNumber(name);
    if (titlePhone) direct.add(titlePhone);
    const currentIds = new Set([...direct,...rowIds]);
    const allIds = new Set([...currentIds,...identities]);
    const currentPair = currentIds.size===2 && policyIdentity(currentIds);
    const pair = currentPair || (allIds.size === 2 && policyIdentity(allIds));
    const linked = pair && root.getAttribute('data-wacn-linked-pair') === pair.settingsId+'|'+pair.settingsAlias;
    const headerMatchesSelection = linked || [...rowIds].some(id => direct.has(id));
    const selectedMatchesHistory = [...rowIds].some(id => identities.has(id));
    const selectedMatches = headerMatchesSelection || selectedMatchesHistory;
    const selectedText = rowLabel(selected);
    const labelsAgree = Boolean(name && normalizedLabel(selectedText)===normalizedLabel(name));
    // A phone in the current header and a LID on the selected row may belong to
    // the same conversation. Keep the pair unresolved until native details or
    // an existing verified association confirms it.
    const awaitingLinkedPair = !headerMatchesSelection && currentPair && direct.size===1 && rowIds.size===1 &&
      (labelsAgree || selectedMatchesHistory);
    // 新版 WhatsApp 左侧虚拟列表不含会话编号（rowIds 为空），列表重排、焦点或筛选可能使 aria-selected
    // 短暂或持续停留在其他行上；忽略无编号且标题不匹配的漂移侧边栏行，避免误判为右侧聊天的编号冲突。
    const driftedUnidentifiedSelection = Boolean(selected && !rowIds.size && selectedText && name && !labelsAgree);
    const effectiveSelected = driftedUnidentifiedSelection ? null : selected;
    const titledSelection = !selectedMatches && rowIds.size > 0 && uniqueSelectedTitle(effectiveSelected, name);
    const selectionAgrees = !rowIds.size || (direct.size ? headerMatchesSelection || awaitingLinkedPair : selectedMatches || titledSelection);
    const explicit = new Set([...direct, ...(selectionAgrees ? rowIds : [])]);
    const candidates = new Set([...explicit, ...identities]);
    let identity = linked ? pair : null;
    const detailsPhone = detailsScope ? detailsNumber(root) : null;
    if (selectionAgrees && !awaitingLinkedPair && (!rowIds.size || policyIdentity(rowIds))) {
      if (explicit.size) {
        // While changing rows, old bubbles can still be visible. A title-only match
        // must wait for them to clear before it can select the new customer's rules.
        const overlaps = [...identities].some(id => explicit.has(id));
        if (!identity && (!identities.size || overlaps)) identity = policyIdentity(explicit);
      } else if (!identity && identities.size === 1) identity = policyIdentity(identities);
    }
    const titleMismatch = Boolean(effectiveSelected && selectedText && name && !labelsAgree && !headerMatchesSelection && !awaitingLinkedPair && rowIds.size > 0);
    const evidenceMismatch = explicit.size && identities.size && ![...identities].some(id => explicit.has(id)) && !pair;
    const nativeContradiction = detailsPhone && [...currentIds].some(id =>
      id.endsWith('@g.us') || (id.endsWith('@c.us') && id!==detailsPhone));
    const detailsConfirmed = Boolean(detailsPhone && !nativeContradiction && !titleMismatch);
    let detailsAlias = null;
    if (detailsConfirmed) {
      const rowAliasAgrees = selectedMatches || uniqueSelectedTitle(effectiveSelected,name);
      const internal = new Set([...direct,...(rowAliasAgrees ? rowIds : [])]
        .filter(id=>id.endsWith('@lid')));
      const historyFits = [...identities].every(id=>id===detailsPhone || id.endsWith('@lid'));
      if (!internal.size && historyFits) {
        for (const id of identities) if (id.endsWith('@lid')) internal.add(id);
      }
      if (internal.size===1) detailsAlias=internal.values().next().value;
      identity={settingsId:detailsPhone,settingsAlias:detailsAlias};
    }
    if (detailsPhone) {
      allIds.add(detailsPhone);
      currentIds.add(detailsPhone);
    }
    const hasNativeDomId = Boolean(direct.size || (selectionAgrees && rowIds.size) || identities.size);
    const selectedHasId = Boolean(effectiveSelected && rowIds.size > 0);
    const identityConflict = Boolean(nativeContradiction || (!detailsConfirmed &&
      (!selectionAgrees || titleMismatch || evidenceMismatch || (!identity && candidates.size > 1 && !pair))));
    const allowOpaque = !identityConflict && !titleMismatch;
    return { root, pane, header, name, selected: effectiveSelected, selectedIds:[...rowIds].sort(), selectedHasId, chatId, chatIds:[...identities].sort(),
      settingsId: identity?.settingsId ?? null, settingsAlias: identity?.settingsAlias ?? null,
      hasNativeDomId,
      currentIdentityCandidates:[...currentIds].slice(0,12).sort(), identityCandidates:[...allIds].slice(0,12).sort(), identityConflict,
      messageAnchors: identityConflict ? [] : detailsView ? detailsScope.anchors : nativeMessageAnchors(pane,header,allowOpaque),
      detailsPhone, detailsAlias, detailsConfirmed, detailsView,
      detailsHeaderScope:detailsScope?.headerScope ?? null, detailsSelectionScope:detailsScope?.selectionScope ?? null,
      candidatePair:pair ? [pair.settingsId,pair.settingsAlias] : null,
      isGroup: identity ? identity.settingsId.endsWith('@g.us') : [...candidates].some(id => id.endsWith('@g.us')),
      contact: `${name}\n${chatId || ''}` };
  }

  function readComposer() {
    const root = document.querySelector('#main');
    if (!root) return null;
    const chat = context(root);
    const element = chat.detailsView ? null : input(root);
    return {
      text: inputText(element),
      contact: chat.contact,
      chatId: chat.chatId,
      settingsId:chat.settingsId,
      settingsAlias:chat.settingsAlias,
      hasNativeDomId:chat.hasNativeDomId,
      selectedHasId:chat.selectedHasId,
      currentIdentityCandidates:chat.currentIdentityCandidates,
      identityCandidates:chat.identityCandidates,
      identityConflict:chat.identityConflict,
      messageAnchors:chat.messageAnchors,
      detailsConfirmed:chat.detailsConfirmed,
      detailsPhone:chat.detailsPhone,
      detailsAlias:chat.detailsAlias,
      headerScope:chat.detailsHeaderScope ?? chat.header?.getAttribute('data-wacn-chat-header') ?? null,
      selectionScope:chat.detailsSelectionScope ?? chat.selected?.getAttribute('data-wacn-chat-selection') ?? null,
      root: root.getAttribute('data-wacn-context') || '',
      composer: element?.getAttribute('data-wacn-composer') || '',
      focused: Boolean(element && (element === document.activeElement || element.contains(document.activeElement)))
    };
  }

  const contextAttributes = ['title', 'href', verifiedPhone, detailsScopeAttribute,'data-message-id', 'data-timestamp', 'datetime', 'data-pre-plain-text', ...identityAttributes, ...selectionAttributes];
  return { parseMessageId, input, inputText, mediaPreview, mediaThumbnailSelector, captionEditorSelector, captionPlaceholder, isNativeSend, mediaSendCount, chatHeader, chatTitle, messagePane, messageRows, messageText,
    messageDateMetadata, selectedMessageText, watchContactDetails, openContactDetails, context, readComposer, contextAttributes };
};
  const customerDates = (function createCustomerDates() {
  const dayMs = 86400000;
  const formatter = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });

  function shanghaiDate(value = Date.now()) {
    const instant = new Date(value);
    if (Number.isNaN(instant.getTime())) return '';
    const parts = formatter.formatToParts(instant);
    return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
  }

  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01') return false;
    const instant = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(instant.getTime()) && instant.toISOString().slice(0, 10) === value;
  }

  function dateParts(year, month, day) {
    const value = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    return validDate(value) ? value : '';
  }

  function metadataDate(value) {
    if (typeof value !== 'string') return '';
    const text = value.trim();
    if (/^\d{10}(?:\d{3})?$/.test(text)) return shanghaiDate(Number(text) * (text.length === 10 ? 1000 : 1));
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) && validDate(text.slice(0, 10))) return shanghaiDate(text);
    const part = text.startsWith('[') ? /^\[[^\]]{1,100},\s*([^\]]+)\]/.exec(text)?.[1]?.trim() : text;
    if (!part) return '';
    const yearFirst = /^(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})日?$/.exec(part);
    if (yearFirst) return dateParts(...yearFirst.slice(1));
    const yearLast = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(part);
    if (!yearLast) return '';
    const [, first, second, year] = yearLast;
    if (+first > 12 && +second <= 12) return dateParts(year, second, first);
    if (+second > 12 && +first <= 12 || +first === +second) return dateParts(year, first, second);
    return '';
  }

  function describeDates(customer, now = Date.now()) {
    const today = shanghaiDate(now);
    const usable = value => validDate(value) && value <= today;
    const confirmed = usable(customer?.startDate);
    const startDate = confirmed ? customer.startDate : usable(customer?.earliestMessageDate) ? customer.earliestMessageDate : '';
    if (!startDate) return { startDate, today, source: 'none', label: '设置起始日', days: null };
    const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / dayMs + 1;
    return { startDate, today, source: confirmed ? 'confirmed' : 'visible', label: confirmed ? `第${days}天` : `至少${days}天`, days };
  }

  function nextDayDelay(now = Date.now()) {
    return Date.parse(`${shanghaiDate(now)}T00:00:00+08:00`) + dayMs - now;
  }

  return { shanghaiDate, validDate, metadataDate, describeDates, nextDayDelay };
})();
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

}, { once: true });
