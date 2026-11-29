import { memo } from 'react';
import Markdown from '@/components/Markdown';
import { formatUsd, hostOf } from '@/lib/chat/format';
import type { MessageView } from '@/lib/chat/types';

export interface PendingAnswer {
  conversationId: string;
  userText: string;
  userImages: string[]; // object URLs of the photos being sent
  text: string;
  status: 'thinking' | 'searching' | 'writing';
  query?: string;
}

function UserBubble({ text, images }: { text: string; images: { thumbUrl: string; url: string | null }[] }) {
  return (
    <div className="flex flex-col items-end gap-1.5">
      {images.length > 0 && (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
          {images.map((image) => {
            // eslint-disable-next-line @next/next/no-img-element -- served by an auth-checked route, already resized
            const picture = <img src={image.thumbUrl} alt="첨부한 사진" className="h-28 w-28 rounded-xl object-cover" />;
            return image.url ? (
              <a key={image.thumbUrl} href={image.url} target="_blank" rel="noopener noreferrer">
                {picture}
              </a>
            ) : (
              <span key={image.thumbUrl}>{picture}</span>
            );
          })}
        </div>
      )}
      {text && (
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-indigo-500 px-3.5 py-2 text-[15px] leading-6 text-white">
          {text}
        </div>
      )}
    </div>
  );
}

function Sources({ message }: { message: MessageView }) {
  if (message.sources.length === 0) return null;
  return (
    <div className="mt-3 border-t border-slate-100 pt-2">
      <div className="mb-1 text-xs font-medium text-slate-500">출처</div>
      <ol className="space-y-1 text-xs">
        {message.sources.map((source, index) => (
          <li key={source.url} className="flex gap-1.5">
            <span className="shrink-0 text-slate-400">{index + 1}.</span>
            <a href={source.url} target="_blank" rel="noopener noreferrer" className="min-w-0 text-indigo-600 hover:underline">
              <span className="break-words">{source.title}</span> <span className="text-slate-400">{hostOf(source.url)}</span>
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}

function MessageItemInner({ message, showCost }: { message: MessageView; showCost: boolean }) {
  if (message.role === 'user') {
    return <UserBubble text={message.text} images={message.images.map((image) => ({ thumbUrl: image.thumbUrl, url: image.url }))} />;
  }
  return (
    <div className="rounded-2xl rounded-bl-md border border-slate-200 bg-white px-4 py-3 text-[15px]">
      {message.searches.length > 0 && (
        <div className="mb-2 text-xs text-slate-400">검색: {message.searches.join(' · ')}</div>
      )}
      {message.text.trim() ? <Markdown text={message.text} /> : <p className="text-sm text-slate-400">답변 내용이 비어 있어요. 다시 질문해 주세요.</p>}
      <Sources message={message} />
      {showCost && (
        <div className="mt-2 text-right text-[11px] text-slate-300" title={message.model ?? ''}>
          {formatUsd(message.costUsd)}
        </div>
      )}
    </div>
  );
}

export const MessageItem = memo(MessageItemInner);

const STATUS_LABEL = { thinking: '생각하는 중', searching: '검색하는 중', writing: '답변을 쓰는 중' } as const;

// The question just sent and the answer as it streams in.
export function PendingItem({ pending }: { pending: PendingAnswer }) {
  return (
    <>
      <UserBubble text={pending.userText} images={pending.userImages.map((url) => ({ thumbUrl: url, url: null }))} />
      <div className="rounded-2xl rounded-bl-md border border-slate-200 bg-white px-4 py-3 text-[15px]">
        {pending.text && <Markdown text={pending.text} />}
        <div className={`flex items-center gap-2 text-xs text-slate-400 ${pending.text ? 'mt-2' : ''}`}>
          <span className="flex gap-1">
            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-indigo-400" />
            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-indigo-400" />
            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-indigo-400" />
          </span>
          <span className="min-w-0 truncate">
            {STATUS_LABEL[pending.status]}
            {pending.status === 'searching' && pending.query ? `: ${pending.query}` : ''}
          </span>
        </div>
      </div>
    </>
  );
}
