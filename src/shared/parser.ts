import type { ParsedQuickInput } from './types';

export function parseQuickInput(raw: string): ParsedQuickInput {
  const tags = new Set<string>();
  const words: string[] = [];
  let priority: ParsedQuickInput['priority'] = 'normal';

  for (const token of raw.trim().split(/\s+/u)) {
    if (/^[!！](?:重要|高)?$/u.test(token)) {
      priority = 'high';
      continue;
    }
    // URL fragments and punctuation are part of the link.
    if (/^(?:[a-z][a-z\d+.-]*:\/\/|www\.)/iu.test(token)) {
      words.push(token);
      continue;
    }
    words.push(token.replace(/#([\p{L}\p{N}_-]+)/gu, (_, tag: string) => {
      tags.add(tag);
      return ' ';
    }));
  }
  return {
    title: words.join(' ').replace(/\s+/gu, ' ').trim() || raw.trim(),
    tags: [...tags],
    priority,
  };
}
