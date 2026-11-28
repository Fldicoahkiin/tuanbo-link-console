local obj = gma.show.getobj
local address = page .. '.' .. slot
local target = 'Executor ' .. address
local pagePath = 'Page ' .. page
local function receipt(sequence)
  local cue = obj.handle('Sequence ' .. sequence .. ' Cue 1')
  assert(cue and obj.handle(target .. ' Cue 1') == cue,
    '请检查 Executor ' .. address .. '，尚未确认 Sequence ' .. sequence .. ' 的 Cue 1')
  return address .. '/' .. sequence
end
if saved_number then
  local previous = obj.handle('Sequence ' .. saved_number)
  assert(previous and obj.label(previous) == saved, '上次保存的序列已变化，请检查 Sequence ' .. saved_number)
  return receipt(saved_number)
end
assert(_G[tag .. '_keep'] and _G[tag .. '_keep'](), '试听已结束')
local src = 'Sequence ' .. preview_number
local preview = obj.handle(src)
assert(preview and (obj.label(preview) == tag or obj.name(preview) == tag), '试听序列已变化')
local occupied = 'Executor ' .. address .. ' 已被占用，请换一个空位'
assert(not obj.handle(target), occupied)
if obj.handle(pagePath) then
  -- A wide executor also occupies its continuation cells in the native page export.
  local file = tag .. '_page'
  local path = gma.show.getvar('PATH') .. '/importexport/' .. file .. '.xml'
  os.remove(path)
  gma.cmd('Export ' .. pagePath .. ' ' .. file .. ' /o')
  local f = assert(io.open(path, 'rb'), '无法核对目标页')
  local xml = f:read('*a')
  f:close()
  os.remove(path)
  local header = xml:match('<Page%s([^>]+)>')
  assert(header and tonumber(header:match('index="(%d+)"')) == page - 1
    and (header:match('/%s*$') or xml:find('</Page>', 1, true)), '目标页读取不完整')
  local index = 0
  for attributes in xml:gmatch('<Exec%s([^>]-)>') do
    index = index + 1
    if index == slot then assert(attributes:match('xsi:nil="true"'), occupied); break end
  end
end
local sequence = 1
local pool = assert(obj.handle('Sequence'), '无法读取序列池')
while sequence <= 9999 do
  local child = obj.child(pool, sequence - 1)
  if (not child or tonumber(obj.number(child)) ~= sequence) and not obj.handle('Sequence ' .. sequence) then break end
  sequence = sequence + 1
end
assert(sequence <= 9999, '没有空的 Sequence')
local dest = 'Sequence ' .. sequence
gma.cmd('Copy ' .. src .. ' At ' .. dest .. ' /nc')
local copy = assert(obj.handle(dest), '新 Sequence 没有创建')
local ok, result = pcall(function()
  assert(obj.handle(dest .. ' Cue 1'), 'Cue 1 没有复制')
  gma.cmd('Label ' .. dest .. ' "' .. saved .. '"')
  assert(obj.label(copy) == saved, '保存名称没有确认')
  if not obj.handle(pagePath) then
    gma.cmd('Store ' .. pagePath .. ' /nc')
    assert(obj.handle(pagePath), '目标页创建失败')
  end
  assert(not obj.handle(target), occupied)
  gma.cmd('Assign ' .. dest .. ' At ' .. target .. ' /nc')
  return receipt(sequence)
end)
if not ok then
  if obj.handle(dest) == copy then
    gma.cmd('Delete ' .. dest .. ' /nc')
    assert(not obj.handle(dest), '请检查未完成的 Sequence ' .. sequence)
  end
  error(result)
end
saved_number = sequence
return result
