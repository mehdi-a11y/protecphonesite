import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import type { Antichoc } from '../data'
import { ALL_IPHONE_MODELS, fetchProductById, getModelName } from '../data'
import { apiGetLandingBySlug } from '../api'
import { themeVars } from './GeneralProductLanding'
import { trackViewContent } from '../facebookPixel'
import { trackTikTokViewContent } from '../tiktokPixel'

interface Props {
  product: Antichoc
  title?: string | null
}

interface Entry {
  slug: string
  label: string
  product: Antichoc
}

const DEFAULT_ACCENT = '#3b82f6'

/** « iPhone 13 Pro Max » → « 13 Pro Max » pour des pastilles compactes */
/** Modèles compatibles (ids en simples chaînes : inclut les modèles hors boutique) */
const compat = (p: Antichoc): string[] => (p.compatibleWith ?? []) as string[]

const shortModel = (id: string) => getModelName(id).replace(/^iPhone\s*/i, '')

/**
 * Page vitrine : plusieurs produits (chacun avec sa propre page /p/<slug>) ; le client filtre
 * par modèle d'iPhone, voit les packs disponibles et ouvre celui qu'il veut commander.
 */
export function CollectionLanding({ product, title }: Props) {
  const landing = product.landing ?? {}
  const dark = landing.theme !== 'light'
  const accent = landing.accentColor || DEFAULT_ACCENT
  const location = useLocation()
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [model, setModel] = useState('')

  useEffect(() => {
    let cancelled = false
    const lines = (landing.collection ?? []).map((l) => l.split('|').map((x) => x.trim()))
    Promise.all(
      lines.map(async ([slug, label]) => {
        const page = await apiGetLandingBySlug(slug).catch(() => null)
        if (!page) return null
        const p = await fetchProductById(page.antichocId).catch(() => null)
        return p ? { slug, label: label || page.title || p.name, product: p } : null
      }),
    ).then((res) => {
      if (!cancelled) setEntries(res.filter((e): e is Entry => e !== null))
    })
    return () => {
      cancelled = true
    }
  }, [landing.collection])

  useEffect(() => {
    trackViewContent(title ?? product.name, [product.id])
    trackTikTokViewContent(title ?? product.name, [product.id])
  }, [product.id, product.name, title])

  // Modèles proposés par au moins un produit, dans l'ordre de sortie
  const models = useMemo(() => {
    const set = new Set((entries ?? []).flatMap((e) => compat(e.product)))
    return ALL_IPHONE_MODELS.filter((m) => set.has(m.id))
  }, [entries])

  const visible = (entries ?? []).filter((e) => !model || compat(e.product).includes(model))

  const linkFor = (slug: string) => {
    const params = new URLSearchParams(location.search)
    if (model) params.set('model', model)
    const qs = params.toString()
    return `/p/${slug}${qs ? `?${qs}` : ''}`
  }

  return (
    <div dir="rtl" lang="ar" className="min-h-screen pb-10" style={{ ...themeVars(dark, accent), color: 'var(--lp-text)' }}>
      <div className="text-center text-xs sm:text-sm font-bold py-2 px-3 text-white" style={{ background: accent }}>
        {landing.topBanner || 'التوصيل لـ 58 ولاية · الدفع عند الاستلام'}
      </div>

      <header className="max-w-3xl mx-auto px-4 pt-6 pb-4 text-center">
        {landing.badge && (
          <span className="inline-block text-xs font-bold px-3 py-1 rounded-full mb-3" style={{ background: `${accent}22`, color: accent }}>
            {landing.badge}
          </span>
        )}
        <h1 className="text-2xl sm:text-3xl font-extrabold leading-snug">
          {title ?? product.name}
          {landing.headlineHighlight && (
            <span className="block mt-1" style={{ color: accent }}>
              {landing.headlineHighlight}
            </span>
          )}
        </h1>
        {landing.subtitle && <p className="mt-3 text-sm sm:text-base" style={{ color: 'var(--lp-muted)' }}>{landing.subtitle}</p>}
      </header>

      {landing.video && (
        <div className="max-w-md mx-auto px-4 mb-6">
          <video
            src={landing.video}
            className="w-full rounded-2xl"
            style={{ background: '#000' }}
            autoPlay
            muted
            loop
            playsInline
            controls
            preload="metadata"
          />
        </div>
      )}

      <section className="max-w-3xl mx-auto px-4">
        <h2 className="text-lg font-extrabold mb-3 text-center">{landing.collectionTitle || 'اختار تيليفونك وشوف الباكات المتوفرة'}</h2>
        {models.length > 0 && (
          <div dir="ltr" className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 mb-5">
            {[{ id: '', name: 'الكل' }, ...models].map((m) => {
              const active = model === m.id
              return (
                <button
                  key={m.id || 'all'}
                  type="button"
                  onClick={() => setModel(m.id)}
                  className="text-[11px] sm:text-xs font-bold px-1 py-2 rounded-lg border transition leading-tight"
                  style={
                    active
                      ? { background: accent, borderColor: accent, color: '#fff' }
                      : { background: 'var(--lp-surface)', borderColor: 'var(--lp-border-strong)', color: 'var(--lp-text)' }
                  }
                >
                  {m.id ? shortModel(m.id) : m.name}
                </button>
              )
            })}
          </div>
        )}

        {entries === null ? (
          <p className="text-center py-10" style={{ color: 'var(--lp-muted)' }}>...</p>
        ) : visible.length === 0 ? (
          <p className="text-center py-10" style={{ color: 'var(--lp-muted)' }}>ما كاش باك متوفر لهاد الموديل حاليا</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {visible.map(({ slug, label, product: p }) => {
              const oldPrice = p.landing?.oldPrice
              const ids = ALL_IPHONE_MODELS.map((m) => m.id).filter((id) => compat(p).includes(id))
              return (
                <Link
                  key={slug}
                  to={linkFor(slug)}
                  className="block rounded-2xl overflow-hidden border"
                  style={{ background: 'var(--lp-surface)', borderColor: 'var(--lp-border-strong)', boxShadow: '0 10px 30px var(--lp-shadow)' }}
                >
                  {p.photoUrl && <img src={p.photoUrl} alt={label} loading="lazy" className="w-full aspect-square object-cover" />}
                  <div className="p-4">
                    <h3 className="font-extrabold text-base leading-snug">{label}</h3>
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className="text-xl font-extrabold" style={{ color: accent }}>{p.price} دج</span>
                      {oldPrice && oldPrice > p.price && (
                        <span className="text-sm line-through" style={{ color: 'var(--lp-faint)' }}>{oldPrice} دج</span>
                      )}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1" dir="ltr">
                      {ids.map((id) => (
                        <span
                          key={id}
                          className="text-[11px] px-2 py-0.5 rounded-full"
                          style={
                            id === model
                              ? { background: accent, color: '#fff' }
                              : { background: 'var(--lp-surface-2)', color: 'var(--lp-muted)' }
                          }
                        >
                          {shortModel(id)}
                        </span>
                      ))}
                    </div>
                    <div className="mt-4 text-center font-extrabold text-white rounded-xl py-3" style={{ background: accent }}>
                      {landing.ctaText || 'شوف التفاصيل واطلب'}
                    </div>
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </section>

      <p className="text-center text-xs mt-8" style={{ color: 'var(--lp-faint)' }}>
        🚚 توصيل لـ 58 ولاية · 💵 الدفع عند الاستلام
      </p>
    </div>
  )
}
