use hdk::prelude::*;

use crate::read::Item;

/// The one peer notification: the items a write changed. The receiver shows
/// them at once and does not wait for gossip.
#[derive(Serialize, Deserialize, SerializedBytes, Debug, Clone)]
#[serde(tag = "type")]
pub enum TempoSignal {
    Changed {
        items: Vec<Item>,
        /// The sender, set by the receiver from the call provenance.
        #[serde(default)]
        from: Option<AgentPubKey>,
    },
    /// The items of the person's own write, for their other windows. Only `announce` emits it,
    /// on the person's own node, so the windows take the items as written.
    Saved { items: Vec<Item> },
}

#[derive(Serialize, Deserialize, Debug)]
pub struct NotifyInput {
    pub peers: Vec<AgentPubKey>,
    pub signal: TempoSignal,
}

#[hdk_extern]
pub fn notify(input: NotifyInput) -> ExternResult<()> {
    let encoded = ExternIO::encode(input.signal)
        .map_err(|err| wasm_error!(WasmErrorInner::Guest(err.into())))?;
    send_remote_signal(encoded, input.peers)
}

/// Tells every window of this person, on this node, about the items of their own write. Each
/// window of the app has its own connection, and a local signal reaches all of them, whatever
/// the origin of the window.
#[hdk_extern]
pub fn announce(items: Vec<Item>) -> ExternResult<()> {
    emit_signal(TempoSignal::Saved { items })
}

#[hdk_extern]
pub fn recv_remote_signal(signal: ExternIO) -> ExternResult<()> {
    let payload: TempoSignal = signal
        .decode()
        .map_err(|err| wasm_error!(WasmErrorInner::Guest(err.into())))?;
    match payload {
        TempoSignal::Changed { items, .. } => emit_signal(TempoSignal::Changed {
            items,
            from: Some(call_info()?.provenance),
        }),
        // A peer cannot pass its items off as this person's own write.
        TempoSignal::Saved { .. } => Ok(()),
    }
}
