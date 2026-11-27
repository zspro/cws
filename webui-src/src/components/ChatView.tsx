// ChatView.tsx —— 消息流：用户/助手消息（HeroUI Pro ChatMessage）、单行工具行、
// ask 审批卡（Pro ApprovalCard）、轮次折叠分割线、思考指示、系统行、用量小字；
// 近底部时自动跟随滚动。
import { memo, useEffect, useRef, useState } from "react";
import { Button, Card, Chip, Spinner } from "@heroui/react";
import { ApprovalCard, type ApprovalCardQuestion } from "@heroui-pro/react/approval-card";
import { ChatMessage } from "@heroui-pro/react/chat-message";
import { ChatTool } from "@heroui-pro/react/chat-tool";
import { EmptyState } from "@heroui-pro/react/empty-state";
import { store, useStore } from "../store";
import { md } from "../markdown";
import ToolDetail, { detailSummary } from "./ToolDetail";
import type { AskFrame, Msg, SessionState } from "../types";
import { IconCheck, IconChevron, IconFile, IconPencil, IconTerminal, IconX } from "../icons";

function ToolIcon({ name }: { name: string }) {
  const n = name.toLowerCase();
  if (n.includes("edit") || n.includes("write") || n.includes("notebook")) return <IconPencil size={12} />;
  if (n.includes("read") || n.includes("file") || n.includes("grep") || n.includes("glob") || n.includes("search")) return <IconFile size={12} />;
  return <IconTerminal size={12} />;
}

/** "工具：摘要" 拆出名称与摘要 */
function splitTool(text: string): { name: string; brief: string } {
  const i = text.indexOf("：");
  if (i < 0) return { name: text, brief: "" };
  return { name: text.slice(0, i), brief: text.slice(i + 1) };
}

function ImageRow({ images }: { images?: { media_type: string; data: string }[] }) {
  if (!images || !images.length) return null;
  return (
    <div className="mb-2 flex max-w-full flex-wrap justify-end gap-1.5">
      {images.map((im, i) => (
        <img key={i} className="bubble-img" src={`data:${im.media_type};base64,${im.data}`} alt="" loading="lazy" />
      ))}
    </div>
  );
}

/** 单行工具行：Pro ChatTool 承载状态图标 + 名称 + 摘要；运行中走 running 态，
 *  带 detail（完整输入/子代理正文）时可展开 —— 展开体仍是 ToolDetail 的结构化渲染 */
function ToolLine({ m }: { m: Extract<Msg, { kind: "tool" }> }) {
  const { name, brief } = splitTool(m.text);
  const stat = detailSummary(name, m.detail);
  return (
    <div className={m.sub ? "opacity-70" : ""}>
      <ChatTool
        state={m.run ? "input-available" : "output-available"}
        toolName={name}
        isExpandable={!!m.detail}
      >
        <ChatTool.Trigger>
          <ChatTool.StatusIcon />
          <span className="shrink-0 opacity-70"><ToolIcon name={name} /></span>
          <span className="shrink-0 font-medium text-foreground/80">{name}</span>
          {brief ? <span className="min-w-0 truncate font-mono text-[11.5px]" title={brief}>{brief}</span> : null}
          {stat ? <span className="ml-auto shrink-0 font-mono text-[10.5px] tabular-nums text-muted">{stat}</span> : null}
        </ChatTool.Trigger>
        {m.detail ? (
          <ChatTool.Content>
            <ToolDetail name={name} detail={m.detail} />
          </ChatTool.Content>
        ) : null}
      </ChatTool>
    </div>
  );
}

const MsgItem = memo(function MsgItem({ m }: { m: Msg }) {
  if (m.kind === "sys") return <div className="cws-rise text-center text-[12.5px] tracking-wide text-muted">{m.text}</div>;
  if (m.kind === "stat") {
    return <div className="cws-rise text-center font-mono text-[11px] tabular-nums text-muted/70">{m.text}</div>;
  }
  if (m.kind === "user") {
    return (
      <ChatMessage.User>
        <ChatMessage.Bubble className="max-w-[78%]">
          <ImageRow images={m.images} />
          {m.text ? <ChatMessage.Content className="whitespace-pre-wrap">{m.text}</ChatMessage.Content> : null}
        </ChatMessage.Bubble>
      </ChatMessage.User>
    );
  }
  if (m.kind === "cc") {
    return (
      <ChatMessage.Assistant>
        <ChatMessage.Avatar alt="助手" fallback="C" className="bg-accent/12 text-accent" />
        <ChatMessage.Body>
          <ChatMessage.Content>
            <div className="md" dangerouslySetInnerHTML={{ __html: md(m.text) }} />
          </ChatMessage.Content>
        </ChatMessage.Body>
      </ChatMessage.Assistant>
    );
  }
  if (m.kind !== "ask") return null;
  // 已答复的卡直接不渲染（笔端同款）：答完就消失，不占屏也不留残留行
  if (m.answered) return null;
  return <AskCard ask={m.ask} sid={m.ask.session_id} />;
});

/** 权限请求：一条工具调用的放行 / 拒绝 */
function PermitCard({ ask, sid }: { ask: AskFrame; sid: string }) {
  return (
    <ChatMessage.Assistant>
      <ChatMessage.Avatar alt="系统" fallback="?" className="bg-accent/12 text-accent" />
      <ChatMessage.Body>
        <Card variant="secondary" className="w-full max-w-[560px]">
          <Card.Content className="flex flex-col gap-2.5 p-3.5">
            <div className="flex items-center gap-2 text-[13px] font-semibold">
              <IconCheck size={13} className="text-accent" />
              权限请求 · {ask.tool_name || "工具"}
              <Chip size="sm" variant="soft" color="warning" className="ml-auto">等待处理</Chip>
            </div>
            {ask.input != null && (
              <pre className="cws-scroll max-h-48 overflow-auto rounded-lg bg-foreground/[0.04] p-2.5 font-mono text-[11.5px] leading-relaxed text-muted">
                {JSON.stringify(ask.input, null, 1)}
              </pre>
            )}
            <div className="flex gap-2">
              <Button size="sm" variant="primary" onPress={() => store.replyAsk(sid, ask.ask_id, "allow")}>
                允许
              </Button>
              <Button size="sm" variant="danger-soft" onPress={() => store.replyAsk(sid, ask.ask_id, "deny", "denied by user")}>
                <IconX size={12} /> 拒绝
              </Button>
            </div>
          </Card.Content>
        </Card>
      </ChatMessage.Body>
    </ChatMessage.Assistant>
  );
}

type AskValue = Record<string, { selected: string[]; custom?: string }>;

function AskCard({ ask, sid }: { ask: AskFrame; sid: string }) {
  const qs = ask.input?.questions || [];

  if (ask.kind !== "question" || !qs.length) return <PermitCard ask={ask} sid={sid} />;

  const questions: ApprovalCardQuestion[] = qs.map((q, qi) => ({
    id: "q" + qi,
    title: (q.header ? q.header + " — " : "") + (q.question || ""),
    options: (q.options || []).map((o, oi) => ({
      id: "o" + oi,
      label: o.label,
      description: o.description,
    })),
    selectionMode: q.multiSelect ? "multiple" : "single",
    allowCustom: true,
    allowSkip: false,
  }));

  /** ApprovalCard 的 {qid: {selected:[oid], custom}} 翻译回 cws 的 {问题: 答案} */
  const toCwsAnswers = (value: AskValue) => {
    const out: Record<string, string | string[]> = {};
    qs.forEach((q, qi) => {
      const v = value["q" + qi];
      if (!v) return;
      const labels = v.selected
        .map((id) => (q.options || [])[Number(id.slice(1))]?.label)
        .filter((x): x is string => !!x);
      const custom = (v.custom || "").trim();
      if (q.multiSelect) {
        const all = custom ? [...labels, custom] : labels;
        if (all.length) out[q.question] = all;
      } else if (custom) {
        out[q.question] = custom;
      } else if (labels[0]) {
        out[q.question] = labels[0];
      }
    });
    return out;
  };

  return (
    <ChatMessage.Assistant>
      <ChatMessage.Avatar alt="系统" fallback="?" className="bg-accent/12 text-accent" />
      <ChatMessage.Body>
        <ApprovalCard
          className="w-full max-w-[560px]"
          questions={questions}
          onDismiss={() => store.replyAsk(sid, ask.ask_id, "deny", "denied by user")}
          onSubmit={({ answers }) => {
            const mapped = toCwsAnswers(answers as AskValue);
            if (!Object.keys(mapped).length) { store.toast("请先选择答案", "err"); return; }
            store.replyAsk(sid, ask.ask_id, "allow", undefined, { ...(ask.input || {}), answers: mapped });
          }}
        >
          <ApprovalCard.Header>
            <ApprovalCard.Title />
            <ApprovalCard.Dismiss aria-label="拒绝并关闭" />
          </ApprovalCard.Header>
          <ApprovalCard.Content>
            <ApprovalCard.Options>
              {(option) => <ApprovalCard.Option value={option.id} />}
            </ApprovalCard.Options>
            <ApprovalCard.CustomInput placeholder="其他回答…" />
          </ApprovalCard.Content>
          <ApprovalCard.Footer>
            <ApprovalCard.Steps>
              {({ question }) => <ApprovalCard.Step id={question.id} />}
            </ApprovalCard.Steps>
            <ApprovalCard.StepCount />
            <ApprovalCard.Actions>
              <ApprovalCard.Continue>
                {({ isLastStep }) => (isLastStep ? "提交回答" : "下一题")}
              </ApprovalCard.Continue>
            </ApprovalCard.Actions>
          </ApprovalCard.Footer>
        </ApprovalCard>
      </ChatMessage.Body>
    </ChatMessage.Assistant>
  );
}

// ---------- 轮次折叠 ----------
/** 一轮的折叠计划：hide=收起的下标集，at=分割线插入处，key 带会话前缀防串 */
type FoldPlan = { key: string; hide: Set<number>; at: number; tools: number; texts: number };

/**
 * 逐轮计算折叠：user 消息到本轮最后一条 cc 之间的 tool / cc（中间文本）收起，
 * 只留最后一条 cc 当总结；没有 cc 的轮（中断/纯工具）也收工具。
 * 最后一轮仍在跑（turn_active / 流式 / 思考 / running 工具）时不折叠，保持实时可见。
 */
function foldPlans(sid: string, s: SessionState, msgs: Msg[]): FoldPlan[] {
  const lastRunning = !!s.info.turn_active || !!s.streaming || s.thinking != null
    || msgs.some((m) => m.kind === "tool" && m.run);
  const plans: FoldPlan[] = [];
  // 各轮边界：user 下标（-1 开头的散段跳过——没有锚点不好归轮）
  const anchors: number[] = [];
  msgs.forEach((m, i) => { if (m.kind === "user") anchors.push(i); });
  anchors.forEach((anchor, t) => {
    const end0 = t + 1 < anchors.length ? anchors[t + 1] : msgs.length;
    if (t === anchors.length - 1 && lastRunning) return; // 进行中不折
    let lastCc = -1;
    for (let i = end0 - 1; i > anchor; i--) {
      if (msgs[i].kind === "cc") { lastCc = i; break; }
    }
    const end = lastCc >= 0 ? lastCc : end0;
    const hide = new Set<number>();
    let at = -1, tools = 0, texts = 0;
    for (let i = anchor + 1; i < end; i++) {
      const k = msgs[i].kind;
      if (k === "tool" || k === "cc") {
        hide.add(i);
        if (at < 0) at = i;
        if (k === "tool") tools++; else texts++;
      }
    }
    if (!hide.size) return;
    const um = msgs[anchor] as Extract<Msg, { kind: "user" }>;
    plans.push({ key: sid + ":" + (um.mid || "u" + anchor), hide, at, tools, texts });
  });
  return plans;
}

function FoldLine({ plan, open, onClick }: { plan: FoldPlan; open: boolean; onClick: () => void }) {
  const parts: string[] = [];
  if (plan.tools) parts.push(plan.tools + " 个工具");
  if (plan.texts) parts.push(plan.texts + " 条过程文本");
  return (
    <div className="ml-10">
      <Button
        size="sm"
        variant="ghost"
        className="h-7 gap-1.5 px-2 text-[11.5px] text-muted"
        onPress={onClick}
        aria-expanded={open}
      >
        <span className={"inline-flex transition-transform " + (open ? "rotate-90" : "")}>
          <IconChevron size={11} />
        </span>
        {open ? "收起中间过程" : "已折叠 " + parts.join(" · ")}
      </Button>
    </div>
  );
}

function msgKey(m: Msg, i: number): string {
  if (m.kind === "ask") return "ask:" + m.ask.ask_id;
  if (m.kind === "sys" || m.kind === "stat") return "i" + i;
  return m.mid || "i" + i;
}

export default function ChatView() {
  const st = useStore();
  const sid = st.current;
  const s = sid ? st.sessions.get(sid) : undefined;
  const boxRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  /** 已点开的轮次 key 集（默认全部收起） */
  const [openFolds, setOpenFolds] = useState<ReadonlySet<string>>(new Set());

  const onScroll = () => {
    const el = boxRef.current;
    if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  useEffect(() => {
    const el = boxRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  });

  if (!s) return null;
  const msgs = s.msgs;
  const quiet = !msgs.length && !s.streaming && s.thinking == null;

  // 组装渲染块：折叠线 / 连续工具行聚成一组 / 其余单条
  const plans = foldPlans(sid || "", s, msgs);
  const planAt = new Map<number, FoldPlan>();
  const hideOf = new Map<number, FoldPlan>();
  plans.forEach((p) => {
    planAt.set(p.at, p);
    p.hide.forEach((i) => hideOf.set(i, p));
  });
  const toggle = (key: string) => setOpenFolds((prev) => {
    const n = new Set(prev);
    if (n.has(key)) n.delete(key); else n.add(key);
    return n;
  });

  type Block =
    | { t: "msg"; m: Msg; key: string }
    | { t: "fold"; p: FoldPlan; key: string; open: boolean }
    | { t: "tools"; ms: Extract<Msg, { kind: "tool" }>[]; key: string };
  const blocks: Block[] = [];
  let cluster: Extract<Msg, { kind: "tool" }>[] = [];
  const flush = () => {
    if (cluster.length) { blocks.push({ t: "tools", ms: cluster, key: "g" + blocks.length }); cluster = []; }
  };
  msgs.forEach((m, i) => {
    const p = planAt.get(i);
    if (p) {
      flush();
      blocks.push({ t: "fold", p, key: "fold:" + p.key, open: openFolds.has(p.key) });
    }
    const hp = hideOf.get(i);
    if (hp && !openFolds.has(hp.key)) return; // 已折叠：跳过
    if (m.kind === "tool") { cluster.push(m); return; }
    flush();
    blocks.push({ t: "msg", m, key: msgKey(m, i) });
  });
  flush();

  return (
    <div className="cws-scroll min-h-0 flex-1 overflow-y-auto px-4 pt-6 pb-3 sm:px-6" ref={boxRef} onScroll={onScroll}>
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4">
        {quiet && (
          <EmptyState size="sm" className="py-[10vh]">
            <EmptyState.Header>
              <EmptyState.Title className="text-[13px] font-normal text-muted">输入消息开始对话</EmptyState.Title>
            </EmptyState.Header>
          </EmptyState>
        )}
        {blocks.map((b) => {
          if (b.t === "fold") return <FoldLine key={b.key} plan={b.p} open={b.open} onClick={() => toggle(b.p.key)} />;
          if (b.t === "tools") {
            return (
              <div className="ml-10 flex min-w-0 flex-col gap-0.5" key={b.key}>
                {b.ms.map((m, i) => <ToolLine key={m.mid || "i" + i} m={m} />)}
              </div>
            );
          }
          return <MsgItem key={b.key} m={b.m} />;
        })}
        {s.streaming ? (
          <ChatMessage.Assistant>
            <ChatMessage.Avatar alt="助手" fallback="C" className="bg-accent/12 text-accent" />
            <ChatMessage.Body>
              <ChatMessage.Content>
                <div className="md" dangerouslySetInnerHTML={{ __html: md(s.streaming) }} />
              </ChatMessage.Content>
            </ChatMessage.Body>
          </ChatMessage.Assistant>
        ) : null}
        {s.thinking != null ? (
          <ChatMessage.Assistant>
            <ChatMessage.Avatar alt="助手" fallback="C" className="bg-accent/12 text-accent" />
            <ChatMessage.Body>
              <div className="flex items-center gap-2 py-0.5 text-[12.5px] text-muted">
                <Spinner size="sm" color="current" />
                思考中 · {s.thinking} tokens
              </div>
            </ChatMessage.Body>
          </ChatMessage.Assistant>
        ) : null}
      </div>
    </div>
  );
}
