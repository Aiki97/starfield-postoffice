/**
 * 星穹邮局 · 环境自检脚本
 *
 * 运行：node scripts/health-check.mjs
 * 用途：在"子进程崩溃"类环境故障后快速确认构建/测试链路是否恢复。
 */
import { execFileSync } from 'child_process';

const run = (label, cmd, args) => {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf-8', timeout: 120000, shell: true });
    console.log('✅ ' + label);
    return out;
  } catch (e) {
    console.log('❌ ' + label + ' (exit ' + e.status + ')');
    return null;
  }
};

console.log('==== 星穹邮局 · 环境自检 ====');
console.log('Node:', process.version);

run('node 子进程正常', 'node', ['-e', 'console.log(1)']);
run('TypeScript 类型检查 (tsc)', 'npx', ['tsc', '-b', '--pretty', 'false']);
const testOut = run('单元测试 (vitest)', 'npx', ['vitest', 'run']);
if (testOut) {
  const s = testOut.split('\n').filter(l => l.includes('Test Files') || l.includes('Tests '));
  console.log(s.join('\n'));
}
run('生产构建 (vite build)', 'npx', ['vite', 'build']);
console.log('==== 自检完成 ====');
