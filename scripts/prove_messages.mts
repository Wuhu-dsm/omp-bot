/** 在发行包自己的 AppFrame 内输入图片和文字附件，沿 TranscriptPresenter 获取真实消息树。 */
import { strict as assert } from "node:assert";
import { resolve } from "node:path";
const richWait = process.argv.includes("--rich-wait");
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
const kinds = "col,row,text,md,editor,button,kbd,tool,overlay,card,list,item,picker".split(",");
if (richWait) kinds.push("section", "spinner", "elapsed", "rate", "code");
const tern = new FakeTern({kinds,features:["settle"],autoAck:false,cols:132,credits:12});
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
const off=signal(false), on=signal(true), requestDelayMs=signal(60_000);
const view=new TranscriptPresenter({
  shell:app.shell, viewSession:{messages,modelMentions:[],sessionManager:{getCwd:()=>process.cwd()}},
  display:{toolActivity:signal("full"),proseOnlyThinking:off,showImages:on,renderSvg:off,renderEmbeds:off,
    figureCell:signal(undefined),figureRows:signal(undefined),tableCharts:off,usageItems:signal(new Set()),
    hideThinking:off,expandThinkingBlocks:off,toolOutputExpanded:off,requestDelayMs},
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
  return nodes;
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
if (richWait) {
  process.env.TERM_PROGRAM = "omp-bot";
  const { RequestTrace } = await agent("session/request-trace.ts");
  const pending = view.presentAssistant();
  pending.transient.set(true);
  const since = (age: number, partial: boolean) => {
    const now = Date.now();
    const trace = new RequestTrace({id: 1, provider: "test", model: "test", host: undefined}, now - 100_000);
    const progress = now - age;
    trace.sync({
      ...trace.capture(),
      response: {at: partial ? now - 99_000 : progress, status: 200, requestId: "req-fixture", transport: "http", headers: {}},
      firstFrameAt: partial ? progress : undefined,
      lastFrameAt: partial ? progress : undefined,
      frames: partial ? 1 : 0,
    });
    pending.request.set(trace);
  };
  const hasRequest = (name: string) => snapshot(name).some(node => node.p.role === "omp.assistant.request");
  since(59_000, false);
  assert.equal(hasRequest("headers-59"), false);
  since(60_000, false);
  assert.equal(hasRequest("headers-60"), true);
  pending.message.set(reply("已收到一些内容"));
  since(59_000, true);
  assert.equal(hasRequest("partial-59"), false);
  since(60_000, true);
  assert.equal(hasRequest("partial-60"), true);
  since(0, true);
  assert.equal(hasRequest("resumed"), false);
  requestDelayMs.set(5_000);
  since(4_000, true);
  assert.equal(hasRequest("custom-4"), false);
  since(5_000, true);
  const nodes = snapshot("custom-5");
  assert.ok(nodes.some(node => node.p.role === "omp.assistant.request"));
  assert.ok(nodes.some(node => node.p.spans?.some((span: { t: string }) => span.t.includes("req-fixture"))));
  pending.finalized.set(true);
  assert.equal(hasRequest("finalized"), false);
  assert.ok(nodes.some(node => node.p.spans?.some((span: { t: string }) => span.t.includes("未收到数据"))));
  const mixed = {role: "user", timestamp: 3, content: "说明原文", richText: ["说明", {type:"image",n:1},
    {type:"paste",n:1,wrapped:true,content:["原文"]}]};
  messages.push(mixed);
  view.presentMessage(mixed);
  const bubble = snapshot("mixed").findLast(node => node.k === "md");
  assert.equal(bubble.p.text, "说明图片 #1粘贴 #1");
  assert.deepEqual(bubble.p.marks.map((mark: {t:string}) => mark.t), ["图片 #1", "粘贴 #1"]);
  view.presentAssistant({...reply("内容已恢复"), longestSilenceMs: 85_000, ttft: 60_000});
  const settled = snapshot("late-reply");
  const marker = settled.find(node => node.p.role === "omp.marker.request");
  assert.ok(marker);
  const facts = settled.filter(node => node.id.startsWith(`${marker.id}/`) && node.k === "text")
    .flatMap(node => node.p.spans?.map((span: {t: string}) => span.t) ?? [node.p.text]).join("");
  assert.ok(facts.includes("首个 token 耗时") && facts.includes("最长无数据时长"), facts);
}
unsubscribe();
await app.shell.stop();
