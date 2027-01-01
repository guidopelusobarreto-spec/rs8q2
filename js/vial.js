// Vial en uso de un plan: contenido, agua añadida, fecha y días hasta caducar, con los datos que escribe la persona.
// Solo hace aritmética: concentración, marcas de jeringa U-100 para las cantidades del plan, caducidad y lo que queda
// según las tomas registradas. No propone cantidades. El agua la propone solo por aritmética: la que hace que las cantidades
// de la persona caigan en una raya entera de la jeringa (rankWater).
import { esc, dialog, field, inp, fmtDate, fmtNum, toast } from './ui.js';
import { addDays, todayISO, diffDays, planEnd, phaseFor } from './model.js';
import { belongsTo, amountText, scheduleFor } from './schedule.js';

const r1 = (n, k = 10) => Math.round((n + Number.EPSILON) * k) / k;
const DONE = ['realizado', 'retrasado'];
const toMg = (amount, unit) => {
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
  return { ml, conc: mg / ml, exact, even, fits: max <= 100, min, max, cost };
}
export const rankWater = (mg, doses) => WATER_STEPS.map((ml) => waterFor(mg, doses, ml)).filter(Boolean)
  .sort((a, b) => Number(b.exact && b.fits) - Number(a.exact && a.fits) || Number(b.fits) - Number(a.fits) || a.cost - b.cost);
// Sustancias en las que no se propone agua: la cantidad del texto no cuadra con lo que otros cuentan al inyectarla. Revisado el 1-1-2027.
const HOLD = [
  [/^amq/, { noTable: true, html: 'Tu ficha pone la cantidad «oral o SC». En el <a href="https://glp1forum.com/threads/5-amino-1mq-injectable-experiences.18621/" target="_blank" rel="noopener">foro consultado</a>, varios se inyectan 5–10 mg al día, y los 50–150 mg que citan suelen ser por vía oral. No hay estudios en personas. Por eso aquí no se calculan marcas para inyectar esa cantidad.' }],
  [/^testa/, { html: 'Tu ficha pone miligramos. Las webs consultadas (<a href="https://pep-pedia.org/peptides/testagen" target="_blank" rel="noopener">por ejemplo</a>) hablan de 100–300 <strong>microgramos</strong> al día, muchas veces menos, y ningún estudio ha fijado una dosis. Compruébalo antes de usarlo: aquí no se propone el agua.' }],
];
export const holdFor = (productId) => HOLD.find(([re]) => re.test(productId || ''))?.[1] || null;
export const subKey = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[\s(—+]/)[0];
// Otras personas de la app con un plan abierto de la misma sustancia: pueden compartir el vial.
export async function sharersOf(ctx, plan, today = todayISO()) {
  const m = ctx.model, all = await m.products(), key = (p) => subKey(all.find((x) => x.id === p.productId)?.substance || p.substance), out = [];
  for (const pr of await m.profiles()) {
    if (pr.id === ctx.profileId) continue;
    const p = (await m.list('plans', pr.id)).filter((x) => !x.closed && key(x) === key(plan) && !(planEnd(x) && planEnd(x) < today)).sort((a, b) => a.start.localeCompare(b.start))[0];
    if (p) out.push({ profileId: pr.id, name: pr.name, plan: p });
  }
  return out;
}
// Cantidad y cada cuántos días toca ahora en un plan (la menor, si es un rango).
export function nowDose(plan, today = todayISO()) {
  const cur = phaseFor(plan, today), f = cur && !cur.none ? cur : (plan.phases || [])[0];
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
// Tomas de las personas con las que se comparte el vial: se descuentan de lo que queda.
export async function withShared(ctx, plans, admins) {
  const extra = [];
  for (const p of plans) for (const s of p.vial?.shared || []) {
    const o = (await ctx.model.list('plans', s.profileId)).find((x) => x.id === s.planId);
    if (o) for (const a of await ctx.model.list('administrations', s.profileId)) if (belongsTo(a, o)) extra.push({ ...a, sharedPlan: p.id });
  }
  return extra.length ? [...admins, ...extra] : admins;
}
// Lo gastado desde que se preparó (tomas hechas con cantidad en mg o mcg).
export function vialStatus(plan, admins, today = todayISO()) {
  const v = plan?.vial;
  if (!v) return null;
  const from = `${v.date}T${v.time || '00:00'}`;
  const mine = admins.filter((a) => DONE.includes(a.status) && (a.sharedPlan ? a.sharedPlan === plan.id : belongsTo(a, plan)) && `${a.date}T${a.time || '23:59'}` >= from);
  const used = mine.reduce((s, a) => s + (toMg(a.amount, a.unit) || 0), 0), exp = vialExpiry(v);
  return { conc: vialConc(v), expires: exp, expired: today > exp, daysLeft: diffDays(today, exp), doses: mine.length, used: r1(used, 1000), left: r1(Math.max(0, Number(v.mg) - used), 1000) };
}
const n2 = (n) => fmtNum(n, 3);
export const uiText = (d) => `${fmtNum(d.ui, 1)}\u00a0UI`; // espacio duro: no se parte en dos líneas
// Cantidades distintas de una fase o de un plan: [1.75, 2] mg…
const amountsOf = (phases) => [...new Map(phases.flatMap((f) => [f.amount, f.amountMax].filter((x) => x != null && x !== '').map((x) => [`${x}|${f.unit}`, { amount: x, unit: f.unit }]))).values()];
export const phaseDoses = (v, phases) => amountsOf(phases).map((a) => ({ ...a, vol: doseVolume(v, a.amount, a.unit) })).filter((x) => x.vol);
const doseLine = (v, phases) => phaseDoses(v, phases).map((x) => `${esc(amountText({ amount: x.amount, amountMax: null, unit: x.unit }))} = <strong>${uiText(x.vol)}</strong>`).join(' · ');

// Línea para las tarjetas de Hoy.
export function vialBox(plan, phase, admins, today = todayISO()) {
  if (!plan.vial) return plan.prep ? `<p class="freq vial">Vial sin preparar. <button class="link" data-vial="${plan.id}">Anotar que lo preparo</button></p>` : '';
  const v = plan.vial, s = vialStatus(plan, admins, today), line = doseLine(v, [phase]);
  const min = Math.min(...phaseDoses(v, [phase]).map((x) => x.vol.mg));
  return `${line ? `<p class="freq vial">${line} <span class="small">(jeringa U-100)</span></p>` : ''}
    <p class="freq">Vial del ${esc(fmtDate(v.date).slice(0, 5))}: quedan unos ${n2(s.left)}\u00a0mg${v.shared?.length ? ' (compartido)' : ''} · ${s.expired ? '' : `caduca el ${esc(fmtDate(s.expires))}`}</p>
    ${s.expired ? `<p><span class="chip bad">Vial caducado el ${esc(fmtDate(s.expires))}</span> <button class="link" data-vial="${plan.id}">Preparar otro</button></p>` : Number.isFinite(min) && s.left < min ? `<p><span class="chip warn">No llega para otra toma</span> <button class="link" data-vial="${plan.id}">Preparar otro</button></p>` : ''}`;
}

// Tarjeta del plan.
export function vialCard(plan, admins, today = todayISO(), vkey = '') {
  const v = plan.vial, s = v && vialStatus(plan, admins, today), rows = v ? phaseDoses(v, plan.phases || []) : [];
  return `<div class="card" id="vial"><h2 style="margin-top:0">Preparación del vial</h2>
    ${v ? `<dl class="kv"><dt>Vial</dt><dd>${n2(v.mg)} mg + ${n2(v.ml)} ml de agua = <strong>${n2(s.conc)} mg/ml</strong></dd>
        <dt>Preparado</dt><dd>${esc(fmtDate(v.date))}${v.time ? ` a las ${esc(v.time)}` : ''}</dd>
        <dt>Caduca</dt><dd>${esc(fmtDate(s.expires))} ${s.expired ? '<span class="chip bad">Caducado</span>' : `(${s.daysLeft === 0 ? 'hoy' : `quedan ${s.daysLeft} ${s.daysLeft === 1 ? 'día' : 'días'}`})`}</dd>
        <dt>Escribe en el vial</dt><dd><strong>${n2(s.conc)} mg/ml · ${esc(fmtDate(v.date).slice(0, 5))} → ${esc(fmtDate(s.expires).slice(0, 5))}</strong></dd>
        <dt>Queda</dt><dd>unos ${n2(s.left)} mg (${s.doses} ${s.doses === 1 ? 'toma registrada' : 'tomas registradas'} de este vial${v.shared?.length ? ', sumando las de quien lo comparte' : ''})</dd></dl>
      ${rows.length ? `<div class="table-wrap"><table class="vial-table"><thead><tr><th>Cantidad</th><th>Jeringa U-100</th><th>Volumen</th></tr></thead><tbody>${rows.map((x) => `<tr><th scope="row">${esc(amountText({ amount: x.amount, amountMax: null, unit: x.unit }))}</th><td><strong>${uiText(x.vol)}</strong></td><td>${n2(x.vol.ml)} ml</td></tr>`).join('')}</tbody></table></div>` : ''}
      <p class="small muted">Cálculo con los datos que escribiste. «UI» son las marcas de una jeringa de insulina U-100 (100 marcas = 1 ml).</p>`
    : `<p class="muted">${plan.prep ? `Sin preparar. Tu protocolo: ${n2(plan.prep.mg)} mg con ${n2(plan.prep.ml)} ml de agua bacteriostática, ${plan.prep.days} días en nevera.` : 'Sin datos. Anota los mg del vial y los ml de agua y la app calcula las marcas de la jeringa.'}</p>`}
    ${plan.closed ? '' : `<div class="row noprint"><button class="${v ? 'sec' : 'ok'}" data-vial="${plan.id}">${v ? 'Preparar otro vial' : 'Anotar vial preparado'}</button>${v ? '<button class="ghost" id="vialFix">Corregir este vial</button>' : ''}<a class="btn sec" href="#/viales/${encodeURIComponent(vkey)}">Cómo se prepara</a></div>`}
    ${plan.pastVials?.length ? `<details><summary>Viales anteriores (${plan.pastVials.length})</summary><ul class="small">${plan.pastVials.map((x) => `<li>${esc(fmtDate(x.date))}: ${n2(x.mg)} mg + ${n2(x.ml)} ml</li>`).join('')}</ul></details>` : ''}</div>`;
}

// Anotar un vial nuevo o corregir el actual, con el cálculo a la vista antes de guardar.
export async function vialDialog(ctx, plan, { fix = false, preset = null } = {}) {
  const cur = fix ? plan.vial : null, own = (await ctx.model.product(plan.productId))?.unitContent;
  const others = await sharersOf(ctx, plan), hold = holdFor(plan.productId), linked = (cur || plan.vial)?.shared || [];
  const doses = [...amountsOf(plan.phases || []), ...others.flatMap((o) => amountsOf(o.plan.phases || []))];
  const best = (mg) => (hold ? null : rankWater(Number(mg), doses)[0] || null);
  const base = { ...(cur || preset || plan.vial || plan.prep || { mg: own ?? '', days: vialDays(plan.productId) }) };
  if (!(Number(base.ml) > 0) && Number(base.mg) > 0) base.ml = best(base.mg)?.ml ?? '';
  const now = new Date().toTimeString().slice(0, 5);
  const ok = await dialog(`<form><h2>${fix ? 'Corregir el vial' : 'Vial preparado'}</h2>
    <div class="grid">${field('Contenido del vial (mg)', inp('mg', base.mg ?? '', 'type="number" step="any" min="0" inputmode="decimal" required'), true)}${field('Agua añadida (ml)', inp('ml', base.ml ?? '', 'type="number" step="any" min="0" inputmode="decimal" required'), true)}</div>
    <div class="guide" id="vialCalc" aria-live="polite"></div>
    ${others.map((o, i) => `<label class="check"><input type="checkbox" name="sh${i}"${linked.some((s) => s.planId === o.plan.id) ? ' checked' : ''}> Lo comparto con ${esc(o.name)}: se descuentan también sus tomas</label>`).join('')}
    ${others.length ? '<p class="small muted">Lo ideal es un vial por persona. Si lo compartís, aguja y jeringa nuevas cada vez que alguien saque líquido.</p>' : ''}
    <div class="grid">${field('Día en que lo preparaste', inp('date', cur?.date || todayISO(), 'type="date" required'), true)}${field('Hora', inp('time', cur?.time || now, 'type="time"'))}
    ${field('Días hasta que caduca', inp('days', base.days ?? 28, 'type="number" min="1" max="365" required'), true)}</div>
    <p class="small muted">Comprueba los mg de tu vial: si no son esos, las UI salen mal. Los 28 días son la norma general para agua bacteriostática (con conservante) en nevera; el agua estéril sin conservante no sirve para guardar el vial.</p>
    <div class="row"><button class="ok">Guardar</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onOpen: (dl) => {
      const calc = () => {
        const g = (n) => dl.querySelector(`[name=${n}]`).value, v = { mg: g('mg'), ml: g('ml'), date: g('date'), days: g('days') }, c = vialConc(v), rows = c ? phaseDoses(v, plan.phases || []) : [];
        dl.querySelector('#vialCalc').innerHTML = !c ? '<p>Escribe los mg y los ml para ver el cálculo.</p>'
          : `<p><strong>${n2(c)} mg/ml</strong>${rows.length ? `<br>${rows.map((x) => `${esc(amountText({ amount: x.amount, amountMax: null, unit: x.unit }))} = <strong>${uiText(x.vol)}</strong> (${n2(x.vol.ml)} ml)`).join('<br>')}` : ''}${v.date ? `<br>Caduca el ${esc(fmtDate(vialExpiry(v)))}` : ''}</p>
            ${rows.some((x) => x.vol.ui > 100) ? '<p><span class="chip bad">No cabe en una jeringa de 1 ml</span></p>' : rows.some((x) => x.vol.ui < 5) ? '<p><span class="chip warn">Menos de 5 UI: difícil de medir con precisión</span></p>' : ''}
            ${hold ? `<p class="small">${hold.html}</p>` : ''}`;
        const b = best(v.mg), w = waterFor(Number(v.mg), doses, Number(v.ml));
        if (b?.exact && b.fits && !(w?.exact && w.fits)) {
          dl.querySelector('#vialCalc').insertAdjacentHTML('beforeend', `<p>Con <strong>${n2(b.ml)} ml</strong> todas las cantidades caen en una raya entera. <button type="button" class="sec slim" id="useMl">Usar ${n2(b.ml)} ml</button></p>`);
          dl.querySelector('#useMl').addEventListener('click', () => { dl.querySelector('[name=ml]').value = b.ml; calc(); });
        }
      };
      dl.querySelector('form').addEventListener('input', calc); calc();
    },
    onSubmit: async (d) => {
      const me = { profileId: ctx.profileId, planId: plan.id }, sh = others.filter((o, i) => d[`sh${i}`]).map((o) => ({ profileId: o.profileId, planId: o.plan.id, plan: o.plan }));
      const link = (skip) => [me, ...sh].filter((x) => x.planId !== skip).map(({ profileId, planId }) => ({ profileId, planId }));
      const same = (x) => !!x && !!plan.vial && x.date === plan.vial.date && Number(x.mg) === Number(plan.vial.mg);
      await ctx.model.saveVial(ctx.profileId, plan.id, { ...d, shared: link(plan.id) }, { fix });
      // El mismo vial se anota también en el plan de la otra persona; si se deja de compartir, se desvincula.
      for (const o of sh) await ctx.model.saveVial(o.profileId, o.planId, { ...d, shared: link(o.planId) }, { fix: fix && same(o.plan.vial) });
      if (fix) for (const o of others) if (!sh.some((x) => x.planId === o.plan.id) && o.plan.vial?.shared?.some((x) => x.planId === plan.id)) await ctx.model.saveVial(o.profileId, o.plan.id, { ...o.plan.vial, shared: [] }, { fix: true });
      return true;
    },
  });
  if (ok) toast(fix ? 'Vial corregido' : 'Vial anotado');
  return ok;
}
