// Pantalla «Viales»: cómo se prepara cada vial de la lista. Junta el contenido del vial (catálogo), las cantidades del plan
// o del protocolo de la persona y calcula las marcas de jeringa con varias cantidades de agua. Propone la que hace que
// todas esas cantidades caigan en una raya entera (rankWater): es aritmética, no una preparación oficial.
// Los pasos son normas generales de higiene e inyección, con su fuente.
import { esc, $$, fmtNum, fmtDate } from './ui.js';
import { todayISO, planEnd, phaseFor } from './model.js';
import { scheduleFor, parseFrequency, amountText } from './schedule.js';
import { cleanInline } from './text.js';
import { doseVolume, vialStatus, vialDialog, vialDays, rankWater, chooseWater, fitOptions, ruleText, vialConc, waterFor, holdFor, subKey, sharersOf, nowDose, sharedUse, homeVials, bestSealed, leftLine, earlyAsk, answerEarly, planPhases } from './vial.js';
import { tomasLeft, tomasShort, tomasList, amountsDialog, gaps, gapsHTML, answerGap } from './tomas.js';
import { getStock, putStock, sealedOf, sealedText } from './stock.js';

export { subKey };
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
  // Una más si la última cae justo el día en que caduca (p. ej. semanal: días 0, 7, 14, 21 y 28).
  const every = sc.kind === 'weekly' && (sc.perWeek || 1) === 1 ? 7 : sc.kind === 'days' && sc.days.length === 1 ? 7 : ['everyN', 'interval'].includes(sc.kind) ? sc.everyN : 0;
  return { perVial, n: used, runsOut: n >= perVial, left: Math.round((mg - used * v.mg) * 1000) / 1000, edge: every > 1 && days % every === 0 && perVial > n };
}

// Viales de la lista: los del plan y del protocolo; los de «mercado» solo si un plan los usa.
export async function vialList(ctx) {
  const m = ctx.model, products = (await m.products()).filter(isVial), plans = ctx.profileId ? await m.list('plans', ctx.profileId) : [], t = todayISO();
  const all = await m.products(), info = await m.libraryInfo(), prof = (await m.profiles()).find((p) => p.id === ctx.profileId), sex = String(prof?.sex || '').toLowerCase();
  const labels = await m.planLabels(plans), tpls = (await m.templates()).filter((x) => !x.blocked && (!['hombre', 'mujer'].includes(sex) || [sex, 'ambos'].includes(x.sex)));
  const planKey = (p) => subKey(all.find((x) => x.id === p.productId)?.substance || p.substance);
  const home = await homeVials(ctx, plans, ctx.profileId ? await m.list('administrations', ctx.profileId) : [], t), st = await getStock(ctx);
  const groups = new Map();
  for (const p of products) { const k = subKey(p.substance); if (!groups.has(k)) groups.set(k, { key: k, name: p.substance, vials: [] }); groups.get(k).vials.push(p); }
  const out = [];
  for (const g of groups.values()) {
    const open = plans.filter((p) => !p.closed && planKey(p) === g.key && !(planEnd(p) && planEnd(p) < t)).sort((a, b) => a.start.localeCompare(b.start))[0]
      || plans.filter((p) => !p.closed && planKey(p) === g.key).pop() || null;
    const sealed = st.set ? sealedOf(st, products, g.key) : null, eff = open && home.plan(open), vs = eff?.vial ? vialStatus(eff, home.admins, t) : null;
    if (!g.vials.some((p) => p.status !== 'mercado') && !open && !sealed?.length) continue;
    // Cantidades: las de tu plan; si no hay, las de tu protocolo (los modelos de esa sustancia sola, y si no, los combinados).
    // La fase de ahora va primero: si una cantidad se repite en otra fase con otra frecuencia, cuenta la de ahora.
    const cur = open && phaseFor(open, t);
    let phases = open ? planPhases(open).sort((a, b) => Number(b.fromWeek === cur?.fromWeek) - Number(a.fromWeek === cur?.fromWeek)) : [], from = open ? 'plan' : '';
    if (!phases.length) {
      const its = tpls.flatMap((x) => x.items.filter((it) => subKey(it.substance) === g.key && it.phases.length).map((it) => ({ one: x.items.length === 1, phases: it.phases })));
      phases = (its.some((x) => x.one) ? its.filter((x) => x.one) : its).flatMap((x) => x.phases); from = phases.length ? 'protocolo' : '';
    }
    const rows = [...new Map(phases.flatMap((f) => [f.amount, f.amountMax].filter((x) => x != null).map((x) => [`${x}|${f.unit}`, { amount: Number(x), unit: f.unit, sc: open ? scheduleFor(open, f) : parseFrequency(f.frequency) }])).reverse()).values()]
      .filter((x) => doseVolume({ mg: 1, ml: 1 }, x.amount, x.unit)).sort((a, b) => doseVolume({ mg: 1, ml: 1 }, a.amount, a.unit).mg - doseVolume({ mg: 1, ml: 1 }, b.amount, b.unit).mg);
    const others = open ? await sharersOf(ctx, open, t) : [], sub = info.substances?.find((s) => g.vials.some((p) => s.productIds?.includes(p.id)) && s.texto);
    const mine = String(sub?.texto || '').split('\n').map((l) => l.replace(/^\s*\*\s+/, '').trim()).filter((l) => l.length < 330 && /reconstit|diluci|bacteriost|\bBAC\b/i.test(l));
    const own = g.vials.find((p) => p.id === open?.productId), next = bestSealed(sealed, eff?._doses, vialDays(own?.id || g.vials[0].id)),
      // El vial abierto; si no hay (o ya no sirve), el cerrado que menos se desperdicia con lo de ahora.
      inUse = vs && !vs.expired && vs.left > 0 ? g.vials.find((p) => Number(p.unitContent) === Number(eff.vial.mg)) : null, pick = inUse || g.vials.find((p) => p.id === next?.id) || own;
    out.push({ ...g, vials: g.vials.sort((a, b) => a.unitContent - b.unitContent), sel: pick || g.vials.find((p) => p.status !== 'mercado') || g.vials[0], plan: open, eff, vs, sealed, max: st.max || {}, others, label: open ? labels.get(open.id) : '', from, rows,
      now: cur && !cur.none ? [cur.amount, cur.amountMax].filter((x) => x != null).map(Number) : [], ficha: sub?.key || '', mine, topical: /t[oó]pic/i.test(phases[0]?.frequency || '') });
  }
  return out.sort((a, b) => Number(!!b.plan) - Number(!!a.plan) || a.name.localeCompare(b.name, 'es'));
}

const amt = (x) => esc(amountText({ amount: x.amount, amountMax: null, unit: x.unit }));
const ml1 = (n) => `${fmtNum(n, 2)}\u00a0ml`;
// Cantidades que tienen que caer en raya: las de la persona y las de quien pueda compartir el vial.
const allDoses = (g) => [...g.rows, ...g.others.flatMap((o) => planPhases(o.plan).flatMap((f) => [f.amount, f.amountMax].filter((x) => x != null && x !== '').map((x) => ({ amount: Number(x), unit: f.unit }))))];
const maxOf = (g) => g.max?.[g.sel.id];
export const bestWater = (g, mg) => (g.topical || holdFor(g.sel.id) ? null : chooseWater(mg, allDoses(g), vialConc(g.eff?.vial), maxOf(g)));
const uiOf = (mg, ml, d) => doseVolume({ mg, ml }, d.amount, d.unit)?.ui;
// Recuadro con el agua propuesta y el porqué.
function reco(g, mg) {
  const hold = holdFor(g.sel.id);
  if (hold) return `<div class="alert warn"><p>${hold.html}</p></div>`;
  const b = bestWater(g, mg);
  if (!b || !b.fits) return '';
  const rank = rankWater(mg, allDoses(g), maxOf(g) || 3), list = g.rows.filter((x) => uiOf(mg, b.ml, x));
  const alt = b.even ? null : rank.find((x) => x.even && x.fits), fit = fitOptions(mg, allDoses(g), vialConc(g.eff?.vial)), low = fit && b.ml === fit.low.ml, rule = ruleText(b.conc);
  // Cantidades que con esta agua quedan entre dos rayas.
  const between = [...new Map(allDoses(g).filter((d) => doseVolume({ mg, ml: 1 }, d.amount, d.unit) && !waterFor(mg, [d], b.ml).exact).map((d) => [amt(d), uiOf(mg, b.ml, d)])).entries()];
  const odd = list.find((x) => { const u = uiOf(mg, b.ml, x); return Number.isInteger(u) && u % 2; });
  return `<div class="reco"><p class="small">Agua para que tus cantidades caigan en una raya</p>
    <p class="big"><strong>${ml1(b.ml)}</strong> <span>→ ${fmtNum(b.conc, 2)}\u00a0mg/ml</span></p>
    ${rule ? `<p>Regla: <strong>${rule}</strong></p>` : ''}
    ${fit ? `<p class="small">¿Caben ${ml1(fit.full.ml)} en tu vial?</p><div class="row fit">${[[fit.full, 'Sí'], [fit.low, 'No']].map(([x, t]) => `<button type="button" class="slim ${x.ml === b.ml ? '' : 'sec'}" data-fit="${x.ml}" aria-pressed="${x.ml === b.ml}">${t}: ${ml1(x.ml)}</button>`).join('')}</div>${!low && fit.full.ml === fit.low.ml * 2 ? `<p class="small muted">Si dudas, pon primero ${ml1(fit.low.ml)}. Si queda hueco, añade otros ${fmtNum(fit.low.ml, 2)}; si no, toca «No».</p>` : ''}` : ''}
    ${low && rule && ruleText(fit.full.conc) && !(Math.abs(fit.full.conc - b.conc) < 1e-6) ? `<div class="alert warn"><p><strong>Con este vial, ${rule}.</strong> Con las marcas de ${ruleText(fit.full.conc)} saldría ${Math.abs(b.conc / fit.full.conc - 2) < 1e-6 ? '<strong>el doble</strong>' : 'más'} de lo que toca. Escríbelo en el vial.</p></div><p class="small">Queda más concentrado: si no se disuelve del todo o queda turbio, no lo uses.</p>` : ''}
    <ul class="plain">${list.map((x) => `<li${g.now.includes(x.amount) ? ' class="now"' : ''}>${amt(x)} = <strong>${fmtNum(uiOf(mg, b.ml, x), 1)}\u00a0UI</strong></li>`).join('')}</ul>
    ${g.others.map((o) => { const d = nowDose(o.plan), u = d && uiOf(mg, b.ml, { amount: d.mg, unit: 'mg' }); return u ? `<p class="small">Para ${esc(o.name)}: ${esc(d.text)} = <strong>${fmtNum(u, 1)}\u00a0UI</strong>.</p>` : ''; }).join('')}
    ${b.exact || fit?.full.exact ? '' : '<p class="small">Con este vial no hay un agua que las deje todas enteras: esta es la que menos error da.</p>'}
    ${between.length ? `<p class="small">Entre dos rayas: ${between.map(([a, u]) => `${a} = ${fmtNum(u, 1)}\u00a0UI`).join(', ')}.${between.every(([, u]) => Math.abs((u % 1) - 0.5) < 1e-6) ? ' Hay jeringas de 0,3 ml con medias unidades.' : ''}</p>` : ''}
    ${b.min < 5 ? '<p class="small"><span class="chip warn">Menos de 5 UI: difícil de medir bien</span></p>' : ''}
    ${odd ? `<p class="small">${fmtNum(uiOf(mg, b.ml, odd))} es impar: usa una jeringa de 0,3 o 0,5 ml, que va de 1 en 1. Las de 1 ml suelen ir de 2 en 2.${alt ? ` Si solo tienes de 1 ml, con ${ml1(alt.ml)}${alt.ml > 2.5 ? ', si caben,' : ''} sale par (${amt(odd)} = ${fmtNum(uiOf(mg, alt.ml, odd), 1)}\u00a0UI).` : ''}</p>` : ''}</div>`;
}
// Lo que dura el vial entre varias personas que se ponen la dosis el mismo día.
function shareLine(g, mg, days) {
  const ds = [{ name: 'tú', d: nowDose(g.plan || {}) }, ...g.others.map((o) => ({ name: o.name, d: nowDose(o.plan) }))];
  if (ds.length < 2 || ds.some((x) => !x.d)) return '';
  const u = sharedUse(mg, ds.map((x) => x.d), days);
  if (!u) return '';
  const each = { 1: 'cada día', 7: 'cada semana' }[u.every] || `cada ${u.every} días`;
  return `<p class="small">Si lo compartís (${ds.map((x) => `${esc(x.name)}, ${esc(x.d.text)}`).join('; ')}): ${fmtNum(u.per, 2)} mg ${each}. ${u.n ? `Llega para <strong>${u.n} ${u.n === 1 ? 'vez' : 'veces'}</strong>${u.n > 1 ? `; la última, el día ${u.last} desde que lo prepares${u.last === days ? ', el límite' : ''}` : ''}.${u.left > 0 ? ` Sobran ${fmtNum(u.left, 2)} mg.` : ''}` : 'No llega para una vez.'} Aguja y jeringa nuevas para cada uno.</p>`;
}
// Cuánto duran el vial abierto y los cerrados si se siguen poniendo lo de ahora.
export function stockLife(g, days) {
  if (!g.plan || !(g.sealed?.length || g.vs)) return null;
  const ds = [nowDose(g.plan), ...(g.eff?._shared ? g.others.map((o) => nowDose(o.plan)) : [])];
  if (ds.some((d) => !d)) return null;
  const every = ds[0].every, per = ds.reduce((a, d) => a + d.mg, 0);
  if (!every || ds.some((d) => d.every !== every)) return null;
  const openN = g.vs && !g.vs.expired ? Math.min(Math.floor(g.vs.left / per + 1e-9), Math.floor(g.vs.daysLeft / every) + 1) : 0;
  const n = (g.sealed || []).reduce((a, x) => a + x.n * (sharedUse(x.mg, ds, days)?.n || 0), openN);
  const waste = (g.sealed || []).map((x) => ({ mg: x.mg, left: sharedUse(x.mg, ds, days)?.left || 0 })).filter((x) => x.left >= per);
  return { n, per, every, openN, waste, weeks: Math.round((n * every) / 7) };
}
function lifeLine(g) {
  const u = stockLife(g, vialDays(g.sel.id));
  if (!u || !u.n) return '';
  return `<p class="small">Con lo que ${g.eff?._shared && g.others.length ? 'os ponéis' : 'te pones'} ahora (${fmtNum(u.per, 3)} mg ${({ 1: 'al día', 7: 'por semana' })[u.every] || `cada ${u.every} días`}${g.eff?._shared && g.others.length ? ', entre todos' : ''}), lo que hay llega para unas <strong>${u.weeks} ${u.weeks === 1 ? 'semana' : 'semanas'}</strong>.${u.waste.length ? ` De cada vial de ${u.waste.map((x) => `${fmtNum(x.mg)} mg sobrarían ${fmtNum(x.left, 2)}`).join(' y de ')} mg al caducar: mejor para cuando la cantidad sea mayor.` : ''}</p>`;
}
// Tres columnas: las mejores que caen en raya y, si faltan, las de siempre (2, 1 y 3 ml) para comparar.
const columnsOf = (rank) => [...new Set([...rank.filter((x, i) => !i || (x.exact && x.fits)).map((x) => x.ml), 2, 1, 3])].slice(0, 3);
function table(g, mg, extra) {
  if (!g.rows.length) return '<p class="muted">Tu protocolo no tiene cantidades en mg o mcg para esta persona.</p>';
  const hold = holdFor(g.sel.id), days = vialDays(g.sel.id);
  if (hold?.noTable) return reco(g, mg);
  const rank = g.topical ? [] : rankWater(mg, allDoses(g), maxOf(g) || 3), best = bestWater(g, mg);
  const waters = [...new Set([...columnsOf(rank), ...(extra > 0 ? [extra] : [])])].sort((a, b) => a - b);
  let small = false, big = false, off = false;
  const cell = (x, ml) => {
    const v = doseVolume({ mg, ml }, x.amount, x.unit), lo = !g.topical && v.ui < 5, hi = !g.topical && v.ui > 100, no = !g.topical && !hi && !waterFor(mg, [x], ml).exact;
    small ||= lo; big ||= hi; off ||= no;
    return `<td class="${[hi ? 'bad' : lo ? 'warn' : '', no ? 'off' : '', best?.ml === ml ? 'best' : ''].filter(Boolean).join(' ')}">${g.topical ? fmtNum(v.ml, 2) : hi ? '✕' : no ? fmtNum(v.ui, 1) : `<strong>${fmtNum(v.ui, 1)}</strong>`}</td>`;
  };
  return `${reco(g, mg)}<div class="table-wrap"><table class="vial-table water"><caption>${g.topical ? 'Mililitros' : 'Marcas de la jeringa (UI)'} según el agua</caption><thead><tr><th>Agua</th>${waters.map((w) => `<th${best?.ml === w ? ' class="best"' : ''}>${ml1(w)}</th>`).join('')}</tr></thead>
      <tbody>${g.rows.map((x) => `<tr${g.now.includes(x.amount) ? ' class="now"' : ''}><th scope="row">${amt(x)}</th>${waters.map((w) => cell(x, w)).join('')}</tr>`).join('')}
      <tr class="conc"><th scope="row">mg/ml</th>${waters.map((w) => `<td>${fmtNum(mg / w, 1)}</td>`).join('')}</tr></tbody></table></div>
    <p class="small muted">${g.topical ? 'Uso tópico: no se inyecta.' : 'Jeringa de insulina U-100: 100 UI = 1 ml.'}${off ? ' En gris: no cae en una raya, habría que calcular a ojo.' : ''}${!g.topical && small ? ' En ámbar: menos de 5 UI.' : ''}${!g.topical && big ? ' ✕: no cabe en una jeringa de 1 ml.' : ''}</p>
    <ul class="small use">${g.rows.map((x) => {
    const u = vialUse(mg, x.amount, x.unit, x.sc, days); if (!u) return '';
    if (!u.perVial) return `<li>${amt(x)}: no llega con un vial.</li>`;
    if (u.n == null) return `<li>${amt(x)}: ${u.perVial} ${u.perVial === 1 ? 'toma' : 'tomas'} por vial.</li>`;
    return `<li>${amt(x)}: ${u.runsOut ? `${u.perVial} ${u.perVial === 1 ? 'toma' : 'tomas'} por vial${x.sc.kind === 'demand' ? '' : '; se acaba antes de caducar'}.` : `${x.sc.kind === 'demand' ? 'hasta ' : ''}${u.n} ${u.n === 1 ? 'toma' : 'tomas'} en ${days} días${u.edge ? ` (una más si cae justo el día ${days})` : ''}; sobran ${fmtNum(u.left, 2)} mg que hay que tirar.`}</li>`;
  }).join('')}</ul>${shareLine(g, mg, days)}${lifeLine(g)}`;
}
const steps = (g) => `<details class="steps"><summary>Pasos para prepararlo</summary><ol>
    <li>Lávate las manos. Ten a mano el vial, el agua bacteriostática, jeringas nuevas y toallitas de alcohol.</li>
    <li>Comprueba el nombre y los <strong>mg del vial</strong>. Si la etiqueta no los pone, solo tienes lo que dice el vendedor.</li>
    <li>Limpia los dos tapones de goma con alcohol y deja que se sequen.</li>
    <li>Con una jeringa nueva, carga el agua (si es más de 1 ml, en dos veces) y suéltala despacio por la pared del vial, no sobre el polvo. Antes de sacar la aguja, deja que salga aire a la jeringa para que no quede presión.</li>
    <li>Gira el vial en círculos hasta que se disuelva. <strong>No lo agites.</strong></li>
    <li>Míralo a contraluz: si está turbio o tiene partículas, no lo uses.${g.key === 'ghk-cu' ? ' El azul es normal en el GHK-Cu, por el cobre.' : ''}</li>
    <li>Escribe en el vial los mg/ml, la fecha y cuándo caduca. ${/^tesa/.test(g.sel.id) ? 'Guárdalo como diga la ficha de tu producto (la oficial, arriba, lo deja a temperatura ambiente)' : 'Guárdalo en la nevera (2–8 °C)'}, sin congelar.</li>
    <li>${g.topical ? 'En cada uso, limpia el tapón otra vez y saca el líquido con una jeringa nueva.' : 'En cada toma, limpia el tapón otra vez y usa <strong>aguja y jeringa nuevas</strong>. No las compartas nunca; mejor un vial por persona.'}</li>
    <li>Tira el vial al caducar y el frasco de agua a los 28 días de abrirlo. Las agujas, a un recipiente rígido.</li></ol>
    <p class="small muted">Normas generales: ${link(SRC.cdc)} y ${link(SRC.tesa)}. Los 28 días son el máximo general para un vial multidosis abierto, por higiene. ${/^tesa/.test(g.sel.id) ? '' : 'La nevera es la práctica habitual. No he encontrado un dato oficial de cuánto aguanta esta sustancia ya disuelta.'}</p></details>`;

export async function viales(view, r, ctx) {
  const list = await vialList(ctx), st = await getStock(ctx), all = await ctx.model.products();
  const want = r.arg || '';
  const left = new Map(list.filter((g) => g.vs && !g.vs.expired).map((g) => [g.key, tomasLeft(g.eff, g.vs)])), short = (g) => tomasShort(left.get(g.key)), gs = await gaps(ctx);
  const state = (g) => `${!g.plan ? '' : !g.vs ? '<span class="chip">Sin vial anotado</span>' : g.vs.expired ? '<span class="chip bad">Vial caducado</span>' : `<span class="chip ok">Preparado · hasta el ${esc(fmtDate(g.vs.expires).slice(0, 5))}</span>`}
      ${(g.vs && !g.vs.expired) || g.sealed?.length ? `<span class="small stockline">${[g.vs && !g.vs.expired ? `Abierto${g.eff._shared ? ', compartido' : ''}: ${leftLine(g.eff.vial, g.vs)}${short(g) ? `<br>${/^no llega/.test(short(g)) ? `<strong>${short(g).replace(/^n/, 'N')}</strong>` : `Llega para <strong>${short(g)}</strong>`}` : ''}${g.vs.before.length ? '. <strong>Hay tomas de ese día sin descontar: tócalo</strong>' : ''}` : '', g.sealed?.length ? `Cerrados: ${sealedText(g.sealed)}` : g.sealed && g.vs ? 'No quedan cerrados' : ''].filter(Boolean).join('<br>')}</span>` : ''}`;
  const closed = Object.values(st.n || {}).reduce((a, b) => a + (Number(b) || 0), 0);
  const card = (g) => `<details class="card vialc" data-g="${esc(g.key)}"${want === g.key ? ' open' : ''}><summary><strong>${esc(g.name)}</strong> <span class="small">${g.vials.filter((p) => p.status !== 'mercado' || p.id === g.sel.id).map((p) => fmtNum(p.unitContent)).join(' y ')} mg</span> ${state(g)}</summary>
      ${g.vs ? earlyAsk(g.eff, g.vs) : ''}${left.get(g.key)?.rounds ? `<h3>Dosis que quedan en este vial</h3>${tomasList(left.get(g.key), g.eff.vial)}<p><button type="button" class="sec slim" data-amounts>Cambiar las próximas cantidades</button></p>` : ''}${g.vials.length > 1 ? `<p class="small" style="margin-bottom:.2rem">¿Cuál es tu vial? Las UI cambian con los mg.</p><div class="row pick">${g.vials.map((p) => `<button type="button" class="slim ${p.id === g.sel.id ? '' : 'sec'}" data-mg="${p.unitContent}" data-pid="${esc(p.id)}">${fmtNum(p.unitContent)} mg</button>`).join('')}</div>` : ''}
      <p class="small">${g.from === 'plan' ? `Con las cantidades de tu plan «${esc(g.label)}»${g.now.length ? '. La de ahora, resaltada' : ''}.` : g.from ? 'Con las cantidades de tu protocolo.' : ''}</p>
      <div class="tbl">${table(g, g.sel.unitContent, 0)}</div>
      ${holdFor(g.sel.id)?.noTable ? '' : `<label class="small">Otra cantidad de agua (ml)<input type="number" step="any" min="0" inputmode="decimal" data-ml placeholder="p. ej. 2,5"></label>`}
      ${g.mine.length ? `<div class="guide"><p><strong>Tu texto:</strong></p><ul class="small">${g.mine.map((l) => `<li>${cleanInline(l)}</li>`).join('')}</ul></div>` : ''}
      <p class="small">${officialFor(g.sel.id)}</p>
      ${steps(g)}
      <div class="row noprint">${g.plan ? '<button type="button" class="ok" data-save>Anotar este vial</button>' : '<a class="btn sec slim" href="#/biblioteca">Aplicar su protocolo</a>'}${g.ficha ? `<a class="btn sec slim" href="#/ficha/${esc(g.ficha)}">Ver la ficha</a>` : ''}</div></details>`;
  const used = list.filter((g) => g.plan), rest = list.filter((g) => !g.plan);
  const others = [...new Map(all.filter((p) => !isVial(p) && ['plan', 'protocolo'].includes(p.status)).map((p) => [p.substance, p])).values()].sort((a, b) => a.substance.localeCompare(b.substance, 'es'));
  view.innerHTML = `<h1>Preparar viales</h1>
    <p class="small">Toca una sustancia. La app busca el agua con la que <strong>tus cantidades caen en una raya de la jeringa</strong>, sin decimales. Es aritmética, no una preparación oficial: puedes usar otra.</p>
    ${gapsHTML(gs)}<div class="card stocktop"><p>${st.set ? `<strong>${closed}</strong> ${closed === 1 ? 'vial cerrado' : 'viales cerrados'} en casa` : 'Anota cuántos viales tenéis y la app los irá descontando.'}</p><a class="btn sec slim" href="#/existencias">${st.set ? 'Cambiar' : 'Anotar los que hay'}</a></div>
    ${used.length ? `<h2 class="grp">En tus planes</h2>${used.map(card).join('')}` : ''}
    ${rest.length ? `<h2 class="grp">${used.length ? 'El resto de tu lista' : 'Tu lista'}</h2>${rest.map(card).join('')}` : ''}
    <details class="card"><summary>No se reconstituyen (${others.length})</summary><p class="small muted">Vienen listas o se mezclan con agua para beber: lo que dice tu protocolo está en su ficha.</p><ul class="small">${others.map((p) => `<li>${esc(p.substance)} · ${esc(p.form)}</li>`).join('')}</ul></details>
    <p class="small muted">Son productos de investigación sin control de esterilidad ni de contenido: ni esta pantalla ni un cálculo correcto los hacen seguros.</p>`;
  $$('.vialc', view).forEach((el) => {
    const g = list.find((x) => x.key === el.dataset.g), ml = el.querySelector('[data-ml]');
    const paint = () => { el.querySelector('.tbl').innerHTML = table(g, g.sel.unitContent, Number(ml?.value)); };
    ml?.addEventListener('input', paint);
    // «¿Caben 3 ml?»: se recuerda para todos los viales de esa presentación.
    el.querySelector('.tbl').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-fit]'); if (!b) return;
      const s = await getStock(ctx); s.max = { ...s.max };
      s.max[g.sel.id] = Number(b.dataset.fit) > 2.5 ? 3 : 2.5;
      await putStock(ctx, s); list.forEach((x) => { x.max = s.max; }); if (ml) ml.value = ''; paint();
    });
    $$('[data-mg]', el).forEach((b) => b.addEventListener('click', () => { g.sel = g.vials.find((p) => p.id === b.dataset.pid); $$('[data-mg]', el).forEach((x) => x.classList.toggle('sec', x !== b)); paint(); }));
    el.querySelector('[data-amounts]')?.addEventListener('click', async () => { if (await amountsDialog(ctx, g.plan)) viales(view, { ...r, arg: g.key }, ctx); });
    $$('[data-early]', el).forEach((b) => b.addEventListener('click', async () => { b.disabled = true; await answerEarly(ctx, g.plan, b.dataset.early === 'si'); viales(view, { ...r, arg: g.key }, ctx); }));
    el.querySelector('[data-save]')?.addEventListener('click', async () => {
      if (await vialDialog(ctx, g.plan, { preset: { mg: g.sel.unitContent, ml: Number(ml?.value) || bestWater(g, g.sel.unitContent)?.ml || '', days: vialDays(g.sel.id) } })) viales(view, { ...r, arg: g.key }, ctx);
    });
  });
  $$('[data-gap], [data-gapno]', view).forEach((b) => b.addEventListener('click', async () => { if (await answerGap(ctx, gs.find((x) => x.key === (b.dataset.gap || b.dataset.gapno)), !!b.dataset.gap)) viales(view, r, ctx); }));
  if (want) view.querySelector(`.vialc[data-g="${CSS.escape(want)}"]`)?.scrollIntoView({ block: 'start' });
}
