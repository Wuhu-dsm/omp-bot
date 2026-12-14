import type { RendererChatCommand, WorkbenchUsage } from "@omp-bot/contracts";
import { ArrowUp, CornerDownRight, ListTree, Square, Terminal, Zap } from "lucide-react";
import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { Meter } from "./chat/Meter.js";
import type { WorkbenchConnection } from "./connection.js";
import { welcomeEditorId } from "./editor-mirror.js";
import type { SessionView } from "./session-model.js";

interface ComposerProps {
  /** 当前编辑框所属会话键或欢迎页键。 */
  readonly id: string;
  /** 独占草稿、折叠态与本地选择。 */
  readonly view: SessionView;
  /** 编辑镜像与模式的发送入口。 */
  readonly connection: WorkbenchConnection;
  /** 该会话是否接受发送。 */
  readonly enabled: boolean;
  /** 有一条宿主命令正在处理。 */
  readonly busy: boolean;
  /** 模型标识可能尚未获得。 */
  readonly model: string | null;
  /** 当前可用的真实用量。 */
  readonly usage: WorkbenchUsage | undefined;
  /** 发送、插话或排队追问。 */
  readonly send: (command: Exclude<RendererChatCommand, { type: "abort" }>) => void;
  /** 中止正在进行的执行。 */
  readonly abort: () => void;
}

/** 只提供已连通的编辑模式，IME 选词和键盘浏览不触发发送。 */
export function Composer({
  id,
  view,
  connection,
  enabled,
  busy,
  model,
  usage,
  send,
  abort,
}: ComposerProps) {
  const root = useId();
  const editing = useRef(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [cursor, setCursor] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const { editorText, toolsExpanded } = view.mirror;
  useLayoutEffect(() => {
    const selection = connection.editorSelection(id);
    if (selection && textarea.current?.value === editorText) {
      textarea.current.setSelectionRange(...selection);
    }
  }, [connection, editorText, id]);
  const type = view.running ? (view.mode === "steer" ? "steer" : "follow_up") : "send_prompt";
  const label = type === "steer" ? "插话" : type === "follow_up" ? "排队追问" : "发送";
  const commands = [
    ...(view.running
      ? [
          {
            key: "/steer",
            label: "插话模式",
            icon: Zap,
            action: () => connection.setMode(id, "steer"),
          },
          {
            key: "/follow-up",
            label: "排队追问模式",
            icon: CornerDownRight,
            action: () => connection.setMode(id, "follow_up"),
          },
        ]
      : []),
    {
      key: "/tools",
      label: toolsExpanded ? "折叠工具详情" : "展开工具详情",
      icon: ListTree,
      action: () => connection.edit(id, { toolsExpanded: !toolsExpanded }),
    },
  ];
  const suggestions =
    !menuDismissed && enabled && /^\/[a-z-]*$/i.test(editorText)
      ? commands.filter((command) => command.key.startsWith(editorText.toLowerCase()))
      : [];
  const current = Math.min(cursor, Math.max(0, suggestions.length - 1));

  const choose = (action: () => void) => {
    action();
    connection.edit(id, { editorText: "" });
    setMenuDismissed(true);
    textarea.current?.focus();
  };
  const submit = (kind: Exclude<RendererChatCommand, { type: "abort" }>["type"] = type) => {
    if (!editing.current && enabled && !busy && editorText.trim())
      send({ type: kind, text: editorText });
  };
  const keyboard = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (editing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (suggestions.length) {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuDismissed(true);
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setCursor(
          (current + (event.key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length,
        );
        return;
      }
      const choice = suggestions[current];
      if (choice && (event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
        event.preventDefault();
        choose(choice.action);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  };
  return (
    <section
      className="composer"
      data-accented={view.running || id === welcomeEditorId}
      aria-label="会话编辑器"
    >
      <div className="composer-inner">
        {suggestions.length > 0 && (
          <div className="slash-menu work-popover" id={root} role="listbox" aria-label="可用命令">
            {suggestions.map((command, index) => (
              <button
                type="button"
                role="option"
                aria-selected={index === current}
                id={`${root}-${index}`}
                key={command.key}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(command.action)}
              >
                <command.icon size={15} />
                <span>{command.label}</span>
                <code>{command.key}</code>
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={textarea}
          aria-label="输入提示"
          aria-autocomplete="list"
          aria-controls={suggestions.length ? root : undefined}
          aria-activedescendant={suggestions.length ? `${root}-${current}` : undefined}
          rows={2}
          value={editorText}
          placeholder={
            view.running
              ? "输入补充提示，或键入 / 选择发送模式…"
              : "输入开发任务，或键入 / 查看可用命令…"
          }
          onCompositionStart={() => {
            editing.current = true;
          }}
          onCompositionEnd={() => {
            editing.current = false;
          }}
          onKeyDown={keyboard}
          onSelect={({ currentTarget }) =>
            connection.trackSelection(id, [
              currentTarget.selectionStart,
              currentTarget.selectionEnd,
            ])
          }
          onChange={({ currentTarget }) => {
            connection.trackSelection(id, [
              currentTarget.selectionStart,
              currentTarget.selectionEnd,
            ]);
            connection.edit(id, { editorText: currentTarget.value });
            setCursor(0);
            setMenuDismissed(false);
          }}
        />
        <div className="composer-bottom">
          <button
            type="button"
            className="icon-button"
            aria-label="打开命令菜单"
            title="打开命令菜单"
            disabled={!enabled || !!editorText}
            onClick={() => {
              connection.edit(id, { editorText: "/" });
              setMenuDismissed(false);
              setCursor(0);
              textarea.current?.focus();
            }}
          >
            <Terminal size={15} />
          </button>
          {view.running && view.mode !== "standard" && (
            <button
              type="button"
              className="mode-pill pill"
              title="退出当前发送模式"
              onClick={() => connection.setMode(id, "standard")}
            >
              {view.mode === "steer" ? <Zap size={13} /> : <CornerDownRight size={13} />}
              {view.mode === "steer" ? "插话模式" : "追问模式"}
            </button>
          )}
          <div className="composer-spacer" />
          <Meter usage={usage} />
          {model && (
            <span className="model-name" title={model}>
              {model}
            </span>
          )}
          {view.running && (
            <button
              type="button"
              className="icon-button stop-button"
              aria-label="中止"
              title="中止"
              onClick={abort}
              disabled={!enabled || busy}
            >
              <Square size={15} />
            </button>
          )}
          {view.running && (
            <button
              type="button"
              className="icon-button"
              aria-label={type === "steer" ? "排队追问" : "插话"}
              title={type === "steer" ? "排队追问" : "插话"}
              disabled={!enabled || busy || !editorText.trim()}
              onClick={() => submit(type === "steer" ? "follow_up" : "steer")}
            >
              {type === "steer" ? <CornerDownRight size={16} /> : <Zap size={16} />}
            </button>
          )}
          <button
            type="button"
            className="send-button"
            aria-label={label}
            title={label}
            disabled={!enabled || busy || !editorText.trim()}
            onClick={() => submit()}
          >
            <ArrowUp size={19} />
          </button>
        </div>
      </div>
    </section>
  );
}
