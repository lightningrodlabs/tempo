import { expect, test } from 'vitest';
import { dhtSync, runScenario } from '@holochain-open-dev/tryorama';
import { encodeHashToBase64 } from '@holochain/client';
import { appSource, call, collectSignals, Item, sampleEvent, tempoCell, untilSignal } from './common.js';

test('a notified peer receives the changed items', async () => {
  await runScenario(async (scenario) => {
    const [alice, bob] = await scenario.addPlayersWithApps([appSource, appSource]);
    await scenario.shareAllAgents();

    const got = collectSignals(bob);
    const item = await call<Item>(alice, 'create_record', sampleEvent());
    // Remote signals sent before the two conductors connect are lost.
    await dhtSync([alice, bob], tempoCell(alice).cell_id[0]);

    await call(alice, 'notify', { peers: [bob.agentPubKey], signal: { type: 'Changed', items: [item] } });

    const hit = await untilSignal(got, (s: any) => s?.type === 'Changed');
    expect(hit.items.length).toBe(1);
    expect(encodeHashToBase64(hit.items[0].root)).toEqual(encodeHashToBase64(item.root));
    expect(encodeHashToBase64(hit.from)).toEqual(encodeHashToBase64(alice.agentPubKey));
  });
});

test('announce reaches every connection of the same person as Saved', async () => {
  await runScenario(async (scenario) => {
    const alice = await scenario.addPlayerWithApp(appSource);
    const got = collectSignals(alice);
    const item = await call<Item>(alice, 'create_record', sampleEvent());

    await call(alice, 'announce', [item]);

    const hit = await untilSignal(got, (s: any) => s?.type === 'Saved');
    expect(hit.items.length).toBe(1);
    expect(encodeHashToBase64(hit.items[0].root)).toEqual(encodeHashToBase64(item.root));
  });
});

test('a Saved signal from a peer is dropped', async () => {
  await runScenario(async (scenario) => {
    const [alice, bob] = await scenario.addPlayersWithApps([appSource, appSource]);
    await scenario.shareAllAgents();
    const got = collectSignals(bob);
    const item = await call<Item>(alice, 'create_record', sampleEvent());
    await dhtSync([alice, bob], tempoCell(alice).cell_id[0]);

    await call(alice, 'notify', { peers: [bob.agentPubKey], signal: { type: 'Saved', items: [item] } });
    // A Changed signal after it shows that signals arrive, so the missing Saved was dropped.
    await call(alice, 'notify', { peers: [bob.agentPubKey], signal: { type: 'Changed', items: [item] } });

    await untilSignal(got, (s: any) => s?.type === 'Changed');
    expect(got.some((s: any) => s?.type === 'Saved')).toBe(false);
  });
});
