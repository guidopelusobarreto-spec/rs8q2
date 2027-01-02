// Existencias de la casa: viales cerrados por producto y qué sustancias se comparten entre las personas de la app.
// settings/vialStock = { n: { productId: cerrados }, share: { sustancia: sí/no }, max: { productId: ml que caben, 3 o 2,5 }, def: sí/no para las demás, set: fecha }.
import { esc, $, $$, toast, fmtDate, fmtNum } from './ui.js';
import { todayISO } from './model.js';
import { subKey, homeVials } from './vial.js';

const isVial = (p) => /vial/i.test(p.form || '') && Number(p.unitContent) > 0;
export async function getStock(ctx) { return { id: 'vialStock', n: {}, share: {}, max: {}, def: null, set: '', ...((await ctx.store.get('settings', 'vialStock')) || {}) }; }
export const putStock = (ctx, st) => ctx.store.put('settings', { ...st, id: 'vialStock' });
// Cerrados de una sustancia: [{ id, mg, n }], de menos a más mg.
export const sealedOf = (st, products, key) => products.filter((p) => isVial(p) && subKey(p.substance) === key && st.n[p.id] > 0)
  .map((p) => ({ id: p.id, mg: Number(p.unitContent), n: st.n[p.id] })).sort((a, b) => a.mg - b.mg);
export const sealedText = (list) => list.map((x) => `${x.n} de ${fmtNum(x.mg)}\u00a0mg`).join(' y ');
// Al preparar un vial se descuenta uno cerrado de esos mg; al corregir los mg, se devuelve el que no era.
export async function takeVial(ctx, key, mg, { back = null } = {}) {
  const st = await getStock(ctx), ps = (await ctx.model.products()).filter((p) => isVial(p) && subKey(p.substance) === key);
  if (!st.set) return null;
  const of = (x) => ps.filter((p) => Number(p.unitContent) === Number(x)).sort((a, b) => (st.n[b.id] || 0) - (st.n[a.id] || 0))[0];
  const prev = back != null && Number(back) !== Number(mg) ? of(back) : null, now = back != null && Number(back) === Number(mg) ? null : of(mg);
  if (prev) st.n[prev.id] = (st.n[prev.id] || 0) + 1;
  if (now && st.n[now.id] > 0) st.n[now.id] -= 1;
  if (prev || now) await putStock(ctx, st);
  return sealedOf(st, ps, key);
}
// Enlace preparado: #/existencias?v=reta15.2_reta30.8&p=pt-141_kisspeptin-10 (v: viales que había, contando el abierto; p: los que no se comparten).
export function parseStockLink(q) {
  const v = Object.fromEntries(String(q.v || '').split('_').map((x) => x.split('.')).filter(([id, n]) => id && /^\d{1,3}$/.test(n || '')).map(([id, n]) => [id, Number(n)]));
  return Object.keys(v).length || q.p ? { n: v, own: String(q.p || '').split('_').filter(Boolean) } : null;
}

export async function existencias(view, r, ctx) {
  const m = ctx.model, all = (await m.products()).filter(isVial), st = await getStock(ctx), link = parseStockLink(r.query), people = await m.profiles();
  const plans = ctx.profileId ? await m.list('plans', ctx.profileId) : [], home = ctx.profileId ? await homeVials(ctx, plans, await m.list('administrations', ctx.profileId)) : null;
  // Viales ya abiertos y sin caducar: no son «cerrados», así que se restan de lo que trae el enlace.
  const open = {};
  for (const pr of people) for (const p of await m.list('plans', pr.id)) if (p.vial && todayISO() <= (home?.expiry(p.vial) || '')) {
    const k = subKey((await m.product(p.productId))?.substance || p.substance), x = all.find((y) => subKey(y.substance) === k && Number(y.unitContent) === Number(p.vial.mg));
    if (x) (open[x.id] ||= new Set()).add(`${p.vial.date}T${p.vial.time || ''}`);
  }
  // El enlace puede abrirse en otro navegador, que no tiene los datos de la app.
  if (!people.length) { view.innerHTML = '<div class="card"><h1>Viales que tenemos</h1><p>En este navegador la app no tiene tus datos. Ábrela como siempre, desde su icono, y entra en <strong>Viales → Anotar los que hay</strong>.</p></div>'; return; }
  const show = all.filter((p) => p.status !== 'mercado' || st.n[p.id] > 0 || link?.n[p.id] != null), groups = new Map();
  for (const p of show) { const k = subKey(p.substance); if (!groups.has(k)) groups.set(k, { k, name: p.substance, vials: [] }); groups.get(k).vials.push(p); }
  const val = (p) => (link ? Math.max(0, (link.n[p.id] ?? st.n[p.id] ?? 0) - (link.n[p.id] != null ? open[p.id]?.size || 0 : 0)) : st.n[p.id] || 0);
  const shared = (k) => (link ? !link.own.includes(k) : st.share[k] ?? st.def ?? false);
  const list = [...groups.values()].sort((a, b) => Number(b.vials.some((p) => val(p) > 0)) - Number(a.vials.some((p) => val(p) > 0)) || a.name.localeCompare(b.name, 'es'));
  view.innerHTML = `<h1>Viales que tenemos</h1>
    ${link ? '<div class="guide"><p>Viene rellenado desde un enlace. Repásalo, cambia lo que no sea y guarda.</p><button class="ok" form="stock">Guardar</button></div>' : ''}
    <p class="small">Cuenta solo los <strong>cerrados</strong>. Cuando anotas un vial preparado se descuenta uno.</p>
    <form id="stock">${list.map((g) => `<div class="card stock"><h2>${esc(g.name)}</h2>
      ${g.vials.sort((a, b) => a.unitContent - b.unitContent).map((p) => `<div class="stockrow"><span>${fmtNum(p.unitContent)} mg${open[p.id] ? `<span class="small">${open[p.id].size} abierto aparte</span>` : ''}</span>
        <span class="step"><button type="button" class="sec slim" data-d="-1" aria-label="Quitar uno de ${esc(g.name)} ${fmtNum(p.unitContent)} mg">−</button><input name="n_${esc(p.id)}" type="number" min="0" max="999" step="1" inputmode="numeric" value="${val(p)}" aria-label="${esc(g.name)} ${fmtNum(p.unitContent)} mg, viales cerrados"><button type="button" class="sec slim" data-d="1" aria-label="Añadir uno de ${esc(g.name)} ${fmtNum(p.unitContent)} mg">+</button></span></div>`).join('')}
      ${people.length > 1 ? `<label class="check"><input type="checkbox" name="s_${esc(g.k)}"${shared(g.k) ? ' checked' : ''}> Lo compartimos (${people.map((x) => esc(x.name)).join(' y ')})</label>` : ''}</div>`).join('')}
      <div class="row"><button class="ok">Guardar</button><a class="btn ghost" href="#/viales">Cancelar</a></div></form>
    ${people.length > 1 ? '<p class="small muted">Lo ideal es un vial por persona. Si lo compartís: aguja y jeringa nuevas cada vez que alguien saque líquido, y nunca volver a meter una usada.</p>' : ''}
    ${st.set ? `<p class="small muted">Última revisión: ${esc(fmtDate(st.set))}.</p>` : ''}`;
  $$('[data-d]', view).forEach((b) => b.addEventListener('click', () => { const i = b.parentElement.querySelector('input'); i.value = Math.max(0, (Number(i.value) || 0) + Number(b.dataset.d)); }));
  $('#stock').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, next = { ...st, n: { ...st.n }, share: { ...st.share }, def: link && people.length > 1 ? true : st.def, set: todayISO() };
    for (const p of show) next.n[p.id] = Math.max(0, Math.floor(Number(f.elements[`n_${p.id}`].value) || 0));
    if (people.length > 1) for (const g of list) next.share[g.k] = f.elements[`s_${g.k}`].checked;
    await putStock(ctx, next); toast('Existencias guardadas'); location.hash = '#/viales';
  });
}
