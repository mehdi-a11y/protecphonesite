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

const T = {
  without: 'بلا',
  with: 'مع',
  model: 'موديل تيليفونك',
  pickModel: 'اختار موديل تيليفونك',
  pickPart: 'اختار على الأقل قطعة وحدة',
  color: 'اللون',
  preview: 'كيفاش يبان تيليفونك',
  before: 'قبل',
  after: 'بعد',
  mix: 'تقدر تخلط الألوان كيما تحب',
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
  discount: 'تخفيض الكيت',
  total: 'المجموع',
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
  save: 'وفّرت',
  free: 'مجاناً',
  giftEvery: 'هدية مع كل طلب',
  nothing: 'ما اخترت حتى قطعة',
  discountHint: (n: number, amount: string) => `زيد ${n === 1 ? 'قطعة' : `${n} قطع`} ووفّر ${amount}`,
}

const fmt = (n: number) => `${n.toLocaleString('fr-FR')} ${T.da}`

/** Choix du client pour une pièce : null = sans ; sinon couleur (+ variante éventuelle). */
type PartChoice = { colorId: string; variantId?: string } | null

/* ------------------------------------------------------------------ */
/* Aperçu dynamique : dos d'un iPhone, sans logo, avec les pièces choisies */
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

function Lens({ cx, cy, ring }: { cx: number; cy: number; ring: string }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={19} fill={ring} />
      <circle cx={cx} cy={cy} r={15.5} fill="#0b0b10" />
      <circle cx={cx} cy={cy} r={10} fill="#1d2233" />
      <circle cx={cx} cy={cy} r={5.5} fill="#0a0d18" />
      <circle cx={cx - 4} cy={cy - 4} r={2.6} fill="#ffffff" opacity={0.35} />
    </g>
  )
}

interface PreviewProps {
  dos: string | null
  sersou: string | null
  antichoc: { hex: string; look: 'silicone' | 'magsafe' } | null
  /** Vue « avant » : iPhone d'origine, sans aucune pièce */
  before?: boolean
  /** Vue éclatée : n'affiche qu'une seule pièce */
  only?: 'dos' | 'sersou' | 'antichoc'
}

function PhonePreview({ dos, sersou, antichoc, before, only }: PreviewProps) {
  const uid = useRef(`kp${Math.random().toString(36).slice(2, 8)}`).current
  const showDos = !before && dos
  const showSersou = !before && sersou
  const showCase = !before && (!only || only === 'antichoc') ? antichoc : null
  const back = showDos ? dos! : '#c9ccd1'
  const frame = showSersou ? sersou! : '#a1a1aa'

  // Corps du téléphone
  const body = { x: 34, y: 22, w: 172, h: 416, r: 40 }

  return (
    <svg viewBox="0 0 240 460" className="w-full h-full" role="img" aria-label={T.preview}>
      <defs>
        <linearGradient id={`${uid}-gloss`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.28" />
          <stop offset="0.45" stopColor="#ffffff" stopOpacity="0.04" />
          <stop offset="1" stopColor="#000000" stopOpacity="0.18" />
        </linearGradient>
        <linearGradient id={`${uid}-metal`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={shade(frame, 0.35)} />
          <stop offset="0.5" stopColor={frame} />
          <stop offset="1" stopColor={shade(frame, -0.3)} />
        </linearGradient>
        <clipPath id={`${uid}-body`}>
          <rect x={body.x} y={body.y} width={body.w} height={body.h} rx={body.r} />
        </clipPath>
      </defs>

      {/* Ombre au sol */}
      {!only && <ellipse cx="120" cy="452" rx="80" ry="6" fill="#000" opacity="0.35" />}

      {/* Dos */}
      {(!only || only === 'dos') && (
      <g clipPath={`url(#${uid}-body)`}>
        <rect x={body.x} y={body.y} width={body.w} height={body.h} fill={back} />
        {showDos ? (
          // Look 18 Pro Max : plateau caméra sur toute la largeur
          <g>
            <rect x={body.x} y={body.y} width={body.w} height={128} fill={shade(back, 0.1)} />
            <rect x={body.x} y={body.y + 126} width={body.w} height={3} fill={shade(back, -0.25)} opacity={0.6} />
            <Lens cx={76} cy={62} ring={shade(back, -0.15)} />
            <Lens cx={76} cy={108} ring={shade(back, -0.15)} />
            <Lens cx={118} cy={85} ring={shade(back, -0.15)} />
            <circle cx={180} cy={58} r={8} fill="#fde68a" stroke={shade(back, -0.2)} strokeWidth={2} />
            <circle cx={180} cy={84} r={2.5} fill="#111" opacity={0.6} />
            <circle cx={180} cy={108} r={8} fill="#111" />
          </g>
        ) : (
          // iPhone d'origine : petit bloc caméra carré
          <g>
            <rect x={44} y={32} width={92} height={92} rx={24} fill={shade(back, 0.12)} stroke={shade(back, -0.15)} strokeWidth={1.5} />
            <Lens cx={68} cy={56} ring={shade(back, -0.1)} />
            <Lens cx={68} cy={100} ring={shade(back, -0.1)} />
            <Lens cx={110} cy={78} ring={shade(back, -0.1)} />
            <circle cx={112} cy={50} r={5} fill="#fde68a" />
          </g>
        )}
        <rect x={body.x} y={body.y} width={body.w} height={body.h} fill={`url(#${uid}-gloss)`} />
      </g>
      )}

      {/* Cadre (sersou) ou tranche d'origine */}
      {(!only || only === 'sersou') && (
      <rect
        x={body.x}
        y={body.y}
        width={body.w}
        height={body.h}
        rx={body.r}
        fill="none"
        stroke={showSersou ? `url(#${uid}-metal)` : frame}
        strokeWidth={only === 'sersou' ? 12 : showSersou ? 7 : 3.5}
      />
      )}
      {showSersou && (!only || only === 'sersou') && (
        <>
          {/* Boutons latéraux du cadre */}
          <rect x={body.x + body.w + 2} y={130} width={4} height={46} rx={2} fill={shade(frame, -0.2)} />
          <rect x={body.x - 6} y={110} width={4} height={26} rx={2} fill={shade(frame, -0.2)} />
          <rect x={body.x - 6} y={146} width={4} height={40} rx={2} fill={shade(frame, -0.2)} />
          <rect x={body.x - 6} y={192} width={4} height={40} rx={2} fill={shade(frame, -0.2)} />
        </>
      )}

      {/* Antichoc */}
      {showCase?.look === 'silicone' && (
        <g>
          <path
            fillRule="evenodd"
            fill={showCase.hex}
            d={`M ${22 + 48} 10 H ${218 - 48} A 48 48 0 0 1 218 58 V 402 A 48 48 0 0 1 ${218 - 48} 450 H ${22 + 48} A 48 48 0 0 1 22 402 V 58 A 48 48 0 0 1 ${22 + 48} 10 Z
               M ${48 + 24} 34 H ${192 - 24} A 24 24 0 0 1 192 58 V 112 A 24 24 0 0 1 ${192 - 24} 136 H ${48 + 24} A 24 24 0 0 1 48 112 V 58 A 24 24 0 0 1 ${48 + 24} 34 Z`}
          />
          <path
            fill="none"
            stroke={shade(showCase.hex, -0.25)}
            strokeWidth={1.5}
            d={`M ${48 + 24} 34 H ${192 - 24} A 24 24 0 0 1 192 58 V 112 A 24 24 0 0 1 ${192 - 24} 136 H ${48 + 24} A 24 24 0 0 1 48 112 V 58 A 24 24 0 0 1 ${48 + 24} 34 Z`}
          />
          <rect x={22} y={10} width={196} height={440} rx={48} fill={`url(#${uid}-gloss)`} opacity={0.6} pointerEvents="none" />
        </g>
      )}
      {showCase?.look === 'magsafe' && (
        <g>
          {/* Dos transparent */}
          <rect x={24} y={12} width={192} height={436} rx={46} fill="#ffffff" opacity={0.07} />
          {/* Contour coloré */}
          <rect x={26} y={14} width={188} height={432} rx={44} fill="none" stroke={showCase.hex} strokeWidth={9} />
          {/* Cadre autour du plateau caméra */}
          <rect x={44} y={30} width={152} height={110} rx={26} fill="none" stroke={showCase.hex} strokeWidth={8} />
          <rect x={26} y={138} width={188} height={8} fill={showCase.hex} />
          {/* Anneau MagSafe */}
          <path d="M 92 334 A 58 58 0 1 1 148 334" fill="none" stroke={showCase.hex} strokeWidth={13} strokeLinecap="round" />
          <rect x={113} y={352} width={14} height={34} rx={7} fill={showCase.hex} />
        </g>
      )}
    </svg>
  )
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

  // Par défaut : kit complet, même couleur partout
  const defaultColor = colors[1]?.id ?? colors[0]?.id ?? ''
  const [choices, setChoices] = useState<Record<string, PartChoice>>(() =>
    Object.fromEntries(parts.map((p) => [p.id, { colorId: defaultColor, variantId: p.variants?.[0]?.id }])),
  )
  const [lastColor, setLastColor] = useState<Record<string, string>>({})
  const [view, setView] = useState<'after' | 'before'>('after')
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null)

  const colorOrderable = (colorId: string) =>
    modelId ? isVariantOrderable(product, colorId, modelId) : modelIds.some((m) => isVariantOrderable(product, colorId, m))

  const variantOf = (part: KitBuilderPart, choice: PartChoice) =>
    choice?.variantId ? part.variants?.find((v) => v.id === choice.variantId) : undefined
  // Prix : depuis le prix de gros (pricing) ou prix fixes de la config
  const pricing = kit.pricing
  const giftCost = pricing?.giftCost ?? 0
  const wholesaleOf = (part: KitBuilderPart, choice: PartChoice) => variantOf(part, choice)?.wholesale ?? part.wholesale ?? 0
  /** Prix de la pièce prise seule */
  const priceOf = (part: KitBuilderPart, choice: PartChoice) =>
    pricing ? wholesaleOf(part, choice) + giftCost + pricing.baseProfit : variantOf(part, choice)?.price ?? part.price
  /** Économie par pièce ajoutée (le cadeau et le bénéfice de base ne sont comptés qu'une fois) */
  const perExtraSaving = pricing ? Math.max(0, giftCost + pricing.baseProfit - pricing.extraProfit) : 0
  const hexOf = (key: string, colorId: string) =>
    kit.hexes?.[key]?.[colorId] ?? colors.find((c) => c.id === colorId)?.hex ?? '#888888'
  const colorName = (id: string) => colors.find((c) => c.id === id)?.name ?? id

  const picked = parts.filter((p) => choices[p.id])
  const subtotal = picked.reduce((s, p) => s + priceOf(p, choices[p.id]), 0)
  const discountFor = (n: number) =>
    pricing ? Math.max(0, n - 1) * perExtraSaving : Number(kit.discounts?.[String(n)] ?? 0) || 0
  const discount = Math.min(discountFor(picked.length), subtotal)
  const kitTotal = subtotal - discount
  // Incitation : remise supplémentaire si le client ajoute une pièce
  const nextDiscount = picked.length < parts.length ? discountFor(picked.length + 1) - discount : 0

  const setPart = (partId: string, choice: PartChoice) => {
    if (!choice && choices[partId]) setLastColor((l) => ({ ...l, [partId]: choices[partId]!.colorId }))
    setChoices((c) => ({ ...c, [partId]: choice }))
    setView('after')
  }

  // Aperçu
  const previewDos = choices.dos ? hexOf('dos', choices.dos.colorId) : null
  const previewSersou = choices.sersou ? hexOf('sersou', choices.sersou.colorId) : null
  const casePart = parts.find((p) => p.id === 'antichoc')
  const caseChoice = choices.antichoc
  const caseVariant = casePart && caseChoice ? variantOf(casePart, caseChoice) : undefined
  const previewCase = caseChoice
    ? { hex: hexOf(caseVariant?.id ?? 'antichoc', caseChoice.colorId), look: caseVariant?.look ?? 'silicone' }
    : null

  // Panier : une ligne par pièce ; la remise du kit est déduite de la pièce la plus chère (prix ronds pour l'admin)
  const cart: CartItem[] = useMemo(() => {
    if (!modelId || picked.length === 0) return []
    const prices = picked.map((p) => priceOf(p, choices[p.id]))
    const top = prices.indexOf(Math.max(...prices))
    // Avec pricing : la pièce la plus chère porte le bénéfice de base + le cadeau, les autres prix de gros + bénéfice en plus
    const shares = prices.map((_, i) => (pricing ? (i === top ? 0 : perExtraSaving) : i === top ? discount : 0))
    const base = { ...product, description: '', photoGallery: undefined, landing: { designs: colors } }
    const items: CartItem[] = picked.map((p, i) => {
      const choice = choices[p.id]!
      const v = variantOf(p, choice)
      return {
        antichoc: {
          ...base,
          id: `${product.id}--${v?.id ?? p.id}`,
          name: v?.orderName ?? p.orderName,
          price: priceOf(p, choice) - shares[i],
          wholesalePrice: wholesaleOf(p, choice),
        },
        selectedPhoneId: modelId,
        selectedColorId: choice.colorId,
      }
    })
    // Cadeau : garde l'id de l'incassable pour que le confirmateur le reconnaisse
    if (kit.gift) {
      items.push({
        antichoc: { ...getScreenProtectorUpsell(), name: kit.gift, price: 0, wholesalePrice: giftCost },
        isUpsell: true,
        selectedPhoneId: modelId,
      })
    }
    return items
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelId, JSON.stringify(choices), discount, product, colors])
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
      trackInitiateCheckout(kitTotal, 'DZD', picked.length)
      trackTikTokInitiateCheckout(kitTotal, 'DZD', [product.id])
    } catch {
      // ignore pixel errors
    }
  }

  const phoneValid = /^0[567]\d{8}$/.test(form.phone.replace(/[\s.-]/g, '').replace(/^\+?213/, '0'))
  const errors = {
    model: !modelId,
    parts: picked.length === 0 || picked.some((p) => !colorOrderable(choices[p.id]!.colorId)),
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
  const fullKitPrice = parts.reduce((s, p) => s + (p.variants?.[0]?.price ?? p.price), 0) - discountFor(parts.length)

  const summaryLines = picked.map((p) => {
    const choice = choices[p.id]!
    const v = variantOf(p, choice)
    return { key: p.id, label: `${p.icon ?? ''} ${p.label}${v ? ` · ${v.label}` : ''} · ${colorName(choice.colorId)}`, price: priceOf(p, choice) }
  })

  /** Pastilles de couleur d'une pièce (teinte propre à la pièce / variante). */
  const swatches = (part: KitBuilderPart, choice: PartChoice) => {
    const key = variantOf(part, choice)?.id ?? part.id
    return (
      <div className="flex gap-3 mt-3">
        {colors.map((c) => {
          const on = choice?.colorId === c.id
          const ok = colorOrderable(c.id)
          return (
            <button
              key={c.id}
              type="button"
              disabled={!ok}
              onClick={() => setPart(part.id, { ...(choice ?? {}), colorId: c.id })}
              className={`flex flex-col items-center gap-1 ${ok ? '' : 'opacity-30 cursor-not-allowed'}`}
              aria-label={`${part.label} ${c.name}`}
              aria-pressed={on}
            >
              <span
                className={`w-10 h-10 rounded-full border-2 transition-all ${on ? 'border-[var(--lp-text)] ring-4 ring-[var(--lp-accent)]/40 scale-110' : 'border-[var(--lp-border-strong)]'}`}
                style={{ background: `linear-gradient(145deg, ${shade(hexOf(key, c.id), 0.25)}, ${hexOf(key, c.id)} 60%, ${shade(hexOf(key, c.id), -0.2)})` }}
              />
              <span className={`text-[11px] font-semibold ${on ? 'text-[var(--lp-text)]' : 'text-[var(--lp-muted)]'}`}>{c.name}</span>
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
          {/* Aperçu collant : reste visible pendant les choix */}
          <div className="sticky top-0 z-30 -mx-4 px-4 pt-2 pb-3 bg-[#0b0b0f]/95 border-b border-[var(--lp-border)]">
            <div className="relative rounded-3xl bg-[var(--lp-surface)] border border-[var(--lp-border)] overflow-hidden">
              <div
                className="h-[24vh] min-h-[160px] max-h-[260px] pt-11 pb-1 px-3 flex justify-center"
                style={{ background: `radial-gradient(60% 70% at 50% 45%, ${accent}33, transparent 70%)` }}
              >
                <PhonePreview dos={previewDos} sersou={previewSersou} antichoc={previewCase} before={view === 'before'} />
              </div>
              {/* Vue éclatée : chaque pièce choisie, avec sa couleur */}
              <div className="grid grid-cols-3 gap-1.5 p-2 border-t border-[var(--lp-border)]">
                {parts.map((p) => {
                  const c = choices[p.id]
                  return (
                    <div key={p.id} className={`flex items-center gap-1.5 rounded-xl px-1.5 py-1 bg-black/30 ${c ? '' : 'opacity-40'}`}>
                      <div className="w-5 h-9 shrink-0">
                        {c ? (
                          <PhonePreview dos={previewDos} sersou={previewSersou} antichoc={previewCase} only={p.id as 'dos' | 'sersou' | 'antichoc'} />
                        ) : (
                          <span className="flex w-full h-full items-center justify-center text-xs">✕</span>
                        )}
                      </div>
                      <span className="text-[10px] font-bold leading-tight min-w-0">
                        {p.label}
                        <span className="block font-semibold text-[var(--lp-muted)] truncate">{c ? colorName(c.colorId) : T.without}</span>
                      </span>
                    </div>
                  )
                })}
              </div>
              <div className="absolute top-3 start-3 inline-flex rounded-full bg-black/50 p-1 text-xs font-bold">
                {(['before', 'after'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setView(v)}
                    className={`px-3 py-1 rounded-full transition-colors ${view === v ? 'text-white' : 'text-white/60'}`}
                    style={view === v ? { backgroundColor: accent } : undefined}
                  >
                    {v === 'before' ? T.before : T.after}
                  </button>
                ))}
              </div>
              <span className="absolute top-3 end-3 px-3 py-1 rounded-full bg-black/70 text-white text-sm font-extrabold">
                {discount > 0 && <span className="text-[11px] font-semibold line-through text-white/60 me-1.5">{fmt(subtotal)}</span>}
                {picked.length ? fmt(kitTotal) : '—'}
              </span>
            </div>
          </div>

          {/* 1. Modèle */}
          <div className="mt-5" data-invalid={err('model')}>
            <p className={`font-extrabold mb-2 ${err('model') ? 'text-red-500' : ''}`}>
              <span className="inline-flex w-6 h-6 items-center justify-center rounded-full text-white text-sm me-2" style={{ backgroundColor: accent }}>1</span>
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

          {/* 2..n. Pièces */}
          {parts.map((part, idx) => {
            const choice = choices[part.id]
            const on = !!choice
            const v = variantOf(part, choice)
            const photoIdx = v?.photo ?? part.photo
            const photo = photoIdx != null && photoIdx >= 0 ? photos[photoIdx] : undefined
            const options: { id: string | null; label: string; price?: number }[] = part.variants?.length
              ? [{ id: null, label: T.without }, ...part.variants.map((x) => ({ id: x.id, label: x.label, price: x.price ?? part.price }))]
              : [{ id: null, label: T.without }, { id: 'on', label: T.with, price: part.price }]
            return (
              <div
                key={part.id}
                className={`mt-5 rounded-3xl border-2 transition-colors overflow-hidden ${on ? 'border-[var(--lp-accent)]/70 bg-[var(--lp-surface)]' : 'border-[var(--lp-border)] bg-[var(--lp-surface)]/60'}`}
              >
                {photo && (
                  <button type="button" onClick={() => setZoomPhoto(photo)} className="block w-full relative">
                    <img src={photo} alt={part.label} loading="lazy" className={`w-full aspect-[2/1] object-cover transition-opacity ${on ? '' : 'opacity-40 grayscale'}`} />
                    <span className="absolute bottom-2 start-2 px-2 py-0.5 rounded-full bg-black/60 text-white text-[11px] font-semibold">🔍 {T.realPhotos}</span>
                  </button>
                )}
                <div className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-extrabold text-lg">
                        <span className="inline-flex w-6 h-6 items-center justify-center rounded-full text-white text-sm me-2" style={{ backgroundColor: accent }}>{idx + 2}</span>
                        {part.icon} {part.label}
                      </p>
                      {(v?.desc || part.desc) && <p className="text-sm text-[var(--lp-muted)] mt-1 leading-relaxed">{v?.desc ?? part.desc}</p>}
                    </div>
                    <span className="shrink-0 font-extrabold" style={{ color: on ? accent : undefined }}>
                      {on ? `+${fmt(priceOf(part, choice))}` : fmt(0)}
                    </span>
                  </div>

                  <div className={`grid gap-2 mt-3 ${options.length > 2 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                    {options.map((o) => {
                      const active = o.id === null ? !on : part.variants?.length ? choice?.variantId === o.id : on
                      return (
                        <button
                          key={o.id ?? 'none'}
                          type="button"
                          onClick={() =>
                            setPart(
                              part.id,
                              o.id === null
                                ? null
                                : { colorId: choice?.colorId ?? lastColor[part.id] ?? defaultColor, variantId: part.variants?.length ? o.id : undefined },
                            )
                          }
                          className={`px-2 py-2.5 rounded-xl border-2 text-sm font-bold leading-tight transition-colors ${
                            active ? 'border-[var(--lp-accent)] bg-[var(--lp-accent)]/15' : 'border-[var(--lp-border-strong)] bg-[var(--lp-surface-2)]'
                          }`}
                        >
                          {o.id === null ? '✕ ' : '✓ '}
                          {o.label}
                          {o.price != null && <span className="block text-xs font-semibold text-[var(--lp-muted)] mt-0.5">{fmt(o.price)}</span>}
                        </button>
                      )
                    })}
                  </div>

                  {on && (
                    <div className="mt-1">
                      <p className="text-sm font-semibold mt-3 text-[var(--lp-muted)]">
                        {T.color} : <span className="text-[var(--lp-text)]">{colorName(choice!.colorId)}</span>
                      </p>
                      {swatches(part, choice)}
                    </div>
                  )}
                </div>
              </div>
            )
          })}

          {showErrors && errors.parts && <p data-invalid="true" className="mt-3 text-sm text-red-500 font-semibold">⚠️ {T.pickPart}</p>}
          {nextDiscount > 0 && picked.length > 0 && (
            <p className="mt-4 p-3 rounded-2xl border-2 border-dashed text-sm font-bold text-center" style={{ borderColor: accent, backgroundColor: `${accent}14` }}>
              💡 {T.discountHint(1, fmt(nextDiscount))}
            </p>
          )}

          <button
            type="button"
            onClick={() => scrollTo(formRef)}
            className="lp-pulse w-full mt-5 py-4 rounded-2xl text-white font-extrabold text-lg shadow-lg"
            style={{ backgroundColor: accent }}
          >
            {T.cta} · {picked.length ? fmt(kitTotal) : '—'} 👇
          </button>
          <p className="mt-2 text-sm text-center text-[var(--lp-muted)]">{T.codNote}</p>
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
        {photos.length > 0 && (
          <section className="mt-10">
            <h2 className="text-2xl font-extrabold mb-4 text-center">{landing.galleryTitle || T.realPhotos}</h2>
            <div className="grid grid-cols-2 gap-2">
              {photos.map((url, i) => (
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
          <h2 className="text-2xl font-extrabold text-center mb-4">{landing.offerTitle || 'اطلب الكيت تاعك'}</h2>
          <form noValidate onSubmit={handleSubmit} onFocus={trackCheckoutOnce} className="space-y-4">
            {/* Récap des choix (modifiables plus haut) */}
            <div className="rounded-2xl bg-[var(--lp-surface-2)] p-4 space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold">{T.summary}</p>
                <button type="button" onClick={() => scrollTo(configRef)} className="text-xs font-bold underline" style={{ color: accent }}>
                  ✏️ بدّل
                </button>
              </div>
              <div data-invalid={err('model')} className={`flex justify-between gap-2 ${err('model') ? 'text-red-500 font-bold' : ''}`}>
                <span>📱 {T.model}</span>
                <span dir="ltr">{modelId ? getModelName(modelId) : '⚠️'}</span>
              </div>
              {err('model') && (
                <select
                  dir="ltr"
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                  className={`${fieldCls(true)} text-start`}
                >
                  <option value="">{T.pickModel}</option>
                  {modelIds.map((m) => (
                    <option key={m} value={m}>{getModelName(m)}</option>
                  ))}
                </select>
              )}
              {summaryLines.length === 0 && <p className="text-red-500 font-semibold">{T.nothing}</p>}
              {summaryLines.map((l) => (
                <div key={l.key} className="flex justify-between gap-2">
                  <span className="truncate">{l.label}</span>
                  <span className="shrink-0">{fmt(l.price)}</span>
                </div>
              ))}
              {discount > 0 && (
                <div className="flex justify-between gap-2 font-bold text-green-500">
                  <span>🎉 {T.discount}</span>
                  <span>-{fmt(discount)}</span>
                </div>
              )}
              {kit.gift && picked.length > 0 && (
                <div className="flex justify-between gap-2 font-semibold" style={{ color: accent }}>
                  <span className="truncate">🎁 {kit.gift}</span>
                  <span className="shrink-0">{T.free}</span>
                </div>
              )}
              <div className="flex justify-between gap-2 text-[var(--lp-muted)]">
                <span>{T.shipping}</span>
                <span>{form.wilaya ? fmt(form.deliveryPrice) : T.shippingTbd}</span>
              </div>
              <div className="flex justify-between gap-2 pt-2 border-t border-[var(--lp-border-strong)] text-base font-extrabold">
                <span>{T.total}</span>
                <span style={{ color: accent }}>{fmt(kitTotal + (form.wilaya ? form.deliveryPrice : 0))}</span>
              </div>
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

      {/* Barre fixe : prix du kit en direct */}
      {!formVisible && !confirmed && (
        <div className="fixed bottom-0 inset-x-0 z-40 p-3 bg-[var(--lp-bar)] border-t border-[var(--lp-border)]">
          <div className="max-w-xl mx-auto flex items-center gap-3">
            <div className="shrink-0 leading-tight">
              <p className="text-lg font-extrabold" style={{ color: accent }}>{picked.length ? fmt(kitTotal) : fmt(fullKitPrice)}</p>
              {discount > 0 && <p className="text-xs text-green-500 font-bold">{T.save} {fmt(discount)}</p>}
            </div>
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
