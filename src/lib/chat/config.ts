// Server-only settings, read from the environment on every request (so changing .env and
// restarting the container is enough — nothing is baked in at build time).

const EFFORTS = ['low', 'medium', 'high'] as const;

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function positiveNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function emailSet(value: string | undefined): Set<string> {
  return new Set((value ?? '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean));
}

export function chatConfig() {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim() ?? '';
  // Model ids are never hard-coded: they change over time and live in .env instead.
  const model = process.env.CHAT_MODEL?.trim() ?? '';
  return {
    enabled: apiKey !== '' && model !== '',
    apiKey,
    // Only for tests against a local fake of the API. Unset in production.
    baseUrl: (process.env.ANTHROPIC_BASE_URL?.trim() || 'https://api.anthropic.com').replace(/\/+$/, ''),
    model,
    fallbackModel: process.env.CHAT_FALLBACK_MODEL?.trim() ?? '',
    // Titles and memory summaries. Falls back to the chat model when unset.
    summaryModel: process.env.CHAT_SUMMARY_MODEL?.trim() || model,
    // Unset = the model's own default (medium on Opus 5.5).
    effort: EFFORTS.find((level) => level === process.env.CHAT_EFFORT?.trim()) ?? null,
    // Ceiling for one answer, thinking included. Billing is for tokens actually produced.
    maxTokens: positiveInt(process.env.CHAT_MAX_TOKENS, 16_000),
    turnLimit: positiveInt(process.env.CHAT_TURN_LIMIT, 15),
    searchMaxUses: positiveInt(process.env.CHAT_SEARCH_MAX_USES, 3),
    // The basic search tool on purpose. The newer `web_search_20260209` filters results
    // through code execution, and answers built that way came back without citations (no
    // source links to show), cost about the same per search, and its larger tool
    // definition added ~3,000 tokens to every question. Checked with real calls, 2026-11-29.
    searchTool: process.env.CHAT_SEARCH_TOOL?.trim() || 'web_search_20250305',
    dailyLimit: positiveInt(process.env.CHAT_DAILY_LIMIT, 100),
    monthlyBudgetUsd: positiveNumber(process.env.CHAT_MONTHLY_BUDGET_USD, 100),
    adminEmails: emailSet(process.env.ADMIN_EMAILS),
  };
}

export type ChatConfig = ReturnType<typeof chatConfig>;

// The models to try, in order: the main one, then the fallback when it is set and different.
export function chatModels(config: { model: string; fallbackModel: string }): string[] {
  return [config.model, config.fallbackModel].filter((model, index, list) => model !== '' && list.indexOf(model) === index);
}

export function isAdmin(config: { adminEmails: Set<string> }, email: string): boolean {
  return config.adminEmails.has(email.trim().toLowerCase());
}
