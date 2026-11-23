import fs from 'node:fs/promises'
import net from 'node:net'

/**
 * Network state at run start (2.6).
 *
 * The reference asks the transport question once, before the first link:
 * "is this Wi-Fi or Ethernet", never "is this cellular" — USB/Bluetooth
 * tethering is neither. There is no ConnectivityManager in a terminal, so the
 * answer comes from the default-route interface. An interface we cannot name
 * is `unknown` and never blocks: an exotic desktop interface must not hold a
 * run hostage to a check it cannot answer.
 */
export type ConnectionKind = 'wifi' | 'ethernet' | 'cellular' | 'tethering' | 'unknown'

export const ONLINE_CHECK_HOST = 'youtube.com'
export const ONLINE_CHECK_PORT = 443
export const ONLINE_CHECK_TIMEOUT_MS = 4_000

const ROUTE_PATH = '/proc/net/route'

export function classifyConnection(iface: string | undefined): ConnectionKind {
  if (!iface) return 'unknown'
  const name = iface.toLowerCase()
  // cellular and tethered names are checked before the generic prefixes: an
  // rndis0 link is a phone sharing its data, not a wired desktop connection
  if (name.startsWith('rmnet') || name.startsWith('ccmni') || name.startsWith('wwan')) return 'cellular'
  if (name.startsWith('rndis') || name.startsWith('usb') || name.startsWith('bnep') || name.startsWith('bt-pan')) {
    return 'tethering'
  }
  if (name.startsWith('wl')) return 'wifi'
  if (name.startsWith('eth') || name.startsWith('en')) return 'ethernet'
  return 'unknown'
}

/**
 * `/proc/net/route` rows are: Iface Destination Gateway Flags RefCnt Use Metric
 * Mask ... The default route is destination 00000000; when several exist the
 * kernel uses the lowest metric, so that is the one that owns the connection.
 */
export function defaultRouteInterface(routeTable: string): string | undefined {
  let bestIface: string | undefined
  let bestMetric = Number.POSITIVE_INFINITY
  for (const line of routeTable.split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 7 || fields[1] !== '00000000') continue
    const metric = Number(fields[6])
    if (!Number.isFinite(metric) || metric >= bestMetric) continue
    bestMetric = metric
    bestIface = fields[0]
  }
  return bestIface
}

export type ConnectionDeps = {readRoute?: () => Promise<string>}

export async function connectionKind(deps: ConnectionDeps = {}): Promise<ConnectionKind> {
  const readRoute = deps.readRoute ?? (() => fs.readFile(ROUTE_PATH, 'utf8'))
  try {
    return classifyConnection(defaultRouteInterface(await readRoute()))
  } catch {
    // no /proc (non-Linux), no permission, whatever: unknown passes the gate
    return 'unknown'
  }
}

export type OnlineConnect = (host: string, port: number, timeoutMs: number) => Promise<boolean>

function tcpConnect(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.connect({host, port})
    const settle = (online: boolean) => {
      socket.destroy()
      resolve(online)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => settle(true))
    socket.once('error', () => settle(false))
    socket.once('timeout', () => settle(false))
  })
}

export type OnlineDeps = {connect?: OnlineConnect}

/** One bounded connect, checked once at run start — never polled. */
export async function checkOnline(deps: OnlineDeps = {}): Promise<boolean> {
  const connect = deps.connect ?? tcpConnect
  return connect(ONLINE_CHECK_HOST, ONLINE_CHECK_PORT, ONLINE_CHECK_TIMEOUT_MS)
}

// yt-dlp's transport family: name resolution, unreachable networks, refused or
// reset connections and timeouts (yt_dlp/networking/exceptions.py —
// TransportError). An HTTP 403/404 is a site answer: it stays a failure.
const NETWORK_DOWN_PATTERNS = [
  /getaddrinfo/i,
  /name or service not known/i,
  /temporary failure in name resolution/i,
  /nodename nor servname provided/i,
  /failed to resolve/i,
  /network is unreachable/i,
  /no route to host/i,
  /connection timed out/i,
  /\betimedout\b/i,
  /\beconnrefused\b/i,
  /\beconnreset\b/i,
  /\behostunreach\b/i,
  /\benetunreach\b/i,
  /connection reset/i,
  /connection refused/i,
  /connection aborted/i,
  /socket hang up/i,
  /timed out/i,
  /urlopen error/i,
]

export function isProxyError(message: string): boolean {
  return /\bproxy\b|tunnel connection failed/i.test(message)
}

export function isNetworkDownError(message: string): boolean {
  // fail closed: a stubbed proxy is a failure the user must see, not a queue
  // that silently waits for a connection that the proxy was meant to provide
  if (isProxyError(message)) return false
  // an HTTP status is an answer from a server, however it was wrapped
  if (/http error \d{3}/i.test(message)) return false
  return NETWORK_DOWN_PATTERNS.some(pattern => pattern.test(message))
}

export type NetworkGate = {blocked: false} | {blocked: true; reason: 'offline' | 'wifi-only'}

/** Pure decision over facts already gathered, so the gate is testable. */
export function networkGate(wifiOnly: boolean, kind: ConnectionKind, online: boolean): NetworkGate {
  if (wifiOnly && (kind === 'cellular' || kind === 'tethering')) return {blocked: true, reason: 'wifi-only'}
  if (!online) return {blocked: true, reason: 'offline'}
  return {blocked: false}
}
