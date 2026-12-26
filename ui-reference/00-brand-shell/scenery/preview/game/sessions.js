// 仅供检查风景在真实内容密度下的表现。消息、草稿、模型与权限选择均限于本页。
window.makeSessions = ({landscape,icon,btn,showSide,menu,toast}) => {
  const $ = id => document.getElementById(id);
  const field = $('field');
  const search = $('search');
  const blank = () => ({title:'新建会话', draft:'', messages:[]});
  const threads = [
    ['调整欢迎页动效','现在','猫脸经过鼠标时怎么回应，才不会影响阅读？',
     '保留轻微的抬头和眨眼，字标留在原位。光源从指针一侧扫过耳尖，倒影只在字标下方晃动。\n\n**输入时**\n把最亮的一圈光收在输入框外沿。正文区域只留一层淡淡的环境色，方便辨认光标和选区。'],
    ['检查输入框快捷键','18 分钟','输入多行文字后，怎样只换行，不提交？',
     '用 **Shift + Enter** 换行，用 **Enter** 提交。选择输入法候选时，回车先交给输入法。\n\n编辑文字时，方向键仍然移动光标。按 `Esc` 离开输入框后，再用 `←` 和 `→` 切换风景。'],
    ['整理主题配色','昨天','在哪里可以拿到当前风景的强调色和辅助色？',
     '打开右侧的 **外观设置**，点击色块就能复制色值。\n\n**建议先看这三处**\n主色用于发送键和焦点框，辅助色用于正文里的 `行内代码`。最后对照一下选中的会话行，确认文字在浅色与深色底上都清楚。'],
    ['周末徒步路线','昨天','周末想去湖边徒步，帮我列一个半日计划。',
     '**上午** 沿湖走到观景台，找一段背风的岸边吃早餐。\n\n**午后** 从林间小路绕回起点。带上水、薄外套和充满电的手机，出门前再看一次天气。'],
    ['给照片取名字','周三','给一张雨天的街巷照片取几个短名字。',
     '可以叫 **檐下听雨**。如果照片里有一盏灯，我更喜欢 **一灯过长街**。']
  ].map(([title,when,q,a],i)=>({title,when,project:i<3,draft:'',messages:[{q},{a}]}));
  let fresh=blank(), current=fresh, latest=threads[0], expanded=true;
  function fit() {
    field.style.height='auto';
    field.style.height=field.scrollHeight+'px';
    $('send').disabled=!field.value.trim();
    current.draft=field.value;
    landscape.drawOnce();
  }
  function tree() {
    const nodes=$('threads');
    nodes.replaceChildren();
    const query=search.value.trim().toLowerCase();
    for (const project of [true,false]) {
      const items=threads.filter(t=>t.project===project && t.title.toLowerCase().includes(query));
      if (!items.length) continue;
      const title=document.createElement('h3');
      title.textContent=project?'项目':'会话';
      nodes.append(title);
      if (project) {
        const folder=btn(icon('folder')+'omp-bot<i>'+icon(expanded?'chevron-down':'chevron-right')+'</i>','展开或收起项目');
        folder.setAttribute('aria-expanded',String(expanded));
        folder.className='folder';
        folder.onclick=()=>{expanded=!expanded;tree();};
        nodes.append(folder);
        if (!expanded && !query) continue;
      }
      for (const t of items) {
        const b=btn((project?'':icon('chat'))+'<span></span><small></small>',t.title);
        b.className='session'+(project?' in-project':'')+(t===current?' active':'');
        b.querySelector('span').textContent=t.title;
        b.querySelector('small').textContent=t.when;
        b.onclick=()=>open(t);
        nodes.append(b);
      }
    }
    if (!nodes.children.length) nodes.innerHTML='<h3>没有匹配的会话</h3>';
  }
  function open(t) {
    current=t;
    if (t!==fresh) latest=t;
    if (matchMedia('(max-width:759px)').matches) showSide(false);
    const chat=$('chat');
    chat.hidden=t===fresh;
    document.documentElement.classList.toggle('talking',!chat.hidden);
    syncChoice();
    $('heading').textContent=t.title;
    chat.replaceChildren();
    for (const message of t.messages) {
      const {q,a}=message;
      const node=document.createElement('p');
      if (q) {
        node.className='ask';
        node.textContent=q;
      } else {
        // 只有内置样例使用简单的行内排版。
        node.innerHTML=a.replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/`(.+?)`/g,'<code>$1</code>');
      }
      chat.append(node);
      if (!a) continue;
      const actions=document.createElement('div');
      actions.className='reply-tools';
      const copy=btn(icon('copy'),'复制');
      copy.onclick=async()=>{
        try {await navigator.clipboard.writeText(node.textContent);toast('已复制回答');}
        catch {
          const selection=window.getSelection();
          selection.selectAllChildren(node);
          toast('已选中回答，可用 Ctrl+C 复制');
        }
      };
      actions.append(copy);
      for (const [key,label] of [['thumb-up','有帮助'],['thumb-down','没帮助']]) {
        const b=btn(icon(key),label);
        b.setAttribute('aria-pressed',String(message.rating===key));
        b.onclick=()=>{
          message.rating=message.rating===key ? null : key;
          for (const other of actions.querySelectorAll('[aria-pressed]')) {
            other.setAttribute('aria-pressed',String(other===b && message.rating===key));
          }
        };
        actions.append(b);
      }
      const branch=btn(icon('branch'),'从这条回答新建分支');
      branch.onclick=()=>{
        const fork={...blank(),title:t.title+' · 分支',when:'刚刚',project:t.project,
          messages:t.messages.slice(0,t.messages.indexOf(message)+1).map(m=>({...m}))};
        threads.unshift(fork);
        open(fork);
        field.focus();
      };
      actions.append(branch);
      chat.append(actions);
    }
    field.placeholder=chat.hidden?'输入你的问题…':'输入后续问题…';
    field.value=t.draft;
    fit();tree();
    chat.scrollTop=chat.scrollHeight;
  }
  function send() {
    const q=field.value.trim();
    if (!q) return;
    if (current===fresh) {
      current.title=[...q].slice(0,20).join('');
      current.when='刚刚';
      current.project=$('context').querySelector('.project').textContent==='omp-bot';
      threads.unshift(current);
      fresh=blank();
    }
    current.messages.push({q});
    current.draft='';
    open(current);
    toast('仅在当前页面预览，未发送给模型');
    field.focus();
  }
  function find() {
    search.hidden=!search.hidden;
    if (search.hidden) {search.value='';tree();}
    else search.focus();
  }
  const choices={
    prompt:['插入示例提问','检查深色模式下的文字对比度','整理本周的项目更新','给一张雨天的街巷照片取名'],
    project:['工作区预览','omp-bot','workspace'],
    branch:['分支预览','dev4.0','main'],
    model:['模型预览','Kimi K3.2 Flash','DeepSeek V4 Flash','GPT-5'],
    permission:['审批模式预览','需确认','只读','免审批']
  };
  document.querySelectorAll('[data-menu]').forEach(b=>{
    b.onclick=()=>{
      const key=b.dataset.menu;
      const [label,...list]=choices[key];
      menu(b,label,list.map(text=>[text,b.textContent.trim()===text,()=>{
        if (key==='prompt') {
          field.setRangeText(text,field.selectionStart,field.selectionEnd,'end');
          field.focus();fit();
        } else if (key==='project') document.querySelectorAll('.project').forEach(n=>n.textContent=text);
        else {
          $(key).textContent=text;
          if (key==='model') $('usage').textContent=text;
        }
        landscape.glint();
      }]));
    };
  });
  search.oninput=tree;
  field.oninput=()=>{fit();landscape.glint();};
  field.onkeydown=e=>{
    if (e.key==='Enter' && !e.isComposing && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();send();
    }
  };
  addEventListener('resize',fit);
  function syncChoice() {
    document.querySelector('[data-action=welcome]').setAttribute('aria-pressed',String(current===fresh));
    document.querySelector('[data-action=example]').setAttribute('aria-pressed',String(current!==fresh));
  }
  syncChoice();
  tree();
  return {send,find,home:()=>{open(fresh);field.focus();},welcome:()=>open(fresh),example:()=>open(latest)};
};
