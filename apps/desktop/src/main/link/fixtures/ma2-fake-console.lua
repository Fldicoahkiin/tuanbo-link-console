-- A stand-in for the parts of grandMA2 that tools/ma2/tblink_bridge.lua touches, for unit tests.
-- It is not a console emulator: it answers only what the bridge asks, from objects a test puts in
-- FAKE.objects, and records every command. Files live in memory; nothing reaches the disk.
FAKE = { files = {}, objects = { ['TimecodeSlot 2'] = { properties = { AfterRoll = '0.50' } } }, log = {}, echo = {}, feedback = {}, timers = {}, after = {}, now = 1000,
  vars = { PATH = '/fake', VERSION = '3.3.4.3', SHOWFILE = 'tblink_fake_show', BUTTONPAGE = '1', FADERPAGE = '1' } }

-- In-memory io.open / os.remove / os.rename, with the return conventions of the real library.
local function reader(data)
  local position = 1
  return {
    seek = function(_, whence, offset)
      if whence == 'end' then position = #data + 1 + (offset or 0)
      elseif whence == 'set' then position = offset + 1
      else error('unsupported seek mode') end
      return position - 1
    end,
    read = function(_, count)
      if count == '*a' then local part = data:sub(position); position = #data + 1; return part end
      if position > #data and count > 0 then return nil end
      local part = data:sub(position, position + count - 1); position = position + count; return part
    end,
    close = function() return true end
  }
end
io = {
  open = function(path, mode)
    if mode == 'rb' then
      if FAKE.files[path] == nil then return nil, path .. ': No such file or directory', 2 end
      return reader(FAKE.files[path])
    end
    assert(mode == 'wb' or mode == 'ab', 'fake io.open: unsupported mode ' .. tostring(mode))
    local parts = { mode == 'ab' and FAKE.files[path] or '' }
    local file = {}
    file.write = function(self, ...) parts[#parts + 1] = table.concat({...}); return self end
    file.close = function() FAKE.files[path] = table.concat(parts); return true end
    return file
  end
}
os = {
  remove = function(path)
    if FAKE.files[path] == nil then return nil, path .. ': No such file or directory', 2 end
    FAKE.files[path] = nil; return true
  end,
  rename = function(from, to)
    if FAKE.files[from] == nil then return nil, from .. ': No such file or directory', 2 end
    FAKE.files[to] = FAKE.files[from]; FAKE.files[from] = nil; return true
  end
}

local function export_path(name) return FAKE.vars.PATH .. '/importexport/' .. name end
-- Pools are listed from the objects present, in number order, as the console's handle pools are.
local function pool(kind)
  local children = {}
  for address, object in pairs(FAKE.objects) do
    if address:match('^' .. kind .. ' %d+$') then children[#children + 1] = object end
  end
  table.sort(children, function(a, b) return tonumber(a.number) < tonumber(b.number) end)
  return { children = children }
end
local function export_selector(object)
  local xml = {'<MA xmlns="http://schemas.malighting.de/grandma2/xml/MA" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" major_vers="3" minor_vers="3" stream_vers="4">',
    ('<Sequ index="%d" name="%s"><Cue xsi:nil="true"/>'):format(object.number-1, object.label or '')}
  if object.properties.Info then xml[#xml+1]='<InfoItems><Info>'..object.properties.Info..'</Info></InfoItems>' end
  for i=2,#object.children do
    xml[#xml+1]=('<Cue index="%d"><Number number="%d" sub_number="0"/>'):format(i-1,i-1)
    for j,part in ipairs(object.children[i].children) do
      xml[#xml+1]=('<CuePart index="%d"><macro_text>%s</macro_text></CuePart>'):format(j-1,part.cmd)
    end
    xml[#xml+1]='</Cue>'
  end
  return table.concat(xml)..'</Sequ></MA>'
end
local function cmd(command)
  if command:match('^Export ') or command:match('^Import ') then
    local target = command:match(' /p="([^"]+)"$')
    if target and target ~= FAKE.vars.PATH .. '/importexport' then error('unexpected exchange directory') end
    if FAKE.external_drive and not target then return end
    command = command:gsub(' /p="[^"]+"$', '')
  end
  FAKE.log[#FAKE.log + 1] = command
  local draft, count = command:match('^Store (Sequence %d+) Cue 1 Thru (%d+) /values=false /valuetimes=false /effects=false /keepactive /nc$')
  if draft then
    assert(not FAKE.objects[draft])
    local object = {number=tonumber(draft:match('%d+')), children={false}, properties={}, nativeSelector=true}
    FAKE.objects[draft]=object
    for i=1,tonumber(count) do
      local cue={children={{cmd=''}}}
      object.children[i+1]=cue;FAKE.objects[draft..' Cue '..i]=cue
    end
  end
  local cue, part = command:match('^Store (Sequence %d+ Cue %d+) Part (%d+) /values=false')
  if cue then FAKE.objects[cue].children[tonumber(part)+1]={cmd=''} end
  local text
  cue,part,text=command:match('^Assign (Sequence %d+ Cue %d+) Part (%d+) /cmd="(.*)"$')
  if cue then FAKE.objects[cue].children[tonumber(part)+1].cmd=text:sub(1,254) end
  local address,mark=command:match('^Assign (Sequence %d+) /Info="(.*)"$')
  if address and FAKE.objects[address].nativeSelector then FAKE.objects[address].properties.Info=mark end
  local from,to=command:match('^Copy (Sequence %d+) At (Sequence %d+) /o /nc$')
  if from and FAKE.objects[from].nativeSelector then
    local original=FAKE.objects[from]
    FAKE.objects[to]={number=tonumber(to:match('%d+')),properties=original.properties,children=original.children,nativeSelector=true}
  end
  local deleted=command:match('^Delete (Sequence %d+) /nc$')
  if deleted and FAKE.objects[deleted] and FAKE.objects[deleted].nativeSelector then
    for i=2,#FAKE.objects[deleted].children do FAKE.objects[deleted..' Cue '..(i-1)]=nil end
    FAKE.objects[deleted]=nil
  end
  local cue_address, cue_file = command:match('^Export (Sequence %d+ Cue [%d%.]+) "([%w_]+)" /o$')
  if cue_address then
    local cue = FAKE.objects[cue_address]
    if cue and cue.xml then FAKE.files[export_path(cue_file .. '.xml')] = (cue.xml:gsub('@EXPORT@', tostring(#FAKE.log))) end
  end
  local edited_file, edited_cue = command:match('^Import ([%w_]+%.xml) At (Sequence %d+ Cue [%d%.]+) /o /nc$')
  if edited_file and FAKE.objects[edited_cue] then
    local xml = assert(FAKE.files[export_path(edited_file)], 'fake console: Cue import file missing')
    FAKE.objects[edited_cue].xml = FAKE.imported and FAKE.imported(xml) or xml
  end
  local selection, filename = command:match('^Export Timecode ([%d +]+) "([%w_]+)" /o$')
  if selection and selection:find('+', 1, true) then
    if FAKE.single_export then return end
    local parts, envelope = {}, nil
    for number in selection:gmatch('%d+') do
      local native = assert(FAKE.objects['Timecode ' .. number]).xml
      local start = assert(native:find('<Timecode%f[%s/>]'))
      envelope = envelope or native:sub(1, start - 1)
      parts[#parts + 1] = assert(native:sub(start):match('^(.-)%s*</MA>'))
    end
    FAKE.files[export_path(filename .. '.xml')] = envelope .. table.concat(parts, '\n') .. '</MA>'
    return
  end
  local kind, number, name = command:match('^Export (%a+) ([%d%.]+) "?([%w_]+)"? /o$')
  if kind then
    local object = FAKE.objects[kind .. ' ' .. number]
    if object and object.nativeSelector then object.xml=export_selector(object) end
    -- '@EXPORT@' becomes the command's number, like the export time the console writes into <Info>.
    if object and object.xml then FAKE.files[export_path(name .. '.xml')] = (object.xml:gsub('@EXPORT@', tostring(#FAKE.log))) end
  else
    local file, target = command:match('^Import "([%w_]+%.xml)" At Timecode (%d+) ')
    if file then
      local content = assert(FAKE.files[export_path(file)], 'fake console: import file missing')
      local address = 'Timecode ' .. target
      local object = FAKE.objects[address] or { number = target, name = content:match('<Timecode%s[^>]-name="([^"]*)"') or '' }
      object.xml = FAKE.imported and FAKE.imported(content) or content
      FAKE.objects[address] = object
    else
      local address, label = command:match('^Label (.-) "(.*)"$')
      if address then
        FAKE.objects[address].label = label
        if FAKE.objects[address].nativeSelector then FAKE.objects[address].name = label end
      end
      local page, page_label = command:match('^Store Page (%d+) "(.*)" /nc$')
      if page then FAKE.objects['Page ' .. page] = { number = page, label = page_label } end
      local sequence, executor = command:match('^Assign Sequence (%d+) At Executor ([%d%.]+) /nc$')
      if sequence then
        FAKE.objects['Executor ' .. executor] = { name = 'Executor ' .. executor, number = executor:match('%.(%d+)$'), label = '',
          xml = '<MA><Exec><Assignment name="x"><No>25</No><No>1</No><No>' .. sequence .. '</No></Assignment></Exec></MA>' }
      end
    end
  end
  -- A test can change the console right after the n-th command, as an operator or another client would.
  local after = FAKE.after[#FAKE.log]
  if after then after() end
end

-- Advance only the timers that existed at the start of this tick. Newly
-- scheduled finite timers belong to the next tick, as on the native console.
FAKE.tick = function()
  local pending = FAKE.timers
  FAKE.timers = {}
  for _,timer in ipairs(pending) do
    timer.fn()
    if timer.count == 0 or timer.count > 1 then
      if timer.count > 1 then timer.count = timer.count - 1 end
      FAKE.timers[#FAKE.timers + 1] = timer
    elseif timer.cleanup then timer.cleanup() end
  end
end

gma = {
  cmd = cmd,
  echo = function(text) FAKE.echo[#FAKE.echo + 1] = text end,
  feedback = function(text) FAKE.feedback[#FAKE.feedback + 1] = text end,
  gettime = function() return FAKE.now end,
  timer = function(fn, interval, count, cleanup) FAKE.timers[#FAKE.timers + 1] = { fn = fn, interval = interval, count = count, cleanup = cleanup } end,
  show = {
    property = {
      get = function(handle, key) return handle and handle.properties and handle.properties[key] or nil end,
      amount = function(handle) return #(handle.propertyNames or {}) end,
      name = function(handle, index) return (handle.propertyNames or {})[index + 1] end
    },
    getvar = function(name) return FAKE.vars[name] end,
    getobj = {
      handle = function(address)
        if address == 'Timecode' or address == 'Sequence' or address == 'Page' then return pool(address) end
        return FAKE.objects[address]
      end,
      label = function(handle) return handle.label end,
      name = function(handle) return handle.name end,
      number = function(handle) return handle.number end,
      amount = function(handle) return #(handle.children or handle.cues or {}) end,
      child = function(handle, index) return (handle.children or handle.cues)[index + 1] end
    }
  }
}
