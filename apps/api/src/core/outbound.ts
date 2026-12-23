import { lookup as dnsLookup } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { env } from './env'

/**
 * Requests to addresses a person typed in. The server sits next to the database and storage, so the address is checked
 * at the moment of connecting, after DNS: a name that points inside, or changes between two lookups, never gets through.
 */
const inside = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) inside.addSubnet(net, bits, 'ipv4')
const publicV6 = new BlockList()
publicV6.addSubnet('2000::', 3, 'ipv6')
// Tunnels carry an IPv4 address inside, documentation ranges lead nowhere.
const oddV6 = new BlockList()
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) oddV6.addSubnet(net, bits, 'ipv6')
export const isPublicAddress = (ip: string) => { const v = isIP(ip); return v === 4 ? !inside.check(ip, 'ipv4') : v === 6 ? publicV6.check(ip, 'ipv6') && !oddV6.check(ip, 'ipv6') : false }

export class Refused extends Error {}
const guarded: typeof dnsLookup = ((host: string, opts: object, done: (e: Error | null, a?: unknown, f?: number) => void) => {
  dnsLookup(host, { ...opts, all: true }, (err, list) => {
    if (err) return done(err)
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) return done(new Refused('private address'))
    if ((opts as { all?: boolean }).all) done(null, list); else done(null, list[0]!.address, list[0]!.family)
  })
}) as never

export interface Reply { status: number; headers: http.IncomingHttpHeaders; body: http.IncomingMessage; url: URL }
/** GET that follows at most five redirects and checks every hop like the first one. The caller must read or destroy the body. */
export async function outbound(address: string, headers: Record<string, string> = {}, idleMs = 60_000): Promise<Reply> {
  let url = new URL(address)
  for (let hop = 0; hop <= 5; hop++) {
    const local = env.IMPORT_ALLOW_LOCAL, host = url.hostname.replace(/^\[|\]$/g, '')
    if (!local && (url.protocol !== 'https:' || (url.port && url.port !== '443') || (isIP(host) && !isPublicAddress(host)))) throw new Refused('address not allowed')
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Refused('address not allowed')
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const req = (url.protocol === 'https:' ? https : http).get(url, { headers: { 'user-agent': 'album-import/1.0', 'accept-encoding': 'identity', ...headers }, ...(local ? {} : { lookup: guarded }), timeout: idleMs }, resolve)
      req.on('timeout', () => req.destroy(new Error('timeout'))); req.on('error', reject)
    })
    const next = res.headers.location
    if (![301, 302, 303, 307, 308].includes(res.statusCode!) || !next) return { status: res.statusCode!, headers: res.headers, body: res, url }
    res.resume()
    const to = new URL(next, url)
    // Keys given to one host stay with that host.
    if (to.host !== url.host) headers = Object.fromEntries(Object.entries(headers).filter(([k]) => k === 'range' || k === 'accept'))
    url = to
  }
  throw new Refused('too many redirects')
}
