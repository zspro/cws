// wbs.ts —— 内置 workbuddy-switch 面板的 HTTP 客户端（走 cws 的 /wbs/ 代理，见 src/wbs.js）。
// /wbs/api/* 只认 HttpOnly Cookie：先用 cws token 调 POST /wbs/session 换 Cookie，
// 之后同源 fetch 自动带上；上游返回 401 说明 Cookie 过期，换一次再重试。

export type WbsErrorKind = "not_deployed" | "unauthorized" | "down" | "network";

export class WbsError extends Error {
  constructor(public kind: WbsErrorKind, message: string) {
    super(message);
  }
}

export interface WbsSession {
  /** 内置面板构建版本（仓库 wbs/version.json） */
  ui: string;
  /** 本机 workbuddy-switch 服务版本；null = 服务没在跑 */
  server: string | null;
}

export const WBS_ERROR_HINT: Record<WbsErrorKind, string> = {
  not_deployed: "cws 还没重启，/wbs 代理没生效。重启后即可使用。",
  unauthorized: "cws 拒绝了面板授权，请重新登录控制台。",
  down: "workbuddy-switch 服务没有运行。在服务器上执行：systemctl status workbuddy-switch",
  network: "连不上 cws，正在重连…",
};

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return null; }
}

function classify(res: Response, body: unknown): WbsError {
  if (res.status === 401) return new WbsError("unauthorized", WBS_ERROR_HINT.unauthorized);
  if (res.status === 502 || (body as { code?: string } | null)?.code === "wbs_down") {
    return new WbsError("down", WBS_ERROR_HINT.down);
  }
  // 未重启时 /wbs/* 落到 webui 的 SPA 回退：200 + HTML
  return new WbsError("not_deployed", WBS_ERROR_HINT.not_deployed);
}

/** 用 cws token 换 /wbs 的 Cookie，顺带拿到两端版本。并发调用共用一次请求。 */
export function ensureWbsSession(token: string): Promise<WbsSession> {
  if (!inflight) {
    inflight = (async () => {
      let res: Response;
      try {
        res = await fetch("/wbs/session", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
        });
      } catch {
        throw new WbsError("network", WBS_ERROR_HINT.network);
      }
      const body = await readJson(res);
      if (!res.ok || !(body as { ok?: boolean } | null)?.ok) throw classify(res, body);
      const b = body as { ui?: string; server?: string | null };
      return { ui: String(b.ui || ""), server: b.server ? String(b.server) : null };
    })().finally(() => { inflight = null; });
  }
  return inflight;
}
let inflight: Promise<WbsSession> | null = null;

/** 只读 GET /wbs/api/*；401 时换一次 Cookie 再试 */
export async function wbsGet<T>(path: string, token: string): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try { res = await fetch("/wbs" + path, { headers: { accept: "application/json" } }); }
    catch { throw new WbsError("network", WBS_ERROR_HINT.network); }
    if (res.ok) return (await res.json()) as T;
    if (res.status === 401 && attempt === 0) { await ensureWbsSession(token); continue; }
    throw classify(res, await readJson(res));
  }
  throw new WbsError("unauthorized", WBS_ERROR_HINT.unauthorized);
}

/** 账号名打码：手机号留头 3 尾 4，邮箱留域名，其余按长度截断 */
export function maskAccount(name: string): string {
  if (!name) return "";
  if (/^\d{7,}$/.test(name)) return name.slice(0, 3) + "****" + name.slice(-4);
  const at = name.indexOf("@");
  if (at > 0) {
    const local = name.slice(0, at);
    const head = local.slice(0, local.length <= 3 ? 1 : 3);
    return head + "***" + name.slice(at);
  }
  return name.length > 14 ? name.slice(0, 6) + "…" + name.slice(-4) : name;
}
