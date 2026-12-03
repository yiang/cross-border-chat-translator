'use strict';
const $ = id => document.getElementById(id);
let saved;
function status(text, error = false) { $('status').textContent = text; $('status').classList.toggle('error', error); }
async function request(message) { const r = await window.desktopAPI.request(message); if (!r?.ok) throw new Error(r?.error || '操作失败。'); return r.data; }
function readForm() { return { endpoint: $('endpoint').value.trim().replace(/\/+$/, ''), model: $('model').value.trim(), apiKey: $('apiKey').value.trim(), receiveLang: $('receiveLang').value, sendLang: $('sendLang').value, autoReceive: $('autoReceive').checked }; }
function busy(value) { $('save').disabled = value; $('test').disabled = value; }
request({ type: 'getSettings' }).then(config => {
  for (const id of ['receiveLang', 'sendLang']) for (const [code, name] of config.languages) { const el = document.createElement('option'); el.value = code; el.textContent = name; $(id).append(el); }
  for (const key of ['endpoint', 'model', 'apiKey', 'receiveLang', 'sendLang']) $(key).value = config[key];
  $('autoReceive').checked = config.autoReceive; saved = readForm();
  status(config.endpoint ? '连接配置已读取，可测试或开始使用。' : '请先填写可用的 API 地址、模型名称和 Key。');
}).catch(error => status(error.message, true));
$('settings').addEventListener('submit', async event => {
  event.preventDefault(); busy(true);
  try { const next = readForm(); await request({ type: 'saveSettings', settings: next }); saved = next; status('设置已保存，右侧聊天中即时生效。'); }
  catch (error) { status(error.message, true); } finally { busy(false); }
});
$('test').addEventListener('click', async () => {
  busy(true); status('正在调用 API 翻译固定示例…');
  try { if (JSON.stringify(saved) !== JSON.stringify(readForm())) throw new Error('请先保存修改后的设置。'); const result = await request({ type: 'testModel' }); status(`连接成功：${result.text}`); }
  catch (error) { status(error.message, true); } finally { busy(false); }
});
$('reload').addEventListener('click', () => request({ type: 'reloadChat' }).catch(error => status(error.message, true)));
window.desktopAPI.onStatus(text => status(text, true));
$('endpoint').addEventListener('change', () => {
  if (!saved?.endpoint) return;
  try { if (new URL($('endpoint').value).origin !== new URL(saved.endpoint).origin) { $('apiKey').value = ''; status('API 服务地址已改变，请填写对应服务的 Key 后保存。'); } } catch { /* Main process validates on save. */ }
});
