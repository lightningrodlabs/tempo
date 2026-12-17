# revision_tree

`revision_tree` resolves a tree of revisions to one winning line of versions
and a deleted flag. In this tree, the revisions themselves grant and remove
the right to write. A Holochain update tree is one example: each update
points at the revision that it changes, and each revision can hold its own
list of editors.

The crate has no dependencies. It is generic over the hash, agent, timestamp
and version types. You give it the revisions, the deletes, an optional
arbiter, and a function `allows(version, agent)`.

## The problem

Validation on a DHT (a distributed hash table, Holochain's shared database)
can check only the revision that a write points at. It cannot check the
latest revision, because validators can disagree about which one is latest.
So a person who was removed from the editors can still write a valid update
or delete. To do that, the person points the write at an older revision that
still lists them. The reader must decide whether such writes count.

## The rule

Causal order decides, not timestamps. A write is concurrent with every
revision that it did not build on.

1. A write counts only if its parent revision allows its author. If a write
   does not count, nothing that was built on it counts either.
2. At a fork, revocation wins. If a sibling branch contains a revision that
   does not allow a write's author, the write loses. This holds even when
   the write is newer by the clock.
3. If every child of a fork is revoked by another child, all of them stay
   candidates. This is the mutual removal case.
4. Among the candidates, the arbiter's newest write wins. If the arbiter
   wrote none of them, the newest write wins. If two writes have the same
   timestamp, the larger hash wins.
5. A delete counts in these two cases. In both cases, the target revision
   must allow the author of the delete.
   - The arbiter wrote the delete, and the target is anywhere in the tree.
   - The target is on the winning line, and every later revision on that
     line still allows the author. Nothing builds on a delete, so each of
     those later revisions is concurrent with the delete.

The arbiter must always be allowed. In Tempo, the arbiter is the creator of
the record.

## Properties

- Convergence: every reader that holds the same revisions and deletes gets
  the same result. The order in which they arrived has no effect.
- Backdating gives no advantage. A removed person can pretend not to have
  seen the removal, but a write that is concurrent with the removal loses
  anyway. Timestamps only break ties between writers who are both allowed.
- Cost: an honest edit by a person who did not yet know about their removal
  is dropped too. A removal that arrives late can cancel an edit that readers
  already saw. Keyhive calls this effect "retrocausal". No design that
  avoids coordination prevents it.
- Mutual removal falls back to the newest write. An arbiter prevents this
  case where it matters, because the arbiter cannot be removed.

## Sources

- GUARDTs: decentralized access control for replicated data types.
  It describes revocation-wins for writes that are concurrent with a
  revocation. <https://arxiv.org/abs/2611.08083>
- ECAC (Jacob, Hartenstein). It orders authorization events first.
  <https://publikationen.bibliothek.kit.edu/1000176494>
- ERA: epoch-resolved arbitration for duelling admins. It covers mutual
  removal and backdating. <https://arxiv.org/abs/2601.22963>
- Keyhive: local-first access control.
  <https://www.inkandswitch.com/keyhive/notebook/>
- Matrix state resolution: eventually consistent access control.
  <https://2025.matrix.org/slides/slides_X3KDAQ.pdf>
- Towards system-oriented formal verification of local-first access
  control. It covers backdating as a Byzantine behavior.
  <https://arxiv.org/abs/2604.23560>

## Use

```rust
let resolved = revision_tree::resolve(&root, &revisions, &deletes, Some(&creator), may_edit);
```

See `tests/resolve.rs` for each case.
