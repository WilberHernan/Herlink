/**
 * Facebook handling (REQ-041).
 *
 * Two independent problems live here, and it matters that they do not leak into
 * each other.
 *
 * 1. An unauthenticated Facebook URL answers with a redirect to `login.php`, so
 *    yt-dlp is handed a login page instead of the story. Its "Unsupported URL"
 *    reply is literally true and completely useless: the user pasted a valid
 *    link and is told the link is the problem. Herlink says what actually
 *    happened and names the limit, instead of inventing a generic failure.
 *
 * 2. yt-dlp cannot authenticate. Cobalt is a second extractor with its own
 *    session, so it is worth a try — as a fallback, never as the main path.
 *
 * Both the message and the fallback are deliberately specific. "Something went
 * wrong" hides the one fact the user can act on, which is that this needs a
 * logged-in session herlink does not have.
 */

/**
 * Facebook's own hosts, per the request. `fb.watch` is the share shortener and
 * `m.` is the mobile site; both land on the same login redirect as www.
 *
 * The host is parsed, not merely searched. A looser pattern like
 * `/(^|\/\/|\.)facebook\.com\b/` is wrong in a way that matters here: `\b` sits on
 * the dot, so `facebook.com.attacker.example` matches, and a url this fallback
 * recognises gets POSTed to a third-party service. Requiring the name to be
 * followed by a port or a real url delimiter is what keeps a lookalike host out.
 */
const FACEBOOK_HOST_RE =
  /(?:^|\/\/)(?:[\w-]+\.)*(?:facebook\.com|fb\.com|fb\.watch)(?::\d+)?(?:[/?#]|$)/i

/** The redirect target. Both spellings show up: /login.php and /login. */
const FACEBOOK_LOGIN_URL_RE = /login\.php|facebook\.com\/login/i

/**
 * Whether this url is Facebook's, which is the only place the Cobalt fallback
 * is allowed to fire. Anything else keeps yt-dlp's own error untouched.
 */
export function isFacebookUrl(url: string): boolean {
  return FACEBOOK_HOST_RE.test(url)
}

/**
 * Whether a failure output is the login redirect in disguise.
 *
 * Both signals are required. `login.php` on its own is not proof of anything —
 * any site can have one — and reading it as a Facebook failure would blame
 * Facebook for someone else's login wall. Requiring the host as well means the
 * message fires on the redirect and stays quiet otherwise.
 */
export function isFacebookLoginRedirect(output: string): boolean {
  return FACEBOOK_LOGIN_URL_RE.test(output) && FACEBOOK_HOST_RE.test(output)
}

/**
 * REQ-041: what the user is told, verbatim in intent — Facebook bounced the
 * request to its login page, the story needs a session, and herlink has no way
 * to hold one.
 *
 * It names the cause, the blocker and the limit, which is the difference between
 * a message that can be acted on and one that only confirms something broke.
 */
export const FACEBOOK_LOGIN_MESSAGE =
  'Facebook redirigió al login — esta historia requiere sesión y Herlink no puede autenticarse.'

/**
 * A Cobalt instance to fall back to.
 *
 * `videoQuality` is a real v10 field (imputnet/cobalt docs/api.md, default
 * "1080"), so it is spelled the documented way.
 */
export type CobaltConfig = {
  /** Base url of a Cobalt instance. Defaults to the public one. */
  instance?: string
  /**
   * Authorization token, sent as `Authorization: Api-Key <token>`.
   *
   * This is not optional decoration. The public instance rejects an
   * unauthenticated POST:
   *
   *   $ curl -sX POST https://api.cobalt.tools/ -H 'Accept: application/json' \
   *       -H 'Content-Type: application/json' \
   *       -d '{"url":"https://www.facebook.com/reel/123","videoQuality":"1080"}'
   *   {"status":"error","error":{"code":"error.api.auth.jwt.missing"}}   # 400
   *
   * Measured, not assumed — and the upstream docs are explicit that hosted
   * instances "use bot protection and are not intended to be used in other
   * projects without explicit permission". So herlink does NOT fire a request
   * that is certain to fail: with no token configured the fallback is skipped
   * and the honest login message stands. Configure a token from a self-hosted
   * instance, or one an instance owner granted, to turn the fallback on.
   */
  token?: string
}

export const DEFAULT_COBALT_INSTANCE = 'https://api.cobalt.tools/'

/** The statuses that carry a usable direct link. */
const COBALT_URL_STATUSES = new Set(['tunnel', 'redirect', 'local-processing'])

export type CobaltResult =
  | {kind: 'skipped'; reason: 'not-facebook' | 'no-token'}
  | {kind: 'unavailable'; reason: string}
  | {kind: 'resolved'; url: string}

/**
 * Ask Cobalt for a direct download link for a Facebook url.
 *
 * Returns a discriminated result rather than a bare string or null so the
 * caller can tell "never tried" from "tried and the service said no" — the
 * first is a non-event and the second is worth a line on stderr when a token
 * IS configured and still nothing came back.
 */
export async function resolveFacebookFallback(
  url: string,
  config: CobaltConfig = {},
  fetchImpl: typeof fetch = fetch,
): Promise<CobaltResult> {
  if (!isFacebookUrl(url)) return {kind: 'skipped', reason: 'not-facebook'}
  const token = config.token
  // Deliberate, and the reason is in the CobaltConfig.token note: an
  // unauthenticated call to the public instance cannot succeed, so making it
  // would burn a round trip to be told "error.api.auth.jwt.missing" every time.
  if (!token) return {kind: 'skipped', reason: 'no-token'}

  const instance = (config.instance || DEFAULT_COBALT_INSTANCE).replace(/\/*$/, '/')
  let response: Response
  try {
    response = await fetchImpl(instance, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Api-Key ${token}`,
      },
      body: JSON.stringify({url, videoQuality: '1080'}),
    })
  } catch (error) {
    return {kind: 'unavailable', reason: error instanceof Error ? error.message : String(error)}
  }

  if (!response.ok) {
    return {kind: 'unavailable', reason: `HTTP ${response.status}`}
  }

  let body: unknown
  try {
    body = await response.json()
  } catch (error) {
    return {kind: 'unavailable', reason: error instanceof Error ? error.message : String(error)}
  }

  if (body === null || typeof body !== 'object') {
    return {kind: 'unavailable', reason: 'respuesta sin forma de objeto'}
  }
  const {status, url: direct, error: failure} = body as {
    status?: unknown
    url?: unknown
    error?: {code?: unknown} | null
  }

  if (typeof status === 'string' && COBALT_URL_STATUSES.has(status) && typeof direct === 'string' && direct) {
    return {kind: 'resolved', url: direct}
  }
  const code = typeof failure?.code === 'string' ? failure.code : typeof status === 'string' ? status : 'sin código'
  return {kind: 'unavailable', reason: `cobalt: ${code}`}
}
