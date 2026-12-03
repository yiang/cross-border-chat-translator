'use strict';
require('../shared/core.js');
const { performance } = require('node:perf_hooks');
const C = globalThis.WATCore;
const DEFAULTS = Object.freeze({ endpoint: '', model: '', apiKey: '', receiveLang: 'zh-CN', sendLang: 'en', autoReceive: true });
function validateSettings(input) {
  const s = C.validateSettings({ ...input, provider: 'custom', endpoint: input?.endpoint });
  if (!input?.endpoint) throw new Error('请填写你的 API 地址。');
  C.assertConfigured(s);
  return { endpoint: s.endpoint, model: s.model, apiKey: s.apiKey, receiveLang: s.receiveLang, sendLang: s.sendLang, autoReceive: input.autoReceive !== false };
}
function publicSettings(s) {
  return { receiveLang: s.receiveLang, sendLang: s.sendLang, autoReceive: s.autoReceive, configured: Boolean(s.endpoint && s.model && (s.apiKey || C.parseEndpoint(s.endpoint).isLocal)) };
}
function modelError(message, retryable = false, retryAfterMs) {
  const error = new Error(message);
  error.retryable = retryable;
  if (retryAfterMs !== undefined) error.retryAfterMs = retryAfterMs;
  return error;
}

function cancelledTranslation() {
  const error = modelError('本次翻译已取消。');
  error.code = 'TRANSLATION_CANCELLED';
  return error;
}

function retryAfterDelay(value) {
  if (typeof value !== 'string' || !value.trim()) return 350;
  const delay = /^\d+$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.min(30000, Math.max(250, Math.round(delay))) : 350;
}

function createModelClient(getSettings, { fetchImpl = fetch, timeoutMs = 30000, receiveCooldownMs = 15000, onRequest = () => {} } = {}) {
  let generation = 0;
  const lanes = {
    send: { active: 0, queue: [], limit: 4 },
    receive: { active: 0, queue: [], limit: 12 }
  };
  let receivePauseUntil = 0;
  let receiveSerialUntil = 0;
  let receiveWakeTimer;
  const cache = new Map(); const pending = new Map(); const controllers = new Set();
  const pendingBySignal = new WeakMap();
  const queuedBySignal = new WeakMap();

  function removeQueuedWatch(job) {
    const watch = queuedBySignal.get(job.signal);
    if (!watch) return;
    watch.jobs.delete(job);
    if (watch.jobs.size) return;
    job.signal.removeEventListener('abort', watch.cancel);
    queuedBySignal.delete(job.signal);
  }

  function watchQueued(job) {
    const { signal } = job;
    if (!signal) return;
    let watch = queuedBySignal.get(signal);
    if (!watch) {
      const jobs = new Set();
      const cancel = () => {
        queuedBySignal.delete(signal);
        const affected = new Set();
        for (const waiting of jobs) {
          const queue = lanes[waiting.direction].queue;
          const index = queue.indexOf(waiting);
          if (index !== -1) queue.splice(index, 1);
          waiting.reject(cancelledTranslation());
          affected.add(waiting.direction);
        }
        for (const direction of affected) drain(direction);
      };
      watch = { jobs, cancel };
      queuedBySignal.set(signal, watch);
      signal.addEventListener('abort', cancel, { once: true });
    }
    watch.jobs.add(job);
  }

  function invalidate() {
    generation++; cache.clear();
    receivePauseUntil = 0;
    receiveSerialUntil = 0;
    clearTimeout(receiveWakeTimer);
    for (const lane of Object.values(lanes)) {
      for (const job of lane.queue.splice(0)) {
        removeQueuedWatch(job);
        job.reject(new Error('模型设置已改变，请重新翻译。'));
      }
    }
    for (const controller of controllers) controller.abort();
  }

  function schedule(fn, direction, priority, signal) {
    const lane = lanes[direction];
    // Leave two waiting positions available for incoming messages when history fills the queue.
    const limit = direction === 'receive' && priority !== 'fresh' ? lane.limit - 2 : lane.limit;
    if (lane.queue.length >= limit) {
      return { promise: Promise.reject(modelError('待翻译消息较多，请稍后重试。',true)), job: null };
    }
    let job;
    const promise = new Promise((resolve, reject) => {
      job = { fn, resolve, reject, priority, direction, signal };
    });
    lane.queue.push(job);
    watchQueued(job);
    drain(direction);
    return { promise, job };
  }

  function drain(direction) {
    const lane = lanes[direction];
    const receive = direction === 'receive';
    const now = performance.now();
    if (receive) clearTimeout(receiveWakeTimer);
    const capacity = receive && now >= receiveSerialUntil ? 2 : 1;
    const paused = receive && now < receivePauseUntil;
    while (!paused && lane.active < capacity && lane.queue.length) {
      const firstFresh = receive ? lane.queue.findIndex(job => job.priority === 'fresh') : -1;
      const [job] = lane.queue.splice(Math.max(0, firstFresh), 1);
      removeQueuedWatch(job);
      lane.active++;
      void Promise.resolve().then(job.fn).then(job.resolve, job.reject).finally(() => {
        lane.active--;
        drain(direction);
      });
    }
    if (!receive || !lane.queue.length) return;
    if (paused) receiveWakeTimer = setTimeout(() => drain('receive'), Math.ceil(receivePauseUntil - now));
    else if (now < receiveSerialUntil && lane.active === 1) {
      receiveWakeTimer = setTimeout(() => drain('receive'), Math.ceil(receiveSerialUntil - now));
    }
  }

  function noteRateLimit(delay) {
    receivePauseUntil = Math.max(receivePauseUntil, performance.now() + delay);
    receiveSerialUntil = Math.max(receiveSerialUntil, receivePauseUntil + receiveCooldownMs);
    drain('receive');
  }

  function assertCurrent(version, signal) {
    if (signal?.aborted) throw cancelledTranslation();
    if (version !== generation) throw new Error('模型设置已改变，请重新翻译。');
  }

  async function call(config, text, target, version, source, tone, direction, signal) {
    assertCurrent(version, signal);
    const abort = new AbortController(); controllers.add(abort);
    const combinedSignal = signal ? AbortSignal.any([signal, abort.signal]) : abort.signal;
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
      const url = C.parseEndpoint(config.endpoint).requestURL;
      onRequest();
      const result = await fetchImpl(url, {
        method: 'POST', headers, redirect: 'error', credentials: 'omit', signal: combinedSignal,
        body: JSON.stringify({ model: config.model, stream: false, messages: [
          { role: 'system', content: C.systemPrompt(target) +
              (source && source !== 'auto' ? ' The expected source language is ' + C.languageName(source) + '.' : '') +
              (tone ? ' Apply the following translation style only where compatible with all preceding requirements: ' + tone : '') },
          { role: 'user', content: text }
        ] })
      });
      assertCurrent(version, signal);
      if (!result.ok) {
        const errors = { 400: 'API 不接受当前请求，请核对模型名称和接口协议。', 401: 'API Key 无效或已过期。', 403: 'API 服务拒绝访问，请核对账号权限和服务可用地区。', 404: 'API 地址或模型名称不存在。', 429: 'API 限流或余额不足，请查看服务商控制台。' };
        const retryable = [408, 429, 500, 502, 503, 504].includes(result.status);
        const delay = result.status === 429 ? retryAfterDelay(result.headers?.get?.('retry-after')) : undefined;
        if (direction === 'receive' && delay !== undefined && version === generation) noteRateLimit(delay);
        throw modelError(errors[result.status] || `API 返回 HTTP ${result.status}，请稍后重试。`,retryable,delay);
      }
      let json;
      try { json = await result.json(); } catch { throw new Error('API 未返回有效 JSON，请核对接口地址。'); }
      const translated = json?.choices?.[0]?.message?.content;
      if (typeof translated !== 'string' || !translated.trim() || translated.length > 24000) throw new Error('模型没有返回有效的文字译文。');
      assertCurrent(version, signal);
      return translated.trim();
    } catch (error) {
      assertCurrent(version, signal);
      if (error.name === 'AbortError') throw modelError('翻译超过 30 秒，请重试。',true);
      if (error instanceof TypeError) throw modelError('无法连接模型 API，请检查网络、地址和服务可用性。',true);
      throw error;
    } finally { clearTimeout(timer); controllers.delete(abort); }
  }
  async function translate(message, preferences = {}) {
    const { source = 'auto', tone = '', scope = '', bypassCache = false, priority = 'history', signal } = preferences;
    if (signal?.aborted) throw cancelledTranslation();
    const request = C.validateTranslation(message); const config = validateSettings(preferences.connection || getSettings());
    const target = request.direction === 'receive' ? config.receiveLang : config.sendLang;
    const version = generation;
    const key = JSON.stringify([version, request.direction, config.endpoint, config.model, source, target, tone, scope, request.text]);
    const cached = bypassCache ? null : cache.get(key);
    if (cached && Date.now() - cached.time < 1800000) return { text: cached.text, cached: true, queueMs:0, apiMs:0 };
    let scopePending = signal ? pendingBySignal.get(signal) : pending;
    const existing = bypassCache ? null : scopePending?.get(key);
    if (existing) {
      if (request.direction === 'receive' && priority === 'fresh' && existing.job) existing.job.priority = 'fresh';
      return existing.promise;
    }
    const queuedAt = performance.now();
    const task = schedule(async () => {
      const startedAt = performance.now();
      const text = await call(config, request.text, target, version, source, tone, request.direction, signal);
      assertCurrent(version, signal);
      if (!bypassCache) {
        cache.set(key, { text, time: Date.now() });
        while (cache.size > 300) cache.delete(cache.keys().next().value);
      }
      return { text, cached: false, queueMs:Math.round(startedAt-queuedAt), apiMs:Math.round(performance.now()-startedAt) };
    }, request.direction, priority, signal);
    if (bypassCache || !task.job) return task.promise;
    if (!scopePending) {
      scopePending = new Map();
      pendingBySignal.set(signal, scopePending);
    }
    scopePending.set(key, task);
    try { return await task.promise; } finally { if (scopePending.get(key) === task) scopePending.delete(key); }
  }
  return { translate, invalidate };
}
module.exports = { DEFAULTS, validateSettings, publicSettings, createModelClient };
