-- Obsidian vaults for the obsi-constellation layout: which vaults there are, each one's graph
-- (its notes and the [[wikilinks]] between them, as Obsidian's graph view draws it), and the
-- notes the sessions read or edited in it (recorded by hooks/track.js under `notes`).
-- Plain Lua + io, no AwesomeWM: the lock-screen saver draws the same layout.

local DIR = debug.getinfo(1, "S").source:match("^@(.*/)") or "./"
local json = dofile(DIR .. "json.lua")

local O = {}

local HOME = os.getenv("HOME") or ""
local XDG = os.getenv("XDG_CONFIG_HOME") or (HOME .. "/.config")
-- Overridable for tests.
O.CONF = XDG .. "/claude-constellation/obsidian.conf" -- `vault = <path>`, repeatable
O.OBSIDIAN_JSON = XDG .. "/obsidian/obsidian.json" -- Obsidian's own list of vaults
O.RESCAN = 30 -- seconds between two scans of a vault's files
O.MAX_NOTES = 3000 -- notes read per vault; a bigger vault shows its first ones
O.SLICE_FILES = 200 -- files read per sliced call at most (os.clock misses the waits on the disk)

local function trim(s) return (s:gsub("^%s+", ""):gsub("%s+$", "")) end
local function strip_slash(p) return (p:gsub("/+$", "")) end
local function expand(p) return (p:gsub("^~", HOME)) end

-- Vault roots, without trailing slash: the `vault` lines of obsidian.conf if there are any,
-- else every vault Obsidian knows, the open one first, then the most recently opened.
function O.vaults()
  O.roots = {} -- vaults created or removed since show up at the next rescan
  local out = {}
  local f = io.open(O.CONF, "r")
  if f then
    for line in f:lines() do
      local v = line:gsub("#.*$", ""):match("^%s*vault%s*=%s*(.-)%s*$")
      if v and v ~= "" then out[#out + 1] = strip_slash(expand(v)) end
    end
    f:close()
  end
  if #out > 0 then return out end
  local jf = io.open(O.OBSIDIAN_JSON, "r")
  if not jf then return out end
  local ok, d = pcall(json.decode, jf:read("*a") or "")
  jf:close()
  local list = {}
  for _, v in pairs(ok and type(d) == "table" and type(d.vaults) == "table" and d.vaults or {}) do
    if type(v) == "table" and type(v.path) == "string" then list[#list + 1] = v end
  end
  table.sort(list, function(a, b)
    if (a.open == true) ~= (b.open == true) then return a.open == true end
    return (tonumber(a.ts) or 0) > (tonumber(b.ts) or 0)
  end)
  for _, v in ipairs(list) do out[#out + 1] = strip_slash(v.path) end
  return out
end

-- The vault holding absolute path p, and p relative to it; nil outside every vault.
function O.locate(vaults, p)
  for _, v in ipairs(vaults) do
    if p:sub(1, #v + 1) == v .. "/" then return v, p:sub(#v + 2) end
  end
end

-- Root of the vault holding absolute path p, found by its `.obsidian` folder in p's parents:
-- a vault Claude reads that neither obsidian.conf nor Obsidian lists. nil outside any vault.
O.roots = {} -- folder -> its vault root, or false
function O.discover(p)
  local d = p:match("^(.*)/[^/]*$")
  local walked = {}
  local root
  while d and d ~= "" do
    local known = O.roots[d]
    if known ~= nil then root = known; break end
    walked[#walked + 1] = d
    local fh = io.open(d .. "/.obsidian/.", "r") -- opens only if .obsidian is a folder
    if fh then fh:close(); root = d; break end
    d = d:match("^(.*)/[^/]*$")
  end
  for _, w in ipairs(walked) do O.roots[w] = root or false end
  return root or nil
end

-- Link targets in a note's text: [[target]], [[target|alias]], [[target#heading]], ![[embed]],
-- and markdown links to a .md file. Targets as written, without .md.
-- A plain find jumps from one "[[" or "](" to the next, the pattern is tried only there: tried
-- at every character, as gmatch does, it made reading a big vault take a second.
function O.parse_links(text)
  local out = {}
  local pos = 1
  while true do
    local at = text:find("[[", pos, true)
    if not at then break end
    local _, e, raw = text:find("^%[%[([^%]|#\n]+)", at)
    if raw then
      local target = trim(raw)
      if target ~= "" then out[#out + 1] = (target:gsub("%.md$", "")) end
      pos = e + 1
    else
      pos = at + 1
    end
  end
  pos = 1
  while true do
    local at = text:find("](", pos, true)
    if not at then break end
    local _, e, raw = text:find("^%]%(([^)%s]+%.md)%)", at)
    if raw then
      if not raw:match("^%a+://") then
        local target = raw:gsub("%%20", " "):gsub("^%./", "")
        out[#out + 1] = (target:gsub("%.md$", ""))
      end
      pos = e + 1
    else
      pos = at + 1
    end
  end
  return out
end

local function shell_quote(s) return "'" .. s:gsub("'", "'\\''") .. "'" end

-- Per vault: { notes = { {rel, name, folder, links = {targets}}... }, by_rel, mtimes, scanned }
local cache = {}

-- Markdown files of a vault with their mtime, hidden folders (.obsidian, .trash) left out.
local function list_files(vault)
  local p = io.popen("find " .. shell_quote(vault) .. " -name '.*' -prune -o -type f -name '*.md' "
    .. "-printf '%T@ %P\\n' 2>/dev/null")
  if not p then return {} end
  local out = {}
  for line in p:lines() do
    local mtime, rel = line:match("^(%S+) (.+)$")
    if rel then out[#out + 1] = { rel = rel, mtime = mtime } end
    if #out >= O.MAX_NOTES then break end
  end
  p:close()
  table.sort(out, function(a, b) return a.rel < b.rel end)
  return out
end

-- Obsidian's link resolution: a target with a folder matches the note at that path (or ending
-- with it), a bare name the note with that name, the one nearest the root if several. Every
-- folder-bearing tail of every path is indexed up front, so a link is one lookup.
local function resolver(notes)
  local by_name, by_path, by_tail = {}, {}, {}
  for _, n in ipairs(notes) do
    local lower = n.rel:lower():gsub("%.md$", "")
    by_path[lower] = n
    local name = n.name:lower()
    local cur = by_name[name]
    if not cur or #n.rel < #cur.rel then by_name[name] = n end
    local from = lower:find("/", 1, true)
    while from do
      local tail = lower:sub(from + 1)
      if not tail:find("/", 1, true) then break end -- bare names go through by_name
      cur = by_tail[tail]
      if not cur or #n.rel < #cur.rel then by_tail[tail] = n end
      from = lower:find("/", from + 1, true)
    end
  end
  return function(target)
    local t = target:lower():gsub("^/", "")
    if t:find("/", 1, true) then return by_path[t] or by_tail[t] end
    return by_name[t]
  end
end

local pending = {} -- per vault, a scan read over several calls: { list, k, old, files, notes, changed }

-- The vault's graph, rescanned every O.RESCAN seconds (files read again only when changed):
-- { notes = {...}, edges = { {a, b}... }, by_rel = { rel = note }, version } where a note is
-- { rel, name, folder, degree, i }. `version` changes whenever notes or edges do.
-- With `slice` (CPU seconds), a call reads at most that long and O.SLICE_FILES files, then
-- returns the previous graph (nil the first time) until the scan is through: reading a big
-- vault in one go stalls the window manager for a frame of a tenth of a second or more.
function O.graph(vault, t, slice)
  local g = cache[vault]
  local p = pending[vault]
  if not p then
    if g and t - g.scanned < O.RESCAN then return g end
    p = { list = list_files(vault), k = 0, old = g and g.files or {}, files = {}, notes = {},
      changed = not g }
    pending[vault] = p
  end
  local list, old, files, notes = p.list, p.old, p.files, p.notes
  local stop, read = slice and os.clock() + slice, 0
  while p.k < #list do
    if slice and (read >= O.SLICE_FILES or os.clock() > stop) then return g end
    p.k = p.k + 1
    local fl = list[p.k]
    local prev = old[fl.rel]
    local entry = prev
    if not prev or prev.mtime ~= fl.mtime then
      p.changed, read = true, read + 1
      local fh = io.open(vault .. "/" .. fl.rel, "r")
      local text = fh and fh:read("*a") or ""
      if fh then fh:close() end
      entry = { mtime = fl.mtime, links = O.parse_links(text) }
    end
    files[fl.rel] = entry
    local name = fl.rel:match("([^/]+)%.md$") or fl.rel
    notes[#notes + 1] = { rel = fl.rel, name = name, folder = fl.rel:match("^([^/]+)/") or "",
      targets = entry.links, degree = 0, i = #notes + 1 }
  end
  pending[vault] = nil
  local changed = p.changed
  for rel in pairs(old) do if not files[rel] then changed = true end end
  if not changed then g.scanned = t; return g end
  local resolve = resolver(notes)
  local edges, seen, by_rel = {}, {}, {}
  for _, n in ipairs(notes) do by_rel[n.rel] = n end
  for _, n in ipairs(notes) do
    for _, target in ipairs(n.targets) do
      local m = resolve(target)
      if m and m ~= n then
        local a, b = math.min(n.i, m.i), math.max(n.i, m.i)
        local key = a * 100000 + b
        if not seen[key] then
          seen[key] = true
          edges[#edges + 1] = { a, b }
          n.degree, m.degree = n.degree + 1, m.degree + 1
        end
      end
    end
  end
  -- A note edited without its links changing leaves the graph as it was: same version, so the
  -- layout neither settles it again nor redraws it (sessions write notes all the time).
  local parts = {}
  for _, n in ipairs(notes) do parts[#parts + 1] = n.rel end
  for _, e in ipairs(edges) do parts[#parts + 1] = e[1] .. "-" .. e[2] end
  local shape = table.concat(parts, "\n")
  if g and g.shape == shape then g.files, g.scanned = files, t; return g end
  g = { notes = notes, edges = edges, by_rel = by_rel, files = files, scanned = t, shape = shape,
    version = ((g and g.version) or 0) + 1, vault = vault, name = vault:match("([^/]+)$") or vault }
  cache[vault] = g
  return g
end

-- Notes the sessions touched, per vault: { [vault] = { {s, rel, read, edit, ts}... } }, and the
-- vault touched last. `notes` keys are absolute paths, or "obsidian:<rel>" for a note reached
-- through an Obsidian MCP server (resolved against the first vault holding it). A note outside
-- every listed vault counts in the vault its `.obsidian` folder marks, if any.
function O.touched(list, vaults)
  local by_vault, last_vault, last_ts = {}, nil, -1
  for _, s in ipairs(list) do
    for key, n in pairs(type(s.notes) == "table" and s.notes or {}) do
      if type(n) == "table" then
        local vault, rel
        local mcp = key:match("^obsidian:(.+)$")
        if mcp then
          mcp = mcp:gsub("^/", "")
          if not mcp:match("%.md$") then mcp = mcp .. ".md" end
          for _, v in ipairs(vaults) do
            local fh = io.open(v .. "/" .. mcp, "r")
            if fh then fh:close(); vault, rel = v, mcp; break end
          end
        else
          vault, rel = O.locate(vaults, key)
          if not vault and key:sub(1, 1) == "/" then
            vault = O.discover(key)
            if vault then rel = key:sub(#vault + 2) end
          end
        end
        if vault then
          local read, edit = tonumber(n.r), tonumber(n.w)
          local ts = math.max(read or 0, edit or 0)
          by_vault[vault] = by_vault[vault] or {}
          table.insert(by_vault[vault], { s = s, rel = rel, read = read, edit = edit, ts = ts })
          if ts > last_ts then last_vault, last_ts = vault, ts end
        end
      end
    end
  end
  for _, l in pairs(by_vault) do
    table.sort(l, function(a, b)
      if a.ts ~= b.ts then return a.ts < b.ts end
      return a.rel < b.rel
    end)
  end
  return by_vault, last_vault
end

return O
