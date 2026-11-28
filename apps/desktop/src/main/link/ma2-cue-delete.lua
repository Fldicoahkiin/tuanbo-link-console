-- The retained native export is the same file delivered to the desktop for its backup.
-- Compare the new export in blocks, excluding only the volatile MA export Info element.
return function(show, generation, version, sequence, backup, cues)
  local function guard()
    assert(gma.show.getvar('SHOWFILE') == show and TBLINK_BRIDGE_GENERATION == generation
      and gma.show.getvar('VERSION') == version, 'Show or session changed')
  end
  guard()
  local address = 'Sequence ' .. sequence
  local path = gma.show.getvar('PATH') .. '/importexport/' .. backup
  local check = backup .. '_check'
  local current = path .. '_check.xml'
  gma.cmd('Export ' .. address .. ' "' .. check .. '" /o /p="' .. gma.show.getvar('PATH') .. '/importexport"')
  local original, fresh
  local block = 65536
  local function first(file)
    local head = assert(file:read(block), 'Empty Sequence export')
    if #head == block and not head:find('<MA[^>]*>%s*<[^>]+>') then
      head = head .. file:read('*a')
    end
    local start, finish = head:match('<MA[^>]*>%s*()<Info[^>]*/>()')
    local prefix = start and head:sub(1, start - 1) or ''
    assert(file:seek('set', finish and finish - 1 or 0))
    return prefix
  end
  local function read_block(file, prefix)
    local wanted = block - #prefix
    if wanted <= 0 then return prefix:sub(1, block), prefix:sub(block + 1) end
    local data, err = file:read(wanted)
    assert(not err, err)
    return prefix .. (data or ''), ''
  end
  local ok, why = pcall(function()
    original = assert(io.open(path .. '.xml', 'rb'))
    fresh = assert(io.open(current, 'rb'))
    local left, right = first(original), first(fresh)
    repeat
      local a, b
      a, left = read_block(original, left)
      b, right = read_block(fresh, right)
      assert(a == b, 'Sequence changed after confirmation')
    until #a < block
  end)
  if original then original:close() end
  if fresh then fresh:close() end
  os.remove(current)
  assert(ok, why)
  guard()
  for cue in cues:gmatch('[%d.]+') do
    local target = address .. ' Cue ' .. cue
    assert(gma.show.getobj.handle(target), 'Cue missing')
    gma.cmd('Delete ' .. target .. ' /cueonly /nc')
    assert(not gma.show.getobj.handle(target), 'Cue deletion unconfirmed')
  end
  return gma.show.getobj.handle(address) and 'deleted' or 'sequence-removed'
end
