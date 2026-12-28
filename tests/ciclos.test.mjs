// Ciclos con descanso y repetición, avisos de ciclo, pendientes desde «contar desde». Textos neutros inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../js/store.js';
import { Model, parseRest, restWindow, restText, planEnd } from '../js/model.js';
import { missingDoses } from '../js/schedule.js';

const ph = (fromWeek, toWeek, amount, frequency = 'diaria') => ({ fromWeek, toWeek, amount, amountMax: null, unit: 'u', frequency, note: '' });
const mk = async (now) => {
  const m = new Model(new MemoryStore(), { now: () => new Date(now + 'T10:00:00') });
  return { m, a: await m.createProfile({ name: 'Ana' }) };
};

test('descanso leído de tu texto', () => {
  assert.deepEqual(parseRest('Descanso obligatorio de 4 semanas completas sin administrar el compuesto.'), { n: 4, unit: 'semanas' });
  assert.deepEqual(parseRest('Descanso obligatorio de 6 meses; máximo dos veces por año.'), { n: 6, unit: 'meses' });
  assert.deepEqual(parseRest('Descanso de 4 a 6 meses.'), { n: 4, unit: 'meses' });
  assert.equal(parseRest('Mantenimiento prolongado. No requiere PCT.'), null);
  assert.equal(parseRest('PCT obligatorio: Clomifeno a partir de la semana 9 durante 4 semanas.'), null);
  assert.equal(restText({ n: 4, unit: 'semanas' }), '4 semanas');
});

test('ventana de descanso: 6 semanas desde el jueves 12-nov y 4 de descanso', () => {
  const p = { start: '2026-11-12', duration: 6, durationUnit: 'semanas', rest: { n: 4, unit: 'semanas' } };
  assert.deepEqual(restWindow(p, '2026-11-17'), { from: '2026-12-24', to: '2027-01-20', restart: '2027-01-21', days: 28 });
  assert.equal(restWindow({ ...p, rest: null }, '2026-11-17'), null);
  assert.equal(restWindow({ ...p, duration: null }, '2026-11-17'), null);
});

const kiss = (m, a, extra = {}) => m.addPlan(a.id, { mode: 'duracion', name: 'Kiss', start: '2026-11-12', duration: 6, durationUnit: 'semanas', productId: 'kiss10',
  phases: [ph(1, 6, 150, '3 veces por semana (lunes, miércoles y viernes)')], rest: { n: 4, unit: 'semanas' }, repeat: true, ...extra });

test('avisos: último día, descanso, víspera del ciclo nuevo; sin «fecha vencida»', async () => {
  const at = async (d) => { const { m, a } = await mk(d); await kiss(m, a); return (await m.alerts(a.id)).map((x) => x.text).join(' | '); };
  assert.match(await at('2026-12-22'), /Mañana es el último día del ciclo de «Kiss»\. Después, descanso de 4 semanas \(hasta el 20\/01\/2027\)/);
  assert.match(await at('2026-12-23'), /Hoy es el último día del ciclo de «Kiss»\. Descanso del 24\/12\/2026 al 20\/01\/2027/);
  const rest = await at('2026-12-30');
  assert.match(rest, /descanso, día 7 de 28 \(vuelves el 21\/01\/2027\)/);
  assert.doesNotMatch(rest, /vencida/);
  assert.match(await at('2027-01-20'), /Mañana \(21\/01\/2027\) empiezas un nuevo ciclo de «Kiss»/);
});

test('el día de vuelta empieza solo el ciclo siguiente (y no se duplica)', async () => {
  const { m, a } = await mk('2027-01-21');
  const p = await kiss(m, a);
  await m.setFrequency(a.id, p.id, '3 veces por semana (lunes, miércoles y viernes)', { kind: 'days', days: [1, 3, 5], perDay: 1, times: ['21:00'], moments: [] });
  const made = await m.ensureCycles(a.id);
  assert.equal(made.length, 1);
  const np = await m.store.get('plans', made[0]);
  assert.deepEqual([np.start, np.cycleNo, np.name, np.rest.n, np.repeat], ['2027-01-21', 2, 'Kiss · ciclo 2', 4, true]);
  assert.equal(np.freqOverrides['3 veces por semana (lunes, miércoles y viernes)'].times[0], '21:00', 'conserva tu corrección');
  const old = await m.store.get('plans', p.id);
  assert.equal(old.closed, true); assert.equal(old.nextPlanId, np.id);
  assert.equal((await m.ensureCycles(a.id)).length, 0, 'idempotente');
  const ag = await m.agenda(a.id, '2027-01-22'); // viernes
  assert.equal(ag.slots.length, 1);
});

test('sin repetir: no crea ciclo y avisa de que terminó el descanso', async () => {
  const { m, a } = await mk('2027-01-25');
  await kiss(m, a, { repeat: false });
  assert.equal((await m.ensureCycles(a.id)).length, 0);
  assert.match((await m.alerts(a.id)).map((x) => x.text).join('|'), /Tu descanso de «Kiss» terminó; podías empezar el 21\/01\/2027\. Decide en Hoy/);
});

test('calendario: marca el descanso y el ciclo nuevo una sola vez', async () => {
  const { m, a } = await mk('2026-11-17');
  await kiss(m, a);
  const cal = await m.calendar(a.id, '2026-12-20', '2027-01-25');
  assert.ok(cal.some((x) => x.date === '2026-12-24' && /^Descanso: Kiss \(hasta el 20\/01\/2027\)$/.test(x.text)));
  assert.ok(cal.some((x) => x.date === '2027-01-21' && /^Nuevo ciclo: Kiss$/.test(x.text)));
});

test('aplicar desde la biblioteca guarda el descanso de tu texto', async () => {
  const { m, a } = await mk('2026-11-17');
  await m.store.put('templates', { id: 'k', name: 'Kiss', sex: 'hombre', durationUnit: 'semanas', restText: 'Descanso obligatorio de 4 semanas completas.', items: [{ substance: 'Kisspeptin-10', productId: 'kiss10', phases: [ph(1, 6, 150)] }] });
  const [p] = await m.applyTemplate(a.id, 'k', { start: '2026-11-12', duration: 6 });
  assert.deepEqual([p.rest, p.repeat], [{ n: 4, unit: 'semanas' }, false], 'por defecto pregunta antes del ciclo siguiente');
});

test('pendientes: no reclama lo anterior a «contar desde»', () => {
  const p = { id: 'p', productId: 'x', start: '2026-11-01', duration: 4, durationUnit: 'semanas', trackFrom: '2026-11-10', phases: [ph(1, 4, 1)] };
  assert.equal(missingDoses(p, [], '2026-11-12').length, 3);
});

test('preguntar: la víspera propone la fecha; «No seguir» cierra; los planes de la v19 pasan a preguntar', async () => {
  const { m, a } = await mk('2027-01-20');
  const p = await kiss(m, a, { repeat: false });
  assert.match((await m.alerts(a.id)).map((x) => x.text).join('|'), /Mañana termina tu descanso de «Kiss»\. Según tu protocolo puedes empezar un nuevo ciclo el 21\/01\/2027/);
  const np = await m.startNextCycle(a.id, p.id, '2027-01-21');
  assert.deepEqual([np.start, np.cycleNo], ['2027-01-21', 2]);
  await m.stopCycle(a.id, np.id);
  assert.equal((await m.store.get('plans', np.id)).closed, true);
  const { m: m2, a: a2 } = await mk('2026-11-17');
  const old = await kiss(m2, a2, { repeat: true, templateId: 'kiss-h', enteredBy: 'Biblioteca de protocolos' });
  await m2.ensureCycles(a2.id);
  assert.equal((await m2.store.get('plans', old.id)).repeat, false);
});

test('interdiario desde el jueves 12-nov: 12, 14, 16…; una toma reasignada a un día que ya no toca cuenta en su fecha real', async () => {
  const { buildAgenda, slotsOn } = await import('../js/schedule.js');
  const p = { id: 'k', productId: 'kiss10', start: '2026-11-12', duration: 6, durationUnit: 'semanas', phases: [ph(1, 6, 150, '1 vez cada 2 días (interdiario), a las 21:30 (SC)')] };
  assert.deepEqual(['2026-11-12', '2026-11-13', '2026-11-14', '2026-11-22', '2026-12-22', '2026-12-23'].map((d) => slotsOn(p, d).length), [1, 0, 1, 1, 1, 0]);
  const a14 = { id: 'x', planId: 'k', productId: 'kiss10', date: '2026-11-14', time: '21:30', status: 'realizado', forDate: '2026-11-13' };
  assert.equal(buildAgenda({ plans: [p], admins: [a14], date: '2026-11-14' }).slots[0].status, 'done');
});

test('biblioteca nueva: detecta y actualiza el plan en curso conservando tomas e inicio', async () => {
  const { m, a } = await mk('2026-11-17');
  await m.store.put('templates', { id: 'kiss-h', name: 'Kiss', sex: 'hombre', durationUnit: 'semanas', restText: 'Descanso obligatorio de 4 semanas completas.', items: [{ substance: 'Kisspeptin-10', productId: 'kiss10', phases: [ph(1, 6, 150, '3 veces por semana (lunes, miércoles y viernes, SC)')] }] });
  const [p] = await m.applyTemplate(a.id, 'kiss-h', { start: '2026-11-12', duration: 6 });
  const { admin } = await m.addAdministration(a.id, { productId: 'kiss10', planId: p.id, date: '2026-11-12', time: '21:30', amount: 150, unit: 'u', status: 'realizado' });
  assert.equal((await m.libraryChanges()).length, 0);
  await m.store.put('templates', { id: 'kiss-h', name: 'Kiss', sex: 'hombre', durationUnit: 'semanas', restText: 'Descanso obligatorio de 4 semanas completas.', items: [{ substance: 'Kisspeptin-10', productId: 'kiss10', phases: [ph(1, 6, 150, '1 vez cada 2 días (interdiario), a las 21:30 (SC)')] }] });
  const ch = await m.libraryChanges();
  assert.equal(ch.length, 1);
  const u = await m.applyLibraryChange(a.id, p.id, ch[0].phases, ch[0].rest);
  assert.deepEqual([u.start, u.phases[0].frequency], ['2026-11-12', '1 vez cada 2 días (interdiario), a las 21:30 (SC)']);
  assert.equal((await m.store.get('administrations', admin.id)).planId, p.id);
  assert.equal((await m.libraryChanges()).length, 0);
});

test('avisos para el calendario del móvil: tomas interdiarias a las 21:30 y avisos del ciclo', async () => {
  const { calendarEvents } = await import('../js/ajustes.js');
  const { eventsToICS } = await import('../js/notify.js');
  const p = { id: 'k', name: 'Kiss', productId: 'kiss10', start: '2026-11-12', duration: 6, durationUnit: 'semanas', rest: { n: 4, unit: 'semanas' }, phases: [ph(1, 6, 150, '1 vez cada 2 días (interdiario), a las 21:30 (SC)')] };
  const ev = calendarEvents([p], () => 'Kisspeptin-10', '2026-11-17');
  const doses = ev.filter((e) => !/-(ciclo|inicio)-/.test(e.uid));
  assert.equal(doses.length, 18, '18/11 → 22/12, un día sí y uno no');
  assert.equal(doses[0].start.toTimeString().slice(0, 5), '21:00', 'bloque de la hora entera: 21:00 a 22:00');
  assert.equal(doses[0].minutes, 60);
  assert.equal(doses[0].title, '💊 Kisspeptin-10 150 u · 21:30');
  assert.deepEqual(doses[0].alarms, [30]);
  assert.deepEqual(ev.filter((e) => e.uid.includes('ciclo')).map((e) => e.uid.slice(-10)), ['2026-12-22', '2026-12-23', '2027-01-20']);
  const ini = ev.filter((e) => e.uid.includes('-inicio-'));
  assert.deepEqual([ini.length, ini[0].title, ini[0].uid.slice(-10), ini[0].alarms], [1, '▶️ Inicio del ciclo: Kisspeptin-10', '2026-11-12', []], 'el inicio queda anotado; ya pasó: sin alarma');
  assert.ok(ev.filter((e) => /-(ciclo|inicio)-/.test(e.uid)).every((e) => e.start.getHours() === 22), 'avisos del ciclo a las 22:00');
  assert.deepEqual(calendarEvents([p], () => 'K', '2026-11-12').find((e) => e.uid.includes('-inicio-')).alarms, [0], 'el mismo día suena');
  const ics = eventsToICS(ev);
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 22);
  assert.match(ics, /DTSTART:20261118T210000\r\nDTEND:20261118T220000\r\n/, 'hora local sin Z, como Guido PRO; de 21 a 22');
  assert.match(ics, /TRIGGER:P0DT0H30M0S/, 'la alarma suena a las 21:30');
  assert.match(ics, /TRIGGER:-P0DT0H0M0S/, 'avisos del ciclo a las 22:00 en punto');
  assert.match(ics, /CATEGORIES:TOMAS/);
  assert.equal(calendarEvents([{ ...p, closed: true }], () => 'x', '2026-11-17').length, 0);
});

test('Fossify: solo reenvía si algo cambió; lo que ya no toca pasa a PAPELERA (01/01/2000) sin alarma; LAST-MODIFIED creciente', async () => {
  const { syncCalendar } = await import('../js/ajustes.js');
  const { m, a } = await mk('2026-11-17');
  const ctx = { model: m, store: m.store, profileId: a.id };
  const sent = [];
  const deliver = async (ics, base) => { sent.push(ics); return { shared: false, name: base + '.ics' }; };
  const p = await m.addPlan(a.id, { mode: 'duracion', name: 'Kiss', start: '2026-11-12', duration: 6, durationUnit: 'semanas', productId: 'kiss10', phases: [ph(1, 6, 150, '1 vez cada 2 días, a las 21:30')] });
  const r1 = await syncCalendar(ctx, { deliver });
  assert.equal(r1.n, 21, '18 tomas, inicio, víspera y fin');
  assert.equal((await syncCalendar(ctx, { deliver })).changed, false, 'sin cambios no se manda nada');
  const real = m.now; m.now = () => new Date('2026-11-19T10:00:00');
  assert.equal((await syncCalendar(ctx, { deliver })).changed, false, 'que pasen los días no cuenta como cambio');
  m.now = real;
  await m.setFrequency(a.id, p.id, '1 vez cada 2 días, a las 21:30', { kind: 'everyN', everyN: 3, perDay: 1, times: ['21:30'], days: [], moments: [] });
  const r2 = await syncCalendar(ctx, { deliver });
  assert.ok(r2.changed && r2.gone > 0);
  assert.match(sent[1], /SUMMARY:🗑 Libre — 💊 Kiss/);
  assert.match(sent[1], /DTSTART:20000101T000000\r\nDTEND:20000101T001000\r\nSUMMARY:🗑[^\r]*\r\nCATEGORIES:PAPELERA/);
  const lm = sent.map((x) => x.match(/LAST-MODIFIED:(\S+)/)[1]);
  assert.ok(lm[1] > lm[0], 'marca creciente');
  const borrar = sent[1].split('BEGIN:VEVENT').filter((b) => b.includes('PAPELERA'));
  assert.ok(borrar.every((b) => !b.includes('VALARM')));
});

test('biblioteca v6: Minoxidil tópico (2 al día) y Finasterida 1,25 mg (1 al día), uso continuo; avisos a las 09:00/21:00', { skip: !process.env.LIB_FILE && 'LIB_FILE no indicado' }, async () => {
  const { readFileSync } = await import('node:fs');
  const { calendarEvents } = await import('../js/ajustes.js');
  const { slotsOn } = await import('../js/schedule.js');
  const lib = JSON.parse(readFileSync(process.env.LIB_FILE, 'utf8'));
  if (!lib.templates.some((t) => t.id === 'fina-125')) return;
  const { m, a } = await mk('2026-11-17');
  await m.importLibrary(lib);
  const [mx] = await m.applyTemplate(a.id, 'minox-top', { start: '2026-11-17', duration: '' });
  const [fn] = await m.applyTemplate(a.id, 'fina-125', { start: '2026-11-17', duration: '' });
  for (const p of [mx, fn]) { assert.equal(p.mode, 'continuo'); assert.equal(planEnd(p), null); }
  assert.equal(fn.productId, 'fina5');
  assert.equal(fn.phases[0].amount, 1.25);
  assert.equal(slotsOn(mx, '2027-03-01').length, 2);
  assert.equal(slotsOn(fn, '2027-03-01').length, 1);
  const ev = calendarEvents([mx, fn], (p) => p.substance, '2026-11-17');
  const day = ev.filter((e) => e.uid.includes('2026-11-18'));
  assert.deepEqual(day.map((e) => e.start.toTimeString().slice(0, 5)), ['09:00', '21:00'], 'misma hora, mismo bloque');
  assert.equal(day[0].title, '💊 Finasterida 1.25 mg · Minoxidil tópico 5 % 1 aplicación · 09:00');
  assert.ok(day.every((e) => e.minutes === 60 && e.alarms.join() === '0'));
  assert.ok(ev.every((e) => e.start < new Date('2026-12-15T00:00:00')), 'sin fin: 4 semanas');
  assert.equal((await m.alerts(a.id)).filter((x) => /pendiente de confirmar/.test(x.text)).length, 0);
});

test('Fossify: «1 vez por semana» sin día no genera avisos hasta fijar el día; luego sí, ese día y a esa hora', async () => {
  const { calendarEvents, phasesWithoutDay } = await import('../js/ajustes.js');
  const { m, a } = await mk('2026-11-18');
  const p = await m.addPlan(a.id, { mode: 'duracion', name: 'Reta', start: '2026-10-16', duration: 24, durationUnit: 'semanas', substance: 'Retatrutida',
    phases: [ph(1, 4, 2, '1 vez por semana (subcutánea)'), ph(5, 12, 4, '1 vez por semana'), ph(13, 24, 6, '1 vez por semana')] });
  assert.ok(calendarEvents([p], undefined, '2026-11-18').every((e) => !e.title.startsWith('💊')), 'sin día fijo no hay avisos de tomas');
  const nd = phasesWithoutDay(p, '2026-11-18');
  assert.deepEqual(nd.weekly, ['1 vez por semana'], 'solo las fases de hoy en adelante');
  await m.setFrequency(a.id, p.id, '1 vez por semana', { kind: 'days', days: [5], perDay: 1, perWeek: null, times: ['20:00'], moments: [] });
  const q = (await m.list('plans', a.id))[0];
  const ev = calendarEvents([q], undefined, '2026-11-18').filter((e) => e.title.startsWith('💊'));
  assert.ok(ev.length >= 12);
  assert.ok(ev.every((e) => e.start.getDay() === 5 && e.start.toTimeString().startsWith('20:00') && e.title.endsWith('· 20:00')));
  assert.equal(ev[0].uid.split('-').slice(-4, -1).join('-'), '2026-11-20');
  assert.deepEqual(phasesWithoutDay(q, '2026-11-18').weekly, ['1 vez por semana'], 'se sigue ofreciendo para poder cambiar el día');
});

test('Fossify: tres sustancias en la misma hora → un solo bloque de 1 hora con una alarma por hora exacta', async () => {
  const { calendarEvents } = await import('../js/ajustes.js');
  const { eventsToICS } = await import('../js/notify.js');
  const mkp = (id, sub, amt, freq) => ({ id, profileId: 'g', substance: sub, start: '2026-11-12', duration: 6, durationUnit: 'semanas', phases: [{ fromWeek: 1, toWeek: 6, amount: amt, unit: 'mg', frequency: freq }] });
  const ps = [mkp('k', 'Kiss', 0.15, '1 vez cada 2 días, a las 21:30'), mkp('f', 'Fina', 1.25, '1 vez al día a las 21:30'), mkp('r', 'Reta', 2.5, '1 vez por semana, viernes a las 21:00')];
  const ev = calendarEvents(ps, (p) => p.substance, '2026-11-18');
  const fri = ev.filter((e) => e.uid === 'g-2026-11-20-21');
  assert.equal(fri.length, 1);
  assert.equal(fri[0].title, '💊 Reta 2.5 mg (21:00) · Fina 1.25 mg (21:30) · Kiss 0.15 mg (21:30)');
  assert.deepEqual(fri[0].alarms, [0, 30]);
  const ics = eventsToICS(fri);
  assert.equal((ics.match(/BEGIN:VALARM/g) || []).length, 2);
  assert.match(ics, /DTSTART:20261120T210000\r\nDTEND:20261120T220000/);
  assert.equal(ev.filter((e) => e.uid === 'g-2026-11-19-21')[0].title, '💊 Fina 1.25 mg · 21:30', 'jueves: solo finasterida');
});

test('biblioteca v7: dermastamp semanal los lunes por la noche desde el 30-11, uso continuo, con su ficha 31', { skip: !process.env.LIB_FILE && 'LIB_FILE no indicado' }, async () => {
  const { readFileSync } = await import('node:fs');
  const { calendarEvents, protocolFicha } = await import('../js/ajustes.js');
  const { slotsOn, amountText } = await import('../js/schedule.js');
  const lib = JSON.parse(readFileSync(process.env.LIB_FILE, 'utf8'));
  if (!lib.templates.some((t) => t.id === 'derma-140')) return;
  const { m, a } = await mk('2026-12-01');
  await m.importLibrary(lib);
  const [p] = await m.applyTemplate(a.id, 'derma-140', { start: '2026-11-30', duration: '' });
  assert.equal(p.mode, 'continuo');
  assert.equal(planEnd(p), null);
  assert.equal(p.productId, 'drs140a');
  assert.equal(slotsOn(p, '2026-11-30').length, 1, 'lunes 30-11: primera sesión');
  assert.equal(slotsOn(p, '2026-12-01').length, 0, 'martes: nada');
  assert.equal(slotsOn(p, '2026-12-07').length, 1);
  assert.equal(amountText(slotsOn(p, '2026-12-14')[0].phase), '0.75 mm', 'sesión 3');
  assert.equal(amountText(slotsOn(p, '2026-12-21')[0].phase), '0.75–1 mm', 'desde la sesión 4');
  const ev = calendarEvents([p], () => 'Dermastamp', '2026-12-01');
  assert.ok(ev.length >= 4 && ev.every((e) => e.start.getDay() === 1 && e.start.toTimeString().startsWith('21:00')));
  const f = protocolFicha(await m.libraryInfo(), p, 'hombre');
  assert.ok(f && /31\. Dermastamp/.test(typeof f === 'string' ? f : JSON.stringify(f)));
});

test('empezar de nuevo: el ciclo dejado termina en el último día y el nuevo cuenta desde la semana 1 con la misma frecuencia', async () => {
  const { slotsOn, missingDoses } = await import('../js/schedule.js');
  const { m, a } = await mk('2026-12-18');
  const text = '1 vez por semana';
  const p = await m.addPlan(a.id, { mode: 'pendiente', name: 'Reta', substance: 'Retatrutida', productId: 'reta15', start: '2026-09-18',
    phases: [ph(1, 4, 2, text), ph(5, 12, 4, text), ph(13, 24, 6, text)] });
  await m.setFrequency(a.id, p.id, text, { kind: 'days', days: [5], perDay: 1, perWeek: null, times: ['21:30'], moments: [] });
  for (const d of ['2026-11-13', '2026-11-20']) await m.addAdministration(a.id, { planId: p.id, date: d, time: '21:30', amount: 4, unit: 'mg', status: 'realizado', productId: 'reta15' });
  await assert.rejects(() => m.restartCycle(a.id, p.id, '2026-11-01', '2026-11-20'), /último día/);
  const np = await m.restartCycle(a.id, p.id, '2027-01-01', '2026-11-20');
  const old = (await m.list('plans', a.id)).find((x) => x.id === p.id);
  assert.ok(old.closed && old.end === '2026-11-20' && old.nextPlanId === np.id);
  assert.match(old.notes, /Interrumpido: último día el 20\/11\/2026; ciclo nuevo desde el 01\/01\/2027/);
  assert.equal(np.cycleNo, 2);
  assert.equal(np.start, '2027-01-01');
  assert.equal(slotsOn(np, '2027-01-01')[0].phase.amount, 2, 'semana 1 de tu protocolo');
  assert.equal(slotsOn(np, '2027-01-01')[0].time, '21:30', 'conserva el viernes a las 21:30');
  assert.equal(slotsOn(np, '2026-12-25').length, 0, 'antes de volver no hay tomas');
  const admins = await m.list('administrations', a.id);
  assert.equal(missingDoses(old, admins, '2026-12-18').filter((x) => x.date > '2026-11-20').length, 0, 'los viernes sin tomar después del último día no cuentan como olvidos');
});

test('resumen de uso: por año y por mes, con el ciclo interrumpido y su duración real', async () => {
  const { m, a } = await mk('2026-12-18');
  const text = '1 vez por semana';
  const p = await m.addPlan(a.id, { mode: 'pendiente', name: 'Reta', substance: 'Retatrutida', productId: 'reta15', start: '2026-09-18', phases: [ph(1, 4, 2, text), ph(5, 12, 4, text)] });
  const fridays = ['2026-09-18', '2026-09-25', '2026-10-02', '2026-10-09', '2026-10-16', '2026-10-23', '2026-10-30', '2026-11-06', '2026-11-13', '2026-11-20'];
  for (const [i, d] of fridays.entries()) await m.addAdministration(a.id, { planId: p.id, date: d, time: '21:30', amount: i < 4 ? 2 : 4, unit: 'mg', status: 'realizado', productId: 'reta15' });
  await m.addAdministration(a.id, { planId: p.id, date: '2026-11-27', time: '21:30', amount: 4, unit: 'mg', status: 'cancelado', productId: 'reta15' });
  await m.restartCycle(a.id, p.id, '2027-01-01', '2026-11-20');
  const y = await m.usageSummary(a.id, { from: '2026-01-01', to: '2026-12-31' });
  const r = y.substances.find((x) => x.name === 'Retatrutida');
  assert.deepEqual([r.doses, r.totals.mg, r.first, r.last, r.days], [10, 32, '2026-09-18', '2026-11-20', 64]);
  assert.deepEqual(Object.fromEntries(Object.entries(r.months).map(([k, v]) => [k, [v.doses, v.totals.mg]])), { '2026-09': [2, 4], '2026-10': [5, 16], '2026-11': [3, 12] });
  assert.equal(y.cycles.length, 1, 'el ciclo 2 aún no ha empezado');
  assert.deepEqual([y.cycles[0].start, y.cycles[0].end, y.cycles[0].days, y.cycles[0].interrupted, y.cycles[0].doses], ['2026-09-18', '2026-11-20', 64, true, 10]);
  const nov = await m.usageSummary(a.id, { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual([nov.substances[0].doses, nov.substances[0].totals.mg, nov.substances[0].days], [3, 12, 15]);
  const dic = await m.usageSummary(a.id, { from: '2026-12-01', to: '2026-12-31' });
  assert.equal(dic.substances.length, 0);
  assert.equal(dic.cycles.length, 0, 'terminado el 20-11: no sale en diciembre');
});

test('ciclo cerrado con último día: los días hasta ese día se ven como antes; después, nada; sin avisos de pendientes', async () => {
  const { buildAgenda, slotsOn } = await import('../js/schedule.js');
  const { pendingDoses } = await import('../js/ajustes.js');
  const { m, a } = await mk('2026-12-18');
  const text = '1 vez por semana';
  const p = await m.addPlan(a.id, { mode: 'pendiente', name: 'Reta', substance: 'Retatrutida', productId: 'reta15', start: '2026-09-18', phases: [ph(1, 4, 2, text), ph(5, 12, 4, text)] });
  await m.setFrequency(a.id, p.id, text, { kind: 'days', days: [5], perDay: 1, perWeek: null, times: ['21:30'], moments: [] });
  await m.addAdministration(a.id, { planId: p.id, date: '2026-10-09', time: '21:30', amount: 2, unit: 'mg', status: 'realizado', productId: 'reta15' });
  await m.restartCycle(a.id, p.id, '2027-01-01', '2026-11-20');
  const [plans, admins] = [await m.list('plans', a.id), await m.list('administrations', a.id)];
  const old = plans.find((x) => x.id === p.id);
  const ag = buildAgenda({ plans, admins, date: '2026-10-09' });
  assert.equal(ag.slots.filter((s) => s.plan.id === p.id && s.status === 'done').length, 1, 'el 9-oct se ve hecho, como antes');
  assert.equal(slotsOn(old, '2026-11-20').length, 1, 'el último día aún cuenta');
  assert.equal(slotsOn(old, '2026-11-27').length, 0, 'después del último día, nada');
  assert.equal(buildAgenda({ plans, admins, date: '2026-12-18' }).slots.length, 0);
  assert.equal((await pendingDoses({ model: m, profileId: a.id }, plans, '2026-12-17', '2026-09-01')).length, 0, 'un ciclo cerrado no pide registrar olvidos');
  const sw = await m.addPlan(a.id, { mode: 'pendiente', name: 'Sustituido', substance: 'Creatina', productId: 'crea500', start: '2026-09-18', phases: [ph(1, null, 5, '1 vez al día')] });
  await m.closePlan(a.id, sw.id, true);
  assert.equal(slotsOn((await m.list('plans', a.id)).find((x) => x.id === sw.id), '2026-10-09').length, 0, 'cerrado sin último día: no se muestra');
  await m.closePlan(a.id, sw.id, true, '2026-10-31');
  const sw2 = (await m.list('plans', a.id)).find((x) => x.id === sw.id);
  assert.deepEqual([slotsOn(sw2, '2026-10-31').length, slotsOn(sw2, '2026-11-01').length], [1, 0], '«Cerrar plan» con último día: se ve hasta ese día');
  await m.closePlan(a.id, sw.id, false);
  assert.equal(slotsOn((await m.list('plans', a.id)).find((x) => x.id === sw.id), '2026-12-18').length, 1, 'al reabrir vuelve a contar');
});

test('v29: un ciclo cerrado con «Empezar de nuevo» en la v27–v28 (solo fin) recupera su último día', async () => {
  const { slotsOn } = await import('../js/schedule.js');
  const { m, a } = await mk('2026-12-18');
  const p = await m.addPlan(a.id, { mode: 'pendiente', name: 'Reta', substance: 'Retatrutida', productId: 'reta15', start: '2026-09-18', phases: [ph(1, 12, 2, '1 vez por semana, los viernes')] });
  const np = await m.addPlan(a.id, { mode: 'pendiente', name: 'Reta · ciclo 2', substance: 'Retatrutida', productId: 'reta15', start: '2027-01-01', phases: [ph(1, 12, 2, '1 vez por semana, los viernes')] });
  await m.store.put('plans', { ...(await m.store.get('plans', p.id)), closed: true, end: '2026-11-20', nextPlanId: np.id, notes: 'Interrumpido: último día el 20/11/2026; ciclo nuevo desde el 01/01/2027' });
  await m.agenda(a.id, '2026-10-09');
  const old = await m.store.get('plans', p.id);
  assert.equal(old.lastDay, '2026-11-20');
  assert.deepEqual([slotsOn(old, '2026-11-20').length, slotsOn(old, '2026-11-27').length], [1, 0]);
});

test('ciclo cerrado: los «omitido» posteriores al último día no salen en el calendario y su recordatorio termina ese día (pasa al ciclo nuevo)', async () => {
  const { occurrences } = await import('../js/model.js');
  const { m, a } = await mk('2026-12-18');
  const text = '1 vez por semana';
  const p = await m.addPlan(a.id, { mode: 'pendiente', name: 'Reta', substance: 'Retatrutida', productId: 'reta15', start: '2026-09-18', phases: [ph(1, 12, 2, text)] });
  const r = await m.addReminder(a.id, { label: 'Dosis de retatruida', planId: p.id, times: ['21:30'], days: [5], startDate: '2026-09-18' });
  const other = await m.addReminder(a.id, { label: 'Agua', times: ['10:00'], startDate: '2026-09-18' });
  for (const [d, st] of [['2026-11-13', 'omitido'], ['2026-11-27', 'omitido'], ['2026-12-04', 'omitido']]) await m.addAdministration(a.id, { planId: p.id, date: d, time: '21:00', status: st, productId: 'reta15' });
  const np = await m.restartCycle(a.id, p.id, '2027-01-01', '2026-11-20');
  const cal = await m.calendar(a.id, '2026-11-01', '2026-12-31');
  const regs = cal.filter((x) => x.type === 'registro').map((x) => x.date);
  assert.deepEqual(regs, ['2026-11-13'], 'solo el omitido dentro del ciclo');
  const rems = await m.list('reminders', a.id);
  const old = rems.find((x) => x.id === r.id), copy = rems.find((x) => x.id !== r.id && x.label === 'Dosis de retatruida');
  assert.equal(old.endDate, '2026-11-20');
  assert.ok(copy && copy.planId === np.id && copy.startDate === '2027-01-01' && copy.endDate === '');
  assert.equal(rems.find((x) => x.id === other.id).endDate, '', 'los recordatorios de otras cosas no se tocan');
  const occ = rems.flatMap((x) => occurrences(x, '2026-11-21', '2027-01-08')).filter((o) => o.reminder.label === 'Dosis de retatruida').map((o) => o.date);
  assert.deepEqual(occ, ['2027-01-01', '2027-01-08']);
});

test('v30: recordatorios de un ciclo ya cerrado con «Empezar de nuevo» antes de esta versión (una sola vez)', async () => {
  const { m, a } = await mk('2026-12-18');
  const p = await m.addPlan(a.id, { mode: 'pendiente', name: 'Reta', substance: 'Retatrutida', productId: 'reta15', start: '2026-09-18', phases: [ph(1, 12, 2, '1 vez por semana')] });
  const np = await m.addPlan(a.id, { mode: 'pendiente', name: 'Reta · ciclo 2', substance: 'Retatrutida', productId: 'reta15', start: '2027-01-01', phases: [ph(1, 12, 2, '1 vez por semana')] });
  await m.store.put('plans', { ...(await m.store.get('plans', p.id)), closed: true, end: '2026-11-20', lastDay: '2026-11-20', nextPlanId: np.id });
  await m.addReminder(a.id, { label: 'Dosis', productId: 'reta15', times: ['21:30'], days: [5], startDate: '2026-09-18' });
  await m.agenda(a.id);
  await m.agenda(a.id);
  const rems = await m.list('reminders', a.id);
  assert.equal(rems.length, 2);
  assert.deepEqual(rems.map((x) => [x.startDate, x.endDate]).sort(), [['2026-09-18', '2026-11-20'], ['2027-01-01', '']]);
});

test('Kisspeptin: corregir cantidades registradas, terminar el ciclo antes y ciclo siguiente de 6 semanas con 200 mcg', async () => {
  const { slotsOn } = await import('../js/schedule.js');
  const { m, a } = await mk('2026-12-20');
  const p = await m.addPlan(a.id, { mode: 'duracion', name: 'Kiss', start: '2026-11-12', duration: 6, durationUnit: 'semanas', productId: 'kiss10', substance: 'Kisspeptin-10',
    rest: { n: 4, unit: 'semanas' }, repeat: false, phases: [ph(1, 6, 150, '1 vez cada 2 días, a las 21:30')] });
  const ids = [];
  for (const d of ['2026-11-12', '2026-11-14', '2026-11-16', '2026-11-18']) ids.push((await m.addAdministration(a.id, { planId: p.id, productId: 'kiss10', date: d, time: '21:30', amount: 150, unit: 'mcg', status: 'realizado' })).admin.id);
  assert.equal(await m.correctAmounts(a.id, ids.slice(2), '200'), 2);
  assert.deepEqual((await m.list('administrations', a.id)).sort((x, y) => x.date.localeCompare(y.date)).map((x) => x.amount), [150, 150, 200, 200]);
  await assert.rejects(() => m.correctAmounts(a.id, ids, '0'), /Cantidad no válida/);
  await m.adjustPhase(a.id, p.id, { fromWeek: 1, amount: 200 });
  await assert.rejects(() => m.finishCycle(a.id, p.id, '2026-12-21'), /entre el inicio del ciclo y hoy/);
  await m.finishCycle(a.id, p.id, '2026-12-19');
  const q = (await m.list('plans', a.id)).find((x) => x.id === p.id);
  assert.equal(planEnd(q), '2026-12-19');
  assert.match(q.notes, /Ciclo terminado el 19\/12\/2026 \(previsto: 23\/12\/2026\)/);
  const rw = restWindow(q, '2026-12-20');
  assert.deepEqual([rw.from, rw.to, rw.restart], ['2026-12-20', '2027-01-16', '2027-01-17']);
  assert.equal(slotsOn(q, '2026-12-20').length, 0, 'después del último día no hay tomas');
  const np = await m.startNextCycle(a.id, p.id, '2027-01-17');
  assert.equal(np.end, '');
  assert.equal(planEnd(np), '2027-02-27', '6 semanas, como tu protocolo');
  assert.equal(np.phases[0].amount, 200);
  assert.doesNotMatch(np.notes || '', /Ciclo terminado/);
  assert.equal(slotsOn(np, '2027-01-17')[0].phase.amount, 200);
});
