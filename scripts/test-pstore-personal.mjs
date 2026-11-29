import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

test('personal runner pairs outbound, filters projects and reuses its credential', { timeout: 10000 }, async t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'personal-cws-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(path.join(root,'src'), path.join(dir,'src'), { recursive: true });
  fs.copyFileSync(path.join(root,'package.json'), path.join(dir,'package.json'));
  fs.writeFileSync(path.join(dir,'projects.json'), JSON.stringify({ projects: [
    { id: 'assigned', name: 'Shared', path: dir }, { id: 'private', name: 'Hidden', path: dir },
  ] }));
  const plugin = await import(pathToFileURL(path.join(dir,'src/plugins/pstore-console/index.js')));
  let credential, exchanges = 0, work, resolve;
  const code = 'a'.repeat(64);
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    if (req.url.endsWith('/exchange')) {
      assert.equal(body.code, code);
      assert.match(body.token,/^[0-9a-f]{64}$/);
      credential = body.token; exchanges++;
      return res.end('{}');
    }
    if (req.headers.authorization !== 'Bearer ' + credential) return res.writeHead(401).end();
    if (req.url.endsWith('/result')) {
      resolve(body); return res.writeHead(204).end();
    }
    assert.ok(req.url.endsWith('/poll'));
    if (work) {
      const job = work; work = null;
      res.end(JSON.stringify({ id: 'job1', command: { owner: 'owner', ...job } }));
    } // Otherwise leave the poll waiting until shutdown.
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const personal = { url: 'http://127.0.0.1:' + server.address().port, projects: ['assigned'], pair_code: code };
  const start = () => plugin.init({ cfg: { personal }, log() {}, bridge: { modelsSnapshot: () => [] },
    registerHttp() { assert.fail('outbound-only configuration mounted an HTTP route'); } });
  const request = async command => {
    work = command;
    const done = new Promise(r => { resolve = r; });
    start();
    try { return await done; } finally { await plugin.shutdown(); }
  };
  const result = await request({ action: 'projects' });
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.projects.map(p => p.id), ['assigned']);
  delete personal.pair_code;
  assert.equal((await request({action:'history', project:'private'})).status,404);
  assert.equal((await request({action:'assign', project:'assigned'})).status,400);
  assert.equal(exchanges,1);
});
