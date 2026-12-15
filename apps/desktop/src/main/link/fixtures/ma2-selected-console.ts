import type { Ma2LuaConsole } from './ma2-lua-console';

export function setSelectedConsole(desk: Ma2LuaConsole) {
  desk.lua(`FAKE.vars.SELECTEDFIXTURESCOUNT='1'
    FAKE.objects['Fixture 1.1']={children={{properties={Attribute='DIM'}}}}
    FAKE.objects['Form "Pwm"']={number=1};FAKE.objects['Form 8']={name='Sin',number=8}
    gma.show.getobj.class=function(o) return o.class end
    gma.cmd=function(s)
      table.insert(FAKE.log,s)
      local objects=FAKE.objects
      local group,tag=s:match('^Store (Group %d+) "([%w_]+)" /nc$')
      if group then objects[group]={label=tag} end
      local file=s:match('^Export Group %d+ ([%w_]+) /o$')
      if file then FAKE.files['/fake/importexport/'..file..'.xml']='<Subfixture fix_id="1"/>' end
      local name,seq=s:match('^Import ([%w_]+)%.xml At (Sequence %d+) /nc$')
      if seq then objects[seq]={label=name,number=tonumber(seq:match('%d+'))};objects[seq..' Cue 1']={class='CMD_CUE'} end
      local src,dest=s:match('^Copy (Sequence %d+) At (Sequence %d+) /nc$')
      if src then objects[dest]={number=tonumber(dest:match('%d+'))};objects[dest..' Cue 1']={} end
      local dest,label=s:match('^Label (Sequence %d+) "(.*)"$')
      if dest then objects[dest].label=label end
      local page=s:match('^Store (Page %d+) /nc$');if page then objects[page]={} end
      local src,ex=s:match('^Assign (Sequence %d+) At (Executor [%d.]+) /nc$')
      if ex then objects[ex]={};objects[ex..' Cue 1']=objects[src..' Cue 1'] end
      local on=s:match('^Flash On (Executor [%d.]+)$');if on then objects[on..' Cue']=objects[on..' Cue 1'] end
      local off=s:match('^Flash Off (Executor [%d.]+)$');if off then objects[off..' Cue']=nil end
      local removed=s:match('^Delete (.+) /nc$')
      if removed then
        local cue=objects[removed..' Cue 1']
        if cue then for k,v in pairs(objects) do if v==cue then objects[k]=nil end end end
        objects[removed]=nil
      end
    end`);
}
