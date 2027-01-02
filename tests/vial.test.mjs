// Vial en uso, límites a demanda y cambios preparados (textos y cantidades de prueba: el repositorio es público).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MemoryStore } from '../js/store.js';
import { Model, planEnd, restWindow, validateLibrary } from '../js/model.js';
import { parseFrequency, scheduleText, buildAgenda, demandWarnings } from '../js/schedule.js';
import { doseVolume, vialStatus, vialExpiry, phaseDoses } from '../js/vial.js';
import { previewCambios, applyCambios, validCambios } from '../js/cambios.js';

const mk = async (day) => { const m = new Model(new MemoryStore(), { now: () => new Date(`${day}T12:30:00`) }); return { m, a: await m.createProfile({ name: 'Ana' }) }; };
const ph = (f, t, amount, amountMax, unit, frequency) => ({ fromWeek: f, toWeek: t, amount, amountMax, unit, frequency, note: '' });
const DEM = 'Dosis única a demanda, 2 a 4 horas antes; máximo 1 o 2 veces por semana, 1 dosis cada 24 horas y 8 dosis al mes';

test('vial: mg y mcg a marcas U-100; otras unidades no se convierten', () => {
  const v2 = { mg: 10, ml: 2, date: '2026-12-28', days: 28 }, v1 = { ...v2, ml: 1 };
  const ui = (v, a, u = 'mg') => doseVolume(v, a, u)?.ui;
  assert.deepEqual([0.5, 1, 1.5, 1.75, 2].map((a) => ui(v2, a)), [10, 20, 30, 35, 40]);
  assert.deepEqual([0.5, 1, 1.5, 1.75, 2].map((a) => ui(v1, a)), [5, 10, 15, 17.5, 20]);
  assert.equal(doseVolume(v2, 1.75, 'mg').ml, 0.35);
  assert.equal(ui(v2, 200, 'mcg'), 4);
  assert.equal(doseVolume(v2, 5000, 'UI'), null);
  assert.equal(doseVolume({ mg: 10, ml: 0 }, 1, 'mg'), null);
  assert.equal(doseVolume(v2, '', 'mg'), null);
  assert.equal(vialExpiry(v2), '2027-01-25');
});

test('vial: lo que queda cuenta solo las tomas hechas desde que se preparó; al anotar otro, el anterior se guarda', async () => {
  const { m, a } = await mk('2026-12-28');
  const p = await m.addPlan(a.id, { mode: 'continuo', name: 'X', start: '2026-12-01', productId: 'bpc5', substance: 'BPC-157', phases: [ph(1, null, 1.5, 2, 'mg', DEM)], prep: { mg: 10, ml: 2 } });
  assert.deepEqual(p.prep, { mg: 10, ml: 2, days: 28 });
  const add = (date, time, amount, status = 'realizado') => m.addAdministration(a.id, { planId: p.id, productId: 'bpc5', date, time, amount, unit: 'mg', status });
  await add('2026-12-20', '20:00', 2);
  await add('2026-12-28', '09:00', 2);
  await assert.rejects(() => m.saveVial(a.id, p.id, { mg: 10, ml: 2, date: '2026-12-29' }), /futuro/);
  await assert.rejects(() => m.saveVial(a.id, p.id, { mg: 0, ml: 2, date: '2026-12-28' }), /mg del vial/);
  let q = await m.saveVial(a.id, p.id, { mg: '10', ml: '2', date: '2026-12-28', time: '12:00', days: '28' });
  await add('2026-12-28', '21:00', 1.5); await add('2026-12-30', '21:00', 2); await add('2026-12-30', '21:05', 2, 'cancelado');
  const admins = await m.list('administrations', a.id);
  let s = vialStatus(q, admins, '2027-01-25');
  assert.deepEqual([s.doses, s.used, s.left, s.expired, s.daysLeft], [2, 3.5, 6.5, false, 0]);
  assert.equal(vialStatus(q, admins, '2027-01-26').expired, true);
  q = await m.saveVial(a.id, p.id, { mg: 10, ml: 1, date: '2026-12-28', time: '12:00' }, { fix: true });
  assert.deepEqual([q.vial.ml, q.pastVials.length], [1, 0]);
  q = await m.saveVial(a.id, p.id, { mg: 10, ml: 2, date: '2026-12-28', time: '12:20' });
  assert.deepEqual([q.vial.ml, q.pastVials.length, q.pastVials[0].ml], [2, 1, 1]);
  assert.deepEqual(phaseDoses(q.vial, q.phases).map((x) => x.vol.ui), [30, 40]);
});

test('a demanda: lee los límites de 24 horas y del mes y avisa según las tomas', async () => {
  const sc = parseFrequency(DEM);
  assert.deepEqual([sc.kind, sc.maxPerWeek, sc.minHours, sc.maxPerMonth], ['demand', 2, 24, 8]);
  assert.equal(scheduleText(sc), 'A demanda · máximo 2 por semana, 1 cada 24 horas, 8 al mes');
  assert.equal(parseFrequency('1 vez al día').minHours, null);
  const { m, a } = await mk('2026-12-28');
  const p = await m.addPlan(a.id, { mode: 'continuo', start: '2026-12-01', productId: 'bpc5', phases: [ph(1, null, 1.5, 2, 'mg', DEM)] });
  const at = async (d) => buildAgenda({ plans: await m.list('plans', a.id), admins: await m.list('administrations', a.id), date: d }).demand[0];
  assert.deepEqual(demandWarnings(await at('2026-12-28'), '2026-12-28', '20:00'), []);
  await m.addAdministration(a.id, { planId: p.id, productId: 'bpc5', date: '2026-12-27', time: '22:00', amount: 2, unit: 'mg', status: 'realizado' });
  const it = await at('2026-12-28');
  assert.deepEqual([it.last.date, it.month], ['2026-12-27', 1]);
  assert.match(demandWarnings(it, '2026-12-28', '20:00')[0], /hace 22 h/);
  assert.deepEqual(demandWarnings(it, '2026-12-28', '22:00'), []);
  for (let i = 1; i <= 7; i++) await m.addAdministration(a.id, { planId: p.id, productId: 'bpc5', date: `2026-12-0${i}`, time: '22:00', amount: 2, unit: 'mg', status: 'realizado' });
  assert.ok(demandWarnings(await at('2026-12-28'), '2026-12-28', '23:00').some((x) => /últimos 30 días hay 8/.test(x)));
});

test('fin del ciclo: se puede corregir varias veces y los omitidos posteriores no salen en el calendario', async () => {
  const { m, a } = await mk('2026-10-19');
  const p = await m.addPlan(a.id, { mode: 'duracion', name: 'K', start: '2026-09-03', duration: 6, durationUnit: 'semanas', productId: 'mots10', rest: { n: 4, unit: 'semanas' }, phases: [ph(1, 6, 100, null, 'mcg', '1 vez cada 2 días, a las 21:30')] });
  await m.addAdministration(a.id, { planId: p.id, productId: 'mots10', date: '2026-10-13', time: '21:30', status: 'omitido' });
  await m.finishCycle(a.id, p.id, '2026-10-09');
  const q = await m.finishCycle(a.id, p.id, '2026-10-10', { n: 4, unit: 'semanas' });
  assert.equal(q.notes.match(/Ciclo terminado/g).length, 1);
  assert.match(q.notes, /10\/10\/2026 \(previsto: 14\/10\/2026\)/);
  assert.equal(restWindow(q, '2026-10-19').restart, '2026-11-08');
  assert.equal((await m.calendar(a.id, '2026-10-11', '2026-10-22')).filter((x) => x.type === 'registro').length, 0);
  const z = await m.finishCycle(a.id, p.id, '2026-10-10', { n: '', unit: 'semanas' });
  assert.deepEqual([z.closed, z.lastDay, z.rest], [true, '2026-10-10', null], 'sin descanso: se cierra');
});

const CAMBIOS = [{ tipo: 'ciclo', sustancia: 'MOTS-c', fin: '2026-10-10', cantidad: 130, unidad: 'mcg', desde: '2026-09-07', plan: true }, { tipo: 'aplicar', plantilla: 'dem', inicio: '2026-10-19' }];
test('cambios preparados: antes y después, solo lo marcado, y no se repiten', async () => {
  assert.equal(validCambios([{ tipo: 'borrar' }, { tipo: 'ciclo', sustancia: 'X', fin: 'ayer' }, null, ...CAMBIOS]).length, 2);
  const { m, a } = await mk('2026-10-19');
  await m.importLibrary({ tipo: 'biblioteca-protocolos', titulo: 'T', templates: [{ id: 'dem', name: 'A demanda', compound: 'BPC-157', sex: 'ambos', mode: 'continuo', items: [{ substance: 'BPC-157', productId: 'bpc5', prep: { mg: 10, ml: 2, days: 28 }, phases: [ph(1, null, 1.5, 2, 'mg', DEM)] }] }] });
  const p = await m.addPlan(a.id, { mode: 'duracion', name: 'K', substance: 'MOTS-c', start: '2026-09-03', duration: 6, durationUnit: 'semanas', productId: 'mots10', rest: { n: 4, unit: 'semanas' }, phases: [ph(1, 6, 100, null, 'mcg', '1 vez cada 2 días, a las 21:30')] });
  const old = await m.addPlan(a.id, { mode: 'continuo', name: 'Viejo', substance: 'BPC-157', start: '2026-07-23', productId: 'bpc5', phases: [ph(1, null, 0.5, 1.5, 'mg', DEM)] });
  for (const d of ['2026-09-03', '2026-09-05', '2026-09-07', '2026-09-09', '2026-10-09']) await m.addAdministration(a.id, { planId: p.id, productId: 'mots10', date: d, time: '21:30', amount: 100, unit: 'mcg', status: 'realizado' });
  const ctx = { model: m, store: m.store, profileId: a.id };
  let v = await previewCambios(m, CAMBIOS, a.id);
  assert.deepEqual([v[0].end, v[0].fix.map((x) => x.date), v[0].planAmount.amount, v[1].others.length], ['2026-10-14', ['2026-09-07', '2026-09-09', '2026-10-09'], 100, 1]);
  assert.equal(await applyCambios(ctx, a.id, v, {}), 0, 'sin marcar nada, nada cambia');
  assert.equal(planEnd(await m.store.get('plans', p.id)), '2026-10-14');
  await applyCambios(ctx, a.id, v, { end: ['0'], amt: ['0'], fix: v[0].fix.map((x) => `0|${x.id}`), new: ['1'], shut: [`1|${old.id}`] });
  const plans = await m.list('plans', a.id), q = plans.find((x) => x.id === p.id), n = plans.find((x) => x.templateId === 'dem');
  assert.deepEqual([planEnd(q), q.phases[0].amount], ['2026-10-10', 130]);
  assert.deepEqual((await m.list('administrations', a.id)).sort((x, y) => x.date.localeCompare(y.date)).map((x) => x.amount), [100, 100, 130, 130, 130]);
  assert.deepEqual([n.start, n.mode, n.prep.ml, plans.find((x) => x.id === old.id).closed], ['2026-10-19', 'continuo', 2, true]);
  v = await previewCambios(m, CAMBIOS, a.id);
  assert.deepEqual([v[0].endPending, v[0].fix.length, v[0].planAmount, v[1].done], [false, 0, null, true], 'al cargar otra vez, ya está hecho');
  assert.equal((await previewCambios(m, CAMBIOS, (await m.createProfile({ name: 'Bea' })).id))[0].missing, true);
});

test('biblioteca nueva: no ofrece deshacer una cantidad que ajustaste tú', async () => {
  const lib = (amt) => ({ tipo: 'biblioteca-protocolos', titulo: 'T', templates: [{ id: 'k', name: 'K', compound: 'K', sex: 'ambos', durationMin: 6, durationMax: 6, items: [{ substance: 'K', productId: 'mots10', phases: [ph(1, 6, amt, null, 'mcg', '1 vez al día')] }] }] });
  const { m, a } = await mk('2026-12-28');
  const load = async (x) => { const before = new Map((await m.templates()).map((t) => [t.id, t])); await m.importLibrary(x); return m.libraryChanges(before); };
  await load(lib(100));
  const [p] = await m.applyTemplate(a.id, 'k', { start: '2026-12-01', duration: 6 });
  await m.adjustPhase(a.id, p.id, { fromWeek: 1, amount: 130 });
  assert.equal((await load(lib(100))).length, 0);
  const ch = await load(lib(80));
  assert.deepEqual([ch.length, ch[0].adjusted], [1, true], 'si el protocolo cambia de verdad, se ofrece sin marcar');
});

test('biblioteca real: los modelos con preparación la pasan al plan', { skip: !process.env.LIB_FILE && 'LIB_FILE no indicado' }, async () => {
  const lib = JSON.parse(readFileSync(process.env.LIB_FILE, 'utf8')), t = lib.templates.find((x) => x.items.some((it) => it.prep));
  if (!t) return;
  assert.deepEqual(validateLibrary(lib).errors, []);
  const { m, a } = await mk('2026-05-04');
  await m.importLibrary(lib);
  const [p] = await m.applyTemplate(a.id, t.id, { start: '2026-05-04', duration: '' });
  assert.deepEqual(p.prep, t.items[0].prep);
  const { protocolFicha } = await import('../js/ajustes.js');
  assert.ok(JSON.stringify(protocolFicha(await m.libraryInfo(), p, 'hombre')).includes(`${t.items[0].ficha}. `));
  assert.equal(validCambios(lib.cambios).length, (lib.cambios || []).length);
});

test('viales: tomas que caben antes de caducar y lo que se tira', async () => {
  const { dosesInDays, vialUse, vialList } = await import('../js/viales.js');
  const { vialDays } = await import('../js/vial.js');
  const n = (t, d = 28) => dosesInDays(parseFrequency(t), d);
  assert.deepEqual([n('1 vez al día'), n('2 veces al día'), n('1 vez por semana'), n('1 vez cada 2 días'), n('3 veces por semana (L-M-V)'), n(DEM), n('')], [28, 56, 4, 14, 12, 8, null]);
  assert.deepEqual(vialUse(10, 100, 'mcg', parseFrequency('1 vez cada 2 días'), 28), { perVial: 100, n: 14, runsOut: false, left: 8.6, edge: true });
  assert.deepEqual(vialUse(10, 5, 'mg', parseFrequency('3 veces por semana (L-M-V)'), 28), { perVial: 2, n: 2, runsOut: true, left: 0, edge: false });
  assert.equal(vialUse(10, 5, 'gotas', parseFrequency('1 vez al día'), 28), null);
  assert.deepEqual([vialDays('tesa10'), vialDays('bpc5')], [7, 28]);
  const { m, a } = await mk('2026-05-04');
  await m.addPlan(a.id, { mode: 'continuo', start: '2026-05-01', productId: 'reta30', phases: [ph(1, 4, 1, null, 'mg', '1 vez por semana'), ph(5, null, 3, null, 'mg', '1 vez por semana')] });
  const l = await vialList({ model: m, store: m.store, profileId: a.id });
  assert.deepEqual([l[0].key, l[0].sel.id, l[0].from, l[0].rows.map((x) => x.amount)], ['retatrutida', 'reta30', 'plan', [1, 3]]);
  assert.ok(l.every((g) => g.vials.every((p) => p.unitContent > 0)) && !l.some((g) => /cosm/i.test(g.name)));
});

test('Fossify: un fin de ciclo corregido a un día ya pasado se manda sin alarma y se quita lo que quedó después', async () => {
  const { syncCalendar } = await import('../js/ajustes.js');
  const { m, a } = await mk('2026-04-10');
  const ctx = { model: m, store: m.store, profileId: a.id }, sent = [], deliver = async (ics, base) => { sent.push(ics); return { shared: false, name: base }; };
  const at = (d) => { m.now = () => new Date(`${d}T12:00:00`); m.today = () => d; };
  at('2026-04-10');
  const p = await m.addPlan(a.id, { mode: 'duracion', name: 'Uno', start: '2026-04-01', duration: 4, durationUnit: 'semanas', rest: { n: 2, unit: 'semanas' }, productId: 'bpc5', phases: [ph(1, 4, 100, null, 'mcg', '1 vez al día a las 21:30')] });
  await m.addPlan(a.id, { mode: 'continuo', name: 'Dos', start: '2026-04-01', productId: 'tb5', phases: [ph(1, null, 2, null, 'mg', 'Lunes a las 21:00')] });
  await syncCalendar(ctx, { deliver });
  at('2026-05-01'); // fin previsto: 28/04; el real fue el 25/04
  assert.equal((await syncCalendar(ctx, { deliver, force: false })).changed && sent.length > 2, false);
  sent.length = 0;
  await m.finishCycle(a.id, p.id, '2026-04-25');
  const r = await syncCalendar(ctx, { deliver });
  assert.ok(r.changed);
  const ev = sent[0].split('BEGIN:VEVENT').slice(1), get = (re) => ev.filter((x) => re.test(x));
  const fin = get(/🏁 Fin del ciclo: BPC-157\. Descanso hasta el 09\/05\/2026/);
  assert.equal(fin.length, 1); assert.match(fin[0], /DTSTART:20260425T220000/); assert.ok(!fin[0].includes('VALARM'), 'ya pasó: sin alarma');
  assert.equal(get(/🔁 Mañana termina el descanso: BPC-157/).filter((x) => /DTSTART:20260509T220000/.test(x)).length, 1);
  const trash = get(/PAPELERA/).join('');
  assert.ok(/🏁 Fin del ciclo: BPC-157/.test(trash) && /⏳ Mañana termina el ciclo: BPC-157/.test(trash), 'se quitan los avisos del fin antiguo');
  assert.equal(get(/PAPELERA/).filter((x) => /💊 BPC-157/.test(x)).length, 2, 'tomas del 26 y el 28');
  const shared = get(/DTSTART:20260427T210000/); // lunes: queda solo la otra sustancia
  assert.equal(shared.length, 1); assert.ok(/💊 TB-500 2 mg/.test(shared[0]) && !shared[0].includes('BPC') && !shared[0].includes('VALARM'));
  assert.equal((await syncCalendar(ctx, { deliver })).changed, false, 'una sola vez');
  assert.equal(sent.length, 1);
});
test('Fossify: un ciclo que acaba en su fecha no provoca envíos', async () => {
  const { syncCalendar } = await import('../js/ajustes.js');
  const { m, a } = await mk('2026-04-10');
  const ctx = { model: m, store: m.store, profileId: a.id }; let n = 0; const deliver = async (ics, base) => { n++; return { shared: false, name: base }; };
  const at = (d) => { m.now = () => new Date(`${d}T12:00:00`); m.today = () => d; };
  at('2026-04-10');
  await m.addPlan(a.id, { mode: 'duracion', name: 'Uno', start: '2026-04-01', duration: 4, durationUnit: 'semanas', rest: { n: 2, unit: 'semanas' }, productId: 'bpc5', phases: [ph(1, 4, 100, null, 'mcg', '1 vez al día a las 21:30')] });
  await syncCalendar(ctx, { deliver });
  for (const d of ['2026-04-28', '2026-04-30', '2026-05-12', '2026-05-20']) { at(d); assert.equal((await syncCalendar(ctx, { deliver })).changed, false, d); }
  assert.equal(n, 1);
});

test('Fossify: lo descargado y no abierto se vuelve a mandar hasta confirmarlo', async () => {
  const { syncCalendar, calendarPending, calendarOpened } = await import('../js/ajustes.js');
  const { m, a } = await mk('2026-04-10');
  const ctx = { model: m, store: m.store, profileId: a.id }, sent = [], deliver = async (ics, base) => { sent.push(ics); return { shared: false, name: `${base}_${sent.length}.ics` }; };
  const at = (d) => { m.now = () => new Date(`${d}T12:00:00`); m.today = () => d; };
  at('2026-04-10');
  const p = await m.addPlan(a.id, { mode: 'duracion', name: 'Uno', start: '2026-04-01', duration: 4, durationUnit: 'semanas', rest: { n: 2, unit: 'semanas' }, productId: 'bpc5', phases: [ph(1, 4, 100, null, 'mcg', '1 vez al día a las 21:30')] });
  await syncCalendar(ctx, { deliver }); await calendarOpened(ctx);
  assert.equal(await calendarPending(ctx), null);
  at('2026-05-01'); await m.finishCycle(a.id, p.id, '2026-04-25'); await syncCalendar(ctx, { deliver });
  const n = (x) => (x.match(/PAPELERA/g) || []).length, first = n(sent[1]);
  assert.ok(first >= 5, 'tomas y avisos del fin antiguo');
  const pen = await calendarPending(ctx);
  assert.equal(pen.name, 'avisos_tomas_2.ics'); assert.deepEqual(pen.check.map((x) => x.d), ['2026-04-01', '2026-04-25', '2026-05-09']);
  await syncCalendar(ctx, { deliver, force: true });
  assert.equal(n(sent[2]), first, 'sin confirmar: las correcciones van otra vez');
  await calendarOpened(ctx); await syncCalendar(ctx, { deliver, force: true });
  assert.equal(n(sent[3]), 0, 'confirmado: ya no');
  // Estado que dejó la v34: corrección marcada como enviada, sin «carry» ni «tidied», y el archivo sin abrir.
  const reg = await ctx.store.get('settings', 'icsReg'), r = reg.byProfile[a.id]; delete r.carry; delete r.tidied; delete r.pending; r.tidy = { [p.id]: '2026-04-25' }; await ctx.store.put('settings', reg);
  await syncCalendar(ctx, { deliver, force: true });
  assert.match(sent[4], /🗑 Libre — 🔁 Mañana termina el descanso: BPC-157\. Decide si empiezas otro ciclo el 13\/05\/2026/, 'también el aviso futuro del fin antiguo');
  assert.equal(n(sent[4]), first);
});

test('recordatorios al calendario: solo tu texto, con fin y marca para actualizar', async () => {
  const { remindersToICS } = await import('../js/notify.js');
  const ics = remindersToICS([{ reminder: { id: 'r1', enabled: true, label: 'Mi aviso', times: ['21:30'], days: [5], startDate: '2026-04-03', endDate: '2026-04-24' } }]);
  assert.ok(!/Perfil|undefined/.test(ics)); assert.match(ics, /SUMMARY:Mi aviso/); assert.match(ics, /UNTIL=20260424T235959/); assert.match(ics, /LAST-MODIFIED:\d{8}T\d{6}Z/);
});

test('Fossify: inicio y fin de cada ciclo se anotan solos; si cambian de fecha se mueven', async () => {
  const { syncCalendar, calendarEvents, dosesUntil } = await import('../js/ajustes.js');
  const { m, a } = await mk('2026-04-01');
  const ctx = { model: m, store: m.store, profileId: a.id }, sent = [], deliver = async (ics, base) => { sent.push(ics); return { shared: false, name: base }; };
  const at = (d) => { m.now = () => new Date(`${d}T12:00:00`); m.today = () => d; };
  const ev = (i) => sent[i].split('BEGIN:VEVENT').slice(1).map((x) => [x.match(/DTSTART:(\S+)/)[1], x.match(/SUMMARY:([^\r]*)/)[1], x.includes('VALARM')]);
  at('2026-04-01');
  const p = await m.addPlan(a.id, { mode: 'duracion', name: 'Uno', start: '2026-04-01', duration: 4, durationUnit: 'semanas', productId: 'bpc5', phases: [ph(1, 4, 100, null, 'mcg', '1 vez al día a las 21:30')] }); // sin descanso
  const c = await m.addPlan(a.id, { mode: 'continuo', name: 'Dos', start: '2026-04-01', productId: 'tb5', phases: [ph(1, null, 2, null, 'mg', '1 vez al día a las 09:00')] });
  assert.equal((await syncCalendar(ctx, { deliver, dry: true })).changed, false, 'si nunca enviaste nada, no molesta');
  await syncCalendar(ctx, { deliver });
  const cyc = ev(0).filter((x) => !x[1].startsWith('💊'));
  assert.deepEqual(cyc, [['20260401T220000', '▶️ Inicio del ciclo: BPC-157', true], ['20260427T220000', '⏳ Mañana termina el ciclo: BPC-157', true], ['20260428T220000', '🏁 Fin del ciclo: BPC-157', true]], 'el uso continuo no es un ciclo');
  assert.equal(dosesUntil([p, c], '2026-04-01'), '2026-04-28', 'el uso continuo sigue después de lo enviado: hay que avisar');
  at('2026-04-30');
  assert.equal((await syncCalendar(ctx, { deliver, dry: true })).changed, false, 'acaba en su fecha: ya estaba anotado');
  // se corrige el inicio: el anterior, aunque ya pasó, se quita
  await m.updatePlan(a.id, p.id, { start: '2026-04-03', end: '2026-04-28' });
  assert.equal((await syncCalendar(ctx, { deliver, dry: true })).changed, true); assert.equal(sent.length, 1, 'dry no envía');
  await syncCalendar(ctx, { deliver });
  const ini = ev(1).filter((x) => /Inicio del ciclo/.test(x[1]));
  assert.deepEqual(ini.map((x) => [x[0], x[2]]).sort(), [['20000101T000000', false], ['20260403T220000', false]]);
  // cerrado con último día: su fin se mueve a ese día y no queda nada más suyo
  await m.closePlan(a.id, p.id, true, '2026-04-20'); await syncCalendar(ctx, { deliver });
  assert.deepEqual(ev(2).filter((x) => /Fin del ciclo/.test(x[1])).map((x) => x[0]).sort(), ['20000101T000000', '20260420T220000']);
  const q = (await m.list('plans', a.id)).find((x) => x.id === p.id);
  assert.deepEqual(calendarEvents([q], () => 'X', '2026-04-30').map((e) => e.title), ['▶️ Inicio del ciclo: X', '🏁 Fin del ciclo: X']);
  assert.equal(calendarEvents([q], () => 'X', '2026-09-30').length, 0, 'a las 12 semanas deja de mandarse (en Fossify se queda)');
});

test('agua: la que deja todas las cantidades en una raya entera', async () => {
  const { rankWater, waterFor } = await import('../js/vial.js');
  const mg = (...xs) => xs.map((amount) => ({ amount, unit: 'mg' })), mcg = (x) => [{ amount: x, unit: 'mcg' }], best = (v, d) => { const b = rankWater(v, d)[0]; return [b.ml, b.exact, b.conc]; };
  for (const [v, ml] of [[10, 1], [15, 1.5], [20, 2], [30, 3]]) assert.deepEqual(best(v, mg(1, 2, 2.5, 3, 4, 6)), [ml, true, 10], `${v} mg: 10 UI = 1 mg`);
  assert.deepEqual(best(5, mcg(250)), [2, true, 2.5]); // 10 UI
  assert.deepEqual(best(10, mg(1.75, 2)), [2, true, 5]); // 35 y 40 UI
  assert.deepEqual(best(50, mg(2)), [2.5, true, 20]); // 10 UI
  assert.equal(waterFor(15, mg(1, 2), 1).exact, false); assert.equal(waterFor(15, mg(1, 2), 2).exact, false); assert.equal(waterFor(15, mg(1, 2), 3).exact, true);
  assert.equal(waterFor(10, mcg(200), 2.5).even, false, '5 UI: impar'); assert.equal(waterFor(10, mcg(200), 2).even, true);
  assert.equal(waterFor(15, mg(6), 3).fits, false, '120 UI no caben'); assert.equal(waterFor(10, [{ amount: 5, unit: 'gotas' }], 2), null);
});
test('viales: si una cantidad se repite en otra fase, cuenta la frecuencia de la fase de ahora; sin agua propuesta donde hay aviso', async () => {
  const { vialList, vialUse, bestWater } = await import('../js/viales.js');
  const { m, a } = await mk('2026-05-04');
  const phases = [ph(1, 4, 2, null, 'mg', '1 vez por semana'), ph(5, 12, 4, null, 'mg', '1 vez por semana'), ph(13, null, 2, null, 'mg', '1 inyección cada 10 a 14 días')];
  await m.addPlan(a.id, { mode: 'pendiente', start: new Date().toISOString().slice(0, 10), productId: 'reta30', phases });
  const l = await vialList({ model: m, store: m.store, profileId: a.id }), g = l[0], x = g.rows.find((r) => r.amount === 2);
  assert.equal(x.sc.kind, 'weekly'); assert.equal(vialUse(30, 2, 'mg', x.sc, 28).n, 4); assert.equal(vialUse(30, 2, 'mg', x.sc, 28).edge, true);
  for (const k of ['5-amino-1mq', 'testagen']) { const h = l.find((y) => y.key === k); assert.equal(bestWater({ ...h, rows: [{ amount: 50, unit: 'mg' }] }, 50), null, k); }
});
const two = async () => {
  const { m, a } = await mk('2026-05-04'); const b = await m.createProfile({ name: 'Eva', sex: 'Mujer' });
  const f = (x) => [ph(1, null, x, null, 'mg', 'Viernes a las 21:30')], p = await m.addPlan(a.id, { mode: 'continuo', start: '2026-05-01', productId: 'reta30', phases: f(2) }), q = await m.addPlan(b.id, { mode: 'continuo', start: '2026-05-01', productId: 'reta30', phases: f(1) });
  const ctx = { model: m, store: m.store, profileId: a.id }, dose = (pid, pl, amount, date) => m.addAdministration(pid, { planId: pl.id, productId: pl.productId, date, time: '21:30', amount, unit: 'mg', status: 'realizado' });
  return { m, a, b, p, q, ctx, dose, one: async (pid, id) => (await m.list('plans', pid)).find((x) => x.id === id) };
};
test('vial compartido por sustancia: vale el último de cualquiera, descuenta las tomas de todos y avisa si no llega para la próxima', async () => {
  const { sharedUse, sharersOf, homeVials, vialStatus, vialBox } = await import('../js/vial.js'); const { putStock } = await import('../js/stock.js');
  assert.deepEqual(sharedUse(15, [{ mg: 2, every: 7 }, { mg: 1, every: 7 }], 28), { per: 3, every: 7, n: 5, last: 28, left: 0 });
  assert.equal(sharedUse(15, [{ mg: 2, every: 7 }, { mg: 1, every: 10 }], 28), null);
  const { m, a, b, p, q, ctx, dose, one } = await two();
  assert.deepEqual((await sharersOf(ctx, p, '2026-05-04')).map((x) => [x.name, x.plan.id]), [['Eva', q.id]]);
  await putStock(ctx, { n: { reta15: 1, reta30: 8 }, share: { retatrutida: true }, set: '2026-05-01' });
  await m.saveVial(a.id, p.id, { mg: 15, ml: 1.5, days: 28, date: '2026-05-01', time: '20:00' }); // solo lo anota él
  await dose(a.id, p, 2, '2026-05-01'); await dose(b.id, q, 1, '2026-05-01');
  const see = async (who, pl, day) => { const c = { ...ctx, profileId: who }, h = await homeVials(c, [await one(who, pl.id)], await m.list('administrations', who), day), e = h.plan(pl); return { e, s: vialStatus(e, h.admins, day), h }; };
  for (const [who, pl] of [[a.id, p], [b.id, q]]) { const { e, s } = await see(who, pl, '2026-05-02'); assert.deepEqual([e._shared, e._need, s.used, s.left, s.doses], [true, 3, 3, 12, 2]); assert.deepEqual(e._sealed.map((x) => [x.mg, x.n]), [[15, 1], [30, 8]]); }
  for (const d of ['08', '15', '22']) { await dose(a.id, p, 2, `2026-05-${d}`); await dose(b.id, q, 1.5, `2026-05-${d}`); }
  const { e, s, h } = await see(a.id, p, '2026-05-23'); assert.equal(s.left, 1.5);
  assert.match(vialBox(e, p.phases[0], h.admins, '2026-05-23'), /No llega para otra toma/);
  const eva = await see(b.id, q, '2026-05-23'); assert.match(vialBox(eva.e, q.phases[0], eva.h.admins, '2026-05-23'), /No llega para la próxima vez de todos \(3\u00a0mg\)/);
  await putStock(ctx, { n: {}, share: { retatrutida: false }, set: '2026-05-01' }); // cada uno el suyo
  assert.equal((await see(a.id, p, '2026-05-02')).s.left, 7); assert.equal((await see(b.id, q, '2026-05-02')).e.vial, null); assert.equal((await sharersOf(ctx, p, '2026-05-04')).length, 0);
});
test('existencias: se descuenta al preparar, se corrige al cambiar los mg, y el enlace trae lo que hay', async () => {
  const { putStock, getStock, takeVial, parseStockLink, sealedOf } = await import('../js/stock.js'); const { stockLife, vialList } = await import('../js/viales.js');
  const { m, a, p, ctx } = await two();
  assert.equal(await takeVial(ctx, 'retatrutida', 15), null, 'sin existencias anotadas no hace nada');
  await putStock(ctx, { n: { reta15: 2, reta30: 8 }, share: {}, def: true, set: '2026-05-01' });
  await takeVial(ctx, 'retatrutida', 15); assert.deepEqual((await getStock(ctx)).n, { reta15: 1, reta30: 8 });
  await takeVial(ctx, 'retatrutida', 30, { back: 15 }); assert.deepEqual((await getStock(ctx)).n, { reta15: 2, reta30: 7 });
  await takeVial(ctx, 'retatrutida', 30, { back: 30 }); assert.deepEqual((await getStock(ctx)).n, { reta15: 2, reta30: 7 });
  await takeVial(ctx, 'retatrutida', 99); assert.deepEqual((await getStock(ctx)).n, { reta15: 2, reta30: 7 });
  assert.deepEqual(sealedOf(await getStock(ctx), await m.products(), 'retatrutida').map((x) => [x.mg, x.n]), [[15, 2], [30, 7]]);
  assert.deepEqual(parseStockLink({ v: 'reta15.2_reta30.8_malo_x.y', p: 'pt-141_kisspeptin-10' }), { n: { reta15: 2, reta30: 8 }, own: ['pt-141', 'kisspeptin-10'] }); assert.equal(parseStockLink({}), null);
  const g = (await vialList(ctx)).find((x) => x.key === 'retatrutida'); assert.equal(g.sel.id, 'reta15', 'primero el de menos mg'); assert.equal(g.plan.id, p.id);
  const u = stockLife(g, 28); assert.deepEqual([u.per, u.every, u.n, u.weeks, u.waste], [3, 7, 45, 45, [{ mg: 30, left: 15 }]]);
});
test('agua: si el vial anterior tenía otra escala buena, se repite; y se avisa si cambia', async () => {
  const { pickWater, ruleText } = await import('../js/vial.js'); const d = [2, 4, 6].map((amount) => ({ amount, unit: 'mg' }));
  assert.equal(pickWater(30, d).ml, 1.5, 'sin vial anterior'); assert.equal(pickWater(30, d, 10).ml, 3, 'misma escala que 15 mg con 1,5 ml'); assert.equal(pickWater(30, d, 7.5).ml, 1.5, 'esa escala no cae en raya');
  assert.equal(ruleText(10), '10\u00a0UI = 1\u00a0mg'); assert.equal(ruleText(7.5), '');
});

test('viales: se abre antes el que menos se desperdicia, y al subir la cantidad cambia; la copia de seguridad guarda el recuento', async () => {
  const { bestSealed } = await import('../js/vial.js'); const { putStock, getStock } = await import('../js/stock.js');
  const list = [{ id: 'a', mg: 15, n: 2 }, { id: 'b', mg: 30, n: 8 }], d = (...x) => x.map((mg) => ({ mg, every: 7 }));
  assert.equal(bestSealed(list, d(2, 1), 28).mg, 15); assert.equal(bestSealed(list, d(4, 2), 28).mg, 30); assert.equal(bestSealed(list, d(6, 4), 28).mg, 30); assert.equal(bestSealed(list, d(20), 28).mg, 30, 'en 15 mg no cabe una toma'); assert.equal(bestSealed([], d(1), 28), null); assert.equal(bestSealed(list, [{ mg: 2, every: null }], 28).mg, 15);
  const { m, ctx } = await two(); await putStock(ctx, { n: { reta15: 2 }, share: { retatrutida: true }, def: true, set: '2026-05-01' });
  const copy = JSON.parse(JSON.stringify(await m.exportJSON())), n = new Model(new MemoryStore()); await n.importJSON(copy); assert.deepEqual((await getStock({ store: n.store })).n, { reta15: 2 });
  await putStock({ store: n.store }, { n: { reta15: 1 }, share: {}, def: true, set: '2026-05-02' }); await n.importJSON(copy); assert.deepEqual((await getStock({ store: n.store })).n, { reta15: 1 }, 'no pisa el de ahora');
});

test('no caben 3 ml: la otra opción, se recuerda por presentación y avisa de la regla', async () => {
  const { pickWater, fitOptions, chooseWater, rankWater, homeVials, vialBox } = await import('../js/vial.js'); const { vialList, bestWater } = await import('../js/viales.js'); const { putStock } = await import('../js/stock.js');
  const d = [1, 2, 2.5, 3, 4, 6].map((amount) => ({ amount, unit: 'mg' })), o = fitOptions(30, d);
  assert.deepEqual([o.full.ml, o.full.conc, o.low.ml, o.low.conc, o.low.miss], [3, 10, 1.5, 20, 1]); assert.equal(fitOptions(15, d), null, 'en 15 mg no hace falta elegir');
  assert.equal(pickWater(30, d, null, 2.5).ml, 1.5); assert.equal(pickWater(30, d, 10, 2.5).ml, 1.5, 'aunque el anterior fuera de 10 mg/ml'); assert.ok(rankWater(30, d, 2.5).every((x) => x.ml <= 2.5));
  // Tras un vial con 1,5 ml (20 mg/ml) se puede volver a 3 ml.
  const e = d.filter((x) => x.amount !== 2.5); assert.equal(chooseWater(30, e, 20).ml, 1.5); assert.equal(fitOptions(30, e, 20).full.ml, 3); assert.equal(chooseWater(30, e, 20, 3).ml, 3); assert.equal(chooseWater(30, e, 10, 2.5).ml, 1.5);
  const { m, a, p, ctx, one } = await two(), g = async () => (await vialList(ctx)).find((x) => x.key === 'retatrutida');
  const now = await g(); now.rows = d; assert.equal(bestWater(now, 30).ml, 3);
  await putStock(ctx, { n: {}, share: {}, max: { reta30: 2.5 }, set: '' }); const low = await g(); low.rows = d; assert.equal(bestWater(low, 30).ml, 1.5); low.sel = low.vials.find((x) => x.id === 'reta15'); assert.equal(bestWater(low, 15).ml, 1.5);
  await m.saveVial(a.id, p.id, { mg: 15, ml: 1.5, days: 28, date: '2026-04-20', time: '20:00' }); await m.saveVial(a.id, p.id, { mg: 30, ml: 1.5, days: 28, date: '2026-05-01', time: '20:00' });
  const see = async (day) => { const h = await homeVials(ctx, [await one(a.id, p.id)], [], day); return vialBox(h.plan(p), p.phases[0], h.admins, day).replaceAll('\u00a0', ' '); };
  for (const day of ['2026-05-01', '2026-05-15']) assert.match(await see(day), /2 mg eran 20 UI; con este son <strong>10 UI/, 'el aviso dura todo el vial');
});
test('vial entero o empezado, y tomas del mismo día anteriores a la hora en que se anotó: se pregunta y se descuentan (o no)', async () => {
  const { homeVials, vialBox, vialStatus, leftLine, answerEarly } = await import('../js/vial.js'); const { putStock } = await import('../js/stock.js');
  globalThis.document ??= { querySelector: () => null, createElement: () => ({ classList: { add() {}, remove() {} }, setAttribute() {}, remove() {} }), body: { append() {} } };
  const { m, a, b, p, q, ctx, dose, one } = await two(), day = '2026-05-02';
  await putStock(ctx, { n: {}, share: { retatrutida: true }, set: '' });
  const see = async () => { const h = await homeVials(ctx, [await one(a.id, p.id)], await m.list('administrations', a.id), day), pl = h.plan(p); return { pl, s: vialStatus(pl, h.admins, day), html: vialBox(pl, p.phases[0], h.admins, day).replaceAll('\u00a0', ' ') }; };
  await dose(a.id, p, 2, '2026-04-30'); await dose(a.id, p, 2, '2026-05-01'); await dose(b.id, q, 1, '2026-05-01');
  await m.saveVial(a.id, p.id, { mg: 15, ml: 1.5, days: 28, date: '2026-05-01', time: '22:05' });
  let x = await see(); assert.equal(x.s.left, 15); assert.equal(x.s.before.length, 2, 'la del día anterior no cuenta');
  assert.match(x.html, /entero, 15 mg<\/strong> \(1,5 ml\), sin tomas registradas/); assert.match(x.html, /hay 2 tomas de antes de la hora del vial \(22:05\): 2 mg a las 21:30 y 1 mg a las 21:30/);
  await m.setVialStart(a.id, p.id); x = await see(); assert.equal(x.s.left, 15); assert.doesNotMatch(x.html, /data-early/, 'con «No» no se vuelve a preguntar');
  await m.saveVial(a.id, p.id, { mg: 15, ml: 1.5, days: 28, date: '2026-05-01', time: '22:05' }, { fix: true }); await m.setVialStart(a.id, p.id, (await see()).s.before[0].time);
  x = await see(); assert.equal(x.s.left, 12); assert.match(x.html, /quedan unos <strong>12 de los 15 mg<\/strong> \(1,2 ml\)/); assert.doesNotMatch(x.html, /data-early/);
  await assert.rejects(m.setVialStart(a.id, p.id, '99'), /Hora/);
  assert.match(leftLine({ mg: 15, ml: 1.5 }, { used: 0, left: 15, conc: 10 }), /entero/);
});
