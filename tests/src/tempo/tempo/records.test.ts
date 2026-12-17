import { assert, expect, test } from 'vitest';
import { dhtSync, runScenario } from '@holochain-open-dev/tryorama';
import { encodeHashToBase64 } from '@holochain/client';
import { appSource, call, Item, sampleEvent, tempoCell, titled, titleOf } from './common.js';

const b64 = encodeHashToBase64;

test('alice creates, bob reads it from the bucket', async () => {
  await runScenario(async (scenario) => {
    const [alice, bob] = await scenario.addPlayersWithApps([appSource, appSource]);
    await scenario.shareAllAgents();

    const created = await call<Item>(alice, 'create_record', sampleEvent());
    assert.equal(b64(created.record.creator), b64(alice.agentPubKey));
    await dhtSync([alice, bob], tempoCell(alice).cell_id[0]);

    const items = await call<Item[]>(bob, 'get_bucket', { input: 'event.2026-12' });
    assert.equal(items.length, 1);
    assert.equal(titleOf(items[0]), 'Standup');
    assert.equal(items[0].deleted, false);
    assert.equal(b64(items[0].root), b64(items[0].latest));
  });
});

test('edit rule table', async () => {
  await runScenario(async (scenario) => {
    const [alice, bob, carol] = await scenario.addPlayersWithApps([appSource, appSource, appSource]);
    await scenario.shareAllAgents();
    const dna = tempoCell(alice).cell_id[0];

    const update = (player: typeof alice, item: Item, title: string) =>
      call<Item>(player, 'update_record', {
        root: item.root,
        previous: item.latest,
        people: item.record.people,
        content: titled(title),
        add_buckets: [],
      });

    const onlyCreator = await call<Item>(alice, 'create_record', sampleEvent({ edit: 'Creator' }));
    const people = await call<Item>(
      alice,
      'create_record',
      sampleEvent({ edit: 'People', people: [bob.agentPubKey] }),
    );
    const anyone = await call<Item>(alice, 'create_record', sampleEvent({ edit: 'Anyone' }));
    await dhtSync([alice, bob, carol], dna);

    await expect(update(bob, onlyCreator, 'B')).rejects.toThrow();
    await update(bob, people, 'B');
    await expect(update(carol, people, 'C')).rejects.toThrow();
    await update(carol, anyone, 'C');
    const own = await update(alice, onlyCreator, 'A');
    assert.equal(own.record.edit, 'Creator');
  });
});

test('creator wins a fork, otherwise the newest update wins', async () => {
  await runScenario(async (scenario) => {
    const [alice, bob, carol] = await scenario.addPlayersWithApps([appSource, appSource, appSource]);
    await scenario.shareAllAgents();
    const dna = tempoCell(alice).cell_id[0];
    const fromRoot = (player: typeof alice, item: Item, title: string) =>
      call<Item>(player, 'update_record', {
        root: item.root,
        previous: item.root,
        people: item.record.people,
        content: titled(title),
        add_buckets: [],
      });
    const latestTitle = async (player: typeof alice, item: Item) =>
      titleOf((await call<Item | null>(player, 'get_item', { input: item.root }))!);

    // Alice (creator) edits after Bob: Alice wins.
    const e1 = await call<Item>(alice, 'create_record', sampleEvent({ edit: 'People', people: [bob.agentPubKey] }));
    await dhtSync([alice, bob, carol], dna);
    await fromRoot(bob, e1, 'B');
    await fromRoot(alice, e1, 'A');
    await dhtSync([alice, bob, carol], dna);
    assert.equal(await latestTitle(carol, e1), 'A');

    // Bob edits after Alice from the same root: Alice still wins.
    const e2 = await call<Item>(alice, 'create_record', sampleEvent({ edit: 'People', people: [bob.agentPubKey] }));
    await dhtSync([alice, bob, carol], dna);
    await fromRoot(alice, e2, 'A');
    await fromRoot(bob, e2, 'B');
    await dhtSync([alice, bob, carol], dna);
    assert.equal(await latestTitle(carol, e2), 'A');

    // Two non-creators: the newest wins.
    const e3 = await call<Item>(alice, 'create_record', sampleEvent({ edit: 'Anyone' }));
    await dhtSync([alice, bob, carol], dna);
    await fromRoot(bob, e3, 'B');
    await fromRoot(carol, e3, 'C');
    await dhtSync([alice, bob, carol], dna);
    assert.equal(await latestTitle(alice, e3), 'C');
  });
});

test('a removed person loses to the removal', async () => {
  await runScenario(async (scenario) => {
    const [alice, bob, carol] = await scenario.addPlayersWithApps([appSource, appSource, appSource]);
    await scenario.shareAllAgents();
    const dna = tempoCell(alice).cell_id[0];

    const e = await call<Item>(
      alice,
      'create_record',
      sampleEvent({ edit: 'People', people: [bob.agentPubKey, carol.agentPubKey] }),
    );
    await dhtSync([alice, bob, carol], dna);

    // Carol removes Bob. Bob, building on the root, edits later and deletes the root.
    await call<Item>(carol, 'update_record', {
      root: e.root, previous: e.root, people: [carol.agentPubKey], content: titled('C'), add_buckets: [],
    });
    await call<Item>(bob, 'update_record', {
      root: e.root, previous: e.root, people: e.record.people, content: titled('B'), add_buckets: [],
    });
    await call(bob, 'delete_record', e.root);
    await dhtSync([alice, bob, carol], dna);

    const got = (await call<Item | null>(alice, 'get_item', { input: e.root }))!;
    assert.equal(titleOf(got), 'C');
    assert.equal(got.deleted, false);
  });
});

test('an update chain resolves to its last revision', async () => {
  await runScenario(async (scenario) => {
    const [alice] = await scenario.addPlayersWithApps([appSource]);
    const e = await call<Item>(alice, 'create_record', sampleEvent());
    const u1 = await call<Item>(alice, 'update_record', {
      root: e.root, previous: e.latest, people: [], content: titled('one'), add_buckets: [],
    });
    const u2 = await call<Item>(alice, 'update_record', {
      root: e.root, previous: u1.latest, people: [], content: titled('two'), add_buckets: [],
    });
    const got = (await call<Item | null>(alice, 'get_item', { input: e.root }))!;
    assert.equal(titleOf(got), 'two');
    assert.equal(b64(got.latest), b64(u2.latest));
    assert.equal(b64(got.author), b64(alice.agentPubKey));
    const revs = got.revisions.map(b64);
    assert.ok(revs.includes(b64(e.root)));
    assert.ok(revs.includes(b64(u1.latest)));
    assert.ok(revs.includes(b64(u2.latest)));
  });
});

test('delete follows the edit rule', async () => {
  await runScenario(async (scenario) => {
    const [alice, bob] = await scenario.addPlayersWithApps([appSource, appSource]);
    await scenario.shareAllAgents();
    const dna = tempoCell(alice).cell_id[0];

    const open = await call<Item>(alice, 'create_record', sampleEvent({ edit: 'Anyone' }));
    const closed = await call<Item>(alice, 'create_record', sampleEvent({ edit: 'Creator' }));
    await dhtSync([alice, bob], dna);

    await call(bob, 'delete_record', open.latest);
    await expect(call(bob, 'delete_record', closed.latest)).rejects.toThrow();
    await dhtSync([alice, bob], dna);

    const items = await call<Item[]>(alice, 'get_bucket', { input: 'event.2026-12' });
    const byRoot = new Map(items.map((i) => [b64(i.root), i]));
    assert.equal(byRoot.get(b64(open.root))!.deleted, true);
    assert.equal(byRoot.get(b64(closed.root))!.deleted, false);
  });
});

test('related records and added buckets', async () => {
  await runScenario(async (scenario) => {
    const [alice] = await scenario.addPlayersWithApps([appSource]);
    const e = await call<Item>(alice, 'create_record', sampleEvent());
    await call<Item>(alice, 'create_record', {
      kind: 'response',
      edit: 'Creator',
      people: [],
      content: JSON.stringify({ v: 1, status: 'accepted' }),
      buckets: [],
      related_to: [e.root],
    });
    assert.equal((await call<Item[]>(alice, 'get_related', { input: { base: e.root, kind: 'response' } })).length, 1);
    assert.equal((await call<Item[]>(alice, 'get_related', { input: { base: e.root, kind: 'other' } })).length, 0);

    await call<Item>(alice, 'update_record', {
      root: e.root, previous: e.latest, people: [], content: titled('moved'), add_buckets: ['event.2027-01'],
    });
    const dec = await call<Item[]>(alice, 'get_bucket', { input: 'event.2026-12' });
    const jan = await call<Item[]>(alice, 'get_bucket', { input: 'event.2027-01' });
    assert.equal(dec.length, 1);
    assert.equal(jan.length, 1);
    assert.equal(titleOf(jan[0]), 'moved');
  });
});

test('validation rejects bad content', async () => {
  await runScenario(async (scenario) => {
    const [alice] = await scenario.addPlayersWithApps([appSource]);
    await expect(call(alice, 'create_record', sampleEvent({ content: '{not json' }))).rejects.toThrow();
    await expect(call(alice, 'create_record', sampleEvent({ kind: '' }))).rejects.toThrow();
  });
});
