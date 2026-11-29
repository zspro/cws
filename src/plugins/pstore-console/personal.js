import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// The credential is generated locally before redeeming the code. If the HTTP
// acknowledgement is lost, polling can still authenticate after a restart.
export function connectPersonal(config, dir, dispatch, log) {
  const base = new URL(config.url);
  if (!(base.protocol === 'https:' || (base.protocol === 'http:' && ['127.0.0.1','[::1]','localhost'].includes(base.hostname))) ||
      base.username || base.password || base.search || base.hash) throw Error('personal.url requires HTTPS or loopback HTTP');
  if (!Array.isArray(config.projects) || !config.projects.length || config.projects.some(p => typeof p !== 'string' || !p)) throw Error('personal.projects needs registered project IDs');
  const target = new URL('/api/pstore/agent-runner/', base);
  const file = path.join(dir, 'personal.json');
  let state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  const code = config.pair_code;
  if (code && !/^[0-9a-f]{64}$/.test(code)) throw Error('invalid personal.pair_code');
  const codeHash = code && crypto.createHash('sha256').update(code).digest('hex');
  if (!state || state.origin !== base.origin || (code && codeHash !== state.codeHash)) {
    if (!code) throw Error('personal.pair_code required for initial binding');
    state = { origin: base.origin, codeHash, token: crypto.randomBytes(32).toString('hex') };
    fs.writeFileSync(file + '.tmp', JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  }
  const stop = new AbortController();
  async function post(endpoint, body) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    stop.signal.addEventListener('abort', cancel, { once: true });
    if (stop.signal.aborted) cancel();
    const timeout = setTimeout(cancel, 20000);
    try {
      const res = await fetch(new URL(endpoint, target), { method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.token }, body: JSON.stringify(body) });
      return { status: res.status, json: res.status === 200 ? await res.json() : null };
    } finally { clearTimeout(timeout); stop.signal.removeEventListener('abort', cancel); }
  }
  async function run() {
    let backoff = 1000;
    while (!stop.signal.aborted) {
      try {
        const job = await post('poll', {});
        if (job.status === 401 && code) {
          const exchange = await post('exchange', { code, token: state.token });
          if (exchange.status !== 200) throw Error('binding rejected, generate a new pairing code');
          continue;
        }
        if (job.status === 204) { backoff = 1000; continue; }
        if (job.status !== 200) throw Error('poll HTTP ' + job.status);
        const { id, command } = job.json;
        let status = 200, data;
        try {
          if (!command || typeof command.owner !== 'string' || !command.owner ||
              !['projects','list','history','send'].includes(command.action)) throw Object.assign(Error('无效请求'), { status: 400 });
          data = await dispatch('personal', command);
        } catch (err) { status = err.status || 500; data = { message: err.status ? err.message : '本机执行失败' }; }
        const result = await post('result', { id, status, data });
        if (![204,404].includes(result.status)) throw Error('result HTTP ' + result.status);
        backoff = 1000;
      } catch (err) {
        if (stop.signal.aborted) return;
        log('pstore_personal_disconnect', { error: err.message });
        await delay(backoff, null, { signal: stop.signal }).catch(() => {});
        backoff = Math.min(backoff * 2, 30000);
      }
    }
  }
  const running = run();
  return async () => { stop.abort(); await running; };
}
