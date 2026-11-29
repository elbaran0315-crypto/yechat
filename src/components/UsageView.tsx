'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApiError, apiRequest } from '@/lib/apiRequest';
import { formatUsd } from '@/lib/chat/format';
import type { UsageReport } from '@/lib/chat/usage';

const KIND_LABEL: Record<string, string> = { chat: '답변', chat_failed: '실패한 답변', title: '제목 만들기', summary: '요약·기억' };

function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, monthNumber - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-4 rounded-2xl border border-slate-200 bg-white p-4">
      <h2 className="mb-3 text-sm font-semibold text-slate-700">{title}</h2>
      {children}
    </section>
  );
}

export default function UsageView({ currentMonth }: { currentMonth: string }) {
  const [month, setMonth] = useState(currentMonth);
  const [loaded, setLoaded] = useState<UsageReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    apiRequest<UsageReport>(`/api/usage?month=${month}`)
      .then((data) => {
        if (stale) return;
        setLoaded(data);
        setError(null);
      })
      .catch((loadError) => {
        if (!stale) setError(loadError instanceof ApiError && loadError.serverMessage ? loadError.serverMessage : '사용량을 불러오지 못했어요');
      });
    return () => {
      stale = true;
    };
  }, [month]);

  // While another month loads, the previous one stays hidden rather than mislabelled.
  const report = loaded?.month === month ? loaded : null;
  const ratio = report ? Math.min(1, report.totalUsd / report.budgetUsd) : 0;
  const maxDaily = report ? Math.max(...report.daily.map((day) => day.usd), 0.0001) : 1;
  const [year, monthNumber] = month.split('-');

  return (
    <>
      <div className="mb-4 flex items-center justify-between">
        <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} className="rounded-full px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-200">
          ← 이전 달
        </button>
        <span className="font-medium text-slate-700">
          {year}년 {Number(monthNumber)}월
        </span>
        <button
          type="button"
          onClick={() => setMonth(shiftMonth(month, 1))}
          disabled={month >= currentMonth}
          className="rounded-full px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-200 disabled:opacity-30"
        >
          다음 달 →
        </button>
      </div>

      {error && <div role="alert" className="mb-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
      {!report && !error && <p className="py-10 text-center text-sm text-slate-400">불러오는 중…</p>}

      {report && (
        <>
          <Section title="예산 대비 (가족 전체)">
            <div className="mb-2 flex items-baseline gap-2">
              <span className="text-2xl font-semibold text-slate-800">{formatUsd(report.totalUsd)}</span>
              <span className="text-sm text-slate-400">/ ${report.budgetUsd}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div className={`h-full rounded-full ${ratio >= 1 ? 'bg-rose-500' : ratio >= 0.8 ? 'bg-amber-400' : 'bg-indigo-400'}`} style={{ width: `${ratio * 100}%` }} />
            </div>
            <p className="mt-2 text-xs text-slate-400">
              내가 쓴 금액 {formatUsd(report.mineUsd)} · 앱이 토큰 수로 계산한 추정치예요. 실제 청구 금액은 Claude Console에서 확인하세요.
            </p>
          </Section>

          <Section title={report.isAdmin ? '일별 추이 (전체)' : '일별 추이 (나)'}>
            {report.daily.length === 0 ? (
              <p className="text-sm text-slate-400">이 달에는 사용 기록이 없어요</p>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {report.daily.map((day) => (
                  <li key={day.date} className="flex items-center gap-2">
                    <span className="w-10 shrink-0 text-slate-500">{Number(day.date.slice(8))}일</span>
                    <div className="h-3 flex-1 overflow-hidden rounded bg-slate-100">
                      <div className="h-full rounded bg-indigo-400" style={{ width: `${Math.max((day.usd / maxDaily) * 100, 1)}%` }} />
                    </div>
                    <span className="w-24 shrink-0 text-right text-slate-600">
                      {formatUsd(day.usd)} · {day.questions}번
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {report.users && (
            <Section title="사용자별">
              <ul className="space-y-1.5 text-sm">
                {report.users.map((user) => (
                  <li key={user.email} className="flex justify-between gap-2">
                    <span className="min-w-0 truncate text-slate-600">{user.email}</span>
                    <span className="shrink-0 text-slate-800">
                      {formatUsd(user.usd)} · 질문 {user.questions}번
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section title="대화별 (많이 쓴 순)">
            {report.conversations.length === 0 ? (
              <p className="text-sm text-slate-400">기록이 없어요</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {report.conversations.map((conversation, index) => (
                  <li key={conversation.id ?? `deleted-${index}`} className="flex justify-between gap-2">
                    {conversation.id ? (
                      <Link href={`/?c=${conversation.id}`} className="min-w-0 truncate text-indigo-600 hover:underline">
                        {conversation.title}
                      </Link>
                    ) : (
                      <span className="min-w-0 truncate text-slate-400">{conversation.title} (삭제됨)</span>
                    )}
                    <span className="shrink-0 text-slate-800">
                      {formatUsd(conversation.usd)} · {conversation.questions}번
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="종류별">
            <ul className="space-y-1.5 text-sm">
              {report.kinds.map((kind) => (
                <li key={kind.kind} className="flex justify-between">
                  <span className="text-slate-600">{KIND_LABEL[kind.kind] ?? kind.kind}</span>
                  <span className="text-slate-800">
                    {formatUsd(kind.usd)} · {kind.calls}회
                  </span>
                </li>
              ))}
              {report.kinds.length === 0 && <li className="text-slate-400">기록이 없어요</li>}
            </ul>
          </Section>
        </>
      )}
    </>
  );
}
