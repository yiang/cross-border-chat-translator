'use strict';
const {ipcRenderer}=require('electron');
window.addEventListener('DOMContentLoaded',()=>{(function(root,factory){const api=factory();root.MessageWatchCore=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,()=>{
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

},{once:true});
