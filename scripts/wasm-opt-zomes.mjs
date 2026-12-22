#!/usr/bin/env node
/**
 * Shrink every zome wasm with `wasm-opt -Oz`, in place, and print the size
 * of each zome before and after.
 *
 * The script also shrinks the integrity zomes. The DNA hash comes from the
 * integrity zomes, so a DNA built with this script has a different hash from
 * a DNA built by plain `npm run build:happ`. Agents on the two builds do not
 * join the same network.
 *
 * Which zomes exist is read from the DNA manifest rather than guessed from
 * file names, so a zome added later is covered automatically.
 *
 * Needs `wasm-opt` on PATH — the flake provides it via `binaryen`, so run this
 * inside `nix develop`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, renameSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { load } from 'js-yaml';

const MANIFEST = 'dnas/tempo/workdir/dna.yaml';

const manifest = load(readFileSync(MANIFEST, 'utf8'));
const base = dirname(resolve(MANIFEST));

const zomes = [
  ...(manifest?.integrity?.zomes ?? []).map((z) => ({ ...z, kind: 'integrity' })),
  ...(manifest?.coordinator?.zomes ?? []).map((z) => ({ ...z, kind: 'coordinator' })),
].map((z) => ({ name: z.name, kind: z.kind, path: resolve(base, z.path) }));

if (zomes.length === 0) {
  console.error(`No zomes found in ${MANIFEST}`);
  process.exit(1);
}

let before = 0;
let after = 0;

for (const zome of zomes) {
  const sizeBefore = statSync(zome.path).size;
  const tmp = `${zome.path}.opt`;
  execFileSync('wasm-opt', ['-Oz', '--strip-debug', '--strip-producers', zome.path, '-o', tmp], {
    stdio: 'inherit',
  });
  const sizeAfter = statSync(tmp).size;
  renameSync(tmp, zome.path);

  before += sizeBefore;
  after += sizeAfter;
  const pct = (((sizeBefore - sizeAfter) / sizeBefore) * 100).toFixed(1);
  console.log(
    `  ${zome.name.padEnd(24)} ${zome.kind.padEnd(12)} ` +
      `${(sizeBefore / 1024).toFixed(0).padStart(6)} KB -> ` +
      `${(sizeAfter / 1024).toFixed(0).padStart(6)} KB  (-${pct}%)`,
  );
}

const pct = (((before - after) / before) * 100).toFixed(1);
console.log(
  `\n  total${' '.repeat(31)} ${(before / 1024).toFixed(0).padStart(6)} KB -> ` +
    `${(after / 1024).toFixed(0).padStart(6)} KB  (-${pct}%)`,
);
console.log(
  '\n  Integrity zomes were optimised, so this DNA hash differs from a plain\n' +
    '  build:happ. Agents on the two builds do not join the same network.',
);
