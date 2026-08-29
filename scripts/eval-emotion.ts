/**
 * 星穹邮局 · AI 情绪分析效果度量（评测脚本）
 *
 * 用法：
 *   npx tsx scripts/eval-emotion.ts           # 仅本地规则引擎（零成本）
 *   npx tsx scripts/eval-emotion.ts --ai      # 本地 + GLM（glm-4-flash 免费）
 *
 * 输出可量化指标：情绪类型 Top-1 命中率、效价方向一致率。
 * 用途：让"AI 含量"从"调 API"变成"有评测、可演进"——本地规则 vs LLM 的质量对比基准。
 */
import { analyzeEmotionLocal } from '../src/utils/emotionCore';
import { analyzeWithAI } from '../server/aiAnalyze';

interface EvalCase {
  text: string;
  type: string; // 人工标注主情绪
  valence: 'high' | 'low' | 'mid'; // 人工标注效价方向
}

/** 评测集：真实风格的中文情绪表达（含克制/反讽/口是心非的复杂表达） */
const CASES: EvalCase[] = [
  { text: '凌晨三点，我又想起你了。', type: 'longing', valence: 'low' },
  { text: '撑过了今天，明天依然会来。', type: 'hope', valence: 'high' },
  { text: '一个人吃饭，一个人走路，一个人看日落。', type: 'loneliness', valence: 'low' },
  { text: '如果能重来一次，我会把那些话说出口。', type: 'regret', valence: 'low' },
  { text: '终于放下了，感觉整个人都轻了。', type: 'relief', valence: 'high' },
  { text: '明天要面试了，心跳得好快。', type: 'anxiety', valence: 'low' },
  { text: '月亮还是那么圆，可没有人陪我看了。', type: 'loneliness', valence: 'low' },
  { text: '路过那家店，想起我们第一次约会。', type: 'longing', valence: 'mid' },
  { text: '他们说会好起来的，可我一点也感觉不到。', type: 'loneliness', valence: 'low' },
  { text: '第一次看到极光，激动得说不出话。', type: 'hope', valence: 'high' },
  { text: '要是当初没吵架就好了。', type: 'regret', valence: 'low' },
  { text: '考完最后一科，终于可以松一口气了。', type: 'relief', valence: 'high' },
  { text: '闭上眼全是没做完的事。', type: 'anxiety', valence: 'low' },
  { text: '刚搬来新城市，谁也不认识。', type: 'loneliness', valence: 'mid' },
  { text: '收到老朋友的信，眼眶一下子就热了。', type: 'longing', valence: 'high' },
  { text: '我好像……失去重要的人了。', type: 'loneliness', valence: 'low' },
  { text: '春天来了，窗外的花都开了。', type: 'hope', valence: 'high' },
  { text: '加班到十点，地铁末班车只剩我一个人。', type: 'loneliness', valence: 'low' },
  { text: '今天被夸奖了，虽然嘴上说没什么。', type: 'hope', valence: 'high' },
  { text: '那封信一直没寄出去，就一直躺在抽屉里。', type: 'regret', valence: 'low' },
];

/** 10 分制效价 → 方向（与标注口径一致：>=6 高，<=4 低，5 中） */
const dirOf = (v: number): 'high' | 'low' | 'mid' => (v >= 6 ? 'high' : v <= 4 ? 'low' : 'mid');

async function main() {
  const useAI = process.argv.includes('--ai');
  let t1 = 0;
  let vd = 0;
  let aiT1 = 0;
  let aiDone = 0;
  const detail: string[] = [];

  for (const c of CASES) {
    const pred = analyzeEmotionLocal(c.text);
    if (pred.type === c.type) t1++;
    if (dirOf(pred.valence) === c.valence) vd++;

    let aiLine = '';
    if (useAI) {
      const ai = await analyzeWithAI(c.text);
      aiDone++;
      if (ai) {
        if (ai.type === c.type) aiT1++;
        aiLine = `  | GLM: ${ai.type}(${ai.valence})${ai.type === c.type ? ' ✓' : ' ✗'}`;
      } else {
        aiLine = '  | GLM: 降级(null)';
      }
    }

    detail.push(
      `${pred.type === c.type ? '✓' : '✗'} [${c.type}/${c.valence}] 本地→${pred.type}(${pred.valence})${pred.type === c.type ? ' ✓' : ''}${aiLine}  ${c.text.slice(0, 22)}`,
    );
  }

  console.log('\n=== 效果度量报告（星穹邮局 · 情绪分析引擎）===');
  console.log(`样例数: ${CASES.length}（人工标注）`);
  console.log(`情绪类型 Top-1 命中率（本地规则）: ${((t1 / CASES.length) * 100).toFixed(1)}%  (${t1}/${CASES.length})`);
  console.log(`效价方向一致率（本地规则）: ${((vd / CASES.length) * 100).toFixed(1)}%  (${vd}/${CASES.length})`);
  if (useAI && aiDone > 0) {
    console.log(`情绪类型 Top-1 命中率（GLM-4-Flash）: ${((aiT1 / aiDone) * 100).toFixed(1)}%  (${aiT1}/${aiDone})`);
  }
  console.log('\n--- 逐条明细 ---');
  console.log(detail.join('\n'));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});