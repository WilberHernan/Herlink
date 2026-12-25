import {configFilePath} from './config.js'
import {defaultArchivePath} from './constants.js'
import {templatesFilePath} from './extra-args.js'
import {
  SPONSORBLOCK_CATEGORIES,
  SPONSORBLOCK_MARK_DEFAULT,
  SPONSORBLOCK_REMOVE_DEFAULT,
} from './sponsorblock.js'
import {t, type Locale} from './i18n.js'

/**
 * `--help` copy, one template per locale.
 *
 * Kept out of the message catalogue: the block is mostly example lines and
 * column-aligned option descriptions, and splitting it into sixty keys would
 * make the alignment impossible to read in source.
 */
export function helpText(locale: Locale): string {
  const categories = Object.entries(SPONSORBLOCK_CATEGORIES)
    .map(([key, label]) => `${key} (${t(label, undefined, locale)})`)
    .join(', ')
  const paths = {config: configFilePath(), templates: templatesFilePath(), archive: defaultArchivePath()}
  return locale === 'en' ? EnglishHelp(categories, paths) : SpanishHelp(categories, paths)
}

type HelpPaths = {config: string; templates: string; archive: string}

function SpanishHelp(categories: string, paths: HelpPaths): string {
  return `
  herlink

  Uso
    $ herlink [url...]
    $ herlink search <consulta> [--limit <n>]
    $ herlink retry [--all]
    $ herlink doctor
    $ herlink completions <bash|zsh|fish>
    $ herlink watch <add|list|remove|check>
    $ herlink engine status
    $ herlink engine update [--channel stable|nightly|master]
    $ herlink backup export <archivo>
    $ herlink backup restore <archivo> [--apply]
    $ herlink update [--apply]

  Ejemplos
    $ herlink https://youtu.be/dQw4w9WgXcQ
    $ herlink https://x.com/user/status/123456
    $ herlink https://youtube.com/playlist?list=... --best
    $ herlink search "gatos en piano" --limit 5
    $ herlink --file urls.txt
    $ herlink retry           (reintenta lo que falló)
    $ herlink retry --all     (reintenta todo, sin terminal)
    $ herlink doctor          (diagnóstico local)
    $ herlink                 (pide una url)

  Opciones
    --limit <n>       cantidad de resultados de búsqueda (1..50, def. 10; solo con search)
    --lang <idioma>   idioma de la interfaz: es o en (def. el guardado, si no es)
    --theme <modo>    usa warm, light o dark en esta ejecución
    --best            descarga la mejor calidad sin interactividad (cada url)
    --mp3             descarga solo el audio (mp3) sin interactividad
    -o <directorio>   carpeta de destino (reemplaza la carpeta de descargas predeterminada)
    --continue        reanuda descargas parciales (.part)
    --cookies <archivo>  cookies Netscape para sitios que piden sesión
    --cookies-from-browser <navegador>  usa cookies del navegador (ej. chrome, firefox)
    --user-agent <ua>  envía ese User-Agent con las cookies (o el guardado en config.json)
    --subs [idiomas]  descarga subtítulos (--subs=es,en; vacío = todos)
    --embed-metadata  incrusta título, miniatura y metadatos (requiere ffmpeg)
    --no-embed-metadata  no incrustar metadata ni carátula (activo por defecto)
    --title <texto>   sobrescribe el título: nombre del archivo y metadatos incrustados
    --author <texto>  sobrescribe el autor en los metadatos incrustados (requiere ffmpeg)
    --no-update       no auto-actualizar yt-dlp ni herlink en esta ejecución
    --retries <n>     reintentos de descarga (def. 10)
    --fragment-retries <n>  reintentos de fragmentos (def. 10)
    --retry-sleep <val>     espera entre reintentos (def. 1, ej. fragment:exp=1:20)
    --rate-limit <vel>      velocidad máxima (ej. 50K, 2M)
    --concurrent-fragments  fragmentos en paralelo (HLS/DASH)
    --playlist-items        videos de la lista a bajar (ej. 1,3,5-7)
    --impersonate <cliente> impersona un navegador (ej. chrome; solo = cualquiera)
    --socket-timeout <n>    timeout de socket en segundos (def. 30)
    --download-archive <archivo>  archivo de registro para evitar re-descargas (def. ${paths.archive})
    --break-on-existing     detiene la cola si el archivo ya existe en el archive (requiere --download-archive)
    --sponsorblock-remove [categorías] SponsorBlock: corta tramos del video (def. ${SPONSORBLOCK_REMOVE_DEFAULT})
    --sponsorblock-mark [categorías]   SponsorBlock: marca los tramos como capítulos (def. ${SPONSORBLOCK_MARK_DEFAULT})
    --file <archivo>  lee urls desde un archivo (una por línea)
    --filename-template <patrón>  nombre del archivo, sin la extensión
                        (def. "%(title).60s [%(height)sp]"). También se puede
                        guardar en ${paths.config}
    --embed-metadata / --no-embed-metadata   metadatos DENTRO del archivo (por default)
    --embed-thumbnail / --no-embed-thumbnail  portada DENTRO del archivo, nunca un .jpg suelto
                        (en mp3 va como frame APIC, en mp4 como cover)
    --embed-subs / --no-embed-subs          subtítulos dentro del archivo.
                        Solo video: un mp3 no tiene pista de subtítulos, así que
                        en audio se guardan como archivo aparte y se te avisa
    --aria2c         descarga con aria2c (más rápido en archivos grandes).
                        OJO: sin barra de progreso en vivo, el avance aparece al final
    --download-sections <spec>  descarga solo un tramo (repetible): "*1:10-2:20"
                        por tiempo, "intro" por nombre de capítulo. Necesita ffmpeg
    --precise-cut    corta exactamente en el tiempo pedido: vuelve a codificar,
                        así que tarda más. Requiere --download-sections
    --wifi-only      arranca solo con Wi-Fi o cable; con datos o tethering la cola
                        queda en espera. Se revisa una vez al arrancar
    --no-wifi-only   ignora la preferencia guardada para esta corrida
    --arg <opción>     pasa una opción extra a yt-dlp (repetible)
    --template <nombre> aplica un template de ${paths.templates}
    --list-templates   lista los templates disponibles y sale
    --show-config      muestra la configuración en uso y sale
    -h, --help        muestra esta ayuda
    -v, --version     muestra la versión

  Motor
    herlink engine status              muestra el motor activo y su versión
    herlink engine update              descarga y verifica la última versión
    --channel <canal>                  stable (def.), nightly o master

  Backup
    herlink backup export <archivo>    guarda config, historial, fallos y cola en un JSON
    herlink backup restore <archivo>   muestra qué restauraría, sin escribir nada
    --apply                            escribe el backup (solo con restore)
    Las cookies, credenciales y el token de Cobalt nunca se exportan.

  Las descargas se guardan en la carpeta de descargas predeterminada (~/storage/shared/Download/Downlink en Termux).
  Impulsado por yt-dlp — YouTube, X, Instagram, TikTok y más de 1600 sitios.

  SponsorBlock (solo YouTube, requiere ffmpeg)
    categorías: ${categories}
    Ejemplos
    $ herlink <url> --sponsorblock-remove sponsor,intro
    $ herlink <url> --sponsorblock-remove                 #SponsorBlock: todo menos "ramble"
    $ herlink <url> --sponsorblock-mark all               #solo capítulos, sin cortar

  Templates y opciones extra
    --arg pasa una opción cruda a yt-dlp, tal cual. Ej: --arg --user-agent "Mozilla/5.0"
    --template aplica una lista guardada. Crea ${paths.templates}:
      { "solo-audio": ["-f", "bestaudio", "--extract-audio"] }
    --list-templates muestra los que tenés.
    Los templates se aplican antes que --arg, así que un --arg pisa al template.
`
}

function EnglishHelp(categories: string, paths: HelpPaths): string {
  return `
  herlink

  Usage
    $ herlink [url...]
    $ herlink search <query> [--limit <n>]
    $ herlink retry [--all]
    $ herlink doctor
    $ herlink completions <bash|zsh|fish>
    $ herlink watch <add|list|remove|check>
    $ herlink engine status
    $ herlink engine update [--channel stable|nightly|master]
    $ herlink backup export <file>
    $ herlink backup restore <file> [--apply]
    $ herlink update [--apply]

  Examples
    $ herlink https://youtu.be/dQw4w9WgXcQ
    $ herlink https://x.com/user/status/123456
    $ herlink https://youtube.com/playlist?list=... --best
    $ herlink search "cats playing piano" --limit 5
    $ herlink --file urls.txt
    $ herlink retry           (retries what failed)
    $ herlink retry --all     (retries everything, no terminal)
    $ herlink doctor          (local diagnostics)
    $ herlink                 (asks for a url)

  Options
    --limit <n>       number of search results (1..50, default 10; search only)
    --lang <language>  interface language: es or en (def. the saved one, else es)
    --theme <mode>    use warm, light or dark for this run
    --best            download the best quality without interaction (each url)
    --mp3             download audio only (mp3) without interaction
    -o <directory>    destination folder (replaces the default download folder)
    --continue        resume partial downloads (.part)
    --cookies <file>  Netscape cookies for sites that require a session
    --cookies-from-browser <browser>  use the browser's cookies (e.g. chrome, firefox)
    --user-agent <ua>  send this User-Agent with the cookies (or the saved one)
    --subs [languages]  download subtitles (--subs=es,en; empty = all)
    --embed-metadata  embed title, thumbnail and metadata (requires ffmpeg)
    --no-embed-metadata  do not embed metadata or cover art (on by default)
    --title <text>    override the title: filename and embedded metadata
    --author <text>   override the author in the embedded metadata (requires ffmpeg)
    --no-update       do not auto-update yt-dlp or herlink for this run
    --retries <n>     download retries (def. 10)
    --fragment-retries <n>  fragment retries (def. 10)
    --retry-sleep <val>     wait between retries (def. 1, e.g. fragment:exp=1:20)
    --rate-limit <speed>    maximum download speed (e.g. 50K, 2M)
    --concurrent-fragments  parallel fragments (HLS/DASH)
    --playlist-items        playlist videos to download (e.g. 1,3,5-7)
    --impersonate <client>  impersonate a browser (e.g. chrome; alone = any)
    --socket-timeout <n>    socket timeout in seconds (def. 30)
    --download-archive <file>  log file to avoid re-downloads (def. ${paths.archive})
    --break-on-existing     stop the queue when the file is already in the archive (requires --download-archive)
    --sponsorblock-remove [categories] SponsorBlock: cut segments from the video (def. ${SPONSORBLOCK_REMOVE_DEFAULT})
    --sponsorblock-mark [categories]   SponsorBlock: mark segments as chapters (def. ${SPONSORBLOCK_MARK_DEFAULT})
    --file <file>     read urls from a file (one per line)
    --filename-template <pattern>  file name without the extension
                        (def. "%(title).60s [%(height)sp]"). It can also be
                        saved in ${paths.config}
    --embed-metadata / --no-embed-metadata   metadata INSIDE the file (by default)
    --embed-thumbnail / --no-embed-thumbnail  cover INSIDE the file, never a loose .jpg
                        (in mp3 it is an APIC frame, in mp4 a cover)
    --embed-subs / --no-embed-subs          subtitles inside the file.
                        Video only: an mp3 has no subtitle track, so for audio
                        they are saved as a separate file and you are told
    --aria2c         download with aria2c (faster on large files).
                        NOTE: no live progress bar, progress appears at the end
    --download-sections <spec>  download only a section (repeatable): "*1:10-2:20"
                        for a time range, "intro" for a chapter name. Needs ffmpeg
    --precise-cut    cut exactly at the requested time: it re-encodes, so it is
                        slower. Requires --download-sections
    --wifi-only      start only on Wi-Fi or wired; on cellular or tethering the queue
                        waits. Checked once at run start
    --no-wifi-only   ignore the saved preference for this run
    --arg <option>     pass an extra option to yt-dlp (repeatable)
    --template <name>  apply a template from ${paths.templates}
    --list-templates   list the available templates and exit
    --show-config      show the configuration in use and exit
    -h, --help        show this help
    -v, --version     show the version

  Engine
    herlink engine status              show the active engine and its version
    herlink engine update              download and verify the latest release
    --channel <channel>                stable (default), nightly or master

  Backup
    herlink backup export <file>       save config, history, failed and queue into one JSON
    herlink backup restore <file>      show what it would restore, without writing
    --apply                            write the backup (restore only)
    Cookies, credentials and the Cobalt token are never exported.

  Downloads are saved in the default download folder (~/storage/shared/Download/Downlink on Termux).
  Powered by yt-dlp — YouTube, X, Instagram, TikTok and 1600+ sites.

  SponsorBlock (YouTube only, requires ffmpeg)
    categories: ${categories}
    Examples
    $ herlink <url> --sponsorblock-remove sponsor,intro
    $ herlink <url> --sponsorblock-remove                 #SponsorBlock: everything but filler talk
    $ herlink <url> --sponsorblock-mark all               #chapters only, no cutting

  Templates and extra options
    --arg passes a raw option to yt-dlp, as is. E.g.: --arg --user-agent "Mozilla/5.0"
    --template applies a saved list. Create ${paths.templates}:
      { "solo-audio": ["-f", "bestaudio", "--extract-audio"] }
    --list-templates shows the ones you have.
    Templates are applied before --arg, so an --arg overrides the template.
`
}
