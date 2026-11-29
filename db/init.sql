-- YeChat 스키마. 빈 볼륨에서 한 번만 실행된다 (docker-entrypoint-initdb.d).
-- 운영 시작 후의 변경은 db/migrations/NNN_*.sql 로 만들고, 같은 내용을 이 파일 끝에도 넣는다.

CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_email TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  turn_count INTEGER NOT NULL DEFAULT 0,            -- 사용자 질문 수
  -- 이 대화에서 매번 그대로 보내는 시스템 프롬프트. 만들 때 한 번 정하고 바꾸지 않는다
  -- (바뀌면 프롬프트 캐시가 깨지고, 이전 응답의 thinking 블록이 무효가 된다).
  system_prompt TEXT NOT NULL,
  memory_snapshot TEXT NOT NULL DEFAULT '',         -- 생성 시점의 기억 (system_prompt에 들어간 부분)
  continued_from UUID REFERENCES conversations(id) ON DELETE SET NULL,
  search_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  exclude_from_memory BOOLEAN NOT NULL DEFAULT FALSE,
  summarized_at TIMESTAMPTZ,                        -- 마지막으로 기억을 만든 시각
  last_message_at TIMESTAMPTZ,                      -- 마지막 질문·답변 시각 (제목 수정 등은 반영 안 함)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversations_user_idx ON conversations (user_email, last_message_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id BIGSERIAL PRIMARY KEY,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  -- assistant: API가 준 content 블록 그대로 (thinking, server_tool_use, web_search_tool_result 포함).
  -- user: text 블록 + 앱 전용 블록 {type:'image', file} / {type:'date_note', text} — 보낼 때 API 형식으로 바꾼다.
  content JSONB NOT NULL,
  model TEXT,
  stop_reason TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  web_searches INTEGER NOT NULL DEFAULT 0,
  cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages (conversation_id, id);

CREATE TABLE IF NOT EXISTS attachments (
  id BIGSERIAL PRIMARY KEY,
  message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  path TEXT NOT NULL UNIQUE,                        -- uploads/ 안의 파일 이름
  thumb_path TEXT NOT NULL,
  mime TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS attachments_message_idx ON attachments (message_id);

CREATE TABLE IF NOT EXISTS memories (
  id BIGSERIAL PRIMARY KEY,
  user_email TEXT NOT NULL,
  -- 대화 하나에 기억 하나 (다시 요약하면 덮어쓴다). 대화를 지워도 기억은 남는다.
  conversation_id UUID UNIQUE REFERENCES conversations(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS memories_user_idx ON memories (user_email, updated_at DESC);

-- 모든 Claude API 호출의 장부 (답변·제목·요약, 실패한 호출 포함). 대화를 지워도 남으므로
-- 월 합계·예산·하루 한도는 messages가 아니라 이 표로 계산한다.
CREATE TABLE IF NOT EXISTS usage_events (
  id BIGSERIAL PRIMARY KEY,
  user_email TEXT NOT NULL,
  kind TEXT NOT NULL,                               -- chat / chat_failed / title / summary
  model TEXT NOT NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  conversation_title TEXT NOT NULL DEFAULT '',      -- 대화가 지워진 뒤에도 사용량 화면에 보이도록
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  web_searches INTEGER NOT NULL DEFAULT 0,
  cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS usage_events_created_idx ON usage_events (created_at);
CREATE INDEX IF NOT EXISTS usage_events_user_idx ON usage_events (user_email, created_at);
