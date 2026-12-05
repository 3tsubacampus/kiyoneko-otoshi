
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

// ファイル一覧に表示された実際のファイル名を使用
const GAME_BGM_START = 52;
const BGM_PATH = "assets/audio/全身デイズ.wav";

const COUNTDOWN_MS = 3000;
const GAME_TIME = 60;
const INITIAL_AMMO = 10;
const RELOAD_MS = 850;
const LANE_SPEED = 25;

const laneEls = {
  upper: $("upper-targets"),
  lower: $("lower-targets")
};

const bgm = new Audio(BGM_PATH);
bgm.preload = "auto";
bgm.loop = false;
bgm.volume = 0.55;

let save = loadSave();
let targets = [];

let medal = 100;
let ammo = INITIAL_AMMO;
let remaining = GAME_TIME;

let running = false;
let starting = false;
let gameEnded = false;
let timeExpired = false;

let lastFrame = 0;
let timerAccumulator = 0;
let raf = 0;
let countdownRaf = 0;
let reloadTimer = 0;

let loaded = true;
let reloading = false;

let aim = {x:.5, y:.5};
let keys = new Set();

let stickPointer = null;
let stickOrigin = null;

let shots = 0;
let hits = 0;
let defeated = 0;

let projectiles = [];
let pendingShots = 0;

function loadSave(){
  try {
    const data = JSON.parse(localStorage.getItem(SAVE_KEY));
    if(data && typeof data === "object"){
      return {
        medals: Number.isFinite(Number(data.medals)) ? Number(data.medals) : 100,
        collection: Array.isArray(data.collection) ? data.collection : []
      };
    }
  } catch {}
  return {medals:100, collection:[]};
}

function persist(){
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {}
}

function playSE(name){
  const audio = new Audio(SE[name]);
  audio.volume = .75;
  audio.play().catch(()=>{});
  return audio;
}

function playStartSE(){
  return new Promise((resolve)=>{
    const audio = new Audio(SE.start);
    audio.volume = .75;

    let finished = false;

    const finish = ()=>{
      if(finished)return;
      finished = true;
      clearTimeout(fallback);
      resolve();
    };

    audio.addEventListener("ended", finish, {once:true});
    audio.addEventListener("error", finish, {once:true});

    // 音声ファイルの読み込み失敗などで画面が止まらないための保険
    const fallback = setTimeout(finish, 6000);

    audio.play().catch(finish);
  });
}

function showScreen(id){
  screens.forEach(s=>{
    $(s).classList.toggle("active", s===id);
  });
}

function updateMedal(){
  $("medal-count").textContent = medal.toLocaleString("ja-JP");
}

function updateAmmo(){
  $("ammo-count").textContent = String(ammo);
}

function weightedType(){
  const list = Object.entries(assets);
  const total = list.reduce((n,[,v])=>n+v.weight,0);

  let roll = Math.random()*total;

  for(const [id,v] of list){
    roll -= v.weight;
    if(roll<=0)return id;
  }

  return "curry";
}

function weightedNonKingType(){
  const list = Object.entries(assets).filter(([id])=>id!=="king");
  const total = list.reduce((n,[,v])=>n+v.weight,0);

  let roll = Math.random()*total;

  for(const [id,v] of list){
    roll -= v.weight;
    if(roll<=0)return id;
  }

  return "curry";
}

function makeTarget(lane,x,type=null){
  const id = type || (lane==="lower" ? weightedNonKingType() : weightedType());
  const def = assets[id];

  return {
    uid: crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`,
    type: id,
    lane,
    x,
    hp: def.hp,
    initialHp: def.hp
  };
}

function seedTargets(){
  targets = [];

  for(const lane of ["upper","lower"]){
    for(let i=0;i<4;i++){
      let type = weightedType();

      // 王者は初期状態でも上段だけに配置
      if(lane==="lower" && type==="king"){
        type = weightedNonKingType();
      }

      targets.push(makeTarget(lane, i*25+12.5, type));
    }
  }

  renderTargets();
}

function renderTargets(){
  for(const lane of ["upper","lower"]){
    laneEls[lane].innerHTML = "";
  }

  for(const t of targets){
    const d = assets[t.type];

    const el = document.createElement("div");
    el.className = `target ${t.type==="king" ? "king" : ""}`;
    el.style.left = `${t.x}%`;
    el.dataset.uid = t.uid;

    el.innerHTML = `
      <img src="assets/images/${d.image}" alt="${d.name}">
      <span class="hp">${t.hp}/${d.hp}</span>
      <span class="reward">${d.reward}</span>
    `;

    laneEls[t.lane].appendChild(el);
  }
}

async function startGame(){
  if(starting || running)return;

  starting = true;
  gameEnded = false;

  $("start-button").disabled = true;

  if(reloadTimer){
    clearTimeout(reloadTimer);
    reloadTimer = 0;
  }

  cancelAnimationFrame(raf);
  cancelAnimationFrame(countdownRaf);

  running = false;
  reloading = false;
  loaded = true;

  $("reload-button").disabled = false;

  // 開始SEが鳴り終わるまでタイトル画面を維持
  await playStartSE();

  showScreen("game-screen");

  medal = Number(save.medals ?? 100);
  ammo = INITIAL_AMMO;
  remaining = GAME_TIME;

  shots = 0;
  hits = 0;
  defeated = 0;

  loaded = true;
  reloading = false;

  projectiles = [];
  pendingShots = 0;
  timeExpired = false;

  aim = {x:.5,y:.5};

  $("time-left").textContent = String(GAME_TIME);
  $("ammo-state").textContent = "たまがはいっているよ";
  $("reload-state").textContent = "";
  $("reload-button").disabled = false;

  $("countdown-overlay").classList.remove("hidden");
  $("countdown-number").textContent = "3";

  seedTargets();
  updateMedal();
  updateAmmo();
  updateAim();

  // BGMを一度だけ再生する
  bgm.pause();

  try {
    if(bgm.readyState < 1){
      await new Promise(resolve=>{
        const done = ()=>{
          bgm.removeEventListener("loadedmetadata", done);
          resolve();
        };

        bgm.addEventListener("loadedmetadata", done, {once:true});
        setTimeout(resolve, 4000);
      });
    }

    if(Number.isFinite(bgm.duration) && bgm.duration > GAME_BGM_START){
      bgm.currentTime = GAME_BGM_START;
    }else{
      bgm.currentTime = 0;
    }
  } catch {}

  try {
    await bgm.play();
  } catch(error) {
    console.warn("BGMを再生できませんでした:", error);
  }

  beginCountdown();
}

function beginCountdown(){
  const countdownStart = performance.now();

  const updateCountdown = (now)=>{
    const elapsed = now-countdownStart;
    const number = Math.max(0, 3-Math.floor(elapsed/1000));

    $("countdown-number").textContent = String(number);

    if(elapsed>=COUNTDOWN_MS){
      remaining = GAME_TIME;
      $("time-left").textContent = String(GAME_TIME);

      running = true;
      starting = false;
      lastFrame = now;
      timerAccumulator = 0;

      $("countdown-overlay").classList.add("hidden");
      $("start-button").disabled = false;

      raf = requestAnimationFrame(loop);
      return;
    }

    countdownRaf = requestAnimationFrame(updateCountdown);
  };

  countdownRaf = requestAnimationFrame(updateCountdown);
}

function endGame(){
  if(gameEnded)return;

  if(pendingShots>0){
    timeExpired = true;
    running = false;
    cancelAnimationFrame(raf);
    return;
  }

  gameEnded = true;
  running = false;
  starting = false;

  cancelAnimationFrame(raf);
  cancelAnimationFrame(countdownRaf);

  bgm.pause();

  if(reloadTimer){
    clearTimeout(reloadTimer);
    reloadTimer = 0;
  }

  save.medals = medal;
  persist();

  $("result-medals").textContent = medal.toLocaleString("ja-JP");
  $("result-summary").textContent =
    `${shots}発撃ち、${defeated}個の標的を倒しました！`;

  $("start-button").disabled = false;

  showScreen("result-screen");
}

function loop(now){
  if(!running)return;

  const dt = Math.min((now-lastFrame)/1000, .05);
  lastFrame = now;

  updateTargets(dt);
  updateProjectiles(dt);

  timerAccumulator += dt;

  if(timerAccumulator>=1){
    const ticks = Math.floor(timerAccumulator);
    timerAccumulator -= ticks;

    remaining = Math.max(0, remaining-ticks);
    $("time-left").textContent = String(remaining);

    if(remaining===0){
      timeExpired = true;
      running = false;
      cancelAnimationFrame(raf);

      if(pendingShots===0){
        endGame();
      }
      return;
    }
  }

  raf = requestAnimationFrame(loop);
}

function updateTargets(dt){
  const width = $("field").clientWidth;
  const step = (LANE_SPEED*dt/Math.max(1,width))*100;

  for(const t of targets){
    t.x += t.lane==="upper" ? step : -step;

    if(t.type==="king"){
      if(t.lane==="upper" && t.x>108){
        moveKingToOtherLane(t,"lower",-7);
      }else if(t.lane==="lower" && t.x < -8){
        moveKingToOtherLane(t,"upper",107);
      }
      continue;
    }

    if(t.lane==="upper" && t.x>108){
      t.x = -7;
      Object.assign(t, makeTarget("upper",t.x,weightedType()));
    }else if(t.lane==="lower" && t.x < -8){
      t.x = 107;
      Object.assign(t, makeTarget("lower",t.x,weightedNonKingType()));
    }
  }

  renderTargets();
}

// 王者がレーンを移動するとき、移動先の通常標的1体を反対側へ移す。
// これにより、両レーンの標的数を常に4体に保つ。
function moveKingToOtherLane(king,nextLane,nextX){
  const oldLane = king.lane;

  const candidates = targets.filter(t=>
    t!==king && t.lane===nextLane && t.type!=="king"
  );

  if(candidates.length){
    candidates.sort((a,b)=>{
      if(nextLane==="lower"){
        return b.x-a.x;
      }
      return a.x-b.x;
    });

    const transferred = candidates[0];

    transferred.lane = oldLane;
    transferred.x = oldLane==="upper" ? 107 : -7;
  }

  king.lane = nextLane;
  king.x = nextX;
}

function updateProjectiles(dt){
  for(let i=projectiles.length-1;i>=0;i--){
    const p = projectiles[i];
    p.life -= dt;

    if(p.life<=0){
      p.el.remove();
      projectiles.splice(i,1);
    }
  }
}

function updateAim(){
  $("aim").style.left = `${aim.x*100}%`;
  $("aim").style.top = `${aim.y*100}%`;
}

function moveAim(dx,dy){
  if(!running)return;

  aim.x = Math.max(.04,Math.min(.96,aim.x+dx));
  aim.y = Math.max(.12,Math.min(.88,aim.y+dy));

  updateAim();
}

function findTargetAtAim(){
  const lane = aim.y<.5 ? "upper" : "lower";
  const laneY = lane==="upper" ? .25 : .75;

  if(Math.abs(aim.y-laneY)>.24)return null;

  const candidates = targets.filter(t=>t.lane===lane);

  let best = null;
  let bestDist = Infinity;

  const fieldWidth = $("field").clientWidth;
  const hitRange = Math.max(.105, 38/Math.max(1,fieldWidth));

  for(const t of candidates){
    const dist = Math.abs(t.x/100-aim.x);

    if(dist<bestDist){
      best = t;
      bestDist = dist;
    }
  }

  return bestDist<hitRange ? best : null;
}

function targetElementCenter(t){
  return {
    x: t.x/100*$("field").clientWidth,
    y: t.lane==="upper"
      ? $("field").clientHeight*.25
      : $("field").clientHeight*.75
  };
}

function fire(){
  if(!running)return;

  if(!loaded || reloading){
    playSE("empty");
    $("ammo-state").textContent = "りろーどしてね！";
    return;
  }

  if(ammo<=0){
    $("ammo-state").textContent = "たまがなくなったよ";
    return;
  }

  if(medal<=0){
    $("ammo-state").textContent = "めだるがたりないよ";
    return;
  }

  loaded = false;
  ammo--;
  medal--;
  shots++;

  updateMedal();
  updateAmmo();

  save.medals = medal;
  persist();

  playSE("shot");

  $("ammo-state").textContent =
    ammo>0 ? "たまがないよ" : "たまがなくなったよ";

  const field = $("field");
  const rect = field.getBoundingClientRect();

  pendingShots++;

  const bullet = document.createElement("span");
  bullet.className = "bullet";

  bullet.style.left = `${aim.x*rect.width}px`;
  bullet.style.top = `${aim.y*rect.height}px`;

  const target = findTargetAtAim();

  let dx = 0;
  let dy = -Math.min(90,rect.height*.22);

  if(target){
    const pos = targetElementCenter(target);
    dx = pos.x-aim.x*rect.width;
    dy = pos.y-aim.y*rect.height;
  }

  bullet.style.setProperty("--dx",`${dx}px`);
  bullet.style.setProperty("--dy",`${dy}px`);

  $("projectiles").appendChild(bullet);
  projectiles.push({el:bullet,life:.2});

  // 飛翔演出が終わってから命中判定
  // 時間切れ後も発射済みの弾は判定する
  setTimeout(()=>resolveShot(target),200);
}

function resolveShot(target){
  if(target){
    const live = targets.find(t=>t.uid===target.uid);

    if(live){
      live.hp--;
      hits++;

      if(live.hp<=0){
        const reward = assets[live.type].reward;

        medal += reward;
        defeated++;

        if(!save.collection.includes(live.type)){
          save.collection.push(live.type);
        }

        // 撃破された位置に新しい標的を補充する。
        // 他の標的の位置を動かさないため、重なりを防げる。
        const lane = live.lane;
        const spawnX = live.x;

        targets = targets.filter(t=>t.uid!==live.uid);

        const nextType = lane==="lower"
          ? weightedNonKingType()
          : weightedType();

        targets.push(makeTarget(lane,spawnX,nextType));

        save.medals = medal;
        persist();
        updateMedal();
      }

      renderTargets();
    }
  }

  pendingShots = Math.max(0,pendingShots-1);

  if(timeExpired && pendingShots===0){
    endGame();
  }
}

function reload(){
  if(!running || loaded || reloading)return;

  if(ammo<=0){
    $("ammo-state").textContent = "たまがなくなったよ";
    return;
  }

  reloading = true;
  playSE("reload");

  $("reload-state").textContent = "りろーどちゅう…";
  $("ammo-state").textContent = "じゅんびちゅう";
  $("reload-button").disabled = true;

  reloadTimer = window.setTimeout(()=>{
    loaded = true;
    reloading = false;
    reloadTimer = 0;

    $("reload-button").disabled = false;
    $("reload-state").textContent = "";
    $("ammo-state").textContent = "たまがはいっているよ";
  },RELOAD_MS);
}

function openModal(html){
  $("modal-content").innerHTML = html;
  $("modal").classList.remove("hidden");
}

function closeModal(){
  $("modal").classList.add("hidden");
}

function openRules(){
  openModal(`
    <h2>ルール</h2>
    <div class="rules-copy">
      <p>60秒の間に、標的をたくさん倒そう！</p>
      <p>・弾を1発撃つと、メダルを1枚消費します。</p>
      <p>・弾を撃った後は、リロードが必要です。</p>
      <p>・最初に使える弾数は10発です。</p>
      <p>・標的によって、倒すために必要な弾数が異なります。</p>
      <p>・標的を倒すと、メダルがもらえます。</p>
      <p>・絶対王者は上下のレーンを移動します。与えたダメージは引き継がれます。</p>
      <p>・60秒が終了しても、発射済みの弾は命中判定を行います。</p>
      <p><b>がぽちのアドバイス</b></p>
      <p>「弾を撃ったら、忘れずにリロード！ 絶対王者は上下のレーンを追いかけて、10発当てよう！」</p>
    </div>
  `);
}

function openCollection(){
  const cards = Object.entries(assets).map(([id,d])=>{
    const got = save.collection.includes(id);

    return `
      <div class="collection-card ${got ? "" : "locked"}">
        <img src="assets/images/${d.image}" alt="${got ? d.name : "???"}">
        <div class="name">${got ? d.name : "？？？"}</div>
      </div>
    `;
  }).join("");

  openModal(`
    <h2>これくしょん</h2>
    <div class="collection-grid">${cards}</div>
    <p class="collection-note">標的を倒すと、コレクションに登録されます</p>
  `);
}

// ボタン操作
$("start-button").addEventListener("click",startGame);
$("rules-button").addEventListener("click",openRules);
$("collection-button").addEventListener("click",openCollection);
$("modal-close").addEventListener("click",closeModal);

$("modal").addEventListener("click",e=>{
  if(e.target===$("modal"))closeModal();
});

$("title-return").addEventListener("click",()=>{
  bgm.pause();
  showScreen("title-screen");
});

// 射撃・リロード
$("fire-button").addEventListener("pointerdown",e=>{
  e.preventDefault();
  fire();
});

$("reload-button").addEventListener("pointerdown",e=>{
  e.preventDefault();
  reload();
});

// キーボード操作
document.addEventListener("keydown",e=>{
  if(["INPUT","TEXTAREA"].includes(document.activeElement?.tagName))return;

  const k = e.key.toLowerCase();

  if(["w","a","s","d","j","q"].includes(k)){
    e.preventDefault();
  }

  if(k==="j" && !e.repeat)fire();
  if(k==="q" && !e.repeat)reload();

  if(["w","a","s","d"].includes(k)){
    keys.add(k);
  }
});

document.addEventListener("keyup",e=>{
  keys.delete(e.key.toLowerCase());
});

function keyboardLoop(){
  if(running){
    const speed = .009;

    if(keys.has("a"))moveAim(-speed,0);
    if(keys.has("d"))moveAim(speed,0);
    if(keys.has("w"))moveAim(0,-speed);
    if(keys.has("s"))moveAim(0,speed);
  }

  requestAnimationFrame(keyboardLoop);
}

keyboardLoop();

// バーチャルジョイスティック
const joy = $("joystick");
const knob = $("stick-knob");

joy.addEventListener("pointerdown",e=>{
  if(!running)return;

  stickPointer = e.pointerId;
  joy.setPointerCapture(e.pointerId);

  const r = joy.getBoundingClientRect();

  stickOrigin = {
    x:r.left+r.width/2,
    y:r.top+r.height/2
  };
});

joy.addEventListener("pointermove",e=>{
  if(e.pointerId!==stickPointer || !running)return;

  const dx = e.clientX-stickOrigin.x;
  const dy = e.clientY-stickOrigin.y;

  const max = joy.clientWidth*.28;
  const dist = Math.hypot(dx,dy);
  const scale = Math.min(1,max/Math.max(1,dist));

  knob.style.left = `${50+dx*scale/joy.clientWidth*100}%`;
  knob.style.top = `${50+dy*scale/joy.clientHeight*100}%`;

  moveAim(dx*scale*.0007,dy*scale*.0007);
});

function releaseJoy(){
  stickPointer = null;
  stickOrigin = null;
  knob.style.left = "50%";
  knob.style.top = "50%";
}

joy.addEventListener("pointerup",releaseJoy);
joy.addEventListener("pointercancel",releaseJoy);
joy.addEventListener("lostpointercapture",releaseJoy);

updateMedal();
updateAmmo();
