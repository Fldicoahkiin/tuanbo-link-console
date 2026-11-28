// Each line is a complete stage picture. Timing is measured in musical beats.
export type StageSection = '位置 Position' | '调光 Dimmer' | '颜色 Color';
export type StageFamily = '光束' | '响尾蛇' | '龙卷风';
export type BeatPattern = '对答' | '接力' | '反拍' | '齐落';
export type StageLine = '两翼汇中' | '中心开屏' | '顶落地起' | '隔列穿插' | '内外套门' | '双股对剪';
type Row = '顶束' | '地束' | '蛇顶' | '蛇地' | '龙卷风';
export type TornadoShape = '五指开扇' | '旋叶' | '对剪' | '风柱' | '展冠';
type Mask = '全排' | '两翼' | '内圈' | '外框' | '隔列' | '中轴' | '双门';
type Shape = '定扇' | '齐列' | '开扇' | '剪刀' | '菱框' | '纵深' | '圆轨' | '八字' | '斜线' | '抱心';
type Dim = '常亮' | '呼吸' | '收心' | '展开' | '交替' | '应答';
export type StageColor = '白' | '冰蓝' | '琥珀' | '紫' | '青' | '玫红';

function layer(row: Row, mask: Mask, shape: Shape, level: number, dim: Dim = '常亮', offset = 0, color: StageColor = '白') {
  return { row, mask, shape, level, dim, offset, color };
}
export type StageCueLayer = ReturnType<typeof layer> & { heads?: TornadoShape };
export type Footprint = '直' | '扇' | '针' | '门' | '叉' | '窗' | '折' | '拱' | '翼' | '轨';
function drawing(top: Footprint, floor: Footprint, peaks: readonly [number,number,number,number]) {
  return {top,floor,peaks};
}
export type AxisMove = '圆轨' | '横摆' | '纵摆' | '八字' | '斜扫' | '方轨' | '点头';
export type AccentForm = '宽脉冲' | '短击' | '渐升' | '双击' | '切分' | '呼吸' | '碎拍';
export type ColorFlow = '冷漂' | '暖漂' | '双色' | '色环' | '交警';
function picture(name:string, move:AxisMove, pulse:AccentForm, colorFlow:ColorFlow, note:string,
  beats:number, lead:StageFamily, pattern:BeatPattern, line:StageLine, sketch:ReturnType<typeof drawing>, ...layers:StageCueLayer[]) {
  return {name,move,pulse,colorFlow,note,beats,lead,pattern,line,drawing:sketch,layers};
}
const t = (mask: Mask, shape: Shape, level: number, dim?: Dim, offset?: number) => layer('顶束',mask,shape,level,dim,offset);
const f = (mask: Mask, shape: Shape, level: number, dim?: Dim, offset?: number) => layer('地束',mask,shape,level,dim,offset);
const bar = (row: '蛇顶' | '蛇地', mask: Mask, color: StageColor, level: number, dim: Dim, offset = 0, shape: Shape = '齐列') =>
  layer(row,mask,shape,level,dim,offset,color);
const tornado = (mask: Mask, heads: TornadoShape, color: StageColor, level: number, dim: Dim = '常亮', offset = 0): StageCueLayer =>
  ({...layer('龙卷风',mask,'齐列',level,dim,offset,color),heads});

const sections: {name: StageSection; pictures: ReturnType<typeof picture>[]}[] = [
  {name:'位置 Position',pictures:[
    picture('Pos Circle','圆轨','宽脉冲','冷漂','白束绕两翼画圆，冰蓝由内向外接住下半圈',4,'光束','对答','两翼汇中',drawing('翼','直',[0,4,2,6]),t('两翼','圆轨',76),f('中轴','齐列',29),bar('蛇地','两翼','冰蓝',78,'展开'),tornado('内圈','五指开扇','青',74,'展开')),
    picture('Pos Pan Sweep','横摆','渐升','暖漂','两翼水平镜像往返，金色重音在外侧接力',4,'光束','接力','中心开屏',drawing('扇','翼',[2,6,4,0]),t('隔列','开扇',76),f('外框','齐列',38),bar('蛇顶','内圈','琥珀',82,'展开'),tornado('两翼','展冠','琥珀',74,'收心')),
    picture('Pos Tilt Sweep','纵摆','呼吸','冷漂','顶排抬起，地排接下半句，蓝青留在两侧',4,'光束','对答','顶落地起',drawing('直','翼',[0,4,4,6]),t('双门','齐列',72),f('两翼','纵深',54),bar('蛇地','内圈','青',77,'应答'),tornado('外框','风柱','冰蓝',84,'呼吸')),
    picture('Pos Figure 8','八字','双击','双色','两翼各画一个八字，两次回腰由紫色双击标出',4,'光束','反拍','双股对剪',drawing('翼','直',[0,4,2,6]),t('两翼','八字',76),f('中轴','齐列',26),bar('蛇顶','双门','紫',85,'应答'),tornado('两翼','对剪','玫红',78,'交替')),
    picture('Pos Diagonal','斜扫','切分','暖漂','白线成对走斜线，琥珀从外侧反拍切入',4,'光束','反拍','顶落地起',drawing('翼','直',[0,4,3,6]),t('双门','斜线',80),f('外框','斜线',38),bar('蛇地','两翼','琥珀',82,'交替'),tornado('中轴','对剪','琥珀',72,'应答')),
    picture('Pos Square','方轨','短击','双色','四角短停，地面双色逐角接力，中央留空',8,'光束','接力','内外套门',drawing('翼','直',[0,4,2,6]),t('双门','齐列',80),f('外框','齐列',39),bar('蛇顶','两翼','玫红',82,'展开'),tornado('双门','展冠','青',80,'应答')),
    picture('Pos Nod','点头','碎拍','冷漂','窄白束小幅点头，五头在每句末尾补一串短点',4,'光束','齐落','隔列穿插',drawing('直','扇',[0,4,2,6]),t('隔列','齐列',73),f('外框','定扇',42),bar('蛇地','双门','冰蓝',81,'交替'),tornado('全排','风柱','青',78,'交替')),
  ]},
  {name:'调光 Dimmer',pictures:[
    picture('Dim Pulse','横摆','宽脉冲','冷漂','双排梳齿隔列换亮，五指在空隙内开合',4,'龙卷风','对答','隔列穿插',drawing('直','翼',[0,4,2,6]),t('隔列','齐列',65),f('双门','齐列',38),bar('蛇顶','两翼','冰蓝',84,'交替'),tornado('全排','五指开扇','青',88,'交替')),
    picture('Dim Bump','斜扫','短击','暖漂','短击沿外框往里收，响尾蛇齐排压下再抬起',4,'响尾蛇','反拍','两翼汇中',drawing('翼','直',[0,4,3,6]),t('两翼','定扇',65),f('中轴','齐列',28),bar('蛇地','全排','琥珀',90,'收心'),tornado('外框','对剪','琥珀',76,'应答')),
    picture('Dim Ramp','纵摆','渐升','双色','顶排一级一级亮起，地面五头反向接回',4,'龙卷风','接力','中心开屏',drawing('扇','直',[0,6,2,4]),t('隔列','定扇',63),f('内圈','齐列',34),bar('蛇顶','双门','紫',80,'展开'),tornado('全排','展冠','冰蓝',92,'收心')),
    picture('Dim Bump ×2','点头','双击','暖漂','蛇顶连问两下，地排五束用一个长音回答',4,'响尾蛇','对答','顶落地起',drawing('翼','直',[0,4,0,5]),t('两翼','齐列',61),f('内圈','齐列',34),bar('蛇顶','内圈','琥珀',96,'应答'),tornado('两翼','五指开扇','玫红',84,'呼吸')),
    picture('Dim Pulse · 反拍','圆轨','切分','冷漂','五头分齿旋转，地面蓝条插进白束反拍',4,'龙卷风','反拍','隔列穿插',drawing('直','翼',[0,4,1,6]),t('双门','齐列',64),f('外框','定扇',36),bar('蛇地','两翼','青',87,'交替'),tornado('全排','旋叶','冰蓝',91,'交替')),
    picture('Dim Sine','横摆','呼吸','暖漂','两拍渐亮后守住外框，蛇排向台口推出重音',8,'响尾蛇','接力','内外套门',drawing('翼','直',[2,6,4,7]),t('外框','定扇',68),f('双门','齐列',35),bar('蛇地','全排','琥珀',92,'展开'),tornado('内圈','风柱','玫红',80,'呼吸')),
    picture('Dim Strobe','八字','碎拍','交警','龙卷风窄束打局部短闪，顶排保持白色轮廓',4,'龙卷风','齐落','双股对剪',drawing('扇','直',[0,4,2,7]),t('隔列','定扇',63),f('中轴','齐列',27),bar('蛇顶','两翼','琥珀',83,'应答'),tornado('全排','对剪','琥珀',94,'交替')),
  ]},
  {name:'颜色 Color',pictures:[
    picture('Col Cold Drift','圆轨','呼吸','冷漂','冰蓝过渡到青，顶排沿外翼绕弧',4,'光束','对答','两翼汇中',drawing('翼','直',[0,4,2,6]),t('外框','圆轨',62),f('中轴','齐列',26),bar('蛇地','两翼','冰蓝',94,'展开'),tornado('内圈','旋叶','青',88,'收心')),
    picture('Col Warm Drift','纵摆','渐升','暖漂','地排从琥珀过渡到浅金，顶排延后接色',8,'响尾蛇','接力','顶落地起',drawing('直','翼',[0,4,2,6]),t('双门','齐列',55),f('两翼','定扇',35),bar('蛇地','全排','琥珀',94,'收心'),tornado('两翼','展冠','玫红',85,'展开')),
    picture('Col Red-Blue','横摆','短击','双色','红蓝分守两侧，每两拍交换，地面五束开闸',4,'龙卷风','反拍','内外套门',drawing('翼','直',[0,4,0,4]),t('外框','齐列',58),f('内圈','齐列',30),bar('蛇顶','两翼','玫红',92,'交替'),tornado('全排','五指开扇','冰蓝',90,'交替')),
    picture('Col Rainbow','八字','宽脉冲','色环','五头旋叶穿过色环，白色边框给出参照',4,'龙卷风','接力','中心开屏',drawing('直','翼',[2,6,0,4]),t('双门','齐列',55),f('外框','定扇',32),bar('蛇地','全排','青',88,'展开'),tornado('全排','旋叶','紫',94,'展开')),
    picture('Col Police','点头','碎拍','交警','响尾蛇与龙卷风交替红蓝短闪，白束守住轮廓',4,'响尾蛇','反拍','隔列穿插',drawing('翼','直',[0,4,2,6]),t('隔列','定扇',54),f('外框','齐列',28),bar('蛇顶','全排','玫红',94,'交替'),tornado('两翼','对剪','冰蓝',85,'应答')),
    picture('Pos Square + Col Red-Blue','方轨','切分','双色','白束缓入方轨四角，地排红蓝交换',8,'光束','对答','双股对剪',drawing('直','翼',[0,4,1,5]),t('双门','齐列',63),f('外框','齐列',36),bar('蛇地','两翼','琥珀',91,'交替'),tornado('内圈','展冠','紫',89,'应答')),
    picture('Pos Diagonal + Col Rainbow','斜扫','双击','色环','两翼斜开，五头从中心展开，彩幕双击收句',8,'光束','齐落','中心开屏',drawing('扇','翼',[0,4,4,6]),t('两翼','开扇',74),f('外框','齐列',38),bar('蛇顶','两翼','青',93,'展开'),tornado('全排','展冠','琥珀',93,'展开')),
  ]},
];
export const stageCueLibrary=sections.flatMap(s=>s.pictures.map(p=>({...p,section:s.name})))
  .map((p,i)=>({...p,number:i+1}));
export const stageCueBanks=sections.map(s=>({name:s.name,cues:stageCueLibrary.filter(c=>c.section===s.name)}));
