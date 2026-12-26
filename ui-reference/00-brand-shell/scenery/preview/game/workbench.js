(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const root = document.documentElement;
  const all = (selector, fn) => document.querySelectorAll(selector).forEach(fn);
  const landscape = makeLandscape(themes);
  const small = matchMedia('(max-width:759px)');
  const setAll = (cls, text) => all('.'+cls, node => node.textContent=text);
  root.style.setProperty('--home','url("'+textures.home+'")');
  const pop = $('pop');
  const side = $('sidebar');
  let active = 0, lastLight = 0, lastDark = 3, anchor = null, timer, zenTimer;
  const spells = ['暮色蝠群','辐射风暴','七星连斩','信仰之跃','港湾末班车','卫星过境','山城灯火','雨后彩虹','旷野长风','浮光气泡','台地落日'];
  const details = [
    '掠过湖面，指尖会带起细波。轻点葡萄园，让风卷起花瓣。暮色降临时，留意港口的第一盏灯。',
    '移近车棚，油泵会短暂通电。轻点公路，绿磷扫描会勾出废车的轮廓。风暴里的第二道电弧落在路边。',
    '移过石板，雨水会沿指尖荡开。轻点长街试刀。红绳绷紧时，顺着灯火向残旗看去。',
    '轻点屋顶，鹰眼的蓝色波纹会掠过石墙。右上方的三色旗下有一根木梁，顺着它望向街边的干草车。'
  ];
  Object.assign(OmpShell.icons, {
    panel: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16M6 8v4"/>',
    monitor: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/>',
    mountains: '<path d="m2 19 7-13 5 9 3-5 5 9z"/><circle cx="15.5" cy="5" r="1.8"/>',
    pause: '<path d="M8 5v14m8-14v14" stroke-width="2.8"/>',
    play: '<path d="m7 4 13 8-13 8Z"/>',
    shrink: '<path d="M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6"/>',
    settings: '<path d="m10 3 .8-1h2.4l1 2.4 2.3.9 2.4-1 1.8 2-1 2.2.9 2.1L23 12l-.5 2-2.4.8-.9 2.3 1 2-2 1.8-2.3-1-2.2.9L12.5 23l-2.5-.5-.6-2.3-2.3-1-2.2 1-1.8-2 1-2.1-.9-2.3-2.2-.9.1-2.4 2.4-.9 1-2.2-1-2.3 2-1.7 2.2 1 2-.7Z" transform="translate(1.1 1.1)scale(.9)"/><circle cx="12" cy="12" r="3.25"/>',
    stars: '<path d="M10 4c1.4 6.3 2.5 7.5 8.5 8.7C12.4 14 11.6 15 10 21.5 8.7 15.3 7.6 14.1 1.7 12.7 7.8 11.3 8.8 10.1 10 4ZM18.5 2v6m-3-3h6"/>',
    toussaint: '<path d="M10 8C11 4 15 1 18 1M12 6Q6 1 3 3q1 6 8 4M13 5q7-3 9 4-6 2-9-4"/><circle cx="7.4" cy="11" r="2.4"/><circle cx="12.2" cy="11" r="2.4"/><circle cx="17" cy="11" r="2.4"/><circle cx="9.8" cy="15.5" r="2.4"/><circle cx="14.6" cy="15.5" r="2.4"/><circle cx="12.2" cy="20" r="2.25"/>',
    commonwealth: '<circle cx="12" cy="12" r="1.5" fill="currentColor"/><ellipse cx="12" cy="12" rx="10.7" ry="4"/><ellipse cx="12" cy="12" rx="10.7" ry="4" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="10.7" ry="4" transform="rotate(120 12 12)"/>',
    wulin: '<path d="m4 2 12 13-1 1L5 7 4 2Zm16 0L8 15l1 1L19 7l1-5ZM4 13l7 7m2 0 7-7M3 21l4-4m10 0 4 4M12 2v5"/>',
    unity: '<path d="M3 21V4h6v6h6V4h6v17Zm0-11h18M6 6v1m12-1v1M6 21v-5m12 0v5m-8 0v-2l2-1.8 2 1.8v2M12 10V3m-1 2h2"/><circle cx="12" cy="13.6" r="1.9"/>'
  });
  const icon = name=>OmpShell.svg(name);
  const btn = (html, title) => {
    const b=document.createElement('button');
    b.innerHTML=html; b.title=title;
    return b;
  };
  function glyph(button, name, title) {
    button.dataset.icon=name;
    button.innerHTML=icon(name);
    if (title) button.title=title;
    if (button.tagName==='BUTTON') button.setAttribute('aria-label',button.title);
  }
  all('[data-icon]',b=>glyph(b,b.dataset.icon));
  function toast(text) {
    clearTimeout(timer);
    $('toast').textContent=text;
    const y=$('tray').getBoundingClientRect().top;
    $('toast').style.bottom=(y>55 ? innerHeight-y+12 : 54)+'px';
    $('toast').classList.add('on');
    timer=setTimeout(()=>$('toast').classList.remove('on'),1950);
  }
  function closeMenu(focus=false) {
    if (anchor) {
      anchor.setAttribute('aria-expanded','false');
      if (focus) anchor.focus({preventScroll:true});
    }
    pop.hidden=true;
    anchor=null;
  }
  function menu(trigger,label,items,gallery=false) {
    if (trigger===anchor) return closeMenu(true);
    closeMenu();
    anchor=trigger;
    pop.classList.toggle('gallery',gallery);
    anchor.setAttribute('aria-expanded','true');
    const heading=document.createElement('small');
    heading.textContent=label;
    pop.setAttribute('aria-label',label);
    pop.replaceChildren(heading);
    for (const [html,picked,choose] of items) {
      const b=btn(html,'');
      if (picked) b.className='picked';
      b.onclick=()=>{closeMenu(true);choose();};
      pop.append(b);
    }
    pop.hidden=false;
    const a=anchor.getBoundingClientRect();
    const x=Math.min(innerWidth-pop.offsetWidth-10,Math.max(10,a.right-pop.offsetWidth));
    const y=a.bottom+pop.offsetHeight+10>innerHeight ? a.top-pop.offsetHeight-6 : a.bottom+6;
    pop.style.left=x+'px'; pop.style.top=Math.max(8,y)+'px';
    const picked = pop.querySelector('.picked')||pop.querySelector('button');
    picked.focus({preventScroll:true});
    picked.scrollIntoView({block:'nearest'});
  }
  document.addEventListener('pointerdown',event=>{
    if (!anchor || pop.contains(event.target) || anchor.contains(event.target)) return;
    closeMenu();
  });
  document.addEventListener('focusin',e=>{
    if (anchor && !pop.contains(e.target) && !anchor.contains(e.target)) closeMenu();
  });
  const strip=document.querySelector('.strip');
  const preview=id=>previews[id];
  gameThemes.forEach(({id,label,game},i)=>{
    const b=btn(`<img src="${preview(id)}" alt="${label}" draggable="false">`,`${game} · ${label} (${i+1})`);
    b.onclick=()=>choose(i);
    strip.append(b);
  });
  function wallpaper(on) {
    root.classList.toggle('plain',!on);
    $('wall').checked=on;
    [...strip.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(on && i===active)));
    landscape.drawOnce();
  }
  function choose(index) {
    const next=(index+themes.length)%themes.length;
    if (next===active && landscape.available) return wallpaper(true);
    active=next;
    const t=themes[active];
    if (t.mode==='light') lastLight=active;
    else lastDark=active;
    for (const key of ['stock','chrome','ink','accent','secondaryAccent','sendFg','primaryButton']) {
      root.style.setProperty('--'+(key==='secondaryAccent'?'alt':key),t[key]);
    }
    $('postcard').style.setProperty('--art',`url("${preview(t.id)}")`);
    root.style.setProperty('--edge',t.welcomePrism[0]);
    root.dataset.mode=t.mode;
    root.dataset.scene=t.id;
    document.title=t.label+' · 十一景 · omp-bot';
    if (location.hash!=='#'+t.id) history.replaceState(null,'','#'+t.id);
    $('sigil').innerHTML=icon(t.game ? t.id : 'mountains');
    setAll('place',t.label);
    setAll('game-name',t.game||'经典风景');
    $('spell').textContent=spells[active];
    all('[data-action=egg]',b=>b.title=spells[active]+' (E)');
    const dark=t.mode==='dark';
    glyph(document.querySelector('[data-action=mode]'),dark?'sun':'moon',dark?'切换到浅色风景':'切换到深色风景');
    $('tone').textContent=dark?'深色':'浅色';
    $('detail').textContent=gameScenes[t.id].detail||details[active];
    $('hint').textContent=gameScenes[t.id].hint;
    $('colors').replaceChildren();
    for (const [label,hex] of Object.entries({底色:t.stock,侧栏:t.chrome,正文:t.ink,强调:t.accent,辅助:t.secondaryAccent,发送:t.primaryButton})) {
      const b=btn('',label+' '+hex+' · 复制色值');
      b.style.background=hex;
      b.onclick=async()=>{
        try {await navigator.clipboard.writeText(hex);toast('已复制 '+hex);}
        catch {toast(label+' '+hex);}
      };
      $('colors').append(b);
    }
    wallpaper(true);
    landscape.load(t);
  }
  function route() {
    const index=themes.findIndex(t=>t.id===location.hash.slice(1));
    choose(index<0 ? 3 : index);
  }
  function picker(b) {
    const items=themes.map(({id,label,mode},i)=>[
      `<img src="${preview(id)}" alt="" draggable="false"><span>${label}</span><i title="${mode==='dark'?'深色':'浅色'}">${icon(mode==='dark'?'moon':'sun')}</i>`,
      active===i && $('wall').checked,()=>{
        choose(i);
        if (small.matches) showSide(false);
      }
    ]);
    if (!root.classList.contains('zen')) items.push(['<span class="bare">'+icon('eye')+'</span>无背景',!$('wall').checked,()=>wallpaper(false)]);
    menu(b,'全部风景',items,true);
    themes.forEach((t,i)=>pop.children[i+1].title=(t.game ? t.game+' · ' : '')+t.label);
  }
  function play(value) {
    $('motion').checked=value;
    all('[data-action=play]',b=>glyph(b,value?'pause':'play',value?'暂停动效 (空格)':'播放动效 (空格)'));
    root.classList.toggle('paused',!value);
    landscape.pause(!value);
  }
  function showSide(value) {
    if (value && innerWidth < 1000 && !small.matches) drawer(false);
    side.hidden=!value;
    $('veil').hidden=!(value && small.matches);
    if (value && small.matches) drawer(false);
    landscape.drawOnce();
  }
  function drawer(value) {
    if (value && small.matches) showSide(false);
    $('drawer').hidden=!value;
    root.classList.toggle('with-drawer',value);
    all('[data-action=drawer]',b=>b.setAttribute('aria-expanded',String(value)));
    landscape.drawOnce();
  }
  function keepAwake() {
    if (!root.classList.contains('zen')) return;
    clearTimeout(zenTimer);
    root.classList.remove('idle');
    zenTimer=setTimeout(()=>root.classList.add('idle'),1850);
  }
  function zen(value) {
    if (root.classList.contains('cinema')) landscape.stopEgg();
    document.activeElement.blur();
    if (value && small.matches) showSide(false);
    drawer(false);
    if (value) wallpaper(true);
    root.classList.toggle('zen',value);
    keepAwake(); landscape.drawOnce();
  }
  function reveal() {
    if (!landscape.available) return toast('需要 WebGL 2 才能播放彩蛋');
    if (themes[active].id!=='unity') {
      drawer(false);
      if (small.matches) showSide(false);
    }
    wallpaper(true);
    play(true);
    landscape.reveal();
  }
  $('wall').onchange=e=>wallpaper(e.target.checked);
  $('motion').onchange=e=>play(e.target.checked);
  $('solid').onchange=e=>{root.classList.toggle('solid',e.target.checked);landscape.drawOnce();};
  $('veil').onclick=()=>showSide(false);
  const sessions=makeSessions({landscape,icon,btn,showSide,menu,toast});
  let pets=0, lastPet=0;
  const actions = {
    ...sessions,
    side:()=>showSide(!side.offsetWidth), drawer:()=>drawer($('drawer').hidden), dismiss:()=>drawer(false),
    view:()=>zen(!root.classList.contains('zen')), play:()=>play(!$('motion').checked),
    prev:()=>choose(active-1), next:()=>choose(active+1), picker, egg:reveal,
    mode:()=>choose(themes[active].mode==='light'?lastDark:lastLight),
    pet:()=>{
      const now=performance.now();
      pets=now-lastPet<880 ? pets+1 : 1;lastPet=now;
      if (!$('motion').checked) play(true);
      landscape.pet();
      if (pets===3) {pets=0;reveal();}
    }
  };
  all('[data-action]',b=>b.onclick=()=>{
    actions[b.dataset.action](b);
    if (small.matches && b.closest('.view-choice')) drawer(false);
  });
  document.addEventListener('keydown',event=>{
    if (event.isComposing || event.altKey) return;
    keepAwake();
    const k=event.key.toLowerCase();
    if (event.metaKey || event.ctrlKey) {
      if (k==='b' && !root.classList.contains('zen')) {event.preventDefault();actions.side();}
      return;
    }
    if (k==='escape') {
      if (anchor) closeMenu(true);
      else if (root.classList.contains('cinema')) landscape.stopEgg();
      else if (root.classList.contains('zen')) zen(false);
      else if (!$('drawer').hidden) drawer(false);
      else if (!$('search').hidden) sessions.find();
      else if (small.matches && !side.hidden) showSide(false);
      else document.activeElement.blur();
      return;
    }
    if (anchor) {
      if (['arrowup','arrowdown','arrowleft','arrowright'].includes(k)) {
        const items=[...pop.querySelectorAll('button')];
        const index=items.indexOf(document.activeElement);
        const columns=pop.classList.contains('gallery') ? getComputedStyle(pop).gridTemplateColumns.split(' ').length : 1;
        const step={arrowup:-columns,arrowdown:columns,arrowleft:-1,arrowright:1}[k];
        items[(index+step+items.length)%items.length].focus();
        event.preventDefault();
      }
      return;
    }
    if (event.target.matches('textarea,input:not([type=checkbox]),[contenteditable]')) return;
    if ((k===' ' && event.target.matches('button,a,input')) || event.repeat) return;
    const shortcut = {arrowleft:actions.prev,arrowright:actions.next,f:actions.view,e:reveal,' ':actions.play,
      g:()=>picker(document.querySelector(root.classList.contains('zen')?'#zen .place':'header [data-action=picker]')),
      '1':()=>choose(0),'2':()=>choose(1),'3':()=>choose(2),'4':()=>choose(3)}[k];
    if (shortcut) {event.preventDefault();shortcut();}
  });
  addEventListener('pointermove',keepAwake,{passive:true});
  addEventListener('hashchange',route);
  addEventListener('resize',()=>closeMenu());
  small.addEventListener('change',()=>showSide(!small.matches));
  showSide(!small.matches);
  play(true);
  route();
  if (new URLSearchParams(location.search).get('view')==='chat') {
    sessions.example();
    if (!small.matches) drawer(true);
  }
})();
