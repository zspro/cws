// UpdatePanel.tsx —— GitHub 自更新面板：检查远端 / 查看落后提交 / 一键拉取。
import { Button, ScrollShadow } from "@heroui/react";
import { store, useStore } from "../store";
import { Shell } from "./Panels";

export default function UpdatePanel() {
  const st = useStore();
  const u = st.update;

  return (
    <Shell title="系统更新" onClose={() => store.setModal(null)} wide>
      <div className="font-mono text-[12px] text-muted">
        分支 {u.branch || "—"} · 本地 {u.current || "…"} → 远端 {u.remote || "…"}
      </div>
      {u.error ? <div className="text-[12.5px] leading-relaxed text-danger">{u.error}</div> : null}
      {u.behind > 0 ? (
        <>
          <div className="text-[12.5px] text-muted">落后 {u.behind} 个提交，拉取后：</div>
          <ScrollShadow className="flex max-h-[240px] flex-col gap-1 rounded-lg border border-separator bg-surface-secondary/50 p-2.5">
            {u.commits.map((c) => <div className="font-mono text-[11.5px]" key={c}>{c}</div>)}
          </ScrollShadow>
        </>
      ) : u.lastCheck ? (
        <div className="text-[12.5px] text-muted">已是最新（{new Date(u.lastCheck).toLocaleTimeString()} 检查过）。</div>
      ) : (
        <div className="text-[12.5px] text-muted">还没有检查结果。</div>
      )}
      {u.dirty.length ? (
        <div className="text-[12.5px] text-muted">本地改动（拉取时 autostash 自动保住）：{u.dirty.join("、")}</div>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" isDisabled={u.checking} onPress={() => store.checkUpdate()}>
          {u.checking ? "检查中…" : "检查更新"}
        </Button>
        <Button size="sm" variant="primary" isDisabled={u.applying || !u.behind} onPress={() => store.applyUpdate()}>
          {u.applying ? "拉取中…" : "拉取更新"}
        </Button>
      </div>
      <p className="text-[12px] leading-relaxed text-muted">
        前端产物随仓库走，拉取后刷新页面即生效；src/ 后端代码改动需重启 node 进程。已连接时每 30 分钟自动检查一次，有新版本侧栏会出现红点。
      </p>
    </Shell>
  );
}
