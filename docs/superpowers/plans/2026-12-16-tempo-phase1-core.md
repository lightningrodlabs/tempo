# Tempo Phase 1 (Core) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A working group calendar in Moss. It has the generic record DNA, live signals, a single-group view and a merged view. Events support create, edit, delete, drag, resize, duplicate, all-day, time zones and tags.

**Architecture:** One integrity entry type (`TempoRecord`: kind, creator, edit rule, people, JSON content) with an edit rule that validation enforces. The coordinator offers generic record functions, month buckets and a read-time fork resolution. The UI keeps all calendar meaning in plain TypeScript modules (event model, time, buckets, stores) under Vitest, and Svelte 4 components on Schedule-X 3.7.3.

**Tech Stack:** hdi 0.8.1, hdk 0.7.1, serde_json, `@holochain/client` 0.21, `@theweave/api` 0.7 (Moss 0.16), Svelte 4, Schedule-X 3.7.3 (calendar, drag-and-drop, resize, events-service), temporal-polyfill, Vitest, `@holochain-open-dev/tryorama` 0.21.

**Spec:** `docs/superpowers/specs/2026-12-16-tempo-calendar-design.md`

## Global Constraints

- hdi `=0.8.1`, hdk `=0.7.1`, holochain_serialized_bytes `=0.0.57`. One copy of `@holochain/client` (^0.21.2).
- `content` is a JSON text, at most 64 KB (65536 bytes). `kind` is 1 to 64 characters. `people` has at most 256 entries.
- `kind`, `creator` and `edit` never change on update. Nobody can change the edit rule.
- Edit right: the author is `creator`, or `edit` is `Anyone`, or `edit` is `People` and the author is in `prev.people`.
- Fork resolution (superseded on 2026-12-16 by the `revision_tree` crate; see `crates/revision_tree/README.md`): at a fork, an update by the creator wins over all other updates. Between other updates, the newest timestamp wins. If the creator wrote a delete, or it points at a revision on the winning path, the delete counts. Other deletes do not count.
- Buckets: `<kind>.<YYYY-MM>` for each UTC month a non-repeating item touches; `<kind>.repeating`; `invited.<agent key b64>`.
- Every content has `"v": 1`. Readers skip records they cannot decode. Writers keep unknown fields.
- A timed event: `start`/`end` local date-times + `tz` IANA name. All-day: `allDay: true`, `start`/`end` dates, no `tz`.
- In Moss, Tempo uses only the provisioned cell of each instance. The clone manager stays for use outside Moss.
- `notifyFrame` throws in the cross-group view (not used in phase 1).
- Zome payloads pass through `toPlain` before a call (Moss iframe bridge cannot clone proxies).
- UI stays on Svelte 4 and Schedule-X 3.7.3.

## Review Focus

1. An event that spans two UTC months (for example Dec 31 22:00 to Jan 1 02:00 in `America/New_York`) must appear in both months' views. Pinned in Task 3 (`bucketsFor`) and Task 4 (store range load).
2. An event created in `America/New_York` viewed from `Europe/Berlin` across a DST change must keep its wall time in its own zone. Pinned in Task 3 (`toViewer`).
3. Content from another client with a bad zone name, missing fields, or `end` before `start` must be skipped, not crash the view. Pinned in Task 3 (`parseEvent`).
4. A signal that arrives before gossip must show the item, and a later bucket read that does not yet include it must not drop it. Pinned in Task 4 (`GroupStore.merge`).
5. Dragging an all-day event must move dates only, never shift by the viewer's offset. Pinned in Task 3 (`fromScheduleX`).

## File Map

DNA:
- `dnas/tempo/zomes/integrity/tempo/src/lib.rs`: entry/link types, `validate`.
- `dnas/tempo/zomes/integrity/tempo/src/record.rs`: `TempoRecord`, `EditRule`, pure checks + unit tests.
- `dnas/tempo/zomes/coordinator/tempo/src/lib.rs`: `init`, module wiring.
- `dnas/tempo/zomes/coordinator/tempo/src/records.rs`: create/update/delete.
- `dnas/tempo/zomes/coordinator/tempo/src/read.rs`: fork resolution, `get_bucket`, `get_related`.
- `dnas/tempo/zomes/coordinator/tempo/src/signals.rs`: `notify`, `recv_remote_signal`.
- `tests/src/tempo/tempo/common.ts`, `tests/src/tempo/tempo/records.test.ts`, `tests/src/tempo/tempo/signals.test.ts`.

UI:
- `ui/src/plain.ts`: `toPlain` (copy of whatsnext's).
- `ui/src/tempo/client.ts`: `TempoClient`.
- `ui/src/event/model.ts`: event content type, parse, serialize.
- `ui/src/event/time.ts`: zone conversion, buckets.
- `ui/src/event/schedulex.ts`: mapping to and from Schedule-X.
- `ui/src/store/group-store.ts`, `ui/src/store/calendar-store.ts`.
- `ui/src/Calendar.svelte` (rewrite), `ui/src/components/EventEditor.svelte` (new), `ui/src/App.svelte`.
- `ui/public/weave.config.json`.

---

### Task 1: Integrity zome

**Files:**
- Create: `dnas/tempo/zomes/integrity/tempo/src/record.rs`
- Modify: `dnas/tempo/zomes/integrity/tempo/src/lib.rs`, `dnas/tempo/zomes/integrity/tempo/Cargo.toml` (add `serde_json = "1"`)

**Interfaces:**
- Produces:
  ```rust
  #[hdk_entry_helper] #[derive(Clone, PartialEq)]
  pub struct TempoRecord { pub kind: String, pub creator: AgentPubKey, pub edit: EditRule, pub people: Vec<AgentPubKey>, pub content: String }
  #[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
  pub enum EditRule { Creator, People, Anyone }
  pub enum EntryTypes { TempoRecord(TempoRecord) }
  pub enum LinkTypes { Bucket, Related }
  pub fn check_create(r: &TempoRecord, author: &AgentPubKey) -> Result<(), String>;
  pub fn check_update(prev: &TempoRecord, next: &TempoRecord, author: &AgentPubKey) -> Result<(), String>;
  pub fn check_delete(prev: &TempoRecord, author: &AgentPubKey) -> Result<(), String>;
  pub fn may_edit(prev: &TempoRecord, author: &AgentPubKey) -> bool;
  ```
  Name note: the spec calls the entry `Record`. It is `TempoRecord` to avoid the clash with Holochain's `Record`.

- [ ] **Step 1: Write unit tests in `record.rs` (`#[cfg(test)]`)**

Tests, with `a`, `b`, `c` fixed `AgentPubKey::from_raw_36(vec![n; 36])`:
- `create_valid`: kind "event", creator a, author a, content `{"v":1}` → Ok.
- `create_author_must_be_creator`: creator a, author b → Err.
- `create_rejects_bad_json`: content `{"v":` → Err.
- `create_rejects_big_content`: content `"\"" + "x".repeat(65536) + "\""` → Err. 65536-byte valid JSON → Ok.
- `create_rejects_kind_len`: "" → Err. 65 chars → Err. 64 chars → Ok.
- `create_rejects_too_many_people`: 257 → Err. 256 → Ok.
- `update_table`: for each `(edit, people, author, expected)`:
  `(Creator,[],a,Ok)`, `(Creator,[b],b,Err)`, `(People,[b],b,Ok)`, `(People,[b],c,Err)`, `(Anyone,[],c,Ok)`.
- `update_cannot_change_kind_creator_or_edit`: each change → Err, even with author a.
- `delete_table`: same table as update, via `check_delete`.

- [ ] **Step 2: Run, expect failure**

Run: `nix develop --command cargo test -p tempo_integrity`
Expected: compile errors (types missing).

- [ ] **Step 3: Implement `record.rs` and `lib.rs`**

`check_update` runs `check_content` (JSON parse with `serde_json::from_str::<serde_json::Value>`, size, kind, people), then the immutable fields, then `may_edit`. `lib.rs` `validate` follows `../whatsnext/dnas/whatsnext/zomes/integrity/whatsnext/src/lib.rs` (same `FlatOp` arms):
- create: `check_create(entry, action.author())`.
- update: `must_get_valid_record(update.original_action_address)`, decode `TempoRecord`, `check_update`.
- delete: `must_get_valid_record(deletes_address)`, decode, `check_delete`.
- create link `Bucket`: target must be an action hash of a `Create` whose entry decodes as `TempoRecord` (`must_get_valid_record`). `Related`: base and target must both be such creates.
- delete link: `must_get_action(link_add_address)`. Author must equal the create-link author.
- `genesis_self_check` → Valid.

- [ ] **Step 4: Run tests, expect pass**

Run: `nix develop --command cargo test -p tempo_integrity` → all pass. Then `npm run build:zomes` → Finished.

- [ ] **Step 5: Commit** `git commit -m "Add the TempoRecord integrity zome with the edit rule"`

---

### Task 2: Coordinator zome and Tryorama tests

**Files:**
- Create: `dnas/tempo/zomes/coordinator/tempo/src/{records,read,signals}.rs`, `tests/src/tempo/tempo/records.test.ts`, `tests/src/tempo/tempo/signals.test.ts`
- Modify: `dnas/tempo/zomes/coordinator/tempo/src/lib.rs`, `tests/src/tempo/tempo/common.ts`, `tests/package.json` (add `@msgpack/msgpack` already there)

**Interfaces:**
- Consumes: Task 1 types.
- Produces (zome `tempo`, serde names as written):
  ```rust
  pub struct CreateInput { pub kind: String, pub edit: EditRule, pub people: Vec<AgentPubKey>, pub content: String, pub buckets: Vec<String>, pub related_to: Vec<ActionHash> }
  pub struct UpdateInput { pub root: ActionHash, pub previous: ActionHash, pub people: Vec<AgentPubKey>, pub content: String, pub add_buckets: Vec<String> }
  pub struct Item { pub root: ActionHash, pub latest: ActionHash, pub author: AgentPubKey, pub timestamp: Timestamp, pub record: TempoRecord, pub deleted: bool }
  pub struct RelatedInput { pub base: ActionHash, pub kind: String }
  #[serde(tag = "type")] pub enum TempoSignal { Changed { items: Vec<Item> } }
  pub struct NotifyInput { pub peers: Vec<AgentPubKey>, pub signal: TempoSignal }
  #[hdk_extern] fn create_record(CreateInput) -> Item
  #[hdk_extern] fn update_record(UpdateInput) -> Item
  #[hdk_extern] fn delete_record(ActionHash) -> ()      // the revision to delete
  #[hdk_extern] fn get_item(ActionHash) -> Option<Item> // by root
  #[hdk_extern] fn get_bucket(String) -> Vec<Item>
  #[hdk_extern] fn get_related(RelatedInput) -> Vec<Item>
  #[hdk_extern] fn notify(NotifyInput) -> ()
  #[hdk_extern] fn recv_remote_signal(ExternIO) -> ()
  ```
  `create_record` sets `creator` to the calling agent. `update_record` copies `kind`, `creator`, `edit` from `previous`. Bucket base: `Path::from(bucket).path_entry_hash()`. `Related` link tag: the target's kind as UTF-8 bytes; `get_related` filters by it. `init` grants `recv_remote_signal` unrestricted (as `../whatsnext/.../coordinator/whatsnext/src/lib.rs`).

- [ ] **Step 1: Write Tryorama tests**

`common.ts`: `appSource`, `tempoCell(player)`, `call<T>(player, fn, payload)`, `sampleEvent(overrides)` returning a `CreateInput` with `kind: 'event'`, `edit: 'Anyone'` (unit enum serializes as a string), `content: JSON.stringify({ v: 1, title: 'Standup', start: '2026-12-17T10:00', end: '2026-12-17T10:30', tz: 'Europe/Berlin' })`, `buckets: ['event.2026-12']`.

`records.test.ts`:
- `alice creates, bob reads it from the bucket`: after dhtSync, `get_bucket('event.2026-12')` on bob has length 1, `JSON.parse(item.record.content).title === 'Standup'`, `deleted === false`, `root` equals `latest`.
- `edit rule table`: alice creates with `Creator`. Bob's `update_record` rejects (`rejects.toThrow()`). Alice creates with `People` and `people: [bob]`. Bob's update succeeds, carol's rejects. With `Anyone`, carol's succeeds.
- `the edit rule cannot change`: zome copies it, so call a second extern-free path: assert after alice's update that `item.record.edit` is still `'Creator'`.
- `latest wins, creator wins a fork`: alice creates `People` with `[bob]`. Bob updates from root (title "B"). Then alice updates from root (title "A") after bob → latest title "A". Second case: alice updates first ("A"), bob updates later from root ("B") → latest still "A" (creator wins over newer non-creator).
- `newest non-creator update wins`: `Anyone`. Bob then carol update from root → carol's title.
- `delete`: bob (`Anyone`) deletes latest → `deleted === true` on alice after sync. With `Creator`, bob's delete rejects.
- `related`: create event E, create `response` with `related_to: [E.root]`; `get_related({ base: E.root, kind: 'response' })` length 1, `kind: 'other'` length 0.
- `add_buckets`: update with `add_buckets: ['event.2027-01']` → item found in both buckets.

`signals.test.ts`: bob registers a signal handler. Alice `notify({ peers: [bob key], signal: { type: 'Changed', items: [item] } })`. Bob receives a signal with `type === 'Changed'` and `items[0].root` equal.

- [ ] **Step 2: Run, expect failure**

Run: `nix develop --command bash -c 'npm run build:happ && npm t -w tests'`
Expected: zome function not found.

- [ ] **Step 3: Implement the coordinator**

Fork resolution in `read.rs`:
```
resolve(root):
  visit the update tree from root with get_details(hash, GetOptions::default());
  record each node: action (author, timestamp), entry, its updates, its deletes
  walk from root: children = node.updates
    pick the newest child authored by creator; else the newest child (tie: larger hash)
  latest = last node on the walk
  deleted = any delete in the tree whose author == creator,
            or whose deletes_address is on the walk
  return Item { root, latest, author: latest.author, timestamp: latest.timestamp, record, deleted }
```
Skip a root whose details are not found yet. `get_bucket` resolves each link target, skipping duplicates.

- [ ] **Step 4: Run, expect pass**

Run: `nix develop --command bash -c 'npm run build:happ && npm t -w tests'` → all files pass.

- [ ] **Step 5: Commit** `git commit -m "Add the tempo coordinator: records, buckets, fork resolution and signals"`

---

### Task 3: UI test setup, client, event model and time

**Files:**
- Create: `ui/src/plain.ts`, `ui/src/tempo/client.ts`, `ui/src/event/model.ts`, `ui/src/event/time.ts`, `ui/src/event/schedulex.ts`, tests beside each as `*.test.ts`, `ui/vitest.config.ts`
- Modify: `ui/package.json` (add `vitest ^1.6.0`, `jsdom ^24`. Script `"test": "vitest run"`. Deps `@schedule-x/drag-and-drop`, `@schedule-x/resize`, `@schedule-x/events-service` all `3.7.3`)

**Interfaces:**
- Consumes: Task 2 zome names and types.
- Produces:
  ```ts
  // tempo/client.ts
  export type EditRule = 'Creator' | 'People' | 'Anyone';
  export interface TempoRecord { kind: string; creator: AgentPubKey; edit: EditRule; people: AgentPubKey[]; content: string }
  export interface Item { root: ActionHash; latest: ActionHash; author: AgentPubKey; timestamp: number; record: TempoRecord; deleted: boolean }
  export type TempoSignal = { type: 'Changed'; items: Item[] };
  export type CellRef = { role_name: string } | { cell_id: CellId };
  export class TempoClient {
    constructor(client: AppClient, cell: CellRef);
    myPubKey: AgentPubKey;
    createRecord(i: { kind: string; edit: EditRule; people: AgentPubKey[]; content: string; buckets: string[]; related_to: ActionHash[] }): Promise<Item>;
    updateRecord(i: { root: ActionHash; previous: ActionHash; people: AgentPubKey[]; content: string; add_buckets: string[] }): Promise<Item>;
    deleteRecord(revision: ActionHash): Promise<void>;
    getBucket(bucket: string): Promise<Item[]>;
    notify(peers: AgentPubKey[], signal: TempoSignal): Promise<void>;
    onSignal(cb: (s: TempoSignal) => void): () => void;  // filters SignalType.App, zome 'tempo', this cell's dna hash
  }
  // event/model.ts
  export interface EventContent { v: 1; title: string; description?: string; location?: string; tags: string[];
    allDay?: boolean; start: string; end: string; tz?: string; [k: string]: unknown }
  export function parseEvent(json: string): EventContent | undefined;
  export function serializeEvent(next: EventContent, previousJson?: string): string; // keeps unknown fields of previous
  // event/time.ts
  export function isValidZone(tz: string): boolean;
  export function eventRange(e: EventContent): { start: Temporal.ZonedDateTime; end: Temporal.ZonedDateTime } | { start: Temporal.PlainDate; end: Temporal.PlainDate };
  export function toViewer(e: EventContent, viewerTz: string): { start: Temporal.ZonedDateTime | Temporal.PlainDate; end: Temporal.ZonedDateTime | Temporal.PlainDate };
  export function bucketsFor(kind: string, e: EventContent): string[];   // UTC months touched
  export function monthBuckets(kind: string, from: Temporal.PlainDate, to: Temporal.PlainDate): string[];
  // event/schedulex.ts
  export interface CalendarItem { groupId: string; item: Item; event: EventContent }
  export function toScheduleX(ci: CalendarItem, viewerTz: string): { id: string; title: string; start: Temporal.ZonedDateTime | Temporal.PlainDate; end: Temporal.ZonedDateTime | Temporal.PlainDate; calendarId: string; location?: string; description?: string };
  export function idOf(groupId: string, root: ActionHash): string;            // `${groupId}|${b64(root)}`
  export function parseId(id: string): { groupId: string; root: string };
  export function fromScheduleX(original: EventContent, moved: { start: Temporal.ZonedDateTime | Temporal.PlainDate; end: Temporal.ZonedDateTime | Temporal.PlainDate }): EventContent;
  ```
  Wall-time format: `YYYY-MM-DDTHH:mm` (`PlainDateTime.toString({ smallestUnit: 'minute' })`). All-day `end` is exclusive (`2026-12-18` for a one-day event on the 17th). For Schedule-X, all-day end is inclusive: `toScheduleX` subtracts a day, `fromScheduleX` adds it back.

- [ ] **Step 1: Write tests**

`model.test.ts`:
- `parseEvent` returns the event for a valid timed and a valid all-day content.
- returns `undefined` for: not JSON; `v` not 1. Missing title. Timed with bad zone `'Mars/Base'`; `end` before `start`; `end` equal to `start`.
- `serializeEvent(next, prev)` keeps `prev.futureField` and overwrites `title`.

`time.test.ts`:
- `toViewer` of `{start:'2027-03-29T10:00', end:'2027-03-29T11:00', tz:'America/New_York'}` in `Europe/Berlin` gives `16:00`, because both zones are on summer time (US from Mar 14 2027, EU from Mar 28 2027). The same event on `2027-03-20` gives `15:00`.
- `bucketsFor('event', {start:'2026-12-31T22:00', end:'2027-01-01T02:00', tz:'America/New_York'})` → `['event.2027-01']` (UTC Jan 1 03:00–07:00). With `tz:'UTC'` and same wall times → `['event.2026-12','event.2027-01']`.
- All-day `{start:'2026-12-31', end:'2027-01-02', allDay:true}` → both months.
- `monthBuckets('event', 2026-12-28, 2027-02-03)` → three buckets.

`schedulex.test.ts`:
- `toScheduleX` of a one-day all-day event gives start = end = the same `PlainDate`.
- `fromScheduleX` of that event moved to `2026-12-20` gives `start '2026-12-20'`, `end '2026-12-21'`, no `tz`.
- A timed event in `America/New_York` dragged in a `Europe/Berlin` view to Berlin `17:00` stores `11:00` with `tz` still `America/New_York`.
- `parseId(idOf('g1', root))` round-trips.

`client.test.ts`: with a fake `AppClient` recording `callZome` args: `createRecord` calls `{ role_name:'tempo', zome_name:'tempo', fn_name:'create_record' }` with a plain payload; `onSignal` ignores signals for another zome.

- [ ] **Step 2: Run, expect failure**: `npm test -w ui` → modules not found.
- [ ] **Step 3: Implement the modules.** `isValidZone` uses `Temporal.TimeZone`-free check: `try { Temporal.Now.zonedDateTimeISO(tz); return true } catch { return false }`.
- [ ] **Step 4: Run, expect pass**: `npm test -w ui` and `npm run check -w ui` → 0 errors.
- [ ] **Step 5: Commit** `git commit -m "Add the UI client, event model, time and Schedule-X mapping"`

---

### Task 4: Stores

**Files:**
- Create: `ui/src/store/group-store.ts`, `ui/src/store/calendar-store.ts`, tests beside each

**Interfaces:**
- Consumes: Task 3.
- Produces:
  ```ts
  export interface GroupMeta { id: string; name: string; color: string }
  export class GroupStore {
    constructor(meta: GroupMeta, client: TempoClient, peers: () => Promise<AgentPubKey[]>);
    items: Readable<Map<string, Item>>;           // key: b64 root
    loadMonths(buckets: string[]): Promise<void>; // reads each bucket once per call, merges
    merge(items: Item[]): void;
    createEvent(e: EventContent): Promise<Item>;
    updateEvent(item: Item, e: EventContent): Promise<Item>;  // add_buckets = bucketsFor(next) minus bucketsFor(old)
    deleteEvent(item: Item): Promise<void>;
    start(): () => void;   // subscribes to signals, returns stop
  }
  export class CalendarStore {
    constructor(groups: GroupStore[], viewerTz: string);
    groups: GroupStore[];
    events: Readable<CalendarItem[]>;   // non-deleted, decodable events from all groups
    setRange(from: Temporal.PlainDate, to: Temporal.PlainDate): Promise<void>; // loads monthBuckets in every group
    group(id: string): GroupStore | undefined;
  }
  export const GROUP_COLORS: string[];  // 8 colors
  ```
  `merge` rule: for one root, keep the item with the larger `timestamp`. On equal timestamps prefer `deleted: true`. A bucket read never removes an item. Each write calls `client.notify(await peers(), { type:'Changed', items:[item] })` after the local merge. A notify failure is logged and ignored. A delete merges `{...item, deleted:true}` and notifies.

- [ ] **Step 1: Write tests** with a fake `TempoClient`:
- `merge keeps the newer item and never drops on a bucket read`: merge item ts 2, then `loadMonths` where the fake bucket returns the ts 1 version → title from ts 2. Then bucket returns nothing → item still there.
- `createEvent writes buckets from bucketsFor and notifies peers`: fake records `createRecord` input `buckets` equal `['event.2026-12']`, `edit 'Anyone'`; `notify` called with peers from `peers()`.
- `updateEvent adds only new buckets`.
- `a signal merges its items` via the fake's `onSignal`.
- `CalendarStore.events` skips deleted items and items whose content `parseEvent` rejects, and includes items from two groups with their `groupId`.
- `setRange` calls `getBucket` for the three months on each group.
- [ ] **Step 2: Run, expect failure**: `npm test -w ui`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect pass**: `npm test -w ui`, `npm run check -w ui`.
- [ ] **Step 5: Commit** `git commit -m "Add the group and calendar stores"`

---

### Task 5: Calendar and event editor (single group and outside Moss)

**Files:**
- Rewrite: `ui/src/Calendar.svelte`
- Create: `ui/src/components/EventEditor.svelte`
- Modify: `ui/src/App.svelte` (build one `GroupStore` + `CalendarStore` for the active cell), `ui/src/stores/clone-manager-store.ts` (`TempoStore` gains `calendar: CalendarStore`)

**Interfaces:**
- Consumes: Task 4.
- Produces: `Calendar.svelte` props `{ calendar: CalendarStore }`; `EventEditor.svelte` props `{ calendar: CalendarStore; draft: EditorDraft | undefined }` and events `close`.
  ```ts
  export type EditorDraft = { mode: 'new'; groupId?: string; event: EventContent } | { mode: 'edit'; groupId: string; item: Item; event: EventContent };
  ```

Behavior:
- Schedule-X with views day, week, month grid, month agenda. Plugins `createDragAndDropPlugin(15)`, `createResizePlugin(15)`, `createEventsServicePlugin()`. `timezone` = viewer zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`).
- `callbacks.onRangeUpdate(range)` → `calendar.setRange`. `onEventUpdate(updated)` (drag or resize) → `fromScheduleX` → `group.updateEvent`. `onEventClick` → editor in `edit` mode. `onDoubleClickDateTime(dt)` → editor `new`, 1 hour. `onDoubleClickDate(date)` → editor `new`, all-day.
- `calendar.events` changes → `eventsService.set(events.map(toScheduleX))`. Calendars config: one `calendarId` per group with its color.
- Editor (`sl-dialog`): title, all-day switch, start, end (date or datetime-local), zone (`sl-select` of `Intl.supportedValuesOf('timeZone')`, default viewer zone), location, description, tags (comma text → trimmed, unique, empty dropped), group select (shown when more than one group. Default the last used, saved in `localStorage` key `tempo.lastGroup`). Buttons: Save, Delete (edit only), Duplicate (edit only: opens a `new` draft with the same content and group, unsaved). Save is disabled until `parseEvent(serializeEvent(draft))` is defined. A failed write shows the error text in the dialog and keeps the draft.
- An event the viewer may not edit (`edit` not satisfied, per the Global Constraints rule) opens read-only and drag is refused (Schedule-X `_options.disableDND` on that event).

- [ ] **Step 1:** Implement. Remove the sample events.
- [ ] **Step 2: Verify**: `npm run check -w ui` → 0 errors; `npm test -w ui` → pass; `npm run build -w ui` → built.
- [ ] **Step 3: Verify by hand**: `npm start` (2 hc-spin agents, outside Moss, create a network first): create a timed event in agent 1, see it in agent 2 without reload. Drag it. Resize it. Make an all-day event. Duplicate. Delete.
- [ ] **Step 4: Commit** `git commit -m "Add the calendar view and event editor"`

---

### Task 6: Moss views (single group and cross-group)

**Files:**
- Create: `ui/public/weave.config.json` → `{ "crossGroupView": true }`, `ui/src/moss.ts`
- Modify: `ui/src/App.svelte`

**Interfaces:**
- Consumes: Tasks 4 and 5.
- Produces:
  ```ts
  // moss.ts
  export async function groupsFromRenderInfo(weave: WeaveClient): Promise<{ meta: GroupMeta; client: AppClient; profiles: ProfilesClient }[]>;
  export function colorFor(index: number): string; // GROUP_COLORS[index % 8]
  ```
  Applet view: one entry, `meta.id` = b64 applet hash, name = `renderInfo.groupProfiles[0]?.name ?? 'Group'`, role `tempo`. Cross-group view: one entry per `renderInfo.applets` key, name from `weave.appletInfo(hash)` → `groupsHashes[0]` → `weave.groupProfile(hash)?.name`, sorted by name, then colored by index. Peers for notify: `profiles.getAgentsWithProfile()` minus self.

- [ ] **Step 1:** Implement. App.svelte no longer throws on `cross-group-view` and skips the clone manager in Moss.
- [ ] **Step 2: Verify**: `npm run check -w ui`, `npm test -w ui`, `npm run build -w ui`.
- [ ] **Step 3: Verify in Moss**: `npm run start:moss`: in Zippy create an event in the group view. Zerbina sees it live. Zippy opens the cross-group view (Moss icon, Tempo) and sees it colored by group. Drag it there. Zerbina sees the move.
- [ ] **Step 4: Commit** `git commit -m "Add the Moss group and cross-group views"`

---

### Task 7: Final verification

- [ ] `nix develop --command bash -c 'cargo test -p tempo_integrity && npm run build:happ && npm t -w tests'` → all pass.
- [ ] `npm test -w ui && npm run check -w ui && npm run build -w ui` → pass, 0 errors.
- [ ] README: add the data model in two lines and `npm test -w ui`. Commit.
