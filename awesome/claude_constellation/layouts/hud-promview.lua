-- HUD with the Promview board as counts and one card per alert name
-- (see hud.lua).
local DIR = debug.getinfo(1, "S").source:match("^@(.*/)") or "./"
local hud = dofile(DIR .. "hud.lua")
return function(K, cr, w, h, f) return hud(K, cr, w, h, f, "promview") end
