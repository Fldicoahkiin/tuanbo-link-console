export const danceSource = `// SPDX-License-Identifier: GPL-2.0-or-later
// Shared by OBS and the editor. Distances are relative to the shorter image side.
float seed(vec2 p) {
    vec3 a = fract(vec3(p.x,p.y,p.x)*vec3(.1031,.11369,.13787));
    a += dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
}
float mistNoise(vec2 p) {
    vec2 i=floor(p), f=fract(p);
    f=f*f*(3.0-2.0*f);
    return mix(mix(seed(i),seed(i+vec2(1.0,0.0)),f.x),
        mix(seed(i+vec2(0.0,1.0)),seed(i+vec2(1.0,1.0)),f.x),f.y);
}
vec2 twist(vec2 p,float a) {
    return vec2(p.x*cos(a)-p.y*sin(a),p.y*cos(a)+p.x*sin(a));
}
vec3 hueLight(float h) {
    return .16+.84*clamp(abs(fract(h+vec3(0.0,.66667,.33333))*6.0-3.0)-1.0,0.0,1.0);
}
vec3 lit(vec2 p) {
    vec3 col=readImage(p).rgb;
    return col*smoothstep(.65,1.0,dot(col,vec3(.26,.63,.11)));
}
float peakAt(float u,float pos,float spread) {
    float d=(u-pos)/spread;
    return exp(-d*d);
}
vec3 optical(vec2 uv,vec2 v,vec2 res,vec3 base,vec3 hue) {
    vec3 accum=vec3(0.0,0.0,0.0);
    float t=phase;
    float pulse=sin(t*3.141593);
    if(mode==16.0 || mode==17.0) {
        float blur=mode==16.0?peakAt(t,.23,.13):.33*pulse*pulse;
        vec2 c=uv-v/res*blur*.095;
        for(int i=0;i<16;i++) {
            float fi=float(i)+.5;
            vec2 d=vec2(cos(fi*2.4),sin(fi*2.4))*sqrt(fi/16.0);
            accum+=readImage(c+d*radius*blur*.032/res).rgb;
        }
        return accum/16.0;
    }
    if(mode<=20.0) {
        for(int i=0;i<20;i++) {
            float fi=float(i)+.5;
            float dist=fi/20.0;
            float angle=mode==18.0?fi*2.4:(mode==19.0?float(i)*1.570796:0.0);
            vec2 d=twist(vec2(dist*dist,0.0),angle+rotation);
            d*=radius*(mode==18.0?.068:mode==19.0?.115:.31);
            accum+=(lit(uv+d/res)+lit(uv-d/res))*(1.0-dist*.75);
        }
        return base+(1.0-base)*accum*(mode==18.0?.1:.18)*mix(vec3(1.0,1.0,1.0),hue,mode==20.0?.72:.25);
    }
    if(mode==22.0) {
        float light=pulse*pulse/(1.0+11.0*dot(v,v)/(radius*radius));
        return base+(1.0-base)*mix(hue,vec3(1.0,1.0,1.0),.7)*light*1.45;
    }
    float zoom=mode==23.0?smoothstep(0.0,.28,t)*(1.0-smoothstep(.28,1.0,t))*.24:0.0;
    float streak=mode==23.0?peakAt(t,.155,.052):pulse;
    // A short damped overshoot, stopping before the next downbeat.
    float dt=max(0.0,t-.28);
    float recoil=mode==23.0?sin(29.0*dt)*exp(-11.0*dt):0.0;
    zoom+=.042*recoil;
    for(int i=0;i<12;i++) {
        float k=float(i)/11.0;
        accum+=readImage(uv-v/res*(zoom+.33*k*streak*radius)+vec2(.003,.012)*recoil/res).rgb;
    }
    return accum/12.0;
}
vec3 spray(vec2 p,vec2 uv,vec3 hue) {
    vec3 sum=vec3(0.0,0.0,0.0);
    // Solve the trajectory backwards per fragment. Each depth has a different
    // stream spacing, shutter length and focus circle.
    float span=max(.001,.76*max(1.0,aspect)/radius/max(emitters-1.0,1.0));
    float nozzle=clamp(floor(p.x/span+emitters*.5),0.0,emitters-1.0)-(emitters-1.0)*.5;
    float h=-p.y;
    float dx=p.x-span*nozzle;
    float a=atan(dx,max(.00001,h));
    float envelope=smoothstep(0.0,.2,phase)*(1.0-smoothstep(.48,1.0,phase));
    if(mode==12.0) {
        float fan=sin(2.2*seconds+nozzle)*.38;
        float beam=abs(fract((a-fan)*5.0+.5)-.5);
        float haze=mistNoise(p*6.0+seconds*.4);
        return hue*(exp(-beam*72.0)+.18*exp(-beam*9.0))*(.45+haze)*smoothstep(0.0,.1,h)
            *(1.0-smoothstep(.58,1.9,h))*(1.0-smoothstep(.7,1.32,abs(a-fan)))*envelope;
    }
    if(mode==10.0 || mode==11.0 || mode==14.0) {
        vec2 q=vec2(dx,h);
        float fog=mode==14.0?1.0:0.0;
        if(mode==11.0) h+=.1*sin(19.0*phase+2.0*nozzle);
        vec2 z=mix(q*vec2(13.0,4.0)+vec2(0.0,-seconds*4.0),p*vec2(3.0,9.0)+vec2(-seconds*.44,0.0),fog);
        float n=mistNoise(z)*.55+mistNoise(z*2.12+seconds*.37)*.28+mistNoise(z*4.25)*.12+mistNoise(z*8.4)*.05;
        if(mode==14.0) return mix(hue,vec3(1.0,1.0,1.0),.58)*smoothstep(.2,.85,n-h*1.3)*.68*envelope;
        float height=(mode==10.0?1.18:.68)*envelope;
        float plume=1.0-abs(dx+.06*(n-.5))/(.019+max(h,0.0)*.18)-h/max(.01,height)+n*.84;
        float gate=smoothstep(-.04,.035,h)*(1.0-smoothstep(height*.72,height*1.14+.01,h));
        if(mode==10.0) return mix(hue,vec3(1.0,1.0,1.0),.83)*smoothstep(.05,.98,plume)*gate*(.37+n);
        return mix(vec3(1.0,.075,.006),hue,smoothstep(.3,1.0,plume))*gate*smoothstep(.22,.8,plume)*plume;
    }
    for(int i=0;i<4;i++) {
        float z=float(i);
        float cell=64.0-13.0*z;
        vec2 q=vec2(dx,h);
        float age=seconds*(.73+z*.17);
        if(mode==8.0) {
            q=vec2(a*.56,length(q)-age*1.47+.33*h*h);
            q.x+=.06*sin(h*7.0+z);
        } else if(mode==9.0) {
            q=p-vec2(.027*sin(age+p.y*3.0),age*(.9+.23*age));
        } else if(mode==13.0) {
            float lift=phase*(3.6-4.25*phase);
            q.y-=lift*(.67+z*.17);
            q.x-=phase*(.43*sin(z*9.0+nozzle)-nozzle*.71);
            q.x+=.1*sin(age*4.0+q.y*5.0);
        } else q=p;
        vec2 id=floor(q*cell);
        float s=seed(id+z*71.0);
        vec2 d=fract(q*cell)-.5;
        d.x+=(s-.5)*.56;
        d.y+=(seed(id+7.0)-.5)*.45;
        float r=.043+.037*z;
        float bright=.65+.35*sin(22.0*age+s*123.0);
        float weight=smoothstep(.51,.95,s)*bright;
        vec3 colour=mix(hue,vec3(1.0,1.0,1.0),bright*.65);
        if(mode==8.0) {
            weight*=smoothstep(.0,.07,h)*(1.0-smoothstep(.16,.41,abs(a)))*(1.0-smoothstep(.38,.98,h));
            d.y*=.32;
        } else if(mode==9.0) {
            weight*=smoothstep(0.0,.06,p.y)*(1.0-smoothstep(.75,1.65,p.y));
            d.y*=.28;
        } else if(mode==13.0) {
            weight*=1.0-smoothstep(.0,.14+phase*.5,length(q));
            d=twist(d,age*4.0+s*13.0);
            d.x*=1.0+3.0*abs(sin(age*4.0+s*7.0));
            d.y*=.52;
            colour=hueLight(tint+s*2.0);
            r*=1.5;
        } else {
            weight*=peakAt(fract(age*.5+s*37.0),.5,.042);
            d.x*=.62;
        }
        float spot=exp(-dot(d,d)/(r*r));
        sum+=colour*weight*(spot*2.2+.22*sqrt(spot));
    }
    return sum*envelope;
}
// Inverse projection of a rigid card tilted around its vertical axis. All
// lengths here are in units of the shorter source dimension, not square UVs.
float roundedCard(vec2 local,vec2 halfSize,float corner) {
    vec2 d=abs(local)-halfSize+corner;
    return length(max(d,0.0))+min(max(d.x,d.y),0.0)-corner;
}
vec4 cardFace(vec4 under,vec2 delta,vec2 extent,float roll,float yaw,float opacity) {
    vec2 screenPos=twist(delta,-roll);
    if(opacity<=0.0 || abs(screenPos.x)>.86*extent.x || abs(screenPos.y)>.92*extent.y) return under;
    float scale=min(extent.x,extent.y);
    float depth=max(extent.x,extent.y)*2.8;
    float co=cos(yaw), si=sin(yaw);
    // The far edge projects shorter. Keep the inverse finite when edge-on.
    float facing=max(.035,abs(co));
    float denom=max(.018,facing-screenPos.x*si/depth);
    vec2 local=screenPos*vec2(1.0,facing)/denom;
    float corner=.078*scale;
    vec2 halfSize=extent*.5;
    float edge=roundedCard(local,halfSize,corner);
    float aa=min(.015*scale,.0012)/facing;
    float face=1.0-smoothstep(-aa,aa,edge);
    vec2 lip=vec2(si*.035/facing,.012)*scale;
    float back=roundedCard(local-lip,halfSize,corner);
    float rim=1.0-smoothstep(-aa,aa,back);
    float shade=roundedCard(local-vec2(.018,.065)*scale,halfSize,corner);
    float shadow=.35*(1.0-smoothstep(-.05,.15,shade/scale))*facing;
    vec3 body=mix(under.rgb*(1.0-shadow),vec3(.018,.026,.060)*under.a,rim);
    // Both sides display the unmirrored live source.
    vec2 sampleAt=clamp(local/extent+.5,0.0,1.0);
    vec4 texel=readImage(sampleAt);
    float bevel=1.0-smoothstep(.0,.010*scale+aa,abs(edge));
    float gleam=peakAt(sampleAt.x+.23*sampleAt.y,.58+si*1.8,.14);
    vec3 front=texel.rgb*(.91+.09*facing);
    front+=(texel.a-front)*(.095*gleam+.38*bevel*(1.0-sampleAt.y*.7));
    vec4 result=vec4(front+body*(1.0-texel.a),texel.a+under.a*(1.0-texel.a));
    return mix(under,mix(vec4(body,under.a),result,face),opacity);
}
vec4 cardScene(vec2 uv,vec2 res) {
    float gate=smoothstep(0.0,.14,phase)*(1.0-smoothstep(.85,1.0,phase));
    vec2 focus=vec2(pivotX,pivotY);
    vec4 picture=readImage(focus+(uv-focus)/(1.0+guard*power*gate));
    // Stagger the landings. Reverse the order as the main view pulls out.
    float ratio=min(aspect,1.0/aspect);
    for(int i=0;i<4;i++) {
        float n=float(i);
        if((mode==34.0 && i==3) || (mode==35.0 && i>=2)) break;
        float delay=.032*n;
        float arrive=smoothstep(delay,.145+delay,phase);
        float depart=smoothstep(.868-delay,1.0-delay,phase);
        float show=arrive*(1.0-depart);
        float drift=seconds*1.52+n*2.09;
        float side=i==1?-1.0:1.0;
        vec2 centre=vec2(.5+side*(.338-.012*n),.17+.317*n);
        float wide=.237+.029*n;
        float roll=side*(.14+.042*sin(drift));
        float yaw=side*(.35+.19*cos(drift));
        if(mode==34.0) {
            centre+=vec2(.007*sin(drift),.016*cos(drift));
            centre.x+=side*.20*(1.0-show);
            wide*=.8+.2*show;
            yaw+=side*.78*(1.0-show);
        } else if(mode==35.0) {
            side=i==0?-1.0:1.0;
            float turn=smoothstep(-.78,.78,sin(seconds*2.0+n*1.57));
            centre=vec2(.5+side*(.32+.21*(1.0-show)),.607+side*.095+.038*sin(drift));
            wide=.292;
            roll=side*(.10+.08*cos(drift));
            yaw=side*(.25+3.141593*turn+1.12*(1.0-show));
        } else if(mode==36.0) {
            side=(i==0 || i==3)?-1.0:1.0;
            float top=i<2?-1.0:1.0;
            float hit=peakAt(phase,i==0?.105:.25*n,.046);
            // Give the upper corners a smaller arc so the beat leaves headroom.
            centre=vec2(.5+side*(i<2?.34:.31),i<2?.15:.81);
            centre+=i==0?vec2(cornerX0,cornerY0):i==1?vec2(cornerX1,cornerY1):
                i==2?vec2(cornerX2,cornerY2):vec2(cornerX3,cornerY3);
            centre-=vec2(side,top)*(i<2?.026:.043)*hit;
            wide=(i<2?.212+.052*hit:.245+.085*hit)*(.4+.6*show);
            roll=side*(.08+.16*hit);
            yaw=side*(.25+.94*(1.0-show)-.42*hit);
        } else {
            side=i<2?-1.0:1.0;
            float travel=fract(seconds*.21+n*.5+(i<2?.0:.25));
            float heightPos=1.32-1.64*travel;
            float headroom=1.0-smoothstep(.28,.55,heightPos);
            centre=vec2(.5+side*(.332+.016*cos(6.283185*travel)+.026*headroom),heightPos);
            wide=.275-.038*cos(6.283185*travel)-.057*headroom;
            roll=side*(.13+.06*cos(drift));
            yaw=side*(.43+.25*sin(6.283185*travel));
            show=gate*smoothstep(.0,.11,travel)*(1.0-smoothstep(.89,1.0,travel));
        }
        picture=cardFace(picture,(uv-centre)*res,res*wide*radius,roll*min(1.0,ratio*1.45)+rotation,yaw,show*power);
    }
    return picture;
}
vec4 dance(vec2 uv) {
    if(mode>=34.0) return cardScene(uv,vec2(aspect,1.0)/min(1.0,aspect));
    vec4 src=readImage(uv);
    if(mode==-1.0) {
        float a=readMask(uv).r;
        vec4 older=readOld(uv);
        return vec4(mix(older.rgb,src.rgb,a), max(a,older.a*saved));
    }
    if(mode==-2.0) return src;
    vec3 base=src.rgb;
    vec2 res=vec2(aspect,1.0)/min(1.0,aspect);
    vec2 v=(uv-vec2(pivotX,pivotY))*res;
    vec2 p=twist(v,-rotation)/radius;
    float r=length(p);
    float t=phase;
    float wave=sin(t*3.14159265);
    float gate=smoothstep(0.0,.06,t)*(1.0-smoothstep(.86,1.0,t));
    float amp=power*mix(1.0,smoothstep(.06,.38,length((uv-vec2(.5,.44))*res*vec2(1.0,.65))),guard);
    vec3 col=base;
    vec3 hue=hueLight(tint);
    if(mode<8.0) {
        if(valid<.5) return src;
        float mask=readMask(uv).r;
        vec2 unit=.009*radius/res;
        vec2 dir=twist(vec2(.21*wave*radius,0.0),rotation)/res;
        if(mode<=1.0) {
            vec4 old=readOld(uv);
            col=mix(base,old.rgb,old.a*(1.0-mask)*saved*.86);
        } else if(mode==2.0) {
            col=mix(base,readImage(uv+dir).rgb,readMask(uv+dir).r*(1.0-mask)*.55);
            col=mix(col,readImage(uv-dir).rgb,readMask(uv-dir).r*(1.0-mask)*.55);
        } else if(mode==3.0 || mode==7.0) {
            vec2 offset=unit;
            if(mode==7.0) offset*=1.0+25.0*seed(floor(p*145.0))*t;
            float edge=max(max(readMask(uv+vec2(offset.x,0.0)).r,readMask(uv-vec2(offset.x,0.0)).r),
                max(readMask(uv+vec2(0.0,offset.y)).r,readMask(uv-vec2(0.0,offset.y)).r));
            col=base+hue*max(0.0,edge-mask)*(mode==3.0?1.6:wave*step(.58,seed(floor(p*147.0))));
        } else if(mode==4.0) col=base+hue*readMask(uv).g*1.9;
        else if(mode==5.0) col=mix(vec3(.299,.299,.299)*base.r+vec3(.587,.587,.587)*base.g+vec3(.114,.114,.114)*base.b,base,mask);
        else col=mix(base+(1.0-base)*hue*.91,base*.045,mask);
        amp*=gate;
    } else if(mode<16.0) {
        col=base+(1.0-base)*spray(p,uv,hue)*src.a;
    } else if(mode<24.0) {
        col=optical(uv,v,res,base,hue);
        amp*=gate;
    } else if(mode==24.0 || mode==31.0) {
        float d=r-t*1.28;
        float ridge=mode==24.0?peakAt(d,0.0,.08):sin(53.0*d)*peakAt(d,0.0,.43);
        col=readImage(uv+v/res*ridge*.19*(1.0-t)).rgb+hue*ridge*.1;
    } else if(mode==25.0 || mode==32.0) {
        vec2 id=floor(p*(mode==25.0?7.0:66.0));
        float s=seed(id);
        float shift=mode==25.0?wave*wave:.6*wave*smoothstep(.2,.8,s);
        vec2 jump=mode==25.0?v*(.14+s*.57):vec2(.07*sin(s*70.0),.4*s);
        col=readImage(uv-jump*shift/res).rgb*(1.0-shift*.38);
    } else if(mode==26.0) {
        col=mix(base,readOld(uv).rgb,saved*(1.0-smoothstep(.8,1.0,t)));
    } else if(mode==27.0) {
        vec2 d=twist(vec2(.034*radius*exp(-t*5.0),0.0),rotation)/res;
        col=vec3(readImage(uv+d).r,base.g,readImage(uv-d).b);
    } else if(mode==28.0) {
        vec2 q=p*exp(-t*.693147);
        for(int i=0;i<6;i++) {
            if(max(abs(q.x),abs(q.y))<.25) q*=2.0;
        }
        col=readImage(q+.5).rgb;
        amp*=gate;
    } else if(mode==29.0) {
        float a=abs(fract((atan(p.y,p.x)+seconds*.24)*.95493)-.5)*1.0472;
        col=readImage(vec2(.5,.5)+vec2(cos(a),sin(a))*r/res).rgb;
        amp*=gate;
    } else if(mode==30.0) {
        float s=seed(vec2(floor(atan(p.y,p.x)*67.0),floor(t*7.0)));
        col=base+hue*step(.74,s)*smoothstep(.32,.95,r*s)*wave;
    } else {
        float beat=fract(t*4.0);
        float d=seed(vec2(floor(p.y*12.0),floor(t*4.0)))-.5;
        col=readImage(uv+twist(vec2(d*.28*(1.0-beat)*(1.0-beat),0.0),rotation)/res).rgb;
    }
    return vec4(mix(base,clamp(col,0.0,1.0),amp),src.a);
}`;
