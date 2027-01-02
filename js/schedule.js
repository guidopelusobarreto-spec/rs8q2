// Frecuencias: se leen del texto literal de cada fase («1 vez por semana (SC)», «2 veces al día (mañana y noche…)»).
// La lectura nunca sustituye al texto: se muestra al lado y el usuario puede corregirla por plan (plan.freqOverrides[texto]).
import { addDays, diffDays, planEnd, planBaseEnd, phaseFor, activeDay, dateOfActiveDay, planWeek } from './model.js';
import { CATALOG } from './catalog.js';

export const MOMENTS = { manana: { label: 'Mañana', at: '09:00' }, mediodia: { label: 'Mediodía', at: '13:00' }, tarde: { label: 'Tarde', at: '17:00' }, noche: { label: 'Noche', at: '21:00' } };
export const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
export const KINDS = { daily: 'Todos los días', days: 'Días concretos de la semana', weekly: 'Veces por semana (días libres)', everyN: 'Cada N días', interval: 'Cada N a M días (desde la última toma)', demand: 'A demanda', unknown: 'Sin frecuencia reconocida' };
const NUM = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7 };
const N = '(\\d+|una?|uno|dos|tres|cuatro|cinco|seis|siete)';
const num = (x) => (x == null ? null : /^\d+$/.test(x) ? +x : NUM[x] ?? null);
const norm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const pad = (n) => String(n).padStart(2, '0');
const dow = (d) => new Date(d + 'T12:00:00Z').getUTCDay();

export function parseFrequency(text) {
  const out = { kind: 'unknown', perDay: 1, perDayMax: null, days: [], perWeek: null, everyN: null, everyMax: null, times: [], moments: [], maxPerWeek: null, maxPerMonth: null, minHours: null, notes: [] };
  let s = norm(text);
  if (!s.trim()) return out;
  // «máximo 1 o 2 veces por semana» es un límite, no una pauta
  s = s.replace(new RegExp(`maximo\\s+${N}(?:\\s*o\\s*${N})?\\s+veces?\\s+(?:a|por)\\s+(?:la\\s+)?semana`), (_, a, b) => { out.maxPerWeek = num(b || a); return ' '; });
  for (const m of s.matchAll(/\b(\d{1,2})[:h](\d{2})\s*(a\.?\s?m\.?|p\.?\s?m\.?)?/g)) {
    let h = +m[1];
    if (m[3]?.startsWith('p') && h < 12) h += 12;
    if (m[3]?.startsWith('a') && h === 12) h = 0;
    if (h < 24 && +m[2] < 60) out.times.push(`${pad(h)}:${m[2]}`);
  }
  const flexible = /antes del entrenamiento|antes de la actividad|pre-?ejercicio|cualquier momento/.test(s);
  if (flexible) out.notes.push('Hora según actividad');
  else {
    const found = [];
    for (const [k, re] of [['manana', /manana|matutin|desayuno/], ['mediodia', /mediodia|almuerzo/], ['tarde', /\btarde\b/], ['noche', /noche|nocturn|antes de dormir/]]) {
      const i = s.search(re); if (i >= 0) found.push([i, k]);
    }
    out.moments = found.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }
  const named = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
  const days = new Set();
  for (const m of s.matchAll(/\b(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/g)) days.add(named.indexOf(m[1]));
  if (!days.size && /\bl\s*-\s*m\s*-\s*v\b/.test(s)) { [1, 3, 5].forEach((d) => days.add(d)); out.notes.push('«L-M-V» leído como lunes, miércoles y viernes'); }
  if (days.size && /\bej\.|por ejemplo/.test(s)) out.notes.push('Días de ejemplo en tu texto');
  // «1 a 2 veces al día»: la primera cifra es obligatoria; las demás, opcionales.
  const rangeDayM = s.match(new RegExp(`${N}\\s+a\\s+${N}\\s+(?:vez|veces|aplicacion(?:es)?|tomas?|batidos?)\\b[^,;()]*?\\b(?:al|por|cada)\\s+dia\\b`));
  const perDayM = rangeDayM ? [rangeDayM[0], rangeDayM[1]] : s.match(new RegExp(`${N}\\s+(?:vez|veces|aplicacion(?:es)?|tomas?)\\b[^,;()]*?\\b(?:al|por|cada)\\s+dia\\b`));
  if (rangeDayM) { out.perDayMax = num(rangeDayM[2]); out.notes.push(`Hasta ${out.perDayMax} al día: ${num(rangeDayM[1])} prevista(s); las demás son opcionales (regístralas como toma suelta)`); }
  const intervalM = s.match(/cada\s+(\d+)\s+(?:a|-|–)\s+(\d+)\s+dias/);
  const perWeekM = s.match(new RegExp(`${N}\\s+(?:vez|veces|aplicacion(?:es)?|tomas?)\\s+(?:a|por|cada)\\s+(?:la\\s+)?semana`));
  const activeM = s.match(/(\d+)\s+dias?\s+activos?/);
  const everyM = s.match(/cada\s+(\d+)\s+dias/) || (/interdiari|un dia si y (?:un dia )?no|dias alternos/.test(s) ? [null, '2'] : null);
  const daily = perDayM || /\bdiari[ao]s?\b|todos los dias|cada dia\b/.test(s);
  if (perDayM) out.perDay = num(perDayM[1]) || 1;
  if (activeM) { out.kind = 'weekly'; out.perWeek = +activeM[1]; }
  else if (days.size) {
    out.kind = 'days'; out.days = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    if (perWeekM && num(perWeekM[1]) !== out.days.length) out.notes.push(`Tu texto dice ${num(perWeekM[1])} veces por semana y nombra ${out.days.length} días`);
  } else if (daily) out.kind = 'daily';
  else if (intervalM) { out.kind = 'interval'; out.everyN = +intervalM[1]; out.everyMax = +intervalM[2]; }
  else if (everyM) { out.kind = 'everyN'; out.everyN = +everyM[1]; }
  else if (perWeekM || /\bsemanal\b/.test(s)) { out.kind = 'weekly'; out.perWeek = perWeekM ? num(perWeekM[1]) : 1; }
  else if (/demanda|puntual|episodic|dosis unica|toma unica|antes del encuentro|antes de la actividad/.test(s)) out.kind = 'demand';
  if (out.kind === 'demand') { // límites de tu texto: «1 dosis cada 24 horas», «8 dosis al mes»
    const h = s.match(/\b1\s+(?:dosis|toma)\s+cada\s+(\d+)\s+horas/), mo = s.match(/(\d+)\s+(?:dosis|tomas?|veces)\s+(?:al|por)\s+mes/);
    if (h) out.minHours = +h[1];
    if (mo) out.maxPerMonth = +mo[1];
  }
  if (out.times.length > out.perDay) out.perDay = out.times.length;
  return out;
}

export function scheduleFor(plan, phase) {
  const base = parseFrequency(phase?.frequency);
  const ov = plan?.freqOverrides?.[phase?.frequency || ''];
  return ov ? { ...base, ...ov, notes: [], overridden: true } : base;
}

// Texto corto de la lectura, para mostrar junto al literal.
export function scheduleText(sc) {
  const mom = sc.moments?.length ? ' · ' + sc.moments.map((m) => MOMENTS[m]?.label || m).join(' y ') : '';
  const at = sc.times?.length ? ' · a las ' + sc.times.join(', ') : '';
  const per = sc.perDay > 1 ? ` · ${sc.perDay} veces` : '';
  const list = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1] : a[0] || '');
  switch (sc.kind) {
    case 'daily': return `Todos los días${per || ' · 1 vez'}${sc.perDayMax > (sc.perDay || 1) ? ` (hasta ${sc.perDayMax})` : ''}${at}${mom}`;
    case 'days': return `${list(sc.days.map((d) => DAY_NAMES[d]))}${per}${at}${mom}`;
    case 'weekly': return `${sc.perWeek} ${sc.perWeek === 1 ? 'vez' : 'veces'} por semana, el día que elijas${at}${mom}`;
    case 'everyN': return `Cada ${sc.everyN} días${per}${at}${mom}`;
    case 'interval': return `Cada ${sc.everyN} a ${sc.everyMax || sc.everyN} días desde la última toma${at}${mom}`;
    case 'demand': return `A demanda${[sc.maxPerWeek && `${sc.maxPerWeek} por semana`, sc.minHours && `1 cada ${sc.minHours} horas`, sc.maxPerMonth && `${sc.maxPerMonth} al mes`].filter(Boolean).map((x, i) => (i ? ', ' : ' · máximo ') + x).join('')}`;
    default: return 'Sin frecuencia reconocida: corrígela en el plan';
  }
}

const DONE = new Set(['realizado', 'retrasado']);
// Avisos de una toma a demanda según los límites escritos en tu texto (no impiden guardar).
export function demandWarnings(item, date, time) {
  const s = item.sched, out = [], l = item.last;
  if (s.minHours && l) {
    const h = (Date.parse(`${date}T${time || '00:00'}:00Z`) - Date.parse(`${l.date}T${l.time || '00:00'}:00Z`)) / 36e5;
    if (h >= 0 && h < s.minHours) out.push(`Tu última toma fue hace ${Math.floor(h)} h y tu protocolo dice «1 dosis cada ${s.minHours} horas».`);
  }
  if (s.maxPerWeek && item.count >= s.maxPerWeek) out.push(`Esta semana ya hay ${item.count} tomas y tu protocolo dice «máximo ${s.maxPerWeek} por semana».`);
  if (s.maxPerMonth && item.month >= s.maxPerMonth) out.push(`En los últimos 30 días hay ${item.month} tomas y tu protocolo dice «máximo ${s.maxPerMonth} al mes».`);
  return out;
}
// Un registro cuenta para un plan si está vinculado a él o si no tiene plan y es de la misma presentación
// (p. ej. una toma anotada desde un recordatorio o desde «Registrar» sin elegir plan).
// Día al que cuenta una toma: el suyo, o la toma prevista que cubre si se adelantó o se retrasó (a.forDate).
export const when = (a) => a.forDate || a.date;
// Para un plan concreto: si el día al que la asignaste ya no es día de toma (cambiaste la frecuencia), cuenta su fecha real.
const whenFor = (a, plan) => (a.forDate && a.forDate !== a.date && !slotsOn(plan, a.forDate).length && ['days', 'daily', 'everyN'].includes(scheduleFor(plan, phaseFor(plan, a.forDate) || {}).kind) ? a.date : when(a));
const first = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[\s(—+-]/)[0];
const subOf = (pid) => CATALOG.find((c) => c.id === pid)?.substance || '';
// Si el plan aún no tiene presentación (p. ej. «15 o 30 mg»), cuenta la toma sin plan de la misma sustancia.
export const belongsTo = (a, plan) => a.planId === plan.id || (!a.planId && (plan.productId ? a.productId === plan.productId : !!plan.substance && first(subOf(a.productId)) === first(plan.substance)));
// Un plan cerrado con «último día» (lastDay: «Empezar de nuevo» o «Cerrar plan») sigue contando como historia hasta ese día:
// el calendario y la vista del día lo muestran como antes. Cerrado sin último día (p. ej. sustituido por otro protocolo): ya no.
const activePhase = (plan, date) => {
  if (!plan.start || date < plan.start) return null;
  if (plan.closed && !(plan.lastDay && date <= plan.lastDay)) return null;
  const end = planEnd(plan);
  if (end && date > end) return null;
  const ph = phaseFor(plan, date);
  return ph && !ph.none ? ph : null;
};
// Semana del plan en fechas reales: si hay una pausa dentro, la semana se alarga esos días.
const weekRange = (plan, week) => ({ from: dateOfActiveDay(plan, (week - 1) * 7), to: dateOfActiveDay(plan, week * 7 - 1) });

// Tomas previstas de un plan en una fecha (solo las de día fijo: diaria, días concretos, cada N días).
export function slotsOn(plan, date) {
  const ph = activePhase(plan, date);
  if (!ph) return [];
  const sc = scheduleFor(plan, ph);
  const due = sc.kind === 'daily' || (sc.kind === 'days' && sc.days.includes(dow(date))) || (sc.kind === 'everyN' && sc.everyN > 0 && activeDay(plan, date) % sc.everyN === 0);
  if (!due) return [];
  return Array.from({ length: Math.max(1, sc.perDay || 1) }, (_, i) => {
    const time = sc.times[i] || '';
    const moment = time ? '' : sc.moments[i] || (sc.perDay === 1 ? sc.moments[0] || '' : '');
    return { key: `${plan.id}|${date}|${i}`, plan, phase: ph, sched: sc, index: i, time, moment, sortAt: time || MOMENTS[moment]?.at || '99:99' };
  });
}

// Agenda de un día: tomas fijas con su estado, cupos semanales, a demanda y fases sin frecuencia reconocida.
export function buildAgenda({ plans, admins, date, snoozes = {}, now = new Date().toISOString() }) {
  const out = { date, slots: [], weekly: [], demand: [], interval: [], unknown: [] };
  const byPlan = (plan, from, to) => admins.filter((a) => belongsTo(a, plan) && whenFor(a, plan) >= from && whenFor(a, plan) <= to && a.status !== 'cancelado');
  for (const plan of plans) {
    const ph = activePhase(plan, date);
    if (!ph) continue;
    const sc = scheduleFor(plan, ph);
    if (sc.kind === 'weekly' || sc.kind === 'demand') {
      const w = weekRange(plan, ph.week);
      const list = byPlan(plan, w.from, w.to).filter((a) => DONE.has(a.status));
      const item = { plan, phase: ph, sched: sc, weekStart: w.from, weekEnd: w.to, count: list.length, today: list.filter((a) => a.date === date) };
      if (sc.kind === 'weekly') out.weekly.push({ ...item, needed: sc.perWeek || 1 });
      else {
        const all = admins.filter((a) => belongsTo(a, plan) && DONE.has(a.status) && a.date <= date).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
        out.demand.push({ ...item, last: all[all.length - 1] || null, month: all.filter((a) => a.date > addDays(date, -30)).length });
      }
      continue;
    }
    if (sc.kind === 'interval') {
      // Ventana desde la última toma: entre +N y +M días. Sin tomas previas, desde el inicio de la fase.
      const done = admins.filter((a) => belongsTo(a, plan) && DONE.has(a.status)).sort((a, b) => (when(a) + a.time).localeCompare(when(b) + b.time));
      const today = done.filter((a) => when(a) === date), last = done.filter((a) => when(a) < date).pop() || null;
      const from = last ? addDays(when(last), sc.everyN) : dateOfActiveDay(plan, (ph.fromWeek - 1) * 7);
      const to = last ? addDays(when(last), sc.everyMax || sc.everyN) : from;
      if (today.length || date >= from) out.interval.push({ plan, phase: ph, sched: sc, last, from, to, today, late: !today.length && date > to });
      continue;
    }
    if (sc.kind === 'unknown') { out.unknown.push({ plan, phase: ph, sched: sc }); continue; }
    const slots = slotsOn(plan, date);
    const recs = byPlan(plan, date, date).filter((a) => DONE.has(a.status) || a.status === 'omitido').sort((a, b) => a.time.localeCompare(b.time));
    slots.forEach((s, i) => {
      const a = recs[i];
      s.admin = a || null;
      s.status = a ? (a.status === 'omitido' ? 'omitted' : 'done') : snoozes[s.key] && snoozes[s.key] > now ? 'snoozed' : 'pending';
      s.snoozedUntil = s.status === 'snoozed' ? snoozes[s.key] : '';
      out.slots.push(s);
    });
  }
  out.slots.sort((a, b) => a.sortAt.localeCompare(b.sortAt) || (a.plan.name || '').localeCompare(b.plan.name || '', 'es'));
  return out;
}

// Cumplimiento hasta una fecha (incluida): tomas de día fijo y semanas completas de cupo semanal.
export function adherence(plan, admins, until) {
  let expected = 0, done = 0;
  const end = planEnd(plan);
  const last = end && end < until ? end : until;
  const mine = admins.filter((a) => belongsTo(a, plan) && DONE.has(a.status));
  const from = plan.trackFrom && plan.trackFrom > plan.start ? plan.trackFrom : plan.start; // ciclos dados de alta tarde
  for (let d = from; d && d <= last; d = addDays(d, 1)) {
    const n = slotsOn(plan, d).length;
    if (n) { expected += n; done += Math.min(n, mine.filter((a) => whenFor(a, plan) === d).length); }
    const ph = activePhase(plan, d);
    if (ph && scheduleFor(plan, ph).kind === 'weekly') {
      const w = weekRange(plan, ph.week);
      if (d === w.to) { const need = scheduleFor(plan, ph).perWeek || 1; expected += need; done += Math.min(need, mine.filter((a) => when(a) >= w.from && when(a) <= w.to).length); }
    }
  }
  return { expected, done, pct: expected ? Math.round((done / expected) * 100) : null };
}

// Tomas previstas sin ningún registro (hecho u omitido) entre el inicio y «until»: para el alta retroactiva.
// Días fijos: las que falten ese día. Cupo semanal: solo semanas completas, en los primeros días activos libres. A demanda: nada.
export function missingDoses(plan, admins, until) {
  const out = [], seenWeeks = new Set();
  const mine = admins.filter((a) => belongsTo(a, plan) && (DONE.has(a.status) || a.status === 'omitido'));
  const end = planEnd(plan), last = end && end < until ? end : until;
  const from = plan.trackFrom && plan.trackFrom > plan.start ? plan.trackFrom : plan.start; // no reclama lo anterior a «contar desde»
  const at = (sc, i = 0) => sc.times[i] || MOMENTS[sc.moments[i] || sc.moments[0]]?.at || '09:00';
  for (let d = from; d && d <= last; d = addDays(d, 1)) {
    const ph = activePhase(plan, d);
    if (!ph) continue;
    const sc = scheduleFor(plan, ph), amount = ph.amountMax == null ? ph.amount : null;
    if (sc.kind === 'weekly') {
      if (seenWeeks.has(ph.week)) continue;
      seenWeeks.add(ph.week);
      const w = weekRange(plan, ph.week);
      if (w.to > last) continue;
      let need = (sc.perWeek || 1) - mine.filter((a) => when(a) >= w.from && when(a) <= w.to).length;
      for (let x = w.from; need > 0 && x <= w.to; x = addDays(x, 1)) if (activePhase(plan, x) && !mine.some((a) => when(a) === x)) { out.push({ date: x, time: at(sc), amount, unit: ph.unit }); need--; }
      continue;
    }
    const slots = slotsOn(plan, d);
    const have = mine.filter((a) => whenFor(a, plan) === d).length;
    slots.slice(have).forEach((s) => out.push({ date: d, time: at(sc, s.index), amount, unit: ph.unit }));
  }
  return out;
}

// Textos de esta fase y de las siguientes que se leen igual (p. ej. «1 vez por semana (subcutánea)» y «1 vez por semana»),
// para corregirlos todos de una vez.
export function sameReadingTexts(plan, phase) {
  const sig = (t) => { const x = parseFrequency(t || ''); return JSON.stringify([x.kind, x.perDay, x.perWeek, x.everyN, x.everyMax, x.days, x.times, x.moments]); };
  const k = sig(phase?.frequency);
  return [...new Set([phase?.frequency || '', ...(plan.phases || []).filter((f) => f.fromWeek >= (phase?.fromWeek || 1) && sig(f.frequency) === k).map((f) => f.frequency || '')])];
}
// Cantidad real de una toma registrada (texto como el del plan) o '' si no la anotó.
export const realAmount = (a, ph) => (a && a.amount != null && a.amount !== '' ? amountText({ amount: Number(a.amount), amountMax: null, unit: a.unit || ph?.unit || '' }) : '');
// «Hecho hoy a las…» solo si el día que se mira es hoy.
export const doneWhen = (viewDate, today) => (viewDate === today ? 'hoy ' : '');
const comma = (n) => String(n).replace('.', ',');
export const amountText = (f) => (f?.amount == null ? '' : `${comma(f.amount)}${f.amountMax != null ? '–' + comma(f.amountMax) : ''} ${f.unit || ''}`.trim());

// Semanas totales de un plan (para «semana X de N»).
export function totalWeeks(plan) {
  const end = planBaseEnd(plan); // semanas activas: las pausas no añaden semanas
  if (end) return Math.ceil((diffDays(plan.start, end) + 1) / 7);
  const ph = plan.phases || [];
  return ph.length && ph.every((f) => f.toWeek != null) ? Math.max(...ph.map((f) => f.toWeek)) : null;
}

// Semana de la sustancia: cuenta desde su primera fase (en un protocolo combinado, una sustancia que empieza en la
// semana 3 del protocolo está en su semana 1). week = semana del protocolo; las pausas no cuentan.
export function substanceWeek(plan, date) {
  const week = planWeek(plan, date);
  if (!week) return null;
  const ph = plan.phases || [];
  const first = ph.length ? Math.min(...ph.map((f) => f.fromWeek)) : 1;
  const last = ph.length && ph.every((f) => f.toWeek != null) ? Math.max(...ph.map((f) => f.toWeek)) : totalWeeks(plan);
  return { week, sub: week - first + 1, total: last != null ? last - first + 1 : null, offset: first > 1, before: week < first, after: last != null && week > last,
    day: activeDay(plan, date) - (first - 1) * 7 + 1 };
}
export const substanceWeekText = (sw) => (!sw ? '' : `Semana ${sw.sub}${sw.total ? ` de ${sw.total}` : ''} · día ${sw.day}${sw.offset ? ` · semana ${sw.week} del protocolo` : ''}`);
