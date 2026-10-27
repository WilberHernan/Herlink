/**
 * Interface copy for every locale herlink ships.
 *
 * A hand-written catalogue instead of i18next/react-i18next: the runtime
 * dependencies are ink and react, and a full i18n framework would add more
 * weight than the copy it translates. `es` is the source of truth — `en` is
 * typed against its keys, so a missing string fails the typecheck instead of
 * silently rendering the Spanish one.
 *
 * The locale is process state, not component state, because the lib layer
 * (yt-dlp warnings, queue errors) writes user-facing copy outside React. The
 * app sets it once at startup and on every toggle; `t()` reads it at call time.
 */

export type Locale = 'es' | 'en'

export const LOCALES: readonly Locale[] = ['es', 'en']

/**
 * Language names as their own speakers write them. A language picker shows
 * endonyms, not translations: someone lost in an interface they cannot read
 * still recognises "Español" or "English".
 */
export const LOCALE_ENDONYMS: Record<Locale, string> = {es: 'Español', en: 'English'}

/**
 * Default locale. Deliberately NOT derived from LANG/LC_ALL: herlink's voice is
 * rioplatense Spanish and its existing users expect it to keep starting in
 * Spanish on a machine whose LANG says en_US.UTF-8. An explicit `--lang` or a
 * saved `language` in config.json is the only thing that changes it.
 */
export const DEFAULT_LOCALE: Locale = 'es'

const es = {
  // ── start screen ──────────────────────────────────────────────────────────
  'ui.tagline1': 'una terminal que no promete nada.',
  'ui.tagline2': 'solo ofrece un lugar donde lo fugaz puede quedarse un poco más.',
  'ui.narrowTitle': '⚠ terminal demasiado angosta ({columns} columnas)',
  'ui.narrowBody': 'herlink necesita al menos 40 columnas — ampliá la ventana',
  'ui.clipboardOffered': 'Hay un enlace en tu portapapeles — ⇥ para pegarlo',
  'ui.clipboardAccepted': 'desde tu portapapeles — ↵ para descargarlo',
  'ui.invalidLinks': 'Se ignoraron {count} enlaces inválidos: {list}',
  'ui.notALink': 'Eso no parece un enlace — pega una url completa',
  'ui.queued': '{count} en cola',
  'ui.of': 'de',
  'ui.moreFiles': '+{count} más — revisá la carpeta de descargas',
  'ui.noActiveRun': 'no hay descargas en curso',
  'ui.exitBusy': '{count} en curso — ^c otra vez para salir',
  'ui.link': 'enlace',

  // ── panels and list screens ───────────────────────────────────────────────
  'picker.ffmpegBroken':
    'Aviso: ffmpeg no está funcionando en este Termux, así que unir audio y video va a fallar. Reparalo con: pkg install --reinstall ffmpeg',
  'ui.format': 'Formato',
  'ui.noMatches': 'sin coincidencias',
  'ui.historyTitle': 'Historial',
  'ui.historySubtitle': 'URLs utilizadas recientemente',
  'ui.historyEmpty': 'El historial está vacío.',
  'ui.filesTitle': 'Descargas',
  'ui.filesEmpty': 'La carpeta no contiene videos ni audios.',
  'ui.backgroundTitle': 'Segundo plano',
  'ui.backgroundSubtitle': 'lo que sigue bajando mientras usás la terminal',
  'ui.backgroundEmpty': 'No hay nada bajando en segundo plano.',

  // ── about screen ──────────────────────────────────────────────────────────
  'about.ideaTitle': 'LA IDEA',
  'about.ideaBody1':
    'herlink no administra una biblioteca. Es la forma corta de pedir un archivo: pegás una dirección, elegís calidad, y el resto (binario, formato, nombre, carpeta) deja de ser tu problema.',
  'about.howTitle': 'CÓMO TRABAJA',
  'about.howBody1':
    'Una dirección entra, se sondea con yt-dlp, y la descarga se encola con las demás: paralelo acotado, reintentos con espera creciente, y un estado por archivo que no miente.',
  'about.howBody2':
    'ffmpeg une el audio y el video. Cuando algo falla, el error se traduce: la línea que explica, no el volcado entero.',
  'about.piecesTitle': 'LAS PIEZAS',
  'about.factLanguage': 'lenguaje',
  'about.valueLanguage': 'TypeScript 5.9 · Node',
  'about.factUi': 'interfaz',
  'about.valueUi': 'Ink, React en la terminal',
  'about.factEngine': 'motor',
  'about.valueEngine': 'yt-dlp, su propio binario',
  'about.factMedia': 'audio y video',
  'about.valueMedia': 'ffmpeg',
  'about.factRuntime': 'dónde corre',
  'about.valueRuntime': 'Termux · Node 18 o más',
  'about.sitesTitle': 'LO QUE BAJA',
  'about.sitesNote':
    'Esos son los que tienen nombre propio; el resto lo decide yt-dlp. La lista dice qué se muestra, no qué se puede.',
  'about.whereTitle': 'DÓNDE VIVE',
  'about.factRepo': 'repositorio',
  'about.factLicense': 'licencia',
  'about.valueLicense': 'MIT',
  'about.factState': 'estado',
  'about.valueState': 'beta — el núcleo está firme; lo nuevo, marcado',

  // ── download row statuses ─────────────────────────────────────────────────
  'status.queued': 'en cola',
  'status.probing': 'cargando…',
  'status.picking': 'eligiendo formato…',
  'status.downloading': 'descargando…',
  'status.processing': 'Convirtiendo…',
  'status.refreshing': 'reintentando…',
  'status.audioFallback': 'bajando solo audio…',
  'status.cancelled': '✗ Cancelado',
  'tray.more': '+{count} más',

  // ── done screen ───────────────────────────────────────────────────────────
  'done.cancelledHeading': '✗ Cancelado',
  'done.cancelledKept': 'Se guardaron los archivos ya descargados:',
  'done.cancelledNone': 'No se descargó ningún archivo',
  'done.partialHeading': '✗ Descarga parcial',
  'done.failedHeading': '✗ No se pudo descargar',
  'done.partialKept': 'Se guardaron los archivos que sí se descargaron, pero hubo errores:',
  'done.partialNone': 'No se descargó ningún archivo:',
  'done.okHeadingOne': '✓ Descargado',
  'done.okHeadingMany': '✓ Descargados {count} archivos',
  'done.okSubOne': 'Tu archivo está en:',
  'done.okSubMany': 'Están en:',

  // ── footer shortcuts ──────────────────────────────────────────────────────
  'hint.download': 'descargar',
  'hint.exit': 'salir',
  'hint.choose': 'elegir',
  'hint.select': 'elegir',
  'hint.cancel': 'cancelar',
  'hint.background': 'segundo plano',
  // the key opens the module, not a hidden run: the label names the place
  'hint.viewQueue': 'fondo',
  'hint.cancelAll': 'cancelar todo',
  'hint.back': 'volver',
  'hint.use': 'usar',
  'hint.move': 'mover',
  'hint.delete': 'borrar',
  'hint.open': 'abrir',
  'hint.close': 'cerrar',
  'hint.history': 'historial',
  'hint.repo': 'repositorio',

  // ── slash palette ─────────────────────────────────────────────────────────
  'cmd.history': 'historial',
  'cmd.historyDescription': 'URLs descargadas anteriormente',
  'cmd.files': 'descargas',
  'cmd.filesDescription': 'archivos guardados en disco',
  'cmd.background': 'segundo plano',
  'cmd.backgroundDescription': 'lo que sigue bajando mientras usás la terminal',
  'cmd.about': 'acerca de',
  'cmd.aboutDescription': 'por qué existe, con qué está hecho, qué baja',
  'cmd.theme': 'tema',
  'cmd.themeDescription': 'elige el tema de la interfaz',
  'cmd.language': 'idioma',
  'cmd.languageDescription': 'elige el idioma de la interfaz',
  'cmd.themeCurrent': 'tema actual: {mode}',
  'cmd.languageCurrent': 'idioma actual: {language}',
  'cmd.current': 'actual',
  'theme.warm': 'Cálido',
  'theme.light': 'Claro',
  'theme.dark': 'Oscuro',
  'locale.nameEs': 'español',
  'locale.nameEn': 'inglés',

  // ── CLI ───────────────────────────────────────────────────────────────────
  'cli.helpHint': 'Prueba con “herlink --help” para ver el uso.',
  'cli.noTty':
    'herlink: no hay terminal interactiva — agregá --best (video, mejor calidad) o --mp3 (solo audio) para ejecutar sin interfaz.',
  'cli.downloaded': '✓ descargado → {path}',
  'cli.defaultName': 'filenameTemplate\t(no definido — se usa el nombre por default)',

  // ── argument errors ───────────────────────────────────────────────────────
  'args.themeNeedsValue': '--theme necesita un valor: auto, light o dark',
  'args.bestMp3Conflict': '--best y --mp3 son mutuamente excluyentes',
  'args.flagNeedsValue': '“{flag}” necesita un valor',
  'args.cookiesFromBrowserNeedsValue': '“--cookies-from-browser” necesita un valor (ej. chrome, firefox)',
  'args.filenameTemplateNeedsValue': '--filename-template necesita un valor',
  'args.argNeedsValue': '--arg necesita un valor',
  'args.templateNeedsName': '--template necesita un nombre',
  'args.invalidUrl': '“{arg}” no parece una url válida',
  'args.fileNoUrls': '“{file}” no contiene urls válidas',
  'args.configError': '{file}: "filenameTemplate" — {error}',
  'args.embedSubsNeedsSubs': '--embed-subs necesita --subs: no hay subtítulos que incrustar',
  'args.noTemplates': 'no hay templates en {file}',
  'args.scriptableNeedsUrl': '--best/--mp3 necesitan una url o --file',
  'args.needsNumeric': '{flag} necesita un valor numérico',
  'args.needsNonNegativeInt': '{flag} necesita un entero no negativo (recibido “{value}”)',
  'args.retrySleepNeedsValue': '--retry-sleep necesita un valor (ej. 1 o fragment:exp=1:20)',
  'args.retrySleep': '--retry-sleep valor inválido “{value}”',
  'args.themeUnknown': 'Tema desconocido “{value}” — usa auto, light o dark',
  'args.langUnknown': 'Idioma desconocido “{value}” — usa es o en',
  'args.archiveNeedsValue': '--download-archive necesita un valor',
  'args.unknownOption': 'Opción desconocida “{arg}”',
  'args.fileUnreadable': 'El archivo “{file}” no existe o no es legible',
  'args.templateUnknown': 'template desconocido “{name}”',
  'args.templateUnknownHint': ' — mirá los disponibles con --list-templates',
  'args.templateAvailable': ' — disponibles: {names}',
  'args.templateNone': ' — no hay ninguno en {file}',
  'args.fromFlag': 'el flag',
  'args.cookiesUnreadable': 'El archivo de cookies “{file}” no existe o no es legible',
  'args.breakOnExisting': '--break-on-existing requiere --download-archive',

  // ── config.json errors ────────────────────────────────────────────────────
  'config.invalidJson': '{file} no es JSON válido ({error})',
  'config.notObject': '{file} debe ser un objeto, por ejemplo {"filenameTemplate": "%(title)s"}',
  'config.filenameTemplateType': '{file}: "filenameTemplate" debe ser un texto',
  'config.cobaltType':
    '{file}: "cobalt" debe ser un objeto, por ejemplo {"instance": "https://api.cobalt.tools/", "token": "..."}',
  'config.cobaltInstanceType': '{file}: "cobalt.instance" debe ser un texto',
  'config.cobaltTokenType': '{file}: "cobalt.token" debe ser un texto',
  'config.languageType': '{file}: "language" debe ser "es" o "en"',
  'config.themeType': '{file}: "theme" debe ser "warm", "light" o "dark"',

  // ── yt-dlp / download layer ───────────────────────────────────────────────
  'args.templatesInvalidJson': '{file} no es JSON válido ({reason})',
  'extra.templatesNotObject': '{file} debe ser un objeto con la forma {"nombre": ["--flag", "valor"]}',
  'extra.templateNotList': '{file}: el template "{name}" debe ser una lista de textos',
  'extra.argNeedsDash':
    '--arg necesita un valor que empiece con "-", no "{value}" (un texto suelto sería otra url — si es el valor de una opción, usá --arg --esa-opción="{value}")',
  'extra.argBlocked': '--arg "{flag}" no se puede usar: {reason}',
  'extra.templateUsesBlocked': 'el template "{name}" usa "{flag}", que no se puede usar: {reason}',
  'extra.block.output': 'herlink ya define la carpeta de destino con -o',
  'extra.block.paths': 'herlink ya define la carpeta de destino con -o; --paths la cambiaría igual',
  'extra.block.outputTemplate': 'herlink ya define el nombre de archivo con -o; --output-template escribiría en el mismo destino',
  'extra.block.configLocation': 'apuntaría a otra configuración de yt-dlp, que puede setear cualquier opción',
  'extra.block.ignoreErrors': 'usa --sponsorblock-remove para quitar tramos, no -i',
  'extra.block.breakErrors': 'rompería la señal de error que herlink usa para reportar fallas',
  'extra.block.abortOnError': 'haría abortar toda la playlist por un video caído',
  'extra.block.noAbortOnError': 'herlink ya lo define en las descargas de playlist',
  'extra.block.playlistWindow': 'herlink maneja la ventana de entradas de playlist',
  'extra.block.print': 'herlink lee el filepath con su propio --print after_move:filepath',
  'extra.block.progressTemplate': 'herlink parsea su propio template de progreso',
  'extra.block.noQuiet': 'herlink necesita la salida humana para detectar merges y formatos',
  'extra.block.downloader': 'herlink elige el downloader con --aria2c; pasarlo por acá saltaría el aviso de progreso',
  'extra.block.downloaderArgs': 'los args del downloader van con --aria2c; usá --arg para pasar flags simples',
  'sb.cat.sponsor': 'Patrocinio',
  'sb.cat.intro': 'Intro',
  'sb.cat.outro': 'Outro / créditos',
  'sb.cat.selfpromo': 'Autopromoción',
  'sb.cat.preview': 'Avance / resumen',
  'sb.cat.filler': 'Ramble',
  'sb.cat.interaction': 'Recordatorio de interacción',
  'sb.cat.music_offtopic': 'Tramo sin música',
  'sb.cat.hook': 'Gancho / saludo',
  'sb.cat.poi_highlight': 'Momentos destacados',
  'sb.cat.chapter': 'Capítulo',
  'sb.modeRejects': '--sponsorblock-remove no acepta "{name}" ({label}) — solo se pueden quitar {nonSkippable}, que no son tramos cortables. Usá --sponsorblock-mark para marcarlos.',
  'sb.and': 'y',
  'sb.verbRemove': 'corta',
  'sb.verbMark': 'marca',
  'sb.needsCategory': '--sponsorblock-{mode} necesita al menos una categoría (o quitá el flag)',
  'sb.unknownCategory': 'categoría de SponsorBlock desconocida: {unknown} — disponibles: {permitted}',
  'sb.excludedAll': '--sponsorblock-{mode} quedó sin categorías: "{input}" solo excluía todo',
  'ft.empty': '--filename-template no puede estar vacío — usá algo como "%(title)s [%(height)sp]"',
  'ft.slash': '--filename-template no puede contener "/" ni "\\": es el nombre del archivo, no una ruta (la carpeta es la de -o)',
  'ft.dot': '--filename-template no puede ser "." ni empezar con ".."',
  'ft.drive': '--filename-template no puede empezar con una letra de unidad (C:, D:…) — es un nombre, no una ruta',
  'ft.control': '--filename-template no puede contener caracteres de control',
  'ft.long': '--filename-template es demasiado largo (máximo 200 caracteres)',
  'ft.warnNoField': 'el template "{template}" no tiene ningún campo de yt-dlp (como %(title)s), así que todas las descargas van a terminar con el mismo nombre',
  'ft.warnExt': 'el template ya trae %(ext)s y herlink agrega la extensión — vas a terminar con dos (archivo.mkv.mkv)',
  'ft.warnHeight': 'el template no incluye %(height)s: si bajás el mismo video en dos resoluciones, yt-dlp va a ver un choque de nombres y no va a descargar la segunda',
  'ytdlp.firstRun': 'primera ejecución: descargando yt-dlp…',
  'ytdlp.downloadFailed': 'No se pudo descargar yt-dlp ({status}). Revisa tu conexión e inténtalo de nuevo.',
  'ytdlp.needsFfmpeg':
    'Este video solo existe en partes: el video y el audio van por separado, y unirlos necesita ffmpeg. Instalalo con: pkg install ffmpeg',
  'ytdlp.ffmpegMissing': 'Ffmpeg no está disponible — se omiten {feature}',
  'ytdlp.sponsorblockAudioOnly': '{feature} solo aplica a videos de YouTube — se omite en descargas de solo audio',
  'ytdlp.mp3Subs': 'En MP3 los subtítulos van como archivo aparte, no incrustados — no hay pista de subtítulos dentro de un audio',
  'ytdlp.aria2cMissing': 'aria2c no está disponible — se usa el downloader nativo de yt-dlp',
  'ytdlp.aria2cInstall': ' — instalalo con: apt install aria2 (o sudo dnf install aria2)',
  'ytdlp.cobaltFailed': 'Cobalt no pudo resolver el link: {reason}',
  'ytdlp.exitCode': 'Falló la descarga (código de salida de yt-dlp {code}).',
  'ytdlp.configInvalid':
    'La configuración de la descarga no es válida (código de salida 2 de yt-dlp). Revisá las opciones de la descarga.',
  'ytdlp.playlistCount': 'playlist_count inválido "{raw}" — usando descarga única (todos)',
  'ytdlp.botCheck':
    'YouTube pide iniciar sesión para confirmar que no sos un bot — probá: --cookies-from-browser firefox' +
    '  ·  o exportá cookies.txt (extensión "Get cookies.txt LOCALLY") y usá --cookies cookies.txt' +
    '  ·  si sigue fallando: --arg --extractor-args=youtube:player_client=web_safari',
  'ytdlp.botCheckWithCookies':
    'YouTube pide iniciar sesión para confirmar que no sos un bot y ya le pasaste cookies —' +
    ' probá con otro navegador (--cookies-from-browser firefox) o exportá un cookies.txt nuevo' +
    '  ·  si sigue fallando: --arg --extractor-args=youtube:player_client=web_safari',
  'ytdlp.currentChoice': 'Actual · MAX (1)',
  'ytdlp.audioOnly': 'solo audio',
  'ytdlp.sponsorblockFeature': 'SponsorBlock',
  'ytdlp.sponsorblockMarkFeature': 'el marcado de SponsorBlock',

  // ── Termux ────────────────────────────────────────────────────────────────
  'termux.ytdlpMissing': 'yt-dlp no está instalado. Instálalo con: pkg install python-yt-dlp',
  'termux.ffmpegHint': 'ffmpeg no encontrado. Instálalo con: pkg install ffmpeg',
  'termux.apiHint': 'El portapapeles necesita la app Termux:API. Instálala con: pkg install termux-api',
  'termux.storageHint':
    'Ejecuta termux-setup-storage para habilitar el almacenamiento compartido (~/storage/shared/Download/Downlink)',

  // ── parallel queue ────────────────────────────────────────────────────────
  'queue.pickUnavailable': '“{url}”: el selector interactivo no está disponible en este modo',
  'queue.playlistMissing': '“{url}”: no se pudo detectar una playlist',
  'queue.playlistEmpty': '“{url}”: la playlist no tiene videos',
  'queue.maxPerEntry': 'máxima por entrada',
} as const

export type MessageKey = keyof typeof es

const en: Record<MessageKey, string> = {
  'ui.tagline1': 'a terminal that promises nothing.',
  'ui.tagline2': 'it just offers a place where the fleeting can stay a little longer.',
  'ui.narrowTitle': '⚠ terminal too narrow ({columns} columns)',
  'ui.narrowBody': 'herlink needs at least 40 columns — widen the window',
  'ui.clipboardOffered': 'There is a link in your clipboard — ⇥ to paste it',
  'ui.clipboardAccepted': 'from your clipboard — ↵ to download it',
  'ui.invalidLinks': 'Skipped {count} invalid links: {list}',
  'ui.notALink': "That doesn't look like a link — paste a full url",
  'ui.queued': '{count} queued',
  'ui.of': 'of',
  'ui.moreFiles': '+{count} more — check the download folder',
  'ui.noActiveRun': 'nothing is downloading right now',
  'ui.exitBusy': '{count} running — ^c again to quit',
  'ui.link': 'link',

  'picker.ffmpegBroken':
    'Heads up: ffmpeg is not working on this Termux, so merging audio and video will fail. Repair it with: pkg install --reinstall ffmpeg',
  'ui.format': 'Format',
  'ui.noMatches': 'no matches',
  'ui.historyTitle': 'History',
  'ui.historySubtitle': 'Recently used URLs',
  'ui.historyEmpty': 'History is empty.',
  'ui.filesTitle': 'Downloads',
  'ui.filesEmpty': 'The folder contains no videos or audio.',
  'ui.backgroundTitle': 'Background',
  'ui.backgroundSubtitle': 'what keeps downloading while you use the terminal',
  'ui.backgroundEmpty': 'Nothing is downloading in the background.',

  // ── about screen ──────────────────────────────────────────────────────────
  'about.ideaTitle': 'THE IDEA',
  'about.ideaBody1':
    'herlink does not manage a library. It is the short way to ask for a file: paste an address, pick a quality, and the rest (binary, format, name, folder) stops being your problem.',
  'about.howTitle': 'HOW IT WORKS',
  'about.howBody1':
    'An address comes in, yt-dlp probes it, and the download joins the queue: bounded parallelism, retries with growing waits, and a per-file state that does not lie.',
  'about.howBody2':
    'ffmpeg joins the audio and the video. When something fails, the error is translated: the line that explains it, not the whole dump.',
  'about.piecesTitle': 'THE PIECES',
  'about.factLanguage': 'language',
  'about.valueLanguage': 'TypeScript 5.9 · Node',
  'about.factUi': 'interface',
  'about.valueUi': 'Ink, React in the terminal',
  'about.factEngine': 'engine',
  'about.valueEngine': 'yt-dlp, its own binary',
  'about.factMedia': 'audio and video',
  'about.valueMedia': 'ffmpeg',
  'about.factRuntime': 'runs on',
  'about.valueRuntime': 'Termux · Node 18 or newer',
  'about.sitesTitle': 'WHAT COMES DOWN',
  'about.sitesNote':
    'Those are the ones with names of their own; the rest is up to yt-dlp. The list says what is shown, not what is possible.',
  'about.whereTitle': 'WHERE IT LIVES',
  'about.factRepo': 'repository',
  'about.factLicense': 'license',
  'about.valueLicense': 'MIT',
  'about.factState': 'state',
  'about.valueState': 'beta — the core is firm; the new parts are marked',

  'status.queued': 'queued',
  'status.probing': 'loading…',
  'status.picking': 'choosing format…',
  'status.downloading': 'downloading…',
  'status.processing': 'Converting…',
  'status.refreshing': 'retrying…',
  'status.audioFallback': 'downloading audio only…',
  'status.cancelled': '✗ Cancelled',
  'tray.more': '+{count} more',

  'done.cancelledHeading': '✗ Cancelled',
  'done.cancelledKept': 'The files already downloaded were kept:',
  'done.cancelledNone': 'No file was downloaded',
  'done.partialHeading': '✗ Partial download',
  'done.failedHeading': '✗ Could not download',
  'done.partialKept': 'The files that did download were kept, but there were errors:',
  'done.partialNone': 'No file was downloaded:',
  'done.okHeadingOne': '✓ Downloaded',
  'done.okHeadingMany': '✓ Downloaded {count} files',
  'done.okSubOne': 'Your file is in:',
  'done.okSubMany': 'They are in:',

  'hint.download': 'download',
  'hint.exit': 'quit',
  'hint.choose': 'choose',
  'hint.select': 'select',
  'hint.cancel': 'cancel',
  'hint.background': 'background',
  'hint.viewQueue': 'background',
  'hint.cancelAll': 'cancel all',
  'hint.back': 'back',
  'hint.use': 'use',
  'hint.move': 'move',
  'hint.delete': 'delete',
  'hint.open': 'open',
  'hint.close': 'close',
  'hint.history': 'history',
  'hint.repo': 'repository',

  'cmd.history': 'history',
  'cmd.historyDescription': 'Previously downloaded URLs',
  'cmd.files': 'downloads',
  'cmd.filesDescription': 'files saved on disk',
  'cmd.background': 'background',
  'cmd.backgroundDescription': 'what keeps downloading while you use the terminal',
  'cmd.about': 'about',
  'cmd.aboutDescription': 'why it exists, what it is made of, what it downloads',
  'cmd.theme': 'theme',
  'cmd.themeDescription': 'choose the interface theme',
  'cmd.language': 'language',
  'cmd.languageDescription': 'choose the interface language',
  'cmd.themeCurrent': 'current theme: {mode}',
  'cmd.languageCurrent': 'current language: {language}',
  'cmd.current': 'current',
  'theme.warm': 'Warm',
  'theme.light': 'Light',
  'theme.dark': 'Dark',
  'locale.nameEs': 'Spanish',
  'locale.nameEn': 'English',

  'cli.helpHint': 'Try “herlink --help” to see the usage.',
  'cli.noTty':
    'herlink: no interactive terminal — add --best (video, best quality) or --mp3 (audio only) to run without the interface.',
  'cli.downloaded': '✓ downloaded → {path}',
  'cli.defaultName': 'filenameTemplate\t(not set — the default name is used)',

  'args.themeNeedsValue': '--theme needs a value: auto, light or dark',
  'args.bestMp3Conflict': '--best and --mp3 are mutually exclusive',
  'args.flagNeedsValue': '“{flag}” needs a value',
  'args.cookiesFromBrowserNeedsValue': '“--cookies-from-browser” needs a value (e.g. chrome, firefox)',
  'args.filenameTemplateNeedsValue': '--filename-template needs a value',
  'args.argNeedsValue': '--arg needs a value',
  'args.templateNeedsName': '--template needs a name',
  'args.invalidUrl': '“{arg}” does not look like a valid url',
  'args.fileNoUrls': '“{file}” contains no valid urls',
  'args.configError': '{file}: "filenameTemplate" — {error}',
  'args.embedSubsNeedsSubs': '--embed-subs needs --subs: there are no subtitles to embed',
  'args.noTemplates': 'no templates in {file}',
  'args.scriptableNeedsUrl': '--best/--mp3 need a url or --file',
  'args.needsNumeric': '{flag} needs a numeric value',
  'args.needsNonNegativeInt': '{flag} needs a non-negative integer (got “{value}”)',
  'args.retrySleepNeedsValue': '--retry-sleep needs a value (e.g. 1 or fragment:exp=1:20)',
  'args.retrySleep': '--retry-sleep invalid value “{value}”',
  'args.themeUnknown': 'Unknown theme “{value}” — use auto, light or dark',
  'args.langUnknown': 'Unknown language “{value}” — use es or en',
  'args.archiveNeedsValue': '--download-archive needs a value',
  'args.unknownOption': 'Unknown option “{arg}”',
  'args.fileUnreadable': 'The file “{file}” does not exist or is not readable',
  'args.templateUnknown': 'unknown template “{name}”',
  'args.templateUnknownHint': ' — see the available ones with --list-templates',
  'args.templateAvailable': ' — available: {names}',
  'args.templateNone': ' — none in {file}',
  'args.fromFlag': 'the flag',
  'args.cookiesUnreadable': 'The cookies file “{file}” does not exist or is not readable',
  'args.breakOnExisting': '--break-on-existing requires --download-archive',

  'config.invalidJson': '{file} is not valid JSON ({error})',
  'config.notObject': '{file} must be an object, for example {"filenameTemplate": "%(title)s"}',
  'config.filenameTemplateType': '{file}: "filenameTemplate" must be a string',
  'config.cobaltType':
    '{file}: "cobalt" must be an object, for example {"instance": "https://api.cobalt.tools/", "token": "..."}',
  'config.cobaltInstanceType': '{file}: "cobalt.instance" must be a string',
  'config.cobaltTokenType': '{file}: "cobalt.token" must be a string',
  'config.languageType': '{file}: "language" must be "es" or "en"',
  'config.themeType': '{file}: "theme" must be "warm", "light" or "dark"',

  'args.templatesInvalidJson': '{file} is not valid JSON ({reason})',
  'extra.templatesNotObject': '{file} must be an object shaped like {"name": ["--flag", "value"]}',
  'extra.templateNotList': '{file}: template "{name}" must be a list of strings',
  'extra.argNeedsDash':
    '--arg needs a value starting with "-", not "{value}" (a bare token would become another url — if it is an option value, use --arg --that-option="{value}")',
  'extra.argBlocked': '--arg "{flag}" cannot be used: {reason}',
  'extra.templateUsesBlocked': 'template "{name}" uses "{flag}", which cannot be used: {reason}',
  'extra.block.output': 'herlink already sets the destination folder with -o',
  'extra.block.paths': 'herlink already sets the destination folder with -o; --paths would change it anyway',
  'extra.block.outputTemplate': 'herlink already sets the file name with -o; --output-template would write to the same destination',
  'extra.block.configLocation': 'it would point at another yt-dlp config, which can set any option',
  'extra.block.ignoreErrors': 'use --sponsorblock-remove to drop segments, not -i',
  'extra.block.breakErrors': 'it would break the error signal herlink uses to report failures',
  'extra.block.abortOnError': 'it would abort the whole playlist over one failed video',
  'extra.block.noAbortOnError': 'herlink already sets it for playlist downloads',
  'extra.block.playlistWindow': 'herlink manages the playlist entry window',
  'extra.block.print': 'herlink reads the filepath with its own --print after_move:filepath',
  'extra.block.progressTemplate': 'herlink parses its own progress template',
  'extra.block.noQuiet': 'herlink needs the human-readable output to detect merges and formats',
  'extra.block.downloader': 'herlink picks the downloader with --aria2c; passing it here would skip the progress notice',
  'extra.block.downloaderArgs': 'downloader args go with --aria2c; use --arg for plain flags',
  'sb.cat.sponsor': 'Sponsorship',
  'sb.cat.intro': 'Intro',
  'sb.cat.outro': 'Outro / credits',
  'sb.cat.selfpromo': 'Self-promotion',
  'sb.cat.preview': 'Preview / recap',
  'sb.cat.filler': 'Filler talk',
  'sb.cat.interaction': 'Interaction reminder',
  'sb.cat.music_offtopic': 'Non-music section',
  'sb.cat.hook': 'Hook / greeting',
  'sb.cat.poi_highlight': 'Highlight points',
  'sb.cat.chapter': 'Chapter',
  'sb.modeRejects': '--sponsorblock-remove does not accept "{name}" ({label}) — only {nonSkippable} can be removed, and those are not cuttable segments. Use --sponsorblock-mark to mark them instead.',
  'sb.and': 'and',
  'sb.verbRemove': 'cuts',
  'sb.verbMark': 'marks',
  'sb.needsCategory': '--sponsorblock-{mode} needs at least one category (or drop the flag)',
  'sb.unknownCategory': 'unknown SponsorBlock category: {unknown} — available: {permitted}',
  'sb.excludedAll': '--sponsorblock-{mode} ended up with no categories: "{input}" excluded everything',
  'ft.empty': '--filename-template cannot be empty — use something like "%(title)s [%(height)sp]"',
  'ft.slash': '--filename-template cannot contain "/" or "\\": it is the file name, not a path (the folder comes from -o)',
  'ft.dot': '--filename-template cannot be "." or start with ".."',
  'ft.drive': '--filename-template cannot start with a drive letter (C:, D:…) — it is a name, not a path',
  'ft.control': '--filename-template cannot contain control characters',
  'ft.long': '--filename-template is too long (200 characters maximum)',
  'ft.warnNoField': 'template "{template}" has no yt-dlp field (like %(title)s), so every download will end up with the same name',
  'ft.warnExt': 'the template already contains %(ext)s and herlink appends the extension — you will end up with two (file.mkv.mkv)',
  'ft.warnHeight': 'the template does not include %(height)s: downloading the same video at two resolutions makes yt-dlp see a name clash and skip the second',
  'ytdlp.firstRun': 'first run: downloading yt-dlp…',
  'ytdlp.downloadFailed': 'Could not download yt-dlp ({status}). Check your connection and try again.',
  'ytdlp.needsFfmpeg':
    'This video only exists in parts: the video and the audio are served separately, and joining them needs ffmpeg. Install it with: pkg install ffmpeg',
  'ytdlp.ffmpegMissing': 'Ffmpeg is not available — {feature} will be skipped',
  'ytdlp.sponsorblockAudioOnly': '{feature} only applies to YouTube videos — skipped for audio-only downloads',
  'ytdlp.mp3Subs': 'For MP3, subtitles are saved as a separate file, not embedded — an audio file has no subtitle track',
  'ytdlp.aria2cMissing': 'aria2c is not available — yt-dlp’s native downloader is used',
  'ytdlp.aria2cInstall': ' — install it with: apt install aria2 (or sudo dnf install aria2)',
  'ytdlp.cobaltFailed': 'Cobalt could not resolve the link: {reason}',
  'ytdlp.exitCode': 'The download failed (yt-dlp exit code {code}).',
  'ytdlp.configInvalid':
    'The download configuration is invalid (yt-dlp exit code 2). Check the download options.',
  'ytdlp.playlistCount': 'invalid playlist_count "{raw}" — using a single download (all)',
  'ytdlp.botCheck':
    'YouTube wants you signed in to confirm you are not a bot — try: --cookies-from-browser firefox' +
    '  ·  or export cookies.txt (the "Get cookies.txt LOCALLY" extension) and use --cookies cookies.txt' +
    '  ·  if it still fails: --arg --extractor-args=youtube:player_client=web_safari',
  'ytdlp.botCheckWithCookies':
    'YouTube wants you signed in to confirm you are not a bot, and cookies were already passed —' +
    ' try another browser (--cookies-from-browser firefox) or export a fresh cookies.txt' +
    '  ·  if it still fails: --arg --extractor-args=youtube:player_client=web_safari',
  'ytdlp.currentChoice': 'Current · MAX (1)',
  'ytdlp.audioOnly': 'audio only',
  'ytdlp.sponsorblockFeature': 'SponsorBlock',
  'ytdlp.sponsorblockMarkFeature': 'SponsorBlock marking',

  'termux.ytdlpMissing': 'yt-dlp is not installed. Install it with: pkg install python-yt-dlp',
  'termux.ffmpegHint': 'ffmpeg not found. Install it with: pkg install ffmpeg',
  'termux.apiHint': 'The clipboard needs the Termux:API app. Install it with: pkg install termux-api',
  'termux.storageHint':
    'Run termux-setup-storage to enable shared storage (~/storage/shared/Download/Downlink)',

  'queue.pickUnavailable': '“{url}”: the interactive picker is not available in this mode',
  'queue.playlistMissing': '“{url}”: no playlist could be detected',
  'queue.playlistEmpty': '“{url}”: the playlist has no videos',
  'queue.maxPerEntry': 'max per entry',
}

export const MESSAGES: Record<Locale, Record<MessageKey, string>> = {es, en}

let activeLocale: Locale = DEFAULT_LOCALE

export function isLocale(value: unknown): value is Locale {
  return value === 'es' || value === 'en'
}

/** Locale used by `t()` — set once at startup and on every palette toggle. */
export function setActiveLocale(locale: Locale): void {
  activeLocale = locale
}

export function getActiveLocale(): Locale {
  return activeLocale
}

/**
 * Precedence: an explicit CLI `--lang` wins over the saved config, which wins
 * over the default. Absent/invalid values never throw — a broken config must
 * not keep the app from opening.
 */
export function resolveLocale(explicit?: string, saved?: string): Locale {
  if (isLocale(explicit)) return explicit
  if (isLocale(saved)) return saved
  return DEFAULT_LOCALE
}

/** Look up `key` in `locale`, replacing `{name}` placeholders from `vars`. */
export function t(key: MessageKey, vars?: Record<string, unknown>, locale: Locale = activeLocale): string {
  const template = MESSAGES[locale][key]
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  )
}

/** Human-readable name of a locale, for the palette's status line. */
export function localeName(locale: Locale): string {
  return t(locale === 'es' ? 'locale.nameEs' : 'locale.nameEn')
}

export type HintScreen = 'input' | 'picker' | 'downloads' | 'done' | 'history' | 'files' | 'background' | 'about'

/** Footer shortcut rows, translated. Keys (↵, esc, …) never change. */
export function hints(locale: Locale = activeLocale): Record<HintScreen, Array<[string, string]>> {
  return {
    input: [
      ['↵', t('hint.download', undefined, locale)],
      ['^c', t('hint.exit', undefined, locale)],
    ],
    picker: [
      ['↑↓', t('hint.choose', undefined, locale)],
      ['↵', t('hint.download', undefined, locale)],
      ['esc', t('hint.cancel', undefined, locale)],
      ['^c', t('hint.exit', undefined, locale)],
    ],
    downloads: [
      ['↵', t('hint.background', undefined, locale)],
      ['esc', t('hint.cancel', undefined, locale)],
      ['^c', t('hint.exit', undefined, locale)],
    ],
    done: [
      ['↵', t('hint.back', undefined, locale)],
      ['^c', t('hint.exit', undefined, locale)],
    ],
    history: [
      ['↵', t('hint.use', undefined, locale)],
      ['esc', t('hint.back', undefined, locale)],
      ['^c', t('hint.exit', undefined, locale)],
    ],
    files: [
      ['esc', t('hint.back', undefined, locale)],
      ['^c', t('hint.exit', undefined, locale)],
    ],
    background: [
      ['esc', t('hint.back', undefined, locale)],
      ['^c', t('hint.exit', undefined, locale)],
    ],
    about: [
      ['esc', t('hint.back', undefined, locale)],
      ['^c', t('hint.exit', undefined, locale)],
    ],
  }
}
