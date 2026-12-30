"use strict";
const $=(q,p=document)=>p.querySelector(q), $$=(q,p=document)=>[...p.querySelectorAll(q)];
const esc=x=>String(x??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const paths={
  close:'M6 6l12 12M18 6 6 18',back:'m15 5-7 7 7 7',right:'m9 5 7 7-7 7',down:'m6 9 6 6 6-6',up:'m6 15 6-6 6 6',tick:'m4 12 5 5L20 6',line:'M4 12h16',
  plus:'M12 4v16M4 12h16',add:'M12 8v8M8 12h8 M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20',
  send:'M12 21V3m-8 8 8-8 8 8',search:'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14M15 15l6 6',
  chat:'M5 4h14q2 0 2 2v10q0 2-2 2H9l-4 3v-3q-2 0-2-2V6q0-2 2-2Z',
  folder:'M3 8V5q0-1 1-1h5l2 2h9q1 0 1 2v10q0 2-2 2H5q-2 0-2-2V8Z M3 9h18',
  branch:'M5 3v11a4 4 0 1 0 4 4H5m14-8a8 8 0 0 1-8 8H9 M19 5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5',
  pane:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM10 4v16M6 8h1m-1 3h1m-1 3h1',
  window:'M3 15V6q0-2 2-2h14q2 0 2 2v11q0 2-2 2h-8M6 8h.1m3 0h.1m3 0h.1M5 14v8m-4-4h8',
  computer:'M5 4h14q2 0 2 2v10q0 1-2 1H5q-2 0-2-1V6q0-2 2-2ZM12 17v3m-4 0h8',
  cube:'m12 2 9 5v10l-9 5-9-5V7l9-5Zm-9 5 9 5 9-5m-9 5v10m-4-17 8 4.5',
  sliders:'M3 6h7m5 0h6M3 12h2m5 0h11M3 18h11m5 0h2M10 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M5 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  settings:'M10 2h4l.6 2.3 2 .9 2.2-1.3 2.8 3-1.4 2.1.8 2 2 .4v3l-2 .6-.9 1.9 1.1 2-2.8 2.5-2-1.2-2 .8-.5 2h-4l-.6-2-2-.8-2 1.1-2.9-2.8 1.3-2.2-.8-2-2-.5v-3l2-.5 1-2-1.4-2L5 3.9l2.2 1.3 2-.9.8-2.3ZM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8',
  mountain:'M2 20 9 7l5 9 3-5 5 9ZM15 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  moon:'M20 15A9 9 0 0 1 9 3 9 9 0 1 0 20 15Z',
  sun:'M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  lock:'M6 10h12q2 0 2 2v8q0 1-2 1H6q-2 0-2-1v-8q0-2 2-2ZM8 10V7a4 4 0 0 1 8 0v3m-4 5v2',
  shield:'M12 2c-3 2-6 3-9 3v6q0 7 9 11 9-4 9-11V5q-5 0-9-3Zm-4 10 3 3 5-6',
  key:'M13 4a6 6 0 1 1 1 9L6 21H3v-4l2-2h3v-3l2-2a6 6 0 0 1 3-6ZM17 7h.1',
  clock:'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M12 6v6l4 2',
  reset:'M3 5v6h6M4 11a8 8 0 1 1 2 7',
  swap:'M3 8h17l-5-5M21 16H4l5 5',
  user:'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0ZM4 21v-1q0-6 8-6t8 6v1',
  users:'M5 8a3.5 3.5 0 1 0 7 0 3.5 3.5 0 0 0-7 0ZM2 20v-1q0-5 6.5-5T15 19v1M16 5a3 3 0 0 1 0 6m1 3q5 0 5 5v1',
  info:'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M12 11v6M12 7h.01',
  warning:'M12 3 1.5 21h21ZM12 9v5m0 3h.1',
  layers:'M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  keyboard:'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM6 9h.1m4 0h.1m4 0h.1m4 0h.1M6 12h.1m4 0h.1m4 0h.1m4 0h.1M8 15h8',
  memory:'M12 6C8 1 4 3 5 8c-4 1-4 7 0 8-1 6 5 7 7 2 2 5 8 4 7-2 4-1 4-7 0-8 1-5-3-7-7-2Zm0 0v12m-7-2 3-2m11-6-3 2',
  shell:'M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM6 9l3 3-3 3m6 0h5',
  hammer:'M14 4a5 5 0 0 0-5 7L3 17a2.5 2.5 0 1 0 4 4l6-7a5 5 0 0 0 7-6l-3 3-4-4L16 4Z',
  tasks:'M9 6h12M9 12h12M9 18h12M3 6l1 1 2-3m-3 8 1 1 2-3m-3 8 1 1 2-3',
  server:'M5 4h14q2 0 2 2v4H3V6q0-2 2-2ZM3 14h18v4q0 2-2 2H5q-2 0-2-2v-4ZM6 7h.01m0 10h.01',
  meter:'M3 17a10 10 0 1 1 18 0q-1 2-3 2H6q-2 0-3-2ZM12 14l4-6M5 13h1m12 0h1M7 8h.01M12 6h.01',
  chip:'M5 5h14v14H5zM9 9h6v6H9zM8 2v3m4-3v3m4-3v3M8 19v3m4-3v3m4-3v3M2 8h3m-3 4h3m-3 4h3M19 8h3m-3 4h3m-3 4h3',
  star:'M9 3c0 6-1 8-7 9 6 1 7 3 7 9 1-6 2-8 8-9-6-1-7-3-8-9ZM19 1v7m-3.5-3.5h7',
  paint:'M12 3a9 9 0 1 0 0 18c2 0 3-1 2-3-1-3 1-4 4-4h2c5 0 1-11-8-11Zm-5 7h.01M12 7h.01M17 9h.01M6 14h.01',
  chart:'M4 4v16h17M9 16v-5m5 5V6m5 10v-3',pin:'m14 3 7 7-5 1-3 5-2 1-4-4 1-2 5-3 1-5ZM9 15l-6 6',
  trash:'M4 6h16M9 3h6M6 6l1 15h10l1-15m-6 4v7m3-7v7',
  stop:'M5 5h14v14H5z',book:'M3 5q5-2 9 1 4-3 9-1v14q-5-2-9 1-4-3-9-1ZM12 6v14',
  play:'M7 4v16l13-8Z',globe:'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20',
  archive:'M4 8v12h16V8M2 4h20v4H2zM9 12h6',checkCircle:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Zm-14 0 3 3 5-6'
};
function icon(name,n=17){return '<svg aria-hidden="true" viewBox="0 0 24 24" width="'+n+'" height="'+n+'" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+(paths[name]||paths.info)+'"/></svg>'}
function button(action,label,cls='',disabled=false,title='',extra=''){return '<button type="button" class="'+cls+'" data-act="'+esc(action)+'" '+(disabled?'disabled ':'')+(title?'title="'+esc(title)+'" aria-label="'+esc(title)+'" ':'')+extra+'>'+label+'</button>'}
const ib=(a,i,h,c='')=>button(a,icon(i),'round '+c,false,h);
const b=(a,t,off=false)=>button(a,t,'primary',off);
const quiet=(a,t,off=false)=>button(a,t,'quiet',off);
const text=(title,detail='')=>'<span class="copy"><strong>'+title+'</strong>'+(detail?'<small>'+detail+'</small>':'')+'</span>';
const tag=(label,tone='')=>'<span class="tag '+tone+'">'+label+'</span>';
const note=(msg,tone='',symbol='info')=>'<div class="note '+tone+'">'+icon(symbol,16)+'<span>'+msg+'</span></div>';
const heading=(title,detail='')=>'<div class="section-title"><h3>'+title+'</h3><span>'+detail+'</span></div>';
const row=(label,right='',detail='',cls='')=>'<div class="row '+cls+'">'+text(label,detail)+right+'</div>';
const block=(body,cls='')=>'<div class="group '+cls+'">'+body+'</div>';
const toggle=(a,v,label,off=false)=>button(a,'<i></i>','switch '+(v?'on':''),off,label,'role="switch" aria-checked="'+!!v+'"');
const options=(array,selected)=>array.map(x=>{const [id,msg,off]=Array.isArray(x)?x:[x,x];return '<option value="'+esc(id)+'" '+(String(id)===String(selected)?'selected ':'')+(off?'disabled':'')+'>'+esc(msg)+'</option>'}).join('');
const select=(id,values,value,label,off=false,cls='')=>'<label class="select '+cls+'"><select data-field="'+esc(id)+'" aria-label="'+esc(label)+'" '+(off?'disabled':'')+'>'+options(values,value)+'</select>'+icon('down',13)+'</label>';
const seg=(base,list,key)=>'<div class="segments">'+list.map(([id,name])=>button(base+':'+id,name,id===key?'chosen':'',false,'','aria-pressed="'+(id===key)+'"')).join('')+'</div>';
const search=(label,value='',key='q')=>'<label class="search">'+icon('search',16)+'<input type="search" autocomplete="off" spellcheck="false" id="'+key+'" data-field="'+key+'" placeholder="'+label+'" aria-label="'+label+'" value="'+esc(value)+'"></label>';
const empty=(title,sub,i='search')=>'<div class="empty">'+icon(i,34)+text(title,sub)+'</div>';
const logo=(brand,size=23)=>{const mark=marks[brand?.mark];return mark?'<img alt="" class="mark '+(brand.mark==='google'?'multicolor':'')+'" width="'+size+'" height="'+size+'" src="'+mark+'">':icon('server',size)};
const footer=(a,b)=>'<footer><div class="left">'+a+'</div><div class="right">'+b+'</div></footer>';
const header=(sym,name,left='')=>'<header>'+icon(sym,19)+'<h2>'+name+'</h2>'+left+'<div class="spacer"></div>'+ib('close','close','关闭')+'</header>';
const scroll=(content,id='body',cls='')=>'<div class="scroll '+cls+'" data-scroll="'+id+'">'+content+'</div>';
const card=(action,label,hint,prefix='',suffix='',chosen=false,disabled=false)=>button(action,prefix+text(label,hint)+suffix,'listrow '+(chosen?'selected':''),disabled);
const bar=(n,cls='')=>'<div class="bar '+cls+'"><i style="width:'+Math.min(100,Math.max(0,n))+'%"></i></div>';
const nf=n=>Number(n).toLocaleString('zh-CN');
const money=n=>n==null?'—':'$'+Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:n>0&&n<.01?6:2});
const clone=x=>JSON.parse(JSON.stringify(x));
let toastClock;
function toast(message){const el=$('#toast');el.textContent=message;el.classList.add('up');clearTimeout(toastClock);toastClock=setTimeout(()=>el.classList.remove('up'),2600)}
Object.assign(paths,{
 eye:'M2 12Q12-3 22 12Q12 27 2 12ZM9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
 grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7Z',
 list:'M8 5h13M8 12h13M8 19h13M3 5h.8M3 12h.8M3 19h.8',
 bolt:'m14 2-10 12h7l-1 8 10-13h-7Z',
 picture:'M4 3h16q1 0 1 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 1-2M3 18l7-7 4 4 3-3 4 4M14 8a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0',
 audio:'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q6 7 0 14',
 microphone:'M9 5a3 3 0 0 1 6 0v8a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v4M9 22h6',
 balance:'M4 6h16M12 3v17M7 21h10M6 6l-4 9q4 4 8 0ZM18 6l-4 9q4 4 8 0Z',
 embedding:'M4 4h5v6H4zM15 4h2v6M14 10h6M4 14h3v6M4 20h6M15 14h5v6h-5Z',
 rank:'M9 5h11M9 12h9M9 19h6M3 4h1v4M3 11q4-1 0 3h2M3 17h2l-2 2q4 1 0 2',
 video:'M3 5h12v14H3zM15 10l6-4v12l-6-4',
 copy:'M8 8h13v13H8zM3 16V3h13',
 link:'M9 15l6-6M13 5l2-2a4 4 0 0 1 6 6l-5 5M11 19l-2 2a4 4 0 0 1-6-6l5-5',
 launch:'M5 19 19 5M6 5h13v13',
 file:'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h6',
 sparkle:'M12 2Q13 11 22 12Q13 13 12 22Q11 13 2 12Q11 11 12 2Z',
 modified:'M3 5h18M3 12h10M3 19h6M16 17l3 3 4-6',
 align:'M4 6h16M4 12h13M4 18h10'
});
