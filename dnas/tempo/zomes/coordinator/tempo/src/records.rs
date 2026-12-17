use hdk::prelude::*;
use tempo_integrity::*;

use crate::read::{resolve, Item};

#[derive(Serialize, Deserialize, Debug)]
pub struct CreateInput {
    pub kind: String,
    pub edit: EditRule,
    pub people: Vec<AgentPubKey>,
    pub content: String,
    pub buckets: Vec<String>,
    pub related_to: Vec<ActionHash>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct UpdateInput {
    /// The first revision of the record.
    pub root: ActionHash,
    /// The revision that the editor last saw.
    pub previous: ActionHash,
    pub people: Vec<AgentPubKey>,
    pub content: String,
    pub add_buckets: Vec<String>,
}

/// The base of a bucket's links. The path is never created; only its hash is used.
pub fn bucket_base(bucket: &str) -> ExternResult<EntryHash> {
    Path::from(bucket).path_entry_hash()
}

fn link_buckets(root: &ActionHash, buckets: &[String]) -> ExternResult<()> {
    for bucket in buckets {
        create_link(bucket_base(bucket)?, root.clone(), LinkTypes::Bucket, ())?;
    }
    Ok(())
}

fn resolved(root: ActionHash) -> ExternResult<Item> {
    resolve(root, GetOptions::local())?.ok_or(wasm_error!(WasmErrorInner::Guest(
        "Could not read the record just written".into()
    )))
}

#[hdk_extern]
pub fn create_record(input: CreateInput) -> ExternResult<Item> {
    let record = TempoRecord {
        kind: input.kind.clone(),
        creator: agent_info()?.agent_initial_pubkey,
        edit: input.edit,
        people: input.people,
        content: input.content,
    };
    let root = create_entry(EntryTypes::TempoRecord(record))?;
    link_buckets(&root, &input.buckets)?;
    for base in input.related_to {
        create_link(base, root.clone(), LinkTypes::Related, LinkTag::new(input.kind.as_bytes()))?;
    }
    resolved(root)
}

#[hdk_extern]
pub fn update_record(input: UpdateInput) -> ExternResult<Item> {
    let previous = get(input.previous.clone(), GetOptions::default())?.ok_or(wasm_error!(
        WasmErrorInner::Guest("The previous revision was not found".into())
    ))?;
    let prev: TempoRecord = previous
        .entry()
        .to_app_option()
        .map_err(|e| wasm_error!(WasmErrorInner::Serialize(e)))?
        .ok_or(wasm_error!(WasmErrorInner::Guest(
            "The previous revision is not a TempoRecord".into()
        )))?;
    let next = TempoRecord {
        kind: prev.kind,
        creator: prev.creator,
        edit: prev.edit,
        people: input.people,
        content: input.content,
    };
    update_entry(input.previous, EntryTypes::TempoRecord(next))?;
    link_buckets(&input.root, &input.add_buckets)?;
    resolved(input.root)
}

/// Deletes one revision. Use the latest revision.
#[hdk_extern]
pub fn delete_record(revision: ActionHash) -> ExternResult<()> {
    delete_entry(revision)?;
    Ok(())
}
