import ChatApp from '@/components/ChatApp';
import { isConversationId } from '@/lib/chat/ids';

// `/?c=<conversation id>` opens that conversation; the bare URL starts a new one.
export default async function Home({ searchParams }: { searchParams: Promise<{ c?: string | string[] }> }) {
  const { c } = await searchParams;
  return <ChatApp initialConversationId={isConversationId(c) ? c : null} />;
}
