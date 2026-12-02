import { describe, expect, it } from 'vitest';
import { parseQuickInput } from '../../src/shared/parser';

describe('parseQuickInput', () => {
  it('extracts ordered unique Chinese and English tags with digits, hyphens and underscores', () => {
    expect(parseQuickInput('  写周报 #工作   for  #team-2 #下周_3 #工作  review ')).toEqual({
      title: '写周报 for review', tags: ['工作', 'team-2', '下周_3'], priority: 'normal',
    });
  });

  it.each(['!', '！', '!重要', '!高', '！重要', '！高'])('detects standalone priority token %s', marker => {
    expect(parseQuickInput(`整理 ${marker} 文档`)).toEqual({ title: '整理 文档', tags: [], priority: 'high' });
    expect(parseQuickInput(`整理文档\t${marker}`).title).toBe('整理文档');
  });

  it('keeps 重要 as a tag, with independently parsed priority', () => {
    expect(parseQuickInput('提交 #重要')).toEqual({ title: '提交', tags: ['重要'], priority: 'normal' });
    expect(parseQuickInput('提交 #重要 !')).toEqual({ title: '提交', tags: ['重要'], priority: 'high' });
  });

  it('preserves ordinary punctuation, URL fragments and exclamation marks within words', () => {
    const text = 'Hello! 完工！ wow!高 https://example.org/!重要?foo=1#part !important';
    expect(parseQuickInput(text)).toEqual({ title: text, tags: [], priority: 'normal' });
  });

  it('uses the trimmed original text when all tokens were removed', () => {
    expect(parseQuickInput(' #tag  !高  ')).toEqual({ title: '#tag  !高', tags: ['tag'], priority: 'high' });
    expect(parseQuickInput(' \t ')).toEqual({ title: '', tags: [], priority: 'normal' });
  });
});
