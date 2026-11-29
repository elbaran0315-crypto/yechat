import PageShell from '@/components/PageShell';
import UsageView from '@/components/UsageView';
import { kstDateKey } from '@/lib/kst';

// Rendered per request: "this month" is the Korean calendar month right now.
export const dynamic = 'force-dynamic';

export default function UsagePage() {
  return (
    <PageShell title="사용량">
      <UsageView currentMonth={kstDateKey().slice(0, 7)} />
    </PageShell>
  );
}
