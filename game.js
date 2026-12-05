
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
const SOUND_SETTINGS_KEY = "kiyonekoOtoshiSoundSettingsV1";

const soundSettings = loadSoundSettings();

function loadSoundSettings(){
  try{
    const data = JSON.parse(localStorage.getItem(SOUND_SETTINGS_KEY));

    return {
      bgm: Math.max(0,Math.min(1,Number(data?.bgm ?? .55))),
      se: Math.max(0,Math.min(1,Number(data?.se ?? .75)))
    };
  }catch{
    return {bgm:.55,se:.75};
  }
}

function saveSoundSettings(){
  localStorage.setItem(SOUND_SETTINGS_KEY,JSON.stringify(soundSettings));
}

function applySoundSettings(){
  bgm.volume = soundSettings.bgm;
}
const LOGIN_BONUS = 10;

const SE = {
  start: "assets/audio/burekiyo.mp3",
  shot: "assets/audio/拳銃を撃つ.mp3",
  reload: "assets/audio/拳銃をチャッと構える.mp3",
  empty: "assets/audio/拳銃の弾切れ.mp3"
};

const GAME_BGM_START = 52;
const BGM_PATH = "assets/audio/全身デイズ.wav";

const COUNTDOWN_MS = 3000;
const GAME_TIME = 60;
const RELOAD_MS = 850;
const LANE_SPEED = 25;
const SHOT_DELAY = 200;
// 標的の出現・配置ルール
const INITIAL_TARGETS_PER_LANE = 3;
const MAX_TARGETS_PER_LANE = 3;
const MIN_TARGET_GAP = 14;
const RESPAWN_CHANCE = 0.65;

const laneEls = {
  upper: $("upper-targets"),
  lower: $("lower-targets")
};

const bgm = new Audio(BGM_PATH);
bgm.preload = "auto";
bgm.loop = false;

let save = loadSave();
let targets = [];
let pendingSpawns = [];

let medal = Number(save.medals ?? 0);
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

/* =====================================
   セーブデータ
===================================== */

function createDefaultSave(){
  return {
    medals: 0,
    collection: [],
    lastLoginDate: ""
  };
}

function loadSave(){
  try {
    const data = JSON.parse(localStorage.getItem(SAVE_KEY));

    if(data && typeof data === "object"){
      const validCollection = Array.isArray(data.collection)
        ? data.collection.filter(id => Object.prototype.hasOwnProperty.call(assets,id))
        : [];

      return {
        medals: Number.isFinite(Number(data.medals))
          ? Math.max(0,Math.floor(Number(data.medals)))
          : 0,
        collection: [...new Set(validCollection)],
        lastLoginDate: typeof data.lastLoginDate === "string"
          ? data.lastLoginDate
          : ""
      };
    }
  } catch(error) {
    console.warn("セーブデータを読み込めませんでした:",error);
  }

  return createDefaultSave();
}

function persist(){
  try {
    localStorage.setItem(SAVE_KEY,JSON.stringify(save));
  } catch(error) {
    console.warn("セーブデータを保存できませんでした:",error);
  }
}

function getLocalDateKey(){
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth()+1).padStart(2,"0");
  const day = String(now.getDate()).padStart(2,"0");

  return `${year}-${month}-${day}`;
}

function checkLoginBonus(){
  const today = getLocalDateKey();

  if(save.lastLoginDate === today)return false;

  save.medals = Math.max(0,Number(save.medals)||0) + LOGIN_BONUS;
  save.lastLoginDate = today;

  medal = save.medals;

  persist();
  updateMedal();

  openModal(`
    <div class="login-bonus">
      <h2>ろぐいんぼーなす</h2>
      <p>きょうのろぐいんぼーなす！</p>
      <div class="login-bonus-medal">＋${LOGIN_BONUS}</div>
      <p>めだるを ${LOGIN_BONUS}まい ぷれぜんと！</p>
    </div>
  `);

  return true;
}

/* =====================================
   データリセット
===================================== */

function openSettings(){
  openModal(`
    <h2>せってい</h2>

    <div class="settings-content">
      <div class="volume-settings">
        <div class="volume-control">
          <label for="bgm-volume">BGM音量</label>
          <div class="volume-value">
            <input
              id="bgm-volume"
              type="range"
              min="0"
              max="100"
              value="${Math.round(soundSettings.bgm*100)}"
            >
            <strong id="bgm-volume-value">${Math.round(soundSettings.bgm*100)}%</strong>
          </div>
        </div>

        <div class="volume-control">
          <label for="se-volume">SE音量</label>
          <div class="volume-value">
            <input
              id="se-volume"
              type="range"
              min="0"
              max="100"
              value="${Math.round(soundSettings.se*100)}"
            >
            <strong id="se-volume-value">${Math.round(soundSettings.se*100)}%</strong>
          </div>
        </div>
      </div>

      <div class="settings-divider"></div>

      <p>ゲームのデータをリセットできます。</p>
      <p class="settings-description">
        メダル・コレクション・ログインボーナスの記録が初期状態に戻ります。
      </p>

      <div class="settings-current">
        <p>現在のメダル：<strong>${medal.toLocaleString("ja-JP")}枚</strong></p>
        <p>コレクション：<strong>${save.collection.length}種類</strong></p>
      </div>

      <button class="danger-button" data-action="confirm-reset">
        データをリセット
      </button>
    </div>
  `);
}
/* =====================================
   サウンド
===================================== */

function playSE(name){
  const audio = new Audio(SE[name]);
  audio.volume = soundSettings.se;
  audio.play().catch(()=>{});
  return audio;
}

function playStartSE(){
  return new Promise((resolve)=>{
    const audio = new Audio(SE.start);
    audio.volume = soundSettings.se;

    let finished = false;

    const finish = ()=>{
      if(finished)return;
      finished = true;
      clearTimeout(fallback);
      resolve();
    };

    audio.addEventListener("ended",finish,{once:true});
    audio.addEventListener("error",finish,{once:true});

    const fallback = setTimeout(finish,6000);

    audio.play().catch(finish);
  });
}

/* =====================================
   画面・表示
===================================== */

function showScreen(id){
  screens.forEach(screenId=>{
    $(screenId).classList.toggle("active",screenId===id);
  });
}

function updateMedal(){
  $("medal-count").textContent = medal.toLocaleString("ja-JP");
}

function updateAim(){
  $("aim").style.left = `${aim.x*100}%`;
  $("aim").style.top = `${aim.y*100}%`;
}

/* =====================================
   標的の抽選・生成
===================================== */

function weightedType(){
  const list = Object.entries(assets);
  const total = list.reduce((sum,[,data])=>sum+data.weight,0);

  let roll = Math.random()*total;

  for(const [id,data] of list){
    roll -= data.weight;
    if(roll<=0)return id;
  }

  return "curry";
}

function weightedNonKingType(){
  const list = Object.entries(assets).filter(([id])=>id!=="king");
  const total = list.reduce((sum,[,data])=>sum+data.weight,0);

  let roll = Math.random()*total;

  for(const [id,data] of list){
    roll -= data.weight;
    if(roll<=0)return id;
  }

  return "curry";
}

function createUid(){
  if(typeof crypto!=="undefined" && crypto.randomUUID){
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random()}`;
}

function makeTarget(lane,x,type=null){
  let id = type;

  if(!id){
    id = lane==="lower" ? weightedNonKingType() : weightedType();
  }

  const data = assets[id];

  return {
    uid:createUid(),
    type:id,
    lane,
    x,
    hp:data.hp,
    initialHp:data.hp,
    el:null,
    defeating:false
  };
}

function createTargetElement(target){
  const data = assets[target.type];

  const el = document.createElement("div");
  el.className = `target ${target.type==="king" ? "king" : ""}`;
  el.style.left = `${target.x}%`;
  el.dataset.uid = target.uid;

  el.innerHTML = `
    <img src="assets/images/${data.image}" alt="${data.name}">
    <span class="hp">${target.hp}/${data.hp}</span>
    <span class="reward">${data.reward}</span>
  `;

  target.el = el;
  laneEls[target.lane].appendChild(el);
}

function renderTargets(){
  laneEls.upper.innerHTML = "";
  laneEls.lower.innerHTML = "";

  for(const target of targets){
    target.el = null;
    createTargetElement(target);
  }
}

// ゲーム開始時は各レーン3体
function seedTargets(){
  targets = [];
  pendingSpawns = [];

  for(const lane of ["upper","lower"]){
    for(let i=0;i<INITIAL_TARGETS_PER_LANE;i++){
      let type = weightedType();

      if(lane==="lower" && type==="king"){
        type = weightedNonKingType();
      }

      const x = lane==="upper"
        ? 15+i*35
        : 85-i*35;

      targets.push(makeTarget(lane,x,type));
    }
  }

  renderTargets();
}
/* =====================================
   ゲーム開始
===================================== */

async function startGame(){
  if(starting || running)return;

  // ポップアップが開いている間は開始しない
  if(!$("modal").classList.contains("hidden"))return;

  starting = true;
  gameEnded = false;
paused = false;
reloadRemaining = 0;
$("final-countdown").classList.add("hidden");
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

  $("title-emblem").classList.add("spinning");

  await playStartSE();

  $("title-emblem").classList.remove("spinning");

  showScreen("game-screen");

  medal = Number(save.medals ?? 0);
  remaining = GAME_TIME;

  shots = 0;
  hits = 0;
  defeated = 0;

  loaded = true;
  reloading = false;

projectiles = [];
pendingShots = 0;
pendingSpawns = [];
timeExpired = false;

  $("projectiles").innerHTML = "";

  aim = {x:.5,y:.5};

  $("time-left").textContent = String(GAME_TIME);
  $("ammo-state").textContent = "たまがはいっているよ";
  $("reload-state").textContent = "";
  $("reload-button").disabled = false;

  $("countdown-overlay").classList.remove("hidden");
  $("countdown-number").textContent = "3";

  seedTargets();
  updateMedal();
  updateAim();

  bgm.pause();
applySoundSettings();
  try {
    if(bgm.readyState<1){
      await new Promise(resolve=>{
        const done = ()=>{
          bgm.removeEventListener("loadedmetadata",done);
          resolve();
        };

        bgm.addEventListener("loadedmetadata",done,{once:true});
        setTimeout(resolve,4000);
      });
    }

    if(Number.isFinite(bgm.duration) && bgm.duration>GAME_BGM_START){
      bgm.currentTime = GAME_BGM_START;
    }else{
      bgm.currentTime = 0;
    }
  } catch {}

  try {
    await bgm.play();
  } catch(error) {
    console.warn("BGMを再生できませんでした:",error);
  }

  beginCountdown();
}

function beginCountdown(){
  const countdownStart = performance.now();

  const updateCountdown = (now)=>{
    const elapsed = now-countdownStart;
    const number = Math.max(0,3-Math.floor(elapsed/1000));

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
/* =====================================
   ポーズ
===================================== */

let paused = false;
let reloadRemaining = 0;
let reloadEndTime = 0;

function openPause(){
  if(!running || paused)return;

  paused = true;
  running = false;

  cancelAnimationFrame(raf);

  bgm.pause();

  if(reloadTimer){
    clearTimeout(reloadTimer);
    reloadRemaining = Math.max(0,reloadEndTime-Date.now());
    clearTimeout(reloadTimer);
    reloadTimer = 0;
  }

  openPauseModal();
}

function openPauseModal(){
  openModal(`
    <h2>ポーズ</h2>

    <div class="pause-content">
      <div class="volume-settings">
        <div class="volume-control">
          <label for="bgm-volume">BGM音量</label>
          <div class="volume-value">
            <input
              id="bgm-volume"
              type="range"
              min="0"
              max="100"
              value="${Math.round(soundSettings.bgm*100)}"
            >
            <strong id="bgm-volume-value">${Math.round(soundSettings.bgm*100)}%</strong>
          </div>
        </div>

        <div class="volume-control">
          <label for="se-volume">SE音量</label>
          <div class="volume-value">
            <input
              id="se-volume"
              type="range"
              min="0"
              max="100"
              value="${Math.round(soundSettings.se*100)}"
            >
            <strong id="se-volume-value">${Math.round(soundSettings.se*100)}%</strong>
          </div>
        </div>
      </div>

      <button class="gold-button resume-button" data-action="resume-game">
        ゲーム再開
      </button>
    </div>
  `);
}

function resumeGame(){
  if(!paused)return;

  paused = false;
  closeModal();

  if(gameEnded || timeExpired)return;

  if(reloadRemaining>0){
    const wait = reloadRemaining;
    reloadRemaining = 0;

    reloadEndTime = Date.now()+wait;

    reloadEndTime = Date.now()+RELOAD_MS;
    reloadTimer = window.setTimeout(()=>{
      loaded = true;
      reloading = false;
      reloadTimer = 0;

      $("reload-button").disabled = false;
      $("reload-state").textContent = "";
      $("ammo-state").textContent =
        medal>0 ? "たまがはいっているよ" : "めだるがたりないよ";
    },wait);
  }

  if(bgm.currentTime>0){
    bgm.play().catch(()=>{});
  }

  running = true;
  lastFrame = performance.now();
  raf = requestAnimationFrame(loop);
}
/* =====================================
   ゲーム進行・終了
===================================== */

function endGame(){
  if(gameEnded)return;

  // 発射済みの弾が残っている場合は判定終了まで待つ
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

  const dt = Math.min((now-lastFrame)/1000,.05);
  lastFrame = now;

  updateTargets(dt);
  updateProjectiles(dt);

  timerAccumulator += dt;

  if(timerAccumulator>=1){
    const ticks = Math.floor(timerAccumulator);
    timerAccumulator -= ticks;

    remaining = Math.max(0,remaining-ticks);
    $("time-left").textContent = String(remaining);
if(remaining<=3 && remaining>0){
  $("final-countdown-number").textContent = String(remaining);
  $("final-countdown").classList.remove("hidden");
}else{
  $("final-countdown").classList.add("hidden");
}
    if(remaining===0){
      timeExpired = true;
      running = false;
      cancelAnimationFrame(raf);

      if(pendingShots===0){
        endGame();
        $("final-countdown").classList.add("hidden");
      }
      return;
    }
  }

  raf = requestAnimationFrame(loop);
}


/* =====================================
   標的の出現・間隔管理
===================================== */

// レーンの幅
function getLaneWidth(lane){
  return Math.max(1,laneEls[lane].clientWidth);
}

// 標的の実際の表示幅
function getTargetWidth(target){
  return target.el?.offsetWidth || Math.max(
    72,
    Math.min(102,window.innerWidth*.195)
  );
}

// 2体の標的に必要な最小距離
function getRequiredGap(a,b){
  const widthA = getTargetWidth(a);
  const widthB = getTargetWidth(b);

  return (widthA+widthB)/2+MIN_TARGET_GAP;
}

// 指定位置に標的を置けるか確認
function canSpawnAt(lane,x,excludeTargets=[]){
  const laneWidth = getLaneWidth(lane);
  const sample = laneEls[lane].querySelector(".target");
  const newWidth = sample
    ? sample.offsetWidth
    : Math.max(72,Math.min(102,window.innerWidth*.195));

  const newCenter = laneWidth*x/100;

  for(const other of targets){
    if(other.lane!==lane)continue;
    if(excludeTargets.includes(other))continue;

    // 撃破アニメーション中も場所を占有する
    if(!other.el?.isConnected)continue;

    const otherCenter = laneWidth*other.x/100;
    const required = (newWidth+getTargetWidth(other))/2+MIN_TARGET_GAP;

    if(Math.abs(newCenter-otherCenter)<required){
      return false;
    }
  }

  return true;
}

// 1レーンの標的数
function getLaneTargetCount(lane){
  return targets.filter(target=>
    target.lane===lane &&
    target.el?.isConnected
  ).length;
}

// 出現待ちの標的を処理
function processPendingSpawns(){
  for(let i=0;i<pendingSpawns.length;){
    const spawn = pendingSpawns[i];

    // 1レーンの上限を超えない
    if(getLaneTargetCount(spawn.lane)>=MAX_TARGETS_PER_LANE){
      i++;
      continue;
    }

    const spawnX = spawn.lane==="upper" ? -8 : 108;

    if(!canSpawnAt(spawn.lane,spawnX)){
      i++;
      continue;
    }

    const target = makeTarget(
      spawn.lane,
      spawnX,
      spawn.type
    );

    targets.push(target);
    createTargetElement(target);

    pendingSpawns.splice(i,1);
  }
}

// 同じレーンの標的同士の間隔を維持
function maintainLaneSpacing(lane){
  const laneTargets = targets.filter(target=>
    target.lane===lane &&
    target.el?.isConnected
  );

  // 進行方向の先頭から順番に並べる
  if(lane==="upper"){
    laneTargets.sort((a,b)=>b.x-a.x);
  }else{
    laneTargets.sort((a,b)=>a.x-b.x);
  }

  for(let i=1;i<laneTargets.length;i++){
    const front = laneTargets[i-1];
    const current = laneTargets[i];

    const laneWidth = getLaneWidth(lane);
    const requiredPixels = getRequiredGap(front,current);
    const requiredPercent = requiredPixels/laneWidth*100;

    if(lane==="upper"){
      const maxX = front.x-requiredPercent;

      if(current.x>maxX && !current.defeating){
        current.x=maxX;
      }
    }else{
      const minX = front.x+requiredPercent;

      if(current.x<minX && !current.defeating){
        current.x=minX;
      }
    }

    if(current.el){
      current.el.style.left=`${current.x}%`;
    }
  }
}

/* =====================================
   標的の移動
===================================== */

function updateTargets(dt){
  const width = $("field").clientWidth;
  const step = (LANE_SPEED*dt/Math.max(1,width))*100;

  // 全標的を移動
  for(const target of targets){
    if(target.defeating)continue;

    if(target.lane==="upper"){
      target.x+=step;
    }else{
      target.x-=step;
    }
  }

  // 王者以外は入口が空いている場合だけ反対側へ移動
  for(const target of targets){
    if(target.defeating)continue;

    if(target.type==="king")continue;

    if(target.lane==="upper" && target.x>108){
      if(canSpawnAt("upper",-8,[target])){
        target.x=-8;
      }else{
        target.x=108;
      }
    }

    if(target.lane==="lower" && target.x < -8){
      if(canSpawnAt("lower",108,[target])){
        target.x=108;
      }else{
        target.x=-8;
      }
    }
  }

  // 王者は上下のレーンを移動
  for(const target of targets){
    if(target.defeating || target.type!=="king")continue;

    if(target.lane==="upper" && target.x>108){
      if(!moveKingToOtherLane(target,"lower")){
        target.x=108;
      }
    }else if(target.lane==="lower" && target.x < -8){
      if(!moveKingToOtherLane(target,"upper")){
        target.x=-8;
      }
    }
  }

  // 標的同士の間隔を確保
  maintainLaneSpacing("upper");
  maintainLaneSpacing("lower");

  // 位置を画面に反映
  for(const target of targets){
    if(target.el){
      target.el.style.left=`${target.x}%`;
    }
  }

  // 出現可能になった標的を処理
  processPendingSpawns();
}
/* =====================================
   王者のレーン移動
===================================== */

function moveKingToOtherLane(king,nextLane){
  const oldLane = king.lane;

  const candidates = targets.filter(target=>
    target!==king &&
    target.lane===nextLane &&
    target.type!=="king" &&
    !target.defeating &&
    target.el?.isConnected
  );

  if(candidates.length===0)return false;

  // 入口に近い標的を優先
  candidates.sort((a,b)=>{
    return nextLane==="lower"
      ? b.x-a.x
      : a.x-b.x;
  });

  const transferred = candidates[0];

  const transferredX = oldLane==="upper" ? -8 : 108;
  const kingX = nextLane==="lower" ? 108 : -8;

  // 両方の移動先が空いていることを確認
  if(!canSpawnAt(oldLane,transferredX,[king,transferred])){
    return false;
  }

  if(!canSpawnAt(nextLane,kingX,[king,transferred])){
    return false;
  }

  // 通常標的を元のレーンへ
  transferred.lane=oldLane;
  transferred.x=transferredX;

  if(transferred.el){
    transferred.el.remove();
    laneEls[oldLane].appendChild(transferred.el);
    transferred.el.style.left=`${transferred.x}%`;
  }

  // 王者を次のレーンへ
  king.lane=nextLane;
  king.x=kingX;

  if(king.el){
    king.el.remove();
    laneEls[nextLane].appendChild(king.el);
    king.el.style.left=`${king.x}%`;
  }

  maintainLaneSpacing(oldLane);
  maintainLaneSpacing(nextLane);

  return true;
}


/* =====================================
   照準・弾
===================================== */

function updateProjectiles(dt){
  for(let i=projectiles.length-1;i>=0;i--){
    const projectile = projectiles[i];
    projectile.life -= dt;

    if(projectile.life<=0){
      projectile.el.remove();
      projectiles.splice(i,1);
    }
  }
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

  const candidates = targets.filter(target=>
    target.lane===lane && !target.defeating
  );

  let best = null;
  let bestDist = Infinity;

  const fieldWidth = $("field").clientWidth;
  const baseHitRange = Math.max(.075,28/Math.max(1,fieldWidth));

  for(const target of candidates){
    const dist = Math.abs(target.x/100-aim.x);
    const hitRange = target.type==="king"
      ? baseHitRange*.8
      : baseHitRange;

    if(dist<bestDist && dist<hitRange){
      best = target;
      bestDist = dist;
    }
  }

  return best;
}

function targetElementCenter(target){
  return {
    x:target.x/100*$("field").clientWidth,
    y:target.lane==="upper"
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

  if(medal<=0){
    $("ammo-state").textContent = "めだるがたりないよ";
    playSE("empty");
    return;
  }

  // メダル1枚を消費して1発発射
  loaded = false;
  medal--;
  shots++;

  updateMedal();

  save.medals = medal;
  persist();

  playSE("shot");

  $("ammo-state").textContent = "りろーどしてね！";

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

  // 時間切れ後でも、発射済みの弾は必ず命中判定する
  setTimeout(()=>{
    bullet.remove();
    projectiles = projectiles.filter(item=>item.el!==bullet);
    resolveShot(target);
  },SHOT_DELAY);
}

function resolveShot(target){
  if(target){
    const live = targets.find(item=>item.uid===target.uid);

    if(live && !live.defeating){
      live.hp--;
      hits++;

      if(live.el){
        live.el.classList.remove("hit");
        void live.el.offsetWidth;
        live.el.classList.add("hit");

        const hpLabel = live.el.querySelector(".hp");

        if(hpLabel){
          hpLabel.textContent = `${live.hp}/${assets[live.type].hp}`;
        }

        setTimeout(()=>{
          live.el?.classList.remove("hit");
        },350);
      }

      if(live.hp<=0){
        defeatTarget(live);
      }
    }
  }

  pendingShots = Math.max(0,pendingShots-1);

  if(timeExpired && pendingShots===0){
    endGame();
  }
}


function defeatTarget(target){
  if(target.defeating)return;

  const reward=assets[target.type].reward;
  const lane=target.lane;

  medal+=reward;
  defeated++;

  if(!save.collection.includes(target.type)){
    save.collection.push(target.type);
  }

  save.medals=medal;

  persist();
  updateMedal();

  target.defeating=true;
  target.el?.classList.remove("hit");
  target.el?.classList.add("defeated");

  setTimeout(()=>{
    const index=targets.findIndex(item=>item.uid===target.uid);

    if(index!==-1){
      targets.splice(index,1);
    }

    target.el?.remove();

    // 毎回補充するのではなく、一定確率で補充候補にする
    if(Math.random()<RESPAWN_CHANCE){
      const type=lane==="upper"
        ? weightedType()
        : weightedNonKingType();

      pendingSpawns.push({
        lane,
        type
      });
    }

    processPendingSpawns();

  },500);
}


/* =====================================
   リロード
===================================== */

function reload(){
  if(!running || loaded || reloading)return;

  if(medal<=0){
    $("ammo-state").textContent = "めだるがたりないよ";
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
    $("ammo-state").textContent =
      medal>0 ? "たまがはいっているよ" : "めだるがたりないよ";
  },RELOAD_MS);
}

/* =====================================
   ポップアップ
===================================== */

function openModal(html){
  $("modal-content").innerHTML = html;
  $("modal").classList.remove("hidden");
}

function closeModal(){
  if(paused){
    resumeGame();
    return;
  }

  $("modal").classList.add("hidden");
}
function openRules(){
  openModal(`
    <h2>ルール</h2>

    <div class="rules-copy">
      <p>60秒の間に、標的をたくさん倒そう！</p>
      <p>・弾を1発撃つと、メダルを1枚消費します。</p>
      <p>・弾を撃った後は、リロードが必要です。</p>
      <p>・最初の所持メダルは10枚です。</p>
      <p>・標的によって、倒すために必要な弾数が異なります。</p>
      <p>・標的を倒すと、メダルがもらえます。</p>
      <p>・獲得したメダルも射撃に使えます。</p>
      <p>・絶対王者は上下のレーンを移動します。与えたダメージは引き継がれます。</p>
      <p>・60秒が終了しても、発射済みの弾は命中判定を行います。</p>
      <p>・毎日初回起動時に、ログインボーナスとしてメダル10枚を受け取れます。</p>
      <p><b>がぽちのアドバイス</b></p>
      <p>「弾を撃ったら、忘れずにリロード！ 絶対王者は上下のレーンを追いかけて、10発当てよう！」</p>
    </div>
  `);
}

function openCollection(){
  const cards = Object.entries(assets).map(([id,data])=>{
    const got = save.collection.includes(id);

    return `
      <div class="collection-card ${got ? "" : "locked"}">
        <img src="assets/images/${data.image}" alt="${got ? data.name : "???"}">
        <div class="name">${got ? data.name : "？？？"}</div>
      </div>
    `;
  }).join("");

  openModal(`
    <h2>これくしょん</h2>
    <div class="collection-grid">${cards}</div>
    <p class="collection-note">標的を倒すと、コレクションに登録されます</p>
  `);
}

/* =====================================
   ボタン操作
===================================== */

$("start-button").addEventListener("click",startGame);
$("rules-button").addEventListener("click",openRules);
$("collection-button").addEventListener("click",openCollection);
$("settings-button").addEventListener("click",openSettings);
$("pause-button").addEventListener("click",openPause);
$("modal-close").addEventListener("click",closeModal);

$("modal").addEventListener("click",event=>{
  if(event.target===$("modal")){
    closeModal();
  }
});

// ポップアップ内のボタン操作
$("modal-content").addEventListener("click",event=>{
  const button = event.target.closest("[data-action]");
  if(!button)return;

  const action = button.dataset.action;
if(action==="resume-game"){
  resumeGame();
  return;
}
  if(action==="confirm-reset"){
    openResetConfirmation();
  }else if(action==="cancel-reset"){
    openSettings();
  }else if(action==="execute-reset"){
    executeReset();
  }
});
// 音量スライダー
$("modal-content").addEventListener("input",event=>{
  const input = event.target;

  if(input.id==="bgm-volume"){
    soundSettings.bgm = Number(input.value)/100;
    $("bgm-volume-value").textContent = `${input.value}%`;
    applySoundSettings();
    saveSoundSettings();
  }

  if(input.id==="se-volume"){
    soundSettings.se = Number(input.value)/100;
    $("se-volume-value").textContent = `${input.value}%`;
    saveSoundSettings();
  }
});
// 射撃・リロード
$("fire-button").addEventListener("pointerdown",event=>{
  event.preventDefault();
  fire();
});

$("reload-button").addEventListener("pointerdown",event=>{
  event.preventDefault();
  reload();
});

// タイトルへ戻る
$("title-return").addEventListener("click",()=>{
  bgm.pause();
  bgm.currentTime = 0;
  showScreen("title-screen");
});

// キーボード操作
document.addEventListener("keydown",event=>{
  if(["INPUT","TEXTAREA"].includes(document.activeElement?.tagName))return;

  const key = event.key.toLowerCase();

  if(["w","a","s","d","j","q"].includes(key)){
    event.preventDefault();
  }

  if(key==="j" && !event.repeat)fire();
  if(key==="q" && !event.repeat)reload();

  if(["w","a","s","d"].includes(key)){
    keys.add(key);
  }

  if(key==="escape" && !$("modal").classList.contains("hidden")){
    closeModal();
  }
});

document.addEventListener("keyup",event=>{
  keys.delete(event.key.toLowerCase());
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

/* =====================================
   バーチャルジョイスティック
===================================== */

const joy = $("joystick");
const knob = $("stick-knob");

joy.addEventListener("pointerdown",event=>{
  if(!running)return;

  stickPointer = event.pointerId;
  joy.setPointerCapture(event.pointerId);

  const rect = joy.getBoundingClientRect();

  stickOrigin = {
    x:rect.left+rect.width/2,
    y:rect.top+rect.height/2
  };
});

joy.addEventListener("pointermove",event=>{
  if(event.pointerId!==stickPointer || !running)return;

  const dx = event.clientX-stickOrigin.x;
  const dy = event.clientY-stickOrigin.y;

  const max = joy.clientWidth*.28;
  const distance = Math.hypot(dx,dy);
  const scale = Math.min(1,max/Math.max(1,distance));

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

/* =====================================
   初期化
===================================== */

applySoundSettings();
updateMedal();
checkLoginBonus();