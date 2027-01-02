// Lógica de la app, independiente de la interfaz. Todo registro lleva profileId y se filtra por él.
import { CATALOG, RUO_LABEL } from './catalog.js';
import { COLLECTIONS } from './store.js';
import { buildAgenda, amountText, missingDoses, belongsTo, when, parseFrequency } from './schedule.js';

export const ADMIN_STATUS = { realizado: 'Realizado', omitido: 'Omitido', retrasado: 'Retrasado', cancelado: 'Cancelado', pendiente: 'Pendiente de confirmar' };
export const PLAN_MODES = {
  duracion: 'Duración definida por el usuario', fecha_fin: 'Periodo con fecha de finalización', descanso: 'Periodo de descanso documentado',
  continuo: 'Seguimiento continuo', investigacion: 'Calendario de investigación documentado', pendiente: 'Duración pendiente de confirmar',
};
export const PCT_STATUS = { pendiente_revision: 'Pendiente de revisión', documentado: 'Plan documentado', seguimiento: 'En seguimiento', revision_pendiente: 'Revisión pendiente', finalizado: 'Finalizado' };
export const PCT_UNDEFINED = 'Seguimiento postciclo pendiente de definir';
export const END_ALERT_TEXT = 'Se acerca la fecha final del periodo registrado. Revisa el plan y confirma qué corresponde hacer antes de continuar.';
export const EXCEED_TEXT = 'La cantidad registrada supera la cantidad del plan';
export const EXCEED_LABEL = 'Cantidad superior al plan registrado';
export const REVIEW_DAYS = [7, 14, 21, 28];
// Cómo le sentó la toma a la persona (lo marca ella; la app no interpreta nada).
export const FEEL = { bien: 'Me sienta bien', regular: 'Regular', efectos: 'Efectos secundarios' };

// ── utilidades de fecha (YYYY-MM-DD, sin husos horarios) ──
const pad = (n) => String(n).padStart(2, '0');
export const toISODate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = () => toISODate(new Date());
const parse = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const addDays = (s, n) => new Date(parse(s) + n * 86400000).toISOString().slice(0, 10);
export const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 86400000); // b - a
export function addMonths(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parse(s));
export const uid = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
const num = (v) => (v === '' || v == null ? null : Number(v));

export class ValidationError extends Error {}
const must = (cond, msg) => { if (!cond) throw new ValidationError(msg); };

// Fecha final calculada solo a partir de datos introducidos. Sin datos → null (nunca se supone una duración).
// planBaseEnd: el fin tal como se escribió, sin pausas. planEnd: el fin real, desplazado por los días en pausa.
// Preparación que indica un protocolo: mg del vial, ml de agua y días de uso.
export const normPrep = (x) => (x && Number(x.mg) > 0 && Number(x.ml) > 0 ? { mg: Number(x.mg), ml: Number(x.ml), days: Number(x.days) > 0 ? Number(x.days) : 28 } : null);
export function planBaseEnd(p) {
  if (p.end) return p.end;
  if (!p.start || p.duration == null || p.duration === '') return null;
  const n = Number(p.duration);
  if (!(n > 0)) return null;
  if (p.durationUnit === 'semanas') return addDays(p.start, n * 7 - 1);
  if (p.durationUnit === 'meses') return addDays(addMonths(p.start, n), -1);
  return addDays(p.start, n - 1); // días, contando el día de inicio
}
export function planEnd(p, today) {
  if (typeof today !== 'string') today = todayISO(); // también protege de .map(planEnd)
  const base = planBaseEnd(p);
  if (!base || !pausesOf(p).length) return base;
  return dateOfActiveDay(p, diffDays(p.start, base), today);
}

// ── Pausas: [{ id, from, to ('' = hasta que se reanude), note }]. Los días en pausa no cuentan: las fases y el fin se desplazan. ──
export const pausesOf = (p) => (Array.isArray(p?.pauses) ? p.pauses : []).filter((x) => isDate(x?.from));
export function pausedOn(p, date) {
  return pausesOf(p).find((x) => date >= x.from && (!x.to || date <= x.to)) || null;
}
// Días en pausa entre a y b (incluidos). Una pausa abierta llega hasta openTo (por defecto, sin límite).
function pausedDays(p, a, b, openTo = '9999-12-31') {
  let n = 0;
  for (const x of pausesOf(p)) {
    const f = x.from > a ? x.from : a, end = x.to || (openTo > x.from ? openTo : x.from), t = end < b ? end : b;
    if (t >= f) n += diffDays(f, t) + 1;
  }
  return n;
}
// Días activos transcurridos desde el inicio hasta la fecha (0 = primer día).
export function activeDay(p, date) {
  return diffDays(p.start, date) - pausedDays(p, p.start, addDays(date, -1));
}
// Fecha del día activo n (0 = inicio), saltando las pausas. Una pausa abierta se supone reanudada mañana (fin provisional).
export function dateOfActiveDay(p, n, today = todayISO()) {
  let d = addDays(p.start, n);
  for (let i = 0; i < 500; i++) {
    const next = addDays(p.start, n + pausedDays(p, p.start, d, today));
    if (next === d) return d;
    d = next;
  }
  return d;
}
export const planWeek = (p, date) => (p.start && date >= p.start ? Math.floor(activeDay(p, date) / 7) + 1 : 0);
export const hasOpenPause = (p) => pausesOf(p).some((x) => !x.to);
// Planes aplicados juntos desde la Biblioteca (mismo protocolo y misma fecha de inicio). Un plan suelto solo se tiene a sí mismo.
export const libraryName = (p) => (p?.source || '').match(/^Biblioteca: (.+?)(?: · |$)/)?.[1] || '';
// Notas-guía: las escribe el usuario y la app solo las muestra. scope: 'always' | 'weeks' (fromWeek–toWeek; null = hasta el final) | 'pause'.
export function notesFor(plan, date) {
  const list = Array.isArray(plan?.guideNotes) ? plan.guideNotes : [];
  if (!list.length || !plan.start || date < plan.start) return [];
  const pz = pausedOn(plan, date), w = planWeek(plan, date);
  return list.filter((n) => n.scope === 'always' || (n.scope === 'pause' ? !!pz : n.scope === 'weeks' && !pz && w >= n.fromWeek && w <= (n.toWeek ?? Infinity)));
}
// Grupo de un plan: el protocolo aplicado junto (mismo nombre de biblioteca y misma fecha de inicio) o el plan suelto.
export const groupKey = (p) => (libraryName(p) ? `${libraryName(p)}|${p.start}` : p.id);
export const groupName = (p) => libraryName(p) || p.name || PLAN_MODES[p.mode] || 'plan';
// ── Descanso entre ciclos (tu texto: «Descanso obligatorio de 4 semanas…») ──
const normTxt0 = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export function parseRest(text) {
  const m = normTxt0(text).match(/descanso[^.;]*?(\d+)(?:\s*(?:a|-|–)\s*(\d+))?\s*(semanas?|meses|mes|dias?)/);
  if (!m) return null;
  return { n: +m[1], unit: /^sem/.test(m[3]) ? 'semanas' : /^mes/.test(m[3]) ? 'meses' : 'dias' };
}
export const restText = (r) => (r ? `${r.n} ${r.unit === 'dias' ? (r.n === 1 ? 'día' : 'días') : r.unit === 'meses' ? (r.n === 1 ? 'mes' : 'meses') : r.n === 1 ? 'semana' : 'semanas'}` : '');
// Ventana de descanso tras el fin del plan: { from, to, restart, days }. Sin fin o sin descanso → null.
export function restWindow(p, today) {
  const r = p?.rest;
  if (!r || !(r.n > 0)) return null;
  const end = planEnd(p, today);
  if (!end) return null;
  const from = addDays(end, 1);
  const to = r.unit === 'meses' ? addDays(addMonths(from, r.n), -1) : addDays(from, r.n * (r.unit === 'semanas' ? 7 : 1) - 1);
  return { from, to, restart: addDays(to, 1), days: diffDays(from, to) + 1 };
}
export function runSiblings(plans, plan) {
  const lib = libraryName(plan);
  if (!lib) return [plan];
  return [plan, ...plans.filter((x) => x.id !== plan.id && !x.closed && x.start === plan.start && libraryName(x) === lib)]; // el principal, primero
}

// Fases escritas por el usuario: {fromWeek, toWeek (null = hasta el final), amount, amountMax (rango), unit, frequency, note}. Nada se rellena por defecto.
export function parsePhases(list) {
  if (!Array.isArray(list)) return [];
  return list.map((f) => {
    const open = f.toWeek == null || f.toWeek === '' || f.toWeek === 'fin';
    const x = { fromWeek: Number(f.fromWeek), toWeek: open ? null : Number(f.toWeek), amount: num(f.amount), amountMax: num(f.amountMax), unit: (f.unit || '').trim(), frequency: (f.frequency || '').trim(), note: (f.note || '').trim() };
    if (!(x.fromWeek >= 1) || (!open && !(x.toWeek >= x.fromWeek))) throw new ValidationError('Cada fase necesita semana inicial ≥ 1 y semana final ≥ inicial');
    if (x.amountMax != null && (x.amount == null || x.amountMax < x.amount)) throw new ValidationError('En un rango, la cantidad máxima debe ser mayor o igual que la mínima');
    if (x.amountMax === x.amount) x.amountMax = null;
    return x;
  }).sort((a, b) => a.fromWeek - b.fromWeek);
}
// Una línea «semanas 1-4 | 2 | mg | semanal | nota». Semanas «9-fin» = hasta el final. Cantidad «6-8» = rango.
export function parsePhaseLine(line) {
  const [w, amount = '', unit = '', frequency = '', note = ''] = String(line).split('|').map((x) => x.trim());
  const wm = w.match(/(\d+)\s*[-–]\s*(\d+|fin)/i) || w.match(/(\d+)/);
  if (!wm) throw new ValidationError(`Fase «${line}»: indica las semanas, p. ej. «semanas 1-4» o «semanas 9-fin»`);
  const am = amount.match(/^(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*(\d+(?:[.,]\d+)?))?$/);
  if (amount !== '' && !am) throw new ValidationError(`Fase «${line}»: la cantidad debe ser un número o un rango «6-8»`);
  if (amount !== '' && !unit) throw new ValidationError(`Fase «${line}»: falta la unidad`);
  const n = (v) => (v == null ? null : Number(v.replace(',', '.')));
  const to = wm[2] == null ? +wm[1] : /fin/i.test(wm[2]) ? null : +wm[2];
  return { fromWeek: +wm[1], toWeek: to, amount: am ? n(am[1]) : null, amountMax: am ? n(am[2]) : null, unit, frequency, note };
}
export function phaseText(f) {
  const w = f.toWeek == null ? `${f.fromWeek}–fin` : `${f.fromWeek}–${f.toWeek}`;
  const a = f.amount == null ? '—' : f.amountMax != null ? `${f.amount}–${f.amountMax}` : `${f.amount}`;
  return `Semanas ${w}: ${a} ${f.unit || ''} · ${f.frequency || '—'}${f.note ? ' · ' + f.note : ''}`;
}
// Cantidad puesta por la persona desde una fecha («Próximas cantidades»): manda sobre la de la fase hasta que la cambie. null = la del protocolo.
export const stepFor = (plan, date) => (plan?.doseSteps || []).filter((s) => s.from <= date).pop() || null;
export function phaseFor(plan, date) {
  if (!plan?.phases?.length || !plan.start || date < plan.start) return null;
  const week = planWeek(plan, date);
  const pz = pausedOn(plan, date);
  if (pz) return { none: true, paused: true, pause: pz, week };
  const f = plan.phases.find((x) => week >= x.fromWeek && week <= (x.toWeek ?? Infinity));
  if (!f) return { none: true, week };
  const st = stepFor(plan, date);
  return st?.amount != null ? { ...f, amount: st.amount, amountMax: null, proto: { amount: f.amount, amountMax: f.amountMax, unit: f.unit }, since: st.from, week } : { ...f, week };
}

// Comparación con el plan: solo si hay cantidad numérica válida y la unidad es idéntica. Sin conversiones.
export function compareToPlan(amount, unit, plan) {
  if (!plan) return { comparable: false, reason: 'Sin plan asociado' };
  const ref = num(plan.plannedAmount);
  if (ref == null || !(ref > 0)) return { comparable: false, reason: 'El plan no tiene una cantidad numérica válida' };
  if (!unit || !plan.plannedUnit || unit.trim().toLowerCase() !== plan.plannedUnit.trim().toLowerCase())
    return { comparable: false, reason: 'Las unidades no coinciden: no se compara (no se hacen conversiones)' };
  const a = num(amount);
  if (a == null || Number.isNaN(a)) return { comparable: false, reason: 'Cantidad registrada no numérica' };
  return { comparable: true, exceeded: a > ref, registered: a, reference: ref, unit };
}

export function weightChange(initial, current) {
  const i = num(initial), c = num(current);
  if (i == null || c == null || Number.isNaN(i) || Number.isNaN(c)) return null;
  if (!(i > 0)) throw new ValidationError('El peso inicial debe ser mayor que cero');
  const kg = +(c - i).toFixed(2);
  return { kg, pct: +(((c - i) / i) * 100).toFixed(2) };
}

// Ocurrencias de un recordatorio entre dos fechas (incluidas). days: 0=dom … 6=sáb; vacío = todos los días.
export function occurrences(r, from, to) {
  const out = [];
  if (!r.enabled) return out;
  const start = r.startDate && r.startDate > from ? r.startDate : from;
  const end = r.endDate && r.endDate < to ? r.endDate : to;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const dow = new Date(parse(d)).getUTCDay();
    if (r.days?.length && !r.days.includes(dow)) continue;
    for (const t of r.times || []) out.push({ date: d, time: t, at: `${d}T${t}`, reminder: r });
  }
  return out;
}

export class Model {
  constructor(store, { now = () => new Date() } = {}) { this.store = store; this.now = now; }
  today() { return toISODate(this.now()); }
  stamp() { return this.now().toISOString(); }

  // ── catálogo ──
  async products() {
    const custom = await this.store.all('customProducts');
    return [...CATALOG, ...custom.map((c) => ({ ...c, status: 'custom', category: c.category || 'custom' }))];
  }
  async product(id) { return (await this.products()).find((p) => p.id === id); }
  async addCustomProduct(d) {
    must(d.substance?.trim(), 'Indica el nombre del producto');
    const rec = { id: 'u-' + uid(), substance: d.substance.trim(), active: d.active || d.substance.trim(), brands: [], category: d.category || 'custom',
      form: d.form || '', unitLabel: d.unitLabel || 'unidad', unitContent: num(d.unitContent), unitContentUnit: d.unitContentUnit || 'mg',
      unitsPerPack: num(d.unitsPerPack), concentration: d.concentration || null, research: !!d.research, rx: !!d.rx,
      source: d.source || 'Añadido por el usuario', confidence: 'declarado por el usuario', review: [], createdAt: this.stamp() };
    return this.store.put('customProducts', rec);
  }
  ruoLabel(p) { return p?.research ? RUO_LABEL : null; }

  // ── perfiles ──
  async profiles({ includeArchived = false } = {}) {
    const all = await this.store.all('profiles');
    return all.filter((p) => includeArchived || !p.archived).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }
  async createProfile(d) {
    must(d.name?.trim(), 'El perfil necesita un nombre o identificador');
    const rec = { id: uid(), name: d.name.trim(), sex: d.sex || '', birthDate: d.birthDate || '', age: num(d.age), heightCm: num(d.heightCm),
      initialWeight: num(d.initialWeight), targetWeight: num(d.targetWeight), startDate: d.startDate || this.today(),
      activity: d.activity || '', limitations: d.limitations || '', notes: d.notes || '', symptoms: d.symptoms || '', followUp: d.followUp || '',
      archived: false, createdAt: this.stamp() };
    if (rec.initialWeight != null) must(rec.initialWeight > 0, 'El peso inicial debe ser mayor que cero');
    await this.store.put('profiles', rec);
    if (rec.initialWeight) await this.addWeight(rec.id, { date: rec.startDate, kg: rec.initialWeight, note: 'Peso inicial' });
    await this._audit(rec.id, 'profiles', rec.id, 'creado', null);
    return rec;
  }
  async _profile(id) { const p = await this.store.get('profiles', id); must(p, 'Perfil inexistente'); return p; }
  async updateProfile(id, patch) { return this._update('profiles', id, patch, id); }
  async archiveProfile(id, archived = true) { return this._update('profiles', id, { archived }, id); }
  async deleteProfile(id) {
    await this._profile(id);
    for (const c of COLLECTIONS) {
      if (c === 'profiles' || c === 'settings' || c === 'customProducts') continue;
      for (const r of await this.store.all(c)) if (r.profileId === id) await this.store.del(c, r.id);
    }
    await this.store.del('profiles', id);
  }

  // ── genéricos con aislamiento por perfil ──
  async _add(c, profileId, data) {
    await this._profile(profileId);
    const rec = { ...data, id: uid(), profileId, createdAt: this.stamp() };
    await this.store.put(c, rec);
    await this._audit(profileId, c, rec.id, 'creado', null);
    if (c === 'plans') this._planChanged(profileId);
    return rec;
  }
  async list(c, profileId) {
    must(profileId, 'Falta el perfil');
    return (await this.store.all(c)).filter((r) => r.profileId === profileId);
  }
  async _update(c, id, patch, expectedProfile) {
    const cur = await this.store.get(c, id);
    must(cur, 'Registro inexistente');
    const owner = c === 'profiles' ? cur.id : cur.profileId;
    if (expectedProfile) must(owner === expectedProfile, 'El registro pertenece a otro perfil');
    const changes = [];
    for (const [k, v] of Object.entries(patch)) {
      if (['id', 'profileId', 'history', 'createdAt'].includes(k)) continue;
      if (JSON.stringify(cur[k]) !== JSON.stringify(v)) changes.push({ field: k, from: cur[k] ?? null, to: v });
    }
    if (!changes.length) return cur;
    const next = { ...cur, ...Object.fromEntries(changes.map((x) => [x.field, x.to])), updatedAt: this.stamp() };
    next.history = [...(cur.history || []), { at: this.stamp(), changes }];
    await this.store.put(c, next);
    await this._audit(owner, c, id, 'modificado', changes);
    if (c === 'plans') this._planChanged(owner);
    return next;
  }
  async _audit(profileId, coll, recId, action, changes) {
    await this.store.put('audit', { id: uid(), profileId, coll, recId, action, changes, at: this.stamp() });
  }

  // ── lotes / inventario ──
  async addLot(profileId, d) {
    must(d.productId, 'Elige el producto');
    if (d.expiry) must(isDate(d.expiry), 'Fecha de caducidad no válida');
    return this._add('lots', profileId, { productId: d.productId, lot: d.lot || '', supplier: d.supplier || '', expiry: d.expiry || '',
      opened: d.opened || '', unitsInitial: num(d.unitsInitial), notes: d.notes || '', source: d.source || '', confidence: d.confidence || '' });
  }
  async inventory(profileId) {
    const lots = await this.list('lots', profileId);
    const admins = await this.list('administrations', profileId);
    return lots.map((l) => {
      const used = admins.filter((a) => a.lotId === l.id && a.status === 'realizado').reduce((s, a) => s + (num(a.unitsUsed) || 0), 0);
      return { ...l, unitsUsed: used, unitsLeft: l.unitsInitial == null ? null : +(l.unitsInitial - used).toFixed(3) };
    });
  }

  // ── planes / ciclos ──
  async addPlan(profileId, d) {
    must(PLAN_MODES[d.mode], 'Modalidad no válida');
    must(isDate(d.start), 'Indica una fecha de inicio válida');
    if (d.end) { must(isDate(d.end), 'Fecha final no válida'); must(d.end >= d.start, 'La fecha final es anterior al inicio'); }
    if (d.mode === 'fecha_fin') must(d.end, 'Esta modalidad necesita fecha de finalización');
    if (d.mode === 'duracion') must(num(d.duration) > 0, 'Indica la duración');
    const rec = { productId: d.productId || '', name: d.name || '', mode: d.mode, start: d.start, end: d.end || '',
      duration: num(d.duration), durationUnit: d.durationUnit || 'dias', plannedAmount: num(d.plannedAmount), plannedUnit: d.plannedUnit || '', phases: parsePhases(d.phases),
      scheduleNote: d.scheduleNote || '', reviewEveryDays: num(d.reviewEveryDays), source: d.source || '', enteredBy: d.enteredBy || '',
      alerts: { d7: true, d2: true, d0: true, overdue: true, afterEnd: true, ...(d.alerts || {}) }, notes: d.notes || '',
      templateId: d.templateId || '', substance: d.substance || '', ficha: d.ficha ? String(d.ficha) : '',
      rest: d.rest && Number(d.rest.n) > 0 ? { n: Number(d.rest.n), unit: ['dias', 'semanas', 'meses'].includes(d.rest.unit) ? d.rest.unit : 'semanas' } : null,
      repeat: !!d.repeat, cycleNo: num(d.cycleNo) || 1, nextPlanId: '', prep: normPrep(d.prep) };
    rec.computedEnd = planEnd(rec);
    return this._add('plans', profileId, rec);
  }
  // Aviso a la interfaz cuando cambia un plan (para actualizar Fossify si lo has activado).
  _planChanged(profileId) { try { this.onPlansChange?.(profileId); } catch { /* sin efecto en la lógica */ } }
  async updatePlan(profileId, id, patch) {
    if (patch.phases !== undefined) patch = { ...patch, phases: parsePhases(patch.phases) };
    const p = await this._update('plans', id, patch, profileId);
    const ce = planEnd(p);
    return ce !== p.computedEnd ? this.store.put('plans', { ...p, computedEnd: ce }) : p;
  }

  // Pausas: los días en pausa no cuentan y el resto del plan se desplaza. Sin «hasta» = abierta hasta reanudar.
  async addPause(profileId, planId, { from, to = '', note = '' }) {
    const p = await this.store.get('plans', planId);
    must(p && p.profileId === profileId, 'Plan inexistente o de otro perfil');
    must(isDate(from), 'Indica desde qué día');
    must(from >= p.start, `La pausa no puede empezar antes del inicio del plan (${esD(p.start)})`);
    if (to) { must(isDate(to), 'Fecha «hasta» no válida'); must(to >= from, 'La pausa termina antes de empezar'); }
    const list = pausesOf(p);
    must(!list.some((x) => overlaps(from, to, x.from, x.to)), 'Se solapa con otra pausa de este plan');
    const pauses = [...list, { id: uid(), from, to: to || '', note: note || '' }].sort((a, b) => a.from.localeCompare(b.from));
    return this.updatePlan(profileId, planId, { pauses });
  }
  // Reanudar una pausa abierta: el día de vuelta ya cuenta. Si se vuelve el mismo día en que empezó, la pausa desaparece.
  async resumePause(profileId, planId, pauseId, backOn = this.today()) {
    const p = await this.store.get('plans', planId);
    must(p && p.profileId === profileId, 'Plan inexistente o de otro perfil');
    must(isDate(backOn), 'Fecha de vuelta no válida');
    const x = pausesOf(p).find((z) => z.id === pauseId);
    must(x, 'Pausa inexistente');
    const last = addDays(backOn, -1);
    const pauses = last < x.from ? pausesOf(p).filter((z) => z.id !== pauseId) : pausesOf(p).map((z) => (z.id === pauseId ? { ...z, to: last } : z));
    must(!pauses.some((a) => pauses.some((b) => a !== b && overlaps(a.from, a.to, b.from, b.to))), 'Con esa fecha se solaparía con otra pausa');
    return this.updatePlan(profileId, planId, { pauses });
  }
  async removePause(profileId, planId, pauseId) {
    const p = await this.store.get('plans', planId);
    must(p && p.profileId === profileId, 'Plan inexistente o de otro perfil');
    return this.updatePlan(profileId, planId, { pauses: pausesOf(p).filter((z) => z.id !== pauseId) });
  }

  async _plan(profileId, planId) {
    const p = await this.store.get('plans', planId);
    must(p && p.profileId === profileId, 'Plan inexistente o de otro perfil');
    return p;
  }
  async updatePause(profileId, planId, pauseId, { from, to = '', note = '' }) {
    const p = await this._plan(profileId, planId);
    must(isDate(from), 'Indica desde qué día');
    must(from >= p.start, `La pausa no puede empezar antes del inicio del plan (${esD(p.start)})`);
    if (to) { must(isDate(to), 'Fecha «hasta» no válida'); must(to >= from, 'La pausa termina antes de empezar'); }
    const list = pausesOf(p);
    must(list.some((x) => x.id === pauseId), 'Pausa inexistente');
    must(!list.some((x) => x.id !== pauseId && overlaps(from, to, x.from, x.to)), 'Se solapa con otra pausa de este plan');
    const pauses = list.map((x) => (x.id === pauseId ? { ...x, from, to: to || '', note: note || '' } : x)).sort((a, b) => a.from.localeCompare(b.from));
    return this.updatePlan(profileId, planId, { pauses });
  }
  // Notas-guía: crear o actualizar (por id) y borrar.
  async saveGuideNote(profileId, planId, n) {
    const p = await this._plan(profileId, planId);
    const text = String(n.text || '').trim();
    must(text, 'Escribe la nota');
    must(['always', 'weeks', 'pause'].includes(n.scope), 'Elige cuándo se muestra');
    let fromWeek = null, toWeek = null;
    if (n.scope === 'weeks') {
      fromWeek = Number(n.fromWeek); toWeek = n.toWeek === '' || n.toWeek == null ? null : Number(n.toWeek);
      must(Number.isInteger(fromWeek) && fromWeek >= 1, 'Semana inicial no válida');
      if (toWeek != null) must(Number.isInteger(toWeek) && toWeek >= fromWeek, 'La semana final es anterior a la inicial');
    }
    const rec = { id: n.id || uid(), scope: n.scope, fromWeek, toWeek, text };
    const old = Array.isArray(p.guideNotes) ? p.guideNotes : [];
    const guideNotes = old.some((x) => x.id === rec.id) ? old.map((x) => (x.id === rec.id ? rec : x)) : [...old, rec];
    return this.updatePlan(profileId, planId, { guideNotes });
  }
  async removeGuideNote(profileId, planId, id) {
    const p = await this._plan(profileId, planId);
    return this.updatePlan(profileId, planId, { guideNotes: (p.guideNotes || []).filter((x) => x.id !== id) });
  }
  // Cambia la cantidad de la fase que cubre la semana W, desde W hasta el final de esa fase. Lo anterior queda igual.
  async adjustPhase(profileId, planId, { fromWeek, amount, amountMax = '' }) {
    const p = await this._plan(profileId, planId);
    const w = Number(fromWeek), a = num(amount), mx = num(amountMax);
    must(Number.isInteger(w) && w >= 1, 'Semana no válida');
    must(a != null && !Number.isNaN(a) && a >= 0, 'Cantidad no válida');
    if (mx != null) must(!Number.isNaN(mx) && mx >= a, 'El máximo es menor que la cantidad');
    const phases = [...(p.phases || [])].sort((x, y) => x.fromWeek - y.fromWeek);
    const i = phases.findIndex((f) => w >= f.fromWeek && w <= (f.toWeek ?? Infinity));
    must(i >= 0, `Ninguna fase de este plan cubre la semana ${w}`);
    const f = phases[i];
    const was = `${f.amount ?? '—'}${f.amountMax != null ? '–' + f.amountMax : ''} ${f.unit || ''}`.trim();
    const note = /Ajustado por ti/.test(f.note || '') ? f.note : [f.note, `Ajustado por ti (antes ${was})`].filter(Boolean).join(' · ');
    const nf = { ...f, fromWeek: w, amount: a, amountMax: mx, note };
    phases.splice(i, 1, ...(w === f.fromWeek ? [nf] : [{ ...f, toWeek: w - 1 }, nf]));
    return this.updatePlan(profileId, planId, { phases });
  }
  // Fecha de inicio de uno o varios planes (un protocolo aplicado junto se mueve entero).
  async setStart(profileId, planIds, start) {
    must(isDate(start), 'Fecha de inicio no válida');
    const ps = [];
    for (const id of planIds) { const p = await this._plan(profileId, id); if (p.end) must(p.end >= start, `«${p.name || 'plan'}»: la fecha final (${esD(p.end)}) es anterior al nuevo inicio`); ps.push(p); }
    const out = [];
    for (const p of ps) out.push(await this.updatePlan(profileId, p.id, { start }));
    return out;
  }
  // Cumplimiento y «sin registro» solo desde esta fecha (para ciclos dados de alta tarde). Vacío = desde el inicio.
  async setTrackFrom(profileId, planIds, date) {
    if (date) must(isDate(date), 'Fecha no válida');
    const out = [];
    for (const id of planIds) { await this._plan(profileId, id); out.push(await this.updatePlan(profileId, id, { trackFrom: date || '' })); }
    return out;
  }
  // Alta retroactiva: registra como hechas las tomas previstas que faltan hasta «until», con la cantidad de cada fase.
  async backfill(profileId, planIds, until = addDays(this.today(), -1)) {
    const admins = await this.list('administrations', profileId);
    let added = 0; const skipped = [];
    for (const id of planIds) {
      const p = await this._plan(profileId, id);
      const miss = missingDoses(p, admins, until);
      if (!miss.length) continue;
      if (!p.productId) { skipped.push(p.name || 'plan'); continue; }
      for (const x of miss) {
        await this.addAdministration(profileId, { productId: p.productId, planId: p.id, date: x.date, time: x.time, amount: x.amount ?? '', unit: x.unit, status: 'realizado',
          source: 'Alta retroactiva', notes: x.amount == null ? 'Alta retroactiva: cantidad sin indicar (la fase tiene un rango)' : 'Alta retroactiva: revisa la cantidad si tomaste otra' });
        added++;
      }
    }
    return { added, skipped };
  }

  // Cambiar de protocolo sin perder lo pasado: los planes nuevos empiezan en la misma fecha (las semanas que llevas cuentan),
  // las tomas, pausas y notas de cada sustancia pasan al plan nuevo de la misma sustancia, y los planes elegidos se cierran.
  // Una sustancia nueva en el protocolo cuenta su cumplimiento desde hoy (no aparece en rojo hacia atrás).
  async switchProtocol(profileId, oldPlanIds, templateId, { start, duration = '', closeIds = oldPlanIds } = {}) {
    const olds = [];
    for (const id of oldPlanIds) olds.push(await this._plan(profileId, id));
    const t = await this.store.get('templates', templateId);
    must(t, 'Protocolo no encontrado');
    const st = start || olds[0]?.start;
    must(isDate(st), 'Indica la fecha de inicio');
    const norm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[\s(—-]/)[0];
    const match = (it) => olds.find((o) => (it.productId && o.productId === it.productId) || (it.substance && o.substance && norm(o.substance) === norm(it.substance)));
    const products = Object.fromEntries(t.items.map((it, i) => [i, it.productId || match(it)?.productId || '']));
    const created = await this.applyTemplate(profileId, templateId, { start: st, duration, products });
    const today = this.today(), admins = await this.list('administrations', profileId), moved = new Set();
    for (const [i, np] of created.entries()) {
      const o = match(t.items[i]);
      if (!o || moved.has(o.id)) { if (st < today) await this.updatePlan(profileId, np.id, { trackFrom: today }); continue; }
      moved.add(o.id);
      for (const a of admins.filter((x) => x.planId === o.id)) await this._update('administrations', a.id, { planId: np.id }, profileId);
      // Tu corrección de frecuencia (p. ej. «viernes a las 21:30») pasa a las fases nuevas del mismo tipo (semanal con semanal…).
      const fo = { ...(o.freqOverrides || {}) };
      for (const [txt, ov] of Object.entries(o.freqOverrides || {})) {
        const kind = parseFrequency(txt).kind;
        for (const f of np.phases || []) if (!(f.frequency in fo) && parseFrequency(f.frequency).kind === kind) fo[f.frequency] = ov;
      }
      await this.updatePlan(profileId, np.id, { pauses: pausesOf(o), guideNotes: o.guideNotes || [], trackFrom: o.trackFrom || '', freqOverrides: fo });
    }
    for (const id of new Set([...closeIds, ...moved])) await this.updatePlan(profileId, id, { closed: true, notes: [olds.find((o) => o.id === id)?.notes, `Sustituido por «${t.name}» el ${esD(today)}`].filter(Boolean).join('\n') });
    return created.map((x) => x.id);
  }

  // Ciclo siguiente: copia del plan (fases, frecuencia corregida, notas, descanso) desde «start»; el anterior se cierra.
  async _nextCycle(profileId, p, start) {
    const nm = String(p.name || '').replace(/ · ciclo \d+$/, ''), n = (p.cycleNo || 1) + 1;
    // Con duración (p. ej. 6 semanas), el ciclo nuevo dura lo de tu protocolo aunque este terminara antes («Terminar el ciclo»).
    const hasDur = p.duration != null && p.duration !== '' && Number(p.duration) > 0;
    const notes = String(p.notes || '').split('\n').filter((l) => !/^(Ciclo terminado el|Interrumpido:|Ciclo nuevo desde)/.test(l)).join('\n');
    const np = await this.addPlan(profileId, { ...p, name: nm ? `${nm} · ciclo ${n}` : '', start, end: hasDur ? '' : p.end ? addDays(start, diffDays(p.start, p.end)) : '', cycleNo: n, notes });
    await this.updatePlan(profileId, np.id, { freqOverrides: p.freqOverrides || {}, guideNotes: p.guideNotes || [] });
    await this.updatePlan(profileId, p.id, { nextPlanId: np.id, closed: true });
    return this.store.get('plans', np.id);
  }
  // Vial en uso (lo que escribe la persona). Al anotar otro, el anterior pasa a pastVials; fix corrige el actual.
  async saveVial(profileId, planId, d, { fix = false } = {}) {
    const p = await this._plan(profileId, planId), mg = num(d.mg), ml = num(d.ml), days = num(d.days) ?? 28;
    must(mg > 0, 'Indica los mg del vial');
    must(ml > 0, 'Indica los ml de agua');
    must(Number.isInteger(days) && days > 0, 'Días hasta caducar no válidos');
    must(isDate(d.date) && d.date <= this.today(), 'El día de preparación no puede ser futuro');
    if (d.time) must(/^\d{2}:\d{2}$/.test(d.time), 'Hora no válida');
    const shared = (Array.isArray(d.shared) ? d.shared : []).filter((x) => x?.profileId && x?.planId).map(({ profileId: a, planId: b }) => ({ profileId: a, planId: b }));
    const vial = { mg, ml, days, date: d.date, time: d.time || '', ...(shared.length ? { shared } : {}) };
    return this.updatePlan(profileId, planId, { vial, pastVials: !fix && p.vial ? [p.vial, ...(p.pastVials || [])] : p.pastVials || [] });
  }
  // Tomas del mismo día anteriores a la hora del vial: o salieron de él (se adelanta la hora) o no (no se vuelve a preguntar).
  async setVialStart(profileId, planId, time = '') {
    const p = await this._plan(profileId, planId);
    must(p.vial, 'Este plan no tiene vial anotado'); must(!time || /^\d{2}:\d{2}$/.test(time), 'Hora no válida');
    return this.updatePlan(profileId, planId, { vial: { ...p.vial, ...(time ? { time } : { noAsk: true }) } });
  }
  // Terminar el ciclo en tu último día real (antes o después de lo previsto): el descanso de tu protocolo empieza al día siguiente
  // y, al acabar, la app pregunta si empiezas otro ciclo (como siempre). El plan sigue abierto hasta entonces.
  // Se puede repetir para corregir la fecha. En un plan cerrado cambia también su último día visible.
  async finishCycle(profileId, planId, lastDay, rest = undefined) {
    const p = await this._plan(profileId, planId);
    must(!p.nextPlanId, 'Este ciclo ya tiene uno siguiente');
    must(isDate(lastDay) && lastDay >= p.start && lastDay <= this.today(), 'El último día tiene que estar entre el inicio del ciclo y hoy');
    const old = String(p.notes || '').split('\n'), prev = old.find((l) => l.startsWith('Ciclo terminado el'));
    const was = prev?.match(/previsto: (\d{2}\/\d{2}\/\d{4})/)?.[1] || (prev ? '' : planEnd(p) ? esD(planEnd(p)) : '');
    const notes = [...old.filter((l) => l && !l.startsWith('Ciclo terminado el')), `Ciclo terminado el ${esD(lastDay)}${was && was !== esD(lastDay) ? ` (previsto: ${was})` : ''}`].join('\n');
    const r = rest === undefined ? {} : { rest: rest && Number(rest.n) > 0 ? { n: Number(rest.n), unit: ['dias', 'semanas', 'meses'].includes(rest.unit) ? rest.unit : 'semanas' } : null };
    // Sin descanso no hay nada que esperar: el plan se cierra y se sigue viendo hasta ese día.
    const noRest = !('rest' in r ? r.rest : p.rest);
    return this.updatePlan(profileId, planId, { end: lastDay, notes, ...(p.closed || noRest ? { closed: true, lastDay } : {}), ...r });
  }
  // Corregir la cantidad de varias tomas ya registradas (p. ej. te pusiste 200 mcg y quedó 150). Cada cambio queda en la auditoría.
  async correctAmounts(profileId, ids, amount) {
    const a = num(amount);
    must(a != null && !Number.isNaN(a) && a > 0, 'Cantidad no válida');
    must(Array.isArray(ids) && ids.length, 'Marca al menos una toma');
    for (const id of ids) {
      const x = await this.store.get('administrations', id);
      must(x && x.profileId === profileId, 'Toma inexistente o de otro perfil');
      if (Number(x.amount) !== a) await this.updateAdministration(profileId, id, { amount: a });
    }
    return ids.length;
  }
  // No seguir con el ciclo: el plan se cierra y deja de avisar. Queda en el historial.
  async stopCycle(profileId, planId) {
    const p = await this._plan(profileId, planId);
    return this.updatePlan(profileId, planId, { repeat: false, closed: true, notes: [p.notes, `No sigues con este ciclo (decidido el ${esD(this.today())})`].filter(Boolean).join('\n') });
  }
  // Empezar de nuevo desde la semana 1 tras dejarlo (p. ej. una interrupción larga): el plan actual termina en tu último día
  // y se cierra con todo su historial; el ciclo nuevo copia fases, frecuencia corregida y notas-guía desde «start».
  async restartCycle(profileId, planId, start, lastDay = '') {
    const p = await this._plan(profileId, planId);
    must(isDate(start), 'Indica la fecha en que vuelves a empezar');
    must(!p.nextPlanId, 'Este ciclo ya tiene uno siguiente');
    must(start > p.start, 'La vuelta tiene que ser posterior al inicio de este ciclo');
    if (lastDay) { must(isDate(lastDay), 'Último día no válido'); must(lastDay >= p.start && lastDay < start, 'El último día tiene que estar entre el inicio de este ciclo y la vuelta'); }
    const np = await this._nextCycle(profileId, p, start);
    const note = lastDay ? `Interrumpido: último día el ${esD(lastDay)}; ciclo nuevo desde el ${esD(start)}` : `Ciclo nuevo desde el ${esD(start)}`;
    await this.updatePlan(profileId, p.id, { ...(lastDay ? { end: lastDay, lastDay } : {}), notes: [p.notes, note].filter(Boolean).join('\n') });
    if (lastDay) await this._endReminders(profileId, p, lastDay, np);
    return np;
  }
  // Próximas cantidades: desde ese día vale esta (o, con null, la del protocolo). Sustituye a lo que hubiera desde entonces.
  async setDoseStep(profileId, planId, from, amount) {
    const p = await this._plan(profileId, planId), a = num(amount);
    must(isDate(from) && from >= p.start, 'El día tiene que ser posterior al inicio del plan');
    must(a == null || (!Number.isNaN(a) && a > 0), 'Cantidad no válida');
    const before = (p.doseSteps || []).filter((s) => s.from < from);
    return this.updatePlan(profileId, planId, { doseSteps: a == null && !before.length ? [] : [...before, { from, amount: a }] });
  }
  // Volver tras dejarlo, con tomas ya registradas de la vuelta: esas tomas y el vial nuevo pasan al ciclo que empieza.
  // Si el plan no tenía tomas anteriores (el ciclo viejo ya estaba aparte), basta con mover su inicio.
  async startAgain(profileId, planId, start, lastDay = '') {
    const p = await this._plan(profileId, planId), day = (a) => a.forDate || a.date;
    must(isDate(start) && start <= this.today(), 'El día de la vuelta no puede ser futuro');
    const mine = (await this.list('administrations', profileId)).filter((a) => a.planId === p.id), old = mine.filter((a) => day(a) < start && ['realizado', 'retrasado'].includes(a.status));
    if (!old.length) { const [x] = await this.setStart(profileId, [p.id], start); return x; }
    const np = await this.restartCycle(profileId, planId, start, lastDay || old.map(day).sort().pop());
    for (const a of mine) if (day(a) >= start) await this._update('administrations', a.id, { planId: np.id }, profileId);
    const steps = (p.doseSteps || []).filter((s) => s.from >= start), vial = p.vial?.date >= start ? p.vial : null;
    if (steps.length || vial) await this.updatePlan(profileId, np.id, { ...(steps.length ? { doseSteps: steps } : {}), ...(vial ? { vial } : {}) });
    if (vial) await this.updatePlan(profileId, p.id, { vial: null });
    return this.store.get('plans', np.id);
  }
  // Recordatorios de un plan que se cierra en «lastDay» (los ligados al plan o, sin plan, a su presentación): terminan ese día.
  // Si hay ciclo siguiente, se copian desde su inicio, ligados a él.
  async _endReminders(profileId, p, lastDay, next = null) {
    for (const r of await this.list('reminders', profileId)) {
      const linked = r.planId ? r.planId === p.id : !!p.productId && r.productId === p.productId;
      if (!linked || (r.endDate && r.endDate <= lastDay) || (r.startDate && r.startDate > lastDay)) continue;
      await this._update('reminders', r.id, { endDate: lastDay }, profileId);
      if (next && !next.closed && (!r.endDate || r.endDate >= next.start))
        await this.addReminder(profileId, { ...r, planId: r.planId ? next.id : '', startDate: next.start, endDate: r.endDate || '' });
    }
  }
  async startNextCycle(profileId, planId, start = this.today()) {
    const p = await this._plan(profileId, planId);
    must(isDate(start), 'Fecha no válida');
    must(!p.nextPlanId, 'Este ciclo ya tiene uno siguiente');
    return this._nextCycle(profileId, p, start);
  }
  // Ciclos que se repiten: el día de vuelta tras el descanso se crea el ciclo siguiente (mismas fases, tomas nuevas)
  // y el anterior se cierra. Es idempotente; se llama al abrir Hoy, el calendario y los avisos.
  async ensureCycles(profileId) {
    const t = this.today(), made = [];
    // v29: los ciclos cerrados con «Empezar de nuevo» en la v27–v28 guardaron su último día solo como fin: se copia a lastDay (una vez).
    if (!(await this.store.get('settings', 'mig-v29-lastday'))) {
      for (const pr of await this.profiles()) for (const p of await this.list('plans', pr.id)) if (p.closed && !p.lastDay && p.end && p.nextPlanId && /Interrumpido: último día el/.test(p.notes || '')) await this.store.put('plans', { ...p, lastDay: p.end });
      await this.store.put('settings', { id: 'mig-v29-lastday', at: this.stamp() });
    }
    // v30: recordatorios de los ciclos ya cerrados con «Empezar de nuevo» (v27–v29): terminan en su último día y pasan al ciclo siguiente.
    if (!(await this.store.get('settings', 'mig-v30-reminders'))) {
      for (const pr of await this.profiles()) {
        const all = await this.list('plans', pr.id);
        for (const p of all) if (p.closed && p.lastDay && p.nextPlanId) await this._endReminders(pr.id, p, p.lastDay, all.find((x) => x.id === p.nextPlanId) || null);
      }
      await this.store.put('settings', { id: 'mig-v30-reminders', at: this.stamp() });
    }
    // v20: el ciclo siguiente ya no empieza solo por defecto; la app pregunta. Se aplica una vez a los planes creados con la v19.
    if (!(await this.store.get('settings', 'mig-v20-repeat'))) {
      for (const pr of await this.profiles()) for (const p of await this.list('plans', pr.id)) if (p.repeat === true && !p.closed && p.templateId && p.enteredBy === 'Biblioteca de protocolos') await this.updatePlan(pr.id, p.id, { repeat: false });
      await this.store.put('settings', { id: 'mig-v20-repeat', at: this.stamp() });
    }
    for (let p of await this.list('plans', profileId)) {
      for (let i = 0; i < 24 && p && !p.closed && p.repeat && !p.nextPlanId; i++) {
        const rw = restWindow(p, t);
        if (!rw || rw.restart > t) break;
        const np = await this._nextCycle(profileId, p, rw.restart);
        made.push(np.id);
        p = np;
      }
    }
    return made;
  }

  async markReviewDone(profileId, planId, date) {
    const p = await this.store.get('plans', planId);
    must(p && p.profileId === profileId, 'Plan inexistente o de otro perfil');
    return this._update('plans', planId, { reviewsDone: [...new Set([...(p.reviewsDone || []), date])] }, profileId);
  }
  // lastDay: último día que lo tomaste; hasta ese día el plan cerrado se sigue viendo en el calendario (historia).
  async closePlan(profileId, planId, closed = true, lastDay = '') {
    if (closed && lastDay) { const p = await this._plan(profileId, planId); must(isDate(lastDay) && lastDay >= p.start, 'El último día tiene que ser posterior al inicio del plan'); }
    const out = await this._update('plans', planId, closed ? { closed, lastDay: lastDay || '' } : { closed }, profileId);
    if (closed && lastDay) await this._endReminders(profileId, out, lastDay);
    return out;
  }

  // ── administraciones ──
  async addAdministration(profileId, d) {
    must(d.productId, 'Elige la sustancia');
    must(isDate(d.date), 'Fecha no válida');
    must(/^\d{2}:\d{2}$/.test(d.time || ''), 'Hora no válida');
    const status = d.status || 'pendiente';
    must(ADMIN_STATUS[status], 'Estado no válido');
    if (d.amount !== '' && d.amount != null) must(!Number.isNaN(Number(d.amount)) && Number(d.amount) >= 0, 'Cantidad no válida');
    const plan = d.planId ? await this.store.get('plans', d.planId) : null;
    if (plan) must(plan.profileId === profileId, 'El plan pertenece a otro perfil');
    if (d.lotId) { const lot = await this.store.get('lots', d.lotId); must(lot && lot.profileId === profileId, 'El lote pertenece a otro perfil'); }
    const rec = await this._add('administrations', profileId, { productId: d.productId, planId: d.planId || '', date: d.date, time: d.time,
      amount: num(d.amount), unit: d.unit || '', route: d.route || '', lotId: d.lotId || '', lotText: d.lotText || '', unitsUsed: num(d.unitsUsed),
      notes: d.notes || '', symptoms: d.symptoms || '', adverse: d.adverse || '', status, weightKg: num(d.weightKg), source: d.source || '',
      feel: FEEL[d.feel] ? d.feel : '', aboveIntent: !!d.aboveIntent, forDate: isDate(d.forDate) && d.forDate !== d.date ? d.forDate : '' });
    if (rec.weightKg) await this.addWeight(profileId, { date: d.date, kg: rec.weightKg, note: 'Anotado con un registro' });
    return { admin: rec, check: this.checkAdministration(rec, plan) };
  }
  checkAdministration(a, plan) {
    const ph = phaseFor(plan, a.date);
    const ref = ph && !ph.none ? { plannedAmount: ph.amountMax ?? ph.amount, plannedUnit: ph.unit } : plan;
    const cmp = { ...compareToPlan(a.amount, a.unit, ph?.none ? null : ref), phase: ph };
    if (ph?.paused) cmp.duringPause = ph.pause;
    else if (ph?.none) cmp.outsidePhases = true;
    const end = plan ? planEnd(plan) : null;
    const afterEnd = !!(end && a.date > end && plan.alerts?.afterEnd !== false);
    return { ...cmp, afterEnd, planEnd: end };
  }
  // Confirmar o corregir conserva el historial de cambios.
  async updateAdministration(profileId, id, patch) {
    if (patch.status) must(ADMIN_STATUS[patch.status], 'Estado no válido');
    if (patch.forDate) must(isDate(patch.forDate), 'Fecha de la toma prevista no válida');
    if (patch.planId) { const pl = await this.store.get('plans', patch.planId); must(pl && pl.profileId === profileId, 'El plan pertenece a otro perfil'); }
    return this._update('administrations', id, patch, profileId);
  }
  async history(profileId, { productId, from, to, status } = {}) {
    return (await this.list('administrations', profileId))
      .filter((a) => (!productId || a.productId === productId) && (!from || a.date >= from) && (!to || a.date <= to) && (!status || a.status === status))
      .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  }

  // ── incidencias (registro separado) ──
  async addIncident(profileId, d) {
    return this._add('incidents', profileId, { label: EXCEED_LABEL, adminId: d.adminId || '', productId: d.productId || '',
      registered: num(d.registered), reference: num(d.reference), unit: d.unit || '', when: d.when || '', symptoms: d.symptoms || [],
      severe: !!d.severe, others: d.others || '', notes: d.notes || '', status: 'abierta' });
  }

  // ── seguimiento postciclo ──
  async addPCT(profileId, d) {
    const cycle = d.cycleId ? await this.store.get('plans', d.cycleId) : null;
    if (cycle) must(cycle.profileId === profileId, 'El ciclo pertenece a otro perfil');
    for (const x of d.dates || []) must(isDate(x.date), 'Fecha no válida en el calendario postciclo');
    return this._add('pct', profileId, { cycleId: d.cycleId || '', plannedEnd: d.plannedEnd || (cycle ? planEnd(cycle) || '' : ''),
      actualEnd: d.actualEnd || '', reviewDate: d.reviewDate || '', planText: d.planText || '', planSource: d.planSource || '',
      products: d.products || '', amounts: d.amounts || '', dates: d.dates || [], notes: d.notes || '', symptoms: d.symptoms || '',
      labResults: d.labResults || '', status: d.status || (d.planText ? 'documentado' : 'pendiente_revision') });
  }
  pctPlanLabel(p) { return p.planText?.trim() ? p.planText : PCT_UNDEFINED; }

  // ── recordatorios, pesos, hábitos, eventos ──
  async addReminder(profileId, d) {
    must(d.label?.trim(), 'El recordatorio necesita un texto');
    must(Array.isArray(d.times) && d.times.length && d.times.every((t) => /^\d{2}:\d{2}$/.test(t)), 'Indica al menos una hora (HH:MM)');
    return this._add('reminders', profileId, { kind: d.kind || 'administracion', label: d.label.trim(), productId: d.productId || '',
      planId: d.planId || '', times: d.times, days: d.days || [], startDate: d.startDate || this.today(), endDate: d.endDate || '',
      enabled: d.enabled !== false, snoozedUntil: '' });
  }
  async snoozeReminder(profileId, id, minutes) {
    const until = new Date(this.now().getTime() + minutes * 60000).toISOString();
    return this._update('reminders', id, { snoozedUntil: until }, profileId);
  }
  async addWeight(profileId, d) {
    must(isDate(d.date), 'Fecha no válida');
    const kg = num(d.kg);
    must(kg > 0 && kg < 700, 'Peso no válido (kg)');
    return this._add('weights', profileId, { date: d.date, kg, note: d.note || '' });
  }
  async weights(profileId) { return (await this.list('weights', profileId)).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)); }
  async addHabit(profileId, d) {
    must(isDate(d.date), 'Fecha no válida');
    must(['agua', 'comida', 'entreno', 'sueno', 'general'].includes(d.type), 'Tipo de hábito no válido');
    return this._add('habits', profileId, { ...d, date: d.date, type: d.type });
  }
  async addEvent(profileId, d) {
    must(isDate(d.date), 'Fecha no válida'); must(d.title?.trim(), 'Indica un título');
    return this._add('events', profileId, { date: d.date, time: d.time || '', title: d.title.trim(), type: d.type || 'cita', notes: d.notes || '' });
  }

  // ── alertas ──
  async alerts(profileId) {
    const t = this.today();
    const out = [];
    const push = (level, text, ref) => out.push({ level, text, ref, profileId });
    // Avisos de plan: uno por protocolo aplicado junto (no uno por sustancia) y nunca de planes cerrados.
    const seen = new Set();
    const pushOnce = (p, level, text, kind = '', short = '') => { const k = `${groupKey(p)}|${text}`; if (!seen.has(k)) { seen.add(k); out.push({ level, text, ref: p.id, profileId, kind, short }); } };
    await this.ensureCycles(profileId);
    for (const p of await this.list('plans', profileId)) {
      const end = planEnd(p);
      if (p.closed) continue;
      const nm = groupName(p), rw = restWindow(p, t);
      // Ciclo con descanso: avisos de fin, descanso y vuelta (en lugar de «fecha final vencida»).
      if (rw) {
        if (addDays(end, -1) === t) pushOnce(p, 'aviso', `Mañana es el último día del ciclo de «${nm}». Después, descanso de ${restText(p.rest)} (hasta el ${esD(rw.to)}).`, 'ciclo', 'Mañana termina un ciclo');
        if (end === t) pushOnce(p, 'aviso', `Hoy es el último día del ciclo de «${nm}». Descanso del ${esD(rw.from)} al ${esD(rw.to)}.`, 'ciclo', 'Hoy termina un ciclo');
        if (t >= rw.from && t <= rw.to) {
          if (addDays(rw.restart, -1) === t) pushOnce(p, 'aviso', p.repeat ? `Mañana (${esD(rw.restart)}) empiezas un nuevo ciclo de «${nm}».` : `Mañana termina tu descanso de «${nm}». Según tu protocolo puedes empezar un nuevo ciclo el ${esD(rw.restart)}: decide en Hoy si sigues.`, 'ciclo', p.repeat ? 'Mañana empieza un ciclo nuevo' : 'Mañana termina un descanso: decide si sigues');
          else pushOnce(p, 'info', `«${nm}»: descanso, día ${diffDays(rw.from, t) + 1} de ${rw.days} (vuelves el ${esD(rw.restart)}).`, 'descanso');
        }
        if (!p.repeat && t >= rw.restart) pushOnce(p, 'aviso', `Tu descanso de «${nm}» terminó; podías empezar el ${esD(rw.restart)}. Decide en Hoy si empiezas un nuevo ciclo o no sigues.`, 'ciclo', 'Decide si empiezas un nuevo ciclo');
      }
      if (p.mode === 'pendiente') pushOnce(p, 'aviso', `«${nm}»: duración pendiente de confirmar (sin fecha final)`);
      if (end && !rw) {
        const left = diffDays(t, end);
        if (p.alerts.d7 && left === 7) pushOnce(p, 'aviso', `${END_ALERT_TEXT} «${nm}» (faltan 7 días: ${end})`);
        if (p.alerts.d2 && left === 2) pushOnce(p, 'aviso', `${END_ALERT_TEXT} «${nm}» (faltan 2 días: ${end})`);
        if (p.alerts.d0 && left === 0) pushOnce(p, 'aviso', `${END_ALERT_TEXT} «${nm}» (termina hoy)`);
        if (p.alerts.overdue && left < 0) pushOnce(p, 'seguridad', `Fecha final vencida el ${end} en «${nm}». Revisa el plan.`);
      }
      // Revisión periódica en cualquier plan; los días en pausa no cuentan.
      if (p.reviewEveryDays > 0 && !p.closed && p.start <= t && (!end || t <= end)) {
        const n = Math.floor(activeDay(p, t) / p.reviewEveryDays);
        const next = dateOfActiveDay(p, (n + 1) * p.reviewEveryDays);
        const last = n > 0 ? dateOfActiveDay(p, n * p.reviewEveryDays) : null;
        const done = (p.reviewsDone || []).includes(last);
        if (last && !done) pushOnce(p, 'aviso', `Revisión periódica vencida (${last}) en «${nm}»`);
        else if (diffDays(t, next) <= 2) pushOnce(p, 'info', `Próxima revisión periódica de «${nm}»: ${next}`);
      }
      for (const d of REVIEW_DAYS) if (dateOfActiveDay(p, d) === t) pushOnce(p, 'info', `Revisión de ${d} días disponible para «${nm}»`);
    }
    for (const a of await this.list('administrations', profileId)) {
      if (a.status === 'pendiente' && a.date <= t) push('aviso', `Registro pendiente de confirmar: ${a.date} ${a.time}`, a.id);
      const plan = a.planId ? await this.store.get('plans', a.planId) : null;
      if (plan && a.status !== 'cancelado' && this.checkAdministration(a, plan).afterEnd)
        push('seguridad', `Registro del ${a.date} posterior a la fecha final prevista del plan (${planEnd(plan)})`, a.id);
    }
    for (const x of await this.list('pct', profileId)) {
      if (x.status !== 'finalizado') {
        if (x.reviewDate && x.reviewDate < t) push('seguridad', `Revisión postciclo prevista el ${x.reviewDate} sin registrar`, x.id);
        for (const d of x.dates || []) if (d.date === t) push('aviso', `Postciclo: ${d.label || 'fecha del plan'} hoy`, x.id);
        if (!x.planText) push('info', PCT_UNDEFINED, x.id);
      }
    }
    for (const i of await this.list('incidents', profileId)) if (i.status === 'abierta') push('seguridad', `${i.label}${i.severe ? ' — con síntomas graves' : ''} (sin revisar)`, i.id);
    for (const l of await this.list('lots', profileId)) if (l.expiry && l.expiry < t) push('aviso', `Lote ${l.lot || ''} caducado el ${l.expiry}`, l.id);
    return out;
  }

  // ── calendario ──
  async calendar(profileId, from, to) {
    const items = [];
    const add = (date, type, text, ref, time = '') => { if (date >= from && date <= to) items.push({ date, time, type, text, ref }); };
    const name = async (id) => (await this.product(id))?.substance || '';
    for (const r of await this.list('reminders', profileId)) for (const o of occurrences(r, from, to)) add(o.date, 'recordatorio', r.label, r.id, o.time);
    // «Omitido» después del último día de un ciclo cerrado: ya no había toma prevista; sigue en el Historial, pero no en el calendario.
    const closedTill = new Map((await this.list('plans', profileId)).map((p) => [p.id, p.closed ? p.lastDay : /Ciclo terminado el/.test(p.notes || '') ? p.end : '']).filter((x) => x[1]));
    for (const a of await this.list('administrations', profileId)) if (!(a.status === 'omitido' && closedTill.has(a.planId) && a.date > closedTill.get(a.planId))) add(a.date, a.status === 'cancelado' ? 'anulado' : 'registro', `${await name(a.productId)} — ${ADMIN_STATUS[a.status]}${a.amount != null ? ` (${a.amount} ${a.unit})` : ''}${a.forDate ? ` · cuenta como la prevista del ${esD(a.forDate)}` : ''}`, a.id, a.time);
    // Un protocolo aplicado junto lleva una sola marca de inicio, fin, pausa y revisión (no una por sustancia).
    // Los planes cerrados conservan su inicio y su fin como historia, pero ya no generan revisiones.
    await this.ensureCycles(profileId);
    const seen = new Set();
    const once = (p, date, type, text) => { const k = `${groupKey(p)}|${date}|${type}|${text}`; if (!seen.has(k)) { seen.add(k); add(date, type, text, p.id); } };
    for (const p of await this.list('plans', profileId)) {
      const end = planEnd(p), nm = groupName(p) + (p.closed ? ' (cerrado)' : ''), kind = p.mode === 'descanso' ? 'descanso' : 'ciclo';
      once(p, p.start, kind, `Inicio: ${nm}`);
      if (end) once(p, end, kind, `Fin: ${nm}`);
      if (p.closed) continue;
      const rw = restWindow(p, this.today());
      if (rw) { once(p, rw.from, 'descanso', `Descanso: ${nm} (hasta el ${esD(rw.to)})`); once(p, rw.restart, 'ciclo', p.repeat ? `Nuevo ciclo: ${nm}` : `Fin del descanso: ${nm}`); }
      for (const x of pausesOf(p)) {
        once(p, x.from, 'descanso', `Pausa: ${nm}`);
        if (x.to) once(p, addDays(x.to, 1), 'ciclo', `Reanuda: ${nm}`);
      }
      for (const d of REVIEW_DAYS) once(p, dateOfActiveDay(p, d), 'revision', `Revisión ${d} días · ${nm}`);
      if (p.reviewEveryDays > 0) for (let k = 1, x; (x = dateOfActiveDay(p, k * p.reviewEveryDays)) <= to && (!end || x <= end); k++) once(p, x, 'revision', `Revisión periódica · ${nm}`);
    }
    for (const x of await this.list('pct', profileId)) {
      if (x.reviewDate) add(x.reviewDate, 'pct', 'Revisión postciclo', x.id);
      for (const d of x.dates || []) add(d.date, 'pct', d.label || 'Fecha postciclo', x.id);
    }
    const plans = await this.list('plans', profileId), admins = await this.list('administrations', profileId), t = this.today();
    const labels = await this.planLabels(plans), label = async (pl) => labels.get(pl.id);
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const ag = buildAgenda({ plans, admins, date: d });
      for (const s of ag.slots) if (s.status !== 'done' && s.status !== 'omitted' && (d >= t || !(s.plan.trackFrom > d))) add(d, d >= t ? 'prevista' : 'sinregistro', `${await label(s.plan)} ${amountText(s.phase)}`.trim(), s.plan.id, s.time);
      for (const w of ag.weekly) {
        if (w.count >= w.needed) continue;
        if (d === w.weekStart && w.weekEnd >= t) add(d, 'prevista', `${await label(w.plan)} ${amountText(w.phase)} · ${w.needed} esta semana (${w.count} hechas)`, w.plan.id);
        if (d === w.weekEnd && d < t && !(w.plan.trackFrom > d)) add(d, 'sinregistro', `${await label(w.plan)}: ${w.count} de ${w.needed} esa semana`, w.plan.id);
      }
      for (const x of ag.interval) {
        if (x.today.length) continue;
        if (d === x.from && d >= t) add(d, 'prevista', `${await label(x.plan)} ${amountText(x.phase)} · entre el ${esD(x.from)} y el ${esD(x.to)}`.trim(), x.plan.id);
        if (d === x.to && d < t && !(x.plan.trackFrom > d)) add(d, 'sinregistro', `${await label(x.plan)}: sin toma entre el ${esD(x.from)} y el ${esD(x.to)}`, x.plan.id);
      }
    }
    for (const w of await this.list('weights', profileId)) add(w.date, 'peso', `${w.kg} kg`, w.id);
    for (const e of await this.list('events', profileId)) add(e.date, 'evento', e.title, e.id, e.time);
    for (const i of await this.list('incidents', profileId)) add((i.when || i.createdAt).slice(0, 10), 'incidencia', i.label, i.id);
    for (const a of await this.list('administrations', profileId)) if (a.symptoms || a.adverse) add(a.date, 'sintoma', a.symptoms || a.adverse, a.id, a.time);
    return items.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  }

  // Nombre de la sustancia de cada plan: la del plan, la del producto o la del modelo de la biblioteca.
  async planLabels(plans) {
    const products = await this.products(), templates = await this.store.all('templates'), out = new Map();
    for (const p of plans) {
      // los planes antiguos no guardaban el modelo: se reconoce por «Biblioteca: <nombre del modelo>» en la fuente
      const t = templates.find((x) => x.id === p.templateId) || templates.find((x) => (p.source || '').startsWith(`Biblioteca: ${x.name}`));
      const seg = (p.name || '').split(' — ');
      const l = p.substance || (t ? (t.items.length > 1 ? seg.pop() : t.compound || t.items[0]?.substance) : '');
      out.set(p.id, l || products.find((x) => x.id === p.productId)?.substance || p.name || 'Plan sin nombre');
    }
    return out;
  }
  // ── pantalla Hoy ──
  async agenda(profileId, date = this.today()) {
    await this.ensureCycles(profileId);
    const sn = await this.store.get('settings', 'snooze-' + profileId);
    return buildAgenda({ plans: await this.list('plans', profileId), admins: await this.list('administrations', profileId), date, snoozes: sn?.map || {}, now: this.now().toISOString() });
  }
  async snooze(profileId, key, minutes) {
    const id = 'snooze-' + profileId, now = this.now().toISOString();
    const cur = (await this.store.get('settings', id)) || { id, map: {} };
    for (const [k, v] of Object.entries(cur.map)) if (v < now) delete cur.map[k];
    cur.map[key] = new Date(this.now().getTime() + minutes * 60000).toISOString();
    await this.store.put('settings', cur);
    return cur.map[key];
  }
  // Corrección de la frecuencia leída, por plan y por texto literal (si el texto cambia, la corrección deja de aplicarse).
  async setFrequency(profileId, planId, text, sched) {
    const p = await this.store.get('plans', planId);
    must(p && p.profileId === profileId, 'Plan inexistente o de otro perfil');
    const map = { ...(p.freqOverrides || {}) };
    if (sched) map[text] = sched; else delete map[text];
    return this._update('plans', planId, { freqOverrides: map }, profileId);
  }

  // ── informe 7/14/21/28 días (o cualquier periodo) ──
  // Resumen de uso entre dos fechas (mes o año): qué tomaste, cuántas veces, cuánto en total, de la primera a la última toma,
  // y los ciclos (planes, también cerrados) con su duración real. Solo cuentan las tomas hechas (realizado / retrasado), por su fecha real.
  async usageSummary(profileId, { from, to }) {
    must(isDate(from) && isDate(to) && from <= to, 'Periodo no válido');
    const [plans, admins, products] = [await this.list('plans', profileId), await this.list('administrations', profileId), await this.products()];
    const done = admins.filter((a) => ['realizado', 'retrasado'].includes(a.status));
    const planOf = new Map(plans.map((p) => [p.id, p]));
    const nameOf = (a) => planOf.get(a.planId)?.substance || products.find((x) => x.id === a.productId)?.substance || a.productId || '—';
    const add = (o, a) => { o.doses++; const n = Number(a.amount); if (a.amount !== '' && a.amount != null && Number.isFinite(n)) { const u = a.unit || ''; o.totals[u] = (o.totals[u] || 0) + n; } };
    const subs = new Map();
    for (const a of done.filter((x) => x.date >= from && x.date <= to).sort((x, y) => (x.date + (x.time || '')).localeCompare(y.date + (y.time || '')))) {
      const k = nameOf(a);
      if (!subs.has(k)) subs.set(k, { name: k, doses: 0, totals: {}, first: a.date, last: a.date, months: {} });
      const o = subs.get(k); add(o, a); o.last = a.date;
      const mo = a.date.slice(0, 7); o.months[mo] ||= { doses: 0, totals: {} }; add(o.months[mo], a);
    }
    for (const o of subs.values()) o.days = diffDays(o.first, o.last) + 1;
    const cycles = [];
    for (const p of plans) {
      const mine = done.filter((a) => a.planId === p.id).map((a) => a.date).sort();
      const realEnd = p.closed ? (p.end || mine[mine.length - 1] || p.start) : null;
      if (p.start > to || (realEnd && realEnd < from) || (!p.closed && !mine.length && p.start > this.today())) continue;
      const c = { planId: p.id, name: p.name || p.substance || '', substance: p.substance || products.find((x) => x.id === p.productId)?.substance || '', cycleNo: p.cycleNo || 1,
        start: p.start, end: realEnd, closed: !!p.closed, interrupted: /Interrumpido/.test(p.notes || ''), doses: 0, totals: {},
        first: mine[0] || '', last: mine[mine.length - 1] || '' };
      for (const a of done.filter((x) => x.planId === p.id)) add(c, a);
      c.days = diffDays(p.start, realEnd || this.today()) + 1;
      cycles.push(c);
    }
    cycles.sort((x, y) => x.substance.localeCompare(y.substance) || x.start.localeCompare(y.start));
    return { from, to, substances: [...subs.values()].sort((x, y) => x.name.localeCompare(y.name)), cycles };
  }
  async report(profileId, { start, days, planId }) {
    const profile = await this._profile(profileId);
    const plan = planId ? await this.store.get('plans', planId) : null;
    if (plan) must(plan.profileId === profileId, 'El plan pertenece a otro perfil');
    const s = start || plan?.start;
    must(isDate(s), 'Falta la fecha de inicio del periodo');
    const end = plan && !start ? dateOfActiveDay(plan, days) : addDays(s, days); // días activos: las pausas no cuentan
    const weights = (await this.weights(profileId)).filter((w) => w.date <= end);
    const before = weights.filter((w) => w.date <= s);
    const initial = before.length ? before[before.length - 1].kg : (weights[0]?.kg ?? profile.initialWeight ?? null);
    const inWin = weights.filter((w) => w.date > s);
    const current = inWin.length ? inWin[inWin.length - 1].kg : null;
    const change = initial != null && current != null ? weightChange(initial, current) : null;
    // Tomas del protocolo entero (todas las sustancias aplicadas juntas), también las anotadas sin plan; fechadas por la toma prevista que cubren.
    const scope = plan ? runSiblings(await this.list('plans', profileId), plan) : [];
    const admins = (await this.list('administrations', profileId)).filter((a) => when(a) >= s && when(a) <= end && (!plan || scope.some((x) => belongsTo(a, x))))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const count = (st) => admins.filter((a) => a.status === st).length;
    const habits = (await this.list('habits', profileId)).filter((h) => h.date >= s && h.date <= end);
    const incidents = (await this.list('incidents', profileId)).filter((i) => (i.when || i.createdAt).slice(0, 10) >= s && (i.when || i.createdAt).slice(0, 10) <= end);
    const missing = [];
    if (initial == null) missing.push('Peso inicial');
    if (current == null) missing.push('Peso dentro del periodo');
    if (!admins.length) missing.push('Registros de administración');
    if (admins.some((a) => a.amount == null && a.status === 'realizado')) missing.push('Cantidad en algún registro realizado');
    if (!habits.length) missing.push('Hábitos');
    const nextReview = REVIEW_DAYS.map((d) => (plan && !start ? dateOfActiveDay(plan, d) : addDays(s, d))).find((d) => d > this.today()) || null;
    const feel = Object.fromEntries(Object.keys(FEEL).map((k) => [k, admins.filter((a) => a.feel === k).length]));
    return { profile: profile.name, scope: plan ? (libraryName(plan) || plan.name || '') : '', substances: scope.length, start: s, end, days, initial, current, change, admins,
      counts: { realizado: count('realizado'), omitido: count('omitido'), retrasado: count('retrasado'), cancelado: count('cancelado'), pendiente: count('pendiente') },
      symptoms: admins.filter((a) => a.symptoms || a.adverse).map((a) => ({ date: a.date, symptoms: a.symptoms, adverse: a.adverse })),
      incidents, habits, missing, nextReview, feel,
      disclaimer: 'Resumen de datos registrados. No indica si hay que aumentar, reducir, interrumpir o continuar nada; esa decisión corresponde a un profesional sanitario.' };
  }

  // ── panel ──
  async dashboard() {
    const profiles = await this.profiles();
    const t = this.today();
    const rows = [];
    for (const p of profiles) {
      const w = await this.weights(p.id);
      const rem = (await this.list('reminders', p.id)).flatMap((r) => occurrences(r, t, addDays(t, 1))).sort((a, b) => a.at.localeCompare(b.at));
      rows.push({ profile: p, lastWeight: w[w.length - 1] || null, alerts: await this.alerts(p.id),
        upcoming: rem.slice(0, 5), recent: (await this.history(p.id)).slice(0, 3) });
    }
    return rows;
  }

  // ── exportación / copia de seguridad ──
  async exportJSON(profileId = null) {
    const out = { app: 'registro-sustancias', version: 1, exportedAt: this.stamp(), profileId };
    for (const c of COLLECTIONS) {
      let rows = await this.store.all(c);
      if (c === 'settings') rows = profileId ? [] : rows.filter((r) => r.id !== 'pin');
      else if (c === 'profiles') rows = profileId ? rows.filter((r) => r.id === profileId) : rows;
      else if (c !== 'customProducts' && c !== 'templates' && profileId) rows = rows.filter((r) => r.profileId === profileId);
      out[c] = rows;
    }
    return out;
  }
  async importJSON(data, { replace = false } = {}) {
    must(data && data.app === 'registro-sustancias', 'El archivo no es una copia de esta app');
    if (replace) for (const c of COLLECTIONS) if (c !== 'settings') await this.store.clear(c);
    let n = 0;
    for (const c of COLLECTIONS) for (const r of data[c] || []) {
      // De los ajustes solo vuelve el recuento de viales, y nunca encima de uno más reciente (salvo que se sustituya todo).
      if (c === 'settings' && !(r.id === 'vialStock' && (replace || !(await this.store.get('settings', 'vialStock'))))) continue;
      must(r.id, 'Registro sin identificador'); await this.store.put(c, r); n++; }
    return n;
  }
  async exportCSV(collection, profileId) {
    const all = await this.store.all(collection);
    const rows = !profileId ? all : collection === 'profiles' ? all.filter((r) => r.id === profileId) : collection === 'customProducts' ? all : all.filter((r) => r.profileId === profileId);
    return toCSV(rows.map(({ history, ...r }) => r));
  }
  // ── Biblioteca de protocolos: modelos escritos por el usuario; aplicar uno crea planes editables por persona ──
  async templates() { return (await this.store.all('templates')).sort((a, b) => (a.compound || '').localeCompare(b.compound || '', 'es') || a.name.localeCompare(b.name, 'es')); }
  async libraryInfo() { return { id: 'library', title: '', compat: [], warnings: [], substances: [], texts: {}, original: '', ...((await this.store.get('settings', 'library')) || {}) }; }
  async importLibrary(data, { replace = false } = {}) {
    const v = validateLibrary(data);
    if (v.errors.length) throw new ValidationError(v.errors.slice(0, 8).join(' · '));
    if (replace) await this.store.clear('templates');
    for (const t of v.templates) await this.store.put('templates', { ...t, importedAt: this.stamp() });
    await this.store.put('settings', { id: 'library', title: data.titulo || '', compat: data.compatibilidad || [], warnings: data.avisos || [],
      substances: data.sustancias || [], texts: data.textos || {}, original: data.textoOriginal || '' });
    return v.templates.length;
  }
  // Tras cargar una biblioteca: planes en curso cuyo protocolo ha cambiado (fases distintas para la misma sustancia).
  async libraryChanges(before = null) {
    const out = [];
    for (const pr of await this.profiles()) for (const p of await this.list('plans', pr.id)) {
      if (p.closed || !p.templateId) continue;
      const t = await this.store.get('templates', p.templateId);
      const it = t?.items?.find((x) => x.substance === p.substance) || (t?.items?.length === 1 ? t.items[0] : null);
      if (!it || !it.phases?.length) continue;
      const strip = (ph) => JSON.stringify((ph || []).map(({ fromWeek, toWeek, amount, amountMax, unit, frequency }) => ({ fromWeek, toWeek, amount, amountMax, unit, frequency })));
      if (strip(p.phases) === strip(it.phases)) continue;
      // Cantidades que ajustaste tú: solo se ofrece si el protocolo ha cambiado de verdad, y sin marcar.
      const adjusted = (p.phases || []).some((f) => /Ajustado por ti/.test(f.note || ''));
      const o = before?.get(p.templateId), oi = o?.items?.find((x) => x.substance === p.substance) || (o?.items?.length === 1 ? o.items[0] : null);
      if (adjusted && (!oi || strip(oi.phases) === strip(it.phases))) continue;
      out.push({ profileId: pr.id, profile: pr.name, plan: p, phases: it.phases, rest: parseRest(t.restText), adjusted });
    }
    return out;
  }
  // Pasa las fases nuevas al plan en curso; se conservan las tomas, la fecha de inicio, las pausas y las notas.
  async applyLibraryChange(profileId, planId, phases, rest) {
    await this._plan(profileId, planId);
    return this.updatePlan(profileId, planId, { phases, ...(rest ? { rest } : {}) });
  }
  async exportLibrary() {
    const info = await this.libraryInfo();
    return { app: 'registro-sustancias', tipo: 'biblioteca-protocolos', version: 1, titulo: info.title, exportedAt: this.stamp(),
      compatibilidad: info.compat, avisos: info.warnings, sustancias: info.substances, textos: info.texts, textoOriginal: info.original, templates: (await this.templates()).map(({ importedAt, ...t }) => t) };
  }
  // Claves de sustancia (según la biblioteca) de un producto o texto: por código de catálogo o por nombre/alias.
  async substanceKeys({ productId = '', text = '' } = {}, info = null) {
    info ||= await this.libraryInfo();
    const p = productId ? await this.product(productId) : null;
    const hay = normTxt([p?.substance, p?.active, text].filter(Boolean).join(' '));
    return info.substances.filter((s) => s.productIds?.includes(productId) || s.alias?.some((a) => hay.includes(normTxt(a)))).map((s) => s.key);
  }
  // Avisos de combinación según la matriz del usuario. Compara lo nuevo con planes abiertos y tomas del perfil en el periodo.
  async compatCheck(profileId, { items = [], from, to = null, excludePlanIds = [] }) {
    const info = await this.libraryInfo();
    const rules = info.compat.filter((r) => r.tipo && r.tipo !== 'compatible' && r.a?.length && r.b?.length);
    if (!rules.length) return [];
    const name = (k) => info.substances.find((s) => s.key === k)?.nombre || k;
    const newKeys = [];
    for (const it of items) for (const k of await this.substanceKeys(it, info)) newKeys.push({ k, label: it.label || name(k), from: it.from || from, to: it.to === undefined ? to : it.to });
    const existing = [];
    for (const pl of await this.list('plans', profileId)) {
      if (pl.closed || excludePlanIds.includes(pl.id)) continue;
      const w = activeWindow(pl);
      if (!overlaps(w.from, w.to, from, to)) continue;
      for (const k of await this.substanceKeys({ productId: pl.productId, text: pl.name }, info)) existing.push({ k, label: `plan «${pl.name || name(k)}» (uso ${esD(w.from)} → ${w.to ? esD(w.to) : 'sin fin'})`, day: null, from: w.from, to: w.to });
    }
    for (const a of await this.list('administrations', profileId)) {
      if (a.date < from || a.date > (to || '9999-12-31') || ['omitido', 'cancelado'].includes(a.status)) continue;
      for (const k of await this.substanceKeys({ productId: a.productId }, info)) existing.push({ k, label: `toma del ${esD(a.date)}`, day: a.date, from: a.date, to: a.date });
    }
    const out = [], seen = new Set();
    const pair = (x, y, r) => x !== y && ((r.a.includes(x) && r.b.includes(y)) || (r.b.includes(x) && r.a.includes(y)));
    for (const r of rules) {
      for (const [i, n] of newKeys.entries()) {
        for (const e of existing) if (pair(n.k, e.k, r) && overlaps(n.from, n.to, e.from, e.to)) {
          if (r.mismoDia && !(from === to && e.day === from)) continue; // regla «mismo día»: solo tomas de ese día
          const key = r.combinacion + n.label + e.label;
          if (!seen.has(key)) { seen.add(key); out.push({ tipo: r.tipo, combinacion: r.combinacion, nivel: r.nivel, motivo: r.motivo, nuevo: n.label, con: e.label }); }
        }
        if (!r.mismoDia) for (const m of newKeys.slice(i + 1)) if (pair(n.k, m.k, r) && overlaps(n.from, n.to, m.from, m.to)) {
          const key = r.combinacion + n.label + m.label;
          if (!seen.has(key)) { seen.add(key); out.push({ tipo: r.tipo, combinacion: r.combinacion, nivel: r.nivel, motivo: r.motivo, nuevo: n.label, con: m.label }); }
        }
      }
    }
    const order = { prohibida: 0, precaucion: 1, redundante: 2 };
    return out.sort((x, y) => order[x.tipo] - order[y.tipo]);
  }
  async deleteTemplate(id) { await this.store.del('templates', id); }
  async applyTemplate(profileId, templateId, d) {
    const t = await this.store.get('templates', templateId);
    must(t, 'Protocolo no encontrado');
    must(!t.blocked, `No aplicable: ${t.blocked}`);
    must(isDate(d.start), 'Indica una fecha de inicio válida');
    const dur = d.duration === '' || d.duration == null ? null : Number(d.duration);
    if (dur != null) must(dur > 0, 'Duración no válida');
    const unit = t.durationUnit || 'semanas';
    const products = d.products || {};
    const weeks = dur == null ? null : unit === 'dias' ? Math.ceil(dur / 7) : dur;
    if (weeks != null) for (const it of t.items) must(!it.phases.some((f) => (f.toWeek ?? f.fromWeek) > weeks), `«${it.substance}» tiene fases más allá de la semana ${weeks}: alarga la duración`);
    const out = [];
    for (const [i, it] of t.items.entries()) {
      const notes = [t.route && `Vía: ${t.route}`, t.durationText && `Duración del protocolo: ${t.durationText}`, t.restText && `Descanso / después: ${t.restText}`, it.notes, t.notes].filter(Boolean).join('\n');
      out.push(await this.addPlan(profileId, { name: t.items.length > 1 ? `${t.name} — ${it.substance}` : t.name, productId: products[i] ?? it.productId ?? '',
        mode: dur ? 'duracion' : t.mode === 'continuo' ? 'continuo' : 'pendiente', substance: it.substance, start: d.start, duration: dur, durationUnit: unit, phases: it.phases,
        source: `Biblioteca: ${t.name}${t.source ? ' · ' + t.source : ''}`, enteredBy: 'Biblioteca de protocolos', templateId: t.id, notes, ficha: it.ficha || '',
        rest: parseRest(t.restText), repeat: false, prep: it.prep })); // al terminar el descanso, la app pregunta
    }
    return out;
  }
}

const SEXES = ['hombre', 'mujer', 'ambos'];
// Periodo de uso real de un plan: si sus fases tienen semanas cerradas, solo esas semanas; si no, inicio → fin del plan.
export function activeWindow(pl) {
  const end = planEnd(pl) || null;
  const ph = pl.phases || [];
  if (!ph.length) return { from: pl.start, to: end };
  const a = Math.min(...ph.map((f) => f.fromWeek)), open = ph.some((f) => f.toWeek == null);
  const b = Math.max(...ph.map((f) => f.toWeek ?? 0));
  return { from: dateOfActiveDay(pl, (a - 1) * 7), to: open ? end : dateOfActiveDay(pl, b * 7 - 1) };
}
export function phasesWindow(start, phases, end) { return activeWindow({ start, phases, end }); }
const overlaps = (a1, b1, a2, b2) => a1 <= (b2 || '9999-12-31') && a2 <= (b1 || '9999-12-31');
const esD = (d) => d.split('-').reverse().join('/');
const normTxt = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export function validateLibrary(data) {
  const errors = [], templates = [];
  if (!data || data.tipo !== 'biblioteca-protocolos') return { errors: ['El archivo no es una biblioteca de protocolos'], templates };
  if (!Array.isArray(data.templates) || !data.templates.length) return { errors: ['La biblioteca no contiene protocolos'], templates };
  const ids = new Set();
  for (const [i, t] of data.templates.entries()) {
    const where = `Protocolo ${i + 1} (${t?.name || 'sin nombre'})`;
    if (!t?.id || ids.has(t.id)) { errors.push(`${where}: identificador vacío o repetido`); continue; }
    ids.add(t.id);
    if (!t.name) errors.push(`${where}: falta el nombre`);
    if (!SEXES.includes(t.sex)) errors.push(`${where}: sexo debe ser hombre, mujer o ambos`);
    if (t.durationUnit && !['dias', 'semanas'].includes(t.durationUnit)) errors.push(`${where}: unidad de duración no válida`);
    if (!Array.isArray(t.items) || !t.items.length) { errors.push(`${where}: no tiene sustancias`); continue; }
    const items = [];
    for (const it of t.items) {
      if (!it.substance) errors.push(`${where}: sustancia sin nombre`);
      try { items.push({ substance: it.substance || '', productId: it.productId || '', notes: it.notes || '', phases: parsePhases(it.phases || []), ficha: it.ficha ? String(it.ficha) : '', prep: normPrep(it.prep) }); }
      catch (e) { errors.push(`${where} · ${it.substance}: ${e.message}`); }
    }
    templates.push({ id: t.id, name: t.name, compound: t.compound || '', sex: t.sex, kind: t.items.length > 1 ? 'combinado' : 'sustancia', route: t.route || '', mode: t.mode === 'continuo' ? 'continuo' : '',
      durationText: t.durationText || '', durationMin: num(t.durationMin), durationMax: num(t.durationMax), durationUnit: t.durationUnit || 'semanas',
      restText: t.restText || '', notes: t.notes || '', source: t.source || '', blocked: t.blocked || null, items });
  }
  return { errors, templates };
}

export function toCSV(rows) {
  if (!rows.length) return '';
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v) => {
    if (v == null) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // separador «;» para que Excel en español lo abra en columnas
  return '﻿' + [cols.join(';'), ...rows.map((r) => cols.map((c) => cell(r[c])).join(';'))].join('\r\n');
}

// ── Importación de planes desde texto con plantilla ──
// No interpreta texto libre: solo reconoce las claves de la plantilla y marca como error todo lo demás.
const MODE_ALIASES = { duracion: 'duracion', 'fecha fin': 'fecha_fin', fecha_fin: 'fecha_fin', continuo: 'continuo', pendiente: 'pendiente', descanso: 'descanso', investigacion: 'investigacion' };
export function parseImportText(text, { profiles, products }) {
  const blocks = String(text || '').split(/^\s*-{3,}\s*$/m).map((b) => b.trim()).filter(Boolean);
  const norm = (x) => String(x || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return blocks.map((block, bi) => {
    const errors = [], plan = { phases: [] };
    let profile = null, product = null;
    block.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).forEach((line, li) => {
      const m = line.match(/^([A-Za-zÁÉÍÓÚáéíóúÑñ ]+):\s*(.*)$/);
      if (!m) { errors.push(`Línea ${li + 1} no reconocida: «${line}»`); return; }
      const key = norm(m[1]), val = m[2].trim();
      if (key === 'plan') plan.name = val;
      else if (key === 'persona') { profile = profiles.find((p) => norm(p.name) === norm(val)); if (!profile) errors.push(`Persona «${val}» no existe: créala antes en Perfiles`); }
      else if (key === 'sustancia') {
        const byId = products.find((p) => p.id === val);
        const byName = products.filter((p) => norm(p.substance) === norm(val) && p.status === 'plan');
        product = byId || (byName.length === 1 ? byName[0] : null);
        if (!product) errors.push(byName.length > 1 ? `«${val}» tiene varias presentaciones: usa su código (${byName.map((p) => p.id).join(', ')})` : `Sustancia «${val}» no encontrada: usa el código que aparece en Catálogo`);
      }
      else if (key === 'inicio') plan.start = val;
      else if (key === 'fin') plan.end = val;
      else if (key === 'duracion') { const d = val.match(/^(\d+)\s*(dias?|semanas?|meses?)$/i); if (d) { plan.duration = +d[1]; plan.durationUnit = norm(d[2]).startsWith('sem') ? 'semanas' : norm(d[2]).startsWith('mes') ? 'meses' : 'dias'; } else errors.push(`Duración «${val}»: escribe p. ej. «8 semanas»`); }
      else if (key === 'modalidad') { plan.mode = MODE_ALIASES[norm(val)]; if (!plan.mode) errors.push(`Modalidad «${val}» no válida`); }
      else if (key === 'fuente') plan.source = val;
      else if (key === 'nota' || key === 'notas') plan.notes = val;
      else if (key === 'revision cada') { const n = parseInt(val, 10); if (n > 0) plan.reviewEveryDays = n; else errors.push('«Revisión cada» debe ser un número de días'); }
      else if (key === 'fase') {
        try { plan.phases.push(parsePhaseLine(val)); } catch (e) { errors.push(e.message); }
      } else errors.push(`Clave «${m[1]}» desconocida`);
    });
    if (!profile && !errors.some((e) => e.startsWith('Persona'))) errors.push('Falta «PERSONA:»');
    if (!plan.start) errors.push('Falta «INICIO:» (AAAA-MM-DD)');
    else if (!isDate(plan.start)) errors.push(`Fecha de inicio «${plan.start}» no válida (AAAA-MM-DD)`);
    if (plan.end && !isDate(plan.end)) errors.push(`Fecha final «${plan.end}» no válida`);
    plan.mode ||= plan.end ? 'fecha_fin' : plan.duration ? 'duracion' : 'pendiente';
    try { plan.phases = parsePhases(plan.phases); } catch (e) { errors.push(e.message); }
    if (plan.phases.length && (plan.duration || plan.end)) {
      const end = planEnd({ ...plan }); const weeks = Math.ceil((diffDays(plan.start, end) + 1) / 7);
      if (plan.phases.some((f) => (f.toWeek ?? f.fromWeek) > weeks)) errors.push(`Hay fases que pasan de la semana ${weeks}, donde termina el plan`);
    }
    return { index: bi + 1, profile, product, plan: { ...plan, productId: product?.id || '' }, errors };
  });
}
export async function importPlans(model, parsed) {
  if (parsed.some((p) => p.errors.length)) throw new ValidationError('Corrige los errores antes de importar');
  const out = [];
  for (const p of parsed) out.push(await model.addPlan(p.profile.id, { ...p.plan, enteredBy: 'Importación de texto', source: p.plan.source || 'Importación de texto' }));
  return out;
}
