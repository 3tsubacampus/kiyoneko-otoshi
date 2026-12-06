
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  collection,
  getDocs,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDYFj-PqKIqWT2sS4hmJ36PEPCWDzzUz9g",
  authDomain: "kiyonekootoshi.firebaseapp.com",
  projectId: "kiyonekootoshi",
  storageBucket: "kiyonekootoshi.firebasestorage.app",
  messagingSenderId: "997778960685",
  appId: "1:997778960685:web:1835415d09708bbc6c63a4",
  measurementId: "G-EXE6JZHJRE"
};

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp);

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

const INITIAL_TARGETS_PER_LANE = 4;
const MAX_TARGETS_PER_LANE = 5;
const MIN_TARGET_GAP = 1.5;

const SPAWN_X = {
  upper: -8,
  lower: 108
};

const laneEls = {
  upper: $("upper-targets"),
  lower: $("lower-targets")
};

const bgm = new Audio(BGM_PATH);
bgm.preload = "auto";
bgm.loop = true;

/* 音量制御用のWeb Audio API */
const AudioContextClass =
  window.AudioContext || window.webkitAudioContext;

const audioContext = AudioContextClass
  ? new AudioContextClass()
  : null;

let bgmGain = null;
let seGain = null;

if(audioContext){
  bgmGain = audioContext.createGain();
  seGain = audioContext.createGain();

  bgmGain.connect(audioContext.destination);
  seGain.connect(audioContext.destination);

  const bgmSource = audioContext.createMediaElementSource(bgm);
  bgmSource.connect(bgmGain);
}

async function resumeAudio(){
  if(audioContext && audioContext.state === "suspended"){
    try{
      await audioContext.resume();
    }catch(error){
      console.warn("音声を再開できませんでした:",error);
    }
  }
}

let save = loadSave();
let targets = [];
let collectionScreenOpen = false;

let medal = Number(save.medals ?? 0);
let remaining = GAME_TIME;

let running = false;
let starting = false;
let paused = false;
let gameEnded = false;
let timeExpired = false;
// リザルト到達まで保存しない一時データ
let pendingRunEarned = 0;
let pendingRunCollection = [];

let lastFrame = 0;
let timerAccumulator = 0;
let raf = 0;
let countdownRaf = 0;
let reloadTimer = 0;
let pendingKingSpawns = 0;
let kingSpawnUsedThisGame = false;

let reloadRemaining = 0;
let reloadEndTime = 0;
let finishDelayElapsed = false;
let finishTimer = 0;

let loaded = true;
let reloading = false;

let aim = {x:.5, y:.5};
let keys = new Set();

let stickPointer = null;
let stickOrigin = null;

let shots = 0;
let hits = 0;
let defeated = 0;
let currentGameEarned = 0;
let titleCatTapCount = 0;
let precisionModeArmed = false;
let precisionModeActive = false;
let projectiles = [];
let pendingShots = 0;

/* =====================================
   サウンド設定
===================================== */

function loadSoundSettings(){
  try{
    const data = JSON.parse(localStorage.getItem(SOUND_SETTINGS_KEY));

    const bgmValue = Number(data?.bgm ?? .55);
    const seValue = Number(data?.se ?? .75);

    return {
      bgm: Number.isFinite(bgmValue)
        ? Math.max(0,Math.min(1,bgmValue))
        : .55,
      se: Number.isFinite(seValue)
        ? Math.max(0,Math.min(1,seValue))
        : .75
    };
  }catch{
    return {bgm:.55,se:.75};
  }
}

const soundSettings = loadSoundSettings();

function saveSoundSettings(){
  try{
    localStorage.setItem(
      SOUND_SETTINGS_KEY,
      JSON.stringify(soundSettings)
    );
  }catch(error){
    console.warn("音量設定を保存できませんでした:",error);
  }
}

function applySoundSettings(){
  if(bgmGain){
    bgmGain.gain.setTargetAtTime(
      soundSettings.bgm,
      audioContext.currentTime,
      0.01
    );
  }else{
    bgm.volume = soundSettings.bgm;
  }

  if(seGain){
    seGain.gain.setTargetAtTime(
      soundSettings.se,
      audioContext.currentTime,
      0.01
    );
  }
}


function playSE(name){
  const audio = new Audio(SE[name]);
  const volumeMultiplier = name === "shot" ? 1.3 : 1;

  if(audioContext && seGain){
    const source = audioContext.createMediaElementSource(audio);
    const individualGain = audioContext.createGain();

    individualGain.gain.value = volumeMultiplier;

    source.connect(individualGain);
    individualGain.connect(seGain);
  }else{
    audio.volume = Math.min(
      1,
      soundSettings.se * volumeMultiplier
    );
  }

  resumeAudio();
  audio.play().catch(()=>{});

  return audio;
}
function playStartSE(){
  return new Promise(resolve=>{
    const audio = new Audio(SE.start);

    if(audioContext && seGain){
      const source = audioContext.createMediaElementSource(audio);
      source.connect(seGain);
    }else{
      audio.volume = soundSettings.se;
    }

    let finished = false;
    let fallback = 0;

    const finish = ()=>{
      if(finished)return;
      finished = true;

      clearTimeout(fallback);
      resolve();
    };

    audio.addEventListener("ended",finish,{once:true});
    audio.addEventListener("error",finish,{once:true});

    fallback = setTimeout(finish,6000);

    resumeAudio().then(()=>{
      audio.play().catch(finish);
    });
  });
}


/* =====================================
   セーブデータ
===================================== */

function createDefaultSave(){
  return {
    medals: 0,
    collection: [],
    newCollection: [],
    lastLoginDate: "",
    username: "プレイヤー",
totalEarned: 0,
monthlyEarned: 0,
bestGameEarned: 0,
monthKey: getJapanMonthKey()
  };
}

function loadSave(){
  try{
    const data = JSON.parse(localStorage.getItem(SAVE_KEY));

    if(data && typeof data==="object"){
      const validCollection = Array.isArray(data.collection)
        ? data.collection.filter(id=>
            Object.prototype.hasOwnProperty.call(assets,id)
          )
        : [];

      const validNewCollection = Array.isArray(data.newCollection)
        ? data.newCollection.filter(id=>
            Object.prototype.hasOwnProperty.call(assets,id) &&
            validCollection.includes(id)
          )
        : [];

            const monthKey = getJapanMonthKey();
      const savedMonthKey = typeof data.monthKey === "string"
        ? data.monthKey
        : monthKey;

      return {
        medals: Number.isFinite(Number(data.medals))
          ? Math.max(0,Math.floor(Number(data.medals)))
          : 0,

        collection: [...new Set(validCollection)],
        newCollection: [...new Set(validNewCollection)],

        lastLoginDate: typeof data.lastLoginDate === "string"
          ? data.lastLoginDate
          : "",

        username: typeof data.username === "string" && data.username.length > 0
          ? data.username
          : "プレイヤー",

        totalEarned: Number.isFinite(Number(data.totalEarned))
          ? Math.max(0,Math.floor(Number(data.totalEarned)))
          : 0,

monthlyEarned: savedMonthKey === monthKey &&
  Number.isFinite(Number(data.monthlyEarned))
    ? Math.max(0,Math.floor(Number(data.monthlyEarned)))
    : 0,

bestGameEarned: Number.isFinite(Number(data.bestGameEarned))
  ? Math.max(0,Math.floor(Number(data.bestGameEarned)))
  : 0,

monthKey
      };
    }
  }catch(error){
    console.warn("セーブデータを読み込めませんでした:",error);
  }

  return createDefaultSave();
}

function persist(){
  try{
    localStorage.setItem(SAVE_KEY,JSON.stringify(save));
  }catch(error){
    console.warn("セーブデータを保存できませんでした:",error);
  }
}
/* =====================================
   ランキング・Firebase
===================================== */

let firebaseUid = null;
let firebaseReady = false;
let leaderboardWriteQueue = Promise.resolve();
let rankingData = [];
let rankingTab = "total";

function getJapanMonthKey(){
  const parts = new Intl.DateTimeFormat("en-US",{
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit"
  }).formatToParts(new Date());

  const year = parts.find(part=>part.type==="year").value;
  const month = parts.find(part=>part.type==="month").value;

  return `${year}-${month}`;
}

function updateMonthlyPeriod(){
  const currentMonth = getJapanMonthKey();

  if(save.monthKey !== currentMonth){
    save.monthKey = currentMonth;
    save.monthlyEarned = 0;
    persist();
  }
}

function addEarnedMedals(amount){
  updateMonthlyPeriod();

  save.totalEarned = Math.max(0,Number(save.totalEarned)||0) + amount;
  save.monthlyEarned = Math.max(0,Number(save.monthlyEarned)||0) + amount;

  persist();
  syncLeaderboardToCloud();
}

function syncLeaderboardToCloud(){
  if(!firebaseReady || !firebaseUid)return;

  leaderboardWriteQueue = leaderboardWriteQueue
    .then(async()=>{
      updateMonthlyPeriod();

      await setDoc(doc(db,"players",firebaseUid),{
        username: save.username,
totalEarned: Math.floor(save.totalEarned),
monthlyEarned: Math.floor(save.monthlyEarned),
bestGameEarned: Math.floor(save.bestGameEarned),
monthKey: save.monthKey,
        updatedAt: serverTimestamp()
      });
    })
    .catch(error=>{
      console.error("ランキングの保存に失敗しました:",error);
    });

  return leaderboardWriteQueue;
}

async function initializeFirebase(){
  try{
    const credential = await signInAnonymously(auth);
    firebaseUid = credential.user.uid;

    const playerRef = doc(db,"players",firebaseUid);
    const playerSnapshot = await getDoc(playerRef);

    const currentMonth = getJapanMonthKey();

    updateMonthlyPeriod();

    if(playerSnapshot.exists()){
      const cloud = playerSnapshot.data();

      save.totalEarned = Math.max(
        save.totalEarned,
        Number(cloud.totalEarned)||0
      );
save.bestGameEarned = Math.max(
  save.bestGameEarned,
  Number(cloud.bestGameEarned)||0
);
      if(cloud.monthKey === currentMonth){
        save.monthlyEarned = Math.max(
          save.monthlyEarned,
          Number(cloud.monthlyEarned)||0
        );
      }

      if(typeof cloud.username === "string" && cloud.username.length > 0){
        save.username = cloud.username;
      }
    }

    save.monthKey = currentMonth;
    firebaseReady = true;

    persist();
    await syncLeaderboardToCloud();

    console.log("Firebaseランキング接続完了");
  }catch(error){
    console.error("Firebaseへの接続に失敗しました:",error);
  }
}

function escapeHTML(value){
  return String(value).replace(/[&<>"']/g,char=>({
    "&":"&amp;",
    "<":"&lt;",
    ">":"&gt;",
    '"':"&quot;",
    "'":"&#39;"
  })[char]);
}

/* =====================================
   ユーザー名
===================================== */

const prohibitedNameCharacters = [
  "死",
  "殺"
];

const prohibitedNameWords = [
  "ちんこ",
  "ちんぽ",
  "まんこ",
  "まんちょ",
  "せっくす",
  "セックス",
  "ふぁっく",
  "fuck",
  "shit",
  "うんこ",
  "くそ",
  "くそったれ",
  "きちがい",
  "キチガイ"
];

function validateUsername(value){
  const name = value.trim();

  if(name.length === 0){
    return {
      valid: false,
      message: "ユーザー名を入力してください"
    };
  }

  if(name.length > 16){
    return {
      valid: false,
      message: "ユーザー名は16文字以内で入力してください"
    };
  }

  const normalized = name
    .normalize("NFKC")
    .toLowerCase();

  const compact = normalized.replace(/[\s\p{P}\p{S}]/gu,"");

  if(
    prohibitedNameCharacters.some(char=>name.includes(char)) ||
    prohibitedNameWords.some(word=>
      compact.includes(word.normalize("NFKC").toLowerCase())
    )
  ){
    return {
      valid: false,
      message: "使用できない文字が含まれています"
    };
  }

  return {
    valid: true,
    message: ""
  };
}

function updateUsernameValidation(){
  const input = $("username-input");
  const button = $("username-save-button");
  const message = $("username-error");

  if(!input || !button || !message)return;

  const result = validateUsername(input.value);

  button.disabled = !result.valid;
  message.textContent = result.message;
}

async function saveUsername(){
  const input = $("username-input");
  if(!input)return;

  const result = validateUsername(input.value);

  if(!result.valid){
    updateUsernameValidation();
    return;
  }

  save.username = input.value.trim();
  persist();

  await syncLeaderboardToCloud();

  openSettings();
}

/* =====================================
   ランキング画面
===================================== */

function openRanking(){
  rankingTab = "total";

  openModal(`
    <h2>らんきんぐ</h2>

    <div class="ranking-tabs">
      <button
        class="ranking-tab active"
        data-ranking-tab="total"
      >累計獲得</button>

      <button
        class="ranking-tab"
        data-ranking-tab="monthly"
      >月間獲得記録</button>

      <button
        class="ranking-tab"
        data-ranking-tab="single"
      >1プレイ最高</button>
    </div>

    <div id="ranking-list" class="ranking-list">
      <p class="ranking-loading">ランキングを読み込み中...</p>
    </div>
  `);

  loadRanking();
}

async function loadRanking(){
  const list = $("ranking-list");
  if(!list)return;

  try{
    const snapshot = await getDocs(collection(db,"players"));

    rankingData = snapshot.docs.map(item=>({
      uid: item.id,
      ...item.data()
    }));

    renderRanking();
  }catch(error){
    console.error("ランキング取得エラー:",error);

    if($("ranking-list")){
      $("ranking-list").innerHTML =
        `<p class="ranking-error">ランキングを読み込めませんでした。通信状態を確認してね。</p>`;
    }
  }
}

function renderRanking(){
  const list = $("ranking-list");
  if(!list)return;

  updateMonthlyPeriod();

const monthly = rankingTab === "monthly";
const currentMonth = getJapanMonthKey();

const scoreField = monthly
  ? "monthlyEarned"
  : rankingTab === "single"
    ? "bestGameEarned"
    : "totalEarned";

  const filtered = rankingData
    .filter(player=>{
      return !monthly || player.monthKey === currentMonth;
    })
    .map(player=>({
      ...player,
score: Math.max(
  0,
  Number(player[scoreField])||0
)
    }));

  // 自分の最新記録を反映
  if(firebaseUid){
    const myIndex = filtered.findIndex(
      player=>player.uid === firebaseUid
    );

const myScore = Number(save[scoreField])||0;

    const myRecord = {
      uid: firebaseUid,
      username: save.username,
      score: myScore
    };

    if(myIndex >= 0){
      filtered[myIndex] = {
        ...filtered[myIndex],
        ...myRecord
      };
    }else{
      filtered.push(myRecord);
    }
  }

  // 獲得枚数の多い順に並べる
  filtered.sort((a,b)=>b.score-a.score);

  // 同じ獲得枚数は同じ順位
  let myRank = null;

  if(firebaseUid){
    const myRecord = filtered.find(
      player=>player.uid === firebaseUid
    );

    if(myRecord){
      myRank = filtered.filter(
        player=>player.score > myRecord.score
      ).length + 1;
    }
  }

  // 上位100人を表示
  const topPlayers = filtered.slice(0,100);

  const rankingHTML = topPlayers.length > 0
    ? topPlayers.map((player,index)=>{
        const rank = index === 0
          ? 1
          : filtered
              .filter(item=>item.score > player.score)
              .length + 1;

        const isMe = player.uid === firebaseUid;

        return `
          <div class="ranking-row ${isMe ? "my-ranking" : ""}">
            <span class="ranking-number">${rank}</span>

            <span class="ranking-name">
              ${escapeHTML(player.username || "プレイヤー")}
            </span>

            <strong class="ranking-score">
              ${player.score.toLocaleString("ja-JP")}枚
            </strong>
          </div>
        `;
      }).join("")
    : `
        <p class="ranking-empty">
          まだランキング記録がありません。
        </p>
      `;

  const myScore = monthly
    ? save.monthlyEarned
    : save.totalEarned;

const myRankingHTML = `
  <div class="ranking-row my-ranking my-ranking-footer">
    <span class="ranking-number">${myRank !== null ? `${myRank}` : "-"}</span>
    <span class="ranking-name">${escapeHTML(save.username || "プレイヤー")}</span>
    <strong class="ranking-score">${Number(myScore || 0).toLocaleString("ja-JP")}枚</strong>
  </div>
`;

  list.innerHTML = `
    <div class="ranking-players">
      ${rankingHTML}
    </div>

    ${myRankingHTML}
  `;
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

  if(save.lastLoginDate===today)return false;

  save.medals = Math.max(0,Number(save.medals)||0)+LOGIN_BONUS;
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
function updateCollectionNotification(){
  $("collection-button").classList.toggle(
    "has-new",
    save.newCollection.length>0
  );
}

function updateAim(){
  $("aim").style.left = `${aim.x*100}%`;
  $("aim").style.top = `${aim.y*100}%`;
}

/* =====================================
   音量設定画面
===================================== */

function volumeSettingsHTML(){
  return `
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
  `;
}

function openSettings(){
  openModal(`
    <h2>せってい</h2>

    <div class="settings-content">

      <div class="username-settings">
        <label for="username-input">ユーザー名</label>

        <div class="username-input-row">
          <input
            id="username-input"
            type="text"
            maxlength="16"
            value="${escapeHTML(save.username)}"
            placeholder="ユーザー名"
          >

          <button
            id="username-save-button"
            class="gold-button"
            data-action="save-username"
          >OK</button>
        </div>

        <p id="username-error" class="username-error"></p>
        <p class="settings-description">
          16文字以内で入力してください。
        </p>
      </div>

      <div class="settings-divider"></div>

      ${volumeSettingsHTML()}

      <div class="settings-divider"></div>

      <p>ゲームのデータをリセットできます。</p>
      <p class="settings-description">
        メダル・コレクション・ログインボーナスの記録が初期状態に戻ります。
        ランキング記録はリセットされません。
      </p>

      <div class="settings-current">
        <p>現在のメダル：
          <strong>${medal.toLocaleString("ja-JP")}枚</strong>
        </p>
        <p>コレクション：
          <strong>${save.collection.length}種類</strong>
        </p>
      </div>

      <button class="danger-button" data-action="confirm-reset">
        データをリセット
      </button>
    </div>
  `);

  updateUsernameValidation();
}

function openResetConfirmation(){
  openModal(`
    <h2>データリセット</h2>

    <div class="reset-confirm">
      <p class="reset-warning">本当にリセットしますか？</p>

      <p>以下のデータが初期状態に戻ります。</p>

      <ul>
        <li>所持メダル</li>
        <li>コレクション</li>
        <li>ログインボーナスの記録</li>
      </ul>

      <p class="reset-after">
        リセット後はメダル10枚から始まります。
      </p>

      <div class="reset-buttons">
        <button class="dark-button" data-action="cancel-reset">
          もどる
        </button>
        <button class="danger-button" data-action="execute-reset">
          リセットする
        </button>
      </div>
    </div>
  `);
}

function executeReset(){
  save = {
    ...save,
    medals: LOGIN_BONUS,
    collection: [],
    newCollection: [],
    lastLoginDate: getLocalDateKey()
  };

  medal = LOGIN_BONUS;

  persist();
  updateMedal();
  updateCollectionNotification();

  openModal(`
    <div class="reset-complete">
      <h2>リセット完了</h2>
      <p>ゲームデータをリセットしました。</p>
      <div class="login-bonus-medal">10</div>
      <p>メダルが10枚になったよ。</p>
      <p>ランキング記録はそのまま残っています。</p>
    </div>
  `);
}

/* =====================================
   標的の抽選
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
  const list = Object.entries(assets)
    .filter(([id])=>id!=="king");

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

/* =====================================
   標的の生成
===================================== */

function makeTarget(lane,x,type=null){
  let id = type;

  if(!id){
    id = lane==="lower"
      ? weightedNonKingType()
      : weightedType();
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
function getTargetTop(lane){
  if(lane === "upper"){
    return window.matchMedia("(max-width: 600px)").matches
      ? "calc(50% - 15px)"
     : "50%";
  }

  return "calc(50% + 10px)";
}
function createTargetElement(target){
  const data = assets[target.type];

  const el = document.createElement("div");

  el.className = `target ${target.type==="king" ? "king" : ""}`;
  el.style.left = "0px";
el.style.translate = `${target.x * getLaneWidth(target.lane) / 100}px 0`;
  const isMobile = window.matchMedia("(max-width: 600px)").matches;
  const isMoeruzo = data.name === "もえるぞ";

el.style.top = getTargetTop(target.lane);

if(!isMobile && target.lane === "upper" && isMoeruzo){
  el.style.translate =
    `${target.x * getLaneWidth(target.lane) / 100}px -10px`;
}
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

/* =====================================
   初期配置
===================================== */

function seedTargets(){
  targets = [];

  const positions = [12, 37, 63, 88];

  for(const lane of ["upper","lower"]){
    for(let i=0;i<INITIAL_TARGETS_PER_LANE;i++){
      let type = weightedType();

      if(lane==="lower" && type==="king"){
        type = weightedNonKingType();
      }

      const x = lane==="upper"
        ? positions[i]
        : positions[positions.length-1-i];

      targets.push(makeTarget(lane,x,type));
    }
  }

  renderTargets();
}

/* =====================================
   標的の幅・出現位置判定
===================================== */

function getLaneWidth(lane){
  return Math.max(1,laneEls[lane].clientWidth);
}

function getTargetWidth(target){
  return target.el?.offsetWidth || Math.max(
    72,
    Math.min(102,window.innerWidth*.195)
  );
}

function getNewTargetWidth(){
  return Math.max(
    72,
    Math.min(102,window.innerWidth*.195)
  );
}

/*
  出現位置に標的を置けるか確認する。
  撃破演出中で、まだ画面に残っている標的も判定対象にする。
*/

function canSpawnAt(lane,x,excludeTargets=[]){
  const laneWidth = getLaneWidth(lane);
  const newWidth = getNewTargetWidth();
  const newCenter = laneWidth*x/100;

  for(const other of targets){
    if(other.lane!==lane)continue;
    if(excludeTargets.includes(other))continue;
    if(!other.el?.isConnected)continue;

    const otherCenter = laneWidth*other.x/100;

    const required =
      (newWidth+getTargetWidth(other))/2
      +MIN_TARGET_GAP;

    if(Math.abs(newCenter-otherCenter)<required){
      return false;
    }
  }

  return true;
}

/*
  レーン内の有効な標的数。
  撃破演出中の標的は数えない。
*/

function getLaneTargetCount(lane){
  return targets.filter(target=>
    target.lane===lane &&
    !target.defeating &&
    target.el?.isConnected
  ).length;
}

/* =====================================
   自動補充
===================================== */

function maintainLanePopulation(lane){
  if(getLaneTargetCount(lane)>=MAX_TARGETS_PER_LANE){
    return;
  }

  const spawnX = SPAWN_X[lane];

  if(!canSpawnAt(lane,spawnX)){
    return;
  }

  const kingExists = targets.some(target=>
    target.type === "king"
  );

  let target;

  if(
    lane === "upper" &&
    pendingKingSpawns > 0 &&
    !kingExists
  ){
    target = makeTarget(lane,spawnX,"king");
    pendingKingSpawns--;
  }else{
    const type = (
      lane === "lower" ||
      kingExists ||
      pendingKingSpawns > 0
    )
      ? weightedNonKingType()
      : weightedType();

    target = makeTarget(lane,spawnX,type);
  }

  targets.push(target);
  createTargetElement(target);
}

function maintainAllLanePopulations(){
  maintainLanePopulation("upper");
  maintainLanePopulation("lower");
}
/* =====================================
   王者のレーン移動
===================================== */

function moveKingToOtherLane(king,nextLane){
  // 移動先の出現位置に空きがなければ、移動を待つ
  const kingX = SPAWN_X[nextLane];

  if(!canSpawnAt(nextLane,kingX,[king])){
    return false;
  }

  // 絶対王者だけを移動させる
  king.lane = nextLane;
  king.x = kingX;

  if(king.el){
    king.el.remove();
    laneEls[nextLane].appendChild(king.el);
    king.el.style.left = "0px";
king.el.style.translate =
  `${king.x * getLaneWidth(nextLane) / 100}px 0`;
king.el.style.top = getTargetTop(nextLane);
  }

  return true;
}
/* =====================================
   標的の移動
===================================== */


function updateTargets(dt){
  const width = $("field").clientWidth;
  const step = (LANE_SPEED*dt/Math.max(1,width))*100;

  // 標的を移動
  for(const target of targets){
    if(target.defeating)continue;

    if(target.lane==="upper"){
      target.x += step;
    }else{
      target.x -= step;
    }
  }

  // 画面外へ完全に出た通常標的を削除
  for(let i=targets.length-1;i>=0;i--){
    const target = targets[i];

    if(target.defeating || target.type==="king")continue;

    const laneWidth = getLaneWidth(target.lane);
    const halfWidth = getTargetWidth(target)/2;
    const halfWidthPercent = halfWidth/laneWidth*100;

    const hasLeftScreen =
      target.lane==="upper"
        ? target.x > 100+halfWidthPercent
        : target.x < -halfWidthPercent;

    if(hasLeftScreen){
      target.el?.remove();
      targets.splice(i,1);
    }
  }

  // 絶対王者のレーン移動
  for(let i=targets.length-1;i>=0;i--){
    const target = targets[i];

    if(target.defeating || target.type!=="king")continue;

    // 上段を流れきったら下段へ移動
    if(target.lane==="upper" && target.x>108){
      if(!moveKingToOtherLane(target,"lower")){
        target.x = 109;
      }
    }

    // 下段を流れきったら完全に削除
    else if(target.lane==="lower" && target.x < -8){
      target.el?.remove();
      targets.splice(i,1);
    }
  }

// Update visual position
for(const target of targets){
  if(target.el){
    target.el.style.translate =
      `${target.x * getLaneWidth(target.lane) / 100}px 0`;
  }
}

  // 空いた出現位置から新しい標的を補充
  maintainAllLanePopulations();
}


/* =====================================
   照準
===================================== */

function moveAim(dx,dy){
  if(!running)return;

  aim.x = Math.max(.04,Math.min(.96,aim.x+dx));
  aim.y = Math.max(.12,Math.min(.88,aim.y+dy));

  updateAim();
}

function findTargetAtAim(){
  const field = $("field");
  const fieldRect = field.getBoundingClientRect();

  // 照準の位置を画面上の座標に変換
  const aimX = fieldRect.left + aim.x * fieldRect.width;
  const aimY = fieldRect.top + aim.y * fieldRect.height;

  let best = null;
  let bestDist = Infinity;

  for(const target of targets){
    if(target.defeating) continue;
    if(!target.el || !target.el.isConnected) continue;

    // 標的の画像要素を取得
    const img = target.el.querySelector("img");
    if(!img) continue;

    const rect = img.getBoundingClientRect();

    // 画像がまだ表示されていない場合は除外
    if(rect.width <= 0 || rect.height <= 0) continue;

    // 照準が画像の表示範囲内にあるか判定
    const isHit =
      aimX >= rect.left &&
      aimX <= rect.right &&
      aimY >= rect.top &&
      aimY <= rect.bottom;

    if(!isHit) continue;

    // 複数の標的が重なっている場合は中心に近い方を優先
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    const dx = aimX - centerX;
    const dy = aimY - centerY;
    const dist = dx * dx + dy * dy;

    if(dist < bestDist){
      best = target;
      bestDist = dist;
    }
  }

  return best;
}
/* =====================================
   弾の到達位置による命中判定
===================================== */

function findTargetAlongShot(startX,startY,dx,dy){
  const fieldRect = $("field").getBoundingClientRect();

  // 弾が到達する位置
  const endX = startX + dx;
  const endY = startY + dy;

  for(const target of targets){
    if(target.defeating)continue;
    if(!target.el || !target.el.isConnected)continue;

    const img = target.el.querySelector("img");
    if(!img)continue;

    const rect = img.getBoundingClientRect();

    if(rect.width<=0 || rect.height<=0)continue;

    const left = rect.left-fieldRect.left;
    const right = rect.right-fieldRect.left;
    const top = rect.top-fieldRect.top;
    const bottom = rect.bottom-fieldRect.top;

    if(
      endX>=left &&
      endX<=right &&
      endY>=top &&
      endY<=bottom
    ){
      return target;
    }
  }

  return null;
}
/* =====================================
   弾の演出・移動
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

  loaded = false;
  medal--;
  shots++;

  updateMedal();
  playSE("shot");

  $("ammo-state").textContent = "りろーどしてね！";

  const field = $("field");
  const rect = field.getBoundingClientRect();

  pendingShots++;

  // 赤い照準の中心を射撃の基準位置にする
  const startX = aim.x * rect.width;
  const startY = aim.y * rect.height;

  // スマホ版だけブレを抑える
  const isMobile = window.matchMedia("(max-width: 600px)").matches;

const spreadX = precisionModeActive
  ? 0
  : (Math.random() - .5) * 60;

const spreadY = precisionModeActive
  ? 0
  : (Math.random() - .5) * 120;

  // 照準の中心からランダムに着弾位置をずらす
  const dx = spreadX;
  const dy = spreadY;

  // ブレを反映した着弾位置で命中判定
  const target = findTargetAlongShot(
    startX,
    startY,
    dx,
    dy
  );

  // 弾の演出
  const bullet = document.createElement("span");
  bullet.className = "bullet";

  bullet.style.left = `${startX}px`;
  bullet.style.top = `${startY}px`;

  bullet.style.setProperty("--dx", `${dx}px`);
  bullet.style.setProperty("--dy", `${dy}px`);

  $("projectiles").appendChild(bullet);

  projectiles.push({
    el: bullet,
    life: .2
  });

  setTimeout(()=>{
    bullet.remove();

    projectiles = projectiles.filter(
      item => item.el !== bullet
    );

    resolveShot(target);
  }, SHOT_DELAY);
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
          hpLabel.textContent =
            `${live.hp}/${assets[live.type].hp}`;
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

  if(timeExpired && finishDelayElapsed && pendingShots===0){
    endGame();
  }
}

/* =====================================
   標的撃破
===================================== */


function defeatTarget(target){
  if(target.defeating)return;

  const reward = assets[target.type].reward;

  // 今回のプレイ中だけ所持メダルに加算
  medal += reward;
  defeated++;

  // 今回のプレイで獲得したメダルを一時記録
  currentGameEarned += reward;
  pendingRunEarned += reward;

  // コレクションもリザルトまで一時保管
  if(
    !save.collection.includes(target.type) &&
    !pendingRunCollection.includes(target.type)
  ){
    pendingRunCollection.push(target.type);
  }

  // 画面上の所持メダルだけ更新
  updateMedal();

  // 撃破演出
  target.defeating = true;

  target.el?.classList.remove("hit");
  target.el?.classList.add("defeated");

  setTimeout(()=>{
    const index = targets.findIndex(item=>item.uid===target.uid);

    if(index!==-1){
      targets.splice(index,1);
    }

    target.el?.remove();
  },500);
}

/* =====================================
   リロード
===================================== */

function finishReload(){
  loaded = true;
  reloading = false;
  reloadTimer = 0;
  reloadRemaining = 0;

  $("reload-button").disabled = false;
  $("reload-state").textContent = "";

  $("ammo-state").textContent =
    medal>0
      ? "たまがはいっているよ"
      : "めだるがたりないよ";
}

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

  reloadRemaining = RELOAD_MS;
  reloadEndTime = Date.now()+RELOAD_MS;

  reloadTimer = window.setTimeout(finishReload,RELOAD_MS);
}

/* =====================================
   ポーズ
===================================== */

function openPause(){
console.log("[PAUSE CLICK]", {
    running,
    paused
  });

  if(!running || paused)return;

  paused = true;
  running = false;

  cancelAnimationFrame(raf);

  // BGMは停止しない

  if(reloadTimer){
    clearTimeout(reloadTimer);
    reloadTimer = 0;

    reloadRemaining = Math.max(
      0,
      reloadEndTime-Date.now()
    );
  }

  openPauseModal();
}

function openPauseModal(){
  openModal(`
    <h2>ポーズ</h2>

    <div class="pause-content">
      ${volumeSettingsHTML()}

      <button class="gold-button resume-button" data-action="resume-game">
        ゲーム再開
      </button>
    </div>
  `);
}

function resumeGame(){
  if(!paused)return;

  paused = false;

  $("modal").classList.add("hidden");

  if(gameEnded || timeExpired)return;

  if(reloading){
    if(reloadRemaining<=0){
      finishReload();
    }else{
      const wait = reloadRemaining;

      reloadEndTime = Date.now()+wait;

      reloadTimer = window.setTimeout(
        finishReload,
        wait
      );
    }
  }

  running = true;
  lastFrame = performance.now();

  raf = requestAnimationFrame(loop);
}

/* =====================================
   ゲーム開始
===================================== */

async function startGame(){
  console.log("[START] startGame呼び出し", {
    starting,
    running,
    paused,
    modalHidden: $("modal").classList.contains("hidden")
  });

  if(starting || running || paused){
    console.log("[START] 開始条件で中断");
    return;
  }

  if(!$("modal").classList.contains("hidden")){
    console.log("[START] モーダル表示中のため中断");
    return;
  }

  console.log("[START] 開始処理に進みます");

  // 隠しモードの使用権を今回のプレイに適用
  precisionModeActive = precisionModeArmed;
  precisionModeArmed = false;
  titleCatTapCount = 0;

starting = true;
gameEnded = false;
paused = false;
timeExpired = false;
finishDelayElapsed = false;

pendingRunEarned = 0;
pendingRunCollection = [];

  if(finishTimer){
    clearTimeout(finishTimer);
    finishTimer = 0;
  }

  $("fire-button").disabled = false;
  $("reload-button").disabled = false;

  $("final-countdown-number").classList.remove("hidden");
  $("final-countdown-message").classList.add("hidden");
  $("final-countdown-number").textContent = "";

  $("final-countdown").classList.add("hidden");
  $("countdown-overlay").classList.add("hidden");

  reloadRemaining = 0;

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

// 跳ねるモーションを中断して高速回転を優先
$("title-emblem").classList.remove(
  "tap-bounce",
  "precision-bounce"
);
$("title-emblem").classList.add("spinning");

  console.log("[START] 効果音再生開始");

  await playStartSE();

  console.log("[START] 効果音再生完了");

  $("title-emblem").classList.remove("spinning");

  showScreen("game-screen");

  medal = Number(save.medals ?? 0);
  remaining = GAME_TIME;

  shots = 0;
  hits = 0;
  defeated = 0;
  currentGameEarned = 0;
    pendingKingSpawns = 0;
  kingSpawnUsedThisGame = false;

  loaded = true;
  reloading = false;

  projectiles = [];
  pendingShots = 0;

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

  try{
    if(bgm.readyState<1){
      await new Promise(resolve=>{
        let timer = 0;

        const done = ()=>{
          clearTimeout(timer);
          bgm.removeEventListener("loadedmetadata",done);
          resolve();
        };

        bgm.addEventListener("loadedmetadata",done,{once:true});
        timer = setTimeout(done,4000);
      });
    }

    if(Number.isFinite(bgm.duration) && bgm.duration>GAME_BGM_START){
      bgm.currentTime = GAME_BGM_START;
    }else{
      bgm.currentTime = 0;
    }
  }catch{}

  try{
    await bgm.play();
  }catch(error){
    console.warn("BGMを再生できませんでした:",error);
  }

  beginCountdown();
}

/* =====================================
   開始カウントダウン
===================================== */

function beginCountdown(){
  const countdownStart = performance.now();

  const updateCountdown = now=>{
    const elapsed = now-countdownStart;

    if(elapsed>=COUNTDOWN_MS){
      remaining = GAME_TIME;

      $("time-left").textContent = String(GAME_TIME);

      $("countdown-overlay").classList.add("hidden");

      running = true;
      starting = false;

      lastFrame = now;
      timerAccumulator = 0;

      $("start-button").disabled = false;

      raf = requestAnimationFrame(loop);
      return;
    }

    const number = Math.max(
      1,
      3-Math.floor(elapsed/1000)
    );

    $("countdown-number").textContent = String(number);

    countdownRaf = requestAnimationFrame(updateCountdown);
  };

  countdownRaf = requestAnimationFrame(updateCountdown);
}

/* =====================================
   終了カウントダウン
===================================== */

function beginFinishSequence(){
  if(timeExpired)return;

  timeExpired = true;
  running = false;
  starting = false;
  paused = false;
  precisionModeActive = false;
  precisionModeArmed = false;
  titleCatTapCount = 0;

  cancelAnimationFrame(raf);

  $("countdown-overlay").classList.add("hidden");

  // 操作を無効化
  $("fire-button").disabled = true;
  $("reload-button").disabled = true;

  if(reloadTimer){
    clearTimeout(reloadTimer);
    reloadTimer = 0;
  }

  reloading = false;
  reloadRemaining = 0;

  $("reload-state").textContent = "";

  // 数字を完全に隠し、終了メッセージだけ表示
  $("final-countdown-number").textContent = "";
  $("final-countdown-number").classList.add("hidden");
  $("final-countdown-message").classList.remove("hidden");
  $("final-countdown").classList.remove("hidden");

  finishDelayElapsed = false;

  if(finishTimer){
    clearTimeout(finishTimer);
  }

  finishTimer = setTimeout(()=>{
    finishTimer = 0;
    finishDelayElapsed = true;

    if(pendingShots===0){
      endGame();
    }
  },2000);
}

/* =====================================
   ゲーム進行・終了
===================================== */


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
  paused = false;
  precisionModeActive = false;

  cancelAnimationFrame(raf);
  cancelAnimationFrame(countdownRaf);

  bgm.pause();

  if(reloadTimer){
    clearTimeout(reloadTimer);
    reloadTimer = 0;
  }

  // 所持メダルを確定
  save.medals = medal;

  // コレクションを確定
  for(const id of pendingRunCollection){
    if(!save.collection.includes(id)){
      save.collection.push(id);
    }

    if(!save.newCollection.includes(id)){
      save.newCollection.push(id);
    }
  }

  // 1プレイ最高記録を確定
  save.bestGameEarned = Math.max(
    Number(save.bestGameEarned)||0,
    currentGameEarned
  );

  // 累計・月間獲得メダルを確定
  if(pendingRunEarned > 0){
    addEarnedMedals(pendingRunEarned);
  }else{
    persist();
  }

  updateCollectionNotification();

  // 一時データをクリア
  pendingRunEarned = 0;
  pendingRunCollection = [];

  $("result-medals").textContent =
    medal.toLocaleString("ja-JP");

  $("result-summary").textContent =
    `${shots}発撃ち、${defeated}個の標的を倒しました！`;

  $("start-button").disabled = false;
  $("final-countdown").classList.add("hidden");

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
      $("final-countdown-number").textContent =
        String(remaining);

      $("final-countdown-number").classList.remove("hidden");
      $("final-countdown-message").classList.add("hidden");
      $("final-countdown").classList.remove("hidden");
    }else if(remaining>3){
      $("final-countdown").classList.add("hidden");
    }

    if(remaining===0){
      beginFinishSequence();
      return;
    }
  }

  raf = requestAnimationFrame(loop);
}

/* =====================================
   ポップアップ
===================================== */

function openModal(html){
  $("modal-content").innerHTML = html;
  $("modal").classList.remove("hidden");
}

function closeModal(){
  if(collectionScreenOpen){
  save.newCollection = [];
  collectionScreenOpen = false;
  persist();
  updateCollectionNotification();
}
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
    const isNew = save.newCollection.includes(id);

    return `
      <div
        class="collection-card ${got ? "" : "locked"}"
        ${got ? `data-collection-id="${id}"` : ""}
      >
        ${
          got
            ? `
              <div class="collection-image-wrap">
                <img src="assets/images/${data.image}" alt="${data.name}">
                ${isNew ? `<span class="collection-new-mark">！</span>` : ""}
              </div>
            `
            : `<div class="collection-mystery">？</div>`
        }
        <div class="name">${got ? data.name : "？？？"}</div>
      </div>
    `;
  }).join("");

  collectionScreenOpen = true;

  openModal(`
    <h2>これくしょん</h2>
    <div class="collection-grid">${cards}</div>
    <p class="collection-note">
      標的を倒すと、コレクションに登録されます
    </p>
  `);
}
function showCollectionPreview(id){
  if(!save.collection.includes(id))return;

  const data = assets[id];
  if(!data)return;

  // 拡大表示したアイテムの新着通知だけ消す
  save.newCollection = save.newCollection.filter(item=>item!==id);
  persist();
  updateCollectionNotification();

  // コレクション画面上の通知も即時更新
  const card = $("modal-content").querySelector(
    `[data-collection-id="${id}"]`
  );

  const mark = card?.querySelector(".collection-new-mark");
  if(mark)mark.remove();

  const preview = document.createElement("div");
  preview.className = "collection-preview";

  preview.innerHTML = `
    <div class="collection-preview-window">
      <button
        class="collection-preview-close"
        aria-label="とじる"
      >×</button>
      <img src="assets/images/${data.image}" alt="${data.name}">
      <div class="collection-preview-name">${data.name}</div>
    </div>
  `;

  $("modal-content").appendChild(preview);

  preview.addEventListener("click",event=>{
    if(
      event.target===preview ||
      event.target.closest(".collection-preview-close")
    ){
      preview.remove();
    }
  });
}

/* =====================================
   ボタン操作
===================================== */

// タイトルの猫をタップすると2回跳ねる
$("title-emblem").addEventListener("click",()=>{
  const cat = $("title-emblem");

  if(cat.classList.contains("spinning"))return;

  if(titleCatTapCount < 7){
    titleCatTapCount++;
  }

  const isSeventhTap =
    titleCatTapCount === 7 && !precisionModeArmed;

  if(isSeventhTap){
    precisionModeArmed = true;
  }

  cat.classList.remove("tap-bounce","precision-bounce");

  void cat.offsetWidth;

  cat.classList.add("tap-bounce");

  if(isSeventhTap){
    cat.classList.add("precision-bounce");
  }
});

// 跳ね終わったらクラスを解除
$("title-emblem").addEventListener("animationend",event=>{
  if(
    event.animationName==="cat-double-bounce" ||
    event.animationName==="cat-double-bounce-precision"
  ){
    $("title-emblem").classList.remove(
      "tap-bounce",
      "precision-bounce"
    );
  }
});

// プレイ中のヘッダーを押すと絶対王者を予約
$("king-spawn-button").addEventListener("click",()=>{
  // プレイ中以外は反応しない
  if(
    !running ||
    paused ||
    !$("game-screen").classList.contains("active") ||
    !$("countdown-overlay").classList.contains("hidden") ||
    !$("final-countdown").classList.contains("hidden")
  ){
    return;
  }

  // 1ゲームにつき1回だけ予約できる
  if(kingSpawnUsedThisGame){
    return;
  }

  pendingKingSpawns++;
  kingSpawnUsedThisGame = true;

  console.log("[KING] 絶対王者を予約しました");
});

// タイトル画面のボタン
$("start-button").addEventListener("click",startGame);
$("rules-button").addEventListener("click",openRules);
$("collection-button").addEventListener("click",openCollection);
$("ranking-button").addEventListener("click",openRanking);
$("settings-button").addEventListener("click",openSettings);

// プレイ画面のボタン
$("pause-button").addEventListener("click",openPause);

// モーダルを閉じる
$("modal-close").addEventListener("click",closeModal);

$("modal").addEventListener("click",event=>{
  if(event.target===$("modal")){
    closeModal();
  }
});

$("modal-content").addEventListener("click",event=>{
  const collectionCard = event.target.closest("[data-collection-id]");

  if(collectionCard){
    showCollectionPreview(collectionCard.dataset.collectionId);
    return;
  }

  const rankingTabButton = event.target.closest("[data-ranking-tab]");

  if(rankingTabButton){
    rankingTab = rankingTabButton.dataset.rankingTab;

    document.querySelectorAll(".ranking-tab").forEach(button=>{
      button.classList.toggle(
        "active",
        button.dataset.rankingTab === rankingTab
      );
    });

    renderRanking();
    return;
  }

  const button = event.target.closest("[data-action]");
  if(!button)return;

  const action = button.dataset.action;

  if(action==="resume-game"){
    resumeGame();
    return;
  }

  if(action==="save-username"){
    saveUsername();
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

/* =====================================
   音量スライダー
===================================== */

$("modal-content").addEventListener("input",event=>{
  const input = event.target;

  if(input.id==="bgm-volume"){
  soundSettings.bgm = Number(input.value)/100;

  $("bgm-volume-value").textContent =
    `${input.value}%`;

  applySoundSettings();
  saveSoundSettings();
}

if(input.id==="se-volume"){
  soundSettings.se = Number(input.value)/100;

  $("se-volume-value").textContent =
    `${input.value}%`;

  applySoundSettings();
  saveSoundSettings();
}
});

/* =====================================
   射撃・リロード操作
===================================== */

$("fire-button").addEventListener("pointerdown",event=>{
  event.preventDefault();
  fire();
});

$("reload-button").addEventListener("pointerdown",event=>{
  event.preventDefault();
  reload();
});

/* =====================================
   タイトルへ戻る
===================================== */

$("title-return").addEventListener("click",()=>{
  bgm.pause();
  bgm.currentTime = 0;

  paused = false;
  running = false;
  starting = false;

  if(finishTimer){
    clearTimeout(finishTimer);
    finishTimer = 0;
  }

  cancelAnimationFrame(raf);
  cancelAnimationFrame(countdownRaf);

  showScreen("title-screen");
});

/* =====================================
   キーボード操作
===================================== */

document.addEventListener("keydown",event=>{
  if(["INPUT","TEXTAREA"].includes(document.activeElement?.tagName)){
    return;
  }

  const key = event.key.toLowerCase();

  if(["w","a","s","d","j","q"].includes(key)){
    event.preventDefault();
  }

  if(key==="j" && !event.repeat){
    fire();
  }

  if(key==="q" && !event.repeat){
    reload();
  }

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

  const scale = Math.min(
    1,
    max/Math.max(1,distance)
  );

  knob.style.left =
    `${50+dx*scale/joy.clientWidth*100}%`;

  knob.style.top =
    `${50+dy*scale/joy.clientHeight*100}%`;

  moveAim(
    dx*scale*.0007,
    dy*scale*.0007
  );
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
updateCollectionNotification();

updateMonthlyPeriod();
checkLoginBonus();

initializeFirebase();
// iPhone Safariのピンチ操作による拡大を抑制
document.addEventListener("gesturestart",event=>{
  event.preventDefault();
},{passive:false});

document.addEventListener("gesturechange",event=>{
  event.preventDefault();
},{passive:false});

document.addEventListener("gestureend",event=>{
  event.preventDefault();
},{passive:false});