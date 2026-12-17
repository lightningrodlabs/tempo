import { assert, test } from 'vitest';
import { runScenario, dhtSync } from '@holochain-open-dev/tryorama';

test('hApp installs and two agents reach the same DHT', async () => {
  await runScenario(async (scenario) => {
    const testAppPath = process.cwd() + '/../workdir/tempo.happ';
    const appSource = { appBundleSource: { type: 'path', value: testAppPath } };

    const [alice, bob] = await scenario.addPlayersWithApps([appSource, appSource]);
    await scenario.shareAllAgents();

    // Both cells should be installed and reachable. dhtSync resolves
    // once gossip catches up; this is the smoke test.
    await dhtSync([alice, bob], alice.cells[0].cell_id[0]);

    assert.ok(alice.cells[0]);
    assert.ok(bob.cells[0]);
    assert.equal(alice.cells.length, 1);
  });
});
