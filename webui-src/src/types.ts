// cws 桥协议（v0.2 + backend extensions）前端类型定义。
// 帧形状以 src/bridge.js / src/base-session.js 为准。

export type Backend = "claude" | "codex" | "codebuddy" | "codebuddy-tui" | "openclaw";

export interface Channel {
  name: string;
  label?: string;
  base_url?: string;
  protocol?: string; // anthropic | openai | auto
  wire_api?: string; // responses | chat
  model?: string;
  models?: string[];
  key_tail?: string;
  default?: boolean;
}

/** 扁平模型项：客户端只认「模型」，渠道由服务端按 model 反查 */
export interface ModelItem {
  model: string;
  channel: string;
  label: string;
}

export interface Gateway {
  name: string;
  url: string;
  agent?: string;
  token_tail?: string;
}

export interface BackendsInfo {
  claude_bin: string;
  codex_bin: string;
  codebuddy_bin?: string;
  default_backend: Backend;
  gateways: Gateway[];
  /** 官方服务模型表（服务端从 CLI 内省/静态快照得到；claude/codex 暂无来源） */
  models?: { codebuddy?: string[] } & Record<string, string[] | undefined>;
  /** 内置 agent 模式表（--agent 取值；仅 codebuddy 提供） */
  agents?: { codebuddy?: string[] };
}

/** send.images / user_msg.images：base64 裸数据（不带 data: 前缀） */
export interface ImgAttachment {
  media_type: string;
  data: string;
}

export interface AskQuestionOption {
  label: string;
  description?: string;
}

export interface AskQuestion {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: AskQuestionOption[];
}

export interface AskFrame {
  session_id: string;
  ask_id: string;
  kind: "permission" | "question";
  tool_name?: string;
  input?: {
    questions?: AskQuestion[];
    [k: string]: unknown;
  };
}

export interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  reasoning_tokens?: number;
}

export interface FinalFrame {
  post_type: "final";
  session_id: string;
  text?: string;
  mid?: string;
  usage?: Usage;
  cost_usd?: number;
  duration_ms?: number;
  num_turns?: number;
  is_error?: boolean;
  subtype?: string;
}

export interface SessionInfo {
  session_id: string;
  alive: boolean;
  turn_active?: boolean;
  /** 后端正在压缩上下文（codebuddy system/status） */
  compacting?: boolean;
  /** agent 模式（codebuddy --agent；null = 未显式选择，后端默认 ptc） */
  agent_mode?: string | null;
  created_at?: number;
  last_turn_at?: number;
  last_msg_ts?: number;
  last_mid?: string;
  channel?: string | null;
  model?: string | null;
  backend: Backend;
  gateway?: string | null;
  permission_mode: string;
  title?: string;
  remark?: string;
  /** 所属项目 id（null/空 = 未归类，cwd 为 workspaces/<sid>） */
  project?: string;
  queued?: boolean;
  queue_position?: number;
  closed?: boolean;
  lazy?: boolean;
}

export type Msg =
  | { kind: "user"; mid?: string; text: string; images?: ImgAttachment[] }
  | { kind: "cc"; mid?: string; text: string }
  | { kind: "tool"; mid?: string; text: string; run?: boolean; detail?: string; sub?: boolean }
  | { kind: "sys"; text: string }
  | { kind: "stat"; text: string }
  | { kind: "ask"; ask: AskFrame; answered: null | "allow" | "deny" };

export interface SessionState {
  info: SessionInfo;
  msgs: Msg[];
  /** 当前轮 delta 累积缓冲（未封口） */
  streaming: string;
  /** thinking 帧的 tokens 估算；null = 未在思考 */
  thinking: number | null;
  /** 本连接生命周期内已见 ask_id */
  asked: Set<string>;
}

/** 项目 = 一个工作目录，可挂多个会话（各自 sid、共享 cwd） */
export interface Project {
  id: string;
  name: string;
  path: string;
  created?: number;
}

export type ModalState =
  | null
  | "new"
  | "channels"
  | "backends"
  | "update"
  | { kind: "remark"; sid: string }
  | { kind: "project"; project?: Project };

/** update_state 帧消化后的自更新状态 */
export interface UpdateState {
  checking: boolean;
  applying: boolean;
  branch: string;
  current: string;
  remote: string;
  behind: number;
  commits: string[];
  dirty: string[];
  error: string;
  lastCheck: number; // 0 = 从未检查
}

/** 卡西统一流水的一条显示条目（桥端 kxlog 持久化，两端共享） */
export interface KxLogEntry {
  eid?: string;
  role: "user" | "kx" | "tool" | "sys" | "trigger";
  text: string;
  /** trigger 条目的实际指令（进 LLM 上下文用，显示用 text） */
  prompt?: string;
  ts?: number;
}

/** 主区视图：会话聊天 / 卡西管理台 / 账号与积分（内置 workbuddy-switch） */
export type View = "chat" | "kx" | "wbs";

/** 内置 workbuddy-switch 面板的只读摘要（侧栏尾巴用；明细在面板内嵌页里看） */
export interface WbsState {
  /** idle = 还没查；off = cws 未重启或代理被禁用；down = wb-switch 服务没在跑 */
  status: "idle" | "loading" | "ok" | "down" | "off";
  /** 当前 CLI 账号（打码） */
  cli: string;
  accountCount: number;
  /** 内置面板版本 / wb-switch 服务版本（"" = 未知） */
  ui: string;
  server: string;
}

export interface AppState {
  connected: boolean;
  /** 首次成功连接后置 true，此后断线仍停留在主界面（重连中） */
  entered: boolean;
  loginErr: string;
  view: View;
  sessions: Map<string, SessionState>;
  current: string | null;
  channels: Channel[];
  defaultChannel: string;
  backends: BackendsInfo | null;
  projects: Project[];
  /** 服务端扁平模型清单（models.list） */
  models: ModelItem[];
  /** 默认项目根目录（config.json 的 projects_root，可空） */
  projectsRoot: string;
  modal: ModalState;
  update: UpdateState;
  /** 卡西统一流水：启动拉 kx.history 全量，之后吃 kx_log 广播增量 */
  kxLog: KxLogEntry[];
  wbs: WbsState;
}
