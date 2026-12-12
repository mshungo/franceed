/* Françeed：日本語を見て、フランス語をとっさに打つ練習。
   1日の流れ＝復習（FSRS が決めた日に出る）→ 新しい表現 → 速さの回（同じ表現を、制限時間を縮めながら3回打つ）。
   記録はこの端末のブラウザ（localStorage の franceed_v1）に保存する。
   ログインしているときは、sync.js がクラウド（Firebase）にも置き、ほかの端末の記録と合わせる。 */
"use strict";

const KEY="franceed_v1";
const LIMITS=[90,70,50];                 // 速さの回：1〜3回目の制限時間（秒）
const SPEED_SET=8;                       // 速さの回で使う表現の数
const MASTER_DAYS=21;                    // 記憶の安定度がこの日数を超えたら「とっさに書ける」と数える
/* 速さの回の級（1分あたりの正しい文字数）。自分の記録を見て直してよい */
const GRADES=[["SS",260],["S",210],["A",170],["B",130],["C",90],["D",50],["E",0]];
const ACCENTS=["é","è","ê","à","â","ç","ù","û","î","ï","ô","ë","œ"];

/* ---------- 保存 ---------- */
let S;
function blank(){
  return {opt:{newPerDay:8,gender:"m",accent:"loose",se:true,voice:true,level:1,goalMin:60},
    cards:{},myAlt:{},days:{},speed:{best:0,rank:[]},total:{rev:0,ok:0},tests:[],study:[],run:null,extra:[],reading:[]};
}
function load(){
  try{const j=JSON.parse(localStorage.getItem(KEY));if(j&&j.opt){const b=blank();S=Object.assign(b,j);S.opt=Object.assign(blank().opt,j.opt);return;}}catch(e){}
  S=blank();
}
function save(){
  S.at=Date.now();
  try{localStorage.setItem(KEY,JSON.stringify(S));}catch(e){}
  if(typeof Sync!=="undefined")Sync.later();
}

/* ---------- 学習時間 ----------
   「スタート」から「ストップ」までを1回として記録する（S.study）。測っている途中は S.run に始めた時刻を置く。
   アプリを閉じても時計は進むので、AI との練習や読書の時間もそのまま測れる。日をまたいだ分は日ごとに分けて数える。 */
function studyRuns(){const r=(S.study||[]).slice();if(S.run)r.push({s:S.run.s,e:Date.now()});return r;}
function studyByDay(){
  const m={};
  studyRuns().forEach(x=>{let a=x.s;
    while(a<x.e){const d=new Date(a),next=new Date(d.getFullYear(),d.getMonth(),d.getDate()+1).getTime(),b=Math.min(x.e,next),k=dkey(d);
      m[k]=(m[k]||0)+(b-a);a=b;}});
  return m;
}
function hms(ms){const t=Math.max(0,Math.floor(ms/1000));return Math.floor(t/3600)+":"+String(Math.floor(t%3600/60)).padStart(2,"0")+":"+String(t%60).padStart(2,"0");}
function mins(ms){const m=Math.floor(ms/60000);return m<60?m+"分":Math.floor(m/60)+"時間"+(m%60?m%60+"分":"");}
/* 記録の画面の数字用：単位を小さくする */
function minsB(ms){return mins(ms).replace(/(\d+)/g,"</small>$1<small>").replace(/^<\/small>/,"")+"</small>";}
function swStart(){if(S.run)return;S.run={s:Date.now()};save();paintTimer();}
function swStop(discard){
  if(!S.run)return;
  const s=S.run.s,e=Date.now();S.run=null;
  if(!discard&&e-s>=1000)(S.study=S.study||[]).push({s,e});
  save();paintTimer();if(view==="records")render();
}
/* 画面上部の表示。ボタンは状態が変わったときだけ作り直し、毎秒は数字と棒だけを書き換える */
function paintTimer(){
  const el=$("#timer");if(!el||!S)return;
  el.className="timer"+(S.run?" on":"");
  el.innerHTML=(S.run
      ?'<span class="tm-run">学習中 <b id="tm-run"></b></span><button class="btn" data-a="swstop">ストップ</button><button class="spk" data-a="swdiscard" title="この回を記録せずに止める">取り消す</button>'
      :'<button class="btn" data-a="swstart">学習スタート</button>')+
    '<span class="tm-day"><small>今日</small> <b id="tm-day"></b><small id="tm-goal"></small></span><span class="tm-bar"><i id="tm-fill"></i></span>';
  tickTimer();
}
function tickTimer(){
  if(!S||!$("#tm-day"))return;
  const day=studyByDay()[dkey()]||0,goal=(S.opt.goalMin||60)*60000;
  if(S.run&&$("#tm-run"))$("#tm-run").textContent=hms(Date.now()-S.run.s);
  $("#tm-day").textContent=mins(day);
  $("#tm-goal").textContent=" / "+mins(goal);
  $("#tm-fill").style.width=Math.min(100,day/goal*100)+"%";
  $("#timer").classList.toggle("met",day>=goal);
}
setInterval(()=>{
  if(S&&S.run)tickTimer();
  if(view==="reading"&&RD&&RD.phase==="read"){const el=$("#rd-time");if(el)el.textContent=hms(Date.now()-RD.t0);}
},1000);

/* ---------- 端末をまたいだ記録 ----------
   2つの記録（この端末とクラウド）を、どちらの進み具合も失わないように合わせる。
   表現ごとの復習は、あとで答えたほうを採る。日ごとの数や合計は大きいほう、テストと速さの記録は両方を残す。
   設定（opt）は、あとで保存したほうを採る。「記録を消す」をすると gen が変わり、消したほうをまるごと採る。 */
function canon(o){
  return JSON.stringify(o,(k,v)=>v&&typeof v==="object"&&!Array.isArray(v)?Object.keys(v).sort().reduce((r,x)=>(r[x]=v[x],r),{}):v);
}
function tms(x){return x?new Date(x).getTime()||0:0;}
function keysOf(a,b){return [...new Set([...Object.keys(a||{}),...Object.keys(b||{})])];}
function mergeNums(x,y){
  if(!x||!y)return x||y;
  const r=Object.assign({},x,y);
  Object.keys(r).forEach(k=>{
    if(typeof x[k]==="number"&&typeof y[k]==="number")r[k]=Math.max(x[k],y[k]);
    else if(typeof x[k]==="boolean"&&typeof y[k]==="boolean")r[k]=x[k]||y[k];
  });
  return r;
}
function uniqSorted(list,cmp){
  const seen={},out=[];
  list.forEach(x=>{const c=canon(x);if(!seen[c]){seen[c]=1;out.push(x);}});
  return out.sort((x,y)=>cmp(x,y)||(canon(x)<canon(y)?-1:canon(x)>canon(y)?1:0));
}
function mergeState(a,b){
  a=JSON.parse(JSON.stringify(a||{}));b=JSON.parse(JSON.stringify(b||{}));
  const ga=a.gen?a.gen.at:0,gb=b.gen?b.gen.at:0;
  if(ga!==gb)return ga>gb?a:b;
  const nw=(a.at||0)>=(b.at||0)?a:b,ol=nw===a?b:a;
  const m=Object.assign({},ol,nw);
  m.at=Math.max(a.at||0,b.at||0);
  m.opt=Object.assign({},ol.opt,nw.opt);
  m.cards={};
  keysOf(a.cards,b.cards).forEach(id=>{
    const x=(a.cards||{})[id],y=(b.cards||{})[id];
    if(!x||!y){m.cards[id]=x||y;return;}
    const d=tms(x.lastReviewAt)-tms(y.lastReviewAt);
    m.cards[id]=d>0?x:d<0?y:((y.reps||0)>(x.reps||0)?y:x);
  });
  m.myAlt={};
  keysOf(a.myAlt,b.myAlt).forEach(id=>{m.myAlt[id]=[...new Set([...((a.myAlt||{})[id]||[]),...((b.myAlt||{})[id]||[])])].sort();});
  m.days={};
  keysOf(a.days,b.days).forEach(k=>{m.days[k]=mergeNums((a.days||{})[k],(b.days||{})[k]);});
  m.total=mergeNums(a.total,b.total);
  const sa=a.speed||{},sb=b.speed||{},hist={};
  [...(sa.hist||[]),...(sb.hist||[])].forEach(h=>{hist[h.d]=Math.max(hist[h.d]||0,h.c);});
  m.speed=Object.assign({},ol.speed,nw.speed,{
    best:Math.max(sa.best||0,sb.best||0),
    rank:uniqSorted([...(sa.rank||[]),...(sb.rank||[])],(x,y)=>y.c-x.c).slice(0,10)});
  if(sa.hist||sb.hist)m.speed.hist=Object.keys(hist).sort().slice(-90).map(d=>({d,c:hist[d]}));
  m.tests=uniqSorted([...(a.tests||[]),...(b.tests||[])],(x,y)=>x.d<y.d?-1:x.d>y.d?1:0);
  /* 学習時間：始めた時刻ごとに1回と数え、両方を残す。測っている途中の分は、あとで保存したほうを採る */
  const st={};[...(a.study||[]),...(b.study||[])].forEach(x=>{if(!st[x.s]||x.e>st[x.s].e)st[x.s]={s:x.s,e:x.e};});
  m.study=Object.keys(st).map(Number).sort((x,y)=>x-y).map(k=>st[k]);
  m.run=nw.run||null;
  /* 読解：解いた記録は両方を残す。復習に加えた言い回しも両方 */
  m.reading=uniqSorted([...(a.reading||[]),...(b.reading||[])],(x,y)=>(x.at||0)-(y.at||0));
  m.extra=[...new Set([...(a.extra||[]),...(b.extra||[])])].sort();
  if(m.run&&st[m.run.s])m.run=null;
  return m;
}
/* sync.js が合わせた記録を受け取る。練習の途中なら、画面は次の問題に移るときに作り直す */
let PENDING=false;
function syncIn(j){
  if(!j||!S)return;
  const m=mergeState(S,j);
  if(canon(m)===canon(S))return;
  S=m;
  try{localStorage.setItem(KEY,JSON.stringify(S));}catch(e){}
  paintTimer();
  if((SP&&SP.state==="run")||(TS&&TS.phase!=="done")||(view==="study"&&cur&&cur.phase!=="show")){PENDING=true;return;}
  refreshFromSync();
}
function refreshFromSync(){
  PENDING=false;
  buildQueue();cur=null;
  if(view==="study"||view==="done")view=Q.length?"study":(today().done?"done":"study");
  if(view!=="speed"&&view!=="test")render();
}
/* ログインの状態が変わったら設定の画面を作り直す。それ以外は「ログイン」の欄だけ書き換える */
let lastUser=null;
function onSync(){
  const u=signedIn()?Sync.st.user:null;
  if(u!==lastUser){lastUser=u;myLoad();if(view==="setup"){render();return;}}
  /* ログインの欄に打ちかけた ID を消さないよう、知らせの部分だけ書き換える */
  if(!u&&$("#login")){$("#acctnote").innerHTML=acctNote();$("#login .go").disabled=Sync.st.busy;return;}
  const el=$("#acct");if(el)el.innerHTML=acctHtml();
}

/* ---------- 日付 ---------- */
function dkey(d){d=d||new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
function endOfToday(){const d=new Date();d.setHours(23,59,59,999);return d;}
function dayOf(k){const [y,m,d]=k.split("-").map(Number);return new Date(y,m-1,d);}
function today(){const k=dkey();if(!S.days[k])S.days[k]={rev:0,nw:0,ok:0,done:false};return S.days[k];}
/* 連続日数：1日あけてもつながる。2日あくと切れる */
function streak(){
  const ks=Object.keys(S.days).filter(k=>S.days[k].done).sort().reverse();
  if(!ks.length)return 0;
  const gap=(a,b)=>Math.round((dayOf(a)-dayOf(b))/864e5);
  if(gap(dkey(),ks[0])>2)return 0;
  let n=1;
  for(let i=1;i<ks.length;i++){if(gap(ks[i-1],ks[i])<=2)n++;else break;}
  return n;
}
function bestStreak(){
  const ks=Object.keys(S.days).filter(k=>S.days[k].done).sort();
  let best=0,n=0;
  for(let i=0;i<ks.length;i++){n=(i&&Math.round((dayOf(ks[i])-dayOf(ks[i-1]))/864e5)<=2)?n+1:1;best=Math.max(best,n);}
  return best;
}

/* ---------- 表現 ---------- */
const BY={};ITEMS.forEach(r=>BY[r[0]]={id:r[0],fn:r[1],ja:r[2],fr:r[3],alt:r[4],sc:SCENES[r[0][0]]});
/* {男|女} を話し手の性に合わせる */
function gx(s,g){return s.replace(/\{([^|}]*)\|([^}]*)\}/g,(m,a,b)=>(g||S.opt.gender)==="f"?b:a);}
function shown(it){return gx(it.fr);}
/* 段階6の型には、同じ骨組みを別の内容で使った2つ目の例がある（data6.js の FRAMES）。
   復習のたびに2つの例を交互に出し、1つの文の丸暗記ではなく、骨組みとして使えるようにする */
function frameOf(id){return typeof FRAMES!=="undefined"?FRAMES[id]||null:null;}
function inst(id,vi){
  const it=BY[id],f=frameOf(id);
  if(!vi||!f||!f.ex)return it;
  return Object.assign({},it,{ja:f.ex[0],fr:f.ex[1],alt:f.ex[2]||[],vi,key:id+"#"+vi});
}
function pickVi(id){const f=frameOf(id),c=S.cards[id];return f&&f.ex&&c?(c.reps||0)%2:0;}
function frameHtml(id,vi,full){
  const f=frameOf(id);if(!f||!f.k)return "";
  let h='<div class="frame"><span class="fk">型</span><span class="fr" lang="fr">'+esc(gx(f.k))+"</span></div>";
  if(full&&f.ex){const o=inst(id,vi?0:1);
    h+='<div class="frame-ex"><div class="lbl">同じ型の、もう一つの例</div><div class="fx-ja">'+esc(o.ja)+'</div><div class="fx-fr fr" lang="fr">'+esc(shown(o))+"</div></div>";}
  return h;
}
function answers(it){
  const out=[],add=s=>{["m","f"].forEach(g=>{const v=gx(s,g);if(out.indexOf(v)<0)out.push(v);});};
  add(it.fr);it.alt.forEach(add);(S.myAlt[it.key||it.id]||[]).forEach(add);
  /* 話し手の性に合う形を先に */
  const me=gx(it.fr);return [me].concat(out.filter(x=>x!==me));
}
/* 難しさの段階（1〜6。data.js と data6.js の LEVELS） */
function lv(id){return LEVELS[id]||2;}
/* 新しく出す順：設定の「始める段階」から上へ、その次に下の段階。
   同じ段階の中では、場面が続かないように場面ごとに1つずつ順に並べる */
function newOrder(){
  const st=S.opt.level||1,g={};
  ITEMS.forEach(r=>{if(r[0][0]==="k")return;(g[lv(r[0])]=g[lv(r[0])]||[]).push(r[0]);});
  const rr=ids=>{const by={};ids.forEach(id=>(by[id[0]]=by[id[0]]||[]).push(id));
    const ks=Object.keys(by),out=[];for(let i=0;out.length<ids.length;i++)ks.forEach(k=>{if(by[k][i])out.push(by[k][i]);});return out;};
  const all=[1,2,3,4,5,6],ls=all.filter(x=>x>=st).concat(all.filter(x=>x<st).reverse());
  /* 読解の画面で「復習に加える」を押した言い回しは、加えた順にいちばん先に出す */
  const extra=(S.extra||[]).filter(id=>BY[id]);
  return extra.concat([].concat.apply([],ls.map(x=>rr(g[x]||[]))));
}

/* ---------- 答え合わせ ---------- */
function norm(s,loose){
  s=String(s).normalize("NFC").toLowerCase()
    .replace(/[’‘`´]/g,"'").replace(/[«»“”"]/g," ").replace(/[.,!?;:…()  ]/g," ")
    .replace(/\s+/g," ").trim();
  if(loose)s=s.replace(/œ/g,"oe").replace(/æ/g,"ae").normalize("NFD").replace(/[̀-ͯ]/g,"").normalize("NFC");
  return s;
}
function words(s){return norm(s,true).split(" ").filter(Boolean);}
/* 単語の並びの最長一致（どの語が合っていたかを示すため） */
function lcs(a,b){
  const m=a.length,n=b.length,t=[];for(let i=0;i<=m;i++){t.push(new Array(n+1).fill(0));}
  for(let i=m-1;i>=0;i--)for(let j=n-1;j>=0;j--)t[i][j]=a[i]===b[j]?t[i+1][j+1]+1:Math.max(t[i+1][j],t[i][j+1]);
  const ia=new Set(),ib=new Set();let i=0,j=0;
  while(i<m&&j<n){if(a[i]===b[j]){ia.add(i);ib.add(j);i++;j++;}else if(t[i+1][j]>=t[i][j+1])i++;else j++;}
  return {len:t[0][0],ia,ib};
}
function judge(input,it){
  const as=answers(it),strict=norm(input,false),loose=norm(input,true);
  for(const a of as)if(norm(a,false)===strict)return {v:"ok",a};
  for(const a of as)if(norm(a,true)===loose)return {v:"accent",a};
  /* いちばん近い答え */
  const w=words(input);let best=as[0],bs=-1;
  for(const a of as){const r=lcs(w,words(a));const sc=r.len*2-Math.abs(words(a).length-w.length)*.1;if(sc>bs){bs=sc;best=a;}}
  return {v:"ng",a:best};
}
function esc(s){return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));}
/* 自分の答えと見本を並べ、合わなかった語に印をつける */
function diffHtml(input,ans){
  const a=input.trim().split(/\s+/).filter(Boolean),b=ans.trim().split(/\s+/);
  const r=lcs(a.map(x=>norm(x,true)),b.map(x=>norm(x,true)));
  return {
    mine:a.map((x,i)=>r.ia.has(i)?esc(x):'<span class="x">'+esc(x)+"</span>").join(" "),
    model:b.map((x,i)=>r.ib.has(i)||!norm(x,true)?esc(x):'<span class="miss">'+esc(x)+"</span>").join(" ")
  };
}

/* ---------- 復習の間隔（FSRS） ---------- */
let SCH=null;
function revive(c){return Object.assign({},c,{dueAt:new Date(c.dueAt),lastReviewAt:c.lastReviewAt?new Date(c.lastReviewAt):null});}
function rate(id,grade){
  const now=new Date();
  const card=S.cards[id]?revive(S.cards[id]):SCH.newCard({now});
  const r=SCH.review({card,grade,now});
  S.cards[id]=JSON.parse(JSON.stringify(r.card));
  return r.card;
}
function mastered(){return Object.values(S.cards).filter(c=>c.state===2&&c.stability>=MASTER_DAYS).length;}
function learned(){return Object.keys(S.cards).length;}

/* ---------- 音（Dactylo と同じ作り。すべてその場で合成する） ---------- */
let actx=null,out=null,nz=null,mus=[];
function wake(){
  try{
    if(!actx){
      const A=window.AudioContext||window.webkitAudioContext;
      if(A){
        actx=new A();
        const sh=actx.createWaveShaper(),cv=new Float32Array(2049);
        for(let i=0;i<cv.length;i++)cv[i]=Math.tanh((i/1024-1)*2)/Math.tanh(2);
        sh.curve=cv;out=actx.createGain();out.gain.value=.6;out.connect(sh);sh.connect(actx.destination);
      }
    }
    if(actx&&actx.state!=="running"){const p=actx.resume();if(p&&p.catch)p.catch(()=>{});}
  }catch(e){}
}
function sound(){return !!(S.opt.se&&actx&&out);}
function tone(f,at,dur,type,vol){
  const o=actx.createOscillator(),g=actx.createGain();
  o.type=type;o.frequency.setValueAtTime(f,at);
  g.gain.setValueAtTime(.0001,at);g.gain.exponentialRampToValueAtTime(vol,at+.004);g.gain.exponentialRampToValueAtTime(.001,at+dur);
  o.connect(g);g.connect(out);o.start(at);o.stop(at+dur+.02);
}
function noise(){
  if(nz)return nz;
  const n=Math.floor(actx.sampleRate*.3);nz=actx.createBuffer(1,n,actx.sampleRate);
  const a=nz.getChannelData(0);for(let i=0;i<n;i++)a[i]=Math.random()*2-1;return nz;
}
function burst(at,dur,type,freq,q,vol){
  const s=actx.createBufferSource(),f=actx.createBiquadFilter(),g=actx.createGain();
  s.buffer=noise();f.type=type;f.frequency.value=freq;f.Q.value=q;
  g.gain.setValueAtTime(vol,at);g.gain.exponentialRampToValueAtTime(.0001,at+dur);
  s.connect(f);f.connect(g);g.connect(out);s.start(at,Math.random()*.1);s.stop(at+dur+.01);
}
const VOL=.8;
/* 打鍵音：軽いクリック。低い音は入れない */
function clack(space){
  if(!sound())return;
  try{const t=actx.currentTime,v=.9+Math.random()*.2;
    burst(t,.022,"bandpass",(space?1500:2600)*v,1.4,(space?.5:.42)*VOL);burst(t+.012,.05,"highpass",5200*v,.7,.1*VOL);}catch(e){}
}
function blip(){
  if(!sound())return;
  try{const t=actx.currentTime,o=actx.createOscillator(),g=actx.createGain();
    o.type="sine";o.frequency.value=196;g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.12*VOL,t+.012);g.gain.exponentialRampToValueAtTime(.0001,t+.07);
    o.connect(g);g.connect(out);o.start(t);o.stop(t+.09);}catch(e){}
}
function bell(){if(sound()){try{const t=actx.currentTime+.04;tone(2093,t,.6,"sine",.07);tone(3136,t,.35,"sine",.028);}catch(e){}}}
function pip(last){if(sound()){try{tone(last?1318.5:880,actx.currentTime,last?.3:.09,"triangle",.09);}catch(e){}}}
/* 短い曲：[高さ（MIDI番号）, 始まり（拍）, 長さ（拍）]。1拍は 0.15 秒。Dactylo の曲を使う */
const BEAT=.15,MUSIC_VOL=.5;
const TUNES=[
  {mel:[[76,0,1],[79,1,1],[84,2,3]],pad:[[[60,64,67],0,5]],bass:[[48,0,5]],end:5},
  {mel:[[72,0,1],[76,1,1],[79,2,1],[84,3,2],[81,5,1],[83,6,1],[84,7,4]],
   pad:[[[60,64,67],0,5],[[53,57,60],5,1],[[55,59,62],6,1],[[48,55,60,64,67],7,4]],bass:[[48,0,5],[41,5,1],[43,6,1],[48,7,4]],end:11},
  {mel:[[72,0,1],[76,1,1],[79,2,1],[84,3,2],[79,5,1],[81,6,1],[83,7,1],[84,8,1.5],[86,9.5,.5],[88,10,2],[86,12,1],[83,13,1],[84,14,5]],
   pad:[[[60,64,67],0,6],[[59,62,67],6,2],[[53,57,60],8,2],[[55,60,64],10,2],[[55,59,62],12,2],[[48,55,60,64,67],14,5]],
   bass:[[48,0,3],[48,3,3],[43,6,2],[41,8,2],[43,10,2],[43,12,2],[48,14,5]],end:19}
];
function note(m,at,dur,type,v0){
  const o=actx.createOscillator(),g=actx.createGain(),hold=at+Math.max(.03,dur*.65),vol=v0*MUSIC_VOL;
  o.type=type;o.frequency.value=440*Math.pow(2,(m-69)/12);
  g.gain.setValueAtTime(.0001,at);g.gain.exponentialRampToValueAtTime(vol,at+.015);
  g.gain.setValueAtTime(vol,hold);g.gain.exponentialRampToValueAtTime(.0001,at+dur+.18);
  o.connect(g);g.connect(out);o.start(at);o.stop(at+dur+.2);mus.push(o);
}
function stopMusic(){mus.forEach(o=>{try{o.stop();}catch(e){}});mus=[];}
/* lv：0＝短い曲、1＝ふつう、2＝長い曲。top で1オクターブ上を重ね、best で最後に二音足す */
function music(lv,top,best){
  if(!sound())return;
  try{
    stopMusic();const T=TUNES[lv],t=actx.currentTime+.12;
    T.mel.forEach(n=>{note(n[0],t+n[1]*BEAT,n[2]*BEAT,"triangle",.3);note(n[0],t+n[1]*BEAT,n[2]*BEAT,"square",.035);
      if(top)note(n[0]+12,t+n[1]*BEAT,n[2]*BEAT,"sine",.1);});
    T.pad.forEach(c=>c[0].forEach(m=>note(m,t+c[1]*BEAT,c[2]*BEAT,"sine",.075)));
    T.bass.forEach(n=>note(n[0],t+n[1]*BEAT,n[2]*BEAT,"triangle",.2));
    if(top)[84,88,91,96,100].forEach((m,i)=>note(m,t+(T.end-4+i*.5)*BEAT,.5*BEAT,"sine",.13));
    if(best)[91,96].forEach((m,i)=>note(m,t+(T.end+.5+i)*BEAT,(i?3:1)*BEAT,"triangle",.2));
  }catch(e){}
}

/* ---------- 読み上げ ---------- */
let VOICE=null;
function frVoice(){
  if(VOICE)return VOICE;
  try{const vs=speechSynthesis.getVoices().filter(v=>/^fr(-|_|$)/i.test(v.lang));
    VOICE=vs.find(v=>/fr[-_]FR/i.test(v.lang)&&/natural|google|online/i.test(v.name))||vs.find(v=>/fr[-_]FR/i.test(v.lang))||vs[0]||null;}catch(e){}
  return VOICE;
}
if(window.speechSynthesis)speechSynthesis.onvoiceschanged=()=>{VOICE=null;};
function speak(text,force){
  if(!force&&!S.opt.voice)return;
  try{const v=frVoice();if(!v)return;const u=new SpeechSynthesisUtterance(text);u.voice=v;u.lang=v.lang;u.rate=.92;speechSynthesis.cancel();speechSynthesis.speak(u);}catch(e){}
}
function canSpeak(){return !!(window.speechSynthesis&&frVoice());}

/* ---------- 画面のしくみ ---------- */
const $=s=>document.querySelector(s);
let view="study";       // study / done / speed / records / setup
let Q=[];               // 今日の残り：{id, kind:"rev"|"new"|"again"}
let sess={n:0,total:0,ok:0,seen:[]};
let cur=null;           // いまの問題：{id, kind, phase:"show"|"type"|"result", t0, input, res, sug}

function buildQueue(){
  const end=endOfToday().getTime(),td=today();
  const due=Object.keys(S.cards).filter(id=>BY[id]&&new Date(S.cards[id].dueAt).getTime()<=end)
    .sort((a,b)=>new Date(S.cards[a].dueAt)-new Date(S.cards[b].dueAt)).slice(0,120);
  const left=Math.max(0,S.opt.newPerDay-td.nw);
  const fresh=newOrder().filter(id=>!S.cards[id]).slice(0,left);
  Q=due.map(id=>({id,kind:"rev"}));
  /* 新しい表現は、復習の合間に少しずつ混ぜる */
  fresh.forEach((id,i)=>Q.splice(Math.min(Q.length,(i+1)*3+i),0,{id,kind:"new"}));
  sess={n:0,total:Q.length,ok:0,seen:sess.seen||[]};
}
function render(){
  stopMusic();
  menu();
  paintTimer();
  if(view==="study")renderStudy();
  else if(view==="done")renderDone();
  else if(view==="speed")renderSpeed();
  else if(view==="records")renderRecords();
  else if(view==="setup")renderSetup();
  else if(view==="test")renderTest();
  else if(view==="reading")renderReading();
}
function menu(){
  const m=$("#menu");
  if(view==="test"&&TS&&TS.phase!=="done"){m.innerHTML='<button class="btn" data-a="tquit">やめる <small>Esc</small></button>';return;}
  if(view==="speed"&&SP&&SP.state==="run"){m.innerHTML='<button class="btn" data-a="quit">やめる <small>Esc</small></button>';return;}
  const b=(a,t)=>'<button class="btn'+(view===a?" on":"")+'" data-a="'+a+'">'+t+"</button>";
  m.innerHTML=(view==="study"||view==="done"?"":b("home","今日の練習"))+(typeof READS!=="undefined"?b("reading","読解"):"")+b("records","記録")+b("setup","設定");
}
function liveBar(){
  const st=streak();
  return '<div class="live">'+
    '<span class="lv hot"><small>連続</small><b>'+st+'</b><small>日</small></span>'+
    '<span class="lv"><small>今日の残り</small><b>'+Q.length+"</b></span>"+
    '<span class="lv acc"><small>とっさに書ける表現</small><b>'+mastered()+"</b></span></div>";
}
function progBar(){
  const tot=Math.max(1,sess.n+Q.length);return '<div class="prog"><i style="width:'+Math.round(sess.n/tot*100)+'%"></i></div>';
}

/* --- 今日の練習 --- */
function nextCard(){
  if(PENDING){PENDING=false;buildQueue();}
  if(!Q.length){finishDay();return;}
  const q=Q[0];cur={id:q.id,kind:q.kind,vi:q.vi!=null?q.vi:(q.kind==="new"?0:pickVi(q.id)),phase:q.kind==="new"?"show":"type",t0:0,input:"",res:null,sug:3};
  render();
}
function renderStudy(){
  if(!cur){nextCard();return;}
  const it=inst(cur.id,cur.vi),head='<div class="scene"><span class="tag">'+esc(it.sc)+"</span>"+(cur.kind==="new"?'<span class="nw">新しい表現</span>':cur.kind==="again"?"<span>もう一度</span>":"<span>復習</span>")+"</div>";
  let h=liveBar()+(S.tests.length?"":'<div class="hint-card"><span>実力テスト（24問、5分ほど）を受けると、ちょうどいい難しさの表現から始められます。</span><button class="btn" data-a="test">テストを受ける</button></div>')+progBar()+'<section class="stage">'+head+'<div class="ja">'+esc(it.ja)+"</div>";
  if(cur.phase==="show"){
    h+='<div class="model fr" lang="fr">'+esc(shown(it))+"</div>"+
      frameHtml(cur.id,cur.vi,false)+'<p class="note">一度声に出して読んでから、隠して打ってみましょう。</p>'+
      '<div class="acts">'+(canSpeak()?'<button class="spk" data-a="say">もう一度聞く</button>':"")+'<span class="sp"></span><button class="go" data-a="hideit">隠して打つ <small>Enter</small></button></div>';
  }else if(cur.phase==="type"){
    h+='<form class="ans" id="ansf" autocomplete="off"><input id="ans" lang="fr" spellcheck="false" autocapitalize="off" autocorrect="off" placeholder="フランス語で"></form>'+
      '<div class="keys">'+ACCENTS.map(c=>'<button type="button" data-k="'+c+'">'+c+"</button>").join("")+"</div>"+
      '<div class="acts"><button class="btn" data-a="giveup">わからない</button><span class="sp"></span><button class="go" data-a="check">答える <small>Enter</small></button></div>';
  }else{
    const r=cur.res,d=diffHtml(cur.input,r.a),sec=((cur.t1-cur.t0)/1000).toFixed(1);
    const vtxt=r.v==="ok"?"正解です。":r.v==="accent"?(S.opt.accent==="loose"?"正解です。アクサンだけ違っていました。":"アクサンが違います。"):cur.input.trim()?"ここが違いました。":"答えはこうです。";
    h+='<div class="verdict '+(r.v==="ng"||(r.v==="accent"&&S.opt.accent!=="loose")?"ng":"ok")+'">'+vtxt+"<small>"+sec+" 秒</small></div>";
    if(cur.input.trim()&&r.v!=="ok")h+='<div class="mine fr" lang="fr">'+d.mine+"</div>";
    h+='<div class="lbl">見本</div><div class="model s fr" lang="fr">'+(r.v==="ok"?esc(r.a):d.model)+"</div>";
    const others=answers(it).filter(a=>a!==r.a);
    if(others.length)h+='<details class="alts"><summary>ほかの言い方（'+others.length+"）</summary><ul>"+others.map(a=>'<li lang="fr">'+esc(a)+"</li>").join("")+"</ul></details>";
    h+=frameHtml(cur.id,cur.vi,true);
    h+='<div class="acts">'+(canSpeak()?'<button class="spk" data-a="sayans">読み上げを聞く</button>':"")+'<span class="sp"></span>'+
      (r.v!=="ok"&&cur.input.trim()?'<button class="btn" data-a="mine">自分の答えでも合っている</button>':"")+"</div>";
    const R=[[1,"もう一度","すぐまた出す"],[2,"難しかった","少し早めに"],[3,"できた","ふつうの間隔"],[4,"簡単","間隔を長く"]];
    h+='<div class="rates">'+R.map(x=>'<button class="rate'+(x[0]===cur.sug?" sug":"")+'" data-r="'+x[0]+'"><b>'+x[1]+" <kbd>"+x[0]+"</kbd></b><small>"+x[2]+"</small></button>").join("")+"</div>"+
      '<p class="note">色のついたボタンは Enter でも押せます。</p>';
  }
  h+="</section>";
  $("#app").innerHTML=h;
  if(cur.phase==="type"){const inp=$("#ans");inp.value=cur.input;inp.focus();if(!cur.t0)cur.t0=performance.now();}
  if(cur.phase==="show"&&!cur.spoken){cur.spoken=true;speak(shown(it));}
}
function checkAnswer(give){
  const it=inst(cur.id,cur.vi);cur.t1=performance.now();
  if(!give)cur.input=$("#ans").value;else cur.input="";
  if(give){cur.res={v:"ng",a:answers(it)[0]};}
  else cur.res=judge(cur.input,it);
  cur.sug=suggest(cur.res.v,cur.t1-cur.t0,cur.res.a);
  cur.phase="result";
  if(cur.res.v==="ok"||(cur.res.v==="accent"&&S.opt.accent==="loose"))bell();else blip();
  render();
  if(cur.res.v!=="ok")speak(cur.res.a);
}
/* おすすめの評価：まちがい→もう一度。合っていれば、かかった時間で分ける（文字数あたり） */
function suggest(v,ms,a){
  if(v==="ng")return 1;
  if(v==="accent"&&S.opt.accent!=="loose")return 2;
  const n=a.length,s=ms/1000;
  if(cur.kind!=="rev")return 3;
  if(s>Math.max(14,n*.55))return 2;
  if(s<n*.22+2)return 4;
  return 3;
}
function doRate(g){
  const id=cur.id,td=today(),c=rate(id,g);
  if(cur.kind==="new")td.nw++;
  if(cur.kind!=="again"){td.rev++;S.total.rev++;sess.n++;
    /* 日ごとの点：正しく打てた数と、答えるまでの時間（1問60秒まで） */
    if(cur.res.v==="ok"||(cur.res.v==="accent"&&S.opt.accent==="loose"))td.right=(td.right||0)+1;
    td.ms=(td.ms||0)+Math.min(60000,Math.max(0,(cur.t1||0)-(cur.t0||0)));}
  if(g>=3){td.ok++;S.total.ok++;}
  if(sess.seen.indexOf(id)<0)sess.seen.push(id);
  Q.shift();
  /* まだ覚えきれていないもの（数分後にまた出す予定のもの）は、今日のうちにもう一度出す */
  if(new Date(c.dueAt).getTime()<=Date.now()+20*60*1000)Q.splice(Math.min(Q.length,3),0,{id,kind:"again",vi:cur.vi});
  save();cur=null;nextCard();
}
function finishDay(){
  const td=today(),first=!td.done;td.done=true;save();
  view="done";DONE={first};render();
}
let DONE={first:false};
function renderDone(){
  const td=today(),st=streak(),m=mastered();
  const acc=td.rev?Math.round((td.right!=null?td.right:td.ok)/td.rev*100):0;
  let h=liveBar()+'<section class="stage big">'+
    "<h2>今日の分はおしまいです。</h2>"+
    "<p>"+(st>1?"これで "+st+" 日続きました。":"今日から数えはじめます。")+"明日もこの調子でいきましょう。</p>"+
    '<div class="stats">'+
      '<div class="st"><small>打った表現</small><b>'+td.rev+"</b></div>"+
      '<div class="st"><small>新しく覚えた表現</small><b>'+td.nw+"</b></div>"+
      '<div class="st"><small>正しく打てた割合</small><b>'+acc+"%</b></div>"+
      '<div class="st"><small>とっさに書ける表現</small><b>'+m+"</b></div>"+
    "</div>"+
    '<p class="msg">仕上げに、今日の表現を速さの回で打ってみませんか。同じ表現を、時間を縮めながら3回打ちます。</p>'+
    '<div class="row c" style="margin-top:14px">'+
      (speedPool().length?'<button class="go" data-a="speed">速さの回へ <small>Enter</small></button>':"")+
      (learned()<ITEMS.length?'<button class="btn" data-a="more">新しい表現をあと5つ</button>':"")+
      '<button class="btn" data-a="test">実力テスト</button>'+
    "</div>"+
    '<p class="msg">覚えた型は、使ってはじめて身につきます。AI との作文や会話の練習に、今日の型をまとめて持っていけます。</p>'+
    '<div class="row c" style="margin-top:10px"><button class="btn" data-a="aicopy">AI との練習用にコピー</button><span id="aicopied" class="note"></span></div>'+
    "</section>";
  $("#app").innerHTML=h;
  if(DONE.first){DONE.first=false;music(1,false,false);}
}

/* --- 速さの回 --- */
let SP=null,timer=null;
function speedPool(){
  let ids=sess.seen.slice();
  if(ids.length<SPEED_SET){
    const more=Object.keys(S.cards).filter(id=>ids.indexOf(id)<0&&BY[id]).sort((a,b)=>new Date(S.cards[b].lastReviewAt||0)-new Date(S.cards[a].lastReviewAt||0));
    ids=ids.concat(more).slice(0,SPEED_SET);
  }
  return ids.slice(0,SPEED_SET);
}
/* 打つ文：最後の句読点と、その前の空白は打たなくてよい */
function target(id){return shown(BY[id]).replace(/[\s ]*[.!?…]+$/,"").replace(/,$/,"");}
function startSpeed(){
  const ids=speedPool();if(!ids.length)return;
  SP={ids,round:0,rounds:[],state:"wait"};newRound();view="speed";render();
}
function newRound(){
  const ids=SP.ids.slice().sort(()=>Math.random()-.5);
  Object.assign(SP,{order:ids,qi:0,pos:0,pend:null,hint:new Set(),ok:0,miss:0,hints:0,done:0,left:LIMITS[SP.round],t0:0,state:"wait",lastPip:99});
}
function spTarget(){return target(SP.order[SP.qi%SP.order.length]);}
function renderSpeed(){
  if(SP.state==="between"||SP.state==="result"){renderSpeedResult();return;}
  const lim=LIMITS[SP.round],it=BY[SP.order[SP.qi%SP.order.length]],t=spTarget();
  let h='<div class="live"><span class="lv"><small>回</small><b>'+(SP.round+1)+'</b><small>/ 3</small></span>'+
    '<span class="lv acc"><small>スコア</small><b id="spScore">'+(SP.ok-SP.miss)+"</b></span>"+
    '<span class="lv"><small>ミス</small><b id="spMiss">'+SP.miss+"</b></span>"+
    '<span class="lv"><small>打ち終えた文</small><b id="spDone">'+SP.done+"</b></span></div>"+
    '<div class="clock" id="clock"><div class="bar"><i id="clk" style="width:'+(SP.left/lim*100)+'%"></i></div><div class="left"><b id="sec">'+Math.ceil(SP.left)+"</b>秒</div></div>"+
    '<section class="stage run" id="stage"><div class="scene"><span class="tag">'+esc(it.sc)+"</span><span>"+(SP.round+1)+" 回目</span></div>"+
    '<div class="ja">'+esc(it.ja)+'</div><div class="typ fr" lang="fr" id="typ">'+typHtml(t)+"</div>";
  if(SP.state==="wait")h+='<div class="wait"><b>'+(SP.round+1)+" 回目は "+lim+' 秒です。</b>キーを打つと始まります。<kbd>Tab</kbd> で次の1文字が見えます。</div>';
  h+='<input class="sink" id="sink" lang="fr" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></section>';
  $("#app").innerHTML=h;
  focusSink();
}
function focusSink(){const s=$("#sink");if(s)s.focus();}
function typHtml(t){
  const parts=t.split(/( )/);let i=0,h="";
  parts.forEach(p=>{
    if(p===" "){h+='<span class="u sp'+(i<SP.pos?" ok":"")+(i===SP.pos?" cur":"")+'"> </span>';i++;return;}
    h+='<span class="w">';
    for(const ch of p){
      let cls="u";
      if(i<SP.pos)cls+=SP.hint.has(i)?" hint":" ok";
      else if(i===SP.pos){cls+=" cur";if(SP.pend)cls+=" pend";}
      const show=i<SP.pos?ch:(i===SP.pos&&SP.pend?SP.pend:ch);
      h+='<span class="'+cls+'">'+esc(show)+"</span>";i++;
    }
    h+="</span>";
  });
  return h;
}
function paintTyp(){const t=$("#typ");if(t)t.innerHTML=typHtml(spTarget());
  const a=$("#spScore");if(a)a.textContent=SP.ok-SP.miss;const b=$("#spMiss");if(b)b.textContent=SP.miss;const c=$("#spDone");if(c)c.textContent=SP.done;}
const BASE={"é":"e","è":"e","ê":"e","ë":"e","à":"a","â":"a","ä":"a","ç":"c","ù":"u","û":"u","ü":"u","î":"i","ï":"i","ô":"o","ö":"o","ÿ":"y","œ":"o","æ":"a"};
const MARK={"é":"'","è":"`","à":"`","ù":"`","ê":"^","â":"^","î":"^","ô":"^","û":"^","ë":'"',"ï":'"',"ü":'"',"ÿ":'"',"ç":",","œ":"e","æ":"e"};
function same(a,b){
  a=a.toLowerCase();b=b.toLowerCase();if(a===b)return true;
  if((a==="'"||a==="’")&&(b==="'"||b==="’"))return true;
  if(b===" "&&(a===" "||a===" "))return true;
  return false;
}
function spKey(ch){
  if(SP.state==="wait"){SP.state="run";SP.t0=performance.now();tick();menu();const w=document.querySelector(".wait");if(w)w.remove();}
  if(SP.state!=="run")return;
  const t=spTarget(),exp=t[SP.pos],lc=exp.toLowerCase();
  if(SP.pend){
    /* アクサンの2打目（e のあとの ' など） */
    SP.pend=null;
    if(ch===MARK[lc]){good();return;}
    bad();paintTyp();return;
  }
  if(same(ch,exp)){good();return;}
  if(BASE[lc]&&ch.toLowerCase()===BASE[lc]){
    if(S.opt.accent==="loose"){good();return;}
    SP.pend=ch;clack(false);paintTyp();return;
  }
  bad();
}
function good(){
  const t=spTarget();clack(t[SP.pos]===" ");SP.ok++;SP.pos++;
  if(SP.pos>=t.length){SP.done++;SP.qi++;SP.pos=0;SP.hint=new Set();bell();
    if(SP.qi%SP.order.length===0&&SP.qi>=SP.order.length*2){endRound();return;}
    renderSpeed();return;}
  paintTyp();
}
function bad(){
  SP.miss++;blip();const s=$("#stage");if(s){s.classList.add("miss");setTimeout(()=>s.classList.remove("miss"),140);}paintTyp();
}
function spHint(){
  if(SP.state!=="run"&&SP.state!=="wait")return;
  if(SP.state==="wait"){SP.state="run";SP.t0=performance.now();tick();menu();}
  const t=spTarget();SP.pend=null;SP.hint.add(SP.pos);SP.hints++;SP.pos++;
  if(SP.pos>=t.length){SP.done++;SP.qi++;SP.pos=0;SP.hint=new Set();renderSpeed();return;}
  paintTyp();
}
function tick(){
  clearInterval(timer);
  const lim=LIMITS[SP.round];
  timer=setInterval(()=>{
    if(!SP||SP.state!=="run"){clearInterval(timer);return;}
    SP.left=Math.max(0,lim-(performance.now()-SP.t0)/1000);
    const c=$("#clk"),s=$("#sec"),k=$("#clock");
    if(c)c.style.width=(SP.left/lim*100)+"%";if(s)s.textContent=Math.ceil(SP.left);if(k)k.classList.toggle("low",SP.left<=5);
    const sec=Math.ceil(SP.left);if(sec<=5&&sec<SP.lastPip&&sec>0){SP.lastPip=sec;pip(sec===1);}
    if(SP.left<=0)endRound();
  },100);
}
/* 1分あたりの正しい文字数。全部の文を2巡し終えたときは、かかった時間で割る */
function endRound(){
  clearInterval(timer);
  const used=Math.max(1,Math.min(LIMITS[SP.round],(performance.now()-SP.t0)/1000));
  const score=SP.ok-SP.miss,cpm=Math.max(0,Math.round(score/used*60));
  SP.rounds.push({score,cpm,miss:SP.miss,hints:SP.hints,done:SP.done});
  if(SP.round<2){SP.state="between";}
  else{SP.state="result";saveSpeed();}
  view="speed";render();
}
function gradeOf(cpm){return GRADES.find(g=>cpm>=g[1]);}
function saveSpeed(){
  const best=Math.max.apply(null,SP.rounds.map(r=>r.cpm)),prev=S.speed.best||0;
  SP.best=best;SP.newBest=best>prev;
  if(SP.newBest)S.speed.best=best;
  const rec={c:best,d:dkey(),r:SP.rounds.map(r=>r.cpm)};
  /* 日ごとのいちばん良い記録（グラフ用、最近90日分） */
  const hs=S.speed.hist=S.speed.hist||[],last=hs[hs.length-1];
  if(last&&last.d===rec.d)last.c=Math.max(last.c,best);else hs.push({d:rec.d,c:best});
  S.speed.hist=hs.slice(-90);
  S.speed.rank.push(rec);S.speed.rank.sort((a,b)=>b.c-a.c);S.speed.rank=S.speed.rank.slice(0,10);
  SP.rankPos=S.speed.rank.indexOf(rec);
  save();
}
function renderSpeedResult(){
  const r=SP.rounds[SP.rounds.length-1];
  let h='<section class="stage big">';
  if(SP.state==="between"){
    const g=gradeOf(r.cpm),nx=LIMITS[SP.round+1];
    h+="<h2>"+(SP.round+1)+" 回目、おつかれさまでした。</h2>"+
      '<div class="num">'+r.cpm+"<small>字／分</small></div>"+
      '<div class="grade'+(GRADES.indexOf(g)<=1?" top":"")+'">'+g[0]+"</div>"+
      "<p>次は同じ表現を "+nx+" 秒で打ちます。"+(SP.round===0?"少し急ぐくらいでちょうどいいはずです。":"最後の回です。")+"</p>"+
      '<div class="row c" style="margin-top:16px"><button class="go" data-a="nextround">次の回へ <small>Enter</small></button></div>';
    h+="</section>";$("#app").innerHTML=h;
    music(0,false,false);return;
  }
  const best=SP.best,g=gradeOf(best),gi=GRADES.indexOf(g),mx=Math.max.apply(null,SP.rounds.map(x=>x.cpm).concat([1]));
  const up=SP.rounds[2].cpm-SP.rounds[0].cpm;
  let msg;
  if(SP.newBest&&S.speed.rank.length>1)msg="自己ベストを更新しました。";
  else if(up>0)msg="1回目から "+up+" 字／分 速くなりました。";
  else msg="時間が短くなっても、ここまで打てていれば十分です。";
  const ng=GRADES[gi-1];
  if(ng)msg+="次の "+ng[0]+" 級までは、あと "+(ng[1]-best)+" 字／分です。";
  h+="<h2>速さの回の結果</h2>"+
    '<div class="grade'+(gi<=1?" top":"")+'">'+g[0]+"</div>"+
    '<div class="num">'+best+"<small>字／分（いちばん速かった回）</small></div>"+
    '<p class="msg">'+msg+"</p>"+
    '<div class="bars">'+SP.rounds.map((x,i)=>"<div>"+x.cpm+'<i style="height:'+Math.max(6,Math.round(x.cpm/mx*90))+'px"></i>'+(i+1)+"回目（"+LIMITS[i]+"秒）</div>").join("")+"</div>"+
    '<div class="row c" style="margin-top:18px"><button class="go" data-a="speed">もう一度 <small>Enter</small></button><button class="btn" data-a="home">今日の練習にもどる</button><button class="btn" data-a="records">記録</button></div></section>';
  $("#app").innerHTML=h;
  music(gi<=2?2:gi<=4?1:0,gi<=1,SP.newBest);
}

/* --- 実力テスト ---
   24問。段階3から始め、速く正しく打てたら1段上、まちがえたら1段下、正しくても遅ければそのまま。
   点＝正解した問題の段階の合計（遅ければ7割）を、最高でとれる点で割って100点満点にしたもの。
   始める段階＝後半12問の段階の平均（四捨五入）。速く正しく打てた表現は「もう書ける」として、新しい表現に出さない。 */
const TEST_N=24;
let TS=null;
function startTest(){
  SP=null;clearInterval(timer);
  TS={lv:3,i:0,used:{},log:[],cur:null,phase:"q",res:null};
  view="test";nextTest();
}
function nextTest(){
  if(TS.i>=TEST_N){finishTest();return;}
  const pool=ITEMS.filter(r=>lv(r[0])===TS.lv&&!TS.used[r[0]]);
  const id=pool[Math.floor(Math.random()*pool.length)][0];
  TS.used[id]=1;TS.cur={id,lv:TS.lv,t0:0,t1:0,input:""};TS.phase="q";render();
}
function fastEnough(ms,a){return ms/1000<=a.length*.25+4;}
function answerTest(give){
  const c=TS.cur,it=BY[c.id];c.t1=performance.now();
  c.input=give?"":$("#ans").value;
  const r=give?{v:"ng",a:answers(it)[0]}:judge(c.input,it);
  const right=r.v==="ok"||(r.v==="accent"&&S.opt.accent==="loose");
  const fast=right&&fastEnough(c.t1-c.t0,r.a);
  TS.log.push({id:c.id,lv:c.lv,right,fast,ms:Math.round(c.t1-c.t0)});
  TS.res=r;TS.phase="a";TS.i++;
  TS.lv=fast?Math.min(5,TS.lv+1):right?TS.lv:Math.max(1,TS.lv-1);
  if(right)bell();else blip();
  render();
}
function testScore(log){
  const got=log.reduce((a,x)=>a+(x.right?x.lv*(x.fast?1:.7):0),0);
  let max=0,l=3;for(let i=0;i<log.length;i++){max+=l;l=Math.min(5,l+1);}
  return Math.min(100,Math.round(got/Math.max(1,max)*100));
}
function finishTest(){
  const log=TS.log,half=log.slice(Math.floor(log.length/2));
  const level=Math.max(1,Math.min(5,Math.round(half.reduce((a,x)=>a+x.lv,0)/half.length)));
  const acc={};log.forEach(x=>{const a=acc[x.lv]=acc[x.lv]||[0,0];a[1]++;if(x.right)a[0]++;});
  let known=0;
  log.forEach(x=>{if(x.fast&&!S.cards[x.id]){rate(x.id,4);known++;}});
  const prev=S.tests.length?S.tests[S.tests.length-1]:null;
  const rec={d:dkey(),score:testScore(log),level,acc,
    right:log.filter(x=>x.right).length,avg:Math.round(log.reduce((a,x)=>a+x.ms,0)/log.length/100)/10,known};
  /* 実力テストは段階1〜5で測る。段階6を選んでいる人は、テストの結果が5なら6のままにする */
  S.tests.push(rec);S.opt.level=S.opt.level===6&&level>=5?6:level;save();
  TS.phase="done";TS.rec=rec;TS.prev=prev;
  Q=[];cur=null;buildQueue();
  render();
}
function renderTest(){
  if(TS.phase==="done"){renderTestResult();return;}
  const c=TS.cur,it=BY[c.id];
  let h='<div class="live"><span class="lv"><small>実力テスト</small><b>'+Math.min(TEST_N,TS.i+(TS.phase==="q"?1:0))+"</b><small>/ "+TEST_N+"</small></span>"+
    '<span class="lv acc"><small>正解</small><b>'+TS.log.filter(x=>x.right).length+"</b></span></div>"+
    '<div class="prog"><i style="width:'+Math.round(TS.i/TEST_N*100)+'%"></i></div>'+
    '<section class="stage"><div class="scene"><span class="tag">'+esc(it.sc)+'</span><span>'+(TS.phase==="q"?"見本なしで打ちます":"答え合わせ")+'</span></div><div class="ja">'+esc(it.ja)+"</div>";
  if(TS.phase==="q"){
    h+='<form class="ans" id="ansf" autocomplete="off"><input id="ans" lang="fr" spellcheck="false" autocapitalize="off" autocorrect="off" placeholder="フランス語で"></form>'+
      '<div class="keys">'+ACCENTS.map(x=>'<button type="button" data-k="'+x+'">'+x+"</button>").join("")+"</div>"+
      '<div class="acts"><button class="btn" data-a="tgive">わからない</button><span class="sp"></span><button class="go" data-a="tcheck">答える <small>Enter</small></button></div>'+
      (TS.i===0?'<p class="note">速く正しく打てると、次の問題が少し難しくなります。まちがえると易しくなります。</p>':"");
  }else{
    const r=TS.res,last=TS.log[TS.log.length-1],d=diffHtml(c.input,r.a);
    h+='<div class="verdict '+(last.right?"ok":"ng")+'">'+(last.right?(last.fast?"正解です。":"正解です。少し時間がかかりました。"):c.input.trim()?"ここが違いました。":"答えはこうです。")+"<small>"+(last.ms/1000).toFixed(1)+" 秒</small></div>";
    if(c.input.trim()&&!last.right)h+='<div class="mine fr" lang="fr">'+d.mine+"</div>";
    h+='<div class="lbl">見本</div><div class="model s fr" lang="fr">'+(last.right?esc(r.a):d.model)+"</div>"+
      '<div class="acts"><span class="sp"></span><button class="go" data-a="tnext">'+(TS.i>=TEST_N?"結果を見る":"次へ")+" <small>Enter</small></button></div>";
  }
  h+="</section>";
  $("#app").innerHTML=h;
  if(TS.phase==="q"){const inp=$("#ans");inp.focus();if(!c.t0)c.t0=performance.now();}
}
function renderTestResult(){
  const r=TS.rec,p=TS.prev;
  let msg;
  if(!p)msg="これを最初の記録にします。ひと月に一度くらい受け直すと、伸びがわかります。";
  else if(r.score>p.score)msg="前回（"+p.d+"）の "+p.score+" 点から "+(r.score-p.score)+" 点上がりました。";
  else if(r.score===p.score)msg="前回（"+p.d+"）と同じ点です。";
  else msg="前回（"+p.d+"）は "+p.score+" 点でした。問題は毎回変わるので、上下があるのはふつうです。";
  let rows="";for(let l=1;l<=5;l++){const a=r.acc[l];if(a)rows+="<tr><td>段階 "+l+"</td><td>"+a[0]+" / "+a[1]+"</td></tr>";}
  const h='<section class="stage big"><h2>実力テストの結果</h2>'+
    '<div class="num">'+r.score+"<small>点（100点満点）</small></div>"+
    '<div class="grade lvl">段階 '+r.level+"</div>"+
    '<p class="msg">'+msg+"これからの新しい表現は、段階 "+r.level+" から出します。"+(r.known?"すぐに打てた "+r.known+" 個は、覚えている表現として扱います。":"")+"</p>"+
    '<div class="stats"><div class="st"><small>正解</small><b>'+r.right+" / "+TEST_N+'</b></div><div class="st"><small>1問の平均</small><b>'+r.avg+' 秒</b></div></div>'+
    '<table class="tbl"><tr><th>出た段階</th><th>正解</th></tr>'+rows+"</table>"+
    '<div class="row c" style="margin-top:16px"><button class="go" data-a="home">練習を始める <small>Enter</small></button><button class="btn" data-a="records">記録</button></div></section>';
  $("#app").innerHTML=h;
  if(!TS.played){TS.played=true;music(r.score>=70?2:r.score>=40?1:0,r.score>=85,!!(p&&r.score>p.score));}
}

/* --- 記録のグラフ（SVG）。vals は [ラベル, 値] の並び --- */
function lineChart(vals,max,unit){
  if(!vals.length)return "";
  const W=640,H=170,L=34,B=24,T=14,w=W-L-8,h=H-T-B,n=vals.length;
  const x=i=>L+(n===1?w/2:i*w/(n-1)),y=v=>T+h-(v/max)*h;
  let g="";[0,.5,1].forEach(f=>{const yy=T+h-f*h;g+='<line x1="'+L+'" x2="'+(W-8)+'" y1="'+yy+'" y2="'+yy+'" class="gl"/><text x="'+(L-6)+'" y="'+(yy+4)+'" class="ax" text-anchor="end">'+Math.round(max*f)+"</text>";});
  const pts=vals.map((v,i)=>x(i)+","+y(v[1])).join(" ");
  g+='<polyline points="'+pts+'" class="ln"/>';
  vals.forEach((v,i)=>{g+='<circle cx="'+x(i)+'" cy="'+y(v[1])+'" r="4" class="dt"><title>'+v[0]+"："+v[1]+unit+"</title></circle>";
    if(n<=12||i===n-1)g+='<text x="'+x(i)+'" y="'+(y(v[1])-9)+'" class="vl" text-anchor="middle">'+v[1]+"</text>";});
  g+='<text x="'+L+'" y="'+(H-4)+'" class="ax">'+vals[0][0]+"</text>";
  if(n>1)g+='<text x="'+(W-8)+'" y="'+(H-4)+'" class="ax" text-anchor="end">'+vals[n-1][0]+"</text>";
  return '<svg class="chart" viewBox="0 0 '+W+" "+H+'" role="img">'+g+"</svg>";
}
function barChart(vals,max,unit,goal){
  const W=640,H=150,L=34,B=22,T=12,w=W-L-8,h=H-T-B,n=vals.length,bw=w/n;
  let g="";[0,.5,1].forEach(f=>{const yy=T+h-f*h;g+='<line x1="'+L+'" x2="'+(W-8)+'" y1="'+yy+'" y2="'+yy+'" class="gl"/><text x="'+(L-6)+'" y="'+(yy+4)+'" class="ax" text-anchor="end">'+Math.round(max*f)+"</text>";});
  vals.forEach((v,i)=>{if(v[1]==null)return;const bh=Math.max(2,v[1]/max*h);
    g+='<rect x="'+(L+i*bw+bw*.18)+'" y="'+(T+h-bh)+'" width="'+(bw*.64)+'" height="'+bh+'" rx="2" class="br"><title>'+v[0]+"："+v[1]+unit+"</title></rect>";});
  if(goal){const yy=T+h-goal/max*h;g+='<line x1="'+L+'" x2="'+(W-8)+'" y1="'+yy+'" y2="'+yy+'" class="goal"/>';}
  g+='<text x="'+L+'" y="'+(H-4)+'" class="ax">'+vals[0][0]+'</text><text x="'+(W-8)+'" y="'+(H-4)+'" class="ax" text-anchor="end">'+vals[n-1][0]+"</text>";
  return '<svg class="chart" viewBox="0 0 '+W+" "+H+'" role="img">'+g+"</svg>";
}
function md(k){return k.slice(5).replace("-","/");}

/* --- 記録 --- */
/* ---------- 読解 ----------
   本文（reading.js の READS）を読んで四択に答え、答えの根拠になる文を本文から選ぶ。
   答え合わせでは根拠の文に色を付け、日本語の解説を出す。本文の言い回しは「復習に加える」で毎日の練習に入る。 */
let RD=null;
function rdText(id){return READS.find(r=>r.id===id)||(MY||[]).find(r=>r.id===id);}
function isMine(id){return id[0]==="m";}

/* ---------- 自分の記事（ログイン中だけ） ----------
   本文は自分で貼る。Firestore の users/{uid}/articles に置き、ログインした本人しか読めない。
   この端末には保存せず、読み込んだ分は画面を閉じれば消える。問題は AI に作ってもらい、その答え（JSON）を貼って取り込む。 */
let MY=null,MYst="",MYfor=null,MYids=[];
function myLoad(){
  const u=signedIn()?Sync.st.user:null;
  if(!u){MY=null;MYfor=null;MYst="";myReg();
    if(view==="reading"){if(RD&&(RD.phase==="add"||(RD.id&&isMine(RD.id))))RD=null;if(!RD||RD.phase==="list")render();}
    return;}
  if(MYfor===u&&MY)return;
  MYfor=u;MYst="loading";
  Sync.artList().then(a=>{MY=(a||[]).sort((x,y)=>(y.added||0)-(x.added||0));MYst="";myReg();
      if(view==="reading"&&(!RD||RD.phase==="list"))render();})
    .catch(e=>{MYst=e&&e.code==="permission-denied"?"rules":"err:"+((e&&(e.code||e.message))||"不明");if(view==="reading")render();});
}
/* 記事の言い回しを、毎日の練習の表現として登録し直す（ログアウトしたら外す） */
function myReg(){
  if(MYids.length){const gone=new Set(MYids);for(let i=ITEMS.length-1;i>=0;i--)if(gone.has(ITEMS[i][0]))ITEMS.splice(i,1);MYids.forEach(id=>{delete BY[id];delete LEVELS[id];});MYids=[];}
  (MY||[]).forEach(a=>(a.phr||[]).forEach((p,i)=>{const id=phrId(a.id,i);if(BY[id])return;
    ITEMS.push([id,"自分の記事・"+(a.theme||"読解"),p.ja,p.fr,[]]);BY[id]={id,fn:"自分の記事・"+(a.theme||"読解"),ja:p.ja,fr:p.fr,alt:[],sc:SCENES.k};LEVELS[id]=6;MYids.push(id);}));
  if(!(view==="study"&&cur&&cur.phase!=="show")&&view!=="speed"&&view!=="test"){buildQueue();cur=null;}
}
/* 貼った文章を段落と文に分ける。段落は改行、文は . ! ? … のあと（略語の M. p. etc. などでは切らない） */
function splitText(t){
  return t.replace(/\r/g,"").split(/\n+/).map(x=>x.replace(/\s+/g," ").trim()).filter(Boolean).map(splitSent).filter(p=>p.length);
}
function splitSent(p){
  const out=[],re=/([.!?…]+(?:[\s\u00a0\u202f]?[»”"')\]])*)(\s+)(?=[«"“(—–A-ZÀÂÆÇÉÈÊËÎÏÔŒÙÛÜŸ0-9])/g;
  let last=0,m;
  while((m=re.exec(p))){
    const end=m.index+m[1].length,w=(p.slice(last,end).match(/(\S+)$/)||[""])[0];
    if(/^(M|MM|Mme|Mmes|Mlle|Dr|St|Ste|p|pp|cf|éd|vol|n°|chap|art|t|av|ibid|op|cit|coll|dir|trad|fig|ex|env|apr|J\.-C)\.$/i.test(w)||/^[A-Z]\.$/.test(w))continue;
    out.push(p.slice(last,end).trim());last=end+m[2].length;
  }
  out.push(p.slice(last).trim());
  return out.filter(Boolean);
}
function myPrompt(a){
  return "次のフランス語の文章で、C1〜C2 の読解問題を作ってください。読み手は日本人のフランス文学研究者です。\n\n"+
  "## 作るもの\n"+
  "- 四択の問題を 6 問。問いと選択肢はフランス語。正解はひとつだけで、本文にはっきり根拠があること。\n"+
  "- まちがいの選択肢は、本文の語句を使ったもっともらしい罠にする（言い過ぎ、論点のすり替え、引用された他人の意見を筆者の意見と取り違える、因果の取り違えなど）。\n"+
  "- 内訳の目安：全体の主旨 1、筆者の立場・態度・語調 1〜2、具体的な論点 2、語句の文脈での意味 1、言外の意味の推論 1。\n"+
  "- 各問の根拠の文を 1〜2 個、本文の [段落-文] の番号で示す（例 \"2-1\"）。その文を読めば答えが決まる文にする。\n"+
  "- 各問に日本語の解説（2〜4 文）。正解の理由を根拠の文に即して説明し、いちばん紛らわしい誤りの選択肢がなぜ違うかにも触れる。本文の文を指すときは \"2-1\" の形で書く。\n"+
  "- 本文に出てくる、論文や大学の仕事でそのまま使える言い回しを 6〜8 個。key は本文に文字どおりある部分、fr は key を含む短い例文（6〜18 語）、ja はその自然な日本語。\n"+
  "- 正解の位置（a、0〜3）は偏らないようにする。\n\n"+
  "## 出力\nJSON だけを出力してください（説明やコードの囲みは不要）。\n"+
  '{"ja_title":"日本語の題","theme":"短い分類（日本語）","level":"C1 か C2","qs":[{"q":"問い","c":["A","B","C","D"],"a":0,"ev":["2-1"],"ex":"日本語の解説"}],"phr":[{"fr":"例文","ja":"日本語","key":"本文中の言い回し"}]}'+
  "\n\n## 文章："+a.title+(a.src?"（"+a.src+"）":"")+"\n\n"+
  a.paras.map((p,pi)=>p.map((x,si)=>"["+pi+"-"+si+"] "+x).join(" ")).join("\n\n");
}
/* AI の答えを読み、使えない部分は落として取り込む。問題が 3 問より少なければ取り込まない */
function myImport(a,txt){
  let t=String(txt||"").trim();const i=t.indexOf("{"),j=t.lastIndexOf("}");
  if(i<0||j<i)return {err:"JSON が見つかりません。AI の答えの { から } までを貼ってください。"};
  let o;try{o=JSON.parse(t.slice(i,j+1));}catch(e){return {err:"JSON として読めませんでした（"+e.message+"）。答えをもう一度コピーして貼ってください。"};}
  const full=a.paras.map(p=>p.join(" ")).join(" ").toLowerCase(),drop=[];
  const qs=(Array.isArray(o.qs)?o.qs:[]).filter((q,k)=>{
    const ok=q&&q.q&&Array.isArray(q.c)&&q.c.length===4&&q.a>=0&&q.a<=3&&q.ex&&Array.isArray(q.ev)&&q.ev.length&&
      q.ev.every(e=>{const [p,x]=String(e).split("-").map(Number);return a.paras[p]&&a.paras[p][x];});
    if(!ok)drop.push("問"+(k+1));return ok;});
  const phr=(Array.isArray(o.phr)?o.phr:[]).filter((p,k)=>{
    const ok=p&&p.fr&&p.ja&&p.key&&full.includes(String(p.key).toLowerCase())&&p.fr.toLowerCase().includes(String(p.key).toLowerCase());
    if(!ok)drop.push("言い回し"+(k+1));return ok;});
  if(qs.length<3)return {err:"使える問題が "+qs.length+" 問しかありませんでした（"+drop.join("、")+" は根拠の番号や選択肢が合いません）。AI にもう一度作ってもらってください。"};
  return {a:Object.assign({},a,{qs:qs.map(q=>({q:q.q,c:q.c.map(String),a:+q.a,ev:q.ev.map(String),ex:q.ex})),phr:phr.map(p=>({fr:p.fr,ja:p.ja,key:p.key})),
    ja_title:o.ja_title||a.ja_title||"",theme:o.theme||"読解",level:/C2/.test(o.level)?"C2":"C1"}),drop};
}
async function copyText(t,el,msg){
  try{await navigator.clipboard.writeText(t);}
  catch(e){const x=document.createElement("textarea");x.value=t;document.body.appendChild(x);x.select();document.execCommand("copy");x.remove();}
  if(el)el.textContent=msg;
}
function myListHtml(){
  let h='<h3>自分の記事</h3>';
  if(!signedIn())return h+'<p class="note">ログインすると、自分で貼った記事（France Culture や Fabula の記事など）を読解として使えます。記事はログインした本人しか読めない場所に保存され、この端末やほかの人からは読めません。ログインは「設定」からできます。</p>';
  if(MYst==="loading")return h+"<p>読み込んでいます…</p>";
  if(MYst==="rules")return h+'<p class="bad">記事の保管場所を読めませんでした。Firebase の Firestore の「ルール」を、新しい firestore.rules の中身に置き換えて「公開」してください。</p>';
  if(MYst)return h+'<p class="bad">記事を読み込めませんでした（'+esc(MYst.slice(4))+'）。ページを読み込み直してください。</p>';
  h+='<p class="note">記事はログインした本人しか読めません。この端末には保存しません。</p><div class="rl">';
  (MY||[]).forEach(r=>{const l=rdLast(r.id);
    h+='<button class="rl-i" data-a="'+(r.qs&&r.qs.length?"rdopen":"myprep")+'" data-id="'+r.id+'"><span class="rl-top"><span class="tag">'+esc(r.theme||"自分の記事")+"</span><span>"+(r.level?r.level+"・":"")+rdWords(r)+" 語</span></span>"+
      '<span class="rl-t fr" lang="fr">'+esc(r.title)+'</span>'+(r.ja_title?'<span class="rl-ja">'+esc(r.ja_title)+"</span>":"")+
      '<span class="rl-st">'+(!(r.qs&&r.qs.length)?"問題をまだ作っていません":l?"前回 "+l.d+"：四択 "+l.ok+"/"+l.n+"、根拠 "+l.ev+"/"+l.n+"、"+mins(l.ms):"まだ解いていません")+"</span></button>";});
  return h+'</div><div class="row" style="margin-top:12px"><button class="go" data-a="myadd">記事を追加する</button></div>';
}
function renderMyAdd(){
  $("#app").innerHTML='<section class="panel"><div class="rd-head"><button class="spk" data-a="rdlist">読解の一覧へ</button></div><h2>記事を追加する</h2>'+
    '<p>記事の本文を貼ってください。段落は改行で分けます。保存すると、ログインした本人だけが読める場所に置かれます。</p>'+
    '<form id="myform" class="myform"><label>題名<input id="my-t" required autocomplete="off"></label>'+
    '<label>出典（URL や雑誌名。なくてもかまいません）<input id="my-s" autocomplete="off"></label>'+
    '<label>本文<textarea id="my-x" rows="14" required lang="fr" class="fr" placeholder="本文をここに貼る"></textarea></label>'+
    '<p class="note" id="my-n"></p><div class="acts"><span class="sp"></span><button class="go" type="submit">保存する</button></div></form></section>';
}
function renderMyPrep(){
  const a=rdText(RD.id);if(!a){RD=null;render();return;}
  const n=a.paras.reduce((x,p)=>x+p.length,0);
  $("#app").innerHTML='<section class="panel"><div class="rd-head"><button class="spk" data-a="rdlist">読解の一覧へ</button><span class="rd-meta">'+rdWords(a)+" 語・"+a.paras.length+" 段落・"+n+' 文</span></div>'+
    '<h2 class="rd-title fr" lang="fr">'+esc(a.title)+"</h2>"+(a.src?'<p class="rd-ja">'+esc(a.src)+"</p>":"")+
    "<h3>1. 問題を作ってもらう</h3><p>下のボタンで、作り方の指示と、番号を付けた本文がコピーされます。AI のチャットに貼ると、問題が JSON の形で返ってきます。</p>"+
    '<div class="row"><button class="btn" data-a="mycopy">AI 用にコピー</button><span class="note" id="my-c"></span></div>'+
    "<h3>2. AI の答えを貼る</h3>"+'<textarea id="my-j" rows="8" class="myjson" placeholder="{ &quot;ja_title&quot;: … } をここに貼る"></textarea>'+
    '<p class="note" id="my-m"></p><div class="acts"><button class="btn danger" data-a="mydel">記事を消す</button><span class="sp"></span><button class="go" data-a="myimport">取り込む</button></div>'+
    '<h3>文の分け方</h3><p class="note">問題の根拠は、この文の単位で選びます。区切りがおかしいときは、本文の改行を直して貼り直してください。</p>'+
    '<div class="rd-text fr my-split" lang="fr">'+a.paras.map(p=>"<p>"+p.map(x=>'<span class="sn">'+esc(x)+"</span>").join(" ")+"</p>").join("")+"</div></section>";
}


function rdWords(r){return r.paras.filter(p=>!(p.length===1&&p[0].startsWith("## "))).map(p=>p.join(" ")).join(" ").split(/\s+/).filter(Boolean).length;}
function rdSent(r,k){const [p,i]=k.split("-").map(Number);return (r.paras[p]||[])[i]||"";}
function rdLast(id){const a=(S.reading||[]).filter(x=>x.id===id);return a[a.length-1]||null;}
/* 長い文章は 400 語ほどずつの「区切り」に分けて、区切りごとに読んで答える。本文は削らない */
const RD_PART=400,RDP_KEY="franceed_rdp";
function isHead(p){return p.length===1&&p[0].startsWith("## ");}
function rdParts(r){
  if(r._parts&&r._partsFor===r.qs)return r._parts;
  const L=r.paras.length,W=r.paras.map(p=>isHead(p)?0:p.join(" ").split(/\s+/).filter(Boolean).length),tot=W.reduce((a,b)=>a+b,0);
  const n=Math.max(1,Math.round(tot/RD_PART)),before=[0];
  for(let i=0;i<L;i++)before.push(before[i]+W[i]);
  /* 語数がほぼ等しくなる段落の切れ目を選ぶ。見出しは次の段落と同じ区切りに入れる */
  const starts=[0];
  for(let k=1;k<n;k++){const goal=tot*k/n;let best=-1;
    for(let i=1;i<L;i++)if(best<0||Math.abs(before[i]-goal)<Math.abs(before[best]-goal))best=i;
    while(best>0&&isHead(r.paras[best-1]))best--;
    if(best>starts[starts.length-1])starts.push(best);}
  const parts=starts.map((s,j)=>({from:s,to:(j+1<starts.length?starts[j+1]:L)-1,qs:[]}));
  /* 問題は、根拠の文がいちばん後ろにある区切りで出す（そこまで読めば答えられる） */
  (r.qs||[]).forEach((q,qi)=>{const ev=q.ev||[],last=ev.length?Math.max(...ev.map(k=>+k.split("-")[0])):L-1;
    (parts.find(x=>x.from<=last&&last<=x.to)||parts[parts.length-1]).qs.push(qi);});
  r._parts=parts;r._partsFor=r.qs;return parts;
}
/* 途中まで解いた区切りは、この端末に覚えておく（答えの番号だけで、本文は保存しない） */
function rdpGet(){try{return JSON.parse(localStorage.getItem(RDP_KEY))||{};}catch(e){return {};}}
function rdpPut(all){try{localStorage.setItem(RDP_KEY,JSON.stringify(all));}catch(e){}}
function rdpSave(){if(!RD||RD.phase!=="read"||!RD.multi)return;const all=rdpGet();
  all[RD.id]={part:RD.part,ans:RD.ans,done:RD.done,ms:Date.now()-RD.t0,at:Date.now()};rdpPut(all);}
function rdpClear(id){const all=rdpGet();if(all[id]){delete all[id];rdpPut(all);}}
window.addEventListener("pagehide",()=>rdpSave());
document.addEventListener("visibilitychange",()=>{if(document.hidden)rdpSave();});
function rdMulti(){return !!RD&&RD.multi&&RD.phase==="read";}
function rdPartDone(r){return rdParts(r)[RD.part].qs.every(qi=>RD.done[qi]);}
function phrId(rid,i){return "k"+rid.slice(1)+String(i+1).padStart(2,"0");}
function hlKey(s,key){
  /* 文頭では大文字になるので、大文字と小文字を区別せずに探す */
  const i=key?s.toLowerCase().indexOf(key.toLowerCase()):-1;
  return i<0?esc(s):esc(s.slice(0,i))+'<mark class="key">'+esc(key)+"</mark>"+esc(s.slice(i+key.length));
}
function rdOpen(id,fresh){
  const r=rdText(id),P=rdParts(r),multi=P.length>1;if(fresh)rdpClear(id);
  const sv=multi&&!fresh&&rdpGet()[id];
  RD={id,phase:"read",multi,t0:Date.now()-(sv?sv.ms:0),ans:sv?sv.ans:{},done:sv?sv.done:{},part:sv?Math.min(sv.part,P.length-1):0,prev:false,pick:null};
  view="reading";render();window.scrollTo(0,0);}
function renderReading(){
  if(!RD||RD.phase==="list"){renderReadingList();return;}
  if(RD.phase==="add"){renderMyAdd();return;}
  if(RD.phase==="prep"){renderMyPrep();return;}
  const r=rdText(RD.id),res=RD.phase==="result";
  let h='<section class="panel rd"><div class="rd-head"><button class="spk" data-a="rdlist">読解の一覧へ</button>'+
    '<span class="rd-meta">'+esc(r.theme)+"・"+r.level+"・"+rdWords(r)+" 語</span>"+
    (rdMulti()?'<span class="rd-meta rd-pn">区切り <b>'+(RD.part+1)+"</b> / "+rdParts(r).length+"</span>":"")+
    (res?'<span class="rd-meta">かかった時間 '+hms(RD.ms)+"</span>":'<span class="rd-clock">経過 <b id="rd-time">'+hms(Date.now()-RD.t0)+"</b></span>")+
    (isMine(r.id)?'<button class="spk" data-a="myprep" data-id="'+r.id+'">問題を作り直す</button>':"")+"</div>"+
    '<h2 class="rd-title fr" lang="fr">'+esc(r.title)+'</h2><p class="rd-ja">'+esc(r.ja_title)+"</p>"+
    (r.url?'<p class="rd-cred">著者：'+esc(r.by)+'<br>出典：<a href="'+esc(r.url)+'" target="_blank" rel="noopener">'+esc(r.src)+"</a>"+(r.date?"（"+r.date+"）":"")+
      "。"+esc(r.lic)+' のもとで転載しています（<a href="https://creativecommons.org/licenses/by-nd/4.0/deed.fr" target="_blank" rel="noopener">ライセンス</a>）。</p>'+
      (r.counter?'<img class="tc-counter" src="https://counter.theconversation.com/content/'+r.counter+'/count.gif?distributor=republish-lightbox-basic" alt="" width="1" height="1" referrerpolicy="no-referrer-when-downgrade">':"")
     :r.src?'<p class="rd-ja">出典：'+esc(r.src)+"</p>":"")+
    '<div id="rd-bar"></div><div class="rd-text fr" id="rd-text" lang="fr"></div>'+
    (res?rdScore(r):"")+
    '<div id="rd-pv"></div>';
  const shown=rdMulti()?rdParts(r)[RD.part].qs:r.qs.map((q,qi)=>qi);
  h+=shown.length?'<h3>問題</h3><div id="rd-qs">'+shown.map(qi=>'<div class="rq" id="rq'+qi+'"></div>').join("")+"</div>":
    '<p class="note">この区切りには問題がありません。読み終えたら次の区切りへ進んでください。</p>';
  if(rdMulti()){const P=rdParts(r),last=RD.part===P.length-1,done=rdPartDone(r);
    h+=(done?"":'<p class="note">四択に答え、「根拠を本文から選ぶ」を押してから、答えの決め手になる文を本文でクリックしてください。途中でやめても、この端末で次に開いたときは、この区切りから続けられます。</p>')+
      '<div class="acts"><span class="rd-steps">'+P.map((x,j)=>'<i class="'+(j<RD.part?"d":j===RD.part?"c":"")+'"></i>').join("")+'</span><span class="sp"></span>'+
      (!done?'<button class="go" data-a="rdcheck" id="rd-submit">'+(shown.length?"この区切りの答え合わせ":"読み終えた")+"</button>":
        last?'<button class="go" data-a="rdsubmit">結果を見る</button>':'<button class="go" data-a="rdnext">次の区切りへ</button>')+"</div>";}
  else if(!res)h+='<p class="note">四択に答え、「根拠を本文から選ぶ」を押してから、答えの決め手になる文を本文でクリックしてください。根拠は選ばなくても答え合わせできます。</p>'+
    '<div class="acts"><span class="sp"></span><button class="go" data-a="rdsubmit" id="rd-submit">答え合わせ</button></div>';
  else h+=rdPhrases(r)+'<div class="acts"><button class="btn" data-a="rdlist">読解の一覧へ</button><span class="sp"></span><button class="btn" data-a="rdretry">もう一度解く</button></div>';
  h+="</section>";
  $("#app").innerHTML=h;
  paintRd();
}
/* 本文・問題・ボタンの状態だけを書き換える（ページの位置を動かさないため） */
function paintRd(){
  const r=rdText(RD.id),res=RD.phase==="result",multi=rdMulti(),pickedBy={},wrongBy={};
  const qd=qi=>res||!!(RD.done&&RD.done[qi]);
  Object.keys(RD.ans).forEach(qi=>{const e=RD.ans[qi].ev;if(e)((qd(+qi)?wrongBy:pickedBy)[e]=(qd(+qi)?wrongBy:pickedBy)[e]||[]).push(+qi+1);});
  const evAll={};r.qs.forEach((q,qi)=>{if(qd(qi))q.ev.forEach(k=>(evAll[k]=evAll[k]||[]).push(qi+1));});
  const PT=multi?rdParts(r)[RD.part]:null,lo=PT?(RD.prev?0:PT.from):0,hi=PT?PT.to:r.paras.length-1;
  const keys=res?r.phr.map(p=>p.key):[];
  $("#rd-text").className="rd-text fr"+(RD.pick!=null?" picking":"");
  $("#rd-text").innerHTML=r.paras.map((p,pi)=>{if(pi<lo||pi>hi)return "";const pv=PT&&pi<PT.from?' class="prev"':"";
    return (p.length===1&&p[0].startsWith("## "))?'<h4 class="rd-h'+(pv?" prev":"")+'">'+esc(p[0].slice(3))+"</h4>":"<p"+pv+">"+p.map((s,si)=>{
    const k=pi+"-"+si;let cls="sn",tag="";
    if(evAll[k]){cls+=" ev-ok";tag="問"+evAll[k].join("・");}
    else if(wrongBy[k])cls+=" ev-ng";
    if(pickedBy[k]){cls+=" picked";tag=(tag?tag+"・":"")+"問"+pickedBy[k].join("・");}
    let body=esc(s);if(res)keys.forEach(key=>{if(key&&s.toLowerCase().includes(key.toLowerCase()))body=hlKey(s,key);});
    return '<span class="'+cls+'" data-sn="'+k+'">'+(tag?'<small class="sn-tag">'+tag+"</small>":"")+body+"</span>";
  }).join(" ")+"</p>";}).join("");
  const pv=$("#rd-pv");if(pv)pv.innerHTML="";
  const pvTop=PT&&PT.from>0?'<div class="rd-pvb"><button class="spk" data-a="rdprev">'+(RD.prev?"前の区切りを隠す":"前の区切りも表示する")+"</button></div>":"";
  if(pvTop)$("#rd-text").insertAdjacentHTML("afterbegin",pvTop);
  $("#rd-bar").innerHTML=RD.pick!=null?'<div class="pickbar">問'+(RD.pick+1)+' の根拠になる文を、本文でクリックしてください。<button class="spk" data-a="rdpickoff">やめる</button></div>':"";
  r.qs.forEach((q,qi)=>{const el=$("#rq"+qi);if(el)el.innerHTML=rdQ(r,qi);});
  const need=multi?PT.qs:r.qs.map((q,qi)=>qi),sb=$("#rd-submit");if(sb)sb.disabled=!need.every(qi=>RD.ans[qi]&&RD.ans[qi].c!=null);
}
function rdQ(r,qi){
  const q=r.qs[qi],a=RD.ans[qi]||{},res=RD.phase==="result"||!!(RD.done&&RD.done[qi]);
  let h='<div class="rq-q"><b>問'+(qi+1)+'</b><span class="fr" lang="fr">'+esc(q.q)+'</span></div><div class="rq-c">'+
    q.c.map((c,ci)=>{let cls="rc";if(a.c===ci)cls+=" on";if(res){if(ci===q.a)cls+=" right";else if(a.c===ci)cls+=" wrong";}
      return '<button class="'+cls+'" data-a="rdchoice" data-q="'+qi+'" data-c="'+ci+'"'+(res?" disabled":"")+'><span class="rl">'+"ABCD"[ci]+'</span><span class="fr" lang="fr">'+esc(c)+"</span></button>";}).join("")+"</div>";
  const quote=a.ev?rdSent(r,a.ev):"",qt=quote.length>110?quote.slice(0,108)+"…":quote;
  if(!res){
    h+='<div class="rq-ev"><button class="btn'+(RD.pick===qi?" on":"")+'" data-a="rdpick" data-q="'+qi+'">'+(RD.pick===qi?"本文の文をクリック…":a.ev?"根拠を選び直す":"根拠を本文から選ぶ")+"</button>"+
      (a.ev?'<span class="rq-quote fr" lang="fr">'+esc(qt)+"</span>":"")+"</div>";
  }else{
    const okc=a.c===q.a,oke=!!a.ev&&q.ev.indexOf(a.ev)>=0;
    h+='<div class="rq-res"><span class="'+(okc?"ok":"ng")+'">'+(okc?"正解":"不正解（正解は "+"ABCD"[q.a]+"）")+"</span>"+
      '<span class="'+(oke?"ok":"ng")+'">根拠：'+(oke?"合っています":a.ev?"ずれています":"選んでいません")+"</span>"+
      '<button class="spk" data-a="rdshow" data-q="'+qi+'">本文で根拠を見る</button></div>'+
      (a.ev&&!oke?'<div class="rq-quote fr" lang="fr">選んだ文：'+esc(qt)+"</div>":"")+
      '<p class="rq-ex">'+exLinks(r,q.ex)+"</p>";
  }
  return h;
}
/* 解説の中の「3-1」（段落-文、0 から数える）を、本文のその文へ飛ぶ印に変える。印は 1 から数えた「¶4・2」 */
function exLinks(r,ex){
  return esc(ex).replace(/(^|[^\d])(\d)-(\d{1,2})(?!\d)/g,(m,pre,p,i)=>(r.paras[+p]&&r.paras[+p][+i])?
    pre+'<button class="exref" data-a="rdjump" data-k="'+p+"-"+i+'">¶'+(+p+1)+"・"+(+i+1)+"</button>":m);
}
function rdScore(r){
  const x=RD.rec;
  return '<div class="stats"><div class="st"><small>四択</small><b>'+x.ok+" / "+x.n+'</b></div><div class="st"><small>根拠</small><b>'+x.ev+" / "+x.n+
    '</b></div><div class="st"><small>かかった時間</small><b class="tm">'+minsB(x.ms)+'</b></div><div class="st"><small>1分あたり</small><b>'+Math.round(rdWords(r)/Math.max(1,x.ms/60000))+"<small> 語</small></b></div></div>"+
    '<p class="note">本文の緑の文が根拠、赤い文はずれた根拠です。下線は、下の「本文で使われている言い回し」です。</p>';
}
function rdPhrases(r){
  return "<h3>本文で使われている言い回し</h3><p class=\"note\">「復習に加える」を押すと、毎日の練習の「新しい表現」としていちばん先に出てきます（1日の新しい表現の数に含まれます）。</p>"+
    '<div class="rp">'+r.phr.map((p,i)=>{const id=phrId(r.id,i),added=(S.extra||[]).indexOf(id)>=0||!!S.cards[id];
      return '<div class="rp-i"><div class="rp-fr fr" lang="fr">'+hlKey(p.fr,p.key)+'</div><div class="rp-ja">'+esc(p.ja)+"</div>"+
        '<button class="btn'+(added?" on":"")+'" data-a="rdadd" data-id="'+id+'"'+(added?" disabled":"")+">"+(added?"加えました":"復習に加える")+"</button></div>";}).join("")+
    '</div><div class="row" style="margin-top:10px"><button class="btn" data-a="rdaddall">まとめて加える</button></div>';
}
function rdSubmit(){
  const r=rdText(RD.id);let ok=0,ev=0;
  r.qs.forEach((q,qi)=>{const a=RD.ans[qi]||{};if(a.c===q.a)ok++;if(a.ev&&q.ev.indexOf(a.ev)>=0)ev++;});
  const ms=Date.now()-RD.t0;
  RD.rec={id:r.id,d:dkey(),at:Date.now(),ok,ev,n:r.qs.length,ms};RD.ms=ms;
  (S.reading=S.reading||[]).push(RD.rec);save();rdpClear(r.id);
  RD.phase="result";RD.pick=null;render();window.scrollTo(0,0);
  if(ok===r.qs.length)bell();
}
function rdAdd(ids){
  S.extra=S.extra||[];ids.forEach(id=>{if(S.extra.indexOf(id)<0&&!S.cards[id])S.extra.push(id);});
  save();buildQueue();cur=null;paintRdPhr();
}
function paintRdPhr(){const r=rdText(RD.id),box=document.querySelector(".rp");if(!box)return;
  const tmp=document.createElement("div");tmp.innerHTML=rdPhrases(r);box.replaceWith(tmp.querySelector(".rp"));}
function renderReadingList(){
  let h='<section class="panel"><h2>読解</h2><p>文章を読んで四択に答えます。答えの根拠になる文も本文から選び、答え合わせでは根拠に色が付きます。</p>';
  const item=r=>{const l=rdLast(r.id),tries=(S.reading||[]).filter(x=>x.id===r.id).length;
    return '<button class="rl-i" data-a="rdopen" data-id="'+r.id+'"><span class="rl-top"><span class="tag">'+esc(r.theme)+"</span><span>"+r.level+"・"+rdWords(r)+" 語"+(rdParts(r).length>1?"・"+rdParts(r).length+" 回に分けて":"")+"</span></span>"+
      '<span class="rl-t fr" lang="fr">'+esc(r.title)+'</span><span class="rl-ja">'+esc(r.ja_title)+"</span>"+
      (r.url?'<span class="rl-by">'+esc(r.src)+(r.date?"（"+r.date+"）":"")+"・"+esc(r.by.replace(/（[^）]*）/g,""))+"</span>":"")+
      '<span class="rl-st">'+(rdpGet()[r.id]?'<b class="rl-cont">続きから（区切り '+(rdpGet()[r.id].part+1)+" / "+rdParts(r).length+"）</b>　":"")+(l?"前回 "+l.d+"：四択 "+l.ok+"/"+l.n+"、根拠 "+l.ev+"/"+l.n+"、"+mins(l.ms)+(tries>1?"（"+tries+" 回）":""):"まだ解いていません")+"</span></button>";};
  const real=READS.filter(r=>r.url).slice().sort((a,b)=>(b.date||"").localeCompare(a.date||"")),own=READS.filter(r=>!r.url);
  if(real.length)h+='<h3>実在の記事</h3><p class="note">転載を認めるライセンス（クリエイティブ・コモンズ）で公開されている記事です。本文は元の記事のままです。</p><div class="rl">'+real.map(item).join("")+"</div>";
  h+='<h3>書き下ろし</h3><p class="note">論説、書評、ラジオ時評、学会報告の形で書き下ろした文章です。人物や団体は架空です。</p><div class="rl">'+own.map(item).join("")+"</div>";
  h+=myListHtml()+"</section>";
  $("#app").innerHTML=h;
}

function renderRecords(){
  const st=streak(),bs=bestStreak(),days=Object.keys(S.days).filter(k=>S.days[k].done).length;
  let h='<section class="panel"><h2>記録</h2>'+
    '<div class="stats">'+
      '<div class="st"><small>連続</small><b>'+st+" 日</b></div>"+
      '<div class="st"><small>いちばん長く続いた</small><b>'+bs+" 日</b></div>"+
      '<div class="st"><small>練習した日</small><b>'+days+" 日</b></div>"+
      '<div class="st"><small>覚えはじめた表現</small><b>'+learned()+" / "+ITEMS.length+"</b></div>"+
      '<div class="st"><small>とっさに書ける表現</small><b>'+mastered()+"</b></div>"+
      '<div class="st"><small>打った回数</small><b>'+S.total.rev+"</b></div>"+
    "</div>";
  /* 実力テスト */
  /* 読解 */
  if((S.reading||[]).length){
    const rs=S.reading,ids=new Set(rs.map(x=>x.id)),sum=(f)=>rs.reduce((a,x)=>a+f(x),0);
    h+="<h3>読解</h3>"+
      '<div class="stats"><div class="st"><small>解いた文章</small><b>'+ids.size+(typeof READS!=="undefined"&&![...ids].some(isMine)?" / "+READS.length:"")+"</b></div>"+
      '<div class="st"><small>四択の正答率</small><b>'+Math.round(sum(x=>x.ok)/sum(x=>x.n)*100)+"%</b></div>"+
      '<div class="st"><small>根拠の正答率</small><b>'+Math.round(sum(x=>x.ev)/sum(x=>x.n)*100)+"%</b></div></div>"+
      (rs.length>1?"<p>最近の回の四択の正答率（%）です。</p>"+lineChart(rs.slice(-20).map(x=>[md(x.d),Math.round(x.ok/x.n*100)]),100,"%"):"");
  }
  /* 学習時間 */
  {const by=studyByDay(),d0=new Date();let wk=0,days14=[],met=0,all=0;
    const goal=(S.opt.goalMin||60);
    Object.keys(by).forEach(k=>{all+=by[k];if(by[k]>=goal*60000)met++;});
    for(let i=13;i>=0;i--){const x=new Date(d0);x.setDate(d0.getDate()-i);const k=dkey(x),v=by[k]||0;if(i<7)wk+=v;days14.push([md(k),v?Math.round(v/60000):null]);}
    const mx=Math.max(goal,...days14.map(v=>v[1]||0));
    h+="<h3>学習時間</h3>"+
      '<div class="stats">'+
        '<div class="st"><small>今日</small><b class="tm">'+minsB(by[dkey()]||0)+"</b></div>"+
        '<div class="st"><small>この7日間</small><b class="tm">'+minsB(wk)+"</b></div>"+
        '<div class="st"><small>7日間の1日平均</small><b class="tm">'+minsB(wk/7)+"</b></div>"+
        '<div class="st"><small>目標を達した日</small><b class="tm">'+met+"<small>日</small></b></div>"+
        '<div class="st"><small>これまでの合計</small><b class="tm">'+minsB(all)+"</b></div>"+
      "</div>"+
      "<p>ここ14日間の学習時間（分）です。点線は1日の目標（"+goal+" 分）です。</p>"+
      barChart(days14,Math.ceil(mx/30)*30,"分",goal);}
  h+="<h3>実力テスト</h3>";
  if(S.tests.length){
    const t=S.tests[S.tests.length-1];
    h+="<p>最新は "+t.d+" の "+t.score+" 点（段階 "+t.level+"、正解 "+t.right+" / "+TEST_N+"、1問平均 "+t.avg+" 秒）。受けた回数は "+S.tests.length+" 回です。</p>"+
      lineChart(S.tests.slice(-20).map(x=>[md(x.d),x.score]),100,"点");
  }else h+="<p>まだ受けていません。結果は点数と段階で残り、受け直すたびにグラフに加わります。</p>";
  h+='<div class="row" style="margin-top:8px"><button class="btn" data-a="test">'+(S.tests.length?"受け直す":"テストを受ける")+"</button></div>";
  /* 毎日の点（ここ30日） */
  const dv=[],tv=[],d1=new Date();d1.setHours(0,0,0,0);
  for(let i=29;i>=0;i--){const x=new Date(d1);x.setDate(d1.getDate()-i);const k=dkey(x),o=S.days[k];
    const ok=o&&o.rev&&o.right!=null;dv.push([md(k),ok?Math.round(o.right/o.rev*100):null]);if(ok&&o.ms)tv.push(o.ms/o.rev/1000);}
  h+="<h3>毎日の点（ここ30日）</h3>";
  if(dv.some(v=>v[1]!=null)){
    h+="<p>その日に正しく打てた割合です。"+(tv.length?"1問に答えるまでの平均は "+(tv.reduce((a,b)=>a+b,0)/tv.length).toFixed(1)+" 秒です。":"")+"</p>"+barChart(dv,100,"%");
  }else h+="<p>今日の練習を終えると、ここに日ごとの割合が出ます。</p>";
  /* ここ10週間 */
  const cells=[],d0=new Date();d0.setHours(0,0,0,0);const start=new Date(d0);start.setDate(start.getDate()-69-((d0.getDay()+6)%7)+6);
  const dd=new Date(d0);dd.setDate(dd.getDate()-((d0.getDay()+6)%7)-63);
  for(let i=0;i<70;i++){const x=new Date(dd);x.setDate(dd.getDate()+i);const k=dkey(x);if(x>d0){cells.push("<i style=\"visibility:hidden\"></i>");continue;}
    cells.push('<i class="'+(S.days[k]&&S.days[k].done?"on":"")+(k===dkey()?" today":"")+'" title="'+k+'"></i>');}
  h+="<h3>ここ10週間</h3><p>色のついた日は、その日の分を終えた日です。1日休んでも連続は切れませんが、2日休むと切れます。</p>"+
    '<div class="cal">'+cells.join("")+"</div>";
  /* 段階6：使う場面ごとに、とっさに出る型がいくつになったか */
  if(typeof CANDO!=="undefined"){
    h+="<h3>仕事の場面ごとの仕上がり</h3><p>次に出るまでの間が "+MASTER_DAYS+" 日を超えた型を「とっさに出る」と数えます。</p><div class=\"cando\">";
    Object.keys(CANDO).forEach(k=>{
      const ids=ITEMS.filter(r=>r[0][0]===k).map(r=>r[0]);if(!ids.length)return;
      const m=ids.filter(id=>S.cards[id]&&S.cards[id].state===2&&S.cards[id].stability>=MASTER_DAYS).length,
        l=ids.filter(id=>S.cards[id]).length,full=m===ids.length;
      h+='<div class="cd'+(full?" full":"")+'"><div class="cd-h"><b>'+esc(SCENES[k])+"</b><span>とっさに "+m+" / "+ids.length+"（覚えはじめ "+l+"）</span></div>"+
        '<div class="meter"><i style="width:'+Math.round(m/ids.length*100)+'%"></i></div><p>'+esc(CANDO[k])+"</p></div>";
    });
    h+="</div>";
  }
  /* 場面ごと */
  h+="<h3>場面ごとの進み具合</h3><div class=\"scn\">";
  Object.keys(SCENES).forEach(k=>{
    const ids=ITEMS.filter(r=>r[0][0]===k).map(r=>r[0]),l=ids.filter(id=>S.cards[id]).length,
      m=ids.filter(id=>S.cards[id]&&S.cards[id].state===2&&S.cards[id].stability>=MASTER_DAYS).length;
    h+="<span>"+esc(SCENES[k])+'</span><span class="meter"><i style="width:'+Math.round(l/ids.length*100)+'%"></i></span><span>'+l+" / "+ids.length+"（とっさに "+m+"）</span>";
  });
  h+="</div>";
  if(S.speed.hist&&S.speed.hist.length>1)h+="<h3>速さの回の推移</h3><p>日ごとのいちばん良い記録（字／分）です。</p>"+lineChart(S.speed.hist.slice(-30).map(x=>[md(x.d),x.c]),Math.max(100,Math.ceil(Math.max.apply(null,S.speed.hist.map(x=>x.c))/50)*50),"字／分");
  h+="<h3>速さの回のランキング</h3>";
  if(S.speed.rank.length)h+='<ol class="rank">'+S.speed.rank.map(r=>"<li>"+r.c+" 字／分　"+r.d+"（"+r.r.join(" → ")+"）</li>").join("")+"</ol>";
  else h+="<p>まだ記録がありません。今日の分を終えると、速さの回に進めます。</p>";
  h+="<h3>しくみ</h3>"+
    "<p>表現ごとに、次に出す日をこのアプリが決めます。よく覚えているものほど間が長くなり、忘れかけたころにまた出てきます（FSRS という計算方法を使っています）。</p>"+
    "<p>答えたあとのボタンは、自分の手応えで選んでください。色のついたボタンは、正誤とかかった時間から選んだおすすめです。</p>"+
    "<p>表現には易しいほうから段階 1〜5 があります。新しい表現は、設定の「始める段階」から出ます。実力テストを受けると、この段階が自動で決まります。</p>"+
    "<p>実力テストの点は、正解した問題の段階を足し（時間がかかったものは7割）、最高点で割って100点満点にしたものです。</p>"+
    "<p>「とっさに書ける表現」は、次に出るまでの間が "+MASTER_DAYS+" 日を超えたものの数です。</p>"+
    "<p>速さの回の点は、1分あたりに正しく打てた文字数から、ミスの数を引いたものです。級の目安：" +GRADES.map(g=>g[0]+" "+g[1]).join("、")+"。</p>"+
    "</section>";
  $("#app").innerHTML=h;
}

/* --- 設定 --- */
function renderSetup(){
  const o=S.opt,ch=(k,v,t)=>'<button class="btn'+(o[k]===v?" on":"")+'" data-o="'+k+'" data-v="'+v+'">'+t+"</button>";
  let h='<section class="panel"><h2>設定</h2>'+
    '<div class="opt"><div class="t">1日の学習時間の目標</div><div class="row">'+[30,45,60,90,120].map(n=>ch("goalMin",n,n+" 分")).join("")+"</div>"+
      "<p>画面上の「学習スタート」から「ストップ」までの時間を数えます。AI との練習や読書のあいだも、測ったままにしておけます。</p></div>"+
    '<div class="opt"><div class="t">1日の新しい表現</div><div class="row">'+[5,8,10,15].map(n=>ch("newPerDay",n,n+" 個")).join("")+"</div>"+
      "<p>復習の数は、その日に出る予定の数で決まります。新しい表現を増やすと、数日後の復習も増えます。</p></div>"+
    '<div class="opt"><div class="t">始める段階</div><div class="row">'+[1,2,3,4,5,6].map(n=>ch("level",n,"段階 "+n)).join("")+"</div>"+
      "<p>新しい表現をどの段階から出すかを決めます。段階 1〜3 は日常の決まり文句、段階 4〜5 は意見、改まった手紙、交渉、文章の組み立てに使う型です。段階 6 は、研究と大学の仕事（論文、学会、講義、招聘、同僚との相談、懇親会）で使う型です。実力テストを受けると自動で変わります。</p></div>"+
    '<div class="opt"><div class="t">話し手</div><div class="row">'+ch("gender","m","男性")+ch("gender","f","女性")+"</div>"+
      "<p>désolé／désolée のように、話し手で形が変わるところの見本を切り替えます。答え合わせでは、どちらで打っても正解にします。</p></div>"+
    '<div class="opt"><div class="t">アクサン</div><div class="row">'+ch("accent","loose","区別しない")+ch("accent","strict","区別する")+"</div>"+
      "<p>「区別する」にすると、アクサンだけの違いもまちがいとして扱います。速さの回では、é を e → ' のように2打で打つこともできます（è は e → `、ê は e → ^、ë は e → \"、ç は c → ,、œ は o → e）。</p></div>"+
    '<div class="opt"><div class="t">打鍵音と音楽</div><div class="row">'+ch("se",true,"鳴らす")+ch("se",false,"鳴らさない")+"</div></div>"+
    '<div class="opt"><div class="t">読み上げ</div><div class="row">'+ch("voice",true,"読み上げる")+ch("voice",false,"読み上げない")+"</div>"+
      "<p>"+(canSpeak()?"この端末のフランス語の声で読み上げます。":"この端末にはフランス語の声が見つかりませんでした。")+"</p></div>"+
    '<div class="opt"><div class="t">ログイン</div><div id="acct">'+acctHtml()+"</div></div>"+
    '<div class="opt"><div class="t">記録</div><div class="row"><button class="btn" data-a="export">書き出す</button><button class="btn" data-a="import">読み込む</button>'+
      '<button class="btn" data-a="wipe">'+(WIPE?"本当に消す":"記録を消す")+"</button></div>"+
      (signedIn()
        ?"<p>念のための控えには「書き出す」を使ってください。ログインしたまま「記録を消す」と、クラウドの記録も、同じ ID でログインしているほかの端末の記録も消えます。</p>"
        :"<p>ログインしていないあいだ、記録はこのブラウザの中にだけあります。念のための控えには「書き出す」を使ってください。</p>")+
      '<input type="file" id="file" accept="application/json" class="hide"></div>'+
    "</section>";
  $("#app").innerHTML=h;
}
function signedIn(){return typeof Sync!=="undefined"&&!!Sync.st.user;}
function acctHtml(){
  if(typeof Sync==="undefined"||!Sync.st.ready)
    return "<p>ログインのしくみはまだ設定されていません（firebase-config.js）。いまは、記録がこのブラウザの中にだけ保存されます。</p>";
  const s=Sync.st,note='<div id="acctnote">'+acctNote()+"</div>";
  if(!s.loaded)return s.err?note:"<p>ログインのしくみを読み込んでいます…</p>";
  if(s.user){
    const when=s.busy?"記録を合わせています…":s.at?"最後に記録を合わせたのは "+new Date(s.at).toLocaleTimeString("ja-JP",{hour:"2-digit",minute:"2-digit"})+" です。":"";
    return "<p><b>"+esc(s.user)+"</b> でログインしています。記録はこの端末とクラウドの両方に置かれ、同じ ID でログインしたほかの端末とも合います。"+when+"</p>"+note+
      '<div class="row"><button class="btn" data-a="syncnow">今すぐ合わせる</button><button class="btn" data-a="logout">ログアウト</button></div>';
  }
  return '<form id="login" class="login">'+
      '<label><span>ID（メールアドレス）</span><input type="email" id="lid" autocomplete="username" required></label>'+
      '<label><span>パスワード</span><input type="password" id="lpw" autocomplete="current-password" required></label>'+
      '<div class="row"><button class="go" type="submit"'+(s.busy?" disabled":"")+">ログイン</button>"+
      '<button class="spk" type="button" data-a="forgot">パスワードを忘れたとき</button></div></form>'+note+
    "<p>ログインすると記録がクラウドにも保存され、スマホやほかのパソコンでも同じ ID でログインすれば続きから練習できます。この端末にすでにある記録は、ログインしたときにクラウドの記録とひとつにまとめます。</p>";
}
function acctNote(){const s=Sync.st;return (s.err?'<p class="bad">'+esc(s.err)+"</p>":"")+(s.msg?"<p>"+esc(s.msg)+"</p>":"");}
let WIPE=false;
function doExport(){
  const b=new Blob([JSON.stringify(S,null,1)],{type:"application/json"}),a=document.createElement("a");
  a.href=URL.createObjectURL(b);a.download="franceed-"+dkey()+".json";document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},500);
}
function doImport(f){
  const r=new FileReader();
  r.onload=()=>{try{const j=JSON.parse(r.result);if(!j||!j.opt||!j.cards)throw 0;
      /* 読み込んだ記録は、クラウドの記録と合わせる（消したあとの古い記録として捨てられないように gen をそろえる） */
      if(S&&S.gen)j.gen=S.gen;else delete j.gen;
      localStorage.setItem(KEY,JSON.stringify(j));load();save();buildQueue();cur=null;view="study";render();}
    catch(e){alertBox("このファイルは読み込めませんでした。");}};
  r.readAsText(f);
}
/* 今日答えた型（段階6を先に、最大12件）を、AI に練習相手を頼む文といっしょにまとめる */
function aiPrompt(){
  const td=dkey(),ids=Object.keys(S.cards).filter(id=>BY[id]&&S.cards[id].lastReviewAt&&dkey(new Date(S.cards[id].lastReviewAt))===td)
    .sort((a,b)=>(lv(b)===6)-(lv(a)===6)||new Date(S.cards[b].lastReviewAt)-new Date(S.cards[a].lastReviewAt)).slice(0,12);
  if(!ids.length)return "";
  const sc=[...new Set(ids.map(id=>SCENES[id[0]]))];
  const lines=ids.map(id=>{const it=BY[id],f=frameOf(id);
    return "- （"+SCENES[id[0]]+"）"+it.ja+" → "+shown(it)+(f&&f.k?"　［型：" +gx(f.k)+"］":"");});
  return "フランス語の練習相手をお願いします。私はフランス文学の研究者で、論文の執筆、国際会議、海外の大学での講義、フランス人研究者の招聘、同僚との相談、懇親会でフランス語を使います。目標は、こうした場で何の支障もなくやりとりできる C2 の力です。\n\n"+
    "今日、次の型を練習しました。\n"+lines.join("\n")+"\n\n"+
    "進め方：\n"+
    "1. 次の場面のどれかを選び、フランス語でロールプレイを始めてください："+sc.join("、")+"。あなたは相手役（フランス人の同僚、学会の司会者や質問者、招いた研究者、学生など）を演じ、私が上の型を自然に使わざるをえない状況を作ってください。\n"+
    "2. 相手には vous を使う前提でお願いします。\n"+
    "3. 私の発言ごとに、まずフランス語の誤りや不自然なところを短く直し、より自然な言い方があれば示してから、会話を続けてください。\n"+
    "4. 10往復ほどしたら、上の型のうち私が使えたもの、使えなかったもの、次に気をつけることをまとめてください。";
}
async function aiCopy(){
  const t=aiPrompt(),el=$("#aicopied");
  if(!t){if(el)el.textContent="今日はまだ答えた型がありません。";return;}
  try{await navigator.clipboard.writeText(t);}
  catch(e){const a=document.createElement("textarea");a.value=t;document.body.appendChild(a);a.select();document.execCommand("copy");a.remove();}
  if(el)el.textContent="コピーしました。AI のチャットに貼ってください。";
}
function alertBox(t){const p=document.createElement("p");p.className="err";p.textContent=t;$("#app").appendChild(p);}

/* ---------- 操作 ---------- */
document.addEventListener("click",e=>{
  wake();
  /* 読解：根拠を選んでいるときは、本文の文をクリックで選ぶ */
  const sn=e.target.closest("[data-sn]");
  if(sn&&view==="reading"&&RD&&RD.phase==="read"&&RD.pick!=null){
    const qi=RD.pick;(RD.ans[qi]=RD.ans[qi]||{}).ev=sn.dataset.sn;RD.pick=null;paintRd();rdpSave();
    const q=$("#rq"+qi);if(q)q.scrollIntoView({behavior:"smooth",block:"center"});return;}
  const k=e.target.closest("[data-k]:not([data-a])");if(k){const i=$("#ans");if(i){const s=i.selectionStart,v=i.value;i.value=v.slice(0,s)+k.dataset.k+v.slice(i.selectionEnd);i.focus();i.selectionStart=i.selectionEnd=s+1;clack(false);}return;}
  const r=e.target.closest("[data-r]");if(r&&cur&&cur.phase==="result"){doRate(+r.dataset.r);return;}
  const o=e.target.closest("[data-o]");
  if(o){let v=o.dataset.v;v=v==="true"?true:v==="false"?false:/^\d+$/.test(v)?+v:v;S.opt[o.dataset.o]=v;save();
    if(o.dataset.o==="newPerDay"||o.dataset.o==="level"){buildQueue();cur=null;}render();return;}
  const b=e.target.closest("[data-a]");
  if(!b){if(view==="speed")focusSink();return;}
  const a=b.dataset.a;
  if(a==="reading"){RD=null;view="reading";render();return;}
  if(a==="rdlist"){rdpSave();RD=null;render();window.scrollTo(0,0);return;}
  if(a==="rdopen"){rdOpen(b.dataset.id);return;}
  if(a==="rdretry"){rdOpen(RD.id,true);return;}
  if(a==="rdcheck"){const r=rdText(RD.id),P=rdParts(r)[RD.part];P.qs.forEach(qi=>{RD.done[qi]=true;});RD.pick=null;rdpSave();
    if(!P.qs.length){if(RD.part<rdParts(r).length-1){RD.part++;RD.prev=false;rdpSave();}else{rdSubmit();return;}render();window.scrollTo(0,0);return;}
    render();const q=$("#rq"+P.qs[0]);if(q)q.scrollIntoView({block:"start"});
    if(P.qs.every(qi=>RD.ans[qi].c===rdText(RD.id).qs[qi].a))bell();return;}
  if(a==="rdnext"){RD.part++;RD.prev=false;RD.pick=null;rdpSave();render();window.scrollTo(0,0);return;}
  if(a==="rdprev"){RD.prev=!RD.prev;paintRd();return;}
  if(a==="rdchoice"){const qi=+b.dataset.q;(RD.ans[qi]=RD.ans[qi]||{}).c=+b.dataset.c;paintRd();rdpSave();return;}
  if(a==="rdpick"){const qi=+b.dataset.q;RD.pick=RD.pick===qi?null:qi;paintRd();if(RD.pick!=null)$("#rd-text").scrollIntoView({behavior:"smooth",block:"start"});return;}
  if(a==="rdpickoff"){const qi=RD.pick;RD.pick=null;paintRd();const q=$("#rq"+qi);if(q)q.scrollIntoView({block:"center"});return;}
  if(a==="rdsubmit"){rdSubmit();return;}
  if(a==="rdshow"||a==="rdjump"){const k0=a==="rdjump"?b.dataset.k:rdText(RD.id).qs[+b.dataset.q].ev[0];
    if(!document.querySelector('[data-sn="'+k0+'"]')&&rdMulti()){RD.prev=true;paintRd();}}
  if(a==="rdshow"){const r=rdText(RD.id),k=r.qs[+b.dataset.q].ev[0],el=document.querySelector('[data-sn="'+k+'"]');
    if(el){el.scrollIntoView({behavior:"smooth",block:"center"});el.classList.remove("flash");void el.offsetWidth;el.classList.add("flash");}return;}
  if(a==="rdjump"){const el=document.querySelector('[data-sn="'+b.dataset.k+'"]');
    if(el){el.scrollIntoView({behavior:"smooth",block:"center"});el.classList.remove("flash");void el.offsetWidth;el.classList.add("flash");}return;}
  if(a==="myadd"){RD={phase:"add"};render();window.scrollTo(0,0);return;}
  if(a==="myprep"){RD={id:b.dataset.id,phase:"prep"};render();window.scrollTo(0,0);return;}
  if(a==="mycopy"){copyText(myPrompt(rdText(RD.id)),$("#my-c"),"コピーしました。AI のチャットに貼ってください。");return;}
  if(a==="myimport"){const art=rdText(RD.id),res=myImport(art,$("#my-j").value),m=$("#my-m");
    if(res.err){m.className="bad";m.textContent=res.err;return;}
    m.className="note";m.textContent="保存しています…";b.disabled=true;
    Sync.artSave(res.a).then(()=>{MY=MY.map(x=>x.id===res.a.id?res.a:x);myReg();
        if(res.drop.length)alert("取り込みました。合わなかった "+res.drop.join("、")+" は外しました。");
        rdOpen(res.a.id);})
      .catch(e=>{b.disabled=false;m.className="bad";m.textContent=e&&e.code==="permission-denied"?"保存できませんでした。Firestore のルールを新しい firestore.rules に置き換えて公開してください。":"保存できませんでした（"+((e&&(e.code||e.message))||"不明")+"）。";});
    return;}
  if(a==="mydel"){const art=rdText(RD.id);if(!confirm("「"+art.title+"」を消します。元に戻せません。よろしいですか？"))return;
    Sync.artDel(art.id).then(()=>{MY=MY.filter(x=>x.id!==art.id);myReg();RD=null;render();window.scrollTo(0,0);})
      .catch(e=>alert("消せませんでした（"+((e&&(e.code||e.message))||"不明")+"）。"));return;}
  if(a==="rdadd"){rdAdd([b.dataset.id]);return;}
  if(a==="rdaddall"){const r=rdText(RD.id);rdAdd(r.phr.map((p,i)=>phrId(r.id,i)));return;}
  if(a==="swstart"||a==="swstop"||a==="swdiscard"){
    if(a==="swstart")swStart();else swStop(a==="swdiscard");
    if(view==="speed")focusSink();
    return;}
  if(a==="home"){if(SP&&SP.state==="run")return;SP=null;TS=null;clearInterval(timer);view=Q.length?"study":(today().done?"done":"study");render();}
  else if(a==="records"||a==="setup"){WIPE=false;view=a;render();}
  else if(a==="hideit"){cur.phase="type";render();}
  else if(a==="say"){speak(shown(inst(cur.id,cur.vi)),true);}
  else if(a==="sayans"){speak(cur.res.a,true);}
  else if(a==="check"){checkAnswer(false);}
  else if(a==="giveup"){checkAnswer(true);}
  else if(a==="mine"){
    const it=inst(cur.id,cur.vi),v=cur.input.trim(),k=it.key||it.id;(S.myAlt[k]=S.myAlt[k]||[]).push(v);save();
    cur.res={v:"ok",a:v};cur.sug=3;render();
  }
  else if(a==="more"){S.days[dkey()].nw=Math.max(0,S.days[dkey()].nw-5);buildQueue();view="study";cur=null;render();}
  else if(a==="speed"){startSpeed();}
  else if(a==="test"){startTest();}
  else if(a==="tcheck"){answerTest(false);}
  else if(a==="tgive"){answerTest(true);}
  else if(a==="tnext"){nextTest();}
  else if(a==="tquit"){TS=null;view=Q.length?"study":"done";render();}
  else if(a==="nextround"){SP.round++;newRound();render();}
  else if(a==="quit"){clearInterval(timer);SP=null;view=Q.length?"study":"done";render();}
  else if(a==="aicopy"){aiCopy();}
  else if(a==="export"){doExport();}
  else if(a==="import"){const f=$("#file");f.onchange=()=>{if(f.files[0])doImport(f.files[0]);};f.click();}
  else if(a==="syncnow"){Sync.now();}
  else if(a==="logout"){Sync.logout();}
  else if(a==="forgot"){const i=$("#lid");Sync.forgot(i?i.value:"");}
  else if(a==="wipe"){if(!WIPE){WIPE=true;render();return;}localStorage.removeItem(KEY);load();
    S.gen={id:Math.random().toString(36).slice(2),at:Date.now()};save();WIPE=false;sess={n:0,total:0,ok:0,seen:[]};buildQueue();cur=null;view="study";render();}
});
document.addEventListener("submit",e=>{
  e.preventDefault();
  if(e.target.id==="login"){
    const pw=$("#lpw");
    Sync.login($("#lid").value,pw.value);
  }
  if(e.target.id==="myform"){
    const t=$("#my-t").value.trim(),x=$("#my-x").value,n=$("#my-n"),btn=e.target.querySelector(".go");
    const paras=splitText(x),w=paras.map(p=>p.join(" ")).join(" ").split(/\s+/).filter(Boolean).length;
    if(!t||w<80){n.className="bad";n.textContent="題名と、80 語以上の本文を入れてください。";return;}
    const art={id:"m"+Date.now().toString(36),title:t,src:$("#my-s").value.trim(),added:Date.now(),paras};
    n.className="note";n.textContent="保存しています…";btn.disabled=true;
    Sync.artSave(art).then(()=>{MY=[art].concat(MY||[]);RD={id:art.id,phase:"prep"};render();window.scrollTo(0,0);})
      .catch(err=>{btn.disabled=false;n.className="bad";n.textContent=err&&err.code==="permission-denied"?"保存できませんでした。Firestore のルールを新しい firestore.rules に置き換えて公開してください。":"保存できませんでした（"+((err&&(err.code||err.message))||"不明")+"）。";});
  }
});
document.addEventListener("keydown",e=>{
  wake();
  if(e.isComposing)return;
  if(view==="speed"){
    if(e.key==="Escape"){e.preventDefault();clearInterval(timer);SP=null;view=Q.length?"study":"done";render();return;}
    if(SP&&(SP.state==="between"||SP.state==="result")){if(e.key==="Enter"){e.preventDefault();if(SP.state==="between"){SP.round++;newRound();render();}else startSpeed();}return;}
    if(e.key==="Tab"){e.preventDefault();spHint();return;}
    if(e.key==="Backspace"){e.preventDefault();if(SP&&SP.pend){SP.pend=null;paintTyp();}return;}
    return;
  }
  if(view==="test"&&TS){
    if(e.key==="Escape"&&TS.phase!=="done"){e.preventDefault();TS=null;view=Q.length?"study":"done";render();return;}
    if(TS.phase==="q"){if(e.key==="Enter"&&e.target.id==="ans"){e.preventDefault();answerTest(false);return;}
      if(e.target.id==="ans"&&e.key.length===1)clack(e.key===" ");return;}
    if(TS.phase==="a"&&e.key==="Enter"){e.preventDefault();nextTest();return;}
    if(TS.phase==="done"&&e.key==="Enter"){e.preventDefault();TS=null;view=Q.length?"study":"done";render();return;}
    return;
  }
  if(view==="study"&&cur){
    if(cur.phase==="show"&&e.key==="Enter"){e.preventDefault();cur.phase="type";render();return;}
    if(cur.phase==="type"){
      if(e.key==="Enter"&&e.target.id==="ans"){e.preventDefault();checkAnswer(false);return;}
      if(e.target.id==="ans"&&e.key.length===1)clack(e.key===" ");
      return;
    }
    if(cur.phase==="result"){
      if(e.key==="Enter"){e.preventDefault();doRate(cur.sug);return;}
      if(/^[1-4]$/.test(e.key)){e.preventDefault();doRate(+e.key);return;}
    }
  }
  if(view==="done"&&e.key==="Enter"&&speedPool().length){e.preventDefault();startSpeed();return;}
  if(e.key==="Escape"&&(view==="records"||view==="setup")){view=Q.length?"study":"done";render();}
});
/* 速さの回：見えない入力欄で文字を受け取る（日本語入力の確定やスマホのキーボードにも対応するため） */
document.addEventListener("input",e=>{
  if(e.target.id!=="sink")return;
  if(e.isComposing)return;
  const v=e.target.value;e.target.value="";
  for(const ch of v)spKey(ch);
});
document.addEventListener("compositionend",e=>{
  if(e.target.id!=="sink")return;
  const v=e.target.value;e.target.value="";for(const ch of v)spKey(ch);
});

/* ---------- 始める ---------- */
window.addEventListener("DOMContentLoaded",async()=>{
  load();
  document.querySelector(".mast h1").addEventListener("click",()=>{if(SP&&SP.state==="run")return;SP=null;view=Q.length?"study":"done";render();});
  try{SCH=await FSRS.DefaultScheduler({enableFuzz:true});}
  catch(e){$("#app").innerHTML='<p class="err">復習の計算のしくみ（fsrs.js）を読み込めませんでした。ページを読み込み直してください。</p>';return;}
  buildQueue();
  view=Q.length?"study":(today().done?"done":"study");
  render();
  if(typeof Sync!=="undefined")Sync.boot();
});
