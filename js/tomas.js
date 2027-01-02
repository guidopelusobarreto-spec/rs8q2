// Tomas que quedan en el vial abierto, próximas cantidades (las escribe la persona) y vuelta tras dejar una sustancia.
// Solo cuenta con lo escrito en el plan y por la persona: nunca propone subir ni bajar.
import { esc, dialog, field, inp, fmtDate, fmtNum, toast } from './ui.js';
import { addDays, todayISO, diffDays, phaseFor, pausesOf, planWeek } from './model.js';
import { belongsTo, amountText, scheduleFor, slotsOn, when } from './schedule.js';
import { homeVials, vialStatus, doseVolume, toMg, subKey, uiText } from './vial.js';

const DONE = ['realizado', 'retrasado'];
const r3 = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;
const dm = (d) => esc(fmtDate(d).slice(0, 5));
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} y ${a[a.length - 1]}`);
const top = (f) => f.amountMax ?? f.amount; // en un rango se cuenta la mayor: mejor que sobre

// Próximas tomas de una persona entre dos fechas: [{ date, mg, text }]. null = no tiene días (a demanda).
export function upcoming({ plan, admins }, from, to) {
  const mine = admins.filter((a) => DONE.includes(a.status) && belongsTo(a, plan)), out = [];
  const add = (date, f) => { const mg = f && !f.none ? toMg(top(f), f.unit) : null; if (mg) out.push({ date, mg, text: amountText({ amount: top(f), amountMax: null, unit: f.unit }) }); };
  const ph = [from, to].map((d) => phaseFor(plan, d)).find((f) => f && !f.none) || (plan.phases || [])[0];
  const sc = ph ? scheduleFor(plan, ph) : {};
  if (['daily', 'days', 'everyN'].includes(sc.kind)) {
    for (let d = from; d <= to; d = addDays(d, 1)) { const sl = slotsOn(plan, d); if (sl.length) for (const s of sl.slice(mine.filter((a) => when(a) === d).length)) add(d, s.phase); }
    return out;
  }
  // Sin día fijo: desde la última toma.
  const step = sc.kind === 'weekly' && (sc.perWeek || 1) === 1 ? 7 : sc.kind === 'interval' ? sc.everyN : null;
  if (!step) return null;
  const last = mine.map(when).sort().pop();
  let d = last ? addDays(last, step) : plan.start > from ? plan.start : from;
  if (d < from) d = from;
  for (; d <= to; d = addDays(d, step)) add(d, phaseFor(plan, d));
  return out;
}

// Cuántas dosis salen de lo que queda, en orden de fecha y hasta que caduca. Si un día no llega para todos, «extra» dice para cuántos sí.
export function tomasLeft(plan, s, today = todayISO()) {
  const people = plan?._people || [];
  if (!plan?.vial || !s || s.expired || !people.length) return null;
  const all = people.map((p) => ({ name: p.name, next: upcoming(p, today, s.expires) }));
  if (all.some((x) => !x.next)) {
    if (people.length > 1) return null;
    const f = phaseFor(plan, today), hi = f && !f.none && toMg(top(f), f.unit), lo = f && !f.none && toMg(f.amount, f.unit);
    if (!hi) return null;
    const n = (mg) => Math.floor(s.left / mg + 1e-9), t = (x) => amountText({ amount: x, amountMax: null, unit: f.unit });
    return { demand: true, n: n(hi), nLow: n(lo || hi), hi: t(top(f)), lo: t(f.amount), range: f.amountMax != null, left: s.left };
  }
  const days = [...new Set(all.flatMap((x) => x.next.map((y) => y.date)))].sort(), rounds = [];
  let left = s.left, miss = null;
  for (const date of days) {
    const items = all.flatMap((x) => x.next.filter((y) => y.date === date).map((y) => ({ name: x.name, mg: y.mg, text: y.text }))), need = r3(items.reduce((a, x) => a + x.mg, 0));
    if (need > left + 1e-9) {
      let r = left, extra = 0; for (const mg of items.map((x) => x.mg).sort((x, y) => x - y)) if (mg <= r + 1e-9) { r = r3(r - mg); extra++; }
      miss = { date, need, items, extra }; break;
    }
    left = r3(left - need); rounds.push({ date, items, left });
  }
  return { rounds, left, miss, people: all.map((x) => x.name), none: !days.length, expires: s.expires };
}
const plural = (n) => `${n} dosis`;
// «5 dosis (2 de cada uno y 1 más)», «3 dosis de 2 mg»…
export function tomasShort(t) {
  if (!t || t.none) return '';
  if (t.demand) return !t.nLow ? 'no llega para otra dosis' : !t.n ? `no llega para ${t.hi}; sí para ${plural(t.nLow)} de ${t.lo}` : `${plural(t.n)}${t.range ? (t.n === t.nLow ? ` de ${t.lo} o ${t.hi}` : ` de ${t.hi} (o ${t.nLow} de ${t.lo})`) : ` de ${t.hi}`}`;
  const extra = t.miss?.extra || 0;
  if (!t.rounds.length) return extra ? `${plural(extra)}, no para ${t.miss.items.length === 2 ? 'los dos' : 'todos'}` : 'no llega para la próxima dosis';
  const n = t.people.map((p) => t.rounds.reduce((a, r) => a + r.items.filter((x) => x.name === p).length, 0));
  if (n.length === 1) return plural(n[0]);
  const parts = n.every((x) => x === n[0]) ? [`${n[0]} de cada uno`] : t.people.map((p, i) => (n[i] ? `${n[i]} ${p === 'tú' ? (n[i] === 1 ? 'tuya' : 'tuyas') : `de ${esc(p)}`}` : '')).filter(Boolean);
  return `${plural(n.reduce((a, x) => a + x, 0) + extra)} (${list([...parts, ...(extra ? [`${extra} más`] : [])])})`;
}
// Una línea por día, con las marcas de la jeringa y lo que va quedando.
export function tomasList(t, vial, max = 5) {
  if (!t || t.demand || t.none) return '';
  const ui = (mg) => { const q = doseVolume(vial, mg, 'mg'); return q ? ` (${uiText(q)})` : ''; }, many = t.people.length > 1;
  const rows = t.rounds.slice(0, max).map((r) => `<li><strong>${dm(r.date)}</strong>: ${list(r.items.map((x) => `${many ? `${esc(x.name)} ` : ''}${esc(x.text)}${ui(x.mg)}`))} → quedan ${fmtNum(r.left, 3)}\u00a0mg</li>`);
  const more = t.rounds.length > max ? `<li>… y así hasta el <strong>${dm(t.rounds[t.rounds.length - 1].date)}</strong></li>` : '';
  const end = t.miss ? `Para el ${dm(t.miss.date)} ${many && t.miss.items.length > 1 ? 'harían falta' : 'hacen falta'} ${fmtNum(t.miss.need, 3)}\u00a0mg y ${t.left ? `quedan ${fmtNum(t.left, 3)}` : 'no queda nada'}: ${t.miss.extra ? `llega para ${t.miss.items.length === 2 ? 'uno de los dos' : `${t.miss.extra} de ${t.miss.items.length}`}; para ${t.miss.items.length - t.miss.extra === 1 ? 'el otro' : 'los demás'}, otro vial` : 'toca preparar otro vial'}.` : `Caduca el ${dm(t.expires)}${t.left > 0 ? ` y sobran ${fmtNum(t.left, 3)}\u00a0mg` : ''}.`;
  return `${rows.length ? `<ul class="plain tomas">${rows.join('')}${more}</ul>` : ''}<p class="small">${end}</p>`;
}
// Para Hoy y la tarjeta del plan: una frase y el botón.
export function tomasLine(plan, s, today = todayISO()) {
  const t = tomasLeft(plan, s, today), x = tomasShort(t);
  if (!x) return '';
  const ds = [...(t.rounds || []).map((r) => r.date), ...(t.miss?.extra ? [t.miss.date] : [])], days = ds.length ? `: ${ds.length > 3 ? `hasta el ${dm(ds[ds.length - 1])}` : list(ds.map(dm))}` : '';
  return `<p class="freq">${/^no llega/.test(x) ? x.replace(/^n/, 'N') : `Llega para <strong>${x}</strong>`}${days}.${t.demand ? '' : ` <button type="button" class="link noprint" data-amounts="${plan.id}">Cambiar las próximas cantidades</button>`}</p>`;
}
// «Tu cantidad desde el 08/01. Tu protocolo, esta semana: 2 mg.»
export const ownLine = (ph) => (ph?.proto ? `<p class="freq">Cantidad puesta por ti desde el ${dm(ph.since)}. Tu protocolo, esta semana: ${esc(amountText(ph.proto))}.</p>` : '');

// Próximas cantidades de quien comparte el vial. Se mantienen hasta que se cambien; la app solo enseña para cuántas tomas llega.
export async function amountsDialog(ctx, raw) {
  const m = ctx.model, t = todayISO(), h = await homeVials(ctx, [raw], await m.list('administrations', ctx.profileId), t), plan = h.plan(raw), v = plan.vial, s = v ? vialStatus(plan, h.admins, t) : null, people = plan._people;
  if (!people?.length) return false;
  const first = people.flatMap((p) => upcoming(p, t, addDays(t, 35)) || []).map((x) => x.date).sort()[0] || t;
  const at = (p, d) => { const f = phaseFor(p.plan, d); return f && !f.none ? f : null; }, own = people.some((p) => p.plan.doseSteps?.some((x) => x.amount != null));
  const who = (p) => (p.name === 'tú' ? 'Tú' : p.name), unit = (p) => at(p, first)?.unit || p.plan.phases?.[0]?.unit || 'mg';
  const res = await dialog(`<form><h2>Próximas cantidades</h2>
    <p class="small">Lo decides tú. Queda fijada desde ese día hasta que la cambies, aunque tu protocolo suba. Para varias subidas, ponlas de una en una, por orden de fecha. Vacío = no cambia.</p>
    ${field('Desde el', inp('from', first, `type="date" required min="${t}"`), true)}
    ${people.map((p, i) => { const f = at(p, first); return field(`${esc(who(p))} (${esc(unit(p))})`, inp(`a${i}`, f && f.amountMax == null ? f.amount ?? '' : '', 'type="number" step="any" min="0" inputmode="decimal"')) + `<p class="small muted" data-proto="${i}"></p>`; }).join('')}
    <div id="amtLost" aria-live="polite"></div><div class="guide" id="amtCalc" aria-live="polite"></div>
    ${subKey(raw.substance || raw.productId).startsWith('reta') ? '<p class="small muted">Para comparar: en los ensayos se empezó con 2 mg y se subió cada 4 semanas (<a href="https://www.hcplive.com/view/retatrutide-weight-loss-endpoints-phase-3-obesity-trial" target="_blank" rel="noopener">TRIUMPH-1</a>).</p>' : ''}
    <input type="hidden" name="clear"><div class="row"><button class="ok">Guardar</button>${own ? '<button type="button" class="sec" id="amtClear">Volver a las del protocolo</button>' : ''}<button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onOpen: (dl) => {
      const g = (n) => dl.querySelector(`[name=${n}]`).value;
      const calc = () => {
        const from = g('from');
        people.forEach((p, i) => { const f = from && at(p, from); dl.querySelector(`[data-proto="${i}"]`).textContent = f ? `En su protocolo, semana ${f.week}: ${amountText(f.proto || f)}`.replace('En su', p.name === 'tú' ? 'En tu' : 'En su') : ''; });
        const sim = s && from ? tomasLeft({ ...plan, _people: people.map((p, i) => ({ ...p, plan: withStep(p.plan, from, g(`a${i}`)) })) }, s, t) : null, x = tomasShort(sim);
        const lost = people.flatMap((p, i) => { const a = g(`a${i}`), l = from && a !== '' && pins(p.plan, from, a) ? laterSteps(p.plan, from) : []; return l.length ? [`${esc(who(p))}: ${l.map((z) => `${dm(z.from)}, ${z.amount == null ? 'protocolo' : fmtNum(z.amount, 3)}`).join(' · ')}`] : []; });
        dl.querySelector('#amtLost').innerHTML = lost.length ? `<div class="alert warn"><p><strong>Se quitan las que habías puesto para después</strong> (${lost.join('; ')}). Vuelve a ponerlas si las quieres.</p></div>` : '';
        dl.querySelector('#amtCalc').innerHTML = x ? `<p>Con eso, al vial de ahora (${fmtNum(s.left, 3)}\u00a0mg) ${/^no llega/.test(x) ? `<strong>${x.replace('no llega', 'no le llega')}</strong>` : `le quedan <strong>${x}</strong>`}:</p>${tomasList(sim, v)}` : '<p>Cuando haya un vial anotado, aquí se ve para cuántas tomas llega.</p>';
      };
      dl.querySelector('form').addEventListener('input', calc); calc();
      dl.querySelector('#amtClear')?.addEventListener('click', () => { dl.querySelector('[name=clear]').value = '1'; dl.querySelector('form').requestSubmit(); });
    },
    onSubmit: async (d) => {
      let n = 0;
      for (const [i, p] of people.entries()) {
        const a = String(d[`a${i}`] ?? '').trim();
        if (d.clear) { if (p.plan.doseSteps?.length) { await m.setDoseStep(p.profileId, p.plan.id, d.from, null); n++; } } else if (a !== '' && pins(p.plan, d.from, a)) { await m.setDoseStep(p.profileId, p.plan.id, d.from, a); n++; }
      }
      return { n, clear: !!d.clear };
    },
  });
  if (res) toast(res.clear ? 'Vuelven las cantidades del protocolo' : res.n ? 'Cantidades guardadas' : 'Sin cambios');
  return !!res;
}
// ¿Hay que guardarla? Escribir la misma cantidad que ya marca el plan la FIJA (si no, en la fase siguiente cambiaría sola).
// Solo se deja igual si ya era suya o si hay otras puestas para después, que se perderían sin querer.
const laterSteps = (plan, from) => (plan.doseSteps || []).filter((x) => x.from > from);
export const pins = (plan, from, amount) => {
  const f = phaseFor(plan, from), same = f && !f.none && f.amountMax == null && Number(f.amount) === Number(amount);
  return !same || (!f.proto && !laterSteps(plan, from).length);
};
const withStep = (plan, from, amount) => (String(amount ?? '').trim() === '' || !(Number(amount) > 0) || !pins(plan, from, amount) ? plan : { ...plan, doseSteps: [...(plan.doseSteps || []).filter((x) => x.from < from), { from, amount: Number(amount) }] });

// ── Vuelta tras dejarlo ──
// Un plan con fases que sigue contando semanas aunque hubo 4 semanas o más sin tomas: marcaría la cantidad de una semana que no toca.
const GAP = 28;
export function gapOf(plan, admins, plans, keyOf, today = todayISO()) {
  if (!plan || plan.closed || plan.nextPlanId || !plan.start || plan.start > today || (plan.phases || []).length < 2) return null;
  const now = phaseFor(plan, today);
  if (scheduleFor(plan, now && !now.none ? now : plan.phases[0]).kind === 'demand') return null;
  const same = plans.filter((p) => keyOf(p) === keyOf(plan)), days = [...new Set(admins.filter((a) => DONE.includes(a.status) && same.some((p) => belongsTo(a, p))).map(when))].sort();
  for (let i = days.length - 1; i > 0; i--) {
    const last = days[i - 1], back = days[i];
    if (diffDays(last, back) < GAP) continue;
    if (back <= plan.start || diffDays(back, today) > 60 || plan.noGap === back || pausesOf(plan).some((z) => z.from <= back && (!z.to || z.to >= last))) return null;
    return { last, back, week: planWeek(plan, today) };
  }
  return null;
}
// De la persona y de quien comparte la sustancia: [{ key, label, rows: [{ profileId, name, plan, last, back, week, now }] }].
export async function gaps(ctx, today = todayISO()) {
  const m = ctx.model, all = await m.products(), keyOf = (p) => subKey(all.find((x) => x.id === p.productId)?.substance || p.substance), st = (await ctx.store?.get('settings', 'vialStock')) || {}, out = new Map();
  for (const pr of (await m.profiles()).sort((a, b) => Number(b.id === ctx.profileId) - Number(a.id === ctx.profileId))) {
    const plans = await m.list('plans', pr.id), me = pr.id === ctx.profileId, admins = await m.list('administrations', pr.id);
    for (const p of plans) {
      const k = keyOf(p), g = (me || (st.share?.[k] ?? st.def)) && gapOf(p, admins, plans, keyOf, today);
      if (!g) continue;
      const f = [0, 1, 2, 3, 4, 5, 6].map((n) => phaseFor(p, addDays(today, n))).find((x) => x && !x.none);
      if (!out.has(k)) out.set(k, { key: k, label: (await m.planLabels([p])).get(p.id), rows: [] });
      out.get(k).rows.push({ profileId: pr.id, name: me ? 'tú' : pr.name, plan: p, ...g, now: f ? amountText(f) : '', one: amountText((p.phases || []).find((x) => x.fromWeek === 1) || {}) });
    }
  }
  return [...out.values()];
}
export const gapsHTML = (gs) => gs.map((g) => {
  const a = g.rows[0], who = g.rows.map((r, i) => (r.name === 'tú' ? 'tu plan' : `el ${i ? '' : 'plan '}de ${esc(r.name)}`));
  return `<div class="alert warn gap"><p><strong>${esc(g.label)}: ¿ciclo nuevo desde el ${dm(a.back)}?</strong> ${a.last ? `Entre el ${dm(a.last)} y el ${dm(a.back)} no hay tomas, pero ` : ''}${list(who)} ${g.rows.length > 1 ? 'siguen' : 'sigue'} contando desde el principio:</p>
    <ul class="plain">${g.rows.map((r) => `<li>${r.name === 'tú' ? 'Tú' : esc(r.name)}: semana ${r.week}, <strong>${esc(r.now)}</strong></li>`).join('')}</ul>
    <div class="row noprint"><button type="button" class="slim" data-gap="${esc(g.key)}">Sí, desde la semana 1</button><button type="button" class="sec slim" data-gapno="${esc(g.key)}">No, seguí tomándola</button></div></div>`;
}).join('');
export async function answerGap(ctx, g, yes) {
  const m = ctx.model;
  if (!yes) { for (const r of g.rows) await m.updatePlan(r.profileId, r.plan.id, { noGap: r.back }); toast('De acuerdo: sigue como estaba'); return true; }
  const last = g.rows.map((r) => r.last).sort().pop(), back = g.rows.map((r) => r.back).sort()[0];
  const ok = await dialog(`<form><h2>${esc(g.label)}: ciclo nuevo</h2><p class="small">El ciclo anterior se cierra con sus tomas, que siguen en el historial. Las de la vuelta pasan al nuevo, que empieza en la semana 1. Revisa los dos días.</p>
    <div class="grid">${field('Último día antes de dejarlo', inp('last', last, 'type="date" required'), true)}${field('Día en que volviste', inp('back', back, 'type="date" required'), true)}</div>
    ${g.rows.map((r, i) => `<label class="check"><input type="checkbox" name="p${i}" checked> ${r.name === 'tú' ? 'Tú' : esc(r.name)}: de la semana ${r.week} (${esc(r.now)}) a la semana 1 (${esc(r.one)})</label>`).join('')}
    <div class="row"><button class="ok">Empezar el ciclo nuevo</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onSubmit: async (d) => { let n = 0; for (const [i, r] of g.rows.entries()) if (d[`p${i}`]) { await m.startAgain(r.profileId, r.plan.id, d.back, d.last); n++; } if (!n) throw new Error('Marca al menos una persona'); return true; },
  });
  if (ok) toast('Ciclo nuevo: semana 1');
  return !!ok;
}
