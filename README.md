<!-- README.md for NPM; the one for GitHub is .github/README.md. -->
# Frodo Command Line Interface

A command line interface to manage PingOne Advanced Identity Cloud environments, ForgeOps deployments, and classic deployments.

Frodo is the successor to field tools like [amtree.sh](https://github.com/vscheuber/AM-treetool), [fidc-debug-tools](https://github.com/vscheuber/fidc-debug-tools), and Ping/ForgeRock-internal utilities.

Please refer to the [GitHub README](https://github.com/rockcarver/frodo-cli#readme) for full documentation.

For air-gapped installs, run `frodo settings airgap enable` (or set `FRODO_AIRGAPPED=1`) to switch on air-gapped mode: frodo then makes no request to a host you did not name. The tenant and the hosts and URLs you give stay allowed; the update check on GitHub and npm and the application template catalog are not made. `frodo settings airgap describe` shows the effective state and its source, and `disable` clears the persisted setting (`FRODO_AIRGAPPED` can still switch the mode on).

To disable only the automatic update check, run `frodo settings update-check disable` to persist it, `describe` to see the effective state and its source, or `enable` to restore the persisted preference. Either the setting or `FRODO_NO_UPDATE_CHECK=1` disables start-up requests to GitHub and npm, and so does air-gapped mode. Installed versions remain available with `frodo -v` or `--version`.

After an update, frodo tells you what is new: on your first five commands at a terminal a short notice, and under your first five `frodo -v` runs the highlights of the release, when a maintainer wrote any for it. `frodo --release-notes` prints them at any time, or says plainly that a release has none yet; every change is always in [CHANGELOG.md](https://github.com/rockcarver/frodo-cli/blob/main/CHANGELOG.md), generated automatically at every release. Nothing of this shows in pipes, in CI, with `--json` or in the MCP server; `FRODO_NO_RELEASE_NOTES=1` switches it off.

To require a post-quantum key exchange, use `--require-pqc` or set `FRODO_REQUIRE_PQC=1`: frodo then connects only with TLS 1.3 and the hybrid group X25519MLKEM768, and `frodo info` shows what was negotiated. See [Post-quantum TLS](https://github.com/rockcarver/frodo-cli/blob/main/docs/POST_QUANTUM.md).
