# Releasing Tempo

Tempo ships as a `.webhapp` that the
[weave-tool-curation](https://github.com/lightningrodlabs/weave-tool-curation)
list points to. A release is UI-only. It packs the current UI with the same
frozen hApp as every release before it on the same line. So all installs stay
on one DNA and one network, and people keep their data.

This is the same process as WhatsNext and Ark.

## Why the hApp is frozen

The zome wasm holds the absolute paths of the machine that built it. A rebuild
on another machine, or in CI, gives other bytes, a different DNA hash, and so a
different network. The hApp is built one time, and those exact bytes are used
from then on.

- `.happ-version` holds the tag of the GitHub release that stores the frozen
  hApp: `happ-v<dnaVersion>`.
- `.happ-sha256` holds its sha256. The script and the workflow both refuse a
  hApp with another sha256.
- `dnaVersion` in `ui/package.json` names the DNA line.

Do not release the output of `npm run package`. That command rebuilds the hApp
with the plain build, which skips `wasm-opt`. The bytes differ, and the release
forks the network.

## One time per DNA version: publish the frozen hApp

The frozen hApp of line 0.1.0 was built on 2026-12-22. A copy is in
`canonical/tempo-happ-v0.1.0.happ` on the machine that built it. Git ignores
that file. Keep it until the GitHub release below exists.

1. Put the copy in place:

   ```bash
   cp canonical/tempo-happ-v0.1.0.happ workdir/tempo.happ
   ```

2. Publish it. You need `gh` with access to the repository.

   ```bash
   nix develop --command bash scripts/release-happ.sh
   ```

The script compares `workdir/tempo.happ` with `.happ-sha256`, then makes the
`happ-v0.1.0` release with the hApp attached.

To start a new DNA line on purpose:

1. Remove the old wasm: `rm -rf target/wasm32-unknown-unknown`.
2. Build: `nix develop --command bash -c "npm run build:happ:release"`.
3. Write the sha256 of `workdir/tempo.happ` into `.happ-sha256`.
4. Raise `dnaVersion` in `ui/package.json` and the tag in `.happ-version`.
5. Publish it with the script above.

People on the old line stay on the old network and do not see the new data.

## Each release: cut a webhapp

1. Raise `version` in `ui/package.json`. Moss offers an upgrade only for a
   higher version.
2. Commit and push to `main`.
3. Tag and push the tag:

   ```bash
   npm run release:webhapp
   ```

The `release-webhapp` workflow then does this:

1. It downloads the frozen hApp and compares its sha256 with `.happ-sha256`.
2. It builds the UI and packs `tempo.webhapp` around the frozen hApp.
3. It unpacks the result and compares the hApp inside one more time.
4. It prints the three curation hashes in the run summary.
5. It publishes a prerelease named `v<version>` with the webhapp attached.

Nothing is live after that. The curation list is the last step.

## Update the curation list

The run summary and the release text hold:

```json
"hashes": {
  "happSha256": "<frozen>",
  "webhappSha256": "<new>",
  "uiSha256": "<new>"
}
```

Add a `versions[]` entry for `tempo` to the curation list with the new version,
the URL of `tempo.webhapp` in the release, and these hashes. The `happSha256`
value stays the same from release to release, so Moss upgrades in place on the
same network. To print the hashes of local files, run `npm run weave-hash`.
