// WbsView.tsx —— 内置 workbuddy-switch 面板：同源 iframe 挂 /wbs/（仓库 wbs/ 的构建产物，
// HashRouter + /wbs/api 前缀，见 scripts/build-wbs.mjs）。挂载前先把 cws 主题写进上游的
// localStorage 键，深浅色跟着 cws 走；API 走 /wbs/api/* 的 HttpOnly Cookie 鉴权（src/wbs.js）。
// 面板内切 CodeBuddy CLI 账号会杀掉本机所有 codebuddy CLI 进程（含 cws 会话）——这是上游行为。
import { useEffect, useState } from "react";
import { Button } from "@heroui/react";
import { getTheme, store, useStore } from "../store";
import { WBS_ERROR_HINT, WbsError, type WbsErrorKind } from "../wbs";
import { IconExternal, IconSync } from "../icons";

const THEME_KEY = "wb-switch.theme";

type Phase =
  | { kind: "loading" }
  | { kind: "ready"; key: number }
  | { kind: "error"; err: WbsErrorKind; msg: string };

const mismatch = (ui: string, server: string) =>
  store.toast(`内置面板 v${ui} 与 workbuddy-switch v${server} 版本不一致，面板可能落后`, "err");

export default function WbsView() {
  const st = useStore();
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const theme = getTheme();

  /** 换 Cookie + 查版本：服务在跑才挂 iframe，否则显示原因 */
  const enter = (alive = () => true) => {
    setPhase({ kind: "loading" });
    store.enterWbs().then((s) => {
      if (!alive()) return;
      if (!s.server) { setPhase({ kind: "error", err: "down", msg: WBS_ERROR_HINT.down }); return; }
      if (s.ui && s.ui !== s.server) mismatch(s.ui, s.server);
      setPhase({ kind: "ready", key: Date.now() });
    }).catch((e) => {
      if (!alive()) return;
      setPhase({
        kind: "error",
        err: e instanceof WbsError ? e.kind : "network",
        msg: e instanceof WbsError ? e.message : String(e),
      });
    });
  };

  useEffect(() => {
    let alive = true;
    enter(() => alive);
    return () => { alive = false; };
  }, []);

  // 每次渲染后同步主题（切深浅色时 store.touch 会触发重渲染）；iframe 以主题为 key，
  // 上游只在启动时读这个键，所以靠重挂载换肤
  useEffect(() => { localStorage.setItem(THEME_KEY, theme); }, [theme]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface-secondary">
      {phase.kind === "ready" ? (
        <iframe
          key={phase.key + ":" + theme}
          src="/wbs/"
          title="账号与积分"
          className="h-full w-full border-0"
        />
      ) : (
        <div className="grid flex-1 place-items-center px-6 pb-16">
          <div className="w-full max-w-[420px] rounded-xl border border-separator bg-surface p-6 text-center">
            {phase.kind === "loading" ? (
              <>
                <div className="mx-auto mb-3 size-5 animate-spin text-muted"><IconSync /></div>
                <div className="text-[13.5px] text-muted">正在连接 workbuddy-switch…</div>
              </>
            ) : (
              <>
                <div className="text-[15px] font-semibold">账号面板打不开</div>
                <div className="mt-2 text-[13px] leading-relaxed text-muted">
                  {phase.msg}
                  {phase.err === "not_deployed" ? (
                    <span className="mt-2 block font-mono text-[12px] text-foreground/80">systemctl restart cws</span>
                  ) : null}
                </div>
                <div className="mt-5 flex justify-center gap-2">
                  <Button size="sm" variant="secondary" onPress={() => enter()}>
                    <IconSync size={13} /> 重试
                  </Button>
                  {st.wbs.ui ? (
                    <Button size="sm" variant="ghost" className="text-muted" onPress={() => store.openWbsWindow()}>
                      <IconExternal size={13} /> 新窗口打开
                    </Button>
                  ) : null}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
