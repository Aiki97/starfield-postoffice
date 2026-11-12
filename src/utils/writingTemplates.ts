/**
 * 星穹邮局 · 写信场景模板
 *
 * 只做一件事：把一句可信的开头放进光标处，降低空白页焦虑。
 * 不覆盖已有正文；超过 500 字上限时截断模板，不丢用户已经写下的内容。
 */

export interface WritingTemplate {
  id: string;
  /** 模板条上的短标签 */
  label: string;
  /** 插入信纸的开头（可含换行） */
  opener: string;
}

export const WRITING_TEMPLATES: WritingTemplate[] = [
  {
    id: 'to-future-self',
    label: '给一年后的自己',
    opener: '一年后的我：\n\n你好吗？写这封信的时候，我正在想……',
  },
  {
    id: 'to-parents',
    label: '给爸妈',
    opener: '爸、妈：\n\n有些话当面说不出口，所以想先交给星星。',
  },
  {
    id: 'graduation',
    label: '毕业那天',
    opener: '毕业快乐。\n\n如果很多年后再想起这一天，我希望自己记得：',
  },
  {
    id: 'secret-crush',
    label: '说不出口的喜欢',
    opener: '有句话，我一直没敢当面说：',
  },
  {
    id: 'sleepless-night',
    label: '失眠的夜',
    opener: '现在是凌晨，我还是睡不着。\n\n脑子里反复出现的，是……',
  },
  {
    id: 'make-peace',
    label: '和过去的自己和解',
    opener: '过去的我：\n\n有些事，我想现在终于可以放下了。',
  },
];

export interface InsertTemplateResult {
  text: string;
  /** 插入后光标应落到的位置 */
  cursor: number;
  inserted: boolean;
}

/**
 * 在 [start, end) 处插入模板。
 *
 * - 光标前不是换行时补两个换行，避免开头句黏在正文后面
 * - 限制总长度（默认 500），但不截断用户已有正文
 * - 选区会被模板替代，符合「选中一段再换开头」的直觉
 */
export const insertTemplateAt = (
  text: string,
  opener: string,
  start: number,
  end: number,
  limit = 500,
): InsertTemplateResult => {
  const length = text.length;
  const rawStart = Number.isFinite(start) ? Math.trunc(start) : length;
  const rawEnd = Number.isFinite(end) ? Math.trunc(end) : rawStart;
  const safeStart = Math.max(0, Math.min(rawStart, length));
  const safeEnd = Math.max(safeStart, Math.min(rawEnd, length));

  const before = text.slice(0, safeStart);
  const after = text.slice(safeEnd);
  const lead = before.length > 0 && !before.endsWith('\n') ? '\n\n' : '';
  const capacity = Math.max(0, limit - before.length - lead.length - after.length);
  if (!opener || capacity === 0) {
    return { text, cursor: safeStart, inserted: false };
  }

  const snippet = opener.slice(0, capacity);
  return {
    text: before + lead + snippet + after,
    cursor: before.length + lead.length + snippet.length,
    inserted: true,
  };
};
