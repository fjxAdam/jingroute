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
  function nudgeAlong(pts,i){
    const last=pts.length-1;
    let acc=0,k=i;
    while(k<last&&acc<70){
      const d=dist(pts[k],pts[k+1]);
      if(acc+d>=70){
        const frac=(70-acc)/(d||1);
        const mx=pts[k][0]+(pts[k+1][0]-pts[k][0])*frac,my=pts[k][1]+(pts[k+1][1]-pts[k][1])*frac;
        const ux=(pts[k+1][0]-pts[k][0])/(d||1),uy=(pts[k+1][1]-pts[k][1])/(d||1);
        return ll([mx+4.5*uy,my-4.5*ux]);
      }
      acc+=d;k++;
    }
    const prev=pts[Math.max(0,i-1)],next=pts[Math.min(last,i+1)];
    const d=dist(prev,next)||1,ux=(next[0]-prev[0])/d,uy=(next[1]-prev[1])/d;
    return ll([pts[i][0]+4.5*uy,pts[i][1]-4.5*ux]);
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
          if(d>best&&dist(pts[j],pts[a])>120&&dist(pts[j],pts[b])>120){chosen=j;best=d}
        }
      }
      if(chosen<0)break;
      order.push(chosen);selected.push(chosen);selected.sort((a,b)=>a-b);
    }
    const via=selected.slice(1,-1).map(i=>nudgeAlong(pts,i));
    const mainIdx=order.length?selected.slice(1,-1).indexOf(order[0]):-1;
    return {main:mainIdx>=0?via[mainIdx]:null,via};
  }
  async function search(a,b,check,request,progress){
    const start=xy(a),end=xy(b),length=dist(start,end);
    if(length<1)return {message:'起点与终点相同，请重新选点。'};
    for(const [p,label] of [[a,'起点'],[b,'终点']]){
      if(check([p,p]).length)return {message:label+'距已收录点位不超过 '+radius+' 米，按当前条件无法全程绕开。'};
    }
    const queue=[{strategy:32}],seen=new Set(),blocked=new Set(),candidates=[];
    let count=0,checked=0,issue='',restricted=0;
    function enqueue(params){
      const code=JSON.stringify(params);
      if(!seen.has(code)){seen.add(code);queue.push(params)}
    }
    function addCandidate(route,hits){
      const mid=xy(route.line[Math.floor(route.line.length/2)]);
      const dup=candidates.find(o=>o.count===hits.length&&Math.abs(o.route.distance-route.distance)<60&&
        dist(xy(o.route.line[Math.floor(o.route.line.length/2)]),mid)<80);
      if(dup)return false;
      candidates.push({route,count:hits.length,points:hits.map(ll),local:false,checked});
      return true;
    }
    while(queue.length&&count<8){
      if(candidates.filter(c=>c.count===0).length>=3)break;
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
          addCandidate(route,hits);
          if(!hits.length)clear.push(route);
          else conflicts.push(hits);
        }catch(e){issue=e.message}
      }
      const zeroList=candidates.filter(c=>c.count===0);
      if(zeroList.length>=3)break;
      if(clear.length&&zeroList.length<3){
        const r0=clear[0],midPt=xy(r0.line[Math.floor(r0.line.length/2)]);
        enqueue({strategy:32,avoidpolygons:square(midPt,85)});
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
      if(count===1){enqueue({strategy:38});enqueue({strategy:37});enqueue({strategy:35})}
    }
    candidates.sort((x,y)=>x.count-y.count||x.route.distance-y.route.distance);
    if(candidates.length&&candidates[0].count===0){
      const options=candidates.slice(0,3).map((c,i)=>({
        ...c,checked,
        kind:c.count>0?'常规路线':(i===0?'最短绕行':i===1?'备选路线二':'备选路线三')
      }));
      return {route:options[0].route,count:options[0].count,points:options[0].points,options,checked,requestCount:count,blocked:blocked.size};
    }
    if(issue)throw Error('部分方案未能核验，'+issue);
    return {message:'未找到可行绕行方案。已请求 '+count+' 次，检查 '+checked+' 条候选路线'+
      (restricted?'，其中 '+restricted+' 条被高德标为限行':'')+'。仅代表本次搜索结果。',checked,count};
  }
  return {radius,index,search,bends,parsePath,fmt};
})();
if(typeof module!=='undefined')module.exports=JingRouting;

