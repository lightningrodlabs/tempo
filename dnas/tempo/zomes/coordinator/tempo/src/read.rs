use std::collections::{HashMap, HashSet};

use revision_tree::{Delete, Revision};

use hdk::prelude::*;
use tempo_integrity::*;

use crate::records::bucket_base;

/// One record as the UI sees it: the winning revision of its update tree.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Item {
    pub root: ActionHash,
    pub latest: ActionHash,
    pub author: AgentPubKey,
    pub timestamp: Timestamp,
    pub record: TempoRecord,
    pub deleted: bool,
    /// Every revision hash of the update tree that the read found.
    #[serde(default)]
    pub revisions: Vec<ActionHash>,
}

/// The input of a read call, with the strategy. `local` is left out or true for a local
/// read, which is the default. A network read waits for other peers, so the UI asks for one
/// only when it needs it, for example once Holochain shards the DHT.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ZomeFnInput<T> {
    pub input: T,
    #[serde(default)]
    pub local: Option<bool>,
}

impl<T> ZomeFnInput<T> {
    pub fn get_strategy(&self) -> GetStrategy {
        if self.local.unwrap_or(true) {
            GetStrategy::Local
        } else {
            GetStrategy::Network
        }
    }

    pub fn get_options(&self) -> GetOptions {
        if self.local.unwrap_or(true) {
            GetOptions::local()
        } else {
            GetOptions::network()
        }
    }
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct RelatedInput {
    pub base: ActionHash,
    pub kind: String,
}

struct Node {
    author: AgentPubKey,
    timestamp: Timestamp,
    entry: Option<TempoRecord>,
    updates: Vec<(ActionHash, AgentPubKey, Timestamp)>,
    deletes: Vec<(AgentPubKey, ActionHash)>,
}

fn node(hash: &ActionHash, options: GetOptions) -> ExternResult<Option<Node>> {
    let Some(Details::Record(details)) = get_details(hash.clone(), options)? else {
        return Ok(None);
    };
    let action = details.record.action();
    let entry = details
        .record
        .entry()
        .to_app_option::<TempoRecord>()
        .ok()
        .flatten();
    let updates = details
        .updates
        .iter()
        .map(|u| (u.hashed.hash.clone(), u.action().author().clone(), u.action().timestamp()))
        .collect();
    let deletes = details
        .deletes
        .iter()
        .filter_map(|d| match &d.action().data {
            ActionData::Delete(data) => {
                Some((d.action().author().clone(), data.deletes_address.clone()))
            }
            _ => None,
        })
        .collect();
    Ok(Some(Node {
        author: action.author().clone(),
        timestamp: action.timestamp(),
        entry,
        updates,
        deletes,
    }))
}

/// The winning revision of the update tree under `root`, by the rule of the
/// `revision_tree` crate. `None` if the root is not found yet.
pub fn resolve(root: ActionHash, options: GetOptions) -> ExternResult<Option<Item>> {
    let mut nodes: HashMap<ActionHash, (Option<ActionHash>, Node)> = HashMap::new();
    let mut queue = vec![(root.clone(), None)];
    while let Some((hash, parent)) = queue.pop() {
        if nodes.contains_key(&hash) {
            continue;
        }
        if let Some(n) = node(&hash, options.clone())? {
            queue.extend(n.updates.iter().map(|u| (u.0.clone(), Some(hash.clone()))));
            nodes.insert(hash, (parent, n));
        }
    }

    let mut revisions = HashMap::new();
    let mut deletes = Vec::new();
    for (hash, (parent, n)) in &nodes {
        deletes.extend(n.deletes.iter().map(|(author, target)| Delete {
            target: target.clone(),
            author: author.clone(),
        }));
        if let Some(entry) = &n.entry {
            revisions.insert(
                hash.clone(),
                Revision {
                    parent: parent.clone(),
                    author: n.author.clone(),
                    timestamp: n.timestamp,
                    version: entry.clone(),
                },
            );
        }
    }
    let Some(creator) = revisions.get(&root).map(|r| r.version.creator.clone()) else {
        return Ok(None);
    };
    let Some(resolved) = revision_tree::resolve(&root, &revisions, &deletes, Some(&creator), may_edit)
    else {
        return Ok(None);
    };

    let mut hashes: Vec<ActionHash> = revisions.keys().cloned().collect();
    hashes.sort();
    let latest = resolved.latest().clone();
    let winner = &revisions[&latest];
    Ok(Some(Item {
        root,
        latest,
        author: winner.author.clone(),
        timestamp: winner.timestamp,
        record: winner.version.clone(),
        deleted: resolved.deleted,
        revisions: hashes,
    }))
}

fn items_from_links(links: Vec<Link>, options: GetOptions) -> ExternResult<Vec<Item>> {
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for link in links {
        let Some(root) = link.target.into_action_hash() else {
            continue;
        };
        if !seen.insert(root.clone()) {
            continue;
        }
        if let Some(item) = resolve(root, options.clone())? {
            items.push(item);
        }
    }
    Ok(items)
}

#[hdk_extern]
pub fn get_item(input: ZomeFnInput<ActionHash>) -> ExternResult<Option<Item>> {
    resolve(input.input.clone(), input.get_options())
}

#[hdk_extern]
pub fn get_bucket(input: ZomeFnInput<String>) -> ExternResult<Vec<Item>> {
    let links = get_links(
        LinkQuery::try_new(bucket_base(&input.input)?, LinkTypes::Bucket)?,
        input.get_strategy(),
    )?;
    items_from_links(links, input.get_options())
}

#[hdk_extern]
pub fn get_related(input: ZomeFnInput<RelatedInput>) -> ExternResult<Vec<Item>> {
    let (strategy, options) = (input.get_strategy(), input.get_options());
    let input = input.input;
    let links = get_links(
        LinkQuery::try_new(input.base, LinkTypes::Related)?
            .tag_prefix(LinkTag::new(input.kind.as_bytes())),
        strategy,
    )?;
    // The tag prefix also matches longer kinds, so compare the whole tag.
    let exact = links
        .into_iter()
        .filter(|l| l.tag.0 == input.kind.as_bytes())
        .collect();
    items_from_links(exact, options)
}
