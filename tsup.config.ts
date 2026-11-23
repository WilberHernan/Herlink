import {defineConfig} from 'tsup'

export default defineConfig({
  entry: ['src/cli.tsx'],
  format: 'esm',
  target: 'node22',
  clean: true,
  // Startup budget: the entry stays a small launcher (<= 20 KB), the TUI
  // chunks load on demand, and the whole dist stays <= 190 KB. `npm run build`
  // enforces all three with scripts/bundle-budget.ts — minify is required.
  minify: true,
  // ffmpeg-static is no longer a dependency (REQ-07); the desktop lazy import
  // stays in ytdlp.ts, so esbuild must not try to bundle the removed package.
  external: ['ffmpeg-static'],
  banner: {js: '#!/usr/bin/env node'},
})
