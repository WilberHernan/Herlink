/**
 * Decides whether the first-run / what's-new panel should show.
 * A missing marker or a different version means "show once"; same version means no.
 */
export function shouldShowWelcome(appVersion: string | undefined, seenVersion: string | undefined): boolean {
  if (!appVersion) return false
  return seenVersion !== appVersion
}
