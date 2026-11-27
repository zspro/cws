// App.tsx —— 壳：启动画面 / 登录 / 主布局 / 模态路由。
// 布局与视觉语言用 HeroUI + Tailwind 重写，功能对齐 cws 桥协议。
import { useEffect, useState } from "react";
import { Button, Card, Input } from "@heroui/react";
import { store, useStore } from "./store";
import Sidebar from "./components/Sidebar";
import ChatHead from "./components/ChatHead";
import ChatView from "./components/ChatView";
import Composer from "./components/Composer";
import Toasts from "./components/Toasts";
import { BackendsPanel, ChannelsPanel, NewSessionPanel, ProjectPanel, RemarkPanel } from "./components/Panels";
import KxView from "./components/KxView";
import TermView from "./components/TermView";
import UpdatePanel from "./components/UpdatePanel";

function Splash({ out }: { out: boolean }) {
  return (
    <div
      className={
        "fixed inset-0 z-50 grid place-items-center bg-background transition-opacity duration-500 "
        + (out ? "pointer-events-none opacity-0" : "opacity-100")
      }
    >
      <div className="text-center">
        <div
          className="mb-6 font-serif text-[clamp(24px,4.5vw,36px)] font-semibold tracking-[0.12em]"
          style={{ animation: "cws-fade-up 1.2s cubic-bezier(.16,1,.3,1) .25s both" }}
        >
          cws
        </div>
        <div
          className="mt-4 text-[12px] uppercase tracking-[0.4em] text-muted"
          style={{ animation: "cws-fade-up 1.2s cubic-bezier(.16,1,.3,1) .5s both" }}
        >
          Console · 多会话桥
        </div>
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
          <h2 className="text-lg font-semibold tracking-tight">cws 控制台</h2>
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

function Main() {
  const st = useStore();
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("cws_sidebar") === "collapsed");

  const toggleNav = () => {
    // 与 Tailwind 的 md（768px）对齐：max-md 区间走抽屉，其余折叠侧栏
    if (window.matchMedia("(max-width: 767px)").matches) setDrawer((v) => !v);
    else {
      setCollapsed((v) => {
        localStorage.setItem("cws_sidebar", v ? "open" : "collapsed");
        return !v;
      });
    }
  };

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      {drawer ? (
        <div
          className="fixed inset-0 z-[35] bg-foreground/35 md:hidden"
          onClick={() => setDrawer(false)}
        />
      ) : null}
      <div
        className={
          "z-40 shrink-0 overflow-hidden bg-surface-secondary transition-[transform,width] duration-300 "
          + "max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:w-[min(320px,86vw)] max-md:shadow-overlay "
          + (drawer ? "max-md:translate-x-0" : "max-md:-translate-x-full")
          + (collapsed ? " md:w-0" : " md:w-[250px]")
        }
      >
        <Sidebar onNavigate={() => setDrawer(false)} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <ChatHead onNav={toggleNav} />
        {st.view === "kx" ? (
          <KxView />
        ) : st.current ? (
          st.sessions.get(st.current)?.info.backend === "codebuddy-tui" ? (
            <TermView sid={st.current} />
          ) : (
            <>
              <ChatView />
              <Composer />
            </>
          )
        ) : (
          <div className="cws-scroll flex-1 overflow-y-auto">
            <div className="mx-auto flex max-w-xl flex-col items-center px-6 pt-[18vh] text-center">
              <div className="mb-4 text-[11px] uppercase tracking-[0.35em] text-muted">CWS CONSOLE</div>
              <h1 className="mb-5 font-serif text-[clamp(26px,5vw,38px)] font-semibold tracking-tight">
                今天聊点什么？
              </h1>
              <p className="mb-7 text-[13.5px] leading-relaxed text-muted">
                claude / codex / codebuddy / codebuddy-tui / openclaw 五后端 · 权限审批 · 渠道统一管理
              </p>
              <Button variant="primary" onPress={() => store.setModal("new")}>
                ＋ 新建会话
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const st = useStore();
  const [splashOut, setSplashOut] = useState(false);
  const [splashGone, setSplashGone] = useState(false);

  useEffect(() => {
    store.boot();
    const t1 = setTimeout(() => setSplashOut(true), 2400);
    const t2 = setTimeout(() => setSplashGone(true), 3000);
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
      <Toasts />
    </>
  );
}
