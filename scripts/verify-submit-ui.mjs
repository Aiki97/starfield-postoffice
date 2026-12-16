#!/usr/bin/env node
/**
 * 投递失败的界面判定器。
 *
 * 它回答一个问题：投递失败之后，用户会不会看到「寄出成功」？
 *
 * 只看两样东西，缺一即不通过：
 *   1. 决策层的真值表（tests/submitOutcome.test.ts 全绿）
 *   2. 组件确实接在这张表上（LetterModal 调 decideSubmitFailure，
 *      没有残留的 ApiError 分支，结果页渲染未送达提示）
 *
 * 判定器不启动浏览器：React 组件没有 jsdom 环境可跑。
 * 这条边界写在契约的「已知缺口」里，不在这里假装。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const COMPONENT = 'src/components/LetterModal.tsx';
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
}

// ── 1. 决策层真值表 ──────────────────────────────────────────
let tableOk = false;
let tableDetail = '';
try {
  const out = execFileSync('npx', ['vitest', 'run', 'tests/submitOutcome.test.ts', '--reporter=dot'], {
    encoding: 'utf8',
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const m = out.match(/Tests\s+(\d+) passed/);
  tableOk = /Test Files\s+1 passed/.test(out) && !!m;
  tableDetail = m ? m[1] + ' 条断言全绿' : '未读到断言数';
} catch (e) {
  tableDetail = 'vitest 退出非零：' + String(e.stdout ?? e.message).slice(-160).replace(/\s+/g, ' ');
}
check('决策层真值表', tableOk, tableDetail);

// ── 2. 组件接线 ─────────────────────────────────────────────
let src = '';
try {
  src = readFileSync(COMPONENT, 'utf8');
} catch {
  check('读取组件', false, COMPONENT + ' 读不到');
}
if (src) {
  check('组件调用判定函数', /decideSubmitFailure\(apiErr\)/.test(src), 'catch 里应出现 decideSubmitFailure(apiErr)');
  check('组件不自行判定状态码', !/instanceof ApiError/.test(src), '状态码判断应收在 submitOutcome，组件里不许再有一份');
  check('结果页渲染未送达提示', /\{localOnly &&/.test(src), '断网降级必须在结果页说清楚');
  check('提交前重置本地标记', /setLocalOnly\(false\)/.test(src), '否则一次断网之后每次都被标成未送达');
  check('组件引入了未送达文案', /LOCAL_ONLY_NOTICE/.test(src), '文案只有一处定义，避免两处漂移');
}

// ── 输出 ───────────────────────────────────────────────────
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - [...s].reduce((w, c) => w + (c.charCodeAt(0) > 255 ? 2 : 1), 0)));
console.log('\n投递失败的界面判定器');
console.log('='.repeat(60));
for (const r of results) {
  console.log(`  ${r.ok ? '✓' : '✗'} ${pad(r.name, 24)} ${r.detail ?? ''}`);
}
const red = results.filter((r) => !r.ok).length;
console.log('\n' + '='.repeat(60));
console.log(`共 ${results.length} 项，绿 ${results.length - red}，红 ${red}`);
process.exit(red === 0 ? 0 : 1);
