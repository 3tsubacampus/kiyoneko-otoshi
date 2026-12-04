"use strict";

const $ = (id) => document.getElementById(id);
const screens = ["title-screen", "game-screen", "result-screen"];
const assets = {
  curry: {name:"かれー", image:"かれー.webp", hp:1, reward:2, weight:34},
  fire: {name:"もえるぞ", image:"ほのお.webp", hp:2, reward:5, weight:27},
  cook: {name:"コック", image:"コック.webp", hp:3, reward:8, weight:20},
  busy: {name:"おおいそがし", image:"店員.webp", hp:4, reward:10, weight:16},
  king: {name:"絶対王者", image:"王者.webp", hp:10, reward:100, weight:3}
};
const SAVE_KEY = "kiyonekoOtoshiSaveV1";
const SE = {
  start: "assets/audio/burekiyo.mp3",
  shot: "assets/audio/拳銃を撃つ.mp3",
  reload: "assets/audio/拳銃をチャッと構える.mp3",
  empty: "assets/audio/拳銃の弾切れ.mp3"
};
const GAME_BGM_START = 52;
const COUNTDOWN_MS = 3000;
const bgm = new Audio("assets/audio/全身デイズ.wav");
bgm.preload = "auto";
bgm.loop = false;
let countdownRaf = 0;
let save = loadSave();
let targets = [];
let medal = 100;
let remaining = 60;
let running = false;
let lastFrame = 0;
let timerAccumulator = 0;
let raf = 0;
let loaded = true;
let reloading = false;
let reloadTimer = 0;
let aim = {x:.5,y:.5};
let keys = new Set();
let stickPointer = null;
let stickOrigin = null;
let shots = 0;
let hits = 0;
let defeated = 0;
let projectiles = [];
let lastShotAt = 0;
let pendingShots = 0;
let timeExpired = false;
const RELOAD_MS = 850;
const LANE_SPEED = 25; // ゆったりした共通速度(px/秒)
const laneEls = {upper:$("upper-targets"),lower:$("lower-targets")};

function loadSave(){
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || {medals:100,collection:[]}; }
  catch { return {medals:100,collection:[]}; }
}
function persist(){ localStorage.setItem(SAVE_KEY, JSON.stringify(save)); }
function playSE(name){
  const audio = new Audio(SE[name]);
  audio.volume = .75;
  audio.play().catch(()=>{});
}
function showScreen(id){ screens.forEach(s=>$(s).classList.toggle("active",s===id)); }
function updateMedal(){ $("medal-count").textContent = medal.toLocaleString("ja-JP"); }
function weightedType(){
  const list = Object.entries(assets);
  const total = list.reduce((n,[,v])=>n+v.weight,0);
  let roll = Math.random()*total;
  for(const [id,v] of list){ roll -= v.weight; if(roll<=0) return id; }
  return "curry";
}
function makeTarget(lane,x,type=null){
  const id = type || weightedType();
  const def = assets[id];
  return {uid:crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`,type:id,lane,x,hp:def.hp,initialHp:def.hp};
}
function weightedNonKingType(){
  const list=Object.entries(assets).filter(([id])=>id!=="king");
  const total=list.reduce((n,[,v])=>n+v.weight,0);
  let roll=Math.random()*total;
  for(const [id,v] of list){roll-=v.weight;if(roll<=0)return id;}
  return "curry";
}
function seedTargets(){
  targets=[];
  for(const lane of ["upper","lower"]){
    for(let i=0;i<4;i++){
      let type=weightedType();
      // 王者は上段にしか初期配置しない
      if(type==="king" && lane==="lower") type=weightedNonKingType();
      targets.push(makeTarget(lane, i*25+12.5, type));
    }
  }
  // 王者が抽選された場合は必ず上段。初期盤面での登場保証ではない。
  renderTargets();
}
function renderTargets(){
  for(const lane of ["upper","lower"]) laneEls[lane].innerHTML="";
  for(const t of targets){
    const d=assets[t.type];
    const el=document.createElement("div");
    el.className=`target ${t.type==="king"?"king":""}`;
    el.style.left=`${t.x}%`;
    el.dataset.uid=t.uid;
    el.innerHTML=`<img src="assets/images/${d.image}" alt="${d.name}"><span class="hp">${t.hp}/${d.hp}</span><span class="reward">+${d.reward}まい</span>`;
    laneEls[t.lane].appendChild(el);
  }
}
function startGame(){
  if(reloadTimer) clearTimeout(reloadTimer);
  reloadTimer=0;
  cancelAnimationFrame(raf);
  cancelAnimationFrame(countdownRaf);
  running=false;
  $("reload-button").disabled=false;
  playSE("start");
  showScreen("game-screen");
  medal=Number(save.medals ?? 100);
  remaining=60; shots=0; hits=0; defeated=0;
  loaded=true; reloading=false; projectiles=[];
  pendingShots=0; timeExpired=false;
  aim={x:.5,y:.5};
  $("time-left").textContent="60";
  $("ammo-state").textContent="たまがはいっているよ";
  $("reload-state").textContent="";
  seedTargets(); updateMedal(); updateAim();

  // 盤面に切り替わった瞬間から曲の52秒地点を再生し、3秒のカウントダウンを始める。
  bgm.pause();
  try { bgm.currentTime=GAME_BGM_START; } catch {}
  bgm.play().catch(()=>{});
  const beginCountdown=()=>{
    const countdownStart=performance.now();
    const updateCountdown=(now)=>{
      const elapsed=now-countdownStart;
      const number=Math.max(0,3-Math.floor(elapsed/1000));
      $("countdown-number").textContent=String(number);
      if(elapsed>=COUNTDOWN_MS){
        // 0を表示した瞬間にゲームの60秒計測を開始する。
        remaining=60;
        $("time-left").textContent="60";
        running=true; lastFrame=now; timerAccumulator=0;
        raf=requestAnimationFrame(loop);
        window.setTimeout(()=>$("countdown-overlay").classList.add("hidden"),220);
        return;
      }
      countdownRaf=requestAnimationFrame(updateCountdown);
    };
    $("countdown-number").textContent="3";
    $("countdown-overlay").classList.remove("hidden");
    countdownRaf=requestAnimationFrame(updateCountdown);
  };
  // play()が再生開始を確認してから「3」を表示し、曲の0:55と開始時刻を揃える。
  const bgmPlay=bgm.play();
  if(bgmPlay && typeof bgmPlay.then==="function") bgmPlay.then(beginCountdown).catch(beginCountdown);
  else beginCountdown();
}
function endGame(){
  if(pendingShots>0){timeExpired=true;running=false;cancelAnimationFrame(raf);return;}
  running=false; cancelAnimationFrame(raf);
  bgm.pause();
  save.medals=medal; persist();
  $("result-medals").textContent=medal.toLocaleString("ja-JP");
  $("result-summary").textContent=`${shots}はつうって、${defeated}このまとをたおしたよ！`;
  showScreen("result-screen");
}
function loop(now){
  if(!running)return;
  const dt=Math.min((now-lastFrame)/1000,.05); lastFrame=now;
  updateTargets(dt); updateProjectiles(dt);
  timerAccumulator+=dt;
  if(timerAccumulator>=1){
    const ticks=Math.floor(timerAccumulator);timerAccumulator-=ticks;
    remaining=Math.max(0,remaining-ticks);
    $("time-left").textContent=String(remaining);
    if(remaining===0){timeExpired=true;running=false;cancelAnimationFrame(raf);if(pendingShots===0)endGame();return;}
  }
  raf=requestAnimationFrame(loop);
}
function updateTargets(dt){
  const width=$("field").clientWidth;
  const step=(LANE_SPEED*dt/Math.max(1,width))*100;
  for(const t of [...targets]){
    t.x += t.lane==="upper" ? step : -step;
    if(t.x>108 || t.x < -8){
      // 王者は上段から下段へ移り、下段から上段へ戻る。体力は同じ個体で保持。
      if(t.type==="king"){
        t.lane=t.lane==="upper"?"lower":"upper";
        t.x=t.lane==="upper"?-7:107;
      }else{
        const oldLane=t.lane;
        t.x=oldLane==="upper"?-7:107;
        // 通常標的は端で種類をランダムに引き直す
        const next=oldLane==="lower"?weightedNonKingType():weightedType();
        const replacement=makeTarget(oldLane,t.x,next);
        Object.assign(t,replacement);
      }
    }
  }
  renderTargets();
}
function updateProjectiles(dt){
  for(let i=projectiles.length-1;i>=0;i--){
    const p=projectiles[i];p.life-=dt;
    if(p.life<=0){p.el.remove();projectiles.splice(i,1);}
  }
}
function updateAim(){
  $("aim").style.left=`${aim.x*100}%`;
  $("aim").style.top=`${aim.y*100}%`;
}
function moveAim(dx,dy){
  if(!running)return;
  aim.x=Math.max(.04,Math.min(.96,aim.x+dx));
  aim.y=Math.max(.12,Math.min(.88,aim.y+dy));
  updateAim();
}
function fire(){
  if(!running)return;
  if(!loaded || reloading){playSE("empty");$("ammo-state").textContent="りろーどしてね！";return;}
  if(medal<=0){$("ammo-state").textContent="めだるがたりないよ";return;}
  loaded=false; medal--;shots++;updateMedal();
  save.medals=medal;persist();
  playSE("shot");
  $("ammo-state").textContent="たまがないよ";
  const field=$("field"), rect=field.getBoundingClientRect();
  pendingShots++;
  const bullet=document.createElement("span");bullet.className="bullet";
  bullet.style.left=`${aim.x*rect.width}px`;bullet.style.top=`${aim.y*rect.height}px`;
  const target=findTargetAtAim();
  let dx=0,dy=-Math.min(90,rect.height*.22);
  if(target){const pos=targetElementCenter(target);dx=pos.x-aim.x*rect.width;dy=pos.y-aim.y*rect.height;}
  bullet.style.setProperty("--dx",`${dx}px`);bullet.style.setProperty("--dy",`${dy}px`);
  $("projectiles").appendChild(bullet);
  projectiles.push({el:bullet,life:.2});
  // 弾の飛翔演出が終わったあとに命中判定。時間切れ後もこの処理は実行する。
  setTimeout(()=>resolveShot(target),200);
}
function findTargetAtAim(){
  const field=$("field"),r=field.getBoundingClientRect();
  const lane=aim.y<.5?"upper":"lower";
  const laneY=lane==="upper"?.25:.75;
  if(Math.abs(aim.y-laneY)>.24)return null;
  const candidates=targets.filter(t=>t.lane===lane);
  let best=null,bestDist=Infinity;
  for(const t of candidates){
    const x=t.x/100,dist=Math.abs(x-aim.x);
    if(dist<bestDist){best=t;bestDist=dist;}
  }
  return bestDist<.105?best:null;
}
function targetElementCenter(t){
  return {x:t.x/100*$("field").clientWidth,y:t.lane==="upper"?$("field").clientHeight*.25:$("field").clientHeight*.75};
}
function resolveShot(target){
  if(target){
    const live=targets.find(t=>t.uid===target.uid);
    if(live){
      live.hp--;hits++;
      if(live.hp<=0){
        const reward=assets[live.type].reward;
        medal+=reward;defeated++;
        if(!save.collection.includes(live.type))save.collection.push(live.type);
        targets=targets.filter(t=>t.uid!==live.uid);
        const lane=live.lane;
        const replacementType=lane==="lower"?weightedNonKingType():weightedType();
        targets.push(makeTarget(lane,lane==="upper"?-7:107,replacementType));
        save.medals=medal;persist();updateMedal();
      }
      renderTargets();
    }
  }
  pendingShots=Math.max(0,pendingShots-1);
  if(timeExpired && pendingShots===0)endGame();
}
function reload(){
  if(!running || loaded || reloading)return;
  reloading=true;playSE("reload");
  $("reload-state").textContent="りろーどちゅう…";
  $("ammo-state").textContent="じゅんびちゅう";
  $("reload-button").disabled=true;
  reloadTimer=window.setTimeout(()=>{
    loaded=true;reloading=false;$("reload-button").disabled=false;
    $("reload-state").textContent="";
    $("ammo-state").textContent="たまがはいっているよ";
  },RELOAD_MS);
}
function openModal(html){$("modal-content").innerHTML=html;$("modal").classList.remove("hidden");}
function closeModal(){$("modal").classList.add("hidden");}
function openRules(){
  openModal(`<h2>るーる</h2><div class="rules-copy">
  <p>６０びょうのあいだに、まとをたくさんたおそう！</p>
  <p>・たまを１はつうつと、めだるを１まいつかうよ。</p>
  <p>・たまをうったら、りろーどがひつようだよ。</p>
  <p>・まとによって、たおすためのだんすうがちがうよ。</p>
  <p>・まとをたおすと、めだるがもらえるよ。</p>
  <p>・ぜったいおうじゃは、うえのれーんからしたのれーんへうつるよ。あたえただめーじはそのまま！</p>
  <p>・６０びょうがおわっても、うったたまのはんていはおこなうよ。</p>
  <p><b>がぽちのあどばいす</b><br>「たまをうったら、わすれずにりろーど！ ぜったいおうじゃは、うえとしたのれーんをおいかけて、１０はつあてよう！」</p>
  </div>`);
}
function openCollection(){
  const cards=Object.entries(assets).map(([id,d])=>{
    const got=save.collection.includes(id);
    return `<div class="collection-card ${got?"":"locked"}"><img src="assets/images/${d.image}" alt="${got?d.name:"???"}"><div class="name">${got?d.name:"？？？"}</div></div>`;
  }).join("");
  openModal(`<h2>これくしょん</h2><div class="collection-grid">${cards}</div><p class="collection-note">まとをたおすと、これくしょんにとうろくされるよ</p>`);
}
$("start-button").addEventListener("click",startGame);
$("rules-button").addEventListener("click",openRules);
$("collection-button").addEventListener("click",openCollection);
$("modal-close").addEventListener("click",closeModal);
$("modal").addEventListener("click",e=>{if(e.target===$("modal"))closeModal();});
$("title-return").addEventListener("click",()=>showScreen("title-screen"));
$("fire-button").addEventListener("pointerdown",e=>{e.preventDefault();fire();});
$("reload-button").addEventListener("pointerdown",e=>{e.preventDefault();reload();});
document.addEventListener("keydown",e=>{
  if(["INPUT","TEXTAREA"].includes(document.activeElement?.tagName))return;
  const k=e.key.toLowerCase();
  if(["w","a","s","d","j","q"].includes(k))e.preventDefault();
  if(k==="j"&&!e.repeat)fire();
  if(k==="q"&&!e.repeat)reload();
  if(["w","a","s","d"].includes(k))keys.add(k);
});
document.addEventListener("keyup",e=>keys.delete(e.key.toLowerCase()));
function keyboardLoop(){
  if(running){
    const speed=.009;
    if(keys.has("a"))moveAim(-speed,0);if(keys.has("d"))moveAim(speed,0);
    if(keys.has("w"))moveAim(0,-speed);if(keys.has("s"))moveAim(0,speed);
  }
  requestAnimationFrame(keyboardLoop);
}
keyboardLoop();

const joy=$("joystick"),knob=$("stick-knob");
joy.addEventListener("pointerdown",e=>{
  stickPointer=e.pointerId;joy.setPointerCapture(e.pointerId);
  const r=joy.getBoundingClientRect();stickOrigin={x:r.left+r.width/2,y:r.top+r.height/2};
});
joy.addEventListener("pointermove",e=>{
  if(e.pointerId!==stickPointer)return;
  const dx=e.clientX-stickOrigin.x,dy=e.clientY-stickOrigin.y;
  const max=joy.clientWidth*.28,dist=Math.hypot(dx,dy),scale=Math.min(1,max/Math.max(1,dist));
  knob.style.left=`${50+dx*scale/joy.clientWidth*100}%`;
  knob.style.top=`${50+dy*scale/joy.clientHeight*100}%`;
  moveAim(dx*scale*.0007,dy*scale*.0007);
});
function releaseJoy(){stickPointer=null;knob.style.left="50%";knob.style.top="50%";}
joy.addEventListener("pointerup",releaseJoy);joy.addEventListener("pointercancel",releaseJoy);
updateMedal();
