use std::collections::{HashMap, HashSet};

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
}

#[derive(Serialize, Deserialize, Debug)]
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

/// Picks the child that wins a fork: the newest update by the creator, else
/// the newest update. Equal timestamps: the larger hash wins.
fn winner(
    children: &[(ActionHash, AgentPubKey, Timestamp)],
    creator: &AgentPubKey,
) -> Option<ActionHash> {
    let newest = |list: Vec<&(ActionHash, AgentPubKey, Timestamp)>| {
        list.into_iter()
            .max_by(|a, b| a.2.cmp(&b.2).then_with(|| a.0.get_raw_39().cmp(b.0.get_raw_39())))
            .map(|c| c.0.clone())
    };
    newest(children.iter().filter(|c| &c.1 == creator).collect())
        .or_else(|| newest(children.iter().collect()))
}

/// The winning revision of the update tree under `root`. `None` if the root
/// is not found yet.
pub fn resolve(root: ActionHash, options: GetOptions) -> ExternResult<Option<Item>> {
    let mut nodes: HashMap<ActionHash, Node> = HashMap::new();
    let mut queue = vec![root.clone()];
    while let Some(hash) = queue.pop() {
        if nodes.contains_key(&hash) {
            continue;
        }
        if let Some(n) = node(&hash, options.clone())? {
            queue.extend(n.updates.iter().map(|u| u.0.clone()));
            nodes.insert(hash, n);
        }
    }
    let Some(root_node) = nodes.get(&root) else {
        return Ok(None);
    };
    let Some(root_entry) = root_node.entry.clone() else {
        return Ok(None);
    };
    let creator = root_entry.creator.clone();

    let mut path: Vec<ActionHash> = vec![root.clone()];
    let mut current = root.clone();
    loop {
        let found: Vec<_> = nodes[&current]
            .updates
            .iter()
            .filter(|u| nodes.contains_key(&u.0))
            .cloned()
            .collect();
        match winner(&found, &creator) {
            Some(next) => {
                path.push(next.clone());
                current = next;
            }
            None => break,
        }
    }
    let on_path: HashSet<&ActionHash> = path.iter().collect();
    let deleted = nodes.values().flat_map(|n| n.deletes.iter()).any(|(author, target)| {
        *author == creator || on_path.contains(target)
    });

    let latest = nodes.get(&current).expect("on the path");
    let Some(record) = latest.entry.clone() else {
        return Ok(None);
    };
    Ok(Some(Item {
        root,
        latest: current.clone(),
        author: latest.author.clone(),
        timestamp: latest.timestamp,
        record,
        deleted,
    }))
}

fn items_from_links(links: Vec<Link>) -> ExternResult<Vec<Item>> {
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for link in links {
        let Some(root) = link.target.into_action_hash() else {
            continue;
        };
        if !seen.insert(root.clone()) {
            continue;
        }
        if let Some(item) = resolve(root, GetOptions::default())? {
            items.push(item);
        }
    }
    Ok(items)
}

#[hdk_extern]
pub fn get_item(root: ActionHash) -> ExternResult<Option<Item>> {
    resolve(root, GetOptions::default())
}

#[hdk_extern]
pub fn get_bucket(bucket: String) -> ExternResult<Vec<Item>> {
    let links = get_links(
        LinkQuery::try_new(bucket_base(&bucket)?, LinkTypes::Bucket)?,
        GetStrategy::default(),
    )?;
    items_from_links(links)
}

#[hdk_extern]
pub fn get_related(input: RelatedInput) -> ExternResult<Vec<Item>> {
    let links = get_links(
        LinkQuery::try_new(input.base, LinkTypes::Related)?
            .tag_prefix(LinkTag::new(input.kind.as_bytes())),
        GetStrategy::default(),
    )?;
    // The tag prefix also matches longer kinds, so compare the whole tag.
    let exact = links
        .into_iter()
        .filter(|l| l.tag.0 == input.kind.as_bytes())
        .collect();
    items_from_links(exact)
}
