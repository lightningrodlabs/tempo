# Tempo Phase 2 (Repeat, Invite, Notify) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Phase 2 adds four things. Events can repeat, with "this, this and following, all" edits. Invited people answer accept, maybe or decline. The UI sets the edit rule. Moss notifies about new invitations and gives reminders.

**Architecture:** No DNA change, so the DNA hash stays the same. All new meaning lives in plain TypeScript modules under Vitest:

- `event/repeat.ts` and `event/scope.ts`: repeat expansion and series edits.
- `event/repeat-form.ts`: the repeat form.
- `event/response.ts`: responses.
- `notify/*.ts`: notification planning.

The stores load two more kinds of bucket and expand occurrences for the visible range. Svelte components stay thin.

**Tech Stack:** As phase 1 (Svelte 4, Schedule-X 3.7.3, temporal-polyfill 0.3.0, Vitest, `@theweave/api` 0.7), plus `rrule-temporal` ^2.3.2 for RRULE expansion.

**Spec:** `docs/superpowers/specs/2026-12-16-tempo-calendar-design.md` (sections "Content of each kind", "Buckets", "Time zones", "Notifications", "Phases").

## Global Constraints

- No change to any zome. `cargo test` and the Tryorama suite must pass unchanged.
- Every content has `"v": 1`. Readers skip records they cannot decode. Writers keep unknown fields (`serializeEvent` already does).
- `event` content adds these fields:
  - `rrule`: RRULE text without `DTSTART`, for example `FREQ=WEEKLY;BYDAY=MO`.
  - `exdates`: occurrence keys.
  - `overrides`: a map from occurrence key to changed fields.
  - `external`: a list of `{ name, contact }`.
  - `reminders`: minutes before start. The default is `[10]`.
  - `everyone`: a boolean.
- An occurrence key is the occurrence's original `start` in the event's own format: `YYYY-MM-DDTHH:mm` (timed, wall time in `tz`) or `YYYY-MM-DD` (all-day).
- A repeating event keeps wall time in its `tz` across DST: expand in the event's zone, never in UTC.
- Buckets: a repeating event gets `event.repeating` and no month buckets. Each agent in `people` gets `invited.<agent b64>`. Ruling for this plan (an addition to the spec, which Task 8 writes back): each response gets `response.<author b64>`, so a person reads all their own answers in one call.
- `response` content: `{ v: 1, event: <root b64>, status: 'accepted' | 'declined' | 'maybe', occurrence?: <key> }`, `edit: 'Creator'`, `people: []`, linked `Related` from the event root. An answer for one occurrence beats the answer for the series.
- Edit rule choices in the editor: "Only me" (`Creator`), "Me and invited people" (`People`), "Anyone in the group" (`Anyone`). Default for a new event: `Anyone` (the phase 1 behavior). The rule shows read only on an existing event. Duplicate opens a new event where the rule can be chosen again.
- `notifyFrame` runs only in the applet view (it throws in the cross-group view). Sent notification keys live in `localStorage`, written before the call.
- Schedule-X event ids use only `[a-zA-Z0-9_-]`.
- UI stays on Svelte 4 and Schedule-X 3.7.3. Logic goes in `.ts` modules with Vitest tests. Components get `svelte-check` with 0 errors.

## Review Focus

1. A weekly 10:00 event in `Europe/Berlin` must stay at 10:00 Berlin time after the March DST change. Pinned in Task 1 (`occurrences`).
2. An event from another client with an `rrule` that does not parse must show only its first occurrence and never break the view. Pinned in Task 1 (`occurrences`) and Task 3 (`CalendarStore.events`).
3. The first run of the notifier must not send "you are scheduled" for every old event, and never for an event that already ended. Pinned in Task 7 (`planNotifications`).
4. "This and following" on the first occurrence must act like "all", and on a `COUNT` rule must split the count. Pinned in Task 2 (`planEdit`).
5. An all-day repeating event seen from `America/Los_Angeles` must stay on its dates. Pinned in Task 1 (`occurrences`).

## File Map

- Create `ui/src/event/repeat.ts` (+ test): expansion and series helpers.
- Create `ui/src/event/scope.ts` (+ test): what a "this / following / all" edit or delete writes.
- Create `ui/src/event/repeat-form.ts` (+ test): form state to and from RRULE text, short description.
- Create `ui/src/event/response.ts` (+ test): response content and status lookup.
- Create `ui/src/notify/plan.ts` (+ test), `ui/src/notify/sent.ts` (+ test), `ui/src/notify/notifier.ts` (+ test).
- Create `ui/src/components/ScopeDialog.svelte`, `ui/src/components/RepeatField.svelte`, `ui/src/components/PeopleField.svelte`.
- Modify `ui/src/event/model.ts`, `ui/src/event/schedulex.ts`, `ui/src/tempo/client.ts`, `ui/src/store/group-store.ts`, `ui/src/store/calendar-store.ts`, `ui/src/store/fake.ts`, `ui/src/stores/clone-manager-store.ts`, `ui/src/moss.ts`, `ui/src/Calendar.svelte`, `ui/src/components/EventEditor.svelte`, `ui/src/App.svelte`.
- Modify docs: the spec's "Buckets" section, `README.md`.

UI tests run with `cd ui && npx vitest run <file>`. The whole UI suite: `cd ui && npx vitest run`.

---

### Task 1: Repeat expansion

**Files:** Create `ui/src/event/repeat.ts`, `ui/src/event/repeat.test.ts`. Modify `ui/src/event/model.ts`, `ui/src/event/model.test.ts`, `ui/package.json` (add `rrule-temporal` ^2.3.2).

**Interfaces:**
- Produces:
  - `EventContent` gains optional `rrule?: string; exdates?: string[]; overrides?: Record<string, Partial<EventContent>>; external?: { name: string; contact: string }[]; reminders?: number[]; everyone?: boolean`.
  - `isRepeating(e: EventContent): boolean`.
  - `interface Occurrence { key: string; event: EventContent }`, where `event` has the occurrence's `start`/`end`, the override applied, and no `rrule`/`exdates`/`overrides`.
  - `occurrences(e: EventContent, from: Temporal.Instant, to: Temporal.Instant): Occurrence[]`: the occurrences that overlap `[from, to)`. If a non-repeating event overlaps, it gives one occurrence with `key = e.start`. A bad `rrule` gives the first occurrence only.
  - `untilBefore(e: EventContent, key: string): string`: the `rrule` with `UNTIL` set to just before the occurrence and `COUNT` removed. Timed: `UNTIL` in UTC with `Z`. All-day: `UNTIL` is the date before.
  - `countBefore(e: EventContent, key: string): number`: how many occurrences come before `key`.

- [ ] **Step 1: Write the failing tests** in `repeat.test.ts` (import `'temporal-polyfill/global'` first, as `four-days.test.ts` does):
  - `weekly keeps wall time across DST`: `{ start: '2027-03-22T10:00', end: '2027-03-22T11:00', tz: 'Europe/Berlin', rrule: 'FREQ=WEEKLY' }`, window 2027-03-20 to 2027-04-10 UTC → keys `['2027-03-22T10:00', '2027-03-29T10:00', '2027-04-05T10:00']`, and each `event.start` is `T10:00`.
  - `exdates remove an occurrence`: `FREQ=DAILY;COUNT=3` with `exdates: ['<second key>']` → 2 keys.
  - `overrides change one occurrence`: override of the second key `{ title: 'Moved', start: '…T15:00', end: '…T16:00' }` → that occurrence has the title and times, and its `key` is still the original start.
  - `a bad rrule gives the first occurrence only`: `rrule: 'FREQ=NOPE'` → exactly one occurrence, `key === e.start`.
  - `a non-repeating event outside the window gives nothing`.
  - `all-day repeat keeps its dates`: `{ allDay: true, start: '2027-01-04', end: '2027-01-05', rrule: 'FREQ=WEEKLY;COUNT=2' }`, window 2027-01-01T00:00 to 2027-01-20T00:00 in `America/Los_Angeles` as instants → keys `['2027-01-04', '2027-01-11']`, `event.end` `'2027-01-12'` for the second.
  - `untilBefore stops before the occurrence`: weekly Berlin event, `untilBefore(e, '2027-03-29T10:00')` contains `UNTIL=20270329T075959Z` and the expansion stops after `2027-03-22T10:00`. All-day: `UNTIL=20270110` for key `2027-01-11`.
  - `countBefore counts earlier occurrences`: daily, `countBefore(e, third key) === 2`.
  - In `model.test.ts`: `parseEvent drops repeat fields of the wrong type` (`rrule: 5`, `exdates: 'x'`, `overrides: []` and `reminders: ['a']` are removed, and the event still parses), `parseEvent keeps valid repeat fields`.
- [ ] **Step 2: Run** `cd ui && npx vitest run src/event/repeat.test.ts src/event/model.test.ts`. Expected: FAIL (`repeat` module missing, model tests fail).
- [ ] **Step 3: Implement.** Run `npm i rrule-temporal@^2.3.2 -w ui`. Expand with `new RRuleTemporal({ rruleString: e.rrule, dtstart })` and `between(...)`. For a timed event, `dtstart` is the start in `e.tz`. For an all-day event, `dtstart` is the start date at 00:00 in `UTC` with `allDay: true`, and the occurrences are read back as dates. Each occurrence keeps the event's duration: the wall-clock duration in `tz`, or a number of days. Widen the query window by the event's duration, so that an occurrence that starts before `from` and overlaps it is included. Catch any error from the library and fall back to the first occurrence. In `parseEvent`, drop each new field whose type is wrong instead of rejecting the event.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `git add ui/package.json package-lock.json ui/src/event && git commit -m "Expand repeating events in their own time zone"`

### Task 2: Series edits

**Files:** Create `ui/src/event/scope.ts`, `ui/src/event/scope.test.ts`.

**Interfaces:**
- Consumes: `Occurrence`, `untilBefore`, `countBefore`, `isRepeating` (Task 1).
- Produces:
  - `type Scope = 'this' | 'following' | 'all'`.
  - `interface Plan { update?: EventContent; create?: EventContent; remove?: true }`: what to write for the series record. `update` replaces the series content. `create` is a new series. `remove` deletes the record.
  - `planEdit(series: EventContent, key: string, scope: Scope, next: EventContent): Plan`. `next` is the occurrence as the person left it (its own `start`/`end`).
  - `planDelete(series: EventContent, key: string, scope: Scope): Plan`.

Rules:
- `this`: `update` sets `overrides[key]` to the fields of `next` that differ from the occurrence. If `start` and `end` moved, they are always in it.
- `all`: `update` shifts the series by the difference between `next.start` and the original start of the occurrence. `end` shifts the same way. The other fields and the `rrule` come from `next`.
- `following`: if `key` is the first occurrence, it is the same as `all`. Otherwise:
  - `update` is the series with `rrule = untilBefore(series, key)`.
  - `create` is `next` as a new series that starts at the occurrence, with the `rrule` of `next`.
  - If the rule had a `COUNT`, the new series gets the `COUNT` minus `countBefore`.
  - The `exdates` and `overrides` at or after `key` move to the new series.
- Deletes: `this` → `update` with `key` added to `exdates`. `following` → as above, without `create` (first occurrence: `remove`). `all` → `remove`.

- [ ] **Step 1: Write the failing tests** `scope.test.ts`:
  - `this adds an override`: daily series, move the second occurrence one hour later → `plan.update.overrides['<key2>']` has `start` and `end` one hour later, and `plan.create` is undefined.
  - `all shifts the series`: drag the second occurrence +1 h with scope `all` → `plan.update.start` is the first start + 1 h.
  - `following splits the series`: daily `COUNT=5`, edit the third with a new title. Then `plan.update.rrule` has `UNTIL` and no `COUNT`. `plan.create.start` is the third start. `plan.create.rrule` contains `COUNT=3`. `plan.create.title` is the new title.
  - `following on the first occurrence acts like all`: no `create`.
  - `following carries later overrides`: an override on the fourth key moves to `plan.create.overrides`, and is gone from `plan.update.overrides`.
  - `delete this adds an exdate`, `delete following on the first occurrence removes the series`, `delete all removes the series`.
- [ ] **Step 2: Run** `cd ui && npx vitest run src/event/scope.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `planEdit` and `planDelete` in `scope.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `git add ui/src/event/scope* && git commit -m "Plan this, following and all edits of a repeating event"`

### Task 3: Stores and calendar show occurrences

**Files:** Modify `ui/src/event/schedulex.ts` (+ test), `ui/src/store/group-store.ts` (+ test), `ui/src/store/calendar-store.ts` (+ test), `ui/src/store/fake.ts`, `ui/src/Calendar.svelte`. Create `ui/src/components/ScopeDialog.svelte`.

**Interfaces:**
- Consumes: `occurrences`, `isRepeating` (Task 1), `Plan`, `Scope`, `planEdit`, `planDelete` (Task 2).
- Produces:
  - `CalendarItem` gains `occurrence: string` (the key) and `series: EventContent` (the stored content). `event` stays the occurrence.
  - `idOf(groupId: string, root: ActionHash, occurrence: string): string` = `${groupId}-${root b64}-${occurrence with every non [a-zA-Z0-9] removed}`. Remove `parseId` and its test (nothing else uses it).
  - `eventBuckets(e: EventContent): string[]`: for a repeating event `['event.repeating']`, for others `bucketsFor('event', e)`. `GroupStore.createEvent` and `updateEvent` use it.
  - `GroupStore.createEvent(e: EventContent, opts?: { edit?: EditRule; people?: AgentPubKey[] }): Promise<Item>`. The defaults are `Anyone` and `[]`.
  - `GroupStore.apply(item: Item, plan: Plan): Promise<void>`: writes `plan.update` with `updateEvent`, `plan.create` with `createEvent` (same edit rule and people as `item`), `plan.remove` with `deleteEvent`.
  - `CalendarStore.range: Writable<{ from: Temporal.Instant; to: Temporal.Instant } | undefined>`. `setRange(from, to)` sets it to the padded local dates as instants in `viewerTz`, and also loads `event.repeating`. `events` derives from the items and `range`: each non-deleted event expands with `occurrences` over the range.
  - `ScopeDialog.svelte`: props `open: boolean`, `action: 'edit' | 'delete'`. Dispatches `choose` with `Scope`, or `cancel`. Labels: "This event", "This and following events", "All events".

- [ ] **Step 1: Write the failing tests:**
  - `schedulex.test.ts`: `ids of two occurrences differ and use safe characters`.
  - `group-store.test.ts`:
    - `a repeating event goes to the repeating bucket`: `created[0].buckets` equals `['event.repeating']`.
    - `apply writes an update and a create for following`: the fake records one update and one create, and the create has the `edit` and `people` of the item.
    - `apply removes`.
  - `calendar-store.test.ts`: `setRange loads the repeating bucket`, `a daily event shows once per day in the range` (3-day range → 3 items, keys differ), `a bad rrule shows one occurrence`.
- [ ] **Step 2: Run** `cd ui && npx vitest run src/event/schedulex.test.ts src/store`. Expected: FAIL.
- [ ] **Step 3: Implement** the interfaces above. Update `fake.ts` as the tests need. In `Calendar.svelte`, map ids with the occurrence. When a person drags or resizes an occurrence of a repeating event, open `ScopeDialog` with `action: 'edit'`. On `choose`, call `group.apply(item, planEdit(series, occurrence, scope, moved))`. On `cancel`, run `show` again with the current events, so that Schedule-X puts the event back. A non-repeating event saves at once, as now.
- [ ] **Step 4: Run** `cd ui && npx vitest run && npx svelte-check`. Expected: all tests PASS, svelte-check 0 errors.
- [ ] **Step 5: Commit** `git add ui/src && git commit -m "Show repeating events and ask the scope when one is dragged"`

### Task 4: Repeat in the editor

**Files:** Create `ui/src/event/repeat-form.ts` (+ test), `ui/src/components/RepeatField.svelte`. Modify `ui/src/components/EventEditor.svelte`, `ui/src/Calendar.svelte`.

**Interfaces:**
- Consumes: `planEdit`, `planDelete`, `Scope` (Task 2), `GroupStore.apply`, `ScopeDialog`, `CalendarItem.occurrence`/`series` (Task 3).
- Produces:
  - `type Freq = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly-day' | 'monthly-nth' | 'yearly' | 'custom'`.
  - `interface RepeatForm { freq: Freq; interval: number; byDay: string[]; end: { type: 'never' } | { type: 'until'; date: string } | { type: 'count'; count: number }; custom: string }`.
  - `formFromRule(rrule: string | undefined, e: EventContent): RepeatForm`. A rule the form cannot show becomes `custom` with the text.
  - `ruleFromForm(form: RepeatForm, e: EventContent): string | undefined`, which gives `undefined` for `none`. `weekdays` is `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`. `monthly-nth` uses the weekday and week number of the start, for example `BYDAY=3TU`. The last week of the month gives `-1TU`. For `until`, `UNTIL` is the value that `untilBefore` gives for the day after the date.
  - `describeRule(rrule: string | undefined, e: EventContent): string`, for example `"Weekly on Mon, Wed"`, `"Monthly on the third Tuesday"`, `"Every 2 days, 5 times"`, `"Daily until Jan 3, 2027"`, `"Does not repeat"`.
  - `EditorDraft` edit mode gains `occurrence: string; series: EventContent`.

- [ ] **Step 1: Write the failing tests** in `repeat-form.test.ts`:
  - A round trip for each `Freq` except `custom`: `formFromRule(ruleFromForm(f, e), e)` deep-equals `f`.
  - `an unknown rule becomes custom`, `the last Tuesday gives -1TU`, `until becomes UNTIL`.
  - One `describeRule` case for each example above.
- [ ] **Step 2: Run** `cd ui && npx vitest run src/event/repeat-form.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `repeat-form.ts`. Then write `RepeatField.svelte`. It has a select for `freq`, an interval number and weekday toggles for `weekly`. It also has the end choice, a text input for `custom`, and the `describeRule` line. In the editor, the field shows for new events and for the series. Saving or deleting an occurrence of a repeating event opens `ScopeDialog`. It then calls `group.apply` with `planEdit` or `planDelete`. Opening an occurrence edits the fields of that occurrence.
- [ ] **Step 4: Run** `cd ui && npx vitest run && npx svelte-check && npm run build`. Expected: PASS, 0 errors, build OK.
- [ ] **Step 5: Commit** `git add ui/src && git commit -m "Edit the repeat rule, and choose the scope of an edit or delete"`

### Task 5: People, everyone and the edit rule

**Files:** Create `ui/src/components/PeopleField.svelte`. Modify `ui/src/store/group-store.ts` (+ test), `ui/src/store/fake.ts`, `ui/src/stores/clone-manager-store.ts`, `ui/src/moss.ts`, `ui/src/App.svelte`, `ui/src/event/draft.ts` (+ test), `ui/src/components/EventEditor.svelte`.

**Interfaces:**
- Produces:
  - `interface Directory { members(): Promise<AgentPubKey[]>; nickname(agent: AgentPubKey): Promise<string | undefined> }` in `group-store.ts`. `GroupStore` takes a `Directory` in place of `peers`, and peers are `members()` minus `client.myPubKey`.
  - `directoryOf(profiles: ProfilesClient): Directory` in `clone-manager-store.ts`, replacing `peersOf`: `getAgentsWithProfile()` and `getAgentProfile(agent)?.entry.nickname`.
  - `GroupStore.updateEvent(item: Item, e: EventContent, people?: AgentPubKey[]): Promise<Item>` (default: the item's people).
  - Buckets add `invited.<b64>` for each person, and on update only for people not invited before. `everyone: true` adds no invited buckets.
  - `externalFrom(text: string): { name: string; contact: string }[]` and `externalText(list): string` in `draft.ts`. Each line holds one person as `Name <contact>`. A line without `<…>` is a name with an empty contact.
  - `EditorDraft` new mode gains `edit?: EditRule; people?: AgentPubKey[]` (Duplicate fills them).
  - `remindersFrom(text: string): number[]` and `remindersText(list: number[]): string` in `draft.ts`. The text holds minutes, comma separated. Values that are not whole numbers from 0 to 40320 (4 weeks) are dropped, and the rest are sorted without repeats.

- [ ] **Step 1: Write the failing tests:**
  - `group-store.test.ts`: `create invites each person` (buckets include both `invited.<b64>`), `update invites only new people`, `everyone adds no invited buckets`, `create keeps the chosen edit rule`, `peers come from the directory without me`.
  - `draft.test.ts`: `externalFrom reads names and contacts`, `externalText round-trips`, `remindersFrom drops bad values` (`'10, x, -5, 10, 60'` gives `[10, 60]`).
- [ ] **Step 2: Run** `cd ui && npx vitest run src/store src/event/draft.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `PeopleField.svelte`. It has a multiple `sl-select` of the group's members by nickname, without the viewer. It has an "Everyone in the group" switch that disables the select. It has a textarea "People outside Moss (one per line: Name <contact>)". The editor gets a "Reminders (minutes before)" input that writes `reminders`. A new event gets the edit rule select with the three labels from Global Constraints. An existing event shows the rule as text: "Who can change this: …". A change of the group select reloads the member list.
- [ ] **Step 4: Run** `cd ui && npx vitest run && npx svelte-check`. Expected: PASS, 0 errors.
- [ ] **Step 5: Commit** `git add ui/src && git commit -m "Invite people, invite everyone, and choose the edit rule"`

### Task 6: Responses

**Files:** Create `ui/src/event/response.ts` (+ test). Modify `ui/src/tempo/client.ts`, `ui/src/store/group-store.ts` (+ test), `ui/src/store/calendar-store.ts` (+ test), `ui/src/store/fake.ts`, `ui/src/Calendar.svelte`, `ui/src/components/EventEditor.svelte`.

**Interfaces:**
- Produces:
  - `TempoClient.getRelated(base: ActionHash, kind: string): Promise<Item[]>` (zome `get_related` with `{ base, kind }`).
  - `type Status = 'accepted' | 'declined' | 'maybe'`. `interface ResponseContent { v: 1; event: string; status: Status; occurrence?: string }`. `parseResponse(json: string): ResponseContent | undefined`.
  - `statusOf(responses: Item[], eventRoot: string, agent: AgentPubKey, occurrence?: string): Status | undefined`. Only responses whose author and creator are `agent` count. A response for `occurrence` beats one without an occurrence. Among equal responses, the newest timestamp wins.
  - `GroupStore.loadResponses(root: ActionHash): Promise<void>` merges `getRelated(root, 'response')`.
  - `GroupStore.loadMyResponses(): Promise<void>` merges the bucket `response.<me b64>`.
  - `GroupStore.respond(event: Item, status: Status, occurrence?: string): Promise<Item>`. If the viewer has a response with the same `occurrence`, it updates that response. Otherwise it creates one with `edit: 'Creator'`, `related_to: [event.root]` and `buckets: ['response.<me b64>']`. Then it notifies peers.
  - `CalendarItem.myStatus?: Status`. `CalendarStore.setRange` also calls `loadMyResponses`.

- [ ] **Step 1: Write the failing tests:**
  - `response.test.ts`: `parseResponse rejects an unknown status`, `an occurrence answer beats the series answer`, `the newest answer wins`, `an answer by someone else does not count`.
  - `group-store.test.ts`: `respond creates once, then updates` (first call → one create with the bucket and related root, second call → one update of that root), `respond for an occurrence creates a separate response`.
  - `calendar-store.test.ts`: `an event I declined carries myStatus declined`.
- [ ] **Step 2: Run** `cd ui && npx vitest run src/event/response.test.ts src/store`. Expected: FAIL.
- [ ] **Step 3: Implement.** On open of an event, the editor calls `loadResponses`. List the invited people with nickname and status. A person without a response shows "no answer". If the viewer is invited (in `people`, or by `everyone`) and is not the creator, show Accept, Maybe and Decline buttons. For a repeating event, also show an "Only this occurrence" checkbox. In the calendar, add `_options.additionalClasses` from `myStatus`: `tempo-declined` (line-through, 50% opacity) or `tempo-maybe` (dashed border).
- [ ] **Step 4: Run** `cd ui && npx vitest run && npx svelte-check`. Expected: PASS, 0 errors.
- [ ] **Step 5: Commit** `git add ui/src && git commit -m "Answer invitations and show each person's answer"`

### Task 7: Notifications

**Files:** Create `ui/src/notify/plan.ts`, `ui/src/notify/sent.ts`, `ui/src/notify/notifier.ts` (+ a test for each). Modify `ui/src/App.svelte`.

**Interfaces:**
- Consumes: `occurrences` (Task 1), `statusOf` (Task 6), `GroupStore` (Tasks 3, 5, 6).
- Produces:
  - `interface Planned { key: string; notification: FrameNotification }`.
  - `planNotifications(input: { items: Item[]; me: AgentPubKey; now: Temporal.Instant; sent: SentLog; groupName: string }): Planned[]`.
    - Invitation, key `invite.<root b64>`. It is planned for an event that meets four conditions. It lists the viewer in `people` or has `everyone`. Its creator is not the viewer. It has not ended. The viewer has not answered. Title `"You are scheduled"`. Body `"<title> · <start in viewer's zone, for example Thu 17 Dec 10:00> · <groupName>"`. `notification_type: 'scheduled'`, `urgency: 'high'`, and `timestamp` is the item's timestamp in ms.
    - Reminder, key `remind.<root b64>.<occurrence>.<minutes>`: for each occurrence of an event that the viewer created, or is invited to and did not decline, and each `m` in `reminders ?? [10]`: due when `start - m ≤ now < start`. Title `"In <m> min: <title>"`, `notification_type: 'reminder'`, `urgency: 'high'`, `timestamp` = now in ms.
    - Nothing whose key is in `sent`.
  - `class SentLog { constructor(storage: Storage, groupId: string); has(key: string): boolean; add(key: string, at: number): void; isNew(): boolean; prune(before: number): void }`, stored under `tempo.sent.<groupId>` as `{ key: ms }`. If nothing was ever stored, `isNew()` is true.
  - `class Notifier { constructor(group: GroupStore, notify: (n: FrameNotification[]) => Promise<unknown>, sent: SentLog, now: () => Temporal.Instant); tick(): Promise<void>; refresh(): Promise<void>; start(): () => void }`. `refresh` loads the buckets of this and next month, `event.repeating`, `invited.<me>` and `response.<me>`. `tick` plans, adds each key to `sent`, then calls `notify` once with all notifications. On the first tick of a new log, it adds the invitation keys without sending them. `start` runs `refresh` every 5 minutes and `tick` every 30 seconds, and prunes keys older than 30 days.

- [ ] **Step 1: Write the failing tests:**
  - `plan.test.ts`:
    - `an invitation is planned once`: a second call with the key in `sent` gives nothing.
    - `no invitation for my own event`, `no invitation for an ended event`, `no invitation after I answered`, `everyone counts as invited`.
    - `a reminder is due 10 minutes before`, `no reminder 11 minutes before or after the start`, `custom reminders each fire`.
    - `no reminder for a declined event`, `a repeating event reminds for today's occurrence`.
  - `sent.test.ts`: `remembers keys across instances on the same storage`, `isNew is true only before the first add`, `prune drops old keys`.
  - `notifier.test.ts` (fake group and `notify` spy): `the first tick sends no old invitations`, `a new invitation after the first tick is sent`, `a failing notify does not resend` (the key is already in the log).
- [ ] **Step 2: Run** `cd ui && npx vitest run src/notify`. Expected: FAIL.
- [ ] **Step 3: Implement** the three modules. If `renderInfo.type === 'applet-view'`, `App.svelte` creates one `Notifier` for the group with `weaveClient.notifyFrame` and `new SentLog(localStorage, groupId)`. It starts the notifier, and stops it on destroy.
- [ ] **Step 4: Run** `cd ui && npx vitest run && npx svelte-check && npm run build`. Expected: PASS, 0 errors, build OK.
- [ ] **Step 5: Commit** `git add ui/src && git commit -m "Notify about new invitations and upcoming events"`

### Task 8: Docs and final checks

**Files:** Modify `docs/superpowers/specs/2026-12-16-tempo-calendar-design.md` ("Buckets": add `response.<agent key>` with its reason), `README.md` (one paragraph on repeat, invitations and notifications, and that the notifier runs only in the group view).

- [ ] **Step 1:** Write the doc changes.
- [ ] **Step 2: Run** `cd ui && npx vitest run && npx svelte-check && npm run build`, `cargo test -p revision_tree -p tempo_integrity`, and `nix develop --command bash -c "npm run build:happ && npm t -w tests"`. Expected: all PASS, svelte-check 0 errors. The DNA hash in `workdir/tempo.happ` is unchanged from `main` before this plan.
- [ ] **Step 3: Commit** `git add README.md docs && git commit -m "Document repeat, invitations and notifications"`
- [ ] **Step 4:** Ask the user to check these in Moss (`npm run start:moss`):
  - A weekly event, and a drag with each scope.
  - An invitation from Zippy to Zerbina, with the "You are scheduled" notification.
  - An answer to the invitation.
  - A reminder set to 1 minute.
