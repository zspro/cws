// KxView.tsx —— 卡西管理台（置顶一等视图）：整条桥的自动管理助手。
// 对话流水在桥端持久化（kxlog），两端共享：启动拉 kx.history 全量，之后吃
// kx_log 广播增量（手表的自转/工具行也在这里出现）。发消息走 kx.chat agent
// 形态，服务端入流水并广播，本端不本地追加——kx_reply 只管 ok/error 清忙。
import { useEffect, useRef, useState } from "react";
import { Button } from "@heroui/react";
import { ChatMessage } from "@heroui-pro/react/chat-message";
import { ChatTool } from "@heroui-pro/react/chat-tool";
import { EmptyState } from "@heroui-pro/react/empty-state";
import { ModelSelector, type ModelSelectorModel } from "@heroui-pro/react/model-selector";
import { PromptInput } from "@heroui-pro/react/prompt-input";
import { store, useStore } from "../store";
import { md } from "../markdown";
import type { KxLogEntry } from "../types";
import { IconWatch } from "../icons";
import { modelIcon } from "../model-icons";

const QUICK = ["桥现在什么状态？", "有哪些会话？", "检查更新", "渠道体检"];

/** 「服务端默认渠道」哨兵 id */
const DEFAULT_MODEL_ID = "\u0001";

/** 「工具：摘要」拆名称与摘要 */
function splitTool(text: string): { name: string; brief: string } {
  const i = text.indexOf("：");
  return i < 0 ? { name: text, brief: "" } : { name: text.slice(0, i), brief: text.slice(i + 1) };
}

function Entry({ e }: { e: KxLogEntry }) {
  if (e.role === "user") {
    return (
      <div className="cws-rise flex justify-end">
        <ChatMessage.User className="w-full">
          <ChatMessage.Bubble className="max-w-[85%]">
            <ChatMessage.Content className="whitespace-pre-wrap">{e.text}</ChatMessage.Content>
          </ChatMessage.Bubble>
        </ChatMessage.User>
      </div>
    );
  }
  if (e.role === "kx") {
    return (
      <ChatMessage.Assistant className="cws-rise">
        <ChatMessage.Avatar alt="卡西" fallback="卡" className="bg-accent/15 text-accent" />
        <ChatMessage.Body>
          <ChatMessage.Content>
            <div className="md" dangerouslySetInnerHTML={{ __html: md(e.text) }} />
          </ChatMessage.Content>
        </ChatMessage.Body>
      </ChatMessage.Assistant>
    );
  }
  if (e.role === "tool") {
    const { name, brief } = splitTool(e.text);
    return (
      <div className="ml-8">
        <ChatTool state="output-available" toolName={name}>
          <ChatTool.Trigger>
            <ChatTool.StatusIcon />
            <span className="shrink-0 font-medium text-foreground/80">{name}</span>
            {brief ? <span className="min-w-0 truncate font-mono text-[11.5px]" title={brief}>{brief}</span> : null}
          </ChatTool.Trigger>
        </ChatTool>
      </div>
    );
  }
  if (e.role === "trigger") {
    return (
      <div className="kx-trig text-[11.5px] text-muted" title={e.prompt || undefined}>
        {e.text}
      </div>
    );
  }
  return <div className="text-center text-[11.5px] text-muted">{e.text}</div>;
}

export default function KxView() {
  const st = useStore();
  const firstChan = st.channels[0]?.name || "";
  const [channel, setChannel] = useState(st.defaultChannel || firstChan);
  const [model, setModel] = useState(
    st.channels.find((c) => c.name === (st.defaultChannel || firstChan))?.model || "");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  const onScroll = () => {
    const el = boxRef.current;
    if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };
  useEffect(() => {
    const el = boxRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  });

  /** 渠道 + 模型统一用 ModelSelector 呈现：每个渠道一组，首项 = 渠道默认模型 */
  const models: ModelSelectorModel[] = [
    { id: DEFAULT_MODEL_ID, name: "服务端默认渠道", shortName: "服务端默认", provider: "默认", icon: modelIcon() },
  ];
  for (const c of st.channels) {
    const group = c.label || c.name;
    models.push({ id: c.name + "\u0001", name: "渠道默认模型", shortName: "渠道默认", provider: group, icon: modelIcon(c.name, group, c.base_url) });
    const seen = new Set<string>();
    for (const m of [c.model, ...(c.models || [])]) {
      if (!m || seen.has(m)) continue;
      seen.add(m);
      models.push({ id: c.name + "\u0001" + m, name: m, shortName: m, provider: group, icon: modelIcon(c.name, group, c.base_url, m) });
    }
  }

  const call = async (text: string) => {
    const t = text.trim();
    if (!t || busy) return;    setInput("");
    setBusy(true);
    const r = await store.kxCall({
      agent: true, text: t,
      channel: channel || undefined,
      model: model.trim() || undefined,
    });
    setBusy(false);
    if (!r.ok) store.toast("卡西失败：" + (r.error || ""), "err");
  };

  return (
    <>
      <div className="cws-scroll min-h-0 flex-1 overflow-y-auto px-3 sm:px-5" ref={boxRef} onScroll={onScroll}>
        <div className="mx-auto flex max-w-[820px] flex-col gap-4 py-5">
          {st.kxLog.length === 0 ? (
            <EmptyState className="pt-[12vh]">
              <EmptyState.Header>
                <EmptyState.Media variant="icon"><IconWatch size={20} /></EmptyState.Media>
                <EmptyState.Title className="font-serif text-[clamp(24px,5vw,32px)]">卡西</EmptyState.Title>
                <EmptyState.Description className="leading-loose">
                  桥的自动管理助手——查状态、开会话、测渠道、拉更新，说一句话，剩下的交给它。
                </EmptyState.Description>
              </EmptyState.Header>
            </EmptyState>
          ) : null}
          {st.kxLog.map((e, i) => <Entry key={e.eid || "i" + i} e={e} />)}
          {busy ? (
            <div className="flex items-center gap-2 px-1 text-[12.5px] text-muted">
              <span className="flex items-center gap-1">
                <i className="cws-dot size-1 rounded-full bg-muted" />
                <i className="cws-dot size-1 rounded-full bg-muted" style={{ animationDelay: ".2s" }} />
                <i className="cws-dot size-1 rounded-full bg-muted" style={{ animationDelay: ".4s" }} />
              </span>
              卡西执行中…
            </div>
          ) : null}
        </div>
      </div>

      <div
        className="px-3 pb-3 pt-1 sm:px-5"
        onKeyDownCapture={(e) => {
          // PromptInput 自带 Enter → onSubmit，且不判输入法组合态；
          // 组合期的回车要截住，否则中文候选确认的这次回车会直接发出去。
          if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) {
            e.stopPropagation();
          }
        }}
      >
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <ModelSelector
            className="text-[12.5px]"
            labels={{ trigger: "渠道", searchPlaceholder: "搜索渠道或模型", title: "卡西用哪个渠道思考" }}
            models={models}
            value={channel ? channel + "\u0001" + model : DEFAULT_MODEL_ID}
            onChange={(id) => {
              if (id === DEFAULT_MODEL_ID) { setChannel(""); setModel(""); return; }
              const [ch, m] = id.split("\u0001");
              setChannel(ch);
              setModel(m);
            }}
          >
            <span className="inline-flex min-w-0" title="卡西用哪个渠道思考">
              <ModelSelector.Trigger className="max-w-[46vw] sm:max-w-[240px]" />
            </span>
            <ModelSelector.Popover>
              <ModelSelector.Search />
              <ModelSelector.List title={null} />
            </ModelSelector.Popover>
          </ModelSelector>
          <div className="flex flex-wrap gap-1.5 sm:ml-auto">
            {QUICK.map((q) => (
              <Button key={q} size="sm" variant="secondary" isDisabled={busy} onPress={() => void call(q)}>
                {q}
              </Button>
            ))}
          </div>
        </div>

        <PromptInput
          value={input}
          onValueChange={setInput}
          onSubmit={() => void call(input)}
          status={busy ? "submitted" : "ready"}
          isDisabled={busy}
          layout="stacked"
          maxHeight={180}
        >
          <PromptInput.Shell>
            <PromptInput.Content>
              <PromptInput.TextArea
                placeholder={busy ? "卡西执行中…" : "对卡西说：查状态 / 开个会话 / 测渠道 / 检查更新…"}
              />
            </PromptInput.Content>
            <PromptInput.Toolbar>
              <PromptInput.ToolbarStart>
                <span className="text-[11.5px] text-muted">卡西</span>
              </PromptInput.ToolbarStart>
              <PromptInput.ToolbarEnd>
                <PromptInput.Send />
              </PromptInput.ToolbarEnd>
            </PromptInput.Toolbar>
          </PromptInput.Shell>
          <PromptInput.Footer>
            <span className="text-[11.5px] text-muted">
              {st.connected
                ? "流水与手表端同步 · 卡西在服务端执行桥管理工具，破坏性操作它会先确认"
                : "连接已断开，正在重连…"}
            </span>
          </PromptInput.Footer>
        </PromptInput>
      </div>
    </>
  );
}
