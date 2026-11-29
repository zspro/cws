// store.ts —— 桥协议状态机：所有下行帧在此消化为响应式状态。
// 行为对齐旧版 webui/app.js（水位线增量同步、mid 去重、ask 双类卡片、
// new:echo 创建即打开、applied:false 提示等），并补全后台会话消息留存。

import { useSyncExternalStore } from "react";
import { toast } from "@heroui/react";
import { Api, type Frame } from "./api";
import { ensureWbsSession, maskAccount, wbsGet, WbsError } from "./wbs";
import type {
  AppState, AskFrame, Backend, Channel, ImgAttachment, KxLogEntry, ModalState, SessionInfo,
  SessionState, UpdateState, View,
} from "./types";

export const PERM_OPTIONS: Record<Backend, [string, string][]> = {
  claude: [["default", "默认 · 按需询问"], ["acceptEdits", "接受编辑"], ["bypassPermissions", "完全允许"], ["plan", "只读规划"]],
  codex: [["read-only", "只读"], ["workspace-write", "工作区可写"], ["full-auto", "绕过审批与沙箱"], ["danger-full-access", "完全访问"]],
  codebuddy: [["default", "默认 · 按需询问"], ["acceptEdits", "接受编辑"], ["bypassPermissions", "完全允许"], ["plan", "只读规划"]],
  "codebuddy-tui": [["default", "默认 · 按需询问"], ["acceptEdits", "接受编辑"], ["bypassPermissions", "完全允许"], ["plan", "只读规划"]],
  openclaw: [["read-only", "只读"], ["guarded", "守护"], ["workspace", "工作区"], ["full", "完全"]],
};

export type Theme = "dark" | "light";
export function getTheme(): Theme {
  return localStorage.getItem("cws_theme") === "light" ? "light" : "dark";
}
/** 主题类挂在 <html>：index.html 里有一段同步脚本在首帧前做同样的事，避免闪一下浅色 */
export function setTheme(t: Theme) {
  localStorage.setItem("cws_theme", t);
  document.documentElement.classList.toggle("dark", t === "dark");
  document.documentElement.classList.toggle("light", t !== "dark");
  store.touch();
}

export const BACKEND_LETTER: Record<Backend, string> = { claude: "C", codex: "X", codebuddy: "B", "codebuddy-tui": "T", openclaw: "O" };

/** codebuddy --agent 内置 agent 模式（值来自服务端 backends.agents，这里是展示名） */
export const AGENT_OPTIONS: [string, string][] = [
  ["cli", "标准模式"],
  ["ptc", "PTC 模式"],
  ["minimal", "极简模式"],
  ["create", "创造模式"],
  ["multitask", "多任务模式"],
];

function emptyInfo(sid: string): SessionInfo {
  return {
    session_id: sid, alive: false, turn_active: false, channel: null, model: null,
    backend: "claude", permission_mode: "default", title: "", queued: false,
  };
}

function fmtK(n: number): string {
  return n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n);
}

const listeners = new Set<() => void>();

class Store {
  update: UpdateState = { checking: false, applying: false, branch: "", current: "", remote: "", behind: 0, commits: [], dirty: [], error: "", lastCheck: 0 };

  state: AppState = {
    connected: false,
    entered: false,
    loginErr: "",
    view: "chat",
    sessions: new Map(),
    current: null,
    channels: [],
    defaultChannel: "",
    backends: null,
    projects: [],
    models: [],
    projectsRoot: "",
    modal: null,
    update: this.update,
    kxLog: [],
    wbs: { status: "idle", cli: "", accountCount: 0, ui: "", server: "" },
  };

  api: Api | null = null;
  /** sid -> last mid（跨刷新持久化，键名与旧版一致以继承水位） */
  private marks: Record<string, string> = {};
  /** sid -> Set(mid)，本页面生命周期内去重 */
  private seen = new Map<string, Set<string>>();
  private pendingSid: string | null = null;
  /** echo -> kx.chat 应答回调（一问一答，超时自兜底） */
  private kxWaiters = new Map<string, (f: Frame) => void>();
  /** 自更新巡检定时器（登录一次即可） */
  private updTimer: ReturnType<typeof setInterval> | null = null;
  /** 新建会话的在途请求：echo -> 结算函数（session_ready / session_queued / error / 超时） */
  private pendingNew = new Map<string, { inner: string; outer: string | null; done: (ok: boolean) => void }>();
  private token = "";
  /** 慢车道：独立连接，专门跑耗时动作（git fetch / 上游探测 / spawn CLI） */
  private slow: Api | null = null;
  private slowQueue: { action: string; params: Frame }[] = [];
  private slowEcho = new Set<string>();

  constructor() {
    try { this.marks = JSON.parse(localStorage.getItem("cws_marks") || "{}"); } catch { this.marks = {}; }
  }

  // ---------- 响应式绑定 ----------
  subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
  getSnapshot = () => this.state;

  touch() {
    this.state = { ...this.state };
    listeners.forEach((fn) => fn());
  }

  // ---------- 基础工具 ----------
  /** 通知走 HeroUI 全局队列（Toast.Provider 挂在 App 根部） */
  toast(text: string, kind: "" | "ok" | "err" = "") {
    const opts = { timeout: 5200 };
    if (kind === "ok") toast.success(text, opts);
    else if (kind === "err") toast.danger(text, opts);
    else toast(text, opts);
  }

  sess(sid: string): SessionState {
    let s = this.state.sessions.get(sid);
    if (!s) {
      s = { info: emptyInfo(sid), msgs: [], streaming: "", thinking: null, asked: new Set() };
      this.state.sessions.set(sid, s);
    }
    return s;
  }

  currentSess(): SessionState | null {
    return this.state.current ? this.state.sessions.get(this.state.current) || null : null;
  }

  channelsForBackend(backend: string): Channel[] {
    if (backend === "openclaw") return [];
    return this.state.channels.filter((c) => {
      const p = c.protocol || "auto";
      if (p === "auto") return true;
      if (backend === "codex" || backend === "codebuddy" || backend === "codebuddy-tui") return p !== "anthropic";
      if (backend === "claude") return p !== "openai";
      return false;
    });
  }

  private seenOf(sid: string): Set<string> {
    let set = this.seen.get(sid);
    if (!set) { set = new Set(); this.seen.set(sid, set); }
    return set;
  }

  private markSeen(sid: string, mid?: string) {
    if (!mid) return;
    this.seenOf(sid).add(mid);
    this.marks[sid] = mid;
    try { localStorage.setItem("cws_marks", JSON.stringify(this.marks)); } catch { /* ignore */ }
  }

  send(action: string, params: Frame = {}): string | null {
    return this.api ? this.api.send(action, params) : null;
  }

  /** 慢动作走独立连接：服务端把同一连接的上行帧串行路由，git fetch（最长 45s）、
   *  上游探测、spawn CLI 排在前面时，后面的 new_session / send 全部干等——
   *  表现就是「点创建没反应」。这条连接不带 session_id，不会把会话抢绑过去；
   *  只放行 echo 对得上在途请求的应答帧，广播原样丢弃。 */
  sendSlow(action: string, params: Frame = {}) {
    this.slowQueue.push({ action, params });
    if (!this.slow) {
      this.slow = new Api(
        (f) => this.onSlowFrame(f),
        (connected) => { if (connected) this.flushSlow(); },
      );
      this.slow.connect(this.token);
    } else {
      this.flushSlow();
    }
  }

  private flushSlow() {
    const api = this.slow;
    if (!api || !api.ready) return;
    // 被同秒内新请求顶替的旧巡检就不重发了
    while (this.slowQueue.length) {
      const { action, params } = this.slowQueue.shift()!;
      const echo = api.send(action, params);
      if (!echo) { this.slowQueue.unshift({ action, params }); return; }
      this.slowEcho.add(echo);
      setTimeout(() => {
        this.slowEcho.delete(echo);
        this.idleSlow();
      }, 120_000);
    }
  }

  private onSlowFrame(f: Frame) {
    const echo = typeof f.echo === "string" ? f.echo : "";
    if (!echo || !this.slowEcho.has(echo)) return;
    this.slowEcho.delete(echo);
    this.handleFrame(f);
    this.idleSlow();
  }

  /** 没有在途慢请求就拆掉慢车道（省一条长轮询连接，下次用到再开） */
  private idleSlow() {
    if (this.slow && !this.slowEcho.size && !this.slowQueue.length) {
      this.slow.destroy();
      this.slow = null;
    }
  }

  setModal(m: ModalState) { this.state.modal = m; this.touch(); }

  /** 主区视图切换：卡西管理台 / 账号面板 ↔ 会话聊天（进会话自动回聊天） */
  setView(v: View) {
    const from = this.state.view;
    if (from === v) return;
    this.state.view = v;
    this.touch();
    // 面板里可能切了账号，回来时把侧栏尾巴刷新一下
    if (from === "wbs") this.refreshWbs();
  }

  // ---------- 内置 workbuddy-switch 面板 ----------
  /** 进面板前换 Cookie；返回两端版本，server 为 null 表示 wb-switch 服务没在跑 */
  async enterWbs(): Promise<{ ui: string; server: string | null }> {
    const s = await ensureWbsSession(this.token);
    this.state.wbs = {
      ...this.state.wbs, ui: s.ui, server: s.server || "",
      status: s.server ? this.state.wbs.status : "down",
    };
    this.touch();
    return s;
  }

  /** 只读摘要：当前 CLI 账号与账号数（侧栏尾巴）。失败只标状态，不弹 toast。 */
  async refreshWbs() {
    if (!this.token) return;
    if (this.wbsBusy) return;
    this.wbsBusy = true;
    if (this.state.wbs.status !== "ok") {
      this.state.wbs = { ...this.state.wbs, status: "loading" };
      this.touch();
    }
    try {
      const r = await wbsGet<{ activeAccountName?: string; accountCount?: number }>("/api/codebuddy-cli/status", this.token);
      this.state.wbs = {
        ...this.state.wbs,
        status: "ok",
        cli: maskAccount(String(r.activeAccountName || "")),
        accountCount: Number(r.accountCount) || 0,
      };
    } catch (e) {
      // 网络抖动不动旧状态；其余（未重启 / 未授权 / 被禁用）一律归 off
      const status = e instanceof WbsError ? (e.kind === "down" ? "down" : e.kind === "network" ? this.state.wbs.status : "off") : "off";
      this.state.wbs = { ...this.state.wbs, status };
    }
    this.wbsBusy = false;
    this.touch();
  }
  private wbsBusy = false;

  /** 新窗口打开面板（整页比内嵌宽敞）：先换好 Cookie、同步主题，再开 */
  async openWbsWindow() {
    try {
      const s = await this.enterWbs();
      if (!s.server) { this.toast("workbuddy-switch 服务没有运行", "err"); return; }
    } catch (e) {
      this.toast(e instanceof WbsError ? e.message : "面板暂不可用", "err");
      return;
    }
    localStorage.setItem("wb-switch.theme", getTheme());
    window.open("/wbs/", "_blank");
  }

  // ---------- 连接生命周期 ----------
  boot() {
    const qp = new URLSearchParams(location.search);
    this.pendingSid = qp.get("sid");
    const qpToken = qp.get("token");
    const token = qpToken || sessionStorage.getItem("cws_token") || "";
    if (token) this.login(token);
  }

  login(token: string) {
    if (!token) return;
    sessionStorage.setItem("cws_token", token);
    this.token = token;
    if (!this.api) {
      this.api = new Api(
        (f) => this.handleFrame(f),
        (connected) => this.onStatus(connected),
      );
    }
    this.state.loginErr = "";
    this.api.connect(token);
  }

  private onStatus(connected: boolean) {
    this.state.connected = connected;
    if (connected) {
      this.state.entered = true;
      this.state.loginErr = "";
      // 快的、要绑连接的走主链
      this.send("channels.list");
      this.send("sessions.list");
      this.send("projects.list");
      this.send("kx.history");
      this.send("sessions.sync", { marks: this.marks, attach: this.state.current || undefined });
      // 直达会话：?sid=xxx 自动打开
      if (this.pendingSid && !this.state.current) {
        this.openChat(this.pendingSid);
      }
      this.pendingSid = null;
      // 慢的全部甩到慢车道：内置模型表（codebuddy --help）、自更新巡检
      // （连接即查一次，此后每 30 分钟）
      this.sendSlow("models.list", { backend: "codebuddy" });
      this.sendSlow("backends.list");
      this.sendSlow("update.check");
      this.refreshWbs();
      if (!this.updTimer) {
        this.updTimer = setInterval(() => this.sendSlow("update.check"), 30 * 60 * 1000);
      }
    } else if (!this.state.entered) {
      this.state.loginErr = "连接失败：Token 无效或服务不可达，将持续重试…";
    }
    this.touch();
  }

  // ---------- TUI 终端（codebuddy-tui 后端） ----------
  /** 终端字节流走注册表而不是 state：每帧几百字节，进 React 状态会把整棵树刷爆。 */
  termInput(sid: string, data: string) { this.send("term_input", { session_id: sid, data }); }
  termResize(sid: string, cols: number, rows: number) {
    this.send("term_resize", { session_id: sid, cols, rows });
  }
  termAttach(sid: string, cols: number, rows: number) {
    this.send("term_attach", { session_id: sid, cols, rows });
  }
  /** codebuddy ↔ codebuddy-tui：同一个 CLI transcript，换进程后 --resume 续聊。 */
  switchBackend(sid: string, backend: Backend) {
    this.send("switch_backend", { session_id: sid, backend });
  }

  // ---------- 会话动作 ----------
  openChat(sid: string) {
    const fromWbs = this.state.view === "wbs";
    this.state.view = "chat";
    if (this.state.current === sid) { this.touch(); if (fromWbs) this.refreshWbs(); return; }
    this.state.current = sid;
    const s = this.sess(sid);
    this.touch();
    if (fromWbs) this.refreshWbs();
    // 已存在的会话：takeover（服务端会重绑连接并回放全量历史 + 悬挂 ask）
    this.send("new_session", { session_id: sid, permission_mode: s.info.permission_mode });
  }

  /** 新建会话弹窗预选的项目 id（点某项目的「新建任务」时设置） */
  newSessionProject = "";
  private pendingProject = new Map<string, string>();
  setNewProject(id: string) { this.newSessionProject = id || ""; this.touch(); }

  // ---------- 项目（工作目录） ----------
  loadProjects() { this.send("projects.list"); }

  createProject(name: string, path: string) {
    this.send("projects.create", { name: name.trim(), path: path.trim() });
  }

  updateProject(id: string, patch: { name?: string; path?: string }) {
    this.send("projects.update", { id, ...patch });
  }

  deleteProject(id: string) {
    this.send("projects.delete", { id });
  }

  /** 新建会话：等桥端确认（session_ready / session_queued）才算成功。
   *  以前是「先切到会话、先关弹窗」，断线、非法 ID、后端拉不起来时用户面对的是一个
   *  服务端根本不存在的幻影会话；现在失败就留在弹窗里并给出原因。 */
  createSession(fields: {
    session_id?: string; backend: Backend; channel?: string; model?: string;
    permission_mode: string; agent_mode?: string; gateway?: string; remote_key?: string; project?: string;
  }): Promise<boolean> {
    const sid = fields.session_id?.trim() || "";
    if (sid && !/^[A-Za-z0-9_-]{1,64}$/.test(sid)) {
      this.toast("会话 ID 只能用字母、数字、-、_，最长 64 位", "err");
      return Promise.resolve(false);
    }
    if (!this.api?.ready) {
      this.toast("未连接服务，正在重连…请稍后再试", "err");
      return Promise.resolve(false);
    }
    const inner = this.api.newEcho();
    const outer = this.send("new_session", {
      session_id: sid || undefined, backend: fields.backend,
      channel: fields.channel || undefined, model: fields.model?.trim() || undefined,
      permission_mode: fields.permission_mode,
      agent_mode: fields.agent_mode || undefined,
      ...(fields.backend === "openclaw" ? {
        gateway: fields.gateway?.trim() || undefined, remote_key: fields.remote_key?.trim() || undefined,
      } : {}),
      project: fields.project || undefined,
      echo: inner,
    });
    if (!outer) return Promise.resolve(false);
    // 服务端分配 sid 的情况：按 echo 记住归属，session_ready 回来时补上
    // （不补的话侧栏先把新会话挂进「未分类」，要等 sessions.list 刷新才归位）
    this.pendingProject.set(inner, fields.project || "");
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => settle(false, "创建超时，服务端没有响应，请重试"), 30_000);
      const settle = (ok: boolean, msg?: string) => {
        clearTimeout(timer);
        this.pendingNew.delete(inner);
        if (!ok && msg) this.toast(msg, "err");
        resolve(ok);
      };
      this.pendingNew.set(inner, { inner, outer, done: settle });
    });
  }

  sendText(text: string, images?: ImgAttachment[]) {
    const sid = this.state.current;
    if (!sid || !text.trim()) return false;
    if (!this.api?.ready) {
      // 不清空输入框：文字留在原地，连上再发
      this.toast("未连接服务，正在重连…消息没有发出", "err");
      return false;
    }
    const s = this.sess(sid);
    if (images && images.length && !["claude", "codebuddy"].includes(s.info.backend)) {
      this.toast("仅 claude / codebuddy 后端支持发送图片", "err");
      return false;
    }
    this.send("send", {
      session_id: sid, text: text.trim(),
      permission_mode: s.info.permission_mode,
      ...(images && images.length ? { images } : {}),
    });
    return true;
  }

  stop(sid?: string) {
    const id = sid || this.state.current;
    if (id) this.send("stop", { session_id: id });
  }

  dropSession(sid: string) {
    this.send("drop_session", { session_id: sid });
    this.state.sessions.delete(sid);
    if (this.state.current === sid) this.state.current = null;
    delete this.marks[sid];
    this.seen.delete(sid);
    try { localStorage.setItem("cws_marks", JSON.stringify(this.marks)); } catch { /* ignore */ }
    this.touch();
  }

  setPermission(sid: string, mode: string) {
    this.send("set_permission", { session_id: sid, mode });
  }

  /** exact：channel 为空时明确走官方服务，服务端不按模型名反查渠道 */
  applyModel(sid: string, channel: string, model: string, exact = false) {
    this.send("set_model", { session_id: sid, channel, model: model.trim(), ...(exact ? { exact: true } : {}) });
  }

  applyAgent(sid: string, agent: string) {
    this.send("set_agent", { session_id: sid, mode: agent });
  }

  replyAsk(sid: string, askId: string, behavior: "allow" | "deny", message?: string, updatedInput?: unknown) {
    this.send("ask_reply", {
      session_id: sid, ask_id: askId, behavior,
      ...(message !== undefined ? { message } : {}),
      ...(updatedInput !== undefined ? { updatedInput } : {}),
    });
    // 乐观置为已处理，ask_replied 广播会再对齐一次
    const s = this.state.sessions.get(sid);
    if (s) {
      for (const m of s.msgs) {
        if (m.kind === "ask" && m.ask.ask_id === askId && m.answered === null) m.answered = behavior;
      }
    }
    this.touch();
  }

  setRemark(sid: string, remark: string) {
    this.send("session.remark", { session_id: sid, remark });
  }

  // ---------- 自更新 ----------
  checkUpdate() {
    if (!this.api?.ready || this.state.update.checking) return;
    this.state.update.checking = true;
    this.touch();
    this.sendSlow("update.check");
  }

  applyUpdate() {
    if (!this.api?.ready || this.state.update.applying) return;
    this.state.update.applying = true;
    this.touch();
    this.sendSlow("update.apply");
  }

  // ---------- 卡西（桥管理助手）代理 ----------
  /** 一问一答调用 kx.chat；agent 形态（服务端自跑循环 + 统一流水）放宽到 timeoutMs。
   *  对话内容不靠返回值渲染——服务端已入流水并广播 kx_log，这里只管 ok/error。 */
  kxCall(params: Frame, timeoutMs = 600_000): Promise<Frame> {
    if (!this.api?.ready) return Promise.resolve({ ok: false, error: "未连接" });
    return new Promise((resolve) => {
      const echo = this.api!.rawEcho();
      this.kxWaiters.set(echo, resolve);
      this.send("kx.chat", { ...params, echo });
      setTimeout(() => {
        if (this.kxWaiters.delete(echo)) {
          resolve({ ok: false, error: "超时（" + Math.round(timeoutMs / 1000) + "s）" });
        }
      }, timeoutMs);
    });
  }

  // ---------- 下行帧处理 ----------
  handleFrame(f: Frame) {
    switch (f.post_type) {
      case "pong":
      case "sync_done":
      case "send_ack":
      case "stop_ack":
        break;
      case "session_ready": this.onSessionReady(f); break;
      case "session_queued": {
        const s = this.sess(f.session_id);
        s.info.queued = true;
        s.info.queue_position = f.position;
        if (typeof f.echo === "string" && this.pendingProject.has(f.echo)) {
          s.info.project = this.pendingProject.get(f.echo) || ""; // 排队中也挂对项目，ready 时再清
        }
        this.settleNew(f.echo, true);
        this.touch();
        break;
      }
      case "sessions": {
        for (const it of (f.sessions || []) as SessionInfo[]) {
          const s = this.sess(it.session_id);
          Object.assign(s.info, it);
        }
        this.touch();
        break;
      }
      case "projects": {
        this.state.projects = Array.isArray(f.projects) ? f.projects : [];
        this.state.projectsRoot = typeof f.root === "string" ? f.root : "";
        this.touch();
        break;
      }
      case "history": this.onHistory(f); break;
      case "user_msg": this.onUserMsg(f); break;
      case "cc_msg": this.onCcMsg(f); break;
      case "delta": {
        const s = this.sess(f.session_id);
        s.streaming += f.text || "";
        this.touch();
        break;
      }
      case "thinking": {
        const s = this.sess(f.session_id);
        s.thinking = f.tokens;
        this.touch();
        break;
      }
      case "tool_activity": this.onTool(f); break;
      case "ask": this.onAsk(f); break;
      case "ask_replied": {
        const s = this.state.sessions.get(f.session_id);
        if (s) {
          for (const m of s.msgs) {
            if (m.kind === "ask" && m.ask.ask_id === f.ask_id) m.answered = f.behavior;
          }
        }
        this.touch();
        break;
      }
      case "final": this.onFinal(f); break;
      case "compact": {
        const s = this.sess(f.session_id);
        if (f.mid && this.seenOf(f.session_id).has(f.mid)) break;
        if (f.mid) this.markSeen(f.session_id, f.mid);
        s.info.compacting = false;
        this.pushSys(s, f.text || "上下文已压缩");
        this.touch();
        break;
      }
      case "compacting": {
        const s = this.sess(f.session_id);
        s.info.compacting = !!f.compacting;
        this.touch();
        break;
      }
      case "term_data":
      case "term_history":
      case "term_reset":
      case "term_ready":
      case "term_exit": {
        const kind = f.post_type.slice(5) as TermEvent["kind"];
        emitTerm(f.session_id, { kind, data: f.data, cols: f.cols, rows: f.rows, code: f.code });
        break;
      }
      case "sys": {
        const s = this.sess(f.session_id);
        if (f.mid && this.seenOf(f.session_id).has(f.mid)) break;
        if (f.mid) this.markSeen(f.session_id, f.mid);
        this.pushSys(s, f.text || "");
        this.touch();
        break;
      }
      case "turn_aborted": this.onAborted(f); break;
      case "session_closed": {
        const s = this.sess(f.session_id);
        s.info.alive = false;
        s.info.closed = true;
        s.info.queued = false;
        if (this.state.current === f.session_id) this.pushSys(s, "会话已关闭：" + (f.reason || ""));
        this.touch();
        break;
      }
      case "session_model": {
        const s0 = f.session_id ? this.state.sessions.get(f.session_id) : null;
        if (s0 && typeof f.model === "string") { s0.info.model = f.model; this.touch(); }
        break;
      }
      case "models": {
        this.state.models = Array.isArray(f.models) ? f.models : [];
        this.touch();
        break;
      }
      case "channels": {
        this.state.channels = f.channels || [];
        this.state.defaultChannel = f.default_channel || "";
        this.touch();
        break;
      }
      case "channels_saved":
        this.toast("渠道已保存：" + f.channel, "ok");
        this.send("channels.list");
        break;
      case "channels_deleted":
        this.toast("渠道已删除：" + f.channel);
        this.send("channels.list");
        break;
      case "channels_default":
        this.toast("默认渠道：" + (f.channel || "（机器默认）"), "ok");
        this.send("channels.list");
        break;
      case "channel_test":
        if (f.ok) this.toast(`渠道 ${f.channel} 连通 ✓ ${f.model || ""} ${f.latency_ms}ms`, "ok");
        else this.toast(`渠道 ${f.channel} 测试失败：${f.error}`, "err");
        break;
      case "channel_models":
        if (f.models && f.models.length) this.toast("模型列表：" + f.models.join("、"), "ok");
        else this.toast("拉取失败：" + (f.error || "空"), "err");
        break;
      case "permission_ack": {
        const s = this.sess(f.session_id);
        s.info.permission_mode = f.mode;
        this.toast("权限已切换：" + f.mode + (f.applied ? "" : "（下次生效）"), "ok");
        this.touch();
        break;
      }
      case "agent_ack": {
        const s = this.sess(f.session_id);
        s.info.agent_mode = f.agent || null;
        this.toast("Agent 模式已切换：" + (AGENT_OPTIONS.find(([v]) => v === (f.agent || "ptc"))?.[1] || f.agent || "默认") + (f.applied ? "" : "（下次生效）"), "ok");
        this.touch();
        break;
      }
      case "model_ack": {
        const s = this.sess(f.session_id);
        s.info.channel = f.channel || null;
        s.info.model = f.model || null;
        this.toast(f.applied ? "模型/渠道已切换" : "已记录，下次生效", "ok");
        this.touch();
        break;
      }
      case "backends": {
        this.state.backends = {
          claude_bin: f.claude_bin || "",
          codex_bin: f.codex_bin || "",
          codebuddy_bin: f.codebuddy_bin || "",
          default_backend: (f.default_backend || "claude") as Backend,
          gateways: (f.gateways || []).map((g: Frame) => ({
            name: g.name, url: g.url, agent: g.agent, token_tail: g.token_tail,
          })),
          models: { codebuddy: [], ...((f.models && typeof f.models === "object") ? f.models : {}) },
          agents: { codebuddy: (f.agents && f.agents.codebuddy) || [] },
        };
        this.touch();
        break;
      }
      case "backends_saved":
        this.toast("后端配置已保存", "ok");
        this.send("backends.list");
        break;
      case "backend_test":
        this.toast(
          (f.target || "后端") + (f.ok ? ` ✓ ${(f.detail || "")} ${f.latency_ms}ms` : ` ✗ ${f.detail || ""}`),
          f.ok ? "ok" : "err",
        );
        break;
      case "session_remark": {
        const s = this.state.sessions.get(f.session_id);
        if (s) s.info.remark = f.remark || "";
        this.toast("备注已保存", "ok");
        this.touch();
        break;
      }
      case "update_state": {
        const u = this.state.update;
        const wasBehind = u.behind;
        if (f.ok) {
          Object.assign(u, {
            branch: f.branch || "", current: f.current || "", remote: f.remote || "",
            behind: f.behind || 0, commits: f.commits || [], dirty: f.dirty || [],
            error: "", lastCheck: Date.now(),
          });
        } else {
          u.error = f.error || "未知错误";
          u.lastCheck = Date.now();
        }
        u.checking = false;
        u.applying = false;
        this.touch();
        if (f.ok && f.phase === "check" && f.behind > 0 && wasBehind !== f.behind) {
          this.toast(`发现更新：落后 ${f.behind} 个提交（侧栏 · 系统更新）`);
        }
        if (f.ok && f.phase === "apply") {
          this.toast(f.behind ? "更新后仍落后 " + f.behind + " 个提交，请重试" : "已更新到 " + (f.current || "") + " · 前端刷新生效，后端重启生效", "ok");
        }
        break;
      }
      case "kx_history": {
        // 启动全量：桥端是权威，直接替换
        this.state.kxLog = (f.entries || []) as KxLogEntry[];
        this.touch();
        break;
      }
      case "kx_log": {
        // 统一流水广播：任何一端产生的条目都追加进来（桥已按 eid 去重）
        const add = (f.entries || []) as KxLogEntry[];
        if (add.length) {
          this.state.kxLog = [...this.state.kxLog, ...add];
          this.touch();
        }
        break;
      }
      case "kx_step":
        // 旧版实时步骤帧：统一流水后由 kx_log 的工具行替代，忽略
        break;
      case "kx_reply": {
        const w = this.kxWaiters.get(f.echo);
        if (w) {
          this.kxWaiters.delete(f.echo);
          w(f);
        } else if (!f.ok) this.toast("卡西请求失败：" + (f.error || ""), "err");
        break;
      }
      case "error": this.onError(f); break;
      default:
        console.log("unhandled", f);
    }
  }

  /** 新建会话在途请求的结算入口：inner 是 params.echo（桥端回传），outer 是外层 echo
   *  （校验失败的 error 帧在换 echo 之前就回了，带的是外层） */
  private settleNew(echo: unknown, ok: boolean) {
    if (typeof echo !== "string") return;
    const p = this.pendingNew.get(echo) || (echo.startsWith("e")
      ? [...this.pendingNew.values()].find((x) => x.outer === echo) : undefined);
    if (p) p.done(ok);
  }

  private onSessionReady(f: Frame) {
    const s = this.sess(f.session_id);
    Object.assign(s.info, {
      alive: true,
      turn_active: !!f.turn_active,
      compacting: false,
      channel: f.channel || null,
      model: f.model || null,
      agent_mode: f.agent_mode ?? s.info.agent_mode ?? null,
      backend: (f.backend || s.info.backend || "claude") as Backend,
      permission_mode: f.permission_mode || s.info.permission_mode || "default",
      queued: false,
      closed: false,
    });
    // 归属：服务端帧带 project 为准（新服务端），老服务端退回本端建会话时记下的
    if (typeof f.project === "string") s.info.project = f.project;
    if (typeof f.echo === "string" && this.pendingProject.has(f.echo)) {
      if (typeof f.project !== "string") s.info.project = this.pendingProject.get(f.echo) || "";
      this.pendingProject.delete(f.echo);
    }
    if (!s.info.title) s.info.title = "会话 " + f.session_id.slice(0, 12);
    // 创建即打开：new: 前缀 echo 是客户端约定（bridge 原样回传）
    if (typeof f.echo === "string" && f.echo.startsWith("new:")) {
      const fromWbs = this.state.view === "wbs";
      this.state.current = f.session_id;
      this.state.view = "chat";
      this.settleNew(f.echo, true);
      if (fromWbs) this.refreshWbs();
    }
    this.touch();
  }

  private sealStreaming(s: SessionState) {
    s.streaming = "";
    s.thinking = null;
  }

  /** 本轮工具卡收尾：running -> done */
  private sealTools(s: SessionState) {
    for (const m of s.msgs) if (m.kind === "tool" && m.run) m.run = false;
  }

  private onUserMsg(f: Frame) {
    const s = this.sess(f.session_id);
    if (f.mid && this.seenOf(f.session_id).has(f.mid)) return;
    this.markSeen(f.session_id, f.mid);
    this.sealStreaming(s);
    s.msgs.push({ kind: "user", mid: f.mid, text: f.text || "", images: f.images });
    s.info.turn_active = true;
    s.info.queued = false;
    s.info.last_msg_ts = Date.now() / 1000;
    s.info.title = (f.text || "").split("\n")[0].slice(0, 24) || s.info.title;
    this.touch();
  }

  private onCcMsg(f: Frame) {
    const s = this.sess(f.session_id);
    if (f.mid && this.seenOf(f.session_id).has(f.mid)) return;
    this.markSeen(f.session_id, f.mid);
    this.sealStreaming(s);
    s.msgs.push({ kind: "cc", mid: f.mid, text: f.text || "" });
    this.touch();
  }

  private onTool(f: Frame) {
    const s = this.sess(f.session_id);
    this.markSeen(f.session_id, f.mid);
    // 子代理活动卡（sub:true）：不封口主流/现有运行卡（主 Agent 卡还在跑）
    if (!f.sub) {
      this.sealStreaming(s);
      this.sealTools(s);
    }
    s.msgs.push({ kind: "tool", mid: f.mid, text: `${f.tool}：${f.brief || ""}`, run: !f.sub, detail: f.detail, sub: !!f.sub });
    this.touch();
  }

  private onHistory(f: Frame) {
    const s = this.sess(f.session_id);
    const seen = this.seenOf(f.session_id);
    for (const e of (f.messages || []) as { id?: string; ts?: number; role: string; text: string }[]) {
      if (e.id && seen.has(e.id)) continue;
      if (e.id) this.markSeen(f.session_id, e.id);
      if (e.role === "user") s.msgs.push({ kind: "user", mid: e.id, text: e.text });
      else if (e.role === "cc") s.msgs.push({ kind: "cc", mid: e.id, text: e.text });
      else if (e.role === "tool") s.msgs.push({ kind: "tool", mid: e.id, text: e.text, run: false, detail: (e as Frame).detail, sub: !!(e as Frame).sub });
      else if (e.role === "sys") s.msgs.push({ kind: "sys", text: e.text });
    }
    if (f.last_mid) this.markSeen(f.session_id, f.last_mid);
    this.sealTools(s);
    this.touch();
  }

  private onFinal(f: Frame) {
    const s = this.sess(f.session_id);
    if (f.mid) {
      if (!this.seenOf(f.session_id).has(f.mid)) {
        this.markSeen(f.session_id, f.mid);
        this.sealStreaming(s);
        if (f.text) s.msgs.push({ kind: "cc", mid: f.mid, text: f.text });
      }
    } else {
      this.sealStreaming(s);
      if (f.text) s.msgs.push({ kind: "cc", text: f.text });
    }
    s.info.turn_active = false;
    s.info.compacting = false;
    this.sealTools(s);
    if (f.is_error) this.pushSys(s, "⚠ 本轮错误结束");
    // 用量小字：时长 / tokens / 花费 / 轮数
    const parts: string[] = [];
    if (f.duration_ms != null) parts.push((f.duration_ms / 1000).toFixed(1) + "s");
    const u = f.usage || {};
    const tin = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0);
    if (tin || u.output_tokens) parts.push(`↓${fmtK(tin)} ↑${fmtK(u.output_tokens || 0)} tok`);
    if (u.reasoning_tokens) parts.push(`思 ${fmtK(u.reasoning_tokens)}`);
    if (f.cost_usd != null) parts.push("$" + Number(f.cost_usd).toFixed(4));
    if (f.num_turns != null) parts.push(f.num_turns + " 轮");
    if (parts.length) s.msgs.push({ kind: "stat", text: parts.join(" · ") });
    this.touch();
  }

  private onAborted(f: Frame) {
    const s = this.sess(f.session_id);
    s.info.turn_active = false;
    s.info.compacting = false;
    this.sealStreaming(s);
    this.sealTools(s);
    this.pushSys(s, "已中断：" + (f.reason || ""));
    this.touch();
  }

  private pushSys(s: SessionState, text: string) {
    s.msgs.push({ kind: "sys", text });
  }

  private onAsk(f: Frame) {
    const s = this.sess(f.session_id);
    const ask = f as unknown as AskFrame;
    if (s.asked.has(f.ask_id)) {
      // takeover / 重连时服务端重发悬挂 ask：原位刷新
      for (const m of s.msgs) {
        if (m.kind === "ask" && m.ask.ask_id === f.ask_id) m.ask = ask;
      }
      this.touch();
      return;
    }
    s.asked.add(f.ask_id);
    s.msgs.push({ kind: "ask", ask, answered: null });
    this.touch();
  }

  private onError(f: Frame) {
    // 悬挂 ask 超时/失效：把卡片置为已处理
    if ((f.code === "ask_timeout" || f.code === "unknown_ask") && f.ask_id && f.session_id) {
      const s = this.state.sessions.get(f.session_id);
      if (s) {
        for (const m of s.msgs) {
          if (m.kind === "ask" && m.ask.ask_id === f.ask_id && m.answered === null) m.answered = "deny";
        }
      }
      if (f.code === "ask_timeout") { this.toast("询问已超时自动拒绝", "err"); this.touch(); return; }
    }
    if (f.code === "busy") { this.toast(f.session_id + " 正在运行，请稍候", "err"); return; }
    // 新建会话失败：关掉在途请求的 busy 态（原因下面照常弹）
    this.settleNew(f.echo, false);
    const ERR_TEXT: Record<string, string | ((f: Frame) => string)> = {
      bad_session_id: "会话 ID 只能用字母、数字、-、_，最长 64 位",
      bad_channel: (x) => "渠道不存在：" + (x.channel || ""),
      bad_project: (x) => x.message || "项目不存在",
      bad_backend_channel: (x) => x.message || "后端与渠道协议不匹配",
      spawn_failed: (x) => "后端启动失败：" + String(x.message || "").replace(/^spawn\s+\S+\s+ENOENT$/, "本机没有这个 CLI（ENOENT）"),
      queue_full: "会话队列已满，先关掉一些会话",
      unknown_session: "会话不存在（可能已被回收）",
      unknown_ask: "这个询问已经失效",
      not_authed: "未鉴权：Token 无效",
      internal: "服务端内部错误，请重试",
    };
    const t = ERR_TEXT[f.code];
    const text = typeof t === "function" ? t(f) : t || ((f.code || "error") + (f.message ? "：" + f.message : ""));
    this.toast(text, "err");
  }
}

export const store = new Store();

export function useStore(): AppState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}


// ---------- TUI 终端事件总线 ----------
// xterm 实例只关心自己 sid 的字节流；用注册表直送，不进 React 状态树。
export interface TermEvent {
  kind: "data" | "history" | "reset" | "ready" | "exit";
  data?: string;
  cols?: number;
  rows?: number;
  code?: number;
}

type TermListener = (ev: TermEvent) => void;
const termListeners = new Map<string, Set<TermListener>>();

export function onTerm(sid: string, fn: TermListener): () => void {
  let set = termListeners.get(sid);
  if (!set) { set = new Set(); termListeners.set(sid, set); }
  set.add(fn);
  return () => { set!.delete(fn); if (!set!.size) termListeners.delete(sid); };
}

function emitTerm(sid: string, ev: TermEvent) {
  const set = termListeners.get(sid);
  if (set) set.forEach((fn) => fn(ev));
}
