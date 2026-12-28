// Vial en uso de un plan: contenido, agua añadida, fecha y días hasta caducar, con los datos que escribe la persona.
// Solo hace aritmética: concentración, marcas de jeringa U-100 para las cantidades del plan, caducidad y lo que queda
// según las tomas registradas. No propone cantidades ni diluciones.
import { esc, dialog, field, inp, fmtDate, fmtNum, toast } from './ui.js';
import { addDays, todayISO, diffDays } from './model.js';
import { belongsTo, amountText } from './schedule.js';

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
// Lo gastado desde que se preparó (tomas hechas con cantidad en mg o mcg).
export function vialStatus(plan, admins, today = todayISO()) {
  const v = plan?.vial;
  if (!v) return null;
  const from = `${v.date}T${v.time || '00:00'}`;
  const mine = admins.filter((a) => DONE.includes(a.status) && belongsTo(a, plan) && `${a.date}T${a.time || '23:59'}` >= from);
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
    <p class="freq">Vial del ${esc(fmtDate(v.date).slice(0, 5))}: quedan unos ${n2(s.left)}\u00a0mg · ${s.expired ? '' : `caduca el ${esc(fmtDate(s.expires))}`}</p>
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
        <dt>Queda</dt><dd>unos ${n2(s.left)} mg (${s.doses} ${s.doses === 1 ? 'toma registrada' : 'tomas registradas'} de este vial)</dd></dl>
      ${rows.length ? `<div class="table-wrap"><table class="vial-table"><thead><tr><th>Cantidad</th><th>Jeringa U-100</th><th>Volumen</th></tr></thead><tbody>${rows.map((x) => `<tr><th scope="row">${esc(amountText({ amount: x.amount, amountMax: null, unit: x.unit }))}</th><td><strong>${uiText(x.vol)}</strong></td><td>${n2(x.vol.ml)} ml</td></tr>`).join('')}</tbody></table></div>` : ''}
      <p class="small muted">Cálculo con los datos que escribiste. «UI» son las marcas de una jeringa de insulina U-100 (100 marcas = 1 ml).</p>`
    : `<p class="muted">${plan.prep ? `Sin preparar. Tu protocolo: ${n2(plan.prep.mg)} mg con ${n2(plan.prep.ml)} ml de agua bacteriostática, ${plan.prep.days} días en nevera.` : 'Sin datos. Anota los mg del vial y los ml de agua y la app calcula las marcas de la jeringa.'}</p>`}
    ${plan.closed ? '' : `<div class="row noprint"><button class="${v ? 'sec' : 'ok'}" data-vial="${plan.id}">${v ? 'Preparar otro vial' : 'Anotar vial preparado'}</button>${v ? '<button class="ghost" id="vialFix">Corregir este vial</button>' : ''}<a class="btn sec" href="#/viales/${encodeURIComponent(vkey)}">Cómo se prepara</a></div>`}
    ${plan.pastVials?.length ? `<details><summary>Viales anteriores (${plan.pastVials.length})</summary><ul class="small">${plan.pastVials.map((x) => `<li>${esc(fmtDate(x.date))}: ${n2(x.mg)} mg + ${n2(x.ml)} ml</li>`).join('')}</ul></details>` : ''}</div>`;
}

// Anotar un vial nuevo o corregir el actual, con el cálculo a la vista antes de guardar.
export async function vialDialog(ctx, plan, { fix = false, preset = null } = {}) {
  const cur = fix ? plan.vial : null, own = (await ctx.model.product(plan.productId))?.unitContent;
  const base = cur || preset || plan.vial || plan.prep || { mg: own ?? '', days: vialDays(plan.productId) };
  const now = new Date().toTimeString().slice(0, 5);
  const ok = await dialog(`<form><h2>${fix ? 'Corregir el vial' : 'Vial preparado'}</h2>
    <div class="grid">${field('Contenido del vial (mg)', inp('mg', base.mg ?? '', 'type="number" step="any" min="0" inputmode="decimal" required'), true)}${field('Agua añadida (ml)', inp('ml', base.ml ?? '', 'type="number" step="any" min="0" inputmode="decimal" required'), true)}</div>
    <div class="guide" id="vialCalc" aria-live="polite"></div>
    <div class="grid">${field('Día en que lo preparaste', inp('date', cur?.date || todayISO(), 'type="date" required'), true)}${field('Hora', inp('time', cur?.time || now, 'type="time"'))}
    ${field('Días hasta que caduca', inp('days', base.days ?? 28, 'type="number" min="1" max="365" required'), true)}</div>
    <p class="small muted">Comprueba los mg de tu vial: si no son esos, las UI salen mal. Los 28 días son la norma general para agua bacteriostática (con conservante) en nevera; el agua estéril sin conservante no sirve para guardar el vial.</p>
    <div class="row"><button class="ok">Guardar</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onOpen: (dl) => {
      const calc = () => {
        const g = (n) => dl.querySelector(`[name=${n}]`).value, v = { mg: g('mg'), ml: g('ml'), date: g('date'), days: g('days') }, c = vialConc(v), rows = c ? phaseDoses(v, plan.phases || []) : [];
        dl.querySelector('#vialCalc').innerHTML = !c ? '<p>Escribe los mg y los ml para ver el cálculo.</p>'
          : `<p><strong>${n2(c)} mg/ml</strong>${rows.length ? `<br>${rows.map((x) => `${esc(amountText({ amount: x.amount, amountMax: null, unit: x.unit }))} = <strong>${uiText(x.vol)}</strong> (${n2(x.vol.ml)} ml)`).join('<br>')}` : ''}${v.date ? `<br>Caduca el ${esc(fmtDate(vialExpiry(v)))}` : ''}</p>
            ${rows.some((x) => x.vol.ui > 100) ? '<p><span class="chip bad">No cabe en una jeringa de 1 ml</span></p>' : rows.some((x) => x.vol.ui < 5) ? '<p><span class="chip warn">Menos de 5 UI: difícil de medir con precisión</span></p>' : ''}`;
      };
      dl.querySelector('form').addEventListener('input', calc); calc();
    },
    onSubmit: async (d) => { await ctx.model.saveVial(ctx.profileId, plan.id, d, { fix }); return true; },
  });
  if (ok) toast(fix ? 'Vial corregido' : 'Vial anotado');
  return ok;
}
