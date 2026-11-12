import { describe, it, expect } from 'vitest';
import { WRITING_TEMPLATES, insertTemplateAt } from '../src/utils/writingTemplates';

describe('writingTemplates：场景开头插入', () => {
  it('空信纸插入开头，光标落在模板末尾', () => {
    const tpl = WRITING_TEMPLATES[0];
    const result = insertTemplateAt('', tpl.opener, 0, 0);
    expect(result.inserted).toBe(true);
    expect(result.text).toBe(tpl.opener);
    expect(result.cursor).toBe(tpl.opener.length);
  });

  it('正文中途插入时自动补空行，不覆盖原文', () => {
    const result = insertTemplateAt('今天下雨了。', '有些话想对你说：', 6, 6);
    expect(result.text).toBe('今天下雨了。\n\n有些话想对你说：');
    expect(result.cursor).toBe(result.text.length);
  });

  it('选中文字时用模板替换选区，保留前后正文', () => {
    const result = insertTemplateAt('开头/旧内容/结尾', '新开头', 3, 6);
    expect(result.text).toBe('开头/\n\n新开头/结尾');
    expect(result.inserted).toBe(true);
  });

  it('接近 500 字上限时截断模板而不截断用户正文', () => {
    const text = '已'.repeat(495);
    const result = insertTemplateAt(text, '一年后的我：\n\n你好吗？', 495, 495);
    expect(result.inserted).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(500);
    expect(result.text.startsWith(text)).toBe(true);
    expect(result.text.length).toBe(500);
  });

  it('没有剩余空间时不改动信纸', () => {
    const text = '满'.repeat(500);
    const result = insertTemplateAt(text, '开头', 250, 250);
    expect(result.inserted).toBe(false);
    expect(result.text).toBe(text);
  });
});
