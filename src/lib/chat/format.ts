// Display helpers shared by the screens.

export function formatUsd(value: number): string {
  if (value === 0) return '$0';
  if (value < 0.01) return '<$0.01';
  return `$${value.toFixed(2)}`;
}

const dayKey = (date: Date) => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' });

// "오후 3:20" today, "어제", "11월 3일" earlier this year, "2025. 11. 3." before that.
export function formatWhen(iso: string | null, now: Date = new Date()): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (dayKey(date) === dayKey(now)) {
    return date.toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' });
  }
  if (dayKey(date) === dayKey(new Date(now.getTime() - 86_400_000))) return '어제';
  if (dayKey(date).slice(0, 4) === dayKey(now).slice(0, 4)) {
    return date.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' });
  }
  return date.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' });
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
