const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Conversation ids are UUIDs. Checked before any query so a malformed id is a plain 404
// instead of a database error.
export const isConversationId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
