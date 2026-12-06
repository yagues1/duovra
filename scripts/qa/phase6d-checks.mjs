import assert from 'node:assert/strict';

export async function phase6dChecks({page, fixture, update, baseline, startWorkbenchCapture, stopWorkbenchCapture, save,
  crossingWidths = [1190, 1140, 1172, 1168, 1172, 1140, 1130, 1120, 1140, 1200, 1366],
  ensureRunning = () => {}, geometryOnly = false,
}) {
  const failures = [], checks = [];
  const check = async (name, run) => {
    try { checks.push({name, detail: await run()}); }
    catch (error) {
      ensureRunning();
      failures.push({name, error: String(error)});
    }
  };
  const finish = () => {
    const result = {checks, failures};
    save('phase6d-checks.json', result);
    return result;
  };
  const wait = ms => page.waitForTimeout(ms);
  const toggle = page.locator('#workbench-toggle');
  const capture = async action => {
    await page.evaluate(startWorkbenchCapture);
    let trace;
    try { await action(); } finally { trace = await page.evaluate(stopWorkbenchCapture); }
    return trace;
  };

  await check('C6-04/05 · geometría por modalidad y ambos proveedores', async () => {
    const captureByAgent = {};
    for (const agent of ['codex', 'claude']) {
      await fixture((f, agent) => f.geometryHistory(agent), agent);
      await page.setViewportSize({width:1366,height:768});
      const fullyOpen = () => page.waitForFunction(() => {
        const panel = document.querySelector('#workbench');
        return panel && !panel.inert && panel.getBoundingClientRect().width >= 341;
      });
      // Da a ambas versiones el mismo estado inicial con módulos, fuentes y panel ya usados.
      await update({open:true,active:null});
      await fullyOpen();
      await update({open:false});
      await page.waitForFunction(() => !document.querySelector('#workbench'));
      await toggle.focus();
      const opening = await capture(async () => {
        await toggle.press('Enter');
        await wait(430);
        await fullyOpen();
        await wait(70);
      });
      const crossing = await capture(async () => {
        for (const width of crossingWidths) {
          await page.setViewportSize({width,height:768});
          await wait(55);
        }
        if (crossingWidths.at(-1) !== 1140) await page.setViewportSize({width:1140,height:768});
        await wait(430);
      });
      await update({open:false});
      await wait(430);
      const overlayReference = crossing.samples.at(-1).geometry.chat.width;
      const overlayClosed = await page.locator('.chat-stage').evaluate(e => e.getBoundingClientRect().width);
      captureByAgent[agent] = {opening, crossing, overlayReference, overlayClosed};
    }
    save('sequences.json', {captureByAgent});
    for (const {opening, crossing, overlayClosed} of Object.values(captureByAgent)) {
      const clipped = opening.samples.filter(f => f.focusedControl && f.geometry.workbench?.width < 300);
      assert(opening.samples.some(f => f.geometry.workbench?.width > 0 && f.geometry.workbench.width < 300), 'La captura debe observar la apertura parcial');
      const overlay = crossing.samples.filter(f => f.mode === 'overlay' && f.viewport[0] === 1140);
      assert(overlay.length > 1, 'La captura debe observar el cruce al modo superpuesto');
      if (baseline) {
        assert(clipped.length > 0, 'Reproducción de foco prematuro');
        assert(overlay.some(f => f.geometry.chat.width < overlayClosed - 2), 'Reproducción de compresión transitoria');
      } else {
        assert.equal(clipped.length, 0);
        const focusSamples = opening.samples.filter(f => f.focusedControl);
        assert(focusSamples.length > 0 && focusSamples.every(f => f.focusedControlVisible), 'Focused control is visible in the panel');
        assert(overlay.some(f => f.modal), 'Overlay becomes modal');
        assert(overlay.every(f => f.geometry.slot.width < 1), 'Overlay reserves no inline space');
        assert(overlay.every(f => Math.abs(f.geometry.chat.width - overlayClosed) <= 1));
        assert(opening.samples.some(f => f.focusedControl && f.geometry.workbench.width >= 341));
      }
    }
    return Object.fromEntries(Object.entries(captureByAgent).map(([agent, trace]) => [agent, {
      openingSamples: trace.opening.samples.length, crossingSamples: trace.crossing.samples.length,
      minOverlayChat: Math.min(...trace.crossing.samples.filter(f => f.mode === 'overlay' && f.viewport[0] === 1140).map(f => f.geometry.chat.width)),
      overlayClosed: trace.overlayClosed,
    }]));
  });

  if (!baseline) await check('C6-04 · Tab, Shift+Tab, Escape, inversión y movimiento reducido', async () => {
    await page.setViewportSize({width:1366,height:768});
    await toggle.focus();
    await page.evaluate(() => {
      const toggle = document.querySelector('#workbench-toggle');
      toggle.click();
    });
    // Pausa el progreso efectivo para ejercitar el teclado en un panel realmente recortado.
    const transition = await page.evaluate(() => {
      const animation = document.querySelector('.workbench-slot').getAnimations().find(a => a.transitionProperty === '--workbench-visible');
      if (!animation) return false;
      animation.pause(); animation.currentTime = 0;
      return true;
    });
    assert(transition);
    await page.keyboard.press('Tab');
    assert(await page.evaluate(() => !document.querySelector('#workbench')?.contains(document.activeElement)));
    await page.keyboard.press('Shift+Tab');
    assert(await page.evaluate(() => !document.querySelector('#workbench')?.contains(document.activeElement)));
    await page.keyboard.press('Escape');
    await toggle.focus();
    await toggle.press('Enter');
    const close = page.getByRole('button', {name:'Cerrar Workbench', exact:true});
    await wait(450);
    assert(await close.evaluate(e => e === document.activeElement));
    await page.keyboard.press('Escape');
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForFunction(() => document.documentElement.dataset.intensity === 'reduced');
    await toggle.focus();
    await toggle.press('Enter');
    assert(await close.evaluate(e => e === document.activeElement && !e.closest('dialog').inert));
    await page.keyboard.press('Escape');
    await page.emulateMedia({reducedMotion:'no-preference'});
  });

  if (geometryOnly) return finish();

  await check('C6-01/03 · parcial del mismo ciclo conserva autorización y agotamiento', async () => {
    await fixture(f => f.armScenario('partial'));
    const optIn = page.getByRole('checkbox', {name:/Enviar «Continúa»/});
    await optIn.waitFor();
    await fixture(f => { f.partialQuota('same'); f.partialQuota('same'); });
    const quota = await fixture(f => f.useQuota.getState().codex);
    if (baseline) {
      await optIn.waitFor({state:'hidden'});
      assert.equal(quota.windows[0].remaining, 0, 'La reproducción del porcentaje con notificación sin identidad depende del filtro anterior');
      assert.equal(quota.data.ordinaryUsageAllowed, undefined);
    } else {
      assert(await optIn.isVisible());
      assert.equal(quota.official.data.ordinaryUsageAllowed, false);
      assert.equal(quota.windows[0].remaining, 0);
      assert.equal(quota.windows[0].usedPercent, 30);
    }
    return {remaining: quota.windows[0].remaining, measuredUse: quota.windows[0].usedPercent, checkbox: await optIn.isVisible()};
  });

  await check('C6-03 · lectura oficial contradictoria del mismo ciclo', async () => {
    const observation = await fixture(f => {
      f.armScenario('same-cycle');
      const current = f.useQuota.getState().codex;
      const previous = current.data;
      f.useQuota.getState().publishCodex('qa-codex', { ...previous, primary: { ...previous.primary, usedPercent: 30 } });
      const window = f.useQuota.getState().codex.windows[0];
      return {effectiveRemaining: window.remaining, measuredUse: window.usedPercent};
    });
    assert.equal(observation.effectiveRemaining, baseline ? 70 : 0);
    assert.equal(observation.measuredUse, 30);
    return observation;
  });

  if (!baseline) await check('C6-03 · agotamiento semanal en gris sin alterar la medición corta', async () => {
    await fixture(f => f.setQuota('weekly'));
    await page.locator('.halo-orb[data-agent=codex]').click();
    const bars = page.locator('.halo-panel-body[data-agent=codex] .halo-bar');
    assert.equal(await bars.count(), 2);
    const meters = await bars.evaluateAll(elements => elements.map(e => ({
      value: e.getAttribute('aria-valuenow'), blocked: e.hasAttribute('data-blocked'), color: getComputedStyle(e).boxShadow,
    })));
    assert(meters.every(m => m.value === '0' && m.blocked && m.color.includes('rgb(156, 159, 163)')));
    const measuredUse = await fixture(f => f.useQuota.getState().codex.windows[0].usedPercent);
    assert.equal(measuredUse, 62);
    await page.keyboard.press('Escape');
    return {meters, measuredUse};
  });

  await check('C6-02 · consulta compartida, error, recuperación y agotamiento del presupuesto', async () => {
    const optIn = page.getByRole('checkbox', {name:/Enviar «Continúa»/});
    const sent = () => fixture(f => f.submitted);
    await page.clock.install({time:new Date()});
    const arm = async id => {
      const reset = await page.evaluate(() => Math.floor(Date.now()/1000) + 10);
      await fixture((f, [id, reset]) => { f.setReadFailures(0); f.armScenario(id, reset); }, [id, reset]);
      await optIn.waitFor();
      await optIn.check();
    };
    try {
      await arm('retry');
      await fixture(f => {
        f.setReadFailures(1);
        f.refreshGate(true);
        void f.useQuota.getState().refreshCodex('qa-codex');
      });
      await page.clock.fastForward(11_000);
      assert.equal(await fixture(f => f.readCount()), 1);
      await fixture(f => { f.partialQuota('same'); f.refreshGate(false); });
      if (baseline) {
        await page.clock.fastForward(15 * 60_000);
        assert.equal(await fixture(f => f.readCount()), 1);
        assert(await optIn.isChecked(), 'Reproducción del armado indefinido');
        return {reads: 1, checked: true};
      }
      await page.getByText('Esperando confirmación oficial de la cuota…').waitFor();
      await fixture(f => f.setQuota('recovered', 'retry', false));
      await page.clock.fastForward(5 * 60_000);
      await page.getByText('El envío de «Continúa» no se confirmó. Revisa el último turno.').waitFor();
      assert.equal((await sent()).length, 1);
      assert.equal(await fixture(f => f.readCount()), 2);
      assert.equal((await sent())[0].request.text, 'Continúa');
      assert.deepEqual((await sent())[0].request.attachments, []);
      await fixture(f => f.setQuota('recovered', 'retry'));
      await page.clock.fastForward(10 * 60_000);
      assert.equal((await sent()).length, 1);
      await arm('exhausted');
      await fixture(f => f.setReadFailures(3));
      await page.clock.fastForward(11_000);
      await page.clock.fastForward(5 * 60_000);
      await page.clock.fastForward(10 * 60_000);
      await page.getByText('No se confirmó la recuperación tras reintentar la consulta.').waitFor();
      assert.equal(await fixture(f => f.readCount()), 3);
      assert.equal((await sent()).length, 0);
      await arm('cancel-waiting');
      await fixture(f => f.setReadFailures(1));
      await page.clock.fastForward(11_000);
      await page.getByText('Esperando confirmación oficial de la cuota…').waitFor();
      await optIn.click();
      await optIn.waitFor({state:'detached'});
      await fixture(f => f.setQuota('recovered', 'cancel-waiting'));
      await page.clock.fastForward(15 * 60_000);
      assert.equal(await fixture(f => f.readCount()), 1);
      assert.equal((await sent()).length, 0);
      return {retriedAfterError:2, exhausted:3, ambiguousSendAttempts:1, cancelledWhileWaiting: true};
    } finally { await fixture(f => f.refreshGate(false)); }
  });
  return finish();
}
