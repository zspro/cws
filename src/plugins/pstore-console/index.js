// Private service endpoint for one developer's PStore runner.
import { connectPersonal } from './personal.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, safeEqual } from '../../util.js';
import { WORKSPACES, channelByName } from '../../config.js';
import { listProjects, projectById } from '../../projects.js';

const route = '/pstore-console/v1';
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const modelKey = m => JSON.stringify([m.channel, m.model]);

export function chatPrefix(owner, project) {
  return 'psc-' + crypto.createHash('sha256').update(JSON.stringify([owner, project])).digest('hex').slice(0, 24) + '-';
}

const dir = path.join(BASE, 'data', 'pstore-console');
const file = path.join(dir, 'projects.json');
const grantKey = (owner, project) => JSON.stringify([owner, project]);
const availableModels = bridge => [{ channel: '', model: '', label: 'Codex 默认模型' }, ...bridge.modelsSnapshot('codex')];
function readGrants() {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

export function ticketModel(bridge, owner, project) {
  const assigned = readGrants()[grantKey(owner, project)] || [];
  return availableModels(bridge).find(m => assigned.includes(modelKey(m)));
}

let stopPersonal;
export async function shutdown() { await stopPersonal?.(); stopPersonal = undefined; }

export function init({ cfg, bridge, registerHttp, log }) {
  if ((!cfg.personal || cfg.token !== undefined) && (typeof cfg.token !== 'string' || cfg.token.length < 32)) throw Error('pstore-console requires a dedicated service token');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const grants = readGrants();
  const pending = new Set();
  const models = () => availableModels(bridge);
  const allowed = (role, owner, project) => role === 'personal'
    ? (cfg.personal.projects.includes(project) ? models().map(modelKey) : [])
    : (grants[grantKey(owner, project)] || []);
  const catalog = (role, owner) => listProjects().filter(p => role === 'admin' || allowed(role, owner, p.id).length).map(p => ({
    id: p.id, name: p.name, models: models().map(m => ({ id: modelKey(m), name: m.model || m.label,
      enabled: allowed(role, owner, p.id).includes(modelKey(m)) })).filter(m => role === 'admin' || m.enabled),
  }));

  async function dispatch(role, a) {
    if (a.action === 'projects') return { projects: catalog(role, a.owner) };
    const project = projectById(a.project);
    if (!project) fail(404, '项目不存在');
    const key = grantKey(a.owner, project.id);
    if (role === 'admin' && a.action === 'assign') {
      const allowed = models().map(modelKey);
      if (!Array.isArray(a.models) || a.models.some(m => !allowed.includes(m))) fail(400, '模型无效');
      const next = { ...grants, [key]: [...new Set(a.models)] };
      fs.writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
      Object.assign(grants, next);
      return { ok: true };
    }
    const assigned = () => allowed(role, a.owner, project.id);
    if (role === 'admin' || !assigned().length) fail(404, '项目尚未分配');
    const identity = role === 'personal' ? JSON.stringify([new URL(cfg.personal.url).origin, a.owner]) : a.owner;
    const prefix = chatPrefix(identity, project.id);
    if (a.action === 'list') {
      return { chats: bridge.sessionsSnapshot().filter(s => s.project === project.id && s.session_id.startsWith(prefix))
        .map(s => ({ id: s.session_id.slice(prefix.length), title: s.remark || s.title || '新对话', time: s.last_msg_ts || 0 }))
        .sort((a, b) => b.time - a.time) };
    }
    if (!['history', 'send'].includes(a.action) || typeof a.chat !== 'string' || !/^[0-9a-f]{32}$/.test(a.chat)) fail(400, '会话无效');
    const sid = prefix + a.chat;
    let s = bridge.sessions.get(sid);
    if (a.action === 'history') {
      let entries = s?.turn_log;
      if (!entries) {
        try {
          entries = fs.readFileSync(path.join(WORKSPACES, sid, 'turnlog.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
        } catch (err) { if (err.code !== 'ENOENT') throw err; entries = []; }
      }
      const messages = entries.filter(m => ['user', 'cc', 'sys'].includes(m.role)).slice(-100)
        .map(m => ({ id: m.id, role: m.role, text: String(m.text).slice(0, 16000) }));
      return { messages, active: !!(s?.turn_active || pending.has(sid)) };
    }
    const model = models().find(m => modelKey(m) === a.model && assigned().includes(a.model));
    if (!model || typeof a.text !== 'string' || !a.text.trim() || a.text.length > 8000) fail(400, '请选择已分配的模型并填写消息（最多 8000 字符）');
    if (pending.has(sid) || s?.turn_active || bridge.activeCount() >= bridge.maxActive) fail(409, '会话或执行器正忙，请稍后重试');
    pending.add(sid);
    try {
      if (!s || s.closed) {
        await bridge.newSession(null, { session_id: sid, project: project.id, backend: 'codex',
          channel: model.channel, model: model.model, permission_mode: 'read-only' }, null, false);
        s = bridge.sessions.get(sid);
      }
      if (!s || s.closed || s.backend !== 'codex' || s.cwd !== project.path || s.permission_mode !== 'read-only') fail(409, '项目会话不可用，请检查执行器配置');
      await s.setChannel(model.channel ? channelByName(model.channel) : null, model.model || null, null, !model.channel);
      if (!assigned().includes(a.model)) fail(409, '项目权限已变更');
      if (!await s.startTurn(a.text.trim(), sid, [])) fail(503, 'Codex 启动失败');
      return { ok: true };
    } finally { pending.delete(sid); }
  }
  if (cfg.personal) stopPersonal = connectPersonal(cfg.personal, dir, dispatch, log);
  if (!cfg.token) return;
  registerHttp(route, async (req, res) => {
    function reply(status, data) {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(data));
    }
    try {
      if (req.method !== 'POST' || !safeEqual(req.headers.authorization, 'Bearer ' + cfg.token)) return reply(403, { message: '服务鉴权失败' });
      const role = req.url === route + '/dev' ? 'dev' : req.url === route + '/admin' ? 'admin' : '';
      if (!role) return reply(404, {});
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) fail(413, '请求过大');
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { fail(400, '无效 JSON'); }
      if (!body || typeof body.owner !== 'string' || !body.owner) fail(400, '缺少开发者');
      reply(200, await dispatch(role, body));
    } catch (err) { reply(err.status || 500, { message: err.status ? err.message : '执行器请求失败' }); }
  });
}
