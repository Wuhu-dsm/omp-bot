/** 在发行包自己的 AppFrame 内输入图片和文字附件，沿 TranscriptPresenter 获取真实消息树。 */
import { strict as assert } from "node:assert";
import { resolve } from "node:path";
const root = resolve(process.env.M0_ROOT!, "node_modules/@oh-my-pi");
const agent = (path: string) => import(resolve(root, "pi-coding-agent/src", path));
const tui = (path: string) => import(resolve(root, "pi-tui/src", path));
const source = process.env.OMP_TEST_TERN ?? resolve(import.meta.dir, "../vendor/oh-my-pi/packages/tui/test/native/fake-tern.ts");
const { FakeTern } = await import(source);
const { memoryTerminal } = await tui("testing/memory-terminal.ts");
const { encodeTsp } = await tui("native/apc.ts");
const { signal } = await tui("index.ts");
const { connectRoot, inspectInput } = await tui("driver/ownership.ts");
const { AppFrame } = await agent("modes/interactive/frame.tsx");
const { TranscriptPresenter } = await agent("modes/interactive/transcript.tsx");
const { initTheme } = await agent("ui/theme/service.ts");
initTheme({symbolPreset:"unicode"});
connectRoot(() => "test");
const app = new AppFrame({version:"test",shape:"box",quiet:true});
const tern = new FakeTern({kinds:"col,row,text,md,editor,button,kbd,tool,overlay,card,list,item,picker".split(","),features:["settle"],autoAck:false,cols:132,credits:12});
const term = memoryTerminal({
  columns:tern.columns, rows:tern.rows, env:{TERM_PROGRAM:"tern"},
  onWrite(data:string) {
    if (!data.includes("\x1b_tsp;")) return;
    tern.writeRaw(data);
    queueMicrotask(()=>tern.pump());
  }
});
const unsubscribe = tern.onInput(event => {
  if(event.type==="tsp" && (event.verb==="r" || event.verb==="e")) term.feed(encodeTsp(event.verb,event.body,event.params));
});
await app.start({driver:term.options,resizeScrollback:"rebuild",native:true});
assert(app.shell.native());
const { predictedStatusLine } = await agent("modes/interactive/status-prediction.ts");
app.setStatusLine(predictedStatusLine({settings:{preset:"default"},facts:{
 model:{id:"test",name:"机内模型",thinking:false,contextWindow:200000},
 thinkingLevel:"off",usingSubscription:false,autoCompact:true,context:{tokens:6000,window:200000,percent:3},
}},process.cwd()),null);
const messages:any[] = [];
const off=signal(false), on=signal(true);
const view=new TranscriptPresenter({
  shell:app.shell, viewSession:{messages,modelMentions:[],sessionManager:{getCwd:()=>process.cwd()}},
  display:{toolActivity:signal("full"),proseOnlyThinking:off,showImages:on,renderSvg:off,renderEmbeds:off,
    figureCell:signal(undefined),figureRows:signal(undefined),tableCharts:off,usageItems:signal(new Set()),
    hideThinking:off,expandThinkingBlocks:off,toolOutputExpanded:off},
  linkTargets:()=>new Map(), obfuscator:()=>undefined,
  messages:{expanded:off,activityVisible:on,advisorCollapsedLines:()=>3,imageLinks:()=>undefined,
      showImages:on,skillPath:()=>undefined,actions:on,hour12:off,promptZones:on,magicKeywords:()=>[],
      onUserAction:()=>assert.fail("unexpected action")}
});
function snapshot(name:string) {
  tern.ackAll(); tern.pump();
  assert.deepEqual(tern.errors,[]);
  const sf=tern.frames[0].sf;
  const doc=tern.doc(sf);
  const rows = (parent:string):any[] => doc.nodes.get(parent).c.flatMap((id:string)=>{
     const {p,k} = doc.nodes.get(id);
     return [{id,p,k,parent},...rows(id)];
  });
  const nodes=rows(sf);
  assert.equal(nodes.length,doc.nodes.size-1);
  assert.equal(nodes.find(node=>node.k==="editor")?.id,doc.focus);
  assert.deepEqual(nodes.filter(node=>node.p.role==="omp.composer.chip").map(node=>node.p.kind),
      name==="chip" ? ["image","paste"] : []);
  const frame={op:"bind",sf,nodes,binding:inspectInput().binding,s:tern.frames.length};
  console.log(JSON.stringify({name,frame,focus:doc.focus}));
}
const prompt=(content:string)=>{const m={role:"user",timestamp:1,content};messages.push(m);view.presentMessage(m)};
const reply=(text:string,reason="stop")=>({role:"assistant",timestamp:2,model:"test",provider:"localtest",
 usage:{input:1,output:1,totalTokens:2,cacheRead:0,cacheWrite:0,cost:{total:0}},stopReason:reason,
 content:text?[{type:"text",text}]:[],...(reason==="aborted"?{errorMessage:"Request aborted"}:{})});
snapshot("empty");
app.composer.setText("草稿");
app.composer.attachImage({type:"image",mimeType:"image/png",data:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="},{size:{w:1,h:1}});
app.composer.insertTextAttachment("第一行\n第二行\n第三行\n第四行\n第五行");
snapshot("chip");
app.composer.setText("");
snapshot("cleared");
prompt("原文 **标记** 🐱\n第二行");
const first=view.presentAssistant();
first.transient.set(true);
first.message.set(reply("首段"));
snapshot("stream");
const a=reply("首段\n\n结尾");
messages.push(a);
first.message.set(a);
first.transient.set(false);
first.finalized.set(true);
snapshot("settled");
prompt("停止这一轮");
view.presentAssistant(reply("","aborted"));
snapshot("stopped");
prompt("再发一轮");
view.presentAssistant(reply("已继续"));
snapshot("again");
unsubscribe();
await app.shell.stop();
