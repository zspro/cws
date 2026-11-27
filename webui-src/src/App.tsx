// App.tsx —— 壳：启动画面 / 登录 / 主布局 / 模态路由。
// 布局与视觉语言用 HeroUI + Tailwind 重写，功能对齐 cws 桥协议。
import { useEffect, useState } from "react";
import { Button, Card, Input, Toast } from "@heroui/react";
import { Sidebar } from "@heroui-pro/react/sidebar";
import { EmptyState } from "@heroui-pro/react/empty-state";
import { store, useStore } from "./store";
import { DeskSidebar, MobileSidebar } from "./components/Sidebar";
import ChatHead from "./components/ChatHead";
import ChatView from "./components/ChatView";
import Composer from "./components/Composer";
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
            <div className="mx-auto w-full max-w-xl px-6 pt-[16vh]">
              <EmptyState>
                <EmptyState.Header>
                  <EmptyState.Title className="font-serif text-[clamp(26px,5vw,38px)] font-semibold tracking-tight">
                    今天聊点什么？
                  </EmptyState.Title>
                  <EmptyState.Description className="text-[13.5px] leading-relaxed">
                    claude / codex / codebuddy / codebuddy-tui / openclaw 五后端 · 权限审批 · 渠道统一管理
                  </EmptyState.Description>
                </EmptyState.Header>
                <EmptyState.Content>
                  <Button variant="primary" onPress={() => store.setModal("new")}>
                    ＋ 新建会话
                  </Button>
                </EmptyState.Content>
              </EmptyState>
            </div>
          </div>
        )}
      </Sidebar.Main>
    </Sidebar.Provider>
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
      <Toast.Provider placement="bottom end" maxVisibleToasts={3} />
    </>
  );
}
