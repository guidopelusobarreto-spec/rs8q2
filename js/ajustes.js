// Ajustes personales del ciclo: cómo sienta cada toma, notas-guía del usuario, cambio de cantidad desde una semana,
// fecha de inicio de un protocolo y días anteriores al alta. La app registra y muestra; no propone cantidades.
import { esc, toast, dialog, fmtDate, field, inp, opt, download } from './ui.js';
import { FEEL, todayISO, toISODate, addDays, planWeek, planEnd, phaseFor, restWindow, restText } from './model.js';
import { missingDoses, slotsOn, MOMENTS, amountText, scheduleFor, parseFrequency, belongsTo, DAY_NAMES } from './schedule.js';
import { eventsToICS, deliverICS } from './notify.js';
import { parseFicha, splitFichas, cleanInline } from './text.js';

// ── Fin real del ciclo ── (desde Hoy y desde el plan). Vale para terminar antes y para corregir la fecha después.
export async function finishDialog(ctx, p, label = p.name || 'plan') {
  const admins = await ctx.model.list('administrations', ctx.profileId), t = todayISO(), end = planEnd(p);
  // Si ya fijaste el fin, se propone ese día; si no, el de tu última toma registrada.
  const last = (p.end && p.end <= t ? p.end : '') || admins.filter((a) => ['realizado', 'retrasado'].includes(a.status) && belongsTo(a, p)).map((a) => a.date).sort().pop() || (end && end < t ? end : t);
  const rest = p.rest || { n: '', unit: 'semanas' };
  const ok = await dialog(`<form><h2>Fecha de fin del ciclo</h2><p class="small"><strong>${esc(label)}</strong>${end ? ` · ahora termina el ${esc(fmtDate(end))}` : ''}</p>
    ${field('Último día que lo tomaste', inp('last', last, 'type="date" required'), true)}
    <div class="grid">${field('Descanso después', inp('restN', rest.n, 'type="number" min="0"'))}${field('Unidad', `<select name="restUnit">${[['dias', 'días'], ['semanas', 'semanas'], ['meses', 'meses']].map(([k, v]) => opt(k, v, rest.unit)).join('')}</select>`)}</div>
    <div class="guide" id="finCalc" aria-live="polite"></div>
    <div class="row"><button class="ok">Guardar</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onOpen: (dl) => {
      const calc = () => {
        const g = (n) => dl.querySelector(`[name=${n}]`).value, r = Number(g('restN')) > 0 ? { n: Number(g('restN')), unit: g('restUnit') } : null, rw = g('last') && r ? restWindow({ ...p, end: g('last'), rest: r }, g('last')) : null;
        dl.querySelector('#finCalc').innerHTML = rw ? `<p>Descanso de ${esc(restText(r))}: del ${esc(fmtDate(rw.from))} al ${esc(fmtDate(rw.to))}. La app te preguntará si empiezas otro ciclo el <strong>${esc(fmtDate(rw.restart))}</strong>.</p>` : '<p>Sin descanso: el plan se cierra y se sigue viendo hasta ese día.</p>';
      };
      dl.querySelector('form').addEventListener('input', calc); calc();
    },
    onSubmit: async (d) => { await ctx.model.finishCycle(ctx.profileId, p.id, d.last, { n: d.restN, unit: d.restUnit }); return true; },
  });
  if (ok) toast('Fecha de fin guardada');
  return ok;
}

// ── Cómo sienta ──
export const feelChip = (a) => (a?.feel ? ` <span class="chip ${a.feel === 'efectos' ? 'warn' : ''}">${esc(FEEL[a.feel])}</span>` : '');
export const feelSelect = (cur = '') => field('¿Cómo te sentó?', `<select name="feel"><option value="">Sin marcar</option>${Object.entries(FEEL).map(([k, v]) => opt(k, v, cur)).join('')}</select>`);
export async function feelDialog(ctx, admin) {
  return dialog(`<form><h2>¿Cómo te sentó?</h2><p class="small">${esc(fmtDate(admin.date))} ${esc(admin.time)}${admin.amount != null ? ` · ${esc(String(admin.amount).replace('.', ','))} ${esc(admin.unit)}` : ''}</p>
    <div class="row feel">${Object.entries(FEEL).map(([k, v]) => `<label class="check"><input type="radio" name="feel" value="${k}" ${admin.feel === k ? 'checked' : ''}>${esc(v)}</label>`).join('')}</div>
    ${field('Efectos o sensaciones (opcional)', `<textarea name="adverse" maxlength="500">${esc(admin.adverse || '')}</textarea>`)}
    <div class="row"><button>Guardar</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onSubmit: (d) => ctx.model.updateAdministration(ctx.profileId, admin.id, { feel: d.feel || '', adverse: d.adverse || '' }),
  });
}

// Tabla «cómo te sienta cada cantidad» de un plan: solo cuenta tus registros.
export function feelTable(admins) {
  const rows = new Map();
  for (const a of admins) {
    if (!['realizado', 'retrasado'].includes(a.status) || a.amount == null) continue;
    const k = `${a.amount}|${a.unit}`;
    if (!rows.has(k)) rows.set(k, { amount: a.amount, unit: a.unit, n: 0, bien: 0, regular: 0, efectos: 0, notes: [] });
    const r = rows.get(k);
    r.n++; if (a.feel) r[a.feel]++;
    if (a.adverse) r.notes.push(`${fmtDate(a.date)}: ${a.adverse}`);
  }
  const list = [...rows.values()].sort((x, y) => x.amount - y.amount);
  if (!list.length) return '<p class="muted">Aún no hay tomas hechas con cantidad.</p>';
  return `<div class="table-wrap"><table class="feel-table"><thead><tr><th>Cantidad</th><th>Tomas</th><th>Bien</th><th>Regular</th><th>Efectos</th></tr></thead><tbody>
    ${list.map((r) => `<tr><th scope="row">${esc(String(r.amount).replace('.', ','))} ${esc(r.unit)}</th><td>${r.n}</td><td>${r.bien}</td><td>${r.regular}</td><td>${r.efectos ? `<strong>${r.efectos}</strong>` : 0}</td></tr>
      ${r.notes.length ? `<tr class="notes"><td colspan="5">${r.notes.slice(-3).map(esc).join('<br>')}</td></tr>` : ''}`).join('')}</tbody></table></div>
    <p class="small muted">Solo resume lo que has marcado tú en cada toma. No es una recomendación.</p>`;
}

// ── Notas-guía ──
const scopeText = (n) => (n.scope === 'always' ? 'Siempre' : n.scope === 'pause' ? 'Durante una pausa' : `Semanas ${n.fromWeek}${n.toWeek == null ? ' hasta el final' : n.toWeek === n.fromWeek ? '' : `–${n.toWeek}`}`);
export const notesList = (plan) => (plan.guideNotes || []).map((n) => `<li><span class="small muted">${esc(scopeText(n))}</span><br>${esc(n.text)}
  <div class="row noprint" style="margin-top:.3rem"><button class="sec slim" data-note-edit="${n.id}">Editar</button><button class="ghost slim" data-note-del="${n.id}">Borrar</button></div></li>`).join('');
export const guideBox = (notes) => (notes.length ? `<div class="guide">${notes.map((n) => `<p><strong>Tu nota:</strong> ${esc(n.text)}</p>`).join('')}</div>` : '');

export async function noteDialog(ctx, plan, note = null) {
  const phases = plan.phases || [];
  const cur = note ? (note.scope === 'weeks' ? (phases.findIndex((f) => f.fromWeek === note.fromWeek && (f.toWeek ?? null) === note.toWeek) >= 0 ? 'ph' + phases.findIndex((f) => f.fromWeek === note.fromWeek && (f.toWeek ?? null) === note.toWeek) : 'weeks') : note.scope) : 'always';
  return dialog(`<form><h2>${note ? 'Editar nota' : 'Nueva nota'}</h2><p class="small">La escribes tú; la app la enseña en Hoy cuando toca.</p>
    ${field('Nota', `<textarea name="text" rows="3" maxlength="500" required>${esc(note?.text || '')}</textarea>`, true)}
    ${field('¿Cuándo se muestra?', `<select name="when">${opt('always', 'Siempre', cur)}${phases.map((f, i) => opt('ph' + i, `Fase ${i + 1} (semanas ${f.fromWeek}${f.toWeek == null ? ' en adelante' : '–' + f.toWeek})`, cur)).join('')}${opt('weeks', 'Unas semanas concretas', cur)}${opt('pause', 'Durante una pausa', cur)}</select>`)}
    <div class="grid">${field('Desde la semana', inp('fromWeek', note?.fromWeek ?? '', 'type="number" min="1"'))}${field('Hasta la semana (vacío = hasta el final)', inp('toWeek', note?.toWeek ?? '', 'type="number" min="1"'))}</div>
    <p class="small muted">Las semanas solo se usan con «Unas semanas concretas».</p>
    <div class="row"><button>Guardar</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onSubmit: (d) => {
      let n = { id: note?.id, text: d.text, scope: d.when, fromWeek: d.fromWeek, toWeek: d.toWeek };
      if (/^ph\d+$/.test(d.when)) { const f = phases[+d.when.slice(2)]; n = { ...n, scope: 'weeks', fromWeek: f.fromWeek, toWeek: f.toWeek ?? '' }; }
      return ctx.model.saveGuideNote(ctx.profileId, plan.id, n);
    },
  });
}

// ── Cambiar la cantidad desde una semana ──
export async function adjustDialog(ctx, plan, phase) {
  const now = planWeek(plan, todayISO());
  const def = now >= phase.fromWeek && now <= (phase.toWeek ?? Infinity) ? now : phase.fromWeek;
  return dialog(`<form><h2>Cambiar la cantidad</h2>
    <p class="small">Fase de las semanas ${phase.fromWeek}${phase.toWeek == null ? ' en adelante' : '–' + phase.toWeek}: <strong>${esc(phase.amount ?? '—')}${phase.amountMax != null ? '–' + esc(phase.amountMax) : ''} ${esc(phase.unit)}</strong> · ${esc(phase.frequency)}.
    Las semanas anteriores quedan como estaban; se anota «Ajustado por ti».</p>
    <div class="grid">${field('Desde la semana', inp('fromWeek', def, `type="number" min="${phase.fromWeek}" ${phase.toWeek != null ? `max="${phase.toWeek}"` : ''} required`), true)}
    ${field(`Nueva cantidad (${esc(phase.unit)})`, inp('amount', '', 'type="number" step="any" min="0" inputmode="decimal" required'), true)}
    ${field('Hasta (solo si es un rango)', inp('amountMax', '', 'type="number" step="any" min="0" inputmode="decimal"'))}</div>
    <div class="row"><button>Guardar</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onSubmit: (d) => ctx.model.adjustPhase(ctx.profileId, plan.id, d),
  });
}

// ── Días anteriores al alta ──
// Ofrece registrar como hechas las tomas previstas que faltan o contar el cumplimiento solo desde hoy.
export async function backfillDialog(ctx, plans) {
  const t = todayISO(), y = addDays(t, -1), start = plans.map((p) => p.start).sort()[0];
  if (!start || start >= t) return false;
  const admins = await ctx.model.list('administrations', ctx.profileId);
  const n = plans.reduce((s, p) => s + missingDoses(p, admins, y).length, 0);
  const res = await dialog(`<form><h2>Días anteriores</h2>
    <p>Este ciclo empezó el <strong>${fmtDate(start)}</strong>. Entre esa fecha y ayer faltan <strong>${n}</strong> tomas previstas sin registrar.</p>
    <input type="hidden" name="v">
    <div class="stack">
      <button type="button" class="ok" data-v="fill" ${n ? '' : 'disabled'}>Marcarlas como hechas con la cantidad del plan</button>
      <p class="small muted">Luego puedes corregir cada una en Progreso → Historial (cantidad, día, cómo te sentó).</p>
      <button type="button" class="sec" data-v="pick" ${n ? '' : 'disabled'}>Elegir cuáles tomé</button>
      <button type="button" class="sec" data-v="track">No registrarlas: contar el cumplimiento desde hoy</button>
      <button type="button" class="ghost" data-close>Dejarlo como está</button>
    </div></form>`, {
    onOpen: (dl) => dl.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => { dl.querySelector('[name=v]').value = b.dataset.v; dl.querySelector('form').requestSubmit(); })),
    onSubmit: async (d) => {
      const ids = plans.map((p) => p.id);
      if (d.v === 'fill') return { fill: await ctx.model.backfill(ctx.profileId, ids, y) };
      if (d.v === 'track') { await ctx.model.setTrackFrom(ctx.profileId, ids, t); return { track: true }; }
      if (d.v === 'pick') return { pick: true };
      return false;
    },
  });
  if (res?.fill) toast(`${res.fill.added} tomas registradas${res.fill.skipped.length ? `. Sin presentación del catálogo (no se registran): ${res.fill.skipped.join(', ')}` : ''}`, res.fill.skipped.length ? 8000 : 3000);
  if (res?.track) toast('El cumplimiento cuenta desde hoy');
  if (res?.pick) {
    const fresh = await Promise.all(plans.map((p) => ctx.store.get('plans', p.id)));
    return reviewDialog(ctx, await pendingDoses(ctx, fresh, y, '0000-01-01'));
  }
  return !!res;
}

// ── Fecha de inicio de todo un protocolo ──
export async function startDialog(ctx, plans, labelOf = (p) => p.name || 'plan') {
  const ok = await dialog(`<form><h2>Fecha de inicio</h2>
    <p class="small">Si ya lo llevabas tomando, pon el día en que empezaste: la semana, las fases y el fin se recalculan desde ahí.</p>
    ${field('Empecé el', inp('start', plans[0].start, 'type="date" required'), true)}
    ${plans.length > 1 ? `<p class="small">Se mueve todo el protocolo: ${plans.map((p) => esc(labelOf(p))).join(', ')}.</p>` : ''}
    <div class="row"><button>Guardar</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onSubmit: (d) => ctx.model.setStart(ctx.profileId, plans.map((p) => p.id), d.start),
  });
  if (!ok) return false;
  toast('Fecha de inicio cambiada');
  await backfillDialog(ctx, ok);
  return true;
}

// ── Tu protocolo como guía, por sustancia ──
// Busca en tu biblioteca la ficha de la sustancia del plan (por nombre o por presentación) y elige la que corresponde:
// la ficha que cita el plan («ficha N»), o la de mujeres / hombres según el modelo o la persona. Muestra tu texto tal cual.
export function protocolFicha(info, plan, sex = '') {
  const subs = info?.substances || [];
  const s = subs.find((x) => plan.substance && x.nombre === plan.substance) || subs.find((x) => plan.productId && (x.productIds || []).includes(plan.productId));
  if (!s?.texto) return null;
  const fichas = splitFichas(s.texto), head = (f) => f.split('\n')[0];
  const n = plan.ficha || (plan.source || '').match(/ficha (\d+)/)?.[1]; // la ficha del propio plan (combinados) o la del modelo
  const pick = (n && fichas.find((f) => f.startsWith(n + '. '))) || (sex === 'mujer' && fichas.find((f) => /mujer/i.test(head(f))))
    || (sex === 'hombre' && fichas.find((f) => /hombre/i.test(head(f)))) || fichas[0];
  return { key: s.key, text: pick };
}
// Contexto para varias tarjetas: biblioteca, modelos y sexo de la persona, leídos una vez.
export async function guideContext(ctx, plans) {
  const info = await ctx.model.libraryInfo();
  if (!info.substances?.length) return () => null;
  const prof = (await ctx.model.profiles()).find((p) => p.id === ctx.profileId);
  const tpl = new Map();
  for (const id of new Set(plans.map((p) => p.templateId).filter(Boolean))) tpl.set(id, await ctx.store.get('templates', id));
  const cache = new Map();
  return (plan) => {
    if (!cache.has(plan.id)) {
      const ts = tpl.get(plan.templateId)?.sex;
      cache.set(plan.id, protocolFicha(info, plan, ts && ts !== 'ambos' ? ts : prof?.sex || ''));
    }
    return cache.get(plan.id);
  };
}
export function guideHTML(g, { open = false } = {}) {
  if (!g) return '';
  const f = parseFicha(g.text), get = (re) => f.fields.filter((x) => re.test(x.key));
  const items = (x) => (x.items.length ? `<ul class="doc-list">${x.items.map((it) => `<li>${it.label ? `<strong>${cleanInline(it.label)}:</strong> ` : ''}${cleanInline(it.value)}</li>`).join('')}</ul>` : '');
  const parts = [...get(/^Fases/i), ...get(/^Descanso|PCT/i), ...get(/^Notas/i)];
  if (!parts.length) return '';
  return `<details class="proto"${open ? ' open' : ''}><summary>Tu protocolo · ${cleanInline(f.title)}</summary>
    ${parts.map((x) => `<p><strong>${cleanInline(x.key)}:</strong> ${cleanInline(x.value)}</p>${items(x)}`).join('')}
    <p class="small"><a href="#/ficha/${esc(g.key)}">Ver la ficha completa</a> · Es tu texto. Las cantidades que registras o ajustas son tuyas.</p></details>`;
}

// ── Cambiar de protocolo conservando las semanas que llevas y tus tomas ──
export async function switchDialog(ctx, plans, labelOf = (p) => p.name || 'plan') {
  const tpls = (await ctx.model.templates()).filter((t) => !t.blocked);
  if (!tpls.length) { toast('Carga primero tu biblioteca en Protocolos → Biblioteca'); return false; }
  const start = plans.map((p) => p.start).sort()[0];
  let ids = null;
  const ok = await dialog(`<form><h2>Cambiar de protocolo</h2>
    <p class="small">El protocolo nuevo empieza en la misma fecha, así que <strong>las semanas que llevas cuentan</strong>. Las tomas, pausas y notas de cada sustancia pasan al plan nuevo de esa misma sustancia. Las sustancias que no siguen se cierran (quedan en el historial).</p>
    ${field('Protocolo nuevo', `<select name="tpl" required><option value="">— Elige —</option>${tpls.map((t) => opt(t.id, `${t.name}${t.sex && t.sex !== 'ambos' ? ` (${t.sex})` : ''}`, '')).join('')}</select>`, true)}
    <div class="grid">${field('Fecha de inicio (la del ciclo actual)', inp('start', start, 'type="date" required'), true)}${field('Duración en semanas (vacío = sin fin)', inp('duration', '', 'type="number" min="1"'))}</div>
    <fieldset><legend>¿Qué cierro del protocolo actual?</legend>
      ${plans.map((p) => `<label class="check"><input type="checkbox" name="close" value="${p.id}" data-multi checked>${esc(labelOf(p))}</label>`).join('')}
      <p class="small muted">Desmarca lo que quieras seguir tomando como está. Si una sustancia sigue en el protocolo nuevo, su plan antiguo se cierra siempre y sus tomas pasan al nuevo.</p></fieldset>
    <div class="row"><button>Cambiar</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onSubmit: async (d) => {
      if (!d.tpl) throw new Error('Elige el protocolo nuevo');
      const t = tpls.find((x) => x.id === d.tpl);
      const warns = await ctx.model.compatCheck(ctx.profileId, { items: t.items.map((it) => ({ productId: it.productId, text: it.substance, label: it.substance })), from: d.start, to: null, excludePlanIds: plans.map((p) => p.id) });
      if (warns.length && !(await (await import('./views3.js')).confirmCompat(warns))) return false; // import al usarlo: evita cargar la interfaz en las pruebas
      ids = await ctx.model.switchProtocol(ctx.profileId, plans.map((p) => p.id), d.tpl, { start: d.start, duration: d.duration, closeIds: d.close || [] });
      return true;
    },
  });
  if (!ok) return false;
  toast(`Protocolo cambiado: ${ids.length} plan(es) nuevos`);
  return ids;
}

// ── Tomas previstas que no registraste: revisarlas todas de una vez ──
export async function pendingDoses(ctx, plans, until = addDays(todayISO(), -1), since = addDays(todayISO(), -90)) {
  const admins = await ctx.model.list('administrations', ctx.profileId);
  const out = [];
  for (const p of plans) if (!p.closed) for (const x of missingDoses(p, admins, until)) if (x.date >= since) out.push({ ...x, plan: p });
  return out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time) || (a.plan.name || '').localeCompare(b.plan.name || '', 'es'));
}
const shortDay = (d) => new Date(d + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'short', day: '2-digit', month: '2-digit' });
export async function reviewDialog(ctx, list, labelOf = (p) => p.name || 'plan') {
  if (!list.length) { toast('No hay tomas pendientes de registrar'); return false; }
  const { productOptions } = await import('./views1.js'); // al usarlo: evita cargar la interfaz en las pruebas
  const products = await ctx.model.products();
  const noProd = [...new Map(list.filter((x) => !x.plan.productId).map((x) => [x.plan.id, x.plan])).values()];
  const plans = [...new Map(list.map((x) => [x.plan.id, x.plan])).values()];
  let saved = 0;
  const res = await dialog(`<form><h2>Tomas sin registrar (${list.length})</h2>
    <p class="small">Marca las que tomaste; puedes cambiar la cantidad. Las desmarcadas se quedan como están.</p>
    ${noProd.map((p) => field(`Presentación de «${labelOf(p)}» (se guarda en el plan)`, `<select name="prod_${p.id}" required>${productOptions(products, '')}</select>`, true)).join('')}
    <div class="row"><button type="button" class="ghost slim" data-all="1">Todas</button><button type="button" class="ghost slim" data-all="0">Ninguna</button></div>
    ${plans.map((p) => `<h3 class="pend-h">${esc(labelOf(p))}</h3><ul class="plain pend">${list.map((x, i) => (x.plan.id !== p.id ? '' : `<li><label class="check"><input type="checkbox" name="sel" value="${i}" data-multi checked>${esc(shortDay(x.date))}</label>
      <input name="a${i}" value="${esc(x.amount ?? '')}" type="number" step="any" min="0" inputmode="decimal" aria-label="Cantidad" placeholder="cantidad"><span class="small">${esc(x.unit || '')}</span></li>`)).join('')}</ul>`).join('')}
    <input type="hidden" name="v">
    <div class="row sticky-acts"><button type="button" class="ok" data-v="realizado">Las tomé</button><button type="button" class="sec" data-v="omitido">No las tomé</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onOpen: (dl) => {
      dl.querySelectorAll('[data-all]').forEach((b) => b.addEventListener('click', () => dl.querySelectorAll('[name=sel]').forEach((c) => { c.checked = b.dataset.all === '1'; })));
      dl.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => { dl.querySelector('[name=v]').value = b.dataset.v; dl.querySelector('form').requestSubmit(); }));
    },
    onSubmit: async (d) => {
      const sel = (d.sel || []).map(Number);
      if (!sel.length) throw new Error('No has marcado ninguna');
      for (const p of noProd) {
        if (!d['prod_' + p.id]) throw new Error(`Elige la presentación de «${labelOf(p)}»`);
        await ctx.model.updatePlan(ctx.profileId, p.id, { productId: d['prod_' + p.id] });
      }
      for (const i of sel) {
        const x = list[i], productId = x.plan.productId || d['prod_' + x.plan.id];
        const amount = d.v === 'omitido' ? '' : d['a' + i];
        await ctx.model.addAdministration(ctx.profileId, { productId, planId: x.plan.id, date: x.date, time: x.time, amount, unit: x.unit, status: d.v, source: 'Revisión de pendientes' });
        saved++;
      }
      return { v: d.v };
    },
  });
  if (res) toast(res.v === 'omitido' ? `${saved} marcadas como no tomadas` : `${saved} tomas registradas`);
  return !!res;
}

// ── Registrar una toma de cualquiera de tus planes en un día, aunque ese día no tocara ──
export async function quickDialog(ctx, date, plans, labelOf = (p) => p.name || 'plan') {
  const act = plans.filter((p) => !p.closed && p.start <= date && (!planEnd(p) || planEnd(p) >= date));
  if (!act.length) { location.hash = '#/registro'; return false; }
  const { productOptions, exceedFlow } = await import('./views1.js');
  const products = await ctx.model.products();
  const amt = (p) => { const f = phaseFor(p, date); return f && !f.none && f.amountMax == null ? f.amount ?? '' : ''; };
  const unit = (p) => { const f = phaseFor(p, date); return (f && !f.none && f.unit) || (p.phases || [])[0]?.unit || ''; };
  let check = null, admin = null;
  const now = date === todayISO() ? new Date().toTimeString().slice(0, 5) : '12:00';
  const ok = await dialog(`<form><h2>Registrar una toma</h2><p class="small">${esc(longDay(date))}</p>
    ${field('Plan', `<select name="planId" required>${act.map((p) => opt(p.id, labelOf(p), act[0].id)).join('')}</select>`, true)}
    <div id="qprod"></div>
    <div class="grid">${field('Cantidad', inp('amount', amt(act[0]), 'type="number" step="any" min="0" inputmode="decimal" required'), true)}${field('Unidad', inp('unit', unit(act[0])))}
    ${field('Hora', inp('time', now, 'type="time" required'), true)}</div>
    ${feelSelect()}${field('Nota (opcional)', inp('notes', '', 'maxlength="200"'))}
    <p class="small"><a href="#/registro" data-close>Otra sustancia (formulario completo)</a></p>
    <div class="row"><button class="ok">Guardar</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onOpen: (dl) => {
      const sel = dl.querySelector('[name=planId]'), set = () => {
        const p = act.find((x) => x.id === sel.value);
        dl.querySelector('[name=amount]').value = amt(p); dl.querySelector('[name=unit]').value = unit(p);
        dl.querySelector('#qprod').innerHTML = p.productId ? '' : field('Presentación (se guarda en el plan)', `<select name="productId" required>${productOptions(products, '')}</select>`, true);
      };
      sel.addEventListener('change', set); set();
    },
    onSubmit: async (d) => {
      const p = act.find((x) => x.id === d.planId);
      let productId = p.productId;
      if (!productId) { if (!d.productId) throw new Error('Elige la presentación'); productId = d.productId; await ctx.model.updatePlan(ctx.profileId, p.id, { productId }); }
      ({ admin, check } = await ctx.model.addAdministration(ctx.profileId, { productId, planId: p.id, date, time: d.time, amount: d.amount, unit: d.unit, status: 'realizado', feel: d.feel, notes: d.notes, source: 'Registro rápido' }));
      return true;
    },
  });
  if (!ok) return false;
  if (check?.comparable && check.exceeded) await exceedFlow(ctx, admin, check);
  toast('Toma registrada');
  return true;
}
const longDay = (d) => new Date(d + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

// ── Avisos en Fossify Calendar: un evento por toma prevista (con su hora) y los avisos del ciclo ──
// Desde hoy hasta el fin del plan (máximo 12 semanas; 4 si el plan no tiene fin). La hora de la toma va en el título. Las tomas a demanda, por cupo semanal
// o «cada N a M días» no tienen día fijo: no se incluyen. Sin hora en tu texto: 1 toma → 09:00; 2 → 09:00 y 21:00; 3 → 09:00, 15:00 y 21:00.
const DEFAULT_AT = { 1: ['09:00'], 2: ['09:00', '21:00'], 3: ['09:00', '15:00', '21:00'] };
// En Fossify cada aviso ocupa la hora entera (21:30 → bloque de 21:00 a 22:00) para que se lea el texto; la alarma suena a la hora exacta.
const hourBlock = (d, hhmm) => ({ start: new Date(`${d}T${hhmm.slice(0, 2)}:00:00`), minutes: 60, alarms: [Number(hhmm.slice(3, 5)) || 0] });
export const icsKey = (p) => p.substance || p.productId || p.id;
// Avisos de ciclo (inicio, fin, vuelta) a las 22:00: justo debajo del bloque de tomas de la noche.
const CYCLE_AT = '22:00';
// Es un ciclo si tiene fin o descanso, o varias fases sin ser de uso continuo. Una toma diaria sin fin no lo es.
export const isCycle = (p) => p.mode !== 'descanso' && !!(p.start && (planEnd(p) || p.rest || (p.mode !== 'continuo' && (p.phases || []).length > 1)));
const lastSentDay = (p, today) => { const end = planEnd(p), from = p.start > today ? p.start : today; return end && end < addDays(from, 83) ? end : addDays(from, end ? 83 : 27); };
// Las tomas del mismo día y la misma hora van juntas en un solo bloque (ancho completo en Fossify), con una alarma por cada hora exacta (máx. 3).
export function calendarEvents(plans, labelOf = (p) => p.name || 'plan', today = todayISO(), off = []) {
  const ev = [], blocks = new Map();
  for (const p of plans) {
    if (!p.start || off.includes(icsKey(p))) continue;
    // El inicio y el fin se mandan aunque ya hayan pasado (sin alarma): así queda en el calendario cuánto duró cada ciclo.
    const add = (d, title, past = false, kind = 'ciclo') => { if (d >= today || past) ev.push({ uid: `${p.id}-${kind}-${d}`, ...hourBlock(d, CYCLE_AT), ...(d < today ? { alarms: [] } : {}), title, desc: 'Aviso de tu ciclo (app Registro de sustancias).' }); };
    const nm = `${labelOf(p)}${p.cycleNo > 1 ? ` (ciclo ${p.cycleNo})` : ''}`;
    if (p.closed) { // ciclo cerrado: solo su historia, mientras sea reciente (12 semanas)
      if (isCycle(p) && p.lastDay && p.lastDay <= today && p.lastDay >= addDays(today, -84)) { add(p.start, `▶️ Inicio del ciclo: ${nm}`, true, 'inicio'); add(p.lastDay, `🏁 Fin del ciclo: ${nm}`, true); }
      continue;
    }
    if (isCycle(p)) add(p.start, `▶️ Inicio del ciclo: ${nm}`, true, 'inicio');
    const end = planEnd(p), from = p.start > today ? p.start : today, to = lastSentDay(p, today);
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const sl = slotsOn(p, d);
      for (const s of sl) {
        const hhmm = s.time || MOMENTS[s.moment]?.at || (DEFAULT_AT[sl.length] || DEFAULT_AT[1])[s.index] || '09:00';
        const key = `${p.profileId || 'p'}-${d}-${hhmm.slice(0, 2)}`;
        if (!blocks.has(key)) blocks.set(key, { d, items: [] });
        blocks.get(key).items.push({ hhmm, text: `${labelOf(p)} ${amountText(s.phase).replace(/,/g, '.') || ''}`.trim() });
      }
    }
    const rw = restWindow(p, today);
    if (end && isCycle(p)) {
      add(addDays(end, -1), `⏳ Mañana termina el ciclo: ${nm}`);
      add(end, `🏁 Fin del ciclo: ${nm}${rw ? `. Descanso hasta el ${fmtDate(rw.to)}` : ''}`, today <= (rw ? rw.to : addDays(end, 84)));
      if (rw) add(rw.to, `🔁 Mañana termina el descanso: ${labelOf(p)}. Decide si empiezas otro ciclo el ${fmtDate(rw.restart)}`);
    }
  }
  for (const [uid, { d, items }] of blocks) {
    items.sort((x, y) => x.hhmm.localeCompare(y.hhmm) || x.text.localeCompare(y.text));
    const times = [...new Set(items.map((x) => x.hhmm))];
    const title = '💊 ' + (times.length === 1 ? `${items.map((x) => x.text).join(' · ')} · ${times[0]}` : items.map((x) => `${x.text} (${x.hhmm})`).join(' · '));
    ev.push({ uid, ...hourBlock(d, times[0]), alarms: times.slice(0, 3).map((h) => Number(h.slice(3, 5)) || 0), title,
      desc: `Tomas previstas por tu plan: ${items.map((x) => `${x.text} a las ${x.hhmm}`).join('; ')}. Regístralas en la app Registro de sustancias.` });
  }
  return ev.sort((a, b) => a.start - b.start || a.uid.localeCompare(b.uid));
}
// Un ciclo que terminó antes de lo previsto (o cuyo fin se corrigió a un día pasado) puede haber dejado en Fossify tomas y avisos
// posteriores a su fin real. Compara lo previsto con lo que toca ahora, desde el día siguiente al fin hasta ayer (máx. 12 semanas):
// lo que sobra se cancela y los bloques compartidos se reescriben sin esa sustancia. De hoy en adelante, solo los avisos del ciclo viejo.
const cutDay = (p) => (p.closed ? p.lastDay || '' : restWindow(p) ? planEnd(p) : '') || '';
const plannedEnd = (p) => { const x = String(p.notes || '').match(/previsto: (\d{2})\/(\d{2})\/(\d{4})/); return x ? `${x[3]}-${x[2]}-${x[1]}` : p.end && p.end > cutDay(p) ? p.end : ''; };
export function staleEvents(plans, labelOf, today, off = [], done = {}) {
  const out = new Map(), cuts = {};
  for (const p of plans) {
    const cut = cutDay(p), from = cut && addDays(cut, 1);
    if (!cut || from >= today || cut < addDays(today, -84) || off.includes(icsKey(p))) continue;
    cuts[p.id] = cut;
    if (done[p.id] === cut) continue;
    const now = new Map(calendarEvents(plans, labelOf, from, off).map((e) => [e.uid, e]));
    for (const e of calendarEvents([{ ...p, closed: false, end: plannedEnd(p) }], labelOf, from)) {
      const d = toISODate(e.start), n = now.get(e.uid);
      if (d < from || (n && n.title === e.title) || (d >= today && (n || !e.uid.includes('-ciclo-')))) continue;
      out.set(e.uid, n ? { ...n, alarms: [] } : { ...e, cancel: true });
    }
  }
  return { events: [...out.values()], cuts };
}
const icsCfg = async (ctx) => (await ctx.store.get('settings', 'icsCfg')) || { id: 'icsCfg', auto: false, off: [], saved: false };
// Exporta a Fossify los avisos de la persona activa. Solo si algo cambió (o force). Lo que ya no toca se manda como «🗑 BORRAR» sin alarma.
// Con «dry» no envía nada: solo dice si lo último enviado ya no coincide con tus planes.
export async function syncCalendar(ctx, { force = false, dry = false, deliver = deliverICS } = {}) {
  const m = ctx.model, pid = ctx.profileId;
  if (!pid) return { changed: false };
  const plans = await m.list('plans', pid), labels = await m.planLabels(plans), cfg = await icsCfg(ctx);
  const labelOf = (p) => labels.get(p.id) || p.name || 'plan', ev = calendarEvents(plans, labelOf, m.today(), cfg.off || []);
  const reg = (await ctx.store.get('settings', 'icsReg')) || { id: 'icsReg', byProfile: {}, lm: 0 };
  const prev = reg.byProfile[pid]?.items || {}, now = m.now();
  const cur = Object.fromEntries(ev.map((e) => [e.uid, { s: e.start.toISOString(), t: e.title }]));
  // Un inicio o un fin que cambia de fecha se mueve aunque el antiguo ya haya pasado.
  const mark = (u, t) => (/-inicio-\d{4}-\d\d-\d\d$/.test(u) ? 'inicio' : /^🏁/.test(t) ? 'fin' : ''), who = (u) => u.replace(/-(inicio|ciclo)-\d{4}-\d\d-\d\d$/, '');
  const marks = new Set(ev.map((e) => mark(e.uid, e.title) && `${who(e.uid)}|${mark(e.uid, e.title)}`));
  const moved = (u, v) => !!mark(u, v.t) && (marks.has(`${who(u)}|${mark(u, v.t)}`) || !plans.some((p) => p.id === who(u)));
  const gone = Object.entries(prev).filter(([u, v]) => !cur[u] && (new Date(v.s) > now || moved(u, v))).map(([u, v]) => ({ uid: u, start: new Date(v.s), minutes: 15, title: v.t, cancel: true }));
  // Solo si ya se había enviado algo antes, y una vez por cada fecha de fin.
  const stale = staleEvents(plans, labelOf, m.today(), cfg.off || [], reg.byProfile[pid]?.tidied || {}), tidy = reg.byProfile[pid] ? stale.events : [];
  // Correcciones de envíos anteriores que aún no has confirmado como importados: van otra vez (la web no puede saber si abriste el archivo).
  const carry = (reg.byProfile[pid]?.carry || []).filter((x) => !cur[x.uid]).map((x) => ({ ...x, start: new Date(x.start) }));
  // Cambio = algo que ya estaba en Fossify se quita o se mueve, o aparece una toma nueva dentro de lo ya enviado.
  // (Que el horizonte avance con los días no cuenta: para eso está «Actualizar» en Hoy.)
  // Lo ya cubierto: hasta 4 semanas desde el último envío (el horizonte mínimo de cualquier plan).
  const covered = reg.byProfile[pid]?.covered ? new Date(`${reg.byProfile[pid].covered}T00:00:00`) : null;
  const changed = gone.length > 0 || tidy.length > 0 || ev.some((e) => (prev[e.uid] ? prev[e.uid].s !== cur[e.uid].s || prev[e.uid].t !== cur[e.uid].t : !covered || e.start < covered));
  if (dry) return { changed: !!reg.byProfile[pid] && changed };
  if (!force && !changed) return { changed: false };
  if (!ev.length && !gone.length && !tidy.length) return { changed: false, empty: true };
  const lm = Math.max(m.now().getTime(), (reg.lm || 0) + 1000); // LAST-MODIFIED siempre creciente
  const fixes = [...new Map([...carry, ...tidy, ...gone].map((e) => [e.uid, e])).values()];
  const res = await deliver(eventsToICS([...ev, ...fixes], new Date(lm)), 'avisos_tomas');
  if (!res) return { changed: true, cancelled: true };
  reg.byProfile[pid] = { items: cur, covered: addDays(m.today(), 28), until: dosesUntil(plans, m.today(), cfg.off || []), tidied: { ...reg.byProfile[pid]?.tidied, ...stale.cuts },
    pending: res.name, check: ev.filter((e) => /-(ciclo|inicio)-/.test(e.uid)).slice(-6).map((e) => ({ d: toISODate(e.start), t: e.title })),
    carry: fixes.map((e) => ({ ...e, start: e.start.toISOString() })) };
  reg.lm = lm;
  await ctx.store.put('settings', reg);
  return { changed: true, ...res, n: ev.length, gone: gone.length + tidy.filter((e) => e.cancel).length };
}
// Hasta qué día llegan las tomas enviadas del plan que antes se queda sin avisos (y sigue después). '' = ninguno se queda a medias.
export function dosesUntil(plans, today, off = []) {
  const ends = plans.filter((p) => !p.closed && p.start && !off.includes(icsKey(p))).map((p) => ({ p, to: lastSentDay(p, today) }))
    .filter(({ p, to }) => (!planEnd(p) || planEnd(p) > to) && calendarEvents([p], undefined, today).some((e) => !/-(ciclo|inicio)-/.test(e.uid))).map((x) => x.to).sort();
  return ends[0] || '';
}
// Archivo descargado y sin confirmar que se abrió en Fossify: { name, check }.
export async function calendarPending(ctx) {
  const r = (await ctx.store.get('settings', 'icsReg'))?.byProfile?.[ctx.profileId];
  return r?.pending ? { name: r.pending, check: r.check || [] } : null;
}
export async function calendarOpened(ctx) {
  const reg = await ctx.store.get('settings', 'icsReg'), r = reg?.byProfile?.[ctx.profileId];
  if (r) { r.pending = ''; r.carry = []; await ctx.store.put('settings', reg); }
}
// Lo que falta tras la descarga. Fossify no lee el archivo hasta que lo abres con él.
export async function openInFossify(ctx) {
  const p = await calendarPending(ctx);
  if (!p) return false;
  let again = false;
  const ok = await dialog(`<form><h2>Falta abrirlo en Fossify</h2>
    <p>El archivo está descargado, pero <strong>Fossify no cambia nada hasta que lo abras</strong>.</p>
    <ol><li>Toca «Descarga completada», o ve a <strong>Archivos → Descargas</strong>, y abre<br><strong class="fname">${esc(p.name)}</strong></li>
      <li>Elige <strong>Fossify Calendar</strong>.</li><li>Sale «Importar eventos»: pulsa <strong>Aceptar</strong>, sin marcar la casilla.</li></ol>
    <p class="small muted">¿No te deja elegir Fossify? Abre Fossify → Ajustes → «Importar eventos desde un archivo .ics» y elige ese archivo.</p>
    ${p.check.length ? `<div class="guide"><p><strong>Después, en Fossify verás:</strong></p><ul>${p.check.map((x) => `<li>${esc(fmtDate(x.d))}: ${esc(x.t)}</li>`).join('')}</ul></div>` : ''}
    <div class="row"><button class="ok">Ya lo importé</button><button type="button" class="sec" id="icsAgain">Descargar otra vez</button><button type="button" class="ghost" data-close>Luego</button></div></form>`, {
    onOpen: (d) => d.querySelector('#icsAgain').addEventListener('click', () => { again = true; d.querySelector('[data-close]').click(); }),
    onSubmit: async () => { await calendarOpened(ctx); return true; },
  });
  if (again) { await syncCalendar(ctx, { force: true }); return openInFossify(ctx); }
  return !!ok;
}
// Si los avisos enviados se acaban en menos de una semana y tus planes siguen después: fecha del último aviso enviado (si no, '').
export async function calendarUntil(ctx) {
  const until = (await ctx.store.get('settings', 'icsReg'))?.byProfile?.[ctx.profileId]?.until || '', m = ctx.model;
  if (!until || addDays(m.today(), 7) <= until) return '';
  const cfg = await icsCfg(ctx), plans = await m.list('plans', ctx.profileId);
  return calendarEvents(plans, undefined, m.today(), cfg.off || []).some((e) => !/-(ciclo|inicio)-/.test(e.uid) && toISODate(e.start) > until) ? until : '';
}
export async function calendarAuto(ctx) { return !!(await icsCfg(ctx)).auto; }
// Fases de hoy en adelante sin día fijo en tu texto. «1 vez por semana» se puede fijar a un día (aunque ya se haya fijado: así se puede cambiar);
// el resto (cada N a M días, a demanda…) no se avisa.
const fromWeek = (p, today) => (p.start > today ? 1 : planWeek(p, today) || 1);
export function phasesWithoutDay(p, today = todayISO()) {
  const w = fromWeek(p, today), weekly = new Set(), other = new Set();
  for (const f of p.phases || []) {
    if ((f.toWeek ?? Infinity) < w) continue;
    const base = parseFrequency(f.frequency || ''), sc = scheduleFor(p, f);
    if (base.kind === 'weekly' && (base.perWeek || 1) === 1) weekly.add(f.frequency || '');
    else if (!['daily', 'days', 'everyN'].includes(sc.kind)) other.add(f.frequency || '');
  }
  return { weekly: [...weekly], other: [...other] };
}
const DOW = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
export async function calendarDialog(ctx) {
  const m = ctx.model, plans = (await m.list('plans', ctx.profileId)).filter((p) => !p.closed), labels = await m.planLabels(plans), cfg = await icsCfg(ctx);
  const keys = [...new Map(plans.map((p) => [icsKey(p), labels.get(p.id) || p.name || 'plan'])).entries()];
  if (!keys.length) { toast('No tienes planes activos'); return false; }
  // Sustancias «1 vez por semana» sin día: se propone el día de la semana de tu última toma registrada (o el del inicio).
  const t = m.today(), admins = await m.list('administrations', ctx.profileId);
  const free = keys.map(([k, l], i) => {
    const ps = plans.filter((p) => icsKey(p) === k), nd = ps.map((p) => ({ p, ...phasesWithoutDay(p, t) }));
    const last = admins.filter((a) => ['realizado', 'retrasado'].includes(a.status) && ps.some((p) => belongsTo(a, p))).map((a) => a.date).sort().pop();
    const ovs = nd.flatMap((x) => x.weekly.map((w) => x.p.freqOverrides?.[w])).filter(Boolean), set = ovs.find((o) => o.kind === 'days' && o.days?.length);
    const hour = set?.times?.[0] || ovs.map((o) => o.times?.[0]).find(Boolean) || '09:00'; // la hora que ya hubieras puesto
    return { k, l, i, nd, day: set ? set.days[0] : last ? DOW(last) : DOW(ps[0].start || t), time: hour, fromLast: !set && !!last, set: !!set };
  });
  const dayBox = (f) => !f.nd.some((x) => x.weekly.length) ? '' : `<div class="card" data-wk="${esc(f.k)}"><p class="small"><strong>${esc(f.l)}</strong>: tu protocolo dice «${esc(f.nd.find((x) => x.weekly.length).weekly[0])}», sin día. ${f.set ? 'Día fijado para los avisos:' : `Para avisarte hace falta un día fijo${f.fromLast ? ' (propuesto: el de tu última toma registrada)' : ''}.`} Ese día también se verá en Hoy y en el calendario de la app.</p>
      <div class="row">${field('Día', `<select name="wd${f.i}">${DAY_NAMES.map((n, d) => opt(String(d), n, String(f.day))).join('')}</select>`)}${field('Hora', inp('wt' + f.i, f.time, 'type="time"'))}</div></div>`;
  const otherTxt = free.flatMap((f) => [...new Set(f.nd.flatMap((x) => x.other))].map((o) => `${f.l}: «${o}»`));
  let out = null;
  const ok = await dialog(`<form><h2>Avisos en Fossify Calendar</h2>
    <p class="small">Cada toma con día fijo y, a las 22:00, el inicio y el fin de cada ciclo y la vuelta tras el descanso. Cada aviso ocupa la hora entera (por ejemplo, de 21:00 a 22:00) y las tomas de la misma hora van juntas en un solo bloque; la alarma suena a la hora exacta de cada toma. Fossify los guarda en su propio tipo de evento, «TOMAS», que puedes ocultar.</p>
    <fieldset><legend>¿De qué quieres aviso?</legend>${keys.map(([k, l]) => `<label class="check"><input type="checkbox" name="on" value="${esc(k)}" data-multi ${(cfg.off || []).includes(k) ? '' : 'checked'}>${esc(l)}</label>`).join('')}</fieldset>
    ${free.map(dayBox).join('')}
    ${otherTxt.length ? `<p class="small muted">Sin día fijo, no se avisan: ${otherTxt.map(esc).join(' · ')}.</p>` : ''}
    <label class="check"><input type="checkbox" name="auto" ${cfg.auto || !cfg.saved ? 'checked' : ''}>Actualizar Fossify automáticamente cuando cambie un plan</label>
    <ol class="small"><li>Pulsa <strong>Enviar a Fossify</strong>.</li><li>Abre el archivo descargado con <strong>Fossify Calendar</strong> y acepta.</li></ol>
    <p class="small muted">Si cambias un plan, se actualizan los mismos eventos (no se duplican). Los que ya no tocan se vacían y pasan a la categoría PAPELERA (01/01/2000), sin alarma; si quieres borrarlos del todo, hazlo desde los ajustes de Fossify donde se gestionan los tipos de evento.</p>
    <div class="row"><button class="ok">Enviar a Fossify</button><button type="button" class="ghost" data-close>Cancelar</button></div></form>`, {
    onSubmit: async (d) => {
      const on = d.on || [];
      await ctx.store.put('settings', { id: 'icsCfg', auto: !!d.auto, saved: true, off: keys.map(([k]) => k).filter((k) => !on.includes(k)) });
      for (const f of free) {
        if (!on.includes(f.k) || d['wd' + f.i] == null) continue;
        const sched = { kind: 'days', days: [Number(d['wd' + f.i])], perDay: 1, perWeek: null, times: [d['wt' + f.i] || '09:00'], moments: [] };
        for (const x of f.nd) for (const text of x.weekly) await m.setFrequency(ctx.profileId, x.p.id, text, sched);
      }
      out = await syncCalendar(ctx, { force: true });
      return true;
    },
  });
  if (!ok) return false;
  if (out?.empty) toast('No hay tomas con día fijo a partir de hoy');
  else if (out?.name) await openInFossify(ctx);
  return true;
}
