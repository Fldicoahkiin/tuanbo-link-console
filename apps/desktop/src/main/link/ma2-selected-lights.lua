-- Called with the generated sequence envelope, effect lines and tempo in scope.
local o,p=gma.show.getobj,gma.show.property
local selected=tonumber(gma.show.getvar('SELECTEDFIXTURESCOUNT'))
if requirements and selected==0 then return '0'..string.rep('/0',#requirements) end
assert(selected and selected>0,'请先在实体控台选灯，并确认联动台使用同一控台用户')
local group=9999
while group>0 and o.handle('Group '..group) do group=group-1 end
assert(group>0,'没有可用的临时 Group')
local ref='Group '..group
local folder=gma.show.getvar('PATH')..'/importexport/'
local groupFile=folder..tag..'_order.xml'
local function capture()
  gma.cmd('Store '..ref..' "'..tag..'" /nc')
  local h=assert(o.handle(ref),'选灯未取得')
  assert(o.label(h)==tag,'临时 Group 已变化')
  gma.cmd('Export '..ref..' '..tag..'_order /o')
  local f=assert(io.open(groupFile,'rb'),'选灯导出失败')
  local xml=f:read('*a')
  f:close()
  local nodes={}
  for attrs in xml:gmatch('<Subfixture%s+([^>]+)>') do
    local fixtureId=tonumber(attrs:match('fix_id="(%d+)"'))
    local channelId=tonumber(attrs:match('cha_id="(%d+)"'))
    local isFixture=fixtureId and fixtureId>0
    local id=isFixture and fixtureId or channelId
    assert(id and id>0,'控台选灯记录缺少 Fixture 和 Channel 编号')
    nodes[#nodes+1]={address=(isFixture and 'Fixture ' or 'Channel ')..id,
      xmlId=(isFixture and 'fixture_id="' or 'channel_id="')..id..'"',part=tonumber(attrs:match('sub_index="(%d+)"')) or 1}
  end
  assert(#nodes==selected,'选灯数量已变化，请重新点效果')
  return nodes
end
local ok,nodes=pcall(capture)
local g=o.handle(ref)
if g and o.label(g)==tag then
  gma.cmd('Delete '..ref..' /nc')
  assert(not o.handle(ref),'临时 Group 未释放')
end
os.remove(groupFile)
assert(ok,nodes)
local output={}
local uses={}
if requirements then
  for _,attrs in ipairs(requirements) do for _,attr in ipairs(attrs) do uses[attr]=true end end
end
for _,line in ipairs(lines) do
  uses[line.attr]=true
  local form=assert(o.handle('Form "'..line.form..'"'),'控台缺少曲线 '..line.form)
  line.slot=assert(tonumber(o.number(form)))-1
  if (line.graph or 0)>0 then assert(o.child(form,line.graph),'曲线没有所选的子曲线：'..line.form) end
end
-- A head, master dimmer and colour cells can be separate parts of the same selected fixture.
local fixtures,order={},{}
for _,node in ipairs(nodes) do
  local fixture=fixtures[node.address]
  if not fixture then
    fixture={attributes={}}
    fixtures[node.address]=fixture
    order[#order+1]=fixture
  end
  node.fixture=fixture
  local prefix=node.address..'.'..node.part..' Attribute '
  node.channels={}
  local part=assert(o.handle(node.address..'.'..node.part),'选中的灯具单元已经改变')
  for i=0,o.amount(part)-1 do
    local h=o.child(part,i)
    local attr=p.get(h,'Attribute')
    if uses[attr] then
      node.channels[attr]=h
      fixture.attributes[attr]=true
    end
  end
  if not requirements then
    node.dimmer=not preserve and not uses.DIM and o.handle(prefix..'DIM')
    node.white=uses.COLORRGB1 and not uses.COLORRGB5 and o.handle(prefix..'COLORRGB5')
  end
end
local function supports(fixture,attrs)
  for _,attr in ipairs(attrs) do if not fixture.attributes[attr] then return false end end
  return true
end
if requirements then
  local result={#order}
  for _,attrs in ipairs(requirements) do
    local n=0
    for _,fixture in ipairs(order) do if supports(fixture,attrs) then n=n+1 end end
    result[#result+1]=n
  end
  return table.concat(result,'/')
end
local attrs={}
for _,line in ipairs(lines) do attrs[#attrs+1]=line.attr end
local count=0
for _,fixture in ipairs(order) do
  if supports(fixture,attrs) then count=count+1;fixture.rank=count end
end
assert(count>0,'当前选灯没有同时具备 '..table.concat(attrs,'、')..' 的灯具。请从“当前选灯可用”中选效果。')
local sizes={}
for _,node in ipairs(nodes) do
  if node.fixture.rank then
    node.ranks={}
    for attr in pairs(node.channels) do
      sizes[attr]=(sizes[attr] or 0)+1
      node.ranks[attr]=sizes[attr]
    end
  end
end
if chase then
  for _,line in ipairs(lines) do if line.auto then cycles=cycles/math.max(1,sizes[line.attr]/2);break end end
end

-- Block joins adjacent lamps, Group repeats across the row, Wing folds alternate sections.
local function spread(index,line)
  local units=sizes[line.attr]
  local block=math.max(1,line.blocks or 1)
  local slots=math.ceil(units/block)
  local slot=math.floor((index-1)/block)
  local wings=math.min(slots,math.max(1,line.wings or 1))
  local wing=math.floor(slot*wings/slots)
  local start=math.ceil(wing*slots/wings)
  local length=math.ceil((wing+1)*slots/wings)-start
  local pos=slot-start
  if wing%2==1 then pos=length-1-pos end
  local groups=math.min(length,line.groups or 0)
  if groups>0 then pos=pos%groups;length=groups end
  local step=pos
  if line.order=='outside-in' or line.order=='inside-out' then
    local edge=pos<math.ceil(length/2) and 2*pos or 2*(length-1-pos)+1
    step=line.order=='outside-in' and edge or length-1-edge
  elseif line.order=='odd-return' then
    step=pos%2==0 and math.floor(pos/2) or length-1-math.floor(pos/2)
  end
  local fraction=step/length
  if line.stops then fraction=line.stops[1+math.floor(step*#line.stops/length)] end
  return fraction, pos/math.max(1,length-1),length,wing
end
local function renderLine(node,h,line)
  local phasePos,rampPos,steps,wing=spread(node.ranks[line.attr],line)
  local function thru(a,b) return a+((b or a)-a)*rampPos end
  local lo,hi=thru(line.low,line.lowEnd),thru(line.high,line.highEnd)
  if line.mirror and wing%2==1 then lo,hi=hi,lo end
  if line.mode=='focus' then
    local center=assert(tonumber(p.get(h,'Default')),'无法读取默认位置')
    lo=math.max(0,math.min(100,center+lo));hi=math.max(0,math.min(100,center+hi))
  end
  local relative=line.mode=='relative'
  local data=relative and '' or '<Value>'..((lo+hi)/2)..'</Value>'
  if hi==lo and not relative and line.form~='Stomp' then return data end
  local phase=((line.phase or 0)+phasePos*(line.span or -360))%360
  local width=line.auto and math.min(50,math.max(1,100/steps)) or thru(line.width or 100,line.widthEnd)
  local pwm=({Pwm='User',Chase='Chase',Random='Random'})[line.form]
  local wave=pwm and string.format('pwm_type="%s" attack="%g" decay="%g"',pwm,line.attack or 0,line.decay or 0)
    or string.format('form_index="%d" sub_form_index="%d"',line.slot,line.graph or 0)
  return data..string.format('<EffectFlags absolute_mode="%s" reverse="%s" %s/><EffectRate>%.8f</EffectRate><EffectLow>%.6f</EffectLow><EffectLowPreset/><EffectHigh>%.6f</EffectHigh><EffectHighPreset/><EffectPhase>%.6f</EffectPhase><EffectWidth>%.5f</EffectWidth>',tostring(not relative),tostring(line.reverse or false),wave,cycles*(line.rate or 1),lo,hi,phase,width)
end
for _,node in ipairs(nodes) do
  if node.fixture.rank then
    local sub=node.part>1 and (' subfixture_id="'..node.part..'"') or ''
    local function append(attr,data)
      output[#output+1]='<CueData value_multipart_index="0" effect_multipart_index="0"><Channel '..node.xmlId..sub..' attribute_name="'..attr..'"/>'..data..'</CueData>'
    end
    if node.dimmer then append('DIM','<Value>100</Value>') end
    if node.white then append('COLORRGB5','<Value>0</Value>') end
    for _,line in ipairs(lines) do
      local h=node.channels[line.attr]
      if h then append(line.attr,renderLine(node,h,line)) end
    end
  end
end
local out=assert(io.open(folder..tag..'.xml','wb'))
local written,why=out:write(header,table.concat(output),footer)
local closed=out:close()
assert(written and closed,why or '效果写入失败')
return count..'/'..(#order-count)
