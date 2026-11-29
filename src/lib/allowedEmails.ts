// Who may use the app: the comma-separated ALLOWED_EMAILS list. Read on every call (so
// changing .env + restarting is enough) and shared by sign-in, the proxy and the routes
// that re-check the session — they must never disagree about who is allowed.

export function allowedEmails(): string[] {
  return (process.env.ALLOWED_EMAILS || '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    // An unset or empty variable must allow nobody — not "the account with no email".
    .filter((entry) => entry !== '');
}

export function isAllowedEmail(email: unknown): email is string {
  return typeof email === 'string' && email !== '' && allowedEmails().includes(email.trim().toLowerCase());
}
