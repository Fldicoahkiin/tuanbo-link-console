-- Appended to the bundled bridge when exporting the separate MIDI plugin.
-- The only wire verbs are fixed here. Never evaluate received text as Lua.
local function install_midi()
  local pack, byte, cat = string.pack, string.char, table.concat
  local crc_table = {}
  for i=0,255 do
    local v=i
    for _=1,8 do v=(v>>1) ~ ((v&1~=0) and 0xedb88320 or 0) end
    crc_table[i]=v
  end
  local function checksum(s)
    local x=0xffffffff
    for i=1,#s do x=(x>>8) ~ crc_table[(x ~ s:byte(i))&255] end
    return pack('>I4',x ~ 0xffffffff)
  end
  local function integer(n)
    local out=''
    while n>127 do out=out..byte(128+(n&127)); n=n>>7 end
    return out..byte(n)
  end
  local seeded=false
  local templates={ -- TBLINK_XML_LINES
  }
  local template_id=checksum(cat(templates))
  local function compress(xml)
    if #xml<300 or #xml>33554560 or xml:find('\0',1,true) then return '\0'..xml end
    local seen,output,nextid={},{},1
    if seeded then
      for i=1,#templates do seen[templates[i]]=i end
      nextid=#templates+1
    end
    local group=#xml>65536 and xml:find('<CueData ',1,true)
    if not group and #xml>4194304 then return '\0'..xml end
    local a,tick=1,1
    while a<=#xml do
      if a-tick>=65536 then coroutine.yield();tick=a end
      local b=xml:find('\n',a,true) or #xml
      local record=group and xml:find('^%s*<CueData ',a)
      if record then
        local _,stop=xml:find('</CueData>',a,true)
        if not stop or stop-a>65530 then return '\0'..xml end
        b=stop
        if xml:byte(b+1)==13 then b=b+1 end
        if xml:byte(b+1)==10 then b=b+1 end
      end
      if b-a>65536 or nextid>65536 then return '\0'..xml end
      local fields={}
      local function field(d)
        if #d>9 or (#d>1 and d:sub(1,1)=='0') then return d end
        fields[#fields+1]=integer(tonumber(d))
        return '\0'
      end
      local line=xml:sub(a,b)
      local pattern
      if record then
        pattern=line:gsub('(_id=")(%d+)',function(k,d) return k..field(d) end)
      else pattern=line:gsub('%d+',field) end
      local id=seen[pattern]
      if id then output[#output+1]=integer(id)
      else
        seen[pattern]=nextid; nextid=nextid+1
        output[#output+1]=byte(0)..integer(#pattern)..pattern
      end
      output[#output+1]=cat(fields)
      a=b+1
    end
    local compressed=cat(output)
    if #compressed+(seeded and 8 or 4)>=#xml then return '\0'..xml end
    if seeded then return '\3'..pack('>I4',#xml)..template_id..compressed end
    return '\1'..pack('>I4',#xml)..compressed
  end
  -- Only copy an exact, freshly exported match. Preserve even the new Info timestamp.
  local function answer(actual,base)
    if base then
      if actual==base then return '\2'..pack('>I4I4',0,0) end
      local a,b=base:sub(1,2048):find('<Info%s[^<>]-/>')
      local c,d=actual:sub(1,2048):find('<Info%s[^<>]-/>')
      if a and a==c and base:sub(1,a-1)==actual:sub(1,c-1) and base:sub(b+1)==actual:sub(d+1) then
        while a<=b and c<=d and base:byte(a)==actual:byte(c) do a=a+1;c=c+1 end
        while a<=b and c<=d and base:byte(b)==actual:byte(d) do b=b-1;d=d-1 end
        return '\2'..pack('>I4I4',a-1,b-a+1)..actual:sub(c,d)
      end
    end
    return compress(actual)
  end
  local show=gma.show.getvar('SHOWFILE')
  local current,prior
  local function close_job()
    if current then clear_transfer(current); current=nil end
  end
  local function advance_job()
    local net=assert(current,'No MIDI transaction')
    local verifying=net.op=='SYNC' and net.job.confirming
    local stage=proceed(net,'')
    -- After the desktop acknowledged the import, only verification can follow.
    -- Never combine preflight and import, or import and its first receipt.
    if verifying then
      while not net.response do
        assert(net.job.confirming,'Unexpected write after import')
        stage=proceed(net,'')
      end
    end
    if not net.response then return '\0'..stage end
    local raw=net.response
    local id,status,size,body=raw:match('^([a-f0-9]+)\n([A-Z]+)\n(%d+)\n(.*)$')
    assert(id==net.id and tonumber(size)==#body,'Invalid bridge response')
    if status~='OK' then error(body) end
    if net.sequence then
      local seq=net.sequence
      assert(seq.bytes<=33554432,'Sequence too large')
      local path=exchange_dir..'/'..seq.name..'.xml'
      body=assert(bounded_read(path,seq.bytes))
      assert(#body==seq.bytes,'Sequence changed')
    end
    if net.op=='READ' or net.op=='APPLY' then prior={id=id,xml=body,target=net.target,tag=checksum(id)} end
    local result=answer('OK\n'..body,net.base)
    clear_transfer(net,true);current=nil
    return result
  end
  local function begin(data,baseline)
    close_job()
    local id=hex(data:sub(1,16))
    local target,op,count,body=data:sub(17):match('^(%d+):([A-Z]+):(%d+)\n(.*)$')
    target=tonumber(target)
    assert(target and target>=1 and target<=99999 and #id==32,'Invalid object')
    local base,previous=baseline,nil
    if op=='SYNC' or op=='SNAPSHOT' or op=='SCOPE' then
      previous=snapshot_cache and snapshot_cache.target==target and snapshot_cache.xml
    end
    if count~='0' then
      local ref=hex(body:sub(1,16))
      body=body:sub(17)
      if op=='READ' then
        assert(prior and prior.id==ref and prior.target==target,'Read reference expired')
        base='OK\n'..prior.xml
      else
        assert(op=='SYNC' and previous and snapshot_cache.id==ref and snapshot_cache.show==show and snapshot_cache.wire,'Snapshot expired')
        local size=tonumber(count)
        assert(size and size<=524288,'Invalid delta size')
        local desired=expand_delta(snapshot_cache.wire,body,size)
        local old=snapshot_cache.wire
        local _,last_tc=old:find('</Timecode>',1,true)
        local first,finish=desired:find('<Timecode%s.-</Timecode>')
        if last_tc and first then
          base='OK\nSNAPSHOT\n'..desired:sub(1,finish)..old:sub(last_tc+1)
        end
        body=#previous..'\n'..previous..desired
      end
    end
    local job=start(id..'\n'..op..'\n'..target..'\n'..#body..'\n'..body,previous)
    job.report_import=op=='SYNC'; job.request_snapshot=job.report_import
    current={id=id,op=op,job=job,target=target,show=show,base=base,inline_limit=16384,expires=gma.gettime()+120}
    return advance_job()
  end
  local function meta()
    -- TBLINK_INPUT_PROBE
    return 'H'..hex(show)..',H'..hex(generation)..',H'..hex(gma.show.getvar('VERSION'))..':'..slot
  end
  local function play(data)
    local mode,addr,extra=data:match('^([GTFO])([%d.]+)(.*)$')
    local seq=addr and addr:match('^%d+$')
    assert(mode and (seq or addr:match('^%d+%.%d+$')),'Invalid cue target')
    local dest=(seq and 'Sequence ' or 'Executor ')..addr
    local cue=extra:match('^,(%d+%.?%d*)$')
    assert((mode=='T' and cue and tonumber(cue)) or (mode~='T' and extra==''),'Invalid cue')
    local object=seq and cue and dest..' Cue '..cue or dest
    local cmd=(cue and 'Goto Cue '..cue..' ' or mode=='G' and 'Go ' or 'Off ')..dest..(mode=='F' and ' Fade 0' or '')
    if cmd:sub(1,4)~='Off ' and not gma.show.getobj.handle(object) then return 'MISSING' end
    gma.cmd(cmd)
    return 'SENT'
  end
  -- Accept only an explicit percentage reported by the desk. A fader function
  -- number, a DMX value or a previously sent target is not a position.
  local faders={}
  local function position(f)
    if not f then return nil end
    local p=gma.show.property
    for i=0,p.amount(f)-1 do
      local key=p.name(f,i)
      if key=='Position' or key=='Fader Position' or key=='Value' then
        local value=tonumber(tostring(p.get(f,i)):match('^%s*(%d+%.?%d*)%s*%%%s*$'))
        if value and value>=0 and value<=100 then return value end
      end
    end
  end
  local function unhex(value)
    return (value:gsub('..',function(pair) return byte(tonumber(pair,16)) end))
  end
  local selected_tool=-- TBLINK_SELECTED_TOOL
  local presets=-- TBLINK_PRESET_BANK
  local function selected_attr(value)
    assert(value and #value<=48 and value:match('^[A-Z][A-Z0-9_]*$'),'Invalid attribute')
    return value
  end
  local function selected_line(row)
    local f={}
    for field in (row..'|'):gmatch('([^|]*)|') do f[#f+1]=field end
    assert(#f==23 and #f[2]>0 and #f[2]<=320 and not f[2]:find('[%c";\\]'),'Invalid effect line')
    local line={attr=selected_attr(f[1]),form=f[2],order=f[19],mode=f[20],
      mirror=f[21]=='1',reverse=f[22]=='1',auto=f[23]=='1'}
    if line.order=='' then line.order=nil end
    for i,key in ipairs({'low','high','rate','phase','span','width','groups','blocks','wings','graph','attack','decay','lowEnd','highEnd','widthEnd'}) do
      if f[i+2]~='' then
        local n=tonumber(f[i+2])
        assert(n and math.abs(n)<=10000,'Invalid effect value')
        line[key]=n
      end
    end
    assert(line.low and line.high and line.rate and line.rate>0,'Incomplete effect')
    if f[18]~='' then
      line.stops={}
      for value in f[18]:gmatch('[^,]+') do
        local n=tonumber(value)
        assert(n and n>=0 and n<1 and #line.stops<32,'Invalid phase')
        line.stops[#line.stops+1]=n
      end
      assert(#line.stops>=2,'Missing phase')
    end
    return line
  end
  local function work(data,request_nonce)
    local v={}
    if data:sub(1,1)=='!' then
      -- W! uses the same selection, ownership checks and line parser as a custom effect.
      assert(#data>=21 and #data<=40,'Invalid preset packet')
      local slot,flags=string.unpack('>I2B',data,18)
      local preset=assert(presets[slot],'Invalid preset')
      local bpm=tonumber(data:sub(21))
      assert(bpm and bpm>=1 and bpm<=999 and flags<=7,'Invalid preset options')
      v={flags&1==1 and 'selectedlayer' or 'selectedstart','tbl_ident_'..hex(data:sub(2,17)),bpm/60/preset[1],
        flags&4==4 and 'programmer' or 'preview',flags&2==2 and '1' or '0','',table.unpack(preset,2)}
    else
      for val in (data..'\0'):gmatch('([^\0]*)\0') do v[#v+1]=val end
    end
    local o,p=gma.show.getobj,gma.show.property
    local op=v[1]
    local function num(x,max)
      assert(x and x:match('^[1-9]%d*$') and tonumber(x)<=(max or 99999),'Invalid object number')
      return tonumber(x)
    end
    local function uid(x,n)
      assert(x and #x==n and x:match('^[a-f0-9]+$'),'Invalid reference')
      return x
    end
    local function addr(x)
      local page,slot=x:match('^(%d+)%.(%d+)$')
      num(page,9999);num(slot,240)
      return x
    end
    local function cue(x)
      assert(x and #x<=9 and (x:match('^%d+$') or x:match('^%d+%.%d%d?%d?$')) and tonumber(x)>0 and tonumber(x)<100000,'Invalid Cue')
      return x
    end
    local function label(x)
      assert(x and #x<=1024 and not x:find('[%c";\\]'),'Invalid label')
      return '"'..x..'"'
    end
    local function path(name) return exchange_dir..'/'..name..'.xml' end
    local function exported(key,file)
      assert(o.handle(key),'Object missing')
      file_command('Export '..key..' "'..file..'" /o')
      return assert(read(path(file)),'Object export missing')
    end
    local function normalized(xml)
      return (xml:gsub('<Info.-/>',''):gsub('>%s+<','><'))
    end
    local unique=hex(request_nonce)..hex(checksum(data))
    local tmp='tblink_midi_'..unique
    if op=='selectedready' then
      assert(type(selected_tool)=='function')
      return v[2]=='fx' and 'ready/'..presets.key..'/'..show or 'ready'
    end
    if op=='selectedshow' then return show end
    if op=='coverage' then
      assert(#v>=2 and #v<=129,'Invalid selection')
      local rows={}
      for i=2,#v do
        local attrs={}
        for name in v[i]:gmatch('[^,]+') do attrs[#attrs+1]=selected_attr(name) end
        assert(#attrs>=1 and #attrs<=48,'Invalid selection')
        rows[#rows+1]=attrs
      end
      return selected_tool('tbl_sel_'..unique,{},0,false,rows)
    end
    if op:sub(1,8)=='selected' then
      local tag=v[2]
      local start=op=='selectedstart' or op=='selectedlayer'
      if start and v[4]=='material' then
        assert(tag:match('^fx_[A-Za-z_0-9]+$') and #tag<=40 and v[6]==show,'Material source changed')
      else uid(tag:match('^tbl_ident_(.+)$'),32) end
      if start then
        local cycles=tonumber(v[3])
        assert(cycles and cycles>0 and cycles<=10000 and #v>=7 and #v<=54,'Invalid effect')
        assert(v[4]=='preview' or v[4]=='programmer' or v[4]=='material','Invalid destination')
        local lines,chase={},false
        for i=7,#v do
          local line=selected_line(v[i])
          lines[#lines+1]=line;chase=chase or line.auto
        end
        return selected_tool(tag,lines,cycles,chase,nil,v[4]=='material' and 'material' or v[4]=='programmer',v[5]=='1',op=='selectedlayer')
      elseif op=='selectedsave' then
        assert(v[5]:match('^[A-Za-z_0-9]+$') and #v[5]<=53,'Invalid Cue label')
        return assert(_G[tag..'_save'],'Preview ended')(num(v[3],9999),num(v[4],240),v[5])
      elseif op=='selectedtempo' then
        local bpm=tonumber(v[3]);assert(bpm and bpm>0 and bpm<=1000,'Invalid BPM')
        assert(_G[tag..'_tempo'],'Preview ended')(bpm);return 'changed'
      elseif op=='selectedread' then
        local keep=_G[tag..'_keep']
        local state=keep and keep()
        return state=='finished' and 'finished' or state and 'active' or 'released'
      elseif op=='selectedstop' then
        if v[3]=='1' then assert(_G[tag],'Preview ended')(true)
        elseif _G[tag] then _G[tag]() end
        assert(not o.handle('Sequence '..tag),'Sequence still present')
        return 'released'
      end
      error('Invalid selection operation')
    end
    if op=='deleteempty' then
      local sequence=num(v[2])
      local file='tblink_library_'..uid(v[3]:match('^tblink_library_(.+)$'),32)
      assert(#v>=4,'No Cue selected')
      for i=4,#v do cue(v[i]) end
      local remove=(function()
        -- TBLINK_DELETE_EMPTY
      end)()
      return remove(show,generation,gma.show.getvar('VERSION'),sequence,file,cat(v,',',4))
    end
    if op=='faders' then
      local page,start=num(v[2],9999),num(v[3],76)
      assert((start-1)%15==0,'Invalid fader range')
      local rows,seen={},{}
      for i=start,start+14 do
        local address=page..'.'..i
        local h=o.handle('Executor '..address)
        if h then
          local c=o.handle('Executor '..address..' Cue')
          local state=c and o.class(c)
          local f=o.handle('Fader '..address)
          local level=position(f)
          local name=o.label(h) or ''
          local active=state=='CMD_CUE' and tostring(o.number(c)) or state=='CMD_SEQUENCE' and 'off' or 'unknown'
          if level then seen[i]={h=h,f=f,page=page,name=name,at=gma.gettime()} end
          rows[#rows+1]=i..','..active..','..(level or '')..','..hex(name)
        end
      end
      faders=seen
      return 'levels:'..cat(rows,';')
    end
    if op=='capture' or op=='adopt' or op=='match' or op=='baseline' or op=='clock' or op=='clockmatch' then
      local file='tblink_watch_'..uid(v[2],16)
      if op=='baseline' then
        write(path('tblink_library_'..uid(v[3],32)),assert(read(path(file))))
        return 'copied'
      end
      if op=='clock' or op=='clockmatch' then
        local key='Timecode '..num(v[3])
        if not o.handle(key) then return 'missing' end
        if op=='clock' then exported(key,file..'_tc');return 'captured' end
        local check=exported(key,tmp)
        discard(tmp)
        return tostring(normalized(assert(read(path(file..'_tc'))))==normalized(check))
      end
      local seq=num(v[3])
      local exec=v[4]~='' and addr(v[4]) or ''
      if op=='match' then
        local tc=v[5]=='0' and 0 or num(v[5])
        return tostring(TBLINK_SONG_MATCH(file,seq,exec,tc,unique))
      end
      if not o.handle('Sequence '..seq) or exec~='' and not o.handle('Executor '..exec) then
        assert(op=='capture','Song position missing')
        return 'missing'
      end
      if op=='adopt' then
        local src='tblink_library_'..uid(v[5],32)
        local xml=assert(read(path(src)))
        write(path(file),xml);assert(os.remove(path(src)))
      else exported('Sequence '..seq,file) end
      if exec~='' then exported('Executor '..exec,file..'_exec') end
      return op=='adopt' and 'adopted' or 'captured'
    end
    if op=='exists' then return tostring(o.handle('Timecode '..num(v[2]))~=nil) end
    if op=='name' then return o.label(assert(o.handle('Sequence '..num(v[2])),'Sequence missing')) or '' end
    if op=='assign' then
      local seq,exec=num(v[2]),addr(v[3])
      local page=exec:match('^%d+')
      local key='Executor '..exec
      assert(o.handle('Sequence '..seq),'Song Sequence missing')
      if v[4]=='new' then
        assert(not o.handle('Page '..page),'Page appeared during creation')
        gma.cmd('Store Page '..page..' /nc')
        assert(o.handle('Page '..page),'Page creation failed')
      end
      if v[5]~='' then
        local h=assert(o.handle(key),'Executor disappeared')
        assert((o.label(h) or '')=='','Executor name changed')
        local block=exported(key,tmp):match('(<Exec%s[^>]*>.-</Exec>)')
        discard(tmp)
        assert(block and block:gsub('>%s+<','><')==v[5],'Executor changed before write')
      else assert(not o.handle(key),'Executor became occupied') end
      gma.cmd('Assign Sequence '..seq..' At '..key..' /nc')
      return 'assigned'
    end
    if op=='executor' then
      local page,slot=num(v[2],9999),num(v[3],240)
      local sequence=v[4]~='0' and assert(o.handle('Sequence '..num(v[4])),'Assigned Sequence missing')
      local file='tblink_executor_'..uid(v[5],32)
      local key='Executor '..page..'.'..slot
      local xml=exported('Page '..page,file)
      local blocks,depth,start={},0,0
      for a,closing,tag,attributes,b in xml:gmatch('()<(/?)([%w_]+)([^>]*)>()') do
        if tag=='Ignore' and depth==0 then blocks[#blocks+1]=xml:sub(a,b-1)
        elseif tag=='Exec' then
          if closing=='' then
            if depth==0 then start=a end
            if not attributes:match('/%s*$') then depth=depth+1 end
          else depth=depth-1;assert(depth>=0,'Executor export incomplete') end
          if depth==0 then blocks[#blocks+1]=xml:sub(start,b-1) end
        end
      end
      assert(depth==0 and #v>10 and #v<=25 and o.handle(key),'Executor export incomplete')
      for i=11,#v do assert(blocks[slot+i-11]==v[i],'Executor changed before write') end
      if v[6]=='move' or v[6]=='copy' then
        local dp,ds=num(v[7],9999),num(v[8],240)
        local dest='Executor '..dp..'.'..ds
        local where='Page '..dp
        assert(ds+#v-11<=240,'Destination does not fit')
        if v[9]=='0' then
          assert(not o.handle(where),'Destination page appeared')
          gma.cmd('Store '..where..' /nc')
        end
        assert(o.handle(where),'Destination page disappeared')
        for i=0,#v-11 do assert(not o.handle('Executor '..dp..'.'..(ds+i)),'Destination became occupied') end
        gma.cmd((v[6]=='move' and 'Move ' or 'Copy ')..key..' At '..dest..' /nc')
        if v[6]=='move' then assert(not o.handle(key),'Source still assigned') end
        assert(o.handle(dest),'Destination missing')
      elseif v[6]=='rename' then
        gma.cmd('Label '..key..' '..label(v[10]))
        assert(o.label(o.handle(key))==v[10],'Name readback differs')
      elseif v[6]=='delete' then
        gma.cmd('Delete '..key..' /nc')
        assert(not o.handle(key),'Executor still assigned')
      else error('Unsupported action') end
      if sequence then assert(o.handle('Sequence '..v[4])==sequence,'Assigned Sequence changed') end
      return 'verified'
    end
    if op=='layouts' then
      local list={}
      for i=1,9999 do
        local h=o.handle('Layout '..i)
        if h then list[#list+1]=i..':'..hex(o.label(h) or o.name(h) or '') end
      end
      return cat(list,',')
    end
    if op=='layout' then
      local key='Layout '..num(v[2],9999)
      local file='tblink_layout_'..uid(v[3],32)
      if not o.handle(key) then return 'missing' end
      local first=exported(key,file)
      local second=exported(key,tmp)
      discard(tmp)
      assert(normalized(first)==normalized(second),'Layout changed during read')
      assert(#first<=4194304,'Layout too large')
      if v[4]~='keep' then discard(file) end
      return first
    end
    if op=='move' then
      local key='Layout '..num(v[2],9999)
      local before=assert(read(path('tblink_layout_'..uid(v[3],32))))
      local current=exported(key,tmp)
      discard(tmp)
      assert(normalized(current)==normalized(before),'Layout changed during write')
      local update=v[4]
      assert(update and #update<=4194304 and update:find('<LayoutData[%s>]') and not update:find('<Plugin'),'Invalid layout')
      write(path(tmp),update)
      file_command('Import '..tmp..'.xml At '..key..' /o /nc')
      discard(tmp)
      return 'written'
    end
    local function stageName(name)
      local kind,id,suffix=name:match('^tblink_([a-z]+)_([a-f0-9]+)([a-z_]*)$')
      uid(id,32)
      assert((kind=='song' or kind=='newcue' or kind=='archive') and
        (suffix=='' or suffix=='_layout' or suffix=='_empty' or suffix=='_clear'),'Invalid staging name')
      return name
    end
    local function snapshotName(name)
      local kind,id=name:match('^tblink_([a-z]+)_([a-f0-9]+)$')
      assert(kind=='pick' or kind=='library','Invalid source')
      uid(id,32)
      return name
    end
    if op=='stage' then
      local file=stageName(v[2])
      assert(v[3] and v[3]:find('<MA[%s>]') and not v[3]:find('<Plugin'),'Invalid object')
      assert(not read(path(file)),'Staging file already exists')
      write(path(file),v[3])
      return 'ready'
    elseif op=='cleanup' then
      for i=2,#v do
        assert(v[i]:match('^tblink_pick_'),'Invalid selection')
        discard(snapshotName(v[i]))
      end
      return 'cleaned'
    end
    local mark=-- TBLINK_SELECTOR_MARK
    local function timecodeLine(s,offOnly)
      assert(#s<=254,'Selector CMD too long')
      local off,go=s:match('^(.-); Go Timecode (%d+)$')
      if not off and s:match('^Go Timecode %d+$') then go=s:sub(13);off=''
      elseif not off then off=s end
      if go then assert(not offOnly,'Only Off is allowed');num(go) end
      if off~='' then
        local numbers={}
        for n in off:gmatch('%d+') do num(n);numbers[#numbers+1]=n end
        assert(#numbers>0 and 'Off Timecode '..cat(numbers,' + ')==off,'Invalid selector command')
      else assert(go,'Empty command') end
    end
    if op=='off' then
      for i=2,#v do timecodeLine(v[i],true) end
      for i=2,#v do gma.cmd(v[i]) end
      return 'prepared'
    end
    if op=='selector' then
      local n=v[2]=='0' and 0 or num(v[2])
      local exists=n>0 and o.handle('Sequence '..n)~=nil
      if exists then assert(o.label(o.handle('Sequence '..n))=='TBLINK_MTC_SELECTION','Selector sequence changed')
      elseif n==0 then
        for i=9900,99999 do
          if not o.handle('Sequence '..i) and not o.handle('Timecode '..i) then n=i;break end
        end
        assert(n>0,'No free selector object')
      end
      return '{"number":'..n..',"exists":'..tostring(exists)..'}'
    end
    if op=='info' or op=='mark' then
      local key='Timecode '..num(v[2])
      local h=assert(o.handle(key),'Timecode missing')
      if op=='info' then return tostring(p.get(h,'Info')) end
      local seq=assert(o.handle('Sequence '..v[2]))
      assert(p.get(seq,'Info')==mark and o.label(seq)=='TBLINK_MTC_SELECTION','Selector changed')
      assert((p.get(h,'Info') or '')=='' and o.label(h)=='TBLINK_MTC_SELECTION','Selector timecode changed')
      gma.cmd('Assign '..key..' /Info="'..mark..'"')
      assert(p.get(h,'Info')==mark,'Selector marker missing')
      return 'marked'
    end
    if op=='repair' then
      local selector,backup=num(v[2]),'tblink_library_'..uid(v[3],32)
      -- TBLINK_SELECTOR_REPAIR
    end
    if op=='selectwrite' then
      local targetNumber,stepCount,checkFile,stepText=num(v[2]),#v-4,tmp,cat(v,'\n',5)
      local file='tblink_library_'..uid(v[3],32)
      assert(stepCount>0 and stepCount<=9999,'Invalid selector size')
      for i=5,#v do
        assert(v[i]~='' and not v[i]:find('[%c]') and not v[i]:find('||',1,true),'Invalid selector step')
        for part in v[i]:gmatch('[^|]+') do timecodeLine(part,false) end
      end
      local function checkSelector()
        local key='Sequence '..targetNumber
        local h=o.handle(key)
        if v[4]=='' then assert(not h,'Selector position occupied')
        else
          assert(h and p.get(h,'Info')==mark,'Selector ownership changed')
          assert(normalized(exported(key,file))==normalized(v[4]),'Selector changed during write')
        end
      end
      -- TBLINK_SELECTOR_WRITE
    end
    local seq='Sequence '..num(v[2])
    local function store(where)
      assert(not o.handle(where),'Cue occupied')
      gma.cmd('Store '..where..' /values=false /valuetimes=false /effects=false /keepactive /nc')
      assert(o.handle(where),'Cue creation failed')
    end
    local function title(where,text)
      gma.cmd('Label '..where..' '..label(text))
    end
    local function remove(n)
      local key=seq..' Cue '..cue(n)
      gma.cmd('Delete '..key..' /nc')
      assert(not o.handle(key),'Cue deletion not confirmed')
    end
    local function scratch(number,run)
      local key='Sequence '..num(number,9989)
      assert(not o.handle(key),'Scratch Sequence occupied')
      local ok,why=pcall(run,key)
      if o.handle(key) then gma.cmd('Delete '..key..' /nc') end
      assert(not o.handle(key),'Scratch Sequence not removed')
      assert(ok,why)
    end
    if op=='song' then
      local base=v[3]~='' and snapshotName(v[3])
      local first=v[4]~='' and cue(v[4])
      local guard=v[5]~='' and cue(v[5])
      local file=v[6]~='' and stageName(v[6])
      assert(not file or not gma.show.getvar('VERSION'):match('^3%.3%.4%.'),'Whole song import disabled')
      local deletes={}
      for i=10,#v do deletes[#deletes+1]=cue(v[i]) end
      if first then label(v[8]);label(v[9]) end
      if base then
        local actual=exported(seq,tmp)
        discard(tmp)
        assert(normalized(assert(read(path(base))))==normalized(actual),'Sequence changed during write')
      else assert(not o.handle(seq),'Sequence occupied') end
      if guard then store(seq..' Cue '..guard) end
      local function seed()
        local key=seq..' Cue '..first
        store(key);title(key,v[8])
      end
      if first and not guard then seed() end
      for _,n in ipairs(deletes) do remove(n) end
      if guard then seed();remove(guard) end
      if first then title(seq,v[9]) end
      if file then
        if v[7]=='clear' then file_command('Import '..file..'_clear.xml At '..seq..' /o /nc');discard(file..'_clear') end
        file_command('Import '..file..'.xml At '..seq..' /o /nc')
        assert(o.handle(seq),'Sequence creation failed')
        discard(file)
      end
      return 'written'
    end
    if op=='place' then
      local key='Layout '..num(v[3],9999)
      local x,y=tonumber(v[4]),tonumber(v[5])
      assert(x and y and x%1==0 and y%1==0 and math.abs(x)<=20000 and math.abs(y)<=20000,'Invalid position')
      assert(o.handle(seq),'Song Sequence missing')
      if v[6]~='' then
        local file=stageName(v[6])
        assert(not o.handle(key),'Layout occupied')
        label(v[7])
        file_command('Import '..file..'.xml At '..key..' /nc')
        title(key,v[7]);discard(file)
      end
      assert(o.handle(key),'Layout missing')
      gma.cmd('Assign '..seq..' At '..key..' /x='..x..' /y='..y)
      return 'assigned'
    end
    if op=='create' then
      local key='Layout '..num(v[3],9999)
      if v[4]~='' then
        local first=assert(read(path('tblink_layout_'..uid(v[4],32))))
        local current=exported(key,tmp);discard(tmp)
        assert(normalized(first)==normalized(current),'Layout changed')
      else assert(not o.handle(key),'Layout occupied') end
      assert(not o.handle(seq),'Sequence occupied')
      if v[5]=='combine' then
        local file=stageName(v[6])
        file_command('Import "'..file..'.xml" At '..seq..' /nc')
        discard(file)
      else
        assert(v[5]=='Active' or v[5]=='Look','Invalid programmer source')
        gma.cmd('Store '..seq..' Cue 1 /use='..v[5]..' /keepactive /nc')
      end
      assert(o.handle(seq..' Cue 1'),'Cue creation failed')
      return 'created'
    end
    assert(o.handle(seq),'Song Sequence missing')
    if op=='store' then
      local key=seq..' Cue '..cue(v[3])
      label(v[4]);store(key);title(key,v[4])
    elseif op=='label' then
      title(v[3]=='' and seq or seq..' Cue '..cue(v[3]),v[4])
    elseif op=='empty' then
      scratch(v[3],function(key)
        if v[4]=='' then store(key..' Cue 1')
        else
          local file=stageName(v[4])
          file_command('Import '..file..'.xml At '..key..' /nc');discard(file)
        end
        for i=5,#v,2 do
          local src=key..' Cue '..(v[4]=='' and '1' or cue(v[i]))
          local dest=seq..' Cue '..cue(v[i])
          assert(o.handle(src),'Empty Cue missing')
          gma.cmd('Copy '..src..' At '..dest..' /o /nc')
          if v[4]=='' then title(dest,v[i+1]) end
        end
      end)
    elseif op=='copy' then
      local dest=seq..' Cue '..cue(v[3])
      local n=cue(v[5])
      local mode=v[6]
      assert(mode=='merge' or mode=='o','Invalid copy mode')
      local function copy(src,tracking)
        assert(o.handle(src),'Source Cue missing')
        gma.cmd('Copy '..src..' At '..dest..tracking..' /'..mode..' /nc')
      end
      if v[8]=='' then
        copy('Sequence '..num(v[4])..' Cue '..n,' /status='..tostring(v[7]=='1'))
      else
        local xml=assert(read(path(snapshotName(v[8]))))
        local whole,frac=n:match('^(%d+)%.?(%d*)$')
        local needle='<Number number="'..tonumber(whole)..'" sub_number="'..tonumber((frac..'000'):sub(1,3))..'"'
        local pos=assert(xml:find(needle,1,true),'Source Cue unavailable')
        local first=assert(xml:find('<Cue index=',1,true))
        local at=first
        while true do local nextPos=xml:find('<Cue index=',at+1,true);if not nextPos or nextPos>pos then break end;at=nextPos end
        local block=xml:sub(at,assert(xml:find('</Cue>',pos,true))+5):gsub('<Cue index="%d+"','<Cue index="1"',1)
        if v[10]=='1' then block=block:gsub('<CueDatas>.-</CueDatas>',''):gsub('<CueDatas%s*/>','') end
        scratch(v[9],function(key)
          write(path(tmp),xml:sub(1,first-1)..block..'</Sequ></MA>')
          file_command('Import '..tmp..'.xml At '..key..' /nc');discard(tmp)
          copy(key..' Cue '..n,'')
        end)
      end
      if v[11] then title(dest,v[11]) end
    else error('Unknown song operation') end
    return 'ok'
  end
  local function expand_request(data)
    if data:sub(1,1)~='Z' then return data end
    local size,pos=string.unpack('>I4',data,2)
    assert(size>#data and size<=33554560,'Invalid compressed size')
    local chunks,window,total={},'',0
    while pos<=#data do
      local tag=data:byte(pos)
      pos=pos+1
      local value
      if tag<128 then
        assert(pos+tag<=#data,'Short literal')
        value=data:sub(pos,pos+tag)
        pos=pos+tag+1
      else
        local distance
        distance,pos=string.unpack('>I2',data,pos)
        assert(distance>0 and distance<=#window,'Bad distance')
        local length=tag-124
        local start=#window-distance+1
        value=window:sub(start,start+length-1)
        if #value<length then value=value:rep(math.ceil(length/distance)):sub(1,length) end
      end
      window=window..value
      total=total+#value
      assert(#window<=4096 and total<=size,'Invalid block')
      if #window==4096 then
        chunks[#chunks+1]=window;window=''
        if #chunks%16==0 then coroutine.yield() end
      end
    end
    assert(total==size,'Short request')
    chunks[#chunks+1]=window
    return cat(chunks)
  end
  local function dispatch(request,request_nonce)
    local verb,data=request:sub(1,1),request:sub(2)
    if verb=='W' then return compress(tostring(work(data,request_nonce)))
    elseif verb=='I' then
      -- Older desktops must receive only the original self-contained line format.
      seeded=data=='7'
      return (seeded and '\0M7:' or data=='6' and '\0M6:' or '\0M5:')..gma.show.getvar('VERSION')..':'..gma.show.getvar('HOSTTYPE')
    elseif verb=='R' then
      assert(#data==8 or #data==12,'Invalid read')
      local target=string.unpack('>I4',data,5)
      local ref='0\n'
      if #data==12 then
        assert(prior and prior.target==target and prior.tag==data:sub(9),'Read reference expired')
        ref='1\n'..prior.id:gsub('..',function(s) return byte(tonumber(s,16)) end)
      end
      -- READ has no persistent backup. Name its scratch file using this request's nonce.
      local result=begin(request_nonce..data:sub(1,8)..target..':READ:'..ref)
      assert(not current and prior,'Read did not complete')
      prior.tag=data:sub(1,4)
      return result
    elseif verb=='J' or verb=='j' then
      local cache=snapshot_cache
      local target,offset,count=string.unpack('>I4I4I4',data,33)
      assert(cache and cache.show==show and cache.target==target and cache.wire
        and cache.id==hex(data:sub(17,32)),'Snapshot expired')
      local insert=data:sub(45)
      local stop=assert(cache.wire:find('</Timecode>',1,true),'Timecode missing')-1
      assert(offset>=0 and offset<=65535 and count>=0 and count<=255
        and offset+count<=stop and #insert<=4,'Invalid snapshot edit')
      -- Feed the regular SYNC path, including every preflight, backup and import guard.
      local tail=verb=='j' and '</Timecode>\r\n</MA>' or '</Timecode>\n</MA>'
      local size=stop-count+#insert+#tail
      local delta=(offset>0 and 'C0,'..offset..'\n' or '')
        ..(#insert>0 and 'L'..#insert..'\n'..insert or '')
        ..(offset+count<stop and 'C'..(offset+count)..','..(stop-offset-count)..'\n' or '')
        ..'L'..#tail..'\n'..tail
      return begin(data:sub(1,16)..target..':SYNC:'..size..'\n'..data:sub(17,32)..delta)
    elseif verb=='K' or verb=='k' then
      assert(#data==24,'Invalid snapshot')
      local target=string.unpack('>I4',data,17)
      local cache=snapshot_cache
      local match=cache and cache.wire and cache.show==show and cache.target==target and checksum(cache.id)==data:sub(21)
      return begin(data:sub(1,16)..target..':SNAPSHOT:0\n',match and 'OK\n'..cache.wire)
    elseif verb=='B' then return begin(data)
    elseif verb=='D' or verb=='d' then
      assert(prior and prior.tag==data:sub(17,20),'Read reference expired')
      local target,offset,length=string.unpack('>I4I4I4',data,21)
      local old=prior.xml
      assert(prior.target==target and offset>=0 and length>=0 and offset<=#old and length<=#old-offset,'Invalid edit')
      local desired=old:sub(1,offset)..data:sub(33)..old:sub(offset+length+1)
      local header=verb=='d' and ('source:'..hex(show)..':'..hex(generation)..'\n') or ''
      local result=begin(data:sub(1,16)..target..':APPLY:0\n'..header..#old..'\n'..old..desired)
      if current then current.base='OK\n'..desired end
      return result
    elseif verb=='N' then
      assert(current and data==checksum(current.id..':'..current.reported_steps)
        and gma.gettime()<current.expires,'Stale step')
      return advance_job()
    elseif verb=='X' then
      if current then assert(current.id==hex(data),'Wrong transaction');close_job() end
      return '\0CLOSED'
    elseif verb=='S' then return '\0'..meta()
    elseif verb=='f' then
      assert(#data==5,'Invalid fader message')
      local page,slot,level=string.unpack('>I2BI2',data)
      local state=assert(faders[slot],'Fader not read')
      local address=page..'.'..slot
      local o=gma.show.getobj
      assert(level<=10000 and state.page==page and gma.gettime()-state.at<=1 and
        state.h==o.handle('Executor '..address) and state.f==o.handle('Fader '..address) and
        (o.label(state.h) or '')==state.name and position(state.f),'Fader changed')
      gma.cmd('Fader '..address..' At '..string.format('%.2f',level/100))
      return '\0sent'
    elseif verb=='H' then
      -- TBLINK_ATTRIBUTES
      return compress(s)
    elseif verb=='F' then
      -- TBLINK_INPUT_PROBE
      return '\0'.._VERSION..':true:'..tostring(type(gma.show.getobj.handle)=='function')..':'..tostring(type(io.open)=='function')..':'..slot
    elseif verb=='O' then
      gma.cmd('Off Timecode Thru');gma.cmd('Off Executor *.* Fade 0');gma.cmd('Off Sequence Thru Fade 0')
      return '\0sent'
    elseif verb=='V' then
      local o=gma.show.getobj
      local rows={}
      assert(#data>0 and #data<=256 and #data%4==0,'Invalid executor query')
      for pos=1,#data,4 do
        local page,slot=string.unpack('>I2I2',data,pos)
        assert(page>0 and page<=9999 and slot>0 and slot<=240,'Invalid executor')
        local addr='Executor '..page..'.'..slot
        local h=o.handle(addr)
        local cue=h and o.handle(addr..' Cue')
        local value='missing'
        if h then
          local class=cue and o.class(cue)
          value=class=='CMD_CUE' and tostring(o.number(cue)) or class=='CMD_SEQUENCE' and 'off' or 'unknown'
        end
        rows[#rows+1]=page..'.'..slot..'='..value..','..hex(h and o.label(h) or '')
      end
      return '\0'..cat(rows,';')
    elseif verb=='Q' then
      local o=gma.show.getobj;local pages=assert(o.handle('Page'));local running=0
      for i=0,o.amount(pages)-1 do
        local page=o.child(pages,i)
        if page then
          for j=0,o.amount(page)-1 do
            local e=o.child(page,j)
            if e and o.class(e)=='CMD_EXEC' then
              local cue=o.handle('Executor '..o.number(page)..'.'..(j+1)..' Cue')
              if cue and o.class(cue)=='CMD_CUE' then running=running+1 end
            end
          end
        end
      end
      return '\0'..running
    elseif verb=='P' then return '\0'..play(data)
    elseif verb=='U' then
      assert(#data==16,'Invalid release')
      local id=hex(data)
      return '\0'..TBLINK_EXEC_INPUT(id,id,0,0,0,false)
    elseif verb=='A' then
      local id=hex(data:sub(1,16))
      local page,slot,button,code,seq,size,pos=string.unpack('>I2BBI4I4I2',data,17)
      assert(size<=2048 and pos+size<=#data+1,'Invalid executor button')
      local label,ref=data:sub(pos,pos+size-1),data:sub(pos+size)
      return '\0'..TBLINK_EXEC_INPUT(id,id,page,slot,button,true,code,seq,hex(label),hex(show),hex(generation),hex(ref))
    elseif verb=='C' then
      local id,list,offset,width=data:match('^([a-f0-9]+):([%d,]+):(%d+):(%d+)$')
      assert(id and #id==32,'Invalid catalog')
      local numbers={}
      for n in list:gmatch('%d+') do numbers[#numbers+1]=tonumber(n) end
      return compress(TBLINK_CATALOG_CUES('TBLINK_CUES_'..id..':',numbers,tonumber(offset),tonumber(width),true))
    end
    error('Unknown MIDI request')
  end
  local function send(cc,v) gma.cmd('MidiControl 15.'..cc..' '..v) end
  local function emit(raw)
    raw=raw..checksum(raw)
    send(118,#raw)
    local buf,bits,i=0,0,0
    for j=1,#raw do
      buf=(buf<<8)|raw:byte(j);bits=bits+8
      while bits>=7 do
        bits=bits-7
        send(102+(i&15),buf>>bits)
        i=i+1;buf=buf&((1<<bits)-1)
      end
    end
    if bits>0 then send(102+(i&15),buf<<(7-bits));i=i+1 end
    send(119,i&127)
  end
  local session=checksum(generation..'\0'..show)
  local serial,r,reply,index,nonce=0
  local function prepare_request()
    serial=(serial+1)&0xffffffff
    nonce=session..pack('>I4',serial)
    reply=nil
    r={digits={},count=0,parts={},at=gma.gettime()}
  end
  local function next_part()
    assert(reply,'No reply')
    for group=1,6 do
      local part=reply:sub(index*92+1,(index+1)*92)
      local more=(index+1)*92<#reply
      local header=(not more and 'R' or group==6 and 'M' or '+')..nonce..pack('>I4',index)
      index=index+1
      emit(header..part)
      if not more then prepare_request();break end
    end
  end
  local function receive(n)
    assert(active_mode and generation==_G.TBLINK_BRIDGE_GENERATION and show==gma.show.getvar('SHOWFILE'),'Show changed')
    if n==127 then
      prepare_request()
      emit('h'..nonce);return
    end
    if n==126 then next_part();return end
    if n==125 and r and r.count==0 and #r.parts==0 then
      r=nil;reply=dispatch('S');index=0;next_part();return
    end
    assert(r and n>=0 and n<112 and gma.gettime()-r.at<10,'Invalid MIDI burst')
    local pos=(n>>2)+1
    assert(not r.digits[pos],'Duplicate symbol')
    r.digits[pos]=n&3;r.count=r.count+1
    if r.count<28 then return end
    local block=''
    for i=1,28,4 do
      local d=r.digits
      block=block..byte((d[i]<<6)|(d[i+1]<<4)|(d[i+2]<<2)|d[i+3])
    end
    r.parts[#r.parts+1]=block
    if #r.parts==1 then
      local tag=block:byte()
      if tag==107 then
        r.cached_snapshot=true
        r.size=13
      elseif tag>=38 and tag<=57 then
        r.short_edit=tag
        r.size=20 -- four seven-byte blocks, including CRC and padding
      elseif tag>2 then
        local request
        if tag==78 then
          assert(current and current.reported_steps,'Invalid step')
          request='N'..checksum(current.id..':'..current.reported_steps)
          assert(request:sub(1,3)==block:sub(1,3),'Wrong step')
        elseif tag>=129 and tag<=218 then
          local slot=tag-128
          local state=assert(faders[slot],'Fader not read')
          request='f'..pack('>I2B',state.page,slot)..block:sub(2,3)
        elseif tag>=224 and tag<=229 then
          local page=string.unpack('>I2',block,2)
          request='Wfaders\0'..page..'\0'..(1+(tag-224)*15)
        elseif tag>=232 and tag<=235 then
          local target=(tag&1)*65536+string.unpack('>I2',block,2)
          local ref=''
          if tag>=234 then
            assert(prior and prior.target==target,'Read reference expired')
            ref=prior.tag
          end
          request='R'..checksum(nonce)..pack('>I4',target)..ref
        end
        r=nil
        assert(request and checksum(nonce..request)==block:sub(4),'Request checksum')
        reply=dispatch(request,nonce);index=0
        next_part();return
      end
      if not r.short_edit and not r.cached_snapshot then
        r.size=string.unpack('>I4',block)
        assert(r.size>0 and r.size<=33554560,'Request too large')
      end
    end
    if #r.parts*7<r.size+8 then
      r.count=0;r.digits={};r.at=gma.gettime()
      emit('A'..nonce..pack('>I4',#r.parts));return
    end
    local data,size,tag,cached=cat(r.parts),r.size,r.short_edit,r.cached_snapshot
    r=nil
    local request
    if cached then
      local cache=assert(snapshot_cache,'Snapshot expired')
      assert(cache.show==show and cache.wire,'Snapshot expired')
      request=data:sub(1,17)..pack('>I4',cache.target)..checksum(cache.id)
      assert(checksum(nonce..request)==data:sub(18),'Request checksum')
    elseif tag then
      local count=(tag-38)%5
      assert(data:sub(21+count,24)==string.rep('\0',4-count),'Invalid edit padding')
      local offset,length=string.unpack('>I2B',data,18)
      if tag<=47 then
        local cache=assert(snapshot_cache,'Snapshot expired')
        request=(tag<=42 and 'J' or 'j')..data:sub(2,17)..unhex(cache.id)..pack('>I4I4I4',cache.target,offset,length)..data:sub(21,20+count)
      else
        assert(prior,'Read reference expired')
        request=(tag>=53 and 'd' or 'D')..data:sub(2,17)..prior.tag..
          pack('>I4I4I4',prior.target,offset,length)..data:sub(21,20+count)
      end
      assert(checksum(nonce..request)==data:sub(25),'Request checksum')
    else
      assert(checksum(nonce..data:sub(1,size+4))==data:sub(size+5,size+8),'Request checksum')
      request=expand_request(data:sub(5,size+4))
    end
    reply=dispatch(request,nonce);index=0
    next_part()
  end
  local busy=false
  local function receive_note(n)
    if busy then r=nil;gma.feedback('TBLINK MIDI busy');return end
    busy=true
    local co=coroutine.create(function() receive(n) end)
    local ok,reason
    local deadline=gma.gettime()+0.012
    repeat
      ok,reason=coroutine.resume(co)
      if ok and coroutine.status(co)~='dead' and gma.gettime()>=deadline then
        gma.sleep(0.001);deadline=gma.gettime()+0.012
      end
    until not ok or coroutine.status(co)=='dead'
    busy=false
    if not ok then
      r=nil;reply=nil
      if nonce then emit('E'..nonce..tostring(reason):sub(-90)) end
      gma.feedback('TBLINK MIDI: '..tostring(reason))
    end
  end
  midi_globals.TBLINK_MIDI_RX=receive_note
  return function()
    if midi_globals.TBLINK_MIDI_RX==receive_note then midi_globals.TBLINK_MIDI_RX=nil end
    close_job()
  end
end

local stop_midi
return function()
  if stop_midi then stop_midi();stop_midi=nil;main('network');return end
  assert(not midi_globals.TBLINK_MIDI_RX,'Stop the other MIDI plugin first')
  main('network')
  stop_midi=install_midi()
  gma.feedback('TBLINK MIDI ready')
end
