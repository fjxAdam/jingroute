'use strict';
// Each destination and each numbered stop comes from the selected geometry.
// The ordinary AMap webpage has only one via; the platform URI carries all stops.
const TripLinks=(()=>{
 const MAX_VIA=15;
 const fmt=p=>p.map(v=>Number(v).toFixed(6)).join(',');
 function make(platform,from,to,via=[],encode=false){
   const [sx,sy]=fmt(from).split(','),[tx,ty]=fmt(to).split(',');
   const scheme=platform==='ios'?'iosamap://path?':'amapuri://route/plan/?';
   const fields='sourceApplication=JingRoute&sid=&slat='+sy+'&slon='+sx+'&sname=Start&did=&dlat='+ty+'&dlon='+tx+'&dname=End&dev=0&t=0&m=0';
   const join=encode?'%7C':'|';
   const stops=via.slice(0,MAX_VIA).map(p=>fmt(p).split(','));
   const points=stops.length?'&vian='+stops.length+'&vialons='+stops.map(p=>p[0]).join(join)+
     '&vialats='+stops.map(p=>p[1]).join(join)+'&vianames='+stops.map((_,i)=>'P'+(i+1)).join(join):'';
   return scheme+fields+points;
 }
 function makeBaidu(platform,from,to,via=[]){
   const [sx,sy]=fmt(from).split(','),[tx,ty]=fmt(to).split(',');
   const stops=via.slice(0,MAX_VIA).map((p,i)=>({name:'P'+(i+1),lat:+Number(p[1]).toFixed(6),lng:+Number(p[0]).toFixed(6)}));
   const vp=stops.length?'&viaPoints='+encodeURIComponent(JSON.stringify({viaPoints:stops})):'';
   const src=(platform==='ios'?'ios':'andr')+'.jingroute.web';
   return 'baidumap://map/direction?origin=latlng:'+sy+','+sx+'|name:'+encodeURIComponent('起点')+
     '&destination=latlng:'+ty+','+tx+'|name:'+encodeURIComponent('终点')+
     '&mode=driving&coord_type=gcj02'+vp+'&src='+src;
 }
 function makeBaiduWeb(from,to){
   const [sx,sy]=fmt(from).split(','),[tx,ty]=fmt(to).split(',');
   return 'https://api.map.baidu.com/direction?origin=latlng:'+sy+','+sx+'|name:'+encodeURIComponent('起点')+
     '&destination=latlng:'+ty+','+tx+'|name:'+encodeURIComponent('终点')+
     '&mode=driving&coord_type=gcj02&output=html&src=webapp.jingroute.web';
 }
 function nearestIdx(line,p){
   const exact=line.indexOf(p);
   if(exact>=0)return exact;
   let best=Infinity,idx=0;
   for(let i=0;i<line.length;i++){
     const d=(line[i][0]-p[0])**2+(line[i][1]-p[1])**2;
     if(d<best){best=d;idx=i}
   }
   return idx;
 }
 function pickMain(from,to,via){
   if(!via.length)return null;
   const dx=(to[0]-from[0])*85300,dy=(to[1]-from[1])*111100,len2=dx*dx+dy*dy||1;
   let best=-1,chosen=via[0];
   for(const p of via){
     const px=(p[0]-from[0])*85300,py=(p[1]-from[1])*111100;
     const t=Math.max(0,Math.min(1,(px*dx+py*dy)/len2));
     const d=Math.hypot(px-t*dx,py-t*dy);
     if(d>best){best=d;chosen=p}
   }
   return chosen;
 }
 function plan(route){
   const line=route.line,from=line[0],to=line[line.length-1];
   let main,via;
   if(Array.isArray(route.via)){
     via=route.via.slice(0,MAX_VIA);
     main=pickMain(from,to,via);
   }else{
     ({main,via}=JingRouting.bends(line,MAX_VIA));
   }
   const web='https://uri.amap.com/navigation?mode=car&from='+fmt(from)+'&to='+fmt(to)+
     (main?'&via='+fmt(main):'')+'&src=JingRoute&callnative=0';
   const baiduWeb=makeBaiduWeb(from,to);
   const stops=[from,...via,to];
   const labels=stops.map((p,i)=>{
     const k=i===stops.length-1?line.length-1:nearestIdx(line,p);
     return route.segments?.[k]?.name||route.segments?.[k-1]?.name||'';
   });
   return {from,to,via,web,baiduWeb,main,stops,labels,viaInfo:route.viaInfo||null};
 }
 function qr(canvas,href){
   const code=qrcode(0,href.length>1200?'L':'M');code.addData(href,'Byte');code.make();
   const n=code.getModuleCount(),s=6;
   canvas.width=canvas.height=s*(n+8);
   const ctx=canvas.getContext('2d');
   ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
   ctx.fillStyle='#0a2033';
   for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(code.isDark(i,j))ctx.fillRect((4+j)*s,(4+i)*s,s,s);
 }
 return {MAX_VIA,make,makeBaidu,makeBaiduWeb,nearestIdx,plan,qr,fmt};
})();
