const route=[
 ['16:30','断桥残雪','沿白堤向西走，靠湖的一侧视野更开阔。'],
 ['16:55','平湖秋月','去水边的长椅坐一会儿，看看远山。'],
 ['17:30','西泠桥','沿孤山北麓慢慢走，在桥边结束。']
]
const stroll='<ol class="route">'+route.map(([time,title,line])=>'<li><time>'+time+'</time><i></i><strong>'+title+'</strong><span>'+line+'</span></li>').join('')+'</ol>'
const snippet=(s)=>'<header>Swift<button data-action="copy-code" aria-label="复制代码"><i data-i="copy"></i>复制</button></header><pre>'+s+'</pre>'
const samples=[
 {title:'西湖傍晚散步路线',group:'今天',when:'16:20',icon:'pin',short:'散步路线',
 q:'周六傍晚想在西湖边走一小时，别太赶。',parts:[
  '<h2>从断桥走到西泠桥</h2><p>走白堤这一段吧。一路贴着湖边，累了就坐下来吹吹风。</p>',stroll,
  '想多坐一会儿，就在平湖秋月折返。'],
 follow:'整理成备忘录',extra:['<h2>西湖散步 · 周六傍晚</h2><p>16:30 从断桥沿白堤出发，在平湖秋月休息。体力够就继续往西泠桥走，想早点回去就沿白堤折返。</p>','穿双舒服的鞋，带瓶水。']},
 {title:'Swift 站点清单',group:'今天',when:'14:05',icon:'code',short:'写段 Swift',
 q:'用 Swift 列出散步路上的三个站点。',parts:[
 '把站点按顺序放进数组，依次打印。',snippet('<span>let</span> stops = [<b>"断桥残雪"</b>, <b>"平湖秋月"</b>, <b>"西泠桥"</b>]\n<span>for</span> stop <span>in</span> stops {\n    print(stop)\n}')],
 follow:'加上序号',extra:['用 enumerated() 取得索引，显示时加一。',snippet('<span>for</span> (index, stop) <span>in</span> stops.enumerated() {\n    print(index + 1, stop)\n}')]},
 {title:'留住阅读的细节',group:'昨天',when:'21:40',icon:'book',short:'读书笔记',
 q:'读完书后，怎样留下真正有用的笔记？',parts:['<h2>合上书，试着回忆一个细节</h2><p>哪句话让你读到一半停了下来？它让你想到自己经历过的哪件事？</p>','用自己的话记下来，再翻回原书，补上页码。'],
 follow:'给我一个空白模板',extra:['书名与页码<br>让我停下来的话<br>我想到的一件事<br>下次我想试试']},
 {creative:true,title:'沿湖摄影选片',group:'昨天',when:'11:30',icon:'sun',short:'照片分组',
 q:'我拍了很多张湖边的照片，怎么选？',parts:['<h2>试试只挑三张</h2><p>一张看得出天色，一张看得出人，一张只留湖面。</p>','把最安静的一张放在最后。'],
 follow:'给它们起名字',extra:['《雨刚停》《桥上的人》《一湖暮色》']},
 {creative:true,title:'写一封短邀请',group:'更早',when:'周三',icon:'compose',short:'周末邀请',
 q:'帮我约朋友周六散步，语气轻松一点。',parts:['周六傍晚要不要去西湖边走走？四点半断桥见，走累了就找地方坐着聊会儿。'],
 follow:'再短一点',extra:['周六四点半，断桥见？去湖边吹吹风。']},
 {title:'收拾随身包',group:'更早',when:'周二',icon:'file',short:'随身清单',
 q:'短途散步，包里要带些什么？',parts:['水、纸巾和一件轻薄外套就够了。出门前看一下天气，有雨再加把折叠伞。'],
 follow:'列张清单',extra:['水<br>纸巾<br>薄外套<br>折叠伞（可能下雨时）']}
]
