/** 由桌面工作区解析现有 Playwright，隔离打开 file:// 成品，不启动开发服务。 */
import { createRequire } from 'node:module';
import { existsSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { pathToFileURL,fileURLToPath } from 'node:url';
import { platform, release, arch } from 'node:os';
import assert from 'node:assert/strict';
import { journey } from './verify-journey.mjs';
import { reading, boundaries } from './verify-layout.mjs';
import { matrix, sequence, timing } from './verify-visual.mjs';

const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const desktop=createRequire(join(repo,'apps/desktop/package.json'));
const {chromium}=desktop('playwright-core');
const out=join(repo,'out/glass-workbench');
const url=pathToFileURL(join(out,'omp-bot.html')).href;
const roots=[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA].filter(Boolean);
const executablePath=[process.env.CHROMIUM_PATH,...roots.map(d=>join(d,'Microsoft/Edge/Application/msedge.exe')),
  ...roots.map(d=>join(d,'Google/Chrome/Application/chrome.exe')),chromium.executablePath(),'/usr/bin/chromium','/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(f=>f && existsSync(f));
const browser=await chromium.launch({headless:true,executablePath});
const stats={host:`${platform()} ${release()} ${arch()}`,browser:browser.version(),at:new Date().toISOString(),errors:[],external:[]};
const selected=process.argv.slice(2);
const full=!selected.length;
async function tab(dpr) {
  const p=await browser.newPage({viewport:{width:1280,height:820},deviceScaleFactor:dpr,locale:'zh-CN',offline:true});
  p.setDefaultTimeout(4500);
  p.on('pageerror',e=>{stats.errors.push(e.stack);console.error(e.stack);});
  p.on('console',m=>{if(m.type()==='error'){stats.errors.push(m.text());console.error(m.text());}});
  p.on('request',r=>{if(!r.url().startsWith('file:'))stats.external.push(r.url());});
  return p;
}
const p=await tab(1);
const load=async(variant,theme='light',extra='')=>{
  await p.goto(`${url}?variant=${variant}&theme=${theme}${extra}`);
  await p.waitForSelector('#prompt',{state:'attached'});
  await p.evaluate(()=>document.fonts.ready);
};
async function density() {
  stats.dpr=[];
  for(const dpr of [1.25,2]) {
    const page=await tab(dpr);
    await page.goto(`${url}?variant=reading&theme=dark`);
    await page.click('[data-origin=cache-42]');
    await page.waitForTimeout(520);
    assert.equal(await page.evaluate(()=>devicePixelRatio),dpr);
    assert.equal(await page.locator('#main').evaluate(el=>el.offsetWidth),532);
    assert.ok(await page.isVisible('.page-code-location[data-line="42"]'));
    await page.screenshot({path:join(out,`review-dpr-${dpr}.png`)});
    await page.close();stats.dpr.push(dpr);
  }
}
try {
  stats.userAgent=await p.evaluate(()=>navigator.userAgent);
  for (const [name,run] of Object.entries({journey,reading,boundaries,density,timing,matrix,sequence})) {
    if (!full && !selected.includes(name)) continue;
    await p.setViewportSize({width:1280,height:820});
    await run(p,load,...(run===matrix||run===sequence||run===journey?[out,stats]:[stats]));
    assert.deepEqual(stats.external,[]);assert.deepEqual(stats.errors,[]);
    console.log(name,'通过',name==='timing'?stats.timing:name==='reading'?stats.anchors:'');
  }
  if(full) {
    writeFileSync(join(out,'results.json'),JSON.stringify(stats,null,2));
    rmSync(join(out,'failure.png'),{force:true});
    console.log('实景',stats.screens.length,'张；外部请求、页面错误、空闲帧回调均为 0');
  }
} catch(e) {
  console.error(p.url());
  await p.screenshot({path:join(out,'failure.png')});
  throw e;
} finally { await browser.close(); }
