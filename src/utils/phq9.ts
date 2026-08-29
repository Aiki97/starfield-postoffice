/**
 * PHQ-9 抑郁自评量表 · 纯函数模块
 *
 * 定位：情绪关怀链的"用户显式自评"一环（情绪趋势=AI 隐性观察，PHQ-9=标准化自评）。
 * 边界（重要）：
 * - 只做"自评参考"，绝不诊断。文案全部为陪伴/引导，不输出任何医学判定。
 * - 重度（>=20）或第 9 项（自伤意念）阳性时 -> 只做求助渠道转介（与危机干预同一话术）。
 * - 不存储、不上报自评结果（本地瞬时工具，隐私优先）。
 *
 * 评分：9 项 0-3 分，总分 0-27；0-4 无/极轻微，5-9 轻度，10-14 中度，
 * 15-19 中重度，20-27 重度。第 9 项 >=1 即触发求助转介。
 */

export interface Phq9Item {
  id: number;
  question: string;
}

/** PHQ-9 九项问题（过去两周内） */
export const PHQ9_ITEMS: Phq9Item[] = [
  { id: 1, question: "做事时提不起劲或没有兴趣" },
  { id: 2, question: "感到心情低落、沮丧或绝望" },
  { id: 3, question: "入睡困难、睡不安稳或睡眠过多" },
  { id: 4, question: "感觉疲倦或没有活力" },
  { id: 5, question: "食欲不振或吃太多" },
  { id: 6, question: "觉得自己很糟，或觉得自己很失败、让自己或家人失望" },
  { id: 7, question: "对事物专注有困难，例如看报纸或看电视时" },
  { id: 8, question: "行动或说话速度缓慢到别人已经察觉，或正好相反——变得比平日更烦躁、坐立不安" },
  { id: 9, question: "有不如死掉、或用某种方式伤害自己的念头" },
];

/** 频率选项（0-3 分） */
export const PHQ9_OPTIONS: { label: string; value: number }[] = [
  { label: "从来没有", value: 0 },
  { label: "有几天", value: 1 },
  { label: "一半以上天数", value: 2 },
  { label: "几乎每天", value: 3 },
];

/** 分级阈值（min 含，max 含） */
export const PHQ9_LEVELS = [
  { min: 0, max: 4, level: "minimal", label: "状态平稳" },
  { min: 5, max: 9, level: "mild", label: "轻微波动" },
  { min: 10, max: 14, level: "moderate", label: "中度负担" },
  { min: 15, max: 19, level: "moderately_severe", label: "较重的负担" },
  { min: 20, max: 27, level: "severe", label: "沉重的负担" },
] as const;

export type Phq9Level = (typeof PHQ9_LEVELS)[number]["level"];

/** 第 9 项序号（自伤意念，数组中下标 8） */
export const PHQ9_SUICIDAL_INDEX = 8;

/** 需要转介的得分临界（>= 此值 -> 转介求助通道） */
export const PHQ9_REFERRAL_SCORE = 20;

export interface Phq9Result {
  total: number;
  level: Phq9Level;
  label: string;
  /** 第 9 项是否有任何自伤意念（>=1）—— 无条件触发求助提示 */
  riskItem9: boolean;
  /** 是否需要转介（重度 或 第 9 项阳性） */
  needsReferral: boolean;
  /** 分级陪伴文案（非诊断、温和、面向"接下来怎么办"） */
  advice: string;
  /** 结果页标题 */
  title: string;
}

/** 分级文案（人性化陪伴，不出现任何诊断性措辞） */
const ADVICE: Record<Phq9Level, string> = {
  minimal:
    "最近两周的你，大部分时间还是舒展的。偶尔的阴天也正常——它们不会改变你晴朗的底色。继续照顾好自己就好。",
  mild:
    "最近有些日子变得沉一点了，但这还在每个人都会经历的范围里。可以试着把一小件高兴的事留到明天——或者干脆来给星星写封信，把重量分出去一点。",
  moderate:
    "这些日子，你背上的东西有点沉了。别硬撑，把话写下来，或找一个愿意听的人——倾诉本身就有重量。星星也会一直在这里陪你。",
  moderately_severe:
    "这两个星期，你扛得比平时辛苦很多。这样的重量不该一个人扛——请务必找家人、朋友或专业人士好好聊一聊，你值得被认真接住。",
  severe:
    "这段时间的你，正在承受非常重的负担。请一定不要独自硬扛——现在就可以联系身边的人，或拨打专业的心理援助热线（见下方）。你不需要一个人度过这一切。",
};

const TITLES: Record<Phq9Level, string> = {
  minimal: "你最近的状态，比想象中舒展",
  mild: "星星看到你偶尔的阴天",
  moderate: "星星想轻轻地抱抱你",
  moderately_severe: "你值得被认真接住",
  severe: "此刻，请先照顾自己",
};

const clampAnswer = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(3, Math.trunc(n))) : 0;
};

/** 由 9 项作答（0-3）计算 PHQ-9 结果 */
export const scorePhq9 = (answers: readonly number[]): Phq9Result => {
  const safe = answers.slice(0, 9).map(clampAnswer);
  while (safe.length < 9) safe.push(0);

  const total = safe.reduce((sum, v) => sum + v, 0);
  const riskItem9 = safe[PHQ9_SUICIDAL_INDEX] >= 1;
  const levelRow = PHQ9_LEVELS.find((row) => total >= row.min && total <= row.max)!;

  return {
    total,
    level: levelRow.level,
    label: levelRow.label,
    riskItem9,
    needsReferral: total >= PHQ9_REFERRAL_SCORE || riskItem9,
    advice: ADVICE[levelRow.level],
    title: TITLES[levelRow.level],
  };
};

/** PHQ-9 结果展示时的免责声明（伴随任何结果出现，防止被误读为诊断） */
export const PHQ9_DISCLAIMER =
  "本自评仅供参考，不能替代专业评估与诊断。";