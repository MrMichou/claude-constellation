# Changelog

All notable changes to claude-constellation are documented here. This project follows
[Semantic Versioning](https://semver.org/). Add entries under [Unreleased] as you go;
`make release V=<patch|minor|major|X.Y.Z>` moves them under the new version.

## [Unreleased]

## [0.6.0] - 2026-12-25

### Added
- **opencode sessions**. opencode 2.x sessions show up next to Claude Code ones, named "<project> · opencode", with their tool calls, permissions, links and subagents (child sessions), drawn as their own mascot: a terminal-window bot with the same emotes as Clawd (sprites drawn by `scripts/opencode-sprites.py`). `install.js` writes a small plugin into `~/.config/opencode/plugins/` that loads `hooks/opencode.mjs`; it translates opencode's events and tool hooks into `track.js` events.
- **`bootstrap.sh`: install without cloning**. `curl -fsSL .../bootstrap.sh | sh` downloads the latest release (or `--version X.Y.Z`), checks it against `SHA256SUMS`, unpacks it into `~/.local/share/claude-constellation-X.Y.Z` and runs `install-arch.sh` (or `node install.js` off Arch). Run again to upgrade: it uninstalls the install in use first (a clone or an older release), then deletes older release folders. `--uninstall` removes it all. Releases now also publish `SHA256SUMS` and `bootstrap.sh`.
- **More Clawd emotes** (same strips as claude-status-bar): during a tool call the crab *reads* for `Read`, searches and the web and *codes* for edits; the party after a turn is a Christmas one from Dec 1 to 26 and a Halloween one from Oct 24 to 31 and a Valentine's one on Feb 14; after it, instead of standing still, a session's crab takes up a hobby (coffee, guitar, watering, eating or photo), its own, changing every 10 minutes.
- **hud-alerta layout**: the HUD with the Promview board drawn like the Alerta console: severity chips, then one row per alert tinted with its severity (badge, status, age, resource, event, text). It sits next to the cards board, and both work on the lock screen.

### Changed
- The `hud` layout is now called `hud-promview`. `hud` is still accepted everywhere (a saved choice, `constellation-layout hud`) and means hud-promview.

### Fixed
- Awesome no longer runs out of file descriptors. The directories polled every second (sessions, power supply, DRM) stayed open until Lua collected them; when that came late, Awesome hit its 1024 open files limit and aborted ("Creating pipes for GWakeup: Too many open files"), which ended the X session. They are now closed as soon as they are read.

## [0.5.1] - 2026-11-10

### Changed
- The constellation now animates at 12 frames a second instead of 20 while a session is working, which roughly halves the CPU Awesome spends drawing it (measured on a 1920x1080 screen: from about 15-28% of a core to about 10%). The idle (8 fps), battery and eco rates are unchanged.

### Fixed
- The module loads again under an Awesome built against Lua 5.5 (current `awesome-git` on Arch). Lua 5.5 makes `for` loop variables read-only, so `obsidian.lua` and `promview.lua` no longer compiled and the whole layer silently failed to load; `constellation-menu` then reported "module not loaded". CI now compiles every Lua file with Lua 5.5 too.
- With the GPU backend, the still part of a layout (the `obsi-constellation` graph, timelines, tiles) no longer shows a stray grey triangle and horizontal streaks, and its faintest links are back. The X server (glamor) rasterized its hundreds of dots and links badly when they were filled and stroked in one go. That part is now drawn on the CPU and uploaded to the X surface once per change, so each frame is still a single copy.

## [0.5.0] - 2026-11-06

### Added
- **Arch Linux installers**: `./install-arch.sh` installs the packages with pacman, runs `install.js` and adds the module to `rc.lua` (`--no-deps`, `--no-rc`, `--restart`, `--uninstall`); `./install-arch-lock.sh` installs only the animated lock screen, for any X11 window manager (#20).
- **`constellation-lock`**: locks the screen on the animated constellation through xsecurelock without going through Awesome, e.g. bound in another window manager or as `xss-lock -l -- constellation-lock`. `node install.js --lock-only` installs just the hooks and this command (#20).
- **Enable or disable layouts**: `constellation-menu` gets a "Choose layouts…" line under Layout, a checklist of every layout where space or enter turns one on or off. The disabled ones are left out of the Layout line and of `next`/`prev` (the key binding, `constellation-layout`), and the list is kept in `~/.cache/claude-constellation/layouts-hidden`. You can still pick a disabled layout by name. The last enabled layout can't be disabled, and disabling the one on screen moves on to the next. In Lua: `cc.set_layout_enabled(name, true|false|"toggle")` and `cc.hidden_layouts()`. Restart Awesome to load it.

## [0.4.1] - 2026-11-03

### Fixed
- The HUD no longer stutters while no session is working: its board moves on its own (a sparkline's latest value pulses, critical graphs and alerts blink), so it now redraws at the active rate instead of the idle one, on the desktop and the lock screen (#18).

## [0.4.0] - 2026-11-03

### Added
- **Grafana mini graphs in the HUD**: sparklines of PromQL (or any datasource) queries run through Grafana's `/api/ds/query`, configured in `~/.config/claude-constellation/grafana.conf`. With Promview they sit in the board's header, right of the alert counts; without it they fill the board. A card shows the latest value, turns yellow or red past its `warn`/`crit` thresholds (or below them when `crit < warn`), and the lock screen shows the same graphs. `constellation-grafana-token` keeps a service account token in the keyring; `constellation-menu` gets a Grafana line (poll now, set token). Re-run `node install.js` to link the new command (#17).
- **`obsi-constellation` layout**: your Obsidian vault's graph (every note, every `[[link]]`), settling into place like Obsidian's graph view, with the notes the sessions read (blue) or edited (purple, ringed) lit up, each session's trail joining the notes in the order it went through them, and the sessions around the brain beaming at their latest note. Vaults come from Obsidian's own list (the one touched last is shown), or `vault = <path>` lines in `~/.config/claude-constellation/obsidian.conf`. The hook records the markdown notes each session touches: through Read/Edit/Write, an Obsidian MCP server, or the shell (`cat`, `sed`, `grep`, `>`/`>>`, `tee`, `sed -i`, `cp`/`mv`, paths in `VAR=value` variables), and as edited the project's notes a shell call's script modified (a bounded scan after each Bash call that skips hidden dirs and `node_modules`). Sessions writing to the vault cost nothing: an edit that leaves the links as they were keeps the graph, and a changed graph settles out of view before replacing the old one. Note names stay off the lock screen (#17).

### Fixed
- A session that `cd`s into a subdirectory keeps its project name (it took the subdirectory's, e.g. `docs` for a session of `my-project`): the hook names sessions after `CLAUDE_PROJECT_DIR`, the cwd only as a fallback (#17).
- Labels no longer leave their point in the cairo path, where the next filled circle could join it into a wedge (layouts had to start each circle with `new_path` to avoid it) (#17).

## [0.3.0] - 2026-10-30

### Added
- **Four layouts**: `zen` (a dot per session in a corner, only the sessions that need you spelled out), `treemap` (tiles sized by time in tool calls over 30 min, split by kind), `flow` (Sankey diagram sessions → kinds → resources) and `tree` (icicle chart session → own calls and subagents → targets) (#15, #16).
- **Event effects** on every layout: a new session pops in with a ring, a permission request sends two shock waves out of the node, and a turn that ends after real work throws confetti (not after a wait or from idle). The layer redraws at full rate while one plays; nothing plays while static or in eco mode (#16).
- **Night sky** behind the `constellation` layout: faint twinkling stars and a shooting star every 11 seconds (the stars stay still in eco mode) (#16).
- **Settings menu**: `constellation-menu` is a terminal menu for every setting (layer on/off, layout, eco mode, render backend, Promview poll and sign-in, lock screen); values apply as you step through them, so the wallpaper previews each one. `install.js` links it (re-run `node install.js`) (#16).
- **Off mode**: `constellation-layout off|on|toggle` (or `set_off()` from a key binding) hides the desktop layer and stops all its work, redraws and session reads included; it survives restarts, and picking a layout switches it back on (#16).

### Changed
- **Lighter frames for the timeline layouts.** `lanes`, `radar`, `flow`, `treemap` and `tree` draw what only changes with the sessions (timeline blocks, arcs, bands, tiles, labels) once per session read into an offscreen layer, then copy it under the moving nodes on every frame: 4–5 ms a frame instead of 10–40 ms at 2560×1440 with six busy sessions (CPU backend). Timelines now step once a second instead of sliding (#16).
- **20 fps instead of 30 while a session works** (desktop layer and lock screen): a third less drawing on every layout, `constellation` included; the Clawd emotes play at 14 fps anyway (#16).

## [0.2.0] - 2026-10-25

### Added
- **Eco mode** (`constellation-eco [toggle|on|off|auto]`, or `set_eco()`): nothing moves, not even the Clawd emotes, and one frame a second follows the sessions; about 3% of a CPU core instead of 10% with a working session. `auto`, the default, turns it on while on battery (instead of the 8 fps freeze), and the lock screen follows the same choice. `install.js` links the new command (#14).
- **No redraws while a window covers the whole wallpaper** (maximised, fullscreen, or alone in a tiled layout); the animation resumes when it moves away (#14).
- **Subagents as mini Clawds.** Each subagent circles its session, labelled with its Agent call's description: running during a tool call, walking while thinking, listening on a permission, partying then fading once done. Past 6 running subagents they are grouped by type ("general-purpose ×10"), and past 6 groups the smallest merge into "+k agents". The hook now listens to `SubagentStart`/`SubagentStop` (re-run `node install.js`) and routes tool events carrying `agent_id` to the subagent instead of the session (#5).
- **End-to-end test** (`e2e/run.sh`, `make test-e2e`), also run in CI: installer, then the installed hook commands fed a subagent fan-out, then every layout drawn from the resulting files under Lua 5.4, 5.1 and LuaJIT (#5).
- **`workflow` demo scenario** (`demo/record.sh subagents`): a big multi-agent fan-out, rendered to `docs/subagents.gif` (#5).
- **Promview alerts in the HUD.** With a url in `~/.config/claude-constellation/promview.conf` (or `PROMVIEW_URL`), the hud layout polls a [Promview](https://github.com/cropalato/promview) server with `curl` in the background and turns the desktop left of the sessions into a board behind the windows: the count per severity in large type, and one card per alert name (count, newest age, instances), most severe first; the last alerts stay, dimmed, while the server can't be reached. The lock screen shows the same board, through a cache file the desktop layer keeps up to date. For a server that requires OIDC, `constellation-promview-login` signs in through the browser like the Promview desktop client and keeps the session token in the keyring (`secret-tool`); the HUD says "sign in needed" when it expires (#9).
- **Promview alerts from promview-desktop.** When the Promview desktop client runs, the HUD asks it for the alerts over the session bus (`org.promview.Desktop`) and refreshes on its `AlertsChanged` signal instead of polling with `curl`; the poll becomes a two-minute fallback. It goes back to `curl` when the desktop quits and picks it up again when it starts. `desktop = auto|on|off` in `promview.conf`; `on` needs no `url` (#10, thanks @cropalato).

### Fixed
- **Sessions with subagents** (which share the parent's session id):
  - the node keeps its project name instead of taking the subagent's worktree (`agent-<id>`) (#13);
  - parallel tool calls are tracked by `tool_use_id`, so each call ends with its own result and the node stays on a call that is still running (named even once it has left the 10-call history) instead of going back to *thinking* (#13).
- **Parallel hooks no longer lose updates**: the hook holds `<session>.json.lock` while it rewrites the session file, so subagents fanning out (or parallel tool calls) don't overwrite each other's calls and descriptions (#5).
- **Re-installing from another checkout** replaces the `track.js` hooks of any `claude-constellation*` clone or worktree instead of leaving the older one running too (#5).
- **Failed tool calls** end on `PostToolUseFailure` (rerun `node install.js` to add the hook) instead of staying open until the end of the turn (#13).

### Security
- **vitest 2.1 → 5.0** (dev only): clears the `npm audit` advisories in vitest, vite, esbuild and tinypool. JS tests now run on Node 22/24/26 (vitest 5 needs Node ≥ 22.12); the hook itself is unchanged (#12).
- **Private session files**: `~/.claude/constellation/` is created `0700` and session files are written `0600`, since they hold the start of shell commands (#12).
- **Lock-screen image** goes to the per-user runtime dir (GLib, falls back to `~/.cache`) instead of `/tmp` when `XDG_RUNTIME_DIR` is unset (#12).
- **Installer** quotes the node and hook paths in the hook commands, so a checkout path with spaces works (#12).

## [0.1.0] - 2026-10-23

### Added
- **Animated AwesomeWM wallpaper.** Every active Claude Code session is a glowing node on a `type = "desktop"` wibox, pulsing with its state (thinking, tool, pending permission, done/idle); its last 10 targets (files, shell, search, web, MCP, agents) orbit as colour-coded satellites, with a pulse along the link on every tool call. Inactive sessions dim after 10 min and hide after 3 h.
- **Clawd emotes** per session state (thinking, typing, listening, birthday, sleeping), as in claude-status-bar.
- **Links between sessions** that used the same file or drove the same tmux session within the last half hour, drawn as labelled curves ("⇄ tmux 0", "⇄ deploy.yml").
- **Battery mode.** On battery only the Clawd emotes stay animated and redraws are capped at 8 fps; `ON_BATTERY = "off"` hides the layer.
- **Lock screen.** `lock()` runs the animated constellation as an xsecurelock saver in private mode (no paths, commands or current tool); `snapshot()` falls back to a still image for i3lock.
- **Installer** (`node install.js [--uninstall]`): idempotent hook merge into `~/.claude/settings.json` with a backup, plus the module symlink.
- **README demos** rendered offline by the real renderer (`demo/record.sh`).
- **Tests and CI**: vitest suites for the hook and installer, busted specs for the renderer and saver, luacheck, and a GitHub Actions workflow (Node 18/20/22, Lua 5.4 in an Arch container).
- **Release tooling**: `make release` cuts the changelog, bumps the version and tags; pushing the tag publishes a GitHub release with these notes and a slim tarball.
- **Layouts.** The same sessions can be drawn nine ways: constellation (default), lanes (tool calls over the last 20 minutes), cards, resources (shared files and tmux sessions in the middle), and kanban, radar, strip, hud and popup, which put the session that needs you first. Nodes glide between layouts; every layout hides paths and commands on the lock screen.
- **`constellation-layout [next|prev|<layout>]`** switches layouts in the running Awesome (linked into `~/.local/bin` by the installer), as does `set_layout()` from a key binding; the choice is remembered and used by the lock screen.
- **Tool-call timeline** in the session files (30 minutes), used by the lanes, radar and strip layouts.
- **GPU or CPU rendering, GPU first.** With `auto` (default) the layer draws on the GPU when a graphics driver is bound to a DRM card, straight onto the X surface with glows and sprites kept as X pixmaps (6 sessions at 1920×1080 on an NVIDIA GTX 1650 Ti: constellation 10.5 → 4.1 ms per frame, 3.4 → 2.6 ms on average over the nine layouts); otherwise, or after a failed GPU frame, it draws into an in-memory image and copies it once. Rechecked every second; `set_backend("auto"|"gpu"|"cpu")` forces one, remembered and shared with the lock screen.
- **Idle and already-running sessions show up**: the hook runs from `SessionStart`, and sessions with no hook file yet are read from Claude Code's registry (`~/.claude/sessions`).

### Changed
- **Cheaper frames**: glows are cached surfaces, label widths are memoised, satellites and links are computed once per reload, and session files are only parsed when they change (~13.5 → ~5.3 ms per 1920×1080 frame). The animation timer stops while no session is shown or the layer is hidden.

### Fixed
- **Lock-screen saver** runs under whichever Lua can load lgi (lua5.4, lua5.3, lua5.5, lua, luajit, lua5.1), instead of dying when lgi is only installed for Lua 5.3; the layouts stay compatible with Lua 5.1/LuaJIT.
