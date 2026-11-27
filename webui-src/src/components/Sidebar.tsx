// Sidebar.tsx —— 项目 → 会话两级侧栏（一个工作目录可挂多个会话）
import { Button, Chip } from "@heroui/react";
import { BACKEND_LETTER, store, useStore } from "../store";
import type { Project, SessionState } from "../types";
import { IconGear, IconNote, IconStack, IconSync, IconTrash, IconWatch } from "../icons";

function sortedSessions(map: Map<string, SessionState>): SessionState[] {
  return Array.from(map.values()).sort((a, b) =>
    (b.info.last_msg_ts || b.info.created_at || 0) - (a.info.last_msg_ts || a.info.created_at || 0));
}

function SessRow({ s, cur, onNavigate }: { s: SessionState; cur: string | null; onNavigate?: () => void }) {
  const { info } = s;
  const letter = BACKEND_LETTER[info.backend] || "C";
  const title = info.remark || info.title || "会话 " + info.session_id.slice(0, 12);
  const active = info.session_id === cur;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => { store.openChat(info.session_id); onNavigate?.(); }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); store.openChat(info.session_id); onNavigate?.(); } }}
      className={
        "group cursor-pointer rounded-xl px-2.5 py-2 transition-colors " +
        (active ? "bg-accent/12" : "hover:bg-foreground/5")
      }
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          className={
            "grid size-5 shrink-0 place-items-center rounded-md text-[10px] font-semibold " +
            (info.backend === "openclaw"
              ? "bg-[color-mix(in_oklab,var(--accent)_18%,transparent)] text-accent"
              : "bg-foreground/8 text-muted")
          }
        >
          {letter}
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-1 truncate text-[13px] font-medium">
          {info.remark ? <IconNote size={12} className="shrink-0 text-muted" /> : null}
          <span className="truncate">{title}</span>
        </span>
        {info.queued ? (
          <Chip size="sm" variant="soft" color="accent" className="h-4 px-1.5 text-[10px]">
            排队 #{info.queue_position ?? "…"}
          </Chip>
        ) : info.turn_active ? (
          <Chip size="sm" variant="soft" color="warning" className="h-4 px-1.5 text-[10px]">
            运行中
          </Chip>
        ) : null}
        <span
          className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <Button
            isIconOnly
            size="sm"
            variant="ghost"
            aria-label="备注"
            className="size-6 min-w-0 text-muted"
            onPress={() => store.setModal({ kind: "remark", sid: info.session_id })}
          >
            <IconNote size={13} />
          </Button>
          <Button
            isIconOnly
            size="sm"
            variant="ghost"
            aria-label="删除会话"
            className="size-6 min-w-0 text-muted hover:text-danger"
            onPress={() => { if (confirm("删除会话 " + info.session_id + "？（服务端记录清除）")) store.dropSession(info.session_id); }}
          >
            <IconTrash size={13} />
          </Button>
        </span>
      </div>
      <div className="mt-0.5 truncate pl-[26px] text-[11px] text-muted">
        {info.model || info.channel || info.backend}
        {info.closed ? " · 已关闭" : info.lazy ? " · 待唤醒" : ""}
      </div>
    </div>
  );
}

export default function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const st = useStore();
  const items = sortedSessions(st.sessions);
  const projects: Project[] = st.projects || [];
  const ids = new Set(projects.map((p) => p.id));
  const groups = projects.map((p) => ({ project: p, list: items.filter((s) => s.info.project === p.id) }));
  const loose = items.filter((s) => !s.info.project || !ids.has(s.info.project));

  return (
    <div className="flex h-full w-full flex-col bg-foreground/[0.035]">
      <div className="flex flex-col gap-2 px-3 pt-3 pb-1">
        <button
          onClick={() => { store.setView("kx"); onNavigate?.(); }}
          title="卡西"
          className={
            "flex items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors " +
            (st.view === "kx" ? "bg-accent/12" : "hover:bg-foreground/5")
          }
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent/12 text-accent">
            <IconWatch size={16} />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="text-[13px] font-semibold">卡西</span>
            <span className="truncate text-[11px] text-muted">桥管理助手 · 自动运维</span>
          </span>
        </button>
        <Button size="sm" variant="primary" fullWidth onPress={() => store.setModal({ kind: "project" })}>
          ＋ 新建项目
        </Button>
      </div>

      <div className="cws-scroll flex-1 overflow-y-auto px-2 py-2">
        <div className="px-2 pb-1 text-[11px] font-medium tracking-[0.14em] text-muted uppercase">项目</div>
        {groups.map(({ project, list }) => (
          <div key={project.id} className="mb-1">
            <div className="group flex items-center gap-1.5 px-2 py-1">
              <span className="text-[10px] text-muted">▾</span>
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium" title={project.path}>
                {project.name}
              </span>
              <span className="text-[11px] text-muted">{list.length || ""}</span>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label="项目设置"
                className="size-6 min-w-0 text-muted opacity-0 transition-opacity group-hover:opacity-100 max-md:opacity-100"
                onPress={() => store.setModal({ kind: "project", project })}
              >
                ···
              </Button>
            </div>
            <div
              role="button"
              tabIndex={0}
              onClick={() => { store.setNewProject(project.id); store.setModal("new"); onNavigate?.(); }}
              className="mx-1 mb-0.5 cursor-pointer rounded-lg border border-dashed border-border px-2.5 py-1.5 text-[12px] text-muted transition-colors hover:border-accent/40 hover:text-foreground"
            >
              新建任务
            </div>
            {list.map((s) => <SessRow key={s.info.session_id} s={s} cur={st.current} onNavigate={onNavigate} />)}
          </div>
        ))}
        {!groups.length && (
          <div className="px-2 py-3 text-[12px] leading-relaxed text-muted">
            还没有项目 · 点上面「＋ 新建项目」
          </div>
        )}
        {loose.length > 0 && (
          <div className="mb-1">
            <div className="flex items-center gap-1.5 px-2 py-1">
              <span className="text-[10px] text-muted">·</span>
              <span className="flex-1 text-[12px] font-medium">未分类</span>
            </div>
            {loose.map((s) => <SessRow key={s.info.session_id} s={s} cur={st.current} onNavigate={onNavigate} />)}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-0.5 border-t border-separator p-2">
        <Button
          size="sm"
          variant="ghost"
          fullWidth
          className="justify-start gap-2 text-[12.5px] text-muted"
          onPress={() => { store.send("backends.list"); store.setModal("backends"); }}
        >
          <IconStack size={15} /> 后端与网关
        </Button>
        <Button
          size="sm"
          variant="ghost"
          fullWidth
          className="justify-start gap-2 text-[12.5px] text-muted"
          onPress={() => { store.send("channels.list"); store.setModal("channels"); }}
        >
          <IconGear size={15} /> 上游渠道与模型
        </Button>
        <Button
          size="sm"
          variant="ghost"
          fullWidth
          className="justify-start gap-2 text-[12.5px] text-muted"
          onPress={() => { store.checkUpdate(); store.setModal("update"); }}
        >
          <IconSync size={15} /> 系统更新
          {st.update.behind > 0 ? <span className="ml-auto size-2 rounded-full bg-danger" title={"落后 " + st.update.behind + " 个提交"} /> : null}
        </Button>
      </div>
    </div>
  );
}
