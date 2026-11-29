'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { MAX_IMAGES_PER_MESSAGE, MAX_TEXT_LENGTH } from '@/lib/chat/types';

export interface Draft {
  text: string;
  files: File[];
}

interface Props {
  // What the box starts with. The parent remounts this component (new `key`) to clear it
  // after sending, or to put a failed question back.
  initial: Draft;
  disabled: boolean;
  searchOn: boolean;
  onToggleSearch: () => void;
  turnCount: number;
  turnLimit: number;
  onSend: (draft: Draft) => void;
  onError: (message: string) => void;
}

function resize(textarea: HTMLTextAreaElement | null) {
  if (!textarea) return;
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
}

export default function Composer({ initial, disabled, searchOn, onToggleSearch, turnCount, turnLimit, onSend, onError }: Props) {
  const [text, setText] = useState(initial.text);
  const [files, setFiles] = useState<File[]>(initial.files);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);
  useEffect(() => resize(textareaRef.current), []);

  const addFiles = (incoming: File[]) => {
    const images = incoming.filter((file) => file.type.startsWith('image/'));
    if (images.length === 0) return;
    if (files.length + images.length > MAX_IMAGES_PER_MESSAGE) onError(`사진은 한 번에 ${MAX_IMAGES_PER_MESSAGE}장까지 보낼 수 있어요`);
    setFiles([...files, ...images].slice(0, MAX_IMAGES_PER_MESSAGE));
  };

  const canSend = !disabled && (text.trim() !== '' || files.length > 0);
  const submit = () => {
    if (!canSend) return;
    onSend({ text: text.trim(), files });
  };

  return (
    <div className="border-t border-slate-200 bg-white px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto max-w-3xl">
        {files.length > 0 && (
          <div className="mb-2 flex gap-2 overflow-x-auto">
            {previews.map((url, index) => (
              <div key={url} className="relative shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element -- local preview of a file not uploaded yet */}
                <img src={url} alt="" className="h-16 w-16 rounded-lg object-cover" />
                <button
                  type="button"
                  aria-label="사진 빼기"
                  onClick={() => setFiles(files.filter((_, i) => i !== index))}
                  className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-slate-700 text-xs text-white"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2 rounded-2xl border border-slate-300 bg-white px-2 py-1.5 focus-within:border-indigo-400">
          <button
            type="button"
            aria-label="사진 첨부"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 disabled:opacity-40"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="5" width="18" height="14" rx="2.5" />
              <circle cx="8.5" cy="10.5" r="1.5" />
              <path d="M21 15l-4.5-4.5L8 19" />
            </svg>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              addFiles(Array.from(event.target.files ?? []));
              event.target.value = '';
            }}
          />
          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            maxLength={MAX_TEXT_LENGTH}
            placeholder={disabled ? '답변을 기다리는 중…' : '무엇이든 물어보세요'}
            onChange={(event) => {
              setText(event.target.value);
              resize(event.target);
            }}
            onPaste={(event) => {
              const pasted = Array.from(event.clipboardData.files);
              if (pasted.some((file) => file.type.startsWith('image/'))) {
                event.preventDefault();
                addFiles(pasted);
              }
            }}
            onKeyDown={(event) => {
              // Enter sends on a keyboard; on a phone it makes a new line (the send button is
              // right there). `isComposing` — Enter that only finishes a Korean syllable.
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
              if (window.matchMedia('(pointer: coarse)').matches) return;
              event.preventDefault();
              submit();
            }}
            className="max-h-[200px] min-h-9 flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-6 outline-none placeholder:text-slate-400"
          />
          <button
            type="button"
            aria-label="보내기"
            disabled={!canSend}
            onClick={submit}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-500 text-white disabled:bg-slate-200 disabled:text-slate-400"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between px-1 text-xs text-slate-500">
          <button
            type="button"
            role="switch"
            aria-checked={searchOn}
            onClick={onToggleSearch}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${searchOn ? 'border-indigo-200 bg-indigo-50 text-indigo-600' : 'border-slate-200 text-slate-400'}`}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            웹 검색 {searchOn ? '켜짐' : '꺼짐'}
          </button>
          <span title="대화 하나에 할 수 있는 질문 수" className={turnCount >= turnLimit - 2 ? 'font-medium text-amber-600' : ''}>
            {turnCount} / {turnLimit}
          </span>
        </div>
      </div>
    </div>
  );
}
