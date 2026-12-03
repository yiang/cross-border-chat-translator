'use strict';
function createSessionKeeper({ intervalMs = 90000, debounceMs = 2000, timeoutMs = 4000, onStats = () => {} } = {}) {
  const sessions = new Map(); let stopped = false; let lastSavedAt = 0; let failedSessions = 0;
  function stats() { return { enabled: true, intervalSeconds: Math.round(intervalMs / 1000), sessionsTracked: sessions.size, lastSavedAt, failedSessions }; }
  async function flush(entry, limitMs = timeoutMs) {
    if (entry.pending) return entry.pending;
    entry.pending = (async () => {
      let timer;
      try {
        await Promise.race([
          (async () => { entry.session.flushStorageData(); await entry.session.cookies.flushStore(); })(),
          new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Session flush timeout')), limitMs); })
        ]);
        entry.failed = false; return true;
      } catch { entry.failed = true; return false; }
      finally { clearTimeout(timer); }
    })();
    try { return await entry.pending; } finally { entry.pending = null; }
  }
  async function flushAll(limitMs = timeoutMs) {
    const results = await Promise.all([...sessions.values()].map(entry => flush(entry, limitMs)));
    failedSessions = results.filter(ok => !ok).length;
    if (results.length && !failedSessions) lastSavedAt = Date.now();
    onStats(stats()); return { ok: failedSessions === 0, saved: results.length - failedSessions, failed: failedSessions };
  }
  function flushSoon(id) {
    const entry = sessions.get(id); if (!entry || stopped) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => { entry.timer = null; flushAll().catch(() => {}); }, debounceMs);
    entry.timer.unref?.();
  }
  function track(id, session) {
    if (sessions.has(id)) return;
    const entry = { session, pending: null, timer: null, failed: false, changed: () => flushSoon(id) };
    sessions.set(id, entry); session.cookies.on('changed', entry.changed); flushSoon(id);
  }
  async function untrack(id) {
    const entry = sessions.get(id);
    if (!entry) return;
    sessions.delete(id);
    clearTimeout(entry.timer);
    entry.session.cookies.removeListener('changed', entry.changed);
    await flush(entry);
    onStats(stats());
  }
  const periodic = setInterval(() => { if (!stopped) flushAll().catch(() => {}); }, intervalMs); periodic.unref?.();
  async function shutdown(limitMs = timeoutMs) {
    stopped = true; clearInterval(periodic);
    for (const entry of sessions.values()) { clearTimeout(entry.timer); entry.session.cookies.removeListener('changed', entry.changed); }
    return flushAll(limitMs);
  }
  return { track, untrack, flushSoon, flushAll, stats, shutdown };
}
const TRANSIENT_ERRORS = new Set(['ERR_INTERNET_DISCONNECTED','ERR_NETWORK_CHANGED','ERR_CONNECTION_RESET','ERR_CONNECTION_CLOSED','ERR_CONNECTION_REFUSED','ERR_NAME_NOT_RESOLVED','ERR_TIMED_OUT','ERR_CONNECTION_TIMED_OUT','ERR_EMPTY_RESPONSE']);
function isTransientLoadError(code, description) { return code !== -3 && TRANSIENT_ERRORS.has(String(description).replace(/^net::/, '')); }
function createRecovery({ reload, onRetry = () => {}, onGiveUp = () => {}, canRun = () => true, delays = [2000, 5000, 15000, 30000, 60000], schedule = setTimeout, cancel = clearTimeout } = {}) {
  const entries = new Map(); let stopped = false;
  function failure(id, reason) {
    if (stopped) return;
    let entry = entries.get(id); if (!entry) { entry = { attempt: 0, timer: null, reason }; entries.set(id, entry); }
    entry.reason = reason;
    if (entry.timer) return;
    if (entry.attempt >= delays.length) { if (!entry.gaveUp) { entry.gaveUp = true; onGiveUp(id); } return; }
    const delay = delays[entry.attempt]; entry.attempt++;
    onRetry(id, entry.attempt, delay);
    entry.timer = schedule(() => { entry.timer = null; if (!stopped && canRun(id)) reload(id); }, delay);
    entry.timer?.unref?.();
  }
  function success(id) { const entry = entries.get(id); if (entry?.timer) cancel(entry.timer); entries.delete(id); }
  function retryFailed() { for (const [id, entry] of entries) if (!entry.timer && entry.attempt < delays.length) failure(id, entry.reason); }
  function reset(id) { success(id); }
  function status(id) { const entry = entries.get(id); return entry ? { attempts: entry.attempt, pending: Boolean(entry.timer) } : null; }
  function stop() { stopped = true; for (const entry of entries.values()) if (entry.timer) cancel(entry.timer); entries.clear(); }
  return { failure, success, retryFailed, reset, status, stop };
}
module.exports = { createSessionKeeper, createRecovery, isTransientLoadError };
