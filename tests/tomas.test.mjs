// Tomas que quedan en el vial, próximas cantidades y vuelta tras dejar una sustancia. Datos neutros.
import test from 'node:test'; import assert from 'node:assert/strict';
import { Model, phaseFor } from '../js/model.js'; import { MemoryStore } from '../js/store.js';
import { homeVials, vialStatus, nowDose, planPhases } from '../js/vial.js'; import { tomasLeft, tomasShort, tomasList, tomasLine, gapOf, gaps, gapsHTML, upcoming, pins } from '../js/tomas.js';
import { putStock } from '../js/stock.js'; import { calendarEvents } from '../js/ajustes.js';
const ph = (f, t, amount, amountMax, unit, frequency) => ({ fromWeek: f, toWeek: t, amount, amountMax, unit, frequency, note: '' }), nb = (s) => s.replaceAll('\u00a0', ' ');
const FR = 'Viernes a las 21:30', phases = (k) => [ph(1, 4, k, null, 'mg', FR), ph(5, 8, 2 * k, null, 'mg', FR), ph(9, null, 3 * k, null, 'mg', FR)];
const house = async (day, startA = '2026-05-01', startB = startA) => {
  const m = new Model(new MemoryStore(), { now: () => new Date(`${day}T12:30:00`) }), a = await m.createProfile({ name: 'Leo' }), b = await m.createProfile({ name: 'Eva' });
  const p = await m.addPlan(a.id, { mode: 'continuo', start: startA, productId: 'reta15', phases: phases(2) }), q = await m.addPlan(b.id, { mode: 'continuo', start: startB, productId: 'reta15', phases: phases(1) });
  const ctx = { model: m, store: m.store, profileId: a.id }; await putStock(ctx, { n: {}, share: { retatrutida: true }, set: '' });
  const dose = (pid, pl, amount, date) => m.addAdministration(pid, { planId: pl.id, productId: pl.productId, date, time: '21:30', amount, unit: 'mg', status: 'realizado' });
  const left = async (id = p.id, pid = a.id) => { const raw = (await m.list('plans', pid)).find((x) => x.id === id), h = await homeVials(ctx, [raw], await m.list('administrations', pid), day), plan = h.plan(raw), s = vialStatus(plan, h.admins, day); return { plan, s, t: tomasLeft(plan, s, day) }; };
  return { m, a, b, p, q, ctx, dose, left };
};

test('tomas que quedan: por fechas, para todos los que comparten, y para qué día ya no llega', async () => {
  const { m, a, b, p, q, dose, left } = await house('2026-05-02');
  await m.saveVial(a.id, p.id, { mg: 15, ml: 1.5, days: 28, date: '2026-05-01', time: '12:00' }); await dose(a.id, p, 2.5, '2026-05-01'); await dose(b.id, q, 1, '2026-05-01');
  let { s, t, plan } = await left(); assert.equal(s.left, 11.5);
  assert.deepEqual(t.rounds.map((r) => [r.date, r.left]), [['2026-05-08', 8.5], ['2026-05-15', 5.5], ['2026-05-22', 2.5]], 'con 2 + 1 mg por semana');
  await m.setDoseStep(a.id, p.id, '2026-05-08', 2.5); await m.setDoseStep(b.id, q.id, '2026-05-08', 2);
  ({ s, t, plan } = await left()); assert.deepEqual(t.rounds.map((r) => [r.date, r.left]), [['2026-05-08', 7], ['2026-05-15', 2.5]]); assert.deepEqual([t.miss.date, t.miss.need], ['2026-05-22', 4.5]);
  assert.equal(tomasShort(t), '5 dosis (2 de cada uno y 1 más)');
  const html = nb(tomasList(t, plan.vial)); assert.match(html, /<strong>08\/05<\/strong>: tú 2,5 mg \(25 UI\) y Eva 2 mg \(20 UI\) → quedan 7 mg/); assert.match(html, /Para el 22\/05 harían falta 4,5 mg y quedan 2,5: llega para uno de los dos; para el otro, otro vial/);
  assert.match(nb(tomasLine(plan, s, '2026-05-02')), /Llega para <strong>5 dosis \(2 de cada uno y 1 más\)<\/strong>: 08\/05, 15\/05 y 22\/05/);
  await m.setDoseStep(a.id, p.id, '2026-05-15', 3); await m.setDoseStep(b.id, q.id, '2026-05-15', 2.5);
  ({ t } = await left()); assert.deepEqual(t.rounds.map((r) => [r.date, r.left]), [['2026-05-08', 7], ['2026-05-15', 1.5]], 'si suben la segunda semana'); assert.equal(tomasShort(t), '4 dosis (2 de cada uno)', 'con 1,5 mg ya no llega para nadie');
});
test('tomas que quedan: caducidad, toma ya hecha hoy, rango (cuenta la mayor), a demanda y cuando no llega', async () => {
  const { m, a, b, p, q, dose, left } = await house('2026-05-08');
  await m.saveVial(a.id, p.id, { mg: 30, ml: 3, days: 14, date: '2026-05-08', time: '12:00' }); await dose(a.id, p, 2, '2026-05-08');
  let { t } = await left(); assert.deepEqual(t.rounds.map((r) => [r.date, r.items.map((x) => x.name).join()]), [['2026-05-08', 'Eva'], ['2026-05-15', 'tú,Eva'], ['2026-05-22', 'tú,Eva']]); assert.equal(t.miss, null);
  assert.equal(tomasShort(t), '5 dosis (2 tuyas y 3 de Eva)'); assert.match(nb(tomasList(t, { mg: 30, ml: 3 })), /Caduca el 22\/05 y sobran 21 mg/);
  const x = await dose(b.id, q, 26, '2026-05-08'); ({ t } = await left()); assert.equal(tomasShort(t), '1 dosis, no para los dos'); assert.ok(x); await dose(b.id, q, 1.5, '2026-05-08'); ({ t } = await left()); assert.equal(tomasShort(t), 'no llega para la próxima dosis');
  const pt = await m.addPlan(a.id, { mode: 'continuo', start: '2026-05-01', productId: 'pt141', phases: [ph(1, null, 1.75, 2, 'mg', 'A demanda, máximo 2 veces por semana')] });
  await m.saveVial(a.id, pt.id, { mg: 10, ml: 2, days: 28, date: '2026-05-01', time: '10:00' });
  const d = async (mg) => { if (mg) await dose(a.id, pt, mg, '2026-05-02'); return tomasShort((await left(pt.id)).t); };
  assert.equal(await d(2), '4 dosis de 1,75 mg o 2 mg'); assert.equal(await d(2), '3 dosis de 1,75 mg o 2 mg'); assert.equal(await d(0.75), '2 dosis de 2 mg (o 3 de 1,75 mg)');
  const sem = { plan: { ...p, phases: [ph(1, null, 1, 2, 'mg', '1 vez por semana')] }, admins: [{ planId: p.id, status: 'realizado', date: '2026-05-06' }] };
  assert.deepEqual(upcoming(sem, '2026-05-08', '2026-05-22').map((x) => [x.date, x.mg]), [['2026-05-13', 2], ['2026-05-20', 2]], 'sin día fijo: cada 7 días desde la última');
});
test('próximas cantidades: mandan desde su fecha hasta que se cambian, en Hoy, en el calendario y en las marcas; el protocolo sigue a la vista', async () => {
  const { m, a, p } = await house('2026-05-02'); const one = async () => (await m.list('plans', a.id)).find((x) => x.id === p.id);
  await m.setDoseStep(a.id, p.id, '2026-05-08', '2.5'); let x = await one();
  assert.equal(phaseFor(x, '2026-05-07').amount, 2); assert.deepEqual([phaseFor(x, '2026-06-05').amount, phaseFor(x, '2026-06-05').proto.amount], [2.5, 4], 'en la semana 6 sigue la suya');
  assert.equal(nowDose(x, '2026-05-02').mg, 2.5); assert.ok(planPhases(x).some((f) => f.amount === 2.5)); assert.match(JSON.stringify(calendarEvents([x], () => 'Muestra', '2026-05-02')), /2\.5 mg/);
  await m.setDoseStep(a.id, p.id, '2026-05-15', 3); await m.setDoseStep(a.id, p.id, '2026-05-08', 2.25); x = await one(); assert.equal(x.doseSteps.length, 1, 'cambiar un día anterior sustituye a lo posterior');
  await m.setDoseStep(a.id, p.id, '2026-05-15', null); x = await one(); assert.equal(phaseFor(x, '2026-05-15').amount, 2); assert.equal(phaseFor(x, '2026-05-08').amount, 2.25); await m.setDoseStep(a.id, p.id, '2026-05-08', null); assert.deepEqual((await one()).doseSteps, []);
  await assert.rejects(m.setDoseStep(a.id, p.id, '2026-04-01', 2), /posterior/); await assert.rejects(m.setDoseStep(a.id, p.id, '2026-05-08', -1), /no válida/);
});
test('vuelta tras dejarlo: se detecta, se ofrece para los dos y el ciclo nuevo empieza en la semana 1 con sus tomas y su vial', async () => {
  const { m, a, b, p, q, ctx, dose, left } = await house('2026-07-04', '2026-03-06');
  for (const d of ['2026-03-06', '2026-03-13', '2026-05-08']) await dose(a.id, p, 2, d); await dose(b.id, q, 1, '2026-03-06');
  const key = () => 'r', pl = async (pid) => m.list('plans', pid), ad = (pid) => m.list('administrations', pid);
  assert.equal(gapOf(p, (await ad(a.id)).filter((x) => x.date < '2026-04-01'), [p], key, '2026-03-20'), null, 'sin hueco');
  await dose(a.id, p, 2, '2026-07-03'); await dose(b.id, q, 1, '2026-07-03'); await m.saveVial(a.id, p.id, { mg: 15, ml: 1.5, days: 28, date: '2026-07-03', time: '12:00' });
  const gs = await gaps(ctx, '2026-07-04'); assert.equal(gs.length, 1); assert.deepEqual(gs[0].rows.map((r) => [r.name, r.last, r.back, r.week, r.now, r.one]), [['tú', '2026-05-08', '2026-07-03', 18, '6 mg', '2 mg'], ['Eva', '2026-03-06', '2026-07-03', 18, '3 mg', '1 mg']]);
  assert.match(gapsHTML(gs), /Tú: semana 18, <strong>6 mg/);
  await m.setDoseStep(a.id, p.id, '2026-07-10', 2.5);
  const np = await m.startAgain(a.id, p.id, '2026-07-03', '2026-05-08'), nq = await m.startAgain(b.id, q.id, '2026-07-03', '2026-05-08');
  const old = (await pl(a.id)).find((x) => x.id === p.id); assert.ok(old.closed); assert.equal(old.lastDay, '2026-05-08'); assert.equal(old.vial, null);
  assert.equal(np.vial.mg, 15); assert.equal(phaseFor(np, '2026-07-03').week, 1); assert.equal(phaseFor(np, '2026-07-10').amount, 2.5); assert.equal(phaseFor(nq, '2026-07-10').amount, 1);
  assert.deepEqual((await ad(a.id)).map((x) => [x.date, x.planId === np.id]), (await ad(a.id)).map((x) => [x.date, x.date >= '2026-07-03']));
  const { s, t } = await left(np.id); assert.equal(s.left, 12); assert.equal(tomasShort(t), '6 dosis (3 de cada uno)'); assert.deepEqual(await gaps(ctx, '2026-07-04'), [], 'no se vuelve a preguntar');
  assert.equal((await m.agenda(a.id, '2026-07-03')).slots[0].status, 'done');
});
test('vuelta tras dejarlo: si el ciclo viejo ya está aparte, solo se mueve el inicio; con pausa, sin fases o dicho que no, no se pregunta', async () => {
  const { m, a, p, ctx, dose } = await house('2026-07-04', '2026-03-06'); await dose(a.id, p, 2, '2026-05-08'); await m.updatePlan(a.id, p.id, { closed: true, end: '2026-05-08', lastDay: '2026-05-08' });
  const n = await m.addPlan(a.id, { mode: 'continuo', start: '2026-03-06', productId: 'reta15', phases: phases(2) }); await dose(a.id, n, 2, '2026-07-03');
  const g = async () => (await gaps(ctx, '2026-07-04')).flatMap((x) => x.rows).filter((r) => r.name === 'tú'); assert.deepEqual((await g()).map((r) => [r.plan.id, r.last, r.back]), [[n.id, '2026-05-08', '2026-07-03']]);
  await m.updatePlan(a.id, n.id, { noGap: '2026-07-03' }); assert.deepEqual(await g(), []); await m.updatePlan(a.id, n.id, { noGap: '' });
  const x = await m.startAgain(a.id, n.id, '2026-07-03'); assert.equal(x.id, n.id); assert.equal(x.start, '2026-07-03'); assert.equal((await m.list('plans', a.id)).length, 2); assert.deepEqual(await g(), []);
  await assert.rejects(m.startAgain(a.id, n.id, '2026-08-01'), /futuro/);
  const pz = { ...p, id: 'z', closed: false, end: '', lastDay: '', pauses: [{ id: '1', from: '2026-05-09', to: '2026-07-02' }] }, ds = ['2026-05-08', '2026-07-03'].map((date) => ({ planId: 'z', status: 'realizado', date }));
  assert.equal(gapOf(pz, ds, [pz], () => 'r', '2026-07-04'), null); assert.ok(gapOf({ ...pz, pauses: [] }, ds, [pz], () => 'r', '2026-07-04')); assert.equal(gapOf({ ...pz, pauses: [], phases: phases(2).slice(0, 1) }, ds, [pz], () => 'r', '2026-07-04'), null);
});
test('las dosis que quedan bajan con lo registrado por cada uno, sea o no lo del plan', async () => {
  const { m, a, b, p, q, dose, left } = await house('2026-05-08'); await m.setDoseStep(b.id, q.id, '2026-05-01', 2);
  await m.saveVial(a.id, p.id, { mg: 15, ml: 1.5, days: 28, date: '2026-05-01', time: '12:00' }); await dose(a.id, p, 2, '2026-05-01'); await dose(b.id, q, 1.5, '2026-05-01');
  const see = async () => { const { s, t } = await left(); return [s.left, tomasShort(t)]; };
  assert.deepEqual(await see(), [11.5, '5 dosis (2 de cada uno y 1 más)']);
  await dose(a.id, p, 2, '2026-05-08'); assert.deepEqual(await see(), [9.5, '4 dosis (1 tuya, 2 de Eva y 1 más)']);
  const x = await dose(b.id, q, 2, '2026-05-08'); assert.deepEqual(await see(), [7.5, '3 dosis (1 de cada uno y 1 más)']);
  await dose(a.id, p, 4, '2026-05-15'); assert.deepEqual(await see(), [3.5, '1 dosis (1 de Eva)'], 'si se pone más, quedan menos'); assert.ok(x);
});
test('escribir la cantidad que ya marca el plan la fija: no sube sola en la fase siguiente; no borra otras puestas para después', async () => {
  const { m, a, p } = await house('2026-05-02'), one = async () => (await m.list('plans', a.id)).find((x) => x.id === p.id);
  let x = await one(); assert.equal(phaseFor(x, '2026-05-29').amount, 4, 'sin fijar, la semana 5 sube'); assert.ok(pins(x, '2026-05-08', '2'), 'hay que guardarla');
  await m.setDoseStep(a.id, p.id, '2026-05-08', 2); x = await one(); assert.equal(phaseFor(x, '2026-05-29').amount, 2); assert.equal(pins(x, '2026-05-15', '2'), false, 'ya es suya'); assert.ok(pins(x, '2026-05-15', '2.5'));
  for (const [d, n] of [['2026-05-29', 2.5], ['2026-06-05', 3], ['2026-06-12', 3.5], ['2026-06-19', 4]]) await m.setDoseStep(a.id, p.id, d, n);
  x = await one(); assert.deepEqual(['2026-05-22', '2026-05-29', '2026-06-05', '2026-06-12', '2026-06-19', '2026-07-03'].map((d) => phaseFor(x, d).amount), [2, 2.5, 3, 3.5, 4, 4]);
  assert.equal(pins(x, '2026-05-08', '2'), false, 'guardar sin tocar no borra las siguientes');
  const y = { ...x, doseSteps: [{ from: '2026-05-29', amount: 2.5 }] }; assert.equal(pins(y, '2026-05-08', '2'), false);
});
