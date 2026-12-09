// opencode (2.x) plugin: feeds opencode sessions to the constellation. It turns opencode's events
// and tool hooks into the Claude Code hook events hooks/track.js takes, and runs track.js with
// them, so opencode sessions land in ~/.claude/constellation like Claude Code ones.
//
// install.js writes ~/.config/opencode/plugins/claude-constellation.js, which imports this file
// and calls it with the node to run track.js with. The plugin runs inside opencode's server (the
// background service, or a --standalone one), once per project directory, so events are deduped
// across instances by id. track.js runs in its own process, one event at a time per session, in
// order: it takes a file lock with a blocking wait, which must not stall opencode's event loop,
// and a failure there never reaches opencode.
//
// Mapping (opencode -> track.js):
//   session.created                      start, or substart on the parent for a child session
//   session.execution.started            prompt (a child: substart, i.e. resumed)
//   session.execution.succeeded/failed/interrupted   stop (a child: substop)
//   tool execute.before / execute.after  pre / post, tool names and inputs as Claude Code's
//   permission.asked / permission.replied  permreq / post (back to work)
//   question tool                        notify "waiting for your answer", then post
//   session.deleted / session.archived   end (a child: substop)
//   plugin cleanup (server shutting down)  end for the instance's sessions
// A subagent is a child session (parentID): its events go to the parent's file as agent_id.

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TRACK = path.join(path.dirname(fileURLToPath(import.meta.url)), "track.js");
const SEEN_MAX = 2000; // event/call ids remembered for dedup across instances

// Claude Code tool names for opencode's; unknown tools keep their own name ("other" kind).
const TOOLS = {
  read: "Read", edit: "Edit", write: "Write", patch: "Edit", glob: "Glob", grep: "Grep",
  shell: "Bash", webfetch: "WebFetch", websearch: "WebSearch", subagent: "Agent",
  question: "AskUserQuestion", skill: "Skill",
};

// The file a patch touches: the first "*** Update/Add/Delete File: <path>" line.
function patchFile(text) {
  const m = String(text || "").match(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/m);
  return m ? m[1].trim() : "";
}

// { tool_name, tool_input } in Claude Code's shape. Relative paths are made absolute against
// the session's directory, so two sessions touching one file share the key track.js links on.
export function toClaudeTool(tool, input, cwd) {
  const i = input && typeof input === "object" ? input : {};
  const abs = (p) => (p ? path.resolve(cwd || "/", String(p)) : "");
  const name = TOOLS[tool] || tool;
  switch (tool) {
    case "read": case "edit": case "write":
      return { tool_name: name, tool_input: { file_path: abs(i.path) } };
    case "patch":
      return { tool_name: name, tool_input: { file_path: abs(patchFile(i.patchText)) } };
    case "glob": case "grep":
      return { tool_name: name, tool_input: { pattern: i.pattern, path: i.path } };
    case "shell":
      return { tool_name: name, tool_input: { command: i.command } };
    case "webfetch":
      return { tool_name: name, tool_input: { url: i.url } };
    case "websearch":
      return { tool_name: name, tool_input: { query: i.query } };
    case "subagent":
      return { tool_name: name, tool_input: { subagent_type: i.agent || "general", description: i.description } };
    default:
      return { tool_name: name, tool_input: {} };
  }
}

// Returns the plugin, running track.js with `node` (install.js passes its own).
export default function constellation({ node = "node", track = TRACK } = {}) {
  // Shared by every instance in the server process: dedup, parents, sessions seen, queues.
  const g = (globalThis.__claudeConstellation ??= {
    // parent: child sid -> parent sid; agentType: child sid -> agent; dir: sid -> its directory
    // (from session.created, else the instance's that saw it first); queues: sid -> last send.
    seen: new Set(), parent: new Map(), agentType: new Map(), dir: new Map(), queues: new Map(),
  });

  const once = (key) => {
    if (g.seen.has(key)) return false;
    g.seen.add(key);
    if (g.seen.size > SEEN_MAX) g.seen.delete(g.seen.values().next().value);
    return true;
  };

  // Runs track.js <event> with payload p, after the previous events of the same session.
  const send = (event, p, env) => {
    const sid = p.session_id;
    const prev = g.queues.get(sid) || Promise.resolve();
    const next = prev.then(() => new Promise((resolve) => {
      let child;
      try {
        child = spawn(node, [track, event], { stdio: ["pipe", "ignore", "ignore"], env });
      } catch { return resolve(); }
      child.on("error", resolve);
      child.on("close", resolve);
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify(p));
    }));
    g.queues.set(sid, next);
    next.then(() => { if (g.queues.get(sid) === next) g.queues.delete(sid); });
    return next;
  };

  return {
    id: "claude-constellation",
    setup: async (ctx) => {
      const here = ctx.location?.directory || process.cwd();
      const root = ctx.location?.project?.directory || here;
      // A session's directory and project root: track.js names the session after
      // CLAUDE_PROJECT_DIR when set, so a session in a subfolder is still named after its repo.
      const where = (sid) => {
        if (!g.dir.has(sid)) g.dir.set(sid, here);
        const cwd = g.dir.get(sid);
        return { cwd, env: { ...process.env, CLAUDE_PROJECT_DIR: cwd === here ? root : cwd } };
      };

      // Session `sid`'s event, sent to its own file or, for a child, to its parent's as agent_id.
      const emit = (event, sid, extra = {}) => {
        const parent = g.parent.get(sid);
        if (parent) {
          const sub = { start: "substart", prompt: "substart", stop: "substop", end: "substop" }[event] || event;
          const { cwd, env } = where(parent);
          const p = { session_id: parent, cwd, app: "opencode", agent_id: sid,
            agent_type: g.agentType.get(sid) || "general", ...extra };
          return send(sub, p, env);
        }
        const { cwd, env } = where(sid);
        return send(event, { session_id: sid, cwd, app: "opencode", ...extra }, env);
      };
      const forget = (sid) => { g.parent.delete(sid); g.agentType.delete(sid); g.dir.delete(sid); };

      // Tool hooks return at once: opencode waits for them before running the tool, and the
      // per-session queue keeps the order anyway.
      await ctx.tool.hook("execute.before", (i) => {
        if (!i?.sessionID || !once("before:" + i.id)) return;
        const t = toClaudeTool(i.tool, i.input, where(g.parent.get(i.sessionID) || i.sessionID).cwd);
        if (i.tool === "question") void emit("notify", i.sessionID, { message: "waiting for your answer" });
        else void emit("pre", i.sessionID, { ...t, tool_use_id: i.id });
      });
      await ctx.tool.hook("execute.after", (i) => {
        if (!i?.sessionID || !once("after:" + i.id)) return;
        const { cwd } = where(g.parent.get(i.sessionID) || i.sessionID);
        void emit("post", i.sessionID, { ...toClaudeTool(i.tool, i.input, cwd), tool_use_id: i.id });
      });

      const onEvent = (e) => {
        const d = e?.data || {};
        const sid = d.sessionID;
        if (!sid || !once("evt:" + (e.id || `${e.type}:${sid}:${e.created}`))) return;
        switch (e.type) {
          case "session.created":
            if (d.location?.directory) g.dir.set(sid, d.location.directory);
            if (d.parentID) {
              g.parent.set(sid, d.parentID);
              g.agentType.set(sid, d.agent || "general");
            }
            return emit("start", sid);
          case "session.execution.started": return emit("prompt", sid);
          case "session.execution.succeeded":
          case "session.execution.failed":
          case "session.execution.interrupted": return emit("stop", sid);
          case "permission.asked": return emit("permreq", sid, { tool_name: d.action });
          case "permission.replied": return emit("post", sid);
          case "session.deleted":
          case "session.archived": {
            const r = emit("end", sid);
            forget(sid);
            return r;
          }
        }
      };
      (async () => {
        for await (const e of ctx.event.subscribe()) {
          try { onEvent(e); } catch {}
        }
      })().catch(() => {});

      // This directory's instance is going away (server shutting down, directory unloaded): its
      // sessions are no longer running anywhere.
      return async () => {
        const ends = [];
        for (const [sid, cwd] of g.dir) {
          if (cwd !== here || g.parent.has(sid)) continue;
          ends.push(emit("end", sid));
          forget(sid);
        }
        await Promise.all(ends);
      };
    },
  };
}
