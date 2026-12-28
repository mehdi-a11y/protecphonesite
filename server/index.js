/**
 * Proxy backend pour l'API Yalidine (contourne CORS).
 * Les identifiants sont lus depuis les variables d'environnement.
 *
 * Démarrage : depuis la racine du projet :
 *   npm run server
 * ou avec les variables :
 *   set YALIDINE_API_ID=xxx && set YALIDINE_API_TOKEN=yyy && node server/index.js
 *
 * .env à la racine (optionnel) : YALIDINE_API_ID=... et YALIDINE_API_TOKEN=...
 */

import express from 'express'
import cors from 'cors'
import compression from 'compression'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { readFileSync, existsSync } from 'fs'
import { loginHandler, requireAdmin, requireStaff } from './auth.js'
import { notifyTeam, notifyTeamMessage } from './notify.js'
import {
  initDb,
  dbGetOrders,
  dbSaveOrder,
  dbGetRecentOrders,
  dbGetOrderById,
  dbSetOrderStatus,
  dbSetOrderAchatDone,
  dbSetOrderDepotDone,
  dbSetOrderChangeRequested,
  dbRequestOrderChange,
  dbDecrementStockForOrder,
  dbIncrementStockForOrder,
  dbSetOrderVariantsStockDecremented,
  dbSetOrderConfirmedCategory,
  getOrderCategoryAtConfirm,
  dbUpdateOrderYalidine,
  dbDeleteOrder,
  dbFindOrderByYalidineTracking,
  dbFindOrderById,
  dbGetProducts,
  dbGetProductsLight,
  dbGetProductLight,
  dbGetProductById,
  dbGetProductImageSource,
  dbSaveProducts,
  dbSaveProduct,
  dbDeleteProduct,
  dbGetDeliveryPrices,
  dbSaveDeliveryPrices,
  dbGetLandingPages,
  dbGetLandingBySlug,
  dbSaveLanding,
  dbDeleteLanding,
  dbUpdateLanding,
  dbGetCollections,
  dbGetCollectionBySlug,
  dbSaveCollection,
  dbDeleteCollection,
} from './db.js'
import { getBureauxByWilaya, getCommuneByStopdeskId } from './yalidine-bureaux.js'
import { createYalidineClient, createCache, YalidineUnavailableError } from './yalidine-client.js'
import { sendOrderConfirmationWhatsApp, normalizePhoneToE164 } from './whatsapp.js'
import { sendNewOrderNotificationToConfirmateurs, sendOrderChangeRequestToConfirmateurs, isEmailConfigured, sendTestEmail } from './email.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '..')

// Charger .env manuellement si présent
function loadEnv() {
  const envPath = join(root, '.env')
  if (!existsSync(envPath)) return
  const content = readFileSync(envPath, 'utf-8').replace(/\r\n/g, '\n')
  for (const line of content.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '')
    if (val) process.env[key] = val
  }
}
loadEnv()

const app = express()
app.use(compression())
app.use(cors())
// Limite très élevée pour l'enregistrement des produits avec photos en base64 (compressées côté client)
app.use(express.json({ limit: '100mb' }))
app.use(express.urlencoded({ extended: true, limit: '100mb' }))

// --- Authentification admin / confirmateur (voir server/auth.js) ---
app.post('/api/auth/login', loginHandler)

// Surchargeable uniquement pour les tests (fausse API locale)
const YALIDINE_API_BASE = process.env.YALIDINE_API_BASE || 'https://api.yalidine.app/v1/'
const API_ID = process.env.YALIDINE_API_ID || ''
const API_TOKEN = process.env.YALIDINE_API_TOKEN || ''

// Tous les appels à Yalidine passent par ce client (file d'attente + quotas) : ne pas utiliser fetch directement.
const yalidine = createYalidineClient({ baseUrl: YALIDINE_API_BASE, apiId: API_ID, apiToken: API_TOKEN })
const cachedCenters = createCache({ ttlMs: 24 * 60 * 60 * 1000, failureTtlMs: 10 * 60 * 1000 })
const cachedStatuses = createCache({ ttlMs: 2 * 60 * 1000 })

function sendYalidineError(res, err) {
  if (err instanceof YalidineUnavailableError) {
    res.setHeader('Retry-After', String(err.retryAfterSeconds))
    return res.status(err.status).json({ error: err.message, code: err.code })
  }
  return res.status(502).json({ error: err.message || 'Erreur lors de l\'appel à Yalidine.' })
}

let sharpInstancePromise = null
function getSharp() {
  if (!sharpInstancePromise) {
    sharpInstancePromise = import('sharp').then((m) => m.default)
  }
  return sharpInstancePromise
}

/** Compresse une image data URL en webp pour alléger la base et accélérer le site. */
async function optimizeImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return dataUrl
  // Déjà optimisée : ne pas ré-encoder à chaque enregistrement (sinon la photo devient floue petit à petit)
  if (dataUrl.startsWith('data:image/webp') && dataUrl.length < 700_000) return dataUrl
  try {
    const comma = dataUrl.indexOf(',')
    if (comma < 0) return dataUrl
    const base64 = dataUrl.slice(comma + 1)
    if (!base64) return dataUrl
    const input = Buffer.from(base64, 'base64')
    const sharp = await getSharp()
    const output = await sharp(input)
      .rotate()
      .resize({ width: 1400, withoutEnlargement: true })
      .webp({ quality: 85, effort: 4 })
      .toBuffer()
    return `data:image/webp;base64,${output.toString('base64')}`
  } catch (_) {
    return dataUrl
  }
}

async function optimizeProductImages(product) {
  if (!product || typeof product !== 'object') return product
  const next = { ...product }
  if (typeof next.photoUrl === 'string' && next.photoUrl.startsWith('data:image/')) {
    next.photoUrl = await optimizeImageDataUrl(next.photoUrl)
  }
  if (Array.isArray(next.photoGallery) && next.photoGallery.length > 0) {
    const optimizedGallery = []
    for (const url of next.photoGallery) {
      optimizedGallery.push(await optimizeImageDataUrl(url))
    }
    next.photoGallery = optimizedGallery
    if ((!next.photoUrl || typeof next.photoUrl !== 'string') && optimizedGallery[0]) {
      next.photoUrl = optimizedGallery[0]
    }
  }
  return next
}

async function optimizeProductsImages(products) {
  const out = []
  for (const p of products) out.push(await optimizeProductImages(p))
  return out
}

// URL renvoyée par la liste allégée pour une image (ex: /api/products/xxx/photo?i=0)
const isProxyImageUrl = (s) => typeof s === 'string' && /\/api\/products\/[^/]+\/photo(\?|$)/.test(s)
const proxyImageIndex = (s) => {
  const m = /[?&]i=(\d+)/.exec(s || '')
  return m ? parseInt(m[1], 10) : null
}

/**
 * Un client qui a chargé la liste allégée renvoie des URLs /api/products/:id/photo au lieu
 * des images base64. On restaure alors les images déjà stockées en base pour ne pas les écraser.
 * Les nouvelles images (data URLs) et les vraies URLs externes sont conservées telles quelles.
 */
async function resolveIncomingProductImages(product) {
  if (!product || typeof product !== 'object' || !product.id) return product
  const galleryHasProxy = Array.isArray(product.photoGallery) && product.photoGallery.some(isProxyImageUrl)
  if (!isProxyImageUrl(product.photoUrl) && !isProxyImageUrl(product.image) && !galleryHasProxy) return product

  const existing = await dbGetProductById(product.id)
  const existingGallery = existing
    ? (Array.isArray(existing.photoGallery) && existing.photoGallery.length
        ? existing.photoGallery
        : (existing.photoUrl ? [existing.photoUrl] : []))
    : []
  const next = { ...product }
  if (isProxyImageUrl(next.photoUrl)) {
    // ?i=N = photo N de la galerie (ex. photo de galerie choisie comme principale dans l'admin)
    const idx = proxyImageIndex(next.photoUrl)
    next.photoUrl = (idx != null && existingGallery[idx] != null) ? existingGallery[idx] : (existing?.photoUrl || existingGallery[0] || '')
  }
  if (isProxyImageUrl(next.image)) next.image = existing?.image || ''
  if (Array.isArray(next.photoGallery)) {
    next.photoGallery = next.photoGallery
      .map((s) => {
        if (!isProxyImageUrl(s)) return s
        const idx = proxyImageIndex(s)
        return (idx != null && existingGallery[idx] != null) ? existingGallery[idx] : (existing?.photoUrl || existingGallery[0] || '')
      })
      .filter(Boolean)
  }
  return next
}

// Nom de wilaya (français) → code pour appeler l'API Yalidine (centers par wilaya_id)
const WILAYA_NAME_TO_CODE = {
  Adrar: '01', Chlef: '02', Laghouat: '03', 'Oum El Bouaghi': '04', Batna: '05', 'Béjaïa': '06',
  Biskra: '07', Béchar: '08', Blida: '09', Bouira: '10', Tamanrasset: '11', Tébessa: '12',
  Tlemcen: '13', Tiaret: '14', 'Tizi Ouzou': '15', Alger: '16', Djelfa: '17', Jijel: '18',
  Sétif: '19', Saïda: '20', Skikda: '21', 'Sidi Bel Abbès': '22', Annaba: '23', Guelma: '24',
  Constantine: '25', Médéa: '26', Mostaganem: '27', "M'Sila": '28', Mascara: '29', Ouargla: '30',
  Oran: '31', 'El Bayadh': '32', Illizi: '33', 'Bordj Bou Arréridj': '34', Boumerdès: '35',
  'El Tarf': '36', Tindouf: '37', Tissemsilt: '38', 'El Oued': '39', Khenchela: '40',
  'Souk Ahras': '41', Tipaza: '42', Mila: '43', 'Aïn Defla': '44', 'Naâma': '45',
  "Aïn Témouchent": '46', Ghardaïa: '47', Relizane: '48', "El M'Ghair": '49', 'El Meniaa': '50',
  'Ouled Djellal': '51', 'Bordj Badji Mokhtar': '52', 'Béni Abbès': '53', Timimoun: '54',
  Touggourt: '55', Djanet: '56', 'In Salah': '57', 'In Guezzam': '58',
}

/** Liste des noms de communes valides pour une wilaya (1-58), utilisée pour valider to_commune_name. */
async function getCommuneNamesForWilaya(wilayaNum) {
  let names = COMMUNES_FALLBACK[wilayaNum] ? [...COMMUNES_FALLBACK[wilayaNum]] : []
  if (names.length === 0) {
    try {
      const leblad = (await import('@dzcode-io/leblad')).default
      const baladyiats = leblad.getBaladyiatsForWilaya(wilayaNum) || []
      names = baladyiats.map((b) => (b.name != null ? String(b.name).trim() : '')).filter(Boolean)
    } catch (_) {}
  }
  return names
}

/** Retourne un nom de commune valide pour la wilaya (pour to_commune_name Yalidine). */
async function getDefaultCommuneForWilaya(wilayaName) {
  const code = WILAYA_NAME_TO_CODE[wilayaName] || null
  if (!code) return wilayaName || 'Alger'
  const wilayaNum = parseInt(code, 10)
  if (Number.isNaN(wilayaNum) || wilayaNum < 1 || wilayaNum > 58) return wilayaName || 'Alger'
  const names = await getCommuneNamesForWilaya(wilayaNum)
  return names[0] || wilayaName || 'Alger'
}

/** Vérifie qu'un nom de commune fait bien partie des communes connues pour la wilaya. */
async function isValidCommuneForWilaya(communeName, wilayaNum) {
  if (!communeName) return false
  const names = await getCommuneNamesForWilaya(wilayaNum)
  if (names.length === 0) return true // liste indisponible : ne pas bloquer
  const normalized = communeName.trim().toLowerCase()
  return names.some((n) => n.trim().toLowerCase() === normalized)
}

/** Bureaux Yalidine d'une wilaya (gardés 24 h). Retourne [] si l'API est indisponible. */
async function getYalidineCenters(wilayaCode) {
  const wilayaId = Number(wilayaCode)
  if (!API_ID || !API_TOKEN || !Number.isInteger(wilayaId) || wilayaId < 1 || wilayaId > 58) return []
  try {
    return await cachedCenters(wilayaId, async () => {
      const { ok, status, data } = await yalidine.request('centers/', {
        query: { wilaya_id: wilayaId },
        maxWaitMs: 5000,
        timeoutMs: 8000,
      })
      if (!ok) throw new Error(`centers: HTTP ${status}`)
      const list = Array.isArray(data) ? data : (data.data ?? data.centers ?? [])
      return Array.isArray(list) ? list : []
    })
  } catch (e) {
    console.warn('[Yalidine centers]', e.message)
    return []
  }
}

async function fetchYalidineCentersForWilaya(wilayaCode) {
  const list = await getYalidineCenters(wilayaCode)
  return list.map((s) => Number(s.id ?? s.center_id ?? s.stopdesk_id)).filter((n) => !Number.isNaN(n))
}

app.post('/api/yalidine/parcels', requireStaff, async (req, res) => {
  if (!API_ID || !API_TOKEN) {
    return res.status(500).json({
      error: 'YALIDINE_API_ID et YALIDINE_API_TOKEN doivent être définis (fichier .env ou variables d\'environnement).',
    })
  }

  const parcels = req.body
  if (!Array.isArray(parcels) || parcels.length === 0) {
    return res.status(400).json({ error: 'Body doit être un tableau de colis.' })
  }

  // Colis bureau : exiger stopdesk_id, puis valider contre l'API Yalidine si disponible
  for (const parcel of parcels) {
    const isStopdesk = parcel.is_stopdesk === true
    if (isStopdesk) {
      const stopdeskId = parcel.stopdesk_id != null ? Number(parcel.stopdesk_id) : null
      if (stopdeskId == null || Number.isNaN(stopdeskId)) {
        return res.status(400).json({
          error: 'Commande bureau Yalidine sans bureau choisi (stopdesk_id manquant).',
          code: 'MISSING_STOPDESK_ID',
          order_id: parcel.order_id,
        })
      }
      const wilayaName = (parcel.to_wilaya_name || '').toString().trim()
      const wilayaCode = WILAYA_NAME_TO_CODE[wilayaName] || null
      if (!wilayaCode) {
        return res.status(400).json({
          error: 'Wilaya manquante ou invalide pour la commande bureau.',
          order_id: parcel.order_id,
        })
      }
      const validIds = await fetchYalidineCentersForWilaya(wilayaCode)
      if (validIds.length > 0 && !validIds.includes(stopdeskId)) {
        return res.status(400).json({
          error: 'Unknown stopdesk_id value in the order_id ' + (parcel.order_id || '') + '. Please check the acceptable stop-desk ids using the Centers Endpoint (see the docs)',
          code: 'INVALID_STOPDESK_ID',
          order_id: parcel.order_id,
          stopdesk_id: stopdeskId,
          message: 'Le bureau choisi n\'est pas reconnu par Yalidine pour cette wilaya. Passez la commande en livraison à domicile ou demandez au client de repasser commande en choisissant un bureau dans la liste à jour.',
        })
      }
    }
  }

  // Normaliser les payloads : stopdesk_id en entier, to_commune_name = commune du bureau si is_stopdesk
  const normalizedParcels = []
  for (const p of parcels) {
    const out = { ...p }
    if (out.is_stopdesk === true && out.stopdesk_id != null) {
      out.stopdesk_id = parseInt(out.stopdesk_id, 10)
      if (Number.isNaN(out.stopdesk_id)) delete out.stopdesk_id
    }
    const wilayaName = (out.to_wilaya_name || '').toString().trim()
    let communeName = (out.to_commune_name || '').toString().trim()
    // Pour livraison bureau : utiliser la commune du bureau (API ou liste statique) pour éviter l'erreur stopdesk_id / to_commune_name
    if (out.is_stopdesk === true && out.stopdesk_id != null) {
      const bureauCommune = getCommuneByStopdeskId(out.stopdesk_id)
      if (bureauCommune) {
        out.to_commune_name = bureauCommune
        communeName = bureauCommune
      }
    }
    const wilayaCode = WILAYA_NAME_TO_CODE[wilayaName] || null
    const wilayaNum = wilayaCode ? parseInt(wilayaCode, 10) : null
    const communeValid = wilayaNum ? await isValidCommuneForWilaya(communeName, wilayaNum) : false
    if (!communeName || communeName === wilayaName || !communeValid) {
      out.to_commune_name = await getDefaultCommuneForWilaya(wilayaName)
    }
    normalizedParcels.push(out)
  }

  try {
    const { status, data } = await yalidine.request('parcels/', {
      method: 'POST',
      body: normalizedParcels,
      maxWaitMs: 20_000,
      timeoutMs: 35_000,
    })
    res.status(status).json(data)
  } catch (err) {
    if (err.name === 'TimeoutError') {
      // Le colis a pu être créé malgré l'absence de réponse : ne surtout pas renvoyer automatiquement.
      return res.status(504).json({
        error: 'Yalidine n\'a pas répondu à temps. Vérifiez dans votre espace Yalidine si le colis existe avant de le renvoyer.',
        code: 'YALIDINE_TIMEOUT',
      })
    }
    sendYalidineError(res, err)
  }
})

// Liste des bureaux Yalidine (stop desks) par wilaya — API Yalidine + liste statique en secours
// ?only_from_api=1 : ne renvoyer que les bureaux de l'API (pas le fallback), pour éviter des stopdesk_id invalides à l'envoi
app.get('/api/yalidine/stopdesks', async (req, res) => {
  let wilaya = (req.query.wilaya || req.query.wilaya_id || '').toString().trim()
  if (wilaya && wilaya.length === 1) wilaya = '0' + wilaya
  const onlyFromApi = String(req.query.only_from_api || req.query.onlyFromApi || '').toLowerCase() === '1' || req.query.only_from_api === 'true'

  const normalize = (data, wilayaParam) => {
    const list = Array.isArray(data) ? data : (data.data ?? data.stopdesks ?? data.centers ?? [])
    return list.map((s) => ({
      id: s.id ?? s.stopdesk_id ?? s.center_id,
      name: s.name ?? s.stopdesk_name ?? s.center_name ?? s.address ?? String(s.id ?? ''),
      address: s.address ?? s.adresse ?? '',
      wilaya: s.wilaya ?? s.wilaya_name ?? wilayaParam ?? '',
      commune: (s.commune ?? s.commune_name ?? s.commune_name_ar ?? '').toString().trim() || undefined,
    })).filter((s) => s.id != null)
  }

  const fromApi = normalize(await getYalidineCenters(wilaya), wilaya)
  if (fromApi.length > 0) return res.json({ stopdesks: fromApi })

  // Liste statique : toujours utilisée si l'API n'a rien renvoyé (même avec only_from_api=1), pour que le client puisse toujours choisir un bureau
  let stopdesks = []
  try {
    stopdesks = getBureauxByWilaya(wilaya).map((s) => ({
      id: s.id,
      name: s.name,
      address: s.address ?? '',
      wilaya: s.wilaya ?? wilaya ?? '',
      commune: s.commune ?? undefined,
    }))
  } catch (e) {
    console.warn('[Yalidine stopdesks]', e.message)
  }
  return res.json({ stopdesks })
})

// Récupérer le statut de colis (pour synchronisation livré / retourné / annulé)
app.get('/api/yalidine/parcels/status', requireStaff, async (req, res) => {
  if (!API_ID || !API_TOKEN) {
    return res.status(500).json({
      error: 'YALIDINE_API_ID et YALIDINE_API_TOKEN doivent être définis.',
    })
  }
  const tracking = req.query.tracking
  const trackings = typeof tracking === 'string' ? tracking.split(',').map((t) => t.trim()).filter(Boolean) : []
  if (trackings.length === 0) {
    return res.json({ statuses: {} })
  }

  try {
    const key = [...trackings].sort().join(',')
    const { ok, status, data } = await cachedStatuses(key, () =>
      yalidine.request('parcels/', { query: { tracking: trackings.join(',') } }))
    if (!ok) {
      return res.status(status).json(data)
    }

    // Normaliser la réponse : Yalidine peut renvoyer { data: [...] }, [ ... ], ou { "YAL-xxx": { status: "Livré" } }
    const list = Array.isArray(data) ? data : (data.data ?? data.parcels ?? [])
    const statuses = {}
    if (Array.isArray(list)) {
      for (const p of list) {
        const t = (p.tracking ?? p.tracking_number ?? p.id ?? '').toString().trim().toUpperCase()
        const s = (p.status ?? p.state ?? p.etat ?? '').toString().trim()
        if (t) statuses[t] = s
      }
    } else if (data && typeof data === 'object') {
      for (const [key, val] of Object.entries(data)) {
        if (key === 'data' || key === 'parcels') continue
        const t = key.toString().trim().toUpperCase()
        const s = val && typeof val === 'object' ? (val.status ?? val.state ?? val.etat ?? '').toString().trim() : String(val || '').trim()
        if (t) statuses[t] = s
      }
    }
    res.json({ statuses })
  } catch (err) {
    sendYalidineError(res, err)
  }
})

// Webhook Yalidine — validation CRC : GET avec subscribe + crc_token → répondre avec la valeur du crc_token
function getCrcFromRequest(req) {
  const q = req.query || {}
  const body = req.body || {}
  const subscribe = q.subscribe ?? q.Subscribe ?? body.subscribe ?? body.Subscribe
  const crcToken = q.crc_token ?? q['crc_token'] ?? q.Crc_Token ?? body.crc_token ?? body['crc_token'] ?? body.Crc_Token
  const hasSubscribe = subscribe !== undefined && subscribe !== null
  const crcValue = crcToken !== undefined && crcToken !== null ? String(crcToken).trim() : ''
  return { hasSubscribe, crcValue }
}

function sendCrcValidation(res, crcValue) {
  res.status(200)
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate')
  res.set('Content-Type', 'text/plain')
  res.send(crcValue)
}

app.get('/api/yalidine/webhook', (req, res) => {
  const { hasSubscribe, crcValue } = getCrcFromRequest(req)
  if (crcValue) {
    return sendCrcValidation(res, crcValue)
  }
  res.status(200).send('OK')
})

app.get('/api/yalidine/webhook/', (req, res) => {
  const { crcValue } = getCrcFromRequest(req)
  if (crcValue) return sendCrcValidation(res, crcValue)
  res.status(200).send('OK')
})

app.post('/api/yalidine/webhook', async (req, res) => {
  const { hasSubscribe, crcValue } = getCrcFromRequest(req)
  if (crcValue) {
    return sendCrcValidation(res, crcValue)
  }
  res.status(200).send('OK')
  const body = req.body || {}
  const type = body.type
  const events = body.events || []
  if (type === 'parcel_status_updated' && Array.isArray(events)) {
    for (const ev of events) {
      const data = ev.data || {}
      const tracking = (data.tracking ?? data.tracking_number ?? '').toString().trim()
      const status = (data.status ?? data.state ?? '').toString().trim().toLowerCase()
      if (!tracking) continue
      try {
        const order = await dbFindOrderByYalidineTracking(tracking)
        if (!order) continue
        let next = null
        if (/livr[eé]|delivered/.test(status)) next = 'livre'
        else if (/retour|return/.test(status)) next = 'retourne'
        else if (/annul|cancel|refus/.test(status)) next = 'cancelled'
        if (next) {
          const previous = order.status
          await dbSetOrderStatus(order.id, next)
          if (previous !== next) notifyOrder(next, order, 'Yalidine')
        }
      } catch (e) {
        console.warn('[Yalidine webhook]', e.message)
      }
    }
  }
  if (type || events.length) {
    console.log('[Yalidine webhook]', type, events.length, 'event(s)')
  }
})

// --- Intégration n8n ---
// Routes protégées par l'en-tête X-Api-Key = N8N_LOOKUP_KEY. Sans cette variable, elles sont désactivées.
function requireN8nKey(req, res, next) {
  const key = (process.env.N8N_LOOKUP_KEY || '').trim()
  if (!key) return res.status(503).json({ error: 'N8N_LOOKUP_KEY non configurée' })
  if ((req.get('x-api-key') || '').trim() !== key) return res.status(401).json({ error: 'Non autorisé' })
  next()
}

// Contact client d'un colis (l'API Yalidine masque le téléphone)
app.get('/api/n8n/parcel-contact', requireN8nKey, async (req, res) => {
  const tracking = String(req.query.tracking || '').trim()
  const orderId = String(req.query.order_id || '').trim()
  if (!tracking && !orderId) return res.status(400).json({ error: 'tracking ou order_id requis' })
  try {
    const order = (tracking && await dbFindOrderByYalidineTracking(tracking)) || (orderId && await dbFindOrderById(orderId))
    if (!order) return res.status(404).json({ error: 'Commande introuvable' })
    res.json({
      order_id: order.id,
      tracking: order.yalidineTracking || tracking || null,
      customer_name: order.customerName || '',
      phone: normalizePhoneToE164(order.phone) || '',
      wilaya: order.wilaya || '',
    })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// Réponse du client au WhatsApp de confirmation : { order_id, action: 'confirm' | 'callback' }.
// N'agit que sur une commande encore en attente (jamais sur une commande déjà confirmée, expédiée ou annulée).
app.post('/api/n8n/order-reply', requireN8nKey, async (req, res) => {
  const orderId = String(req.body?.order_id || '').trim()
  const action = String(req.body?.action || '').trim()
  if (!orderId || !['confirm', 'callback'].includes(action)) {
    return res.status(400).json({ error: 'order_id et action (confirm | callback) requis' })
  }
  try {
    const order = await dbFindOrderById(orderId)
    if (!order) return res.status(404).json({ error: 'Commande introuvable' })
    if (!PENDING_STATUSES.includes(order.status)) {
      return res.json({ ok: true, changed: false, status: order.status })
    }
    if (action === 'confirm') {
      await confirmOrderWithStock(order)
      await dbSetOrderStatus(order.id, 'confirmed')
    } else {
      await dbSetOrderStatus(order.id, 'callback')
    }
    const status = action === 'confirm' ? 'confirmed' : 'callback'
    console.log('[n8n] Commande', order.id, '→', status, '(réponse WhatsApp du client)')
    notifyOrder(status, order, 'le client (WhatsApp)')
    res.json({ ok: true, changed: true, status })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// Prévient n8n d'une nouvelle commande pour qu'il envoie le WhatsApp de confirmation au client.
// Activé si N8N_NEW_ORDER_WEBHOOK_URL et N8N_LOOKUP_KEY sont définies.
// 'iphone-13-pro-max' → 'iPhone 13 Pro Max', 's24-ultra' → 'Galaxy S24 Ultra'
function formatPhoneModel(id) {
  if (id === 'standard') return '' // produit général : pas de modèle
  const m = String(id || '').match(/^(iphone|s)-?(.+)$/i)
  if (!m) return id ? String(id) : ''
  const rest = m[2].split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
  return m[1].toLowerCase() === 's' ? `Galaxy S${rest}` : `iPhone ${rest}`
}
const WILAYA_CODE_TO_NAME = Object.fromEntries(Object.entries(WILAYA_NAME_TO_CODE).map(([name, code]) => [code, name]))

/** Notification équipe (ntfy, voir server/notify.js) pour un événement de commande. */
function notifyOrder(event, order, source) {
  notifyTeam(event, order, { wilayaName: WILAYA_CODE_TO_NAME[order.wilaya] || order.wilaya, source })
}

/** Résumé d'une commande pour n8n (message WhatsApp de confirmation). */
function orderToN8nPayload(order) {
  return {
    order_id: order.id,
    confirmation_code: order.confirmationCode || '',
    customer_name: order.customerName || '',
    phone: (normalizePhoneToE164(order.phone) || '').replace(/\D/g, ''),
    wilaya: WILAYA_CODE_TO_NAME[order.wilaya] || order.wilaya || '',
    delivery_type: order.deliveryType || '',
    total: order.total ?? null,
    items: (order.items || []).map((it) => {
      const name = it?.antichoc?.name || 'Article'
      const model = formatPhoneModel(it?.selectedPhoneId)
      return model ? `${name} (${model})` : name
    }),
    status: order.status,
    created_at: order.createdAt,
  }
}

async function notifyN8nNewOrder(order) {
  const url = (process.env.N8N_NEW_ORDER_WEBHOOK_URL || '').trim()
  const key = (process.env.N8N_LOOKUP_KEY || '').trim()
  if (!url || !key) return
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': key },
    body: JSON.stringify(orderToN8nPayload(order)),
    signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) throw new Error(`n8n a répondu ${res.status}`)
}

// Notification libre pour l'équipe (ex. bilan quotidien de la relance) : { title, message }.
// Le canal ntfy reste un secret du serveur (NTFY_TOPIC) : n8n n'a pas besoin de le connaître.
app.post('/api/n8n/team-notify', requireN8nKey, async (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 120)
  const message = String(req.body?.message || '').slice(0, 2000)
  if (!title) return res.status(400).json({ error: 'title requis' })
  if (!(process.env.NTFY_TOPIC || '').trim()) return res.status(503).json({ error: 'NTFY_TOPIC non configurée' })
  const ok = await notifyTeamMessage({ title, message })
  res.status(ok ? 200 : 502).json({ ok })
})

// Statistiques WhatsApp d'une journée pour la page admin (calculées par n8n à partir de ses tables).
// URL : N8N_STATS_WEBHOOK_URL, sinon déduite du domaine de N8N_NEW_ORDER_WEBHOOK_URL.
function n8nStatsUrl() {
  const explicit = (process.env.N8N_STATS_WEBHOOK_URL || '').trim()
  if (explicit) return explicit
  const base = (process.env.N8N_NEW_ORDER_WEBHOOK_URL || '').trim()
  if (!base) return ''
  try {
    return new URL('/webhook/whatsapp-stats-k7d2m9', base).toString()
  } catch {
    return ''
  }
}

app.get('/api/admin/whatsapp-stats', requireAdmin, async (req, res) => {
  const url = n8nStatsUrl()
  const key = (process.env.N8N_LOOKUP_KEY || '').trim()
  if (!url || !key) return res.status(503).json({ error: 'n8n non configuré (N8N_NEW_ORDER_WEBHOOK_URL / N8N_LOOKUP_KEY)' })
  const jour = String(req.query.jour || '')
  const target = new URL(url)
  if (/^\d{4}-\d{2}-\d{2}$/.test(jour)) target.searchParams.set('jour', jour)
  try {
    const r = await fetch(target, { headers: { 'X-Api-Key': key }, signal: AbortSignal.timeout(20000) })
    if (!r.ok) return res.status(502).json({ error: `n8n a répondu ${r.status}` })
    res.json(await r.json())
  } catch (e) {
    res.status(502).json({ error: 'n8n injoignable : ' + e.message })
  }
})

// Commandes en attente à relancer par WhatsApp : ?statuses=tentative1,tentative2 (défaut).
// Une seule commande par numéro (la plus récente) ; seuls les mobiles algériens (05/06/07) sont gardés.
app.get('/api/n8n/pending-orders', requireN8nKey, async (req, res) => {
  const statuses = String(req.query.statuses || 'tentative1,tentative2').split(',').map((x) => x.trim()).filter(Boolean)
  if (statuses.some((st) => !PENDING_STATUSES.includes(st))) {
    return res.status(400).json({ error: 'statuses doit contenir uniquement : ' + PENDING_STATUSES.join(', ') })
  }
  try {
    const orders = (await dbGetOrders())
      .filter((o) => statuses.includes(o.status))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    const seenPhones = new Set()
    const out = []
    for (const o of orders) {
      const p = orderToN8nPayload(o)
      if (!/^213[567]\d{8}$/.test(p.phone) || seenPhones.has(p.phone)) continue
      seenPhones.add(p.phone)
      out.push(p)
    }
    res.json(out)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Webhook WhatsApp (réponse du client : confirmation de commande) ---
const PENDING_STATUSES = ['none', 'tentative1', 'tentative2', 'tentative3', 'callback']

/** Passage en « confirmée » : fige la catégorie (dépôt / achats / bloquées) et décrémente le stock. */
async function confirmOrderWithStock(order) {
  const products = await dbGetProducts()
  const category = getOrderCategoryAtConfirm(order, products)
  const { decrementedKeys } = await dbDecrementStockForOrder(order)
  await dbSetOrderVariantsStockDecremented(order.id, decrementedKeys)
  await dbSetOrderConfirmedCategory(order.id, category)
}
const CONFIRM_LIST_IDS = ['received', 'ok', 'confirm', 'confirmed', 'تم الاستلام']

app.post('/api/whatsapp/webhook', async (req, res) => {
  res.type('text/xml')
  try {
    const fromRaw = req.body.From || req.body.from
    const body = (req.body.Body || req.body.body || '').trim()
    const buttonPayload = (req.body.ButtonPayload || req.body.button_payload || '').trim().toLowerCase()
    const buttonText = (req.body.ButtonText || req.body.button_text || '').trim()

    const fromNormalized = fromRaw ? normalizePhoneToE164(String(fromRaw).replace(/^whatsapp:/i, '')) : null
    if (!fromNormalized) {
      return res.status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>')
    }

    const isConfirm = CONFIRM_LIST_IDS.some((id) => buttonPayload === id || body === id) ||
      /تم الاستلام|استلام|حسنا|ok|confirm/i.test(body) ||
      /تم الاستلام|استلام|حسنا|ok|confirm/i.test(buttonText)

    if (!isConfirm) {
      return res.status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>')
    }

    const orders = await dbGetOrders()
    const order = orders
      .filter((o) => PENDING_STATUSES.includes(o.status))
      .filter((o) => normalizePhoneToE164(o.phone) === fromNormalized)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0]

    if (order) {
      await confirmOrderWithStock(order)
      await dbSetOrderStatus(order.id, 'confirmed')
      console.log('[WhatsApp webhook] Commande', order.id, 'confirmée par le client (réponse liste)')
      notifyOrder('confirmed', order, 'le client (WhatsApp)')
    }

    res.status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>')
  } catch (e) {
    console.error('[WhatsApp webhook]', e.message)
    res.status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>')
  }
})

// --- API base de données partagée ---

// Les articles d'une commande embarquent une copie du produit (item.antichoc) avec ses images
// base64 : sur des centaines de commandes ça fait des dizaines de Mo inutiles. On ne garde que
// les champs utiles à l'affichage / au traitement (nom, prix, id, compatibilité, variantes).
function slimOrderItemAntichoc(a) {
  if (!a || typeof a !== 'object') return a
  const image = typeof a.image === 'string' && a.image.startsWith('data:') ? '' : a.image
  // On garde seulement les noms des motifs (libellés des commandes), pas le reste de la landing
  const designs = Array.isArray(a.landing?.designs) ? a.landing.designs : null
  return { ...a, image, photoUrl: '', photoGallery: undefined, landing: designs?.length ? { designs } : undefined }
}
function slimOrderItems(items) {
  if (!Array.isArray(items)) return []
  return items.map((it) =>
    it && typeof it === 'object' && it.antichoc
      ? { ...it, antichoc: slimOrderItemAntichoc(it.antichoc) }
      : it,
  )
}

function orderToApi(o) {
  return {
    id: o.id,
    customerName: o.customerName,
    phone: o.phone,
    address: o.address,
    wilaya: o.wilaya,
    deliveryType: o.deliveryType,
    deliveryPrice: o.deliveryPrice,
    items: slimOrderItems(o.items),
    total: o.total,
    status: o.status,
    createdAt: o.createdAt,
    confirmationCode: o.confirmationCode,
    yalidineTracking: o.yalidineTracking,
    yalidineSentAt: o.yalidineSentAt,
    yalidineStopdeskId: o.yalidineStopdeskId,
    yalidineStopdeskName: o.yalidineStopdeskName,
    achatFournisseurDone: o.achatFournisseurDone === true,
    depotExpedieDone: o.depotExpedieDone === true,
    changeRequestedByAdmin: o.changeRequestedByAdmin === true,
    changeRequestedReason: o.changeRequestedReason || undefined,
    colisExpedie: o.colisExpedie === true,
    confirmedOrderCategory: o.confirmedOrderCategory || undefined,
  }
}

function apiToOrder(a) {
  return {
    id: a.id,
    customerName: a.customerName,
    phone: a.phone,
    address: a.address,
    wilaya: a.wilaya,
    deliveryType: a.deliveryType,
    deliveryPrice: a.deliveryPrice,
    // On ne stocke pas les images base64 dans les commandes (elles vivent dans la table products)
    items: slimOrderItems(a.items || []),
    total: a.total,
    status: a.status,
    createdAt: a.createdAt,
    confirmationCode: a.confirmationCode,
    yalidineTracking: a.yalidineTracking,
    yalidineSentAt: a.yalidineSentAt,
    yalidineStopdeskId: a.yalidineStopdeskId,
    yalidineStopdeskName: a.yalidineStopdeskName,
    achatFournisseurDone: a.achatFournisseurDone === true,
    depotExpedieDone: a.depotExpedieDone === true,
    changeRequestedByAdmin: a.changeRequestedByAdmin === true,
    changeRequestedReason: a.changeRequestedReason || undefined,
    colisExpedie: a.colisExpedie === true,
    confirmedOrderCategory: a.confirmedOrderCategory === 'depot' || a.confirmedOrderCategory === 'achats' || a.confirmedOrderCategory === 'bloquees' ? a.confirmedOrderCategory : undefined,
  }
}

app.get('/api/orders', requireStaff, async (_req, res) => {
  try {
    const orders = await dbGetOrders()
    res.json(orders.map(orderToApi))
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.get('/api/whatsapp/check', requireAdmin, (_req, res) => {
  const sid = !!process.env.TWILIO_ACCOUNT_SID
  const token = !!process.env.TWILIO_AUTH_TOKEN
  const from = !!process.env.TWILIO_WHATSAPP_FROM
  const contentSid = !!process.env.TWILIO_WHATSAPP_CONTENT_SID
  res.json({
    configured: !!(sid && token && from),
    hasAccountSid: sid,
    hasAuthToken: token,
    hasFrom: from,
    hasContentSid: contentSid,
  })
})

// Diagnostic et test des notifications email confirmateur
app.get('/api/email/check', requireAdmin, (_req, res) => {
  const configured = isEmailConfigured()
  const useResend = !!(process.env.RESEND_API_KEY || '').trim()
  const to = (process.env.CONFIRMATEUR_EMAILS || 'protecphonedz@gmail.com')
    .split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean)
  const message = configured
    ? (useResend ? 'Resend configuré. ' : 'SMTP configuré. ') + 'Les confirmateurs recevront un email à chaque nouvelle commande.'
    : 'Email non configuré. Ajoutez RESEND_API_KEY (recommandé sur Render) ou SMTP_HOST/SMTP_USER/SMTP_PASS.'
  res.json({ configured, method: useResend ? 'resend' : 'smtp', message, to })
})

app.post('/api/email/test', requireAdmin, async (_req, res) => {
  const result = await sendTestEmail()
  if (result.ok) {
    return res.json({ ok: true, message: 'Email de test envoyé. Vérifiez la boîte des confirmateurs (et les spams).' })
  }
  res.status(500).json({ ok: false, error: result.error, code: result.code })
})

/** Téléphone algérien normalisé (0XXXXXXXXX) pour comparer deux commandes. */
function normalizePhone(p) {
  const digits = String(p || '').replace(/\D/g, '').replace(/^00213|^213/, '0')
  return digits.startsWith('0') ? digits : '0' + digits
}
function samePhone(a, b) {
  const na = normalizePhone(a)
  return na.length >= 10 && na === normalizePhone(b)
}
/** Contenu d'une commande (produits principaux + modèle + couleur), indépendant de l'ordre. */
function orderSignature(o) {
  return (Array.isArray(o.items) ? o.items : [])
    .filter((it) => !it?.isUpsell)
    .map((it) => [it?.antichoc?.id, it?.selectedPhoneId || it?.selectedSamsungId || '', it?.selectedColorId || ''].join('|'))
    .sort()
    .join('#')
}

app.post('/api/orders', async (req, res) => {
  try {
    const a = req.body
    const order = apiToOrder(a)
    if (!order.id || !order.confirmationCode) {
      return res.status(400).json({ error: 'id et confirmationCode requis' })
    }
    // Même envoi reçu deux fois (double clic, réseau lent, nouvel essai) : on renvoie la commande déjà enregistrée
    const sameId = await dbGetOrderById(order.id)
    if (sameId) return res.status(200).json({ ...orderToApi(sameId), duplicate: true })
    // Même client qui recommande exactement la même chose dans les 24 h : pas de 2e commande
    const twin = (await dbGetRecentOrders(24)).find(
      (o) => o.status !== 'cancelled' && samePhone(o.phone, order.phone) && orderSignature(o) === orderSignature(order),
    )
    if (twin) {
      console.log('[Commande] Doublon ignoré', order.id, '→ déjà', twin.id)
      return res.status(200).json({ ...orderToApi(twin), duplicate: true })
    }
    await dbSaveOrder(order)
    notifyN8nNewOrder(order).catch((err) => console.error('[n8n] Notification commande', order.id, 'échouée:', err.message))
    notifyOrder('new', order)
    sendOrderConfirmationWhatsApp(order).then((result) => {
      if (!result.ok) console.error('[WhatsApp]', result.error)
    }).catch((err) => console.error('[WhatsApp]', err))
    sendNewOrderNotificationToConfirmateurs(order).then((result) => {
      if (result.ok) console.log('[Email] Notification commande', order.id, 'envoyée.')
      else console.error('[Email] Notification commande', order.id, 'échouée:', result.error)
    }).catch((err) => console.error('[Email] Exception envoi notification:', err.message || err))
    res.status(201).json(orderToApi(order))
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.patch('/api/orders/:id', requireStaff, async (req, res) => {
  try {
    const { id } = req.params
    const orders = await dbGetOrders()
    const existing = orders.find((o) => o.id === id)
    if (!existing) return res.status(404).json({ error: 'Commande introuvable' })
    const partial = apiToOrder({ ...orderToApi(existing), ...req.body })
    const merged = {
      ...existing,
      customerName: partial.customerName ?? existing.customerName,
      phone: partial.phone ?? existing.phone,
      address: partial.address ?? existing.address,
      wilaya: partial.wilaya ?? existing.wilaya,
      deliveryType: partial.deliveryType ?? existing.deliveryType,
      deliveryPrice: partial.deliveryPrice !== undefined ? partial.deliveryPrice : existing.deliveryPrice,
      total: partial.total !== undefined ? partial.total : existing.total,
      yalidineStopdeskId: partial.yalidineStopdeskId !== undefined ? partial.yalidineStopdeskId : existing.yalidineStopdeskId,
      yalidineStopdeskName: partial.yalidineStopdeskName !== undefined ? partial.yalidineStopdeskName : existing.yalidineStopdeskName,
      items: Array.isArray(partial.items) ? partial.items : existing.items,
      colisExpedie: partial.colisExpedie !== undefined ? partial.colisExpedie : existing.colisExpedie,
    }
    await dbSaveOrder(merged)
    res.status(200).json(orderToApi(merged))
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.patch('/api/orders/:id/status', requireStaff, async (req, res) => {
  try {
    const { id } = req.params
    const { status } = req.body
    if (!status) return res.status(400).json({ error: 'status requis' })
    const orders = await dbGetOrders()
    const order = orders.find((o) => o.id === id)
    const previous = order?.status
    if (order) {
      if (status === 'confirmed' && order.status !== 'confirmed') {
        await confirmOrderWithStock(order)
      } else if (order.status === 'confirmed' && status !== 'confirmed') {
        await dbIncrementStockForOrder(order)
      }
    }
    await dbSetOrderStatus(id, status)
    if (order && previous !== status) {
      const by = req.auth?.role === 'admin' ? "l'admin" : 'le confirmateur'
      if (status === 'confirmed' || status === 'cancelled') notifyOrder(status, order, by)
      else if (status === 'livre' || status === 'retourne') notifyOrder(status, order)
    }
    res.status(200).json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.patch('/api/orders/:id/yalidine', requireStaff, async (req, res) => {
  try {
    const { id } = req.params
    const { tracking, sentAt } = req.body
    if (!tracking || !sentAt) return res.status(400).json({ error: 'tracking et sentAt requis' })
    const order = await dbFindOrderById(id)
    const firstSend = order && !order.yalidineTracking
    await dbUpdateOrderYalidine(id, tracking, sentAt)
    if (firstSend) {
      notifyOrder('expedie', { ...order, yalidineTracking: tracking }, req.auth?.role === 'admin' ? "l'admin" : 'le confirmateur')
    }
    res.status(200).json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.patch('/api/orders/:id/achat-done', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params
    const done = req.body?.done === true
    await dbSetOrderAchatDone(id, done)
    res.status(200).json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.patch('/api/orders/:id/depot-done', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params
    const done = req.body?.done === true
    await dbSetOrderDepotDone(id, done)
    res.status(200).json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/orders/:id/request-change', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params
    const reason = req.body?.reason != null ? String(req.body.reason).trim() : ''
    const orders = await dbGetOrders()
    const order = orders.find((o) => o.id === id)
    if (!order) return res.status(404).json({ error: 'Commande introuvable' })
    if (order.status === 'confirmed') await dbIncrementStockForOrder(order)
    await dbRequestOrderChange(id, reason || undefined)
    const updatedOrders = await dbGetOrders()
    const updatedOrder = updatedOrders.find((o) => o.id === id) || { ...order, status: 'none', changeRequestedByAdmin: true, changeRequestedReason: reason || undefined }
    sendOrderChangeRequestToConfirmateurs(updatedOrder).then((result) => {
      if (!result.ok) console.error('[API] request-change email:', result.error)
    }).catch((err) => console.error('[API] request-change email:', err.message))
    res.status(200).json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.delete('/api/orders/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params
    await dbDeleteOrder(id)
    res.status(200).json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// Liste des produits SANS les images base64 (~350 Ko au lieu de ~26 Mo). ?full=1 renvoie tout (debug).
app.get('/api/products', async (req, res) => {
  try {
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
    const products = req.query.full ? await dbGetProducts() : await dbGetProductsLight()
    res.json(products)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// Un seul produit (version allégée) : évite de charger tout le catalogue sur les pages produit / landing.
app.get('/api/products/:id', async (req, res) => {
  try {
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
    const product = req.query.full ? await dbGetProductById(req.params.id) : await dbGetProductLight(req.params.id)
    if (!product) return res.status(404).json({ error: 'Produit introuvable' })
    res.json(product)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// Image d'un produit : ?i=N = photo N de la galerie, ?src=image = champ image, sinon photo principale.
// Mise en cache "immutable" par le navigateur (les images d'un produit ne changent pas sans nouvel upload).
app.get('/api/products/:id/photo', async (req, res) => {
  try {
    const which = req.query.src === 'image'
      ? { src: 'image' }
      : (req.query.i != null ? { i: parseInt(String(req.query.i), 10) } : undefined)
    const source = await dbGetProductImageSource(req.params.id, which)
    if (!source) return res.status(404).end()
    if (!source.startsWith('data:')) {
      // URL externe : on redirige (le navigateur la mettra en cache selon ses propres en-têtes)
      return res.redirect(302, source)
    }
    const match = /^data:([^;,]+)(;base64)?,([\s\S]*)$/.exec(source)
    if (!match) return res.status(404).end()
    const contentType = match[1] || 'image/webp'
    const buffer = match[2]
      ? Buffer.from(match[3], 'base64')
      : Buffer.from(decodeURIComponent(match[3]), 'utf8')
    res.set('Content-Type', contentType)
    res.set('Cache-Control', 'public, max-age=31536000, immutable')
    res.send(buffer)
  } catch (e) {
    res.status(500).end()
  }
})

app.put('/api/products', requireAdmin, async (req, res) => {
  try {
    const products = Array.isArray(req.body) ? req.body : [req.body]
    if (!products.length) return res.status(400).json({ error: 'products requis' })
    const resolved = []
    for (const p of products) resolved.push(await resolveIncomingProductImages(p))
    const optimizedProducts = await optimizeProductsImages(resolved)
    await dbSaveProducts(optimizedProducts)
    res.json(await dbGetProductsLight())
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// Ajoute ou met à jour un seul produit (upsert direct : évite de réécrire tout le catalogue à chaque sauvegarde)
app.post('/api/products/add', requireAdmin, async (req, res) => {
  try {
    if (!req.body || !req.body.id) return res.status(400).json({ error: 'product avec id requis' })
    const resolved = await resolveIncomingProductImages(req.body)
    const product = await optimizeProductImages(resolved)
    await dbSaveProduct(product)
    res.json(await dbGetProductsLight())
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.delete('/api/products/:id', requireAdmin, async (req, res) => {
  try {
    const id = req.params.id
    if (!id) return res.status(400).json({ error: 'id requis' })
    await dbDeleteProduct(id)
    res.status(204).send()
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.get('/api/delivery-prices', async (_req, res) => {
  try {
    res.set('Cache-Control', 'public, max-age=60')
    const prices = await dbGetDeliveryPrices()
    res.json(prices)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.put('/api/delivery-prices', requireAdmin, async (req, res) => {
  try {
    const prices = req.body
    if (!prices || typeof prices !== 'object') return res.status(400).json({ error: 'body requis' })
    await dbSaveDeliveryPrices(prices)
    res.json(await dbGetDeliveryPrices())
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.get('/api/landing-pages', async (_req, res) => {
  try {
    res.json(await dbGetLandingPages())
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.get('/api/landing-pages/:slug', async (req, res) => {
  try {
    const landing = await dbGetLandingBySlug(req.params.slug)
    if (!landing) return res.status(404).json({ error: 'Landing page introuvable' })
    res.json(landing)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/landing-pages', requireAdmin, async (req, res) => {
  try {
    const { slug, antichocId, title, template } = req.body || {}
    if (!slug || !antichocId || typeof slug !== 'string' || typeof antichocId !== 'string') {
      return res.status(400).json({ error: 'slug et antichocId requis' })
    }
    const cleanSlug = slug.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-_]/g, '')
    if (!cleanSlug) return res.status(400).json({ error: 'slug invalide' })
    await dbSaveLanding({ slug: cleanSlug, antichocId: antichocId.trim(), title: title ? String(title).trim() : null, template })
    res.json(await dbGetLandingBySlug(cleanSlug))
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.patch('/api/landing-pages/:slug', requireAdmin, async (req, res) => {
  try {
    const { slug: newSlug, antichocId, title, template } = req.body || {}
    const updated = await dbUpdateLanding(req.params.slug, {
      slug: newSlug,
      antichocId,
      title,
      template,
    })
    if (!updated) return res.status(404).json({ error: 'Landing page introuvable' })
    res.json(updated)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.delete('/api/landing-pages/:slug', requireAdmin, async (req, res) => {
  try {
    await dbDeleteLanding(req.params.slug)
    res.status(204).send()
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// --- Communes par wilaya (source: leblad / données officielles Algérie, utilisées par Yalidine) ---
// Fallback pour wilayas où leblad ne renvoie pas les baladyiats (ex. Biskra 07)
const COMMUNES_FALLBACK = {
  7: [
    'Aïn Naga', 'Aïn Zaatout', 'Biskra', 'Bordj Ben Azzouz', 'Bouchagroune', 'Branis', 'Chetma',
    'Djemorah', 'El Feidh', 'El Ghrous', 'El Hadjeb', 'El Haouch', 'El Kantara', 'El Mizaraa',
    'El Outaya', 'Foughala', 'Khenguet Sidi Nadji', 'Lichana', 'Lioua', "M'Chouneche", "M'Lili",
    'Mekhadma', 'Oumache', 'Ourlal', 'Sidi Okba', 'Tolga', 'Zeribet El Oued',
  ],
}
app.get('/api/communes', async (req, res) => {
  try {
    const wilaya = (req.query.wilaya || req.query.wilaya_id || '').toString().trim()
    if (!wilaya) return res.json([])
    const code = wilaya.length === 1 ? '0' + wilaya : wilaya
    const wilayaNum = parseInt(code, 10)
    if (Number.isNaN(wilayaNum) || wilayaNum < 1 || wilayaNum > 58) return res.json([])
    let names = COMMUNES_FALLBACK[wilayaNum] ? [...COMMUNES_FALLBACK[wilayaNum]] : []
    if (names.length === 0) {
      try {
        const leblad = (await import('@dzcode-io/leblad')).default
        const baladyiats = leblad.getBaladyiatsForWilaya(wilayaNum) || []
        names = baladyiats.map((b) => (b.name != null ? String(b.name).trim() : '')).filter(Boolean)
      } catch (lebladErr) {
        console.warn('[API communes] leblad', lebladErr.message)
      }
    }
    res.json(names)
  } catch (e) {
    console.warn('[API communes]', e.message)
    res.json([])
  }
})

// --- Collections (1 ou plusieurs landing pages) ---
app.get('/api/collections', async (_req, res) => {
  try {
    res.json(await dbGetCollections())
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.get('/api/collections/:slug', async (req, res) => {
  try {
    const collection = await dbGetCollectionBySlug(req.params.slug)
    if (!collection) return res.status(404).json({ error: 'Collection introuvable' })
    res.json(collection)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/collections', requireAdmin, async (req, res) => {
  try {
    const { slug, name, landingSlugs } = req.body || {}
    if (!slug || typeof slug !== 'string') return res.status(400).json({ error: 'slug requis' })
    const cleanSlug = slug.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-_]/g, '')
    if (!cleanSlug) return res.status(400).json({ error: 'slug invalide' })
    const slugs = Array.isArray(landingSlugs) ? landingSlugs : []
    await dbSaveCollection({ slug: cleanSlug, name: name ? String(name).trim() : '', landingSlugs: slugs })
    res.json(await dbGetCollectionBySlug(cleanSlug))
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.patch('/api/collections/:slug', requireAdmin, async (req, res) => {
  try {
    const existing = await dbGetCollectionBySlug(req.params.slug)
    if (!existing) return res.status(404).json({ error: 'Collection introuvable' })
    const { name, landingSlugs } = req.body || {}
    const name2 = name !== undefined ? String(name).trim() : existing.name
    const slugs = landingSlugs !== undefined ? (Array.isArray(landingSlugs) ? landingSlugs : []) : existing.landingSlugs
    await dbSaveCollection({ slug: existing.slug, name: name2, landingSlugs: slugs })
    res.json(await dbGetCollectionBySlug(existing.slug))
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.delete('/api/collections/:slug', requireAdmin, async (req, res) => {
  try {
    await dbDeleteCollection(req.params.slug)
    res.status(204).send()
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// Servir le frontend (Vite build) et le SPA quand dist/ existe (VPS / production)
const distPath = join(root, 'dist')
const serveFrontend = process.env.NODE_ENV !== 'development' && existsSync(distPath)
if (serveFrontend) {
  app.use(express.static(distPath, {
    setHeaders(res, filePath) {
      const p = filePath.replace(/\\/g, '/')
      // Les assets Vite ont un hash dans leur nom : cache long et immuable.
      if (/\/assets\/.+\.[a-f0-9]{6,}\./i.test(p) || /\/assets\//.test(p)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      } else if (p.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-cache')
      }
    },
  }))
  app.get('*', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache')
    res.sendFile(join(distPath, 'index.html'))
  })
}

const PORT = Number(process.env.PORT) || 3001
;(async () => {
  await initDb()
  app.listen(PORT, () => {
    console.log(serveFrontend ? `Serveur démarré sur le port ${PORT} (front + API)` : `Proxy Yalidine démarré sur http://localhost:${PORT}`)
    if (!API_ID || !API_TOKEN) {
      console.warn('Attention : YALIDINE_API_ID ou YALIDINE_API_TOKEN manquant. Définissez-les (variables d\'environnement ou .env).')
    }
  })
})()
