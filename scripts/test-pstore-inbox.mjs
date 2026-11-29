import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

test('bootstrap, capacity, spawn retry and durable ticket delivery', async t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cws-inbox-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(path.join(root, 'src'), path.join(dir, 'src'), { recursive: true });
  fs.copyFileSync(path.join(root, 'package.json'), path.join(dir, 'package.json'));
  const bin = path.join(dir, 'mock-codex.mjs');
  const project = path.join(dir, 'checkout');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(dir, 'projects.json'), JSON.stringify({ projects: [{ id: 'p', path: project }] }));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ codex_bin: bin }));
  const { subscription } = await import(pathToFileURL(path.join(dir, 'src/plugins/pstore/index.js')));
  const { CodexSession } = await import(pathToFileURL(path.join(dir, 'src/codex-session.js')));
  const requests = [];
  const token = 'pst_' + 'a'.repeat(40);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    assert.equal(url.pathname, '/api/pstore/dev/tickets/agent-inbox');
    assert.equal(url.searchParams.get('appid'), 'calc');
    assert.equal(req.headers.authorization, 'Bearer ' + token);
    const after = url.searchParams.get('after');
    requests.push(after);
    res.end(JSON.stringify(after === 'latest' ? { cursor: 9, items: [] } : {
      cursor: 10, items: after === '9' ? [{ seq: 10, id: 'ticket1', appid: 'calc', subject: '启动闪退', body: '测试反馈' }] : [],
    }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  let busy = true;
  const bridge = {
    sessions: new Map(), conns: [], maxActive: 1, activeCount: () => Number(busy),
    turnGate: async () => {}, notifyCapacityChange() {}, setRemarkCore(sid, remark) { assert.match(remark, /启动闪退/); },
    async newSession(ws, opts) {
      assert.equal(opts.project, 'p');
      this.sessions.set(opts.session_id, new CodexSession(this, opts.session_id, ws, {
        project: opts.project, cwd: project, backend: opts.backend, permissionMode: opts.permission_mode,
      }));
    },
  };
  const logs = [];
  const ctx = { cfg: { base_url: 'http://127.0.0.1:' + server.address().port, projects: { calc: 'p' }, token },
    bridge, log: (event, info) => logs.push({ event, info }) };
  const state = path.join(dir, 'state');
  const worker = subscription(ctx, state);
  await worker.tick();
  await worker.tick();
  assert.equal(bridge.sessions.size, 0);
  busy = false;
  await worker.tick(); // missing Codex executable
  assert.equal(logs.at(-1).event, 'pstore_poll_error');
  fs.copyFileSync(path.join(root, 'scripts/mock-codex.mjs'), bin);
  fs.chmodSync(bin, 0o700);
  await worker.tick();
  assert.equal(logs.at(-1).event, 'pstore_ticket_accepted', JSON.stringify(logs));
  const [session] = bridge.sessions.values();
  assert.deepEqual(session._buildArgs('test').slice(5, 7), ['--sandbox', 'read-only']);
  for (let i = 0; i < 100 && session.turn_active; i++) await delay(20);
  assert.ok(session.turn_log.some(entry => entry.role === 'cc'), JSON.stringify(session.turn_log));
  worker.stop();
  const restarted = subscription(ctx, state);
  await restarted.tick();
  restarted.stop();
  assert.deepEqual(requests, ['latest', '9', '9', '9', '10']);
  assert.equal(logs.filter(entry => entry.event === 'pstore_ticket_accepted').length, 1);
});
