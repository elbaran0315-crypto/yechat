// The one place prices live (DESIGN.md 4.2). USD per million tokens, checked 2026-11-29.
// When a price changes or a new model is used, edit this table only. Costs already
// stored in the database keep the price of the day they were recorded.

export interface ModelPrice {
  input: number;
  output: number;
  cacheWrite: number; // 5-minute cache writes
  cacheRead: number;
  // Some models charge more once a prompt passes a size; the whole request is then
  // billed at these rates.
  longPrompt?: { aboveInputTokens: number; input: number; output: number; cacheWrite: number; cacheRead: number };
}

// Matched by prefix, so a dated id such as `claude-opus-5-5-20260901` still finds its row.
const PRICES: [prefix: string, price: ModelPrice][] = [
  ['claude-opus-5-5', { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 }],
  ['claude-sonnet-5-5', { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 }],
  [
    'claude-haiku-5-5',
    {
      input: 0.1,
      output: 0.5,
      cacheWrite: 0.125,
      cacheRead: 0.01,
      longPrompt: { aboveInputTokens: 100_000, input: 0.5, output: 2.5, cacheWrite: 0.625, cacheRead: 0.05 },
    },
  ],
];

// A model missing from the table is costed as the most expensive row, so the budget
// guard errs on the side of stopping early rather than overspending unnoticed.
const UNKNOWN_MODEL_PRICE: ModelPrice = PRICES[0][1];

export const WEB_SEARCH_USD = 10 / 1000;

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  webSearches: number;
}

export const NO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, webSearches: 0 };

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    webSearches: a.webSearches + b.webSearches,
  };
}

export function hasUsage(usage: TokenUsage): boolean {
  return Object.values(usage).some((value) => value > 0);
}

export function priceFor(model: string): ModelPrice {
  return PRICES.find(([prefix]) => model.startsWith(prefix))?.[1] ?? UNKNOWN_MODEL_PRICE;
}

// An estimate: the Console is the source of truth for what is actually billed.
export function costUsd(model: string, usage: TokenUsage): number {
  const base = priceFor(model);
  const promptTokens = usage.inputTokens + usage.cacheWriteTokens + usage.cacheReadTokens;
  const price = base.longPrompt && promptTokens > base.longPrompt.aboveInputTokens ? base.longPrompt : base;
  const tokens =
    usage.inputTokens * price.input +
    usage.outputTokens * price.output +
    usage.cacheWriteTokens * price.cacheWrite +
    usage.cacheReadTokens * price.cacheRead;
  return tokens / 1_000_000 + usage.webSearches * WEB_SEARCH_USD;
}
