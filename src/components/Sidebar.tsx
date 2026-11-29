'use client';

import Link from 'next/link';
import { signOut } from 'next-auth/react';
import { formatUsd, formatWhen } from '@/lib/chat/format';
import type { ChatStatus, ConversationView } from '@/lib/chat/types';

interface Props {
  conversations: ConversationView[] | null;
  activeId: string | null;
  status: ChatStatus | null;
  onSelect: (id: string) => void;
  onNew: () => void;
}

export default function Sidebar({ conversations, activeId, status, onSelect, onNew }: Props) {
  const ratio = status ? Math.min(1, status.monthUsd / status.budgetUsd) : 0;
  return (
    <div className="flex h-full flex-col bg-slate-50">
      <div className="flex items-center justify-between px-4 pb-2 pt-[max(0.9rem,env(safe-area-inset-top))]">
        <h1 className="text-lg font-semibold text-slate-800">영은 챗</h1>
        <button type="button" onClick={onNew} className="rounded-full bg-indigo-500 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-indigo-600">
          + 새 대화
        </button>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
        {conversations === null && <p className="px-3 py-6 text-center text-sm text-slate-400">불러오는 중…</p>}
        {conversations?.length === 0 && <p className="px-3 py-6 text-center text-sm text-slate-400">아직 대화가 없어요</p>}
        {conversations?.map((conversation) => (
          <button
            key={conversation.id}
            type="button"
            onClick={() => onSelect(conversation.id)}
            className={`mb-0.5 block w-full rounded-xl px-3 py-2.5 text-left ${conversation.id === activeId ? 'bg-indigo-100' : 'hover:bg-slate-100'}`}
          >
            <div className="truncate text-sm font-medium text-slate-800">{conversation.title || '새 대화'}</div>
            <div className="mt-0.5 flex justify-between text-xs text-slate-400">
              <span>{conversation.busy ? '답변 만드는 중…' : formatWhen(conversation.lastMessageAt)}</span>
              <span>질문 {conversation.turnCount}번</span>
            </div>
          </button>
        ))}
      </nav>

      <div className="border-t border-slate-200 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 text-sm">
        {status && (
          <Link href="/usage" className="mb-3 block">
            <div className="mb-1 flex justify-between text-xs text-slate-500">
              <span>이번 달 사용</span>
              <span>
                {formatUsd(status.monthUsd)} / ${status.budgetUsd}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
              <div
                className={`h-full rounded-full ${status.budgetState === 'ok' ? 'bg-indigo-400' : status.budgetState === 'warn' ? 'bg-amber-400' : 'bg-rose-500'}`}
                style={{ width: `${Math.max(ratio * 100, ratio > 0 ? 2 : 0)}%` }}
              />
            </div>
          </Link>
        )}
        <div className="flex items-center gap-4 text-slate-600">
          <Link href="/memories" className="hover:text-indigo-600">기억</Link>
          <Link href="/usage" className="hover:text-indigo-600">사용량</Link>
          <button type="button" onClick={() => signOut({ callbackUrl: '/login' })} className="ml-auto text-slate-400 hover:text-slate-600">
            로그아웃
          </button>
        </div>
      </div>
    </div>
  );
}
