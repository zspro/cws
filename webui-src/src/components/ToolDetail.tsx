/** ToolDetail.tsx —— 工具调用详情渲染：按工具语义把 detail 变成
 *  「终端命令 + 输出」「代码高亮」「编辑 diff」，而不是一大坨 JSON。
 *  高亮走 Pro CodeBlock（shiki）；detail 来自服务端 tool_activity
 *  （util.detailOf）：Bash 是命令行字符串、REPL/Write 是代码字符串、
 *  其余是 input 的 JSON。 */
import { CodeBlock } from "@heroui-pro/react/code-block";

function tryJson(s: string): Record<string, unknown> | null {
  const t = s.trim();
  if (!t.startsWith("{")) return null;
  try {
    const v = JSON.parse(t);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}

function asStr(v: unknown): string { return typeof v === "string" ? v : ""; }

/** 详情摘要（折叠状态也要显示，如 +12 −3） */
export function detailSummary(name: string, detail?: string): string {
  if (!detail) return "";
  const o = tryJson(detail);
  const n = name.toLowerCase();
  if (o && (n.includes("edit") || o.old_string !== undefined || o.new_string !== undefined)) {
    const minus = asStr(o.old_string).split("\n").filter((x) => x !== "").length;
    const plus = asStr(o.new_string).split("\n").filter((x) => x !== "").length;
    return "+" + plus + " −" + minus;
  }
  if (o && n.includes("write") && asStr(o.content)) {
    return asStr(o.content).split("\n").length + " 行";
  }
  return "";
}

function DiffView({ code, sign }: { code: string; sign: "-" | "+" }) {
  return (
    <div className="font-mono text-[11.5px] leading-relaxed">
      {code.split("\n").map((ln, i) => (
        <div key={i} className={"flex gap-1.5 px-2 " + (sign === "-" ? "td-del" : "td-add")}>
          <span className="w-2 shrink-0 select-none opacity-60">{sign}</span>
          <span className="min-w-0 whitespace-pre-wrap break-words">{ln || " "}</span>
        </div>
      ))}
    </div>
  );
}

export default function ToolDetail({ name, detail }: { name: string; detail: string }) {
  const n = name.toLowerCase();
  const o = tryJson(detail);
  const wrapCls = "flex flex-col overflow-hidden rounded-lg border border-separator bg-surface-secondary/50";
  const headCls = "border-b border-separator px-2.5 py-1.5 font-mono text-[11px] text-muted";

  // 编辑类：old_string / new_string → 红绿 diff
  if (o && (o.old_string !== undefined || o.new_string !== undefined)) {
    const file = asStr(o.file_path) || asStr(o.path) || "";
    return (
      <div className={wrapCls}>
        {file ? <div className={headCls}>{file}</div> : null}
        <div className="py-1.5">
          <DiffView code={asStr(o.old_string)} sign="-" />
          <DiffView code={asStr(o.new_string)} sign="+" />
        </div>
      </div>
    );
  }

  // 写文件：内容高亮 + 复制
  if (o && n.includes("write") && asStr(o.content)) {
    const file = asStr(o.file_path) || asStr(o.path) || "";
    const content = asStr(o.content);
    return (
      <CodeBlock className={wrapCls}>
        <CodeBlock.Header className={headCls}>
          <span>{file || "写入"} · {content.split("\n").length} 行</span>
          <CodeBlock.CopyButton code={content} />
        </CodeBlock.Header>
        <CodeBlock.Code code={content} language="typescript" />
      </CodeBlock>
    );
  }

  // Bash / Shell：终端样式
  if (n.includes("bash") || n.includes("shell") || (o && typeof o.command === "string")) {
    const cmd = o ? asStr(o.command) : detail;
    return (
      <CodeBlock className="rounded-lg border border-separator bg-surface-secondary/50">
        <CodeBlock.Header className="border-b border-separator px-2.5 py-1.5 font-mono text-[11px] text-muted">
          <span className="select-none text-accent">$</span>
          <CodeBlock.CopyButton code={cmd} />
        </CodeBlock.Header>
        <CodeBlock.Code code={cmd} language="shell" />
      </CodeBlock>
    );
  }

  // REPL / 代码 / JSON 兜底：shiki 高亮
  const lang = n.includes("repl") || n.includes("script") ? "typescript" : o ? "json" : "plaintext";
  return (
    <CodeBlock className="rounded-lg border border-separator bg-surface-secondary/50">
      <CodeBlock.Code code={detail} language={lang} />
    </CodeBlock>
  );
}
