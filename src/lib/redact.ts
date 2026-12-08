/**
 * Redaction for diagnostics/logs.
 *
 * Logs and doctor reports must never persist secrets or user URLs. This keeps
 * the "shape" of a value (a URL existed, a token existed) without keeping the
 * sensitive content.
 */

const COOKIE_RE = /\b(?:Cookie|Set-Cookie):\s*[^\r\n]+/gi
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi
const SECRET_KEY_RE =
  /\b(access_token|refresh_token|auth_token|token|authorization|password|passwd|secret|signature|sig|sessionid|session|sid|hash|key|api[_-]?key)=([^\s&;,"']+)/gi
// Common URL in text. Keep it conservative.
const URL_RE = /\bhttps?:\/\/[^\s"'<>)+]+/gi

export function redactSecrets(text: string): string {
  return text
    .replace(COOKIE_RE, 'Cookie: <redacted>')
    .replace(BEARER_RE, 'Bearer <redacted>')
    .replace(SECRET_KEY_RE, '$1=<redacted>')
}

export function redactUrl(value: string): string {
  try {
    const url = new URL(value)
    const path = url.pathname && url.pathname !== '/' ? '/...' : '/'
    return `${url.protocol}//<host>${path}`
  } catch {
    return '<url>'
  }
}

/** Redact secrets and URLs for local diagnostics/log output. */
export function redactDiagnosticText(text: string): string {
  const noSecrets = redactSecrets(text)
  return noSecrets.replace(URL_RE, match => redactUrl(match)).replace(/\s+/g, ' ').trim()
}

const SENSITIVE_FLAG = /^(--?)(cookies|username|password|video-password|add-header|proxy|user-agent|token|api-key)$/i
const SENSITIVE_FLAG_EQ = /^(--?)(cookies|username|password|video-password|add-header|proxy|user-agent|token|api-key)=/i

export function redactCommandShape(args: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (/^https?:\/\//i.test(arg)) {
      out.push(redactUrl(arg))
      continue
    }
    if (SENSITIVE_FLAG_EQ.test(arg)) {
      out.push(arg.replace(/=.*/, '=<redacted>'))
      continue
    }
    if (SENSITIVE_FLAG.test(arg)) {
      out.push(arg)
      if (i + 1 < args.length) {
        out.push('<redacted>')
        i++
      }
      continue
    }
    out.push(redactSecrets(arg))
  }
  return out
}
