// Tests for install.js: merges the tracking hooks into ~/.claude/settings.json without
// touching other hooks, links the Awesome module, and undoes both with --uninstall.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { tmpHome, runNode, readJson, exists, INSTALL, TRACK, ROOT } from "./helpers.js";

const EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure",
  "Notification", "PermissionRequest", "Stop", "SubagentStart", "SubagentStop", "SessionEnd"];

describe("install.js", () => {
  let h;
  beforeEach(() => { h = tmpHome(); });
  afterEach(() => h.cleanup());

  const install = (...args) => runNode(INSTALL, args, { home: h.home });
  const link = () => path.join(h.home, ".config", "awesome", "ui", "desktop", "claude_constellation");
  const ours = (entries = []) => entries.flatMap((e) => e.hooks).filter((x) => x.command.includes(TRACK));
  const writeSettings = (s) => {
    fs.mkdirSync(path.dirname(h.settings), { recursive: true });
    fs.writeFileSync(h.settings, JSON.stringify(s));
  };

  it("works on a fresh machine without settings.json", async () => {
    const r = await install();
    expect(r.code).toBe(0);
    const hooks = readJson(h.settings).hooks;
    for (const evt of EVENTS) expect(ours(hooks[evt])).toHaveLength(1);
  });

  it("passes the right event argument and matcher", async () => {
    await install();
    const hooks = readJson(h.settings).hooks;
    expect(ours(hooks.PreToolUse)[0].command).toMatch(/track\.js' pre$/);
    expect(ours(hooks.SessionEnd)[0].command).toMatch(/track\.js' end$/);
    expect(hooks.PreToolUse.at(-1).matcher).toBe("*");
    expect(hooks.Stop.at(-1).matcher).toBeUndefined();
    expect(ours(hooks.SubagentStart)[0].command).toMatch(/track\.js' substart$/);
    expect(ours(hooks.SubagentStop)[0].command).toMatch(/track\.js' substop$/);
    expect(hooks.SubagentStop.at(-1).matcher).toBe("*");
  });

  it("keeps other settings and hooks, and backs up the original", async () => {
    const original = {
      model: "opus",
      hooks: { Stop: [{ hooks: [{ type: "command", command: "other-tool stop" }] }] },
    };
    writeSettings(original);
    await install();
    const s = readJson(h.settings);
    expect(s.model).toBe("opus");
    expect(s.hooks.Stop.flatMap((e) => e.hooks).map((x) => x.command)).toContain("other-tool stop");
    expect(readJson(h.settings + ".bak-constellation")).toEqual(original);
  });

  it("replaces hooks left by another checkout of claude-constellation", async () => {
    writeSettings({ hooks: { PreToolUse: [
      { matcher: "*", hooks: [{ type: "command", command: "/usr/bin/node /old/claude-constellation/hooks/track.js pre" }] },
      { matcher: "*", hooks: [{ type: "command", command: "node /x/claude-constellation-wt/hooks/track.js pre" }] },
      { matcher: "*", hooks: [{ type: "command", command: "node /other/project/hooks/track.js pre" }] },
    ] } });
    await install();
    const cmds = readJson(h.settings).hooks.PreToolUse.flatMap((e) => e.hooks.map((x) => x.command));
    expect(cmds.filter((c) => c.includes("/old/") || c.includes("-wt/"))).toEqual([]);
    expect(cmds).toContain("node /other/project/hooks/track.js pre");
    expect(cmds.filter((c) => c.includes(TRACK))).toHaveLength(1);
  });

  it("is idempotent", async () => {
    await install();
    await install();
    const hooks = readJson(h.settings).hooks;
    for (const evt of EVENTS) expect(ours(hooks[evt])).toHaveLength(1);
  });

  it("links the Awesome module into ~/.config/awesome", async () => {
    await install();
    expect(fs.realpathSync(link())).toBe(path.join(ROOT, "awesome", "claude_constellation"));
  });

  const cmdLink = (name = "constellation-layout") => path.join(h.home, ".local", "bin", name);

  it.each(["constellation-layout", "constellation-eco", "constellation-menu"])(
    "links the %s command into ~/.local/bin, and removes it", async (name) => {
      await install();
      await install(); // idempotent
      expect(fs.readlinkSync(cmdLink(name))).toBe(path.join(ROOT, "bin", name));
      await install("--uninstall");
      expect(exists(cmdLink(name))).toBe(false);
    });

  it.each(["constellation-promview-login", "constellation-grafana-token", "constellation-lock"])("links %s too, and removes it", async (name) => {
    const login = path.join(h.home, ".local", "bin", name);
    await install();
    expect(fs.readlinkSync(login)).toBe(path.join(ROOT, "bin", name));
    await install("--uninstall");
    expect(exists(login)).toBe(false);
  });

  it("--lock-only installs the hooks and constellation-lock, nothing for Awesome", async () => {
    const r = await install("--lock-only");
    expect(r.code).toBe(0);
    const hooks = readJson(h.settings).hooks;
    for (const evt of EVENTS) expect(ours(hooks[evt])).toHaveLength(1);
    expect(fs.readlinkSync(cmdLink("constellation-lock"))).toBe(path.join(ROOT, "bin", "constellation-lock"));
    expect(exists(link())).toBe(false);
    expect(exists(cmdLink("constellation-layout"))).toBe(false);
  });

  it("--lock-only leaves a full install's module link and commands alone", async () => {
    await install();
    await install("--lock-only");
    expect(exists(link())).toBe(true);
    expect(exists(cmdLink("constellation-menu"))).toBe(true);
  });

  it("leaves an unrelated constellation-layout command alone", async () => {
    fs.mkdirSync(path.dirname(cmdLink()), { recursive: true });
    fs.writeFileSync(cmdLink(), "#!/bin/sh\n");
    await install();
    expect(fs.lstatSync(cmdLink()).isSymbolicLink()).toBe(false);
    expect(fs.readlinkSync(cmdLink("constellation-eco"))).toBe(path.join(ROOT, "bin", "constellation-eco"));
    await install("--uninstall");
    expect(fs.readFileSync(cmdLink(), "utf8")).toBe("#!/bin/sh\n");
  });

  it("--uninstall removes only its own hooks and the link", async () => {
    writeSettings({ hooks: { Stop: [{ hooks: [{ type: "command", command: "other-tool stop" }] }] } });
    await install();
    const r = await install("--uninstall");
    expect(r.code).toBe(0);
    const hooks = readJson(h.settings).hooks;
    expect(Object.keys(hooks)).toEqual(["Stop"]);
    expect(hooks.Stop).toEqual([{ hooks: [{ type: "command", command: "other-tool stop" }] }]);
    expect(exists(link())).toBe(false);
  });

  describe("opencode plugin", () => {
    const ocDir = () => path.join(h.home, ".config", "opencode");
    const plugin = () => path.join(ocDir(), "plugins", "claude-constellation.js");
    // XDG_CONFIG_HOME pinned to the fake HOME: never the real one from the environment.
    const run = (...args) => runNode(INSTALL, args, { home: h.home, env: { XDG_CONFIG_HOME: path.join(h.home, ".config") } });

    it("writes a plugin loading hooks/opencode.mjs when opencode is set up, and removes it", async () => {
      fs.mkdirSync(ocDir(), { recursive: true });
      expect((await run()).code).toBe(0);
      const src = fs.readFileSync(plugin(), "utf8");
      expect(src).toContain(JSON.stringify(path.join(ROOT, "hooks", "opencode.mjs")));
      expect(src).toContain(`node: ${JSON.stringify(process.execPath)}`);
      await run("--uninstall");
      expect(exists(plugin())).toBe(false);
    });

    it("does nothing without opencode", async () => {
      await run();
      expect(exists(ocDir())).toBe(false);
    });

    it("leaves a plugin file it did not write alone", async () => {
      fs.mkdirSync(path.dirname(plugin()), { recursive: true });
      fs.writeFileSync(plugin(), "export default {}\n");
      const r = await run();
      expect(r.stdout).toContain("not ours");
      await run("--uninstall");
      expect(fs.readFileSync(plugin(), "utf8")).toBe("export default {}\n");
    });
  });
});
