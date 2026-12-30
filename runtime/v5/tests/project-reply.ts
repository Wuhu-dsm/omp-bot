import { nonce, type ToolCall } from "./tool-scenario.ts";
import { streamReply } from "./host.ts";

export async function contextReply(stage: string, answer = "已检查 " + stage, tokens = 32768) {
  const template = streamReply(answer);
  const data = (await template.text()).split("\n").map(line => {
    if (!line.startsWith("data: ")) return line;
    const item = JSON.parse(line.slice(6));
    if (item.type === "message_start") {
      if (stage === "missing") delete item.message.usage;
      else item.message.usage.input_tokens = tokens;
    }
    if (item.type === "message_delta" && stage === "missing") delete item.usage;
    return "data: " + JSON.stringify(item);
  });
  return new Response(data.join("\n"), { headers: template.headers });
}

export function responseText(answer: string, item = nonce()) {
  const id = "resp_" + nonce(), item_id = "msg_" + item;
  const output = { id: item_id, type: "message", role: "assistant" };
  const content = { type: "output_text", text: answer, annotations: [] };
  const message = { ...output, content: [content], status: "completed" };
  const usage = { input_tokens: 300, output_tokens: 20, total_tokens: 320,
    input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } };
  const location = { item_id, output_index: 0, content_index: 0 };
  const events = [
    { type: "response.created", response: { id, status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: { ...output, content: [], status: "in_progress" } },
    { type: "response.content_part.added", ...location, part: { ...content, text: "" } },
    { type: "response.output_text.delta", ...location, delta: answer },
    { type: "response.output_text.done", ...location, text: answer },
    { type: "response.content_part.done", ...location, part: content },
    { type: "response.output_item.done", output_index: 0, item: message },
    { type: "response.completed", response: { id, output: [message], status: "completed", usage } },
  ];
  return new Response(events.map((event, sequence_number) =>
    "event: " + event.type + "\ndata: " + JSON.stringify({ ...event, sequence_number }) + "\n\n").join(""),
  { headers: { "content-type": "text/event-stream" } });
}

// Only the external endpoint is simulated. The SDK parses its Responses stream,
// decides which reasoning is public and settles the corrected text block.
export function revisedResponse(raw: string, signature: string, received: (step: string) => Promise<void>,
  { call, draft = "修订前的草稿🐈 " }: { call?: ToolCall; draft?: string } = {}) {
  const id = "resp_" + nonce(), secret = "rs_" + nonce(), summary = "rs_" + nonce(), message = "msg_" + nonce();
  const hidden = { id: secret, type: "reasoning", summary: [], encrypted_content: signature };
  const publicItem = { id: summary, type: "reasoning", summary: [], encrypted_content: signature };
  const reply = { type: "message", id: message, role: "assistant" };
  const text = { type: "output_text", text: "", annotations: [] };
  const summaryText = { type: "summary_text", text: call ? "先确认资料" : "已核对两个步骤" };
  const settled = { ...text, text: call ? "准备读取" : "最终答案🐾" };
  const privateItem = { ...hidden, content: [{ type: "reasoning_text", text: raw }] };
  const visibleItem = { ...publicItem, summary: [summaryText] };
  const final = { ...reply, content: [settled], status: "completed" };
  const usage = { input_tokens: 3240, output_tokens: 60, total_tokens: 3300,
    input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 20 } };
  const body = new ReadableStream({
    async start(sink) {
      let sequence = 0;
      function send(type: string, fields: object) {
        const record = { type, sequence_number: ++sequence, ...fields };
        sink.enqueue(new TextEncoder().encode("event: " + type + "\ndata: " + JSON.stringify(record) + "\n\n"));
      }
      send("response.created", { response: { id, status: "in_progress", output: [] } });
      send("response.output_item.added", { output_index: 0, item: hidden });
      send("response.reasoning_text.delta", { item_id: secret, output_index: 0, content_index: 0, delta: raw });
      send("response.output_item.done", { output_index: 0, item: privateItem });
      send("response.output_item.added", { output_index: 1, item: publicItem });
      const location = { item_id: summary, output_index: 1, summary_index: 0 };
      send("response.reasoning_summary_part.added", { ...location, part: { ...summaryText, text: "" } });
      send("response.reasoning_summary_text.delta", { ...location, delta: summaryText.text });
      send("response.reasoning_summary_text.done", { ...location, text: summaryText.text });
      send("response.reasoning_summary_part.done", { ...location, part: summaryText });
      send("response.output_item.done", { output_index: 1, item: visibleItem });
      send("response.output_item.added", { output_index: 2, item: { ...reply, content: [], status: "in_progress" } });
      const paragraph = { item_id: message, output_index: 2, content_index: 0 };
      send("response.content_part.added", { ...paragraph, part: text });
      send("response.output_text.delta", { ...paragraph, delta: call ? settled.text : draft });
      if (!call) await received("draft");
      send("response.output_text.done", { ...paragraph, text: settled.text });
      send("response.content_part.done", { ...paragraph, part: settled });
      send("response.output_item.done", { output_index: 2, item: final });
      const output: object[] = [privateItem, visibleItem, final];
      if (call) {
        const item = { type: "function_call", id: "fc_" + nonce(), call_id: call.id, name: call.name };
        const place = { output_index: 3, item_id: item.id };
        const args = JSON.stringify(call.input);
        send("response.output_item.added", { output_index: 3, item: { ...item, arguments: "", status: "in_progress" } });
        send("response.function_call_arguments.delta", { ...place, delta: args });
        send("response.function_call_arguments.done", { ...place, arguments: args });
        const done = { ...item, arguments: args, status: "completed" };
        send("response.output_item.done", { output_index: 3, item: done });
        output.push(done);
      } else await received("revised");
      send("response.completed", { response: { id, status: "completed", output, usage } });
      sink.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}
