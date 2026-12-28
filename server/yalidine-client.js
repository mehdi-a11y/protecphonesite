/**
 * Client unique pour l'API Yalidine : TOUS les appels du serveur doivent passer par ici.
 *
 * Yalidine limite à 5 requêtes par seconde et désactive l'accès après des dépassements répétés.
 * La même clé sert aussi à n8n : on reste donc volontairement bien en dessous.
 * - une requête à la fois, espacées, avec un plafond par minute et par heure ;
 * - après un 429, plus aucun appel avant la fin du délai Retry-After ;
 * - si l'accès est désactivé par Yalidine, on arrête d'appeler pendant 10 minutes.
 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export class YalidineUnavailableError extends Error {
  constructor(message, code, status, retryAfterMs = 0) {
    super(message)
    this.code = code
    this.status = status
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000))
  }
}

/** Retry-After : nombre de secondes ou date HTTP. Retourne des millisecondes, ou null. */
export function parseRetryAfter(value, now = Date.now()) {
  if (value == null || String(value).trim() === '') return null
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const date = Date.parse(value)
  return Number.isNaN(date) ? null : Math.max(0, date - now)
}

export function createYalidineClient({
  baseUrl,
  apiId,
  apiToken,
  minIntervalMs = 500,
  maxPerMinute = 30,
  maxPerHour = 500,
  defaultPauseMs = 60_000,
  disabledPauseMs = 10 * 60_000,
}) {
  let tail = Promise.resolve()
  let sentAt = []
  let pausedUntil = 0
  let disabled = false

  function pauseError() {
    const wait = pausedUntil - Date.now()
    if (disabled) {
      return new YalidineUnavailableError(
        "Yalidine a désactivé l'accès API (quota dépassé). Contactez Yalidine pour le faire réactiver. Nouvel essai possible dans " +
          `${Math.ceil(wait / 60_000)} min.`,
        'YALIDINE_DISABLED', 503, wait,
      )
    }
    return new YalidineUnavailableError(
      `Quota Yalidine atteint. Réessayez dans ${Math.ceil(wait / 1000)} s.`,
      'YALIDINE_RATE_LIMITED', 429, wait,
    )
  }

  /** Attente nécessaire avant de pouvoir envoyer une requête sans dépasser nos plafonds. */
  function quotaWait() {
    const now = Date.now()
    sentAt = sentAt.filter((t) => now - t < 3_600_000)
    const waits = [0]
    if (sentAt.length > 0) waits.push(sentAt[sentAt.length - 1] + minIntervalMs - now)
    const lastMinute = sentAt.filter((t) => now - t < 60_000)
    if (lastMinute.length >= maxPerMinute) waits.push(lastMinute[lastMinute.length - maxPerMinute] + 60_000 - now)
    if (sentAt.length >= maxPerHour) waits.push(sentAt[sentAt.length - maxPerHour] + 3_600_000 - now)
    return Math.max(...waits)
  }

  async function send(path, { method, query, body, deadline, timeoutMs }) {
    if (Date.now() < pausedUntil) throw pauseError()
    const wait = quotaWait()
    if (Date.now() + wait > deadline) {
      throw new YalidineUnavailableError(
        'Trop de demandes vers Yalidine en ce moment. Réessayez dans un instant.',
        'YALIDINE_BUSY', 429, wait,
      )
    }
    if (wait > 0) await sleep(wait)

    const url = new URL(path, baseUrl)
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v)
    sentAt.push(Date.now())
    const response = await fetch(url, {
      method,
      headers: {
        'X-API-ID': apiId,
        'X-API-TOKEN': apiToken,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    })
    const data = await response.json().catch(() => ({}))

    if (response.status === 429 || /access disabled/i.test(JSON.stringify(data))) {
      disabled = /access disabled/i.test(JSON.stringify(data))
      const asked = parseRetryAfter(response.headers.get('retry-after'))
      const pause = disabled ? Math.max(disabledPauseMs, asked ?? 0) : Math.max(1000, asked ?? defaultPauseMs)
      pausedUntil = Date.now() + pause
      console.warn(`[Yalidine] ${disabled ? 'accès désactivé' : 'quota atteint (429)'} : appels suspendus ${Math.ceil(pause / 1000)} s`)
      throw pauseError()
    }
    disabled = false
    return { ok: response.ok, status: response.status, data }
  }

  /**
   * @param {string} path ex. 'parcels/'
   * @param {{method?: string, query?: object, body?: unknown, maxWaitMs?: number, timeoutMs?: number}} [options]
   * maxWaitMs : attente maximale dans la file avant d'abandonner (aucune requête n'est alors envoyée).
   */
  function request(path, { method = 'GET', query, body, maxWaitMs = 20_000, timeoutMs = 15_000 } = {}) {
    const deadline = Date.now() + maxWaitMs
    const run = tail.then(() => send(path, { method, query, body, deadline, timeoutMs }))
    tail = run.catch(() => {})
    return run
  }

  return { request }
}

/**
 * Cache en mémoire. Les appels simultanés pour la même clé partagent une seule requête.
 * Un échec est retenu failureTtlMs pour ne pas relancer l'API à chaque visiteur.
 */
export function createCache({ ttlMs, failureTtlMs = 0, maxEntries = 200 }) {
  const entries = new Map()
  return function cached(key, load) {
    const hit = entries.get(key)
    if (hit && Date.now() < hit.expiresAt) return hit.promise
    entries.delete(key)
    if (entries.size >= maxEntries) entries.delete(entries.keys().next().value)
    const entry = { expiresAt: Infinity, promise: Promise.resolve().then(load) }
    entries.set(key, entry)
    entry.promise.then(
      () => { entry.expiresAt = Date.now() + ttlMs },
      () => { entry.expiresAt = Date.now() + failureTtlMs },
    )
    return entry.promise
  }
}
