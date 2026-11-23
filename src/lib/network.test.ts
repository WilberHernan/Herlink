import assert from 'node:assert/strict'
import test from 'node:test'
import {
  checkOnline,
  classifyConnection,
  connectionKind,
  defaultRouteInterface,
  isNetworkDownError,
  isProxyError,
  networkGate,
} from './network.js'

// ── transport classification (2.6) ──────────────────────────────────────────
// The question is "is this Wi-Fi or Ethernet", never "is this cellular":
// USB/Bluetooth tethering is neither, and an interface we cannot classify
// must never block a run (fail-open).

test('classifyConnection: wifi and ethernet transports pass a wifi-only run', () => {
  assert.equal(classifyConnection('wlan0'), 'wifi')
  assert.equal(classifyConnection('wlp3s0'), 'wifi')
  assert.equal(classifyConnection('WLAN0'), 'wifi')
  assert.equal(classifyConnection('eth0'), 'ethernet')
  assert.equal(classifyConnection('enp0s3'), 'ethernet')
})

test('classifyConnection: cellular and tethering are distinct blocked transports', () => {
  assert.equal(classifyConnection('rmnet_data0'), 'cellular')
  assert.equal(classifyConnection('ccmni0'), 'cellular')
  assert.equal(classifyConnection('wwan0'), 'cellular')
  assert.equal(classifyConnection('rndis0'), 'tethering')
  assert.equal(classifyConnection('usb0'), 'tethering')
  assert.equal(classifyConnection('bnep0'), 'tethering')
  assert.equal(classifyConnection('bt-pan'), 'tethering')
})

test('classifyConnection: an unclassifiable interface is unknown, never a guess', () => {
  assert.equal(classifyConnection('docker0'), 'unknown')
  assert.equal(classifyConnection('virbr1'), 'unknown')
  assert.equal(classifyConnection(''), 'unknown')
  assert.equal(classifyConnection(undefined), 'unknown')
})

// ── default route parsing ───────────────────────────────────────────────────

const ROUTE_TABLE = [
  'Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT',
  'wlan0\t00000000\t0102A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0',
  'rmnet_data0\t00000000\t00000000\t0001\t0\t0\t100\t00000000\t0\t0\t0',
  'wlan0\t0002A8C0\t00000000\t0001\t0\t0\t600\t00FFFFFF\t0\t0\t0',
].join('\n')

test('defaultRouteInterface: the lowest-metric default route owns the connection', () => {
  assert.equal(defaultRouteInterface(ROUTE_TABLE), 'rmnet_data0')
})

test('defaultRouteInterface: a single default route is the answer', () => {
  const table = [
    'Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT',
    'eth0\t00000000\t0102A8C0\t0003\t0\t0\t100\t00000000\t0\t0\t0',
    'eth0\t0002A8C0\t00000000\t0001\t0\t0\t100\t00FFFFFF\t0\t0\t0',
  ].join('\n')
  assert.equal(defaultRouteInterface(table), 'eth0')
})

test('defaultRouteInterface: no default route means no answer, not a guess', () => {
  const table = [
    'Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT',
    'wlan0\t0002A8C0\t00000000\t0001\t0\t0\t600\t00FFFFFF\t0\t0\t0',
  ].join('\n')
  assert.equal(defaultRouteInterface(table), undefined)
  assert.equal(defaultRouteInterface(''), undefined)
})

test('connectionKind: classifies the default-route interface from the route table', async () => {
  const kind = await connectionKind({readRoute: async () => ROUTE_TABLE})
  assert.equal(kind, 'cellular')
})

test('connectionKind: an unreadable route table is unknown, never a throw', async () => {
  const kind = await connectionKind({
    readRoute: async () => {
      throw new Error('ENOENT')
    },
  })
  assert.equal(kind, 'unknown')
})

// ── online check ────────────────────────────────────────────────────────────

test('checkOnline: one bounded connect decides, and the probe target is fixed', async () => {
  const seen: Array<{host: string; port: number; timeoutMs: number}> = []
  const online = await checkOnline({
    connect: async (host, port, timeoutMs) => {
      seen.push({host, port, timeoutMs})
      return true
    },
  })
  assert.equal(online, true)
  assert.deepEqual(seen, [{host: 'youtube.com', port: 443, timeoutMs: 4000}])
})

test('checkOnline: a failed connect is offline, not an exception', async () => {
  const online = await checkOnline({connect: async () => false})
  assert.equal(online, false)
})

// ── error taxonomy: network-down vs site failure vs proxy ──────────────────
// Source: yt-dlp yt_dlp/networking/exceptions.py — TransportError is the
// network family; HTTPError (403/404/DRM) is a site answer, not offline.

test('isNetworkDownError: the transport family reads as a dropped connection', () => {
  const down = [
    'ERROR: Unable to download webpage: <urlopen error [Errno -3] Temporary failure in name resolution>',
    'getaddrinfo failed',
    'getaddrinfo ENOTFOUND www.youtube.com',
    'Name or service not known',
    'nodename nor servname provided, or not known',
    'Network is unreachable',
    'No route to host',
    'Connection timed out',
    'Connection reset by peer',
    'Connection refused',
    'socket hang up',
    'ETIMEDOUT',
    'ECONNRESET',
    'EHOSTUNREACH',
    'read timed out',
  ]
  for (const message of down) assert.equal(isNetworkDownError(message), true, message)
})

test('isNetworkDownError: a site answer is a failure, never a network hold', () => {
  const notDown = [
    'ERROR: Unable to download webpage: HTTP Error 403: Forbidden',
    'HTTP Error 404: Not Found',
    'ERROR: Video unavailable',
    'ERROR: This video is DRM protected',
    'ERROR: Sign in to confirm your age',
    'transient network error',
    '',
  ]
  for (const message of notDown) assert.equal(isNetworkDownError(message), false, message)
})

test('isProxyError: a proxy failure is named, and never reads as offline', () => {
  assert.equal(isProxyError('Tunnel connection failed: 403 Forbidden'), true)
  assert.equal(isProxyError('Cannot connect to proxy.'), true)
  assert.equal(isProxyError('ERROR: unable to download video data: proxy connection refused'), true)
  assert.equal(isProxyError('HTTP Error 403: Forbidden'), false)
  assert.equal(isProxyError('getaddrinfo failed'), false)
  // fail-closed: a proxy error must not enter the network-hold path
  assert.equal(isNetworkDownError('Tunnel connection failed: 502 Bad Gateway'), false)
  assert.equal(isNetworkDownError('Cannot connect to proxy. Connection refused'), false)
})

// ── the run-start gate ──────────────────────────────────────────────────────

test('networkGate: wifi-only blocks cellular and tethering, passes wifi/ethernet', () => {
  assert.deepEqual(networkGate(true, 'cellular', true), {blocked: true, reason: 'wifi-only'})
  assert.deepEqual(networkGate(true, 'tethering', true), {blocked: true, reason: 'wifi-only'})
  assert.deepEqual(networkGate(true, 'wifi', true), {blocked: false})
  assert.deepEqual(networkGate(true, 'ethernet', true), {blocked: false})
})

test('networkGate: an unknown transport never blocks (fail-open)', () => {
  assert.deepEqual(networkGate(true, 'unknown', true), {blocked: false})
  assert.deepEqual(networkGate(false, 'unknown', true), {blocked: false})
})

test('networkGate: no internet holds the run whatever the transport', () => {
  assert.deepEqual(networkGate(false, 'wifi', false), {blocked: true, reason: 'offline'})
  assert.deepEqual(networkGate(false, 'ethernet', false), {blocked: true, reason: 'offline'})
  // the transport reason is the more specific one when both apply
  assert.deepEqual(networkGate(true, 'cellular', false), {blocked: true, reason: 'wifi-only'})
})

test('networkGate: wifi-only off lets a cellular run start when online', () => {
  assert.deepEqual(networkGate(false, 'cellular', true), {blocked: false})
})