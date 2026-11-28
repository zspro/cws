#!/usr/bin/env node
// 对启用了 WebUI 和 OneBot 的隔离服运行；不连接真实 QQ。
// CWS_TEST_URL=http://127.0.0.1:18723 CWS_TEST_TOKEN=... CWS_TEST_ONEBOT_TOKEN=... node scripts/test-fastify-boundaries.mjs
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import WebSocket from 'ws';

const base = new URL(process.env.CWS_TEST_URL || 'http://127.0.0.1:18723');
const token = process.env.CWS_TEST_TOKEN || 'polltest_tok';
const onebotToken = process.env.CWS_TEST_ONEBOT_TOKEN || 'onebot-local-test';
if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1') {
  throw new Error('Run this suite against an isolated local HTTP server only');
}

function request(path, options = {}) {
  return fetch(new URL(path, base), { signal: AbortSignal.timeout(7000), ...options });
}
async function open() {
  const r = await request('/p/open', { method: 'POST', body: JSON.stringify({ token }) });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const { pid } = await r.json();
  assert.match(pid, /^[0-9a-f]{32}$/);
  return { 'x-cws-poll': pid };
}
async function close(headers) {
  const r = await request('/p/close', { method: 'POST', headers });
  assert.equal(r.status, 200);
  await r.body?.cancel();
}

const UP_LIMIT = 80 * 1024 * 1024;
const padding = Buffer.alloc(1024 * 1024, ' ');
function upload(headers, size) {
  return new Promise((resolve, reject) => {
    const prefix = Buffer.from('{"action":"ping","echo":"upload-limit"}');
    const req = http.request(new URL('/p/up', base), {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/octet-stream', 'content-length': size },
      signal: AbortSignal.timeout(20_000),
    }, async (res) => {
      try {
        const body = [];
        for await (const chunk of res) body.push(chunk);
        resolve([res.statusCode, JSON.parse(Buffer.concat(body).toString()), res.headers]);
      } catch (error) { reject(error); }
    });
    req.once('error', reject);
    (async () => {
      if (!req.write(prefix)) await once(req, 'drain');
      for (let n = size - prefix.length; n > 0; n -= padding.length) {
        if (!req.write(padding.subarray(0, Math.min(n, padding.length)))) await once(req, 'drain');
      }
      req.end();
    })().catch(reject);
  });
}

async function filesAndUpgrade() {
  const web = await request('/');
  assert.equal(web.status, 200);
  assert.match(web.headers.get('content-type'), /^text\/html/);
  assert.match(await web.text(), /<script\b/);
  const unknown = await request('/p/not-a-route');
  assert.equal(unknown.status, 404);
  await unknown.body?.cancel();

  // 使用真实 Fastify 入口连插件，不向真实 QQ 发消息。
  const endpoint = new URL('/onebot/', base);
  endpoint.protocol = 'ws:';
  const ws = new WebSocket(endpoint, { handshakeTimeout: 5000, headers: { authorization: 'Bearer ' + onebotToken } });
  try {
    await once(ws, 'open', { signal: AbortSignal.timeout(6000) });
  } finally {
    ws.terminate();
  }
  console.log('PASS 静态 WebUI、未知路由、OneBot WebSocket 升级');
}

async function pollTimeout() {
  const headers = await open();
  try {
    const start = performance.now();
    const r = await request('/p/poll?wait=120', { headers, signal: AbortSignal.timeout(65_000) });
    const elapsed = performance.now() - start;
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).frames, []);
    assert.ok(elapsed >= 54_500 && elapsed < 62_000, '55s clamp, elapsed=' + elapsed);
    console.log('PASS 长轮询等待上限 55 秒');
  } finally {
    await close(headers);
  }
}

async function bodyAndMethod() {
  const headers = await open();
  try {
    const malformed = await request('/p/up', { method: 'POST', headers, body: '{' });
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { code: 'bad_json' });

    const [ok, okBody] = await upload(headers, UP_LIMIT);
    assert.equal(ok, 200);
    assert.deepEqual(okBody, { ok: true });

    // HEAD 不应匹配 GET 路由或消耗该 ping 的下行帧。
    assert.equal((await request('/p/poll?wait=0', { method: 'HEAD', headers })).status, 404);
    const pong = await request('/p/poll?wait=2', { headers });
    assert.equal(pong.status, 200);
    assert.ok((await pong.json()).frames.map(JSON.parse).some((f) => f.post_type === 'pong' && f.echo === 'upload-limit'));
    const [large, error, responseHeaders] = await upload(headers, UP_LIMIT + 1);
    assert.equal(large, 413);
    assert.deepEqual(error, { code: 'too_large' });
    assert.equal(responseHeaders['cache-control'], 'no-store');
    console.log('PASS 方法隔离、错误格式、恰好 80 MiB 接收、超过 1 字节返回 413');
  } finally {
    await close(headers);
  }
}

const results = await Promise.allSettled([filesAndUpgrade(), pollTimeout(), bodyAndMethod()]);
for (const result of results) {
  if (result.status === 'rejected') {
    console.error(result.reason);
    process.exitCode = 1;
  }
}
