// Tests for hooks/opencode.mjs, the opencode plugin: run with a fake opencode context (tool hooks
// and an event stream shaped as opencode 2.x sends them), it must leave the same session files
// as Claude Code's hooks, through the real track.js, in a throwaway HOME.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import constellation, { toClaudeTool } from "../hooks/opencode.mjs";
import { tmpHome, readJson } from "./helpers.js";

describe("toClaudeTool", () => {
  it("maps opencode tools and inputs to Claude Code's", () => {
    expect(toClaudeTool("read", { path: "src/a.js" }, "/repo"))
      .toEqual({ tool_name: "Read", tool_input: { file_path: "/repo/src/a.js" } });
    expect(toClaudeTool("edit", { path: "/abs/b.md", oldString: "x" }, "/repo").tool_input)
      .toEqual({ file_path: "/abs/b.md" });
    expect(toClaudeTool("patch", { patchText: "*** Begin Patch\n*** Update File: lib/c.py\n@@\n" }, "/repo"))
      .toEqual({ tool_name: "Edit", tool_input: { file_path: "/repo/lib/c.py" } });
    expect(toClaudeTool("shell", { command: "ls -la", workdir: "/x" }))
      .toEqual({ tool_name: "Bash", tool_input: { command: "ls -la" } });
    expect(toClaudeTool("subagent", { agent: "explore", description: "find it", prompt: "..." }))
      .toEqual({ tool_name: "Agent", tool_input: { subagent_type: "explore", description: "find it" } });
    expect(toClaudeTool("webfetch", { url: "https://a.b/c" }).tool_input).toEqual({ url: "https://a.b/c" });
    expect(toClaudeTool("grep", { pattern: "foo", path: "src" }).tool_name).toBe("Grep");
    expect(toClaudeTool("github_create_issue", { title: "x" }))
      .toEqual({ tool_name: "github_create_issue", tool_input: {} });
  });
});

// A fake opencode plugin context for `dir`: tool hooks, and an event stream fed by push().
function fakeOpencode(dir) {
  const hooks = {};
  const queue = [];
  let wake = null;
  const ctx = {
    location: { directory: dir, project: { directory: dir } },
    tool: { hook: async (name, cb) => { hooks[name] = cb; } },
    event: {
      subscribe: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => queue.length ? Promise.resolve({ value: queue.shift(), done: false })
            : new Promise((r) => { wake = r; }),
        }),
      }),
    },
  };
  let n = 0;
  return {
    ctx,
    hooks,
    push: (type, data) => {
      const e = { id: `evt_${dir}_${n++}`, type, data };
      if (wake) { const w = wake; wake = null; w({ value: e, done: false }); } else queue.push(e);
    },
  };
}

// Waits until every track.js run the plugin queued has finished.
async function settle() {
  const g = globalThis.__claudeConstellation;
  for (;;) {
    await new Promise((r) => setTimeout(r, 30));
    if (!g || g.queues.size === 0) return;
    await Promise.all([...g.queues.values()]);
  }
}

describe("opencode plugin", () => {
  let h, home;
  beforeEach(() => {
    h = tmpHome();
    home = process.env.HOME;
    process.env.HOME = h.home; // the plugin passes its environment on to track.js
    delete globalThis.__claudeConstellation;
  });
  afterEach(() => {
    process.env.HOME = home;
    h.cleanup();
  });

  const file = (sid) => path.join(h.dataDir, sid + ".json");
  const start = async (dir) => {
    const oc = fakeOpencode(dir);
    oc.cleanup = await constellation({ node: process.execPath }).setup(oc.ctx);
    return oc;
  };
  const tool = (sid, id, name, input) => ({ tool: name, sessionID: sid, id, input, agent: "build" });

  it("tracks a session: prompt, tool calls, a permission, a subagent and the turn's end", async () => {
    const oc = await start("/work/api");
    oc.push("session.created", { sessionID: "ses_main", location: { directory: "/work/api" } });
    oc.push("session.execution.started", { sessionID: "ses_main" });
    await settle();
    expect(readJson(file("ses_main"))).toMatchObject({ project: "api", app: "opencode", state: "thinking" });

    await oc.hooks["execute.before"](tool("ses_main", "call_1", "read", { path: "src/index.ts" }));
    await settle();
    expect(readJson(file("ses_main"))).toMatchObject({ state: "tool", tool: "Read", kind: "file", target: "…/src/index.ts" });

    oc.push("permission.asked", { id: "per_1", sessionID: "ses_main", action: "read", resources: ["src/index.ts"] });
    await settle();
    expect(readJson(file("ses_main")).state).toBe("permission");
    oc.push("permission.replied", { sessionID: "ses_main", requestID: "per_1", reply: "once" });
    await oc.hooks["execute.after"]({ ...tool("ses_main", "call_1", "read", { path: "src/index.ts" }), status: "completed" });
    await settle();
    expect(readJson(file("ses_main")).state).toBe("thinking");

    // A subagent: the subagent tool call, then its child session working on its own.
    await oc.hooks["execute.before"](tool("ses_main", "call_2", "subagent", { agent: "explore", description: "map the api" }));
    oc.push("session.created", { sessionID: "ses_child", parentID: "ses_main", agent: "explore" });
    oc.push("session.execution.started", { sessionID: "ses_child" });
    await settle();
    await oc.hooks["execute.before"](tool("ses_child", "call_3", "grep", { pattern: "router" }));
    await settle();
    let s = readJson(file("ses_main"));
    expect(fs.existsSync(file("ses_child"))).toBe(false);
    expect(s.agents.ses_child).toMatchObject({ type: "explore", label: "map the api", state: "tool", kind: "search", target: "router" });

    oc.push("session.execution.succeeded", { sessionID: "ses_child" });
    oc.push("session.execution.succeeded", { sessionID: "ses_main" });
    await settle();
    s = readJson(file("ses_main"));
    expect(s.state).toBe("done");
    expect(s.agents.ses_child.state).toBe("done");
    expect(s.history.map((x) => x.tool)).toEqual(["Read", "Agent"]);
  });

  it("asks for an answer while the question tool runs", async () => {
    const oc = await start("/work/api");
    oc.push("session.execution.started", { sessionID: "ses_q" });
    await settle();
    await oc.hooks["execute.before"](tool("ses_q", "call_q", "question", { questions: [] }));
    await settle();
    expect(readJson(file("ses_q")).state).toBe("waiting");
    await oc.hooks["execute.after"]({ ...tool("ses_q", "call_q", "question", {}), status: "completed" });
    await settle();
    expect(readJson(file("ses_q")).state).toBe("thinking");
  });

  it("counts an event or tool call once when several instances see it", async () => {
    const a = await start("/work/api");
    const b = await start("/work/api");
    const call = tool("ses_d", "call_d", "shell", { command: "make test" });
    await a.hooks["execute.before"](call);
    await b.hooks["execute.before"](call);
    await settle();
    expect(readJson(file("ses_d")).history).toHaveLength(1);
  });

  it("ends a deleted session, and on cleanup only the sessions of that directory", async () => {
    const a = await start("/work/api");
    const b = await start("/work/web");
    a.push("session.created", { sessionID: "ses_a1", location: { directory: "/work/api" } });
    a.push("session.created", { sessionID: "ses_a2", location: { directory: "/work/api" } });
    b.push("session.created", { sessionID: "ses_b", location: { directory: "/work/web" } });
    await settle();
    expect(readJson(file("ses_b")).project).toBe("web");

    a.push("session.deleted", { sessionID: "ses_a1" });
    await settle();
    expect(fs.existsSync(file("ses_a1"))).toBe(false);

    await a.cleanup();
    await settle();
    expect(fs.existsSync(file("ses_a2"))).toBe(false);
    expect(fs.existsSync(file("ses_b"))).toBe(true);
  });
});
