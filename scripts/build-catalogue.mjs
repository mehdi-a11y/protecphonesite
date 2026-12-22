import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { execFileSync } from 'child_process'
/**
 * Catalogue d'emballage pour les employés : chaque produit des landings (nom comme sur la commande,
 * photo de chaque couleur, contenu du colis). Résultat : public/catalogue/ → www.protecphone.shop/catalogue
 *
 * Usage (sur le PC, ffmpeg nécessaire pour les miniatures) :
 *   node scripts/build-catalogue.mjs [chemin/vers/ffmpeg]
 * Puis commit + déploiement habituel (npm run build sur le VPS).
 */
import { fileURLToPath } from 'url'
import { dirname, resolve } from 'path'
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(repo, 'public', 'catalogue')
const ff = process.argv[2] || 'ffmpeg'
const SKIP = new Set(['vitrine-packs', 'guess-4g'])
rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'img'), { recursive: true })
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const thumb = (dir, file) => {
  const name = `${dir}--${file.replace(/\.[^.]+$/, '')}.jpg`
  const dest = join(out, 'img', name)
  if (!existsSync(dest)) execFileSync(ff, ['-v', 'error', '-y', '-i', join(repo, 'landings', dir, file), '-vf', 'scale=360:360:force_original_aspect_ratio=increase,crop=360:360', '-q:v', '6', dest])
  return `img/${name}`
}
const products = []
for (const dir of readdirSync(join(repo, 'landings')).sort()) {
  if (SKIP.has(dir)) continue
  const f = join(repo, 'landings', dir, 'landing.json')
  if (!existsSync(f)) continue
  const j = JSON.parse(readFileSync(f, 'utf8'))
  const L = j.landing || {}
  const photos = j.photos || []
  const contents = (L.packDetails || []).map((l) => l.split('|')[1]?.trim() || l.trim())
  const extra = [...(L.includes || []).map((l) => l.split('|')[0].trim()), L.gift ? `${L.gift} (هدية)` : ''].filter(Boolean)
  const box = contents.length ? contents : extra
  let colors = (L.designs || []).map((d) => ({ name: d.name, id: d.id, img: d.photo ? thumb(dir, d.photo) : null, hex: d.hex }))
  const designFiles = new Set((L.designs || []).map((d) => d.photo).filter(Boolean))
  let others = photos.filter((p) => !designFiles.has(p))
  if (!colors.some((c) => c.img)) others = photos
  products.push({ dir, name: j.name, title: j.title, price: j.price, box, colors, others: others.slice(0, 4).map((p) => thumb(dir, p)) })
}
const cards = products.map((p) => `
<article class="card" data-q="${esc((p.name + ' ' + p.title + ' ' + p.colors.map((c) => c.name).join(' ')).toLowerCase())}">
  <header><h2>${esc(p.name)}</h2><p class="ar" dir="rtl">${esc(p.title)}</p><span class="price">${p.price.toLocaleString('fr-FR')} DA</span></header>
  ${p.box.length ? `<div class="box"><b>Dans le colis</b><ul dir="rtl">${p.box.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
  ${p.colors.length ? `<div class="grid">${p.colors.map((c) => `<figure>${c.img ? `<img src="${c.img}" alt="${esc(c.name)}" loading="lazy">` : `<span class="sw" style="background:${esc(c.hex)}"></span>`}<figcaption dir="rtl">${esc(c.name)}</figcaption></figure>`).join('')}</div>` : ''}
  ${p.others.length ? `<div class="grid more">${p.others.map((src) => `<figure><img src="${src}" alt="" loading="lazy"></figure>`).join('')}</div>` : ''}
</article>`).join('')
const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Catalogue emballage</title>
<meta name="robots" content="noindex,nofollow">
<meta name="claude:search" content="Catalogue photo des produits pour l'emballage des commandes : chaque produit avec son nom tel qu'il apparaît sur la commande, ses couleurs en photo et le contenu du colis. Recherche par nom ou couleur, imprimable.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@700&family=Inter:wght@400;600&family=Cairo:wght@600;700&display=swap" rel="stylesheet">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#0c0c0c);--ink:light-dark(#0c0c0c,#f4f4f4);--mute:light-dark(#555,#aaa);--line:light-dark(#e5e5e5,#2a2a2a);--mint:#b8f5d0;--card:light-dark(#fff,#151515)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,sans-serif;overflow-x:clip}
.top{background:var(--mint);color:#0c0c0c;padding:28px 16px 20px}
.top div{max-width:1240px;margin:auto}
h1{font:700 clamp(32px,6vw,48px)/1.05 'Space Grotesk',sans-serif;margin:0 0 8px}
.top p{margin:0 0 14px;max-width:62ch}
input{width:100%;max-width:520px;font:16px Inter,sans-serif;padding:12px 14px;border:2px solid #0c0c0c;border-radius:12px;background:#fff;color:#0c0c0c}
input:focus{outline:3px solid #0c0c0c;outline-offset:2px}
main{max-width:1240px;margin:auto;padding:20px 16px 40px;display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(min(100%,360px),1fr))}
.card{border:1px solid var(--line);border-radius:16px;padding:16px;background:var(--card);break-inside:avoid}
.card header{position:relative;padding-inline-end:84px}
h2{font:700 18px/1.25 'Space Grotesk',sans-serif;margin:0}
.ar{font:600 14px/1.5 Cairo,sans-serif;color:var(--mute);margin:4px 0 0}
.price{position:absolute;top:0;inset-inline-end:0;background:#0c0c0c;color:var(--mint);font-weight:600;font-size:14px;padding:4px 10px;border-radius:999px}
.box{margin-top:12px;border-radius:12px;background:light-dark(#f3f3f3,#1f1f1f);padding:10px 12px;font-size:14px}
.box ul{margin:6px 0 0;padding:0 18px 0 0;font-family:Cairo,sans-serif}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px;margin-top:12px}
figure{margin:0}
figure img,.sw{display:block;width:100%;aspect-ratio:1;object-fit:cover;border-radius:10px;border:1px solid var(--line)}
figcaption{font:700 14px Cairo,sans-serif;text-align:center;margin-top:2px}
.more figure img{opacity:.9}
.empty{grid-column:1/-1;text-align:center;color:var(--mute)}
@media print{.top input{display:none}main{display:block}.card{margin-bottom:12px}}
</style></head><body>
<section class="top"><div><h1>Catalogue emballage</h1><p>Le nom en gras est celui écrit sur la commande. Vérifiez la couleur sur la photo avant de fermer le colis, puis ajoutez ce qui est listé dans « Dans le colis ».</p>
<input id="q" type="search" placeholder="Chercher un produit ou une couleur (ex. MagSafe, وردي)…" aria-label="Chercher"></div></section>
<main id="list">${cards}<p class="empty" id="none" hidden>Aucun produit trouvé.</p></main>
<script>{const q=document.getElementById('q'),cards=[...document.querySelectorAll('.card')],none=document.getElementById('none');q.addEventListener('input',()=>{const v=q.value.trim().toLowerCase();let n=0;for(const c of cards){const ok=!v||c.dataset.q.includes(v);c.hidden=!ok;n+=ok}none.hidden=n>0})}</script>
</body></html>`
writeFileSync(join(out, 'index.html'), html)
console.log(products.length, 'produits')
