'use strict';
const JingRouting=(()=>{
  const radius=40, cell=300;
  // Local metric projection around Beijing; both inputs are GCJ-02.
  const xy=([x,y])=>[(x-116.4)*85300,(y-39.9)*111100];
  const ll=([x,y])=>[x/85300+116.4,y/111100+39.9];
  const fmt=p=>p.map(n=>n.toFixed(6)).join(',');
  const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  function segment(p,a,b){
    const dx=b[0]-a[0],dy=b[1]-a[1];
    const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
    return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
  }
  function index(points){
    if(!Array.isArray(points)||!points.length)throw Error('缺少点位数据，请更新 points.js');
    const grid=new Map();
    for(const point of points){
      if(!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite)||
         point[0]<115||point[0]>118||point[1]<39||point[1]>42)throw Error('点位数据异常');
      const p=xy(point),k=Math.floor(p[0]/cell)+','+Math.floor(p[1]/cell);
      if(!grid.has(k))grid.set(k,[]);
      grid.get(k).push(p);
    }
    return line=>{
      const hits=new Set(),pts=line.map(xy);
      for(let i=1;i<pts.length;i++){
        const a=pts[i-1],b=pts[i],n=Math.max(1,Math.ceil(dist(a,b)/cell));
        // Sample grid cells only. Test actual distance to the entire segment.
        for(let j=0;j<=n;j++){
          const x=Math.floor((a[0]+(b[0]-a[0])*j/n)/cell);
          const y=Math.floor((a[1]+(b[1]-a[1])*j/n)/cell);
          for(let u=x-1;u<=x+1;u++)for(let v=y-1;v<=y+1;v++)
            for(const p of grid.get(u+','+v)||[])if(segment(p,a,b)<=radius)hits.add(p);
        }
      }
      return [...hits];
    };
  }
  function parsePath(path,a,b){
    if(!Array.isArray(path.steps)||!path.steps.length||!(Number(path.distance)>0))throw Error('路线距离或分段缺失');
    const line=[a];
    for(const step of path.steps){
      if(typeof step.polyline!=='string'||!step.polyline.trim())throw Error('部分路段缺少轨迹');
      const seg=step.polyline.trim().replace(/;$/,'').split(';');
      for(const [i,s] of seg.entries()){
        const v=s.split(',');
        if(v.length!==2||v.some(n=>!n.trim()||!Number.isFinite(+n))||Math.abs(+v[0])>180||Math.abs(+v[1])>85)
          throw Error('路线坐标不完整');
        const p=v.map(Number),prev=line[line.length-1];
        if(!i&&dist(xy(p),xy(prev))>(line.length===1?800:350))throw Error('路线分段不连续或偏离所选位置');
        if(prev[0]!==p[0]||prev[1]!==p[1])line.push(p);
      }
    }
    if(line.length<2||dist(xy(line[line.length-1]),xy(b))>800)throw Error('路线终点偏离所选位置');
    line.push(b);
    return {line,distance:Number(path.distance),duration:Number(path.cost?.duration)||0,restricted:String(path.restriction)==='1'};
  }
  function square([x,y],size){
    return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([dx,dy])=>fmt(ll([x+dx*size,y+dy*size]))).join(';');
  }
  function bends(line,limit){
    const pts=line.map(xy),last=pts.length-1;
    const selected=[0,last],order=[];
    while(order.length<limit){
      let best=25,chosen=-1;
      for(let i=1;i<selected.length;i++){
        const a=selected[i-1],b=selected[i];
        for(let j=a+1;j<b;j++){
          const d=segment(pts[j],pts[a],pts[b]);
          if(d>best&&dist(pts[j],pts[a])>60&&dist(pts[j],pts[b])>60){chosen=j;best=d}
        }
      }
      if(chosen<0)break;
      order.push(chosen);selected.push(chosen);selected.sort((a,b)=>a-b);
    }
    return {main:order.length?line[order[0]]:null,via:selected.slice(1,-1).map(i=>line[i])};
  }
  async function search(a,b,check,request,progress){
    const start=xy(a),end=xy(b),length=dist(start,end);
    if(length<1)return {message:'起点与终点相同，请重新选点。'};
    for(const [p,label] of [[a,'起点'],[b,'终点']]){
      if(check([p,p]).length)return {message:label+'距已收录点位不超过 '+radius+' 米，按当前条件无法全程绕开。'};
    }
    const queue=[{strategy:32}],seen=new Set(),blocked=new Set();
    let count=0,checked=0,issue='',restricted=0;
    function enqueue(params){
      const code=JSON.stringify(params);
      if(!seen.has(code)){seen.add(code);queue.push(params)}
    }
    while(queue.length&&count<7){
      const params=queue.shift();
      progress(++count,checked);
      let paths;
      try {
        paths=await request(params);
        if(!Array.isArray(paths))throw Error('没有可核验的路线数据');
      }catch(e){
        if(count===1||e.cancelled||e.fatal)throw e;
        issue=e.message;continue;
      }
      const clear=[],conflicts=[];
      for(const raw of paths){
        try{
          const route=parsePath(raw,a,b);
          const hits=check(route.line);
          checked++;
          if(route.restricted){restricted++;continue}
          if(!hits.length)clear.push(route);
          else conflicts.push(hits);
        }catch(e){issue=e.message}
      }
      if(clear.length){
        const route=clear.sort((x,y)=>x.distance-y.distance)[0];
        return {route,checked,count,blocked:blocked.size};
      }
      conflicts.sort((x,y)=>x.length-y.length);
      for(const hits of conflicts)for(const p of hits)blocked.add(p);
      if(conflicts.length){
        const hits=conflicts[0],boxes=[...blocked].slice(0,16).map(p=>square(p,43));
        // Keys without multi-polygon support can still use single-area requests.
        if(boxes.length>1&&!params.avoidpolygons?.includes('|'))enqueue({strategy:32,avoidpolygons:boxes.join('|')});
        const focus=hits[Math.floor(hits.length/2)];
        const width=Math.min(100,Math.max(24,Math.floor(Math.min(dist(focus,start),dist(focus,end))*0.55)));
        enqueue({strategy:32,avoidpolygons:square(focus,width)});
        const dx=(end[0]-start[0])/length,dy=(end[1]-start[1])/length;
        const shift=Math.max(160,Math.min(1100,length*0.18));
        for(const sign of [-1,1]){
          const via=ll([focus[0]-dy*sign*shift,focus[1]+dx*sign*shift]);
          if(!check([via,via]).length)enqueue({strategy:32,waypoints:fmt(via),avoidpolygons:square(focus,43)});
        }
      }
      if(count===1){enqueue({strategy:35});enqueue({strategy:37})}
    }
    if(issue)throw Error('部分方案未能核验，'+issue);
    return {message:'未找到可行绕行方案。已请求 '+count+' 次，检查 '+checked+' 条候选路线'+
      (restricted?'，其中 '+restricted+' 条被高德标为限行':'')+'。仅代表本次搜索结果。',checked,count};
  }
  return {radius,index,search,bends,parsePath,fmt};
})();
if(typeof module!=='undefined')module.exports=JingRouting;

