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
  'ui.narrowTitle': '⚠ la terminal quedó angosta ({columns} columnas)',
  'ui.narrowBody': 'herlink necesita al menos 40 columnas — ampliá la ventana',
  'ui.clipboardOffered': 'Hay un enlace en tu portapapeles — ⇥ para pegarlo',
  'ui.clipboardAccepted': 'desde tu portapapeles — ↵ para descargarlo',
  'ui.invalidLinks': 'Se ignoraron {count} enlaces inválidos: {list}',
  'ui.notALink': 'Eso no parece un enlace — pegá una dirección completa',
  'ui.queued': '{count} en cola',
  'ui.of': 'de',
  'ui.moreFiles': '+{count} más — revisá la carpeta de descargas',
  'ui.exitBusy': '{count} en curso — ^c otra vez para salir',
  'ui.queueSaveFailed': 'No se pudo guardar la cola; la descarga continúa.',
  'ui.failedSaveFailed': 'No se pudo guardar el historial de fallos.',
  'ui.networkOffline': 'Sin internet — la cola espera; reanudala cuando vuelva la conexión',
  'ui.networkWifiOnly': 'Solo Wi-Fi activo — conectate a Wi-Fi y reanudá la cola',
  'ui.networkDropped': 'Se cortó la conexión — la cola espera; reanudala cuando vuelva',
  'ui.link': 'enlace',

  // ── panels and list screens ───────────────────────────────────────────────
  'picker.ffmpegBroken':
    'Aviso: ffmpeg no está funcionando en este Termux; unir audio y video va a fallar. Podés repararlo con: pkg install --reinstall ffmpeg',
  'ui.format': 'Formato',
  'ui.noMatches': 'sin coincidencias',
  'ui.historyTitle': 'Historial',
  'ui.historySubtitle': 'Direcciones usadas recientemente',
  'ui.historyEmpty': 'El historial está vacío.',
  'ui.filesTitle': 'Descargas',
  'ui.filesEmpty': 'En esta carpeta no hay videos ni audios.',
  'ui.backgroundTitle': 'En curso',
  'ui.backgroundSubtitle': 'lo que sigue descargándose mientras usás la terminal',
  'ui.backgroundEmpty': 'No hay descargas en curso.',

  // ── about screen ──────────────────────────────────────────────────────────
  'about.ideaTitle': 'LA IDEA',
  'about.ideaBody1':
    'herlink hace una sola cosa: toma una dirección, descarga lo que hay detrás y lo deja en una carpeta. Sin biblioteca que ordenar, sin cuenta que crear, sin catálogo que recorrer: el archivo llega y la terminal queda como estaba.',
  'about.howTitle': 'CÓMO TRABAJA',
  'about.howBody1':
    'Una dirección entra, yt-dlp la sondea y la descarga se suma a la cola: unas pocas a la vez, con reintentos que esperan cada vez más, y un estado por archivo que dice la verdad. Si el video viene en partes, ffmpeg une el audio y la imagen al final.',
  'about.howBody2':
    'Cuando algo falla, el error se traduce a una línea que explica qué pasó —el enlace que no existe, el formato que falta, el disco lleno— en vez de volcar el registro entero.',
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
  'about.valueRuntime': 'Termux · Node 22 o posterior',
  'about.sitesTitle': 'LO QUE DESCARGA',
  'about.sitesNote':
    'Arriba están los sitios con nombre propio; el resto queda en manos de yt-dlp. La lista dice qué se muestra, no qué es posible.',
  'about.whereTitle': 'DÓNDE VIVE',
  'about.factRepo': 'repositorio',
  'about.factLicense': 'licencia',
  'about.valueLicense': 'MIT',
  'about.factState': 'estado',
  'about.valueState': 'beta — el núcleo está firme; lo nuevo sigue en prueba',
  'about.signatureTitle': 'LA FIRMA',
  'about.signatureBody':
    'Mi firma está escrita en braille: la H de Hernán y la A de Anacona. herlink lo hice yo, Wilber Hernán Anacona, y el repositorio es abierto: el código, las decisiones y también los errores quedan a la vista.',


  // ── first run / what's new ────────────────────────────────────────────────
  'welcome.title': 'Bienvenido a herlink',
  'welcome.titleUpgrade': 'Novedades en herlink',
  'welcome.body1': 'Pegá un enlace, elegí el formato y listo. El archivo queda en tu carpeta de descargas.',
  'welcome.body2': 'Podés probar con un video de ejemplo o empezar con tu propio enlace.',
  'welcome.demo': 'ver demo',
  'welcome.dismiss': 'empezar',
  'welcome.version': 'versión {version}',
  // ── download row statuses ─────────────────────────────────────────────────
  'status.queued': 'en cola',
  'status.probing': 'cargando…',
  'status.picking': 'eligiendo formato…',
  'status.downloading': 'descargando…',
  'status.processing': 'convirtiendo…',
  'status.stage.merge': 'unificando audio y video…',
  'status.stage.audio': 'extrayendo audio…',
  'status.stage.metadata': 'incrustando metadatos…',
  'status.stage.thumbnail': 'incrustando portada…',
  'status.stage.subtitles': 'incrustando subtítulos…',
  'status.stage.fixup': 'corrigiendo el contenedor…',
  'status.stage.move': 'moviendo el archivo…',
  'status.stage.other': 'procesando…',
  'status.stage.finalizing': 'cerrando…',
  'status.refreshing': 'reintentando…',
  'status.audioFallback': 'descargando solo audio…',
  'status.cancelled': '✗ Cancelado',
  'queue.corruptNotice': 'La cola estaba dañada; se movió a {path}',
  'queue.unreadableNotice': 'No se pudo leer la cola; quedó intacta en {path}',
  'failed.corruptNotice': 'El historial de fallos estaba dañado; se movió a {path}',
  'failed.unreadableNotice': 'No se pudo leer el historial de fallos; quedó intacto en {path}',
  'failed.none': 'No hay descargas fallidas para reintentar',
  'failed.retryNeedsTty': '«retry» necesita una terminal interactiva',
  'failed.retryNoUrls': '«retry» no acepta enlaces; reintenta el historial de fallos',
  'failed.loadFailed': 'No se pudo leer el historial de fallos.',
  'failed.unknownReason': 'error sin detalle',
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
  'hint.search': 'buscar',
  'hint.exit': 'salir',
  'hint.choose': 'elegir',
  'hint.select': 'elegir',
  'hint.cancel': 'cancelar',
  'hint.pause': 'pausar',
  'hint.resume': 'reanudar',
  'hint.background': 'continuar',
  // the key opens the module, not a hidden run: the label names the place
  'hint.viewQueue': 'en curso',
  'hint.cancelAll': 'cancelar todo',
  'hint.back': 'volver',
  'hint.use': 'usar',
  'hint.move': 'mover',
  'hint.delete': 'borrar',
  'hint.open': 'abrir',
  'hint.close': 'cerrar',
  'hint.history': 'historial',
  'hint.repo': 'repositorio',
  'hint.retry': 'reintentar',

  // ── slash palette ─────────────────────────────────────────────────────────
  'cmd.history': 'historial',
  'cmd.historyDescription': 'Direcciones descargadas anteriormente',
  'cmd.files': 'descargas',
  'cmd.filesDescription': 'archivos guardados en disco',
  'cmd.background': 'en curso',
  'cmd.backgroundDescription': 'lo que sigue descargándose mientras usás la terminal',
  'cmd.about': 'acerca de',
  'cmd.aboutDescription': 'por qué existe, con qué está hecho, qué descarga',
  'cmd.theme': 'tema',
  'cmd.themeDescription': 'elegí el tema de la interfaz',
  'cmd.language': 'idioma',
  'cmd.languageDescription': 'elegí el idioma de la interfaz',
  'cmd.themeCurrent': 'tema actual: {mode}',
  'cmd.languageCurrent': 'idioma actual: {language}',
  'cmd.current': 'actual',
  'cmd.update': 'actualizar',
  'cmd.updateDescription': 'buscar una versión nueva de herlink',

  // ── app updates (5.5) ────────────────────────────────────────────────────
  'update.notice': 'Herlink {version} disponible — /update para ver el comando',
  'update.command': 'Actualizá con: {command}',
  'update.commandUnknown': 'Instalación no reconocida — revisá el comando: {command}',
  'update.checkHint': 'Verificá con: herlink update',
  'update.available': 'Herlink {version} está disponible.',
  'update.current': 'Herlink ya está en la última versión ({version}).',
  'update.method': 'Método de instalación: {method}',
  'update.method.git': 'checkout de git',
  'update.method.npmGlobal': 'npm global',
  'update.method.unknown': 'no reconocido',
  'update.methodUnknown': 'No se reconoció el método de instalación; verificá el comando antes de ejecutarlo.',
  'update.applyHint': 'Para aplicarlo, ejecutá: herlink update --apply',
  'update.applyDone': 'Actualización aplicada. Reiniciá herlink para usar la nueva versión.',
  'update.applyFailed': 'No se pudo completar la actualización: {reason}',
  'update.skipped.no-update': 'La verificación de actualizaciones está desactivada (--no-update).',
  'update.skipped.offline': 'Sin conexión: no se pudo verificar si hay una versión nueva.',
  'update.skipped.wifi-only': 'Solo Wi-Fi activo: no se pudo verificar si hay una versión nueva.',
  'update.skipped.failed': 'No se pudo verificar si hay una versión nueva.',
  'update.usage': 'herlink update [--apply] [--lang <es|en>]',
  'theme.warm': 'Cálido',
  'theme.light': 'Claro',
  'theme.dark': 'Oscuro',
  'locale.nameEs': 'español',
  'locale.nameEn': 'inglés',

  // ── CLI ───────────────────────────────────────────────────────────────────
  'cli.helpHint': 'Probá con “herlink --help” para ver el uso.',
  'cli.noTty':
    'herlink: no hay terminal interactiva — agregá --best (video, mejor calidad) o --mp3 (solo audio) para ejecutar sin interfaz.',
  'cli.downloaded': '✓ descargado → {path}',
  'cli.networkHold': 'Sin conexión — la descarga quedó en espera; reintentá cuando vuelva',
  'cli.defaultName': 'filenameTemplate\t(sin definir — se usa el nombre predeterminado)',

  // ── argument errors ───────────────────────────────────────────────────────
  'args.themeNeedsValue': '--theme necesita un valor: auto, light o dark',
  'args.bestMp3Conflict': '--best y --mp3 son mutuamente excluyentes',
  'args.flagNeedsValue': '“{flag}” necesita un valor',
  'args.cookiesFromBrowserNeedsValue': '“--cookies-from-browser” necesita un valor (ej. chrome, firefox)',
  'args.userAgentNeedsValue': '“--user-agent” necesita un valor',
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
  'args.searchLimitRange': '--limit debe estar entre 1 y 50',
  'args.needsNonNegativeInt': '{flag} necesita un entero no negativo (se recibió “{value}”)',
  'args.retrySleepNeedsValue': '--retry-sleep necesita un valor (ej. 1 o fragment:exp=1:20)',
  'args.retrySleep': '--retry-sleep: valor inválido “{value}”',
  'args.themeUnknown': 'Tema desconocido “{value}” — usá auto, light o dark',
  'args.langUnknown': 'Idioma desconocido “{value}” — usá es o en',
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
  'args.sectionsNeedsValue': '--download-sections necesita un valor (ej. "*1:10-2:20" o "intro")',
  'args.sectionEmpty': '--download-sections no puede estar vacío',
  'args.sectionMalformed': 'sección inválida "{value}" — usá "*inicio-fin" (ej. "*1:10-2:20") o un nombre de capítulo',
  'args.sectionBadTimestamp': 'sección inválida "{value}" — los tiempos deben ser como 90, 1:30 o 1h30m',
  'args.sectionNegativeInfiniteEnd': 'sección inválida "{value}" — "-inf" no es un final válido',
  'args.preciseCutNeedsSections': '--precise-cut necesita al menos un --download-sections',

  // ── config.json errors ────────────────────────────────────────────────────
  'config.invalidJson': '{file} no es JSON válido ({error})',
  'config.notObject': '{file} debe ser un objeto, por ejemplo {"filenameTemplate": "%(title)s"}',
  'config.filenameTemplateType': '{file}: "filenameTemplate" debe ser un texto',
  'config.userAgentType': '{file}: "userAgent" debe ser un texto',
  'config.seenVersionType': '{file}: "seenVersion" debe ser un texto',
  'config.cobaltType':
    '{file}: "cobalt" debe ser un objeto, por ejemplo {"instance": "https://api.cobalt.tools/", "token": "..."}',
  'config.cobaltInstanceType': '{file}: "cobalt.instance" debe ser un texto',
  'config.cobaltTokenType': '{file}: "cobalt.token" debe ser un texto',
  'config.languageType': '{file}: "language" debe ser "es" o "en"',
  'config.themeType': '{file}: "theme" debe ser "warm", "light" o "dark"',
  'config.wifiOnlyType': '{file}: "wifiOnly" debe ser true o false',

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
  'extra.block.configLocation': 'apuntaría a otra configuración de yt-dlp, que puede definir cualquier opción',
  'extra.block.ignoreErrors': 'usá --sponsorblock-remove para quitar tramos, no -i',
  'extra.block.breakErrors': 'rompería la señal de error con la que herlink informa las fallas',
  'extra.block.abortOnError': 'haría abortar toda la playlist por un video caído',
  'extra.block.noAbortOnError': 'herlink ya lo define en las descargas de playlist',
  'extra.block.playlistWindow': 'herlink maneja la ventana de entradas de playlist',
  'extra.block.print': 'herlink lee la ruta del archivo con su propio --print after_move:filepath',
  'extra.block.progressTemplate': 'herlink interpreta su propio template de progreso',
  'extra.block.noQuiet': 'herlink necesita la salida legible para detectar merges y formatos',
  'extra.block.downloader': 'herlink elige el descargador con --aria2c; pasarlo por acá saltaría el aviso de progreso',
  'extra.block.downloaderArgs': 'los argumentos del descargador van con --aria2c; usá --arg para las opciones simples',
  'extra.block.sections': 'herlink valida y aplica los cortes; usá --download-sections y --precise-cut',
  'extra.block.exec': 'ejecutaría comandos externos; herlink no permite hooks de ejecución por --arg ni templates',
  'extra.block.batchFile': 'leer archivos de lotes externos cambiaría qué se descarga; usá --file de herlink',
  'extra.block.loadInfoJson': 'cargar JSON externo saltea la resolución normal y puede leer archivos locales',
  'extra.block.printToFile': 'escribir salida arbitraria a archivos no está permitido en argumentos extra',
  'extra.block.netrc': 'las credenciales van por los flags dedicados de herlink, no por netrc en args extra',
  'extra.block.pluginDirs': 'cargar plugins externos puede ejecutar código; herlink no permite --plugin-dirs en args extra',
  'extra.block.ffmpegLocation': 'cambiar la ruta de ffmpeg puede ejecutar binarios arbitrarios; herlink lo resuelve por su cuenta',
  'sb.cat.sponsor': 'Patrocinio',
  'sb.cat.intro': 'Intro',
  'sb.cat.outro': 'Cierre / créditos',
  'sb.cat.selfpromo': 'Autopromoción',
  'sb.cat.preview': 'Avance / resumen',
  'sb.cat.filler': 'Charla de relleno',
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
  'sb.excludedAll': '--sponsorblock-{mode} quedó sin categorías: "{input}" las excluía todas',
  'ft.empty': '--filename-template no puede estar vacío — usá algo como "%(title)s [%(height)sp]"',
  'ft.slash': '--filename-template no puede contener "/" ni "\\": es el nombre del archivo, no una ruta (la carpeta es la de -o)',
  'ft.dot': '--filename-template no puede ser "." ni empezar con ".."',
  'ft.drive': '--filename-template no puede empezar con una letra de unidad (C:, D:…) — es un nombre, no una ruta',
  'ft.control': '--filename-template no puede contener caracteres de control',
  'ft.long': '--filename-template es demasiado largo (máximo 200 caracteres)',
  'ft.warnNoField': 'el template "{template}" no tiene ningún campo de yt-dlp (como %(title)s), así que todas las descargas van a terminar con el mismo nombre',
  'ft.warnExt': 'el template ya trae %(ext)s y herlink agrega la extensión — vas a terminar con dos (archivo.mkv.mkv)',
  'ft.warnHeight': 'el template no incluye %(height)s: si descargás el mismo video en dos resoluciones, yt-dlp verá un choque de nombres y no descargará la segunda',
  'ft.fatChar': '--filename-template no puede contener < > : " | ? *: son inválidos en tarjetas FAT/exFAT',
  'ft.fatDevice': '--filename-template no puede empezar con un nombre reservado de dispositivo (CON, PRN, AUX, NUL, COM1-9, LPT1-9)',
  'ft.fatTrailing': '--filename-template no puede terminar con un punto: FAT/exFAT recorta los puntos finales',
  'storage.lowSpace': 'Quedan {size} MB libres en {dir}: una descarga podría cortarse a mitad de camino.',
  'storage.notWritable': 'No se puede escribir en {dir}.',
  'storage.fallback': 'No se pudo usar {preferred}; se descargará en {dir}.',
  'ytdlp.firstRun': 'primera ejecución: descargando yt-dlp…',
  'ytdlp.engineFailed': 'No se pudo preparar yt-dlp: {reason}',
  'ytdlp.needsFfmpeg':
    'Este video solo existe en partes: el video y el audio van por separado, y unirlos necesita ffmpeg. Instalalo con: pkg install ffmpeg',
  'ytdlp.ffmpegMissing': 'ffmpeg no está disponible — se omite {feature}',
  'ytdlp.ffmpegMergeFeature': 'unir audio y video o convertir a MP3',
  'ytdlp.ffmpegMergeMayFail': 'ffmpeg no está disponible — {feature} puede fallar',
  'ytdlp.sponsorblockAudioOnly': '{feature} solo aplica a videos de YouTube — se omite en descargas de solo audio',
  'ytdlp.mp3Subs': 'En MP3 los subtítulos van como archivo aparte, no incrustados — un audio no tiene pista de subtítulos',
  'ytdlp.aria2cMissing': 'aria2c no está disponible — se usa el descargador nativo de yt-dlp',
  'ytdlp.aria2cInstall': ' — instalalo con: apt install aria2 (o sudo pacman -S aria2 / sudo dnf install aria2)',
  'ytdlp.cobaltFailed': 'Cobalt no pudo resolver el enlace: {reason}',
  'ytdlp.exitCode': 'Falló la descarga (código de salida de yt-dlp {code}).',
  'ytdlp.configInvalid':
    'La configuración de la descarga no es válida (código de salida 2 de yt-dlp). Revisá las opciones de la descarga.',
  'ytdlp.playlistCount': 'playlist_count inválido "{raw}" — se hará una sola descarga (todas)',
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
  'ytdlp.audioMp3': 'Audio · mp3',
  'ytdlp.playlistMax': 'Lista · MAX {count}',
  'ytdlp.playlistSd': 'Lista · 360p {count}',
  'ytdlp.playlistAudio': 'Lista · AUDIO {count}',
  'ytdlp.countAll': '(todos)',
  'ytdlp.sponsorblockFeature': 'SponsorBlock',
  'ytdlp.sponsorblockMarkFeature': 'el marcado de SponsorBlock',
  'ytdlp.infoUnreadable': 'No se pudo leer la información que yt-dlp devolvió para este video.',
  'ytdlp.aria2cMissingTermux': 'aria2 no encontrado. Instalalo con: pkg install aria2',
  'ytdlp.aria2cNoProgress':
    'Con aria2c no hay barra de progreso en vivo: va más rápido, pero el avance aparece al final.',
  'ytdlp.sectionsNeedFfmpeg': 'Cortar secciones necesita ffmpeg — instalalo antes de iniciar la descarga',
  'ytdlp.sectionsAria2cOff':
    'Las secciones usan el descargador de ffmpeg: aria2c queda desactivado en esta descarga',
  'ytdlp.preciseCutReencode': 'El corte preciso vuelve a codificar el video y puede tardar bastante',
  'ytdlp.cancelled': 'Descarga cancelada.',
  'ytdlp.noSpace': 'No hay espacio en el disco. Liberá espacio e intentá de nuevo.',

  // ── Search (3.1) ──────────────────────────────────────────────────────────
  'search.emptyQuery': 'La búsqueda necesita un texto. Ejemplo: herlink search "gatos en piano"',
  'search.failed': 'No se pudo buscar «{query}».',
  'search.unreadable': 'No se pudo leer la información que yt-dlp devolvió para la búsqueda.',
  'search.loading': 'Buscando «{query}»…',
  'search.noResults': 'Sin resultados para «{query}».',
  'input.placeholder': 'https://youtube.com/watch?v=…',
  'search.placeholder': 'Buscá un video…',
  'search.typeMore': 'Escribí al menos 2 letras…',
  'search.hint': '↵ elige · ↑↓ navega · esc volver',

  // ── Termux ────────────────────────────────────────────────────────────────
  'termux.ytdlpMissing': 'yt-dlp no está instalado. Instálalo con: pkg install python-yt-dlp',
  'termux.ffmpegHint': 'ffmpeg no encontrado. Instálalo con: pkg install ffmpeg',
  'termux.apiHint': 'El portapapeles necesita la app Termux:API. Instálala con: pkg install termux-api',
  'termux.storageHint':
    'Ejecutá termux-setup-storage para habilitar el almacenamiento compartido (~/storage/shared/Download/Downlink)',

  // ── Facebook, site names, startup ─────────────────────────────────────────
  'facebook.loginRequired':
    'Facebook redirigió al login — esta historia requiere sesión y herlink no puede autenticarse.',
  'facebook.noCode': 'sin código',
  'sites.unknown': 'Sitio desconocido',


  // ── engine ───────────────────────────────────────────────────────────────
  'engine.status': 'Motor yt-dlp',
  'engine.active': 'En uso',
  'engine.bundled': 'Copia propia',
  'engine.none': 'no encontrado',
  'engine.version': 'versión {version}',
  'engine.sourcePath': 'PATH',
  'engine.sourceBundled': 'propia',
  'engine.channel': 'Canal',
  'engine.updatedAt': 'actualizado {at}',
  'engine.rejectedHeader': 'Versiones rechazadas:',
  'engine.rejectedEntry': '  {tag}: {reason}',
  'engine.updateHint': 'Actualizá con: herlink engine update',
  'engine.downloading': 'Descargando yt-dlp {tag}…',
  'engine.updated': 'yt-dlp actualizado a {version}.',
  'engine.upToDate': 'yt-dlp ya está en {version}.',
  'engine.rejected': 'La versión {tag} no pasó la verificación: {reason}',
  'engine.failed': 'No se pudo actualizar yt-dlp: {reason}',
  'engine.reason.network': 'falló la descarga (red)',
  'engine.reason.checksum': 'la verificación no coincide',
  'engine.reason.health': 'el binario no responde',
  'engine.reason.io': 'no se pudo escribir el archivo',
  'engine.reason.asset': 'la versión no trae el binario',
  'engine.reason.aborted': 'cancelado',
  'engine.skippedTermux': 'En Termux el motor lo maneja pkg; no hay copia propia.',
  'engine.skippedUnsupported': 'No hay binario de yt-dlp para esta plataforma.',
  'engine.skippedLocked': 'Otra actualización está en curso.',
  'engine.unknownChannel': 'Canal inválido: {channel}. Usá stable, nightly o master.',
  'engine.usage': 'herlink engine status | update [--channel stable|nightly|master]',

  // ── doctor / diagnostics ─────────────────────────────────────────────────
  'doctor.title': 'Diagnóstico de herlink',
  'doctor.herlink': 'Herlink',
  'doctor.node': 'Node',
  'doctor.platform': 'Plataforma',
  'doctor.home': 'HOME',
  'doctor.ytdlp': 'yt-dlp',
  'doctor.ytdlpBundled': 'yt-dlp (gestionado)',
  'doctor.ffmpeg': 'ffmpeg',
  'doctor.config': 'Config',
  'doctor.queue': 'Cola',
  'doctor.failed': 'Fallos',
  'doctor.log': 'Log',
  'doctor.configWritable': 'Config escribible',
  'doctor.stateWritable': 'Estado escribible',
  'doctor.recentErrors': 'Errores recientes',
  'doctor.missing': 'no encontrado',
  'doctor.yes': 'sí',
  'doctor.no': 'no',

  // ── parallel queue ────────────────────────────────────────────────────────
  'queue.initCancelled': 'Inicialización cancelada.',
  'queue.pickUnavailable': '“{url}”: el selector interactivo no está disponible en este modo',
  'queue.playlistMissing': '“{url}”: no se pudo detectar una playlist',
  'queue.playlistEmpty': '“{url}”: la playlist no tiene videos',
  'queue.maxPerEntry': 'máxima por entrada',

  // ── backup ────────────────────────────────────────────────────────────────
  'backup.usage': 'herlink backup export <archivo> | restore <archivo> [--apply]',
  'backup.noCommand': 'indicá export o restore',
  'backup.unknownCommand': 'comando desconocido: usá export o restore',
  'backup.missingFile': 'indicá el archivo del backup',
  'backup.extraArgs': 'va un solo archivo: sobra un argumento',
  'backup.unknownOption': 'opción desconocida',
  'backup.applyOnlyRestore': '--apply solo se usa con restore',
  'backup.invalidLang': 'idioma desconocido: usá es o en',
  'backup.exported': '✓ backup escrito en {file}',
  'backup.preview': 'Backup versión {version}, creado el {createdAt}',
  'backup.counts':
    'config: {config} campos · historial: {history} enlaces · fallos: {failed} · cola: {queue}',
  'backup.targets': 'Archivos que se escribirían: {files}',
  'backup.restoreHint': 'No se escribió nada. Repetí con --apply para restaurar.',
  'backup.restored': '✓ restaurado. Reiniciá herlink para ver el idioma restaurado.',
  'backup.readFailed': 'No se pudo leer el backup: {error}',
  'backup.writeFailed': 'No se pudo escribir el backup: {error}',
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
  'ui.exitBusy': '{count} running — ^c again to quit',
  'ui.queueSaveFailed': 'Could not save the queue; the download continues.',
  'ui.failedSaveFailed': 'Could not save the failed history.',
  'ui.networkOffline': 'No internet — the queue waits; resume it when the connection is back',
  'ui.networkWifiOnly': 'Wi-Fi only is on — join a Wi-Fi network and resume the queue',
  'ui.networkDropped': 'The connection dropped — the queue waits; resume it when it is back',
  'ui.link': 'link',

  'picker.ffmpegBroken':
    'Heads up: ffmpeg is not working on this Termux, so merging audio and video will fail. You can repair it with: pkg install --reinstall ffmpeg',
  'ui.format': 'Format',
  'ui.noMatches': 'no matches',
  'ui.historyTitle': 'History',
  'ui.historySubtitle': 'Recently used URLs',
  'ui.historyEmpty': 'History is empty.',
  'ui.filesTitle': 'Downloads',
  'ui.filesEmpty': 'This folder has no videos or audio.',
  'ui.backgroundTitle': 'In progress',
  'ui.backgroundSubtitle': 'what keeps downloading while you use the terminal',
  'ui.backgroundEmpty': 'Nothing is downloading right now.',

  // ── about screen ──────────────────────────────────────────────────────────
  'about.ideaTitle': 'THE IDEA',
  'about.ideaBody1':
    'herlink does one thing: it takes an address, downloads what is on the other side, and leaves it in a folder. No library to sort, no account to create, no catalog to browse: the file arrives and the terminal is as it was.',
  'about.howTitle': 'HOW IT WORKS',
  'about.howBody1':
    'An address comes in, yt-dlp probes it, and the download joins the queue: a few at a time, with retries that wait longer each time, and a per-file state that tells the truth. If the video arrives in parts, ffmpeg joins the audio and the picture at the end.',
  'about.howBody2':
    'When something fails, the error becomes one line that explains what happened — the link that does not exist, the format that is missing, the disk that is full — instead of dumping the whole log.',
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
  'about.valueRuntime': 'Termux · Node 22 or newer',
  'about.sitesTitle': 'WHAT COMES DOWN',
  'about.sitesNote':
    'Above are the sites with names of their own; the rest is left to yt-dlp. The list says what is shown, not what is possible.',
  'about.whereTitle': 'WHERE IT LIVES',
  'about.factRepo': 'repository',
  'about.factLicense': 'license',
  'about.valueLicense': 'MIT',
  'about.factState': 'state',
  'about.valueState': 'beta — the core is firm; the new parts are still being tested',
  'about.signatureTitle': 'THE SIGNATURE',
  'about.signatureBody':
    'My signature is written in braille: the H of Hernán and the A of Anacona. I made herlink — Wilber Hernán Anacona — and the repository is open: the code, the decisions and the mistakes are there to read.',

  'status.queued': 'queued',
  'status.probing': 'loading…',
  'status.picking': 'choosing format…',
  'status.downloading': 'downloading…',
  'status.processing': 'converting…',
  'status.stage.merge': 'merging audio and video…',
  'status.stage.audio': 'extracting audio…',
  'status.stage.metadata': 'embedding metadata…',
  'status.stage.thumbnail': 'embedding cover art…',
  'status.stage.subtitles': 'embedding subtitles…',
  'status.stage.fixup': 'fixing the container…',
  'status.stage.move': 'moving the file…',
  'status.stage.other': 'processing…',
  'status.stage.finalizing': 'finishing…',
  'status.refreshing': 'retrying…',
  'status.audioFallback': 'downloading audio only…',
  'status.cancelled': '✗ Canceled',
  'queue.corruptNotice': 'The queue was damaged; it was moved to {path}',
  'queue.unreadableNotice': 'Could not read the queue; it was left untouched at {path}',
  'failed.corruptNotice': 'The failed history was damaged; it was moved to {path}',
  'failed.unreadableNotice': 'Could not read the failed history; it was left untouched at {path}',
  'failed.none': 'No failed downloads to retry',
  'failed.retryNeedsTty': 'retry needs an interactive terminal',
  'failed.retryNoUrls': 'retry takes no links; it retries the failed history',
  'failed.loadFailed': 'Could not read the failed history.',
  'failed.unknownReason': 'error with no detail',
  'tray.more': '+{count} more',

  'done.cancelledHeading': '✗ Canceled',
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
  'hint.search': 'search',
  'hint.exit': 'quit',
  'hint.choose': 'choose',
  'hint.select': 'select',
  'hint.cancel': 'cancel',
  'hint.pause': 'pause',
  'hint.resume': 'resume',
  'hint.background': 'continue',
  'hint.viewQueue': 'in progress',
  'hint.cancelAll': 'cancel all',
  'hint.back': 'back',
  'hint.use': 'use',
  'hint.move': 'move',
  'hint.delete': 'delete',
  'hint.open': 'open',
  'hint.close': 'close',
  'hint.history': 'history',
  'hint.repo': 'repository',
  'hint.retry': 'retry',

  'cmd.history': 'history',
  'cmd.historyDescription': 'Previously downloaded URLs',
  'cmd.files': 'downloads',
  'cmd.filesDescription': 'files saved on disk',
  'cmd.background': 'in progress',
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
  'cmd.update': 'update',
  'cmd.updateDescription': 'look for a newer herlink version',

  'update.notice': 'Herlink {version} available — /update shows the command',
  'update.command': 'Update with: {command}',
  'update.commandUnknown': 'Install method unknown — check the command first: {command}',
  'update.checkHint': 'Check with: herlink update',
  'update.available': 'Herlink {version} is available.',
  'update.current': 'Herlink is already at the latest version ({version}).',
  'update.method': 'Install method: {method}',
  'update.method.git': 'git checkout',
  'update.method.npmGlobal': 'global npm',
  'update.method.unknown': 'unknown',
  'update.methodUnknown': 'Install method not recognized; check the command before running it.',
  'update.applyHint': 'To apply it, run: herlink update --apply',
  'update.applyDone': 'Update applied. Restart herlink to use the new version.',
  'update.applyFailed': 'Could not complete the update: {reason}',
  'update.skipped.no-update': 'Update checks are off (--no-update).',
  'update.skipped.offline': 'Offline — could not check for a newer version.',
  'update.skipped.wifi-only': 'Wi-Fi only — could not check for a newer version.',
  'update.skipped.failed': 'Could not check for a newer version.',
  'update.usage': 'herlink update [--apply] [--lang <es|en>]',

  'theme.warm': 'Warm',
  'theme.light': 'Light',
  'theme.dark': 'Dark',
  'locale.nameEs': 'Spanish',
  'locale.nameEn': 'English',

  'cli.helpHint': 'Try “herlink --help” to see the usage.',
  'cli.noTty':
    'herlink: no interactive terminal — add --best (video, best quality) or --mp3 (audio only) to run without the interface.',
  'cli.downloaded': '✓ downloaded → {path}',
  'cli.networkHold': 'Connection lost — the download was left waiting; retry when it is back',
  'cli.defaultName': 'filenameTemplate\t(not set — the default name is used)',

  'args.themeNeedsValue': '--theme needs a value: auto, light or dark',
  'args.bestMp3Conflict': '--best and --mp3 are mutually exclusive',
  'args.flagNeedsValue': '“{flag}” needs a value',
  'args.cookiesFromBrowserNeedsValue': '“--cookies-from-browser” needs a value (e.g. chrome, firefox)',
  'args.userAgentNeedsValue': '“--user-agent” needs a value',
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
  'args.searchLimitRange': '--limit must be between 1 and 50',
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
  'args.sectionsNeedsValue': '--download-sections needs a value (e.g. "*1:10-2:20" or "intro")',
  'args.sectionEmpty': '--download-sections cannot be empty',
  'args.sectionMalformed': 'invalid section "{value}" — use "*start-end" (e.g. "*1:10-2:20") or a chapter name',
  'args.sectionBadTimestamp': 'invalid section "{value}" — times must look like 90, 1:30 or 1h30m',
  'args.sectionNegativeInfiniteEnd': 'invalid section "{value}" — "-inf" is not a valid end',
  'args.preciseCutNeedsSections': '--precise-cut needs at least one --download-sections',

  'config.invalidJson': '{file} is not valid JSON ({error})',
  'config.notObject': '{file} must be an object, for example {"filenameTemplate": "%(title)s"}',
  'config.filenameTemplateType': '{file}: "filenameTemplate" must be a string',
  'config.userAgentType': '{file}: "userAgent" must be a string',
  'config.seenVersionType': '{file}: "seenVersion" must be a string',
  'config.cobaltType':
    '{file}: "cobalt" must be an object, for example {"instance": "https://api.cobalt.tools/", "token": "..."}',
  'config.cobaltInstanceType': '{file}: "cobalt.instance" must be a string',
  'config.cobaltTokenType': '{file}: "cobalt.token" must be a string',
  'config.languageType': '{file}: "language" must be "es" or "en"',
  'config.themeType': '{file}: "theme" must be "warm", "light" or "dark"',
  'config.wifiOnlyType': '{file}: "wifiOnly" must be true or false',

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
  'extra.block.sections': 'herlink validates and applies cuts; use --download-sections and --precise-cut',
  'extra.block.exec': 'it would run external commands; herlink does not allow execution hooks via --arg or templates',
  'extra.block.batchFile': 'reading external batch files would change what gets downloaded; use herlink --file',
  'extra.block.loadInfoJson': 'loading external JSON bypasses normal resolution and can read local files',
  'extra.block.printToFile': 'writing arbitrary output to files is not allowed in extra args',
  'extra.block.netrc': 'credentials belong in herlink’s dedicated flags, not netrc in extra args',
  'extra.block.pluginDirs': 'loading external plugins can execute code; herlink does not allow --plugin-dirs in extra args',
  'extra.block.ffmpegLocation': 'changing the ffmpeg path can execute arbitrary binaries; herlink resolves ffmpeg on its own',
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
  'ft.fatChar': '--filename-template cannot contain < > : " | ? *: they are invalid on FAT/exFAT cards',
  'ft.fatDevice': '--filename-template cannot start with a reserved device name (CON, PRN, AUX, NUL, COM1-9, LPT1-9)',
  'ft.fatTrailing': '--filename-template cannot end with a dot: FAT/exFAT trims trailing dots',
  'storage.lowSpace': '{size} MB free in {dir}: a download may stop part way through.',
  'storage.notWritable': 'Cannot write to {dir}.',
  'storage.fallback': 'Could not use {preferred}; downloading to {dir} instead.',
  'ytdlp.firstRun': 'first run: downloading yt-dlp…',
  'ytdlp.engineFailed': 'Could not prepare yt-dlp: {reason}',
  'ytdlp.needsFfmpeg':
    'This video only exists in parts: the video and the audio are served separately, and joining them needs ffmpeg. Install it with: pkg install ffmpeg',
  'ytdlp.ffmpegMissing': 'ffmpeg is not available — {feature} will be skipped',
  'ytdlp.ffmpegMergeFeature': 'joining audio and video or converting to MP3',
  'ytdlp.ffmpegMergeMayFail': 'ffmpeg is not available — {feature} may fail',
  'ytdlp.sponsorblockAudioOnly': '{feature} only applies to YouTube videos — skipped for audio-only downloads',
  'ytdlp.mp3Subs': 'For MP3, subtitles are saved as a separate file, not embedded — an audio file has no subtitle track',
  'ytdlp.aria2cMissing': 'aria2c is not available — yt-dlp’s native downloader is used',
  'ytdlp.aria2cInstall': ' — install it with: apt install aria2 (or sudo pacman -S aria2 / sudo dnf install aria2)',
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
  'ytdlp.audioMp3': 'Audio · mp3',
  'ytdlp.playlistMax': 'Playlist · MAX {count}',
  'ytdlp.playlistSd': 'Playlist · 360p {count}',
  'ytdlp.playlistAudio': 'Playlist · AUDIO {count}',
  'ytdlp.countAll': '(all)',
  'ytdlp.sponsorblockFeature': 'SponsorBlock',
  'ytdlp.sponsorblockMarkFeature': 'SponsorBlock marking',
  'ytdlp.infoUnreadable': 'Could not read the information yt-dlp returned for this video.',
  'ytdlp.aria2cMissingTermux': 'aria2 not found. Install it with: pkg install aria2',
  'ytdlp.aria2cNoProgress':
    'With aria2c there is no live progress bar: it is faster, but the progress only appears at the end.',
  'ytdlp.sectionsNeedFfmpeg': 'Cutting sections needs ffmpeg — install it before starting the download',
  'ytdlp.sectionsAria2cOff': 'Section downloads use ffmpeg’s downloader: aria2c is disabled for this download',
  'ytdlp.preciseCutReencode': 'A precise cut re-encodes the video and can take a while',
  'ytdlp.cancelled': 'Download canceled.',
  'ytdlp.noSpace': 'The disk is full. Free some space and try again.',

  'search.emptyQuery': 'Search needs a query. Example: herlink search "cats playing piano"',
  'search.failed': 'Could not search for "{query}".',
  'search.unreadable': 'Could not read the information yt-dlp returned for the search.',
  'search.loading': 'Searching for "{query}"…',
  'search.noResults': 'No results for "{query}".',
  'input.placeholder': 'https://youtube.com/watch?v=…',
  'search.placeholder': 'Search for a video…',
  'search.typeMore': 'Type at least 2 letters…',
  'search.hint': '↵ select · ↑↓ navigate · esc back',

  'termux.ytdlpMissing': 'yt-dlp is not installed. Install it with: pkg install python-yt-dlp',
  'termux.ffmpegHint': 'ffmpeg not found. Install it with: pkg install ffmpeg',
  'termux.apiHint': 'The clipboard needs the Termux:API app. Install it with: pkg install termux-api',
  'termux.storageHint':
    'Run termux-setup-storage to enable shared storage (~/storage/shared/Download/Downlink)',

  'facebook.loginRequired':
    'Facebook redirected to its login page — this story needs a session, and herlink cannot sign in.',
  'facebook.noCode': 'no code',
  'sites.unknown': 'Unknown site',


  // ── first run / what's new ────────────────────────────────────────────────
  'welcome.title': 'Welcome to herlink',
  'welcome.titleUpgrade': "What's new in herlink",
  'welcome.body1': 'Paste a link, pick a format, done. The file lands in your downloads folder.',
  'welcome.body2': 'You can try a sample video or start with your own link.',
  'welcome.demo': 'try demo',
  'welcome.dismiss': 'start',
  'welcome.version': 'version {version}',
  // ── engine ───────────────────────────────────────────────────────────────
  'engine.status': 'yt-dlp engine',
  'engine.active': 'In use',
  'engine.bundled': 'Own copy',
  'engine.none': 'not found',
  'engine.version': 'version {version}',
  'engine.sourcePath': 'PATH',
  'engine.sourceBundled': 'own copy',
  'engine.channel': 'Channel',
  'engine.updatedAt': 'updated {at}',
  'engine.rejectedHeader': 'Rejected versions:',
  'engine.rejectedEntry': '  {tag}: {reason}',
  'engine.updateHint': 'Update with: herlink engine update',
  'engine.downloading': 'Downloading yt-dlp {tag}…',
  'engine.updated': 'yt-dlp updated to {version}.',
  'engine.upToDate': 'yt-dlp is already at {version}.',
  'engine.rejected': 'Version {tag} failed verification: {reason}',
  'engine.failed': 'Could not update yt-dlp: {reason}',
  'engine.reason.network': 'the download failed (network)',
  'engine.reason.checksum': 'the checksum does not match',
  'engine.reason.health': 'the binary does not answer',
  'engine.reason.io': 'the file could not be written',
  'engine.reason.asset': 'the release has no binary for this platform',
  'engine.reason.aborted': 'canceled',
  'engine.skippedTermux': 'On Termux the engine is managed by pkg; there is no own copy.',
  'engine.skippedUnsupported': 'There is no yt-dlp binary for this platform.',
  'engine.skippedLocked': 'Another update is already running.',
  'engine.unknownChannel': 'Invalid channel: {channel}. Use stable, nightly or master.',
  'engine.usage': 'herlink engine status | update [--channel stable|nightly|master]',

  // ── doctor / diagnostics ─────────────────────────────────────────────────
  'doctor.title': 'herlink diagnostics',
  'doctor.herlink': 'Herlink',
  'doctor.node': 'Node',
  'doctor.platform': 'Platform',
  'doctor.home': 'HOME',
  'doctor.ytdlp': 'yt-dlp',
  'doctor.ytdlpBundled': 'yt-dlp (managed)',
  'doctor.ffmpeg': 'ffmpeg',
  'doctor.config': 'Config',
  'doctor.queue': 'Queue',
  'doctor.failed': 'Failed',
  'doctor.log': 'Log',
  'doctor.configWritable': 'Config writable',
  'doctor.stateWritable': 'State writable',
  'doctor.recentErrors': 'Recent errors',
  'doctor.missing': 'not found',
  'doctor.yes': 'yes',
  'doctor.no': 'no',

  'queue.initCancelled': 'Initialization canceled.',
  'queue.pickUnavailable': '“{url}”: the interactive picker is not available in this mode',
  'queue.playlistMissing': '“{url}”: no playlist could be detected',
  'queue.playlistEmpty': '“{url}”: the playlist has no videos',
  'queue.maxPerEntry': 'max per entry',

  'backup.usage': 'herlink backup export <file> | restore <file> [--apply]',
  'backup.noCommand': 'say export or restore',
  'backup.unknownCommand': 'unknown command: use export or restore',
  'backup.missingFile': 'name the backup file',
  'backup.extraArgs': 'one file only: there is an extra argument',
  'backup.unknownOption': 'unknown option',
  'backup.applyOnlyRestore': '--apply is only used with restore',
  'backup.invalidLang': 'unknown language: use es or en',
  'backup.exported': '✓ backup written to {file}',
  'backup.preview': 'Backup version {version}, created on {createdAt}',
  'backup.counts':
    'config: {config} fields · history: {history} links · failed: {failed} · queue: {queue}',
  'backup.targets': 'Files that would be written: {files}',
  'backup.restoreHint': 'Nothing was written. Run it again with --apply to restore.',
  'backup.restored': '✓ restored. Restart herlink to see the restored language.',
  'backup.readFailed': 'Could not read the backup: {error}',
  'backup.writeFailed': 'Could not write the backup: {error}',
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

export type HintScreen = 'input' | 'picker' | 'downloads' | 'done' | 'search' | 'history' | 'files' | 'background' | 'about' | 'welcome'

/** Footer shortcut rows, translated. Keys (↵, esc, …) never change. */
export function hints(locale: Locale = activeLocale): Record<HintScreen, Array<[string, string]>> {
  return {
    input: [
      ['↵', t('hint.download', undefined, locale)],
      ['^g', t('hint.search', undefined, locale)],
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
      ['p', t('hint.pause', undefined, locale)],
      ['esc', t('hint.cancel', undefined, locale)],
      ['^c', t('hint.exit', undefined, locale)],
    ],
    done: [
      ['↵', t('hint.back', undefined, locale)],
      ['^c', t('hint.exit', undefined, locale)],
    ],
    search: [
      ['↑↓', t('hint.choose', undefined, locale)],
      ['↵', t('hint.use', undefined, locale)],
      ['esc', t('hint.back', undefined, locale)],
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
    welcome: [
      ['↵', t('welcome.demo', undefined, locale)],
      ['esc', t('welcome.dismiss', undefined, locale)],
      ['^c', t('hint.exit', undefined, locale)],
    ],
  }
}
