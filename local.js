'use strict';
// Directed, edge-based A* on an OpenStreetMap extract. No route data is sent.
const LocalDrive=(()=>{
  let graphPromise;
  // Only cache versioned, non-personal OpenStreetMap data. Never cache requests to AMap.
  async function dataFile(file){
    if(!file)throw Error('缺少北京路网信息。');
    let cache,raw;
    try{
      cache=await caches.open('jing-osm-v1');
      const saved=await cache.match(file.url);
      if(saved)raw=await saved.arrayBuffer();
    }catch{}
    if(!raw||raw.byteLength!==file.size){
      const response=await fetch(file.url);
      if(!response.ok)throw Error('路网下载失败，请检查网络或重新登录。');
      raw=await response.arrayBuffer();
      if(raw.byteLength!==file.size)throw Error('路网文件不完整，请刷新重试。');
      if(cache)cache.put(file.url,new Response(raw)).catch(()=>{});
    }
    if(typeof DecompressionStream==='function'){
      const stream=new Response(raw).body.pipeThrough(new DecompressionStream('gzip'));
      return new Response(stream).arrayBuffer();
    }
    if(!globalThis.pako){
      if(typeof importScripts==='function')importScripts('inflate.js');
      else await new Promise((ok,fail)=>{
        const script=document.createElement('script');script.src='inflate.js';
        script.onload=ok;script.onerror=()=>fail(Error('无法加载兼容组件，请检查网络。'));document.head.append(script);
      });
    }
    return globalThis.pako.ungzip(new Uint8Array(raw)).buffer;
  }
  async function unpack(snapshot){
    const buffer=await dataFile(snapshot?.file);
    const [n,m,k]=new Uint32Array(buffer,0,3);
    if(!n||!m||buffer.byteLength!==4*(4+3*n+2*m+2*k))throw Error('路网格式或版本不匹配。');
    let pos=12;
    function read(count,T=Uint32Array){const view=new T(buffer,pos,count);pos+=4*count;return view}
    const x=read(n,Int32Array),y=read(n,Int32Array),off=read(n+1),to=read(m),speed=read(m),rules=read(2*k);
    const from=new Uint32Array(m),ban=new Map();
    if(off[n]!==m)throw Error('路网索引损坏。');
    for(let i=0;i<n;i++)from.fill(i,off[i],off[i+1]);
    for(let i=0;i<rules.length;i+=2){
      const prev=rules[i];
      if(!ban.has(prev))ban.set(prev,new Set());
      ban.get(prev).add(rules[i+1]);
    }
    const firstIn=new Int32Array(n).fill(-1),nextIn=new Int32Array(m);
    for(let i=0;i<m;i++){nextIn[i]=firstIn[to[i]];firstIn[to[i]]=i}
    return {n,m,x,y,off,to,speed,from,ban,firstIn,nextIn};
  }
  function open(snapshot){
    if(!graphPromise)graphPromise=unpack(snapshot).catch(e=>{graphPromise=null;throw e});
    return graphPromise;
  }
  const metres=(a,b)=>Math.hypot((a[0]-b[0])*85300,(a[1]-b[1])*111100);
  class Heap{
    a=[];
    push(e,d,f){
      const a=this.a,item={e,d,f};
      let i=a.length;
      while(i>0){
        const p=(i-1)>>1;
        if(a[p].f<=f)break;
        a[i]=a[p];i=p;
      }
      a[i]=item;
    }
    pop(){
      const a=this.a,head=a[0],tail=a.pop();
      if(a.length){
        let i=0;
        while(i*2+1<a.length){
          let c=i*2+1;
          if(c+1<a.length&&a[c+1].f<a[c].f)c++;
          if(a[c].f>=tail.f)break;
          a[i]=a[c];i=c;
        }
        a[i]=tail;
      }
      return head;
    }
  }
  // Spatial grid index (~500m cells in microdegrees) makes nearest() O(1) instead of O(m).
  const GX=6000,GY=4500,gKey=(cx,cy)=>(cx+32768)*65536+(cy+32768);
  function ensureGrid(g){
    if(g.gridHead)return;
    const {m,x,y,from,to,speed}=g;
    const head=new Map(),next=new Int32Array(m).fill(-1),long=[];
    for(let e=0;e<m;e++){
      if(speed[e]&256)continue;
      const a=from[e],b=to[e];
      if(Math.abs(x[b]-x[a])>GX||Math.abs(y[b]-y[a])>GY){long.push(e);continue}
      const k=gKey(Math.floor(((x[a]+x[b])*0.5)/GX),Math.floor(((y[a]+y[b])*0.5)/GY));
      next[e]=head.has(k)?head.get(k):-1;
      head.set(k,e);
    }
    g.gridHead=head;g.gridNext=next;g.gridLong=long;
  }
  // Project the pin onto a road segment, retaining both directions only if mapped.
  function nearest(g,p,radius=120){
    ensureGrid(g);
    const {x,y,to,from,gridHead,gridNext,gridLong}=g;
    const lng=p[0]*1e6,lat=p[1]*1e6;
    const west=lng-radius/.0853,east=lng+radius/.0853,south=lat-radius/.1111,north=lat+radius/.1111;
    const candidates=[];
    const test=e=>{
      const a=from[e],b=to[e];
      if((x[a]<west&&x[b]<west)||(x[a]>east&&x[b]>east)||
         (y[a]<south&&y[b]<south)||(y[a]>north&&y[b]>north))return;
      const dx=(x[b]-x[a])*.0853,dy=(y[b]-y[a])*.1111;
      const px=(lng-x[a])*.0853,py=(lat-y[a])*.1111;
      const t=Math.max(0,Math.min(1,(px*dx+py*dy)/(dx*dx+dy*dy||1)));
      const d=Math.hypot(px-t*dx,py-t*dy);
      if(d>radius)return;
      const point=[(x[a]+t*(x[b]-x[a]))/1e6,(y[a]+t*(y[b]-y[a]))/1e6];
      candidates.push({e,t,d,point});
    };
    const x0=Math.floor(west/GX)-1,x1=Math.floor(east/GX)+1,y0=Math.floor(south/GY)-1,y1=Math.floor(north/GY)+1;
    for(let cx=x0;cx<=x1;cx++)for(let cy=y0;cy<=y1;cy++){
      for(let e=gridHead.get(gKey(cx,cy));e!==undefined&&e!==-1;e=gridNext[e])test(e);
    }
    for(let i=0;i<gridLong.length;i++)test(gridLong[i]);
    return candidates.sort((a,b)=>a.d-b.d);
  }
  async function namesFor(g){
    const ref=globalThis.JING_STREETS;
    if(g.labels||!ref||ref.size!==g.m||ref.date!==globalThis.JING_ROADS.date)return;
    const ids=new Uint16Array(await dataFile(ref.file));
    if(ids.length===g.m)g.labels=e=>ref.names[ids[e]]||'';
  }
  // If the nearest street belongs to a disconnected courtyard, offer the
  // nearest public-road alternative and report the unmatched distance.
  const rank=(g,e)=>g.speed[e]>>>9;
  const localRadius=120, extendedRadius=420;
  function approaches(g,p,reverse,exact,other){
    const near=nearest(g,p,localRadius);
    const {off,from,to,firstIn,nextIn}=g;
    const isolated=new Set();
    // Check in the direction of travel, walking backwards from a destination.
    // Count nodes in this traversal only. Never add up unrelated small networks.
    function connected(s){
      const start=reverse?from[s.e]:to[s.e];
      if(isolated.has(start))return false;
      const q=[start],seen=new Set(q);
      const push=k=>{if(!seen.has(k)){q.push(k);seen.add(k)}};
      for(let i=0;i<q.length;i++){
        if(q.length>250)return true;
        const u=q[i];
        if(reverse){for(let j=firstIn[u];j!==-1;j=nextIn[j])push(from[j])}
        else for(let j=off[u];j<off[u+1];j++)push(to[j]);
      }
      for(const node of q)isolated.add(node);
      return false;
    }
    const first=near[0]?.d??Infinity;
    const publicRoad=s=>rank(g,s.e)>=4&&!!g.labels?.(s.e);
    const liked=exact||first<=6?[]:near.filter(s=>publicRoad(s)&&s.d<=first+55);
    let chosen=liked.find(connected)||near.find(connected);
    // Preserve map pins and identified gates. Short journeys can legitimately
    // start and end inside the same small road network.
    if(!chosen&&(exact||metres(p,other)<600))chosen=near[0];
    if(chosen){
      const d=chosen.d,preferred=publicRoad(chosen),cname=g.labels?.(chosen.e);
      const sameStreet=s=>cname&&g.labels?.(s.e)===cname&&s.d<=Math.min(localRadius,d+35);
      return near.filter(s=>(s.d<=d+2||sameStreet(s))&&s.d>=d-.001&&(!preferred||publicRoad(s)))
        .map(s=>({...s,adjusted:d>first+2}));
    }
    if(exact)return [];
    // A place centre may be on an isolated service road. Use only connected
    // surface streets for this second pass. The solver still checks direction,
    // turn restrictions and the entire path for each candidate.
    const outer=nearest(g,p,extendedRadius).filter(s=>s.d>localRadius&&rank(g,s.e)>=3);
    const best=outer.filter(publicRoad).find(connected)||outer.find(connected);
    if(!best)return near.slice(0,1);
    const name=g.labels?.(best.e);
    return outer.filter(s=>s.d>=best.d-.001&&s.d<=best.d+2&&
      (!name||g.labels?.(s.e)===name)&&connected(s))
      .map(s=>({...s,expanded:true,adjusted:true}));
  }
  function solveWorkspace(g){
    return {cost:new Float64Array(g.m),parent:new Int32Array(g.m),cached:new Int16Array(g.m).fill(-1)};
  }
  async function solve(g,a,b,starts,ends,check,signal,show,work,weighted,preferMain=true,penalized=null){
    const {x,y,off,from,to,speed,ban}=g;
    const coord=i=>[x[i]/1e6,y[i]/1e6];
    const time=(e,p,q)=>{
      const factor=(preferMain?([1,6,3.5,1.9,1.2,1.05,1,1][rank(g,e)]||1):1)*(penalized?.has(e)?1.65:1);
      return metres(p,q)*3.6*factor/(speed[e]&255);
    };
    const {cost,parent,cached}=work;
    cost.fill(Infinity);
    const heap=new Heap(),roots=new Map(),targets=new Map();
    const h=i=>metres(coord(i),b)*3.6/120;
    const limit=Math.max(6000,metres(a,b)*3.5+3000);
    const intensity=weighted?100000:0;
    // Count each entrance, not each road vertex inside the same 40 m circle.
    function entries(p,q){
      const hits=check([p,q]);
      return hits.length?hits.length-check([p,p]).length:0;
    }
    const cover=p=>weighted?check([p,p]).length*intensity:0;
    const penalty=(p,q)=>weighted?entries(p,q)*intensity:0;
    let best=Infinity,finish,prev=-1,direct=null,visited=0;
    for(const t of ends){
      const u=from[t.e];
      if(!targets.has(u))targets.set(u,[]);
      targets.get(u).push(t);
    }
    for(const s of starts){
      for(const t of ends){
        if(t.e!==s.e||t.t<s.t)continue;
        const d=time(s.e,s.point,t.point)+(s.d+t.d)/2+cover(s.point)+penalty(s.point,t.point);
        if(d<best){best=d;direct=s;finish=t}
      }
      const q=coord(to[s.e]);
      const d=time(s.e,s.point,q)+s.d/2+cover(s.point)+penalty(s.point,q);
      roots.set(s.e,s);cost[s.e]=d;parent[s.e]=-1;heap.push(s.e,d,d+h(to[s.e]));
    }
    while(heap.a.length){
      const {e,d,f}=heap.pop();
      if(f>=best)break;
      if(cost[e]!==d)continue;
      if((++visited%4000)===0){
        show('本地比较路线 · 已搜索 '+visited.toLocaleString('zh-CN')+' 条路段');
        await new Promise(r=>setTimeout(r,0));
        if(signal.aborted)throw Error('已取消');
      }
      const u=to[e],p=coord(u),forbidden=ban.get(e);
      if(targets.has(u))for(const t of targets.get(u)){
        if(forbidden?.has(t.e)||to[t.e]===from[e]&&t.t>0)continue;
        const score=d+time(t.e,p,t.point)+t.d/2+penalty(p,t.point);
        if(score<best){best=score;prev=e;direct=null;finish=t}
      }
      for(let j=off[u];j<off[u+1];j++){
        const v=to[j];
        if(v===from[e]||forbidden?.has(j))continue;
        const q=coord(v);
        let score=d+time(j,p,q);
        if(cost[j]<=score||score>=best)continue;
        if(weighted){
          if(metres(a,q)+metres(q,b)>limit)continue;
          if(cached[j]===-1)cached[j]=entries(p,q);
          score+=intensity*cached[j];
          if(cost[j]<=score||score>=best)continue;
        }
        cost[j]=score;parent[j]=e;heap.push(j,score,score+h(v));
      }
    }
    if(!finish)return null;
    const line=[finish.point],edges=[finish.e];
    let start=direct;
    if(!start){
      for(let e=prev;e!==-1;e=parent[e]){line.push(coord(to[e]));edges.push(e);if(parent[e]===-1)start=roots.get(e)}
    }
    line.push(start.point);line.reverse();edges.reverse();
    return {line,edges,start,finish,visited};
  }
  function describe(g,path,check){
    const {line,edges,start,finish}=path;
    const names=[],nearRoads=new Set(),hits=check(line),segments=[];
    let minor=0;
    let distance=0;
    for(let i=1;i<line.length;i++){
      const segment=metres(line[i-1],line[i]);
      distance+=segment;
      const name=g.labels?.(edges[i-1]);
      if(rank(g,edges[i-1])<=2)minor+=segment;
      if(segment>.1&&name&&names.at(-1)!==name)names.push(name);
      segments.push({name,rank:rank(g,edges[i-1]),length:segment});
      if(hits.length&&check([line[i-1],line[i]]).length)nearRoads.add(name||'未命名路段');
    }
    const snaps=[start.d,finish.d].map(Math.round);
    return {route:{line,distance,duration:0,segments},minor:Math.round(minor),local:true,visited:path.visited,snaps,
      expanded:[!!start.expanded,!!finish.expanded],adjusted:start.adjusted||finish.adjusted,names,nearRoads:[...nearRoads],count:hits.length,
      points:hits.map(([x,y])=>[116.4+x/85300,39.9+y/111100])};
  }
  const segDist=(p,a,b)=>{
    const dx=b[0]-a[0],dy=b[1]-a[1];
    const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
    return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
  };
  async function planWaypoints(g,path,check,signal,work,maxVia=15){
    const {line,edges,start,finish}=path;
    let L=line.length;
    if(L<=2)return {via:[],sufficient:true,unsafeCount:0,maxVia};
    const xy=([x,y])=>[(x-116.4)*85300,(y-39.9)*111100];
    const pts=line.map(xy),cache=new Map(),origCache=new Map();
    const origHits=(i,j)=>{
      const key=i+','+j;
      if(!origCache.has(key))origCache.set(key,check(line.slice(i,j+1)).length);
      return origCache.get(key);
    };
    async function adaptiveCheck(i,j){
      const key=i+','+j;
      if(cache.has(key))return cache.get(key);
      if(signal.aborted)throw Error('已取消');
      const s=i===0?[start]:[{e:edges[i],t:0,d:0,point:line[i]}];
      const t=j===L-1?[finish]:[{e:edges[j-1],t:1,d:0,point:line[j]}];
      const res=await solve(g,line[i],line[j],s,t,check,signal,()=>{},work,false,true);
      const base=origHits(i,j);
      const hits=res?check(res.line).length:Infinity;
      const adaptPts=res?res.line.map(xy):null;
      let div=0;
      if(adaptPts&&adaptPts.length>=2){
        for(let k=i+1;k<j;k++){
          let d=Infinity;
          for(let m=1;m<adaptPts.length;m++){const sd=segDist(pts[k],adaptPts[m-1],adaptPts[m]);if(sd<d)d=sd}
          if(d>div)div=d;
        }
      }
      const out={safe:hits<=base,excess:hits===Infinity?999:Math.max(0,hits-base),adaptPts,div};
      cache.set(key,out);
      return out;
    }
    const RING6=[[116.125,40.060],[116.185,40.138],[116.310,40.155],[116.435,40.153],[116.565,40.130],[116.675,40.045],[116.712,39.920],[116.675,39.800],[116.565,39.720],[116.410,39.695],[116.250,39.715],[116.140,39.775],[116.095,39.895],[116.105,39.990]];
    const inSixthRing=([px,py])=>{
      let inside=false;
      for(let a=0,b=RING6.length-1;a<RING6.length;b=a++){
        const [xi,yi]=RING6[a],[xj,yj]=RING6[b];
        if(((yi>py)!==(yj>py))&&(px<(xj-xi)*(py-yi)/(yj-yi)+xi))inside=!inside;
      }
      return inside;
    };
    const isTwoWay=e=>{
      const u=g.from[e],v=g.to[e];
      for(let j=g.off[v];j<g.off[v+1];j++)if(g.to[j]===u)return true;
      return false;
    };
    const isJunction=k=>{
      if(k<=0||k>=L-1)return true;
      const u=g.to[edges[k-1]];
      if((g.off[u+1]-g.off[u])>2)return true;
      if(g.labels&&g.labels(edges[k-1])!==g.labels(edges[k]))return true;
      return false;
    };
    const clearDist=(k,isVertex=true)=>{
      let back=0,fwd=0;
      if(isVertex){
        if(isJunction(k))return 0;
        for(let t=k-1;t>=0;t--){back+=metres(line[t],line[t+1]);if(isJunction(t)||back>=200)break}
        for(let t=k;t<L-1;t++){fwd+=metres(line[t],line[t+1]);if(isJunction(t+1)||fwd>=200)break}
      }else{
        const half=metres(line[k],line[k+1])*0.5;
        back=half;fwd=half;
        if(!isJunction(k))for(let t=k-1;t>=0&&back<200;t--){back+=metres(line[t],line[t+1]);if(isJunction(t))break}
        if(!isJunction(k+1))for(let t=k+1;t<L-1&&fwd<200;t++){fwd+=metres(line[t],line[t+1]);if(isJunction(t+1))break}
      }
      return Math.min(back,fwd);
    };
    const indices=[0,L-1];
    function insertMid(k,pt){
      const ins=k+1;
      line.splice(ins,0,pt);
      pts.splice(ins,0,xy(pt));
      edges.splice(ins,0,edges[k]);
      L++;
      cache.clear();origCache.clear();
      for(let t=0;t<indices.length;t++)if(indices[t]>=ins)indices[t]++;
      return ins;
    }
    function pickCandidate(i,j,adaptPts,minGap=50,onlySixth=false){
      const cands=[];
      for(let k=i;k<j;k++){
        if(k>i)cands.push({isVertex:true,k,pt:line[k],xyPt:pts[k],e:edges[k-1]});
        const elen=metres(line[k],line[k+1]);
        if(elen>=30){
          const mid=[(line[k][0]+line[k+1][0])/2,(line[k][1]+line[k+1][1])/2];
          cands.push({isVertex:false,k,pt:mid,xyPt:xy(mid),e:edges[k]});
        }
        if(elen>=180){
          for(const frac of [0.35,0.65]){
            const pt=[line[k][0]+(line[k+1][0]-line[k][0])*frac,line[k][1]+(line[k+1][1]-line[k][1])*frac];
            cands.push({isVertex:false,k,pt,xyPt:xy(pt),e:edges[k]});
          }
        }
      }
      const maxPass=(minGap<=80&&!onlySixth)?2:1;
      let best=-1e9,chosen=null;
      for(let pass=0;pass<maxPass&&!chosen;pass++){
        for(const c of cands){
          if(onlySixth&&!inSixthRing(c.pt))continue;
          if(c.isVertex&&isJunction(c.k))continue;
          const distStart=metres(line[0],c.pt),distEnd=metres(c.pt,line[L-1]);
          const cd=clearDist(c.k,c.isVertex);
          const edgeName=g.labels?g.labels(c.e):'x';
          if(pass===0){
            if(metres(line[i],c.pt)<minGap||metres(c.pt,line[j])<minGap)continue;
            const endPad=onlySixth?450:180;
            if(distStart<endPad||distEnd<endPad)continue;
            if(cd<75)continue;
            if(g.labels&&!edgeName)continue;
            if(check([c.pt,c.pt]).length)continue;
          }else{
            if(distStart<60||distEnd<60)continue;
            if(cd<25)continue;
            if(check([c.pt,c.pt]).length)continue;
          }
          let d=Infinity;
          if(adaptPts&&adaptPts.length>=2){
            for(let m=1;m<adaptPts.length;m++){
              const sd=segDist(c.xyPt,adaptPts[m-1],adaptPts[m]);
              if(sd<d)d=sd;
            }
          }else{
            d=segDist(c.xyPt,pts[i],pts[j]);
          }
          const devScore=Math.min(300,d)*0.5;
          const score=devScore+(isTwoWay(c.e)?140:0)+Math.min(150,cd)+(!c.isVertex?35:0)-(cd<60?400:0)-(g.labels&&!edgeName?300:0)-(c.isVertex&&isJunction(c.k)?500:0);
          if(score>best){best=score;chosen=c}
        }
      }
      return chosen;
    }
    async function fill(){
      while(indices.length-2<maxVia){
        let worst=null;
        for(let t=0;t<indices.length-1;t++){
          const i=indices[t],j=indices[t+1];
          if(j-i<=1)continue;
          const info=await adaptiveCheck(i,j);
          if(!info.safe){
            const rank=info.excess*1e6+metres(line[i],line[j]);
            if(!worst||rank>worst.rank)worst={i,j,rank,adaptPts:info.adaptPts};
          }
        }
        if(!worst)break;
        const cand=pickCandidate(worst.i,worst.j,worst.adaptPts,50,false);
        if(!cand)break;
        const idx=cand.isVertex?cand.k:insertMid(cand.k,cand.pt);
        if(!indices.includes(idx)){indices.push(idx);indices.sort((a,b)=>a-b)}else break;
      }
    }
    async function prune(){
      let changed=true;
      while(changed){
        changed=false;
        for(let t=1;t<indices.length-1;t++){
          const info=await adaptiveCheck(indices[t-1],indices[t+1]);
          if(info.safe){
            indices.splice(t,1);
            changed=true;
            break;
          }
        }
      }
    }
    async function anchorMinor(){
      const stretches=[];
      let s=-1;
      for(let k=0;k<edges.length;k++){
        const isMinor=rank(g,edges[k])<=3;
        if(isMinor&&s<0)s=k;
        if((!isMinor||k===edges.length-1)&&s>=0){
          const e=isMinor?k+1:k;
          if(s>0&&e<L-1)stretches.push({s,e,len:metres(line[s],line[e])});
          s=-1;
        }
      }
      stretches.sort((a,b)=>b.len-a.len);
      for(const st of stretches){
        if(indices.length-2>=maxVia)break;
        if(!inSixthRing(line[st.s])&&!inSixthRing(line[st.e]))continue;
        if(indices.some(idx=>idx>st.s&&idx<st.e))continue;
        let best=-1e9,chosen=-1;
        for(let k=st.s+1;k<st.e;k++){
          if(metres(line[0],line[k])<120||metres(line[k],line[L-1])<120)continue;
          if(check([line[k],line[k]]).length)continue;
          const cd=clearDist(k,true);
          const d=Math.min(metres(line[st.s],line[k]),metres(line[k],line[st.e]))+(isTwoWay(edges[k-1])?40:0)+Math.min(60,cd)-(cd<25?150:0);
          if(d>best){best=d;chosen=k}
        }
        if(chosen>0){
          indices.push(chosen);indices.sort((a,b)=>a-b);
        }else if(st.e-st.s===1){
          const mid=[(line[st.s][0]+line[st.e][0])/2,(line[st.s][1]+line[st.e][1])/2];
          if(metres(line[0],mid)>=120&&metres(mid,line[L-1])>=120&&!check([mid,mid]).length){
            const ins=insertMid(st.s,mid);
            for(const o of stretches){if(o.s>=ins)o.s++;if(o.e>=ins)o.e++}
            indices.push(ins);indices.sort((a,b)=>a-b);
          }
        }
      }
    }
    async function reinforce(){
      while(indices.length-2<maxVia){
        let worst=null;
        for(let t=0;t<indices.length-1;t++){
          const i=indices[t],j=indices[t+1];
          if(j-i<=1)continue;
          if(!inSixthRing(line[i])&&!inSixthRing(line[j]))continue;
          const segLen=metres(line[i],line[j]);
          if(segLen<900)continue;
          const info=await adaptiveCheck(i,j);
          let bend=0;
          for(let k=i+1;k<j;k++){const d=segDist(pts[k],pts[i],pts[j]);if(d>bend)bend=d}
          const roads=new Set();
          if(g.labels)for(let k=i;k<j;k++){const nm=g.labels(edges[k]);if(nm)roads.add(nm)}
          const turns=Math.max(0,roads.size-1);
          if(!(info.div>240||(bend>650&&segLen>1800)||(segLen>3000&&turns>=3)))continue;
          const rank=info.div*2+bend+(turns>=3?segLen*0.15:0);
          const cand=pickCandidate(i,j,info.div>240?info.adaptPts:null,350,true);
          if(cand&&(!worst||rank>worst.rank))worst={rank,cand};
        }
        if(!worst)break;
        const idx=worst.cand.isVertex?worst.cand.k:insertMid(worst.cand.k,worst.cand.pt);
        if(!indices.includes(idx)){indices.push(idx);indices.sort((a,b)=>a-b)}else break;
      }
    }
    await fill();
    await prune();
    if(indices.length-2<maxVia){await fill();await prune();}
    if(indices.length-2<maxVia)await anchorMinor();
    if(indices.length-2<maxVia)await reinforce();
    let unsafeCount=0;
    for(let t=0;t<indices.length-1;t++){
      if(!(await adaptiveCheck(indices[t],indices[t+1])).safe)unsafeCount++;
    }
    const via=indices.slice(1,-1).map(idx=>{
      const pt=line[idx],e=edges[idx-1],u=g.from[e],v=g.to[e];
      const dx=(g.x[v]-g.x[u])*0.0853,dy=(g.y[v]-g.y[u])*0.1111,len=Math.hypot(dx,dy);
      if(len>1){
        const ux=dx/len,uy=dy/len,r=rank(g,e);
        const baseOff=r>=5?6.0:r===4?4.5:r===3?3.0:2.0;
        const ename=g.labels?.(e)||'';
        for(const off of [baseOff,baseOff*0.5]){
          const cand=[pt[0]+(off*uy)/85300,pt[1]+(-off*ux)/111100];
          if(check([cand,cand]).length)continue;
          const near=nearest(g,cand,off+2);
          const otherCloser=near.some(s=>s.d<off-0.5&&s.e!==e&&!(g.from[s.e]===v&&g.to[s.e]===u));
          if(!otherCloser)return cand;
        }
      }
      return pt;
    });
    return {via,sufficient:unsafeCount===0,unsafeCount,maxVia};
  }
  async function search(snapshot,a,b,check,signal,show,exact=[false,false]){
    if(metres(a,b)<2)return {message:'两点过近，请重新选点。'};
    show('正在读取本地路网…');
    const g=await open(snapshot);
    try{await namesFor(g)}catch{ /* Road labels are optional. */ }
    if(signal.aborted)throw Error('已取消');
    const starts=approaches(g,a,false,exact[0],b),ends=approaches(g,b,true,exact[1],a);
    if(!starts.length||!ends.length){
      const k=starts.length?1:0;
      return {message:(k?'终点':'起点')+'附近 '+(exact[k]?localRadius:extendedRadius)+' 米内未找到合适的接入道路。请在实际出入口重新选点。'};
    }
    const work=solveWorkspace(g),options=[];
    const run=(p,q,s,t,weighted,preferMain=true,pen=null)=>solve(g,p,q,s,t,check,signal,show,work,weighted,preferMain,pen);
    const add=(path,kind)=>{
      if(!path)return;
      const r=describe(g,path,check);
      if(r.route.distance<1)return;
      const existing=options.find(o=>o.count===r.count&&Math.abs(o.route.distance-r.route.distance)<60&&
        o.names.join('|')===r.names.join('|')&&metres(o.route.line[0],r.route.line[0])<5&&metres(o.route.line.at(-1),r.route.line.at(-1))<5);
      if(existing){if(kind==='经定泗路')existing.kind=kind;return;}
      const title=kind==='备选路线'&&r.names.includes('北清路')?'经北清路':kind;
      options.push({...r,kind:title,secondary:kind==='备选路线',_path:path});
    };
    const fast=await run(a,b,starts,ends,false);
    add(fast,'大路优先');
    if(!fast)return {message:'道路不连通，未找到可行的驾车路线。请改选实际出入口。'};
    if(options[0]?.count>0){
      add(await run(a,b,starts,ends,true,true),'大路绕行');
      if(metres(a,b)<80000)add(await run(a,b,starts,ends,true,false),'备选路线');
    }
    const corridor=metres(a,[116.3551,40.0882])<800&&metres(b,[116.31365,40.1043])<850;
    if(corridor){
      const via=[116.35025,40.116392];
      const mid=nearest(g,via).find(s=>s.d<10&&g.x[g.from[s.e]]>g.x[g.to[s.e]]);
      if(mid){
        const left=await run(a,via,starts,[mid],true);
        const right=left&&await run(via,b,[mid],ends,true);
        if(right)add({line:left.line.concat(right.line.slice(1)),edges:left.edges.concat(right.edges),
          start:left.start,finish:right.finish,visited:left.visited+right.visited},'经定泗路');
      }
    }
    if(options.length<3){
      const pen=new Set();
      const addPen=edges=>{const n=edges.length;for(let i=Math.floor(n*0.2);i<Math.ceil(n*0.8);i++)pen.add(edges[i])};
      for(const o of options)if(o.count===0)addPen(o._path.edges);
      if(!pen.size)addPen(options[0]._path.edges);
      add(await run(a,b,starts,ends,true,true,pen),'备选路线二');
      if(options.length<3){
        for(const o of options)if(o.count===0)addPen(o._path.edges);
        add(await run(a,b,starts,ends,true,false,pen),'备选路线三');
      }
    }
    if(!options.length)return {message:'两点匹配到同一处道路，请重新选点。'};
    options.sort((x,y)=>x.count-y.count||x.route.distance-y.route.distance);
    if(options.length>3)options.length=3;
    show('正在验证高德自适应分段与必要途经点…');
    for(const o of options){
      const wp=await planWaypoints(g,o._path,check,signal,work,15);
      o.route.via=wp.via;
      o.route.viaInfo={sufficient:wp.sufficient,unsafeCount:wp.unsafeCount,maxVia:wp.maxVia,verified:true};
      delete o._path;
    }
    return {...options[0],options,corridor};
  }
  return {search,open,namesFor};
})();
if(typeof module!=='undefined')module.exports=LocalDrive;
