# Tempo calendar design

Date: 2026-12-16. Status: approved 2026-12-16.

## Intent

Tempo is a group calendar for Moss. The aim is a calendar that people prefer
to Google Calendar for real work, even though Google holds their existing
data. The first users are the Holochain and Moss developers.

A person is in several Moss groups. The main screen of Tempo is one merged
calendar across all of those groups. A calendar for one group alone is the
secondary screen.

## Goals

1. Events that you can create, read, change, delete, drag, resize and duplicate.
2. All-day events and repeating events with the usual repeat rules.
3. Time zone awareness.
4. A merged view across groups, with reading and writing in that view.
5. Invited people who answer accept, decline or maybe.
6. A per-event rule for who can change or delete the event. The DNA enforces it.
7. Blocked time with levels, for example "absolute" and "prefer not". Working
   hours are one category of blocked time.
8. A "busy" copy of your time into your other groups, without details.
9. "Find a time" for a set of invited people.
10. Toggles that show or hide events, by group and by person. The viewer can
    also hide their own events.
11. Free tags on events. Tags do the work of named calendars.
12. Moss notifications: "you are scheduled" and reminders before an event.
13. Live updates through signals.
14. Moss assets: an event, and a calendar view (month, week, 4 days, day).
15. Moss search.
16. Assets attached to an event, as links. A Presence room
    link is one such asset.
17. One-time import and export of iCalendar (`.ics`) files.

## Non-goals for this design

- Google Calendar sync. It needs the Moss login service, which is a separate
  project. See "Later work".
- Sending invitations to people outside Moss. The data model has a place for
  them. See "External invited people".
- A live calendar feed link for other apps.
- The mobile and standalone app. That is milestone 2. The Tauri shell exists
  and the current clone manager stays as it is.
- Comments on events. Use an attached asset.
- Week numbers.
- Events that belong to no group. A person uses a group named "Me".

## Anti-goals

- A new DNA for each new feature. A DNA change forces each group to move its
  data.
- Event details that leak from one group into another group.
- A merged view that can do less than the single group view.

## Constraints

- Holochain 0.7 (hdi 0.8.1, hdk 0.7.1) and Moss 0.16 (`@theweave/api` 0.7).
- One Tempo instance per Moss group. Each instance is one cell with its own
  DHT. An event belongs to exactly one instance. Moss can share one instance
  with several groups (`appletInfo().groupsHashes` is a list). The UI then
  shows the instance under the first group that it knows.
- In Moss, Tempo uses only the provisioned cell of each instance. The clone
  manager is for use outside Moss only. (Confirmed.)
- Moss gives a Tool the clients for all of its instances only in the
  cross-group view (`RenderInfo` type `cross-group-view`, field `applets`).
  A Tool turns that view on with `"crossGroupView": true` in
  `ui/weave.config.json`.
- A person has the same agent key in each group.
- A Tool sends Moss notifications from its own UI with
  `weaveClient.notifyFrame`. Moss accepts that call only from the frame of
  one instance. In the cross-group view the call throws.
- The cross-group `applets` map gives only `appletClient` and
  `profilesClient` for each instance. The group name and icon come from
  `appletInfo()` and `groupProfile()`.
- The UI stays on Svelte and Schedule-X.

## Approaches

Three shapes for the DNA were considered.

- A. One generic record type. The DNA knows a kind name, an edit rule, a list
  of people and a JSON content text. New features need no new DNA. The DNA
  cannot reject content that makes no sense, so the UI must skip bad records.
- B. Typed entries for event, response and busy block, with checked time
  fields. Stronger guarantees. Each new kind of data needs a new DNA and a
  data migration.
- C. One shared document per calendar, as Syn-based tools do. Live
  co-editing. The DNA cannot enforce a per-event edit rule.

Eric chose A. The reason is flexibility: the event format is JSON with
minimal requirements.

## Design

### Integrity zome

One entry type:

```rust
pub struct Record {
    pub kind: String,            // "event", "response", "busy", "block", ...
    pub creator: AgentPubKey,    // the author of the first revision
    pub edit: EditRule,
    pub people: Vec<AgentPubKey>,
    pub content: String,         // JSON text
}

pub enum EditRule {
    Creator,   // only the creator
    People,    // the creator and the agents in `people`
    Anyone,    // any member of the group
}
```

Validation of a create:

- `creator` is the author of the action.
- `kind` is 1 to 64 characters.
- `content` parses as JSON and is at most 64 KB.
- `people` has at most 256 entries.

Validation of an update. The update points at the revision that the editor
last saw (a chain of updates, not a flat list on the first revision). Call
that revision `prev`.

- `kind`, `creator` and `edit` equal those of `prev`. Nobody can change the
  edit rule. To change it, delete the record and create a new one.
- The create rules for `content` and `people` hold.
- The author is `creator`, or `edit` is `Anyone`, or `edit` is `People` and
  the author is in `prev.people`.

A person who has the edit right can change `people` and `content`.

Validation of a delete: the same author check, against the revision that the
delete points at.

Known limit of validation: the author of an update or delete picks the
revision that it points at. A person removed from `people` can still write
a valid update or delete against an older revision in which they were
listed. Validation cannot prevent this fork. The
coordinator resolves it at read time, and such writes do not count. See
`get_bucket`.

Two link types:

- `Bucket`: from a path anchor to the first revision of a record. A bucket is
  a short text that the coordinator turns into a path. The link target must
  be a `Record` create action. Only the author of a link can delete it.
- `Related`: from the first revision of one record to the first revision of
  another. The tag holds the kind of the target.

### Coordinator zome

Generic functions. The coordinator has no knowledge of the kinds.

- `create_record({ record, buckets, related_to })` creates the record and its
  links, and returns the action hash.
- `update_record({ previous, record, add_buckets })`.
- `delete_record(revision_hash)`.
- `get_bucket(bucket)` returns, for each linked record, the latest revision
  with: first revision hash, latest revision hash, last author, timestamp,
  the `Record`, and a deleted flag. To find the latest revision, the
  coordinator resolves the update tree with the `revision_tree` crate
  (`crates/revision_tree/README.md` gives the rule and its sources). Causal
  order decides, not timestamps. At a fork, a write loses if a sibling branch
  removes its author (revocation wins). Among the remaining writes, the
  creator's wins, then the newest. A delete counts if the creator wrote it,
  or if it points at the winning line and every later revision on that line
  still allows its author. So a removed person cannot edit or delete through
  an older revision. (Confirmed. Revised on 2026-12-16: the first rule let a
  removed person win a fork by being newer.)
- `get_related({ base, kind })` returns the same shape.
- `notify({ peers, payload })` sends a remote signal, and
  `recv_remote_signal` emits it to the UI. This is the pattern of
  `../whatsnext/dnas/whatsnext/zomes/coordinator/whatsnext/src/signals.rs`.
  The UI gives the list of peers.

### Buckets

Buckets are plain text made by the UI:

- `<kind>.<YYYY-MM>`: one for each UTC month that a non-repeating item
  touches.
- `<kind>.repeating`: for each repeating item.
- `invited.<agent key>`: for each agent in `people` of an event. The UI reads
  its own bucket to find new invitations.
- `response.<agent key>`: for each response, under its author. A person reads
  all of their own answers in one call. Reminders and the declined style
  need them for every visible event. (Added in phase 2.)
- `successor.<old root>`: a link from the old record to each record that
  replaces it. See "Event identity". (Added in phase 2b.)
- `block.<agent key>` and `busy.<agent key>`: for each block and each busy
  record, under its author. A person reads all of their own blocks and busy
  copies in one call. (Added in phase 3.)

When an item moves to another month, the editor adds the new bucket. Old
bucket links stay. The UI filters each record by its real dates, so a stale
link does no harm.

### Sync

`GroupStore` owns every read and every signal of one group. Views and the
notifier do not read on their own. Each registers the buckets it needs with
`watch(buckets)`, which returns a stop function. The store reads the union of
all registered buckets.

- A read runs on a timer while the page is visible, every 30 s. While the
  page is hidden it reads every 120 s. A signal always asks for a read, and
  reads that are asked for close together run as one.
- Reads are local by default (`{ input, local }`). A network read is never the
  default.
- The signal is `TempoSignal::Changed { items, from }`. The receiver sets
  `from` from the call provenance. It drops a non-deleted item whose author is
  not the sender, so a peer cannot show an item as written by another person.
- Writes inside `batch()` send their signals together, in chunks of 20 items.
  Only peers that Moss reports as online or inactive get them. While no status
  is known, all members get them.
- An item that came only by signal is provisional. It shows at once, and the
  UI does not let anyone drag, resize or edit it. `getItem` reads at 2, 10, 30
  and 55 s confirm it. An item that no read confirms leaves the view after
  60 s. The notifier acts only on confirmed items.

Windows of one person. Added on 2026-12-19.

- One person can have several Tempo windows open, for example a group's
  calendar, the merged view and an event opened from the pocket. Moss gives
  each kind of view its own origin, so a browser channel cannot join them.
- After each write, the store calls the zome function `announce` with the
  items, in chunks of 20, before it signals the peers. `announce` emits
  `TempoSignal::Saved { items }` on the person's own node. Every window of
  the app gets it, whatever its origin. A window merges the items as
  confirmed, because they are on its own node.
- `recv_remote_signal` drops a `Saved` signal from a peer, so a peer cannot
  pass its items off as the person's own write.
- Reminders and the busy copy run in one window only. Each window asks for a
  Web Lock, and the window that holds it runs the work. When it closes, the
  next window takes over. A lock is per origin, which fits: reminders run only
  in a group's view, and the busy copy only in the merged view.
- A filter or busy setting that one window changes shows in the other
  windows of the same origin, through the `storage` event.

### Event identity

The hash chain of a record stays the truth. The content of an event adds
these optional fields:

- `uid`: a key for matching outside Tempo (the iCal UID, the WAL context). No
  code finds a record by `uid`.
- `replaces`: the first revision hash of the record that this one replaces.
- `answerRoots`: the roots of earlier records. An answer to any of them still
  counts for this event.

A split of a repeating event creates a new record with `replaces` set to the
old root. A change of edit rule is a delete and a new record, because the edit
rule of a record never changes. That new record keeps the `uid`. Each such
record is linked in the bucket `successor.<old root>`.

`followForward` (`ui/src/event/forward.ts`) and `GroupStore.current()` follow
the successors, so an old link opens the current record. For an occurrence they
pick the successor that holds its date. Otherwise they pick the newest. They
stop at a record without a successor, at a root already seen, or after 50
steps.

### Content of each kind

Each content has `"v": 1`. A reader skips a record that it cannot decode.
A writer keeps fields that it does not know.

`event`:

- `title`, `description`, `location`, `tags` (list of text).
- Timed: `start` and `end` as local date-times, and `tz` as an IANA zone
  name. All-day: `allDay: true` with `start` and `end` as dates and no zone.
- `rrule`: an iCalendar RRULE text. `exdates`: removed occurrences.
  `overrides`: a map from an occurrence start to changed fields, for "this
  occurrence only".
- `assets`: a list of `{ wal }`. `wal` is the WAL as Moss writes it in text.
  Each entry is an object, so a later option such as an embed can join it.
- `external`: a list of `{ name, contact }` for invited people outside Moss.
- `reminders`: a list of minutes before the start. The default is `[10]`.
- The invited Moss people are `Record.people`. The edit rule is `Record.edit`.
- `everyone: true` invites each member of the group, for example for a
  standup. Such an event has no `invited.<agent>` buckets. The UI finds it
  through the month and repeating buckets. (Confirmed.)

`response`: `{ event, status, occurrence? }` where `status` is `accepted`,
`declined` or `maybe`. Each invited person creates their own response with
`EditRule::Creator`, linked `Related` from the event.

`block`: blocked time for one person. `{ start, end, tz, rrule?, level,
category }`. `level` is `absolute` or `prefer-not`, and more levels can be
added. `category` is free text. `working-hours` is the category for working
hours, and it means that the time outside it is blocked. A person writes a
block in any one group, for example "Me". The busy copy carries it to the
other groups.
A block uses the time fields of an event, so it can also be an all-day block
with `allDay: true` and no zone. `exdates` removes occurrences. The UI shows
`category` as the name of the block. Working hours are one record for each
weekday, with a weekly rule and the level `prefer-not`. (Added in phase 3.)

`busy`: the copy of a person's time from another group. `{ start, end, tz,
rrule?, level, outside?, source, group? }`. A copy of an event has level
`absolute`, or `tentative` if the person answered maybe or did not answer. A
copy of a block keeps its level. `outside: true` marks a copy of working
hours: the time outside it is blocked. The category is not copied. `source` is an opaque id, so that the
writer can find and update its own copies. Other people must not be able to
derive the source event from it. `group` is the name of the source group. If
the person turns that setting on, `group` is present.
A busy record uses the time fields of an event, with `allDay` and `exdates`.
(Added in phase 3.) A copy of a block or of working hours has the level of
its source.

### Time zones

A timed event keeps wall time plus a zone, so a weekly 10:00 meeting stays at
10:00 in its zone across daylight saving changes. The UI shows each event in
the viewer's zone. An all-day event is a date and does not shift.

### Event dialog

One dialog shows and changes an event. Its fields are in the order of how
often people change them. (Added after phase 2b.)

- The dialog has no header. The title field is the first and largest line,
  and a close button is in the corner. The dialog is 52rem wide, and its
  panel radius is 20px, the same as Moss dialogs.
- Two columns. The left column holds the time, the location, the
  description and the tags. The right column holds "Your answer", for an
  invited person, and the people. Below a width of 40rem the columns stack.
- Thin rules separate four groups: when, details, people and "More".
- "More" is closed by default. It holds the time zone, the reminders and
  "Who can change this".
- A new event takes the viewer's time zone. Nobody has to set it. If the
  zone of an event differs from the viewer's zone, a line under the time
  shows the same time in the viewer's zone.
- Tags show as chips. Enter or a comma adds a tag, and the cross on a chip
  removes it.
- One people list replaces the "everyone" switch, the member select and the
  outside-people text box. Each row is a person with a status. The
  organizer is first. In a form, each row has a cross that removes the
  person. An "Add people" field at the end searches the members. Its first
  choice is "Everyone in the group". Text that matches no member adds an
  outside person. When everyone is invited, the list is one row with a count
  for each status, and a click opens the full list.
- A person who cannot change the event sees the same layout as text, not as
  disabled fields.
- The dialog grows out of the clicked event or time slot and shrinks back
  into it on close. With reduced motion set, it shows and hides without
  motion.
- The dialog has two parts. The event view shows an event from a group
  store, an item and an occurrence. The event form changes or creates one.
  A save goes through one module that handles the scope of a repeating
  event, a change of edit rule and a record that changed meanwhile. A drag
  or a resize in the calendar uses the same module.

Added on 2026-12-19, after the phase 4 tests.

- In the merged view, the group select of a new event or new blocked time
  is in the header row, at the right end. Each group shows its Moss icon,
  or its color dot when it has no icon. The select lists only the groups
  that the filter shows. If the filter hides every group, it lists all.
- The read-only view follows the store. A peer's change of the title, the
  times, the location, the tags or the attachments shows at once.
- One icon place in the footer shows the state of the record. The space is
  always kept, so the dialog does not change size. A turning sync icon means
  that a change is still arriving. Save and Delete wait for it. A warning
  icon means that a peer changed or deleted the event while the form was
  open. Each icon has hover text.
- A save or a delete after a peer's change asks the person. "Save mine over
  theirs" saves the form on the peer's newer record. A repeating change is
  planned on the newer series, so the peer's other changes stay. "Discard
  mine and show theirs" opens the form again on the newer record. For a
  delete, the first choice is "Delete it anyway". If the peer deleted the
  event, the only choice is to close it.
- Two saves within the time a change takes to arrive still overwrite each
  other without a question. "Later work" holds the merge of such changes.

### Merged view and single group view

- Applet main view: the calendar of one group.
- Cross-group main view: the merged calendar. It reads each instance in
  `renderInfo.applets`, and colors events by group. A new event needs a
  target group. The view remembers the last group used.
- Each calendar of the merged view has the name of its group. If one group
  has two Tempo instances, the name is "group · instance name".
- The toolbar of one group's calendar has an "All groups" button at the
  right end. It opens the merged view, with `weave.openCrossGroupMain`.
  Moss passes the tool id as `appletBundleId` of the applet info.
- The toolbar of the merged view has an "Open group" menu at the right end.
  It lists every group with its icon. A choice opens that group's calendar.
- Both views use the same components and the same store code. A store takes
  one cell client. The merged view holds one store per group.

### Visibility toggles

The viewer can hide or show events by group and by person. One person has
one toggle across groups, because the agent key is the same. The toggles are
saved on the device. They change only the viewer's own screen. The filter
also sets which groups a new event or an import can go into. It does not
limit who can be invited.

### Busy copy

The merged view computes it, because only that view has all clients. So a
person's busy copies are as fresh as their last visit to the merged view.

For each group G where the setting is on (the default is on):

1. Collect the person's time in all other groups: events that they created
   or were invited to and did not decline, and their `block` records.
2. Compare that set with the person's own `busy` records in G, matched by
   `source`.
3. Create, update or delete `busy` records in G to match.

A busy record shows only the time and the level, unless the person turns on
"show the group name".

### Find a time

For an event in group G and a set of invited people, the UI collects for each
person, in G: their events (created, or invited and not declined), their
`busy` records and their `block` records. It shows the result as one lane per
person and suggests free slots.

### Blocked time, busy copy and find a time on screen

Added on 2026-12-18 for phase 3. Eric approved the layout.

Settings on the device. The UI keeps these in local storage: the hidden
groups and people, the two busy settings of each group, the home group for
blocks, and a random salt. The home group is the first group by default.

Blocked time.

- The dialog for a new item has a switch at the top: "Event" or "Blocked
  time". A block has a name (the category), a level, and the time and repeat
  fields of an event. It has no people, location or tags.
- A change or a delete of a repeating block applies to the whole series.
- The calendar draws the viewer's own blocks as hatched bands behind the
  events. It shades the time outside the viewer's working hours lightly.
- A "My time" button in the toolbar opens the "My time" dialog. It holds the
  working hours as one row for each weekday, the list of the viewer's blocks,
  and the busy settings of each group.

Busy copy.

- The copy covers the events from today to 90 days ahead, each repeating
  event, and each block. It skips all-day events and past items.
- A repeating event becomes one busy record with the same rule. An occurrence
  that the person declined becomes an entry in `exdates`. An occurrence with
  its own time becomes an entry in `exdates` and one single busy record.
- `source` is a SHA-256 hash of the salt, the source group, the source root
  and the occurrence. A device without the salt makes a new one. The next
  run then replaces every copy.
- The run starts only after one read of every group succeeded. So a failed
  read never deletes copies. The run uses confirmed items only.
- If two records of the viewer have the same `source`, the run keeps the
  oldest and deletes the others.
- In each group, the calendar shows the busy records and the blocks of other
  people as grey boxes named after the person. Absolute time is solid.
  Tentative and prefer-not time is lighter. Nobody can open, drag or resize
  a box. The calendar does not draw the working hours of other people.
- The merged view does not show the viewer's own busy copies, because it
  shows the source events. The view of one group draws them as bands, like
  the viewer's blocks.

Visibility toggles.

- One filter button with a funnel icon holds all the toggles. Its menu has a
  "Groups" part, in the merged view only, and a "People" part. Each line is a
  checkbox, and the menu stays open while the person changes them. A dot on
  the icon shows that something is hidden. This replaced the group chips,
  which had no room for more than two groups.
- "You" is the first line of "People". The other members follow by name.
- A hidden group hides everything of that group. A hidden person hides the
  events that the person created, and their busy boxes.

Find a time.

- The people column of the event form has a "Find a time" button for a timed
  event. It replaces the column with one lane for each invited person, and
  one for the viewer. At most 20 lanes show.
- The lanes show one day from 08:00 to 20:00 in the viewer's zone. The first
  day is the day of the event. Arrows move one day.
- A lane holds the person's time in the group: events that they created or
  did not decline, busy records and blocks. The time outside a person's
  working hours counts as prefer-not. All-day events do not count. All-day
  blocks count.
- The UI suggests slots of the event's length, on a 30 minute grid, in the
  three days from the day of the event. A slot that touches absolute time in
  any lane is never suggested. Clear slots come first, then slots that touch
  only tentative or prefer-not time. At most 6 show. A click on a slot sets
  the time of the event.

### Notifications

- "You are scheduled": when the UI sees an event with the viewer in
  `people` that it did not see before, from a signal or from the
  `invited.<agent>` bucket.
- Reminder: a timer in the UI fires at each reminder time of the viewer's
  coming events.
- The frame of each instance sends the notifications for its own group,
  because `notifyFrame` throws in the cross-group view.
- The UI records what it already sent on the device, because several frames
  of one instance can run.

### Moss integration

- `weave.config.json` with `crossGroupView: true`.
- Assets: a WAL to an event record opens the event card. A WAL to the
  calendar itself with a context `{ view, date? }` opens a calendar view,
  where `view` is `month`, `week`, `3days` or `day`.
- `getAssetInfo`, `search` and `searchAssets` in `ui/src/we.ts`.
- A creatable named "Event".
- Attached assets use the Moss `wal-strip` element and its asset picker.

### Moss links, search, attachments and files on screen

Added on 2026-12-19 for phase 4. Eric approved the layout.

Links.

- An event link is a WAL with the hash of the event's root record. If the
  person chose one occurrence of a repeating event, the context holds its key.
- A view link is a WAL with the null hash of the DNA. Its context is
  `{ view, date }`. `view` is `month`, `week`, `4days` or `day`. `date` is a
  plain date such as `2027-03-01`.
- The toolbar has the Moss "Add to Pocket" button. It puts a view link for the
  current view and date into the pocket. In the merged view the link belongs
  to the home group. It opens that group's calendar.
- The event view has the same button for the event link. The form of a saved
  event has it too, next to the title. A new event gets it after it is saved.
- An event link opens the calendar at the event's date with the event dialog
  open. A view link opens the calendar at its view and date.
- A creatable named "Event" opens the dialog for a new event. Moss gets the
  new event's link when the person saves.

Search. Moss search finds events by title, location, description and tags. It
reads the event buckets from 12 months back to 12 months ahead and the
repeating bucket, from the local store. It shows the newest change first.

Attachments. The event form has an "Attachments" field under the tags. It is
the Moss `wal-strip` element. Its add button opens the Moss asset picker. The
event view shows the same strip without the add and remove buttons. Tempo
takes `wal-strip` from a local Moss checkout until Moss publishes it.

Files.

- A "More" menu in the toolbar has "Import .ics" and "Export .ics".
- Export writes the visible events of the current range to one file. It skips
  hidden groups and people. It never writes blocks or busy records.
- Import reads one file. The person picks the group. The dialog shows how many
  events the file holds and how many already exist. An event already exists if
  an event in the group has the same `uid`. Import then creates the others.
- A repeating event keeps its rule and its removed dates. Changed single
  occurrences become changes of the series.

### Import and export

Export writes the events that the viewer selected (a group, or the current
filter) to one `.ics` file. Import reads one `.ics` file into a group that
the viewer picks. Both are one-time actions.

### External invited people

An event can list people outside Moss in `content.external`. This design only
stores and shows them. Sending them an invitation, for example a Presence
room code, needs the Moss service in "Later work". No DNA change is needed
for that step.

## Phases

1. Core. The DNA, signals, single group view, merged view, create, change,
   delete, drag, resize, duplicate, all-day events, time zones, tags.
2. Repeating events, invited people and responses, edit rule in the UI,
   notifications.
3. Blocked time, busy copy, visibility toggles, find a time.
4. Moss assets, search, attached assets, import and export.

Each phase gets its own implementation plan.

## Tests

- Tryorama: each validation rule, with the full table of edit rule against
  author for update and delete. The bucket and related links. Signals.
- Vitest: repeat expansion, time zone conversion, busy copy reconcile, find a
  time, import and export. Keep that logic in plain TypeScript modules, as
  `../whatsnext/ui/src` does.
- Component tests: Testing Library mounts a Svelte component in jsdom on the
  fake store and acts like a person. The event dialog tests cover a save,
  the arriving state, each choice after a peer's change, the read-only view
  that follows a peer and the removal of the last attachment. The import
  test imports an exported repeating event with a moved occurrence.
  `ui/vitest.config.ts` builds on the app's Vite configuration, and
  `ui/src/test/dom-shims.ts` adds the browser APIs that Shoelace needs.

## Left to the builder

- The libraries for RRULE expansion and for iCalendar files.
- Whether Schedule-X plugins cover drag, resize and repeat display, or the
  UI must do part of it.
- Whether to move the UI from Svelte 4 to Svelte 5. If nothing blocks,
  stay on Svelte 4.

## Later work

- Moss login service: a general sign-in to outside services for one person,
  held by Moss and offered to Tools. It needs its own design.
- Google Calendar on top of that service: first a read-only merge in the UI,
  then full sync. A later setting says which groups count as "me" for Google.
- Sending invitations to external people through a Moss service.
- A live feed link through a service.
- Merge of two changes of one event that start from the same revision. Tempo
  notices the two updates and shows or merges them.
- Milestone 2: the mobile and standalone app.
