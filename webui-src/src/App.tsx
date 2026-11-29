// App.tsx —— 壳：启动画面 / 登录 / 主布局 / 模态路由。
// 布局与视觉语言用 HeroUI + Tailwind 重写，功能对齐 cws 桥协议。
import { useEffect, useState } from "react";
import { Button, Card, Input, Toast } from "@heroui/react";
import { Sidebar } from "@heroui-pro/react/sidebar";
import { getTheme, store, useStore } from "./store";
import { DeskSidebar, MobileSidebar } from "./components/Sidebar";
import ChatHead from "./components/ChatHead";
import ChatView from "./components/ChatView";
import Composer from "./components/Composer";
import { BackendsPanel, ChannelsPanel, NewSessionPanel, ProjectPanel, RemarkPanel } from "./components/Panels";
import KxView from "./components/KxView";
import WbsView from "./components/WbsView";
import TermView from "./components/TermView";
import UpdatePanel from "./components/UpdatePanel";
import { BrandMark } from "./icons";
import { BACKEND_LETTER } from "./store";

function Splash({ out }: { out: boolean }) {
  return (
    <div
      className={
        "fixed inset-0 z-50 grid place-items-center bg-background transition-opacity duration-300 "
        + (out ? "pointer-events-none opacity-0" : "opacity-100")
      }
    >
      <div className="flex items-center gap-3">
        <BrandMark size={34} />
        <span className="text-[20px] font-semibold tracking-tight">cws</span>
      </div>
    </div>
  );
}

function Login() {
  const st = useStore();
  const [token, setToken] = useState(sessionStorage.getItem("cws_token") || "");
  const enter = () => { if (token.trim()) store.login(token.trim()); };
  return (
    <div className="grid min-h-dvh place-items-center bg-background px-6">
      <Card className="w-[min(380px,100%)]">
        <Card.Content className="flex flex-col items-stretch gap-3 p-6 text-center">
          <div className="mb-1 flex items-center justify-center gap-2.5">
            <BrandMark size={28} />
            <span className="text-[18px] font-semibold tracking-tight">cws 控制台</span>
          </div>
          <p className="text-[12.5px] leading-relaxed text-muted">
            多会话桥 · Claude Code / Codex / CodeBuddy / OpenClaw
          </p>
          <Input
            type="password"
            autoFocus
            placeholder="访问 Token"
            className="h-10"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") enter(); }}
          />
          <Button variant="primary" fullWidth isDisabled={!token.trim()} onPress={enter}>
            进入控制台
          </Button>
          {st.loginErr ? <div className="text-[12.5px] text-danger">{st.loginErr}</div> : null}
        </Card.Content>
      </Card>
    </div>
  );
}

function ago(ts?: number): string {
  if (!ts) return "";
  const d = Date.now() / 1000 - ts;
  if (d < 60) return "刚刚";
  if (d < 3600) return Math.floor(d / 60) + " 分钟前";
  if (d < 86400) return Math.floor(d / 3600) + " 小时前";
  return Math.floor(d / 86400) + " 天前";
}

/** 首页：没有打开会话时的落地——一句话说清这是什么，下面直接给最近的会话 */
function Home() {
  const st = useStore();
  const recent = Array.from(st.sessions.values())
    .filter((s) => s.info.title || s.msgs.length)
    .sort((a, b) => (b.info.last_msg_ts || b.info.created_at || 0) - (a.info.last_msg_ts || a.info.created_at || 0))
    .slice(0, 6);
  return (
    <div className="cws-scroll flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[620px] px-6 pt-[11vh] pb-12">
        <div className="mb-8 flex items-center gap-3">
          <BrandMark size={30} />
          <span className="text-[13px] font-medium tracking-wide text-muted">多会话桥控制台</span>
        </div>
        <h1 className="text-[clamp(24px,4vw,32px)] font-semibold leading-tight tracking-tight">
          开一个会话，或接着上次的
        </h1>
        <p className="mt-3 text-[14px] leading-relaxed text-muted">
          每个会话有自己的工作目录和一段对话；claude / codex / codebuddy / openclaw 后端都在这里管。
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <Button variant="primary" onPress={() => store.setModal("new")}>
            新建会话
          </Button>
          <Button variant="secondary" onPress={() => store.setModal({ kind: "project" })}>
            新建项目
          </Button>
        </div>

        {recent.length > 0 && (
          <div className="mt-10">
            <div className="mb-2 text-[12px] font-medium text-muted">最近会话</div>
            <div className="flex flex-col">
              {recent.map((s) => (
                <button
                  key={s.info.session_id}
                  type="button"
                  onClick={() => store.openChat(s.info.session_id)}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-surface-secondary"
                >
                  <span className={"dot " + (s.info.turn_active ? "dot-run" : s.info.closed || !s.info.alive ? "dot-off" : "")} />
                  <span className="min-w-0 flex-1 truncate text-[14px] text-foreground">
                    {s.info.remark || s.info.title || "会话 " + s.info.session_id.slice(0, 12)}
                  </span>
                  <span className="shrink-0 font-mono text-[11.5px] text-muted">
                    {(BACKEND_LETTER[s.info.backend] || "?") + " · " + (s.info.model || s.info.backend)}
                  </span>
                  <span className="w-16 shrink-0 text-right text-[12px] tabular-nums text-muted">
                    {ago(s.info.last_msg_ts || s.info.created_at)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Main() {
  const st = useStore();
  const [open, setOpen] = useState(() => localStorage.getItem("cws_sidebar") !== "collapsed");

  return (
    <Sidebar.Provider
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        localStorage.setItem("cws_sidebar", v ? "open" : "collapsed");
      }}
      collapsible="offcanvas"
      toggleShortcut={false}
      className="h-dvh w-full overflow-hidden bg-background text-foreground"
    >
      <DeskSidebar />
      <MobileSidebar />
      <Sidebar.Main className="h-dvh min-h-0 overflow-hidden">
        <ChatHead />
        {st.view === "kx" ? (
          <KxView />
        ) : st.view === "wbs" ? (
          <WbsView />
        ) : st.current ? (
          st.sessions.get(st.current)?.info.backend === "codebuddy-tui" ? (
            <TermView sid={st.current} />
          ) : (
            // key 到会话：切会话时输入框里没发出的草稿和待发图片不跟着串过去
            <ChatShell key={st.current} />
          )
        ) : (
          <Home />
        )}
      </Sidebar.Main>
    </Sidebar.Provider>
  );
}

function ChatShell() {
  return (
    <>
      <ChatView />
      <Composer />
    </>
  );
}

export default function App() {
  const st = useStore();
  const [splashOut, setSplashOut] = useState(false);
  const [splashGone, setSplashGone] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", getTheme() === "dark");
    document.documentElement.classList.toggle("light", getTheme() !== "dark");
    store.boot();
    const t1 = setTimeout(() => setSplashOut(true), 450);
    const t2 = setTimeout(() => setSplashGone(true), 850);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, []);

  return (
    <>
      {!splashGone && <Splash out={splashOut} />}
      {st.entered ? <Main /> : <Login />}
      {st.modal === "new" && <NewSessionPanel />}
      {st.modal === "channels" && <ChannelsPanel />}
      {st.modal === "backends" && <BackendsPanel />}
      {st.modal === "update" && <UpdatePanel />}
      {(() => {
        const m = st.modal;
        if (m === null || typeof m !== "object") return null;
        if (m.kind === "remark") return <RemarkPanel sid={m.sid} />;
        if (m.kind === "project") return <ProjectPanel project={m.project} />;
        return null;
      })()}
      <Toast.Provider placement="bottom end" maxVisibleToasts={3} />
    </>
  );
}
