import {createRequire} from 'node:module'
import {render} from 'ink'
import {App, type Outcome} from './app.js'
import {captureFrames} from './lib/click-map.js'
import {parseArgs} from './lib/args.js'
import {readClipboard} from './lib/clipboard.js'
import {isProbablyUrl} from './lib/platforms.js'
import {runScriptable} from './lib/queue.js'
import {acquireWakeLock, isTermux, releaseWakeLock, resolveOutDir} from './lib/termux.js'
import {effectiveNoUpdate, ensureYtDlp, findAria2c, isBundledBinary, maybeSelfUpdate} from './lib/ytdlp.js'
import {configFilePath} from './lib/config.js'
import {
  SPONSORBLOCK_CATEGORIES,
  SPONSORBLOCK_MARK_DEFAULT as SB_MARK_DEFAULT,
  SPONSORBLOCK_REMOVE_DEFAULT as SB_REMOVE_DEFAULT,
} from './lib/sponsorblock.js'

// read at runtime from the shipped package.json so npm version bumps
// can't drift from a hardcoded constant
const VERSION: string = createRequire(import.meta.url)('../package.json').version

const HELP = `
  herlink

  Uso
    $ herlink [url...]

  Ejemplos
    $ herlink https://youtu.be/dQw4w9WgXcQ
    $ herlink https://x.com/user/status/123456
    $ herlink https://youtube.com/playlist?list=... --best
    $ herlink --file urls.txt
    $ herlink                 (pide una url)

  Opciones
    --theme <modo>    usa auto, light o dark en esta ejecución
    --best            baja la mejor calidad sin interactividad (cada url)
    --mp3             baja solo el audio (mp3) sin interactividad
    -o <directorio>   carpeta de destino (reemplaza ~/Downloads)
    --continue        reanuda descargas parciales (.part)
    --cookies <archivo>  cookies Netscape para sitios que piden sesión
    --cookies-from-browser <navegador>  usa cookies del navegador (ej. chrome, firefox)
    --subs [idiomas]  baja subtítulos (--subs=es,en; vacío = todos)
    --embed-metadata  incrusta título, miniatura y metadatos (requiere ffmpeg)
    --no-embed-metadata  no incrustar metadata ni carátula (activo por defecto)
    --no-update       no auto-actualizar yt-dlp en esta ejecución
    --retries <n>     reintentos de descarga (def. 10)
    --fragment-retries <n>  reintentos de fragmentos (def. 10)
    --retry-sleep <val>     espera entre reintentos (def. 1, ej. fragment:exp=1:20)
    --socket-timeout <n>    timeout de socket en segundos (def. 30)
    --download-archive <archivo>  archivo de registro para evitar re-descargas (def. ~/.herlink/archive.txt)
    --break-on-existing     detiene la cola si el archivo ya existe en el archive (requiere --download-archive)
    --sponsorblock-remove [categorías] SponsorBlock: corta tramos del video (def. ${SB_REMOVE_DEFAULT})
    --sponsorblock-mark [categorías]   SponsorBlock: marca los tramos como capítulos (def. ${SB_MARK_DEFAULT})
    --file <archivo>  lee urls desde un archivo (una por línea)
    --filename-template <patrón>  nombre del archivo, sin la extensión
                        (def. "%(title).60s [%(height)sp]"). También se puede
                        guardar en ~/.config/herlink/config.json
    --embed-metadata / --no-embed-metadata   metadatos DENTRO del archivo (por default)
    --embed-thumbnail / --no-embed-thumbnail  portada DENTRO del archivo, nunca un .jpg suelto
                        (en mp3 va como frame APIC, en mp4 como cover)
    --embed-subs / --no-embed-subs          subtítulos dentro del archivo.
                        Solo video: un mp3 no tiene pista de subtítulos, así que
                        en audio se guardan como archivo aparte y se te avisa
    --aria2c         descarga con aria2c (más rápido en archivos grandes).
                        OJO: sin barra de progreso en vivo, el avance aparece al final
    --arg <opción>     pasa una opción extra a yt-dlp (repetible)
    --template <nombre> aplica un template de ~/.config/herlink/templates.json
    --list-templates   lista los templates disponibles y sale
    --show-config      muestra la configuración en uso y sale
    -h, --help        muestra esta ayuda
    -v, --version     muestra la versión

  Las descargas se guardan en ~/Downloads (~/storage/shared/Download/Downlink en Termux).
  Impulsado por yt-dlp — YouTube, X, Instagram, TikTok y más de 1600 sitios.

  SponsorBlock (solo YouTube, requiere ffmpeg)
    categorías: ${Object.entries(SPONSORBLOCK_CATEGORIES)
      .map(([key, label]) => `${key} (${label})`)
      .join(', ')}
    Ejemplos
    $ herlink <url> --sponsorblock-remove sponsor,intro
    $ herlink <url> --sponsorblock-remove                 #SponsorBlock: todo menos "ramble"
    $ herlink <url> --sponsorblock-mark all               #solo capítulos, sin cortar

  Templates y opciones extra
    --arg pasa una opción cruda a yt-dlp, tal cual. Ej: --arg --user-agent "Mozilla/5.0"
    --template aplica una lista guardada. Crea ~/.config/herlink/templates.json:
      { "solo-audio": ["-f", "bestaudio", "--extract-audio"] }
    --list-templates muestra los que tenés.
    Los templates se aplican antes que --arg, así que un --arg pisa al template.
`

const args = await parseArgs(process.argv.slice(2))

if (args.error) {
  console.error(`herlink: ${args.error}\nPrueba con “herlink --help” para ver el uso.`)
  process.exit(1)
}

if (args.help) {
  console.log(HELP)
  process.exit(0)
}

if (args.version) {
  console.log(VERSION)
  process.exit(0)
}

// REQ-030: print the user's own templates, so --template is discoverable
// without opening the JSON file
if (args.templates) {
  for (const [name, values] of Object.entries(args.templates)) {
    console.log(`${name}\t${values.join(' ')}`)
  }
  process.exit(0)
}

// REQ-031: what is actually in effect, so a user whose template is being
// ignored gets an answer instead of a guess
if (args.config) {
  const shown = args.filenameTemplate ?? args.config.filenameTemplate
  console.log(
    shown
      ? `filenameTemplate\t${shown}\t(${args.filenameTemplateSource ?? configFilePath()})`
      : 'filenameTemplate\t(no definido — se usa el nombre por default)',
  )
  process.exit(0)
}

const initialThemeMode = args.themeMode ?? 'auto'

const isTTY = Boolean(process.stdout.isTTY)

// scriptable mode: headless, no Ink render, no alt-screen (D10, REQ-003).
// C6: not only the pipe case — an interactive terminal also gets the headless
// path, so cron/scripts that run under a PTY behave like the pipe they expect
// (REQ-003 says scriptable never renders an interactive picker)
if (args.scriptable) {
  try {
    const ytdlp = await ensureYtDlp(status => process.stderr.write(status + '\n'))
    // herlink manages freshness of the bundled copy: -U at startup (D11,
    // REQ-020/021) and --no-update in probe/download args (REQ-022)
    const bundled = isBundledBinary(ytdlp)
    const noUpdate = effectiveNoUpdate(args.noUpdate, ytdlp)
    if (!args.noUpdate && bundled) {
      await maybeSelfUpdate(ytdlp, status => process.stderr.write(status + '\n'))
    }
    const outDir = args.outDir ?? (await resolveOutDir()).dir
    const wakelock = isTermux() ? acquireWakeLock() : false
    const outcome = await runScriptable(
      ytdlp,
      args.urls.map(url => ({url})),
      {
        outDir,
        scriptable: args.scriptable,
            cookies: args.cookies,
            cookiesFromBrowser: args.cookiesFromBrowser,
        embedMetadata: args.embedMetadata,
        subs: args.subs,
        noUpdate,
        retries: args.retries,
        fragmentRetries: args.fragmentRetries,
        retrySleep: args.retrySleep,
        socketTimeout: args.socketTimeout,
        downloadArchive: args.downloadArchive,
        breakOnExisting: args.breakOnExisting,
        sponsorblockRemove: args.sponsorblockRemove,
        sponsorblockMark: args.sponsorblockMark,
        extraArgs: args.extraArgs,
        embedThumbnail: args.embedThumbnail,
        embedSubs: args.embedSubs,
        filenameTemplate: args.filenameTemplate,
        aria2c: args.aria2c ? await findAria2c() : {available: false},
      },
    )
    if (wakelock) releaseWakeLock()
    // runScriptable already printed filepaths (stdout) and errors (stderr)
    process.exit(outcome.errors.length > 0 || outcome.cancelled ? 1 : 0)
  } catch (error) {
    console.error(`herlink: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}

// A4: a non-TTY run without --best/--mp3 can never answer the interactive
// picker — reject at parse time instead of hanging on a promised UI. A real
// pipe without scriptable meant `herlink < url` silently deadlocked on the
// choiceFor promise no terminal could ever resolve.
if (!process.stdin.isTTY && !args.scriptable) {
  console.error(
    'herlink: no hay terminal interactiva — agregá --best (video, mejor calidad) o --mp3 (solo audio) para ejecutar sin interfaz.',
  )
  process.exit(1)
}

// no url given — offer the clipboard url (⇥ to paste) when it already holds one
let clipboardUrl: string | undefined
const enterAltScreen = () => process.stdout.write('\x1b[?1049h\x1b[H')
// also switch mouse tracking off — a crash can skip React effect cleanup
const leaveAltScreen = () => process.stdout.write('\x1b[?1006l\x1b[?1000l\x1b[?1049l')

if (isTTY) {
  enterAltScreen()
  process.on('exit', leaveAltScreen)
  // restore the terminal BEFORE a crash prints, or the stack trace is
  // wiped along with the alternate screen and the app looks like it
  // silently quit
  for (const event of ['uncaughtException', 'unhandledRejection'] as const) {
    process.on(event, (error: unknown) => {
      leaveAltScreen()
      console.error(error)
      process.exit(1)
    })
  }
}

let outcome: Outcome = {}
const {waitUntilExit, rerender} = render(
  <App
    initialUrls={args.urls}
    clipboardUrl={clipboardUrl}
    initialThemeMode={initialThemeMode}
    outDirOverride={args.outDir}
    resume={args.resume}
    cookies={args.cookies}
    cookiesFromBrowser={args.cookiesFromBrowser}
    embedMetadata={args.embedMetadata}
    subs={args.subs}
    noUpdate={args.noUpdate}
    retries={args.retries}
    fragmentRetries={args.fragmentRetries}
    retrySleep={args.retrySleep}
    socketTimeout={args.socketTimeout}
    downloadArchive={args.downloadArchive}
    breakOnExisting={args.breakOnExisting}
    sponsorblockRemove={args.sponsorblockRemove}
    sponsorblockMark={args.sponsorblockMark}
    extraArgs={args.extraArgs}
    embedThumbnail={args.embedThumbnail}
    embedSubs={args.embedSubs}
    filenameTemplate={args.filenameTemplate}
    aria2c={args.aria2c}
    onOutcome={result => (outcome = result)}
  />,
  // keep a copy of every frame so clicks can be hit-tested against it
  {stdout: captureFrames(process.stdout)},
)

// C4: readClipboard() is a synchronous execFileSync (up to 500ms per backend
// on slow Termux setups). Reading it before render froze the terminal BEFORE
// the first frame ever painted. Defer it one tick past the first paint — the
// ⇥ hint pops in when the read settles, startup stays instant.
setTimeout(() => {
  if (args.urls.length === 0 && isTTY) {
    const clipped = readClipboard().trim()
    // reject multi-line clipboard content — new URL() silently strips newlines
    if (clipped && !/\s/.test(clipped) && isProbablyUrl(clipped)) {
      clipboardUrl = clipped
      // same element type at the root → React updates props, no remount, so
      // the running queue state survives the prop refresh
      rerender(
        <App
          initialUrls={args.urls}
          clipboardUrl={clipboardUrl}
          initialThemeMode={initialThemeMode}
          outDirOverride={args.outDir}
          resume={args.resume}
          cookies={args.cookies}
          cookiesFromBrowser={args.cookiesFromBrowser}
          embedMetadata={args.embedMetadata}
          subs={args.subs}
          noUpdate={args.noUpdate}
          retries={args.retries}
          fragmentRetries={args.fragmentRetries}
          retrySleep={args.retrySleep}
          socketTimeout={args.socketTimeout}
          downloadArchive={args.downloadArchive}
          breakOnExisting={args.breakOnExisting}
          sponsorblockRemove={args.sponsorblockRemove}
          sponsorblockMark={args.sponsorblockMark}
          extraArgs={args.extraArgs}
          embedThumbnail={args.embedThumbnail}
          embedSubs={args.embedSubs}
          filenameTemplate={args.filenameTemplate}
          aria2c={args.aria2c}
          onOutcome={result => (outcome = result)}
        />,
      )
    }
  }
}, 0)

await waitUntilExit()

if (isTTY) leaveAltScreen()
for (const filepath of outcome.filepaths ?? []) {
  console.log(`✓ descargado → ${filepath}`)
}
// T5: a run with failures or a cancel exits non-zero so scripts can react,
// mirroring the scriptable path (REQ-par-019/020)
process.exit(outcome.errors?.length || outcome.cancelled ? 1 : 0)
