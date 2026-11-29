import { after, NextResponse, type NextRequest } from 'next/server';
import { chatConfig } from '@/lib/chat/config';
import { memorySnapshot, summarizeStaleConversations } from '@/lib/chat/memory';
import { buildSystemPrompt } from '@/lib/chat/prompt';
import { createConversation, listConversations, toConversationView } from '@/lib/chat/store';
import { getStatus } from '@/lib/chat/usage';
import { getAllowedEmail } from '@/lib/sessionEmail';

const fail = (status: number, error: string) => NextResponse.json({ error }, { status });

export async function GET(request: NextRequest) {
  const email = await getAllowedEmail(request);
  if (!email) return fail(401, '로그인이 필요해요');
  const config = chatConfig();
  const [conversations, status] = await Promise.all([listConversations(email), getStatus(config, email)]);
  // Opening the app is the moment to catch up on memories for conversations that went
  // quiet. Runs after the response is sent, so the list never waits for it.
  after(() => summarizeStaleConversations(config, email));
  return NextResponse.json({ conversations, status });
}

// A new, empty conversation. The system prompt — today's date and what is remembered about
// this person — is fixed here and never changes afterwards.
export async function POST(request: NextRequest) {
  const email = await getAllowedEmail(request);
  if (!email) return fail(401, '로그인이 필요해요');
  const body = (await request.json().catch(() => null)) as { searchEnabled?: unknown } | null;
  const memory = await memorySnapshot(email);
  const conversation = await createConversation({
    email,
    systemPrompt: buildSystemPrompt({ memory }),
    memorySnapshot: memory,
    searchEnabled: body?.searchEnabled !== false,
  });
  return NextResponse.json({ conversation: toConversationView(conversation) });
}
