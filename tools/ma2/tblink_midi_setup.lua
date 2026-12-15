-- Run once from an empty MIDI Remote table in a saved test copy.
-- Existing assignments are never removed, overwritten or reordered.
local notes={-- TBLINK_NOTES
}
local function configure()
  local o,p=gma.show.getobj,gma.show.property
  local show=gma.show.getvar('SHOWFILE')
  local remote=assert(o.handle('Remote 2'),'MIDI Remote table not found')
  local function check(count)
    assert(show and show~='' and show==gma.show.getvar('SHOWFILE'),'Show changed')
    assert(o.handle('Remote 2')==remote and o.amount(remote)==count,'MIDI Remote table not empty or changed')
    for i=1,8 do
      local clock=assert(o.handle('Root 3.6.'..i),'Cannot check TC slots')
      assert(p.get(clock,3)=='0.0.0.0','An external clock is active')
    end
  end
  check(0)
  if not gma.gui.confirm('TBLINK MIDI Setup','Use a saved test copy. Add '..#notes..' MIDI Remote entries on channel 16 to '..show..'?') then return end
  local function verify(i,n)
    local h=assert(o.handle('Remote 2.'..i),'Missing MIDI Remote')
    assert(o.class(h)=='CMD_REMOTE_MIDI' and p.get(h,'Type')=='CMD' and tonumber(p.get(h,'Channel'))==16
      and tonumber(p.get(h,'Note'))==n and p.get(h,'CMD')=="LUA 'TBLINK_MIDI_RX("..n..")'",'Remote verification failed at '..i)
  end
  for i,n in ipairs(notes) do
    check(i-1)
    local addr='Remote 2.'..i
    assert(not o.handle(addr),'Remote position occupied')
    gma.cmd('Store '..addr..' /nc')
    check(i)
    local h=assert(o.handle(addr),'Cannot create MIDI Remote')
    assert(o.class(h)=='CMD_REMOTE_MIDI' and p.get(h,'Type')=='None' and p.get(h,'CMD')=='','Remote changed')
    gma.cmd('Assign '..addr..' /Type=CMD /Channel=16 /Note='..n..' /CMD="Lua \'TBLINK_MIDI_RX('..n..')\'"')
    verify(i,n)
  end
  check(#notes)
  for i,n in ipairs(notes) do verify(i,n) end
  gma.gui.msgbox('TBLINK MIDI',#notes..' entries verified. Start TBLINK MIDI on the same Show.')
end
return function()
  local ok,reason=pcall(configure)
  if not ok then gma.gui.msgbox('TBLINK MIDI stopped',tostring(reason)..'. Check the table before saving. No entries were removed.') end
end
