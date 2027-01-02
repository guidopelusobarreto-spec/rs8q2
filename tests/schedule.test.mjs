import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrequency, scheduleText, buildAgenda, adherence, slotsOn, scheduleFor } from '../js/schedule.js';

const P = (t) => parseFrequency(t);
test('frecuencias del protocolo: lectura del texto literal', () => {
  assert.equal(P('1 vez por semana (SC)').kind, 'weekly');
  assert.deepEqual(P('3 veces por semana (lunes, miércoles y viernes, SC)').days, [1, 3, 5]);
  const pt = P('Dosis única 2 a 4 horas antes del encuentro; máximo 1 o 2 veces por semana');
  assert.equal(pt.kind, 'demand'); assert.equal(pt.maxPerWeek, 2);
  const bpc = P('2 veces al día (mañana y noche, SC)');
  assert.equal(bpc.kind, 'daily'); assert.equal(bpc.perDay, 2); assert.deepEqual(bpc.moments, ['manana', 'noche']);
  assert.match(P('2 veces por semana (ej. lunes y jueves, SC)').notes.join(), /ejemplo/);
  assert.deepEqual(P('1 vez al día a las 17:00, en 500 ml de agua').times, ['17:00']);
  assert.deepEqual(P('1 vez al día a las 5:00 p.m.').times, ['17:00']);
  const tesa = P('1 vez al día por la noche, 5 días activos y 2 de descanso (SC)');
  assert.equal(tesa.kind, 'weekly'); assert.equal(tesa.perWeek, 5);
  const ci = P('1 vez al día, en 300 ml de agua, 45-60 min antes del entrenamiento o actividad; días de descanso por la mañana');
  assert.equal(ci.kind, 'daily'); assert.deepEqual(ci.moments, []);
  assert.deepEqual(P('3 veces por semana (L-M-V, SC matutina o pre-ejercicio)').days, [1, 3, 5]);
  assert.equal(P('1 aplicación tópica al día por la noche sobre el cuero cabelludo limpio').kind, 'daily');
  assert.equal(P('Toma única 2 horas antes de la actividad sexual').kind, 'demand');
  assert.equal(P('Diaria, por la noche').moments[0], 'noche');
  assert.equal(P('cada 3 días').everyN, 3);
  assert.equal(P('algo raro').kind, 'unknown');
  assert.equal(P('').kind, 'unknown');
  assert.equal(scheduleText(P('Lunes, miércoles y viernes (SC)')), 'lunes, miércoles y viernes');
});

const plan = (id, phases, extra = {}) => ({ id, name: id, start: '2026-10-19', duration: 4, durationUnit: 'semanas', phases, ...extra }); // lunes
const F = (a, b, amount, unit, frequency) => ({ fromWeek: a, toWeek: b, amount, amountMax: null, unit, frequency, note: '' });
test('agenda del día: tomas fijas, cupo semanal, a demanda y estado', () => {
  const bpc = plan('bpc', [F(1, 4, 1, 'u', '2 veces al día (mañana y noche)')]);
  const reta = plan('reta', [F(1, 2, 1, 'u', '1 vez por semana (SC)'), F(3, 4, 2, 'u', '1 vez por semana (SC)')]);
  const kiss = plan('kiss', [F(1, 4, 1, 'u', 'Lunes, miércoles y viernes (SC)')]);
  const pt = plan('pt', [F(1, null, 1, 'u', 'Dosis única antes del encuentro; máximo 2 veces por semana')]);
  const raro = plan('raro', [F(1, 4, 1, 'u', 'cuando toque')]);
  const admins = [{ planId: 'bpc', date: '2026-10-21', time: '08:10', status: 'realizado' }, { planId: 'reta', date: '2026-10-20', time: '09:00', status: 'realizado' }];
  const a = buildAgenda({ plans: [bpc, reta, kiss, pt, raro], admins, date: '2026-10-21' }); // miércoles, semana 1
  assert.deepEqual(a.slots.map((s) => [s.plan.id, s.status]), [['bpc', 'done'], ['bpc', 'pending'], ['kiss', 'pending']]);
  assert.equal(a.weekly[0].count, 1); assert.equal(a.weekly[0].needed, 1);
  assert.equal(a.demand[0].plan.id, 'pt'); assert.equal(a.unknown[0].plan.id, 'raro');
  assert.equal(buildAgenda({ plans: [kiss], admins: [], date: '2026-10-22' }).slots.length, 0); // jueves
  assert.equal(buildAgenda({ plans: [reta], admins: [], date: '2026-11-05' }).weekly[0].phase.amount, 2); // semana 3
  assert.equal(buildAgenda({ plans: [bpc], admins: [], date: '2026-11-16' }).slots.length, 0); // tras el fin
  assert.equal(buildAgenda({ plans: [{ ...bpc, closed: true }], admins: [], date: '2026-10-21' }).slots.length, 0);
  // corrección del usuario: manda sobre la lectura automática
  const fixed = { ...raro, freqOverrides: { 'cuando toque': { kind: 'days', days: [3], perDay: 1 } } };
  assert.equal(scheduleFor(fixed, fixed.phases[0]).overridden, true);
  assert.equal(slotsOn(fixed, '2026-10-21').length, 1);
});
test('cumplimiento: tomas hechas frente a previstas', () => {
  const crea = plan('crea', [F(1, 4, 1, 'u', 'Diaria')]);
  const admins = ['2026-10-19', '2026-10-20', '2026-10-20'].map((date) => ({ planId: 'crea', date, time: '09:00', status: 'realizado' }));
  assert.deepEqual(adherence(crea, admins, '2026-10-21'), { expected: 3, done: 2, pct: 67 });
  const reta = plan('reta', [F(1, 4, 1, 'u', '1 vez por semana')]);
  assert.deepEqual(adherence(reta, [{ planId: 'reta', date: '2026-10-22', time: '09:00', status: 'realizado' }], '2026-11-02'), { expected: 2, done: 1, pct: 50 });
});

test('tarjeta hecha: cantidad real y «hoy» solo si se mira hoy', async () => {
  const { realAmount, doneWhen, amountText } = await import('../js/schedule.js');
  const ph = { amount: 1, amountMax: 2, unit: 'mg' };
  assert.equal(amountText(ph), '1–2 mg');
  assert.equal(realAmount({ amount: 1, unit: 'mg' }, ph), '1 mg');
  assert.equal(realAmount({ amount: '1.5' }, ph), '1,5 mg', 'sin unidad: la del plan');
  assert.equal(realAmount({ amount: null }, ph), '');
  assert.equal(doneWhen('2026-09-18', '2026-11-18'), '');
  assert.equal(doneWhen('2026-11-18', '2026-11-18'), 'hoy ');
});

test('corregir frecuencia: las fases siguientes que se leen igual se corrigen juntas', async () => {
  const { sameReadingTexts } = await import('../js/schedule.js');
  const plan = { phases: [
    { fromWeek: 1, toWeek: 4, frequency: '1 vez por semana (subcutánea)' }, { fromWeek: 5, toWeek: 12, frequency: '1 vez por semana' },
    { fromWeek: 13, toWeek: 24, frequency: '1 vez por semana' }, { fromWeek: 25, toWeek: null, frequency: '1 inyección cada 10 a 14 días' }] };
  assert.deepEqual(sameReadingTexts(plan, plan.phases[0]), ['1 vez por semana (subcutánea)', '1 vez por semana']);
  assert.deepEqual(sameReadingTexts(plan, plan.phases[1]), ['1 vez por semana'], 'las anteriores no se tocan');
  assert.deepEqual(sameReadingTexts(plan, plan.phases[3]), ['1 inyección cada 10 a 14 días']);
});
test('coma decimal en pantalla, pero el calendario conserva el texto con punto (no obliga a reenviar lo ya enviado)', async () => {
  const { calendarEvents } = await import('../js/ajustes.js'); const { amountText } = await import('../js/schedule.js');
  const p = { id: 'x1', profileId: 'p', name: 'Muestra', substance: 'Muestra', mode: 'continuo', status: 'activo', start: '2026-05-01', phases: [{ fromWeek: 1, toWeek: null, amount: 1.25, amountMax: null, unit: 'mg', frequency: 'Cada día a las 09:00' }] };
  assert.equal(amountText(p.phases[0]), '1,25 mg'); assert.equal(amountText({ amount: 1.75, amountMax: 2, unit: 'mg' }), '1,75–2 mg');
  const ev = JSON.stringify(calendarEvents([p], () => 'Muestra', '2026-05-04')); assert.match(ev, /1\.25 mg/); assert.doesNotMatch(ev, /1,25 mg/);
});
