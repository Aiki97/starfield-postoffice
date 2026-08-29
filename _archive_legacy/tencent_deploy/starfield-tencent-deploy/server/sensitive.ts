/**
 * 星穹邮局 · 内容安全（本地敏感词审核）
 *
 * 分级策略：
 * 1. 硬性拦截：政治敏感/违法/暴力血腥/色情（直接拒绝入库）
 * 2. 软性标记：广告营销/联系方式（提示修改）
 *
 * 注意：词库为保守的本地基线；生产环境建议叠加腾讯云天御/微信内容安全接口。
 */

/** 硬性拦截词（命中直接拒绝） */
const BLOCK_WORDS = [
  // 暴力血腥
  '杀人', '砍人', '肢解', '碎尸', '炸弹', '枪支', '手枪', '毒品', '冰毒', '海洛因',
  '赌博', '裸聊', '一夜情', '援交', '卖淫', '嫖娼',
  // 政治敏感（保守基线，多为明显违法/分裂内容）
  '台独', '港独', '藏独', '疆独', '法轮功', '颠覆国家',
];

/** 广告营销词（提示修改，不直接拦截——用户可能正常表达） */
const AD_WORDS = ['加微信', '加vx', '加薇', '微商', '代购', '刷单', '兼职日结', '免费领取', '点击链接', '扫码进群', 'v信', 'VX'];

export interface ContentCheckResult {
  ok: boolean;
  /** 拦截级别：block（硬性）/ prompt（提示） */
  level?: 'block' | 'prompt';
  message?: string;
}

export const checkContent = (text: string): ContentCheckResult => {
  const t = text.toLowerCase();

  // 硬性拦截
  for (const w of BLOCK_WORDS) {
    if (t.includes(w)) {
      return {
        ok: false,
        level: 'block',
        message: '内容包含不当信息，请重新表达',
      };
    }
  }

  // 广告提示
  for (const w of AD_WORDS) {
    if (t.includes(w)) {
      return {
        ok: false,
        level: 'prompt',
        message: '内容看起来包含广告信息，请去掉后重试',
      };
    }
  }

  return { ok: true };
};
