(() => {
  'use strict';
  let context=null;const stats={played:0,lastPlatform:null,lastError:null};
  const notes={whatsapp:[740,988],tiktok:[660,880],facebook:[784,1047]};
  function schedule(ctx,platform,volume){
    if(volume<=0)return;
    const start=ctx.currentTime+0.015;
    for(const [index,frequency] of notes[platform].entries()){
      const oscillator=ctx.createOscillator(),gain=ctx.createGain(),time=start+index*0.17;
      oscillator.type='sine';oscillator.frequency.value=frequency;
      gain.gain.setValueAtTime(0,time);gain.gain.linearRampToValueAtTime(volume*0.28,time+0.012);gain.gain.exponentialRampToValueAtTime(0.0001,time+0.24);
      oscillator.connect(gain);gain.connect(ctx.destination);oscillator.start(time);oscillator.stop(time+0.25);
    }
  }
  async function play(platform,volume=0.65,quiet=false){
    if(!notes[platform])throw new Error('未知的提示音。');
    try{
      context ||= new AudioContext();if(context.state==='suspended')await context.resume();
      if(context.state!=='running')throw new Error('音频设备尚未就绪，请点击试听重试。');
      schedule(context,platform,quiet?0:Math.min(1,Math.max(0,volume)));stats.played++;stats.lastPlatform=platform;stats.lastError=null;
    }catch(error){stats.lastError=error.message;throw error;}
  }
  async function verify(platform){const ctx=new OfflineAudioContext(1,24000,48000);schedule(ctx,platform,0.65);const buffer=await ctx.startRendering();const samples=buffer.getChannelData(0);let peak=0;for(const sample of samples)peak=Math.max(peak,Math.abs(sample));return {peak,duration:buffer.duration};}
  globalThis.MessageSounds=Object.freeze({play,verify,stats:()=>({...stats,state:context?.state||'uninitialized'})});
})();
