# Tempo Phase 2b: Sync Rework and Event Identity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give each group one owner of sync. Keep it correct with local reads, signals and concurrent writes. Give events an identity that links can follow after a split or a recreate.

**Architecture:** `GroupStore` becomes the only place that reads, subscribes to signals and decides what is shown. Views and the notifier register the buckets they need, and the store reads them on one coalesced timer while the page is visible. Revisions are compared by hash, not by time. A record that replaces another names it in `replaces` and links itself from the bucket `successor.<old root>`, so a reader can follow forward. Each event carries a `uid` that is only a matching key for outside calendars and link context. The hash chain stays the truth.

**Tech Stack:** Holochain 0.7 (hdk 0.7.1), Rust coordinator zome, Svelte 4, TypeScript, Vitest, Tryorama.

**Spec:** `docs/superpowers/specs/2026-12-16-tempo-calendar-design.md`. Review this plan answers: `docs/superpowers/reviews/2026-12-17-architecture-review.md` (findings 1 to 6, 11, and the bug list).

## Global Constraints

- Zome reads default to local. Read calls take `{ input, local }`. No task makes a network read the default.
- The DNA hash can change freely before the 0.1 release. This plan needs no integrity zome change.
- The edit rule of a record never changes. A change of rule is a delete and a new record (Task 7 makes it one step).
- `uid` is only a matching key. No code finds a record by `uid`. Records are found by hash and buckets.
- Svelte 4 markup holds no TypeScript casts or typed inline handlers. Put them in script functions.
- Markdown files follow the plain English lint hook: no semicolons, no em-dashes.
- Commit messages have no Claude footer or co-author line.
- UI tests: `cd ui && npx vitest run`. Type check: `cd ui && npx svelte-check`. Build: `cd ui && npm run build`.
- hApp and Tryorama: `nix develop --command bash -c "npm run build:happ && npm t -w tests"` from the repo root, outside the sandbox.

## Review Focus

1. A delete signal arrives, then a late signal for the edit before it. The event stays deleted. (Task 1)
2. A peer's clock runs behind. Its newer revision has an older timestamp. The receiver shows it. (Task 1)
3. The page is hidden. No timed reads run. When it shows again, one read runs at once. (Task 2)
4. A series split twice. A link to an occurrence in the middle part opens the middle part. (Task 7)
5. A batch write where the signal fails. The writes stay, and the call does not throw. (Task 5)

---

### Task 1: Compare revisions by hash

**Files:**
- Modify: `dnas/tempo/zomes/coordinator/tempo/src/read.rs` (Item gains `revisions`)
- Modify: `ui/src/tempo/client.ts` (Item type)
- Create: `ui/src/store/revision.ts`
- Modify: `ui/src/store/group-store.ts`
- Test: `ui/src/store/revision.test.ts`, `ui/src/store/group-store.test.ts`, `tests/src/tempo/tempo/records.test.ts`

**Interfaces:**
- Produces: Rust `Item.revisions: Vec<ActionHash>` (every revision hash of the update tree that the read found). TS `Item.revisions?: ActionHash[]` (optional, so hand-made test items stay valid) and `Item.provisional?: boolean` (used in Task 6).
- Produces: `covers(read: Item, shown: Item): boolean` in `ui/src/store/revision.ts`. It tells whether `read` already includes `shown`. The result is true for two cases: `read.latest` equals `shown.latest`, or `read.revisions` holds `shown.latest`. For a deleted `shown`, `read.deleted` must also be true.
- Produces: `GroupStore.merge(items: Item[], since?: number)` and `GroupStore.loadMonths(buckets: string[])` that passes `since`.

- [ ] **Step 1: Write the failing tests**

`revision.test.ts` has four cases. Same latest gives true. A `shown.latest` inside `read.revisions` gives true. A delete that the read did not see gives false. An unrelated latest gives false.

`group-store.test.ts`:
- "a delete signal hides the event": merge `makeItem(5, 3, ev('a'))`, then `mergeSignal([{ ...same, deleted: true }])`. The published item has `deleted: true`.
- "a late edit signal after a delete signal does not bring the event back": after the delete signal, `mergeSignal` of an item with an older `latest` that the deleted item's `revisions` include. Still deleted.
- "a newer revision with an older timestamp is shown": held item latest A, timestamp 9. Signal item latest B, timestamp 2, `revisions: [A, B]`. Shown item is B.
- "a read that began before an own write does not undo it": start `loadMonths` with a fake bucket that resolves after `updateEvent` finishes. The shown item is the update.
- "a signal item that no read includes disappears after 60 s": fake timers, `mergeSignal`, advance 61 s with no other call. The item is gone from `items`.

- [ ] **Step 2: Run them and watch them fail**

Run: `cd ui && npx vitest run src/store`
Expected: the new tests fail.

- [ ] **Step 3: Implement**

In `read.rs`, set `revisions` to the keys of the resolved tree's nodes. In `GroupStore`, use `covers` in three places. `merge` removes an overlay that the read covers. `mergeSignal` skips a signal item that the held item covers. `confirmed` uses it too. Keep a write counter. Each own write sets `written[root] = ++seq`. At its start, a read records `seq`. Then `merge(items, since)` skips each root with `written[root] > since`. Schedule a publish at each overlay's expiry, and clear those timers in the stop function.

- [ ] **Step 4: Run all UI tests, svelte-check, and Tryorama**

Expected: all pass. Add to `records.test.ts`: after an update, `get_item` returns `revisions` with both the root and the update hash.

- [ ] **Step 5: Commit** `Compare revisions by hash, keep delete signals, and drop stale reads`

### Task 2: One owner of sync per group

**Files:**
- Create: `ui/src/store/sync.ts` (copy `coalesce` and `SIGNAL_GAP_MS` from `../whatsnext/ui/src/sync.ts`, with its tests)
- Modify: `ui/src/store/group-store.ts`, `ui/src/store/calendar-store.ts`, `ui/src/Calendar.svelte`
- Test: `ui/src/store/sync.test.ts`, `ui/src/store/group-store.test.ts`, `ui/src/store/calendar-store.test.ts`

**Interfaces:**
- Consumes: Task 1 `merge(items, since)`.
- Produces on `GroupStore`:
  - `watch(interest: () => string[]): () => void`. Registers buckets. The first watch subscribes to the signal and starts the timer. The last unwatch stops both.
  - `refresh(): Promise<void>`. One coalesced read of the union of all interests plus `response.<me>`.
  - `confirmed: Readable<Map<string, Item>>`. Items from reads and own writes only, without signal items.
  - `visible: () => boolean`, default `document.visibilityState !== 'hidden'`, replaced in tests.
- Produces on `CalendarStore`: `watch(): () => void`, which registers the range buckets in every group. `setRange` sets the range, then awaits `refresh()` in every group.
- Removes: `GroupStore.start()`.
- Values: `REFRESH_MS = 30_000`. A signal requests a spaced refresh (`SIGNAL_GAP_MS = 1000`). After a signal, the reads of its roots stay at `CONFIRM_MS = [2_000, 10_000, 30_000, 55_000]`.

- [ ] **Step 1: Write the failing tests**
- "refresh reads the union of interests once": two watchers with overlapping buckets, one `refresh()`. Each bucket is read once.
- "a hidden page gets no timed reads": fake timers, `visible` false, advance 90 s, no reads. Then set `visible` true and dispatch `visibilitychange`. One read follows.
- "the last unwatch stops the signal subscription": after unwatch, `fake.emit` changes nothing.
- "two watchers subscribe to the signal once": one signal, one publish.
- CalendarStore: "watch reads the range buckets on refresh in each group".

- [ ] **Step 2: Run them and watch them fail**

Run: `cd ui && npx vitest run src/store`

- [ ] **Step 3: Implement** as in the Interfaces block. `Calendar.svelte` calls `calendar.watch()` in place of `g.start()`. The Tauri path uses the same component, so it gets the same sync.

- [ ] **Step 4: Run all UI tests and svelte-check.** Expected: pass.

- [ ] **Step 5: Commit** `Make the group store the one owner of reads and signals`

### Task 3: Move the notifier onto the store

**Files:**
- Modify: `ui/src/notify/notifier.ts`, `ui/src/App.svelte`
- Test: `ui/src/notify/notifier.test.ts`

**Interfaces:**
- Consumes: Task 2 `watch`, `refresh`, `confirmed`.
- Produces: `Notifier.start()` registers the notifier buckets with `group.watch`. It ticks on each change of `group.confirmed`, and every `TICK_MS = 30_000` for reminders. It no longer calls `client.onSignal` or runs its own refresh timer. `Notifier.refresh()` stays for tests and reads its buckets through the store.

- [ ] **Step 1: Write the failing tests**
- "an invitation that arrives only by signal is not sent before a read confirms it": emit the signal, tick, nothing sent. Put the item in `fake.items`, advance past the 2 s confirm read. One notification.
- Replace the two signal tests from phase 2 with this one. Keep "does nothing before the first refresh" and the first-run tests.

- [ ] **Step 2: Run and watch it fail.** Run: `cd ui && npx vitest run src/notify`

- [ ] **Step 3: Implement.** The planner reads `get(group.confirmed)`.

- [ ] **Step 4: Run all UI tests and svelte-check.** Expected: pass.

- [ ] **Step 5: Commit** `Run the notifier from the group store and only on confirmed records`

### Task 4: Name the sender of a signal

**Files:**
- Modify: `dnas/tempo/zomes/coordinator/tempo/src/signals.rs`, `ui/src/tempo/client.ts`, `ui/src/store/group-store.ts`
- Test: `tests/src/tempo/tempo/signals.test.ts`, `ui/src/store/group-store.test.ts`

**Interfaces:**
- Produces: `TempoSignal::Changed { items, from: Option<AgentPubKey> }`. `recv_remote_signal` sets `from` to `call_info()?.provenance`. TS `TempoSignal = { type: 'Changed'; items: Item[]; from?: AgentPubKey }`.
- Produces: `mergeSignal(items: Item[], from?: AgentPubKey)` drops an item that is not deleted and whose `author` differs from `from`. A deleted item stays, because a person with the edit right can delete a revision that someone else wrote.

- [ ] **Step 1: Write the failing tests.** Tryorama: the received signal has `from` equal to the sender. UI: "a signal item written by someone other than the sender is dropped".
- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Build the hApp, run Tryorama and the UI tests.** Expected: pass.
- [ ] **Step 5: Commit** `Attach the sender to signals and drop items it did not write`

### Task 5: Batch writes and signals to online peers

**Files:**
- Modify: `ui/src/store/group-store.ts`, `ui/src/stores/clone-manager-store.ts`, `ui/src/App.svelte`, `ui/src/we.ts`
- Create: `ui/src/store/presence.ts` (port `signalTargets` from `../whatsnext/ui/src/presence.ts`)
- Test: `ui/src/store/presence.test.ts`, `ui/src/store/group-store.test.ts`

**Interfaces:**
- Produces: `Directory.online?(): Record<string, { status: string }> | undefined`. In the Moss applet view, App keeps the latest `weave.onPeerStatusUpdate` value and returns it. Elsewhere it returns `undefined`.
- Produces: `GroupStore.batch<T>(fn: () => Promise<T>): Promise<T>`. Inside `fn`, the store queues the signals of each write. At the end, peers are resolved once and the items go out in signals of at most `SIGNAL_CHUNK = 20` items. A failed signal logs a warning and does not throw.
- `peers()` sends to `signalTargets(members, b64, directory.online?.())`: online and inactive peers, or all members while no status is known.
- `apply()` runs inside `batch`.

- [ ] **Step 1: Write the failing tests**
- `presence.test.ts`: the three cases of `signalTargets` (no statuses, online and inactive kept, offline dropped).
- "apply sends one signal with both items": a split plan, `fake.notified.length` is 1 with 2 items.
- "a batch whose signal fails keeps its writes and does not throw".
- "with known statuses, signals go only to online peers".

- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run all UI tests and svelte-check.** Expected: pass.
- [ ] **Step 5: Commit** `Batch the signals of several writes and send them only to online peers`

### Task 6: No edits of records that are still arriving

**Files:**
- Modify: `ui/src/store/group-store.ts` (publish marks overlay items `provisional: true`), `ui/src/Calendar.svelte`, `ui/src/components/EventEditor.svelte`
- Test: `ui/src/store/group-store.test.ts`

**Interfaces:**
- Consumes: Task 1 `Item.provisional`.
- Produces: a provisional item cannot be dragged or resized (`disableDND`, `disableResize`). The editor opens it read-only with the line "This change is still arriving. You can edit it in a moment."

- [ ] **Step 1: Write the failing test.** "a signal item stays provisional up to the read that includes it".
- [ ] **Step 2: Run it and watch it fail.**
- [ ] **Step 3: Implement.** `update_record` keeps its local read.
- [ ] **Step 4: Run all UI tests and svelte-check.** Expected: pass.
- [ ] **Step 5: Commit** `Show records from signals read-only until a read confirms them`

### Task 7: Event identity that links can follow

**Files:**
- Modify: `ui/src/event/model.ts` (`uid`, `replaces`), `ui/src/store/group-store.ts`, `ui/src/components/EventEditor.svelte`
- Create: `ui/src/event/forward.ts`
- Test: `ui/src/event/forward.test.ts`, `ui/src/event/model.test.ts`, `ui/src/store/group-store.test.ts`

**Interfaces:**
- Produces: `EventContent.uid?: string` and `EventContent.replaces?: string` (root, base64). Both are in `KNOWN` and pass `dropBadFields` only as strings.
- Produces on `GroupStore`:
  - `createEvent` sets `uid` to `e.uid ?? crypto.randomUUID()`.
  - `apply` gives a split series a new `uid`, `replaces = b64(item.root)`, and the bucket `successor.<b64(item.root)>`. `splitFrom` stays as it is.
  - `replace(item: Item, e: EventContent, opts: { edit: EditRule; people: AgentPubKey[] }): Promise<Item>`. It runs in one `batch`. It creates the new record with the same `uid` and the successor bucket. It sets `replaces` to the old root. It sets `splitFrom` to the answer root of the old record. Then it deletes the old record.
  - `current(root: ActionHash, occurrence?: string): Promise<ActionHash>`. It follows the successor buckets with local reads.
- Produces: `followForward(root: string, successors: (root: string) => Promise<Item[]>, occurrence?: string): Promise<string>` in `forward.ts`. At each step: a deleted record always moves to its successor. Without an occurrence, move to the newest successor. With an occurrence key before the successor's `start`, stay. With no successor, stop. After 50 steps, stop.
- The editor lets the organizer change "Who can change this" on an existing event. Saving with a new rule calls `replace`.

- [ ] **Step 1: Write the failing tests**
- `forward.test.ts`: no successor returns the root. A deleted record moves on. A split twice, with an occurrence in the middle part, returns the middle root. Without an occurrence, it returns the last root. A loop of two records stops.
- `group-store.test.ts`: "a split series gets replaces, a new uid and the successor bucket". "replace keeps the uid, carries the answers and deletes the old record".
- `model.test.ts`: `uid` and `replaces` survive serialize and parse. A number in either field is dropped.

- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run all UI tests and svelte-check.** Expected: pass.
- [ ] **Step 5: Commit** `Give events a uid and a forward pointer that links can follow`

### Task 8: Fix the review's view bugs

**Files:**
- Modify: `ui/src/Calendar.svelte`, `ui/src/main.ts`, `ui/vite.config.ts`
- Create: `ui/src/event/ended.ts`
- Test: `ui/src/event/ended.test.ts`

**Interfaces:**
- The first scroll to now happens once per calendar. Later hidden-to-visible changes keep the place.
- The minute redraw runs only after a change in the set of ended events. `endedIds(items, now, tz): Set<string>` gives that set.
- The dev log bridge turns each argument into text without throwing. A cyclic object or a BigInt gives `String(value)`.
- The dev endpoint answers 403 to a request from a non-loopback address.

- [ ] **Step 1: Write the failing test.** `endedIds` returns the ids of ended occurrences only.
- [ ] **Step 2: Run it and watch it fail.**
- [ ] **Step 3: Implement all three.**
- [ ] **Step 4: Run all UI tests, svelte-check and the build.** Expected: pass.
- [ ] **Step 5: Commit** `Keep the scroll place, redraw only when an event ends, and harden the dev log bridge`

### Task 9: Documents

**Files:**
- Modify: `docs/superpowers/specs/2026-12-16-tempo-calendar-design.md`, `README.md`

- [ ] **Step 1:** Add three things to the spec. First, the sync design: one owner, interests, a timer while visible, signals to online peers, and provisional items. Second, event identity: `replaces`, `successor.<root>`, and `uid` as a matching key only. Third, the bucket `successor.<root>` in the bucket list.
- [ ] **Step 2:** Update the README paragraph on reads and signals.
- [ ] **Step 3:** Run all suites (UI, svelte-check, build, hApp, Tryorama, cargo). Record the DNA hash. No task touches the integrity zome, so the hash stays the same.
- [ ] **Step 4: Commit** `Document sync and event identity`

## Not in this plan

These review items wait for the phase 3 plan:

- the editor split, the render-info router and the store factory (finding 7)
- per-person reminders (finding 8)
- year buckets for series (finding 9)
- the integrity questions (finding 10)
- caching (finding 12)
