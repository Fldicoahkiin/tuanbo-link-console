-- Only the signed-in network session sends this script. Never execute a freshly imported plugin.
local function current()
  assert(gma.show.getvar('SHOWFILE')==show and gma.show.getvar('VERSION')==version,'Show changed')
  local session=type(TBLINK_NET)=='function' and TBLINK_BRIDGE_READY==true and TBLINK_BRIDGE_GENERATION
  assert(tostring(session or '')==generation,'Session changed')
end
current()
local root=assert(gma.show.getvar('PATH'))
assert(#root>0 and not root:find('["%c$|^]'),'Invalid path')
local path=root..'/plugins/'
local o=gma.show.getobj
local function plugin(i) return o.handle('Plugin '..i) end
local free={}
for i=1,100 do
  local h=plugin(i)
  if h then
    local name=o.label(h) or ''
    for _,p in ipairs(parts) do
      if name==p.label then assert(not p.slot,'Duplicate plugin');p.slot=i end
    end
    if name:match('^TBLINK MIDI') and name~=parts[1].label and name~=parts[2].label then error('Older MIDI plugin') end
  else free[#free+1]=i end
end
for _,p in ipairs(parts) do
  if not p.slot then p.target=assert(table.remove(free,1),'No empty plugin slots') end
end
local function read(file)
  local f,_,code=io.open(path..file,'rb')
  if not f then assert(code==2,'Cannot inspect file');return nil end
  local data=f:read('*a')
  assert(f:close())
  return assert(data)
end
for _,file in ipairs(files) do
  local existing=read(file.name)
  assert(not existing or existing==file.body,'File conflict')
end
for _,file in ipairs(files) do
  current()
  if not read(file.name) then
    local f=assert(io.open(path..file.name,'ab'),'Cannot write plugin directory')
    local written=f:write(file.body)
    assert(f:close() and written,'Cannot write plugin')
  end
  assert(read(file.name)==file.body,'File mismatch')
end
for _,p in ipairs(parts) do
  current()
  if p.target then
    assert(not plugin(p.target),'Slot changed')
    gma.cmd('Import "'..p.base..'" At Plugin '..p.target..' /p="'..root..'/plugins"')
    p.slot=p.target
    local h=plugin(p.slot)
    assert(h and o.label(h)==p.label,'Import unconfirmed')
  end
end
current()
for _,p in ipairs(parts) do
  local h=plugin(p.slot)
  assert(h and o.label(h)==p.label,'Import unconfirmed')
end
return parts[1].slot..','..parts[2].slot
