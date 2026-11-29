'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Composer, { type Draft } from '@/components/Composer';
import { MessageItem, PendingItem, type PendingAnswer } from '@/components/MessageItem';
import Sidebar from '@/components/Sidebar';
import { ApiError, apiRequest } from '@/lib/apiRequest';
import { ImagePrepareError, prepareImage } from '@/lib/chat/clientImage';
import type { ChatStatus, ConversationView, MessageView, StreamEvent } from '@/lib/chat/types';

const EMPTY_DRAFT: Draft = { text: '', files: [] };
const JSON_HEADERS = { 'Content-Type': 'application/json' };
// While an answer is being made somewhere else (another tab, or this one before the
// connection dropped), look again this often.
const BUSY_POLL_MS = 3000;

// A failure the person should read as-is (the server's own message).
class SendError extends Error {}

const messageOf = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.serverMessage ? error.serverMessage : error instanceof SendError || error instanceof ImagePrepareError ? error.message : fallback;

function upsert(list: ConversationView[] | null, conversation: ConversationView): ConversationView[] {
  const rest = (list ?? []).filter((item) => item.id !== conversation.id);
  return conversation.turnCount > 0 ? [conversation, ...rest] : rest;
}

function setUrl(id: string | null) {
  window.history.replaceState(null, '', id ? `/?c=${id}` : '/');
}

export default function ChatApp({ initialConversationId }: { initialConversationId: string | null }) {
  const [conversations, setConversations] = useState<ConversationView[] | null>(null);
  const [status, setStatus] = useState<ChatStatus | null>(null);
  // null = a new conversation that doesn't exist on the server until the first question.
  const [active, setActive] = useState<ConversationView | null>(null);
  const [activeId, setActiveId] = useState<string | null>(initialConversationId);
  const [messages, setMessages] = useState<MessageView[]>([]);
  const [loading, setLoading] = useState(initialConversationId !== null);
  const [pending, setPending] = useState<PendingAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchOn, setSearchOn] = useState(true);
  const [continuing, setContinuing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Phones show either the list or the conversation; wider screens show both.
  const [listOpen, setListOpen] = useState(false);
  const [composer, setComposer] = useState<{ key: number; draft: Draft }>({ key: 0, draft: EMPTY_DRAFT });

  // The conversation on screen right now, for async work that finishes later.
  const activeRef = useRef<string | null>(initialConversationId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const resetComposer = (draft: Draft = EMPTY_DRAFT) => setComposer((current) => ({ key: current.key + 1, draft }));

  const loadConversation = useCallback(async (id: string) => {
    try {
      const data = await apiRequest<{ conversation: ConversationView; messages: MessageView[] }>(`/api/conversations/${id}`);
      if (activeRef.current !== id) return;
      setActive(data.conversation);
      setMessages(data.messages);
      setSearchOn(data.conversation.searchEnabled);
    } catch (loadError) {
      if (activeRef.current !== id) return;
      if (loadError instanceof ApiError && loadError.status === 404) {
        activeRef.current = null;
        setActiveId(null);
        setActive(null);
        setUrl(null);
      }
      setError(messageOf(loadError, '대화를 불러오지 못했어요'));
    } finally {
      if (activeRef.current === id || activeRef.current === null) setLoading(false);
    }
  }, []);

  const refreshList = useCallback(async () => {
    try {
      const data = await apiRequest<{ conversations: ConversationView[]; status: ChatStatus }>('/api/conversations');
      setConversations(data.conversations);
      setStatus(data.status);
    } catch (listError) {
      setConversations((current) => current ?? []);
      setError(messageOf(listError, '대화 목록을 불러오지 못했어요'));
    }
  }, []);

  // First load. Deferred one tick so that React Strict Mode's dev-only mount → unmount →
  // mount cancels the first run instead of fetching everything twice.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshList();
      if (initialConversationId) void loadConversation(initialConversationId);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshList, loadConversation, initialConversationId]);

  // An answer is being generated that this tab isn't receiving: wait for it.
  const waitingElsewhere = active?.busy === true && pending === null;
  useEffect(() => {
    if (!waitingElsewhere || !activeId) return;
    const timer = window.setInterval(() => void loadConversation(activeId), BUSY_POLL_MS);
    return () => window.clearInterval(timer);
  }, [waitingElsewhere, activeId, loadConversation]);

  // Follow the answer as it grows, unless the person scrolled up to read something.
  const pendingText = pending?.text;
  useEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 240) box.scrollTop = box.scrollHeight;
  }, [pendingText]);
  useEffect(() => {
    const box = scrollRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [messages.length, pending?.conversationId, activeId]);

  const selectConversation = (id: string) => {
    setListOpen(false);
    setMenuOpen(false);
    if (id === activeRef.current) return;
    activeRef.current = id;
    setActiveId(id);
    setActive(conversations?.find((item) => item.id === id) ?? null);
    setMessages([]);
    setLoading(true);
    setError(null);
    resetComposer();
    setUrl(id);
    void loadConversation(id);
  };

  const startNew = () => {
    setListOpen(false);
    setMenuOpen(false);
    activeRef.current = null;
    setActiveId(null);
    setActive(null);
    setMessages([]);
    setLoading(false);
    setSearchOn(true);
    setError(null);
    resetComposer();
    setUrl(null);
  };

  const applyConversation = (conversation: ConversationView) => {
    setConversations((list) => upsert(list, conversation));
    if (activeRef.current === conversation.id) setActive(conversation);
  };

  const send = async (draft: Draft) => {
    setError(null);
    resetComposer();
    let conversation = active;
    let blobs: Blob[];
    try {
      blobs = await Promise.all(draft.files.map(prepareImage));
      if (!conversation) {
        const created = await apiRequest<{ conversation: ConversationView }>('/api/conversations', {
          method: 'POST',
          headers: JSON_HEADERS,
          body: JSON.stringify({ searchEnabled: searchOn }),
        });
        conversation = created.conversation;
        activeRef.current = conversation.id;
        setActiveId(conversation.id);
        setActive(conversation);
        setUrl(conversation.id);
      }
    } catch (prepareError) {
      setError(messageOf(prepareError, '질문을 보내지 못했어요'));
      resetComposer(draft);
      return;
    }

    const id = conversation.id;
    const previews = blobs.map((blob) => URL.createObjectURL(blob));
    setPending({ conversationId: id, userText: draft.text, userImages: previews, text: '', status: 'thinking' });

    const form = new FormData();
    form.set('text', draft.text);
    form.set('search', searchOn ? 'on' : 'off');
    blobs.forEach((blob, index) => form.append('images', blob, `photo-${index + 1}.jpg`));

    let done = false;
    const handle = (event: StreamEvent) => {
      if (event.type === 'status') {
        setPending((current) => current && { ...current, status: event.status, query: event.query ?? (event.status === 'searching' ? current.query : undefined) });
      } else if (event.type === 'text') {
        setPending((current) => current && { ...current, text: current.text + event.text, status: 'writing' });
      } else if (event.type === 'reset') {
        setPending((current) => current && { ...current, text: '', status: 'thinking', query: undefined });
      } else if (event.type === 'done') {
        done = true;
        setStatus(event.status);
        applyConversation(event.conversation);
        if (activeRef.current === id) setMessages((current) => [...current, ...event.messages]);
        setPending(null);
      } else if (event.type === 'title') {
        const rename = (item: ConversationView) => (item.id === id ? { ...item, title: event.title } : item);
        setConversations((list) => list?.map(rename) ?? list);
        setActive((current) => (current ? rename(current) : current));
      } else if (event.type === 'error') {
        throw new SendError(event.error);
      }
    };

    try {
      const response = await fetch(`/api/conversations/${id}/messages`, { method: 'POST', body: form });
      if (!response.ok || !response.body) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new SendError(body?.error ?? '질문을 보내지 못했어요');
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done: finished, value } = await reader.read();
        if (finished) break;
        buffer += decoder.decode(value, { stream: true });
        let newline: number;
        while ((newline = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (line.trim()) handle(JSON.parse(line) as StreamEvent);
        }
      }
      if (!done) throw new TypeError('stream ended early');
    } catch (sendError) {
      setPending(null);
      if (done) {
        // The answer arrived; only the title that follows it was lost.
      } else if (sendError instanceof SendError) {
        // The server said no: nothing was saved, so the question goes back in the box.
        setError(sendError.message);
        if (activeRef.current === id) resetComposer(draft);
      } else {
        // The connection dropped mid-answer (phone locked, network change). The server
        // keeps working and saves the answer, so reload and wait for it.
        if (activeRef.current === id) void loadConversation(id);
        void refreshList();
      }
    } finally {
      previews.forEach((url) => URL.revokeObjectURL(url));
    }
  };

  const patchActive = async (patch: { title?: string; searchEnabled?: boolean; excludeFromMemory?: boolean }) => {
    if (!active) return;
    try {
      const data = await apiRequest<{ conversation: ConversationView }>(`/api/conversations/${active.id}`, {
        method: 'PATCH',
        headers: JSON_HEADERS,
        body: JSON.stringify(patch),
      });
      applyConversation(data.conversation);
    } catch (patchError) {
      setError(messageOf(patchError, '저장하지 못했어요'));
    }
  };

  const rename = () => {
    setMenuOpen(false);
    if (!active) return;
    const title = window.prompt('대화 제목', active.title)?.trim();
    if (title && title !== active.title) void patchActive({ title });
  };

  const toggleMemory = () => {
    setMenuOpen(false);
    if (!active) return;
    if (!active.excludeFromMemory && !window.confirm('이 대화를 기억하지 않을까요? 이 대화에서 이미 만든 기억도 지워져요.')) return;
    void patchActive({ excludeFromMemory: !active.excludeFromMemory });
  };

  const remove = async () => {
    setMenuOpen(false);
    if (!active || !window.confirm('이 대화를 삭제할까요? 사진도 함께 지워져요.')) return;
    try {
      await apiRequest(`/api/conversations/${active.id}`, { method: 'DELETE' });
      setConversations((list) => list?.filter((item) => item.id !== active.id) ?? list);
      startNew();
    } catch (removeError) {
      setError(messageOf(removeError, '삭제하지 못했어요'));
    }
  };

  const continueInNew = async () => {
    if (!active || continuing) return;
    setContinuing(true);
    setError(null);
    try {
      const data = await apiRequest<{ conversation: ConversationView }>(`/api/conversations/${active.id}/continue`, { method: 'POST' });
      const next = data.conversation;
      activeRef.current = next.id;
      setActiveId(next.id);
      setActive(next);
      setSearchOn(next.searchEnabled);
      setLoading(true);
      resetComposer();
      setUrl(next.id);
      void loadConversation(next.id);
    } catch (continueError) {
      setError(messageOf(continueError, '새 대화로 이어가지 못했어요'));
    } finally {
      setContinuing(false);
    }
  };

  const toggleSearch = () => {
    const next = !searchOn;
    setSearchOn(next);
    if (active && active.turnCount > 0) void patchActive({ searchEnabled: next });
  };

  const turnLimit = status?.turnLimit ?? 15;
  const turnCount = active?.turnCount ?? 0;
  const atLimit = turnCount >= turnLimit;
  const pendingHere = pending !== null && pending.conversationId === activeId;
  const blocked = status?.budgetState === 'blocked';
  const dailyDone = status !== null && status.todayCount >= status.dailyLimit;
  const notice =
    status === null
      ? null
      : !status.enabled
        ? 'Claude 연결이 아직 설정되지 않았어요 (관리자: ANTHROPIC_API_KEY, CHAT_MODEL).'
        : blocked
          ? `이번 달 예산($${status.budgetUsd})을 다 써서 질문할 수 없어요. 다음 달에 다시 쓸 수 있어요.`
          : dailyDone
            ? `오늘 질문 ${status.dailyLimit}번을 다 썼어요. 내일 다시 쓸 수 있어요.`
            : status.budgetState === 'warn'
              ? `이번 달 예산의 ${Math.round((status.monthUsd / status.budgetUsd) * 100)}%를 썼어요.`
              : null;
  const cannotAsk = status !== null && (!status.enabled || blocked || dailyDone);
  const isEmpty = !loading && messages.length === 0 && !pendingHere;

  return (
    <div className="flex h-dvh overflow-hidden">
      <aside className={`${listOpen ? 'flex' : 'hidden'} w-full shrink-0 flex-col border-r border-slate-200 md:flex md:w-72`}>
        <Sidebar conversations={conversations} activeId={activeId} status={status} onSelect={selectConversation} onNew={startNew} />
      </aside>

      <main className={`${listOpen ? 'hidden' : 'flex'} min-w-0 flex-1 flex-col md:flex`}>
        <header className="flex items-center gap-1 border-b border-slate-200 bg-white px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
          <button
            type="button"
            aria-label="대화 목록"
            onClick={() => setListOpen(true)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100 md:hidden"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <div className="min-w-0 flex-1 px-2">
            <div className="truncate text-[15px] font-semibold text-slate-800">{active?.title || '새 대화'}</div>
            {active?.excludeFromMemory && <div className="text-[11px] text-slate-400">기억하지 않는 대화</div>}
          </div>
          <button type="button" onClick={startNew} className="shrink-0 rounded-full px-3 py-1.5 text-sm text-indigo-600 hover:bg-indigo-50 md:hidden">
            새 대화
          </button>
          {active && active.turnCount > 0 && (
            <div className="relative shrink-0">
              <button
                type="button"
                aria-label="대화 메뉴"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((open) => !open)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="5" cy="12" r="1.8" />
                  <circle cx="12" cy="12" r="1.8" />
                  <circle cx="19" cy="12" r="1.8" />
                </svg>
              </button>
              {menuOpen && (
                <>
                  <button type="button" aria-label="메뉴 닫기" className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuOpen(false)} />
                  <div className="absolute right-0 top-10 z-20 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-sm shadow-lg">
                    <button type="button" onClick={rename} className="block w-full px-4 py-2.5 text-left hover:bg-slate-50">
                      제목 수정
                    </button>
                    <button type="button" onClick={toggleMemory} className="block w-full px-4 py-2.5 text-left hover:bg-slate-50">
                      {active.excludeFromMemory ? '이 대화 다시 기억하기' : '이 대화는 기억하지 않기'}
                    </button>
                    <button type="button" onClick={remove} className="block w-full px-4 py-2.5 text-left text-rose-600 hover:bg-rose-50">
                      대화 삭제
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </header>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-3xl flex-col gap-4 px-3 py-4">
            {loading && <p className="py-10 text-center text-sm text-slate-400">불러오는 중…</p>}
            {active?.continuedFrom && !loading && (
              <button
                type="button"
                onClick={() => selectConversation(active.continuedFrom as string)}
                className="self-center rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-500 hover:bg-slate-200"
              >
                이전 대화를 요약해서 이어 온 대화예요 · 이전 대화 보기
              </button>
            )}
            {isEmpty && (
              <div className="py-16 text-center">
                <p className="text-lg font-medium text-slate-700">무엇이 궁금하세요?</p>
                <p className="mt-2 text-sm text-slate-400">
                  {active?.continuedFrom ? '이전 대화의 내용을 알고 있어요. 이어서 물어보세요.' : '사진을 함께 보내도 돼요. 필요하면 웹에서 찾아보고 답해요.'}
                </p>
              </div>
            )}
            {messages.map((message) => (
              <MessageItem key={message.id} message={message} showCost={status?.isAdmin === true} />
            ))}
            {pendingHere && pending && <PendingItem pending={pending} />}
            {waitingElsewhere && <p className="py-2 text-center text-sm text-slate-400">답변을 만드는 중이에요…</p>}
          </div>
        </div>

        {(error || notice) && (
          <div className="mx-auto w-full max-w-3xl px-3 pb-2">
            {error && (
              <div role="alert" className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">
                <span className="flex-1">{error}</span>
                <button type="button" aria-label="닫기" onClick={() => setError(null)} className="shrink-0 text-rose-400">
                  ×
                </button>
              </div>
            )}
            {!error && notice && <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">{notice}</div>}
          </div>
        )}

        {atLimit && !pendingHere ? (
          <div className="border-t border-slate-200 bg-white px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 text-center">
            <p className="mb-2 text-sm text-slate-500">이 대화는 질문 {turnLimit}번을 다 썼어요.</p>
            <button
              type="button"
              onClick={continueInNew}
              disabled={continuing || cannotAsk}
              className="rounded-full bg-indigo-500 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-600 disabled:bg-slate-300"
            >
              {continuing ? '요약하는 중…' : '요약하고 새 대화로 이어가기'}
            </button>
          </div>
        ) : (
          <Composer
            key={composer.key}
            initial={composer.draft}
            disabled={pending !== null || loading || cannotAsk || waitingElsewhere}
            searchOn={searchOn}
            onToggleSearch={toggleSearch}
            turnCount={turnCount}
            turnLimit={turnLimit}
            onSend={(draft) => void send(draft)}
            onError={setError}
          />
        )}
      </main>
    </div>
  );
}
