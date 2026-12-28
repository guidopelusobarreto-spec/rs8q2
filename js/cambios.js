// Cambios preparados que vienen dentro de un archivo de biblioteca («cambios»): se enseñan con el antes y el después,
// la persona marca lo que quiere y solo entonces se aplican. Volver a cargar el archivo no repite lo ya hecho.
import { esc, opt, field, dialog, toast, fmtDate, fmtNum } from './ui.js';
import { planEnd, restWindow } from './model.js';
import { belongsTo, when, amountText } from './schedule.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DONE = ['realizado', 'retrasado'];
const key = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[\s(—+]/)[0];
export const validCambios = (list) => (Array.isArray(list) ? list : []).filter((c) => (c?.tipo === 'ciclo' && c.sustancia && ISO.test(c.fin || ''))
  || (c?.tipo === 'aplicar' && c.plantilla && ISO.test(c.inicio || '')));

// Qué falta por hacer de cada cambio para una persona.
export async function previewCambios(m, cambios, pid) {
  const plans = await m.list('plans', pid), admins = await m.list('administrations', pid), products = await m.products(), labels = await m.planLabels(plans);
  const subs = (p) => key(p.substance || products.find((x) => x.id === p.productId)?.substance);
  const out = [];
  for (const [i, c] of validCambios(cambios).entries()) {
    if (c.tipo === 'ciclo') {
      const p = plans.filter((x) => subs(x) === key(c.sustancia) && x.start <= c.fin && !x.nextPlanId).sort((a, b) => Number(!!a.closed) - Number(!!b.closed) || b.start.localeCompare(a.start))[0];
      if (!p) { out.push({ i, c, missing: true }); continue; }
      const recs = admins.filter((a) => DONE.includes(a.status) && belongsTo(a, p)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      const same = (u) => String(u || '').toLowerCase() === String(c.unidad || '').toLowerCase(), single = (p.phases || []).length === 1 ? p.phases[0] : null;
      out.push({ i, c, plan: p, label: labels.get(p.id) || p.name, end: planEnd(p), endPending: p.end !== c.fin,
        fix: c.cantidad ? recs.filter((a) => (!c.desde || when(a) >= c.desde) && a.date <= c.fin && same(a.unit) && Number(a.amount) !== Number(c.cantidad)) : [],
        planAmount: c.plan && c.cantidad && single && same(single.unit) && (Number(single.amount) !== Number(c.cantidad) || single.amountMax != null) ? single : null,
        late: recs.filter((a) => a.date > c.fin) });
    } else {
      const t = await m.store.get('templates', c.plantilla);
      if (!t || t.blocked) { out.push({ i, c, missing: true }); continue; }
      const open = plans.filter((x) => !x.closed);
      out.push({ i, c, tpl: t, done: open.some((x) => x.templateId === t.id), others: open.filter((x) => x.templateId !== t.id && t.items.some((it) => key(it.substance) === subs(x))).map((x) => ({ id: x.id, label: labels.get(x.id) || x.name, last: admins.filter((a) => DONE.includes(a.status) && belongsTo(a, x)).map((a) => a.date).sort().pop() || '' })) });
    }
  }
  return out;
}
const pendingOf = (x) => !x.missing && (x.tpl ? !x.done : x.endPending || x.fix.length > 0 || !!x.planAmount);

function html(list) {
  const box = (n, v, t) => `<label class="check"><input type="checkbox" name="${n}" value="${esc(v)}" data-multi checked><span>${t}</span></label>`;
  return list.map((x) => {
    if (x.missing) return `<div class="card"><p><strong>${esc(x.c.sustancia || x.c.plantilla)}</strong>: esta persona no tiene ese plan o ese protocolo.</p></div>`;
    if (!pendingOf(x)) return `<div class="card"><p><strong>${esc(x.label || x.tpl.name)}</strong>: ya está hecho.</p></div>`;
    if (x.tpl) return `<div class="card"><h3 style="margin-top:0">Plan nuevo</h3>${box('new', x.i, `<strong>${esc(x.tpl.name)}</strong><br><span class="small">${x.tpl.items.map((it) => it.phases.map((f) => `${esc(amountText(f))} · ${esc(f.frequency)}`).join('<br>')).join('<br>')}<br>Desde el ${esc(fmtDate(x.c.inicio))}</span>`)}
      ${x.others.map((o) => box('shut', `${x.i}|${o.id}`, `Cerrar tu plan anterior «${esc(o.label)}» <span class="small">(no se borra)</span>`)).join('')}</div>`;
    const probe = { ...x.plan, end: x.c.fin }, rw = restWindow(probe, x.c.fin);
    return `<div class="card"><h3 style="margin-top:0">${esc(x.label)}</h3>
      ${x.endPending ? box('end', x.i, `Fin del ciclo: ${esc(fmtDate(x.end))} → <strong>${esc(fmtDate(x.c.fin))}</strong>${rw ? `<br><span class="small">Descanso del ${esc(fmtDate(rw.from))} al ${esc(fmtDate(rw.to))}. La app te preguntará si empiezas otro ciclo el ${esc(fmtDate(rw.restart))}.</span>` : ''}`) : ''}
      ${x.planAmount ? box('amt', x.i, `Cantidad del plan: ${esc(amountText(x.planAmount))} → <strong>${esc(fmtNum(x.c.cantidad))} ${esc(x.c.unidad)}</strong><br><span class="small">El ciclo siguiente la copia.</span>`) : ''}
      ${x.fix.length ? `<details><summary><strong>${x.fix.length} ${x.fix.length === 1 ? 'toma registrada pasa' : 'tomas registradas pasan'} a ${esc(fmtNum(x.c.cantidad))} ${esc(x.c.unidad)}</strong>${x.c.desde ? ` (desde el ${esc(fmtDate(x.c.desde))})` : ''} · ver lista</summary>${x.fix.map((a) => box('fix', `${x.i}|${a.id}`, `${esc(fmtDate(a.date))}: ${a.amount == null ? 'sin cantidad' : `${esc(fmtNum(a.amount))} ${esc(a.unit)}`} → ${esc(fmtNum(x.c.cantidad))} ${esc(x.c.unidad)}`)).join('')}</details>` : ''}
      ${x.late.length ? `<div class="alert aviso">Tienes ${x.late.length} ${x.late.length === 1 ? 'toma hecha' : 'tomas hechas'} después del ${esc(fmtDate(x.c.fin))} (${x.late.map((a) => esc(fmtDate(a.date))).join(', ')}). No se tocan: si son un error, cancélalas en el Historial.</div>` : ''}</div>`;
  }).join('');
}

export async function applyCambios(ctx, pid, list, d, { confirm = async () => true } = {}) {
  const m = ctx.model, has = (n, i) => (d[n] || []).includes(String(i));
  let n = 0;
  for (const x of list.filter(pendingOf)) {
    if (x.tpl) {
      if (!has('new', x.i)) continue;
      const items = x.tpl.items.map((it) => ({ productId: it.productId, text: it.substance, label: it.substance, from: x.c.inicio, to: null }));
      const warns = await m.compatCheck(pid, { items, from: x.c.inicio, to: null });
      if (warns.length && !(await confirm(warns))) continue;
      for (const o of x.others) if (has('shut', `${x.i}|${o.id}`)) await m.closePlan(pid, o.id, true, o.last);
      await m.applyTemplate(pid, x.tpl.id, { start: x.c.inicio, duration: '' }); n++;
      continue;
    }
    const ids = (d.fix || []).filter((v) => v.startsWith(`${x.i}|`)).map((v) => v.split('|')[1]);
    if (ids.length) { await m.correctAmounts(pid, ids, x.c.cantidad); n++; }
    if (x.planAmount && has('amt', x.i)) { await m.adjustPhase(pid, x.plan.id, { fromWeek: x.planAmount.fromWeek, amount: x.c.cantidad }); n++; }
    if (x.endPending && has('end', x.i)) { await m.finishCycle(pid, x.plan.id, x.c.fin); n++; }
  }
  return n;
}

export async function cambiosDialog(ctx, cambios, { confirm } = {}) {
  const m = ctx.model, profiles = await m.profiles(), views = new Map();
  if (!validCambios(cambios).length || !profiles.length) return 0;
  for (const p of profiles) views.set(p.id, await previewCambios(m, cambios, p.id));
  // Persona: la activa, salvo que el ciclo a corregir sea de otra.
  const owns = (id) => views.get(id).some((x) => x.plan);
  const needs = validCambios(cambios).some((c) => c.tipo === 'ciclo');
  const first = !needs || owns(ctx.profileId) ? ctx.profileId : profiles.find((p) => owns(p.id))?.id || ctx.profileId;
  if (!views.get(first).some(pendingOf)) { toast('Los cambios preparados ya están hechos'); return 0; }
  const d = await dialog(`<form><h2>Cambios preparados</h2><p class="small">Revisa y desmarca lo que no quieras. Hasta que pulses «Aplicar» no cambia nada.</p>
    ${field('Persona', `<select name="pid">${profiles.map((p) => opt(p.id, p.name, first)).join('')}</select>`)}<div id="camBody">${html(views.get(first))}</div>
    <div class="row"><button class="ok">Aplicar</button><button type="button" class="ghost" data-close>Ahora no</button></div></form>`, {
    onOpen: (dl) => dl.querySelector('[name=pid]').addEventListener('change', (e) => { dl.querySelector('#camBody').innerHTML = html(views.get(e.target.value)); }),
    onSubmit: (x) => x,
  });
  if (!d) return 0;
  const n = await applyCambios(ctx, d.pid, views.get(d.pid), d, { confirm });
  toast(n ? 'Cambios aplicados' : 'No se cambió nada');
  return n;
}
