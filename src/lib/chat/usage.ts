import pool from '@/lib/db';
import { isAdmin, type ChatConfig } from '@/lib/chat/config';
import type { BudgetState, ChatStatus } from '@/lib/chat/types';

// "This month" and "today" follow the Korean calendar; the database clock is UTC.
const KST = `'Asia/Seoul'`;
const MONTH_START = `(date_trunc('month', now() AT TIME ZONE ${KST}) AT TIME ZONE ${KST})`;
const DAY_START = `(date_trunc('day', now() AT TIME ZONE ${KST}) AT TIME ZONE ${KST})`;

// Warn from this share of the monthly budget.
const WARN_RATIO = 0.8;

export function budgetState(monthUsd: number, budgetUsd: number): BudgetState {
  if (monthUsd >= budgetUsd) return 'blocked';
  if (monthUsd >= budgetUsd * WARN_RATIO) return 'warn';
  return 'ok';
}

// The numbers every screen needs: is chat on, how much of the budget is used, how many
// questions this person asked today. The budget covers everybody together (one API key).
export async function getStatus(config: ChatConfig, email: string): Promise<ChatStatus> {
  const { rows } = await pool.query<{ month_usd: string; today_count: string }>(
    `SELECT
       (SELECT COALESCE(SUM(cost_usd), 0) FROM usage_events WHERE created_at >= ${MONTH_START}) AS month_usd,
       (SELECT COUNT(*) FROM usage_events WHERE user_email = $1 AND kind = 'chat' AND created_at >= ${DAY_START}) AS today_count`,
    [email],
  );
  const monthUsd = Number(rows[0].month_usd);
  return {
    enabled: config.enabled,
    turnLimit: config.turnLimit,
    monthUsd,
    budgetUsd: config.monthlyBudgetUsd,
    budgetState: budgetState(monthUsd, config.monthlyBudgetUsd),
    todayCount: Number(rows[0].today_count),
    dailyLimit: config.dailyLimit,
    isAdmin: isAdmin(config, email),
  };
}

export interface UsageReport {
  month: string; // YYYY-MM
  budgetUsd: number;
  totalUsd: number; // everybody
  mineUsd: number;
  isAdmin: boolean;
  // Admins see everybody's numbers in the three lists below; others only their own.
  daily: { date: string; usd: number; questions: number }[];
  conversations: { id: string | null; title: string; usd: number; questions: number; deleted: boolean }[];
  kinds: { kind: string; usd: number; calls: number }[];
  users: { email: string; usd: number; questions: number }[] | null;
}

export const isMonthKey = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

export async function getUsageReport(config: ChatConfig, email: string, month: string): Promise<UsageReport> {
  const admin = isAdmin(config, email);
  // $1 = first day of the month (KST), $2 = email, $3 = admin flag
  const range = `created_at >= ($1::date::timestamp AT TIME ZONE ${KST}) AND created_at < (($1::date + interval '1 month') AT TIME ZONE ${KST})`;
  const scope = `(${range}) AND ($3 OR user_email = $2)`;
  const params = [`${month}-01`, email, admin];
  const [totals, daily, conversations, kinds, users] = await Promise.all([
    pool.query<{ total: string; mine: string }>(
      `SELECT COALESCE(SUM(cost_usd), 0) AS total, COALESCE(SUM(cost_usd) FILTER (WHERE user_email = $2), 0) AS mine
       FROM usage_events WHERE ${range}`,
      params.slice(0, 2),
    ),
    pool.query<{ date: string; usd: string; questions: string }>(
      `SELECT to_char(created_at AT TIME ZONE ${KST}, 'YYYY-MM-DD') AS date, SUM(cost_usd) AS usd, COUNT(*) FILTER (WHERE kind = 'chat') AS questions
       FROM usage_events WHERE ${scope} GROUP BY 1 ORDER BY 1`,
      params,
    ),
    pool.query<{ id: string | null; title: string; usd: string; questions: string; deleted: boolean }>(
      `SELECT u.conversation_id AS id,
              COALESCE(NULLIF(MAX(c.title), ''), NULLIF(MAX(u.conversation_title), ''), '제목 없음') AS title,
              SUM(u.cost_usd) AS usd, COUNT(*) FILTER (WHERE u.kind = 'chat') AS questions,
              bool_and(c.id IS NULL) AS deleted
       FROM usage_events u LEFT JOIN conversations c ON c.id = u.conversation_id
       WHERE ${scope.replace(/created_at/g, 'u.created_at').replace(/user_email/g, 'u.user_email')}
       GROUP BY u.conversation_id, CASE WHEN u.conversation_id IS NULL THEN u.conversation_title END
       ORDER BY SUM(u.cost_usd) DESC LIMIT 30`,
      params,
    ),
    pool.query<{ kind: string; usd: string; calls: string }>(
      `SELECT kind, SUM(cost_usd) AS usd, COUNT(*) AS calls FROM usage_events WHERE ${scope} GROUP BY kind ORDER BY SUM(cost_usd) DESC`,
      params,
    ),
    admin
      ? pool.query<{ email: string; usd: string; questions: string }>(
          `SELECT user_email AS email, SUM(cost_usd) AS usd, COUNT(*) FILTER (WHERE kind = 'chat') AS questions
           FROM usage_events WHERE ${range} GROUP BY user_email ORDER BY SUM(cost_usd) DESC`,
          params.slice(0, 1),
        )
      : null,
  ]);
  return {
    month,
    budgetUsd: config.monthlyBudgetUsd,
    totalUsd: Number(totals.rows[0].total),
    mineUsd: Number(totals.rows[0].mine),
    isAdmin: admin,
    daily: daily.rows.map((row) => ({ date: row.date, usd: Number(row.usd), questions: Number(row.questions) })),
    conversations: conversations.rows.map((row) => ({
      id: row.deleted ? null : row.id,
      title: row.title,
      usd: Number(row.usd),
      questions: Number(row.questions),
      deleted: row.deleted,
    })),
    kinds: kinds.rows.map((row) => ({ kind: row.kind, usd: Number(row.usd), calls: Number(row.calls) })),
    users: users ? users.rows.map((row) => ({ email: row.email, usd: Number(row.usd), questions: Number(row.questions) })) : null,
  };
}
