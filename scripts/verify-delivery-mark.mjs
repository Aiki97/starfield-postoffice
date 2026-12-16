#!/usr/bin/env node
/**
 * 「未送达」标记的判定器（未知项 0003 / 基座 0010）。
 *
 * 它回答一个问题：断网降级写下的信，刷新之后在星图上还认得出吗？
 *
 * 只看两样东西，缺一即不通过：
 *   1. 决策层真值表（tests/deliveryState.test.ts、tests/deliveryStore.test.ts 全绿）
 *   2. 组件确实接在这套判定上：降级写 local、服务端来信标 sent、读盘迁移旧数据、
 *      星图卡片与详情面板对 local 渲染「未送达」角标且样式存在。
 *
 * 边界：不启动浏览器（React 没有 jsdom/e2e 环境跑），
 * 「角标在真实浏览器中可见」只到静态接线 + 单测，不含真实点击校准。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const STORE = 'src/store/starStore.ts';
const APP = 'src/App.tsx';
const MODAL = 'src/components/LetterModal.tsx';
const STAR_MAP = 'src/components/StarmapPanel.tsx';
const STAR_PANEL = 'src/components/StarPanel.tsx';
const CSS = 'src/App.module.css';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
}
function read(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    check('读取 ' + path, false, '读不到');
    return '';
  }
}

// ── 1. 决策层真值表 ──────────────────────────────────────────
let tableOk = false;
let tableDetail = '';
try {
  const out = execFileSync(
    'npx',
    ['vitest', 'run', 'tests/deliveryState.test.ts', 'tests/deliveryStore.test.ts', '--reporter=dot'],
    { encoding: 'utf8', shell: true, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const m = out.match(/Tests\s+(\d+) passed/);
  tableOk = /Test Files\s+2 passed/.test(out) && !!m;
  tableDetail = m ? m[1] + ' 条断言全绿' : '未读到断言数';
} catch (e) {
  tableDetail = 'vitest 退出非零：' + String(e.stdout ?? e.message).slice(-160).replace(/\s+/g, ' ');
}
check('决策层真值表', tableOk, tableDetail);

// ── 2. 持久化与接线 ─────────────────────────────────────────
const store = read(STORE);
if (store) {
  check(
    'StarLetter 有 delivery 字段',
    /interface StarLetter \{[\s\S]*?delivery:\s*DeliveryState;/.test(store),
    '投递状态必须跟着信一起持久化',
  );
  check(
    '读盘迁移旧数据',
    /const loadLetters = \(\): StarLetter\[\] => \{[\s\S]*?normalizeDelivery\(l\.delivery\)/.test(store),
    '旧数据没有 delivery：读出时按 sent 归一化',
  );
  check(
    '合并同长度也更新',
    /mergeLetters:[\s\S]*?saveLetters\(merged\);[\s\S]*?set\(\{ letters: merged \}\);/.test(store) &&
      !/merged\.length !== local\.length/.test(store),
    'local → sent 时长度不变，旧判断会把它吞掉',
  );
}

const app = read(APP);
if (app) {
  check('服务端来信标 sent', /delivery:\s*'sent'/.test(app), 'getMyStars 映射出的信 = 服务端已收下');
}

const modal = read(MODAL);
if (modal) {
  check('断网降级记 local', /degradedToLocal = true/.test(modal), 'catch 的 degrade 分支要落下标记');
  check(
    '写信用局部变量落态',
    /delivery:\s*deliveryForSubmit\(degradedToLocal\)/.test(modal),
    '不能读同一函数里 setState 之后仍是旧值的 state',
  );
}

const starMap = read(STAR_MAP);
if (starMap) {
  check('星图卡片取角标', /deliveryBadge\(letter\.delivery\)/.test(starMap), '星图列表要按 delivery 区分');
  check(
    '星图卡片渲染角标',
    /\{undelivered &&/.test(starMap) && /className=\{s\.undelivered\}/.test(starMap),
    'local 的信要有可见的「未送达」标记',
  );
}

const starPanel = read(STAR_PANEL);
if (starPanel) {
  check('详情面板也取角标', /deliveryBadge\(letter\?\.delivery\)/.test(starPanel), '点开星星后仍认得出未送达');
}

const css = read(CSS);
if (css) {
  check('未送达样式存在', /\.letterCard \.undelivered \{/.test(css), '角标要有独立可见的样式');
}

// ── 输出 ───────────────────────────────────────────────────
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - [...s].reduce((w, c) => w + (c.charCodeAt(0) > 255 ? 2 : 1), 0)));
console.log('\n「未送达」标记判定器');
console.log('='.repeat(60));
for (const r of results) {
  console.log(`  ${r.ok ? '✓' : '✗'} ${pad(r.name, 24)} ${r.detail ?? ''}`);
}
const red = results.filter((r) => !r.ok).length;
console.log('\n' + '='.repeat(60));
console.log(`共 ${results.length} 项，绿 ${results.length - red}，红 ${red}`);
process.exit(red === 0 ? 0 : 1);
