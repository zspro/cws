// KxView.tsx —— 卡西管理台（置顶一等视图）：整条桥的自动管理助手。
// 对话流水在桥端持久化（kxlog），两端共享：启动拉 kx.history 全量，之后吃
// kx_log 广播增量（手表的自转/工具行也在这里出现）。发消息走 kx.chat agent
// 形态，服务端入流水并广播，本端不本地追加——kx_reply 只管 ok/error 清忙。
import { useEffect, useRef, useState } from "react";
import { Button } from "@heroui/react";
import { PromptInput } from "@heroui-pro/react/prompt-input";
import { store, useStore } from "../store";
import { md } from "../markdown";
import type { KxLogEntry } from "../types";
import { IconWatch } from "../icons";

const QUICK = ["桥现在什么状态？", "有哪些会话？", "检查更新", "渠道体检"];

const selectCls =
  "h-8 rounded-full border border-border bg-surface px-3 text-[12px] text-foreground outline-none transition-colors hover:border-foreground/25 focus-visible:ring-2 focus-visible:ring-accent/40";

function Entry({ e }: { e: KxLogEntry }) {
  if (e.role === "user") {
    return (
      <div className="cws-rise flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-accent/12 px-4 py-2.5 text-[14.5px] leading-relaxed">
          {e.text}
        </div>
      </div>
    );
  }
  if (e.role === "kx") {
    return (
      <div className="cws-rise flex items-start gap-2.5">
        <div className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
          <IconWatch size={13} />
        </div>
        <div className="md min-w-0 flex-1" dangerouslySetInnerHTML={{ __html: md(e.text) }} />
      </div>
    );
  }
  if (e.role === "tool") {
    return (
      <div className="border-l-2 border-border pl-2.5 font-mono text-[12px] leading-relaxed text-muted">
        {e.text}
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

  const call = async (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    setInput("");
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
            <div className="flex flex-col items-center px-4 pt-[12vh] text-center">
              <div className="mb-3 text-[11px] uppercase tracking-[0.35em] text-muted">KX · AUTO OPS</div>
              <h1 className="mb-4 font-serif text-[clamp(26px,5vw,34px)] font-semibold tracking-tight">卡西</h1>
              <p className="text-[13.5px] leading-loose text-muted">
                桥的自动管理助手——查状态、开会话、测渠道、拉更新，<br />说一句话，剩下的交给它。
              </p>
            </div>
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
          <select
            className={selectCls}
            value={channel}
            onChange={(e) => {
              setChannel(e.target.value);
              setModel(st.channels.find((c) => c.name === e.target.value)?.model || "");
            }}
            title="卡西用哪个渠道思考"
          >
            <option value="">（服务端默认渠道）</option>
            {st.channels.map((c) => <option key={c.name} value={c.name}>{c.label || c.name}</option>)}
          </select>
          <input
            className={selectCls + " min-w-0 flex-1 sm:flex-none"}
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="模型（留空 = 渠道默认）"
          />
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
