//! Resolves a tree of revisions, such as a Holochain update tree, to one winning
//! line of versions and a deleted flag. See README.md for the rule and its sources.

use std::collections::HashMap;
use std::hash::Hash;

/// One version. The root has no parent.
#[derive(Clone, Debug)]
pub struct Revision<H, A, T, V> {
    pub parent: Option<H>,
    pub author: A,
    pub timestamp: T,
    pub version: V,
}

/// A delete of the revision `target`.
#[derive(Clone, Debug)]
pub struct Delete<H, A> {
    pub target: H,
    pub author: A,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Resolved<H> {
    /// The winning line of versions, from the root to the winner.
    pub path: Vec<H>,
    pub deleted: bool,
}

impl<H> Resolved<H> {
    /// The winning version.
    pub fn latest(&self) -> &H {
        self.path.last().expect("the path holds at least the root")
    }
}

/// Resolves the tree under `root`. `None` if the root is not in `revisions`.
///
/// `allows(version, agent)` says whether `agent` may update or delete `version`.
/// `arbiter`, if given, wins every fork and has every delete count, and
/// `allows` must always be true for it.
pub fn resolve<H, A, T, V, F>(
    root: &H,
    revisions: &HashMap<H, Revision<H, A, T, V>>,
    deletes: &[Delete<H, A>],
    arbiter: Option<&A>,
    allows: F,
) -> Option<Resolved<H>>
where
    H: Clone + Eq + Hash + Ord,
    A: Eq,
    T: Ord,
    F: Fn(&V, &A) -> bool,
{
    revisions.get(root)?;
    let is_arbiter = |a: &A| arbiter == Some(a);

    // The children each version allows. A write its parent does not allow is
    // left out, and so is everything built on it.
    let mut children: HashMap<&H, Vec<&H>> = HashMap::new();
    for (hash, r) in revisions {
        if let Some(parent) = &r.parent {
            if let Some(p) = revisions.get(parent) {
                if allows(&p.version, &r.author) {
                    children.entry(parent).or_default().push(hash);
                }
            }
        }
    }
    let subtree = |top: &H| -> Vec<&H> {
        let mut out = vec![];
        let mut stack = vec![top];
        while let Some(h) = stack.pop() {
            let (key, _) = revisions.get_key_value(h).expect("children are revisions");
            out.push(key);
            stack.extend(children.get(h).into_iter().flatten().copied());
        }
        out
    };

    let mut path = vec![root.clone()];
    let mut current = root;
    while let Some(kids) = children.get(current) {
        // Revocation wins: a write loses if a concurrent branch, that is any
        // sibling's subtree, takes the author's right away.
        let revoked = |c: &H| {
            let author = &revisions[c].author;
            !is_arbiter(author)
                && kids.iter().filter(|s| **s != c).any(|s| {
                    subtree(s).iter().any(|v| !allows(&revisions[*v].version, author))
                })
        };
        let survivors: Vec<&H> = kids.iter().copied().filter(|c| !revoked(c)).collect();
        // Mutual removal leaves no survivor: fall back to every child.
        let candidates = if survivors.is_empty() { kids.clone() } else { survivors };
        let by_arbiter: Vec<&H> =
            candidates.iter().copied().filter(|c| is_arbiter(&revisions[*c].author)).collect();
        let next = newest(by_arbiter, revisions)
            .or_else(|| newest(candidates, revisions))
            .expect("kids is not empty");
        path.push(next.clone());
        current = next;
    }

    let reachable = subtree(root);
    let deleted = deletes.iter().any(|d| {
        let Some(target) = revisions.get(&d.target) else { return false };
        if !reachable.contains(&&d.target) || !allows(&target.version, &d.author) {
            return false;
        }
        if is_arbiter(&d.author) {
            return true;
        }
        // Every version after the target on the winning line is concurrent
        // with the delete, so each of them must still allow its author.
        match path.iter().position(|h| *h == d.target) {
            Some(i) => path[i..].iter().all(|h| allows(&revisions[h].version, &d.author)),
            None => false,
        }
    });

    Some(Resolved { path, deleted })
}

/// The newest revision in `list`. Equal timestamps: the larger hash.
fn newest<'a, H, A, T, V>(list: Vec<&'a H>, revisions: &HashMap<H, Revision<H, A, T, V>>) -> Option<&'a H>
where
    H: Eq + Hash + Ord,
    T: Ord,
{
    list.into_iter().max_by(|a, b| {
        revisions[*a].timestamp.cmp(&revisions[*b].timestamp).then_with(|| a.cmp(b))
    })
}
