import { strict as assert } from 'assert';
import { writeFileSync } from 'fs';

// Invoked only by the isolated --verify-window-control diagnostic launch.
// Uses the REAL bundled index, AppWindow and executor, with no external tabs.
export async function verifyInstalledApp(host: any, controller: any, resultFile: string) {
  const observations: any[] = [];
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
  writeFileSync(resultFile, JSON.stringify({ ok: true, observations }));
}
