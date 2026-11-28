import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { effectLibrarySchema, effectLineSchema } from '@tb/schema';
import { ma2XmlChild as child, ma2XmlChildren as children, parseMa2Xml } from './ma2-timecode-xml';

const labels: Record<string, readonly [string,string]> = {
  'Dimmer Sin':['亮度正弦波','亮度在整排灯之间依次起伏'],
  'Dimmer Chase':['逐灯追逐','亮点按选灯顺序一盏接一盏跑'],
  'Dimmer PWM':['亮度脉冲','一排灯轮流亮起，再突然收暗'],
  'Dimmer Random':['随机亮点','不同灯位不规则地跳亮'],
  'Dimmer Even/Odd':['单双灯呼吸','单号亮时双号暗，再交换'],
  'Shutter PWM':['快门脉冲','快门逐灯打开、合上'],
  'RGB Rainbow':['流动彩虹','彩虹沿着选灯顺序流动'],
  '=RGB Rainbow':['同步彩虹','整排同时从一种颜色渐变到下一种'],
  'RGB Chase':['三色追逐','三种颜色错开，在灯排间接力'],
  'RGB Blue White':['蓝白切换','蓝色和白色沿灯排轮流出现'],
  'RGB Even/Odd':['单双灯换色','单双灯各走不同颜色，再互换'],
  'RGB Random':['随机三色','各灯的三色亮度不规则跳变'],
  'CTO Sin.':['色温呼吸','灯光逐渐变暖，再逐渐变冷'],
  'Color 1 Ramp':['第一色轮渐进','第一色轮依次转过色片再返回'],
  'Color 2 Ramp':['第二色轮渐进','第二色轮依次转过色片再返回'],
  'Color 3 Ramp':['第三色轮渐进','第三色轮依次转过色片再返回'],
  'Dim/P/T Ballyhoo':['亮点游走','灯头边横摆边升降，亮点跟着游走'],
  'Dim/Tilt Flyout':['抬头飞出','灯头向上扫出，回程收暗'],
  'Tilt Sin.':['纵向摆动','各灯依次抬头、低头'],
  'Pan Sin.':['横向摆动','各灯依次向左、向右摆'],
  'Tilt Sin Pan stomp':['纵摆并停止横摆','灯头只上下摆，横摆停住'],
  'Pan Sin Tilt stomp':['横摆并停止纵摆','灯头只左右摆，俯仰停住'],
  'P/T Circle':['双轴圆周','横摆和俯仰合起来画圆'],
  'P/T Wave':['双轴波浪','灯头横向移动时上下起伏'],
  'P/T Cross':['双轴交叉','横摆和俯仰合起来走交叉线'],
  'BMP Pos X':['位图横移','整幅图案沿水平方向移动'],
  'BMP Pos Y':['位图纵移','整幅图案沿竖直方向移动'],
  'BMP Rot Z CW':['位图顺时针旋转','整幅图案绕中心顺时针转'],
  'BMP Scale In':['位图缩放','图案的宽和高同时缩放'],
  'BMP Circle':['位图绕圈','图案中心沿圆形路线移动'],
  'BMP Rainbow Hue':['位图色相流动','图案原地轮换彩虹色'],
};
export function readFactoryEffects(xml:string) {
  const {root}=parseMa2Xml(xml);
  return effectLibrarySchema.parse(children(root,'Effect').map(effect=>{
    const name=effect.getAttribute('name') ?? '';
    const forms=new Map(children(child(effect,'Forms') ?? effect,'Form').map(form=>[form.getAttribute('index'),form.getAttribute('name')]));
    const lines=children(effect,'Effectline').map(row=>{
      const flags=child(row,'flags');
      const num=(key:string,fallback:number)=>row.hasAttribute(key)?Number(row.getAttribute(key)):fallback;
      const pwm=flags?.getAttribute('pwm_type');
      const form=pwm==='User'?'Pwm':pwm==='Random'?'Random':pwm==='Chase'?'Chase':
        forms.get(flags?.getAttribute('form_index')??'') ?? (flags?.getAttribute('form_index')==='0'?'Stomp':undefined);
      if(!form) throw new Error('无法识别控台曲线：'+name);
      const low=num('v1_a',0),high=num('v2_a',100),phase=num('phase_a',0),width=num('width_a',100);
      return effectLineSchema.parse({ attribute:row.getAttribute('attribute'),form,graph:Number(flags?.getAttribute('sub_form_index')??0),
        mode:flags?.getAttribute('absolute_mode')==='true'?'absolute':'relative',low,high,
        lowEnd:num('v1_b',low),highEnd:num('v2_b',high),phase,span:num('phase_b',phase)-phase,
        rate:num('rate',1),width,widthEnd:num('width_b',width),attack:num('pwm_attack',0),decay:num('pwm_decay',0),
        groups:num('groups',0),blocks:num('blocks',0),wings:num('wings',0),reverse:flags?.getAttribute('reverse')==='true' });
    });
    const label=labels[name];
    return {key:'MA_'+effect.getAttribute('index'),name:label?.[0]??name,cardHint:label?.[1],description:name,section:'MA2 原厂',beats:1,lines};
  }));
}
export async function installedFactoryEffects(directory: string) {
  return readFactoryEffects(await readFile(join(directory,'effects','predefined.xml'),'utf8'));
}
