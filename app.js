const el=id=>document.getElementById(id);
const snapshot=window.JING_POINTS;
let selectedPoints=[];
const pois={start:null,end:null};
const gates=new Map();
// OSM relation 13644491, main campus way 47655362. Each anchor is the
// roadway node outside a mapped gate, not a claim about campus vehicle access.
const campusAccess=[
 {label:'北侧 · 府学路',node:9169947084,road:[116.247426,40.221069]},
 {label:'南侧 · 中石路',node:8962124446,road:[116.247547,40.216822]},
 {label:'东侧 · 亢山路',node:8962098199,road:[116.250610,40.218228]},
 {label:'东北侧 · 府学路',node:9169947065,road:[116.249383,40.221146]}
];
function campusPlace(place){
 if(!place)return false;
 const name=place.name.normalize('NFKC').replace(/[\s()·-]/g,'');
 if(!/^中国石油大学(?:北京)?(?:昌平校区|主校区|校本部|本部)?$/.test(name))return false;
 const [x,y]=pair(place.coord);
 return x>=116.2444&&x<=116.2507&&y>=40.2167&&y<=40.2212;
}
function selectedAccess(field){
 const p=pois[field];
 if(el('engine').value!=='local'||!campusPlace(p)||p.coord!==el(field).value)return null;
 return campusAccess[p.accessIndex||0];
}
function syncAccess(){
 for(const field of ['start','end']){
   const access=selectedAccess(field),row=el(field+'Access'),select=el(field+'Gate');
   row.hidden=!access;
   if(!access)continue;
   if(!select.options.length)for(const [i,item] of campusAccess.entries())select.add(new Option(item.label,String(i)));
   select.value=String(pois[field].accessIndex||0);
 }
}
for(const field of ['start','end']){
 el(field+'Gate').onchange=e=>{
   if(!pois[field])return;
   pois[field].accessIndex=Number(e.target.value);
   clearRoute();closePlaces();
   const choice=selectedAccess(field);
   if(choice){center=choice.road.slice();zoom=16;active=null;loadMap()}
   if(el('start').value&&el('end').value)el('route').requestSubmit();
 };
}
async function endpoint(field,key,signal){
 const initial=el(field).value,poi=pois[field];
 if(!key||!poi||!/^B[0-9A-Za-z]{5,}$/.test(poi.id)||poi.coord!==initial)return initial;
 if(!gates.has(poi.id)){
   const ctrl=new AbortController(),abort=()=>ctrl.abort(),timer=setTimeout(abort,3500);
   signal.addEventListener('abort',abort,{once:true});
   try{
     const q=new URLSearchParams({key,id:poi.id,show_fields:'navi'});
     const res=await fetch('https://restapi.amap.com/v5/place/detail?'+q,{signal:ctrl.signal,cache:'no-store'});
     const data=await res.json(),hit=data.pois?.find(p=>p.id===poi.id);
     if(hit)gates.set(poi.id,hit.navi||{});
   }catch{}finally{clearTimeout(timer);signal.removeEventListener('abort',abort)}
 }
 const nav=gates.get(poi.id),raw=nav?.[field==='start'?'exit_location':'entr_location'];
 if(typeof raw!=='string')return initial;
 const pin=pair(initial);
 const valid=raw.split(';').filter(s=>/^\d+(?:\.\d+)?,\d+(?:\.\d+)?$/.test(s)).map(pair)
   .filter(p=>Math.hypot((p[0]-pin[0])*85300,(p[1]-pin[1])*111100)<450);
 if(!valid.length)return initial;
 return TripLinks.fmt(valid[0]);
}
let check,track=[],activeRequest=null;
try{
 check=JingRouting.index(snapshot?.points);
 el('db').textContent='● '+snapshot.points.length.toLocaleString('zh-CN')+' 个进京证点位';
 el('date').textContent='最新记录 '+snapshot.latest;
 el('update').textContent='本地数据更新于 '+snapshot.updated+'。数据不会实时更新。';
}catch(err){el('db').textContent='点位加载失败，已暂停算路';el('date').textContent=err.message}
const pair=s=>s.split(',').map(Number);
let revision=0;
let savedKey='';
try{savedKey=localStorage.getItem('jingRouteKey')||''}catch{}
const settings=el('settings');
function syncKey(){
  el('key').value=savedKey;
  el('editKey').textContent=savedKey?'Key 设置':'高德设置';
  el('erase').disabled=!savedKey;
}
syncKey();
settings.ontoggle=()=>el('editKey').setAttribute('aria-expanded',String(settings.open));
function configure(){
  settings.open=true;
  settings.scrollIntoView({block:'center'});
  el('key').focus();
}
el('editKey').onclick=()=>{if(settings.open)settings.open=false;else configure()};
function saveKey(value){
  closePlaces();placeCache.clear();gates.clear();
  let stored=false;
  try{
    if(value)localStorage.setItem('jingRouteKey',value);
    else localStorage.removeItem('jingRouteKey');
    stored=(localStorage.getItem('jingRouteKey')||'')===value;
  }catch{}
  el('saveNote').textContent=stored?(value?'Key 已保存在此浏览器。':'Key 已清除，使用本地搜索和地图。'):
    (value?'无法保存，Key 仅本次生效。':'当前页面已停用 Key，未能验证本地删除，请清除此站点的数据。');
  savedKey=value;syncKey();settings.open=false;el('keyStatus').textContent='';
  useStreets=!value;
  if(!value){tile.removeAttribute('src');el('engine').value='local';modeInfo()}
  clearRoute();loadMap();
}
el('erase').onclick=()=>saveKey('');
el('reload').onclick=()=>{
  const value=el('key').value.trim();
  if(!value||/\s/.test(value)){el('keyStatus').textContent='请粘贴完整 Key，内容不能包含空格。';return}
  saveKey(value);
};
el('key').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();el('reload').click()}};
function clearRoute(){
 syncAccess();
 el('accessNote').hidden=true;el('accessNote').textContent='';
 transfer=null;chosenRoute=null;
 el('search').textContent='自动查找绕行路线';el('whole').hidden=true;el('tripTitle').hidden=true;el('nativeLink').value='';
 el('wayList').replaceChildren();el('webGo').removeAttribute('href');
 revision++;
 activeRequest?.abort();
 track=[];selectedPoints=[];
 el('choices').replaceChildren();el('comparison').textContent='';
 el('countsNote').hidden=true;el('notice').classList.remove('warn');
 el('itinerary').textContent='';el('legendLine').textContent='━ 已检查路线';el('legendLine').style.color='';
 el('search').disabled=false;
 el('result').hidden=true;
 el('go').removeAttribute('href');el('legList').replaceChildren();el('legs').hidden=true;el('legs').open=false;
 el('link').value='';
 el('error').textContent='';
}
el('route').oninput=e=>{
  if(['os','scaleFix','key','startGate','endGate'].includes(e.target.id))return;
  clearRoute();
};
// Pace all driving calls in this page, even across separate planning runs.
let nextDriveAt=0;
const driveGap=1250;
const rateError=d=>['10014','10019','10020','10021'].includes(String(d.infocode))||
  /QPS_HAS_EXCEEDED_THE_LIMIT/i.test(String(d.info||''));
function pause(ms,signal){
 return new Promise((resolve,reject)=>{
   function stop(){clearTimeout(timer);reject(Object.assign(Error('已取消'),{cancelled:true}))}
   const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve()},ms);
   if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});
 });
}
async function driving(q,root,show){
 for(let attempt=0;attempt<3;attempt++){
   const wait=Math.max(0,nextDriveAt-performance.now());
   if(wait>0)await pause(Math.ceil(wait),root.signal);
   if(root.signal.aborted)throw Object.assign(Error('已取消'),{cancelled:true});
   const ctrl=new AbortController(),abort=()=>ctrl.abort();
   root.signal.addEventListener('abort',abort,{once:true});
   const timer=setTimeout(abort,12000);
   let data,after=0;
   try{
     nextDriveAt=performance.now()+driveGap;
     const res=await fetch('https://restapi.amap.com/v5/direction/driving?'+q,{signal:ctrl.signal,cache:'no-store'});
     if(res.status===429){
       after=Number(res.headers.get('Retry-After'))*1000||0;
       data={infocode:10021};
     }else{
       if(!res.ok)throw Error('HTTP '+res.status);
       data=await res.json();
     }
   }finally{
     clearTimeout(timer);root.signal.removeEventListener('abort',abort);
   }
   if(data.status=='1')return data.route?.paths??(String(data.count)==='0'?[]:undefined);
   if(!rateError(data))throw Error('高德返回 '+(data.info||data.infocode||'未知错误'));
   const delay=Math.max([2000,4000,6000][attempt],after);
   nextDriveAt=performance.now()+delay;
   if(attempt===2||delay>15000){
     throw Object.assign(Error('高德正在限流，当前未完成全部路线检查。请稍后再试。'),{fatal:true});
   }
   show('高德暂时限流，'+Math.ceil(delay/1000)+' 秒后自动重试当前方案（'+(attempt+1)+'/2）…');
 }
}
let transfer=null,chosenRoute=null;
const isPhone=/iPhone|iPad|iPod|Android/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
el('os').value=/Android/i.test(navigator.userAgent)?'android':'ios';
async function copyText(value,btn,field){
 try{await navigator.clipboard.writeText(value);btn.textContent='已复制'}
 catch{
   field.focus();field.select();
   let ok=false;try{ok=document.execCommand('copy')}catch{}
   btn.textContent=ok?'已复制':'已选中，请手动复制';
 }
}
function pointName(i){
 const dest=transfer.stops.length-1;
 return i===0?'起点':i===dest?'终点':'P'+i;
}
function openStop(i){
 center=transfer.stops[i].slice();zoom=17;active=null;loadMap();map.scrollIntoView({block:'center'});
}
function links(route){
 transfer=TripLinks.plan(route);
 el('wayList').replaceChildren();
 transfer.stops.forEach((p,i)=>{
   const btn=document.createElement('button');btn.type='button';
   btn.textContent=pointName(i)+(transfer.labels[i]?' '+transfer.labels[i]:'');
   if(i&&i<transfer.stops.length-1)btn.dataset.stop=i;
   btn.title='地图定位 · '+TripLinks.fmt(p);btn.onclick=()=>openStop(i);
   el('wayList').append(btn);
 });
 el('link').value=el('webGo').href=transfer.web;
 el('webNote').textContent=transfer.main?'网页链接只带 P'+(transfer.via.indexOf(transfer.main)+1)+'。请用上方直达链接把全部途经点交给 App。':'网页只用于预览起终点。';
 el('copyWeb').textContent='复制预览链接';
 el('browserPreview').open=false;
 updateDevice();
}
function updateDevice(){
 if(!transfer)return;
 const {from,to,via,stops,web}=transfer;
 const os=el('os').value,label=os==='ios'?'iPhone':'安卓';
 const native=TripLinks.make(os,from,to,via);
 const safe=TripLinks.make(os,from,to,via,true);
 el('nativeLink').value=native;
 el('go').hidden=!isPhone;el('go').setAttribute('href',native);
 el('go').textContent='打开高德地图'+(via.length?' · '+via.length+' 个途经点':'');
 el('copy').textContent='复制 '+label+' 高德直达链接';
 el('handoff').textContent=transfer.viaInfo?.verified
   ?(transfer.viaInfo.sufficient
     ?(via.length?'直达链接带 '+via.length+' 个必要途经点（高德上限 15 个）。已按自适应路网逐段核验不经过点位，点下方名称可在地图核对。'
       :'直达路线已避开收录点位，无需额外途经点（高德上限 15 个）。')
     :'已达高德上限 '+via.length+' 个途经点，仍有 '+transfer.viaInfo.unsafeCount+' 段在自适应算路时可能经过点位，建议使用下方分段导航。')
   :'直达链接带 '+via.length+' 个途经点（高德上限 15 个）。点下方名称可在地图核对位置。';
 el('qrWrap').hidden=isPhone;el('manual').open=!isPhone;
 if(!isPhone){
   try{TripLinks.qr(el('qr'),safe);el('qr').hidden=false;
     el('qrHint').textContent='用'+label+'相机扫码尝试打开高德。若无法识别，请复制下方直达链接。'}
   catch{el('qr').hidden=true;el('qrHint').textContent='本机未生成二维码，请复制下方链接。'}
 }
 el('phoneTip').textContent=isPhone?'高德会重新算路，请核对起终点和途经点。若有遗漏，可使用分段导航。':(os==='ios'?'发到 iPhone 后，复制整条 iosamap:// 链接，粘贴到 Safari 地址栏并前往。':'请用手机系统浏览器打开直达链接。')+
 '打开后请核对'+(via.length?' P1'+(via.length>1?' 至 P'+via.length:'')+' 是否齐全。':'起终点。')+'高德仍会重新算路。';
 el('legs').hidden=!via.length;el('legs').open=false;el('legList').replaceChildren();
 if(via.length)for(let i=1;i<stops.length;i++){
   const url=TripLinks.make(os,stops[i-1],stops[i]);
   const a=document.createElement('a');a.href=url;
   a.textContent='第 '+i+' 段 · '+pointName(i-1)+' 至 '+pointName(i);
   const btn=document.createElement('button');btn.type='button';btn.textContent='复制这一段';
   btn.onclick=()=>{
     let input=btn.nextElementSibling;
     if(!input||input.tagName!=='INPUT'){
       input=document.createElement('input');input.readOnly=true;input.value=url;input.setAttribute('aria-label','分段链接');btn.after(input);
     }
     copyText(url,btn,input);
   };
   el('legList').append(a,btn);
 }
}
el('os').onchange=updateDevice;
el('copy').onclick=()=>copyText(el('nativeLink').value,el('copy'),el('nativeLink'));
el('copyWeb').onclick=()=>copyText(el('link').value,el('copyWeb'),el('link'));
function renderResults(ans){
 const candidates=ans.options||[ans];
 const km=c=>(c.route.distance/1000).toFixed(2);
 el('result').hidden=false;el('search').textContent='重新规划路线';
 if(ans.local){
   el('countsNote').hidden=false;
   el('comparison').textContent=ans.count?
     '没有找到零点位路线。已比较的方案中最少 '+ans.count+' 个点位。':
     '有 '+candidates.filter(c=>!c.count).length+' 条候选路线未接近已收录点位。';
   candidates.forEach((c,i)=>{
     const btn=document.createElement('button'),left=document.createElement('span'),right=document.createElement('span');
     btn.type='button';btn.classList.toggle('warn',c.count>0);
     left.textContent=(i===0?'推荐 · ':'')+c.kind;
     right.textContent=km(c)+' 公里 · '+c.count+' 个点位';
     btn.append(left,right);btn.onclick=()=>choose(i);el('choices').append(btn);
   });
 }
 function choose(i){
   const c=candidates[i];
   [...el('choices').children].forEach((btn,j)=>btn.setAttribute('aria-pressed',String(i===j)));
   track=c.route.line;selectedPoints=c.points||[];chosenRoute=c.route;
   el('whole').hidden=el('tripTitle').hidden=false;
   el('tripTitle').textContent=(c.kind||'高德路线')+' · '+km(c)+' 公里 · '+(c.count||0)+' 个点位';
   el('notice').classList.toggle('warn',!!c.count);
   el('legendLine').textContent=c.count?'━ 附近有点位':'━ 已检查路线';
   el('legendLine').style.color=c.count?'#a44705':'';
   if(c.local){
     const [d0,d1]=[0,1].map(k=>{
       const p=pair(el(k?'end':'start').value),q=track[k?track.length-1:0];
       return Math.round(Math.hypot((p[0]-q[0])*85300,(p[1]-q[1])*111100));
     });
     const notes=[];
     for(const k of [0,1]){
       const label=k?'终点':'起点',gate=ans.entry?.[k];
       if(gate)notes.push('驾车'+label+'在校门外（'+gate.label+'）。');
       else if(c.expanded?.[k]){
         const road=(k?c.route.segments.at(-1):c.route.segments[0])?.name||'附近道路';
         notes.push(label+'附近未匹配到连通道路，已改接'+road+'，距选点约 '+(k?d1:d0)+' 米。');
       }
     }
     if(notes.length){
       const note=el('accessNote');
       note.hidden=false;note.classList.toggle('warn',!!c.expanded?.some(Boolean));
       note.textContent=notes.join('')+(ans.entry?.some(Boolean)?'可在上方切换校门，不含校内行程。':'请核对接驳位置。');
     }
     el('notice').textContent='本地规划 · '+km(c)+' 公里 · '+c.count+' 个点位。'+
       (ans.gateNote||'')+(c.minor>0?'含约 '+c.minor+' 米住宅区或服务道路。':'')+
       (c.adjusted?'附近道路不通或距选点较远，已换接入道路。':'')+
       '驾车起点距所选位置约 '+d0+' 米，终点约 '+d1+' 米。'+
       (c.adjusted||Math.max(d0,d1)>15?'请核对实际出入口，未规划这两段接驳。':'')+
       (c.nearRoads.length?'沿线邻近点位的道路有 '+c.nearRoads.join('、')+'。':'');
     el('itinerary').textContent=c.names.length?'主要道路（略去无名路段） · '+c.names.join(' → '):'';
   }else{
     const duration=c.route.duration?'，约 '+Math.ceil(c.route.duration/60)+' 分钟':'';
     el('notice').textContent='找到候选路线 · '+km(c)+' 公里'+duration+'。已检查 '+c.checked+' 条，绿色路线未经过已收录点位的 40 米范围。';
   }
   active=null;links(c.route);
   if(!savedKey)useStreets=true;
   fitTrack();
   map.scrollIntoView({block:'center'});
 }
 choose(0);
}
el('route').onsubmit=async e=>{
 e.preventDefault();clearRoute();paint();
 const id=revision,key=savedKey;
 const show=msg=>{if(id===revision)el('error').textContent=msg};
 if(!check)return show('缺少有效点位，无法判断是否可绕行。');
 const local=el('engine').value==='local';
 if(!key&&!local){configure();return show('请先配置高德 Web 服务 Key。')}
 let origin=el('start').value,destination=el('end').value;
 if(!origin||!destination)return show('请从搜索结果或地图中选定起点和终点。');
 el('settings').open=false;el('search').disabled=true;
 const root=activeRequest=new AbortController();
 async function request(params){
   if(id!==revision)throw Object.assign(Error('已取消'),{cancelled:true});
   const q=new URLSearchParams({key,origin,destination,show_fields:'polyline,cost',...params});
   return driving(q,root,show);
 }
 try{
   const original=[origin,destination];
   const entry=[selectedAccess('start'),selectedAccess('end')];
   if(entry[0])origin=TripLinks.fmt(entry[0].road);
   if(entry[1])destination=TripLinks.fmt(entry[1].road);
   if(key&&((!entry[0]&&pois.start?.id)||(!entry[1]&&pois.end?.id))){
     show('核对高德提供的出入口…');
     if(!entry[0])origin=await endpoint('start',key,root.signal);
     if(id!==revision)return;
     if(!entry[1])destination=await endpoint('end',key,root.signal);
     if(id!==revision)return;
   }
   const fromGate=original[0]!==origin,toGate=original[1]!==destination;
   const exact=[fromGate||el('startQuery').value==='地图选点',toGate||el('endQuery').value==='地图选点'];
   const ans=local?await LocalDrive.search(window.JING_ROADS,pair(origin),pair(destination),check,root.signal,show,exact):await JingRouting.search(pair(origin),pair(destination),check,request,
     (n,k)=>show('第 '+n+' 次算路 · 已检查 '+k+' 条候选路线…'));
   if(id!==revision)return;
   if(!ans.route)return show(ans.message);
   show('');
   ans.entry=entry;
   ans.gateNote=(fromGate&&!entry[0]?'起点按高德出口接路。':'')+(toGate&&!entry[1]?'终点按高德入口接路。':'');
   renderResults(ans);
 }catch(err){show('查询失败，无法判断是否可绕行。'+(err.name==='AbortError'?'高德请求超时。':err.message))}
 finally{if(id===revision){activeRequest=null;el('search').disabled=false}}
};
let showPoints=true;
el('togglePoints').onclick=()=>{
 showPoints=!showPoints;
 el('togglePoints').textContent=showPoints?'隐藏红点':'显示红点';
 el('togglePoints').setAttribute('aria-pressed',String(showPoints));
 draw();
};
function modeInfo(){
 el('engineInfo').textContent=el('engine').value==='online'?'使用高德驾车服务生成候选路线，再在本页检查点位。':
 window.JING_ROADS?'北京路网 · '+window.JING_ROADS.date+'。先比较点位数，相同时优先少走小区路和服务道路。仅处理部分禁转规则，不含实时路况或临时管制。':'本地路网加载失败，请刷新重试或切换高德在线。';
}
modeInfo();
el('engine').onchange=()=>{clearRoute();modeInfo();paint()};
let center=[116.4074,39.9042],zoom=12,active='start',ready=false,seq=0,drag=null;
const map=el('map'),tile=el('tile'),hint=t=>el('hint').textContent=t;
function project([x,y],z=zoom){
 const n=256*2**z;
 return [(x+180)/360*n,(1-Math.asinh(Math.tan(y*Math.PI/180))/Math.PI)*n/2];
}
function invert([x,y],z=zoom){
 const n=256*2**z;
 return [x/n*360-180,Math.atan(Math.sinh(Math.PI*(1-2*y/n)))*180/Math.PI];
}
function offset(dx,dy){
 const [x,y]=project(center);
 return invert([x+dx,y+dy]);
}
function fitTrack(){
 if(!track.length)return;
 const box=[...track,pair(el('start').value),pair(el('end').value)].map(p=>project(p,0));
 const xs=box.map(p=>p[0]),ys=box.map(p=>p[1]);
 const l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys);
 center=invert([(l+r)/2,(t+b)/2],0);
 zoom=Math.max(4,Math.min(17,Math.floor(Math.log2(Math.min(680/(r-l),480/(b-t))))));
 loadMap();
}
const layer=el('layer'),ctx=layer.getContext('2d');
function draw(){
 const [cx,cy]=project(center);
 const pixel=p=>{const [x,y]=project(p);return [400+x-cx,300+y-cy]};
 layer.style.transform='';
 ctx.clearRect(0,0,800,600);
 el('preview').hidden=ready||!check;el('preview').textContent='正在载入底图，请稍候…';
 if(!check)return;
 const r=40*256*2**zoom/(40075017*Math.cos(center[1]*Math.PI/180));
 // Render every coordinate directly. A grid centroid can land far from any street.
 if(showPoints){
   const visible=[];
   for(const point of snapshot.points){
     const [x,y]=pixel(point);
     if(x < -r-6||x>806+r||y < -r-6||y>606+r)continue;
     visible.push([x,y]);
   }
   if(zoom>=15){
     ctx.fillStyle='#d84e301b';ctx.strokeStyle='#ba41255c';ctx.lineWidth=1.2;
     for(const [x,y] of visible){
       ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fill();ctx.stroke();
     }
   }
   const radius=zoom<11?1.6:zoom<13?2.2:zoom<15?3.5:5.5;
   ctx.fillStyle=zoom<11?'#c83a27b9':'#d4301c';
   ctx.lineWidth=zoom>=15?2.2:1;ctx.strokeStyle='#ffffff';
   for(const [x,y] of visible){
     ctx.beginPath();ctx.arc(x,y,radius,0,2*Math.PI);ctx.fill();
     if(zoom>=13)ctx.stroke();
   }
 }
 if(track.length){
   ctx.beginPath();ctx.lineJoin='round';ctx.lineCap='round';
   track.forEach((p,i)=>i?ctx.lineTo(...pixel(p)):ctx.moveTo(...pixel(p)));
   ctx.lineWidth=12;ctx.strokeStyle='#ffffff';ctx.stroke();
   ctx.lineWidth=7;ctx.strokeStyle=selectedPoints.length?'#d56b0d':'#00836b';ctx.stroke();
   // Mark the original search pins separately from the actual driving endpoints.
   for(const [field,road] of [['start',track[0]],['end',track[track.length-1]]]){
     const q=el(field).value;if(!q)continue;
     const [px,py]=pixel(pair(q)),[rx,ry]=pixel(road);
     if(Math.hypot(px-rx,py-ry)<10)continue;
     ctx.save();ctx.lineWidth=2.5;ctx.strokeStyle='#43556b';ctx.setLineDash([7,5]);
     ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(rx,ry);ctx.stroke();
     ctx.setLineDash([]);ctx.fillStyle='white';ctx.beginPath();ctx.arc(px,py,6,0,2*Math.PI);ctx.fill();ctx.stroke();ctx.restore();
   }
   if(transfer){
     const occupied=[pixel(track[0]),pixel(track.at(-1))];
     ctx.save();ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 17px system-ui';
     transfer.via.forEach((p,i)=>{
       const [x,y]=pixel(p);if(x<0||x>800||y<0||y>600)return;
       const offsets=[[0,0],[0,-40],[40,0],[0,40],[-40,0],[40,-40],[-40,40],[-40,-40],[40,40]];
       const [dx,dy]=offsets.find(([dx,dy])=>x+dx>=21&&x+dx<=779&&y+dy>=21&&y+dy<=579&&
         occupied.every(([u,v])=>Math.hypot(x+dx-u,y+dy-v)>=39))||[0,0];
       occupied.push([x+dx,y+dy]);
       if(dx||dy){
         ctx.strokeStyle='#2255ac';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+dx,y+dy);ctx.stroke();
         ctx.fillStyle='#2255ac';ctx.beginPath();ctx.arc(x,y,5,0,2*Math.PI);ctx.fill();
       }
       ctx.beginPath();ctx.arc(x+dx,y+dy,17,0,Math.PI*2);
       ctx.fillStyle='#204fa3';ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=2.5;ctx.stroke();
       ctx.fillStyle='#fff';ctx.fillText('P'+(i+1),x+dx,y+dy+.5);
     });
     ctx.restore();
   }

   if(showPoints)for(const point of selectedPoints){
     const [x,y]=pixel(point);
     ctx.beginPath();ctx.arc(x,y,7,0,2*Math.PI);ctx.lineWidth=3;ctx.strokeStyle='white';
     ctx.fillStyle='#bb2517';ctx.fill();ctx.stroke();
   }
 }
}
function paint(){
 draw();
 const [cx,cy]=project(center);
 for(const [field,btn,pin,title] of [['start','sPick','pStart','起点'],['end','ePick','pEnd','终点']]){
 const val=el(field).value,p=el(pin);
 el(btn).setAttribute('aria-pressed',String(active===field));
 el(btn).classList.toggle('active',active===field);
 p.hidden=true;
 if(!val||!ready)continue;
 const pinCoord=track.length&&active!==field?(field==='start'?track[0]:track.at(-1)):pair(val);
 const [x,y]=project(pinCoord),u=x-cx+400,v=y-cy+300;
 p.hidden=u<0||u>800||v<0||v>600;
 p.style.left=u/8+'%';p.style.top=v/6+'%';
 }
 if(ready)hint(active?'可拖动地图，轻点选'+(active==='start'?'起点':'终点'):track.length?(selectedPoints.length?'橙色路线附近有收录点位，放大可核对。':'绿色为已检查路线，可放大核对细节。'):'两点已选好，可开始查找绕行路线。');
}
const street=el('street');
let useStreets=!savedKey;

function baseStatus(){
 el('baseSwitch').setAttribute('aria-pressed',String(useStreets));
 el('baseSwitch').textContent=useStreets?'高德底图':'本地底图';
 el('mapStatus').textContent=(useStreets?'本地道路':ready?'高德底图':'点位预览')+' · '+zoom+' 级';
}
function drawStreets(g){
 const ctx=street.getContext('2d'),[cx,cy]=project(center);
 const [w,n]=offset(-450,-350),[e,s]=offset(450,350);
 const west=w*1e6,east=e*1e6,north=n*1e6,south=s*1e6;
 const {x,y,to,from,speed}=g;
 const paths=[new Path2D(),new Path2D(),new Path2D()];
 const labels=new Map();
 ctx.fillStyle='#e9f0ef';ctx.fillRect(0,0,800,600);
 ctx.lineCap='round';ctx.lineJoin='round';
 function pixel(i){
   const [px,py]=project([x[i]/1e6,y[i]/1e6]);
   return [px-cx+400,py-cy+300];
 }
 for(let i=0;i<to.length;i++){
   const a=from[i],b=to[i],v=speed[i]&255;
   if((x[a]<west&&x[b]<west)||(x[a]>east&&x[b]>east)||
      (y[a]<south&&y[b]<south)||(y[a]>north&&y[b]>north))continue;
   const type=(speed[i]&256)||v>=45?2:v>=28?1:0;
   if((zoom<11&&type<2)||(zoom<14&&!type))continue;
   const path=paths[type];
   const [x0,y0]=pixel(a),[x1,y1]=pixel(b);
   path.moveTo(x0,y0);path.lineTo(x1,y1);
   if(!track.length&&g.labels&&type>=(zoom<14?2:1)){
     const name=g.labels(i),xx=(x0+x1)/2,yy=(y0+y1)/2;
     if(!name||name.length>10||xx<44||xx>756||yy<28||yy>572)continue;
     const weight=type*2000+Math.hypot(x1-x0,y1-y0)-Math.hypot(xx-400,yy-300)*.2;
     if(!labels.has(name)||labels.get(name).weight<weight)labels.set(name,{xx,yy,weight});
   }
 }
 const scale=Math.min(1,2**(zoom-17));
 for(let i=0;i<3;i++){
   const width=Math.max([1.6,2.7,4.5][i],[4,8,12][i]*scale);
   ctx.lineWidth=width+2;ctx.strokeStyle=['#bacdcf','#90aeb7','#bf9d65'][i];ctx.stroke(paths[i]);
   ctx.lineWidth=width;ctx.strokeStyle=i===2?'#ffde96':'white';ctx.stroke(paths[i]);
 }
 if(!track.length&&labels.size){
   ctx.save();ctx.font='600 24px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
   ctx.strokeStyle='#fffffff2';ctx.lineWidth=6;ctx.fillStyle='#2d5054';
   const blocks=[];
   for(const field of ['start','end'])if(el(field).value){
     const [x,y]=project(pair(el(field).value));blocks.push([400+x-cx,300+y-cy,38]);
   }
   for(const [name,{xx,yy}] of [...labels].sort((a,b)=>b[1].weight-a[1].weight)){
     const w=ctx.measureText(name).width/2;
     if(xx<w+12||xx>788-w||blocks.some(([x,y,r])=>Math.abs(y-yy)<78&&Math.abs(x-xx)<w+r+45))continue;
     ctx.strokeText(name,xx,yy);ctx.fillText(name,xx,yy);blocks.push([xx,yy,w]);
     if(blocks.length>9)break;
   }
   ctx.restore();
 }
 if(zoom>=12&&chosenRoute?.segments){
   const blocks=[track[0],track.at(-1),...(transfer?.via||[])].map(p=>{
     const [x,y]=project(p);return [400+x-cx,300+y-cy,32,32]
   });
   // Keep road names out of the painted route, including long straight segments.
   for(let i=1;i<track.length;i++){
     const [a,b]=project(track[i-1]),[u,v]=project(track[i]);
     const n=Math.max(1,Math.ceil(Math.hypot(u-a,v-b)/10));
     for(let j=0;j<=n;j++){
       const x=400+(a-cx)+(u-a)*j/n,y=300+(b-cy)+(v-b)*j/n;
       if(x>=-8&&x<=808&&y>=-8&&y<=608)blocks.push([x,y,8,8]);
     }
   }
   const sections=new Map();
   chosenRoute.segments.forEach(({name,length},i)=>{
     if(!name||length<.1)return;
     const [u,v]=project(track[i]),[tx,ty]=project(track[i+1]);
     const x=400+(u+tx)/2-cx,y=300+(v+ty)/2-cy;
     if(x<15||x>785||y<15||y>585)return;
     if(!sections.has(name))sections.set(name,{length:0,pts:[]});
     const segment=sections.get(name);segment.length+=length;segment.pts.push([x,y,length]);
   });
   ctx.font='bold 19px "Microsoft YaHei",sans-serif';ctx.lineWidth=4;ctx.strokeStyle='#fff';
   ctx.fillStyle='#264453';ctx.textAlign='center';ctx.textBaseline='middle';
   for(const [name,part] of [...sections.entries()].sort((a,b)=>b[1].length-a[1].length).slice(0,6)){
     const r=ctx.measureText(name).width/2+5;
     findSpot:for(const [x,y] of part.pts.sort((a,b)=>b[2]-a[2]))for(const [px,py] of [[x,y-29],[x,y+29],[x+r+18,y],[x-r-18,y]]){
       if(px<r||px>800-r||py<18||py>582||blocks.some(([bx,by,rx,ry])=>Math.abs(bx-px)<r+rx&&Math.abs(by-py)<14+ry))continue;
       ctx.strokeText(name,px,py);ctx.fillText(name,px,py);blocks.push([px,py,r,14]);break findSpot;
     }
   }
   ctx.textAlign='start';ctx.textBaseline='alphabetic';
 }
}
el('baseSwitch').onclick=()=>{
   if(useStreets&&!savedKey){configure();el('keyStatus').textContent='使用高德底图需要 Web 服务 Key。';return}
   useStreets=!useStreets;loadMap()
 };
 el('whole').onclick=()=>{active=null;fitTrack()};
 try{if(localStorage.getItem('jingAlignment')==='0')el('scaleFix').value='0'}catch{}
 el('scaleFix').onchange=()=>{try{localStorage.setItem('jingAlignment',el('scaleFix').value)}catch{}if(!useStreets)loadMap()};
function loadMap(){
 const key=savedKey,token=++seq;
 ready=false;drag=null;tile.hidden=true;tile.style.transform='';
 street.hidden=true;street.style.transform='';paint();baseStatus();
 if(useStreets){
   hint('正在加载北京路网，首次约 11 MB…');
   LocalDrive.open(window.JING_ROADS).then(async g=>{
     if(token!==seq)return;
     drawStreets(g);street.hidden=false;ready=true;paint();baseStatus();
     if(!g.labels){try{await LocalDrive.namesFor(g);if(token===seq&&g.labels)drawStreets(g)}catch{}}
   }).catch(err=>{if(token===seq){el('preview').textContent='请刷新网页重试，或使用高德底图';hint('路网显示失败，'+err.message)}});
   return;
 }
 if(!key){useStreets=true;loadMap();return}
 hint('正在加载高德地图…');
 center=center.map(v=>+v.toFixed(6));
 const img=new Image();
 img.onload=()=>{
   if(token!==seq)return;
   if(img.naturalWidth!==800||img.naturalHeight!==600){
     el('saveNote').textContent='高德底图尺寸不匹配，已切换至本地地图。';
     useStreets=true;loadMap();return;
   }
   tile.src=img.src;tile.hidden=false;ready=true;paint();baseStatus();
 };
 img.onerror=()=>{if(token===seq){el('saveNote').textContent=(el('saveNote').textContent.startsWith('高德底图')?'':el('saveNote').textContent.split('高德底图')[0])+'高德底图加载失败，已切换至本地地图。请检查网络或 Key。';useStreets=true;loadMap()}};
 // The supplied AMap screenshot has twice the pixel span of the overlay.
 const requestedZoom=zoom-Number(el('scaleFix').value);
 img.src='https://restapi.amap.com/v3/staticmap?location='+center.join(',')+'&size=800*600&zoom='+requestedZoom+'&scale=1&key='+encodeURIComponent(key);
}
function select(field){
 closePlaces();active=field;
 if(el(field).value){center=pair(el(field).value);zoom=17;loadMap();map.scrollIntoView({block:'center'})}else paint();
}
el('sPick').onclick=()=>select('start');el('ePick').onclick=()=>select('end');
el('reset').onclick=()=>{center=[116.4074,39.9042];zoom=11;loadMap()};
el('minus').onclick=()=>{zoom=Math.max(4,zoom-1);loadMap()};
el('plus').onclick=()=>{zoom=Math.min(17,zoom+1);loadMap()};
function changed(){
 el('route').oninput({target:map});
 active=!el('start').value?'start':!el('end').value?'end':null;paint();
}
el('swap').onclick=()=>{
 [pois.start,pois.end]=[pois.end,pois.start];
 closePlaces();
 for(const [suffix,attr] of [['','value'],['Query','value'],['Detail','textContent']]){
   const s=el('start'+suffix),t=el('end'+suffix);
   [s[attr],t[attr]]=[t[attr],s[attr]];
 }
 changed();
};
map.onpointerdown=e=>{
 if(!ready||!e.isPrimary||e.button!==0)return;
 map.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,e.pointerId];
};
map.onpointermove=e=>{
 if(!drag||drag[2]!==e.pointerId)return;
 tile.style.transform='translate('+(e.clientX-drag[0])+'px,'+(e.clientY-drag[1])+'px)';
 street.style.transform=layer.style.transform=tile.style.transform;
 el('pStart').hidden=el('pEnd').hidden=true;
};
map.onpointercancel=()=>{drag=null;street.style.transform=tile.style.transform='';paint()};
map.onpointerup=e=>{
 if(!ready||!drag||drag[2]!==e.pointerId)return;
 const dx=e.clientX-drag[0],dy=e.clientY-drag[1],r=map.getBoundingClientRect();
 drag=null;street.style.transform=tile.style.transform='';
 if(Math.hypot(dx,dy)>5){
 center=offset(-dx*800/r.width,-dy*600/r.height);loadMap();return;
 }
 paint();
 if(!active){hint('请点起点或终点旁的「地图选点」。');return}
 const pos=offset((e.clientX-r.left)*800/r.width-400,(e.clientY-r.top)*600/r.height-300);
 closePlaces();
 const position=pos.map(v=>v.toFixed(6)).join(',');
 pois[active]=null;el(active).value=position;
 el(active+'Query').value='地图选点';
 el(active+'Detail').textContent=position;
 changed();
};
// Only a confirmed suggestion or a map tap can set the coordinates.
const placeCache=new Map(),placeFields=['start','end'];
let placeSeq=0,debounce,lookup;
function closePlaces(){
 ++placeSeq;
 clearTimeout(debounce);lookup?.abort();
 for(const field of placeFields){
   const input=el(field+'Query'),list=el(field+'List');
   input.setAttribute('aria-expanded','false');
   input.removeAttribute('aria-activedescendant');
   list.hidden=true;list.replaceChildren();
   if(!el(field).value)el(field+'Detail').textContent='';
 }
}
function normalizePlaces(tips){
 const items=[],seen=new Set();
 const text=v=>typeof v==='string'?v.trim():'';
 for(const item of tips){
   const name=text(item?.name),location=text(item?.location);
   if(!name||!/^\d+(?:\.\d+)?,\s*\d+(?:\.\d+)?$/.test(location))continue;
   const point=pair(location);
   if(point[0]>180||point[1]>85||point.some(n=>!n))continue;
   const coord=point.map(n=>n.toFixed(6)).join(',');
   if(seen.has(name+coord))continue;
   seen.add(name+coord);
   const district=text(item.district)||text(item.cityname)+text(item.adname);
   const address=text(item.address);
   const detail=[district,address].filter(Boolean).join(' · ')||coord;
   items.push({id:text(item.id),name,coord,detail});
 }
 return items.slice(0,10);
}
async function placeRequest(query,key,signal){
 if(placeCache.has(query))return placeCache.get(query);
 async function get(path,params){
   const q=new URLSearchParams({key,keywords:query,...params});
   const res=await fetch('https://restapi.amap.com/'+path+'?'+q,{signal,cache:'no-store'});
   if(!res.ok)throw Error('HTTP '+res.status);
   return res.json();
 }
 const data=await get('v3/assistant/inputtips',{city:'110000',citylimit:'false',datatype:'poi'});
 let items;
 if(data.status=='1'&&Array.isArray(data.tips))items=normalizePlaces(data.tips);
 if((items?.length===0&&data.tips?.length)||String(data.infocode)==='10012'||data.info==='INSUFFICIENT_PRIVILEGES'){
   // Some keyword suggestions have no coordinates. Only offer geolocated POIs.
   const places=await get('v5/place/text',{region:'110000',city_limit:'false',page_size:'10'});
   if(places.status=='1'&&Array.isArray(places.pois))items=normalizePlaces(places.pois);
   else throw Error(places.info||'地点查询不可用');
 }
 if(!items)throw Error(data.info||'未返回可用的搜索结果');
 if(!signal.aborted){
   if(placeCache.size>=30)placeCache.delete(placeCache.keys().next().value);
   placeCache.set(query,items);
 }
 return items;
}
function localPlaces(query){
 const clean=t=>t.normalize('NFKC').toLowerCase().replace(/[\s·()（）-]/g,'').replace(/地铁站/g,'站');
 const q=clean(query).replace(/^北京市?/,'')||clean(query);
 if(!q)return [];
 const results=[];
 for(const [name,kind,lon,lat] of (window.JING_PLACES||[])){
   const n=clean(name);
   const k=n.indexOf(q);
   let score=k===0?(n===q?0:1):k>0?2:3;
   if(k<0){
     if(q.length<2)continue;
     let i=0;
     for(const ch of n)if(ch===q[i])i++;
     if(i!==q.length)continue;
   }
   const point=[lon,lat],coord=TripLinks.fmt(point);
   results.push({id:'',name,coord,detail:'本地 · '+kind+' · '+coord,score:score*100+n.length+(kind==='地铁站'?-0.5:0)});
 }
 return results.sort((a,b)=>a.score-b.score).slice(0,10);
}
function setupPlace(field){
 const input=el(field+'Query'),list=el(field+'List'),detail=el(field+'Detail'),coord=el(field);
 let selected=-1,composing=false;
 function choose(place){
   closePlaces();
   pois[field]={...place};input.value=place.name;coord.value=place.coord;detail.textContent=place.detail;
   input.blur();changed();
   center=pair(place.coord);zoom=selectedAccess(field)?15:16;loadMap();
 }
 function render(items){
   selected=-1;
   if(!items.length){detail.textContent='没有匹配的地点。可换关键词、使用地图选点或配置高德搜索。';return}
   detail.textContent='';
   for(const [i,item] of items.entries()){
     const row=document.createElement('button'),addr=document.createElement('span');
     row.type='button';row.setAttribute('role','option');row.setAttribute('aria-selected','false');
     row.id=field+'Option'+i;row.tabIndex=-1;
     row.textContent=item.name;addr.textContent=item.detail;row.append(addr);
     row.onmousedown=e=>e.preventDefault();
     row.onclick=()=>choose(item);list.append(row);
   }
   input.setAttribute('aria-expanded','true');list.hidden=false;
 }
 function search(delay){
   closePlaces();selected=-1;
   const key=savedKey,query=input.value.trim(),token=placeSeq;
   if(!query||composing)return;
   if(!key){debounce=setTimeout(()=>{if(token===placeSeq)render(localPlaces(query))},Math.min(delay,140));return}
   detail.textContent='正在搜索…';
   debounce=setTimeout(async()=>{
     const ctrl=lookup=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),9000);
     try{
       const items=await placeRequest(query,key,ctrl.signal);
       if(token===placeSeq&&input.value.trim()===query)render(items.length?items:localPlaces(query));
     }catch(err){
       if(token===placeSeq){
         const offline=localPlaces(query);render(offline);
         detail.textContent=offline.length?'高德查询暂不可用，已显示本地结果。':'未能查询到地点，请检查 Key 或使用地图选点。';
       }
     }finally{clearTimeout(timeout)}
   },delay);
 }
 input.oncompositionstart=()=>{composing=true;closePlaces()};
 input.oncompositionend=()=>{composing=false;search(300)};
 input.oninput=e=>{
   pois[field]=null;coord.value='';active=field;clearRoute();paint();
   if(composing||e.isComposing){closePlaces();return}
   search(300);
 };
 input.onfocus=()=>{
   closePlaces();
   if(!coord.value){active=field;paint();if(input.value.trim())search(200)}
   else input.select();
 };
 input.onkeydown=e=>{
   if(composing||e.isComposing||e.keyCode===229)return;
   if(e.key==='Escape'){e.preventDefault();closePlaces();return}
   if(e.key==='Tab'){closePlaces();return}
   if(e.key==='Enter'){
     e.preventDefault();
     if(!list.hidden&&selected>=0)list.children[selected].click();
     else if(!coord.value)search(0);
     return;
   }
   if((e.key!=='ArrowDown'&&e.key!=='ArrowUp')||list.hidden)return;
   e.preventDefault();
   const n=list.children.length;
   selected=selected<0?(e.key==='ArrowDown'?0:n-1):(selected+(e.key==='ArrowDown'?1:-1)+n)%n;
   [...list.children].forEach((row,i)=>row.setAttribute('aria-selected',String(i===selected)));
   const option=list.children[selected];input.setAttribute('aria-activedescendant',option.id);
   option.scrollIntoView({block:'nearest'});
 };
}
document.addEventListener('pointerdown',e=>{if(!e.target.closest('.place'))closePlaces()});
placeFields.forEach(setupPlace);
loadMap();
