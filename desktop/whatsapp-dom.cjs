'use strict';

// This factory also runs inside the sandboxed preload and the native editor checks.
function createWhatsAppDOM() {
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
}

if (typeof module === 'object' && module.exports) module.exports = { createWhatsAppDOM };
