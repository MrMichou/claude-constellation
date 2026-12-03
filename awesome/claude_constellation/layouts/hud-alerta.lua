-- HUD with the Promview board as an Alerta-like table, one row per alert
-- (see hud.lua).
local DIR = debug.getinfo(1, "S").source:match("^@(.*/)") or "./"
local hud = dofile(DIR .. "hud.lua")
return function(K, cr, w, h, f) return hud(K, cr, w, h, f, "alerta") end
