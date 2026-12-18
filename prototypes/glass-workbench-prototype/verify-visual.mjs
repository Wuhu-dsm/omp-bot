/** 从真实截图读取局部合成色；采帧和测时分开运行。 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

async function contrast(page,png,targets) {
  return page.evaluate(async ({image,targets})=>{
    const bytes = Uint8Array.from(atob(image),c=>c.charCodeAt(0));
    const shot = await createImageBitmap(new Blob([bytes],{type:'image/png'}));
    const ctx = new OffscreenCanvas(shot.width,shot.height).getContext('2d',{willReadFrequently:true});
    ctx.drawImage(shot,0,0);
    function lum(rgb) {
      const [r,g,b] = rgb.map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
      return r*.2126+g*.7152+b*.0722;
    }
    return targets.map(([selector,kind])=>{
      const node = document.querySelector(selector);
      const box=node.getBoundingClientRect();
      const style=getComputedStyle(node);
      const fg=(kind==='焦点'?style.outlineColor:style.color).match(/\d+/g).slice(0,3).map(Number);
      const data = ctx.getImageData(Math.floor(box.x),Math.floor(box.y),Math.ceil(box.width),Math.ceil(box.height)).data;
      const counts = new Map();
      let peak=0, bg;
      for(let i=0;i<data.length;i+=4) {
        const key = data[i]*65536+data[i+1]*256+data[i+2];
        const n = (counts.get(key)??0)+1;
        counts.set(key,n);
        if (n>peak) { peak=n;bg=[data[i],data[i+1],data[i+2]]; }
      }
      const a=lum(fg), b=lum(bg);
      return {selector,kind,fg,bg,ratio:+((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2)};
    });
  },{image:png.toString('base64'),targets});
}

/** 同一批页面测文字、交互热区和局部滚动，不掩藏画面。 */
export async function matrix(p,load,out,stats) {
  const ratios=stats.contrast={};
  stats.screens=[];
  const sizes = [[1440,900],[1280,820],[1080,720],[680,600],[320,420]];
  for (const theme of ['light','dark']) {
    ratios[theme]=[];
    for (const [w,h] of sizes) {
      await p.setViewportSize({width:w,height:h});
      for (const variant of ['welcome','reading','approval','review','settings']) {
        await load(variant,theme);
        await p.evaluate(()=>Promise.all(document.getAnimations().map(a=>a.finished)));
        const name = `${variant}-${theme}-${w}x${h}`;
        const errors=await p.evaluate(()=>{
          const issues=[];
          const rect = el=>el.getBoundingClientRect();
          for(const s of ['html','body','#app','#main','#bodyArea','#reader','#thread','#composer','.composer-bar','.page-sheet','.popup']) {
            const node=document.querySelector(s);
            if(node && node.scrollWidth>node.clientWidth+1) issues.push(`${s}: ${node.scrollWidth}/${node.clientWidth}`);
          }
          for (const el of document.querySelectorAll('#top button,#composer button,#prompt,#pageDismiss,#pageExpand,.popup button,#leftToggle')) {
            if (!el.getClientRects().length || el.closest('[inert]')) continue;
            const b=rect(el);
            if (b.top<0 || b.bottom>innerHeight+.5 || b.left<0 || b.right>innerWidth+.5) issues.push(`${el.id || el.dataset.act}: 越界`);
            if(b.width<31.9 || b.height<31.9) issues.push(`${el.id || el.dataset.act}: ${b.width}x${b.height}`);
            const hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
            if(!el.contains(hit)) issues.push(`${el.id || el.dataset.act} 被 ${hit?.id || hit?.className} 遮住`);
          }
          return issues;
        });
        assert.deepEqual(errors,[],name+': '+errors.join('; '));
        const img = await p.screenshot({path:join(out,`${name}.png`)});
        stats.screens.push(name);
        if (w!==1280) continue;
        const sets = {
          welcome:[['#welcome button','正文'],['#sample','正文'],['#modelButton','正文'],['#newChat','正文'],['#settingsButton','正文'],['#searchButton','图标']],
          reading:[['.thread-user-text','正文'],['.thread-paragraph','正文'],['.thread-reference','正文'],['.thread-code pre','正文'],['#offline','正文']],
          review:[['.page-code-location code','正文'],['.page-tab-button','正文'],['#pageDismiss','图标']],
          approval:[['#approve','正文'],['#deny','正文'],['#stop','图标']],settings:[['#settings p','正文']]
        };
        ratios[theme].push(...await contrast(p,img,sets[variant]));
        if (variant==='welcome') {
          await p.keyboard.press('Tab');await p.keyboard.press('Tab');
          const focused = await p.evaluate(()=>document.activeElement.matches(':focus-visible') && getComputedStyle(document.activeElement).outlineWidth==='2px');
          assert.ok(focused);
          ratios[theme].push(...await contrast(p,await p.screenshot(),[[':focus-visible','焦点']]));
        }
      }
    }
    for (const row of ratios[theme]) assert.ok(row.ratio>=(row.kind==='正文'?4.5:3),`${theme}: ${JSON.stringify(row)}`);
  }
}

/** 监听可信 pointerdown 到下个渲染机会；单独采多次实际联动的 rAF 时间戳。 */
export async function timing(p,load,stats) {
  await load('reading');
  await p.evaluate(()=>{
    window.timing={pressed:[],frames:[],running:true};
    document.addEventListener('pointerdown',e=>{
      const t=e.timeStamp;
      requestAnimationFrame(()=>timing.pressed.push(performance.now()-t));
    });
    const sample = t=>{
      timing.frames.push(t);
      if (timing.running) requestAnimationFrame(sample);
    };
    document.addEventListener('pointerdown',()=>requestAnimationFrame(sample),{once:true});
  });
  for (let i=0;i<6;i++) {
    await p.click('[data-origin=cache-42]');await p.waitForTimeout(110);
    await p.keyboard.press('Escape');await p.waitForTimeout(140);
  }
  const {pressed,frames}=await p.evaluate(()=>{timing.running=false;return window.timing;});
  assert.ok(frames.length>=40 && pressed.length===6);
  const delta=frames.slice(1).map((f,i)=>+(f-frames[i]).toFixed(2)).sort((a,b)=>a-b);
  const p95=delta[Math.ceil(delta.length*.95)-1];
  const pressMax=+Math.max(...pressed).toFixed(2);
  stats.timing={pressMax,p95,median:delta[Math.floor(delta.length/2)],samples:delta.length,pressed,quality:await p.getAttribute('html','data-quality')??'默认',unit:'毫秒，rAF 间隔不是 GPU 帧率'};
  await p.waitForTimeout(600);
  const cdp = await p.context().newCDPSession(p);
  let callbacks=0;
  cdp.on('Tracing.dataCollected',({value})=>{callbacks+=value.filter(x=>x.name==='FireAnimationFrame').length;});
  await cdp.send('Tracing.start',{categories:'devtools.timeline',transferMode:'ReportEvents'});
  await p.waitForTimeout(220);
  const end = new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve));
  await cdp.send('Tracing.end');await end;await cdp.detach();
  stats.idleCallbacks=callbacks;
  assert.equal(callbacks,0);
  assert.equal(await p.evaluate(()=>document.getAnimations().length),0);
  stats.timing.withinTarget=pressMax<=50 && p95<=20;
}

/** 独立采集真实合成帧；不改时间轴、不重放 DOM。 */
export async function sequence(p,load,out,stats) {
  await load('reading');
  const cdp=await p.context().newCDPSession(p);
  const shot=async name=>p.screenshot({path:join(out,`${name}.png`)});
  const frames=[];
  cdp.on('Page.screencastFrame',e=>{
    cdp.send('Page.screencastFrameAck',{sessionId:e.sessionId});
    frames.push(e.data);
  });
  async function record(name,act) {
    await shot(`${name}-start`);
    await cdp.send('Page.startScreencast',{format:'png',everyNthFrame:1});
    await p.waitForTimeout(60);
    frames.length=0;
    await act();
    await p.waitForTimeout(570);
    await cdp.send('Page.stopScreencast');
    assert.ok(frames.length>=3,`${name}: ${frames.length}`);
    writeFileSync(join(out,`${name}-middle.png`), Buffer.from(frames[Math.floor(frames.length/3)],'base64'));
    await shot(`${name}-end`);
    stats.sequences[name]=frames.length;
  }
  stats.sequences={};
  await record('open',()=>p.click('[data-origin=cache-42]'));
  await record('close',()=>p.keyboard.press('Escape'));
  await record('reverse',async()=>{
    await p.click('[data-origin=cache-42]');
    await p.waitForTimeout(95);
    const partial = await p.locator('#drawer').boundingBox();
    assert.ok(partial.x>800 && partial.x<1280,JSON.stringify(partial));
    await p.keyboard.press('Escape');
    const start = await p.locator('#drawer').boundingBox();
    assert.ok(start && Math.abs(start.x-partial.x)<140,JSON.stringify({start,partial}));
  });
  await cdp.detach();
  await p.click('[data-origin=cache-42]');
  await p.emulateMedia({reducedMotion:'reduce',contrast:'more'});
  await p.waitForFunction(()=>document.documentElement.dataset.reduce==='true' && document.documentElement.dataset.opaque==='true');
  assert.equal(await p.locator('#drawer').evaluate(el=>getComputedStyle(el).translate),'none');
  assert.equal(await p.locator('#sidebar').evaluate(el=>getComputedStyle(el).backdropFilter),'none');
  await p.keyboard.press('Escape');await p.click('[data-origin=cache-42]');
  assert.equal(await p.locator('#drawer').evaluate(el=>getComputedStyle(el).translate),'none');
  await shot('reduced-solid');
  await p.emulateMedia({forcedColors:'active',contrast:'no-preference',reducedMotion:'no-preference'});
  await p.waitForFunction(()=>matchMedia('(forced-colors: active)').matches);
  await shot('forced-colors');
  await p.emulateMedia({forcedColors:'none'});
}
