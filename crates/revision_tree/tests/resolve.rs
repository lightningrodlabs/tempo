use std::collections::HashMap;

use revision_tree::{resolve, Delete, Resolved, Revision};

/// A version in the tests: the agents that may edit it.
type People = Vec<&'static str>;

const CREATOR: &str = "alice";

struct Tree {
    revisions: HashMap<&'static str, Revision<&'static str, &'static str, u32, People>>,
    deletes: Vec<Delete<&'static str, &'static str>>,
}

impl Tree {
    fn new(people: People) -> Self {
        let mut t = Tree { revisions: HashMap::new(), deletes: vec![] };
        t.revisions.insert(
            "root",
            Revision { parent: None, author: CREATOR, timestamp: 0, version: people },
        );
        t
    }
    fn update(mut self, hash: &'static str, parent: &'static str, author: &'static str, at: u32, people: People) -> Self {
        self.revisions.insert(
            hash,
            Revision { parent: Some(parent), author, timestamp: at, version: people },
        );
        self
    }
    fn delete(mut self, target: &'static str, author: &'static str) -> Self {
        self.deletes.push(Delete { target, author });
        self
    }
    fn resolve(&self) -> Option<Resolved<&'static str>> {
        resolve(&"root", &self.revisions, &self.deletes, Some(&CREATOR), |people: &People, a: &&str| {
            *a == CREATOR || people.contains(a)
        })
    }
    fn latest(&self) -> &'static str {
        *self.resolve().unwrap().latest()
    }
    fn deleted(&self) -> bool {
        self.resolve().unwrap().deleted
    }
}

const ALL: fn() -> People = || vec!["bob", "carol", "dave"];

#[test]
fn a_missing_root_resolves_to_none() {
    let t = Tree { revisions: HashMap::new(), deletes: vec![] };
    assert_eq!(t.resolve(), None);
}

#[test]
fn a_lone_root_is_its_own_winner() {
    let t = Tree::new(ALL());
    assert_eq!(t.resolve(), Some(Resolved { path: vec!["root"], deleted: false }));
}

#[test]
fn a_chain_ends_at_its_last_version() {
    let t = Tree::new(ALL()).update("v1", "root", "bob", 1, ALL()).update("v2", "v1", "carol", 2, ALL());
    assert_eq!(t.resolve().unwrap().path, vec!["root", "v1", "v2"]);
}

#[test]
fn the_creator_wins_a_fork_over_a_newer_write() {
    let t = Tree::new(ALL()).update("a", "root", CREATOR, 1, ALL()).update("b", "root", "bob", 2, ALL());
    assert_eq!(t.latest(), "a");
}

#[test]
fn the_newest_write_wins_a_fork_between_editors() {
    let t = Tree::new(ALL()).update("a", "root", "bob", 2, ALL()).update("b", "root", "carol", 1, ALL());
    assert_eq!(t.latest(), "a");
}

#[test]
fn the_larger_hash_breaks_a_tie() {
    let t = Tree::new(ALL()).update("a", "root", "bob", 1, ALL()).update("b", "root", "carol", 1, ALL());
    assert_eq!(t.latest(), "b");
}

#[test]
fn a_write_the_parent_does_not_allow_is_ignored() {
    let t = Tree::new(vec!["bob"]).update("a", "root", "mallory", 5, ALL());
    assert_eq!(t.latest(), "root");
}

#[test]
fn a_revocation_beats_a_concurrent_newer_write() {
    // Carol removes Bob. Bob, concurrently, edits the root, later by the clock.
    let t = Tree::new(ALL())
        .update("carol", "root", "carol", 1, vec!["carol"])
        .update("bob", "root", "bob", 9, ALL());
    assert_eq!(t.latest(), "carol");
}

#[test]
fn a_revocation_deeper_in_a_concurrent_branch_still_wins() {
    // Carol edits, then removes Bob. Bob's edit builds on the root only.
    let t = Tree::new(ALL())
        .update("c1", "root", "carol", 1, ALL())
        .update("c2", "c1", "carol", 2, vec!["carol"])
        .update("bob", "root", "bob", 9, ALL());
    assert_eq!(t.resolve().unwrap().path, vec!["root", "c1", "c2"]);
}

#[test]
fn a_removal_that_saw_the_write_keeps_it() {
    // Bob edits, Carol builds on Bob's edit and removes him: Bob's edit stays.
    let t = Tree::new(ALL()).update("b", "root", "bob", 1, ALL()).update("c", "b", "carol", 2, vec!["carol"]);
    assert_eq!(t.resolve().unwrap().path, vec!["root", "b", "c"]);
}

#[test]
fn mutual_removal_falls_back_to_the_newest() {
    let t = Tree::new(ALL())
        .update("b", "root", "bob", 1, vec!["bob"])
        .update("c", "root", "carol", 2, vec!["carol"]);
    assert_eq!(t.latest(), "c");
}

#[test]
fn an_editor_deletes_the_winning_line() {
    let t = Tree::new(ALL()).update("v1", "root", "bob", 1, ALL()).delete("v1", "carol");
    assert!(t.deleted());
}

#[test]
fn a_delete_of_an_old_version_counts_while_the_author_is_allowed() {
    let t = Tree::new(ALL()).update("v1", "root", "bob", 1, ALL()).delete("root", "carol");
    assert!(t.deleted());
}

#[test]
fn a_removed_person_cannot_delete_through_an_old_version() {
    let t = Tree::new(ALL()).update("v1", "root", "carol", 1, vec!["carol"]).delete("root", "bob");
    assert!(!t.deleted());
}

#[test]
fn a_delete_the_target_does_not_allow_is_ignored() {
    let t = Tree::new(vec!["bob"]).delete("root", "mallory");
    assert!(!t.deleted());
}

#[test]
fn a_delete_of_a_losing_branch_does_not_count() {
    let t = Tree::new(ALL())
        .update("a", "root", CREATOR, 1, ALL())
        .update("b", "root", "bob", 2, ALL())
        .delete("b", "bob");
    assert!(!t.deleted());
}

#[test]
fn the_creator_deletes_from_anywhere() {
    let t = Tree::new(ALL())
        .update("a", "root", "bob", 2, ALL())
        .update("b", "root", "carol", 1, ALL())
        .delete("b", CREATOR);
    assert!(t.deleted());
}

#[test]
fn a_revision_whose_parent_is_missing_is_ignored() {
    let t = Tree::new(ALL()).update("orphan", "gone", "bob", 1, ALL());
    assert_eq!(t.latest(), "root");
}

#[test]
fn the_creator_is_never_revoked() {
    let t = Tree::new(ALL())
        .update("b", "root", "bob", 1, vec![])
        .update("a", "root", CREATOR, 2, ALL());
    assert_eq!(t.latest(), "a");
}
