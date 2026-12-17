# Tempo architecture review

Date: 2026-12-17. Branch `phase2` at 2b3922e. Scope: the spec, both plans, the zomes, `crates/revision_tree`, `ui/src`, the tests, and the commits 67c9580..HEAD. No code was changed. The UI unit tests pass (185 tests).

## Verdict

Ready with changes. The data model is sound and needs no integrity change for anything on the list: assets, Google ids, busy copies, find-a-time, reminders, working hours and a "Me" group all fit the generic record and free-text buckets. The pure TypeScript modules for events, repeats, scopes and notifications are well separated and well tested. The weak part is sync in the UI. Reads are started from four places, the signal is subscribed twice, nothing re-reads the main screen after the switch to local reads, receivers drop delete signals, and revisions are compared by timestamp. Phase 3 adds more readers (busy, block, find-a-time) and bulk writers (busy copy, import), so fix sync first. Second, decide what an event's stable identity is before any WAL points at one, because splits and delete-and-recreate change the root hash.

## Findings, ranked by cost if left unfixed

### 1. Sync has no single owner, and the main screen goes stale after the switch to local reads

Evidence:
- Reads start from `Calendar.svelte:140-146` (range change), `notify/notifier.ts:31` and `:73` (every 60 s, applet view only, this and next UTC month), `components/Attendees.svelte:45` and `store/group-store.ts:216` (confirm loop).
- The signal is subscribed twice for the same group in the applet view: `Calendar.svelte:185` (through `GroupStore.start`, `group-store.ts:230`) and `notifier.ts:77`.
- Reads are local by default (`tempo/client.ts:95-105`). The cross-group view and the Tauri app (`stores/clone-manager-store.ts:119`) have no periodic read at all.

Effect: In the cross-group view, which the spec makes the main screen, a record that arrives by gossip and not by signal shows only when the person changes the range. This covers every write made while the viewer was offline, and the records that gossip brings after Moss starts. Signals reach only online peers, so this is the normal case, not an edge case. Each new feature that needs data (busy, block, find-a-time) will add its own reader and timer, and the overlaps grow.

Change: Make the group store the one owner of sync. It subscribes to the signal once, when it is created, not from a component. Views and the notifier register interests (sets of buckets). The store re-reads the union of interests on a coalesced timer while visible, on visibility change, and after signals, as `../whatsnext/ui/src/sync.ts` (`coalesce`) does. The notifier reads the store and stops calling `client.onSignal`. Integrity zome: no.

### 2. Receivers drop delete signals

Evidence: `deleteEvent` signals `{ ...item, deleted: true }` with the timestamp of the last revision (`group-store.ts:142-144`). A receiver that holds that revision skips it, because `have.timestamp >= item.timestamp` (`group-store.ts:91`). The confirm loop also counts it as confirmed at once (`group-store.ts:200-202`, `:214`), so no read follows.

Effect: A deleted event stays on every peer's screen. In the applet view it goes at the next 60 s notifier refresh, if it is in this or next month. In the cross-group view and in Tauri it stays until the person changes the range.

Change: Compare revisions, not timestamps (see 3). At equal revision, a deleted item wins, as `merge` already does. Integrity zome: no.

### 3. Timestamps stand in for revision identity, and an old read can overwrite a new write

Evidence: `merge` replaces each root with whatever a read returns (`group-store.ts:75-81`). A read that starts before a write and ends after it puts the old revision back. Range reads (`calendar-store.ts:70`) and the 60 s notifier refresh both race with drags and saves. Overlays and confirmation compare timestamps from different authors (`group-store.ts:81`, `:91`, `:202`).

Effect: An event that a person just dragged can jump back until the next read. A peer whose clock runs behind has its signaled change ignored, and with finding 1 that change may not show for a long time.

Change: Identify a revision by its `latest` hash. Keep a per-root write counter and drop read results for a root that was written after the read began. Treat an overlay as confirmed when a read returns the same `latest`, or a revision that builds on it. If the UI cannot tell ancestry, add the held revision hashes to `Item` in the coordinator. Integrity zome: no.

### 4. The root hash is the event's identity, but it changes

Evidence: "This and following" creates a new record (`group-store.ts:157-161`, `event/scope.ts:153-176`). The fixed rule that the edit rule never changes means a change of rule is delete and recreate. Answers follow a split through `splitFrom` (`event/response.ts`, `rootsOf`), but nothing else does. `we.ts:12-13` has no creatables or asset info yet.

Effect: This is the one fixed decision that causes a real problem. Once WALs exist, a Moss link, an attached asset, or a notification's `aboutWal` that points at a root opens the ended old series after a split, or a deleted record after a rule change. Answers are lost on a recreate.

Change: Decide before the first WAL ships. Point WALs at the first root of a series chain, with `{ occurrence }` in the context. When a record replaces another, store `replaces` in its content (as `splitFrom` does) and link it from a bucket such as `successor.<old root>`. The asset view and `getAssetInfo` follow that bucket forward. Integrity zome: no.

### 5. Edits of records known only from a signal fail

Evidence: `update_record` reads the previous revision with `GetOptions::local()` (`dnas/tempo/zomes/coordinator/tempo/src/records.rs:64`). The UI lets a person drag or edit an overlay item that gossip has not brought yet (`Calendar.svelte` `onEventUpdate`, `EventEditor.svelte` save).

Effect: Right after a peer's change arrives by signal, a drag or save fails with "The previous revision was not found". Busy copy in phase 3 updates records that may also be provisional.

Change: In `update_record`, fall back to a network get when the local get misses. This is a write, so a network wait is acceptable and the read default stays local. Or mark overlay items as provisional and disable editing until confirmed. Integrity zome: no.

### 6. There is no path for bulk writes

Evidence: Each write awaits `directory.members()` and then one `notify` to every member, online or not (`group-store.ts:57-59`, `:102-120`). There is no batch call in the store or the coordinator.

Effect: An import of 500 events is 500 writes, 500 member lookups and 500 signals to every member. Busy copy reconciliation in phase 3 has the same shape on each visit to the merged view. The save dialog also waits for the signal step.

Change: Add a batch write to the store that resolves peers once and sends the changed items in a few signals. Add `online()` to `Directory` and send only to online peers, as `../whatsnext/ui/src/presence.ts` does with Moss peer statuses. Peers who get no signal rely on the refresh from finding 1. A `create_records` batch extern in the coordinator is optional. Integrity zome: no.

### 7. UI boundaries do not fit asset views or mobile

Evidence:
- `EventEditor.svelte` depends on `CalendarStore` (`:37`, `:55`, `:65`, `:99`, `:193-196`), keeps the last group in localStorage, and runs the scope flow (`:137-145`). `Calendar.svelte:65-68` runs the same scope flow for drags.
- `App.svelte:54-55` throws on every view other than main. Notifier wiring sits in `App.svelte:73-78`.
- The Tauri path builds a calendar with one group only and no notifier (`stores/clone-manager-store.ts:119`).

Effect: An asset view of one event has no `CalendarStore`. A mobile event screen needs a full page, not a 36rem dialog. Each new entry point would copy the store setup from `App.svelte`.

Change: Split the editor into an event view (details, participants, answer, built from a group store, an item and an occurrence) and an event form. Move "save with scope" into one module that both drag and form call. Give `App.svelte` a small router over render info: main, cross-group, event asset, calendar-view asset. Add one function that builds the stores, sync and notifier for Moss or Tauri. `CalendarStore` already takes many groups, so a merged Tauri view is mostly wiring. Integrity zome: no.

### 8. Reminders live in shared event content

Evidence: `reminders` is a field of the event (`event/model.ts`, spec "Content of each kind"). The notifier uses it for every viewer (`notify/plan.ts:74`).

Effect: The organizer's reminder list applies to everyone. A participant who wants a different reminder needs the edit right, and changing it changes it for all. The coming reminders work will meet this at once.

Change: Keep `event.reminders` as the organizer's default. Store a person's own reminders in their `response` record, which is already per person, per event, and `Creator` only. Integrity zome: no.

### 9. Reads of repeating events grow without limit

Evidence: Every series goes into `event.repeating` and stays there, including ended and deleted ones and each series that a split creates. Each read resolves every record's full update tree, with one `get_details` per revision (`coordinator/tempo/src/read.rs:117-128`). The notifier repeats this every minute.

Effect: Read cost on each range change and each refresh grows with the group's history, not with what is visible. This matters most on mobile.

Change: Add year buckets for series, `event.repeating.<YYYY>` for each year a bounded series touches, plus `event.repeating.open` for series without an end. Readers read the years in range plus `open`. Ending a series adds its year buckets. Do this before data builds up. Integrity zome: no.

### 10. Integrity zome: no change is forced, but decide three things now

Evidence and effect:
- `MAX_CONTENT` is 64 KB (`dnas/tempo/zomes/integrity/tempo/src/record.rs:4`). Every override and exdate of a series lives in its content. A long daily series with many exceptions, or a Google import of one, can pass the limit, and then nobody can edit it. Raising the limit later changes the DNA.
- There is no private entry type. Device storage is enough for Google sync cursors and settings in milestone 1. If that state must follow a person across devices or reinstalls, it needs a private entry, which is an integrity change.
- The DNA includes `hc_zome_profiles_integrity` from an external git tag (`dnas/tempo/zomes/integrity/profiles/Cargo.toml:11`). Any bump of that tag changes the DNA hash. In Moss, Tempo uses the group's profiles, not this zome.
- `may_edit` checks one agent key (`record.rs`). If a phone ever joins the same network under a different key, the person cannot edit their own events. Milestone 2 should decide whether a phone is a separate person.

Change: Groups hold only test data now, so this is the cheapest moment for an integrity change. If any of these is wanted, make all of them in one change, now or together with the next forced change (a Holochain upgrade). Google ids need no integrity change. Put them in a new content field such as `source` (not `external`, which already means people outside Moss in `event/model.ts`) and add a bucket such as `source.google.<id>` to find duplicates on re-import.

### 11. Signal items are not checked

Evidence: `recv_remote_signal` emits whatever arrives (`coordinator/tempo/src/signals.rs`). The UI shows it (`group-store.ts:87-95`), and the notifier ticks on it at once (`notifier.ts:77-79`).

Effect: Any member can make a fake event, with any creator, appear on others' screens for 60 s and raise a "You are scheduled" notification. The risk is low in trusted groups.

Change: In `recv_remote_signal`, attach the sender from `call_info()?.provenance`, and have the UI drop items whose `author` differs. Send notifications only for confirmed items. Integrity zome: no.

### 12. Memory and CPU on each change

Evidence: The store never evicts items. Each publish recomputes every group, parses every content and expands every series (`calendar-store.ts:25-50`), then resets all Schedule-X events (`Calendar.svelte` `show`). The double signal subscription (finding 1) does this twice per signal.

Effect: Fine on desktop today. On a phone with a year of history it will lag.

Change: Cache parsed content by `latest`, drop items far outside the range, and recompute only the group that changed. Integrity zome: no.

## Before phase 3

1. Compare revisions by `latest`, not timestamp. Fix dropped delete signals and the old-read-overwrites-write race (findings 2 and 3).
2. Make the group store the one owner of sync: one subscription, registered interests, a coalesced refresh while visible. Move the notifier onto the store (finding 1).
3. Add a batch write path and send signals only to online peers (finding 6). Busy copy depends on it.
4. Let writes on provisional items work, by a network fallback in `update_record` or by disabling edits (finding 5).
5. Decide event identity for WALs and add the `replaces` forward pointer (finding 4). This must happen before assets, and before `aboutWal` in notifications.
6. Split `EventEditor` into view and form, move the scope flow into one module, and add the render-info router and store factory (finding 7).
7. Decide the integrity items in finding 10. If any is wanted, make one change now.
8. Put per-person reminders in the response record (finding 8), and year buckets for series (finding 9), before data builds up.

## Bugs in commits since 67c9580

- 15ab65e: the confirm loop counts a delete signal as confirmed at once (`group-store.ts:200-202`), so it does not fix the dropped delete of finding 2.
- 15ab65e: when no read confirms a signaled item, it does not disappear at 60 s as documented. Expiry is checked only in `publish` (`group-store.ts:61-68`), which runs only on the next merge. The item stays until some unrelated change, and then vanishes at an odd moment.
- 15ab65e: the notifier subscribes to the same signal as the calendar (`notifier.ts:77`). Each signal publishes twice and redraws the calendar twice. The notifier also sends "You are scheduled" for an item that no read has confirmed yet, and logs it as sent.
- f05acab: with local reads as the default, nothing re-reads the visible range in the cross-group view or in Tauri. Records that arrive by gossip do not show until the range changes (finding 1). The README sentence "reads it locally until gossip confirms it" holds only for signaled records.
- 2b3922e: the calendar scrolls back to the current time on every change from hidden to visible, not only the first (`Calendar.svelte:116-127`, `hidden = !visible` re-arms it). A person who scrolls, switches Moss tabs and comes back loses their place. Keep a flag that is set after the first scroll.
- 66f7141: the dev log bridge calls `JSON.stringify` on each argument (`main.ts`). A cyclic or BigInt argument throws from inside `console.warn`, which turns a handled error into a thrown one in dev builds. The dev middleware also accepts writes from any host on the LAN (`vite.config.ts`, host `0.0.0.0`). Dev only.
- 66f7141, not reproduced: the redraw each minute (`Calendar.svelte:184`) resets all Schedule-X events. If it fires during a drag or resize, it may replace the event being dragged. Worth a manual check, or skip the redraw while a drag is active.

3006abf has no bugs that I found.

## Fine as is

- `revision_tree`: the rule, its convergence, and its tests. The coordinator builds the tree from `get_details` and uses the creator as arbiter, as the spec says.
- Integrity validation: create and update shape, immutable `kind`, `creator` and `edit`, the edit rule table, link targets, and author-only link deletes. Unit tests cover each rule.
- The generic record and free-text buckets carry busy, block, find-a-time (`response.<agent>` gives other people's declines), a "Me" group and import ids without DNA changes.
- The `{ input, local }` read shape keeps network reads available for sharding or a zero-arc phone. Make the default a per-client setting so mobile can choose.
- `serializeEvent` keeps fields it does not know, so new fields (assets, source ids) are safe across versions.
- Event logic in plain modules (`event/`, `notify/plan.ts`) with good tests: repeat expansion in the event's own zone, scope plans, the UTC month padding, and the answer rules across a split.
- The notifier takes the send function as a parameter, so a Tauri notification sink attaches there. `SentLog` prevents repeats across frames.
