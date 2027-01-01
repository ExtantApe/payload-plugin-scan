import { createHash } from 'node:crypto'

import type { CollectionSlug, Payload } from 'payload'

import type { KindRegistration, Req, Resolved, ScanAnswer, ScanKind } from './types.js'

const configOf = (payload: Payload): Resolved => {
  const o = payload.config.custom?.scan as Resolved | undefined
  if (!o) throw new Error('Scan: the plugin is not configured on this site.')
  return o
}

/**
 * The site a code belongs to, read strictly: a non-empty string or a whole number of 1 or more. Anything else
 * (`''`, `0`, `NaN`, `false`, a list, an object, undefined) means no site, so nobody counts as staff here.
 */
export const siteOf = (scope: unknown): ID | null =>
  typeof scope === 'string' ? (scope.trim() === '' ? null : scope) : typeof scope === 'number' && Number.isSafeInteger(scope) && scope >= 1 ? scope : null

/** Every kind: the site's own and those other plugins registered at `config.custom.scanKinds`. One owner per kind. */
export function kindsOf(payload: Payload): Record<string, ScanKind> {
  const o = configOf(payload)
  const all: Record<string, ScanKind> = {}
  const owner: Record<string, string> = {}
  const add = (who: string, kinds: Record<string, ScanKind>) => {
    for (const [k, v] of Object.entries(kinds ?? {})) {
      if (owner[k]) throw new Error(`Scan: the kind "${k}" is registered by both ${owner[k]} and ${who}. One provider per kind.`)
      if (!/^[a-z][a-z0-9-]{0,15}$/.test(k)) throw new Error(`Scan: "${k}" isn't a usable kind: lowercase letters, digits and hyphens, up to 16.`)
      if (!(v?.pattern instanceof RegExp) || typeof v.isStaff !== 'function' || typeof v.resolve !== 'function') throw new Error(`Scan: the kind "${k}" from ${who} needs pattern, isStaff and resolve.`)
      if (v.scopeOf !== undefined && v.scopeOf !== false && typeof v.scopeOf !== 'function') throw new Error(`Scan: the kind "${k}" from ${who} has a scopeOf that isn't a function.`)
      owner[k] = who
      all[k] = v
    }
  }
  add('the site', o.kinds)
  const regs = payload.config.custom?.scanKinds as KindRegistration[] | undefined
  for (const r of Array.isArray(regs) ? regs : []) add(String(r?.owner ?? 'a plugin'), r?.kinds)
  return all
}

/** Records this lookup, then counts the minute including it. Requests arriving together can let a few past the limit. */
async function allowed(payload: Payload, key: string): Promise<boolean> {
  const o = configOf(payload)
  const keyHash = createHash('sha256').update(`${payload.secret}|scan|${key}`).digest('hex')
  const now = Date.now()
  const since = new Date(now - 60_000).toISOString()
  // Already over the limit: refused without adding a row, so a flood can't grow the table.
  const { totalDocs } = await payload.count({ collection: o.attempts as CollectionSlug, where: { and: [{ keyHash: { equals: keyHash } }, { at: { greater_than: since } }] }, overrideAccess: true })
  if (totalDocs >= o.perMinute) return false
  const mine = (await payload.create({ collection: o.attempts as CollectionSlug, data: { keyHash, at: new Date(now).toISOString() } as never, overrideAccess: true })) as { id: ID }
  const { docs } = await payload.find({ collection: o.attempts as CollectionSlug, where: { and: [{ keyHash: { equals: keyHash } }, { at: { greater_than: since } }] }, sort: ['at', 'id'], limit: o.perMinute, pagination: false, depth: 0, overrideAccess: true })
  await payload.db.deleteMany({ collection: o.attempts, where: { at: { less_than: new Date(now - 10 * 60_000).toISOString() } } as never }).catch(() => undefined)
  return (docs as { id: ID }[]).some((d) => String(d.id) === String(mine.id))
}
type ID = string | number

const BASE = 'https://scan.invalid'

/** Two slashes or backslashes at the start, in any mix, once tabs and newlines are dropped as browsers drop them. */
const twoSlashes = (path: string) => /^[/\\]{2}/.test(path.replace(/[\t\n\r]/g, ''))

/** Undoes percent escapes of ASCII characters only (`%2F`, `%5C`, `%2E`, `%09`, `%25`...). A stray `%` never throws. */
const decodeAscii = (path: string) => path.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))

/**
 * Whether a cleaned path still stays on this site if something later decodes it (a framework, a proxy, a second
 * redirect). Each decoded form must not start with two slashes or backslashes, and must resolve to this origin with
 * a path that doesn't either. A path that is still changing after several decodes is refused.
 */
function staysOnSite(pathname: string): boolean {
  let form = pathname
  for (let round = 0; round < 5; round++) {
    if (twoSlashes(form)) return false
    const u = new URL(form, BASE)
    if (u.origin !== BASE || twoSlashes(u.pathname)) return false
    const next = decodeAscii(form)
    if (next === form) return true
    form = next
  }
  return false
}

/**
 * A path on this site, or null. Resolved the way a browser would, against a stand-in origin: anything that lands on
 * another origin (`//x`, `/\\x`, tabs or newlines before a slash) is refused, and the path is given back clean. The
 * clean path is checked again, as is each percent-decoded form of it, so dot segments or escapes that collapse into
 * a leading `//` or `/\\` are refused too. Ordinary paths, with escapes anywhere else, come back as before.
 */
export function onSite(to: string): string | null {
  if (!to.startsWith('/')) return null
  try {
    const u = new URL(to, BASE)
    if (u.origin !== BASE || !staysOnSite(u.pathname)) return null
    return `${u.pathname}${u.search}${u.hash}`
  } catch {
    return null
  }
}

/**
 * What a scan link opens, decided on the server from who is signed in, never from the link.
 * - Signed out: "Sign in", whatever the code.
 * - Signed in, not staff: where `resolve` sends them, else one shared "Nothing here for this account".
 * - Staff of that kind in the code's scope: where `resolve` sends them, else "Not found".
 * - Staff elsewhere: "Not found", the same as a code that doesn't exist.
 * The pattern is checked first in every case, lookups are rate-limited, and anything that fails answers as if the
 * code didn't exist for that person. The code is never logged next to a person.
 */
export async function resolveScan(payload: Payload, args: { kind: string; code: string; req: Req }): Promise<ScanAnswer> {
  const o = configOf(payload)
  const user = args.req.user as (Record<string, unknown> & { collection?: string }) | null | undefined
  const signedIn = Boolean(user && user.collection === o.users)
  const refuse = async (answer: ScanAnswer): Promise<ScanAnswer> => {
    try {
      const known = Object.hasOwn(kindsOf(payload), String(args.kind))
      await o.onRefusal?.({ kind: known ? String(args.kind) : '(unknown kind)', outcome: answer.outcome })
    } catch {
      /* counting must never change the answer */
    }
    return answer
  }
  if (!signedIn) return refuse({ outcome: 'signIn' })
  const quiet: ScanAnswer = { outcome: 'nothingHere' }
  try {
    const key = `user:${String(user!.id)}`
    if (!(await allowed(payload, key))) return refuse(quiet)
    const kind = Object.hasOwn(kindsOf(payload), args.kind) ? kindsOf(payload)[args.kind]! : null
    const code = typeof args.code === 'string' ? args.code.trim() : ''
    // A /g or /y pattern remembers where it last matched, so test a fresh copy, which starts at 0. Only g is dropped:
    // y still holds the match to the start of the code. The host's pattern is never written to, so a frozen one works.
    const matches = (re: RegExp, text: string) => (/[gy]/.test(re.flags) ? new RegExp(re.source, re.flags.replace('g', '')) : re).test(text)
    const isStaff = async (scope: ID | null) => {
      try {
        return kind ? (await kind.isStaff({ user: user!, scope, req: args.req, payload })) === true : false
      } catch {
        return false
      }
    }
    // Malformed codes and unknown kinds get the same answer as codes that don't exist.
    if (!kind || code.length > 200 || !matches(kind.pattern, code)) return refuse((await isStaff(null)) ? { outcome: 'notFound' } : quiet)
    // Read once, so the call and the staff decision see the same value.
    const scopeOf = kind.scopeOf
    const scope = scopeOf ? siteOf(await scopeOf.call(kind, { code, req: args.req, payload })) : null
    // The same calls whether or not the code exists: isStaff is always asked twice, so timing says little.
    const [here, anywhere] = await Promise.all([isStaff(scope), isStaff(null)])
    const staffHere = scopeOf ? scope !== null && here : anywhere
    const r = await kind.resolve({ code, user: user!, staff: staffHere, req: args.req, payload })
    const to = r && typeof r.to === 'string' ? onSite(r.to) : null
    if (to) return { outcome: 'to', to }
    if (staffHere || anywhere) return refuse({ outcome: 'notFound' })
    return refuse(quiet)
  } catch {
    // Can't decide: the same quiet answer as a code that doesn't exist.
    return refuse(quiet)
  }
}
