use hdi::prelude::*;

pub mod record;
pub use record::*;

#[derive(Serialize, Deserialize)]
#[serde(tag = "type")]
#[hdk_entry_types]
#[unit_enum(UnitEntryTypes)]
pub enum EntryTypes {
    TempoRecord(TempoRecord),
}

#[derive(Serialize, Deserialize)]
#[hdk_link_types]
pub enum LinkTypes {
    /// From a bucket path to the first revision of a record.
    Bucket,
    /// From the first revision of one record to the first revision of another.
    Related,
}

#[hdk_extern]
pub fn genesis_self_check(_data: GenesisSelfCheckData) -> ExternResult<ValidateCallbackResult> {
    Ok(ValidateCallbackResult::Valid)
}

fn result(r: Result<(), String>) -> ValidateCallbackResult {
    match r {
        Ok(()) => ValidateCallbackResult::Valid,
        Err(e) => ValidateCallbackResult::Invalid(e),
    }
}

#[hdk_extern]
pub fn validate(op: Op) -> ExternResult<ValidateCallbackResult> {
    match op.flattened::<EntryTypes, LinkTypes>()? {
        FlatOp::CreateEntry(OpEntry::CreateEntry { app_entry, action }) => {
            validate_create(app_entry, &action.header.author)
        }
        FlatOp::CreateEntry(OpEntry::UpdateEntry { app_entry, action }) => {
            validate_update(app_entry, &action.data, &action.header.author)
        }
        FlatOp::Update(OpUpdate::Entry { app_entry, action }) => {
            validate_update(app_entry, &action.data, &action.header.author)
        }
        FlatOp::Delete(delete) => {
            validate_delete(delete.action.data.deletes_address.clone(), &delete.action.header.author)
        }
        FlatOp::Link(OpLink::CreateLink { link_type, action }) => {
            validate_create_link(link_type, &action.data)
        }
        FlatOp::Link(OpLink::DeleteLink { action, .. }) => {
            validate_delete_link(action.data.link_add_address.clone(), &action.header.author)
        }
        FlatOp::CreateRecord(record) => match record {
            OpRecord::CreateEntry { app_entry, action } => {
                validate_create(app_entry, &action.header.author)
            }
            OpRecord::UpdateEntry { app_entry, action } => {
                validate_update(app_entry, &action.data, &action.header.author)
            }
            OpRecord::DeleteEntry { action } => {
                validate_delete(action.data.deletes_address.clone(), &action.header.author)
            }
            OpRecord::CreateLink { link_type, action } => {
                validate_create_link(link_type, &action.data)
            }
            OpRecord::DeleteLink { action } => {
                validate_delete_link(action.data.link_add_address.clone(), &action.header.author)
            }
            _ => Ok(ValidateCallbackResult::Valid),
        },
        _ => Ok(ValidateCallbackResult::Valid),
    }
}

fn validate_create(entry: EntryTypes, author: &AgentPubKey) -> ExternResult<ValidateCallbackResult> {
    match entry {
        EntryTypes::TempoRecord(r) => Ok(result(check_create(&r, author))),
    }
}

/// The record that an action hash points at, if it holds a `TempoRecord`.
fn tempo_record_at(hash: ActionHash) -> ExternResult<Option<(Record, TempoRecord)>> {
    let record = must_get_valid_record(hash)?;
    let entry = record
        .entry()
        .to_app_option::<TempoRecord>()
        .map_err(|e| wasm_error!(WasmErrorInner::Serialize(e)))?;
    Ok(entry.map(|e| (record, e)))
}

fn validate_update(
    entry: EntryTypes,
    update: &UpdateData,
    author: &AgentPubKey,
) -> ExternResult<ValidateCallbackResult> {
    let EntryTypes::TempoRecord(next) = entry;
    match tempo_record_at(update.original_action_address.clone())? {
        Some((_, prev)) => Ok(result(check_update(&prev, &next, author))),
        None => Ok(ValidateCallbackResult::Invalid(
            "an update must point at a TempoRecord".into(),
        )),
    }
}

fn validate_delete(deletes: ActionHash, author: &AgentPubKey) -> ExternResult<ValidateCallbackResult> {
    match tempo_record_at(deletes)? {
        Some((_, prev)) => Ok(result(check_delete(&prev, author))),
        None => Ok(ValidateCallbackResult::Invalid(
            "a delete must point at a TempoRecord".into(),
        )),
    }
}

/// Whether the hash is the create action of a `TempoRecord`.
fn is_record_create(hash: AnyLinkableHash) -> ExternResult<bool> {
    let Some(hash) = hash.into_action_hash() else {
        return Ok(false);
    };
    match tempo_record_at(hash)? {
        Some((record, _)) => Ok(matches!(record.action().data, ActionData::Create(_))),
        None => Ok(false),
    }
}

fn validate_create_link(
    link_type: LinkTypes,
    link: &CreateLinkData,
) -> ExternResult<ValidateCallbackResult> {
    if !is_record_create(link.target_address.clone())? {
        return Ok(ValidateCallbackResult::Invalid(
            "a link must point at the create action of a TempoRecord".into(),
        ));
    }
    if let LinkTypes::Related = link_type {
        if !is_record_create(link.base_address.clone())? {
            return Ok(ValidateCallbackResult::Invalid(
                "a Related link must start at the create action of a TempoRecord".into(),
            ));
        }
    }
    Ok(ValidateCallbackResult::Valid)
}

fn validate_delete_link(
    link_add_address: ActionHash,
    author: &AgentPubKey,
) -> ExternResult<ValidateCallbackResult> {
    let create = must_get_action(link_add_address)?;
    if create.action().author() == author {
        Ok(ValidateCallbackResult::Valid)
    } else {
        Ok(ValidateCallbackResult::Invalid(
            "only the author of a link can delete it".into(),
        ))
    }
}
