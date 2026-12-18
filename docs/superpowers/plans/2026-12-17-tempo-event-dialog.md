# Event Dialog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the event editor with a compact two-column dialog. Its fields are in the order of how often people change them. The editor splits into an event view, an event form and one save module.

**Architecture:** A new `store/save.ts` owns every write of an event. It handles the scope of a repeating event, a change of edit rule, and a record that changed meanwhile. The form and the calendar drag both call it. `EventDialog.svelte` is the shell: the morph, the width, the footer and the choice of group. It shows `EventView.svelte` to a person who cannot change the event, and `EventForm.svelte` to one who can. Both use the same field parts, and one `PeopleList.svelte` replaces `PeopleField.svelte` and the list in `Attendees.svelte`.

**Tech Stack:** Svelte 4, TypeScript, Shoelace 2, Schedule-X 3.7.3, Vitest, temporal-polyfill.

**Spec:** `docs/superpowers/specs/2026-12-16-tempo-calendar-design.md`, section "Event dialog". Architecture review finding 7: `docs/superpowers/reviews/2026-12-17-architecture-review.md`.

## Global Constraints

- Svelte 4 markup holds no TypeScript casts or typed inline handlers. Put them in script functions.
- Zome reads default to local. Read calls take `{ input, local }`. Never make a network read the default.
- No DNA change. No Rust change.
- The edit rule of a record never changes. A change of rule is a delete and a new record (`GroupStore.replace`).
- Dialog width `52rem`. Columns stack below a width of `40rem`. Panel radius `20px`, the Moss dialog radius.
- Exact copy, used verbatim. "Title" is the placeholder and the aria-label. The other strings:
  ```
  Location
  Description
  Tags
  Your answer
  People
  Add people…
  Everyone in the group
  More
  Time zone
  Reminders (minutes before, comma separated)
  Who can change this
  No answer
  Organizer
  Outside
  (you)
  Yes
  Maybe
  No
  Only this occurrence
  Delete
  Duplicate
  Cancel
  Save
  Close
  ```
- Keep the existing lines verbatim: "Someone changed this event while you edited it. Close it and open it again to see the change.", "This change is still arriving. You can edit it in a moment.", "A change of who can change this applies to the whole series."
- Markdown follows a plain-English lint hook: no semicolons, no em-dashes.
- Commit messages have no Claude footer or co-author line.

## Review Focus

- A long description or a long people list: the dialog body scrolls, and the footer with Save stays visible.
- Text in "Add people…" that is part of a member's name: the member is offered first, and the outside person is offered last.
- An event in another zone whose time falls on another date for the viewer: the "your time" line names the viewer's date.
- Everyone invited and nobody answered yet: the summary row reads "Everyone in the group (N)" and "N no answer", with no zero counts.
- A drag of a repeating occurrence after the move to `save.ts`: it still asks for a scope, and Cancel puts the event back.

---

### Task 1: One save module for the form and the drag

**Files:**
- Create: `ui/src/store/save.ts`, `ui/src/store/save.test.ts`
- Modify: `ui/src/components/EventEditor.svelte`, `ui/src/Calendar.svelte`

**Interfaces:**
- Produces:
  ```ts
  export const CHANGED: string; // the "Someone changed this event…" line, moved here from the editor
  export type Change =
    | { kind: 'create'; event: EventContent; edit: EditRule; people: AgentPubKey[] }
    | { kind: 'update'; item: Item; opened?: ActionHash; series: EventContent; occurrence: string;
        event: EventContent; edit: EditRule; people: AgentPubKey[] }
    | { kind: 'delete'; item: Item; opened?: ActionHash; series: EventContent; occurrence: string };
  export function single(e: EventContent): EventContent; // moved from the editor
  export function needsScope(c: Change): boolean;
  export function saveChange(group: GroupStore, c: Change, scope?: Scope): Promise<void>;
  ```
- Rules for `saveChange`, in this order. If `opened` is set and `changedSince(opened, currentItem(group items, item))` is true, it throws `Error(CHANGED)` and writes nothing. A changed `edit` on an update calls `group.replace`, with `planEdit(series, occurrence, 'all', event).update` for a series. A repeating update or delete without a scope throws. Otherwise it calls `apply`, `updateEvent`, `deleteEvent` or `createEvent`, as the editor does today.
- `needsScope` is true for an update or a delete of a repeating series, except an update that changes the edit rule.

- [ ] **Step 1: Write the failing tests** in `save.test.ts`, with `FakeTempo`:
  - "a rule change replaces the record and keeps the series": one create with the new rule, one delete, and `needsScope` is false.
  - "a repeating update without a scope throws and writes nothing".
  - "an update of a record that changed since it opened throws CHANGED and writes nothing".
  - "a drag of a single event updates it": `needsScope` is false, and one update with the moved times.
  - "a delete of one occurrence applies an exdate": scope `'this'` gives one update that adds the exdate.
- [ ] **Step 2: Run and watch them fail.** Run: `cd ui && npx vitest run src/store/save.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `save.ts`.** In `EventEditor.svelte`, make `save`, `remove`, `withScope` and `replaceWithRule` call `needsScope` and `saveChange`. In `Calendar.svelte`, make `onEventUpdate` and `moveWithScope` do the same. The drag passes the item's own `edit` and `people`, and no `opened`. On a thrown error the drag still calls `putBack`.
- [ ] **Step 4: Run all UI tests and svelte-check.** Expected: pass, 0 errors.
- [ ] **Step 5: Commit** `Move every event write into one save module`

### Task 2: Field parts: when, tags and your answer

**Files:**
- Create: `ui/src/components/WhenField.svelte`, `ui/src/components/TagsField.svelte`, `ui/src/components/AnswerBar.svelte`
- Modify: `ui/src/event/time.ts`, `ui/src/event/draft.ts`, `ui/src/components/Attendees.svelte` (its answer part moves to `AnswerBar`)
- Test: `ui/src/event/time.test.ts`, `ui/src/event/draft.test.ts`

**Interfaces:**
- Produces `yourTime(e: EventContent, viewerTz: string): string | undefined` in `time.ts`. For an all-day event, it is undefined. If the start and end show the same wall time in both zones, it is undefined. Otherwise it gives `"HH:mm-HH:mm your time"`. If the viewer's date differs from the event's date, the viewer's date comes first, in the format the notifications use (for example "Tue 5 Jan"). Reuse the date formatter in `notify/plan.ts`, and export it from there.
- Produces `addTags(tags: string[], text: string): string[]` in `draft.ts`. It splits on commas, trims, drops empty parts and keeps the first copy of each tag.
- `WhenField` props: `event` (bind), `repeat` (bind, `RepeatForm`), `viewerTz`, `disabled`. It holds the start and end inputs, the "All day" switch and `RepeatField`, and shows `yourTime` under the time. When the event's zone differs from the viewer's zone, it also names the event's zone.
- `TagsField` props: `tags` (bind, `string[]`), `disabled`. It shows removable `sl-tag` chips and a small input. Enter or a comma calls `addTags`.
- `AnswerBar` props: `group`, `item`, `occurrence?`, `disabled`. This is the answer part of `Attendees.svelte`: "Your answer", the Yes, Maybe and No buttons, and "Only this occurrence". It shows nothing to the organizer or to a person who is not invited.

- [ ] **Step 1: Write the failing tests.**
  - `yourTime`: all-day gives undefined. The same zone gives undefined. New York 2027-01-04 10:00–11:00 for a viewer in Europe/Berlin gives "16:00-17:00 your time". New York 2027-01-04 20:00–21:00 for a viewer in Europe/Berlin gives "Tue 5 Jan 02:00-03:00 your time".
  - `addTags(['a'], ' b, a ,c')` gives `['a', 'b', 'c']`. `addTags(['a'], ' , ')` gives `['a']`.
- [ ] **Step 2: Run and watch them fail.** Run: `cd ui && npx vitest run src/event`.
- [ ] **Step 3: Implement** the two functions and the three components. Do not wire them into the editor yet.
- [ ] **Step 4: Run all UI tests and svelte-check.** Expected: pass.
- [ ] **Step 5: Commit** `Add the when, tags and answer parts of the event dialog`

### Task 3: One people list

**Files:**
- Create: `ui/src/event/people.ts`, `ui/src/event/people.test.ts`, `ui/src/components/PeopleList.svelte`

**Interfaces:**
- Produces in `people.ts`:
  ```ts
  export interface Person { key: string; name: string } // key is the agent key in base64
  export type Outside = { name: string; contact: string };
  export type Row =
    | { kind: 'member'; key: string; name: string; status?: Status | 'organizer'; me: boolean; removable: boolean }
    | { kind: 'outside'; index: number; name: string; contact: string; removable: boolean };
  export function peopleRows(i: { organizer: string; me: string; people: string[]; external: Outside[];
    members: Person[]; editable: boolean; statusOf?: (key: string) => Status | undefined }): Row[];
  export type Choice = { kind: 'everyone' } | { kind: 'member'; key: string; name: string } | ({ kind: 'outside' } & Outside);
  export function addChoices(query: string, members: Person[], chosen: string[], everyone: boolean): Choice[];
  export function countsText(statuses: (Status | undefined)[]): string;
  ```
- `peopleRows`: the organizer comes first with status `'organizer'` and is never removable. Then come `people` in their order without the organizer, and then the outside people. A key with no member entry gets the name "Unknown". If `statusOf` is given, each member row gets a `status`. Otherwise `status` is left out.
- `addChoices`: if `everyone` is false and the query is empty or is part of "everyone in the group", "Everyone in the group" is first. Members not yet chosen whose name holds the query come next, ignoring case, sorted by name, at most 8. When the query is not empty and no member name equals it, an outside choice comes last, parsed by `externalFrom` on that one line. When `everyone` is true, only the outside choice is offered.
- `countsText` gives the parts "N yes", "N maybe", "N no" and "N no answer", in that order. It joins them with " · " and leaves out the zero counts.
- `PeopleList` props: `group`, `item?`, `occurrence?`, `people` (bind, `AgentPubKey[]`), `everyone` (bind), `external` (bind, `Outside[]`), `editable`. It loads members and nicknames as `PeopleField.svelte` does, and responses as `Attendees.svelte` does. It shows the label "People" and the rows. A row marks the viewer with "(you)", and shows "Organizer", "Outside", or "No answer" for a missing status. In a form, each removable row has a ✕. When `everyone` is true, it shows one row, "Everyone in the group (N)" with `countsText`, and a click opens the full rows. The "Add people…" field is an `sl-input` with a list of `addChoices` under it. The arrow keys move through the list, Enter picks, and Escape closes it.

- [ ] **Step 1: Write the failing tests** in `people.test.ts`:
  - "the organizer is first and cannot be removed".
  - "outside people come last and are marked removable in a form".
  - "a query that is part of a member's name offers the member first and the outside person last": with members Anna and Bob, the query "an" gives `[member Anna, outside "an"]`.
  - "an empty query offers everyone first": `addChoices('', [anna], [], false)[0]` is `{ kind: 'everyone' }`.
  - "with everyone invited only an outside person is offered".
  - "countsText leaves out zeros": `countsText([undefined, undefined])` is "2 no answer". `countsText(['accepted', 'declined', undefined])` is "1 yes · 1 no · 1 no answer".
- [ ] **Step 2: Run and watch them fail.** Run: `cd ui && npx vitest run src/event/people.test.ts`.
- [ ] **Step 3: Implement** `people.ts` and `PeopleList.svelte`. Do not wire it in yet.
- [ ] **Step 4: Run all UI tests and svelte-check.** Expected: pass.
- [ ] **Step 5: Commit** `Add one people list with an add-people field`

### Task 4: The dialog: view, form and shell

**Files:**
- Create: `ui/src/components/EventDialog.svelte`, `ui/src/components/EventView.svelte`, `ui/src/components/EventForm.svelte`
- Modify: `ui/src/Calendar.svelte`, `ui/src/app.css`
- Delete: `ui/src/components/EventEditor.svelte`, `ui/src/components/PeopleField.svelte`, `ui/src/components/Attendees.svelte`

**Interfaces:**
- Consumes: Task 1 `saveChange`, `needsScope`, `CHANGED`, `single`. Task 2 `WhenField`, `TagsField`, `AnswerBar`. Task 3 `PeopleList`.
- Produces: `EditorDraft` moves to `EventDialog.svelte` unchanged, plus `origin?: DOMRect` on both modes for Task 5. `Calendar.svelte` renders `EventDialog` where it rendered `EventEditor`.
- `EventView` props: `group`, `item`, `occurrence?`, `event`, `viewerTz`. It shows everything as text, with no inputs. The left column has the title, the time with `yourTime` and the repeat rule. Under them are the location, the description with line breaks, and the tags as chips. The right column has `AnswerBar` and `PeopleList` with `editable` false. "More" has the time zone, the reminders and "Who can change this: …". It needs no `CalendarStore`.
- `EventForm` props: `group`, `draft`, `viewerTz`. It holds the form state that `EventEditor.svelte` holds today and saves through `saveChange`. If `needsScope` is true, it shows `ScopeDialog`.
- `EventDialog` props: `calendar`, `draft`. It picks the group with the `tempo.lastGroup` rule. For a new event with more than one group, it shows a group select beside the title. If the item is provisional or `mayEdit` is false, it shows `EventView`. Otherwise it shows `EventForm`.
- Layout:
  - `sl-dialog` with `no-header` and `--width: 52rem`, and a close `sl-icon-button` in the corner.
  - The title is a large `sl-input` with no label.
  - The body is a CSS grid in a container with `container-type: inline-size`. The left column holds `WhenField`, Location, Description and `TagsField`. The right column holds `AnswerBar` and `PeopleList`. Below `40rem` the columns stack, in that same order.
  - A full-width `sl-details` "More" is closed by default. It holds the time zone select, the reminders input, and "Who can change this" as a select or as text.
  - Thin rules separate when, details, people and More.
  - The provisional line, the rule-change line and the error show above the footer. The footer has Delete and Duplicate on the left, and Cancel and Save, or Close, on the right.
  - The body scrolls inside the dialog, so the footer stays visible.
- `app.css`: `:root { --tempo-dialog-radius: 20px; }` and `sl-dialog::part(panel) { border-radius: var(--tempo-dialog-radius); }`, so every Tempo dialog matches Moss.

- [ ] **Step 1:** This repo has no component tests. Task 1 to 3 hold the logic. Write no new unit test here unless you move logic into a pure function, and in that case test it first.
- [ ] **Step 2: Implement** the three components. Wire `EventDialog` into `Calendar.svelte`, and delete the three old files.
- [ ] **Step 3: Run all UI tests, svelte-check and the build.** Expected: pass, 0 errors, no new warnings from the new files.
- [ ] **Step 4: Check by hand in the dev app** (`npm run start` in the repo root, or ask the controller), and list the results in the report:
  - A new event opens with the title focused, and the time zone hidden under More.
  - An event in another zone shows the "your time" line.
  - Add a member, add "Everyone in the group", and add an outside person by typing "Ann <ann@example.com>" and pressing Enter.
  - A participant who is not the organizer, on an event with the rule "Only the organizer", sees the view with text, not disabled inputs.
  - At a narrow width the columns stack.
  - The panel corners are round, as in Moss.
- [ ] **Step 5: Commit** `Replace the event editor with a two-column event dialog`

### Task 5: The dialog grows from the click

**Files:**
- Create: `ui/src/motion.ts`, `ui/src/motion.test.ts`
- Modify: `ui/src/components/EventDialog.svelte`, `ui/src/Calendar.svelte`

**Interfaces:**
- Produces `morphFrames(from: DOMRect, center: { x: number; y: number }, width: number): Keyframe[]`. The first frame is `{ opacity: 0, transform: 'translate(DXpx, DYpx) scale(S)' }`, and the last frame is `{ opacity: 1, transform: 'none' }`. DX and DY are the center of `from` minus `center`, and S is `from.width / width`.
- `Calendar.svelte` keeps the target of the last `pointerdown` in the calendar. It sets `draft.origin` to the rect of the closest `.sx__event`. Without an event element, it uses a 2px rect at the pointer. For "New event", it uses the rect of the button.
- `EventDialog` calls Shoelace `setAnimation(dialog, 'dialog.show', …)` with `morphFrames(origin, viewport center, panel width)`, and `'dialog.hide'` with the frames reversed. It uses 250 ms and `ease`. Without an origin, it keeps Shoelace's default. If reduced motion is set, Shoelace already sets the duration to 0. Keep that. Make sure the show animation runs on open: call `show()` after the element is defined and connected.

- [ ] **Step 1: Write the failing test:** "morphFrames moves and scales from the origin". The input is `from` at x 0, y 0, width 104, height 50, center (500, 400), and width 832. The first frame is `{ opacity: 0, transform: 'translate(-448px, -375px) scale(0.125)' }`, and the last is `{ opacity: 1, transform: 'none' }`.
- [ ] **Step 2: Run and watch it fail.** Run: `cd ui && npx vitest run src/motion.test.ts`.
- [ ] **Step 3: Implement** the function and the wiring.
- [ ] **Step 4: Run all UI tests, svelte-check and the build.** Expected: pass. Check by hand that the dialog grows from an event, from an empty slot and from "New event". Check that Cancel shrinks it back.
- [ ] **Step 5: Commit** `Grow the event dialog from the clicked event and shrink it back`
