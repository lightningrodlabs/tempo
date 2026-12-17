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

#[hdk_extern]
pub fn recv_remote_signal(signal: ExternIO) -> ExternResult<()> {
    let payload: TempoSignal = signal
        .decode()
        .map_err(|err| wasm_error!(WasmErrorInner::Guest(err.into())))?;
    let TempoSignal::Changed { items, .. } = payload;
    emit_signal(TempoSignal::Changed {
        items,
        from: Some(call_info()?.provenance),
    })
}
