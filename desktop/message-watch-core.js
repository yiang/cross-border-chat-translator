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
