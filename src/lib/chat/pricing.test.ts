import { describe, expect, it } from 'vitest';
import { chatModels } from '@/lib/chat/config';
import { pickMemories } from '@/lib/chat/memory';
import { addUsage, costUsd, NO_USAGE, priceFor } from '@/lib/chat/pricing';
import { buildSystemPrompt, kstDateLabel, questionNote } from '@/lib/chat/prompt';
import { budgetState, isMonthKey } from '@/lib/chat/usage';

describe('costUsd', () => {
  it('prices each kind of token and each search', () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 100_000, cacheWriteTokens: 200_000, cacheReadTokens: 500_000, webSearches: 2 };
    // 4 + 2 + 1 + 0.1 + 0.02
    expect(costUsd('claude-opus-5-5', usage)).toBeCloseTo(7.12, 6);
    // 2 + 1 + 0.5 + 0.05 + 0.02
    expect(costUsd('claude-sonnet-5-5', usage)).toBeCloseTo(3.57, 6);
  });

  it('uses the long-prompt rate for Haiku above 100K prompt tokens', () => {
    expect(costUsd('claude-haiku-5-5', { ...NO_USAGE, inputTokens: 100_000, outputTokens: 1000 })).toBeCloseTo(0.0105, 6);
    expect(costUsd('claude-haiku-5-5', { ...NO_USAGE, inputTokens: 60_000, cacheReadTokens: 60_000, outputTokens: 1000 })).toBeCloseTo(0.03 + 0.003 + 0.0025, 6);
  });

  it('matches dated ids by prefix and costs unknown models at the top rate', () => {
    expect(priceFor('claude-sonnet-5-5-20260901').input).toBe(2);
    expect(priceFor('some-future-model').input).toBe(4);
  });

  it('adds usage field by field', () => {
    const a = { inputTokens: 1, outputTokens: 2, cacheWriteTokens: 3, cacheReadTokens: 4, webSearches: 5 };
    expect(addUsage(a, a)).toEqual({ inputTokens: 2, outputTokens: 4, cacheWriteTokens: 6, cacheReadTokens: 8, webSearches: 10 });
  });
});

describe('budget and config helpers', () => {
  it('warns from 80% and blocks at 100%', () => {
    expect(budgetState(79.99, 100)).toBe('ok');
    expect(budgetState(80, 100)).toBe('warn');
    expect(budgetState(100, 100)).toBe('blocked');
  });

  it('validates month keys', () => {
    expect(isMonthKey('2026-11')).toBe(true);
    expect(isMonthKey('2026-13')).toBe(false);
    expect(isMonthKey("2026-11'; DROP")).toBe(false);
  });

  it('lists the fallback model only when set and different', () => {
    expect(chatModels({ model: 'a', fallbackModel: 'b' })).toEqual(['a', 'b']);
    expect(chatModels({ model: 'a', fallbackModel: 'a' })).toEqual(['a']);
    expect(chatModels({ model: 'a', fallbackModel: '' })).toEqual(['a']);
  });
});

describe('system prompt', () => {
  const now = new Date('2026-11-29T16:30:00Z'); // 2026-11-30 01:30 in Korea

  it('uses the Korean calendar day', () => {
    expect(kstDateLabel(now)).toBe('2026-11-30 (월)');
  });

  it('notes the Korean time on each question, and when search is off', () => {
    expect(questionNote(true, now)).toBe('[현재 시각: 2026-11-30 (월) 01:30]');
    expect(questionNote(false, now)).toContain('01:30 · 웹 검색 꺼짐');
  });

  it('includes memory and handoff sections only when given', () => {
    const plain = buildSystemPrompt({ now, memory: '' });
    expect(plain).toContain('2026-11-30 (월)');
    expect(plain).not.toContain('지난 대화 메모');
    const full = buildSystemPrompt({ now, memory: '- 아이는 7살', handoff: '여행 계획 중' });
    expect(full).toContain('- 아이는 7살');
    expect(full).toContain('여행 계획 중');
    expect(full.indexOf('여행 계획 중')).toBeLessThan(full.indexOf('- 아이는 7살'));
  });

  it('is identical for the same inputs (it is a cache key)', () => {
    expect(buildSystemPrompt({ now, memory: 'm' })).toBe(buildSystemPrompt({ now, memory: 'm' }));
  });
});

describe('pickMemories', () => {
  const date = new Date('2026-11-20T03:00:00Z');

  it('keeps whole memories, newest first, within the limit', () => {
    const memories = [
      { content: 'a'.repeat(100), date },
      { content: 'b'.repeat(100), date },
      { content: 'c'.repeat(100), date },
    ];
    const picked = pickMemories(memories, 240);
    expect(picked).toContain('a'.repeat(100));
    expect(picked).toContain('b'.repeat(100));
    expect(picked).not.toContain('c');
    expect(picked.startsWith('(2026-11-20)')).toBe(true);
  });

  it('returns an empty string when there is nothing', () => {
    expect(pickMemories([], 1000)).toBe('');
  });
});
