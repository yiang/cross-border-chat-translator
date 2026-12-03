'use strict';

const $ = id => document.getElementById(id);
const DRAWER_TITLES = {
  translation: '翻译设置', notes: '客户备注', replies: '快捷回复',
  notifications: '消息提醒', model: '模型连接', protection: '会话保护'
};
const PLATFORMS = ['whatsapp', 'tiktok', 'facebook'];
const LIVE_POLICY_SWITCHES = ['autoReceive', 'sendEnabled'];
const LIVE_LANGUAGES = ['receiveSource', 'receiveLang', 'sendSource', 'sendLang'];
const POLICY_SWITCHES = ['sendPreview', 'blockChinese', 'autoGroups', 'cleanMode'];
const POLICY_SELECTS = [...LIVE_LANGUAGES, 'routeId'];
const BINDING_FAILURES = {
  'identity-unlinked': '已读取资料，但还无法和保存的联系人编号一一对应。草稿已保留。',
  unavailable: '暂未核实当前会话。点击左侧 WhatsApp 聊天上方的头像打开资料，再读取当前资料。草稿已保留。',
  'view-changed': '聊天已切换。请回到对应联系人后重新核实，草稿已保留。',
  'not-supported': '当前页面无法读取会话编号。可重新打开聊天后重试，草稿已保留。',
  'profile-not-found': '当前资料未打开。请点击左侧 WhatsApp 聊天上方的头像。资料显示后，再点「读取当前资料」。',
  'profile-owner-unconfirmed': '暂未确认此资料是从当前聊天打开的。请返回聊天，点击上方的头像，再继续读取。',
  'phone-not-found': '已打开联系人资料，但暂未读到可核实的号码，草稿已保留。',
  'identity-conflict': '会话编号有冲突。草稿已保留，请重新打开此聊天核对。'
};
const CUSTOMER_FIELDS = {
  displayName: 'customer-display-name', note: 'customer-note', phone: 'customer-phone', tags: 'customer-tags',
  birthday: 'customer-birthday', gender: 'customer-gender', startDate: 'customer-start-date'
};
const CUSTOMER_FIELD_LABELS = {
  displayName: '称呼', note: '备注', phone: '电话', tags: '标签', birthday: '生日', gender: '性别', startDate: '开始聊天日期'
};
const TIME_FORMAT = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
});
let state;
let previousDrawer;
let modalMode = null;
let selectedPlatform = 'whatsapp';
let renamingId = null;
let highlightedAccountId = null;
let tabSignature = '';
let accountListSignature = '';
let policyOptionsSignature = '';
let policySignature = '';
let policyTargetSignature = '';
let policyEditorScope = 'contact';
let policyDraftListSignature = '';
let policyBinding = null;
const policyMutations = new Map();
let renderedCustomerScope = null;
let customerDetailsSignature = '';
let memoSignature = '';
let lastNotesOpenId = null;
let lastMemoSelectionId = null;
const customerDrafts = new Map();
const customerSaves = new Set();
let replySignature = '';
let replyId = null;
let modelRouteSignature = '';
let modelRouteId = null;
let comparingModels = false;

async function request(message) {
  const result = await desktopAPI.request(message);
  if (!result?.ok) throw new Error(result?.error || '操作失败，请重试。');
  return result.data;
}

async function update(message) {
  const value = await request(message);
  if (Array.isArray(value?.accounts)) renderState(value);
  return value;
}

function setStatus(id, text, error = false) {
  $(id).textContent = text;
  $(id).classList.toggle('error', error);
}

function headerError(error) {
  setStatus('notice-text', error.message || String(error), true);
}

function currentAccount() {
  return state?.accounts.find(account => account.id === state.activeId);
}

function currentScope() {
  return { accountId: state?.activeId ?? null, chatId: state?.chat?.id ?? null };
}

function sameScope(scope) {
  const current = currentScope();
  return scope.accountId === current.accountId && scope.chatId === current.chatId;
}

function customerTarget(source = state) {
  const scope = source?.customerScope;
  return scope?.accountId && scope?.viewToken ? scope : null;
}

function customerKey(scope) {
  return scope ? JSON.stringify([scope.accountId, scope.contactId, scope.contactId ? null : scope.viewToken]) : '';
}

function sameCustomerView(a, b) {
  return a?.viewToken === b?.viewToken && customerKey(a) === customerKey(b);
}

function customerDraft(key) {
  if (!customerDrafts.has(key)) customerDrafts.set(key, { fields: {} });
  return customerDrafts.get(key);
}

function pruneCustomerDraft(key) {
  const draft = customerDrafts.get(key);
  if (draft && !Object.keys(draft.fields).length && !draft.memo) customerDrafts.delete(key);
}

function translationTarget(source = state, scope = policyEditorScope) {
  const accountId = source?.activeId ?? null;
  if (scope === 'account') return { accountId, contactId: null, viewToken: null, scope };
  return { accountId, contactId: source?.chat?.settingsId ?? null, viewToken: source?.chat?.scopeToken ?? null, scope };
}

function policyTargetKey(target) {
  return JSON.stringify([target.accountId, target.scope, target.viewToken]);
}

function appliedPolicy() {
  return policyEditorScope === 'account' ? state?.accountTranslation : state?.translation;
}

function displayedPolicy() {
  const policy = appliedPolicy();
  return policy?.pendingOverride ? { ...policy, ...policy.pendingOverride } : policy;
}

function translationTargetAvailable(target) {
  return Boolean(appliedPolicy() && currentAccount()?.platform === 'whatsapp' && !state.overlayOpen &&
    (target.scope === 'account' || target.viewToken));
}

function makeElement(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label != null) node.textContent = label;
  return node;
}

function makeButton(label, className, action) {
  const button = makeElement('button', className, label);
  button.type = 'button';
  button.addEventListener('click', () => {
    try { Promise.resolve(action()).catch(headerError); }
    catch (error) { headerError(error); }
  });
  return button;
}

function badge(platform, text) {
  if (platform === 'whatsapp') {
    const image = makeElement('img', 'platform-badge whatsapp');
    image.src = 'account-cat.png';
    image.alt = 'WhatsApp';
    return image;
  }
  return makeElement('span', `platform-badge ${platform}`, text);
}

function fillSelect(id, options, selected) {
  const select = $(id);
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  if (selected != null) select.value = selected;
}

function renderAccounts() {
  const open = state.accounts.filter(account => !account.closed && !account.removed);
  const signature = JSON.stringify(open.map(({ id, name, platform }) => [id, name, platform]));
  if (tabSignature !== signature) {
    const tabs = open.map(account => {
      const wrapper = makeElement('div', 'tab-wrap');
      const tab = makeButton('', 'account-tab', () => update({ type: 'activateAccount', id: account.id }));
      tab.dataset.accountId = account.id;
      tab.setAttribute('role', 'tab');
      tab.title = account.name;
      tab.append(badge(account.platform, account.badge), makeElement('span', 'tab-name', account.name));
      tab.addEventListener('dblclick', () => openRename(account).catch(headerError));
      wrapper.addEventListener('contextmenu', event => {
        event.preventDefault();
        openManage(account.id).catch(headerError);
      });
      const close = makeButton('×', 'close-account', () => update({ type: 'closeAccount', id: account.id }));
      close.setAttribute('aria-label', `关闭 ${account.name}`);
      close.title = '关闭窗口并保留登录';
      wrapper.append(tab, close);
      return wrapper;
    });
    $('account-tabs').replaceChildren(...tabs);
    tabSignature = signature;
  }
  for (const tab of $('account-tabs').querySelectorAll('.account-tab')) {
    const account = open.find(item => item.id === tab.dataset.accountId);
    const selected = account.id === state.activeId;
    tab.setAttribute('aria-selected', String(selected));
    tab.parentElement.classList.toggle('selected', selected);
    const indicator = tab.querySelector('.new-message-badge');
    if (account.newMessages && !indicator) {
      const marker = makeElement('span', 'new-message-badge', '新');
      marker.title = '检测到新消息';
      tab.append(marker);
    }
    if (!account.newMessages) indicator?.remove();
  }
}

function renderHeader() {
  const account = currentAccount();
  $('current-account').textContent = account?.name || '';
  $('platform-dot').hidden = !account;
  $('app-version').textContent = state.version ? `v${state.version}` : '';
  const notice = state.notice || {};
  setStatus('notice-text', notice.text || '', notice.error);
  $('empty-title').textContent = account ? `正在打开 ${account.name}` : '打开一个账号';
  $('empty-description').textContent = account ? '页面加载完成后会显示在此处。' : '在账号管理中重新打开账号，或添加新账号。';
  $('empty-actions').hidden = Boolean(account);

  const notifications = state.notifications;
  if (notifications) {
    $('notification-summary').textContent = notifications.enabled ? '提醒开' : '提醒关';
    $('notification-summary').title = state.lastAlert ? `最近新消息：${state.lastAlert.accountName} · ${TIME_FORMAT.format(state.lastAlert.at)}` : '应用消息提示音';
    $('notification-enabled').checked = notifications.enabled;
    for (const platform of PLATFORMS) $('notify-' + platform).checked = notifications.platforms[platform];
    if (document.activeElement !== $('notification-volume')) {
      $('notification-volume').value = Math.round(notifications.volume * 100);
      $('volume-value').textContent = $('notification-volume').value + '%';
    }
    if (state.audioError) setStatus('notification-status', state.audioError, true);
  }
  const protection = state.sessionProtection;
  if (protection) {
    $('session-summary').textContent = protection.failedSessions ? '保存待重试' : '会话保护';
    $('session-summary').classList.toggle('error', Boolean(protection.failedSessions));
    $('protection-saved').textContent = protection.lastSavedAt
      ? `最近保存 ${TIME_FORMAT.format(protection.lastSavedAt)} · ${protection.sessionsTracked} 个会话`
      : '会话会在使用过程中定时保存。';
  }
}

function renderDrawer() {
  const name = state.drawer;
  const open = Boolean(DRAWER_TITLES[name]);
  const account = currentAccount();
  const chat = state.chat;
  document.body.classList.toggle('drawer-open', open);
  $('right-drawer').hidden = !open;
  for (const panel of $('right-drawer').querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== name;
  for (const button of $('right-rail').querySelectorAll('[data-drawer]')) button.setAttribute('aria-expanded', String(open && button.dataset.drawer === name));
  if (open) $('drawer-title').textContent = DRAWER_TITLES[name];
  $('drawer-subtitle').textContent = {
    translation: chat?.name || account?.name || '',
    notes: state.customer?.displayName || chat?.name || '当前联系人',
    replies: account?.name || '',
    notifications: '按平台开启提示音',
    model: '选择和管理翻译模型',
    protection: '本机登录会话'
  }[name] || '';
  const whatsapp = account?.platform === 'whatsapp';
  for (const id of ['settings-button', 'notes-button', 'quick-replies-button']) $(id).disabled = !whatsapp || state.overlayOpen;
  $('preview').disabled = !whatsapp || !chat || state.overlayOpen ||
    state.translation?.requiresSendDecision || state.translation?.sendEnabled === false;
  $('reload').disabled = !account || state.overlayOpen;
  if (previousDrawer !== name) {
    $('right-drawer').querySelector('.drawer-content').scrollTop = 0;
    previousDrawer = name;
  }
}

function renderPolicy() {
  const effective = appliedPolicy();
  const policy = displayedPolicy();
  const target = translationTarget();
  const targetKey = policyTargetKey(target);
  const available = translationTargetAvailable(target);
  const pending = policyMutations.get(targetKey);
  const contactScope = target.scope === 'contact';
  const conflict = contactScope && Boolean(effective?.bindingConflict);
  const needsProof = contactScope && Boolean(effective?.sendBlockReason);
  const unlinkedSaved = contactScope && Boolean(effective?.independent && effective?.contactReidentifiable === false);
  const blocked = conflict || Boolean(pending);
  const hasDraft = contactScope && Boolean(effective?.pendingOverride);
  const independent = contactScope && Boolean(effective?.independent || hasDraft);
  const canEdit = available && !conflict && (!contactScope || independent);
  const optionsSignature = JSON.stringify([state.languages, state.modelRoutes]);
  if (policyOptionsSignature !== optionsSignature) {
    const languages = state.languages || [];
    const sources = [['auto', '自动检测'], ...languages];
    fillSelect('policy-receiveSource', sources, policy?.receiveSource);
    fillSelect('policy-sendSource', sources, policy?.sendSource);
    fillSelect('policy-receiveLang', languages, policy?.receiveLang);
    fillSelect('policy-sendLang', languages, policy?.sendLang);
    const routes = (state.modelRoutes || []).map(route => [route.id, route.model ? `${route.name} · ${route.model}` : route.name]);
    fillSelect('policy-routeId', routes.length ? routes : [['default', '默认连接']], policy?.routeId);
    policyOptionsSignature = optionsSignature;
  }
  const signature = JSON.stringify([targetKey, target.contactId, optionsSignature, policy?.routeId,
    ...POLICY_SWITCHES.map(key => policy?.[key]), policy?.prompt]);
  if (signature !== policySignature) {
    populatePolicy(policy);
    policySignature = signature;
  }
  for (const key of LIVE_LANGUAGES) {
    const value = pending?.changes?.[key] ?? policy?.[key];
    if (value && $('policy-' + key).value !== value) $('policy-' + key).value = value;
  }
  if (targetKey !== policyTargetSignature) {
    setStatus('translation-status', pending ? '正在保存设置…' : '');
    policyTargetSignature = targetKey;
  }
  $('policy-scope-contact').setAttribute('aria-pressed', String(contactScope));
  $('policy-scope-account').setAttribute('aria-pressed', String(!contactScope));
  $('policy-scope-account').disabled = !state.accountTranslation || state.overlayOpen;
  if (state.drawer === 'translation') {
    $('drawer-subtitle').textContent = (contactScope && state.chat?.name) || currentAccount()?.name || '';
  }
  $('policy-contact-mode').hidden = !contactScope || !available;
  $('policy-reset-contact').setAttribute('aria-pressed', String(!independent));
  $('policy-independent').setAttribute('aria-pressed', String(independent));
  $('policy-reset-contact').disabled = !available || !independent || blocked;
  $('policy-independent').disabled = !available || independent || blocked;
  $('policy-contact-actions').hidden = !available || !contactScope;
  $('policy-confirm-contact').hidden = !hasDraft && !needsProof;
  $('policy-confirm-contact').textContent = hasDraft ? '绑定并启用' : '核实联系人规则';
  $('policy-confirm-contact').disabled = Boolean(pending);
  const originals = independent && !policy?.autoReceive && !policy?.sendEnabled;
  $('policy-originals').disabled = !available || originals || blocked;
  $('policy-originals').setAttribute('aria-pressed', String(originals));
  const scopeHint = $('scope-hint');
  scopeHint.dataset.state = hasDraft || conflict || needsProof || unlinkedSaved ? 'pending' : independent ? 'saved' : '';
  if (!contactScope) scopeHint.textContent = '此账号内跟随默认的联系人自动使用这些设置。';
  else if (!available) scopeHint.textContent = '请先打开一位 WhatsApp 联系人。';
  else if (conflict) scopeHint.textContent = hasDraft ? '草稿已保存，尚未生效。请读取 WhatsApp 联系人资料核对会话。'
    : '当前会话编号有冲突。请重新打开此聊天或核实资料。';
  else if (needsProof) scopeHint.textContent = '正在核对联系人规则。先核实此聊天，待发草稿会保留。';
  else if (hasDraft) {
    const language = (state.languages || []).find(([code])=>code===effective.sendLang)?.[1] || effective.sendLang;
    const source = effective.independent ? '联系人已保存规则' : '账号默认';
    scopeHint.textContent = '草稿已保存，尚未生效。当前按' + source + (effective.sendEnabled ? '发送' + language : '发送原文') + '。';
  }
  else if (unlinkedSaved) scopeHint.textContent = '已读到号码并保存，尚未完成会话关联。收到或发送消息后将自动补齐长期关联。';
  else if (independent) scopeHint.textContent = '已保存到此联系人，切换与重启后自动恢复。';
  else scopeHint.textContent = '当前联系人自动使用账号默认。';
  $('save-translation').disabled = !canEdit || Boolean(pending);
  for (const key of [...POLICY_SELECTS, ...POLICY_SWITCHES, 'prompt']) $('policy-' + key).disabled = !canEdit || Boolean(pending);
  renderPolicySwitches(policy, available, canEdit, pending, conflict && !hasDraft);
  renderPolicyDrafts(available && contactScope && !independent, blocked);
  renderPolicyBinding();
  $('customer-shortcut').hidden = !customerTarget();
  $('customer-shortcut-text').textContent = state.customer?.note || '查看或添加此联系人的记录';
}

function populatePolicy(policy) {
  for (const key of POLICY_SWITCHES) $('policy-' + key).checked = Boolean(policy?.[key]);
  for (const key of POLICY_SELECTS) {
    const select = $('policy-' + key);
    const fallback = key.endsWith('Source') ? 'auto' : key === 'routeId' ? 'default' : select.options[0]?.value;
    select.value = policy?.[key] || fallback || '';
    if (select.selectedIndex < 0 && select.options.length) select.selectedIndex = 0;
  }
  $('policy-prompt').value = policy?.prompt || '';
}

function renderPolicySwitches(policy, available, canEdit, pending, conflict) {
  const showApplied = Boolean(policy && available);
  const sendUndecided = showApplied && conflict;
  const describe = key => {
    if (pending?.fields.includes(key)) return '应用中…';
    if (!showApplied) return '未打开聊天';
    if (key === 'sendEnabled' && sendUndecided) return '已暂停';
    return policy[key] ? '已开启' : '已关闭';
  };
  for (const key of LIVE_POLICY_SWITCHES) {
    const input = $('policy-' + key);
    const undecided = key === 'sendEnabled' && sendUndecided;
    input.checked = showApplied && Boolean(pending?.changes?.[key] ?? (!undecided && policy[key]));
    input.indeterminate = !showApplied || (undecided && !pending?.fields.includes(key));
    input.disabled = !canEdit || Boolean(pending);
  }
  $('receive-status').textContent = describe('autoReceive');
  $('send-status').textContent = describe('sendEnabled');
  $('receive-description').textContent = !showApplied ? '选择聊天后可调整' : policy.autoReceive ? '按所选语言显示消息译文' : '显示原文，已保存的译文保留';
  $('send-description').textContent = !showApplied ? '选择聊天后可调整' : sendUndecided
    ? '会话编号有冲突，草稿会保留。'
    : policy.sendEnabled ? '按所选语言翻译后发送' : '按原文发送，中文可直接发送';
  if (!policy?.sendEnabled || sendUndecided) {
    $('policy-sendPreview').disabled = true;
    $('policy-blockChinese').disabled = true;
  }
}

function renderPolicyDrafts(visible, blocked) {
  const drafts = visible ? state.pendingTranslationDrafts || [] : [];
  const recovery = $('policy-draft-recovery');
  recovery.hidden = drafts.length === 0;
  const signature = JSON.stringify([drafts, blocked]);
  if (signature === policyDraftListSignature) return;
  policyDraftListSignature = signature;
  const rows = drafts.map(draft => {
    const savedAt = new Date(draft.updatedAt);
    const description = makeElement('div', 'item-description');
    description.append(makeElement('strong', '', draft.name || '待绑定联系人'));
    if (Number.isFinite(savedAt.getTime())) description.append(makeElement('small', '', TIME_FORMAT.format(savedAt)));
    const attach = makeButton('继续编辑', 'secondary', () => mutateTranslation('restoreTranslationDraft', { draftId:draft.id }));
    attach.dataset.draftId = draft.id;
    attach.disabled = blocked;
    const row = makeElement('div', 'list-item');
    row.append(description, attach);
    return row;
  });
  $('policy-draft-list').replaceChildren(...rows);
  if (!drafts.length) recovery.open = false;
}

function renderPolicyBinding() {
  if (!policyBinding) return;
  const target = translationTarget();
  const current = state.drawer === 'translation' && policyBinding.key === policyTargetKey(target);
  const policy = state.translation;
  if (!current || (!policyBinding.verificationOnly && policyBinding.phase !== 'saving' && policyBinding.draftId !== policy?.pendingDraftId)) {
    closePolicyBinding(false);
    return;
  }
  const effective = { ...policy, ...policy?.pendingOverride };
  const selectedLanguage = code => (state.languages || []).find(([id]) => id === code)?.[1] || code || '未设置';
  const received = effective.autoReceive ? selectedLanguage(effective.receiveLang) : '原文';
  const sent = effective.sendEnabled ? selectedLanguage(effective.sendLang) : '原文';
  $('policy-binding-title').textContent = policyBinding.verificationOnly ? '核实联系人规则' : '确认并保存联系人';
  $('policy-binding-summary').textContent = policyBinding.verificationOnly ? state.chat?.name || '当前联系人' :
    `${state.chat?.name || '当前联系人'} · 接收 ${received} · 发送 ${sent}`;
  const phase = policy?.bindingConflict && policyBinding.phase==='verified' ? 'conflict' : policyBinding.phase;
  const busy = phase === 'checking' || phase === 'saving';
  const status = $('policy-binding-status');
  status.dataset.state = phase === 'conflict' ? 'unavailable' : phase;
  status.textContent = {
    idle: '可以直接读取。若尚未打开联系人资料，点击左侧 WhatsApp 聊天上方的头像。',
    checking: '正在读取当前会话编号…',
    verified: policyBinding.reidentifiable === false
      ? (policyBinding.phoneLast4
        ? `已读到号码（尾号 ${policyBinding.phoneLast4}），尚未完成会话关联。本次会话可直接启用，收到或发送消息后将补齐长期关联。`
        : '已读到当前联系人资料，但暂无可复用的会话标识，尚未完成会话关联。')
      : (policyBinding.phoneLast4
        ? `已核实联系人，号码尾号 ${policyBinding.phoneLast4}。确认后启用此独立设置，切换与重启后自动恢复。`
        : '已核实会话。确认后，以后打开此联系人将自动使用这套独立设置。'),
    unavailable: policyBinding.feedback || BINDING_FAILURES.unavailable,
    conflict: BINDING_FAILURES['identity-conflict'],
    saving: '正在保存到此联系人…'
  }[phase];
  $('policy-binding-submit').hidden = phase === 'verified' || phase === 'saving';
  $('policy-binding-submit').disabled = busy || policyMutations.has(policyBinding.key);
  $('policy-binding-submit').textContent = phase === 'unavailable' || phase === 'conflict' ? '读取当前资料' : '读取会话编号';
  $('policy-binding-apply').hidden = phase !== 'verified' && phase !== 'saving';
  $('policy-binding-apply').disabled = busy || !target.contactId;
  $('policy-binding-close').disabled = phase === 'saving';
  $('policy-binding-later').disabled = phase === 'saving';
}

function openPolicyBinding() {
  const target = translationTarget();
  const draftId = state.translation?.pendingDraftId;
  const verificationOnly = !draftId && Boolean(state.translation?.sendBlockReason);
  if ((!draftId && !verificationOnly) || !translationTargetAvailable(target)) return;
  policyBinding = { key: policyTargetKey(target), draftId, verificationOnly, phase: 'idle', reidentifiable: true };
  $('policy-binding-backdrop').hidden = false;
  $('right-drawer').querySelector('.drawer-content').inert = true;
  renderPolicyBinding();
  $('policy-binding-submit').focus();
}

function closePolicyBinding(restoreFocus = true) {
  policyBinding = null;
  $('policy-binding-backdrop').hidden = true;
  $('right-drawer').querySelector('.drawer-content').inert = false;
  if (restoreFocus) $('policy-confirm-contact').focus();
}

function savedCustomerFields(customer = state?.customer || {}) {
  return {
    displayName: customer.displayName || '', note: customer.note || '', phone: customer.phone || state?.chat?.phone || '',
    tags: (customer.tags || []).join('，'), birthday: customer.birthday || '', gender: customer.gender || '',
    startDate: customer.startDate || ''
  };
}

function updateCustomerButtons(scope = customerTarget()) {
  const key = customerKey(scope);
  for (const id of ['save-customer', 'save-memo']) {
    $(id).disabled = !scope?.contactId || state.overlayOpen || customerSaves.has(`${key}:${id}`);
  }
}

function renderCustomerDates(customer) {
  const dates = state.customerDates;
  const input = $('customer-start-date');
  const earliest = customer.earliestMessageDate || '';
  const stored = customer.startDate || '';
  input.max = dates?.today || '';
  $('customer-added-date').textContent = customer.addedDate || '尚未记录';
  $('customer-day-label').textContent = dates?.label || '';
  $('customer-day-label').hidden = !dates?.label;
  let description = '可手动填写实际开始聊天的日期。';
  if (input.value !== stored) {
    description = input.value ? '保存后按此日期计算。' : '保存后按最早可见消息估算。';
  } else if (dates?.source === 'confirmed') {
    description = `已确认起点 ${dates.startDate}，按北京时间计算。`;
  } else if (earliest) {
    description = `最早可见消息 ${earliest}，可确认或填写更早日期。`;
  }
  $('customer-date-source').textContent = description;
  $('confirm-visible-start').hidden = !earliest || input.value === earliest || Boolean(stored);
}

function applyMemoSelection(scope, key) {
  const selection = state.memoSelection;
  if (state.drawer !== 'notes' || !selection?.requestId || selection.requestId === lastMemoSelectionId ||
      selection.viewToken !== scope.viewToken || typeof selection.text !== 'string') return;
  lastMemoSelectionId = selection.requestId;
  showNoteTab('memo');
  const input = $('memo-text');
  const joined = input.value ? `${input.value}\n\n${selection.text}` : selection.text;
  if (joined.length > input.maxLength) {
    setStatus('memo-status', '备忘空间不足。请先保存草稿，再加入这段消息。', true);
    return;
  }
  input.value = joined;
  customerDraft(key).memo = joined;
  input.focus();
  input.setSelectionRange(joined.length, joined.length);
  setStatus('memo-status', '已加入所选消息，可以继续补充。');
}

function renderNotes() {
  const scope = customerTarget();
  const key = customerKey(scope);
  const previous = renderedCustomerScope;
  const previousKey = customerKey(previous);
  const customer = state.customer || {};
  const tags = customer.tags || [];
  const memos = customer.memos || [];
  $('notes-no-chat').hidden = Boolean(scope);
  $('notes-workspace').hidden = !scope;
  if (!sameCustomerView(previous, scope)) {
    if (previous && !previous.contactId && previousKey !== key) {
      const draft = customerDrafts.get(previousKey);
      if (draft && scope?.contactId && previous.accountId === scope.accountId && previous.viewToken === scope.viewToken) {
        const verified = customerDraft(key);
        Object.assign(verified.fields, draft.fields);
        if ('memo' in draft) verified.memo = draft.memo;
      }
      customerDrafts.delete(previousKey);
    }
    if (previousKey !== key) {
      showNoteTab(customerDrafts.get(key)?.memo ? 'memo' : 'info');
      $('customer-previous-details').open = false;
    }
    setStatus('customer-status', '');
    setStatus('memo-status', '');
    renderedCustomerScope = scope;
  }
  if (!scope) return;
  const chatName = state.chat?.name || '当前联系人';
  const accountName = currentAccount()?.name || '';
  $('customer-name').textContent = customer.displayName || chatName;
  $('customer-account').textContent = customer.displayName && customer.displayName !== chatName ? `${accountName} · ${chatName}` : accountName;
  $('customer-storage-hint').textContent = scope.contactId ? '客户资料和备忘保存在此电脑。' : '正在确认会话，编辑内容暂存在当前聊天。';
  const draft = customerDrafts.get(key);
  const fields = savedCustomerFields(customer);
  for (const [field, id] of Object.entries(CUSTOMER_FIELDS)) {
    const value = draft?.fields[field] ?? fields[field];
    if ($(id).value !== value) $(id).value = value;
  }
  if ($('memo-text').value !== (draft?.memo || '')) $('memo-text').value = draft?.memo || '';
  renderCustomerDates(customer);
  updateCustomerButtons(scope);

  const previousDetails = customer.previousDetails || [];
  const detailsKey = JSON.stringify([key, tags, previousDetails]);
  if (detailsKey !== customerDetailsSignature) {
    $('customer-tag-list').replaceChildren(...tags.map(tag => makeElement('span', 'tag', tag)));
    $('customer-previous-details').hidden = !previousDetails.length;
    $('customer-previous-list').replaceChildren(...previousDetails.map(({ field, value }) => {
      const card = makeElement('article', 'memo-record customer-previous');
      card.append(makeElement('strong', '', CUSTOMER_FIELD_LABELS[field] || '资料'), makeElement('p', '', value));
      return card;
    }));
    customerDetailsSignature = detailsKey;
  }
  const memoKey = JSON.stringify([key, memos]);
  if (memoKey !== memoSignature) {
    $('memo-count').textContent = `${memos.length} 条`;
    const rows = [...memos].sort((a, b) => Number(new Date(b.createdAt)) - Number(new Date(a.createdAt))).map(memo => {
      const item = makeElement('article', 'memo-record');
      const date = new Date(memo.createdAt);
      if (Number.isFinite(date.getTime())) {
        const time = makeElement('time', '', TIME_FORMAT.format(date));
        time.dateTime = date.toISOString();
        item.append(time);
      }
      item.append(makeElement('p', '', memo.text));
      return item;
    });
    $('memo-list').replaceChildren(...(rows.length ? rows : [makeElement('p', 'hint', '暂无备忘记录。')]));
    memoSignature = memoKey;
  }
  if (state.drawer === 'notes' && state.notesOpenId && state.notesOpenId !== lastNotesOpenId) {
    lastNotesOpenId = state.notesOpenId;
    if (state.noteTab === 'memo' || state.noteTab === 'info') showNoteTab(state.noteTab);
    if (state.noteTab === 'info' && state.noteFocus === 'startDate') {
      const input = $('customer-start-date');
      input.scrollIntoView({ block: 'nearest' });
      input.focus({ preventScroll: true });
    }
  }
  applyMemoSelection(scope, key);
}

function showNoteTab(tab) {
  for (const name of ['info', 'memo']) {
    $(`customer-${name}-tab`).setAttribute('aria-selected', String(name === tab));
    $(`customer-${name}`).hidden = name !== tab;
  }
}

function renderReplies() {
  const replies = state.quickReplies || [];
  const scope = currentScope();
  const signature = JSON.stringify([scope, replies]);
  if (signature === replySignature) return;
  if (replyId && !replies.some(reply => reply.id === replyId)) clearReply();
  const rows = replies.map(reply => {
    const row = makeElement('article', 'list-item reply-item');
    row.append(makeElement('strong', '', reply.title), makeElement('small', '', reply.text));
    const actions = makeElement('div', 'button-row');
    const insert = makeButton('填入输入框', 'primary', async () => {
      try {
        await update({ type: 'insertQuickReply', id: reply.id, ...scope });
        if (sameScope(scope)) setStatus('reply-status', '已填入输入框。');
      } catch (error) { if (sameScope(scope)) setStatus('reply-status', error.message, true); }
    });
    insert.disabled = !scope.chatId;
    actions.append(insert, makeButton('编辑', 'secondary', () => editReply(reply)), makeButton('移除', 'danger-quiet', async () => {
      if (!window.confirm(`移除快捷回复“${reply.title}”？`)) return;
      await update({ type: 'deleteQuickReply', id: reply.id, ...scope });
    }));
    row.append(actions);
    return row;
  });
  $('reply-list').replaceChildren(...(rows.length ? rows : [makeElement('p', 'panel-empty', '还没有保存的话术。')]));
  replySignature = signature;
}

function editReply(reply) {
  replyId = reply.id;
  $('reply-editor-title').textContent = '编辑快捷回复';
  $('reply-title').value = reply.title;
  $('reply-text').value = reply.text;
  $('cancel-reply').hidden = false;
  $('reply-title').focus();
}

function clearReply() {
  replyId = null;
  $('reply-editor-title').textContent = '添加快捷回复';
  $('reply-form').reset();
  $('cancel-reply').hidden = true;
}

function renderModelRoutes() {
  const routes = state.modelRoutes || [];
  const signature = JSON.stringify(routes);
  if (signature === modelRouteSignature) return;
  const wasSelected = modelRouteId;
  const selected = routes.find(route => route.id === wasSelected) || routes[0];
  fillSelect('model-route', routes.length ? routes.map(route => [route.id, route.name]) : [['', '暂无连接']], selected?.id);
  if (selected) populateModelRoute(selected);
  const configured = routes.filter(route => route.configured);
  $('compare-model-controls').hidden = configured.length < 2;
  $('compare-model-hint').textContent = configured.length < 2 ? '保存两个可用的模型连接后可对比。' :
    '用相同的中印尼文例句测试。每次共四个 API 请求。';
  const compareOptions = configured.map(route => [route.id, `${route.name} · ${route.model}`]);
  for (const [index,id] of ['compare-route-a','compare-route-b'].entries()) {
    const before = $(id).value;
    fillSelect(id,compareOptions,configured.find(route=>route.id===before)?.id || configured[index]?.id);
  }
  updateComparisonButton();
  $('compare-model-results').replaceChildren();
  modelRouteSignature = signature;
}

function updateComparisonButton() {
  const first = $('compare-route-a').value;
  const second = $('compare-route-b').value;
  $('compare-models').disabled = comparingModels || !first || !second || first===second;
}

function populateModelRoute(route) {
  modelRouteId = route?.id || null;
  $('model-route').value = modelRouteId || '';
  $('model-route-name').value = route?.name || '';
  $('model-route-name').readOnly = modelRouteId === 'default';
  $('endpoint').value = route?.endpoint || '';
  $('model').value = route?.model || '';
  $('apiKey').value = '';
  $('apiKey').placeholder = route?.id ? '留空保留原有 Key' : '输入 API Key';
  $('delete-model-route').hidden = !modelRouteId || modelRouteId === 'default';
  $('test').disabled = !modelRouteId;
}

function renderSendTiming() {
  const timing = state.lastSendTiming;
  if (!timing) {
    $('send-timing-result').textContent = '发送一条消息后显示。';
    return;
  }
  const translation = !timing.translated ? '未启用发送翻译' : timing.cached ? '使用本机缓存' :
    `翻译排队 ${timing.queueMs} 毫秒 · API 往返 ${timing.apiMs} 毫秒`;
  const submission = timing.submitted ? `WhatsApp 提交 ${timing.submitMs} 毫秒` : 'WhatsApp 提交状态未确认';
  $('send-timing-result').textContent = `${translation} · ${submission} · 软件处理合计 ${timing.totalMs} 毫秒`;
}

function renderTranslationDiagnostics() {
  const {cacheHits,saveFailures,apiRequests,pendingSaves} = state.translationDiagnostics || {};
  $('translation-diagnostics').textContent = `本机命中 ${cacheHits ?? 0} · API 请求 ${apiRequests ?? 0} · 保存失败 ${saveFailures ?? 0} · 待保存 ${pendingSaves ?? 0}`;
}

function renderState(next) {
  if (!Array.isArray(next?.accounts)) return;
  const accountChanged = state?.activeId !== next.activeId;
  if (accountChanged || state?.drawer !== next.drawer) policyEditorScope = 'contact';
  state = next;
  if (accountChanged) clearReply();
  renderAccounts();
  renderHeader();
  renderDrawer();
  renderPolicy();
  renderNotes();
  renderReplies();
  renderModelRoutes();
  renderSendTiming();
  renderTranslationDiagnostics();
  if (!state.overlayOpen && modalMode) hideModals();
  if (modalMode === 'manage') renderManagedAccounts();
}

function hideModals() {
  $('overlay').hidden = true;
  for (const mode of ['add', 'manage', 'rename']) $(mode + '-panel').hidden = true;
  modalMode = null;
}

async function closeDialog() {
  hideModals();
  await update({ type: 'setOverlay', open: false });
}

async function openModal(mode) {
  if (!state.overlayOpen) await update({ type: 'setOverlay', open: true });
  modalMode = mode;
  $('overlay').hidden = false;
  for (const item of ['add', 'manage', 'rename']) $(item + '-panel').hidden = item !== mode;
}

async function openAdd() {
  await openModal('add');
  const platforms = state.platforms || [];
  $('platform-choices').replaceChildren(...platforms.map(platform => {
    const tile = makeButton('', 'platform-choice', () => selectPlatform(platform.id));
    tile.dataset.platform = platform.id;
    tile.append(badge(platform.id, platform.badge), makeElement('strong', '', platform.label));
    return tile;
  }));
  selectPlatform('whatsapp');
  setStatus('account-status', '');
  $('account-name').focus();
}

function selectPlatform(platform) {
  selectedPlatform = platform;
  const platformConfig = state.platforms.find(item => item.id === platform);
  const accounts = state.accounts.filter(account => account.platform === platform);
  for (const tile of $('platform-choices').children) tile.setAttribute('aria-pressed', String(tile.dataset.platform === platform));
  let index = accounts.length + 1;
  while (accounts.some(account => account.name === `${platformConfig.label} ${index}`)) index++;
  $('account-name').value = `${platformConfig.label} ${index}`;
}

async function openManage(id = null) {
  await openModal('manage');
  highlightedAccountId = id;
  accountListSignature = '';
  setStatus('manage-status', '');
  renderManagedAccounts();
  $('managed-accounts').querySelector('.selected button')?.focus();
}

async function openRename(account) {
  await openModal('rename');
  renamingId = account.id;
  $('rename-name').value = account.name;
  setStatus('rename-status', '');
  $('rename-name').focus();
  $('rename-name').select();
}

function renderManagedAccounts() {
  const signature = JSON.stringify([state.activeId, highlightedAccountId, state.accounts.map(account => [account.id, account.name, account.closed, account.removed])]);
  if (accountListSignature === signature) return;
  const rows = state.accounts.filter(account => !account.removed);
  const removed = state.accounts.filter(account => account.removed);
  $('managed-accounts').replaceChildren(...(rows.length ? rows.map(managedAccountRow) : [makeElement('p', 'panel-empty', '没有可打开的账号。')]));
  $('removed-section').hidden = !removed.length;
  $('removed-count').textContent = `(${removed.length})`;
  $('removed-accounts').replaceChildren(...removed.map(managedAccountRow));
  accountListSignature = signature;
}

function managedAccountRow(account) {
  const row = makeElement('article', 'list-item managed-item');
  row.classList.toggle('selected', account.id === highlightedAccountId);
  const description = makeElement('div', 'item-description');
  description.append(makeElement('strong', '', account.name), makeElement('small', '', account.removed ? `${account.label} · 已移除` : account.closed ? `${account.label} · 已关闭` : `${account.label} · ${account.id === state.activeId ? '当前' : '运行中'}`));
  const actions = makeElement('div', 'button-row');
  if (account.removed) {
    actions.append(makeButton('恢复并打开', 'secondary', async () => {
      await update({ type: 'restoreAccount', id: account.id });
      if (modalMode) await closeDialog();
    }));
  } else {
    if (account.closed) {
      actions.append(makeButton('打开', 'secondary', async () => {
        await update({ type: 'activateAccount', id: account.id });
        if (modalMode) await closeDialog();
      }));
    } else {
      actions.append(makeButton('关闭', 'secondary', () => manageAction('closeAccount', account.id, '已关闭，登录资料已保留。')));
    }
    actions.append(makeButton('改名', 'secondary', () => openRename(account)));
    actions.append(makeButton('移除', 'danger-quiet', async () => {
      if (window.confirm(`从账号列表移除“${account.name}”？之后可以在账号管理中恢复。`)) {
        await manageAction('removeAccount', account.id, '已移除，可在“已移除账号”中恢复。');
      }
    }));
  }
  row.append(badge(account.platform, account.badge), description, actions);
  return row;
}

async function manageAction(type, id, message) {
  try {
    await update({ type, id });
    if (modalMode === 'manage') setStatus('manage-status', message);
  } catch (error) {
    setStatus('manage-status', error.message, true);
  }
}

function bindForm(id, buttonId, statusId, submit) {
  $(id).addEventListener('submit', async event => {
    event.preventDefault();
    const scope = currentScope();
    const button = $(buttonId);
    button.disabled = true;
    try {
      const message = await submit(scope);
      if (message && sameScope(scope)) setStatus(statusId, message);
    } catch (error) {
      if (sameScope(scope)) setStatus(statusId, error.message, true);
    } finally {
      button.disabled = false;
    }
  });
}

for (const button of document.querySelectorAll('[data-drawer]')) {
  button.addEventListener('click', () => {
    const drawer = state?.drawer === button.dataset.drawer ? null : button.dataset.drawer;
    update({ type: 'setDrawer', drawer }).catch(headerError);
  });
}
$('close-drawer').addEventListener('click', () => update({ type: 'setDrawer', drawer: null }).catch(headerError));
$('preview').addEventListener('click', () => update({ type: 'previewTranslation' }).catch(headerError));
$('reload').addEventListener('click', () => update({ type: 'reloadChat' }).catch(headerError));
for (const id of ['add-account', 'empty-add', 'manage-add']) $(id).addEventListener('click', () => openAdd().catch(headerError));
for (const id of ['manage-accounts', 'empty-manage']) $(id).addEventListener('click', () => openManage().catch(headerError));
for (const button of document.querySelectorAll('.close-modal')) button.addEventListener('click', () => closeDialog().catch(headerError));
$('overlay').addEventListener('click', event => { if (event.target === $('overlay')) closeDialog().catch(headerError); });
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (policyBinding) {
    event.preventDefault();
    if (policyBinding.phase !== 'saving') closePolicyBinding();
  } else if (modalMode) closeDialog().catch(headerError);
  else if (state?.drawer) update({ type: 'setDrawer', drawer: null }).catch(headerError);
});
$('account-tabs').addEventListener('wheel', event => {
  const tabs = $('account-tabs');
  if (tabs.scrollWidth <= tabs.clientWidth || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  event.preventDefault();
  tabs.scrollLeft += event.deltaY;
}, { passive: false });

bindForm('account-form', 'create-account', 'account-status', async () => {
  const next = await update({ type: 'addAccount', platform: selectedPlatform, name: $('account-name').value });
  if (modalMode) await closeDialog();
  for (const tab of $('account-tabs').querySelectorAll('.account-tab')) {
    if (tab.dataset.accountId === next?.activeId) tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
});
$('rename-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await update({ type: 'renameAccount', id: renamingId, name: $('rename-name').value });
    await closeDialog();
  } catch (error) {
    setStatus('rename-status', error.message, true);
  }
});

function translationFeedback(scope, policy) {
  if (scope === 'account') return '账号默认已保存。';
  return policy?.pendingOverride ? '草稿已保存。' : '';
}

async function mutateTranslation(type, payload = {}) {
  const target = translationTarget();
  const key = policyTargetKey(target);
  if (!translationTargetAvailable(target) || policyMutations.has(key) || (target.scope === 'contact' && state.translation?.bindingConflict)) return;
  const fields = Object.keys(payload.changes || {});
  const onCurrentTarget = () => state.drawer === 'translation' && key === policyTargetKey(translationTarget());
  policyMutations.set(key, { type, fields, changes:payload.changes });
  renderPolicy();
  setStatus('translation-status', '正在保存设置…');
  try {
    const next = await request({ type, ...target, ...payload });
    if (!onCurrentTarget()) return;
    if (type === 'clearTranslationOverride') policySignature = '';
    if (next?.drawer === state.drawer && key === policyTargetKey(translationTarget(next, target.scope))) renderState(next);
    if (onCurrentTarget()) setStatus('translation-status', translationFeedback(target.scope,next?.translation));
  } catch (error) {
    if (onCurrentTarget()) {
      if (Object.hasOwn(payload.settings ?? {},'sendPreview')) {
        $('policy-sendPreview').checked = Boolean(displayedPolicy()?.sendPreview);
      }
      setStatus('translation-status', error.message, true);
    }
  } finally {
    policyMutations.delete(key);
    if (onCurrentTarget()) renderPolicy();
  }
}

async function runPolicyBinding(type) {
  const binding = policyBinding;
  if (!binding) return;
  const target = translationTarget();
  const key = policyTargetKey(target);
  const saving = type === 'bindTranslationOverride';
  if (key !== binding.key || policyMutations.has(key) || (saving && (!target.contactId || state.translation?.bindingConflict))) return;
  const isCurrent = () => policyBinding === binding && key === policyTargetKey(translationTarget());
  binding.phase = saving ? 'saving' : 'checking';
  policyMutations.set(key, { type, fields:[] });
  renderPolicyBinding();
  let checked = false;
  try {
    const next = await request({ type:binding.verificationOnly?'verifyTranslationContact':type, ...target, draftId:binding.draftId });
    if (!isCurrent()) return;
    if (next?.drawer === state.drawer && key === policyTargetKey(translationTarget(next, target.scope))) renderState(next);
    if (!isCurrent()) return;
    if (saving) {
      closePolicyBinding(false);
      setStatus('translation-status', next?.bindingReidentifiable === false
        ? '已读到号码并保存，尚未完成会话关联。'
        : '已绑定，独立设置已启用。');
      $('policy-scope-contact').focus();
      return;
    }
    checked = next?.bindingResult?.status === 'verified' && Boolean(translationTarget().contactId);
    if (checked && binding.verificationOnly) {
      closePolicyBinding(false);
      setStatus('translation-status', '联系人已核实，发送规则已恢复。');
      $('policy-scope-contact').focus();
      return;
    }
    binding.phase = checked ? 'verified' : 'unavailable';
    binding.reidentifiable = checked ? next?.bindingResult?.reidentifiable !== false : true;
    binding.phoneLast4 = checked && /^\d{4}$/.test(next.bindingResult.phoneLast4 ?? '') ? next.bindingResult.phoneLast4 : null;
    binding.feedback = BINDING_FAILURES[next?.bindingResult?.reason];
  } catch (error) {
    if (isCurrent()) {
      binding.phase = 'unavailable';
      binding.feedback = error.message;
    }
  } finally {
    policyMutations.delete(key);
    if (key === policyTargetKey(translationTarget())) renderPolicy();
    if (isCurrent()) $(checked ? 'policy-binding-apply' : 'policy-binding-submit').focus();
  }
}

for (const scope of ['contact', 'account']) {
  $('policy-scope-' + scope).addEventListener('click', () => {
    policyEditorScope = scope;
    renderPolicy();
  });
}

for (const key of LIVE_POLICY_SWITCHES) {
  $('policy-' + key).addEventListener('change', event => {
    void mutateTranslation('setTranslationSwitch', { changes: { [key]: event.target.checked } });
  });
}
for (const key of LIVE_LANGUAGES) {
  $('policy-' + key).addEventListener('change', event => {
    const changes = { [key]: event.target.value };
    if (key === 'sendLang') changes.sendEnabled = true;
    if (key === 'receiveLang') changes.autoReceive = true;
    void mutateTranslation('setTranslationSwitch', { changes });
  });
}

for (const id of ['policy-binding-close','policy-binding-later']) {
  $(id).addEventListener('click', () => closePolicyBinding());
}
$('policy-binding-backdrop').addEventListener('click', event => {
  if (event.target === $('policy-binding-backdrop') && policyBinding?.phase !== 'saving') closePolicyBinding();
});

const bindingActions = {
  'policy-binding-submit': 'confirmTranslationContact',
  'policy-binding-apply': 'bindTranslationOverride'
};
for (const [id, type] of Object.entries(bindingActions)) {
  $(id).addEventListener('click', () => void runPolicyBinding(type));
}
$('policy-confirm-contact').addEventListener('click', openPolicyBinding);

$('policy-independent').addEventListener('click', () => {
  void mutateTranslation('beginTranslationOverride');
});

$('policy-originals').addEventListener('click', () => {
  void mutateTranslation('setTranslationSwitch', { changes: { autoReceive: false, sendEnabled: false } });
});

$('policy-reset-contact').addEventListener('click', () => {
  void mutateTranslation('clearTranslationOverride');
});

$('policy-sendPreview').addEventListener('change', event => {
  void mutateTranslation('saveTranslation', { settings: { sendPreview:event.target.checked } });
});

$('translation-form').addEventListener('submit', event => {
  event.preventDefault();
  const policy = displayedPolicy();
  const draft = {
    prompt: $('policy-prompt').value,
    routeId: $('policy-routeId').value
  };
  for (const key of POLICY_SWITCHES) draft[key] = $('policy-' + key).checked;
  const settings = Object.fromEntries(Object.entries(draft).filter(([key,value]) => value !== policy?.[key]));
  void mutateTranslation('saveTranslation', { settings });
});
for (const name of ['info', 'memo']) $(`customer-${name}-tab`).addEventListener('click', () => showNoteTab(name));
$('notes-panel').querySelector('[role=tablist]').addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const visible = !$('customer-info').hidden;
  const tab = event.key === 'Home' ? 'info' : event.key === 'End' ? 'memo' : visible ? 'memo' : 'info';
  showNoteTab(tab);
  $(`customer-${tab}-tab`).focus();
});
for (const [field, id] of Object.entries(CUSTOMER_FIELDS)) {
  const input = $(id);
  input.addEventListener('input', () => {
    const key = customerKey(customerTarget());
    if (!key) return;
    const draft = customerDraft(key);
    if (input.value === savedCustomerFields()[field] && !customerSaves.has(`${key}:save-customer`)) delete draft.fields[field];
    else draft.fields[field] = input.value;
    pruneCustomerDraft(key);
    if (field === 'startDate') renderCustomerDates(state.customer || {});
  });
}
$('memo-text').addEventListener('input', event => {
  const key = customerKey(customerTarget());
  if (!key) return;
  customerDraft(key).memo = event.target.value;
  pruneCustomerDraft(key);
});
$('confirm-visible-start').addEventListener('click', () => {
  const date = state.customer?.earliestMessageDate;
  if (!date) return;
  const input = $('customer-start-date');
  input.value = date;
  input.dispatchEvent(new Event('input'));
  input.focus();
});

for (const form of ['customer', 'memo']) {
  const savingMemo = form === 'memo';
  $(`${form}-form`).addEventListener('submit', async event => {
    event.preventDefault();
    const scope = customerTarget();
    const key = customerKey(scope);
    const statusId = `${form}-status`;
    const lock = `${key}:save-${form}`;
    if (!scope?.contactId || state.overlayOpen || customerSaves.has(lock)) return;

    const draft = customerDraft(key);
    const memo = $('memo-text').value;
    const savedFields = savedCustomerFields();
    const fields = Object.fromEntries(Object.entries(CUSTOMER_FIELDS).map(([field, id]) => [field, $(id).value]));
    if (savingMemo) draft.memo = memo;
    else for (const [field, value] of Object.entries(fields)) {
      if (value !== savedFields[field]) draft.fields[field] = value;
    }
    const customer = { ...fields, tags: fields.tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean) };
    customerSaves.add(lock);
    updateCustomerButtons(scope);
    setStatus(statusId, '保存中…');
    try {
      const next = await request(savingMemo ? { type: 'addMemo', ...scope, text: memo } : { type: 'saveCustomer', ...scope, customer });
      const pending = customerDrafts.get(key);
      if (pending) {
        if (savingMemo && pending.memo === memo) delete pending.memo;
        if (!savingMemo) for (const [field, value] of Object.entries(fields)) {
          if (pending.fields[field] === value) delete pending.fields[field];
        }
      }
      pruneCustomerDraft(key);
      if (sameCustomerView(scope, customerTarget())) {
        if (sameCustomerView(scope, customerTarget(next)) && next.drawer === state.drawer) renderState(next);
        else renderNotes();
        setStatus(statusId, savingMemo ? '备忘已添加。' : '客户信息已保存。');
      }
    } catch (error) {
      if (sameCustomerView(scope, customerTarget())) setStatus(statusId, error.message, true);
    } finally {
      customerSaves.delete(lock);
      updateCustomerButtons();
    }
  });
}
$('cancel-reply').addEventListener('click', clearReply);
bindForm('reply-form', 'save-reply', 'reply-status', async scope => {
  await update({ type: 'saveQuickReply', ...scope, id: replyId, title: $('reply-title').value, text: $('reply-text').value });
  if (scope.accountId === state.activeId) clearReply();
  return '话术已保存。';
});

$('model-route').addEventListener('change', () => {
  const route = (state.modelRoutes || []).find(item => item.id === $('model-route').value);
  populateModelRoute(route);
  setStatus('settings-status', '');
});
$('add-model-route').addEventListener('click', () => {
  populateModelRoute();
  setStatus('settings-status', '');
  $('model-route-name').focus();
});
bindForm('settings-form', 'save', 'settings-status', async () => {
  const fields = {
    id: modelRouteId, name: $('model-route-name').value.trim(),
    endpoint: $('endpoint').value.trim(), model: $('model').value.trim(),
    apiKey: $('apiKey').value.trim()
  };
  if (!fields.id) delete fields.id;
  if (!fields.apiKey) delete fields.apiKey;
  if (fields.id === 'default') {
    await update({
      type: 'saveSettings',
      settings: { endpoint: fields.endpoint, model: fields.model, apiKey: fields.apiKey }
    });
  } else {
    await update({ type: 'saveModelRoute', ...fields });
  }
  const saved = state.modelRoutes?.find(route => route.id === fields.id || route.name === fields.name && route.model === fields.model);
  if (saved) populateModelRoute(saved);
  return '模型连接已保存。';
});
$('test').addEventListener('click', async () => {
  const id = modelRouteId;
  $('test').disabled = true;
  setStatus('settings-status', '正在测试已保存的连接…');
  try {
    const result = await request({ type: 'testModel', id });
    if (id === modelRouteId) setStatus('settings-status', `连接成功。API 往返 ${result.apiMs} 毫秒，排队 ${result.queueMs} 毫秒。`);
  } catch (error) {
    if (id === modelRouteId) setStatus('settings-status', error.message, true);
  } finally {
    if (id === modelRouteId) $('test').disabled = false;
  }
});
for (const id of ['compare-route-a','compare-route-b']) $(id).addEventListener('change',updateComparisonButton);
$('compare-models').addEventListener('click', async () => {
  const ids = [$('compare-route-a').value,$('compare-route-b').value];
  const labels = new Map(state.modelRoutes.map(route=>[route.id,`${route.name} · ${route.model}`]));
  comparingModels = true;
  updateComparisonButton();
  $('compare-model-results').replaceChildren();
  setStatus('compare-model-status','正在用固定例句测试…');
  try {
    const results = await request({type:'compareModels',ids});
    const panels = results.map(({id,translations})=>{
      const panel = document.createElement('section');
      panel.append(makeElement('strong','',labels.get(id)));
      translations.forEach((item,index)=>{
        const direction = index===0?'中文 → 印尼语':'印尼语 → 中文';
        const description = item.error || `API ${item.apiMs} 毫秒 · 排队 ${item.queueMs} 毫秒`;
        panel.append(makeElement('p','',`${direction} · ${description}`));
        if(item.text)panel.append(makeElement('p','hint',item.text));
      });
      return panel;
    });
    $('compare-model-results').replaceChildren(...panels);
    setStatus('compare-model-status','对比完成。');
  } catch(error) { setStatus('compare-model-status',error.message,true); }
  finally { comparingModels=false; updateComparisonButton(); }
});
$('delete-model-route').addEventListener('click', async () => {
  const id = modelRouteId;
  if (!id || id === 'default' || !window.confirm('移除此模型连接？使用它的翻译规则将使用默认连接。')) return;
  try {
    await update({ type: 'deleteModelRoute', id });
    setStatus('settings-status', '连接已移除。');
  } catch (error) {
    setStatus('settings-status', error.message, true);
  }
});

async function saveNotificationSettings() {
  const settings = {
    enabled: $('notification-enabled').checked,
    volume: Number($('notification-volume').value) / 100,
    platforms: Object.fromEntries(PLATFORMS.map(platform => [platform, $('notify-' + platform).checked]))
  };
  try {
    await update({ type: 'setNotificationSettings', settings });
    setStatus('notification-status', '提示音设置已保存。');
  } catch (error) {
    setStatus('notification-status', error.message, true);
  }
}
for (const id of ['notification-enabled', 'notify-whatsapp', 'notify-tiktok', 'notify-facebook', 'notification-volume']) {
  $(id).addEventListener('change', saveNotificationSettings);
}
$('notification-volume').addEventListener('input', () => {
  $('volume-value').textContent = $('notification-volume').value + '%';
});
for (const button of document.querySelectorAll('.sound-test')) button.addEventListener('click', async () => {
  try {
    await MessageSounds.play(button.dataset.platform, Number($('notification-volume').value) / 100, state.qaMuted);
    await request({ type: 'notificationAudioStatus', error: false });
    setStatus('notification-status', '试听已播放。');
  } catch (error) {
    setStatus('notification-status', error.message, true);
  }
});
desktopAPI.onAlert(async alert => {
  try {
    await MessageSounds.play(alert.platform, alert.volume, alert.quiet);
    await request({ type: 'notificationAudioStatus', error: false });
  } catch {
    await request({ type: 'notificationAudioStatus', error: true }).catch(() => {});
  }
});
desktopAPI.onState(renderState);
request({ type: 'getState' }).then(renderState).catch(headerError);
window.addEventListener('online', () => request({ type: 'networkOnline' }).catch(() => {}));
