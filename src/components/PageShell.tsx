import Link from 'next/link';

// Frame for the secondary screens (기억, 사용량): a back link to the chat and a title.
export default function PageShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto min-h-dvh max-w-2xl px-4 pb-10 pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="mb-5 flex items-center gap-3">
        <Link href="/" aria-label="대화로 돌아가기" className="flex h-9 w-9 items-center justify-center rounded-full text-slate-600 hover:bg-slate-200">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </Link>
        <h1 className="text-xl font-semibold text-slate-800">{title}</h1>
      </header>
      {children}
    </div>
  );
}
