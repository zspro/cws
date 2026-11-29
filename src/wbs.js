// wbs.js —— 把 workbuddy-switch（WorkBuddy / CodeBuddy 账号切换、积分监控）内置到
// cws 的 /wbs/ 子路径：静态是仓库 wbs/ 的构建产物（scripts/build-wbs.mjs），
// /wbs/api/* 反代到本机已装的 workbuddy-switch 服务（systemd 独立进程，默认
// 127.0.0.1:57890；本机 57890 被 nginx 占了，走 config.json 的 wbs.url）。
//
// 鉴权：wb-switch 的 API 能切账号、导出全部账号，而它自己只靠「绑 127.0.0.1」防护；
// 经 cws 一转就对公网可达，所以 /wbs/api/* 只认一枚 HttpOnly Cookie——由
// POST /wbs/session 用 cws token 换来（值是 token 的 HMAC，不含 token 本身）。
// 内嵌页是同源 iframe，它的 fetch 自动带 Cookie，上游前端零感知。
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import crypto from 'node:crypto';
import { safeEqual } from './util.js';

const COOKIE = 'cws_wbs';
const COOKIE_MAX_AGE_S = 365 * 86400;
const UPSTREAM_TIMEOUT_MS = 120_000; // /api/credits、/api/update/check 会去查官方接口
const PROBE_TIMEOUT_MS = 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg',
};
const API_PATH_RE = /^\/api\/[A-Za-z0-9_\-/]*$/;

function readBody(req, cap = 4096) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => { if (chunks.reduce((n, b) => n + b.length, 0) + c.length <= cap) chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
}

export function createWbsHandler({ token, url, dir, log = () => {} }) {
  const upstream = String(url || '').replace(/\/+$/, '');
  const cookieVal = crypto.createHmac('sha256', token).update('cws_wbs').digest('base64url');
  let uiVersion = '';
  try { uiVersion = String(JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8')).version || ''); } catch { /* 没构建前端 */ }

  const sendJson = (res, code, obj, headers = {}) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
    res.end(JSON.stringify(obj));
  };

  function cookieOk(req) {
    const raw = String(req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(COOKIE + '='));
    return safeEqual(raw ? raw.slice(COOKIE.length + 1) : '', cookieVal);
  }

  /** 上游服务活着吗：/api/status 是纯本地读，瞬时返回 */
  function probe() {
    return new Promise((resolve) => {
      const req = http.get(upstream + '/api/status', { timeout: PROBE_TIMEOUT_MS }, (r) => {
        let body = '';
        r.setEncoding('utf8');
        r.on('data', (c) => { body += c; });
        r.on('end', () => {
          try { resolve(String(JSON.parse(body).version || '')); } catch { resolve(''); }
        });
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', () => resolve(null));
    });
  }

  function proxyApi(req, res, rest, query) {
    const mod = upstream.startsWith('https:') ? https : http;
    const up = mod.request(upstream + rest + query, {
      method: req.method,
      headers: { 'content-type': req.headers['content-type'] || 'application/json', accept: req.headers.accept || '*/*' },
    }, (ur) => {
      res.writeHead(ur.statusCode || 502, {
        'content-type': ur.headers['content-type'] || 'application/json',
        'cache-control': 'no-store',
      });
      ur.pipe(res);
    });
    up.setTimeout(UPSTREAM_TIMEOUT_MS, () => up.destroy(new Error('upstream timeout')));
    up.on('error', (e) => {
      log('wbs_proxy_err', { err: String(e) });
      if (!res.headersSent) {
        sendJson(res, 502, { code: 'wbs_down', message: 'workbuddy-switch 服务没有响应（systemctl status workbuddy-switch）' });
      } else {
        res.end();
      }
    });
    req.pipe(up);
  }

  function serveStatic(res, rawRest) {
    let rest;
    try { rest = decodeURIComponent(rawRest); } catch { res.writeHead(400).end('bad request'); return; }
    if (rest === '' || rest === '/') rest = '/index.html';
    const file = path.resolve(dir, '.' + (rest.startsWith('/') ? rest : '/' + rest));
    if (file !== dir && !file.startsWith(dir + path.sep)) { res.writeHead(403).end('forbidden'); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  }

  return async function handleWbs(req, res, rawPath) {
    const q = (req.url || '').indexOf('?');
    const query = q >= 0 ? (req.url || '').slice(q) : '';
    if (rawPath === '/wbs') { res.writeHead(302, { location: '/wbs/' + query }).end(); return; }
    const rest = rawPath.slice('/wbs'.length);

    if (rest === '/session' && req.method === 'POST') {
      let body = {};
      try { body = JSON.parse(await readBody(req) || '{}'); } catch { /* 当空处理 */ }
      if (!safeEqual(String(body.token || ''), token)) {
        log('wbs_auth_fail', {});
        sendJson(res, 401, { code: 'auth_rejected' });
        return;
      }
      sendJson(res, 200, { ok: true, ui: uiVersion, server: await probe() }, {
        // 不加 Secure：cws 可能 http / https 两个入口并用，https 下写入的 Secure Cookie
        // 在 http 入口带不上，而 http 入口又无权覆盖它——面板会一直「未授权」
        'set-cookie': `${COOKIE}=${cookieVal}; Path=/wbs; HttpOnly; SameSite=Strict; Max-Age=${COOKIE_MAX_AGE_S}`,
      });
      return;
    }

    if (API_PATH_RE.test(rest) || rest === '/api') {
      if (!cookieOk(req)) { sendJson(res, 401, { code: 'auth_rejected' }); return; }
      proxyApi(req, res, rest, query);
      return;
    }
    serveStatic(res, rest);
  };
}
