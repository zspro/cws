// HTTP 传输适配器：负责 /p/* 请求与响应；会话、帧路由和连接生命周期由 Bridge 持有。
import { log } from './util.js';

function readBody(req, cap = 1024 * 1024) {
  if (req.readableEnded) return Promise.resolve('');
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    req.on('data', (c) => {
      size += c.length;
      // 超限：只停止缓存、继续排空，不 destroy——先拆连接的话调用方的 413
      // 根本写不出去，笔端只看到网络错误、按断线重连（「附件太大」提示永远到不了）。
      // 调用方回 413 时带 connection: close，响应写完由 Node 收掉连接
      if (size > cap) { chunks.length = 0; finish(null); return; }
      chunks.push(c);
    });
    req.on('end', () => finish(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => finish(null));
  });
}
function jsonRes(reply, code, obj) {
  // 410 不能被浏览器缓存，否则客户端重连后仍可能拿到过期响应。
  return reply.code(code).header('cache-control', 'no-store').send(obj);
}
function pollConnOf(bridge, req, reply) {
  const conn = bridge.getPollConn(req.headers['x-cws-poll']);
  if (!conn) {
    jsonRes(reply, 410, { code: 'gone', message: 'poll session expired, re-open' });
    return null;
  }
  return conn;
}
async function handlePollOpen(bridge, req, reply) {
  const raw = await readBody(req.body ?? req.raw);
  let body = null;
  try { body = JSON.parse(raw || '{}'); } catch { /* fallthrough */ }
  const token = String((body && body.token) || '');
  if (!token || !bridge.authCore(token)) {
    log('poll_auth_fail', {});
    jsonRes(reply, 401, { code: 'auth_rejected' });
    return;
  }
  const conn = bridge.openPollConn({
    client: String((body && body.client) || ''),
    version: String((body && body.version) || ''),
  });
  jsonRes(reply, 200, { pid: conn.id, wait: 25, idle_close_s: 90 });
}
// 上行帧可带图片（≤3×6MB base64）和附件（≤3×15MB，base64 后 ×4/3）
const POLL_UP_MAX_BYTES = 80 * 1024 * 1024;

async function handlePollUp(bridge, req, reply) {
  const conn = pollConnOf(bridge, req, reply);
  if (!conn) return;
  const raw = await readBody(req.body ?? req.raw, POLL_UP_MAX_BYTES);
  if (raw === null) {
    reply.header('connection', 'close');
    jsonRes(reply, 413, { code: 'too_large' });
    return;
  }
  let frames = null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) frames = parsed;
    else if (parsed && Array.isArray(parsed.frames)) frames = parsed.frames;
    else if (parsed && typeof parsed === 'object') frames = [parsed];
  } catch { /* fallthrough */ }
  if (!frames || !frames.length) {
    jsonRes(reply, 400, { code: 'bad_json' });
    return;
  }
  // 收下即回 200，路由在后台按连接串行跑：new_session/send 可能要等 CLI 拉起，
  // 等完再回会超过笔端 15s 上行超时被当成断线。业务回帧走 poll 下行
  jsonRes(reply, 200, { ok: true });
  const routeOne = (f) => bridge.route(conn, f).catch((e) => {
    log('route_err', { err: String(e), via: 'poll' });
    conn.send(JSON.stringify({ post_type: 'error', code: 'internal', message: String(e) }));
  });
  conn._upChain = (conn._upChain || Promise.resolve()).then(async () => {
    for (const f of frames) {
      if (conn.closed) break; // 连接已关：积压帧不再路由（否则会把会话重绑到死连接）
      // 卡西对话要等完整的 LLM + 工具循环（可达数十秒），不进串行链，
      // 否则同连接后面的 ping/stop/ask_reply 全被堵住
      if (f && f.action === 'kx.chat') { routeOne(f); continue; }
      await routeOne(f);
    }
  });
}
async function handlePollPoll(bridge, req, reply) {
  const conn = pollConnOf(bridge, req, reply);
  if (!conn) return;
  const url = new URL(req.raw.url || '/', 'http://bridge.local');
  const r = await conn.readFrames(url.searchParams.get('wait'), url.searchParams.get('ack'));
  if (r === null) {
    jsonRes(reply, 410, { code: 'gone', message: 'poll session expired, re-open' });
    return;
  }
  jsonRes(reply, 200, { frames: r.frames, first: r.first });
}
async function handlePollClose(bridge, req, reply) {
  const conn = pollConnOf(bridge, req, reply);
  if (!conn) return;
  await bridge.closePollConn(conn);
  jsonRes(reply, 200, { ok: true });
}

/** 独立插件作用域：不改变 MCP、媒体和其他插件的原始 HTTP 请求。 */
export async function registerPollRoutes(app, { bridge }) {
  // 保持旧协议：先校验 PID，再读取附件；接受历史客户端的 Content-Type，
  // 并保持单帧/批量帧以及 400、413 的响应格式，而不由全局 JSON 解析器改写。
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', (_req, payload, done) => done(null, payload));
  app.setErrorHandler((_error, _req, reply) => jsonRes(reply, 500, { code: 'internal' }));

  app.post('/p/open', (req, reply) => handlePollOpen(bridge, req, reply));
  app.get('/p/poll', (req, reply) => handlePollPoll(bridge, req, reply));
  app.post('/p/up', (req, reply) => handlePollUp(bridge, req, reply));
  app.post('/p/close', (req, reply) => handlePollClose(bridge, req, reply));
}
