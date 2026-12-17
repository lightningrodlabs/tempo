//! Tempo as a Tauri app (desktop, Android, iOS) on an in-process Holochain
//! conductor (tauri-plugin-holochain). At first start it installs the bundled
//! `tempo.happ`, then opens one window bound to it. The page connects with
//! `AppWebsocket.connect()`, which the plugin serves over Tauri IPC.

use std::collections::HashMap;

use holochain::prelude::{AppBundleSource, InstallAppPayload};
use tauri::{AppHandle, Listener};
use tauri_plugin_holochain::{
    vec_to_locked, HolochainExt, HolochainPluginConfig, NetworkConfig, UserNetworkConfig,
    UserNetworkConfigPath, WindowOptions, EVENT_SETUP_FAILED,
};

/// The installed app id, and the name of the data directories. Changing it
/// orphans existing data.
const APP_ID: &str = "tempo";
const HAPP_BUNDLE: &[u8] = include_bytes!("../../workdir/tempo.happ");

/// Moss's production bootstrap server and iroh relay (moss `src/main/cli/cli.ts`,
/// `PRODUCTION_BOOTSTRAP_URLS` and `PRODUCTION_RELAY_URLS`), so a release build
/// can reach the same peers as Moss.
const RELEASE_BOOTSTRAP_URL: &str = "https://bootstrap-relay.moss.social";
const RELEASE_RELAY_URL: &str = "https://bootstrap-relay.moss.social./";

fn release_network_config() -> NetworkConfig {
    let mut network = NetworkConfig::default();
    // The URL type comes from the plugin's config; deserializing names it
    // without a direct dependency on its crate.
    network.bootstrap_url = serde_json::from_value(serde_json::json!(RELEASE_BOOTSTRAP_URL))
        .expect("RELEASE_BOOTSTRAP_URL parses");
    network.relay_url = serde_json::from_value(serde_json::json!(RELEASE_RELAY_URL))
        .expect("RELEASE_RELAY_URL parses");
    network
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let paths = tauri_plugin_holochain::app_paths(APP_ID, env!("CARGO_PKG_AUTHORS"))
        .expect("could not set up the Tempo data directory");

    // `tauri dev` uses the local bootstrap/relay server that `npm run
    // start:tauri` starts (BOOTSTRAP_PORT, INTERNAL_IP).
    let mut network = if tauri::is_dev() {
        tauri_plugin_holochain::dev_network_config(&tauri_plugin_holochain::dev_network_url!())
    } else {
        release_network_config()
    };
    UserNetworkConfig::apply_saved(&paths.user_network_config, &mut network);

    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Warn)
                .level_for("tempo_tauri_lib", log::LevelFilter::Info)
                .build(),
        )
        .manage(UserNetworkConfigPath(paths.user_network_config.clone()))
        .plugin(tauri_plugin_holochain::init(
            vec_to_locked(vec![]),
            HolochainPluginConfig::new(paths.holochain_dir.clone(), network),
        ))
        .setup(|app| {
            app.listen(EVENT_SETUP_FAILED, |event| {
                log::error!("holochain setup failed: {}", event.payload());
            });
            tauri_plugin_holochain::on_ready(app.handle(), |handle| async move {
                open_main_window(handle).await
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Tempo");
}

async fn open_main_window(handle: AppHandle) -> Result<(), String> {
    let plugin = handle.holochain().map_err(|e| e.to_string())?;
    let runtime = plugin.runtime();

    // Install and enable the happ on first start only. An installed app is
    // left as it is. A new DNA version needs a fresh data directory.
    if !runtime
        .is_app_installed(APP_ID.into())
        .await
        .map_err(|e| e.to_string())?
    {
        runtime
            .install_app(InstallAppPayload {
                source: AppBundleSource::Bytes(HAPP_BUNDLE.to_vec().into()),
                agent_key: None,
                installed_app_id: Some(APP_ID.into()),
                network_seed: None,
                roles_settings: Some(HashMap::new()),
                ignore_genesis_failure: false,
                restore_from_dht: false,
            })
            .await
            .map_err(|e| e.to_string())?;
        runtime
            .enable_app(APP_ID.into())
            .await
            .map_err(|e| e.to_string())?;
    }

    #[allow(unused_mut)]
    let mut window = plugin
        .main_window_builder(
            "main",
            Some(APP_ID.to_string()),
            WindowOptions {
                title: Some("Tempo".into()),
                ..Default::default()
            },
        )
        .await
        .map_err(|e| e.to_string())?;
    #[cfg(desktop)]
    {
        window = window.inner_size(1200.0, 880.0);
    }
    window.build().map_err(|e| e.to_string())?;
    Ok(())
}
