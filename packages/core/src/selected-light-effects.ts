import { effectLineSchema, type EffectLine, type EffectRecipe, type SelectedLightRequest } from '@tb/schema';

function line(attribute: string, form: string, low: number, high: number, options: Partial<EffectLine> = {}) {
  return effectLineSchema.parse({ attribute, form, low, high,
    mode: attribute === 'PAN' || attribute === 'TILT' ? 'focus' : 'absolute', ...options });
}
const dim = (form: string, low = 0, high = 100, options: Partial<EffectLine> = {}) => line('DIM', form, low, high, options);
const pan = (size: number, options: Partial<EffectLine> = {}) => line('PAN', 'Sin', -size, size, options);
const tilt = (size: number, options: Partial<EffectLine> = {}) => line('TILT','Sin',-size,size,options);
type Color = readonly [number,number,number];
const rgb = (from: Color, to: Color, options: Partial<EffectLine> = {}) =>
  from.map((v,i)=>line('COLORRGB'+String(i+1),'Sin',v,to[i]!,options));
const rainbow = () => [0,120,240].map((phase,i)=>line('COLORRGB'+String(i+1),'Sin',0,100,{phase}));
function preset(key:string, name:string, section:string, description:string, beats:number, ...lines:EffectLine[]): EffectRecipe {
  return {key,name,section,description,beats,lines};
}
function captionedPreset(key:string, name:string, section:string, cardHint:string, description:string, beats:number, ...lines:EffectLine[]): EffectRecipe {
  return {...preset(key,name,section,description,beats,...lines),cardHint};
}
const stage='舞台组合', intensity='调光', movement='位置', color='颜色';
const beam='光束灯', snake='响尾蛇', tornado='龙卷风', bar='长条频闪', profile='切割灯';
const zoom = (low: number, high: number, options: Partial<EffectLine> = {}) => line('ZOOM', 'Sin', low, high, options);
const iris = (low: number, high: number, options: Partial<EffectLine> = {}) => line('IRIS', 'Sin', low, high, options);
function performance(use: '副歌'|'炸点', section: string, key: string, name: string, pattern: string,
  description: string, beats: number, ...lines: EffectLine[]): EffectRecipe {
  return { ...preset(key,name,section,description,beats,...lines), performance:{use,pattern} };
}
// Each entry is the beat on which one equally spaced section of the selected row starts.
function beatMap(cycle:number,...starts:number[]) { return starts.map(beat=>beat/cycle); }
// Each RGB channel belongs to one of two independently timed colours.
function crossingColors(beats:number, a:Color, aStarts:number[], aLength:number,
  b:Color, bStarts:number[], bLength:number):EffectLine[] {
  return a.map((value,i)=>line('COLORRGB'+String(i+1),'Pwm',0,value || b[i]!,
    {phaseMap:beatMap(beats,...(value?aStarts:bStarts)),width:100*(value?aLength:bLength)/beats}));
}
const opposingHeads:Partial<EffectLine>={mode:'relative',wings:2,mirrorAxis:true,span:0};
// One entry per stage zone, from left to right. Times and pulse lengths are in beats.
function chase(use: '副歌'|'炸点', key: string, name: string, pattern: string, description: string,
  beats: number, starts: number[], pulse: number, options: Partial<EffectLine> & {interleavedCrossing?:true} = {}):EffectRecipe {
  const {interleavedCrossing,...lineOptions}=options;
  return {...preset(key,name,intensity,description,beats,
    dim('Pwm',use==='副歌'?8:0,100,{phaseMap:beatMap(beats,...starts),width:100*pulse/beats,...lineOptions})),
    performance:{use,pattern,...(interleavedCrossing && {interleavedCrossing})}};
}
// Eight beats, relative to the live focus. Only one DIM envelope can run per fixture.
const phraseMotion = {mode:'relative',span:0} as const;
const phraseWings = {...phraseMotion,wings:2,mirrorAxis:true};
// Hit the middle on beat four, then the outside edges half a beat later.
const phraseFlash = dim('Pwm',36,100,{rate:2,width:6.25,decay:50,phaseMap:beatMap(4,3.5,3,3,3.5)});
const phraseLights = [
  captionedPreset('Phrase_CrossFan','交叉开扇',movement,'先交叉，第五拍开扇，两翼向内接力',
    '从左到右选灯。第一拍两翼交叉，第五拍打开扇面，末尾收回。',8,
    line('PAN','Pwm',12,-12,{...phraseWings,lowEnd:7,highEnd:-7,phase:-45,width:87.5,attack:300/7,decay:150/7}),
    dim('Pwm',34,100,{wings:2,rate:2,width:46,decay:65})),
  captionedPreset('Phrase_Diagonal','斜排对答',movement,'全排平行斜摆，左右半排每两拍对答',
    '从左到右选灯。第一、五拍斜向左，第三、七拍斜向右，每次换边前停一拍。',8,
    pan(8,{...phraseMotion,form:'Pwm',rate:2,phase:-90,width:75,attack:100/3,decay:100/3}),
    dim('Pwm',24,100,{phaseMap:beatMap(4,0,2),rate:2,width:50,decay:30})),
  captionedPreset('Phrase_TwinFan','双扇合拢',movement,'两侧各开一扇，第五拍合拢再展开',
    '从左到右选灯。两把扇面同时向中线收拢，第五拍收紧，后四拍原路打开。',8,
    pan(9,{...phraseWings,lowEnd:1,highEnd:-1,phase:-90}),
    dim('Pwm',32,100,{wings:2,span:360,rate:2,width:46,decay:65})),
];

export const selectedLightEffects: EffectRecipe[] = [
  ...phraseLights,
  chase('副歌','Chorus_CrossLanes','穿心换边','单号往右、双号往左，四步换边','单号从左往右，双号从右往左。两股光在中间擦肩，穿过去后各落在对面。',4,
    [0,3,1,2,2,1,3,0],0.8,{interleavedCrossing:true}),
  chase('副歌','Chorus_GatherHold','合围长音','两边同时往里收，中间多亮两拍','两翼同时起步，层层收向中线。中心保持两拍，等下一句从两边再起。',4,
    [0,0.5,1,1.5],0.4,{wings:2,widthEnd:50}),
  chase('副歌','Chorus_DoubleCourts','双心开合','左半往中间收，右半同时往外开','左半排从两边收向自己的中心，同时右半排从中心向外开，两半排逐拍交换宽窄。',3,
    [0,1,2,2,1,0,2,1,0,0,1,2],0.85),
  chase('副歌','Chorus_MissingDownbeat','空拍剪刀','第一拍不动，第二拍两路交叉','第一拍全排压低。第二拍两翼出发，在半拍内交剪到中段，最后一拍穿到另一侧。',4,
    [1,3,1.5,2,2,1.5,3,1],0.4,{interleavedCrossing:true}),
  chase('副歌','Chorus_ShadowFold','亮墙夹影','整排亮着，两道暗缝往中间走','两道暗缝从亮墙两边逐拍往里扣，靠近中心时合成一块剪影，再一起放亮。',6,
    [0,1,2,3,4,4,3,2,1,0],1.35,{low:94,high:5}),
  chase('副歌','Chorus_OffsetJaws','偏锋会师','左侧先走两步，右侧追到中间','左侧先走两步，右侧才从外沿切入。两翼最后同时贴住中线，再留半拍低光。',4,
    [0,1,2,3,3,2.5,2.25,2],0.5),
  chase('副歌','Chorus_ThreeFolds','折扇三连','每六灯一组，一拍从外到内亮三层','每六盏灯组成一扇，多扇同时从两端往里合。一拍走外、中、内三层，下一拍再开。',1,
    [0,1/3,2/3,2/3,1/3,0],0.27,{groups:6}),
  chase('副歌','Chorus_OverlapRelay','叠浪换手','左边先往中间铺，右边接着往中间走','亮头由左端往中央走，前一层多留一拍。右端抢在左尾熄灭前起步，倒着把光送回中央。',8,
    [0,1,2,3,6,5,4,3.5],1.5,{decay:28}),

  chase('炸点','Hit_CrossCut','交锋断电','两头隔灯穿到对面，后两拍全黑','两端同响，两股亮头隔灯穿过对方，在对面边缘各打一记短音，后半圈全黑。',4,
    [0,1.75,0.25,1,0.5,0.75,0.75,0.5,1,0.25,1.75,0],0.18,{interleavedCrossing:true}),
  chase('炸点','Hit_SealedCentre','中门落锁','两头闪、内圈闪，中间最后亮一拍','两端同时敲下，两层内圈紧跟，中间一对最后合上并拖足一拍。',3,
    [0,0.25,0.5,1],0.18,{wings:2,widthEnd:100/3}),
  chase('炸点','Hit_FalseCentre','假合真开','从两边冲到中间，再往两旁弹一下','边缘先响，亮头逼近中线。中间碰一下，最后两点跨回两侧的空位，一下弹开。',2,
    [0,1.25,0.5,0.75,0.75,0.5,1.25,0],0.19),
  chase('炸点','Hit_SideFeint','左晃右刺','左边闪一下，右边连闪三下往里走','左端虚晃一下，空半拍，右端连打三个三连音向中间逼近，最后压住中线。',3,
    [0,0,2,2,1+2/3,1+1/3,1],0.25),
  chase('炸点','Hit_TwinVise','四角夹钳','左右各一排，各自从两头夹到中间','横排截成左右两段，四个端点同时落下，半拍后夹进两段内侧，下一拍两处中心同时收口。',2,
    [0,0.5,1,1,0.5,0,0,0.5,1,1,0.5,0],0.23),
  chase('炸点','Hit_ShutterCollapse','黑幕收口','全排亮，两边先灭，最后只剩中间','全排先亮，两边很快落黑，亮窗一层层缩窄，剩中线撑到末拍再断。',4,
    [0,0,0,0],0.25,{wings:2,widthEnd:75}),
  chase('炸点','Hit_BrokenCross','错拍过线','左右差半拍，隔灯穿过去再停','左边先冲，右边迟半拍。两路一路隔灯向对侧穿，六记短音交替落下，最后一拍留黑。',4,
    [0,2.5,1,1.5,2,0.5],0.26,{interleavedCrossing:true}),
  chase('炸点','Hit_IslandClap','空心对拍','中间先闪，两头应一下，再往里补一下','中线先砸一记，外沿隔一拍应声，两边在内侧各落一记，中线留黑。',3,
    [1,1.75,0,0,1.75,1],0.33),

  performance('副歌',intensity,'Chorus_ClaveBanks','三岸切分','左边亮、右边亮、中间最后亮','横排分三段，左、右、中按三个、三个、两个八分音符的间隔接棒。',4,
    dim('Pwm',10,100,{phaseMap:beatMap(4,0,3,1.5),width:21,decay:32})),
  performance('副歌',intensity,'Chorus_SixLaces','六步系扣','最左、最右轮流亮，六步收到中间','从最左、最右开始，每拍换一束，左右交替向内扣；第六拍在中线合上。',6,
    dim('Ramp Minus',6,100,{phaseMap:beatMap(6,0,2,4,5,3,1)})),
  performance('副歌',color,'Chorus_Counterflow','双色逆流','亮处往右跑，金色带往左走','金色在深蓝底上向左倒流，亮度波峰每四拍向右穿过一次，两道浪在中途相遇。',4,
    dim('Sin',20,100),...rgb([3,12,75],[100,64,9],{form:'Pwm',reverse:true,width:32})),
  performance('副歌',intensity,'Chorus_LongShort','两长一短','三列轮流亮，第一列最长、第三列最短','每三列一组。第一列占两拍，第二列接一拍多，最后一列只点半拍，留半拍回头。',5,
    dim('Pwm',8,100,{groups:3,phaseMap:beatMap(5,0,2,4),width:40,widthEnd:10})),
  performance('副歌',movement,'Chorus_SplitTide','中线分潮','中间先亮，两侧分层往外推','中线先起，两翼隔一拍跟上，再隔半拍连续推到外沿。光束亮起时向两侧张开。',4,
    dim('Pwm',12,98,{phaseMap:beatMap(4,2,1.5,1,0,0,1,1.5,2),width:29,decay:35}),pan(10,{wings:2,mirrorAxis:true,mode:'relative'})),
  performance('副歌',intensity,'Chorus_FiveTeeth','五齿错步','五列往右亮，第三和第五列晚半拍','五列成组向右接力。第三列和第五列各推迟半拍，窄亮口把两个切分留出来。',5,
    dim('Pwm',5,100,{groups:5,phaseMap:beatMap(5,0,1,2.5,3,4.5),width:9})),
  performance('副歌',color,'Chorus_Hurdles','隔门跳格','每两灯一组，按一、三、二、四跳亮','相邻两灯组成一门。先亮第一、第三门，再回补第二、第四门，青白在紫色底光上跳格。',4,
    ...rgb([26,2,46],[35,98,87],{form:'Pwm',blocks:2,groups:4,phaseMap:beatMap(4,0,2,1,3),width:24})),
  performance('副歌',movement,'Chorus_DoublePendulum','慢摆快踏','整排慢慢横摆，单号双号交替闪','全排用八拍完成一次横摆，单双两排用快四倍的亮度节奏交替踏点。',8,
    pan(14,{span:0,mode:'relative'}),dim('Pwm',16,96,{groups:2,rate:4,width:34,decay:20})),
  performance('副歌',intensity,'Chorus_BackCurtain','倒卷长帘','从右往左亮，越往左亮得越久','右端先闪一个窄口，同一列光向左传递时亮窗逐段加长，最后在左端停成一片。',8,
    dim('Pwm',15,98,{phaseMap:beatMap(8,6,5,4,3,2,1,0),width:23,widthEnd:4,attack:18})),
  performance('副歌',movement,'Chorus_LiftPairs','双梯错层','两灯一对，一对抬起、另一对落下','每两灯结对，相邻两对向相反高度摆动。三拍里前两拍交接亮区，第三拍让光束回位。',3,
    dim('Pwm',18,100,{blocks:2,groups:2,phaseMap:beatMap(3,0,1),width:32}),tilt(12,{blocks:2,groups:2,mode:'relative',phase:90})),
  performance('副歌',color,'Chorus_DiagonalEcho','斜线追影','三道亮光往右走，红尾晚一拍','三道亮峰沿整排平行向右走，珊瑚色尾比亮峰晚一拍，暗处仍看得见青色底。',6,
    dim('Bump',19,100,{span:-1080}),...rgb([0,30,35],[100,19,9],{form:'Bump',span:-1080,phase:-60})),
  performance('副歌',intensity,'Chorus_ShadowGate','暗门轮转','左半先压暗，右边两块再依次压暗','整排铺亮。前半圈左半排一起压暗，后半圈右端两块暗门先后落下，接回左边。',4,
    dim('Pwm',94,6,{phaseMap:beatMap(4,0,0,3,2),width:38,widthEnd:16})),

  performance('炸点',intensity,'Hit_Brackets','括号重锤','两头先闪，第三拍中间再闪','两端同时短亮，空出中间一拍，再让中线落第二记重锤。',4,
    dim('Pwm',0,100,{phaseMap:beatMap(4,0,2,2,0),width:13})),
  performance('炸点',intensity,'Hit_BrakeRun','逆向加速','从右往左闪，间隔一拍、半拍、四分之一拍','右端打头，相隔一拍、半拍、四分之一拍连续向左追，第四束落下就收。',2,
    dim('Pwm',0,100,{phaseMap:beatMap(2,1.75,1.5,1,0),width:8})),
  performance('炸点',color,'Hit_TriFlam','三角碎击','第一拍左中右各闪一次，后三拍全黑','三块连续光区在第一拍内各打一次，冷白短切蓝底，后三拍全暗。',4,
    dim('Pwm',0,100,{phaseMap:beatMap(4,0,1/3,2/3),width:6}),...rgb([22,47,100],[85,94,100],{span:0})),
  performance('炸点',intensity,'Hit_BlackSweep','黑浪截断','同时亮，左边先灭、右边最后灭','起拍整排齐亮，左侧只留四分之一拍，右侧延长到一拍半；熄灯边缘一口气扫到右端。',2,
    dim('Pwm',0,100,{span:0,width:12.5,widthEnd:75})),
  performance('炸点',movement,'Hit_LowBounce','落地反弹','两头先亮，半拍后里面两束接亮','外侧先亮，半拍后内侧补亮，两组在相反的俯仰相位起落。',2,
    dim('Pwm',0,100,{phaseMap:beatMap(2,0,0.5,0.5,0),width:18}),tilt(12,{phaseMap:beatMap(2,0,1,1,0),mode:'relative',phase:90})),
  performance('炸点',intensity,'Hit_Stitch','拆线急停','单号向右扫，双号向左补，扫完留黑','单号一路快扫，双号倒序追上。两程压在前两拍，跨过中线后整排留黑。',4,
    dim('Pwm',0,100,{order:'odd-return',span:-180,width:5,decay:18})),
  performance('炸点',color,'Hit_AmberFan','琥珀开扇','中间先亮金色，再向两边弹出红光','第一拍从中心向两端跳出三层光，中心先亮琥珀，外圈偏红；最后半拍留黑。',2,
    dim('Pwm',0,100,{phaseMap:beatMap(2,1,0.5,0,0,0.5,1),width:18}),...rgb([100,3,1],[100,62,5],{form:'Pwm',span:0,width:32})),
  performance('炸点',intensity,'Hit_TwoDoors','错门回击','左半亮半拍，右半晚一拍半闪一下','左半排在重拍亮半拍，右半排等一拍半再回一记短击，随后留黑。',3,
    dim('Pwm',0,100,{phaseMap:beatMap(3,0,1.5),width:16.67,widthEnd:8.33})),
  performance('炸点',movement,'Hit_IrisKick','针眼扩圈','原地闪两次，第二下光斑更大','同一排在第一、第三拍各亮一次，光圈一圈只展开一次，两次重音的光斑大小明显不同。',4,
    dim('Pwm',0,100,{span:0,width:18,rate:2}),zoom(8,68,{span:0,form:'Ramp Plus'})),
  performance('炸点',intensity,'Hit_FourCorners','四角倒数','左边起，接右边、右内，最后左内','舞台分四块，左外、右外、右内每半拍打一声，最后隔一整拍由左内收尾。',4,
    dim('Pwm',0,100,{phaseMap:beatMap(4,0,2,1,0.5),width:9,decay:25})),
  performance('炸点',intensity,'Hit_Suction','双边吸入','两头同时亮，一拍内收到中间就灭','外沿起亮，向内每隔八分之一拍推进一层。中央合拢后留下半拍暗场。',1,
    dim('Pwm',0,100,{phaseMap:beatMap(1,0,0.125,0.25,0.375,0.375,0.25,0.125,0),width:12})),
  performance('炸点',intensity,'Hit_Afterbeat','反拍跳岛','先空半拍，再按中、右、左闪','先空半拍，第二块先跳，再到最右和最左。三块余光依次衰减，给下句留出整拍。',4,
    dim('Pwm',0,100,{phaseMap:beatMap(4,2.5,0.5,1.5),width:12,decay:75})),

  performance('副歌',beam,'Beam_CrossBlades','交叉双刃','两边往中间追，灯头朝相反方向摆','左右半排各跑一条窄光，亮头相遇时两侧光束向反方向摆开。',4,
    dim('Pwm',7,100,{wings:2,width:28}),pan(8,{mode:'relative',wings:2,mirrorAxis:true,phase:90})),
  performance('副歌',beam,'Beam_Stair','四阶抬梁','四组轮流抬头，每拍亮下一组','每四束分四组。每拍抬亮一组，前一组回落时下一组刚好接上。',4,
    dim('Ramp Minus',14,98,{groups:4}),tilt(5,{mode:'relative',groups:4,phase:65})),
  performance('副歌',beam,'Beam_Aisle','亮墙开巷','整排亮着，两条暗带从中间往外走','整排留亮，两侧从中央向边缘同步滑出宽暗带，人站在亮暗分界处也能读出层次。',8,
    dim('Pwm',91,8,{wings:2,span:360,width:36}),pan(2,{mode:'relative',wings:2,span:360,mirrorAxis:true})),
  performance('炸点',beam,'Beam_Fuse','引线爆开','第一拍扫完整排，后面全黑','第一拍内让亮头掠过整排，扫到排尾即收黑，给下一句人声留空。',4,
    dim('Pwm',0,100,{span:-68,width:7,decay:10})),
  performance('炸点',beam,'Beam_DoubleKnock','左右双敲','单号先闪，双号接闪，然后留黑','单号先砸一击，半拍后双号补一击，余下拍子全暗。',4,
    dim('Pwm',0,100,{groups:2,span:-90,width:8}),tilt(3,{mode:'relative',groups:2,span:-90,phase:90})),
  performance('炸点',beam,'Beam_TopCut','顶光断拍','整排亮半拍就灭，灯头在暗处回摆','整排同时亮半拍后切黑，余下一拍半保持全黑，灯头继续回摆。',2,
    dim('Pwm',0,100,{span:0,width:25}),tilt(7,{mode:'relative',span:0,phase:90})),

  performance('副歌',snake,'Snake_LimeRail','青柠穿紫','紫光铺底，一条绿线从左穿到右','一条青柠色的窄线穿过紫底，像素按舞台从左到右的顺序选。',4,
    ...rgb([35,1,54],[46,100,5],{form:'Pwm',width:19}),dim('Pwm',54,98,{width:19})),
  performance('副歌',snake,'Snake_Foil','金鳞翻面','三灯一组，蓝块和金块轮流换色','每三格并成一片，两片交替在蓝和金之间翻色，像整排鳞片翻面。',4,
    ...rgb([2,14,58],[100,65,9],{form:'Pwm',blocks:3,groups:2,width:50})),
  performance('副歌',snake,'Snake_PinkRipples','玫红双浪','两道粉色亮头同向跑，后面慢慢暗','两道玫红波峰沿深蓝底向同一侧滚动，峰后缓慢褪色。',8,
    ...rgb([1,3,32],[100,7,42],{form:'Ramp Minus',span:-720})),
  performance('炸点',snake,'Snake_SplitSpark','中缝爆芯','中间闪一下，青白光向两边散开','两翼同时从中央把青白亮点抛向两端，第一拍过去就收黑。',4,
    dim('Pwm',0,100,{wings:2,span:70,phase:-70,width:8}),...rgb([44,90,100],[44,90,100])),
  performance('炸点',snake,'Snake_FlipFlam','粉青错击','单号先闪，双号换色再闪一下','相邻像素分两组，粉色先击、青色接答。两组都在前两拍内退黑。',4,
    dim('Pwm',0,100,{groups:2,span:-150,width:12}),...rgb([100,7,46],[2,100,93],{form:'Pwm',groups:2,width:50,phase:180})),
  performance('炸点',snake,'Snake_FlashTail','白头红尾','整排先闪白，随后红光原地渐灭','整条在重拍齐亮，白头很短，暗红余光在同一位置退下，适合接切镜。',2,
    dim('Ramp Minus',0,100,{span:0}),...rgb([90,4,2],[100,95,84],{form:'Pwm',span:0,width:15})),

  performance('副歌',tornado,'Tornado_OrbitTail','五瓣流火','每五灯转一圈，金色亮头拖着红尾','逐组按五头选灯。每组沿五头走一圈，金色峰头后留红尾，全程有底色。',5,
    ...rgb([34,1,0],[100,76,7],{form:'Ramp Minus',groups:5}),dim('Ramp Minus',18,100,{groups:5})),
  performance('副歌',tornado,'Tornado_FiveThree','三轮轮唱','五灯一起亮，三组轮流接下一拍','每五头合成一轮，三轮逐拍交班。一轮亮时其余两轮保留底光。',3,
    dim('Pwm',12,98,{blocks:5,groups:3,width:33}),tilt(3,{mode:'relative',blocks:5,groups:3,phase:80})),
  performance('副歌',tornado,'Tornado_Beacon','轮芯递光','每五灯从中间往外跳出青色','每组五头由中心起步，左右交替把青色亮头交给下一头，后面留下靛蓝底。',5,
    ...rgb([12,2,38],[3,94,91],{form:'Pwm',groups:5,order:'inside-out',width:23})),
  performance('炸点',tornado,'Tornado_Pinwheel','五连爆花','五灯在第一拍依次闪完，然后全黑','每组五头在第一拍密集接力，最后一头落下后整组留黑。',4,
    dim('Pwm',0,100,{groups:5,span:-78,width:8})),
  performance('炸点',tornado,'Tornado_RimHit','外圈夹击','每五灯从两边轮流闪到中间','每组由左右外头交替往中心短打，五头收在同一个中心点后熄灭。',4,
    dim('Pwm',0,96,{groups:5,order:'outside-in',span:-135,width:8}),pan(4,{mode:'relative',groups:5,order:'outside-in',span:-135})),
  performance('炸点',tornado,'Tornado_WheelStamp','整轮顿挫','五灯同时亮，隔壁五灯接着闪','五头同亮构成一整个光团，两轮一前一后砸下，余下时间收黑。',4,
    dim('Pwm',0,100,{blocks:5,groups:2,span:-180,width:14})),

  performance('副歌',bar,'Bar_ZipperWall','拉链亮墙','两灯一块，同时从两边向中间跑','两格并成一块，两侧宽亮块同时向中间跑。单色条也能用。',4,
    dim('Pwm',6,94,{blocks:2,wings:2,width:42})),
  performance('副歌',bar,'Bar_Saw','锯齿输送带','三条亮边一起往右走，身后渐暗','三条亮边在灯条上同向移动，每条后面都是渐暗的斜坡。',4,
    dim('Ramp Minus',9,97,{span:-1080})),
  performance('副歌',bar,'Bar_Interlock','橙蓝插齿','橙色隔格向右，再沿空格往回走','橙色像素隔格向前，再沿另一组像素折返，蓝底持续铺满灯条。',8,
    ...rgb([1,12,72],[100,33,2],{form:'Pwm',order:'odd-return',width:32})),
  performance('炸点',bar,'Bar_Shutter','半墙错闸','四灯一起亮，下一组接闪后全黑','四格组成一扇闸，奇数闸先开，偶数闸隔半拍再开，两击后同时留黑。',4,
    dim('Pwm',0,98,{blocks:4,groups:2,span:-90,width:10})),
  performance('炸点',bar,'Bar_Squeeze','黑墙夹缝','两头亮缝往中间合，合上就灭','亮缝从两端同步切到中间，碰头就熄；两拍为一轮。',2,
    dim('Pwm',0,100,{wings:2,span:-150,width:13})),
  performance('炸点',bar,'Bar_LastFrame','末拍白切','前三拍全黑，第四拍亮半拍','前三拍保持黑，第四拍整条齐亮半拍，随后硬切回黑。适合副歌前的最后一小节。',4,
    dim('Pwm',0,100,{span:0,phase:-270,width:12.5})),

  performance('副歌',profile,'Profile_Columns','光柱接唱','每两灯轮流变亮，亮起时光斑变宽','两盏并排接力，亮处光斑一起放大，上一对回落后仍留人物底光。',8,
    dim('Sin',26,93,{blocks:2}),zoom(14,50,{blocks:2})),
  performance('副歌',profile,'Profile_Sidechain','剪影反拍','每两拍换一组压暗，其余灯保持亮','每两拍换一次暗位，整排人物轮廓还在。四组暗位在八拍内逐组传递。',8,
    dim('Pwm',92,26,{groups:4,width:23}),iris(14,39,{groups:4,phase:90})),
  performance('副歌',profile,'Profile_Overpass','高低双桥','两边往中间亮，轮到的灯跟着抬头','两翼亮峰相向走，亮到哪一束，哪一束沿原指向轻轻抬头。',8,
    dim('Bump',22,95,{wings:2}),tilt(4,{mode:'relative',wings:2,phase:75})),
  performance('炸点',profile,'Profile_CentrePunch','中心重锤','中间先亮，两边接着往外弹开','先亮中央光斑，再左右快速向外点开，后半小节压回轮廓光。',4,
    dim('Pwm',11,100,{order:'inside-out',span:-136,width:11})),
  performance('炸点',profile,'Profile_SnapIris','光圈切口','整排亮半拍，光斑在亮时张开','全排重拍齐亮半拍，光圈由小渐大，在亮窗结束时切回低光。',4,
    dim('Pwm',8,100,{span:0,width:12.5}),iris(9,57,{form:'Ramp Plus',span:0,rate:2})),
  performance('炸点',profile,'Profile_Echo','双人回声','一组先亮，另一组晚一拍亮','两盏成对。第一对短亮，第二对晚一拍补亮，之后留出两拍以上的低光。',4,
    dim('Pwm',12,98,{blocks:2,groups:2,span:-180,width:13}),zoom(16,36,{blocks:2,groups:2,span:-180,phase:70})),

  captionedPreset('Col_Crossing','红蓝穿场',color,'红往右、蓝往左，中间碰紫后换边','红蓝从两端同时出发，每拍换一段，在中线叠成紫色后各自继续到对面。',5,
    ...crossingColors(5,[100,0,0],[0,1,2,3,4],0.9,[0,0,100],[4,3,2,1,0],0.9)),
  captionedPreset('Col_Overtake','金慢蓝快',color,'金色先走，蓝色晚两拍反穿','金带从左端慢推并拖长尾，蓝点等两拍才从右端连跳五步，在金带还没走完时抵达左端。',8,
    ...crossingColors(8,[96,50,0],[0,1.5,3,4.5,6],1.8,[0,0,100],[4,3.5,3,2.5,2],0.38)),
  captionedPreset('Col_ExchangeRings','内外换色',color,'绿从中间向外，粉从两端向内','同时点亮中间的绿色和两端的粉色，每半拍各过一层。两色交会后一边留在边缘，一边留在中心。',3,
    ...crossingColors(3,[0,92,0],[1.5,1,0.5,0,0.5,1,1.5],0.65,[94,0,58],[0,0.5,1,1.5,1,0.5,0],1)),
  captionedPreset('Col_TwoCourts','双场对穿',color,'左右各分一场，两组红青同时穿过','横排分成左右两场。每场红从左往右，青从右往左，三个落点逐拍换位。',3,
    ...crossingColors(3,[98,0,0],[0,1,2,0,1,2],0.88,[0,80,88],[2,1,0,2,1,0],0.88)),
  captionedPreset('Col_StepReply','隔格接色',color,'红跳单格，蓝倒走双格，再交换','横排分六格。红依次走一、三、五，蓝晚半拍倒走六、四、二；后三拍互换路线返回。',6,
    ...crossingColors(6,[100,0,0],[0,5,1,4,2,3],0.65,[0,0,100],[5.5,2.5,4.5,1.5,3.5,0.5],0.42)),
  captionedPreset('Col_ClapReturn','中线传色',color,'红从两边合上，蓝从中间分开','前两拍两侧的红光分层合向中央；第三拍蓝光从中间接棒，沿刚走过的层次向外分开。',4,
    ...crossingColors(4,[95,0,0],[0,0.5,1,0.5,0],0.7,[0,12,100],[3,2.5,2,2.5,3],0.65)),
  captionedPreset('Col_BanksOverlap','叠色换岸',color,'橙从左逐块铺满，蓝从右逐块盖上','四块橙色逐拍往右铺，两拍后蓝色从右往左盖上来；两色同时亮的块会变浅。',8,
    ...crossingColors(8,[95,34,0],[0,1,2,3],3,[0,0,96],[5,4,3,2],2)),
  captionedPreset('Col_OffbeatFork','紫绿错拍',color,'紫先分两路，绿在后半拍追进来','紫色从两处向外推开。绿色等半拍，从两侧空隙反向推进，最后半拍留暗。',4,
    ...crossingColors(4,[90,0,76],[1,0,1,2,1,0,1],0.42,[0,96,0],[0.5,1.5,2.5,1.5,2.5,1.5,0.5],0.48)),

  captionedPreset('Pos_CrossRelease','交叉散开',movement,'两边向内交叉，换边后再拉开','两翼从外侧出发，用两拍摆到对面，两束越过中线。后两拍反向拉回，各自回到外侧。',4,
    pan(26,{...opposingHeads,form:'Ramp 50'})),
  captionedPreset('Pos_OverUnder','高低错身',movement,'左束抬高、右束压低，错身再分开','两翼向对面摆动，过中线时一高一低；回程时高低交换。',8,
    pan(24,{...opposingHeads,form:'Ramp 50'}),tilt(13,{...opposingHeads})),
  captionedPreset('Pos_LatchCross','交叉定格',movement,'一拍合拢，交叉停两拍，再退开','两翼快速滑到对面，在交叉位置停留，随后向外滑开，余下时间停在外侧。',6,
    pan(25,{...opposingHeads,form:'Pwm',width:66.67,attack:25,decay:25})),
  captionedPreset('Pos_PairScissors','隔灯剪刀',movement,'相邻两灯成对，一对一对剪开','每两盏互为一对，方向相反。相邻的灯束交叉、换边、退回，同一排能看见多把小剪刀。',3,
    pan(12,{mode:'relative',form:'Sin',groups:2,phase:-90})),
  captionedPreset('Pos_LateWing','左过右追',movement,'左翼先过线，右翼晚一拍跟上','左翼先从外侧摆向对面，右翼晚一拍才迎上；两翼也按这个次序先后退回。',6,
    line('PAN','Ramp 50',-23,23,{mode:'relative',phaseMap:beatMap(6,0,1),lowEnd:23,highEnd:-23})),
  captionedPreset('Pos_DoubleScissor','一抬两剪',movement,'灯头慢抬慢落，同时交叉两次','六拍里两翼一起慢慢抬高再落下，同时横向来回剪两次，第二次交叉发生在不同高度。',6,
    pan(23,{...opposingHeads,rate:2,phase:-90}),tilt(12,{mode:'relative',form:'Ramp 50',span:0})),
  captionedPreset('Pos_SplitAtTop','高处分叉',movement,'并排抬起，顶点向外分，低处再合','两翼从接近中线的位置一起抬高，接近最高处向外打开，落下时重新向中间靠拢。',8,
    line('PAN','Pwm',13,-21,{...opposingHeads,phase:-135,width:37.5,attack:28,decay:45}),
    tilt(15,{mode:'relative',span:0,form:'Ramp 50'})),
  captionedPreset('Pos_StaggeredFan','分层穿扇',movement,'两边先交叉，内侧逐层跟上','两边最外侧的灯先交叉。其余灯从外到内依次跟过去，再沿相同次序逐层退回。',8,
    pan(25,{...opposingHeads,form:'Ramp 50',span:-135,phaseMap:[0,0.25,0.5,0.75]})),

  captionedPreset('Dim_VocalPocket','半拍让词',intensity,'亮底 · 反拍短暂压暗','整排保持亮底。第一、第三拍的后半拍一起压低，再回到亮底，给人声留出两个切口。',4,
    dim('Pwm',86,12,{span:0,rate:2,phase:-90,width:23})),
  captionedPreset('Dim_PairSustain','一击两尾',intensity,'同时起亮 · 单号长留','相邻两灯同时起亮，双号只亮半拍，单号一直撑到第三拍，尾段一齐回低。',4,
    dim('Pwm',8,96,{span:0,groups:2,width:75,widthEnd:12.5})),
  captionedPreset('Dim_BreathBanks','三岸换气',intensity,'左中右三段 · 错峰呼吸','将横排分成三段，左、中、右各隔两拍抵达亮峰。上一段回落时，下一段慢慢托起。',6,
    dim('Ramp 50',18,96,{phase:180,phaseMap:beatMap(6,0,2,4)})),
  captionedPreset('Dim_OpposedFade','跷板明暗',intensity,'两侧对跷 · 中线恒亮','左右相邻的亮度变化逐渐减弱到中线。左侧推亮时右侧压暗，四拍后两侧交换。',8,
    dim('Sin',8,96,{span:0,wings:2,mirrorAxis:true,lowEnd:52,highEnd:52})),

  captionedPreset('Shape_RibSwap','宽窄翻面','光束塑形','单双束宽窄互换','单号撑开时双号保持细束，下一拍整排翻面。只动变焦，适合已经调好的颜色和指向。',2,
    zoom(9,76,{form:'Pwm',groups:2,width:50})),
  captionedPreset('Shape_EdgeBellows','风箱折面','光束塑形','边缘变宽 · 中线收细','从两端到中线逐步倒转变焦幅度。两翼的光斑越张越宽时，中央恰好收到最细。',8,
    zoom(10,78,{form:'Ramp 50',span:0,wings:2,lowEnd:78,highEnd:10})),
  captionedPreset('Shape_FrostWindow','雾幕开窗','光束塑形','柔光铺底 · 硬边逐对穿行','整排先铺柔光，每两灯一组依次撤掉雾化，清晰的光斑像窗口一样移过灯排。',6,
    line('FROST','Pwm',78,0,{blocks:2,width:24,attack:12,decay:35})),
  captionedPreset('Shape_IrisAnswer','双圈答句','光束塑形','左半圈先缩 · 右半晚两拍','左右两半排各用半拍缩一次光圈，右半比左半晚两拍，余下时间恢复原来的大光斑。',4,
    iris(16,82,{form:'Pwm',phaseMap:beatMap(4,0,2),width:12.5})),

  captionedPreset('Stage_CentreFrame','留人开幕',stage,'中线常亮 · 两翼向外揭幕','中央保持人物亮度和指向，两边从内扣摆到外展，外展时逐渐变亮。适合领舞出场。',8,
    pan(16,{form:'Ramp 50',mode:'relative',span:0,wings:2,mirrorAxis:true,lowEnd:0,highEnd:0}),
    dim('Ramp 50',16,95,{span:0,wings:2,lowEnd:76,highEnd:76,phase:180})),
  captionedPreset('Stage_StepSilhouette','剪影阶梯',stage,'三组抬高 · 逐组短亮','横排每三盏一组。三列依次抬到高位，停在高位时短亮，回程只留剪影。',3,
    tilt(10,{form:'Pwm',mode:'relative',groups:3,width:45}),dim('Pwm',9,96,{groups:3,width:23,phase:-15})),
  captionedPreset('Stage_ColourShutter','半场换景',stage,'两侧轮流暗场换色','左右半排轮流收暗。在各自的暗窗中换到暖白，重新亮起后缓落回蓝色。',8,
    dim('Pwm',94,4,{phaseMap:beatMap(8,0,4),width:20}),
    ...rgb([100,74,40],[9,22,78],{form:'Ramp Plus',phaseMap:beatMap(8,0,4),phase:-36})),
  captionedPreset('Stage_WideLanding','宽束落地',stage,'先抬细束 · 后落宽光','整排一起从低位抬升，抬高时收成细束。回落时光斑渐宽，两端先亮起来迎下一句。',6,
    tilt(10,{form:'Ramp 50',mode:'relative',span:0}),zoom(74,9,{form:'Ramp 50',span:0}),
    dim('Sin',28,94,{wings:2,span:-100,phase:90})),

  captionedPreset('Chase_StackCut','逐层齐收',intensity,'四列叠亮 · 同时收黑','每四灯为一组，四列逐拍加入，先亮的一直托住；第四拍后半拍四列一齐熄灭。',4,
    dim('Pwm',0,100,{groups:4,width:87.5,widthEnd:12.5})),
  captionedPreset('Chase_SkipSix','六格跳石',intensity,'一四、二五、三六','六盏为一组，按一、四、二、五、三、六跳格，踏在每个八分音符上。',3,
    dim('Pwm',6,100,{groups:6,phaseMap:beatMap(3,0,1,2,0.5,1.5,2.5),width:12})),
  captionedPreset('Col_SplitInk','半场浸染',color,'左半慢染 · 右半后答','两半排错开半圈，从靛蓝逐渐染成浅金，到顶后回蓝。适合长音和间奏。',8,
    ...rgb([9,10,60],[100,73,28],{form:'Ramp Plus',phaseMap:beatMap(8,0,4)})),
  captionedPreset('Col_FourStamps','四色盖章',color,'红黄绿蓝 · 四列换位','四列依次轮换红、黄、绿、蓝，红绿两路叠出黄块。每拍整组色块挪一列。',4,
    line('COLORRGB1','Pwm',0,94,{groups:4,width:50}),line('COLORRGB2','Pwm',0,82,{groups:4,width:50,phase:-90}),
    line('COLORRGB3','Pwm',0,100,{groups:4,width:25,phase:-270})),
  captionedPreset('Pos_LowTraverse','低走高回',movement,'低位横扫 · 高位折返','灯头在低位用两拍横扫过去，抬到高位后沿反方向扫回，四拍闭合。',4,
    pan(12,{form:'Ramp 50',mode:'relative',span:0}),tilt(6,{form:'Pwm',mode:'relative',span:0,phase:180,width:50})),
  captionedPreset('Pos_ThreeHinges','三折扇骨',movement,'三列错拍 · 逐列折扇','每三盏为一组。第一、第二、第三列逐拍横摆到侧面，再先后折回原位。',6,
    line('PAN','Pwm',0,15,{mode:'relative',groups:3,span:-180,width:50})),

  preset('Beam_Relay','隔灯折返',beam,'从左到右选灯。单号束一路追到排尾，双号束接棒跑回来。只动亮度，一圈时长随灯数变化。',4,
    dim('Pwm',4,100,{order:'odd-return',autoWidth:true})),
  preset('Beam_CentreCut','左右抢拍',beam,'适合副歌切入。两端轮流向中间点亮，留在原位的窄束像两队在抢同一拍。',4,
    dim('Pwm',2,100,{order:'outside-in',width:16,decay:16}),tilt(2,{mode:'relative',order:'outside-in',phase:90})),
  preset('Beam_GlowTrain','长尾列车',beam,'一束先亮、相邻几束依次退暗。慢主歌可以只靠亮度做出整排流动的尾光。',8,
    dim('Ramp Minus',3,94,{blocks:2}),pan(2,{mode:'relative',blocks:2,phase:90})),
  preset('Beam_TripleTrack','三轨横穿',beam,'整排保持原指向，三道短亮窗同时沿灯排横穿；适合鼓和贝斯一起进。',4,
    dim('Pwm',6,98,{span:-1080,width:27,attack:6,decay:24})),
  preset('Beam_SplitLift','中开挑束',beam,'从中间第一束起，左右交替往外送。亮到哪一束，哪一束轻轻上挑。',8,
    dim('Bump',5,98,{order:'inside-out'}),tilt(5,{mode:'relative',order:'inside-out',phase:45})),
  preset('Beam_PairedGate','双束切门',beam,'每两束并肩，四队轮流接拍。接棒的两束向侧面轻扫，适合四拍齐舞。',4,
    dim('Pwm',7,100,{blocks:2,groups:4,width:25}),pan(4,{mode:'relative',blocks:2,groups:4,phase:90})),
  preset('Beam_BlackRunner','暗线穿光',beam,'先铺亮整排，再让一道窄暗缝穿过亮墙。适合副歌持续段，只改亮度。',8,
    dim('Pwm',95,12,{width:18,attack:10,decay:18})),

  preset('Snake_NeonLoop','霓虹折返',snake,'按像素顺序选灯。湖蓝底上跑一条桃红亮头，跳过一格向前，再从空格里返回。',4,
    ...rgb([1,18,35],[98,5,43],{form:'Pwm',order:'odd-return',width:20,decay:22})),
  preset('Snake_SilverZip','银鳞抽线',snake,'一格亮鳞在左右两端轮流出现，越跑越靠近中央。单色分段也能用。',4,
    dim('Pwm',9,98,{order:'outside-in',autoWidth:true,decay:18})),
  preset('Snake_Peach','蜜桃拖尾',snake,'暖金亮头依次游过暗橘底。每两格同亮同退，适合慢速镜头。',8,
    ...rgb([16,2,1],[98,64,23],{form:'Ramp Minus',blocks:2}),dim('Ramp Minus',26,92,{blocks:2})),
  preset('Snake_Ribbons','青紫交班',snake,'把像素按四格一组。每拍有一格从紫底翻成青色，下一拍换给相邻格。',4,
    ...rgb([34,2,50],[3,91,76],{form:'Pwm',groups:4,width:25})),
  preset('Snake_HeadTurn','蛇首点拍',snake,'亮头沿单号向前、双号返回，倾角只在亮头附近小幅起伏。',8,
    dim('Bump',8,96,{order:'odd-return'}),tilt(3,{mode:'relative',order:'odd-return',phase:65})),
  preset('Snake_Fork','双线出芯',snake,'从中央向两侧交替送出两格宽的柔光。底光一直在，适合接长句。',8,
    dim('Sin',15,90,{order:'inside-out',blocks:2,span:-720})),
  preset('Snake_Sparks','四点浮金',snake,'四道金色波峰在深蓝底上并排前进。适合长排像素，短排可换「银鳞抽线」。',8,
    ...rgb([1,7,40],[100,66,7],{form:'Bump',span:-1440})),

  preset('Tornado_FiveCount','五头点名',tornado,'按每组五头的顺序选灯。每拍点亮下一头，第五拍后回第一头；只动亮度。',5,
    dim('Pwm',4,98,{groups:5,width:20,decay:12})),
  preset('Tornado_Star','五角跳星',tornado,'每组五头按 1、3、5、4、2 接力。五拍走一圈，相邻几组同时画星。',5,
    dim('Pwm',6,100,{groups:5,order:'odd-return',width:20}),tilt(2.5,{mode:'relative',groups:5,order:'odd-return',phase:90})),
  preset('Tornado_WheelRelay','整轮接棒',tornado,'五头一起作为一轮，亮头从前一轮送到下一轮。适合两组以上五头灯。',4,
    dim('Pwm',7,94,{blocks:5,autoWidth:true,decay:26})),
  preset('Tornado_Core','风芯外抛',tornado,'每组由中间一头起步，左右交错向外抛出。上挑和亮度跟着同一头走。',5,
    dim('Bump',8,96,{groups:5,order:'inside-out'}),tilt(4,{mode:'relative',groups:5,order:'inside-out',phase:80})),
  preset('Tornado_Closing','双翼收心',tornado,'从每组两端交替往中央合拢，冰蓝一头头染成暖白。',8,
    ...rgb([3,25,76],[98,79,57],{form:'Ramp Minus',groups:5,order:'outside-in'})),
  preset('Tornado_Spokes','明暗轮辐',tornado,'每组保留四头亮光，只让一头变暗。暗位沿五头顺序绕行，适合宽镜头。',5,
    dim('Pwm',90,4,{groups:5,width:20})),
  preset('Tornado_Offset','交错双轮',tornado,'两组五头按顺序选。第二组反向送光，亮头经过时沿原指向轻摆。',8,
    dim('Pwm',12,98,{wings:2,groups:5,width:27,decay:18}),pan(3,{mode:'relative',wings:2,groups:5,mirrorAxis:true,phase:90})),

  preset('Bar_Comet','白线折返',bar,'从左端起隔格向前，再沿双号格跑回来。短亮头贴着暗底走，单色条也能用。',4,
    dim('Pwm',1,96,{order:'odd-return',autoWidth:true,decay:14})),
  preset('Bar_CloseShutter','两端咬合',bar,'两端各出一格，左右交替往中间扣。四拍合一次，适合鼓进副歌。',4,
    dim('Pwm',2,94,{order:'outside-in',width:19,attack:4,decay:9})),
  preset('Bar_Opening','中心拆条',bar,'相邻两格合成一块，亮块从中央向左右跳开。适合短过门。',4,
    dim('Pwm',7,96,{order:'inside-out',blocks:2,width:23,decay:12})),
  preset('Bar_DarkGap','黑缝滑行',bar,'保持整条白亮，暗缝从一端滑到另一端。可接在全亮 Cue 后面。',8,
    dim('Pwm',89,3,{width:24,attack:12,decay:18})),
  preset('Bar_TideTail','潮头退光',bar,'两端同步起亮，后一格接上，前一格慢慢退光，适合长镜头铺底。',8,
    dim('Ramp Minus',8,85,{wings:2})),
  preset('Bar_Afterbeat','反拍跳砖',bar,'每两格为一块，四队轮流亮半拍，在下一拍前留出黑场。',4,
    dim('Pwm',0,95,{blocks:2,groups:4,width:12.5,phase:-45})),
  preset('Bar_CyanCopper','铜青走字',bar,'有 RGB 的灯条可用。铜色短块掠过深青底，两格并肩，像字幕横移。',8,
    ...rgb([2,24,27],[95,40,8],{form:'Pwm',blocks:2,width:30,decay:18})),

  preset('Profile_StepLight','脚灯接力',profile,'按走位顺序选灯。光斑依次抬亮，暗处留人物轮廓，主歌可直接铺。',8,
    dim('Bump',33,92)),
  preset('Profile_Duel','两侧递光',profile,'舞台两侧轮流接光，接力位置逐次靠向中间。光圈随亮处轻收。',8,
    dim('Sin',28,88,{order:'outside-in'}),iris(17,40,{order:'outside-in',phase:90})),
  preset('Profile_CenterWalk','中线开路',profile,'从中央光斑起，左右交替向外扩展。单改调光，保留已对好的位置。',8,
    dim('Ramp Minus',24,91,{order:'inside-out'})),
  preset('Profile_LaneSwap','侧逆换道',profile,'单号侧逆光先接力，双号接回。亮到哪一盏，哪一盏略微放宽。',8,
    dim('Bump',26,95,{order:'odd-return'}),zoom(18,40,{order:'odd-return',phase:70})),
  preset('Profile_Overtake','双坡叠光',profile,'两道宽光斑沿整排推进，接手时边缘略软，适合群舞换队形。',8,
    dim('Sin',28,88,{span:-720}),line('FROST','Sin',7,28,{span:-720,phase:90})),
  preset('Profile_Blackout','剪影换位',profile,'亮面保持稳定，每四组轮流压暗一组，让人物剪影依次出现。',4,
    dim('Pwm',91,19,{groups:4,width:25,attack:14,decay:20})),
  preset('Profile_Coda','分排谢幕',profile,'双人一组按灯位逐组抬亮，回落时留底光。适合收尾慢拍。',16,
    dim('Ramp',31,92,{blocks:2}),iris(10,35,{blocks:2,phase:80})),

  preset('Beam_Arch', '拱门迎场', beam, '八拍开场。两边灯束相向摆开，中间灯束小幅抬升。', 8,
    pan(13, { wings: 2, span: 0, mirrorAxis: true, lowEnd: -2, highEnd: 2 }), tilt(5, { wings: 2, span: 0, phase: 90, highEnd: 10 })),
  preset('Beam_Slant', '斜排掠光', beam, '横摆逐束错开，亮头依次掠过斜排，适合鼓点进入时用。', 4,
    pan(8, { form: 'Ramp' }), tilt(3), dim('Pwm', 3, 94, { width: 40, attack: 8, decay: 18 })),
  preset('Beam_Gates', '双门对开', beam, '单双束向两侧开门，每四拍左右交换明暗。', 8,
    pan(11, { groups: 2, span: 0, lowEnd: 11, highEnd: -11 }), dim('Sin', 18, 96, { groups: 2 })),
  preset('Beam_Ladder', '三级挑梁', beam, '三组灯依次抬头，每组占两拍，给齐舞留出清楚的层次。', 6,
    tilt(7, { groups: 3 }), dim('Pwm', 14, 94, { groups: 3, width: 42, decay: 16 })),
  preset('Beam_Curtain', '光幕收束', beam, '慢段铺底。整排保持朝向，光束粗细从两侧向中间起伏。', 16,
    zoom(10, 54, { wings: 2 }), dim('Sin', 48, 89, { wings: 2, phase: 60 })),
  preset('Beam_Duet', '双人跟摆', beam, '以控台当前指向为中心，两两并肩小幅摆动，适合双人段落。', 8,
    pan(3, { mode: 'relative', blocks: 2, groups: 2 }), tilt(2, { mode: 'relative', blocks: 2, groups: 2, phase: 90 })),
  preset('Beam_Lift', '尾拍拔高', beam, '整排用四拍缓缓挑高，回落的一小段藏在暗处。', 4,
    tilt(9, { form: 'Flyout', graph: 1, span: 0 }), dim('Flyout', 0, 98, { span: 0 })),
  preset('Beam_Braid', '交织光绳', beam, '两组灯反向横穿，纵向快一倍，八拍织出交叉轨迹。', 8,
    pan(8, { groups: 2 }), tilt(5, { groups: 2, rate: 2, phase: 90 }), zoom(12, 28, { groups: 2 })),

  preset('Snake_Scales', '鳞片接力', snake, '按像素顺序选灯，三格为一簇，青绿色亮头沿蓝底接力。', 4,
    ...rgb([2, 8, 27], [15, 96, 60], { form: 'Pwm', blocks: 3, width: 28, decay: 18 })),
  preset('Snake_Embers', '余烬游走', snake, '金色亮头过去后慢慢退成暗红，适合主歌铺底。', 8,
    ...rgb([18, 1, 0], [100, 65, 8], { form: 'Ramp Minus', blocks: 2 })),
  preset('Snake_Seam', '中缝拉链', snake, '两端对折，中间留暗。每两格一起亮起，像拉链一样合拢。', 4,
    dim('Pwm', 2, 93, { blocks: 2, wings: 2, width: 34, decay: 10 })),
  preset('Snake_Breathe', '俯身吐息', snake, '蛇身轻轻俯仰，光束宽窄随动作呼吸，适合长句。', 12,
    tilt(5, { mode: 'relative', wings: 2 }), zoom(18, 58, { wings: 2, phase: 90 })),
  preset('Snake_Stripes', '隔鳞换色', snake, '相邻像素在靛紫和薄荷色之间交替，整条每两拍翻一次色。', 4,
    ...rgb([28, 5, 52], [9, 84, 55], { form: 'Pwm', groups: 2, width: 50 })),
  preset('Snake_Tip', '白鳞点睛', snake, '独立白光段在深蓝鳞片间轮流提亮，适合给过门加一点高光。', 4,
    ...rgb([2, 8, 34], [2, 8, 34]), line('COLORRGB5', 'Pwm', 0, 80, { groups: 4, width: 23, decay: 12 })),
  preset('Snake_Swell', '双浪错身', snake, '两道柔亮的波峰沿像素滑过，全程留有底光。', 8,
    dim('Sin', 17, 90, { span: -720 }), tilt(3, { mode: 'relative', phase: 90 })),
  preset('Snake_Fold', '折扇落色', snake, '两翼同时俯下，湖蓝逐渐转成紫罗兰，十六拍收尾。', 16,
    tilt(6, { mode: 'relative', wings: 2, span: -180 }), ...rgb([4, 39, 58], [59, 7, 80], { wings: 2, span: -180 })),

  preset('Tornado_Petals', '五瓣风车', tornado, '五颗灯头各错开五分之一圈，光束沿圆弧轮流展开。', 8,
    pan(8, { groups: 5 }), tilt(5, { groups: 5, phase: 90 }), zoom(14, 34, { groups: 5 })),
  preset('Tornado_Steps', '五头点名', tornado, '五束灯逐拍接力点头。选同一台的五个灯头就能看清顺序。', 5,
    tilt(5, { groups: 5 }), dim('Pwm', 8, 96, { groups: 5, width: 21, decay: 10 })),
  preset('Tornado_StillEye', '风眼开合', tornado, '灯头方向固定，五束光错开变焦，适合人站在中心时铺底。', 8,
    zoom(12, 65, { groups: 5 }), dim('Sin', 38, 88, { groups: 5, phase: -90 })),
  preset('Tornado_Orbit', '双色公转', tornado, '五束蓝紫色光轮流换成琥珀色，小幅绕着控台当前指向旋转。', 10,
    pan(4, { mode: 'relative', groups: 5 }), tilt(3, { mode: 'relative', groups: 5, phase: 90 }),
    ...rgb([18, 7, 60], [98, 43, 4], { groups: 5 })),
  preset('Tornado_Fountain', '螺旋喷泉', tornado, '五头依次挑起，回落时收光，下一束接上前一束。', 5,
    tilt(10, { form: 'Flyout', graph: 1, groups: 5 }), dim('Flyout', 0, 95, { groups: 5 })),
  preset('Tornado_Crown', '五齿灯冠', tornado, '五束横向依次排开再合拢，亮度从中间向两侧铺开。', 8,
    pan(8, { groups: 5, span: 0, lowEnd: 8, highEnd: -8 }), dim('Sin', 34, 90, { wings: 2, phase: 90 })),
  preset('Tornado_Rings', '糖霜灯环', tornado, '选灯环像素，粉紫底上依次滚过薄荷色亮边，适合主歌。', 8,
    ...rgb([34, 7, 40], [27, 91, 65], { form: 'Ramp', span: -720 })),
  preset('Tornado_Banks', '两台对旋', tornado, '按每台五头排列，两台反向错半圈，适合副歌宽景。', 8,
    pan(9, { blocks: 5, groups: 2 }), tilt(5, { blocks: 5, groups: 2, phase: 90 }), zoom(18, 42, { blocks: 5, groups: 2 })),

  preset('Bar_Backbeat', '军鼓切条', bar, '两拍一轮，先留空，后半拍整排短亮，适合接军鼓。', 2,
    dim('Pwm', 0, 86, { span: 0, phase: 180, width: 16, decay: 12 })),
  preset('Bar_Relay', '四段递进', bar, '四组灯段每拍换一组。按从左到右的顺序选段，走向最清楚。', 4,
    dim('Pwm', 4, 91, { groups: 4, width: 26, decay: 8 })),
  preset('Bar_Collision', '两端撞线', bar, '两端同时送出短亮带，在中间合拢后留暗。', 4,
    dim('Pwm', 0, 96, { wings: 2, width: 18, attack: 5, decay: 14 })),
  preset('Bar_Breath', '白幕慢推', bar, '整条用八拍渐亮再渐暗，给慢歌留一层柔光。', 8,
    dim('Sin', 12, 75, { span: 0 })),
  preset('Bar_Slits', '逆光暗栅', bar, '在常亮的灯带上，两格一组挖出移动的暗缝。', 4,
    dim('Pwm', 82, 3, { blocks: 2, width: 28 })),
  preset('Bar_Echo', '左右回声', bar, '把两条灯的分段依次选入，两侧明暗交替，亮头后拖着余光。', 4,
    dim('Ramp Minus', 3, 87, { groups: 2, blocks: 2 })),
  preset('Bar_Pickup', '过门吸光', bar, '四段相继开始蓄亮，前后只差一拍，小节交界处快速收暗。', 4,
    dim('Ramp Plus', 0, 92, { groups: 4, span: -120 })),
  preset('Bar_ColorRail', '冰轨暖边', bar, '有 RGB 的分段灯条可用。暗青底上，两侧同时滚过暖色亮边。', 8,
    ...rgb([2, 22, 33], [100, 58, 17], { form: 'Ramp Minus', wings: 2, blocks: 2 })),

  preset('Profile_Solo', '独唱呼吸圈', profile, '保持人物指向，光圈缓慢开合，十六拍一轮，适合独唱。', 16,
    iris(18, 44, { span: 0 })),
  preset('Profile_Handoff', '双人交光', profile, '先选左位再选右位，两边柔和交接，暗侧仍保留四成面光。', 8,
    dim('Sin', 40, 91, { groups: 2 }), zoom(24, 48, { groups: 2, phase: 90 })),
  preset('Profile_Frame', '景框推近', profile, '保持灯头方向，用变焦和光圈一起改变光斑，适合长镜头。', 16,
    zoom(22, 54, { span: 0 }), iris(18, 46, { span: 0, phase: 90 })),
  preset('Profile_Glance', '肩线轻移', profile, '从控台当前对好的位置轻轻横移再回来，适合双人肩线。', 16,
    pan(1.6, { mode: 'relative', groups: 2 }), tilt(0.8, { mode: 'relative', groups: 2, phase: 90 })),
  preset('Profile_Halo', '雾边化开', profile, '保持位置，慢慢加柔光并推宽光斑，适合抒情转场。', 16,
    line('FROST', 'Sin', 4, 48, { span: 0 }), zoom(26, 54, { span: 0 })),
  preset('Profile_Aisle', '走位接光', profile, '沿演员走位依次选灯，下一盏渐亮时上一盏退到底光。', 8,
    dim('Sin', 32, 93, { span: -270 }), iris(22, 44, { span: -270, phase: 45 })),
  preset('Profile_Bow', '谢幕收圈', profile, '整排面光一起缓落，光圈同步变化，八拍后回到亮场。', 8,
    dim('Ramp Minus', 20, 93, { span: 0 }), iris(18, 55, { form: 'Ramp Plus', span: 0 })),
  preset('Profile_Side', '侧光问答', profile, '左右侧光错开推亮，柔光也随之渐入，适合轮唱。', 8,
    line('FROST', 'Sin', 8, 36, { groups: 2 }), dim('Sin', 36, 88, { groups: 2, phase: 60 })),

  preset('Beam_Vault','穹顶换梁',beam,'开场，三对光柱错开撑起拱顶，窄光留在上方，回程收暗。',12,
    pan(8,{blocks:2,groups:3}),tilt(7,{blocks:2,groups:3,phase:90}),zoom(9,34,{blocks:2,groups:3,phase:180}),dim('Sin',9,90,{blocks:2,groups:3,phase:55})),
  preset('Beam_Notch','断点横移',beam,'副歌，整排同步横移，途中三组亮段依次切换，留下断开的光线。',6,
    pan(10,{form:'Ramp',span:0}),dim('Pwm',0,97,{groups:3,rate:2,width:29,decay:9})),
  preset('Beam_Compass','四角定拍',beam,'四束绕圆，只有经过各自落点的半圈亮起，适合俯拍。',8,
    pan(8,{groups:4}),tilt(6,{groups:4,phase:90}),dim('Pwm',3,95,{groups:4,width:48,phase:45,attack:9,decay:16})),
  preset('Beam_Wipe','双层擦场',beam,'前后两排依次选灯，两翼反向低扫，上层衔接下层的余光。',8,
    pan(8,{wings:2,mirrorAxis:true,form:'Ramp'}),tilt(3,{wings:2,lowEnd:3,highEnd:7}),dim('Ramp Minus',10,89,{wings:2,phase:90})),
  preset('Beam_Anchor','中心留人',beam,'主歌，中间束小幅游动，两侧围绕已对好的指向起伏，中心一直留光。',16,
    pan(4,{mode:'relative',wings:2,mirrorAxis:true,lowEnd:-0.5,highEnd:0.5}),dim('Sin',14,83,{wings:2,lowEnd:65,highEnd:86})),
  preset('Beam_Endmark','落款三连',beam,'收尾，三组灯在同一扇面上轮流点亮，每组最后半拍留暗。',3,
    pan(0,{low:8,high:8,lowEnd:-8,highEnd:-8}),dim('Pwm',0,94,{groups:3,width:17,decay:12})),

  preset('Snake_Fuse','引线烧过',snake,'橘红亮头沿灯段行进，灯身在亮头经过时轻轻抬起。',8,
    ...rgb([18,1,0],[100,55,5],{form:'Ramp Minus'}),tilt(3,{mode:'relative',phase:60}),dim('Sin',32,86,{phase:70})),
  preset('Snake_Lattice','双色编结',snake,'蓝紫与青绿两格交织，每四格留一个暗口，适合齐舞中景。',4,
    ...rgb([30,4,73],[5,78,53],{groups:2,form:'Ramp'}),dim('Pwm',93,10,{groups:4,width:20})),
  preset('Snake_Ribs','银白脊线',snake,'慢段，冷蓝脊线上每隔三格起一道柔白波，灯头一起缓俯。',12,
    ...rgb([1,7,34],[7,18,51],{span:0}),line('COLORRGB5','Sin',2,72,{groups:3}),tilt(3,{mode:'relative',span:0})),
  preset('Snake_Fanout','扇尾散开',snake,'副歌，像素三格成束，两翼亮起后慢退，光束同时由窄到宽。',8,
    dim('Ramp Minus',6,94,{wings:2,blocks:3}),zoom(9,54,{wings:2,phase:-90})),
  preset('Snake_Knock','错齿叩拍',snake,'前两格短亮，随后一对接拍，深色底只在亮头处露出橙色。',4,
    dim('Pwm',11,93,{blocks:2,groups:4,width:24}),...rgb([12,4,25],[99,36,4],{blocks:2,groups:4,form:'Pwm',width:30})),
  preset('Snake_Dusk','暮色沉降',snake,'尾奏，整排从琥珀渐入莓紫，灯身轻沉，亮度在换色后退下。',16,
    ...rgb([94,42,8],[48,4,41],{span:0,form:'Ramp'}),tilt(4,{mode:'relative',span:0,phase:90}),dim('Sin',27,78,{span:0,phase:135})),

  preset('Tornado_Iris','风眼留芯',tornado,'开场，五头中间束定住，外侧灯束从两边交叉，亮度轮流接力。',10,
    pan(0,{low:-8,high:8,lowEnd:8,highEnd:-8,groups:5,span:0}),dim('Sin',35,92,{groups:5})),
  preset('Tornado_FiveNotes','五音阶',tornado,'五组逐拍换色和亮度，灯头高低错开，适合五拍或器乐过门。',5,
    tilt(4,{groups:5}),dim('Pwm',24,90,{groups:5,width:22}),...rgb([7,16,44],[94,51,8],{groups:5,form:'Pwm',width:28})),
  preset('Tornado_Loops','花瓣套环',tornado,'五头小圈套大圈，纵轴速度翻倍，每朵光瓣在交点收窄。',10,
    pan(7,{groups:5}),tilt(5,{groups:5,span:-720,rate:2}),zoom(12,48,{groups:5,phase:90})),
  preset('Tornado_Flick','回身挑光',tornado,'四拍过门，五束短光沿斜线依次挑起，回程留暗。',4,
    pan(4,{groups:5,form:'Flyout',graph:1}),tilt(7,{groups:5,form:'Flyout',graph:1}),dim('Flyout',2,96,{groups:5})),
  preset('Tornado_RingEcho','灯环回声',tornado,'选外圈像素，四格一组从蓝绿滚到暖白，两道暗纹交错穿过。',8,
    ...rgb([2,31,24],[93,76,48],{groups:4,form:'Ramp Minus'}),dim('Sin',21,88,{span:-720,phase:80})),
  preset('Tornado_Still','五束静开',tornado,'慢歌，五束围绕当前落点依次拉宽，暖色逐渐显出，灯头保持朝向。',16,
    zoom(13,57,{groups:5}),...rgb([16,9,41],[87,44,13],{groups:5,phase:75})),

  preset('Bar_Scan','三窗扫描',bar,'三段亮窗齐步扫描，宽亮区间留出深暗缝，适合横向大画面。',8,
    dim('Pwm',5,84,{span:-1080,width:44,attack:12,decay:18})),
  preset('Bar_Sidelight','四格侧移',bar,'每四格同步渐落，相邻灯块错半圈，适合主歌底光。',8,
    dim('Ramp',19,78,{blocks:4,groups:2})),
  preset('Bar_Shuffle','切分跳格',bar,'三拍一圈，三组短光在每圈中跑两轮，适合切分鼓点。',3,
    dim('Pwm',0,89,{rate:2,groups:3,width:18,decay:10})),
  preset('Bar_Sweep','边界合拢',bar,'从两端向中间收光，外侧亮得短，中间停留得长。',4,
    dim('Pwm',2,91,{wings:2,width:12,widthEnd:64,decay:8})),
  preset('Bar_Afterglow','暖尾冷头',bar,'有 RGB 的灯条可用。青色先亮，暖色在退光处拖出双色尾巴。',8,
    line('COLORRGB1','Ramp Minus',4,96,{phase:-80}),line('COLORRGB2','Sin',10,61),line('COLORRGB3','Ramp Minus',6,88),dim('Sin',32,95,{phase:10})),
  preset('Bar_Bridge','桥段留白',bar,'每四拍全排一起抬亮，只在小节末留下短短一道黑场。',4,
    dim('Pwm',83,2,{span:0,phase:45,width:13,attack:8,decay:6})),

  preset('Profile_Portrait','人物定格',profile,'主歌，面光保持当前落点，两侧依次柔化边缘，中央缓缓提亮。',16,
    line('FROST','Sin',5,33,{wings:2}),dim('Sin',57,87,{wings:2,lowEnd:73,highEnd:91,phase:90})),
  preset('Profile_Corridor','侧幕光廊',profile,'沿走位一路选灯，前方的光斑柔和展开，身后的光斑慢慢退下。',12,
    zoom(18,46),line('FROST','Sin',5,30,{phase:-60}),dim('Sin',31,90,{phase:40})),
  preset('Profile_Dialog','对白换景',profile,'两位演员轮流亮起，暗侧保留轮廓。每侧光圈在交接处轻收。',8,
    dim('Ramp',35,88,{groups:2}),iris(12,41,{groups:2,phase:90})),
  preset('Profile_Reserve','留光谢幕',profile,'十六拍谢幕。中心一直有人物光，外侧按选灯顺序渐暗。',16,
    dim('Ramp Minus',9,82,{wings:2,lowEnd:59,highEnd:90,span:-160}),zoom(20,39,{wings:2,span:-160})),
  preset('Profile_Moon','月影轻摆',profile,'从当前对好的侧逆光起步，只做小幅纵移，光边随动作渐软。',16,
    tilt(1.4,{mode:'relative',groups:2}),line('FROST','Sin',8,39,{groups:2,phase:90}),iris(16,32,{groups:2})),
  preset('Profile_Aperture','光斑三叠',profile,'三组光斑依次收放，位置固定，轻微调光让层次更清楚。',12,
    iris(13,49,{groups:3}),zoom(20,44,{groups:3,phase:180}),dim('Sin',52,85,{groups:3,phase:60})),

  preset('Fan_Bloom','双翼开合',stage,'左右两翼相向扫动，展开时渐亮，收拢时回落。',8,
    pan(12,{wings:2,mirrorAxis:true,lowEnd:-3,highEnd:3}),tilt(4,{wings:2,phase:90}),dim('Sin',12,100,{wings:2,phase:90})),
  preset('Flyout','逐束飞出',stage,'灯束从排头依次抬起，回程藏在暗处。',4,
    dim('Flyout',0,100),line('TILT','Flyout',-9,12,{graph:1})),
  preset('Cross_Answer','剪刀对答',stage,'单双灯交替交叉，一侧收光时另一侧接亮。',4,
    pan(12,{groups:2}),tilt(3,{groups:2,phase:90}),dim('Sin',8,100,{groups:2})),
  preset('Orbit','环形接力',stage,'光束带着亮点绕圈，每两台接过上一对的轨迹。',8,
    pan(9,{form:'Circle',blocks:2}),tilt(5,{form:'Circle',graph:1,blocks:2}),dim('Sin',16,100,{blocks:2,phase:75})),
  preset('White_Ripple','双翼涟漪',stage,'两端向中心传递柔光，灯头随波峰缓慢下点。',8,
    dim('Sin',7,96,{wings:2}),tilt(5,{wings:2,phase:65})),
  preset('Breakbeat','双拍切光',stage,'两台一组短亮，单双组在重拍上互相应答。',2,
    dim('Pwm',0,100,{width:32,blocks:2,groups:2,attack:6,decay:18})),
  preset('Rose_Tide','玫瑰潮汐',stage,'冰蓝滑向玫红，亮度沿同一排错半拍起伏。',8,
    ...rgb([9,56,100],[100,5,33],{wings:2}),dim('Sin',22,90,{wings:2,phase:45})),
  preset('Amber_Lift','琥珀升浪',stage,'琥珀色渐变成暖白，抬头时迎来最亮的一拍。',8,
    ...rgb([100,22,2],[100,86,56]),tilt(7),dim('Sin',15,95,{phase:55})),
  preset('Ballyhoo','错落寻光',stage,'横摆与抬头以不同速度运行，亮点在灯排间穿行。',8,
    pan(13),tilt(8,{rate:1.5,phase:60,span:-540}),dim('Bump',4,100,{rate:2,span:-720})),
  preset('Wheel_Sweep','色轮接力',color,'用灯具的第一色轮逐格走色，适合没有 RGB 的光束灯。',8,line('COLOR1','Ramp Plus',0,35)),
  preset('Dim_Chase','逐灯追跑',intensity,'按选灯顺序每半拍接力一次。',1,dim('Pwm',0,100,{autoWidth:true})),
  preset('Dim_Pulse','脉冲',intensity,'宽亮区扫过灯排，边缘快速收黑。',2,dim('Pwm',0,100,{width:45})),
  preset('Dim_Bump','短击',intensity,'短促的亮点弹起并回落。',2,dim('Bump')),
  preset('Dim_Ramp','渐亮回落',intensity,'沿灯排持续推亮，再切回暗部。',2,dim('Ramp Plus')),
  preset('Dim_Sine','呼吸波',intensity,'亮度连续起伏，适合铺底。',4,dim('Sin')),
  preset('Dim_Strobe','频闪追逐',intensity,'窄脉冲交错，适合短句重音。',2,dim('Pwm',0,100,{width:25,rate:2,span:-720})),
  preset('Pos_Circle','圆形',movement,'围绕校准灯位画闭合圆弧。',8,pan(7),tilt(5,{phase:90})),
  preset('Pos_Pan','左右扫',movement,'灯头沿横轴依次扫过。',8,pan(7)),
  preset('Pos_Tilt','上下扫',movement,'灯头沿纵轴错开起落。',8,tilt(5)),
  preset('Pos_Figure8','八字',movement,'纵轴每圈往返两次，形成八字交点。',8,pan(8),tilt(5,{rate:2,span:-720})),
  preset('Pos_Diagonal','斜扫',movement,'横纵同步推进，沿斜线往返。',8,pan(7),tilt(5)),
  preset('Pos_Square','方形',movement,'两轴错开四分之一圈，沿折线游走。',8,pan(7,{form:'Ramp 50'}),tilt(5,{form:'Ramp 50',phase:90})),
  preset('Pos_Nod','点头',movement,'小幅向下点拍，留住原有扇形。',4,tilt(3)),
  preset('Col_Rainbow','彩虹流动',color,'三色按三分之一圈错开，色相连续流过。',4,...rainbow()),
  preset('Col_Red_Blue','红蓝交替',color,'两组灯用红蓝双色互换。',2,...rgb([100,0,0],[0,0,100],{form:'Pwm',width:50,groups:2})),
  preset('Col_Police','红蓝拍闪',color,'红蓝分开短亮，中间留黑。',1,
    line('COLORRGB1','Pwm',0,100,{width:25}),line('COLORRGB2','Sin',0,0),line('COLORRGB3','Pwm',0,100,{phase:180,width:25})),
  preset('Col_Cool','蓝青渐变',color,'深蓝向青色流动。',4,...rgb([0,0,100],[0,100,100])),
  preset('Col_Warm','暖色渐变',color,'红色渐入琥珀色。',4,...rgb([100,10,0],[100,75,0])),

  preset('Dim_Three_Step', '三步踏点', intensity, '每三台分一组，第一、第二、第三台各亮一拍。', 3,
    dim('Pwm', 0, 100, { groups: 3, width: 100 / 3 })),
  preset('Dim_Dark_Gap', '暗口穿行', intensity, '整排保持亮起，一小段暗口沿灯排穿过。', 4,
    dim('Pwm', 100, 8, { width: 22 })),
  preset('Dim_Twin_Comets', '双翼拖尾', intensity, '两端同时打亮，亮头向中间推进，身后逐渐暗下。', 4,
    dim('Ramp Minus', 0, 100, { wings: 2 })),
  preset('Dim_Pair_Exchange', '成对呼吸', intensity, '相邻两台一起呼吸，下一对在前一对最暗时接亮。', 8,
    dim('Sin', 12, 96, { blocks: 2, groups: 2 })),
  preset('Dim_Unison_Swell', '整排蓄亮', intensity, '整排用四拍一起渐亮，到顶后同时收暗，适合接副歌。', 4,
    dim('Ramp Plus', 5, 100, { span: 0 })),

  preset('Pos_Butterfly', '蝴蝶双环', movement, '左右两翼向相反方向绕圈，每侧的灯束依次跟进。', 8,
    pan(9, { wings: 2, mirrorAxis: true }), tilt(5, { wings: 2, phase: 90 })),
  preset('Pos_Pendulum', '钟摆', movement, '整排一起左右摆动，每次摆到两端时灯头抬起。', 8,
    pan(11, { span: 0 }), tilt(4, { span: 0, phase: -90, rate: 2 })),
  preset('Pos_Scallop', '连环拱门', movement, '横向匀速往返，每个单程中灯束升起再落下。', 8,
    pan(10, { form: 'Ramp' }), tilt(6, { rate: 2, phase: -90, span: -720 })),
  preset('Pos_Fan_Hinge', '扇骨开合', movement, '中间灯束轻摆，两端摆幅更大，一起打开再合拢。', 8,
    pan(13, { span: 0, wings: 2, mirrorAxis: true, lowEnd: -1, highEnd: 1 })),
  preset('Pos_Three_Level', '三层点头', movement, '每三台轮流抬头，灯束分成三层上下起伏。', 6,
    tilt(8, { groups: 3 })),

  preset('Col_Gold_Runner', '蓝底追金', color, '深蓝底上，每三台有一束金光，逐拍换到下一台。', 3,
    ...rgb([3, 8, 52], [100, 68, 8], { form: 'Pwm', groups: 3, width: 100 / 3 })),
  preset('Col_Twin_Tide', '薄荷对流', color, '两端一起从靛蓝转向薄荷绿，色带向中央合拢。', 8,
    ...rgb([18, 4, 65], [23, 100, 69], { wings: 2 })),
  preset('Col_Neon_Bands', '霓虹色阶', color, '每三台分别亮红、绿、蓝，下一拍三色整齐换位。', 3,
    ...[0, 120, 240].map((phase, i) => line('COLORRGB' + String(i + 1), 'Pwm', 0, 100,
      { phase, groups: 3, width: 100 / 3 }))),
  preset('Col_Sunset', '落日染场', color, '整排随十六拍从暖金渐入深紫，再缓缓回到暖金。', 16,
    ...rgb([100, 60, 12], [26, 4, 56], { form: 'Ramp', span: 0 })),
  preset('Col_Paired_Flags', '粉青翻牌', color, '两台一组亮粉色，相邻一组亮青色，每两拍互换。', 4,
    ...rgb([100, 12, 47], [4, 81, 92], { form: 'Pwm', blocks: 2, groups: 2, width: 50 })),

  preset('Stage_Lighthouse', '灯塔扫场', stage, '光束一起横扫，扫到尽头收光，回到起点重新亮起。', 8,
    pan(12, { form: 'Ramp Plus', span: 0 }), dim('Pwm', 0, 96, { span: 0, width: 82 })),
  preset('Stage_Marquee', '金边灯带', stage, '暖红底上每隔两台跳出一束亮金，三拍走完一轮。', 3,
    ...rgb([66, 7, 2], [100, 80, 24], { form: 'Pwm', groups: 3, width: 100 / 3 }),
    dim('Pwm', 26, 98, { groups: 3, width: 100 / 3 })),
  preset('Stage_Blue_Curtain', '冰蓝落幕', stage, '冰蓝光束成对向下扫，逐对收暗后重新抬起。', 8,
    tilt(9, { form: 'Ramp Minus', blocks: 2 }), dim('Ramp Minus', 0, 95, { blocks: 2 }),
    ...rgb([20, 44, 100], [70, 90, 100], { form: 'Ramp Minus', blocks: 2 })),
  preset('Stage_Color_Compass', '四叶风车', stage, '四组光束沿圆轨错开四分之一圈，冰蓝与玫红随转动交替。', 8,
    pan(9, { groups: 4 }), tilt(5, { groups: 4, phase: 90 }),
    ...rgb([12, 68, 100], [99, 8, 48], { groups: 4 })),
  preset('Stage_Backbeat', '反拍挑灯', stage, '每两拍一轮，单双灯轮流抬头，抬到高点时短亮一下。', 2,
    tilt(6, { groups: 2 }), dim('Pwm', 10, 100, { groups: 2, phase: -55, width: 20 })),
];

// 表内按主动作和现场选用顺序排列。复合效果只列一次，副歌和炸点仍由原预设决定。
const recipesByKey = new Map(selectedLightEffects.map(recipe => [recipe.key, recipe]));

function group(...keys: string[]) {
  return keys.map(key => {
    const recipe = recipesByKey.get(key);
    if (!recipe) throw new Error('找不到内置灯光预设 ' + key);
    return recipe;
  });
}

export const selectedEffectCatalog: Readonly<Record<string, Readonly<Record<string, EffectRecipe[]>>>> = {
  '跑灯': {
    顺跑: group(
      'Dim_Chase', 'Dim_Pulse', 'Beam_GlowTrain', 'Beam_TripleTrack', 'Bar_Saw', 'Snake_HeadTurn',
      'Bar_Comet', 'Profile_StepLight', 'Profile_CenterWalk', 'Tornado_FiveCount', 'Tornado_Steps',
      'Chorus_BackCurtain', 'Chorus_SplitTide', 'Chorus_DiagonalEcho'),
    对开合拢: group(
      'Dim_Twin_Comets', 'Bar_ZipperWall', 'Chorus_GatherHold', 'Chorus_OverlapRelay', 'Beam_PairedGate',
      'Beam_SplitLift', 'Snake_Fork', 'Bar_CloseShutter', 'Bar_Opening', 'Bar_TideTail', 'Snake_Seam',
      'Bar_Collision', 'Snake_Fanout', 'Bar_Sweep', 'Chorus_OffsetJaws', 'Chorus_ThreeFolds', 'Tornado_Core'),
    交替: group(
      'Beam_Relay', 'Chorus_ClaveBanks', 'Chorus_SixLaces', 'Chorus_LongShort', 'Tornado_FiveThree',
      'Snake_SilverZip', 'Tornado_Star', 'Tornado_WheelRelay', 'Tornado_Offset', 'Bar_Afterbeat',
      'Profile_Duel', 'Profile_LaneSwap', 'Bar_Relay', 'Bar_Echo', 'Bar_Shuffle', 'Dim_Three_Step',
      'Chorus_FiveTeeth', 'Beam_CentreCut', 'Chase_SkipSix'),
    交叉: group(
      'Chorus_CrossLanes', 'Chorus_MissingDownbeat', 'Beam_CrossBlades', 'Profile_Overpass', 'Beam_Wipe',
      'Chorus_DoubleCourts'),
    暗追: group(
      'Dim_Dark_Gap', 'Beam_BlackRunner', 'Bar_DarkGap', 'Beam_Aisle', 'Chorus_ShadowFold',
      'Chorus_ShadowGate', 'Tornado_Spokes', 'Profile_Blackout', 'Bar_Slits', 'Profile_Sidechain',
      'Bar_Scan'),
  },
  'TP 轴': {
    八拍线条: phraseLights,
    交叉: group(
      'Pos_CrossRelease', 'Pos_LatchCross', 'Pos_OverUnder', 'Pos_PairScissors', 'Pos_StaggeredFan',
      'Pos_LateWing', 'Pos_DoubleScissor', 'Cross_Answer'),
    开合: group(
      'Pos_Fan_Hinge', 'Beam_Gates', 'Fan_Bloom', 'Pos_SplitAtTop', 'Stage_CentreFrame', 'Pos_ThreeHinges',
      'Beam_Arch', 'Tornado_Crown', 'Beam_Anchor', 'Tornado_Iris'),
    横扫: group(
      'Pos_Pan', 'Pos_Pendulum', 'Chorus_DoublePendulum', 'Pos_LowTraverse', 'Beam_Duet', 'Profile_Glance',
      'Beam_Notch', 'Stage_Lighthouse'),
    俯仰: group(
      'Pos_Tilt', 'Pos_Nod', 'Profile_Moon', 'Beam_Lift', 'Pos_Three_Level', 'Chorus_LiftPairs',
      'Beam_Stair', 'Stage_StepSilhouette', 'Beam_Ladder', 'Snake_Breathe', 'Snake_Swell',
      'Tornado_Fountain', 'Tornado_Flick', 'Flyout', 'White_Ripple', 'Stage_Backbeat'),
    双轴: group(
      'Pos_Circle', 'Pos_Figure8', 'Pos_Diagonal', 'Pos_Square', 'Pos_Butterfly', 'Pos_Scallop',
      'Beam_Braid', 'Tornado_Petals', 'Tornado_Banks', 'Beam_Vault', 'Beam_Compass', 'Tornado_Loops',
      'Orbit', 'Ballyhoo', 'Stage_Color_Compass', 'Beam_Slant'),
  },
  '走色': {
    渐变: group(
      'Col_Cool', 'Col_Warm', 'Col_Sunset', 'Col_SplitInk', 'Snake_Peach', 'Snake_Embers', 'Snake_Fold',
      'Snake_Dusk', 'Tornado_Still', 'Rose_Tide', 'Amber_Lift', 'Stage_Blue_Curtain'),
    交替: group(
      'Col_Red_Blue', 'Col_Paired_Flags', 'Snake_Foil', 'Chorus_Hurdles', 'Col_StepReply', 'Col_OffbeatFork',
      'Stage_ColourShutter', 'Col_FourStamps', 'Snake_Ribbons', 'Snake_Stripes', 'Snake_Lattice',
      'Snake_Knock', 'Tornado_FiveNotes', 'Col_Neon_Bands'),
    追色: group(
      'Col_Gold_Runner', 'Snake_LimeRail', 'Snake_PinkRipples', 'Tornado_OrbitTail', 'Tornado_Beacon',
      'Bar_Interlock', 'Snake_NeonLoop', 'Snake_Sparks', 'Bar_CyanCopper', 'Snake_Scales', 'Snake_Tip',
      'Tornado_Rings', 'Bar_ColorRail', 'Snake_Fuse', 'Snake_Ribs', 'Tornado_RingEcho', 'Bar_Afterglow',
      'Stage_Marquee'),
    对穿: group(
      'Col_ClapReturn', 'Col_Crossing', 'Chorus_Counterflow', 'Col_Overtake', 'Col_ExchangeRings',
      'Col_TwoCourts', 'Col_BanksOverlap', 'Tornado_Closing', 'Col_Twin_Tide'),
    色轮彩虹: group('Col_Rainbow', 'Wheel_Sweep', 'Tornado_Orbit'),
  },
  '碎闪': {
    单闪: group(
      'Bar_LastFrame', 'Beam_TopCut', 'Profile_SnapIris', 'Beam_Fuse', 'Snake_SplitSpark', 'Snake_FlashTail',
      'Profile_CentrePunch', 'Dim_Bump'),
    双闪: group(
      'Beam_DoubleKnock', 'Hit_IrisKick', 'Hit_Brackets', 'Hit_LowBounce', 'Hit_TwoDoors', 'Snake_FlipFlam',
      'Tornado_WheelStamp', 'Bar_Shutter', 'Profile_Echo', 'Breakbeat'),
    连闪: group(
      'Dim_Strobe', 'Tornado_Pinwheel', 'Hit_TriFlam', 'Hit_SideFeint', 'Hit_BrakeRun', 'Hit_FourCorners',
      'Tornado_RimHit', 'Col_Police', 'Beam_Endmark'),
    追闪: group(
      'Hit_Suction', 'Bar_Squeeze', 'Hit_CrossCut', 'Hit_SealedCentre', 'Hit_FalseCentre', 'Hit_TwinVise',
      'Hit_BrokenCross', 'Hit_IslandClap', 'Hit_Stitch', 'Hit_AmberFan', 'Hit_Afterbeat'),
  },
  '明暗': {
    呼吸: group(
      'Dim_Sine', 'Dim_Pair_Exchange', 'Bar_Breath', 'Dim_BreathBanks', 'Dim_OpposedFade', 'Profile_Columns',
      'Profile_Overtake', 'Profile_Handoff', 'Profile_Side', 'Bar_Sidelight', 'Profile_Dialog'),
    渐亮渐暗: group(
      'Dim_Unison_Swell', 'Dim_Ramp', 'Chase_StackCut', 'Bar_Pickup', 'Hit_ShutterCollapse',
      'Hit_BlackSweep', 'Profile_Coda', 'Profile_Aisle', 'Profile_Reserve'),
    切拍: group('Bar_Backbeat', 'Dim_VocalPocket', 'Dim_PairSustain', 'Bar_Bridge'),
  },
  '光束': {
    变焦: group(
      'Shape_RibSwap', 'Shape_EdgeBellows', 'Stage_WideLanding', 'Beam_Curtain', 'Tornado_StillEye',
      'Profile_Corridor', 'Profile_Aperture'),
    光圈: group('Profile_Solo', 'Shape_IrisAnswer', 'Profile_Frame', 'Profile_Bow'),
    柔化: group('Profile_Halo', 'Shape_FrostWindow', 'Profile_Portrait'),
  },
};

export const selectedEffectCategories = [...Object.keys(selectedEffectCatalog), 'MA2 原厂'];

export function isLinePhrase(recipe: EffectRecipe) {
  return phraseLights.some(item=>item.key===recipe.key && item.section===recipe.section);
}

export function phraseOptions(key: string) {
  const phrase = phraseLights.find(item=>item.key===key);
  if (!phrase) return undefined;
  const color: Partial<EffectLine> = key==='Phrase_Diagonal'
    ? {phase:90,phaseMap:beatMap(8,0,4)}
    : {wings:2,phase:-90,span:key==='Phrase_CrossFan'?180:-180};
  return {
    chase:phrase.lines.find(line=>line.attribute==='DIM')!,
    flash:phraseFlash,
    colors:rgb([90,95,100],[8,42,100],color),
  };
}

export function resolveSelectedEffect(input: SelectedLightRequest) {
  const preset = selectedLightEffects.find(item => item.key === input.effect);
  const source = input.lines ?? preset?.lines;
  const beats = input.beats ?? preset?.beats;
  if (!source || !beats) throw new Error('找不到这个跑灯效果');
  const scale = (input.size ?? 100)/100;
  const lines = source.map(line => {
    const result = {...line};
    const limits = (a:number,b:number) => {
      const mid=(a+b)/2;
      const adjust=(v:number)=>line.mode==='absolute' && a>=0 && b>=0 && a<=100 && b<=100
        ? Math.max(0,Math.min(100,mid+(v-mid)*scale)) : mid+(v-mid)*scale;
      return [adjust(a),adjust(b)] as const;
    };
    [result.low,result.high]=limits(line.low,line.high);
    if(line.lowEnd!==undefined || line.highEnd!==undefined)
      [result.lowEnd,result.highEnd]=limits(line.lowEnd??line.low,line.highEnd??line.high);
    if(input.reverse) result.reverse=!line.reverse;
    if(input.formation && input.formation!=='original'){
      result.blocks=input.formation==='pairs'?2:0;
      result.groups=input.formation==='oddEven'?2:0;
      result.wings=input.formation==='mirror'?2:input.formation==='fourWings'?4:0;
      if(input.formation==='together') result.span=0;
    }
    return result;
  });
  return {lines,beats};
}
