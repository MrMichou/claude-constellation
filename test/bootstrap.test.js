// Tests for bootstrap.sh: installs from release tarballs served over file:// (built from HEAD
// with git archive, as release.yml does) into a throwaway HOME, migrates an install from a
// clone, upgrades, checks the checksum and uninstalls.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tmpHome, runNode, readJson, ROOT } from "./helpers.js";

const BOOTSTRAP = path.join(ROOT, "bootstrap.sh");
let releases; // fake releases dir: download/vX/{tarball,SHA256SUMS}

// Publish version v as release.yml does; `badSum` writes a wrong checksum.
function publish(v, { badSum = false, sums = true } = {}) {
  const name = `claude-constellation-${v}`;
  const dir = path.join(releases, "download", `v${v}`);
  fs.mkdirSync(dir, { recursive: true });
  const tgz = path.join(dir, `${name}.tar.gz`);
  execFileSync("git", ["archive", "--format=tar.gz", `--prefix=${name}/`, "-o", tgz, "HEAD"], { cwd: ROOT });
  const sum = crypto.createHash("sha256").update(fs.readFileSync(tgz)).digest("hex");
  if (sums) fs.writeFileSync(path.join(dir, "SHA256SUMS"), `${badSum ? "0".repeat(64) : sum}  ${name}.tar.gz\n`);
}

beforeAll(() => {
  releases = fs.mkdtempSync(path.join(os.tmpdir(), "constellation-releases-"));
  publish("0.0.1");
  publish("0.0.2");
  publish("0.0.3", { badSum: true });
  publish("0.0.4", { sums: false });
});
afterAll(() => fs.rmSync(releases, { recursive: true, force: true }));

describe("bootstrap.sh", () => {
  let h;
  beforeEach(() => { h = tmpHome(); });
  afterEach(() => h.cleanup());

  const data = () => path.join(h.home, ".local", "share");
  const release = (v) => path.join(data(), `claude-constellation-${v}`);
  const moduleLink = () => path.join(h.home, ".config", "awesome", "ui", "desktop", "claude_constellation");
  const cmdLink = (n) => path.join(h.home, ".local", "bin", n);
  const hookCmds = () => Object.values(readJson(h.settings).hooks).flat().flatMap((e) => e.hooks).map((x) => x.command);

  // --no-deps/--no-rc: on Arch it runs install-arch.sh without pacman or touching rc.lua.
  const bootstrap = (...args) => new Promise((resolve, reject) => {
    const { CLAUDE_PROJECT_DIR, XDG_DATA_HOME, XDG_CONFIG_HOME, ...base } = process.env;
    const child = spawn("sh", [BOOTSTRAP, "--no-deps", "--no-rc", ...args], {
      env: { ...base, HOME: h.home, CONSTELLATION_RELEASES: `file://${releases}` },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out }));
  });

  const expectInstalledFrom = (root) => {
    expect(fs.readlinkSync(moduleLink())).toBe(path.join(root, "awesome", "claude_constellation"));
    for (const n of ["constellation-layout", "constellation-menu", "constellation-lock"])
      expect(fs.readlinkSync(cmdLink(n))).toBe(path.join(root, "bin", n));
    const ours = hookCmds().filter((c) => c.includes("track.js"));
    expect(ours.length).toBeGreaterThan(0);
    for (const c of ours) expect(c).toContain(path.join(root, "hooks", "track.js"));
  };

  it("installs a release, checked against SHA256SUMS", async () => {
    const r = await bootstrap("--version", "0.0.1");
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("Checksum OK");
    expectInstalledFrom(release("0.0.1"));
  });

  it("moves an install from a clone over to the release, leaving the clone", async () => {
    // A clone installed by hand, as on a dev machine: copy of the tree with its own install.js.
    const clone = path.join(h.home, "git", "claude-constellation");
    fs.mkdirSync(clone, { recursive: true });
    execFileSync("sh", ["-c", `git -C "${ROOT}" archive HEAD | tar -x -C "${clone}"`]);
    fs.mkdirSync(path.join(clone, ".git"));
    expect((await runNode(path.join(clone, "install.js"), [], { home: h.home })).code).toBe(0);
    expectInstalledFrom(clone);

    const r = await bootstrap("--version", "0.0.1");
    expect(r.code, r.out).toBe(0);
    expectInstalledFrom(release("0.0.1"));
    expect(hookCmds().some((c) => c.includes(clone))).toBe(false);
    expect(fs.existsSync(path.join(clone, "install.js"))).toBe(true);
  });

  it("upgrades and deletes the older release folder", async () => {
    expect((await bootstrap("--version", "0.0.1")).code).toBe(0);
    const r = await bootstrap("--version", "v0.0.2");
    expect(r.code, r.out).toBe(0);
    expectInstalledFrom(release("0.0.2"));
    expect(fs.existsSync(release("0.0.1"))).toBe(false);
  });

  it("refuses a tarball whose checksum does not match, leaving the install alone", async () => {
    expect((await bootstrap("--version", "0.0.1")).code).toBe(0);
    const r = await bootstrap("--version", "0.0.3");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("checksum mismatch");
    expect(fs.existsSync(release("0.0.3"))).toBe(false);
    expectInstalledFrom(release("0.0.1"));
  });

  it("installs a release without SHA256SUMS, with a warning", async () => {
    const r = await bootstrap("--version", "0.0.4");
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("no SHA256SUMS");
    expectInstalledFrom(release("0.0.4"));
  });

  it("uninstalls and deletes the release folder", async () => {
    expect((await bootstrap("--version", "0.0.1")).code).toBe(0);
    const r = await bootstrap("--uninstall");
    expect(r.code, r.out).toBe(0);
    expect(fs.existsSync(moduleLink())).toBe(false);
    expect(fs.existsSync(cmdLink("constellation-layout"))).toBe(false);
    expect(hookCmds().some((c) => c.includes("track.js"))).toBe(false);
    expect(fs.existsSync(release("0.0.1"))).toBe(false);
  });
});
