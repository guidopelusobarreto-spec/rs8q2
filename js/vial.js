// Vial en uso de un plan: contenido, agua añadida, fecha y días hasta caducar, con los datos que escribe la persona.
// Solo hace aritmética: concentración, marcas de jeringa U-100 para las cantidades del plan, caducidad y lo que queda
// según las tomas registradas. No propone cantidades. El agua la propone solo por aritmética: la que hace que las cantidades
// de la persona caigan en una raya entera de la jeringa (rankWater).
import { esc, dialog, field, inp, fmtDate, fmtNum, toast } from './ui.js';
import { addDays, todayISO, diffDays, planEnd, phaseFor } from './model.js';
import { belongsTo, amountText, scheduleFor } from './schedule.js';
import { tomasLine } from './tomas.js';

const r1 = (n, k = 10) => Math.round((n + Number.EPSILON) * k) / k;
const DONE = ['realizado', 'retrasado'];
export const toMg = (amount, unit) => {
  const n = Number(amount), u = String(unit || '').trim().toLowerCase();
  if (amount === '' || amount == null || !Number.isFinite(n)) return null;
  return u === 'mg' ? n : ['mcg', 'µg', 'ug'].includes(u) ? n / 1000 : null; // otras unidades no se convierten
};
// Días de uso por defecto: 28 (norma general de viales con conservante); tesamorelina, 7 (ficha oficial de Egrifta WR).
export const vialDays = (productId) => (/^tesa/.test(productId || '') ? 7 : 28);
export const vialConc = (v) => (Number(v?.mg) > 0 && Number(v?.ml) > 0 ? Number(v.mg) / Number(v.ml) : null); // mg/ml
export const vialExpiry = (v) => addDays(v.date, Number(v.days) || 28);
// Volumen de una cantidad: ml y marcas de una jeringa de insulina U-100 (100 marcas = 1 ml).
export function doseVolume(v, amount, unit) {
  const c = vialConc(v), mg = toMg(amount, unit);
  if (!c || !(mg > 0)) return null;
  return { mg, ml: r1(mg / c, 1000), ui: r1((mg / c) * 100) };
}
// Agua con la que las cantidades caen en una raya entera de la jeringa U-100. Criterio del usuario (1-1-2027):
// 1.º, que ninguna cantidad dé decimales y quepa en 1 ml; 2.º, menos error al leer la jeringa (ni muy pocas UI ni un volumen grande);
// 3.º, que el vial no quede lleno (muchos son de 3 ml) y, a igualdad, UI pares: las jeringas de 1 ml suelen llevar las rayas de 2 en 2.
const WATER_STEPS = [1, 1.5, 2, 2.5, 3];
export function waterFor(mg, doses, ml) {
  const ui = doses.map((d) => toMg(d.amount, d.unit)).filter((x) => x > 0).map((x) => Math.round((x / mg) * ml * 1e10) / 1e8); // sin restos de coma flotante
  if (!(mg > 0) || !(ml > 0) || !ui.length) return null;
  const off = (u) => Math.abs(u - Math.round(u)), max = Math.max(...ui), min = Math.min(...ui), exact = ui.every((u) => off(u) < 1e-6), even = exact && ui.every((u) => Math.round(u) % 2 === 0);
  const cost = Math.max(...ui.map((u) => (0.5 + off(u)) / u)) + (max > 50 ? (max - 50) * 0.0005 : 0) + (ml > 2.5 ? 0.03 : 0) + (even ? 0 : 0.005) + ml * 0.001;
  return { ml, conc: mg / ml, exact, even, miss: ui.filter((u) => off(u) >= 1e-6).length, fits: max <= 100, min, max, cost };
}
// max: lo más que cabe en el vial (2,5 si en los tuyos no entran 3 ml).
export const rankWater = (mg, doses, max = 3) => WATER_STEPS.filter((ml) => ml <= max).map((ml) => waterFor(mg, doses, ml)).filter(Boolean)
  .sort((a, b) => Number(b.exact && b.fits) - Number(a.exact && a.fits) || Number(b.fits) - Number(a.fits) || a.miss - b.miss || a.cost - b.cost);
// La propuesta. Si el vial anterior de esa sustancia tenía otra concentración «buena», se repite: así las mismas UI siguen siendo los
// mismos mg y nadie se pone el doble o la mitad por costumbre.
const sameConc = (a, b) => Math.abs(a - b) < 1e-6;
export function pickWater(mg, doses, prevConc = null, max = 3) {
  const rank = rankWater(mg, doses, max);
  return (prevConc && rank.find((x) => x.exact && x.fits && sameConc(x.conc, prevConc))) || rank[0] || null;
}
// Si lo mejor son 3 ml, las dos opciones: llenarlo, o la que mejor sale con menos agua porque no caben.
export function fitOptions(mg, doses, prevConc = null) {
  const same = pickWater(mg, doses, prevConc), full = same?.ml > 2.5 ? same : pickWater(mg, doses), low = full?.ml > 2.5 ? pickWater(mg, doses, prevConc, 2.5) : null;
  return low?.fits ? { full, low } : null;
}
// El agua que toca: lo elegido en «¿Caben 3 ml?» (max 3 o 2,5) manda sobre repetir la concentración del vial anterior.
export function chooseWater(mg, doses, prevConc = null, max = null) {
  const o = max ? fitOptions(mg, doses, prevConc) : null;
  return o ? (max > 2.5 ? o.full : o.low) : pickWater(mg, doses, prevConc, max || 3);
}
// «10 UI = 1 mg», si sale un número entero.
export const ruleText = (conc) => { const u = 100 / conc; return Math.abs(u - Math.round(u)) < 1e-6 && u >= 1 ? `${Math.round(u)}\u00a0UI = 1\u00a0mg` : ''; };
// Sustancias en las que no se propone agua: la cantidad del texto no cuadra con lo que otros cuentan al inyectarla. Revisado el 1-1-2027.
const HOLD = [
  [/^amq/, { noTable: true, html: 'Tu ficha pone la cantidad «oral o SC». En el <a href="https://glp1forum.com/threads/5-amino-1mq-injectable-experiences.18621/" target="_blank" rel="noopener">foro consultado</a>, varios se inyectan 5–10 mg al día, y los 50–150 mg que citan suelen ser por vía oral. No hay estudios en personas. Por eso aquí no se calculan marcas para inyectar esa cantidad.' }],
  [/^testa/, { html: 'Tu ficha pone miligramos. Las webs consultadas (<a href="https://pep-pedia.org/peptides/testagen" target="_blank" rel="noopener">por ejemplo</a>) hablan de 100–300 <strong>microgramos</strong> al día, muchas veces menos, y ningún estudio ha fijado una dosis. Compruébalo antes de usarlo: aquí no se propone el agua.' }],
];
export const holdFor = (productId) => HOLD.find(([re]) => re.test(productId || ''))?.[1] || null;
export const subKey = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[\s(—+]/)[0];
const stockOf = async (ctx) => (await ctx.store?.get('settings', 'vialStock')) || {};
// Otras personas de la app con un plan abierto de la misma sustancia: pueden compartir el vial.
export async function sharersOf(ctx, plan, today = todayISO()) {
  const m = ctx.model, all = await m.products(), key = (p) => subKey(all.find((x) => x.id === p.productId)?.substance || p.substance), out = [];
  if ((await stockOf(ctx)).share?.[key(plan)] === false) return out;
  for (const pr of await m.profiles()) {
    if (pr.id === ctx.profileId) continue;
    const p = (await m.list('plans', pr.id)).filter((x) => !x.closed && key(x) === key(plan) && !(planEnd(x) && planEnd(x) < today)).sort((a, b) => a.start.localeCompare(b.start))[0];
    if (p) out.push({ profileId: pr.id, name: pr.name, plan: p });
  }
  return out;
}
// Fases del plan y, además, las cantidades puestas por la persona («Próximas cantidades»).
export const planPhases = (plan) => {
  const ph = plan?.phases || [];
  return [...(plan?.doseSteps || []).filter((s) => s.amount != null && ph.length).map((s) => { const f = phaseFor(plan, s.from); return { ...(f && !f.none ? f : ph[0]), amount: s.amount, amountMax: null }; }), ...ph];
};
// Cantidad y cada cuántos días toca ahora en un plan (la menor, si es un rango). Si ya hay otra puesta para esta semana, esa.
export function nowDose(plan, today = todayISO()) {
  const soon = (plan.doseSteps || []).find((s) => s.from > today && s.from <= addDays(today, 7)), cur = phaseFor(plan, soon ? soon.from : today), f = cur && !cur.none ? cur : (plan.phases || [])[0];
  if (!f) return null;
  const sc = scheduleFor(plan, f), every = sc.kind === 'weekly' && (sc.perWeek || 1) === 1 ? 7 : sc.kind === 'days' && sc.days.length === 1 && (sc.perDay || 1) === 1 ? 7 : sc.kind === 'everyN' && (sc.perDay || 1) === 1 ? sc.everyN : sc.kind === 'daily' && (sc.perDay || 1) === 1 ? 1 : null;
  const mg = toMg(f.amount ?? f.amountMax, f.unit);
  return mg ? { mg, every, text: amountText({ amount: f.amount ?? f.amountMax, amountMax: null, unit: f.unit }) } : null;
}
// Un vial para varias personas que se ponen la dosis el mismo día: cuántas veces llega y qué día cae la última (el 0 es el de la mezcla).
export function sharedUse(mg, doses, days) {
  const every = doses[0]?.every, per = doses.reduce((s, d) => s + d.mg, 0);
  if (!(every > 0) || doses.some((d) => d.every !== every)) return null;
  const n = Math.min(Math.floor(mg / per + 1e-9), Math.floor(days / every) + 1);
  return { per: r1(per, 1000), every, n, last: (n - 1) * every, left: r1(mg - n * per, 1000) };
}
// De los viales cerrados, el que menos se desperdicia antes de caducar con lo que se pone ahora; a igualdad, el de menos mg.
export function bestSealed(list, doses, days) {
  const waste = (mg) => { const u = doses?.length ? sharedUse(mg, doses, days) : null; return u && u.n ? u.left / mg : u ? 2 : 0; };
  return [...(list || [])].sort((a, b) => waste(a.mg) - waste(b.mg) || a.mg - b.mg)[0] || null;
}
// El vial de verdad de cada plan. Si la sustancia se comparte, vale el último que haya preparado cualquiera, y se descuentan las tomas
// de todos. También sirve el de otro plan propio de la misma sustancia (p. ej. el ciclo anterior).
// plan(p) → copia del plan con { vial, _owners, _shared, _need, _sealed, _prev }; admins: tomas propias y las que cuentan para ese vial.
export async function homeVials(ctx, plans, admins, today = todayISO()) {
  const m = ctx.model, st = await stockOf(ctx), all = await m.products(), sub = new Map(all.map((p) => [p.id, subKey(p.substance)]));
  const key = (p) => sub.get(p.productId) || subKey(p.substance), at = (v) => `${v.date}T${v.time || '00:00'}`, others = [], out = new Map(), extra = [];
  for (const pr of await m.profiles()) if (pr.id !== ctx.profileId) others.push({ id: pr.id, name: pr.name, plans: await m.list('plans', pr.id), admins: await m.list('administrations', pr.id) });
  const mine = ctx.profileId ? await m.list('plans', ctx.profileId) : plans;
  for (const p of plans) {
    const k = key(p), isVial = !!p.vial || /vial/i.test(all.find((x) => x.id === p.productId)?.form || '') || (!p.productId && all.some((x) => /vial/i.test(x.form || '') && subKey(x.substance) === k)), shared = others.length > 0 && isVial && (st.share?.[k] ?? st.def ?? !!p.vial?.shared?.length);
    const pool = [{ id: ctx.profileId, plans: mine, admins }, ...(shared ? others : [])].map((o) => ({ ...o, plans: o.plans.filter((x) => key(x) === k) }));
    const have = pool.flatMap((o) => o.plans.filter((x) => x.vial).map((x) => ({ profileId: o.id, planId: x.id, v: x.vial }))).sort((a, b) => at(b.v).localeCompare(at(a.v)) || Number(b.planId === p.id) - Number(a.planId === p.id));
    const cur = have[0]?.v || null, old = [...have.map((x) => x.v), ...pool.flatMap((o) => o.plans.flatMap((x) => x.pastVials || []))].filter((v) => cur && at(v) < at(cur)).sort((a, b) => at(b).localeCompare(at(a)))[0] || null;
    for (const o of pool) for (const a of o.admins) if (!(o.id === ctx.profileId && belongsTo(a, p)) && (o.plans.some((x) => belongsTo(a, x)) || sub.get(a.productId) === k)) extra.push({ ...a, sharedPlan: p.id });
    // Lo que hace falta para la próxima vez de todos los que lo comparten.
    const live = (x) => !x.closed && !(planEnd(x) && planEnd(x) < today), need = [p, ...(shared ? others.map((o) => o.plans.find((x) => key(x) === k && live(x))).filter(Boolean) : [])].map((x) => nowDose(x, today)).filter(Boolean);
    const people = [...(live(p) ? [{ profileId: ctx.profileId, name: 'tú', plan: p, admins }] : []), ...(shared ? others.map((o) => ({ profileId: o.id, name: o.name, plan: o.plans.filter((x) => key(x) === k && live(x)).sort((a, b) => a.start.localeCompare(b.start))[0], admins: o.admins })).filter((o) => o.plan) : [])];
    out.set(p.id, { ...p, vial: cur, _shared: shared, _people: people, _prev: old, _owners: cur ? have.filter((x) => at(x.v) === at(cur) && Number(x.v.mg) === Number(cur.mg)) : [],
      _doses: need, _need: need.length > 1 ? r1(need.reduce((t, d) => t + d.mg, 0), 1000) : null,
      _sealed: st.set ? all.filter((x) => sub.get(x.id) === k && st.n?.[x.id] > 0 && Number(x.unitContent) > 0).map((x) => ({ id: x.id, mg: Number(x.unitContent), n: st.n[x.id] })).sort((a, b) => a.mg - b.mg) : null });
  }
  return { plan: (p) => out.get(p.id) || p, admins: [...admins, ...extra], expiry: vialExpiry };
}
const sealedLine = (list) => (list == null ? '' : list.length ? `Cerrados: ${list.map((x) => `${x.n} de ${fmtNum(x.mg)}\u00a0mg`).join(' y ')}.` : 'No quedan viales cerrados.');
// Aviso si este vial no lleva la misma concentración que el anterior.
function scaleNote(v, prev, dose) {
  const a = vialConc(prev), b = vialConc(v), x = dose && doseVolume(prev, dose.amount, dose.unit), y = dose && doseVolume(v, dose.amount, dose.unit);
  return a && b && !sameConc(a, b) && x && y ? `Cambia la escala: con el vial anterior ${esc(amountText({ amount: dose.amount, amountMax: null, unit: dose.unit }))} eran ${uiText(x)}; con este son <strong>${uiText(y)}</strong>.` : '';
}
// Lo gastado desde que se preparó (tomas hechas con cantidad en mg o mcg).
export function vialStatus(plan, admins, today = todayISO()) {
  const v = plan?.vial;
  if (!v) return null;
  const from = `${v.date}T${v.time || '00:00'}`, at = (a) => `${a.date}T${a.time || '23:59'}`, old = plan._prev ? `${plan._prev.date}T${plan._prev.time || '00:00'}` : '';
  const all = admins.filter((a) => DONE.includes(a.status) && (a.sharedPlan ? a.sharedPlan === plan.id : belongsTo(a, plan))), mine = all.filter((a) => at(a) >= from);
  // Tomas de ese mismo día registradas antes de la hora del vial: quizá salieron de él y se anotó después.
  const before = v.noAsk ? [] : all.filter((a) => a.date === v.date && at(a) < from && at(a) > old && toMg(a.amount, a.unit)).sort((a, b) => at(a).localeCompare(at(b)));
  const used = mine.reduce((s, a) => s + (toMg(a.amount, a.unit) || 0), 0), exp = vialExpiry(v);
  return { conc: vialConc(v), expires: exp, expired: today > exp, daysLeft: diffDays(today, exp), doses: mine.length, before, used: r1(used, 1000), left: r1(Math.max(0, Number(v.mg) - used), 1000) };
}
const n2 = (n) => fmtNum(n, 3);
export const uiText = (d) => `${fmtNum(d.ui, 1)}\u00a0UI`; // espacio duro: no se parte en dos líneas
// Cantidades distintas de una fase o de un plan: [1.75, 2] mg…
const amountsOf = (phases) => [...new Map(phases.flatMap((f) => [f.amount, f.amountMax].filter((x) => x != null && x !== '').map((x) => [`${x}|${f.unit}`, { amount: x, unit: f.unit }]))).values()];
export const phaseDoses = (v, phases) => amountsOf(phases).map((a) => ({ ...a, vol: doseVolume(v, a.amount, a.unit) })).filter((x) => x.vol);
const doseLine = (v, phases) => phaseDoses(v, phases).map((x) => `${esc(amountText({ amount: x.amount, amountMax: null, unit: x.unit }))} = <strong>${uiText(x.vol)}</strong>`).join(' · ');

// Línea para las tarjetas de Hoy.
export function vialBox(plan, phase, admins, today = todayISO()) {
  const btn = (t) => `<button class="link" data-vial="${plan.id}">${t}</button>`, sealed = sealedLine(plan._sealed);
  if (!plan.vial) return plan.prep || plan._sealed?.length ? `<p class="freq vial">Vial sin preparar. ${btn('Anotar que lo preparo')}</p>${sealed ? `<p class="freq small">${sealed}</p>` : ''}` : '';
  const v = plan.vial, s = vialStatus(plan, admins, today), line = doseLine(v, [phase]), ds = phaseDoses(v, [phase]);
  const min = Math.min(...ds.map((x) => x.vol.mg)), note = s.expired ? '' : scaleNote(v, plan._prev, ds[0]);
  const warn = s.expired ? `<span class="chip bad">Vial caducado el ${esc(fmtDate(s.expires))}</span> ${btn('Preparar otro')}`
    : Number.isFinite(min) && s.left < min - 1e-9 ? `<span class="chip warn">No llega para otra toma</span> ${btn('Preparar otro')}`
      : plan._need && s.left < plan._need - 1e-9 ? `<span class="chip warn">No llega para la próxima vez de todos (${n2(plan._need)}\u00a0mg)</span> ${btn('Preparar otro')}` : '';
  return `${line ? `<p class="freq vial">${line} <span class="small">(jeringa U-100)</span></p>` : ''}${note ? `<p><span class="chip warn">Ojo</span> ${note}</p>` : ''}
    <p class="freq">Vial del ${esc(fmtDate(v.date).slice(0, 5))}${plan._shared ? ', compartido' : ''}: ${leftLine(v, s)}${s.expired ? '' : ` · caduca el ${esc(fmtDate(s.expires))}`}</p>
    ${tomasLine(plan, s, today)}${earlyAsk(plan, s)}${sealed ? `<p class="freq small">${sealed}</p>` : ''}${warn ? `<p>${warn}</p>` : ''}`;
}
// «quedan 12 de los 15 mg (1,2 ml)», o «entero, 15 mg (1,5 ml)» si aún no se ha descontado nada.
export const leftLine = (v, s) => (s.used > 0 ? `quedan unos <strong>${n2(s.left)} de los ${n2(v.mg)}\u00a0mg</strong> (${n2(r1(s.left / s.conc, 100))}\u00a0ml)` : `<strong>entero, ${n2(v.mg)}\u00a0mg</strong> (${n2(v.ml)}\u00a0ml), sin tomas registradas`);
// «¿Salió de este vial?»: tomas de ese día que no se descuentan porque el vial se anotó más tarde.
export function earlyAsk(plan, s) {
  const b = s?.before || []; if (!b.length || s.expired) return '';
  const one = b.length === 1, list = b.map((a) => `${amountText({ amount: Number(a.amount), amountMax: null, unit: a.unit })} a las ${a.time}`).join(' y ');
  return `<div class="alert warn early"><p>El ${esc(fmtDate(plan.vial.date).slice(0, 5))} ${one ? 'hay una toma' : `hay ${b.length} tomas`} de antes de la hora del vial (${esc(plan.vial.time)}): ${esc(list)}. No se ${one ? 'descuenta' : 'descuentan'}. <strong>¿${one ? 'Salió' : 'Salieron'} de este vial?</strong></p>
    <div class="row noprint"><button type="button" class="slim" data-early="si" data-p="${plan.id}">Sí, ${one ? 'descontarla' : 'descontarlas'}</button><button type="button" class="sec slim" data-early="no" data-p="${plan.id}">No</button></div></div>`;
}
export async function answerEarly(ctx, raw, yes) {
  const h = await homeVials(ctx, [raw], await ctx.model.list('administrations', ctx.profileId)), plan = h.plan(raw), b = vialStatus(plan, h.admins)?.before || [];
  if (!b.length) return;
  for (const o of plan._owners) await ctx.model.setVialStart(o.profileId, o.planId, yes ? b[0].time : '');
  toast(yes ? 'Descontado de este vial' : 'De acuerdo: no se descuenta');
}

// Tarjeta del plan.
export function vialCard(plan, admins, today = todayISO(), vkey = '') {
  const v = plan.vial, s = v && vialStatus(plan, admins, today), rows = v ? phaseDoses(v, planPhases(plan)) : [];
  return `<div class="card" id="vial"><h2 style="margin-top:0">Preparación del vial</h2>
    ${v ? `<dl class="kv"><dt>Vial</dt><dd>${n2(v.mg)} mg + ${n2(v.ml)} ml de agua = <strong>${n2(s.conc)} mg/ml</strong></dd>
        <dt>Preparado</dt><dd>${esc(fmtDate(v.date))}${v.time ? ` a las ${esc(v.time)}` : ''}</dd>
        <dt>Caduca</dt><dd>${esc(fmtDate(s.expires))} ${s.expired ? '<span class="chip bad">Caducado</span>' : `(${s.daysLeft === 0 ? 'hoy' : `quedan ${s.daysLeft} ${s.daysLeft === 1 ? 'día' : 'días'}`})`}</dd>
        <dt>Escribe en el vial</dt><dd><strong>${n2(s.conc)} mg/ml · ${esc(fmtDate(v.date).slice(0, 5))} → ${esc(fmtDate(s.expires).slice(0, 5))}</strong></dd>
        <dt>Contenido</dt><dd>${leftLine(v, s)}${s.used > 0 ? ` · ${s.doses} ${s.doses === 1 ? 'toma registrada' : 'tomas registradas'} de este vial${plan._shared ? ', entre todos' : ''}` : ''}</dd>
        ${plan._sealed ? `<dt>Cerrados</dt><dd>${plan._sealed.length ? plan._sealed.map((x) => `${x.n} de ${fmtNum(x.mg)} mg`).join(' y ') : 'ninguno'}</dd>` : ''}</dl>
      ${rows.length ? `<div class="table-wrap"><table class="vial-table"><thead><tr><th>Cantidad</th><th>Jeringa U-100</th><th>Volumen</th></tr></thead><tbody>${rows.map((x) => `<tr><th scope="row">${esc(amountText({ amount: x.amount, amountMax: null, unit: x.unit }))}</th><td><strong>${uiText(x.vol)}</strong></td><td>${n2(x.vol.ml)} ml</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${tomasLine(plan, s, today)}${earlyAsk(plan, s)}<p class="small muted">Cálculo con los datos que escribiste. «UI» son las marcas de una jeringa de insulina U-100 (100 marcas = 1 ml).</p>`
    : `<p class="muted">${plan.prep ? `Sin preparar. Tu protocolo: ${n2(plan.prep.mg)} mg con ${n2(plan.prep.ml)} ml de agua bacteriostática, ${plan.prep.days} días en nevera.` : 'Sin datos. Anota los mg del vial y los ml de agua y la app calcula las marcas de la jeringa.'}</p>`}
    ${plan.closed ? '' : `<div class="row noprint"><button class="${v ? 'sec' : 'ok'}" data-vial="${plan.id}">${v ? 'Preparar otro vial' : 'Anotar vial preparado'}</button>${v ? '<button class="ghost" id="vialFix">Corregir este vial</button>' : ''}<a class="btn sec" href="#/viales/${encodeURIComponent(vkey)}">Cómo se prepara</a></div>`}
    ${plan.pastVials?.length ? `<details><summary>Viales anteriores (${plan.pastVials.length})</summary><ul class="small">${plan.pastVials.map((x) => `<li>${esc(fmtDate(x.date))}: ${n2(x.mg)} mg + ${n2(x.ml)} ml</li>`).join('')}</ul></details>` : ''}</div>`;
}

// Anotar un vial nuevo o corregir el actual, con el cálculo a la vista antes de guardar.
export async function vialDialog(ctx, raw, { fix = false, preset = null } = {}) {
  const m = ctx.model, product = await m.product(raw.productId), key = subKey(product?.substance || raw.substance), st = await stockOf(ctx);
  const plan = (await homeVials(ctx, [raw], await m.list('administrations', ctx.profileId))).plan(raw), cur = fix ? plan.vial : null, prev = fix ? plan._prev : plan.vial;
  const people = (await m.profiles()).filter((p) => p.id !== ctx.profileId), others = await sharersOf(ctx, raw), hold = holdFor(raw.productId);
  const doses = [...amountsOf(planPhases(raw)), ...others.flatMap((o) => amountsOf(planPhases(o.plan)))], now1 = amountsOf([phaseFor(raw, todayISO())].filter((f) => f && !f.none))[0] || doses[0];
  // «No caben 3 ml» se recuerda por presentación (los viales de una misma caja son iguales).
  const same = (await m.products()).filter((p) => /vial/i.test(p.form || '') && subKey(p.substance) === key), idOf = (mg) => same.find((p) => Number(p.unitContent) === Number(mg))?.id || '';
  const best = (mg) => (hold ? null : chooseWater(Number(mg), doses, vialConc(prev), st.max?.[idOf(mg)])), fit = (mg) => (hold ? null : fitOptions(Number(mg), doses, vialConc(prev)));
  // Sin datos propios: el vial cerrado que menos se desperdicia con lo de ahora.
  const first = bestSealed(plan._sealed, plan._doses, vialDays(raw.productId))?.mg, base = { ...(cur || preset || (raw.prep && { ...raw.prep }) || { mg: first ?? plan.vial?.mg ?? product?.unitContent ?? '', days: vialDays(raw.productId) }) };
  if (!(Number(base.ml) > 0) && Number(base.mg) > 0) base.ml = best(base.mg)?.ml ?? '';
  const now = new Date().toTimeString().slice(0, 5);
  const ok = await dialog(`<form><h2>${fix ? 'Corregir el vial' : 'Vial preparado'}</h2>
    ${!fix && plan._sealed?.length ? `<p class="small">${sealedLine(plan._sealed)} Al guardar se descuenta uno.</p>` : ''}
    <div class="grid">${field('Contenido del vial (mg)', inp('mg', base.mg ?? '', 'type="number" step="any" min="0" inputmode="decimal" required'), true)}${field('Agua añadida (ml)', inp('ml', base.ml ?? '', 'type="number" step="any" min="0" inputmode="decimal" required'), true)}</div>
    <div class="guide" id="vialCalc" aria-live="polite"></div>
    ${people.length ? `<label class="check"><input type="checkbox" name="share"${plan._shared ? ' checked' : ''}> Lo comparto con ${people.map((p) => esc(p.name)).join(' y ')}: se descuentan también sus tomas</label>
    <p class="small muted">Lo ideal es un vial por persona. Si lo compartís, aguja y jeringa nuevas cada vez que alguien saque líquido.</p>` : ''}
    <div class="grid">${field('Día en que lo preparaste', inp('date', cur?.date || todayISO(), 'type="date" required'), true)}${field('Hora', inp('time', cur?.time || now, 'type="time"'))}
    ${field('Días hasta que caduca', inp('days', base.days ?? 28, 'type="number" min="1" max="365" required'), true)}</div>
    <p class="small muted">Comprueba los mg de tu vial: si no son esos, las UI salen mal. Los 28 días son la norma general para agua bacteriostática (con conservante) en nevera; el agua estéril sin conservante no sirve para guardar el vial.</p>
    <div class="row"><button class="ok">Guardar</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onOpen: (dl) => {
      let lastMg = String(base.mg ?? '');
      const calc = () => {
        const g = (n) => dl.querySelector(`[name=${n}]`).value, v = { mg: g('mg'), ml: g('ml'), date: g('date'), days: g('days') }, c = vialConc(v), rows = c ? phaseDoses(v, planPhases(raw)) : [], note = c ? scaleNote(v, prev, now1) : '';
        dl.querySelector('#vialCalc').innerHTML = !c ? '<p>Escribe los mg y los ml para ver el cálculo.</p>'
          : `<p><strong>${n2(c)} mg/ml</strong>${ruleText(c) ? ` · ${ruleText(c)}` : ''}${rows.length ? `<br>${rows.map((x) => `${esc(amountText({ amount: x.amount, amountMax: null, unit: x.unit }))} = <strong>${uiText(x.vol)}</strong> (${n2(x.vol.ml)} ml)`).join('<br>')}` : ''}${v.date ? `<br>Caduca el ${esc(fmtDate(vialExpiry(v)))}` : ''}</p>
            ${note ? `<p><span class="chip warn">Ojo</span> ${note}</p>` : ''}
            ${rows.some((x) => x.vol.ui > 100) ? '<p><span class="chip bad">No cabe en una jeringa de 1 ml</span></p>' : rows.some((x) => x.vol.ui < 5) ? '<p><span class="chip warn">Menos de 5 UI: difícil de medir con precisión</span></p>' : ''}
            ${hold ? `<p class="small">${hold.html}</p>` : ''}`;
        const b = best(v.mg), w = waterFor(Number(v.mg), doses, Number(v.ml));
        if (b?.exact && b.fits && (!(w?.exact && w.fits) || (note && !sameConc(w.conc, b.conc)))) {
          dl.querySelector('#vialCalc').insertAdjacentHTML('beforeend', `<p>Con <strong>${n2(b.ml)} ml</strong> todas las cantidades caen en una raya entera${prev && sameConc(b.conc, vialConc(prev)) ? ' y la escala es la misma que en el vial anterior' : ''}. <button type="button" class="sec slim" id="useMl">Usar ${n2(b.ml)} ml</button></p>`);
          dl.querySelector('#useMl').addEventListener('click', () => { dl.querySelector('[name=ml]').value = b.ml; calc(); });
        }
        const o = fit(v.mg), swap = o && (Number(v.ml) === o.full.ml ? o.low : Number(v.ml) === o.low.ml ? o.full : null);
        if (swap) {
          dl.querySelector('#vialCalc').insertAdjacentHTML('beforeend', `<p>¿${swap === o.low ? 'No' : 'Sí'} caben ${n2(o.full.ml)} ml? <button type="button" class="sec slim" id="swapMl">Usar ${n2(swap.ml)} ml</button></p>`);
          dl.querySelector('#swapMl').addEventListener('click', () => { dl.querySelector('[name=ml]').value = swap.ml; calc(); });
        }
      };
      // Al cambiar los mg se vuelve a proponer el agua: con los ml de otro vial las UI saldrían mal.
      dl.querySelector('[name=mg]').addEventListener('change', (e) => { if (!fix && e.target.value !== lastMg) { const b = best(e.target.value); if (b) dl.querySelector('[name=ml]').value = b.ml; } lastMg = e.target.value; calc(); });
      // Otro día: la hora de ahora no vale. Sin hora, cuentan todas las tomas de ese día.
      const day = dl.querySelector('[name=date]'), hour = dl.querySelector('[name=time]');
      if (!fix) day.addEventListener('change', () => { if (day.value !== todayISO() && hour.value === now) hour.value = ''; else if (day.value === todayISO() && !hour.value) hour.value = now; });
      dl.querySelector('form').addEventListener('input', calc); calc();
    },
    onSubmit: async (d) => {
      const share = people.length ? !!d.share : null;
      const o = fit(d.mg), pid = idOf(d.mg), max = { ...st.max };
      if (o && pid && Number(d.ml) === o.low.ml) max[pid] = 2.5; else if (o && pid && Number(d.ml) === o.full.ml) max[pid] = 3;
      if ((share != null && st.share?.[key] !== share) || max[pid] !== st.max?.[pid]) await ctx.store.put('settings', { n: {}, def: null, set: '', ...st, id: 'vialStock', max, share: share == null ? { ...st.share } : { ...st.share, [key]: share } });
      if (fix) for (const o of plan._owners) await m.saveVial(o.profileId, o.planId, d, { fix: true }); // el mismo vial puede estar anotado en los dos planes
      else await m.saveVial(ctx.profileId, raw.id, d);
      const { takeVial } = await import('./stock.js');
      const left = await takeVial(ctx, key, d.mg, fix ? { back: cur.mg } : {});
      toast(`${fix ? 'Vial corregido' : 'Vial anotado'}${left && !fix ? ` · ${sealedLine(left)}` : ''}`, 4000);
      return true;
    },
  });
  return ok;
}
