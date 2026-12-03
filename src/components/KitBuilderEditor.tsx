import type { KitBuilderConfig, KitBuilderPart, KitBuilderVariant, LandingDesign } from '../data'

/** Éditeur admin du configurateur de kit : prix, pièces, variantes et photo de chaque couleur. */
interface Props {
  kit: KitBuilderConfig
  gallery: string[]
  colors: LandingDesign[]
  onChange: (kit: KitBuilderConfig) => void
  /** Ajoute la photo à la galerie puis applique `assign` avec son index. */
  onUpload: (file: File, assign: (kit: KitBuilderConfig, index: number) => KitBuilderConfig) => void
}

const fieldCls =
  'w-full px-3 py-2 rounded-lg bg-brand-dark border border-white/10 text-white text-sm focus:border-brand-accent focus:outline-none'
const btnCls = 'px-3 py-1.5 rounded-lg bg-white/10 text-white text-xs hover:bg-white/20'
const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}`
const num = (v: string) => (v === '' ? 0 : Number(v) || 0)

type Target = { pi: number; vi?: number }

export default function KitBuilderEditor({ kit, gallery, colors, onChange, onUpload }: Props) {
  const parts = kit.parts ?? []
  const pricing = kit.pricing ?? { baseProfit: 2000, extraProfit: 500, giftCost: 0 }
  const giftCost = pricing.giftCost ?? 0

  const setParts = (next: KitBuilderPart[]) => onChange({ ...kit, parts: next })
  const patchPart = (pi: number, patch: Partial<KitBuilderPart>) =>
    setParts(parts.map((p, i) => (i === pi ? { ...p, ...patch } : p)))
  const patchVariant = (pi: number, vi: number, patch: Partial<KitBuilderVariant>) =>
    patchPart(pi, { variants: (parts[pi].variants ?? []).map((v, i) => (i === vi ? { ...v, ...patch } : v)) })

  // Photo d'une couleur pour une pièce ou une variante
  const withColorPhoto = (k: KitBuilderConfig, t: Target, colorId: string, index: number): KitBuilderConfig => ({
    ...k,
    parts: k.parts.map((p, i) => {
      if (i !== t.pi) return p
      if (t.vi == null) return { ...p, colorPhotos: { ...(p.colorPhotos ?? {}), [colorId]: index } }
      return {
        ...p,
        variants: (p.variants ?? []).map((v, j) =>
          j === t.vi ? { ...v, colorPhotos: { ...(v.colorPhotos ?? {}), [colorId]: index } } : v,
        ),
      }
    }),
  })

  const piecePrice = (wholesale: number) => wholesale + giftCost + pricing.baseProfit
  const extraPrice = (wholesale: number) => wholesale + pricing.extraProfit

  const photoGrid = (t: Target, map: Record<string, number> | undefined) => (
    <div className="space-y-1.5">
      <p className="text-[11px] text-brand-muted">Photo de chaque couleur (cliquez une miniature, ou envoyez une nouvelle photo nette) :</p>
      {colors.map((c) => {
        const idx = map?.[c.id] ?? -1
        return (
          <div key={c.id} className="flex items-center gap-2">
            <div className="w-16 shrink-0 text-[11px] text-white flex items-center gap-1">
              <span className="w-3 h-3 rounded-full border border-white/20" style={{ background: c.hex || '#888' }} />
              <span className="truncate" dir="auto">{c.name}</span>
            </div>
            {gallery[idx] ? (
              <img src={gallery[idx]} alt="" className="w-12 h-14 object-cover rounded border-2 border-brand-accent shrink-0" />
            ) : (
              <div className="w-12 h-14 rounded border border-dashed border-white/20 text-[9px] text-brand-muted grid place-items-center shrink-0">aucune</div>
            )}
            <label className="shrink-0 cursor-pointer px-2 py-1 rounded bg-brand-accent/20 text-[10px] text-white hover:bg-brand-accent/30">
              Envoyer
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) onUpload(file, (k, i) => withColorPhoto(k, t, c.id, i))
                }}
              />
            </label>
            <div className="flex gap-1 overflow-x-auto">
              {gallery.map((url, gi) => (
                <button
                  key={gi}
                  type="button"
                  onClick={() => onChange(withColorPhoto(kit, t, c.id, gi))}
                  className={`shrink-0 w-8 h-8 rounded overflow-hidden border-2 ${idx === gi ? 'border-brand-accent' : 'border-transparent opacity-50'}`}
                >
                  <img src={url} alt="" className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )

  return (
    <div className="space-y-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
      <p className="text-xs font-semibold text-emerald-400 uppercase tracking-wider">Configurateur de kit</p>

      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="block text-[11px] text-brand-muted mb-1">Bénéfice 1re pièce (DA)</label>
          <input type="number" min={0} value={pricing.baseProfit} className={fieldCls}
            onChange={(e) => onChange({ ...kit, pricing: { ...pricing, baseProfit: num(e.target.value) } })} />
        </div>
        <div>
          <label className="block text-[11px] text-brand-muted mb-1">Bénéfice par pièce en plus</label>
          <input type="number" min={0} value={pricing.extraProfit} className={fieldCls}
            onChange={(e) => onChange({ ...kit, pricing: { ...pricing, extraProfit: num(e.target.value) } })} />
        </div>
        <div>
          <label className="block text-[11px] text-brand-muted mb-1">Coût du cadeau (DA)</label>
          <input type="number" min={0} value={giftCost} className={fieldCls}
            onChange={(e) => onChange({ ...kit, pricing: { ...pricing, giftCost: num(e.target.value) } })} />
        </div>
      </div>
      <div>
        <label className="block text-[11px] text-brand-muted mb-1">Cadeau offert avec chaque commande (vide = aucun)</label>
        <input type="text" dir="auto" value={kit.gift ?? ''} className={fieldCls}
          onChange={(e) => onChange({ ...kit, gift: e.target.value || undefined })} />
      </div>
      <p className="text-[11px] text-brand-muted">
        Prix client = prix de gros + coût du cadeau + bénéfice 1re pièce ; chaque pièce en plus = son prix de gros + bénéfice par pièce en plus.
        Couleurs : modifiez-les dans « Motifs » ci-dessus (nom + pastille).
      </p>

      {parts.map((part, pi) => (
        <div key={part.id} className="rounded-lg border border-white/10 p-2 space-y-2">
          <div className="flex items-center gap-2">
            <input type="text" value={part.icon ?? ''} placeholder="📱" className={`${fieldCls} !w-14 text-center`}
              onChange={(e) => patchPart(pi, { icon: e.target.value })} />
            <input type="text" dir="auto" value={part.label} placeholder="Nom affiché" className={fieldCls}
              onChange={(e) => patchPart(pi, { label: e.target.value })} />
            <button type="button" disabled={pi === 0} title="Monter"
              onClick={() => setParts(parts.map((p, i) => (i === pi - 1 ? parts[pi] : i === pi ? parts[pi - 1] : p)))}
              className="shrink-0 w-8 h-8 rounded bg-white/10 text-white disabled:opacity-30">↑</button>
            <button type="button" title="Retirer la pièce"
              onClick={() => confirm(`Retirer « ${part.label} » du kit ?`) && setParts(parts.filter((_, i) => i !== pi))}
              className="shrink-0 w-8 h-8 rounded bg-red-500/20 text-red-400">×</button>
          </div>
          <input type="text" value={part.orderName} placeholder="Nom dans les commandes" className={fieldCls}
            onChange={(e) => patchPart(pi, { orderName: e.target.value })} />
          <textarea rows={2} dir="auto" value={part.desc ?? ''} placeholder="Description (facultatif)" className={`${fieldCls} resize-y`}
            onChange={(e) => patchPart(pi, { desc: e.target.value || undefined })} />

          {part.variants?.length ? (
            <div className="space-y-2">
              {part.variants.map((v, vi) => (
                <div key={v.id} className="rounded-lg bg-white/5 p-2 space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-brand-muted shrink-0">Modèle {vi + 1}</span>
                    <input type="text" dir="auto" value={v.label} placeholder="Nom affiché" className={fieldCls}
                      onChange={(e) => patchVariant(pi, vi, { label: e.target.value })} />
                    <button type="button" title="Retirer ce modèle"
                      onClick={() => confirm(`Retirer « ${v.label} » ?`) &&
                        patchPart(pi, { variants: (part.variants ?? []).filter((_, j) => j !== vi) })}
                      className="shrink-0 w-8 h-8 rounded bg-red-500/20 text-red-400">×</button>
                  </div>
                  <input type="text" value={v.orderName} placeholder="Nom dans les commandes" className={fieldCls}
                    onChange={(e) => patchVariant(pi, vi, { orderName: e.target.value })} />
                  <textarea rows={2} dir="auto" value={v.desc ?? ''} placeholder="Description (facultatif)" className={`${fieldCls} resize-y`}
                    onChange={(e) => patchVariant(pi, vi, { desc: e.target.value || undefined })} />
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] text-brand-muted shrink-0">Prix de gros (DA)</label>
                    <input type="number" min={0} value={v.wholesale ?? 0} className={`${fieldCls} !w-28`}
                      onChange={(e) => patchVariant(pi, vi, { wholesale: num(e.target.value) })} />
                    <span className="text-[11px] text-brand-muted">
                      → seul : {piecePrice(v.wholesale ?? 0)} DA · en plus : {extraPrice(v.wholesale ?? 0)} DA
                    </span>
                  </div>
                  {photoGrid({ pi, vi }, v.colorPhotos)}
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <label className="text-[11px] text-brand-muted shrink-0">Prix de gros (DA)</label>
                <input type="number" min={0} value={part.wholesale ?? 0} className={`${fieldCls} !w-28`}
                  onChange={(e) => patchPart(pi, { wholesale: num(e.target.value) })} />
                <span className="text-[11px] text-brand-muted">
                  → seul : {piecePrice(part.wholesale ?? 0)} DA · en plus : {extraPrice(part.wholesale ?? 0)} DA
                </span>
              </div>
              {photoGrid({ pi }, part.colorPhotos)}
            </>
          )}
          <button type="button" className={btnCls}
            onClick={() => {
              const base: KitBuilderVariant[] = part.variants?.length
                ? part.variants
                : [{ id: `${part.id}-1`, label: part.label, orderName: part.orderName, desc: part.desc, wholesale: part.wholesale, colorPhotos: part.colorPhotos }]
              patchPart(pi, {
                variants: [...base, { id: uid(part.id), label: 'Nouveau modèle', orderName: `${part.orderName} (nouveau)`, wholesale: 0 }],
              })
            }}>
            + Ajouter un modèle (ex. silicone / MagSafe)
          </button>
        </div>
      ))}

      <button type="button" className={btnCls}
        onClick={() => setParts([...parts, { id: uid('piece'), label: 'Nouvelle pièce', orderName: 'Kit · Nouvelle pièce', icon: '🧩', price: 0, wholesale: 0 }])}>
        + Ajouter une pièce
      </button>
    </div>
  )
}
