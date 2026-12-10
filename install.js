#!/usr/bin/env node
// Installs claude-constellation:
//  - merges the tracking hooks into ~/.claude/settings.json (idempotent, backup kept)
//  - symlinks the AwesomeWM module to ~/.config/awesome/ui/desktop/claude_constellation
//  - symlinks the `constellation-layout`, `-eco`, `-menu`, `-promview-login`, `-grafana-token`
//    and `-lock` commands to ~/.local/bin
//  - writes ~/.config/opencode/plugins/claude-constellation.js, which loads hooks/opencode.mjs, when
//    opencode is set up here (it tracks opencode sessions too)
// Usage: node install.js [--lock-only] [--uninstall]
//  --lock-only: just the hooks and `constellation-lock`, for the lock screen without AwesomeWM
//  (leaves an Awesome module link or other commands already installed alone).

const fs = require("fs");
const os = require("os");
const path = require("path");

const home = os.homedir();
const uninstall = process.argv.includes("--uninstall");
const lockOnly = !uninstall && process.argv.includes("--lock-only");
const track = path.join(__dirname, "hooks", "track.js");
const settingsPath = path.join(home, ".claude", "settings.json");
const linkDir = path.join(home, ".config", "awesome", "ui", "desktop");
const link = path.join(linkDir, "claude_constellation");
// Commands linked into ~/.local/bin, with what they do.
const COMMANDS = {
  "constellation-layout": "switch layouts: constellation-layout [next|lanes|cards|...]",
  "constellation-eco": "eco mode: constellation-eco [toggle|on|off|auto]",
  "constellation-menu": "terminal menu for every setting",
  "constellation-promview-login": "sign the HUD in to an OIDC Promview",
  "constellation-grafana-token": "store the Grafana token for the HUD's graphs",
  "constellation-lock": "lock the screen on the animated constellation (xsecurelock)",
};
const LOCK_COMMANDS = new Set(["constellation-lock"]);

const EVENTS = {
  SessionStart: "start",
  UserPromptSubmit: "prompt",
  PreToolUse: "pre",
  PostToolUse: "post",
  PostToolUseFailure: "post", // a failed call ends there, not in PostToolUse
  Notification: "notify",
  PermissionRequest: "permreq",
  Stop: "stop",
  SubagentStart: "substart",
  SubagentStop: "substop",
  SessionEnd: "end",
};
// Our hooks, from this checkout or any other clone/worktree of claude-constellation: replacing
// them all keeps a second checkout from leaving an older track.js running alongside.
const OURS = /claude-constellation[^\s/]*\/hooks\/track\.js\b/;
const ours = (cmd) => (cmd || "").includes(track) || OURS.test(cmd || "");
const MATCHER = new Set(["PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest", "SubagentStart", "SubagentStop"]);
// Hook commands run through a shell: quote paths so a checkout path with spaces still works.
const sh = (s) => `'${s.replace(/'/g, "'\\''")}'`;

// A fresh machine may have no settings.json yet: start from {} (and keep a backup otherwise).
let settings = {};
if (fs.existsSync(settingsPath)) {
  settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  fs.copyFileSync(settingsPath, settingsPath + ".bak-constellation");
} else {
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
}
settings.hooks = settings.hooks || {};

for (const [evt, arg] of Object.entries(EVENTS)) {
  const entries = (settings.hooks[evt] || [])
    .map((e) => ({ ...e, hooks: (e.hooks || []).filter((h) => !ours(h.command)) }))
    .filter((e) => e.hooks.length > 0);
  if (!uninstall) {
    const entry = { hooks: [{ type: "command", command: `${sh(process.execPath)} ${sh(track)} ${arg}` }] };
    if (MATCHER.has(evt)) entry.matcher = "*";
    entries.push(entry);
  }
  if (entries.length) settings.hooks[evt] = entries; else delete settings.hooks[evt];
}
fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n");
console.log(`${uninstall ? "Removed" : "Installed"} hooks in ${settingsPath}`);

if (!lockOnly) fs.rmSync(link, { force: true });
if (!uninstall && !lockOnly) {
  fs.mkdirSync(linkDir, { recursive: true });
  fs.symlinkSync(path.join(__dirname, "awesome", "claude_constellation"), link);
  console.log(`Linked ${link}`);
  console.log('Add to rc.lua: pcall(require, "ui.desktop.claude_constellation")');
}

// opencode: a plugin file that loads hooks/opencode.mjs, in opencode's global plugins folder, when
// opencode has a config folder (it has run here). Only a file we wrote is replaced or removed.
const ocDir = path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "opencode");
const ocPlugin = path.join(ocDir, "plugins", "claude-constellation.js");
const OC_MARK = "// Added by claude-constellation install.js";
let ocCurrent = null;
try { ocCurrent = fs.readFileSync(ocPlugin, "utf8"); } catch {}
const ocOurs = ocCurrent !== null && ocCurrent.startsWith(OC_MARK);
if (uninstall) {
  if (ocOurs) {
    fs.rmSync(ocPlugin, { force: true });
    console.log(`Removed ${ocPlugin}`);
  }
} else if (ocCurrent !== null && !ocOurs) {
  console.log(`Skipped ${ocPlugin}: it already exists and is not ours`);
} else if (fs.existsSync(ocDir)) {
  fs.mkdirSync(path.dirname(ocPlugin), { recursive: true });
  fs.writeFileSync(ocPlugin, [
    `${OC_MARK}: shows opencode sessions in the constellation.`,
    `import constellation from ${JSON.stringify(path.join(__dirname, "hooks", "opencode.mjs"))};`,
    `export default constellation({ node: ${JSON.stringify(process.execPath)} });`,
    "",
  ].join("\n"));
  console.log(`Wrote ${ocPlugin} (opencode sessions; restart opencode to load it)`);
}

// A command link is only replaced or removed when it is ours: never clobber another tool.
for (const [name, help] of Object.entries(COMMANDS)) {
  if (lockOnly && !LOCK_COMMANDS.has(name)) continue;
  const cmd = path.join(__dirname, "bin", name);
  const cmdLink = path.join(home, ".local", "bin", name);
  let cmdTarget = null;
  try { cmdTarget = fs.readlinkSync(cmdLink); } catch {}
  const cmdFree = !fs.existsSync(cmdLink) && cmdTarget === null;
  if (cmdTarget === cmd) fs.rmSync(cmdLink, { force: true });
  if (!uninstall) {
    if (cmdFree || cmdTarget === cmd) {
      fs.mkdirSync(path.dirname(cmdLink), { recursive: true });
      fs.symlinkSync(cmd, cmdLink);
      console.log(`Linked ${cmdLink} (${help})`);
    } else {
      console.log(`Skipped ${cmdLink}: it already exists and is not ours`);
    }
  }
}
