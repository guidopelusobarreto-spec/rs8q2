"""Pantalla «Viales» con datos neutros. Uso: python3 -I tests/e2e_viales.py <url> [carpeta de capturas]"""
import sys, os
from playwright.sync_api import sync_playwright
URL = sys.argv[1]; SHOTS = sys.argv[2] if len(sys.argv) > 2 else ''; LIB = os.environ.get('LIB_FILE')
results, errors = [], []
def ok(n, c): results.append(bool(c)); print(('OK   ' if c else 'FAIL ') + n)
with sync_playwright() as p:
    b = p.chromium.launch()
    for scheme in ('dark', 'light'):
        ctx = b.new_context(viewport={'width': 360, 'height': 780}, device_scale_factor=2, color_scheme=scheme, locale='es-ES', service_workers='block')
        page = ctx.new_page(); page.on('console', lambda m: m.type == 'error' and errors.append(m.text)); page.on('pageerror', lambda e: errors.append(str(e)))
        D = page.locator('#dlg')
        def go(h): page.evaluate(f"location.hash = '{h}'"); page.wait_for_timeout(450)
        def shot(n, full=False):
            if SHOTS: page.screenshot(path=f'{SHOTS}/{scheme}_{n}.png', full_page=full)
        wide = lambda: page.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth')
        row = lambda c, i: [x.replace('\u00a0', ' ').strip() for x in c.locator('.tbl tr').nth(i).locator('th,td').all_inner_texts()]
        tall = lambda: page.evaluate("[...document.querySelectorAll('.vial-table.water')].some((t) => t.scrollWidth > t.parentElement.clientWidth + 1)")
        page.goto(URL); page.wait_for_selector('text=Bienvenido')
        ok('sin perfiles: el botón existe y abre la pantalla sin errores', page.locator('#vialBtn').is_visible())
        page.click('#vialBtn'); page.wait_for_timeout(400); shot('0_sin_perfil')
        go('#/perfiles'); page.click('#new'); D.locator('[name=name]').fill('Leo'); D.locator('[name=sex]').select_option('Hombre'); D.locator('button:has-text("Crear")').click(); page.wait_for_timeout(300)
        if LIB:
            go('#/biblioteca'); page.set_input_files('#libFile', LIB); page.wait_for_timeout(1200)
            if D.get_attribute('open') is not None: page.keyboard.press('Escape'); page.wait_for_timeout(300)
        page.evaluate("""async () => { const { ctx } = await import('./js/app.js'); const m = ctx.model, pid = (await m.profiles())[0].id;
          await m.addPlan(pid, { mode: 'continuo', name: 'Reta', substance: 'Retatrutida', productId: 'reta30', start: new Date().toISOString().slice(0, 10), phases: [{ fromWeek: 1, toWeek: 4, amount: 1, unit: 'mg', frequency: '1 vez por semana' }, { fromWeek: 5, amount: 3, unit: 'mg', frequency: '1 vez por semana' }] }); }""")
        page.select_option('#profileSel', label='Leo'); go('#/'); shot('1_hoy_cabecera')
        ok('hoy: botón visible y sin desbordar', page.locator('#vialBtn').is_visible() and not wide())
        page.click('#vialBtn'); page.wait_for_timeout(500); shot('2_lista', True)
        ok('lista: 12 sustancias, la del plan primero', page.locator('.vialc').count() == 12 and 'Retatrutida' in page.locator('.vialc').first.inner_text())
        c = page.locator('.vialc').first; c.locator('summary').first.click(); page.wait_for_timeout(300)
        t = c.locator('.tbl').inner_text().replace('\u00a0', ' ')
        ok('30 mg: propone 3 ml o 1,5 ml y las marcas salen enteras', row(c, 1)[0] == '1 mg' and ('10' in row(c, 1) or '5' in row(c, 1)) and c.locator('.reco .big').inner_text().replace('\u00a0', ' ')[:3] in ('3 m', '1,5')); print(row(c, 0), row(c, 1))
        shot('3_abierta', True); ok('abierta: sin desbordar', not wide())
        c.locator('[data-mg="15"]').click(); t = c.locator('.tbl').inner_text().replace('\u00a0', ' ')
        ok('15 mg: propone 1,5 ml → 1 mg = 10 UI, 3 mg = 30 UI', '1,5 ml' in c.locator('.reco .big').inner_text().replace('\u00a0', ' ') and [x.replace('\u00a0', ' ') for x in c.locator('.reco li').all_inner_texts()] == ['1 mg = 10 UI', '3 mg = 30 UI']); print(row(c, 0), row(c, 1), row(c, 2))
        c.locator('[data-ml]').fill('0.8'); page.wait_for_timeout(150)
        ok('otra cantidad de agua: columna nueva, en gris si no cae en raya', row(c, 0)[1] == '0,8 ml' and row(c, 1)[1] == '5,3' and 'off' in c.locator('.tbl tr').nth(1).locator('td').first.get_attribute('class')); ok('con cuatro columnas: la página no desborda', not wide())
        c.locator('[data-ml]').fill(''); page.wait_for_timeout(150); c.locator('.steps summary').click(); shot('4_pasos', True)
        c.locator('[data-save]').click(); page.wait_for_timeout(300)
        ok('anotar: lleva los mg y ml elegidos', D.locator('[name=mg]').input_value() == '15' and D.locator('[name=ml]').input_value() == '1.5' and D.locator('[name=days]').input_value() == '28')
        D.locator('[name=ml]').fill('2'); page.wait_for_timeout(150); ok('anotar: con 2 ml avisa y ofrece 1,5', 'Usar 1,5 ml' in D.inner_text()); D.locator('#useMl').click(); ok('anotar: el botón pone 1,5 ml', D.locator('[name=ml]').input_value() == '1.5' and '1 mg = 10' in D.inner_text())
        shot('5_anotar'); D.locator('button:has-text("Guardar")').click(); page.wait_for_timeout(700)
        ok('queda anotado y se ve «Preparado»', 'Preparado · hasta' in page.locator('.vialc').first.inner_text())
        go('#/'); ok('hoy: usa el vial anotado', '10 UI' in page.locator('main').inner_text().replace('\u00a0', ' '))
        go('#/viales/tesamorelin'); t = page.locator('.vialc[open]').inner_text(); shot('6_tesa', True)
        ok('tesamorelina: 7 días y temperatura ambiente, no nevera', '7 días' in t and 'temperatura ambiente' in t); page.locator('.vialc[open] .steps summary').click()
        ok('tesamorelina: los pasos no mandan a la nevera', 'nevera (2–8' not in page.locator('.vialc[open]').inner_text())
        for w in (320, 360):
            page.set_viewport_size({'width': w, 'height': 780}); page.evaluate("document.querySelectorAll('.vialc').forEach((d) => d.open = true)"); page.wait_for_timeout(200)
            ok(f'todo abierto a {w} px: sin desbordar, tablas enteras', not wide() and not tall())
        shot('7_todo', True)
        page.evaluate("document.querySelector('#installBtn').hidden = false; document.querySelector('#lockBtn').hidden = false"); page.set_viewport_size({'width': 320, 'height': 780}); page.wait_for_timeout(3500); shot('8_cabecera_llena')
        page.select_option('#profileSel', label='Leo'); ok('cabecera con Instalar y candado a 320 px: sin desbordar', not wide() and page.locator('#profileSel').bounding_box()['width'] >= 70 and page.evaluate("document.querySelector('header.top').scrollWidth <= document.querySelector('header.top').clientWidth")); ctx.close()
    ok('sin errores de consola', not errors); print(errors[:5]); b.close()
print(f'{sum(results)}/{len(results)}'); sys.exit(0 if all(results) else 1)
