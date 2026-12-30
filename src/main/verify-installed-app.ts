import { strict as assert } from 'assert';
import { writeFileSync } from 'fs';
import { BrowserWindow } from 'electron';
import { ProcessWindow } from './process-window';
import { emitRendererEvent } from './renderer-events';

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => Promise<boolean>, description: string) {
  const deadline = Date.now() + 8000;
  while (!(await check())) {
    if (Date.now() >= deadline) throw new Error(description);
    await pause(30);
  }
}

// Invoked only by the isolated --verify-window-control diagnostic launch.
// Uses the REAL bundled index, AppWindow and executor, with no external tabs.
export async function verifyInstalledApp(host: any, controller: any, resultFile: string) {
  const observations: any[] = [];
  console.log('[verify] cycling host visibility');
  for (let cycle = 0; cycle < 3; cycle++) {
    await controller.request(true);
    assert.equal(host.isVisible(), false, 'bundled application did not hide its host');
    assert.equal(controller.phase, 'hidden');
    observations.push({ cycle, hidden: true });
    await controller.request(false);
    assert.equal(host.isVisible(), true, 'bundled application did not restore its host');
    assert.equal(controller.phase, 'visible');
    observations.push({ cycle, hidden: false });
  }
  const contents = host.menu.webContents;
  console.log('[verify] checking shortcut recorder');
  host.menu.show();
  await until(() => contents.executeJavaScript(`!!Array.from(document.querySelectorAll('*')).find(e => e.childElementCount === 0 && e.textContent === '老板键设置')`), 'settings menu did not load');
  const openRecorder = async () => {
    await contents.executeJavaScript(`Array.from(document.querySelectorAll('*')).find(e => e.childElementCount === 0 && e.textContent === '老板键设置').click()`);
    await until(() => contents.executeJavaScript(`!!document.querySelector('#window-title[readonly]')`), 'shortcut recorder did not open');
    await contents.executeJavaScript(`document.querySelector('#window-title').focus()`);
    host.menu.focus(); contents.focus();
  };
  await openRecorder();
  const modifiers = ['control', 'alt', 'shift'];
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'K', modifiers });
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'K', modifiers });
  await until(() => contents.executeJavaScript(`document.querySelector('#window-title').value === 'Control+Alt+Shift+K'`), 'real settings UI did not record the letter combination');
  await contents.executeJavaScript(`Array.from(document.querySelectorAll('button')).find(e => e.textContent === '保存').click()`);
  await until(() => contents.executeJavaScript(`!document.querySelector('#window-title')`), 'recorded shortcut did not save');
  assert.equal(await contents.executeJavaScript(`window.multrin.request({action:'bootstrap'}).then(state => state.settings.bossKey)`), 'Control+Alt+Shift+K');
  await openRecorder();
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  await until(() => contents.executeJavaScript(`!document.querySelector('#window-title')`), 'Escape did not cancel recording');
  host.menu.hide();
  console.log('[verify] checking hosted tabs');
  const checkToolbar = async () => {
    await until(() => host.webContents.executeJavaScript(`(() => {
      const menu = document.querySelector('[title="更多选项"]');
      return !!menu && menu.getBoundingClientRect().width > 0 && document.querySelectorAll('[data-tab-id]').length > 0;
    })()`), 'main toolbar disappeared after adding a tab');
    const imageLoaded = await host.webContents.executeJavaScript(`(async () => {
      const icon = document.querySelector('[title="更多选项"]').firstElementChild;
      const background = getComputedStyle(icon).backgroundImage;
      if (!background.startsWith('url(')) return false;
      const image = new Image();
      image.src = background.slice(4, -1).replace(/^['"]|['"]$/g, '');
      try { await image.decode(); return image.naturalWidth > 0; } catch { return false; }
    })()`);
    assert(imageLoaded, 'the real menu icon did not decode');
  };

  let hostHides = 0;
  const hidden = () => { hostHides++; };
  host.on('hide', hidden);
  const probes: any[] = [], attached: ProcessWindow[] = [], containers: any[] = [];
  try {
    for (let index = 0; index < 2; index++) {
      const probe = new BrowserWindow({ show: true, title: `Window probe ${index}`, width: 420, height: 320 });
      probes.push(probe);
      const window = new ProcessWindow(Number(probe.getNativeWindowHandle().readBigUInt64LE(0)), host);
      window.bringToTop = () => { throw new Error('attach/switch must not use legacy topmost activation'); };
      attached.push(window);
      const container = host.prepareContainer(window, true);
      containers.push(container); window.dragged = false;
      host.attachNewContainer(container, window);
      await until(async () => host.selectedContainer === container, 'new probe did not become selected');
      assert(host.isVisible(), 'host disappeared while attaching');
      await checkToolbar();
    }
    for (let index = 0; index < 6; index++) {
      host.selectContainer(containers[index % containers.length]);
      assert(host.isVisible());
      await pause(50);
    }
    assert.equal(hostHides, 0, 'host received hide during attach or tab switching');
    emitRendererEvent(host.webContents, 'select-tab-number', 1);
    await until(async () => host.selectedContainer === containers[0], 'numeric selection did not reach the real host');
    host.hideContainer(containers[0].id, containers[1].id);
    emitRendererEvent(host.webContents, 'select-tab-number', 1);
    await pause(100);
    assert.equal(host.selectedContainer, containers[1], 'numbering must skip the hidden tab');
    host.restoreHiddenContainer(containers[0].id);
    emitRendererEvent(host.webContents, 'select-tab-number', 2);
    await until(async () => host.selectedContainer === containers[1], 'numeric selection after restoring a tab failed');

    for (let cycle = 0; cycle < 2; cycle++) {
      await controller.request(true);
      assert.equal(host.isVisible(), false);
      for (const window of attached) assert.equal(window.isVisible(), false, 'hosted window stayed visible during group hiding');
      await controller.request(false);
      assert.equal(host.isVisible(), true);
      for (let index = 0; index < attached.length; index++) {
        assert.equal(attached[index].isVisible(), host.selectedContainer === containers[index],
          'group restore must reveal only the selected tab');
      }
    }
  } finally {
    for (const window of attached) await window.releaseForExit();
    for (const probe of probes) probe.destroy();
    host.removeListener('hide', hidden);
  }
  writeFileSync(resultFile, JSON.stringify({ ok: true, observations,
    recorder: true, attachSwitch: true, numericRouting: true, hostedVisibilityCycles: 2 }));
}
