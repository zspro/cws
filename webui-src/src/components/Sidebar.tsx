// Sidebar.tsx —— 项目 → 会话两级侧栏（一个工作目录可挂多个会话）
// 结构走 Pro Sidebar：Header / Group+GroupLabel / Menu+MenuItem / MenuActions / Footer；
// 移动端由 Sidebar.Mobile 的 Sheet 承载（同内容渲染两遍）。
import { Button, Chip } from "@heroui/react";
import { Sidebar } from "@heroui-pro/react/sidebar";
import type { Key } from "react";
import { useState } from "react";
import { BACKEND_LETTER, store, useStore } from "../store";
import type { Project, SessionState } from "../types";
import { ConfirmDialog } from "./Panels";
import { IconGear, IconNote, IconPlus, IconStack, IconSync, IconTrash, IconWatch } from "../icons";

function sortedSessions(map: Map<string, SessionState>): SessionState[] {
  return Array.from(map.values()).sort((a, b) =>
    (b.info.last_msg_ts || b.info.created_at || 0) - (a.info.last_msg_ts || a.info.created_at || 0));
}

function SessItem({ s, cur }: { s: SessionState; cur: string | null }) {
  const { info } = s;
  const letter = BACKEND_LETTER[info.backend] || "C";
  const title = info.remark || info.title || "会话 " + info.session_id.slice(0, 12);
  const meta = (info.model || info.channel || info.backend)
    + (info.closed ? " · 已关闭" : info.lazy ? " · 待唤醒" : "");
  const [delOpen, setDelOpen] = useState(false);
  return (
    <Sidebar.MenuItem
      id={"chat:" + info.session_id}
      textValue={title}
      isCurrent={info.session_id === cur}
      className="rounded-xl"
    >
      <Sidebar.MenuIcon>
        <span
          className={
            "grid size-5 place-items-center rounded-md text-[10px] font-semibold "
            + (info.backend === "openclaw"
              ? "bg-[color-mix(in_oklab,var(--accent)_18%,transparent)] text-accent"
              : "bg-foreground/8 text-muted")
          }
        >
          {letter}
        </span>
      </Sidebar.MenuIcon>
      <Sidebar.MenuLabel>
        <span className="flex min-w-0 flex-1 flex-col items-start gap-0">
          <span className="flex w-full min-w-0 items-center gap-1">
            {info.remark ? <IconNote size={11} className="shrink-0 text-muted" /> : null}
            <span className="sidebar__menu-label-text">{title}</span>
          </span>
          <span className="w-full truncate text-[11px] font-normal leading-4 text-muted">{meta}</span>
        </span>
      </Sidebar.MenuLabel>
      {info.queued ? (
        <Sidebar.MenuChip>
          <Chip size="sm" variant="soft" color="accent" className="h-4 px-1.5 text-[10px]">
            排队 #{info.queue_position ?? "…"}
          </Chip>
        </Sidebar.MenuChip>
      ) : info.turn_active ? (
        <Sidebar.MenuChip>
          <Chip size="sm" variant="soft" color="warning" className="h-4 px-1.5 text-[10px]">运行中</Chip>
        </Sidebar.MenuChip>
      ) : null}
      <Sidebar.MenuActions className="ml-auto">
        <Sidebar.MenuAction
          aria-label="备注"
          onPress={() => store.setModal({ kind: "remark", sid: info.session_id })}
        >
          <IconNote size={13} />
        </Sidebar.MenuAction>
        <Sidebar.MenuAction
          aria-label="删除会话"
          className="hover:text-danger"
          onPress={() => setDelOpen(true)}
        >
          <IconTrash size={13} />
        </Sidebar.MenuAction>
      </Sidebar.MenuActions>
      <ConfirmDialog
        open={delOpen}
        onOpenChange={setDelOpen}
        title={"删除会话 " + info.session_id + "？"}
        body="服务端记录一并清除。"
        confirmLabel="删除"
        onConfirm={() => store.dropSession(info.session_id)}
      />
    </Sidebar.MenuItem>
  );
}

/** 侧栏正文：桌面与移动 Sheet 共用一份 */
function NavBody() {
  const st = useStore();
  const items = sortedSessions(st.sessions);
  const projects: Project[] = st.projects || [];
  const ids = new Set(projects.map((p) => p.id));
  const groups = projects.map((p) => ({ project: p, list: items.filter((s) => s.info.project === p.id) }));
  const loose = items.filter((s) => !s.info.project || !ids.has(s.info.project));

  const onAction = (key: Key) => {
    const k = String(key);
    if (k.startsWith("chat:")) store.openChat(k.slice(5));
    else if (k.startsWith("new:")) { store.setNewProject(k.slice(4)); store.setModal("new"); }
    else if (k === "panel:backends") { store.send("backends.list"); store.setModal("backends"); }
    else if (k === "panel:channels") { store.send("channels.list"); store.setModal("channels"); }
    else if (k === "panel:update") { store.checkUpdate(); store.setModal("update"); }
  };

  return (
    <>
      <Sidebar.Content>
        {groups.map(({ project, list }) => (
          <Sidebar.Group key={project.id}>
            <Sidebar.GroupLabel className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 flex-1 truncate" title={project.path}>{project.name}</span>
              <span className="shrink-0 text-[11px] font-normal tabular-nums">{list.length || ""}</span>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label="项目设置"
                className="size-6 min-w-0 text-muted"
                onPress={() => store.setModal({ kind: "project", project })}
              >
                <IconGear size={13} />
              </Button>
            </Sidebar.GroupLabel>
            <Sidebar.Menu aria-label={project.name} onAction={onAction}>
              <Sidebar.MenuItem id={"new:" + project.id} textValue="新建任务" className="rounded-xl text-muted">
                <Sidebar.MenuIcon><IconPlus size={14} /></Sidebar.MenuIcon>
                <Sidebar.MenuLabel>新建任务</Sidebar.MenuLabel>
              </Sidebar.MenuItem>
              {list.map((s) => <SessItem key={s.info.session_id} s={s} cur={st.current} />)}
            </Sidebar.Menu>
          </Sidebar.Group>
        ))}
        {!groups.length && (
          <Sidebar.Group>
            <div className="px-2 py-3 text-[12px] leading-relaxed text-muted">
              还没有项目 · 点上面「＋ 新建项目」
            </div>
          </Sidebar.Group>
        )}
        {loose.length > 0 && (
          <Sidebar.Group>
            <Sidebar.GroupLabel>未分类</Sidebar.GroupLabel>
            <Sidebar.Menu aria-label="未分类" onAction={onAction}>
              {loose.map((s) => <SessItem key={s.info.session_id} s={s} cur={st.current} />)}
            </Sidebar.Menu>
          </Sidebar.Group>
        )}
      </Sidebar.Content>

      <Sidebar.Footer>
        <Sidebar.Menu aria-label="系统" onAction={onAction}>
          <Sidebar.MenuItem id="panel:backends" textValue="后端与网关" className="rounded-xl text-muted">
            <Sidebar.MenuIcon><IconStack size={15} /></Sidebar.MenuIcon>
            <Sidebar.MenuLabel>后端与网关</Sidebar.MenuLabel>
          </Sidebar.MenuItem>
          <Sidebar.MenuItem id="panel:channels" textValue="上游渠道与模型" className="rounded-xl text-muted">
            <Sidebar.MenuIcon><IconGear size={15} /></Sidebar.MenuIcon>
            <Sidebar.MenuLabel>上游渠道与模型</Sidebar.MenuLabel>
          </Sidebar.MenuItem>
          <Sidebar.MenuItem id="panel:update" textValue="系统更新" className="rounded-xl text-muted">
            <Sidebar.MenuIcon><IconSync size={15} /></Sidebar.MenuIcon>
            <Sidebar.MenuLabel>系统更新</Sidebar.MenuLabel>
            {st.update.behind > 0 ? (
              <Sidebar.MenuChip>
                <span className="size-2 rounded-full bg-danger" title={"落后 " + st.update.behind + " 个提交"} />
              </Sidebar.MenuChip>
            ) : null}
          </Sidebar.MenuItem>
        </Sidebar.Menu>
      </Sidebar.Footer>
    </>
  );
}

/** 卡西入口 + 新建项目（Header 两份共用） */
function NavHeader() {
  const st = useStore();
  return (
    <Sidebar.Header>
      <Button
        fullWidth
        variant="ghost"
        className={
          "justify-start gap-2.5 rounded-xl px-2 py-2 text-left font-normal "
          + (st.view === "kx" ? "bg-accent/12" : "")
        }
        onPress={() => store.setView("kx")}
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent/12 text-accent">
          <IconWatch size={16} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-[13px] font-semibold">卡西</span>
          <span className="truncate text-[11px] font-normal text-muted">桥管理助手 · 自动运维</span>
        </span>
      </Button>
      <Button size="sm" variant="primary" fullWidth onPress={() => store.setModal({ kind: "project" })}>
        ＋ 新建项目
      </Button>
    </Sidebar.Header>
  );
}

/** 桌面侧栏 */
export function DeskSidebar() {
  return (
    <Sidebar>
      <NavHeader />
      <NavBody />
    </Sidebar>
  );
}

/** 移动端抽屉（Provider 在 <48rem 时改用 Sheet 承载） */
export function MobileSidebar() {
  return (
    <Sidebar.Mobile>
      <NavHeader />
      <NavBody />
    </Sidebar.Mobile>
  );
}
