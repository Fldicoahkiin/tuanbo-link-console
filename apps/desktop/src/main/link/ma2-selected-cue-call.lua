-- The one-cue sequence carries individual values and effects. Call copies them
-- into this user's programmer. It does not assign an executor or start playback.
local obj = gma.show.getobj
local show = gma.show.getvar('SHOWFILE')
local slot = 9999
while slot > 0 and obj.handle('Sequence '..slot) do slot = slot - 1 end
assert(slot > 0, '控台没有空的 Sequence')
local address = 'Sequence '..slot
gma.cmd('Import '..tag..'.xml At '..address..' /nc')
local handle = obj.handle(address)
local function owned()
  return handle and gma.show.getvar('SHOWFILE') == show and obj.handle(address) == handle
    and (obj.label(handle) == tag or obj.name(handle) == tag)
end
assert(owned(), '控台未确认本次效果，请检查 '..address)
local cueAddress = address..' Cue 1'
local cue = obj.handle(cueAddress)
if programmer == 'material' then
  if not cue and owned() then gma.cmd('Delete '..address..' /nc') end
  assert(cue, '创建的预设缺少 Cue 1，请检查 '..address)
  return 'material', slot
end
local offSent = false
local function stopOutput()
  if offSent then return end
  assert(owned() and cue and obj.handle(cueAddress) == cue, '本次效果已变化，请在控台检查')
  gma.cmd('Off '..cueAddress)
  offSent = true
end
local function beforeReplace()
  if owned() and cue and obj.handle(cueAddress)==cue then stopOutput() end
end
local function release(stopEffect)
  if stopEffect or (once and owned()) then stopOutput() end
  if _G.TBLINK_PROGRAMMER_SHOT==beforeReplace then _G.TBLINK_PROGRAMMER_SHOT=nil end
  if owned() then
    gma.cmd('Delete '..address..' /nc')
    assert(not obj.handle(address), '临时效果仍在 '..address..'，请在控台检查')
  end
  _G[tag], _G[tag..'_keep'], _G[tag..'_save'] = nil, nil, nil
end
_G[tag] = release
local serial = 0
_G[tag..'_keep'] = function()
  if not owned() or not obj.handle(address..' Cue 1') then release(); return false end
  serial = serial + 1
  local lease = serial
  gma.timer(function(_, tick) if tick == 2 and serial == lease and _G[tag] then release() end end, 15, 2)
  return true
end
assert(_G[tag..'_keep'](), '临时效果缺少 Cue 1')
if _G.TBLINK_PROGRAMMER_SHOT then _G.TBLINK_PROGRAMMER_SHOT() end
gma.cmd('Call '..cueAddress)
if once then
  _G.TBLINK_PROGRAMMER_SHOT=beforeReplace
  arm_shot(stopOutput)
end
return 'started', slot
