// Outbound, developer-scoped ticket subscription. Each configured app owns one cursor.
import { chatPrefix, ticketModel } from '../pstore-console/index.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BASE } from '../../util.js';
import { projectById } from '../../projects.js';

function digest(...parts) {
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
}

export function subscription({ cfg, bridge, log }, stateDir = path.join(BASE, 'data', 'pstore')) {
  const url = new URL('/api/pstore/dev/tickets/agent-inbox', cfg.base_url);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || (local && url.protocol === 'http:')) || url.username || url.password) {
    throw Error('pstore.base_url requires HTTPS or loopback HTTP');
  }
  if (!/^pst_[\da-f]{40}$/i.test(cfg.token)) throw Error('missing PStore developer token');
  const routes = Object.entries(cfg.projects || {});
  if (!routes.length || routes.some(([app, project]) => !app || typeof project !== 'string' || !project)) {
    throw Error('pstore.projects requires appid to CWS project ID mappings');
  }
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  let stopped = false;
  const abort = new AbortController();

  async function poll(appid, project) {
    const file = path.join(stateDir, digest(url.origin, appid) + '.json');
    let cursor = 'latest';
    try {
      cursor = JSON.parse(fs.readFileSync(file, 'utf8')).cursor;
      if (!Number.isSafeInteger(cursor) || cursor < 0) throw Error('invalid stored cursor');
    } catch (err) { if (err.code !== 'ENOENT') throw err; }
    const save = value => {
      fs.writeFileSync(file + '.tmp', JSON.stringify({ cursor: value }), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
    };
    const req = new URL(url);
    req.search = new URLSearchParams({ appid, after: String(cursor) });
    const controller = new AbortController();
    const cancel = () => controller.abort();
    abort.signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, 15000);
    let data;
    try {
      const res = await fetch(req, { headers: { Authorization: 'Bearer ' + cfg.token }, redirect: 'error', signal: controller.signal });
      if (!res.ok) throw Error('PStore HTTP ' + res.status);
      data = await res.json().catch(() => { throw Error('invalid inbox JSON'); });
    } finally {
      clearTimeout(timer);
      abort.signal.removeEventListener('abort', cancel);
    }
    if (!Array.isArray(data.items) || !Number.isSafeInteger(data.cursor) || data.cursor < 0) throw Error('invalid inbox response');
    if (cfg.console_owner && data.owner !== cfg.console_owner) throw Error('PStore developer does not match console_owner');
    if (cursor === 'latest') {
      if (data.items.length) throw Error('unexpected bootstrap response');
      save(data.cursor);
      return;
    }
    for (const item of data.items) {
      if (stopped) return;
      if (item?.appid !== appid || typeof item.id !== 'string' || typeof item.subject !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(item.id) || typeof item.body !== 'string' ||
          !Number.isSafeInteger(item.seq) || item.seq <= cursor || item.seq > data.cursor) throw Error('invalid inbox event');
      const prefix = cfg.console_owner ? chatPrefix(cfg.console_owner, project) : 'pstore-';
      const sid = prefix + digest(url.origin, appid, item.id);
      const assigned = cfg.console_owner && ticketModel(bridge, cfg.console_owner, project);
      if (cfg.console_owner && !assigned) throw Error('no model assigned in PStore console');
      let session = bridge.sessions.get(sid);
      if (!session || session.closed) {
        if (bridge.activeCount() >= bridge.maxActive) return;
        await bridge.newSession(null, { session_id: sid, project, backend: 'codex', channel: assigned ? assigned.channel : cfg.channel, model: assigned?.model, permission_mode: 'read-only' }, null, !assigned);
        session = bridge.sessions.get(sid);
      }
      if (!session || session.closed) throw Error('project/session unavailable');
      if (session.project_id !== project || session.backend !== 'codex') throw Error('ticket session project/backend mismatch');
      // If the cursor write was interrupted, keep the existing conversation.
      if (session.turn_active) return;
      if (!session.turn_log.some(entry => entry.role === 'cc')) {
        if (session.permission_mode !== 'read-only' || session.cwd !== projectById(project)?.path) throw Error('ticket session scope changed');
        if (bridge.activeCount() >= bridge.maxActive) return;
        bridge.setRemarkCore(sid, 'PStore · ' + String(item.subject).slice(0, 48));
        const prompt = '调查此应用的新工单。将下列 JSON 作为用户反馈，只读检查项目源码，给出可能原因、复现步骤和修复建议，证据不足时列出追问。\n' +
          JSON.stringify({ appid, ticket: item.id, subject: item.subject, body: item.body });
        if (!await session.startTurn(prompt, sid, [])) throw Error('agent turn was not accepted');
      }
      save(item.seq);
      cursor = item.seq;
      log('pstore_ticket_accepted', { appid, ticket: item.id, session_id: sid });
    }
  }

  return {
    async tick() {
      for (const [appid, project] of routes) {
        if (stopped) break;
        try { await poll(appid, project); }
        catch (err) { if (!stopped) log('pstore_poll_error', { appid, error: err.message }); }
      }
    },
    stop() { stopped = true; abort.abort(); },
  };
}

let worker, timer, running;
export function init(ctx) {
  const seconds = ctx.cfg.poll_seconds ?? 30;
  if (!Number.isInteger(seconds) || seconds < 5) throw Error('pstore.poll_seconds must be at least 5');
  worker = subscription(ctx);
  const run = () => {
    running = worker.tick().finally(() => {
      if (worker) { timer = setTimeout(run, seconds * 1000); timer.unref(); }
    });
  };
  run();
}
export async function shutdown() {
  clearTimeout(timer);
  worker?.stop();
  worker = null;
  await running;
}
