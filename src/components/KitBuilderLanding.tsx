import { useState, useMemo, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import type { Antichoc, KitBuilderPart, LandingDesign } from '../data'
import { getModelName, isVariantOrderable, parseLandingBenefit } from '../data'
import { getScreenProtectorUpsell } from '../data-screen-protector'
import type { CartItem } from '../types'
import { WILAYAS } from '../delivery'
import { useCheckoutForm } from '../steps/useCheckoutForm'
import { themeVars } from './GeneralProductLanding'
import { trackViewContent, trackInitiateCheckout, trackAddToCart } from '../facebookPixel'
import { trackTikTokViewContent, trackTikTokInitiateCheckout, trackTikTokAddToCart } from '../tiktokPixel'

interface Props {
  product: Antichoc
  title?: string | null
}

const DEFAULT_ACCENT = '#e11d48'
const ARABIC_FONT_ID = 'landing-font-cairo'
/** Nombre maximum d'exemplaires d'une même pièce dans une commande */
const MAX_PER_PART = 5

const T = {
  without: 'بلا',
  add: 'زيد',
  remove: 'نحّي',
  model: 'موديل تيليفونك',
  pickModel: 'اختار موديل تيليفونك',
  pickPart: 'اختار على الأقل قطعة وحدة',
  preview: 'كيفاش يبان تيليفونك',
  before: 'قبل',
  after: 'بعد',
  mix: 'تقدر تخلط الألوان، وتقدر تاخذ أكثر من قطعة من نفس النوع',
  name: 'الاسم الكامل',
  phone: 'رقم الهاتف',
  wilaya: 'الولاية',
  chooseWilaya: 'اختر الولاية',
  commune: 'البلدية',
  chooseCommune: 'اختر البلدية',
  loadingCommunes: 'جاري التحميل…',
  noCommune: 'لا توجد بلديات',
  delivery: 'طريقة التوصيل',
  home: 'التوصيل للمنزل',
  office: 'الاستلام من مكتب ياليدين',
  chooseOffice: 'اختر المكتب',
  loadingOffices: 'جاري تحميل المكاتب…',
  noOffice: 'لا يوجد مكتب في هذه الولاية',
  summary: 'ملخص الطلب',
  shipping: 'التوصيل',
  shippingTbd: 'اختر الولاية',
  shippingLater: 'التوصيل يتحسب كي تختار الولاية',
  saved: (amount: string) => `وفّرت ${amount} على خاطر خذيت الكيت`,
  finalPrice: 'السعر النهائي',
  yourKit: 'الكيت تاعك',
  submit: 'تأكيد الطلب',
  sending: 'جاري الإرسال…',
  fillForm: 'يرجى ملء جميع الخانات',
  sendError: 'ما وصلناش الطلب بسبب مشكل في الأنترنت. عاود اضغط على الزر، ما يتسجلش مرتين.',
  successTitle: 'تم إرسال طلبك بنجاح!',
  successText: 'سنتصل بك قريباً لتأكيد الطلب.',
  orderNumber: 'رقم الطلب',
  ok: 'حسناً',
  badPhone: 'رقم الهاتف غير صحيح (مثال: 0555 12 34 56)',
  required: 'هذه الخانة مطلوبة',
  cta: 'اطلب الكيت تاعك',
  faqTitle: 'أسئلة شائعة',
  description: 'الوصف',
  privacy: 'سياسة الخصوصية',
  codNote: 'ما تخلّص والو دروك · تخلّص كي توصلك السلعة',
  trust: [['🚚', 'توصيل سريع'], ['✅', 'ضمان الجودة'], ['💵', 'الدفع عند الاستلام']],
  realPhotos: 'الصور الحقيقية',
  da: 'دج',
  free: 'مجاناً',
  giftEvery: 'هدية مع كل طلب',
  nothing: 'ما اخترت حتى قطعة',
  pieces: (n: number) => (n === 1 ? 'قطعة وحدة' : n === 2 ? 'قطعتين' : `${n} قطع`),
  discountHint: (amount: string) => `كل قطعة زايدة توفّر ${amount}`,
  edit: '✏️ بدّل',
}

const fmt = (n: number) => `${n.toLocaleString('fr-FR')} ${T.da}`

/** Un exemplaire d'une pièce choisi par le client. */
interface KitItem {
  uid: number
  colorId: string
  variantId?: string
}

/* ------------------------------------------------------------------ */
/* Outils */
/* ------------------------------------------------------------------ */

function shade(hex: string, amount: number): string {
  const m = hex.replace('#', '')
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m.slice(0, 6)
  const n = parseInt(full, 16)
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(amount >= 0 ? v + (255 - v) * amount : v * (1 + amount))))
  const r = f((n >> 16) & 255)
  const g = f((n >> 8) & 255)
  const b = f(n & 255)
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`
}

/* ------------------------------------------------------------------ */

export function KitBuilderLanding({ product, title }: Props) {
  const landing = product.landing ?? {}
  const kit = landing.kitBuilder!
  const accent = /^#[0-9a-f]{3,8}$/i.test(landing.accentColor ?? '') ? landing.accentColor! : DEFAULT_ACCENT
  const displayTitle = title ?? product.name
  const colors: LandingDesign[] = useMemo(() => (landing.designs ?? []).filter((d) => d && d.id), [landing.designs])
  const photos = product.photoGallery?.length ? product.photoGallery : product.photoUrl ? [product.photoUrl] : []
  const parts = kit.parts ?? []

  useEffect(() => {
    if (document.getElementById(ARABIC_FONT_ID)) return
    const link = document.createElement('link')
    link.id = ARABIC_FONT_ID
    link.rel = 'stylesheet'
    link.href = 'https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap'
    document.head.appendChild(link)
  }, [])

  useEffect(() => {
    try {
      trackViewContent(product.name, [product.id], product.price, 'DZD')
      trackTikTokViewContent(product.name, [product.id], product.price, 'DZD')
    } catch {
      // ignore pixel errors
    }
  }, [product.id, product.name, product.price])

  // Modèles proposés : ceux où au moins une couleur est commandable
  const modelIds = useMemo(
    () => (product.compatibleWith ?? []).filter((m) => colors.some((c) => isVariantOrderable(product, c.id, m))),
    [product, colors],
  )
  const [modelId, setModelId] = useState('')

  // Par défaut : kit complet, une pièce de chaque, même couleur
  const defaultColor = colors[1]?.id ?? colors[0]?.id ?? ''
  const uidRef = useRef(0)
  const newItem = (colorId: string, variantId?: string): KitItem => ({ uid: ++uidRef.current, colorId, variantId })
  const [items, setItems] = useState<Record<string, KitItem[]>>(() =>
    Object.fromEntries(parts.map((p) => [p.id, [newItem(defaultColor, p.variants?.[0]?.id)]])),
  )
  // Exemplaire affiché dans l'aperçu pour chaque pièce (le dernier touché)
  const [focus, setFocus] = useState<Record<string, number>>({})
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null)

  const colorOrderable = (colorId: string) =>
    modelId ? isVariantOrderable(product, colorId, modelId) : modelIds.some((m) => isVariantOrderable(product, colorId, m))

  const variantOf = (part: KitBuilderPart, item: KitItem | undefined) =>
    item?.variantId ? part.variants?.find((v) => v.id === item.variantId) : undefined
  // Prix : depuis le prix de gros (pricing) ou prix fixes de la config
  const pricing = kit.pricing
  const giftCost = pricing?.giftCost ?? 0
  const wholesaleOf = (part: KitBuilderPart, item: KitItem | undefined) =>
    (item ? variantOf(part, item)?.wholesale : part.variants?.[0]?.wholesale) ?? part.wholesale ?? 0
  /** Prix de la pièce prise seule */
  const priceOf = (part: KitBuilderPart, item: KitItem | undefined) =>
    pricing ? wholesaleOf(part, item) + giftCost + pricing.baseProfit : (item ? variantOf(part, item)?.price : part.variants?.[0]?.price) ?? part.price
  /** Économie par pièce ajoutée (le cadeau et le bénéfice de base ne sont comptés qu'une fois) */
  const perExtraSaving = pricing ? Math.max(0, giftCost + pricing.baseProfit - pricing.extraProfit) : 0
  const hexOf = (key: string, colorId: string) =>
    kit.hexes?.[key]?.[colorId] ?? colors.find((c) => c.id === colorId)?.hex ?? '#888888'
  const colorName = (id: string) => colors.find((c) => c.id === id)?.name ?? id
  /** Vraie photo de la pièce dans cette couleur (variante d'abord) */
  const photoOf = (part: KitBuilderPart, item: KitItem | undefined, colorId = item?.colorId ?? '') => {
    const v = variantOf(part, item)
    const idx = v?.colorPhotos?.[colorId] ?? part.colorPhotos?.[colorId] ?? v?.photo ?? part.photo
    return idx != null && idx >= 0 ? photos[idx] : undefined
  }

  // Toutes les pièces choisies, dans l'ordre des pièces
  const picked = parts.flatMap((p) => (items[p.id] ?? []).map((it) => ({ part: p, item: it })))
  const count = picked.length
  const subtotal = picked.reduce((s, x) => s + priceOf(x.part, x.item), 0)
  const discountFor = (n: number) =>
    pricing ? Math.max(0, n - 1) * perExtraSaving : Number(kit.discounts?.[String(Math.min(n, parts.length))] ?? 0) || 0
  const discount = Math.min(discountFor(count), subtotal)
  const kitTotal = subtotal - discount
  // Prix réel de chaque pièce dans le kit : la plus chère porte le bénéfice de base (+ cadeau),
  // les autres leur prix de gros + le bénéfice par pièce en plus. La somme = prix final.
  const allocated = (() => {
    const prices = picked.map((x) => priceOf(x.part, x.item))
    const top = prices.indexOf(Math.max(...prices))
    return prices.map((p, i) => (pricing ? (i === top ? p : p - perExtraSaving) : i === top ? p - discount : p))
  })()

  const touch = (partId: string, uid: number) => {
    setFocus((f) => ({ ...f, [partId]: uid }))
  }
  const addItem = (part: KitBuilderPart, variantId?: string) => {
    const list = items[part.id] ?? []
    if (list.length >= MAX_PER_PART) return
    const last = list[list.length - 1]
    const it = newItem(last?.colorId ?? defaultColor, variantId ?? (part.variants?.length ? last?.variantId ?? part.variants[0].id : undefined))
    setItems((s) => ({ ...s, [part.id]: [...(s[part.id] ?? []), it] }))
    touch(part.id, it.uid)
  }
  const updateItem = (partId: string, uid: number, patch: Partial<KitItem>) => {
    setItems((s) => ({ ...s, [partId]: (s[partId] ?? []).map((it) => (it.uid === uid ? { ...it, ...patch } : it)) }))
    touch(partId, uid)
  }
  const removeItem = (partId: string, uid: number) => {
    setItems((s) => ({ ...s, [partId]: (s[partId] ?? []).filter((it) => it.uid !== uid) }))
  }
  const focusedItem = (partId: string) => {
    const list = items[partId] ?? []
    return list.find((it) => it.uid === focus[partId]) ?? list[list.length - 1]
  }

  // Panier : une ligne par pièce ; avec pricing, la pièce la plus chère porte le bénéfice de base + le cadeau,
  // les autres leur prix de gros + le bénéfice par pièce en plus (prix ronds pour l'admin)
  const itemsKey = JSON.stringify(items)
  const cart: CartItem[] = useMemo(() => {
    if (!modelId || count === 0) return []
    const base = { ...product, description: '', photoGallery: undefined, landing: { designs: colors } }
    const out: CartItem[] = picked.map(({ part, item }, i) => {
      const v = variantOf(part, item)
      return {
        antichoc: {
          ...base,
          id: `${product.id}--${v?.id ?? part.id}`,
          name: v?.orderName ?? part.orderName,
          price: allocated[i],
          wholesalePrice: wholesaleOf(part, item),
        },
        selectedPhoneId: modelId,
        selectedColorId: item.colorId,
      }
    })
    // Cadeau : garde l'id de l'incassable pour que le confirmateur le reconnaisse
    if (kit.gift) {
      out.push({
        antichoc: { ...getScreenProtectorUpsell(), name: kit.gift, price: 0, wholesalePrice: giftCost },
        isUpsell: true,
        selectedPhoneId: modelId,
      })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelId, itemsKey, discount, product, colors])
  const form = useCheckoutForm(cart)

  const formRef = useRef<HTMLElement>(null)
  const configRef = useRef<HTMLElement>(null)
  const [formVisible, setFormVisible] = useState(false)
  const [showErrors, setShowErrors] = useState(false)
  const [hint, setHint] = useState('')
  const [confirmed, setConfirmed] = useState<{ orderId: string } | null>(null)
  const checkoutTracked = useRef(false)

  useEffect(() => {
    const el = formRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const obs = new IntersectionObserver(([entry]) => setFormVisible(entry.isIntersecting), { threshold: 0.15 })
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  const trackCheckoutOnce = () => {
    if (checkoutTracked.current) return
    checkoutTracked.current = true
    try {
      trackAddToCart(product.name, [product.id], kitTotal, 'DZD')
      trackTikTokAddToCart(product.name, [product.id], kitTotal, 'DZD')
      trackInitiateCheckout(kitTotal, 'DZD', count)
      trackTikTokInitiateCheckout(kitTotal, 'DZD', [product.id])
    } catch {
      // ignore pixel errors
    }
  }

  const phoneValid = /^0[567]\d{8}$/.test(form.phone.replace(/[\s.-]/g, '').replace(/^\+?213/, '0'))
  const errors = {
    model: !modelId,
    parts: count === 0 || picked.some((x) => !colorOrderable(x.item.colorId)),
    name: !form.name.trim(),
    phone: !phoneValid,
    wilaya: !form.wilaya,
    commune: form.deliveryType === 'domicile' && !!form.wilaya && !form.commune.trim(),
    office: form.deliveryType === 'yalidine' && !!form.wilaya && !form.selectedStopdeskId,
  }
  const hasErrors = Object.values(errors).some(Boolean)
  const err = (key: keyof typeof errors) => showErrors && errors[key]

  const inputCls =
    'w-full px-4 py-3 rounded-xl bg-[var(--lp-surface)] border border-[var(--lp-border-strong)] text-[var(--lp-text)] placeholder-[var(--lp-faint)] focus:outline-none focus:border-[var(--lp-accent)] focus:ring-2 focus:ring-[var(--lp-accent)]/20'
  const fieldCls = (invalid: boolean) => (invalid ? `${inputCls} !border-red-500 ring-2 ring-red-500/25` : inputCls)
  const errMsg = (invalid: boolean, text: string = T.required) =>
    invalid ? <p className="text-xs text-red-500 font-semibold mt-1">⚠️ {text}</p> : null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (hasErrors || !form.canSubmitOrder) {
      setShowErrors(true)
      setHint(T.fillForm)
      requestAnimationFrame(() => {
        document.querySelector('[data-invalid="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      })
      return
    }
    setHint('')
    setShowErrors(false)
    trackCheckoutOnce()
    let result: Awaited<ReturnType<typeof form.submit>> = null
    try {
      result = await form.submit()
    } catch {
      setHint(T.sendError)
      return
    }
    if (result) {
      setConfirmed({ orderId: result.orderId })
      form.setName('')
      form.setPhone('')
    }
  }

  const scrollTo = (ref: React.RefObject<HTMLElement | null>) => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  const faq = (landing.faq ?? [])
    .map((line) => line.split('|').map((x) => x.trim()))
    .filter(([q, a]) => q && a)
    .map(([q, ...a]) => ({ q, a: a.join(' | ') }))
  const features = (landing.benefits ?? []).map(parseLandingBenefit).filter((f): f is NonNullable<typeof f> => f != null)
  // Galerie : les photos d'ensemble (pas les photos par couleur)
  const colorPhotoIdx = new Set(
    parts.flatMap((p) => [...Object.values(p.colorPhotos ?? {}), ...(p.variants ?? []).flatMap((v) => Object.values(v.colorPhotos ?? {}))]),
  )
  const galleryPhotos = photos.filter((_, i) => !colorPhotoIdx.has(i))

  /** Lignes du récapitulatif : pièces identiques (même variante + couleur) regroupées avec ×N */
  const summaryLines = useMemo(() => {
    const map = new Map<string, { label: string; part: string; color: string; photo?: string; qty: number; price: number }>()
    picked.forEach(({ part, item }, i) => {
      const v = variantOf(part, item)
      const key = `${part.id}|${v?.id ?? ''}|${item.colorId}`
      const cur = map.get(key)
      const price = allocated[i]
      if (cur) {
        cur.qty++
        cur.price += price
      } else {
        map.set(key, { label: `${part.icon ?? ''} ${part.label}${v ? ` ${v.label}` : ''} · ${colorName(item.colorId)}`, part: `${part.label}${v ? ` ${v.label}` : ''}`, color: colorName(item.colorId), photo: photoOf(part, item), qty: 1, price })
      }
    })
    return [...map.entries()].map(([key, l]) => ({ key, ...l }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, colors])

  const priceLines = (
    <>
      {summaryLines.length === 0 && <p className="text-red-500 font-semibold">{T.nothing}</p>}
      {summaryLines.map((l) => (
        <div key={l.key} className="flex justify-between gap-2">
          <span className="truncate">
            {l.label}
            {l.qty > 1 && <b> ×{l.qty}</b>}
          </span>
          <span className="shrink-0">{fmt(l.price)}</span>
        </div>
      ))}
      {kit.gift && count > 0 && (
        <div className="flex justify-between gap-2 font-semibold" style={{ color: accent }}>
          <span className="truncate">🎁 {kit.gift}</span>
          <span className="shrink-0">{T.free}</span>
        </div>
      )}
    </>
  )

  /** Résumé des pièces choisies, sans prix : vraie photo + nom + couleur + quantité */
  const itemsList = (size: 'sm' | 'lg') =>
    summaryLines.length === 0 ? (
      <p className="text-sm text-red-500 font-semibold px-1">{T.nothing}</p>
    ) : (
      <div className={size === 'sm' ? 'flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : 'grid grid-cols-2 gap-2'}>
        {summaryLines.map((l) => (
          <button
            key={l.key}
            type="button"
            onClick={() => l.photo && setZoomPhoto(l.photo)}
            className={`flex items-center gap-2 rounded-xl bg-[var(--lp-surface-2)] border border-[var(--lp-border)] text-start ${size === 'sm' ? 'shrink-0 p-1 pe-2.5' : 'p-1.5'}`}
          >
            <span className={`relative shrink-0 rounded-lg overflow-hidden bg-black/30 ${size === 'sm' ? 'w-8 h-11' : 'w-12 h-16'}`}>
              {l.photo && <img src={l.photo} alt="" className="w-full h-full object-cover" />}
              {l.qty > 1 && <span className="absolute bottom-0 inset-x-0 text-[10px] font-extrabold text-center text-white bg-black/70">×{l.qty}</span>}
            </span>
            <span className={`font-bold leading-tight min-w-0 ${size === 'sm' ? 'text-[11px]' : 'text-sm'}`}>
              {l.part}
              <span className="block font-semibold text-[var(--lp-muted)]">{l.color}</span>
            </span>
          </button>
        ))}
      </div>
    )

  /** Choix de couleur : vraie photo de la pièce dans chaque couleur (sinon pastille). */
  const colorPicker = (part: KitBuilderPart, item: KitItem) => {
    const key = variantOf(part, item)?.id ?? part.id
    return (
      <div className="grid grid-cols-4 gap-2 mt-2">
        {colors.map((c) => {
          const on = item.colorId === c.id
          const ok = colorOrderable(c.id)
          const photo = photoOf(part, item, c.id)
          const hex = hexOf(key, c.id)
          return (
            <button
              key={c.id}
              type="button"
              disabled={!ok}
              onClick={(e) => { e.stopPropagation(); updateItem(part.id, item.uid, { colorId: c.id }) }}
              className={`rounded-xl overflow-hidden border-2 transition-all bg-[var(--lp-surface-2)] ${
                on ? 'border-[var(--lp-accent)] ring-2 ring-[var(--lp-accent)]/40' : ok ? 'border-[var(--lp-border-strong)]' : 'border-[var(--lp-border)] opacity-30 cursor-not-allowed'
              }`}
              aria-label={`${part.label} ${c.name}`}
              aria-pressed={on}
            >
              {photo ? (
                <img src={photo} alt="" loading="lazy" className="w-full aspect-[3/5] object-cover" />
              ) : (
                <span className="block w-full aspect-[3/5]" style={{ background: `linear-gradient(145deg, ${shade(hex, 0.25)}, ${hex} 60%, ${shade(hex, -0.2)})` }} />
              )}
              <span className="flex items-center justify-center gap-1 py-1 text-[11px] font-bold">
                <span className="w-2.5 h-2.5 rounded-full border border-white/40" style={{ backgroundColor: hex }} />
                {c.name}
              </span>
            </button>
          )
        })}
      </div>
    )
  }

  const trustStrip = (
    <div className="grid grid-cols-3 gap-2 mt-4 text-xs text-center">
      {T.trust.map(([icon, label]) => (
        <div key={label} className="rounded-xl bg-[var(--lp-surface)] border border-[var(--lp-border)] p-2.5 font-semibold">
          <div className="text-xl mb-1">{icon}</div>
          {label}
        </div>
      ))}
    </div>
  )

  const stepBadge = (n: number) => (
    <span className="inline-flex w-6 h-6 items-center justify-center rounded-full text-white text-sm me-2" style={{ backgroundColor: accent }}>{n}</span>
  )

  return (
    <div
      dir="rtl"
      lang="ar"
      className="min-h-screen text-[var(--lp-text)]"
      style={{ ...themeVars(true, accent), fontFamily: "'Cairo', 'Outfit', system-ui, sans-serif" }}
    >
      <style>{`@keyframes lp-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.03)}}.lp-pulse{animation:lp-pulse 1.8s ease-in-out infinite}@media (prefers-reduced-motion:reduce){.lp-pulse{animation:none}}`}</style>
      <div className="text-white text-center py-2 px-4 text-xs sm:text-sm font-semibold" style={{ backgroundColor: accent }}>
        {landing.topBanner?.trim() || 'التوصيل لـ 58 ولاية · الدفع عند الاستلام'}
      </div>

      <main className="max-w-xl mx-auto px-4 pb-32">
        {/* Hero */}
        <section className="pt-7 text-center">
          {landing.badge && (
            <span className="inline-block px-4 py-1.5 rounded-full text-white text-sm font-bold mb-4" style={{ backgroundColor: accent }}>
              {landing.badge}
            </span>
          )}
          <h1 className="text-3xl sm:text-4xl font-extrabold leading-tight mb-3">
            {displayTitle}
            {landing.headlineHighlight && (
              <>
                <br />
                <span style={{ color: accent }}>{landing.headlineHighlight}</span>
              </>
            )}
          </h1>
          {landing.subtitle && <p className="text-[var(--lp-muted)] text-lg leading-relaxed">{landing.subtitle}</p>}
          {landing.heroBadge && (
            <p className="mt-3 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[var(--lp-surface)] border border-[var(--lp-border)] text-sm font-bold" dir="ltr">
              <span className="w-2 h-2 rounded-full bg-green-500" />
              {landing.heroBadge}
            </p>
          )}
        </section>

        {/* Configurateur */}
        <section ref={configRef} className="mt-6 scroll-mt-2">
          {/* Résumé de la commande, collant : reste visible pendant les choix (sans prix) */}
          <div className="sticky top-0 z-30 -mx-4 px-4 pt-2 pb-2 bg-[#0b0b0f]/95 border-b border-[var(--lp-border)]">
            <div className="rounded-2xl border border-[var(--lp-border)] bg-[var(--lp-surface)] p-2">
              <p className="text-xs font-extrabold mb-1.5 px-1">🧾 {T.summary}{count > 0 && <span className="text-[var(--lp-muted)] font-semibold"> · {T.pieces(count)}</span>}</p>
              {itemsList('sm')}
            </div>
          </div>

          {/* 1. Modèle */}
          <div className="mt-5" data-invalid={err('model')}>
            <p className={`font-extrabold mb-2 ${err('model') ? 'text-red-500' : ''}`}>
              {stepBadge(1)}
              {T.model}
            </p>
            <div className="grid grid-cols-2 gap-2" dir="ltr">
              {modelIds.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => { setModelId(m); setHint('') }}
                  className={`px-3 py-3 rounded-xl border-2 text-sm font-bold transition-colors ${
                    modelId === m ? 'border-[var(--lp-accent)] bg-[var(--lp-accent)]/15' : 'border-[var(--lp-border-strong)] bg-[var(--lp-surface)]'
                  }`}
                >
                  {getModelName(m)}
                </button>
              ))}
            </div>
            {errMsg(err('model'), T.pickModel)}
          </div>

          <p className="mt-5 p-3 rounded-2xl bg-[var(--lp-surface)] border border-[var(--lp-border)] text-sm font-bold text-center">🎨 {T.mix}</p>
          {kit.gift && (
            <div className="mt-3 flex items-center gap-3 p-3 rounded-2xl border-2 border-dashed" style={{ borderColor: accent, backgroundColor: `${accent}14` }}>
              <span className="text-3xl shrink-0">🎁</span>
              <p className="text-sm leading-snug">
                <span className="font-extrabold">{kit.gift}</span>
                <br />
                <span className="text-[var(--lp-muted)]">{T.giftEvery}</span>
              </p>
            </div>
          )}

          {/* 2..n. Pièces : 0, 1 ou plusieurs exemplaires, chacun avec sa couleur (et sa variante) */}
          {parts.map((part, idx) => {
            const list = items[part.id] ?? []
            const on = list.length > 0
            const addOptions: { id?: string; label: string }[] = part.variants?.length
              ? part.variants.map((v) => ({ id: v.id, label: v.label }))
              : [{ label: part.label }]
            return (
              <div
                key={part.id}
                className={`mt-5 rounded-3xl border-2 transition-colors ${on ? 'border-[var(--lp-accent)]/70 bg-[var(--lp-surface)]' : 'border-[var(--lp-border)] bg-[var(--lp-surface)]/60'}`}
              >
                <div className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-extrabold text-lg">
                        {stepBadge(idx + 2)}
                        {part.icon} {part.label}
                        {list.length > 1 && <span className="ms-1" style={{ color: accent }}>×{list.length}</span>}
                      </p>
                      {part.desc && <p className="text-sm text-[var(--lp-muted)] mt-1 leading-relaxed">{part.desc}</p>}
                    </div>
                  </div>

                  {/* Aucun exemplaire : « بلا » + boutons pour ajouter */}
                  {!on && (
                    <div className={`grid gap-2 mt-3 ${addOptions.length > 1 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                      <span className="px-2 py-2.5 rounded-xl border-2 border-[var(--lp-accent)] bg-[var(--lp-accent)]/15 text-sm font-bold text-center">✕ {T.without}</span>
                      {addOptions.map((o) => (
                        <button
                          key={o.id ?? 'on'}
                          type="button"
                          onClick={() => addItem(part, o.id)}
                          className="px-2 py-2.5 rounded-xl border-2 border-[var(--lp-border-strong)] bg-[var(--lp-surface-2)] text-sm font-bold"
                        >
                          + {o.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Exemplaires choisis */}
                  {list.map((item, i) => {
                    const v = variantOf(part, item)
                    const focused = focusedItem(part.id)?.uid === item.uid
                    return (
                      <div
                        key={item.uid}
                        onClick={() => touch(part.id, item.uid)}
                        className={`mt-3 rounded-2xl p-3 border ${focused && list.length > 1 ? 'border-[var(--lp-accent)]/60 bg-[var(--lp-accent)]/5' : 'border-[var(--lp-border-strong)] bg-[var(--lp-surface-2)]/50'}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-extrabold">
                            {part.label}
                            {list.length > 1 ? ` ${i + 1}` : ''}
                            {v && <span className="font-semibold text-[var(--lp-muted)]"> · {v.label}</span>}
                            <span className="font-semibold text-[var(--lp-muted)]"> · {colorName(item.colorId)}</span>
                          </p>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); removeItem(part.id, item.uid) }}
                            className="shrink-0 px-2.5 py-1 rounded-lg border border-[var(--lp-border-strong)] text-xs font-bold text-[var(--lp-muted)]"
                          >
                            ✕ {T.remove}
                          </button>
                        </div>
                        {part.variants?.length ? (
                          <div className="grid grid-cols-2 gap-2 mt-2">
                            {part.variants.map((pv) => (
                              <button
                                key={pv.id}
                                type="button"
                                onClick={(e) => { e.stopPropagation(); updateItem(part.id, item.uid, { variantId: pv.id }) }}
                                className={`px-2 py-2 rounded-xl border-2 text-sm font-bold leading-tight ${
                                  item.variantId === pv.id ? 'border-[var(--lp-accent)] bg-[var(--lp-accent)]/15' : 'border-[var(--lp-border-strong)] bg-[var(--lp-surface)]'
                                }`}
                              >
                                {pv.label}
                              </button>
                            ))}
                          </div>
                        ) : null}
                        {v?.desc && <p className="text-xs text-[var(--lp-muted)] mt-2 leading-relaxed">{v.desc}</p>}
                        {colorPicker(part, item)}
                      </div>
                    )
                  })}

                  {on && list.length < MAX_PER_PART && (
                    <div className={`grid gap-2 mt-3 ${addOptions.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                      {addOptions.map((o) => (
                        <button
                          key={o.id ?? 'more'}
                          type="button"
                          onClick={() => addItem(part, o.id)}
                          className="px-2 py-2.5 rounded-xl border-2 border-dashed border-[var(--lp-border-strong)] text-sm font-bold"
                        >
                          + {T.add} {o.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )
          })}

          {showErrors && errors.parts && <p data-invalid="true" className="mt-3 text-sm text-red-500 font-semibold">⚠️ {T.pickPart}</p>}

          {/* Résumé des choix (sans prix : le prix s'affiche au moment de la commande) */}
          <div className="mt-5 rounded-3xl border-2 border-[var(--lp-accent)] bg-[var(--lp-surface)] p-4">
            <p className="font-extrabold text-lg mb-3">🧾 {T.yourKit}</p>
            {itemsList('lg')}
            <button
              type="button"
              onClick={() => scrollTo(formRef)}
              className="lp-pulse w-full mt-4 py-4 rounded-2xl text-white font-extrabold text-lg shadow-lg"
              style={{ backgroundColor: accent }}
            >
              {T.cta} 👇
            </button>
            <p className="mt-2 text-sm text-center text-[var(--lp-muted)]">{T.codNote}</p>
          </div>
          {trustStrip}
        </section>

        {/* Avantages */}
        {features.length > 0 && (
          <section className="mt-10">
            <h2 className="text-2xl font-extrabold mb-4 text-center">{landing.featuresTitle || 'علاش هاد الكيت؟'}</h2>
            <div className="grid gap-3">
              {features.map((f, i) => (
                <div key={i} className="flex gap-3 p-4 rounded-2xl bg-[var(--lp-surface)] border border-[var(--lp-border)]">
                  {f.icon && <span className="text-2xl shrink-0">{f.icon}</span>}
                  <div>
                    <p className="font-extrabold">{f.title}</p>
                    {f.text && <p className="text-sm text-[var(--lp-muted)] mt-0.5 leading-relaxed">{f.text}</p>}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Photos réelles */}
        {galleryPhotos.length > 0 && (
          <section className="mt-10">
            <h2 className="text-2xl font-extrabold mb-4 text-center">{landing.galleryTitle || T.realPhotos}</h2>
            <div className="grid grid-cols-2 gap-2">
              {galleryPhotos.map((url, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setZoomPhoto(url)}
                  className={`rounded-2xl overflow-hidden border border-[var(--lp-border)] ${i === 0 ? 'col-span-2' : ''}`}
                >
                  <img src={url} alt="" loading="lazy" className={`w-full object-cover ${i === 0 ? 'aspect-[4/3]' : 'aspect-[2/1]'}`} />
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Formulaire */}
        <section ref={formRef} className="mt-10 scroll-mt-4 p-4 sm:p-5 rounded-3xl bg-[var(--lp-surface)] border-2 border-[var(--lp-accent)]/40">
          <h2 className="text-2xl font-extrabold text-center mb-4">{landing.offerTitle || T.cta}</h2>
          <form noValidate onSubmit={handleSubmit} onFocus={trackCheckoutOnce} className="space-y-4">
            <div data-invalid={err('model')}>
              <label className={`block text-sm font-semibold mb-1 ${err('model') ? 'text-red-500' : ''}`}>📱 {T.model}</label>
              <select dir="ltr" value={modelId} onChange={(e) => setModelId(e.target.value)} className={`${fieldCls(err('model'))} text-start`}>
                <option value="">{T.pickModel}</option>
                {modelIds.map((m) => (
                  <option key={m} value={m}>{getModelName(m)}</option>
                ))}
              </select>
              {errMsg(err('model'), T.pickModel)}
            </div>

            <div data-invalid={err('name')}>
              <label className={`block text-sm font-semibold mb-1 ${err('name') ? 'text-red-500' : ''}`}>{T.name}</label>
              <input type="text" required value={form.name} onChange={(e) => form.setName(e.target.value)} className={fieldCls(err('name'))} />
              {errMsg(err('name'))}
            </div>
            <div data-invalid={err('phone')}>
              <label className={`block text-sm font-semibold mb-1 ${err('phone') ? 'text-red-500' : ''}`}>{T.phone}</label>
              <input type="tel" required dir="ltr" value={form.phone} onChange={(e) => form.setPhone(e.target.value)} placeholder="05 XX XX XX XX" className={`${fieldCls(err('phone'))} text-start`} />
              {errMsg(err('phone'), form.phone.trim() ? T.badPhone : T.required)}
            </div>
            <div data-invalid={err('wilaya')}>
              <label className={`block text-sm font-semibold mb-1 ${err('wilaya') ? 'text-red-500' : ''}`}>{T.wilaya}</label>
              <select required value={form.wilaya} onChange={(e) => form.setWilaya(e.target.value)} className={fieldCls(err('wilaya'))}>
                <option value="">{T.chooseWilaya}</option>
                {WILAYAS.map((w) => (
                  <option key={w.code} value={w.code}>{w.code} - {w.name}</option>
                ))}
              </select>
              {errMsg(err('wilaya'))}
            </div>

            <div>
              <p className="text-sm font-semibold mb-2">{T.delivery}</p>
              <div className="grid grid-cols-2 gap-2">
                {(['domicile', 'yalidine'] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => form.setDeliveryType(type)}
                    className={`px-3 py-3 rounded-xl border-2 text-sm font-semibold transition-colors ${
                      form.deliveryType === type ? 'border-[var(--lp-accent)] bg-[var(--lp-accent)]/10' : 'border-[var(--lp-border-strong)] bg-[var(--lp-surface)]'
                    }`}
                  >
                    {type === 'domicile' ? `🏠 ${T.home}` : `🏢 ${T.office}`}
                  </button>
                ))}
              </div>
            </div>

            {form.wilaya && form.deliveryType === 'domicile' && (
              <div data-invalid={err('commune')}>
                <label className={`block text-sm font-semibold mb-1 ${err('commune') ? 'text-red-500' : ''}`}>{T.commune}</label>
                <select required value={form.commune} onChange={(e) => form.setCommune(e.target.value)} className={fieldCls(err('commune'))}>
                  <option value="">{form.communesLoading ? T.loadingCommunes : form.communes.length === 0 ? T.noCommune : T.chooseCommune}</option>
                  {form.communes.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                {errMsg(err('commune'))}
              </div>
            )}
            {form.wilaya && form.deliveryType === 'yalidine' && (
              <div data-invalid={err('office')}>
                <label className={`block text-sm font-semibold mb-1 ${err('office') ? 'text-red-500' : ''}`}>{T.office}</label>
                <select
                  required
                  value={form.selectedStopdeskId}
                  onChange={(e) => form.selectStopdesk(e.target.value, e.target.options[e.target.selectedIndex]?.textContent ?? '')}
                  className={fieldCls(err('office'))}
                >
                  <option value="">{form.stopdesksLoading ? T.loadingOffices : form.stopdesks.length === 0 ? T.noOffice : T.chooseOffice}</option>
                  {form.stopdesks.map((s) => (
                    <option key={`${s.id}-${s.name}`} value={String(s.id)}>
                      {s.name}{s.address ? ` — ${s.address}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Récapitulatif + prix final (livraison comprise), juste avant le bouton */}
            <div className="rounded-2xl bg-[var(--lp-surface-2)] p-4 space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold">{T.summary}</p>
                <button type="button" onClick={() => scrollTo(configRef)} className="text-xs font-bold underline" style={{ color: accent }}>
                  {T.edit}
                </button>
              </div>
              {priceLines}
              <div className="flex justify-between gap-2 text-[var(--lp-muted)]">
                <span>{T.shipping}</span>
                <span>{form.wilaya ? fmt(form.deliveryPrice) : T.shippingTbd}</span>
              </div>
              <div className="flex items-end justify-between gap-2 pt-2 border-t border-[var(--lp-border-strong)]">
                <span className="text-base font-extrabold">{T.finalPrice}</span>
                <span className="text-2xl font-extrabold" style={{ color: accent }}>{fmt(kitTotal + (form.wilaya ? form.deliveryPrice : 0))}</span>
              </div>
            </div>

            {showErrors && errors.parts && <p data-invalid="true" className="text-sm text-red-500 font-semibold">⚠️ {T.pickPart}</p>}
            {hint && <p className="text-sm text-red-500 font-semibold">{hint}</p>}
            <button
              type="submit"
              disabled={form.isSubmitting}
              className="w-full py-4 rounded-2xl text-white font-extrabold text-lg shadow-lg transition-opacity disabled:opacity-60"
              style={{ backgroundColor: accent }}
            >
              {form.isSubmitting ? T.sending : `${T.submit} · ${fmt(kitTotal + (form.wilaya ? form.deliveryPrice : 0))}`}
            </button>
            <p className="text-xs text-center text-[var(--lp-muted)]">💵 {T.codNote}</p>
          </form>
        </section>

        {faq.length > 0 && (
          <section className="mt-10">
            <h2 className="text-xl font-extrabold mb-3">{T.faqTitle}</h2>
            <div className="space-y-2">
              {faq.map(({ q, a }, i) => (
                <details key={i} className="group rounded-2xl bg-[var(--lp-surface)] border border-[var(--lp-border)] p-4" open={i === 0}>
                  <summary className="font-bold cursor-pointer list-none flex justify-between gap-3">
                    {q}
                    <span className="shrink-0 transition-transform group-open:rotate-45" style={{ color: accent }}>＋</span>
                  </summary>
                  <p className="text-[var(--lp-muted)] text-sm mt-2 leading-relaxed">{a}</p>
                </details>
              ))}
            </div>
          </section>
        )}

        {product.description && (
          <section className="mt-10">
            <h2 className="text-xl font-extrabold mb-3">{T.description}</h2>
            <p className="text-[var(--lp-muted)] leading-relaxed whitespace-pre-line">{product.description}</p>
          </section>
        )}
      </main>

      <footer className="border-t border-[var(--lp-border)] py-6 px-4 text-center text-xs text-[var(--lp-faint)]">
        <Link to="/confidentialite" className="hover:text-[var(--lp-text)]">{T.privacy}</Link>
      </footer>

      {/* Barre fixe : bouton de commande (le prix s'affiche dans le formulaire) */}
      {!formVisible && !confirmed && (
        <div className="fixed bottom-0 inset-x-0 z-40 p-3 bg-[var(--lp-bar)] border-t border-[var(--lp-border)]">
          <div className="max-w-xl mx-auto flex items-center gap-3">
            <button
              type="button"
              onClick={() => scrollTo(formRef)}
              className="flex-1 py-3.5 rounded-2xl text-white font-extrabold text-lg"
              style={{ backgroundColor: accent }}
            >
              {T.cta}
            </button>
          </div>
        </div>
      )}

      {zoomPhoto && (
        <button type="button" onClick={() => setZoomPhoto(null)} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85">
          <img src={zoomPhoto} alt="" className="max-w-full max-h-full rounded-2xl" />
        </button>
      )}

      {confirmed && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/50">
          <div className="w-full max-w-sm rounded-3xl bg-[var(--lp-surface)] p-6 text-center shadow-2xl">
            <div className="w-16 h-16 rounded-full mx-auto mb-4 flex items-center justify-center text-3xl text-white" style={{ backgroundColor: accent }}>✓</div>
            <p className="text-xl font-extrabold mb-2">{T.successTitle}</p>
            <p className="text-[var(--lp-muted)] mb-3">{T.successText}</p>
            <p className="text-sm text-[var(--lp-faint)] mb-5" dir="ltr">{T.orderNumber} : {confirmed.orderId}</p>
            <button type="button" onClick={() => setConfirmed(null)} className="w-full py-3 rounded-2xl text-white font-bold" style={{ backgroundColor: accent }}>
              {T.ok}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
