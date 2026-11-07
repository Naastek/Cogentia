#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const run = (command, argv, cwd = root) => {
  const result = spawnSync(command, argv, { cwd, stdio: 'inherit' });
  if (result.error || result.status !== 0) process.exit(result.status || 1);
};
const git = argv => {
  const result = spawnSync('git', argv, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error('无法读取变更，请检查比较基线。');
  return result.stdout.split('\0').filter(Boolean);
};
let base, plan = false, all = false;
const selected = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--base' && args[i + 1]) base = args[++i];
  else if (args[i] === '--check' && args[i + 1]) selected.push(args[++i]);
  else if (args[i] === '--plan') plan = true;
  else if (args[i] === '--all') all = true;
  else throw new Error('用法：check-all.sh [--base <提交>] [--check <检查名>] [--plan] [--all]');
}
const commands = {
  architecture: ['node', ['scripts/verify-architecture.mjs']],
  ui: ['node', ['scripts/verify-ui-contract.mjs']],
};
for (const domain of ['frontend', 'backend']) {
  for (const task of ['typecheck', 'test', 'build', 'lint']) commands[`${domain}:${task}`] = ['npm', ['run', task], resolve(root, domain)];
}
commands.browser = ['npm', ['run', 'e2e'], resolve(root, 'frontend')];
for (const file of readdirSync(resolve(root, 'scripts')).filter(f => /\.test\.mjs$/.test(f))) {
  commands[`scripts:${file}`] = ['node', ['--test', `scripts/${file}`]];
}
if (all) selected.push(...Object.keys(commands));
if (!selected.length) {
  const files = [...git(['diff', '--name-only', '-z', base || 'HEAD', '--']), ...git(['ls-files', '--others', '--exclude-standard', '-z'])];
  for (const domain of ['frontend', 'backend']) {
    if (files.some(f => f.startsWith(`${domain}/`) && !f.endsWith('.md'))) selected.push(`${domain}:typecheck`);
  }
  for (const file of files.filter(f => f.startsWith('scripts/'))) {
    const test = file.endsWith('.test.mjs') ? file : file.replace(/\.(mjs|sh)$/, '.test.mjs');
    if (existsSync(resolve(root, test)) && commands[`scripts:${test.slice(8)}`]) selected.push(`scripts:${test.slice(8)}`);
  }
}
for (const name of selected) if (!commands[name]) throw new Error(`未知检查：${name}`);
if (!selected.length) console.log('没有自动选择的检查；文档核对链接与事实，业务测试按受影响范围直接运行。');
for (const name of new Set(selected)) {
  console.log(`${plan ? '计划' : '执行'}：${name}`);
  if (!plan) run(...commands[name]);
}
