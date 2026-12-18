/** 用客户区、语义段落和实际卷轴验收分栏，不依赖内部状态。 */
import assert from 'node:assert/strict';
const origin = '[data-origin=cache-42]';
const sleep = (p,n=50)=>p.waitForTimeout(n);
const paths = '#drawer [data-act=page-file]';
async function point(p,selector) {
  const b = await p.locator(selector).boundingBox();
  return [b.x+b.width/2,b.y+b.height/2];
}
async function wheel(p,selector,x,y) {
  await p.mouse.move(...await point(p,selector));
  await p.mouse.wheel(x,y);
  await sleep(p,90);
}
async function anchor(p) {
  return p.evaluate(()=>{
    const top = document.querySelector('#reader').getBoundingClientRect().top;
    const node = [...document.querySelectorAll('[data-anchor]')].find(n=>n.getBoundingClientRect().bottom>top);
    return [node.dataset.anchor,node.getBoundingClientRect().top-top];
  });
}

/** 资料与历史之间只共享显式选择，验证两轴恢复和阅读锚点。 */
export async function reading(p,load,stats) {
  const click = s=>p.click(s);
  const key = k=>p.keyboard.press(k);
  const scroll = ()=>p.locator('#codeScroll').evaluate(el=>[el.scrollLeft,el.scrollTop]);
  const errors = stats.anchors = {};
  async function check(label,[id,top]) {
    const current = await p.locator(`[data-anchor="${id}"]`).evaluate(el=>el.getBoundingClientRect().top-document.querySelector('#reader').getBoundingClientRect().top);
    errors[label] = Math.abs(current-top);
    assert.ok(errors[label]<=2,`${label} ${id}: ${top} → ${current}`);
  }
  await load('reading');
  assert.ok(await p.locator('#reader').evaluate(el=>el.scrollHeight>=el.clientHeight*3));
  const start = await anchor(p);
  await wheel(p,'#reader',0,-100);
  await p.waitForSelector('[data-turn=cache-earlier]');
  await check('prepend',start);
  await click('[data-fold=cache-history-read]');
  await check('fold',start);
  await p.fill('#prompt','保留这几字和光标');
  await key('Home'); await key('Shift+ArrowRight'); await key('Shift+ArrowRight');
  const beforeOpen = await anchor(p);
  await click(origin);
  await check('open',beforeOpen);
  assert.equal(await p.locator('#thread [aria-current=true]').count(),1);
  await p.waitForSelector('#list .paired');
  assert.ok(await p.isVisible('#drawer .paired'));
  const row = p.locator('#codeScroll [data-line="42"]');
  assert.match(await row.textContent(),/const value = await read\(key\);/);
  assert.ok(await row.evaluate(el=>{
    const r=el.getBoundingClientRect(), b=el.closest('#codeScroll').getBoundingClientRect();
    return r.top>=b.top && r.bottom<=b.bottom;
  }));
  await sleep(p,450);
  const original = await scroll();
  await wheel(p,'#codeScroll',92,-194);
  const saved = await scroll();
  assert.ok(saved[0]>0 && saved[1]!==original[1],JSON.stringify({saved,original}));
  await click('#pageTree');await click(`${paths}[data-file="src/cache.test.ts"]`);
  assert.equal(await p.locator('#thread [aria-current=true]').count(),0);
  await click('[data-tab="src/cache.ts"]');
  assert.deepEqual(await scroll(),saved);
  assert.equal(await p.getAttribute(origin,'aria-current'),'true');
  await click('[data-act=page-mode][data-mode=diff]');
  await wheel(p,'#codeScroll',78,164);
  const diff = await scroll();
  assert.ok(diff[0]>0 && diff[1]>0);
  await click('[data-act=page-mode][data-mode=source]'); assert.deepEqual(await scroll(),saved);
  await click('[data-act=page-mode][data-mode=diff]'); assert.deepEqual(await scroll(),diff);
  await click(origin); assert.deepEqual(await scroll(),original);
  await click('[data-origin=cache-42-revisit]');
  assert.equal(await p.locator('[data-tab="src/cache.ts"]').count(),1);
  assert.equal(await p.getAttribute('[data-origin=cache-42-revisit]','aria-current'),'true');
  assert.equal(await p.getAttribute(origin,'aria-current'),null);
  const away = await anchor(p);
  await click('#pageExpand'); await check('expand',away);
  assert.equal(await p.getAttribute('#app','data-right'),'expanded');
  await key('Escape'); await check('restore',away);
  await p.setViewportSize({width:1190,height:730});await sleep(p); await check('narrow',away);
  await p.setViewportSize({width:1280,height:820});await sleep(p);await check('wide',away);
  await click('#list [data-chat=error]'); await p.fill('#prompt','另一份草稿');
  await click('#list [data-chat=cache]'); await check('return',away);
  assert.deepEqual(await p.locator('#prompt').evaluate(el=>[el.value,el.selectionStart,el.selectionEnd]),['保留这几字和光标',0,2]);
  assert.equal(await p.getAttribute('[data-fold=cache-history-read]','aria-expanded'),'true');
  assert.ok(await p.isVisible('[data-tab="src/cache.ts"][aria-selected=true]'));
  await click('[data-close="src/cache.test.ts"]');
  await key('Escape'); await check('close',away);
  assert.equal(await p.locator('#thread [aria-current=true]').count(),0);
  await click(origin); await key('Escape');
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.origin),'cache-42');
  await click('#jump');
  const gap = () => p.locator('#reader').evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop);
  await click('#rightToggle');
  stats.bottomGap = await gap(); assert.ok(stats.bottomGap<=5);
  await click('#pageDismiss');
  await load('reading');
  await wheel(p,'#reader',0,285);
  const mid = await anchor(p);
  await key('Control+b'); await check('hideSidebar',mid);
  await key('Meta+b'); await check('restoreSidebar',mid);
  await click('#jump');
  await click('[data-fold=cache-history-failed]');
  assert.match(await p.innerText('#thread'),/未找到 src\/cache.test.ts/);
  await click('[data-origin=cache-verify-diff]');
  assert.match(await p.innerText('#codeScroll'),/inflight.delete/);
  await click('[data-origin=cache-test-revisit]');
  await click('[data-tab="src/cache.ts"]');
  await wheel(p,'#reader',0,-1400);
  await p.waitForSelector('#list .paired',{state:'detached'});
  assert.ok(await p.isVisible('#drawer .paired'));
  await key('ArrowRight');
  assert.equal(await p.getAttribute('[data-tab="src/cache.test.ts"]','aria-selected'),'true');
  await key('Delete'); await key('Delete');
  assert.ok(await p.isVisible('.page-empty'));
}

/** 断点、手动隐藏、浮盖遮挡、失焦还原和分隔线。 */
export async function boundaries(p,load,stats) {
  const resize = async w=>{
    await p.setViewportSize({width:w,height:720});
    await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  };
  const key = k=>p.keyboard.press(k);
  const width = async s=>Number(await p.getAttribute(s,'aria-valuenow'));
  async function geometry() {
    return p.evaluate(()=>{
      const {left,right}=document.querySelector('#app').dataset;
      const m=document.querySelector('#main');
      return [left,right,m.offsetLeft,m.offsetWidth,innerWidth-m.offsetWidth-m.offsetLeft];
    });
  }
  await load('review');
  const sizes = stats.layout = {};
  for (const [w,l,r,a,m,b] of [[1280,'full','split',268,532,480],[1119,'rail','split',56,583,480],[1120,'full','split',268,512,340],
    [1080,'rail','split',56,544,480],[908,'rail','split',56,512,340],[907,'rail','overlay',56,851,0],[851,'rail','overlay',56,795,0],[850,'hidden','overlay',0,850,0]]) {
    await resize(w);sizes[w]=await geometry();assert.deepEqual(sizes[w],[l,r,a,m,b],String(w));
  }
  await key('Tab');assert.ok(await p.evaluate(()=>!!document.activeElement.closest('#drawer') && document.querySelector('#main').inert));
  await key('Escape');assert.equal((await geometry())[0],'hidden');
  await p.click('#leftToggle');await key('Tab');assert.ok(await p.evaluate(()=>!!document.activeElement.closest('#sidebar')));
  await key('Escape'); assert.equal(await p.evaluate(()=>document.activeElement.id),'leftToggle');
  await resize(851);assert.equal((await geometry())[0],'full');
  await key('Control+b');await p.click('#rightToggle');assert.equal((await geometry())[1],'overlay');
  await resize(852);assert.deepEqual(await geometry(),['hidden','split',0,512,340]);
  await resize(1280);assert.deepEqual(await geometry(),['hidden','split',0,800,480]);
  await key('Control+b');await resize(1080);
  await p.click('#rail [data-act=left]');assert.equal((await geometry())[0],'overlay');
  await key('Escape'); assert.equal((await geometry())[0],'rail');
  await resize(1440);
  for (const side of ['left','right']) {
    const s = `#${side}Grip`;
    const d = side==='left'?268:480, sign=side==='left'?1:-1;
    await p.locator(s).focus(); await key('ArrowRight');assert.equal(await width(s),d+sign*8);
    await key('Shift+ArrowLeft');assert.equal(await width(s),d-sign*24);
    await key('Home');assert.equal(await width(s),side==='left'?216:340);
    await key('End');assert.equal(await width(s),side==='left'?440:660);
    await key('Enter');assert.equal(await width(s),d);
    const drag = async delta=>{
      const [x,y] = await point(p,s); await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+delta,y,{steps:3});await sleep(p);
    };
    await drag(27);assert.equal(await width(s),d+sign*27);await key('Escape');await p.mouse.up();assert.equal(await width(s),d);
    await drag(32);await p.mouse.up();assert.equal(await width(s),d+sign*32);
    await resize(925);await resize(1440);assert.equal(await width(s),d+sign*32);
    await p.dblclick(s);assert.equal(await width(s),d);
    await drag(-22); await key('Tab'); await p.mouse.up();
    assert.equal(await width(s),d,`${side} 失焦未取消拖动`);
  }
  await load('approval');
  await p.click('#approve');
  await p.click('#modeButton');await p.click('#menu [data-value=\"分析\"]');
  await p.fill('#prompt','遮挡时不记为已读');await key('Enter');
  await resize(680);await p.click('#rightToggle');
  await p.waitForSelector('#list [data-chat=edit] [aria-label=\"未读\"]',{state:'attached'});
  await p.waitForSelector('[data-anchor$=\"-summary\"]');
  assert.ok(await p.evaluate(()=>document.querySelector('#main').inert));
  await key('Escape'); assert.equal(await p.getAttribute('#app','data-right'),'closed');
  assert.equal(await p.locator('#list [data-chat=edit] [aria-label=\"未读\"]').count(),0);
  await p.setViewportSize({width:320,height:420});
  await load('approval','dark');
  await p.fill('#prompt','再读一次');await key('Enter');
  await p.click('#attachButton');await p.click('#menu [data-value=\"请求记录.log\"]');
  await p.fill('#prompt','在审批时继续输入长草稿，保留操作区。'.repeat(16));
  for(const s of ['#prompt','#approve','#deny','#stop','#send','[data-act=withdraw]']) {
    const visible=await p.locator(s).evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.top>=0 && r.bottom<=innerHeight && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    });
    assert.ok(visible,`320×420 长稿 ${s}`);
  }
  await p.click('#stop');
}
