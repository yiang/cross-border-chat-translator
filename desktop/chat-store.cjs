'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { createWhatsAppDOM } = require('./whatsapp-dom.cjs');
const { shanghaiDate, validDate } = require('./customer-dates.cjs');
require('../shared/core.js');

const { parseMessageId } = createWhatsAppDOM();
const languages = new Set(globalThis.WATCore.LANGUAGES.map(([code]) => code));
const booleanSettings = ['autoReceive', 'sendEnabled', 'sendPreview', 'blockChinese', 'autoGroups', 'cleanMode'];
const DEFAULT_POLICY = Object.freeze({
  independent: false,
  autoReceive: true,
  receiveSource: 'auto',
  receiveLang: 'zh-CN',
  sendEnabled: true,
  sendSource: 'auto',
  sendLang: 'en',
  sendPreview: false,
  blockChinese: true,
  autoGroups: false,
  cleanMode: false,
  prompt: '',
  routeId: 'default'
});
const ACCOUNT_ID = /^(?:wa-main|account-[a-f0-9-]{36})$/;
const CHAT_ID = /^[\d-]{1,90}@(?:c\.us|lid|g\.us)$/;
const ITEM_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MAX_CACHE_RECORDS = 600;
const MAX_CACHE_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_CACHE_RECORDS = 2400;
const MAX_TEXT_CACHE_BYTES = 4 * 1024 * 1024;
const DISPLAY_SHARD_COUNT = 64;
const MAX_DISPLAY_SHARD_RECORDS = 512;
const MAX_DISPLAY_SHARD_BYTES = 512 * 1024;
const MAX_MEMOS = 1000;
const MAX_REPLIES = 100;
const MAX_DRAFTS = 100;
const MAX_CONTACT_ANCHORS = 64;
const ANCHOR_HASH = /^[a-f0-9]{64}$/;
const contactDetails = ['displayName', 'note', 'phone', 'birthday', 'gender', 'startDate', 'tags'];
const emptyContact = () => ({
  displayName: '', note: '', phone: '', tags: [], birthday: '', gender: '', memos: [], updatedAt: null,
  addedDate: '', startDate: '', earliestMessageDate: '', previousDetails: []
});
const emptyAccount = () => ({ settings: null, chats: {}, quickReplies: [], policyAliases: {}, customerAliases: {},
  translationAnchors: {}, translationDrafts: {} });
const emptyChat = () => ({ settings: null, contact: null });

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function checkAccountId(value) {
  if (typeof value !== 'string' || !ACCOUNT_ID.test(value)) throw new Error('未能识别当前账号。');
}

function isChatId(value) {
  return typeof value === 'string' && CHAT_ID.test(value);
}

function checkChatId(value) {
  if (!isChatId(value)) throw new Error('未能识别当前联系人，请打开包含消息的聊天后重试。');
}

function field(value, limit, label, allowEmpty = true) {
  if (typeof value !== 'string' || value.length > limit || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) {
    throw new Error(`${label}格式不正确，最多 ${limit} 个字符。`);
  }
  const result = value.trim();
  if (!result && !allowEmpty) throw new Error(`请填写${label}。`);
  return result;
}

function validatePolicy(input, fallback = DEFAULT_POLICY) {
  if (!isObject(input)) throw new Error('翻译设置格式不正确。');
  const value = { ...fallback, ...input };
  for (const setting of booleanSettings) {
    if (typeof value[setting] !== 'boolean') throw new Error('翻译开关格式不正确。');
  }
  for (const setting of ['receiveLang', 'sendLang']) {
    if (!languages.has(value[setting])) throw new Error('请选择支持的目标语言。');
  }
  for (const setting of ['receiveSource', 'sendSource']) {
    if (value[setting] !== 'auto' && !languages.has(value[setting])) throw new Error('请选择支持的源语言。');
  }
  if (typeof value.routeId !== 'string' || !/^[\w-]{1,80}$/.test(value.routeId)) throw new Error('翻译线路无效。');
  return {
    ...Object.fromEntries(booleanSettings.map(setting => [setting, value[setting]])),
    receiveSource: value.receiveSource,
    receiveLang: value.receiveLang,
    sendSource: value.sendSource,
    sendLang: value.sendLang,
    prompt: field(value.prompt, 2000, '翻译提示词'),
    routeId: value.routeId
  };
}

function validatePolicyFields(settings, fields) {
  const allowed = Object.keys(settings);
  // Earlier releases saved complete contact policies. Keep every saved value active
  // for those records, even if it happened to equal the former account default.
  if (fields === undefined) return allowed;
  if (!Array.isArray(fields) || fields.some(key => !allowed.includes(key))) {
    throw new Error('联系人翻译设置格式不正确。');
  }
  return [...new Set(fields)];
}

function policyOverrides(chat) {
  if (!chat?.settings) return {};
  const fields = chat.settingsFields ?? Object.keys(chat.settings);
  return Object.fromEntries(fields.map(key => [key,chat.settings[key]]));
}

function initialPolicy(legacy = {}) {
  if (!isObject(legacy)) legacy = {};
  return {
    ...DEFAULT_POLICY,
    ...(languages.has(legacy.receiveLang) && { receiveLang: legacy.receiveLang }),
    ...(languages.has(legacy.sendLang) && { sendLang: legacy.sendLang }),
    ...(typeof legacy.autoReceive === 'boolean' && { autoReceive: legacy.autoReceive }),
    ...(typeof legacy.routeId === 'string' && /^[\w-]{1,80}$/.test(legacy.routeId) && { routeId: legacy.routeId })
  };
}

function dateOnly(value, label) {
  const date = field(value, 10, label);
  if (date && !validDate(date)) throw new Error(`请输入有效的${label}日期。`);
  return date;
}

function validateContact(input) {
  if (!isObject(input)) throw new Error('客户信息格式不正确。');
  const { displayName, note, phone, tags, birthday, gender, startDate } = { ...emptyContact(), ...input };
  if (!Array.isArray(tags) || tags.length > 30) throw new Error('每位客户最多保留 30 个标签。');
  const date = field(birthday, 10, '生日');
  const parsed = date ? new Date(`${date}T00:00:00Z`) : null;
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || !parsed.toISOString().startsWith(date))) {
    throw new Error('请输入有效的生日日期。');
  }
  if (!['', 'female', 'male', 'other', 'unspecified'].includes(gender)) throw new Error('请选择有效的性别选项。');
  return {
    displayName: field(displayName, 60, '客户称呼').replace(/\s+/g, ' '),
    note: field(note, 2000, '备注'),
    phone: field(phone, 64, '电话'),
    tags: [...new Set(tags.map(tag => field(tag, 32, '客户标签')).filter(Boolean))],
    birthday: date,
    gender: gender === 'unspecified' ? '' : gender,
    startDate: dateOnly(startDate, '开始聊天')
  };
}

function timestamp(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 8640000000000000) throw new Error('记录时间无效。');
  return value;
}

function itemId(id) {
  if (typeof id !== 'string' || !ITEM_ID.test(id)) throw new Error('记录不存在。');
  return id;
}

function validMemo(value) {
  if (!isObject(value)) throw new Error('备忘格式不正确。');
  return { id: itemId(value.id), text: field(value.text, 2000, '备忘内容', false), createdAt: timestamp(value.createdAt) };
}

function validReply(value) {
  if (!isObject(value)) throw new Error('快捷回复格式不正确。');
  return { id: itemId(value.id), title: field(value.title, 60, '快捷回复名称', false), text: field(value.text, 6000, '快捷回复内容', false) };
}

function validateSavedContact(value) {
  const fields = validateContact(value);
  if (!Array.isArray(value.memos) || value.memos.length > MAX_MEMOS * 2) throw new Error('备忘记录格式不正确。');
  const prior = value.previousDetails ?? [];
  if (!Array.isArray(prior)) throw new Error('旧编号资料格式不正确。');
  const previousDetails = prior.map(detail => {
    if (!isObject(detail) || !contactDetails.includes(detail.field)) throw new Error('旧编号资料格式不正确。');
    return { field: detail.field, value: field(detail.value, 2000, '旧编号资料', false) };
  });
  return { ...fields, memos: value.memos.map(validMemo), updatedAt: value.updatedAt === null ? null : timestamp(value.updatedAt),
    addedDate: dateOnly(value.addedDate ?? '', '建档'), earliestMessageDate: dateOnly(value.earliestMessageDate ?? '', '最早消息'), previousDetails };
}

function validateAliases(value = {}) {
  if (!isObject(value)) throw new Error('联系人编号关联格式不正确。');
  const used = new Set();
  for (const [alias, id] of Object.entries(value)) {
    if (!isChatId(alias) || !alias.endsWith('@lid') || !isChatId(id) || !id.endsWith('@c.us') || used.has(id)) {
      throw new Error('联系人编号关联冲突。');
    }
    used.add(id);
  }
  return value;
}

function combinedAliases(account) {
  const result = { ...account.policyAliases };
  for (const [alias, id] of Object.entries(account.customerAliases)) {
    if (result[alias] && result[alias] !== id) throw new Error('联系人编号关联冲突。');
    result[alias] = id;
  }
  return validateAliases(result);
}

function earlierDate(a, b) {
  return a && b ? (a < b ? a : b) : a || b;
}

function mergeContactDetails(primary, linked) {
  if (!primary || !linked) return primary ?? linked ?? emptyContact();
  const profile = { ...primary };
  const previousDetails = [...primary.previousDetails, ...linked.previousDetails];
  for (const key of contactDetails) {
    if (key === 'tags') continue;
    if (!primary[key]) profile[key] = linked[key];
    else if (linked[key] && primary[key] !== linked[key]) previousDetails.push({ field: key, value: linked[key] });
  }
  const tags = [...new Set([...primary.tags, ...linked.tags])];
  for (const tag of tags.slice(30)) previousDetails.push({ field: 'tags', value: tag });
  const indexedDetails = new Map(previousDetails.map(item => [JSON.stringify([item.field, item.value]), item]));
  const memos = new Map([...primary.memos, ...linked.memos].map(memo => [JSON.stringify([memo.id, memo.createdAt, memo.text]), memo]));
  const updatedAt = Math.max(primary.updatedAt ?? -1, linked.updatedAt ?? -1);
  return { ...profile, tags: tags.slice(0, 30), previousDetails: [...indexedDetails.values()],
    memos: [...memos.values()].sort((a, b) => b.createdAt - a.createdAt), updatedAt: updatedAt < 0 ? null : updatedAt,
    addedDate: earlierDate(primary.addedDate, linked.addedDate), earliestMessageDate: earlierDate(primary.earliestMessageDate, linked.earliestMessageDate) };
}

function validateAccounts(accounts) {
  if (!isObject(accounts)) throw new Error('客户记录格式不正确。');
  return Object.fromEntries(Object.entries(accounts).map(([accountId, account]) => {
    checkAccountId(accountId);
    if (!isObject(account) || !isObject(account.chats) || !Array.isArray(account.quickReplies) || account.quickReplies.length > MAX_REPLIES) {
      throw new Error('客户记录格式不正确。');
    }
    const chats = Object.fromEntries(Object.entries(account.chats).map(([chatId, chat]) => {
      checkChatId(chatId);
      if (!isObject(chat)) throw new Error('联系人记录格式不正确。');
      const settings = chat.settings === null ? null : validatePolicy(chat.settings);
      return [chatId, {
        settings,
        settingsFields: settings ? validatePolicyFields(settings,chat.settingsFields) : [],
        contact: chat.contact === null ? null : validateSavedContact(chat.contact)
      }];
    }));
    const anchors = account.translationAnchors ?? {};
    const drafts = account.translationDrafts ?? {};
    if (!isObject(anchors) || !isObject(drafts) || Object.keys(drafts).length > MAX_DRAFTS) throw new Error('翻译绑定记录格式不正确。');
    const translationAnchors = Object.fromEntries(Object.entries(anchors).map(([id, hashes]) => {
      checkChatId(id);
      return [id,validateAnchors(hashes)];
    }));
    const translationDrafts = Object.fromEntries(Object.entries(drafts).map(([id, draft]) => {
      if (!isObject(draft)) throw new Error('翻译草稿格式不正确。');
      return [itemId(id), { settings:validatePolicy(draft.settings), anchors:validateAnchors(draft.anchors),
        name:field(draft.name,140,'会话显示名'), updatedAt:timestamp(draft.updatedAt) }];
    }));
    const validated = { settings: account.settings === null ? null : validatePolicy(account.settings), chats,
      quickReplies: account.quickReplies.map(validReply), policyAliases: validateAliases(account.policyAliases),
      customerAliases: validateAliases(account.customerAliases), translationAnchors, translationDrafts };
    combinedAliases(validated);
    return [accountId, validated];
  }));
}

function validateAnchors(hashes) {
  if (!Array.isArray(hashes) || hashes.length > MAX_CONTACT_ANCHORS || hashes.some(hash => typeof hash !== 'string' || !ANCHOR_HASH.test(hash))) {
    throw new Error('会话消息编号格式不正确。');
  }
  return [...new Set(hashes)];
}

function mergeAnchors(saved, current) {
  return [...new Set([...validateAnchors(current), ...saved])].slice(0, MAX_CONTACT_ANCHORS);
}

function recordBytes(record) {
  return Buffer.byteLength(record.text, 'utf8') + 64;
}

function limitCache(records, maxRecords = MAX_CACHE_RECORDS, maxBytes = MAX_CACHE_BYTES) {
  let bytes = records.reduce((sum, record) => sum + recordBytes(record), 0);
  let drop = 0;
  while (records.length - drop > maxRecords || bytes > maxBytes) bytes -= recordBytes(records[drop++]);
  return records.slice(drop);
}

function translationText(text) { return field(text, 24000, '译文', false); }

function originalText(text) {
  field(text, 24000, '发送原稿', false);
  return text;
}

function validateCache(records, maxRecords = MAX_CACHE_RECORDS, maxBytes = MAX_CACHE_BYTES, validateText = translationText) {
  if (!Array.isArray(records) || records.length > maxRecords) throw new Error('翻译缓存格式不正确。');
  const checked = records.map(record => {
    if (!isObject(record) || typeof record.key !== 'string' || !/^[a-f\d]{64}$/.test(record.key)) throw new Error('翻译缓存条目无效。');
    return { key: record.key, text: validateText(record.text) };
  });
  return limitCache(checked, maxRecords, maxBytes);
}

function cacheKey(accountId, chatId, messageId, context, sourceText, outgoingOnly) {
  checkAccountId(accountId);
  if (!isChatId(chatId) || typeof sourceText !== 'string' || !sourceText.trim() || sourceText.length > 24000 ||
      typeof context !== 'string' || !context || context.length > 300) return null;
  const identity = parseMessageId(messageId);
  if (!identity || identity.chatId !== chatId || (outgoingOnly && !identity.outgoing)) return null;
  // The foreign text and route settings are part of the key, not stored as extra copies.
  return createHash('sha256').update(JSON.stringify([accountId, chatId, messageId, context, sourceText])).digest('hex');
}

function textCacheKey(accountId, context, sourceText) {
  checkAccountId(accountId);
  if (typeof context !== 'string' || !context || context.length > 300 ||
      typeof sourceText !== 'string' || sourceText.length > 24000) return null;
  const normalized = sourceText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return null;
  // This cache holds model results only. A personal draft still needs a matching message ID.
  return createHash('sha256').update(JSON.stringify(['translation-text-v1', accountId, context, normalized])).digest('hex');
}

function displayKeys(accountId, chatId, messageId, direction, sourceText, targetLang) {
  if (!['receive', 'history'].includes(direction) || !languages.has(targetLang)) return null;
  const fallback = textCacheKey(accountId, `display:${direction}:${targetLang}`, sourceText);
  if (!fallback) return null;
  const identity = parseMessageId(messageId);
  const stable = identity && identity.chatId === chatId && identity.outgoing === (direction === 'history')
    ? cacheKey(accountId, chatId, messageId, fallback, sourceText.replace(/\r\n/g, '\n').trim())
    : null;
  return { fallback, stable };
}

function writeEncryptedFile(file, value, codec) {
  const encoded = codec.encode(JSON.stringify(value));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, encoded, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.rmSync(temp);
  }
}

function createDisplayArchive(directory, codec, validateText = translationText) {
  const shards = new Map();
  const bytes = record => Buffer.byteLength(JSON.stringify(record), 'utf8') + 1;
  const shardId = key => (Number.parseInt(key.slice(0, 2), 16) % DISPLAY_SHARD_COUNT).toString(16).padStart(2, '0');
  const fileFor = id => path.join(directory, `${id}.enc`);

  function readShard(id) {
    if (shards.has(id)) return shards.get(id);
    const file = fileFor(id);
    let index;
    try {
      let encrypted;
      try { encrypted = fs.readFileSync(file); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (!encrypted) index = new Map();
      else {
        const saved = JSON.parse(codec.decode(encrypted));
        if (!isObject(saved) || saved.version !== 1 || !Array.isArray(saved.records) ||
            saved.records.length > MAX_DISPLAY_SHARD_RECORDS) throw new Error('Invalid translation archive structure');
        const records = validateCache(saved.records, MAX_DISPLAY_SHARD_RECORDS, MAX_DISPLAY_SHARD_BYTES, validateText);
        index = new Map(records.map(record => [record.key, record]));
        if (index.size !== saved.records.length || records.reduce((sum, record) => sum + bytes(record), 0) > MAX_DISPLAY_SHARD_BYTES) {
          throw new Error('Invalid translation archive size');
        }
      }
    } catch (cause) {
      throw new Error('本机译文存档暂时无法读取，原文件已保留。', { cause });
    }
    shards.set(id, index);
    return index;
  }

  function get(keys) {
    if (!keys) return null;
    const index = readShard(shardId(keys.fallback));
    return index.get(keys.stable)?.text ?? index.get(keys.fallback)?.text ?? null;
  }

  function put(keys, translated) {
    if (!keys) return false;
    const text = validateText(translated);
    const id = shardId(keys.fallback);
    const current = readShard(id);
    const updates = [keys.fallback, keys.stable].filter(Boolean);
    if (updates.every(key => current.get(key)?.text === text)) return true;
    const next = new Map(current);
    for (const key of updates) {
      next.delete(key);
      next.set(key, { key, text });
    }
    let size = [...next.values()].reduce((sum, record) => sum + bytes(record), 0);
    for (const [key, record] of next) {
      if (next.size <= MAX_DISPLAY_SHARD_RECORDS && size <= MAX_DISPLAY_SHARD_BYTES) break;
      next.delete(key);
      size -= bytes(record);
    }
    // One small shard is replaced atomically. Publish the new index only after the write succeeds.
    writeEncryptedFile(fileFor(id), { version: 1, records: [...next.values()] }, codec);
    shards.set(id, next);
    return true;
  }

  return { get, put };
}

function createChatStore(file, { codec = { encode: text => text, decode: bytes => bytes.toString('utf8') }, now = Date.now } = {}) {
  const archive = createDisplayArchive(path.join(path.dirname(file), `${path.parse(file).name}-translations`), codec);
  const sentDrafts = createDisplayArchive(path.join(path.dirname(file), `${path.parse(file).name}-sent-originals`), codec, originalText);

  function sentDraftKeys(accountId, chatId, messageId, text) {
    const normalized = typeof text === 'string' ? text.replace(/\r\n/g,'\n').normalize() : text;
    const key = cacheKey(accountId,chatId,messageId,'sent-draft',normalized,true);
    return key ? {fallback:key} : null;
  }
  let state = { version: 1, accounts: {}, originals: [], translations: [], textTranslations: [] };
  if (fs.existsSync(file)) {
    try {
      const stored = JSON.parse(codec.decode(fs.readFileSync(file)));
      if (!isObject(stored) || stored.version !== 1) throw new Error('Unsupported format');
      state = {
        version: 1,
        accounts: validateAccounts(stored.accounts),
        originals: validateCache(stored.originals),
        translations: validateCache(stored.translations),
        textTranslations: validateCache(stored.textTranslations === undefined ? [] : stored.textTranslations, MAX_TEXT_CACHE_RECORDS, MAX_TEXT_CACHE_BYTES)
      };
    } catch {
      throw new Error('本地客户记录无法读取。原有文件已保留。');
    }
  }

  function write(next) {
    writeEncryptedFile(file, next, codec);
    state = next;
  }

  function accountFor(accountId) {
    checkAccountId(accountId);
    return state.accounts[accountId] ?? emptyAccount();
  }

  function updateAccount(accountId, account) {
    write({ ...state, accounts: { ...state.accounts, [accountId]: account } });
  }

  // Both customer notes and translation rules use the same verified address pairs.
  // Keep reverse lookup off the message-by-message path for accounts with many customers.
  const aliasIndexes = new WeakMap();
  function contactKeys(account, chatId, alias = null) {
    checkChatId(chatId);
    let index = aliasIndexes.get(account.customerAliases);
    if (index?.policyAliases !== account.policyAliases) {
      const addresses = combinedAliases(account);
      index = { policyAliases: account.policyAliases, addresses,
        reverse: new Map(Object.entries(addresses).map(([lid, phone]) => [phone, lid])) };
      aliasIndexes.set(account.customerAliases, index);
    }
    const id = index.addresses[chatId] ?? chatId;
    const persisted = index.reverse.get(id) ?? null;
    if (alias && (!isChatId(alias) || !alias.endsWith('@lid') || !id.endsWith('@c.us') ||
        (persisted && alias !== persisted) || (index.addresses[alias] && index.addresses[alias] !== id))) {
      throw new Error('联系人编号关联冲突。');
    }
    return { id, linkedId: persisted ?? alias, learnAlias: Boolean(alias && !persisted) };
  }

  function contactOverrides(account, id, linkedId) {
    return { ...policyOverrides(account.chats[linkedId]), ...policyOverrides(account.chats[id]) };
  }

  function getSettings(accountId, chatId, legacyDefaults) {
    return contactPolicy(accountId, chatId, null, legacyDefaults);
  }

  function saveSettings(accountId, chatId, input, legacyDefaults) {
    if (!isObject(input) || typeof input.independent !== 'boolean') throw new Error('翻译设置格式不正确。');
    if (input.independent) return updateContactPolicy(accountId,chatId,null,input,legacyDefaults);
    const account = accountFor(accountId);
    const policy = validatePolicy(input, getSettings(accountId, chatId, legacyDefaults));
    const chats = { ...account.chats };
    if (isChatId(chatId)) {
      const { id, linkedId } = contactKeys(account,chatId);
      for (const key of [id,linkedId]) if (chats[key]?.settings) chats[key] = {...chats[key],settings:null,settingsFields:[]};
    }
    updateAccount(accountId, { ...account, settings: policy, chats });
    return getSettings(accountId, chatId, legacyDefaults);
  }

  function clearOverride(accountId, chatId, legacyDefaults) {
    return updateContactPolicy(accountId,chatId,null,null,legacyDefaults);
  }

  function contactPolicy(accountId, contactId, alias, legacyDefaults) {
    const account = accountFor(accountId);
    const base = account.settings ?? initialPolicy(legacyDefaults);
    if (!isChatId(contactId)) return {...base,independent:false};
    const {id,linkedId} = contactKeys(account,contactId,alias);
    const overrides = contactOverrides(account,id,linkedId);
    return {...base,...overrides,independent:Object.keys(overrides).length>0};
  }

  function contactPolicyNeedsProof() {
    // 普通聊天在读不到编号或无配对别名时直接继承当前账号默认，不再因为同账号存在其他独立规则而连坐拦截。
    return false;
  }

  function contactIdentitySummary(accountId, contactId, alias = null) {
    const account = accountFor(accountId);
    if (!isChatId(contactId)) return { id: null, linkedId: null, anchorCount: 0, independent: false };
    const { id, linkedId } = contactKeys(account, contactId, alias);
    const anchors = account.translationAnchors[id] ?? [];
    const independent = Object.keys(contactOverrides(account, id, linkedId)).length > 0;
    return { id, linkedId, anchorCount: anchors.length, independent };
  }

  function updateContactPolicy(accountId, contactId, alias, input, legacyDefaults, { anchors = [], draftId = null, reuseDraftAnchors = true } = {}) {
    checkChatId(contactId);
    const account = accountFor(accountId);
    const {id,linkedId,learnAlias} = contactKeys(account,contactId,alias);
    const policyAliases = learnAlias ? {...account.policyAliases,[alias]:id} : account.policyAliases;
    const specific = input === null ? null : validatePolicy(input,contactPolicy(accountId,id,alias,legacyDefaults));
    const changed = specific ? Object.keys(specific).filter(key=>Object.hasOwn(input,key)) : [];
    if (specific && !changed.length) return getSettings(accountId,id,legacyDefaults);
    const settingsFields = specific ? [...new Set([...Object.keys(contactOverrides(account,id,linkedId)), ...changed])] : [];
    const chats = {...account.chats, [id]:{...(account.chats[id]??emptyChat()),settings:specific,settingsFields}};
    if (linkedId && chats[linkedId]?.settings) chats[linkedId] = {...chats[linkedId], settings:null,settingsFields:[]};
    let next = {...account,chats,policyAliases};
    if (draftId !== null) {
      const draft = account.translationDrafts[itemId(draftId)];
      if (!draft) throw new Error('找不到待绑定的翻译草稿。');
      const translationDrafts = {...account.translationDrafts};
      delete translationDrafts[draftId];
      next = {...next,translationDrafts};
      if (specific && reuseDraftAnchors) anchors = mergeAnchors(draft.anchors,anchors);
    }
    if (anchors.length) next.translationAnchors = { ...account.translationAnchors,
      [id]:mergeAnchors(account.translationAnchors[id] ?? [],anchors) };
    updateAccount(accountId,next);
    return getSettings(accountId,id,legacyDefaults);
  }

  const anchorIndexes = new WeakMap();
  function translationContactsForAnchors(accountId, hashes) {
    if (!hashes.length) return [];
    const account = accountFor(accountId);
    let index = anchorIndexes.get(account.translationAnchors);
    if (!index) {
      index = new Map();
      for (const [contact, anchors] of Object.entries(account.translationAnchors)) {
        for (const hash of anchors) {
          if (!index.has(hash)) index.set(hash, new Set());
          index.get(hash).add(contact);
        }
      }
      anchorIndexes.set(account.translationAnchors,index);
    }
    const matches = hashes.flatMap(hash => [...(index.get(hash) ?? [])]);
    return [...new Set(matches.map(id=>contactKeys(account,id).id))];
  }

  function rememberTranslationAnchors(accountId, contactId, alias, anchors, { allowKnownContact = false } = {}) {
    const account = accountFor(accountId);
    const {id,linkedId} = contactKeys(account,contactId,alias);
    const hasOverride = Object.keys(contactOverrides(account,id,linkedId)).length > 0;
    const hasContactRecord = Boolean(account.chats[id]?.contact || (linkedId && account.chats[linkedId]?.contact));
    if (!anchors.length || (!hasOverride && !(allowKnownContact && hasContactRecord))) return;
    const saved = account.translationAnchors[id] ?? [];
    if (anchors.every(hash=>saved.includes(hash))) return;
    updateAccount(accountId,{...account,translationAnchors:{...account.translationAnchors,[id]:mergeAnchors(saved,anchors)}});
  }

  function translationDraft(accountId, id) {
    return ITEM_ID.test(id ?? '') ? accountFor(accountId).translationDrafts[id] ?? null : null;
  }

  function translationDraftsForAnchors(accountId, hashes) {
    if (!hashes.length) return [];
    return Object.entries(accountFor(accountId).translationDrafts)
      .filter(([,draft])=>draft.anchors.some(hash=>hashes.includes(hash))).map(([id])=>id);
  }

  function listTranslationDrafts(accountId) {
    return Object.entries(accountFor(accountId).translationDrafts)
      .map(([id,{name,updatedAt}])=>({id,name,updatedAt})).sort((a,b)=>b.updatedAt-a.updatedAt);
  }

  function saveTranslationDraft(accountId, id, name, anchors, settings) {
    const account = accountFor(accountId);
    const existing = translationDraft(accountId,id);
    if (!existing && Object.keys(account.translationDrafts).length >= MAX_DRAFTS) throw new Error('待绑定草稿已满，请先绑定或清理已有草稿。');
    if (!existing && id) throw new Error('找不到待绑定的翻译草稿。');
    const draftId = id ?? randomUUID();
    const draft = { name:field(name,140,'会话显示名'), anchors:mergeAnchors(existing?.anchors ?? [],anchors),
      settings:validatePolicy(settings), updatedAt:timestamp(now()) };
    updateAccount(accountId,{...account,translationDrafts:{...account.translationDrafts,[draftId]:draft}});
    return draftId;
  }

  function removeTranslationDraft(accountId, id) {
    const account = accountFor(accountId);
    if (!translationDraft(accountId,id)) return;
    const translationDrafts = {...account.translationDrafts};
    delete translationDrafts[id];
    updateAccount(accountId,{...account,translationDrafts});
  }

  function resolveContact(accountId, chatId, alias) {
    const account = accountFor(accountId);
    const {id,linkedId,learnAlias} = contactKeys(account,chatId,alias);
    const stored = account.chats[id]?.contact ?? null;
    const linked = linkedId ? account.chats[linkedId]?.contact ?? null : null;
    return { account, id, linkedId, stored, linked, current: mergeContactDetails(stored, linked), learnAlias };
  }

  function canonicalContactId(accountId, chatId, alias = null) {
    return contactKeys(accountFor(accountId),chatId,alias).id;
  }

  function getContact(accountId, chatId, alias = null) {
    return structuredClone(resolveContact(accountId, chatId, alias).current);
  }

  function updateContact(accountId, scope, contact) {
    const { account, id, linkedId, linked, learnAlias } = scope;
    const chat = account.chats[id] ?? emptyChat();
    const chats = { ...account.chats, [id]: { ...chat, contact } };
    if (linked) chats[linkedId] = { ...chats[linkedId], contact: null };
    const customerAliases = learnAlias ? { ...account.customerAliases, [linkedId]: id } : account.customerAliases;
    updateAccount(accountId, { ...account, chats, customerAliases });
    return structuredClone(contact);
  }

  function saveContact(accountId, chatId, fields, alias = null) {
    if (!isObject(fields)) throw new Error('客户信息格式不正确。');
    const scope = resolveContact(accountId, chatId, alias);
    const { current } = scope;
    const updatedAt = timestamp(now());
    const today = shanghaiDate(updatedAt);
    const profile = validateContact({ ...current, ...fields });
    if (profile.startDate && profile.startDate > today) throw new Error('开始聊天日期不能晚于今天。');
    const addedDate = current.addedDate || (current.updatedAt === null ? today : '');
    return updateContact(accountId, scope, { ...current, ...profile, addedDate, updatedAt });
  }

  function addMemo(accountId, chatId, text, alias = null) {
    const scope = resolveContact(accountId, chatId, alias);
    const { current } = scope;
    if (current.memos.length >= MAX_MEMOS) throw new Error('该客户已达到 1000 条备忘记录上限。');
    const memo = validMemo({ id: randomUUID(), text, createdAt: now() });
    const addedDate = current.addedDate || (current.updatedAt === null ? shanghaiDate(memo.createdAt) : '');
    return updateContact(accountId, scope, { ...current, addedDate, memos: [memo, ...current.memos], updatedAt: memo.createdAt });
  }

  function observeContact(accountId, chatId, alias = null, earliestMessageDate = null) {
    const scope = resolveContact(accountId, chatId, alias);
    const { current, stored, linked, learnAlias } = scope;
    const seen = dateOnly(earliestMessageDate ?? '', '最早消息');
    if (seen && seen > shanghaiDate(now())) throw new Error('消息日期不能晚于今天。');
    const earliest = earlierDate(current.earliestMessageDate, seen);
    if (!learnAlias && !linked && earliest === current.earliestMessageDate) return false;
    if (!stored && !linked && !earliest) {
      updateAccount(accountId, { ...scope.account, customerAliases: { ...scope.account.customerAliases, [scope.linkedId]: scope.id } });
      return true;
    }
    updateContact(accountId, scope, { ...current, earliestMessageDate: earliest });
    return true;
  }

  function getQuickReplies(accountId) {
    return structuredClone(accountFor(accountId).quickReplies);
  }

  function saveQuickReply(accountId, input) {
    if (!isObject(input)) throw new Error('快捷回复格式不正确。');
    const account = accountFor(accountId);
    const replies = [...account.quickReplies];
    const id = input.id ? itemId(input.id) : randomUUID();
    const reply = validReply({ ...input, id });
    if (input.id) {
      const index = replies.findIndex(item => item.id === id);
      if (index === -1) throw new Error('快捷回复不存在。');
      replies[index] = reply;
    } else {
      if (replies.length >= MAX_REPLIES) throw new Error('每个账号最多保留 100 条快捷回复。');
      replies.push(reply);
    }
    updateAccount(accountId, { ...account, quickReplies: replies });
    return getQuickReplies(accountId);
  }

  function removeQuickReply(accountId, id) {
    const account = accountFor(accountId);
    const key = itemId(id);
    const replies = account.quickReplies.filter(reply => reply.id !== key);
    if (replies.length !== account.quickReplies.length) updateAccount(accountId, { ...account, quickReplies: replies });
    return getQuickReplies(accountId);
  }

  function readCache(kind, key) {
    return key ? state[kind].find(entry => entry.key === key)?.text ?? null : null;
  }

  function writeCaches(keys, text) {
    const entries = Object.entries(keys).filter(([, key]) => key);
    if (!entries.length) return false;
    const value = field(text, 24000, '译文', false);
    let next;
    for (const [kind, key] of entries) {
      if (readCache(kind, key) === value) continue;
      const records = [...state[kind].filter(entry => entry.key !== key), { key, text: value }];
      next ??= { ...state };
      next[kind] = kind === 'textTranslations'
        ? limitCache(records, MAX_TEXT_CACHE_RECORDS, MAX_TEXT_CACHE_BYTES)
        : limitCache(records);
    }
    if (next) write(next);
    return true;
  }

  return {
    getSettings, saveSettings, clearOverride, contactPolicy, contactPolicyNeedsProof, contactIdentitySummary, updateContactPolicy,
    translationContactsForAnchors, rememberTranslationAnchors,
    translationDraft, translationDraftsForAnchors, listTranslationDrafts, saveTranslationDraft, removeTranslationDraft,
    canonicalContactId, getContact, saveContact, addMemo, observeContact,
    getQuickReplies, saveQuickReply, removeQuickReply,
    getOriginal: (accountId, chatId, messageId, sentText) => readCache('originals', cacheKey(accountId, chatId, messageId, 'original', sentText, true)),
    putOriginal: (accountId, chatId, messageId, sentText, original) => writeCaches({ originals: cacheKey(accountId, chatId, messageId, 'original', sentText, true) }, original),
    getSentDraft: (accountId, chatId, messageId, text) => sentDrafts.get(sentDraftKeys(accountId,chatId,messageId,text)),
    putSentDraft: (accountId, chatId, messageId, text, original) => sentDrafts.put(sentDraftKeys(accountId,chatId,messageId,text),original),
    getTranslation: (accountId, chatId, messageId, context, sourceText) => readCache('translations', cacheKey(accountId, chatId, messageId, context, sourceText)),
    putTranslation: (accountId, chatId, messageId, context, sourceText, translated) => writeCaches({ translations: cacheKey(accountId, chatId, messageId, context, sourceText) }, translated),
    getTextTranslation: (accountId, context, sourceText) => readCache('textTranslations', textCacheKey(accountId, context, sourceText)),
    putTextTranslation: (accountId, context, sourceText, translated) => writeCaches({ textTranslations: textCacheKey(accountId, context, sourceText) }, translated),
    getDisplayTranslation: (accountId, chatId, messageId, direction, sourceText, targetLang) =>
      archive.get(displayKeys(accountId, chatId, messageId, direction, sourceText, targetLang)),
    putDisplayTranslation: (accountId, chatId, messageId, direction, sourceText, targetLang, translated) =>
      archive.put(displayKeys(accountId, chatId, messageId, direction, sourceText, targetLang), translated),
    putVisibleTranslation: (accountId, chatId, messageId, context, sourceText, translated) => writeCaches({
      translations: cacheKey(accountId, chatId, messageId, context, sourceText),
      textTranslations: textCacheKey(accountId, context, sourceText)
    }, translated)
  };
}

module.exports = { createChatStore, DEFAULT_POLICY, validatePolicy, isChatId };
