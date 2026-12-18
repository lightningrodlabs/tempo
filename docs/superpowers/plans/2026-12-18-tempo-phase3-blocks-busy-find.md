# Phase 3 Implementation Plan: blocked time, busy copy, visibility toggles, find a time

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can block time, set working hours, hide groups and people, and find a free time for an event. The merged view copies each person's time into their other groups as busy records without details.

**Architecture:** Two new record kinds, `block` and `busy`, use the generic DNA with no DNA change. Plain TypeScript modules in `ui/src/busy/` and `ui/src/find/` hold every rule: parsing, the copies that a group needs, the reconcile, the lanes and the free slots. `BusySync` runs the reconcile in the merged view only. `CalendarStore` gains stores for boxes, bands and the hidden filter. The Svelte parts only draw and call these modules.

**Tech Stack:** Svelte 4, TypeScript, Shoelace 2, Schedule-X 3.7.3, Vitest, temporal-polyfill.

**Spec:** `docs/superpowers/specs/2026-12-16-tempo-calendar-design.md`. Read the sections "Content of each kind", "Buckets", "Busy copy", "Find a time" and "Blocked time, busy copy and find a time on screen".

## Global Constraints

- No DNA change. No Rust change.
- Zome reads default to local. Never make a network read the default.
- A `block` and a `busy` record have the edit rule `Creator` and no people.
- A reader skips a record that it cannot decode. A writer keeps the fields that it does not know.
- Every rule lives in a plain TypeScript module with Vitest tests. A Svelte component holds no rule.
- Svelte 4 markup holds no TypeScript casts or typed inline handlers. Put them in script functions.
- All views and the notifier read through `GroupStore.watch`. No component calls the zome on its own.
- Dialogs use `--tempo-dialog-radius`.
- Exact copy, used verbatim:
  ```
  Event
  Blocked time
  Name
  Level
  Not available
  Prefer not
  My time
  Working hours
  Add blocked time
  Busy in other groups
  Share my busy time
  Show the group name
  People
  Busy
  Find a time
  Back to people
  Suggested times
  No free time in these three days
  ```
- Run the tests with `cd ui && npx vitest run`. Run `npx svelte-check` (0 errors) and `npm run build` at the end of each task.
- Markdown follows a plain-English lint hook: no semicolons, no em-dashes.
- Commit messages have no Claude footer or co-author line.

## Review Focus

- A read of one group fails, or did not finish yet: the busy run deletes nothing in any group.
- Two tabs or two devices run the copy at the same time: the next run keeps one record for each source and deletes the rest.
- The device storage holds broken JSON, or lost the salt: the settings fall back to the defaults, and the copies are replaced without duplicates.
- A repeating event with one declined occurrence and one moved occurrence: the copy skips the first and shows the second at its new time.
- A daylight saving change inside the window: working hours stay at the same wall time, and an all-day block covers the whole local day.

---

### Task 1: Block and busy content, and writes of any kind

**Files:**
- Create: `ui/src/busy/model.ts`, `ui/src/busy/model.test.ts`
- Modify: `ui/src/store/group-store.ts`, `ui/src/store/group-store.test.ts`

**Interfaces:**
- Produces, in `busy/model.ts`:
  ```ts
  export type Level = 'absolute' | 'tentative' | 'prefer-not';
  export const WORKING_HOURS = 'working-hours';
  /** The time fields of an event. */
  export interface TimeFields { start: string; end: string; tz?: string; allDay?: boolean; rrule?: string; exdates?: string[] }
  export interface BlockContent extends TimeFields { v: 1; level: string; category: string; [key: string]: unknown }
  export interface BusyContent extends TimeFields { v: 1; level: string; source: string; outside?: boolean; group?: string; [key: string]: unknown }
  export function parseBlock(json: string): BlockContent | undefined;
  export function parseBusy(json: string): BusyContent | undefined;
  /** The JSON of `next`, with the unknown fields of `previousJson`. */
  export function serializeTimed(next: BlockContent | BusyContent, previousJson?: string): string;
  /** The time fields as an event with an empty title, for `occurrences()`. */
  export function timeOf(t: TimeFields): EventContent;
  /** A level that this client does not know counts as 'absolute'. */
  export function levelOf(level: string): Level;
  /** `<kind>.repeating` or the month buckets, plus `<kind>.<agent>`. */
  export function recordBuckets(kind: 'block' | 'busy', t: TimeFields, author: AgentPubKey): string[];
  /** A new block with the time fields of `e`, the level 'absolute' and an empty category. */
  export function newBlock(e: EventContent): BlockContent;
  ```
- Produces, in `GroupStore`:
  ```ts
  /** Creates a record of `kind` with the rule Creator and no people. */
  createOther(kind: string, content: string, buckets: string[]): Promise<Item>;
  /** Updates a record of any kind. */
  updateOther(item: Item, content: string, addBuckets: string[]): Promise<Item>;
  ```
  Both note the own write, merge the item and signal it, as `createEvent` does. `deleteEvent` already deletes a record of any kind.
- The parsers use the same time checks as `parseEvent`. Reuse that check through `timeOf` and `parseEvent`, and do not copy it. `parseBusy` needs a `source` text. `parseBlock` needs `level` and `category` texts.

- [ ] **Step 1: Write the failing tests** in `model.test.ts`:
  - "parses a timed block and an all-day block".
  - "rejects a block with an end before its start, and a busy record without a source".
  - "keeps unknown fields on serialize", with a previous JSON that has `extra: 1`.
  - "an unknown level counts as absolute".
  - "a repeating block goes in block.repeating and the author bucket". A single block in March goes in `block.2027-03` and the author bucket.
  - "a new block keeps the time of the event and drops the title".
- [ ] **Step 2: Write the failing tests** in `group-store.test.ts`, with `FakeTempo`:
  - "createOther writes the kind with the rule Creator, links the buckets and signals".
  - "updateOther points at the latest revision and adds the buckets".
- [ ] **Step 3: Run and watch them fail.** Run: `cd ui && npx vitest run src/busy src/store/group-store.test.ts`. Expected: FAIL, module or method not found.
- [ ] **Step 4: Implement** the model and the two store methods.
- [ ] **Step 5: Run the whole suite.** Expected: PASS.
- [ ] **Step 6: Commit.** Message: "Add block and busy content, and writes of any kind".

### Task 2: Settings on the device

**Files:**
- Create: `ui/src/settings.ts`, `ui/src/settings.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface Hidden { groups: string[]; people: string[] }
  export interface BusySetting { share: boolean; showGroup: boolean }
  export class Settings {
    constructor(storage: Pick<Storage, 'getItem' | 'setItem'>);
    /** Group ids and agent keys (base64) that the viewer hides. Saved at each change. */
    hidden: Readable<Hidden>;
    toggleGroup(id: string): void;
    togglePerson(key: string): void;
    /** The default is { share: true, showGroup: false }. */
    busy(groupId: string): BusySetting;
    setBusy(groupId: string, s: BusySetting): void;
    /** Counts the calls of `setBusy`, so the busy run can start again. */
    busyChanged: Readable<number>;
    /** The stored home group if `ids` holds it, else the first id. */
    homeGroup(ids: string[]): string;
    setHomeGroup(id: string): void;
    /** 32 random hex characters, made once. */
    salt(): string;
  }
  ```
- Storage keys: `tempo.hidden`, `tempo.busy.<groupId>`, `tempo.homeGroup`, `tempo.busySalt`.
- A stored value that is not valid JSON, or has the wrong shape, gives the default. It never throws.

- [ ] **Step 1: Write the failing tests**, with a `Map`-backed storage:
  - "toggles a group and a person, and a new Settings on the same storage reads them".
  - "broken JSON gives the defaults".
  - "busy defaults to share on and group name off, and setBusy counts a change".
  - "with the stored home group gone, the first id is the home group".
  - "the salt stays the same across two instances".
- [ ] **Step 2: Run and watch them fail.** Run: `cd ui && npx vitest run src/settings.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `settings.ts`.**
- [ ] **Step 4: Run the whole suite.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: "Keep the visibility and busy settings on the device".

### Task 3: The busy copies that a group needs, and the reconcile

**Files:**
- Create: `ui/src/busy/wanted.ts`, `ui/src/busy/wanted.test.ts`

**Interfaces:**
- Consumes: `BusyContent`, `parseBlock`, `parseBusy`, `WORKING_HOURS` (Task 1). `occurrences`, `isRepeating`, `statusOf`, `rootsOf` from `ui/src/event/`.
- Produces:
  ```ts
  /** The confirmed items of one other group. */
  export interface Source { groupId: string; groupName: string; items: Item[] }
  /** One copy before its source is hashed. `key` is `<groupId>|<root>|<occurrence or empty>`. */
  export interface Wanted { key: string; content: Omit<BusyContent, 'source'> }
  export const HORIZON_DAYS = 90;
  export function wantedBusy(sources: Source[], me: AgentPubKey, today: Temporal.PlainDate, tz: string, showGroup: boolean): Wanted[];
  /** SHA-256 of `salt|key`, as base64url, first 22 characters. */
  export function sourceId(salt: string, key: string): Promise<string>;
  export interface Reconcile { create: BusyContent[]; update: { item: Item; content: BusyContent }[]; remove: Item[] }
  /** `mine` are the viewer's own busy items of the target group. */
  export function reconcile(wanted: BusyContent[], mine: Item[]): Reconcile;
  ```
- Rules for `wantedBusy`. The window is from the start of `today` in `tz` to 90 days later.
  - Three kinds of event count: `me` created it, `me` is in its people, or it has `everyone`. A deleted item never counts.
  - An all-day event is skipped.
  - If `me` created the event or accepted it, the level is `absolute`. Otherwise it is `tentative`. A declined event is skipped.
  - A single event that overlaps the window counts. Its key has an empty occurrence.
  - A repeating event with an occurrence in the window counts. It gives one copy with its `rrule` and `exdates`. The status comes from the answer to the series.
  - Each occurrence in the window that `me` declined on its own goes into `exdates`.
  - Each override that changes `start` or `end` goes into `exdates`, inside or outside the window. Such an occurrence inside the window also gives a single copy. Its key has the occurrence.
  - A block of `me` gives a copy with its level, its time fields and no category. A single block that ended before the window is skipped. A block with the category `working-hours` gives `outside: true`.
  - If `showGroup` is true, `group` is the source group name. Otherwise the field is absent.
- Rules for `reconcile`. Items match by `source`. Equal content gives nothing. Compare the content by value, without the order of keys. Different content gives an update. An item without a wanted copy is removed. An item that does not parse is removed. If several items have one `source`, the item with the lowest timestamp stays and the others are removed.

- [ ] **Step 1: Write the failing tests** in `wanted.test.ts`. Build items with `makeItem` from `store/fake.ts`:
  - "copies an event I created as absolute, and an event without my answer as tentative".
  - "skips a declined event, an all-day event, a past event and an event of other people".
  - "copies a repeating event once, with its rule".
  - "a declined occurrence becomes an exdate".
  - "a moved occurrence becomes an exdate and a single copy at the new time".
  - "copies a block with its level and without its category, and working hours as outside".
  - "adds the group name only with the setting on".
  - "sourceId is stable for one salt and differs for another salt".
  - "reconcile creates, updates and removes by source".
  - "reconcile keeps the oldest of two items with one source".
  - "reconcile makes no change for equal content with another key order".
- [ ] **Step 2: Run and watch them fail.** Run: `cd ui && npx vitest run src/busy/wanted.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `wanted.ts`.**
- [ ] **Step 4: Run the whole suite.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: "Work out the busy copies of a group and reconcile them".

### Task 4: The busy run in the merged view

**Files:**
- Create: `ui/src/busy/sync.ts`, `ui/src/busy/sync.test.ts`
- Modify: `ui/src/App.svelte`

**Interfaces:**
- Consumes: `wantedBusy`, `sourceId`, `reconcile` (Task 3). `Settings` (Task 2). `createOther`, `updateOther`, `recordBuckets`, `serializeTimed` (Task 1).
- Produces:
  ```ts
  export const DEBOUNCE_MS = 5000;
  export class BusySync {
    constructor(groups: GroupStore[], settings: Settings, now?: () => Temporal.Instant, tz?: string);
    /** Watches the buckets, reads once, then runs after each change. Returns the stop function. */
    start(): () => void;
    /** Reads every group. Sets the loaded flag only if every read succeeded. */
    load(): Promise<void>;
    /** One pass over every group. Does nothing before a successful `load`. */
    run(): Promise<void>;
  }
  ```
- The watch of each group: the `event` month buckets from today to 90 days ahead, `event.repeating`, `block.<me>` and `busy.<me>`.
- `run` uses `confirmed` items only. For each group G, the sources are all other groups. If the `share` setting of G is off, the wanted list of G is empty, so its copies are removed.
- The writes of one group go in one `batch`. A failure in one group is logged with `[Tempo]`, and the other groups still run.
- With fewer than two groups, `start` and `run` do nothing.
- `start` runs once after `load`. Then a change of any group's `confirmed` store, or of `settings.busyChanged`, asks for a run after `DEBOUNCE_MS`. Two runs never overlap. A request during a run gives one more run after it.
- If the Moss view has more than one group, `App.svelte` starts a `BusySync`. It stops it in `onDestroy`. One `Settings` instance on `localStorage` is made there. Task 5 passes the same instance to `CalendarStore`.

- [ ] **Step 1: Write the failing tests** in `sync.test.ts`, with two or three `FakeTempo` groups and fake timers:
  - "copies my event of group A into group B as a busy record without a title".
  - "a second run writes nothing".
  - "a deleted source event removes its copy".
  - "share off removes the copies of that group and leaves the others".
  - "does nothing before every group loaded": make `getBucket` of one group throw, call `load` and `run`, and expect no write and no delete.
  - "two copies with one source collapse to one on the next run".
  - "a failed write in one group does not stop the other group".
  - "a change during a run gives one more run, never two at once".
- [ ] **Step 2: Run and watch them fail.** Run: `cd ui && npx vitest run src/busy/sync.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `sync.ts`** and start it in `App.svelte`.
- [ ] **Step 4: Run the whole suite, svelte-check and the build.** Expected: PASS, 0 errors.
- [ ] **Step 5: Commit.** Message: "Copy busy time into the other groups from the merged view".

### Task 5: Boxes, bands and the hidden filter in the calendar store

**Files:**
- Create: `ui/src/busy/view.ts`, `ui/src/busy/view.test.ts`, `ui/src/store/names.ts`, `ui/src/store/names.test.ts`
- Modify: `ui/src/store/calendar-store.ts`, `ui/src/store/calendar-store.test.ts`, `ui/src/App.svelte`, `ui/src/stores/clone-manager-store.ts`

**Interfaces:**
- Consumes: Task 1 and Task 2.
- Produces, in `busy/view.ts`:
  ```ts
  /** One occurrence of a block or a busy record, as the calendar draws it. */
  export interface TimeBox { groupId: string; item: Item; occurrence: string; time: EventContent; level: Level; label?: string }
  export interface Range { from: Temporal.Instant; to: Temporal.Instant }
  /** Busy records and blocks of other people. Without working hours and `outside` records. `label` is the busy `group`. */
  export function othersBoxes(groupId: string, items: Iterable<Item>, me: AgentPubKey, range: Range): TimeBox[];
  /** The viewer's blocks, and with `withCopies` also their busy copies. Without working hours. `label` is the category. */
  export function ownBands(groupId: string, items: Iterable<Item>, me: AgentPubKey, range: Range, withCopies: boolean): TimeBox[];
  /** The time in `range` outside the viewer's working hours. Empty when the viewer has none. */
  export function outsideHours(items: Iterable<Item>, me: AgentPubKey, range: Range, withCopies: boolean): Range[];
  /** Without the items of hidden groups and of hidden creators. */
  export function visible<T extends { groupId: string; item: Item }>(list: T[], hidden: Hidden): T[];
  ```
- Produces, in `store/names.ts`:
  ```ts
  /** The nickname of each member of every group, by agent key (base64). Loads once. A failed group is logged and skipped. */
  export function memberNames(groups: GroupStore[]): Readable<Map<string, string>>;
  ```
- Produces, in `CalendarStore`:
  ```ts
  constructor(groups: GroupStore[], viewerTz: string, settings: Settings);
  settings: Settings;
  names: Readable<Map<string, string>>;
  boxes: Readable<TimeBox[]>;   // othersBoxes of every group, through `visible`
  bands: Readable<TimeBox[]>;   // ownBands of every group
  outside: Readable<Range[]>;   // outsideHours over the items of every group
  ```
  `events` goes through `visible`. For a store with one group, `withCopies` is true. `watch()` adds the `busy` and `block` month buckets, `busy.repeating`, `block.repeating` and `block.<me>`.
- `outsideHours` is the range minus the union of the working-hours occurrences. A day without working hours is outside as a whole.

- [ ] **Step 1: Write the failing tests** in `view.test.ts`:
  - "boxes hold the busy records and blocks of others, and not mine".
  - "boxes skip working hours and outside records".
  - "a repeating busy record gives one box for each occurrence in the range, without its exdates".
  - "own bands hold my blocks, and my busy copies only with withCopies".
  - "outside hours are the range minus the working hours": Monday 09:00 to 17:00 gives the night before, the evening after and the whole Tuesday.
  - "outside hours keep the wall time across a daylight saving change": zone `Europe/Berlin`, the week of 2027-03-28.
  - "no working hours gives no outside time".
  - "visible drops a hidden group and a hidden creator".
- [ ] **Step 2: Write the failing tests** in `names.test.ts` and `calendar-store.test.ts`:
  - "memberNames holds the nicknames of two groups, and skips a group whose directory throws".
  - "the events store drops the events of a hidden group, and shows them again after a toggle".
  - "watch reads the busy and block buckets of the range".
- [ ] **Step 3: Run and watch them fail.** Run: `cd ui && npx vitest run src/busy/view.test.ts src/store`. Expected: FAIL.
- [ ] **Step 4: Implement.** Pass the `Settings` instance from `App.svelte` and from `clone-manager-store.ts`. Fix the existing `CalendarStore` tests for the new parameter.
- [ ] **Step 5: Run the whole suite, svelte-check and the build.** Expected: PASS, 0 errors.
- [ ] **Step 6: Commit.** Message: "Give the calendar store busy boxes, own bands and the hidden filter".

### Task 6: Draw the boxes and bands, and add the toggles

**Files:**
- Create: `ui/src/busy/draw.ts`, `ui/src/busy/draw.test.ts`, `ui/src/components/VisibilityBar.svelte`
- Modify: `ui/src/Calendar.svelte`

**Interfaces:**
- Consumes: `TimeBox`, `Range`, `boxes`, `bands`, `outside`, `names`, `settings` (Task 5).
- Produces, in `busy/draw.ts`:
  ```ts
  /** `Busy: <name>`, or `Busy: <name> (<group>)` with a label, or `Busy` without a known name. */
  export function boxTitle(box: TimeBox, names: Map<string, string>): string;
  /** A Schedule-X event for a box: id `busy-<groupId>-<root>-<occurrence>`, calendar `busy`, no drag, no resize. */
  export function boxEvent(box: TimeBox, names: Map<string, string>, tz: string): ScheduleXEvent & { _options: object };
  /** Schedule-X background events for the bands and the outside time, in the viewer's zone. */
  export function backgroundEvents(bands: TimeBox[], outside: Range[], tz: string): BackgroundEvent[];
  ```
- A box has the class `tempo-busy`. A `tentative` or `prefer-not` box also has `tempo-soft`.
- The calendar gets one more Schedule-X calendar with the id `busy` and grey colors.
- A band has a hatched background and its label as the title. A `prefer-not` band is lighter. The outside time has a flat light grey background and no title.
- `Calendar.svelte` adds the box events to `eventsService.set`. At each change of `bands` or `outside`, it calls `eventsService.setBackgroundEvents`. A click on a box does nothing, because `byId` does not hold its id.
- `VisibilityBar.svelte` takes the `CalendarStore`. With more than one group, each group chip is a button that calls `settings.toggleGroup`. A hidden group has a hollow dot and `aria-pressed="false"`. A "People" button opens an `sl-dropdown` with one checkbox item for each name in `names`, sorted by name, without the viewer. A check calls `settings.togglePerson`. The bar replaces the legend in the toolbar.

- [ ] **Step 1: Write the failing tests** in `draw.test.ts`:
  - "the title names the person, and with a label also the group".
  - "an unknown person gives the title Busy".
  - "a box event has no drag and no resize, and a soft class for tentative and prefer-not".
  - "an all-day box keeps its dates, with the inclusive end that Schedule-X takes".
  - "background events move a band to the viewer's zone, and the outside time has no title".
- [ ] **Step 2: Run and watch them fail.** Run: `cd ui && npx vitest run src/busy/draw.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `draw.ts`**, then the bar and the calendar changes.
- [ ] **Step 4: Run the whole suite, svelte-check and the build.** Expected: PASS, 0 errors.
- [ ] **Step 5: Commit.** Message: "Show busy boxes and blocked bands, and add the group and people toggles".

### Task 7: The blocked time form

**Files:**
- Create: `ui/src/busy/save.ts`, `ui/src/busy/save.test.ts`, `ui/src/components/BlockForm.svelte`
- Modify: `ui/src/components/EventDialog.svelte`, `ui/src/Calendar.svelte`

**Interfaces:**
- Consumes: Task 1, `Settings.homeGroup` (Task 2) through `calendar.settings` (Task 5), `WhenField`, `RepeatField`, `DialogLayout`.
- Produces, in `busy/save.ts`:
  ```ts
  /** Creates the block, or updates `item`. Adds the buckets that a moved block needs. */
  export function saveBlock(group: GroupStore, block: BlockContent, item?: Item): Promise<Item>;
  /** An event with the time fields of the block and its category as the title. */
  export function eventFrom(block: BlockContent, tz: string): EventContent;
  ```
- Produces, in `EventDialog.svelte`, one more draft:
  ```ts
  | { mode: 'block'; groupId?: string; item?: Item; block: BlockContent; origin?: DOMRect }
  ```
- For a draft of mode `new`, and of mode `block` without an item, the dialog shows an `sl-radio-group` of two `sl-radio-button` at the top: "Event" and "Blocked time". A switch keeps the time fields: `newBlock(event)` one way, `eventFrom(block, viewerTz)` the other way.
- `BlockForm.svelte` has these fields in this order:
  - "Name": the category. It is not required.
  - The time and repeat fields of the event form.
  - "Level": "Not available" for `absolute`, and "Prefer not" for `prefer-not`.
  - The group select, for a new block with more than one group.
- The group starts at `settings.homeGroup`, and a save stores the chosen group as the home group. The footer has Delete for an existing block, Cancel and Save.
- A save or a delete of a repeating block changes the whole series. No scope question.
- The block form blocks the overlay close, as the event form does.

- [ ] **Step 1: Write the failing tests** in `save.test.ts`, with `FakeTempo`:
  - "saveBlock creates a record of kind block in its buckets".
  - "saveBlock updates an item and adds the bucket of a new month".
  - "eventFrom keeps the times and uses the category as the title".
- [ ] **Step 2: Run and watch them fail.** Run: `cd ui && npx vitest run src/busy/save.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `save.ts`, the form and the switch.
- [ ] **Step 4: Run the whole suite, svelte-check and the build.** Expected: PASS, 0 errors.
- [ ] **Step 5: Commit.** Message: "Add blocked time to the dialog".

### Task 8: The My time dialog and working hours

**Files:**
- Create: `ui/src/busy/hours.ts`, `ui/src/busy/hours.test.ts`, `ui/src/components/MyTime.svelte`
- Modify: `ui/src/Calendar.svelte`

**Interfaces:**
- Consumes: Task 1, Task 2, `saveBlock` (Task 7).
- Produces, in `busy/hours.ts`:
  ```ts
  export interface DayHours { on: boolean; start: string; end: string }   // HH:mm
  /** Seven days, Monday first. */
  export type WeekHours = DayHours[];
  /** Every day off, 09:00 to 17:00. */
  export const DEFAULT_HOURS: WeekHours;
  export interface Stored { item: Item; block: BlockContent }
  export function hoursFrom(stored: Stored[]): WeekHours;
  export function validHours(week: WeekHours): boolean;   // each day that is on ends after it starts
  export interface HoursPlan { create: BlockContent[]; update: { item: Item; content: BlockContent }[]; remove: Item[] }
  export function planHours(week: WeekHours, tz: string, stored: Stored[]): HoursPlan;
  ```
- One record for each weekday that is on. Monday has the start `2024-01-01T<start>`, the end `2024-01-01T<end>` and the rule `FREQ=WEEKLY;BYDAY=MO`. The other days follow, to Sunday on `2024-01-07` with `SU`. The level is `prefer-not`, the category is `working-hours`, and `tz` is the viewer's zone.
- `planHours` matches a stored record to its day by the `BYDAY` of its rule. A day that is off removes its record. A second record for one day is removed.
- `MyTime.svelte` is an `sl-dialog` with the label "My time" and three sections:
  - "Working hours": seven rows, each with a checkbox for the day, a start time and an end time. A Save button applies `planHours` in one `batch` of the home group. It is disabled while `validHours` is false.
  - "Blocked time": the viewer's blocks of all groups without the working hours, each with its name, its time text and its level. A click on a row opens the block in the block form. An "Add blocked time" button opens a new block at the next full hour.
  - "Busy in other groups", only with more than one group: for each group, the switches "Share my busy time" and "Show the group name". Each change calls `settings.setBusy`.
- The dialog watches `block.<me>` in every group while it is open.
- A "My time" button in the calendar toolbar opens the dialog.

- [ ] **Step 1: Write the failing tests** in `hours.test.ts`:
  - "no stored hours give the defaults".
  - "reads the hours of each weekday from the stored records".
  - "plans one create for each day that is on, with the weekly rule of that day".
  - "plans an update for changed hours, and nothing for equal hours".
  - "plans a removal for a day that is off and for a second record of one day".
  - "an end before the start is not valid".
- [ ] **Step 2: Run and watch them fail.** Run: `cd ui && npx vitest run src/busy/hours.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `hours.ts`, the dialog and the toolbar button.
- [ ] **Step 4: Run the whole suite, svelte-check and the build.** Expected: PASS, 0 errors.
- [ ] **Step 5: Commit.** Message: "Add the My time dialog with working hours and busy settings".

### Task 9: Find a time

**Files:**
- Create: `ui/src/find/free.ts`, `ui/src/find/free.test.ts`, `ui/src/components/FindTime.svelte`
- Modify: `ui/src/components/EventForm.svelte`

**Interfaces:**
- Consumes: Task 1, `names` (Task 5), `occurrences`, `statusOf`, `rootsOf`.
- Produces, in `find/free.ts`:
  ```ts
  /** Epoch milliseconds. The end is exclusive. */
  export interface Span { start: number; end: number; level: Level }
  /** The time of `agent` in one group between `from` and `to`. `skipRoot` is the event in the form. */
  export function personSpans(items: Iterable<Item>, agent: AgentPubKey, from: Temporal.Instant, to: Temporal.Instant, tz: string, skipRoot?: string): Span[];
  export interface Slot { start: Temporal.Instant; end: Temporal.Instant; clear: boolean }
  export const MAX_SLOTS = 6;
  export const MAX_LANES = 20;
  /** Slots in the three days from `day`. */
  export function freeSlots(lanes: Span[][], day: Temporal.PlainDate, tz: string, minutes: number, now: Temporal.Instant): Slot[];
  /** The buckets to watch: the event, busy and block months of the days, the three repeating buckets, and `response.<agent>` for each person. */
  export function findBuckets(from: Temporal.PlainDate, to: Temporal.PlainDate, people: AgentPubKey[]): string[];
  ```
- Rules for `personSpans`:
  - Three kinds of timed event count: the agent created it, the agent is in its people, or it has `everyone`. An all-day event does not count.
  - If the agent created or accepted the event, the level is `absolute`. A declined event is skipped. Otherwise the level is `tentative`.
  - A busy record and a block that the agent created count with `levelOf` of their level.
  - An all-day block or busy record covers its local days in `tz`.
  - The agent's working hours are their blocks with the category `working-hours` and their busy records with `outside: true`. If the agent has any, the time between `from` and `to` outside them is `prefer-not`.
  - Deleted items and the item with the root `skipRoot` never count.
- Rules for `freeSlots`. Each of the three days gives candidates from 08:00 to 20:00 in `tz`, every 30 minutes. A slot ends at 20:00 at the latest and starts at `now` or later. A slot that overlaps an `absolute` span of any lane is dropped. For a slot that overlaps no span, `clear` is true. Clear slots come first in time order, then the others in time order. At most `MAX_SLOTS` come back.
- `FindTime.svelte` takes `group`, `people` (the viewer first), `event`, `viewerTz` and `skipRoot`. It watches `findBuckets` while it is mounted. It shows one lane for each person, at most `MAX_LANES`, with the name from `names`. One day shows, from 08:00 to 20:00, with arrows for the day before and after. Each span is a bar: solid for `absolute`, lighter for the other levels. A marker shows the time of the event. Under the lanes, "Suggested times" lists the slots as buttons with the day and the time. Without slots it shows "No free time in these three days". A click dispatches `pick` with the start and the end.
- In `EventForm.svelte`, a "Find a time" button under the people list shows `FindTime` in the right column, with a "Back to people" button. The button is disabled for an all-day event. The people are the viewer and the invited people. With `everyone`, they are all names of the group. On `pick`, the form sets the start and the end of the event in the event's own zone, and shows the people again.

- [ ] **Step 1: Write the failing tests** in `free.test.ts`:
  - "an event that the person created is absolute, one without an answer is tentative, a declined one is absent".
  - "an all-day event does not count, an all-day block covers the local day".
  - "busy records and blocks count with their level".
  - "the time outside working hours is prefer-not, and a person without working hours has none".
  - "the event in the form does not count against itself".
  - "a slot that touches absolute time in any lane is dropped".
  - "clear slots come before slots that touch tentative time".
  - "slots stay inside 08:00 to 20:00, start after now, and at most 6 come back".
  - "a 90 minute event gets 90 minute slots".
  - "findBuckets names the months, the repeating buckets and one response bucket for each person".
- [ ] **Step 2: Run and watch them fail.** Run: `cd ui && npx vitest run src/find/free.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `free.ts`, the lanes and the form button.
- [ ] **Step 4: Run the whole suite, svelte-check and the build.** Expected: PASS, 0 errors.
- [ ] **Step 5: Commit.** Message: "Add find a time to the event form".
