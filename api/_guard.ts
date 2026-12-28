import type { ChatRequest } from './_chat-handler'

/** Request guards for /api/chat. No runtime imports, so `node --test` can load it directly. */

const ROLES: ChatRequest['role'][] = [
  'manager',
  'storefront',
  'customer',
  'email',
  'content',
  'payments',
  'analytics',
  'automations',
]

export const LIMITS = {
  historyMessages: 20,
  messageChars: 4000,
  totalChars: 16000,
  labelChars: 80,
  nicheChars: 200,
}

/** Origins allowed when ALLOWED_ORIGINS is unset — the GitHub Pages dashboard. */
export const DEFAULT_ALLOWED_ORIGINS = 'https://wolfwdavid.github.io'

/**
 * True if the browser Origin is on the comma-separated allowlist, or is the same
 * host that is serving the API (same-origin deploys and the Vite dev server).
 * Requests with no Origin header are refused.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  host: string | undefined,
  allowlist?: string,
): boolean {
  if (!origin) return false
  const allowed = (allowlist || DEFAULT_ALLOWED_ORIGINS)
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
  if (allowed.includes(origin)) return true
  try {
    return !!host && new URL(origin).host === host
  } catch {
    return false
  }
}

function fail(msg: string): never {
  throw new Error(`Invalid request: ${msg}`)
}

/** Optional short free-text field that ends up in the system prompt — one line, capped. */
function label(value: unknown, name: string, max: number): string | undefined {
  if (value == null) return undefined
  if (typeof value !== 'string') fail(`${name} must be a string`)
  const line = value.replace(/\s+/g, ' ').trim()
  if (line.length > max) fail(`${name} is longer than ${max} characters`)
  return line || undefined
}

function count(value: unknown, name: string): number | undefined {
  if (value == null) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${name} must be a number`)
  return value
}

/**
 * Validate an untrusted request body and return a fresh object holding only the
 * known fields. Throws an Error whose message is safe to return with a 400.
 */
export function parseChatRequest(raw: unknown): ChatRequest {
  let body = raw
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    } catch {
      fail('body is not valid JSON')
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('body must be a JSON object')
  const b = body as Record<string, unknown>

  const role = b.role as ChatRequest['role']
  if (!ROLES.includes(role)) fail('unknown role')

  if (typeof b.userText !== 'string' || !b.userText.trim()) fail('userText is required')
  const userText = b.userText
  if (userText.length > LIMITS.messageChars) fail('userText is too long')

  const rawHistory = b.history ?? []
  if (!Array.isArray(rawHistory)) fail('history must be an array')
  if (rawHistory.length > LIMITS.historyMessages) fail('history has too many messages')
  let total = userText.length
  const history = rawHistory.map((m: unknown): ChatRequest['history'][number] => {
    const { from, text } = (m ?? {}) as Record<string, unknown>
    if (from !== 'user' && from !== 'agent') fail('history message has an unknown sender')
    if (typeof text !== 'string') fail('history message text must be a string')
    if (text.length > LIMITS.messageChars) fail('history message is too long')
    total += text.length
    return { from, text }
  })
  if (total > LIMITS.totalChars) fail('conversation is too long')

  let business: ChatRequest['business']
  if (b.business != null) {
    if (typeof b.business !== 'object' || Array.isArray(b.business)) fail('business must be an object')
    const biz = b.business as Record<string, unknown>
    business = {
      name: label(biz.name, 'business.name', LIMITS.labelChars),
      niche: label(biz.niche, 'business.niche', LIMITS.nicheChars),
      mrr: count(biz.mrr, 'business.mrr'),
      customerCount: count(biz.customerCount, 'business.customerCount'),
    }
  }

  return {
    role,
    specialization: label(b.specialization, 'specialization', LIMITS.labelChars),
    history,
    userText,
    business,
  }
}

// shortcut: per-instance in-memory limit of 20 requests a minute per IP (instances do not share it and a cold start resets it), move to a shared store or platform rate limiting before this endpoint takes real traffic
const hits = new Map<string, number[]>()

export function rateLimited(key: string, now = Date.now(), max = 20, windowMs = 60_000): boolean {
  if (hits.size > 5000) hits.clear()
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
  const limited = recent.length >= max
  if (!limited) recent.push(now)
  hits.set(key, recent)
  return limited
}
