// Escape-sequence cleanup for yt-dlp stderr text rendered in the TUI.
//
// yt-dlp mixes ANSI color/progress control sequences into its ERROR: lines and
// archive output. Ink can misparse a bar broken mid-escape (the TUI shrinks
// during a long download), so every line handed to the UI is sanitized first.
// Human text — including unicode — is kept intact; only terminal control
// sequences and stray C0 controls are removed.

/** Strip OSC strings, CSI sequences, charset selects, mode sets and stray ESC/C0 controls. */
export function sanitizeAnsi(text: string): string {
  if (!text.includes('\u001B')) {
    // fast path: no ESC anywhere — only stray control bytes can remain
    return text.replace(/[\x00-\x08\x0B-\x1F\x7F\x80-\x9F]/g, '')
  }
  return (
    text
      // OSC (ESC ] ... BEL or ESC \): hyperlinks, window titles
      .replace(/\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)/g, '')
      // CSI (ESC [ params intermediates final byte): colors, cursor motion
      .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '')
      // charset select (ESC ( B), mode set (ESC [ > / = fallbacks)
      .replace(/\u001B[()][0-9A-Z]/g, '')
      .replace(/\u001B[=>]/g, '')
      // any ESC left over is a lone or truncated sequence — drop it
      .replace(/\u001B/g, '')
      // C0 controls except \t (\x09) and \n (\x0A); C1 controls (\x80-\x9F)
      // like raw CSI (\x9B), raw OSC (\x9D), DCS (\x90), SPA (\x98), EPA
      // (\x9E), STS (\x9F) — a lone \x9B'2J' must not reach the terminal
      .replace(/[\x00-\x08\x0B-\x1F\x7F\x80-\x9F]/g, '')
  )
}