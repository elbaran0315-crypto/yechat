'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApiError, apiRequest } from '@/lib/apiRequest';
import { formatWhen } from '@/lib/chat/format';
import type { MemoryView } from '@/lib/chat/types';

const messageOf = (error: unknown, fallback: string) => (error instanceof ApiError && error.serverMessage ? error.serverMessage : fallback);

export default function MemoriesView() {
  const [memories, setMemories] = useState<MemoryView[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ memories: MemoryView[] }>('/api/memories')
      .then((data) => setMemories(data.memories))
      .catch((loadError) => {
        setMemories([]);
        setError(messageOf(loadError, '기억을 불러오지 못했어요'));
      });
  }, []);

  const remove = async (id: number) => {
    if (!window.confirm('이 기억을 지울까요?')) return;
    try {
      await apiRequest(`/api/memories/${id}`, { method: 'DELETE' });
      setMemories((list) => list?.filter((memory) => memory.id !== id) ?? list);
    } catch (removeError) {
      setError(messageOf(removeError, '지우지 못했어요'));
    }
  };

  const removeAll = async () => {
    if (!window.confirm('기억을 전부 지울까요? 되돌릴 수 없어요.')) return;
    try {
      await apiRequest('/api/memories', { method: 'DELETE' });
      setMemories([]);
    } catch (removeError) {
      setError(messageOf(removeError, '지우지 못했어요'));
    }
  };

  return (
    <>
      <p className="mb-4 text-sm leading-6 text-slate-500">
        대화가 끝나면 Claude가 내용을 몇 줄로 요약해 둬요. 새 대화를 시작할 때 최근 기억부터 참고합니다. 이미 시작한 대화에는 그 대화를 시작할 때의 기억이
        그대로 쓰여요. 나만 볼 수 있어요.
      </p>
      {error && <div role="alert" className="mb-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
      {memories === null && <p className="py-10 text-center text-sm text-slate-400">불러오는 중…</p>}
      {memories?.length === 0 && <p className="py-10 text-center text-sm text-slate-400">아직 기억이 없어요</p>}
      <ul className="space-y-3">
        {memories?.map((memory) => (
          <li key={memory.id} className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="mb-2 flex items-center gap-2 text-xs text-slate-400">
              <span>{formatWhen(memory.updatedAt)}</span>
              {memory.conversationId ? (
                <Link href={`/?c=${memory.conversationId}`} className="min-w-0 flex-1 truncate text-indigo-600 hover:underline">
                  {memory.conversationTitle || '대화 보기'}
                </Link>
              ) : (
                <span className="flex-1">삭제한 대화</span>
              )}
              <button type="button" onClick={() => void remove(memory.id)} className="shrink-0 text-rose-500 hover:underline">
                지우기
              </button>
            </div>
            <p className="whitespace-pre-wrap text-sm leading-6 text-slate-700">{memory.content}</p>
          </li>
        ))}
      </ul>
      {memories && memories.length > 0 && (
        <button type="button" onClick={() => void removeAll()} className="mt-6 w-full rounded-xl border border-rose-200 py-2.5 text-sm text-rose-600 hover:bg-rose-50">
          기억 전부 지우기
        </button>
      )}
    </>
  );
}
