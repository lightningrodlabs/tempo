{
  description = "Flake for Tempo development";

  inputs = {
    holonix.url = "github:holochain/holonix?ref=main-0.7";
    # The in-process conductor and Tauri dev shells for the Tauri app
    # (src-tauri). flake.lock pins the commit; src-tauri/Cargo.toml pins the
    # plugin rev.
    runtime-tauri.url = "github:holochain/runtime-tauri";

    nixpkgs.follows = "holonix/nixpkgs";
    flake-parts.follows = "holonix/flake-parts";
  };

  outputs = inputs@{ flake-parts, ... }: flake-parts.lib.mkFlake { inherit inputs; } {
    systems = builtins.attrNames inputs.holonix.devShells;
    perSystem = { inputs', self', pkgs, ... }: {
      formatter = pkgs.nixpkgs-fmt;

      # Zomes, happ, UI, tests, Moss and hc-spin.
      devShells.default = pkgs.mkShell {
        inputsFrom = [ inputs'.holonix.devShells ];
        packages = (with inputs'.holonix.packages; [
          holochain hc lair-keystore bootstrap-srv hc-scaffold hn-introspect rust
        ]) ++ (with pkgs; [ nodejs_22 binaryen ]);
        shellHook = ''
          export PS1='\[\033[1;34m\][holonix:\w]\$\[\033[0m\] '
        '';
      };

      # The Tauri desktop app. Build the happ in the default shell first.
      devShells.tauri = pkgs.mkShell {
        inputsFrom = [ inputs'.runtime-tauri.devShells.tauriDev self'.devShells.default ];
      };

      # The Tauri Android app: adds the Android SDK/NDK, JDK and cargo-ndk.
      devShells.tauriAndroid = pkgs.mkShell {
        inputsFrom = [ inputs'.runtime-tauri.devShells.tauriAndroidDev self'.devShells.default ];
      };
    };
  };
}
