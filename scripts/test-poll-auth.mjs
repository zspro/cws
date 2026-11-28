#!/usr/bin/env node
// 仅对隔离服运行：配置下列测试 token，并在 secrets.json 预置 --otp。
import assert from 'node:assert/strict';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const base = arg('url', 'http://127.0.0.1:18642').replace(/\/+$/, '');
const token = arg('token', 'testtok_poll_123');
const otp = arg('otp', 'testotp_poll_once');
async function call(method, path, body, pid) {
  const headers = { ...(body && { 'content-type': 'application/json' }), ...(pid && { 'x-cws-poll': pid }) };
  const r = await fetch(base + path, {
    method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000),
  });
  return [r.status, await r.json()];
}
const open = (t) => call('POST', '/p/open', { token: t });
assert.equal((await open(''))[0], 401);
assert.equal((await open('invalid-test-token'))[0], 401);
const [status, fresh] = await open(otp);
assert.equal(status, 200);
assert.match(fresh.pid, /^[a-f0-9]{32}$/);
assert.equal((await open(otp))[0], 401);
assert.equal((await call('POST', '/p/close', undefined, fresh.pid))[0], 200);
for (const [method, path, body] of [
  ['GET', '/p/poll?wait=0'],
  ['POST', '/p/up', { action: 'ping' }],
  ['POST', '/p/close'],
]) {
  assert.equal((await call(method, path, body))[0], 410);
  assert.equal((await call(method, path, body, fresh.pid))[0], 410);
}
const [normal, active] = await open(token);
assert.equal(normal, 200);
const [sent] = await call('POST', '/p/up', { action: 'ping', echo: 'auth-test' }, active.pid);
assert.equal(sent, 200);
const [polled, reply] = await call('GET', '/p/poll?wait=2', undefined, active.pid);
assert.equal(polled, 200);
assert.ok(reply.frames.map(JSON.parse).some((frame) => frame.post_type === 'pong' && frame.echo === 'auth-test'));
assert.equal((await call('POST', '/p/close', undefined, active.pid))[0], 200);
console.log('PASS 长轮询鉴权、一次性令牌、无效/已关闭 PID、ping/pong');
