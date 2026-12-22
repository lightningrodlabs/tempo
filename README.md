# Tempo

Collaborative scheduling Holochain hApp, built on the [Schedule-X](https://schedule-x.dev) calendar UI.

## Structure

```
tempo/
├── Cargo.toml                  workspace manifest (zomes only)
├── flake.nix                   holonix 0.7 + runtime-tauri dev shells
├── package.json                npm workspaces (ui + tests)
├── workdir/                    happ.yaml + web-happ.yaml
├── dnas/tempo/                 DNA: profiles + tempo zomes
├── ui/                         Svelte + Schedule-X frontend
├── src-tauri/                  Tauri app (desktop + mobile) on runtime-tauri
├── tests/                      Tryorama + Vitest
└── we_dev/                     Moss/Weave dev config
```

Tempo runs on Holochain 0.7 and Moss 0.16. The Tauri app uses the Moss
Holochain fork (`holochain-0.7.2-mdns.17`), with the same pins as
`../presence/apps/standalone`.

## Dev shells

| Shell | Command | Use |
|---|---|---|
| default | `nix develop` | zomes, happ, UI, tests, Moss, hc-spin |
| tauri | `nix develop .#tauri` | Tauri desktop app |
| tauriAndroid | `nix develop .#tauriAndroid` | Tauri Android app |

Build the happ in the default shell (`npm run build:happ`) before you run a
Tauri script. The Tauri shell's Rust toolchain does not link the zomes.

## Run

| Target | Command | Notes |
|---|---|---|
| Electron | `npm start` | 2 agents with `hc-spin` |
| Moss | `npm run start:moss` | Zippy and Zerbina in one group |
| Tauri | `npm run start:tauri` | 2 windows, local bootstrap and relay server |
| Android | `npm run start:android` | Run `npm run tauri android init` once first |

## Data model

The DNA has one entry type, `TempoRecord`: a kind, a creator, an edit rule, a list of people and a JSON content text. Validation checks the shape and the edit rule only. The UI defines what each kind means. See `docs/superpowers/specs/2026-12-16-tempo-calendar-design.md`.

Validation cannot stop a person who was removed from `people` from writing against an older revision. The coordinator resolves each update tree with `crates/revision_tree`, in which revocation wins over concurrent writes. That crate's README gives the rule and its sources.

Events can repeat with an iCalendar RRULE. The UI expands them in their own time zone, so a 10:00 meeting stays at 10:00 across daylight saving changes. A change to one occurrence asks whether it applies to this event, this and following events, or all events. Invited people answer yes, maybe or no. Moss notifications ("You are scheduled" and reminders) come only from the view of one group, because Moss refuses them in the cross-group view. The logic is in `ui/src/event/` and `ui/src/notify/`.

Every read call (`get_item`, `get_bucket`, `get_related`) takes `{ input, local }`. If `local` is left out or true, the zome reads only the local store. Do not make network reads the default. In an unsharded DHT, gossip brings data as fast as a network read, and a network read waits when no peer answers. A UI asks for `local: false` only where it needs it, for example after Holochain shards the DHT. One owner, `GroupStore`, makes all reads and receives all signals. Views and the notifier register the buckets they need with `watch(buckets)`. While the page is visible the store reads them every 30 s, and while it is hidden every 120 s. After each write, the writer sends the changed items in a signal, in chunks of 20, to the members that Moss reports as online or inactive. The receiver drops a signal item that its sender did not author. It shows the item at once as provisional, which cannot be dragged, resized or edited, and confirms it with local reads at 2, 10, 30 and 55 s. The notifier acts only on confirmed items.

An event has a `uid` for matching outside Tempo, and no code finds a record by it. A split, or a change of edit rule, creates a new record with `replaces` set to the old root. It is linked in the bucket `successor.<old root>`, and `answerRoots` keeps the answers to the earlier records. Old links can follow the successors to the current record.

## Build

```sh
npm run build:happ      # zomes + tempo.happ
npm run package         # web-happ (zipped UI + happ)
npm run test            # tryorama tests
npm test -w ui          # UI unit tests
npm run build:tauri     # desktop installer
npm run build:android   # Android APK/AAB
```

## Release

Tempo ships to the Moss Library as a `.webhapp` with a frozen hApp. `RELEASE.md` gives the steps.

## License

[Cryptographic Autonomy License version 1.0](LICENSE)
