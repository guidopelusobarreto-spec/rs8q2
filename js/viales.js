// Pantalla «Viales»: cómo se prepara cada vial de la lista. Junta el contenido del vial (catálogo), las cantidades del plan
// o del protocolo de la persona y calcula las marcas de jeringa con varias cantidades de agua. No dice cuánta agua usar.
// Los pasos son normas generales de higiene e inyección, con su fuente.
import { esc, $$, fmtNum, fmtDate } from './ui.js';
import { todayISO, planEnd, phaseFor } from './model.js';
import { scheduleFor, parseFrequency, amountText } from './schedule.js';
import { cleanInline } from './text.js';
import { doseVolume, vialStatus, vialDialog, vialDays } from './vial.js';

const WATERS = [1, 2, 3];
export const subKey = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[\s(—+]/)[0];
const isVial = (p) => /vial/i.test(p.form || '') && Number(p.unitContent) > 0;
const SRC = {
  cdc: ['CDC, seguridad de las inyecciones', 'https://stacks.cdc.gov/view/cdc/31788/cdc_31788_DS1.pdf'],
  tesa: ['DailyMed, Egrifta WR', 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=839334d3-8c1d-4c26-9036-2ab524a6ea75'],
  pt: ['DailyMed, Vyleesi', 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=f1d0c1b5-2f39-4bad-a6a4-0066e3ad5dcf'],
};
const link = ([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${esc(t)}</a>`;
// Lo que dice una ficha oficial, si existe. Revisado el 28-12-2026.
const OFFICIAL = [
  [/^tesa/, `La referencia oficial más cercana es Egrifta WR: vial de 11,6 mg con 1,3 ml de agua bacteriostática (8 mg/ml), girar sin agitar, guardar a <strong>temperatura ambiente</strong> (20–25 °C) y desechar a los <strong>7 días</strong>. Tu vial es otro producto: sirve de orientación, no de receta. Por eso aquí se cuentan 7 días y no 28. ${link(SRC.tesa)}.`],
  [/^pt141/, `El medicamento oficial (Vyleesi) viene ya disuelto en una pluma: no da instrucciones para un vial en polvo. ${link(SRC.pt)}.`],
  [/^reta/, 'Sigue en investigación: no hay medicamento autorizado ni preparación oficial.'],
];
const officialFor = (id) => OFFICIAL.find(([re]) => re.test(id))?.[1] || 'No consta una ficha oficial para preparar este vial.';

// Tomas previstas en N días según la frecuencia (a demanda: el máximo semanal de tu texto).
export function dosesInDays(sc, days) {
  const w = days / 7, n = sc.perDay || 1;
  switch (sc.kind) {
    case 'daily': return n * days;
    case 'days': return Math.round(sc.days.length * n * w);
    case 'weekly': return Math.round((sc.perWeek || 1) * w);
    case 'everyN': case 'interval': return sc.everyN > 0 ? (Math.floor((days - 1) / sc.everyN) + 1) * n : null;
    case 'demand': return sc.maxPerWeek ? Math.round(sc.maxPerWeek * w) : null;
    default: return null;
  }
}
// Cuánto se aprovecha un vial antes de caducar.
export function vialUse(mg, dose, unit, sc, days) {
  const v = doseVolume({ mg, ml: 1 }, dose, unit);
  if (!v) return null;
  const perVial = Math.floor(mg / v.mg + 1e-9), n = dosesInDays(sc, days);
  if (n == null) return { perVial, n: null };
  const used = Math.min(n, perVial);
  return { perVial, n: used, runsOut: n >= perVial, left: Math.round((mg - used * v.mg) * 1000) / 1000 };
}

// Viales de la lista: los del plan y del protocolo; los de «mercado» solo si un plan los usa.
export async function vialList(ctx) {
  const m = ctx.model, products = (await m.products()).filter(isVial), plans = ctx.profileId ? await m.list('plans', ctx.profileId) : [], t = todayISO();
  const all = await m.products(), info = await m.libraryInfo(), prof = (await m.profiles()).find((p) => p.id === ctx.profileId), sex = String(prof?.sex || '').toLowerCase();
  const labels = await m.planLabels(plans), tpls = (await m.templates()).filter((x) => !x.blocked && (!['hombre', 'mujer'].includes(sex) || [sex, 'ambos'].includes(x.sex)));
  const planKey = (p) => subKey(all.find((x) => x.id === p.productId)?.substance || p.substance);
  const groups = new Map();
  for (const p of products) { const k = subKey(p.substance); if (!groups.has(k)) groups.set(k, { key: k, name: p.substance, vials: [] }); groups.get(k).vials.push(p); }
  const out = [];
  for (const g of groups.values()) {
    const open = plans.filter((p) => !p.closed && planKey(p) === g.key && !(planEnd(p) && planEnd(p) < t)).sort((a, b) => a.start.localeCompare(b.start))[0]
      || plans.filter((p) => !p.closed && planKey(p) === g.key).pop() || null;
    if (!g.vials.some((p) => p.status !== 'mercado') && !open) continue;
    // Cantidades: las de tu plan; si no hay, las de tu protocolo (los modelos de esa sustancia sola, y si no, los combinados).
    let phases = open?.phases || [], from = open ? 'plan' : '';
    if (!phases.length) {
      const its = tpls.flatMap((x) => x.items.filter((it) => subKey(it.substance) === g.key && it.phases.length).map((it) => ({ one: x.items.length === 1, phases: it.phases })));
      phases = (its.some((x) => x.one) ? its.filter((x) => x.one) : its).flatMap((x) => x.phases); from = phases.length ? 'protocolo' : '';
    }
    const rows = [...new Map(phases.flatMap((f) => [f.amount, f.amountMax].filter((x) => x != null).map((x) => [`${x}|${f.unit}`, { amount: Number(x), unit: f.unit, sc: open ? scheduleFor(open, f) : parseFrequency(f.frequency) }]))).values()]
      .filter((x) => doseVolume({ mg: 1, ml: 1 }, x.amount, x.unit)).sort((a, b) => doseVolume({ mg: 1, ml: 1 }, a.amount, a.unit).mg - doseVolume({ mg: 1, ml: 1 }, b.amount, b.unit).mg);
    const cur = open && phaseFor(open, t), sub = info.substances?.find((s) => g.vials.some((p) => s.productIds?.includes(p.id)) && s.texto);
    const mine = String(sub?.texto || '').split('\n').map((l) => l.replace(/^\s*\*\s+/, '').trim()).filter((l) => l.length < 330 && /reconstit|diluci|bacteriost|\bBAC\b/i.test(l));
    const own = g.vials.find((p) => p.id === open?.productId), pick = open?.vial ? g.vials.find((p) => Number(p.unitContent) === Number(open.vial.mg)) || own : own;
    out.push({ ...g, vials: g.vials.sort((a, b) => a.unitContent - b.unitContent), sel: pick || g.vials.find((p) => p.status !== 'mercado') || g.vials[0], plan: open, label: open ? labels.get(open.id) : '', from, rows,
      now: cur && !cur.none ? [cur.amount, cur.amountMax].filter((x) => x != null).map(Number) : [], ficha: sub?.key || '', mine, topical: /t[oó]pic/i.test(phases[0]?.frequency || '') });
  }
  return out.sort((a, b) => Number(!!b.plan) - Number(!!a.plan) || a.name.localeCompare(b.name, 'es'));
}

const amt = (x) => esc(amountText({ amount: x.amount, amountMax: null, unit: x.unit }));
function table(g, mg, extra) {
  if (!g.rows.length) return '<p class="muted">Tu protocolo no tiene cantidades en mg o mcg para esta persona.</p>';
  const waters = [...new Set([...WATERS, ...(extra > 0 ? [extra] : [])])].sort((a, b) => a - b);
  let small = false, big = false;
  const cell = (x, ml) => {
    const v = doseVolume({ mg, ml }, x.amount, x.unit), lo = !g.topical && v.ui < 5, hi = !g.topical && v.ui > 100;
    small ||= lo; big ||= hi;
    return `<td class="${hi ? 'bad' : lo ? 'warn' : ''}">${g.topical ? fmtNum(v.ml, 2) : hi ? '✕' : `<strong>${fmtNum(v.ui, 1)}</strong>`}</td>`;
  };
  const days = vialDays(g.sel.id);
  return `<div class="table-wrap"><table class="vial-table water"><caption>${g.topical ? 'Mililitros' : 'Marcas de la jeringa (UI)'} según el agua</caption><thead><tr><th>Agua</th>${waters.map((w) => `<th>${fmtNum(w)}\u00a0ml</th>`).join('')}</tr></thead>
      <tbody>${g.rows.map((x) => `<tr${g.now.includes(x.amount) ? ' class="now"' : ''}><th scope="row">${amt(x)}</th>${waters.map((w) => cell(x, w)).join('')}</tr>`).join('')}
      <tr class="conc"><th scope="row">mg/ml</th>${waters.map((w) => `<td>${fmtNum(mg / w, 1)}</td>`).join('')}</tr></tbody></table></div>
    <p class="small muted">${g.topical ? 'Uso tópico: no se inyecta.' : 'Jeringa de insulina U-100: 100 marcas = 1 ml.'}${!g.topical && small ? ' En ámbar: menos de 5 UI, difícil de medir bien.' : ''}${!g.topical && big ? ' ✕: no cabe en una jeringa de 1 ml.' : ''} Comprueba que el agua cabe en tu vial.</p>
    <ul class="small use">${g.rows.map((x) => {
    const u = vialUse(mg, x.amount, x.unit, x.sc, days); if (!u) return '';
    if (!u.perVial) return `<li>${amt(x)}: no llega con un vial.</li>`;
    if (u.n == null) return `<li>${amt(x)}: ${u.perVial} ${u.perVial === 1 ? 'toma' : 'tomas'} por vial.</li>`;
    return `<li>${amt(x)}: ${u.runsOut ? `${u.perVial} ${u.perVial === 1 ? 'toma' : 'tomas'} por vial${x.sc.kind === 'demand' ? '' : '; se acaba antes de caducar'}.` : `${x.sc.kind === 'demand' ? 'hasta ' : ''}${u.n} ${u.n === 1 ? 'toma' : 'tomas'} en ${days} días; sobran ${fmtNum(u.left, 2)} mg que hay que tirar.`}</li>`;
  }).join('')}</ul>`;
}
const steps = (g) => `<details class="steps"><summary>Pasos para prepararlo</summary><ol>
    <li>Lávate las manos. Ten a mano el vial, el agua bacteriostática, jeringas nuevas y toallitas de alcohol.</li>
    <li>Comprueba el nombre y los <strong>mg del vial</strong>. Si la etiqueta no los pone, solo tienes lo que dice el vendedor.</li>
    <li>Limpia los dos tapones de goma con alcohol y deja que se sequen.</li>
    <li>Con una jeringa nueva, carga el agua que hayas elegido y suéltala despacio por la pared del vial, no sobre el polvo.</li>
    <li>Gira el vial en círculos hasta que se disuelva. <strong>No lo agites.</strong></li>
    <li>Míralo a contraluz: si está turbio o tiene partículas, no lo uses.${g.key === 'ghk-cu' ? ' El azul es normal en el GHK-Cu, por el cobre.' : ''}</li>
    <li>Escribe en el vial los mg/ml, la fecha y cuándo caduca. ${/^tesa/.test(g.sel.id) ? 'Guárdalo como diga la ficha de tu producto (la oficial, arriba, lo deja a temperatura ambiente)' : 'Guárdalo en la nevera (2–8 °C)'}, sin congelar.</li>
    <li>${g.topical ? 'En cada uso, limpia el tapón otra vez y saca el líquido con una jeringa nueva.' : 'En cada toma, limpia el tapón otra vez y usa <strong>aguja y jeringa nuevas</strong>. No las compartas nunca; mejor un vial por persona.'}</li>
    <li>Tira el vial al caducar y el frasco de agua a los 28 días de abrirlo. Las agujas, a un recipiente rígido.</li></ol>
    <p class="small muted">Normas generales: ${link(SRC.cdc)} y ${link(SRC.tesa)}. Los 28 días son el máximo general para un vial multidosis abierto, por higiene. ${/^tesa/.test(g.sel.id) ? '' : 'La nevera es la práctica habitual. No he encontrado un dato oficial de cuánto aguanta esta sustancia ya disuelta.'}</p></details>`;

export async function viales(view, r, ctx) {
  const list = await vialList(ctx), t = todayISO(), admins = ctx.profileId ? await ctx.model.list('administrations', ctx.profileId) : [], all = await ctx.model.products();
  const want = r.arg || '';
  const state = (g) => { const s = g.plan?.vial && vialStatus(g.plan, admins, t); return !g.plan ? '' : !s ? '<span class="chip">Sin vial anotado</span>' : s.expired ? '<span class="chip bad">Vial caducado</span>' : `<span class="chip ok">Preparado · hasta el ${esc(fmtDate(s.expires).slice(0, 5))}</span>`; };
  const card = (g) => `<details class="card vialc" data-g="${esc(g.key)}"${want === g.key ? ' open' : ''}><summary><strong>${esc(g.name)}</strong> <span class="small">${g.vials.filter((p) => p.status !== 'mercado' || p.id === g.sel.id).map((p) => fmtNum(p.unitContent)).join(' y ')} mg</span> ${state(g)}</summary>
      ${g.vials.length > 1 ? `<p class="small" style="margin-bottom:.2rem">¿Cuál es tu vial? Las UI cambian con los mg.</p><div class="row pick">${g.vials.map((p) => `<button type="button" class="slim ${p.id === g.sel.id ? '' : 'sec'}" data-mg="${p.unitContent}" data-pid="${esc(p.id)}">${fmtNum(p.unitContent)} mg</button>`).join('')}</div>` : ''}
      <p class="small">${g.from === 'plan' ? `Con las cantidades de tu plan «${esc(g.label)}»${g.now.length ? '. La de ahora, resaltada' : ''}.` : g.from ? 'Con las cantidades de tu protocolo.' : ''}</p>
      <div class="tbl">${table(g, g.sel.unitContent, 0)}</div>
      <label class="small">Otra cantidad de agua (ml)<input type="number" step="any" min="0" inputmode="decimal" data-ml placeholder="p. ej. 2,5"></label>
      ${g.mine.length ? `<div class="guide"><p><strong>Tu texto:</strong></p><ul class="small">${g.mine.map((l) => `<li>${cleanInline(l)}</li>`).join('')}</ul></div>` : ''}
      <p class="small">${officialFor(g.sel.id)}</p>
      ${steps(g)}
      <div class="row noprint">${g.plan ? '<button type="button" class="ok" data-save>Anotar este vial</button>' : '<a class="btn sec slim" href="#/biblioteca">Aplicar su protocolo</a>'}${g.ficha ? `<a class="btn sec slim" href="#/ficha/${esc(g.ficha)}">Ver la ficha</a>` : ''}</div></details>`;
  const used = list.filter((g) => g.plan), rest = list.filter((g) => !g.plan);
  const others = [...new Map(all.filter((p) => !isVial(p) && ['plan', 'protocolo'].includes(p.status)).map((p) => [p.substance, p])).values()].sort((a, b) => a.substance.localeCompare(b.substance, 'es'));
  view.innerHTML = `<h1>Preparar viales</h1>
    <p class="small">Toca una sustancia. La app calcula las marcas de la jeringa con tus cantidades; <strong>el agua la eliges tú</strong>.</p>
    ${used.length ? `<h2 class="grp">En tus planes</h2>${used.map(card).join('')}` : ''}
    ${rest.length ? `<h2 class="grp">${used.length ? 'El resto de tu lista' : 'Tu lista'}</h2>${rest.map(card).join('')}` : ''}
    <details class="card"><summary>No se reconstituyen (${others.length})</summary><p class="small muted">Vienen listas o se mezclan con agua para beber: lo que dice tu protocolo está en su ficha.</p><ul class="small">${others.map((p) => `<li>${esc(p.substance)} · ${esc(p.form)}</li>`).join('')}</ul></details>
    <p class="small muted">Son productos de investigación sin control de esterilidad ni de contenido: ni esta pantalla ni un cálculo correcto los hacen seguros.</p>`;
  $$('.vialc', view).forEach((el) => {
    const g = list.find((x) => x.key === el.dataset.g), ml = el.querySelector('[data-ml]');
    const paint = () => { el.querySelector('.tbl').innerHTML = table(g, g.sel.unitContent, Number(ml.value)); };
    ml.addEventListener('input', paint);
    $$('[data-mg]', el).forEach((b) => b.addEventListener('click', () => { g.sel = g.vials.find((p) => p.id === b.dataset.pid); $$('[data-mg]', el).forEach((x) => x.classList.toggle('sec', x !== b)); paint(); }));
    el.querySelector('[data-save]')?.addEventListener('click', async () => {
      if (await vialDialog(ctx, g.plan, { preset: { mg: g.sel.unitContent, ml: Number(ml.value) || g.plan.prep?.ml || '', days: vialDays(g.sel.id) } })) viales(view, { ...r, arg: g.key }, ctx);
    });
  });
  if (want) view.querySelector(`.vialc[data-g="${CSS.escape(want)}"]`)?.scrollIntoView({ block: 'start' });
}
