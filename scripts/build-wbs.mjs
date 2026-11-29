#!/usr/bin/env node
// 构建 workbuddy-switch 的前端 → 仓库 wbs/，由 cws 挂在 /wbs/ 子路径（src/wbs.js）。
//
// 上游 webui 写死根路径（BrowserRouter + fetch("/api/…")），没法直接挂子路径，
// 所以从上游源码构建一份：打 scripts/wbs-subpath.patch（API 前缀 + hash 路由），
// 以 base=/wbs/ 构建。服务端复用本机已装的 workbuddy-switch（/wbs/api/* 反代过去），
// 前端版本要和它对得上：上游升级后改下面的 VERSION 再跑一遍。
//
//   node scripts/build-wbs.mjs            # 用下面钉住的版本
//   node scripts/build-wbs.mjs 0.1.63     # 临时指定别的版本
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const VERSION = '0.1.62';
const REPO = 'https://github.com/changexbc/workbuddy-switch';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const version = process.argv[2] || VERSION;
const outDir = path.join(root, 'wbs');
const patch = path.join(here, 'wbs-subpath.patch');

function run(cmd, args, cwd, env) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
  if (r.status !== 0) {
    console.error(`build-wbs: ${cmd} ${args.join(' ')} 失败（exit ${r.status}）`);
    process.exit(r.status || 1);
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cws-wbs-'));
const src = path.join(tmp, 'src');
console.log(`build-wbs: 克隆 ${REPO} @ v${version}`);
run('git', ['clone', '-q', '--depth', '1', '--branch', `v${version}`, REPO, src]);
run('git', ['apply', patch], src);
console.log('build-wbs: 安装依赖');
run('npm', ['ci', '--no-fund', '--no-audit'], src);
console.log('build-wbs: 构建 → ' + outDir);
run('npx', ['vite', 'build', '--base=/wbs/', '--outDir', outDir, '--emptyOutDir'], src, {
  VITE_WBS_API_BASE: '/wbs',
  VITE_WBS_HASH_ROUTER: '1',
});

const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: src, encoding: 'utf8' }).stdout.trim();
fs.writeFileSync(path.join(outDir, 'version.json'), JSON.stringify({
  version, commit, built_at: new Date().toISOString(),
}, null, 2) + '\n');
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`build-wbs: 完成，v${version}（${commit.slice(0, 8)}）`);
