# Phase 4 Implementation Plan: Moss links, search, attachments, import and export

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can put a link to an event or a calendar view into the Moss pocket and open such links. Moss can create events and find them in search. An event can hold Moss assets. A person can import and export `.ics` files.

**Architecture:** No DNA change. Plain TypeScript modules hold every rule: `ui/src/moss/links.ts` makes and reads WALs, `ui/src/moss/asset-info.ts` names them, `ui/src/moss/search.ts` matches events, and `ui/src/ics/` reads and writes iCalendar text. `ui/src/we.ts` wires them into the Moss services. The Svelte parts use the Moss elements `wal-to-pocket` and `wal-strip`, which come from a local Moss checkout.

**Tech Stack:** Svelte 4, TypeScript, Shoelace 2, Schedule-X 3.7.3, Vitest, temporal-polyfill, `@theweave/api`, `@theweave/elements` (local), `ical.js`.

**Spec:** `docs/superpowers/specs/2026-12-16-tempo-calendar-design.md`. Read the sections "Content of each kind", "Moss integration", "Moss links, search, attachments and files on screen" and "Import and export".

## Global Constraints

- No DNA change. No Rust change.
- Zome reads default to local. Never make a network read the default.
- A reader skips a record that it cannot decode. A writer keeps the fields that it does not know.
- Every rule lives in a plain TypeScript module with Vitest tests. A Svelte component holds no rule.
- Svelte 4 markup holds no TypeScript casts or typed inline handlers. Put them in script functions.
- `@theweave/elements` comes from `file:../../moss-wal-strip/libs/elements` (relative to `ui/`). Vite dedupes `lit`, `@lit/context`, `@lit/localize`, `@shoelace-style/shoelace` and `@theweave/api`.
- The Moss elements need the weave client context. Only the Moss mode renders them.
- View names in links: `month`, `week`, `4days`, `day`.
- Search reads 12 months back and 12 months ahead plus the repeating bucket, locally.
- Exact copy, used verbatim:
  ```
  Event
  Calendar
  Attachments
  More
  Import .ics
  Export .ics
  Import into
  Import
  Cancel
  events in the file
  already in this group
  will be imported
  No events in this file
  ```
- Run the tests with `cd ui && npx vitest run`. Run `npx svelte-check` (0 errors) and `npm run build` at the end of each task.
- Markdown follows a plain-English lint hook: no semicolons, no em-dashes.
- Commit messages have no Claude footer or co-author line.

## Review Focus

- A link to an event that the local store does not hold yet: the calendar opens at today and reads the event once. When the event arrives, its dialog opens. A link to a deleted event opens the calendar and shows nothing broken.
- A WAL from another Tool or with a broken context: `parseLink` returns undefined, and Tempo opens its normal view.
- An `.ics` file with a time zone Temporal does not know, a floating time, a `DURATION` without `DTEND`, or a broken line: that event is skipped and counted, the rest import.
- Importing the same file twice: the second import creates nothing.
- An event with an attachment edited on a device with the old UI: the `assets` field survives the save.

---

### Task 1: Links

**Files:**
- Create: `ui/src/moss/links.ts`, `ui/src/moss/links.test.ts`
- Modify: `ui/src/tempo/client.ts` (add `dnaHash()`), `ui/src/store/group-store.ts` (add `dnaHash()`)

**Interfaces:**
- Produces:
  - `type ViewName = 'month' | 'week' | '4days' | 'day'`
  - `type Link = { kind: 'event'; root: ActionHash; occurrence?: string } | { kind: 'view'; view: ViewName; date?: string }`
  - `eventWal(dna: DnaHash, root: ActionHash, occurrence?: string): WAL`
  - `viewWal(dna: DnaHash, view: ViewName, date: string): WAL`
  - `parseLink(wal: WAL): Link | undefined`
  - `viewName(scheduleXView: string): ViewName | undefined` and `scheduleXView(view: ViewName): string`, mapping to the Schedule-X names `month-grid`, `week`, the four-days view name in `ui/src/event/four-days.ts`, and `day`
  - `TempoClient.dnaHash(): Promise<DnaHash>` and `GroupStore.dnaHash(): Promise<DnaHash>`, cached after the first call. They read the cell of the role from `appInfo()`.

- [ ] **Step 1: Write the failing tests** in `links.test.ts`:
  - `eventWal` then `parseLink` gives `{ kind: 'event', root, occurrence }`, and without an occurrence the context is undefined.
  - `viewWal(dna, 'week', '2027-03-01')` has `hrl[1]` equal to `NULL_HASH` from `@theweave/api`, and `parseLink` gives `{ kind: 'view', view: 'week', date: '2027-03-01' }`.
  - `parseLink` returns undefined for a null-hash WAL whose context has an unknown view, a date that `Temporal.PlainDate.from` rejects, or no context.
  - `parseLink` drops a non-string occurrence and keeps the event.
  - `viewName` and `scheduleXView` round-trip all four names, and `viewName('month-agenda')` is `'month'`.
- [ ] **Step 2: Run** `cd ui && npx vitest run src/moss/links.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `links.ts`. Compare the hash with `NULL_HASH` byte by byte.
- [ ] **Step 4: Add `dnaHash()`** to `TempoClient` and `GroupStore`. A test in the existing client or store test file checks that a fake `appInfo` with the role's provisioned cell gives its DNA hash.
- [ ] **Step 5: Run** the whole suite. Expected: PASS.
- [ ] **Step 6: Commit** `git commit -m "Make and read Moss links to events and calendar views"`.

### Task 2: Elements, pocket buttons and opening links

**Files:**
- Modify: `ui/package.json`, `ui/vite.config.ts`, `ui/src/App.svelte`, `ui/src/Calendar.svelte`, `ui/src/components/EventView.svelte`
- Create: `ui/src/moss/open.ts`, `ui/src/moss/open.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `Calendar` props `weave?: WeaveClient`, `open?: Link`.
  - `openAt(link: Link, today: Temporal.PlainDate): { view: ViewName; date: Temporal.PlainDate }` in `open.ts`. An event link gives `week` and `today`, which `Calendar` replaces by the event's date once the event is read.
  - `pocketGroup(groups: GroupStore[], homeGroup: string | undefined): GroupStore` in `open.ts`: the home group when `groups` holds it. Otherwise it gives the first group.

- [ ] **Step 1: Add the dependency.** `"@theweave/elements": "file:../../moss-wal-strip/libs/elements"` in `ui/package.json`, `npm install` from the repo root, and `resolve.dedupe` in `vite.config.ts` for the packages in the Global Constraints. Run `npm run build`. Expected: OK.
- [ ] **Step 2: Write the failing tests** for `openAt` and `pocketGroup`, then implement them.
- [ ] **Step 3: Provide the context.** In the Moss mode, `App.svelte` wraps the calendar in `<weave-client-context .weaveClient=...>` from `@theweave/elements/dist/elements/weave-client-context.js`, set from script.
- [ ] **Step 4: Toolbar button.** In Moss mode, `Calendar.svelte` shows `<wal-to-pocket>` after "My time". Its `wal` is a `viewWal` of `pocketGroup(...)` with the current Schedule-X view and selected date. Read both from the calendar app's state on each change.
- [ ] **Step 5: Event view button.** `EventView.svelte` shows `<wal-to-pocket>` next to the title with `eventWal(groupDna, item.root, occurrence of a repeating event)`.
- [ ] **Step 6: Open links.** `App.svelte` accepts the applet views `main` with a `wal` and `asset`, and passes `parseLink(wal)` to `Calendar` as `open`. `Calendar` sets the view and date from `openAt`. For an event link, it calls `group.loadItem(root)`. Add that method: it reads `getItem(root)` locally and merges the item into the store. When the item arrives, the event dialog opens at the chosen occurrence or at the first one. A missing or deleted item opens nothing.
- [ ] **Step 7: Run** the suite, `npx svelte-check` and `npm run build`. Expected: PASS, 0 errors, OK.
- [ ] **Step 8: Commit** `git commit -m "Add pocket buttons and open event and view links"`.

### Task 3: Asset info and the Event creatable

**Files:**
- Create: `ui/src/moss/asset-info.ts`, `ui/src/moss/asset-info.test.ts`
- Modify: `ui/src/we.ts`, `ui/src/App.svelte`, `ui/src/components/EventDialog.svelte`, `ui/src/components/EventForm.svelte`, `ui/src/store/save.ts`

**Interfaces:**
- Consumes: Task 1, `TempoClient.getItem`, `parseEvent`.
- Produces:
  - `assetInfo(link: Link, getItem: (root: ActionHash) => Promise<Item | null>): Promise<AssetInfo | undefined>`. An event gives its title. A view gives `Calendar` plus the view and date, for example `Calendar, week of 1 Mar 2027`. Both use the Tempo icon as a data URL.
  - `saveChange` returns the created `Item` for a create, and `undefined` otherwise.
  - `EventForm` and `EventDialog` dispatch `created` with the new `Item` after a create.

- [ ] **Step 1: Write the failing tests** for `assetInfo`: an event, a deleted event (undefined), an event whose content does not parse (undefined), and a view.
- [ ] **Step 2: Implement** `assetInfo`. The service in `we.ts` builds a `TempoClient` on the applet client and passes its `getItem`.
- [ ] **Step 3: Creatable.** `we.ts` offers `creatables: { event: { label: 'Event', icon_src, width: 'large', height: 'large' } }`. For the applet view `creatable`, `App.svelte` shows the event dialog for a new event with no calendar behind it. On `created`, it calls `resolve(eventWal(...))`. On close without a save, it calls `cancel()`. On a save error, the form shows it as today.
- [ ] **Step 4: Run** the suite, `npx svelte-check` and `npm run build`. Expected: PASS, 0 errors, OK.
- [ ] **Step 5: Commit** `git commit -m "Name Tempo links in Moss and offer an Event creatable"`.

### Task 4: Search

**Files:**
- Create: `ui/src/moss/search.ts`, `ui/src/moss/search.test.ts`
- Modify: `ui/src/we.ts`

**Interfaces:**
- Consumes: Task 1, `monthBuckets`, `parseEvent`, `snippetAround` from `@theweave/api`.
- Produces:
  - `searchBuckets(today: Temporal.PlainDate): string[]`: the event buckets from 12 months back to 12 months ahead, and the repeating bucket.
  - `matchEvents(items: Item[], dna: DnaHash, filter: string, options: SearchOptions): SearchHit[]`.

- [ ] **Step 1: Write the failing tests** for `matchEvents`:
  - A filter matches the title, the location, the description or a tag, ignoring case. A match in the title gives a hit with no `matches`. A match in another field gives a snippet whose `label` is `Location`, `Description` or `Tags`.
  - Deleted items, items of other kinds and items that do not parse never match.
  - Hits are newest first by `timestamp / 1000`, at most `options.limit`, each with at most `options.maxMatchesPerHit` matches.
  - An empty or blank filter gives no hits.
- [ ] **Step 2: Implement** both functions, and `searchAssets` and `search` in `we.ts`. They read each bucket with `getBucket(bucket)`, local. `search` returns the WALs of `searchAssets`.
- [ ] **Step 3: Run** the suite, `npx svelte-check` and `npm run build`. Expected: PASS, 0 errors, OK.
- [ ] **Step 4: Commit** `git commit -m "Find events in Moss search"`.

### Task 5: Attachments

**Files:**
- Modify: `ui/src/event/model.ts`, `ui/src/event/model.test.ts`, `ui/src/components/EventForm.svelte`, `ui/src/components/EventView.svelte`
- Create: `ui/src/event/assets.ts`, `ui/src/event/assets.test.ts`

**Interfaces:**
- Consumes: `stringifyWal` and `deStringifyWal` from `@theweave/api`.
- Produces:
  - `EventContent.assets?: { wal: string; mode: 'embed' | 'link' }[]`, checked in `dropBadFields`.
  - `walsOf(e: EventContent): WAL[]`, skipping entries that do not decode.
  - `withWals(e: EventContent, wals: WAL[]): EventContent`: keeps the `mode` of a WAL that was already there and gives a new one `link`. An empty list removes the field.
  - `duplicateOf` keeps `assets`.

- [ ] **Step 1: Write the failing tests** for `walsOf`, `withWals` and the bad-field check. Another test shows that `serializeEvent` keeps `assets` from the previous JSON when the form content lacks them.
- [ ] **Step 2: Implement** them.
- [ ] **Step 3: Form.** In Moss mode, the left column of `EventForm` shows a label `Attachments` and `<wal-strip editable wide place="event">` under the tags. Set `wals` from `walsOf(event)` and apply `wals-change` with `withWals`.
- [ ] **Step 4: View.** In Moss mode, for an event with assets, `EventView` shows the same strip without `editable`.
- [ ] **Step 5: Run** the suite, `npx svelte-check` and `npm run build`. Expected: PASS, 0 errors, OK.
- [ ] **Step 6: Commit** `git commit -m "Attach Moss assets to events"`.

### Task 6: iCalendar export

**Files:**
- Modify: `ui/package.json` (add `ical.js`)
- Create: `ui/src/ics/export.ts`, `ui/src/ics/export.test.ts`

**Interfaces:**
- Produces: `toIcs(events: EventContent[], now: Temporal.Instant): string`.

- [ ] **Step 1: Write the failing tests:**
  - A timed event writes `DTSTART` and `DTEND` with `TZID` equal to the event's zone.
  - It writes `SUMMARY`, `LOCATION`, `DESCRIPTION`, `CATEGORIES` from the tags, `UID` from `uid`, and `DTSTAMP` from `now`.
  - An all-day event writes `DTSTART;VALUE=DATE` and an exclusive `DTEND;VALUE=DATE`.
  - A repeating event writes its `RRULE` and one `EXDATE` per removed date.
  - An event without `uid` gets a new UUID.
  - Text with commas, semicolons and new lines is escaped, so `ical.js` parses the output back to the same values.
- [ ] **Step 2: Implement** with `ical.js` (`ICAL.Component`, `ICAL.Event`).
- [ ] **Step 3: Run** the suite and `npm run build`. Expected: PASS, OK.
- [ ] **Step 4: Commit** `git commit -m "Write events as iCalendar text"`.

### Task 7: iCalendar import

**Files:**
- Create: `ui/src/ics/import.ts`, `ui/src/ics/import.test.ts`

**Interfaces:**
- Produces:
  - `fromIcs(text: string): { events: EventContent[]; skipped: number }`. For text without `VCALENDAR`, it throws `Error('Not an iCalendar file')`.
  - `newOnly(events: EventContent[], existingUids: Set<string>): EventContent[]`.

- [ ] **Step 1: Write the failing tests:**
  - The output of `toIcs` reads back to the same title, times, zone, tags, rule and removed dates.
  - A `DTSTART` in UTC becomes a timed event with `tz: 'UTC'`. A floating time gets the zone of the device.
  - `DURATION` without `DTEND` gives the right end.
  - A `TZID` that `isValidZone` rejects, a missing `DTSTART`, and an `RRULE` that `isRepeating` cannot use each skip that event and count it.
  - A `RECURRENCE-ID` component changes its series through `overrides`. Without its series in the file, it is dropped.
  - Every imported event has a `uid`. `newOnly` drops events whose `uid` is in the set.
- [ ] **Step 2: Implement** with `ical.js`. Keep `parseEvent(JSON.stringify(e))` as the final check of each event.
- [ ] **Step 3: Run** the suite. Expected: PASS.
- [ ] **Step 4: Commit** `git commit -m "Read iCalendar text into events"`.

### Task 8: The More menu, import dialog and export

**Files:**
- Create: `ui/src/components/ImportDialog.svelte`, `ui/src/ics/files.ts`, `ui/src/ics/files.test.ts`
- Modify: `ui/src/Calendar.svelte`, `ui/src/store/calendar-store.ts`

**Interfaces:**
- Consumes: Tasks 6 and 7, `CalendarStore.events`, `GroupStore.createEvent`.
- Produces:
  - `visibleEvents(items: CalendarItem[]): EventContent[]`: one entry per series, using the series content, without busy boxes.
  - `uidsIn(items: Iterable<Item>): Set<string>`.
  - `importBuckets(events: EventContent[]): string[]`: the buckets that the events of the file fall into, plus the repeating bucket.
  - `fileName(today: Temporal.PlainDate): string`, for example `tempo-2027-03-01.ics`.

- [ ] **Step 1: Write the failing tests** for the four functions.
- [ ] **Step 2: Menu.** The toolbar gets a `More` dropdown with `Import .ics` and `Export .ics`. Export saves `toIcs(visibleEvents(...))` as a file download named `fileName(today)`.
- [ ] **Step 3: Import dialog.** `Import .ics` opens a file picker, then `ImportDialog`. It has the `Import into` group select, defaulting to the group of the last new event, and reads `importBuckets` in that group before it counts. It shows the three counts with the copy `events in the file`, `already in this group` and `will be imported`, or `No events in this file`. `Import` creates the new events in one `group.batch`, with the edit rule `Creator` and no people. `Cancel` closes. A parse error shows its message in the dialog.
- [ ] **Step 4: Run** the suite, `npx svelte-check` and `npm run build`. Expected: PASS, 0 errors, OK.
- [ ] **Step 5: Commit** `git commit -m "Import and export iCalendar files from the toolbar"`.
