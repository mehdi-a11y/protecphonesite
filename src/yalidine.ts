/**
 * Intégration API Yalidine (livraison Algérie).
 * Doc / identifiants : https://www.yalidine.com/ (section Développement).
 * En production, préférez un backend pour ne pas exposer API ID/Token.
 */

import type { Order } from './types'
import { getOrders, setOrderStatus } from './types'
import { getWilayaName } from './delivery'
import { groupOrderLines } from './data'
import { authFetch } from './api'

const YALIDINE_CREDENTIALS_KEY = 'protecphone_yalidine_credentials'

export interface YalidineCredentials {
  apiId: string
  apiToken: string
}

export function getYalidineCredentials(): YalidineCredentials | null {
  try {
    const raw = localStorage.getItem(YALIDINE_CREDENTIALS_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function saveYalidineCredentials(creds: YalidineCredentials): void {
  localStorage.setItem(YALIDINE_CREDENTIALS_KEY, JSON.stringify(creds))
}

/** Payload d'un colis pour l'API Yalidine (create parcels) */
interface YalidineParcelPayload {
  order_id: string
  firstname: string
  familyname: string
  contact_phone: string
  address: string
  to_commune_name: string
  to_wilaya_name: string
  product_list: string
  price: number
  freeshipping: boolean
  is_stopdesk: boolean
  stopdesk_id?: number
  has_exchange: number
  product_to_collect: string | null
}

function orderToParcelPayload(order: Order): YalidineParcelPayload {
  const nameParts = (order.customerName || 'Client').trim().split(/\s+/)
  const firstname = nameParts[0] ?? 'Client'
  const familyname = nameParts.slice(1).join(' ') || firstname
  const wilayaName = order.wilaya ? getWilayaName(order.wilaya) : 'Alger'
  // Yalidine exige un nom de commune valide. On utilise la commune choisie (order.address) ou le nom de la wilaya en secours.
  const communeName = order.address?.trim() || wilayaName
  const productList = groupOrderLines(order.items)
    .map((line) => line.label)
    .join(', ')

  const isStopdesk = order.deliveryType === 'yalidine'
  const stopdeskIdRaw = order.yalidineStopdeskId
  const stopdeskId =
    stopdeskIdRaw != null && stopdeskIdRaw !== ''
      ? typeof stopdeskIdRaw === 'string' && /^\d+$/.test(stopdeskIdRaw)
        ? parseInt(stopdeskIdRaw, 10)
        : (stopdeskIdRaw as number)
      : undefined

  return {
    order_id: order.id,
    firstname,
    familyname,
    contact_phone: order.phone || '',
    address: order.address || 'À préciser',
    to_commune_name: communeName,
    to_wilaya_name: wilayaName,
    product_list: productList || 'Commande Protecphone',
    price: order.total ?? 0,
    freeshipping: true, // Total déjà calculé sur notre site (produits + livraison), pas de double facturation côté Yalidine
    is_stopdesk: isStopdesk,
    ...(isStopdesk && stopdeskId != null ? { stopdesk_id: stopdeskId } : {}),
    has_exchange: 0,
    product_to_collect: null,
  }
}

export interface YalidineCreateResult {
  success: boolean
  order_id?: string
  tracking?: string
  import_id?: number
  message?: string
}

/** Met en forme un message d'erreur Yalidine qui peut être une chaîne ou un objet (ex. erreurs de validation par champ). */
function formatYalidineErrorMessage(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object') {
    try {
      const parts = Object.entries(value as Record<string, unknown>).map(([k, v]) =>
        Array.isArray(v) ? `${k}: ${v.join(', ')}` : `${k}: ${String(v)}`,
      )
      if (parts.length > 0) return parts.join(' — ')
    } catch {
      /* ignore */
    }
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

/**
 * Crée un colis sur Yalidine pour une commande via le proxy backend.
 * Les identifiants API sont gérés côté serveur (.env : YALIDINE_API_ID, YALIDINE_API_TOKEN).
 * Lancez le serveur proxy avec : npm run server
 */
export async function createParcelOnYalidine(
  order: Order,
): Promise<{ success: true; tracking: string } | { success: false; error: string }> {
  const payload = [orderToParcelPayload(order)]

  try {
    const res = await authFetch('/api/yalidine/parcels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })

    const data = await res.json().catch(() => ({}))

    if (!res.ok) {
      const msg =
        (res.status === 400 && data?.message) ? data.message
          : data?.error ?? data?.message ?? data?.detail ?? (typeof data === 'string' ? data : `Erreur ${res.status}`)
      return { success: false, error: formatYalidineErrorMessage(msg) || `Erreur ${res.status}` }
    }

    // Réponse possible : { "order_id": { "success": true, "tracking": "YAL-..." } }
    const firstKey = order.id
    const result = data?.[firstKey] ?? data?.[0] ?? data
    const tracking =
      result?.tracking ?? result?.tracking_number ?? (Array.isArray(data) ? data[0]?.tracking : null)

    if (tracking) {
      return { success: true, tracking: String(tracking).toUpperCase() }
    }

    return {
      success: false,
      error: formatYalidineErrorMessage(result?.message) || 'Réponse Yalidine sans numéro de suivi',
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (message.includes('Failed to fetch') || message.includes('NetworkError')) {
      return {
        success: false,
        error:
          'Impossible de joindre le proxy. Lancez le serveur avec : npm run server (et définissez YALIDINE_API_ID / YALIDINE_API_TOKEN dans un fichier .env).',
      }
    }
    return { success: false, error: message }
  }
}

const BULK_SIZE = 20

export type BulkSendResult = { order: Order; tracking: string } | { order: Order; error: string }

/**
 * Crée les colis de plusieurs commandes en regroupant les envois (20 commandes par requête)
 * au lieu d'une requête par commande, pour respecter les quotas Yalidine.
 * onSent est appelé après chaque groupe, pour enregistrer les suivis au fur et à mesure.
 */
export async function createParcelsOnYalidine(
  orders: Order[],
  onSent: (order: Order, tracking: string) => Promise<void>,
): Promise<BulkSendResult[]> {
  const results: BulkSendResult[] = []
  let queue = [...orders]

  while (queue.length > 0) {
    const group = queue.slice(0, BULK_SIZE)
    let status = 0
    let data: any = {}
    try {
      const res = await authFetch('/api/yalidine/parcels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(group.map(orderToParcelPayload)),
      })
      status = res.status
      data = await res.json().catch(() => ({}))
    } catch (err) {
      data = { error: err instanceof Error ? err.message : String(err) }
    }

    if (status < 200 || status >= 300) {
      const error =
        formatYalidineErrorMessage(data?.code && data?.message ? data.message : data?.error ?? data?.message) ||
        `Erreur ${status}`
      // Commande refusée à la validation (400) : on l'écarte et on renvoie les autres, rien n'a été créé.
      const rejected =
        status === 400
          ? group.find((o) => o.id === data?.order_id) ??
            group.find((o) => error.split(/[^\w-]+/).includes(o.id))
          : undefined
      if (rejected) {
        results.push({ order: rejected, error })
        queue = queue.filter((o) => o !== rejected)
        continue
      }
      // Quota, panne ou erreur non attribuable : on arrête, insister ne ferait qu'aggraver le blocage.
      results.push(...queue.map((order) => ({ order, error })))
      return results
    }

    for (const [i, order] of group.entries()) {
      const result = data?.[order.id] ?? data?.[i]
      const tracking = result?.tracking ? String(result.tracking).toUpperCase() : ''
      if (!tracking) {
        results.push({
          order,
          error: formatYalidineErrorMessage(result?.message) || 'Réponse Yalidine sans numéro de suivi',
        })
        continue
      }
      try {
        await onSent(order, tracking)
        results.push({ order, tracking })
      } catch {
        results.push({ order, error: `colis créé (${tracking}) mais suivi non enregistré : ne pas renvoyer` })
      }
    }
    queue = queue.slice(group.length)
  }
  return results
}

/** Récupère le statut des colis depuis le proxy (appel API Yalidine). */
export async function getParcelStatuses(
  trackings: string[],
): Promise<{ success: true; statuses: Record<string, string> } | { success: false; error: string }> {
  if (trackings.length === 0) return { success: true, statuses: {} }
  try {
    const q = trackings.map((t) => encodeURIComponent(t.trim())).join(',')
    const res = await authFetch(`/api/yalidine/parcels/status?tracking=${q}`)
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const msg = data?.error ?? data?.message ?? `Erreur ${res.status}`
      return { success: false, error: String(msg) }
    }
    const statuses = data.statuses ?? {}
    return { success: true, statuses }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { success: false, error: message }
  }
}

/** Map statut Yalidine → statut plateforme */
function yalidineStatusToOrderStatus(yalidineStatus: string): Order['status'] | null {
  const s = yalidineStatus.toLowerCase().trim()
  if (/livr[eé]/.test(s) || s === 'delivered') return 'livre'
  if (/retour/.test(s) || s === 'returned' || s === 'retourne' || s === 'retournee') return 'retourne'
  if (/annul/.test(s) || s === 'cancelled' || s === 'canceled' || s === 'refuse') return 'cancelled'
  return null
}

/**
 * Synchronise les commandes avec les statuts Yalidine (livré, retourné, annulé).
 * Met à jour le localStorage pour chaque commande ayant un suivi Yalidine dont le statut a changé.
 * @returns nombre de commandes mises à jour, ou message d'erreur
 */
export async function syncOrdersWithYalidine(): Promise<
  { success: true; updated: number } | { success: false; error: string }
> {
  const orders = await getOrders()
  const withTracking = orders.filter((o) => o.yalidineTracking?.trim())
  if (withTracking.length === 0) return { success: true, updated: 0 }

  const result = await getParcelStatuses(
    withTracking.map((o) => o.yalidineTracking!).filter(Boolean),
  )
  if (!result.success) return result

  const statuses = result.statuses
  let updated = 0
  for (const order of withTracking) {
    const tracking = order.yalidineTracking!.trim().toUpperCase()
    const yStatus = statuses[tracking] ?? statuses[order.yalidineTracking!]
    if (!yStatus) continue
    const newStatus = yalidineStatusToOrderStatus(yStatus)
    if (!newStatus || newStatus === order.status) continue
    await setOrderStatus(order.id, newStatus)
    updated++
  }
  return { success: true, updated }
}
