"use strict";

/* SCTA CTF · core: state, the code this device holds, the API, time, derived values,
   the header, and the small UI helpers every view uses. Loaded first. */

/* One box, three kinds of code:
     team       a join code for a team's devices: the board, the challenges, flag submission
     dashboard  view only: the big leaderboard for a projector or whiteboard
     admin      the organiser: every code, every flag, every setting
   The server decides which kind a code is. Nothing is shown until a code is accepted. */

var API = "/api/sctactf";
var LS_SESSION = "sctactf.session.v2";  // a team or dashboard code: survives a reload on that device
var SS_ADMIN = "sctactf.adminkey.v1";   // the admin code: gone when the tab closes
// One colour per team, in the order teams were added. Picked to stay distinct and readable
// on the dark ground, as chart lines, as row markers and as lights on the 3D rack.
var TEAM_COLORS = ["#7d97ff","#4cc98b","#ff9a5c","#c78bff","#4cc3e8","#e6c14a","#ff7fae","#a5cf5a","#a995ff","#f0a070","#5fd1d1","#f08aa5"];

var S = {
  config:{}, teams:[], dashboards:[], challenges:[], solves:[], attempts:[],
  admins:[],       // the admin codes this admin may manage (none for an ordinary admin)
  level:"admin",   // "owner" (the ADMIN_KEY secret), "super" or "admin"
  mine:null,       // this team's own solves, with what each is worth to it (the shared list hides some while frozen)
  myWrong:0,       // team only: this team's running count of wrong flag submissions, for its accuracy
  playCat:null,    // team only: which category tab is open on the challenges screen
  seenNote:null,   // the id of the newest announcement this device has already popped up (null before the first poll)
  notes:[],        // the organiser's latest messages, newest first: {id, body, at}
  upcoming:{count:0, nextAt:0},   // challenges that are not open yet, and when the next one opens
  myHints:{},      // team only: hint id -> its text, for the hints this team has opened
  mySpent:{},      // team only: challenge id -> points this team has spent on hints for it
  myAttempts:{},   // team only: challenge id -> wrong guesses used, where guesses are limited
  unlocks:[],      // admin only: who opened which hint: {teamId, hintId, chalId, cost, at}
  adjustments:[],  // points the organiser gave or took by hand: {id, teamId, points, reason, at}
  myAnswers:{},    // team only: challenge id -> {body, status, comment, at} for answers marked by hand
  answers:[],      // admin only: written answers, waiting ones first: {teamId, chalId, body, at, status, comment}
  endReq:null,     // admin only: a request to end the event that waits for a second admin: {name, at, exp, mine}
  startReq:null,   // admin only: the same for starting it, with its countdown: {name, at, exp, delay, mine}
  online:{team:{}, dashboard:{}},   // admin only: id -> how many browsers have that code open right now
  skew:0,          // the server's clock minus this device's, so countdowns agree across the room
  dueAt:0,         // the next moment the board changes by itself (the start, or a challenge opening)
  role:null,       // null (the code screen), "team", "dashboard" or "admin"
  code:null,       // the code this device entered
  token:"",        // the server's proof that this code already got in once
  myTeam:null,     // {id, name} when role is "team"
  dashName:"",
  tab:"board",
  loaded:false, lastError:null,
  msgs:{},         // per-challenge feedback, kept across re-renders
  open:{},         // inline editors that are open, so a redraw puts them back
  focusNext:null,
  enterMsg:"",
  thanks:null,     // {name, team} once an organizer signed everyone out: the thank-you screen
  kicking:false    // this device is signing everyone else out right now
};
var lastSig = null;
var cfgDirty = false;   // the organiser has unsaved event settings; a poll must not overwrite them

/* A poll usually brings back exactly what we already have. Re-rendering then would
   throw away whatever someone is halfway through typing, so only redraw on a real
   change, and put half-typed text back when we do. */
function stateSig(){
  return [
    S.role || "-",
    // Points are part of it: a value can change with no new solve (a decaying challenge,
    // a hint refunded), and a team's own values move while the shared board is frozen.
    S.solves.map(function(x){ return x.teamId+":"+x.chalId+":"+x.at+":"+x.points; }).sort().join(","),
    S.teams.map(function(t){ return t.id+":"+t.name+":"+(t.code||""); }).join(","),
    S.dashboards.map(function(d){ return d.id+":"+d.name+":"+(d.code||""); }).join(","),
    S.level + S.admins.map(function(a){ return a.id+":"+a.name+":"+(a.code||"")+":"+(a.super||0); }).join(","),
    JSON.stringify(S.challenges),
    S.mine ? S.mine.map(function(x){ return x.chalId+":"+x.at+":"+x.points; }).sort().join(",") : "-",
    JSON.stringify(S.notes), JSON.stringify(S.upcoming),
    JSON.stringify(S.myHints), JSON.stringify(S.mySpent), JSON.stringify(S.myAttempts),
    S.unlocks.length + ":" + (S.unlocks[0] ? S.unlocks[0].at : 0) + ":" + S.unlocks.reduce(function(a,u){ return a + (Number(u.cost)||0); }, 0),
    JSON.stringify(S.adjustments), JSON.stringify(S.myAnswers),
    // The comment and when it was marked too: another organizer may change only the comment.
    JSON.stringify(S.answers.map(function(a){ return [a.teamId, a.chalId, a.status, a.at, a.decidedAt || 0, a.comment || ""]; })),
    JSON.stringify(S.config),
    S.attempts.length + ":" + (S.attempts[0] ? S.attempts[0].at : 0),
    S.lastError || "",
    S.loaded ? "1" : "0",
    S.myTeam ? S.myTeam.id + ":" + S.myTeam.name : "-",
    // A wrong guess moves only the team's own accuracy, and nothing else on the page.
    String(S.myWrong),
    // The moment the clock runs out the page has to redraw even when nothing the server
    // sends changes (a board with no challenge text to put away, say).
    eventOver() ? "over" : "on",
    JSON.stringify(S.endReq), JSON.stringify(S.startReq), JSON.stringify(S.online)
  ].join("|");
}
function isDraft(el){ return !!(el && el.id && (el.dataset.draft === "1" || /^flag-/.test(el.id))); }
function snapshotDrafts(){
  var out = {};
  document.querySelectorAll('input[id^="flag-"], [data-draft]').forEach(function(el){
    if(!el.id) return;
    if(el.dataset.draft === "1") out[el.id] = {v: el.type === "checkbox" ? el.checked : el.value, all:true};
    else if(el.value) out[el.id] = {v: el.value, all:false};
  });
  return out;
}

/* What this team has solved. While the board is frozen the public solves stop at the freeze,
   so the server sends the team's own list separately and the play view goes by that. */
function mySolves(){
  if(!S.myTeam) return [];
  if(S.mine) return S.mine;
  return S.solves.filter(function(s){ return s.teamId === S.myTeam.id; });
}

function $(id){ return document.getElementById(id); }
/* A score as people read it: a true minus sign when a penalty takes a team below zero. */
function fmtScore(n){ n = Number(n)||0; return n < 0 ? "\u2212" + Math.abs(n) : String(n); }
function nPoints(n){ n = Number(n)||0; return fmtScore(n) + (n === 1 ? " point" : " points"); }
function nSolvesText(n){ return n + (n === 1 ? " solve" : " solves"); }

/* ---------------- which code this device holds ---------------- */
function loadSession(){
  var a = null, s = null;
  try { a = sessionStorage.getItem(SS_ADMIN) || null; } catch (e) { a = null; }
  if(a){
    try { a = JSON.parse(a); } catch (e) { a = null; }
    if(a && a.code){ S.role = "admin"; S.code = String(a.code); S.token = String(a.token || ""); S.tab = "admin"; return; }
  }
  try { s = JSON.parse(localStorage.getItem(LS_SESSION) || "null"); } catch (e) { s = null; }
  if(s && s.code && (s.role === "team" || s.role === "dashboard")){
    S.role = s.role; S.code = String(s.code); S.token = String(s.token || "");
    if(s.role === "team"){ S.myTeam = {id: String(s.teamId || ""), name: String(s.name || "")}; S.tab = "play"; }
    else { S.dashName = String(s.name || ""); S.tab = "board"; }
  }
}
function saveSession(){
  try{
    if(S.role === "admin"){
      sessionStorage.setItem(SS_ADMIN, JSON.stringify({code: S.code, token: S.token}));
      localStorage.removeItem(LS_SESSION);
    } else if(S.role){
      sessionStorage.removeItem(SS_ADMIN);
      localStorage.setItem(LS_SESSION, JSON.stringify({
        role: S.role, code: S.code, token: S.token,
        teamId: S.myTeam ? S.myTeam.id : "",
        name: S.myTeam ? S.myTeam.name : S.dashName
      }));
    }
  }catch(e){}
}
/* Leaving wipes what this device knew, including the page itself: an organiser who
   walks away must not leave flags and codes sitting in hidden parts of the page. */
function signOut(why){
  S.role = null; S.code = null; S.token = ""; S.myTeam = null; S.dashName = "";
  S.config = {}; S.teams = []; S.dashboards = []; S.challenges = []; S.solves = []; S.attempts = []; S.mine = null;
  S.myWrong = 0; S.playCat = null; S.seenNote = null; S.endReq = null; S.startReq = null; S.online = {team:{}, dashboard:{}};
  if(typeof playKept === "object") playKept = {};   // half-typed flags do not outlive the session
  try{ sessionStorage.removeItem("sctactf.resume.v1"); }catch(e){}
  if(typeof resetFinal === "function") resetFinal();
  S.notes = []; S.upcoming = {count:0, nextAt:0}; S.myHints = {}; S.mySpent = {}; S.myAttempts = {}; S.unlocks = [];
  S.adjustments = []; S.myAnswers = {}; S.answers = [];
  S.skew = 0; S.dueAt = 0;
  S.admins = []; S.level = "admin"; S.guides = [];
  S.loaded = false; S.lastError = null; S.msgs = {}; S.open = {}; S.focusNext = null;
  S.enterMsg = why || "";
  S.thanks = null;
  cfgDirty = false;
  try{ sessionStorage.removeItem(SS_ADMIN); localStorage.removeItem(LS_SESSION); }catch(e){}
  document.body.classList.remove("projector");
  $("projBtn").textContent = "Projector";
  ["boardBanner","podium","boardBody","playBanner","challengeList","teamList","dashList","adminList","chalList",
   "solveList","attemptLog","giveTeam","giveChal","catlist","dashFeed","dashRows","chart","dashChart","adminMsg"
  ].forEach(function(id){ $(id).textContent = ""; });
  ["cfgName","cfgSub","cfgEnds","newTeam","newDash","newAdmin","nTitle","nCat","nDesc","nFlag"].forEach(function(id){ $(id).value = ""; });
  dashRows = {}; dashPoints = {};
  lastSig = null;
  render();
}

/* ---------------- the 3D rack ----------------
   The rack behind the code screen and beside the dashboard is the home page's own rack,
   shipped as one separate script (scene.js) because it carries three.js. It is fetched
   only on the two screens that show it, after the page is already usable, and every
   screen is complete without it: a weak device, a failed download or no WebGL just leaves
   the line drawing standing where the rack would be. */
var rack = null;         // the mounted scene, or null. Views read this each time they draw.
var rackWanted = null;   // "gate" (code screen), "board" (dashboard) or null (nothing to show)
var rackLoading = null;
var rackListeners = [];
/* fn(handle) runs when a rack is mounted and fn(null) when it is taken down. */
function onRack(fn){ rackListeners.push(fn); if(rack) fn(rack); }
function tellRack(){ rackListeners.forEach(function(fn){ try{ fn(rack); }catch(e){} }); }
function rackWorthLoading(mode){
  var c = navigator.connection;
  if(c && c.saveData) return false;
  if(mode === "board") return true;   // one projector machine, and the rack is the point of that screen
  // The code screen is opened by every student. A small Chromebook gets the drawing instead.
  if(navigator.deviceMemory && navigator.deviceMemory < 4) return false;
  if(navigator.hardwareConcurrency && navigator.hardwareConcurrency < 4) return false;
  return true;
}
function loadRackScript(){
  if(window.SctaRack) return Promise.resolve(window.SctaRack);
  if(rackLoading) return rackLoading;
  rackLoading = new Promise(function(resolve){
    var s = document.createElement("script");
    // The release's version on the address, so a browser never pairs a new page with an old scene.
    var build = document.documentElement.getAttribute("data-build") || "dev";
    s.src = build === "dev" ? "scene.js" : "scene.js?v=" + encodeURIComponent(build); s.async = true;
    s.onload = function(){ resolve(window.SctaRack || null); };
    s.onerror = function(){ rackLoading = null; resolve(null); };
    document.body.appendChild(s);
  });
  return rackLoading;
}
function syncRack(){
  var want = !S.role ? "gate" : S.role === "dashboard" ? "board" : null;
  if(want === rackWanted) return;
  rackWanted = want;
  if(!want){
    if(rack){ try{ rack.destroy(); }catch(e){} rack = null; tellRack(); }
    return;
  }
  if(rack){ rack.setMode(want); return; }
  if(!rackWorthLoading(want)) return;
  loadRackScript().then(function(R){
    if(!R || rack || !rackWanted) return;   // gone, already up, or no longer wanted
    var reduced = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    try{ rack = R.mount($("rackHost"), {mode: rackWanted, reducedMotion: reduced}); }catch(e){ rack = null; }
    if(rack) tellRack();
  });
}

/* ---------------- this browser ----------------
   A random name this browser keeps, sent with each poll so the admin page can count how many
   browsers have each code open. It says nothing about who is using it, and every tab of one
   browser shares it, so one student with three tabs open counts once. */
var LS_DEVICE = "sctactf.device", deviceName = null;
function deviceId(){
  if(deviceName) return deviceName;
  var d = null;
  try { d = localStorage.getItem(LS_DEVICE); } catch (e) { d = null; }
  if(!d || !/^[A-Za-z0-9]{16,40}$/.test(d)){
    var a = new Uint8Array(12), out = "";
    try { crypto.getRandomValues(a); } catch (e) { for(var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); }
    for(var j = 0; j < a.length; j++) out += ("0" + a[j].toString(16)).slice(-2);
    d = out;
    try { localStorage.setItem(LS_DEVICE, d); } catch (e) {}
  }
  deviceName = d;
  return d;
}

/* ---------------- talking to the API ---------------- */
async function apiGet(path, headers){
  var r = await fetch(API + path, {headers: headers || {}, credentials:"same-origin", cache:"no-store"});
  var d = null;
  try { d = await r.json(); } catch (e) { d = null; }
  if(!r.ok){
    var err = new Error((d && d.reason) ? d.reason : ("HTTP " + r.status));
    err.status = r.status;
    throw err;
  }
  return d;
}
/* Every write moves this on, as it leaves and again as its answer lands. A poll that was in
   the air across either moment may carry the board from before the write, so pull() drops it
   and asks again instead of putting old scores back on the screen. */
var writes = 0;
var inflight = 0;   // writes that have left and not yet been answered (update.js waits for these)
async function apiPost(path, data, headers){
  var h = {"content-type":"application/json"};
  if(headers) for(var k in headers) h[k] = headers[k];
  writes++; inflight++;
  try{
    var r = await fetch(API + path, {method:"POST", headers:h, credentials:"same-origin", body: JSON.stringify(data || {})});
    var d = null;
    try { d = await r.json(); } catch (e) { d = null; }
    return {status: r.status, ok: r.ok, data: d || {}};
  } finally { writes++; inflight--; }
}
async function adminPost(path, data){
  var tok = S.token;
  var res = await apiPost(path, data, {"x-admin-key": S.code || "", "x-token": S.token || ""});
  if(res.status === 401 && S.token === tok){
    if(wasSignedOut(res.data.reason)){ if(!S.kicking) thanksOut(); }
    else signOut("The admin code was not accepted. Enter it again.");
  }
  return res;
}
var CODE_GONE = "That code is no longer valid. Ask your teacher for the new one.";
/* An organizer signed everyone out (the server says so in these words): this device goes to
   the thank-you screen instead of the code box. */
function wasSignedOut(reason){ return String(reason || "").indexOf("Signed out by the organizer") === 0; }
function thanksOut(){
  var name = String((S.config && S.config.name) || ""), team = S.role === "team" && S.myTeam ? String(S.myTeam.name || "") : "";
  signOut("");
  S.thanks = {name: name, team: team};
  if(typeof render === "function") render();
  setTimeout(function(){ var t = document.getElementById("thxTitle"); if(t && !t.closest("[hidden]")) t.focus(); }, 80);
}

function applyState(d){
  if(!d) return;
  S.config = d.config || {};
  S.teams = d.teams || [];
  S.dashboards = d.dashboards || [];
  S.admins = d.admins || [];
  S.guides = d.guides || [];
  S.level = d.level || "admin";
  S.challenges = d.challenges || [];
  S.solves = d.solves || [];
  S.mine = Array.isArray(d.mine) ? d.mine : null;
  if(typeof d.myWrong === "number") S.myWrong = d.myWrong;
  S.notes = d.notes || [];
  S.upcoming = d.upcoming || {count:0, nextAt:0};
  S.myHints = d.myHints || {};
  S.mySpent = d.mySpent || {};
  S.myAttempts = d.myAttempts || {};
  S.unlocks = d.unlocks || [];
  S.adjustments = d.adjustments || [];
  S.myAnswers = d.myAnswers || {};
  S.answers = d.answers || [];
  S.endReq = d.endReq || null;
  S.startReq = d.startReq || null;
  S.online = d.online || {team:{}, dashboard:{}};
  if(typeof d.now === "number") S.skew = d.now - Date.now();
  // The board changes by itself when the event starts and when a challenge opens. Nothing
  // is written at those moments, so the page asks again as each one passes (see main.js).
  var now = serverNow(), due = 0;
  if(S.config.startsAt && S.config.startsAt > now) due = S.config.startsAt;
  else if(S.upcoming.nextAt && S.upcoming.nextAt > now) due = S.upcoming.nextAt;
  // The clock running out puts the challenges away: ask for the board that second too.
  if(!S.config.ended && S.config.endsAt && S.config.endsAt > now && (!due || S.config.endsAt < due)) due = S.config.endsAt;
  S.dueAt = due;
  if(d.attempts) S.attempts = d.attempts;
  if(d.me && d.me.kind === "team" && S.myTeam && (d.me.name !== S.myTeam.name || d.me.id !== S.myTeam.id)){
    S.myTeam = {id: d.me.id, name: d.me.name}; saveSession();
  }
  if(d.me && d.me.kind === "dashboard" && d.me.name !== S.dashName){ S.dashName = d.me.name; saveSession(); }
  S.loaded = true;
  // A newly posted note is thrown up large over every screen (see maybeAnnounce).
  maybeAnnounce();
}

/* One poll in the air at a time, numbered as each one leaves.

   pull() answers once a poll that left after the call has landed, so `await pull()` after a
   write waits for a board with the write on it, not for whatever was already on its way. If
   one is out when it is called, one more goes as soon as that one lands, and the caller
   waits for that one only: later calls never stretch an earlier caller's wait.

   pull(true) is the timer's tick. A tick while a poll is out does nothing, so a slow
   connection never turns the timer into polls back to back. */
var pulling = false, pullAgain = false, pollNo = 0, pullWaits = [];
function pull(tick){
  if(!S.role) return Promise.resolve();
  if(pulling && tick) return Promise.resolve();
  return new Promise(function(resolve){
    pullWaits.push({after: pollNo, resolve: resolve});
    if(pulling) pullAgain = true; else pullLoop();
  });
}
async function pullLoop(){
  pulling = true;
  try{
    do{
      pullAgain = false;
      var n = ++pollNo;
      if(await pullOnce()) pullLanded(n);
      else pullAgain = true;   // dropped: a write crossed it, so ask again at once
    } while(pullAgain && S.role);
  } finally {
    pulling = false;
    pullLanded(Infinity);   // signed out, or something threw: nobody waits forever
  }
}
function pullLanded(n){
  pullWaits = pullWaits.filter(function(w){ if(w.after < n){ w.resolve(); return false; } return true; });
}
/* One poll. Answers false only when its board was dropped for crossing a write. */
var lastPollAt = 0;   // when the last poll left, so a tab in the background can still check in now and then
async function pullOnce(){
  var role = S.role, code = S.code, tok = S.token, d = null, fail = null, w = writes;
  lastPollAt = Date.now();
  try{
    d = role === "admin" ? await apiGet("/admin/state", {"x-admin-key": code, "x-token": S.token || ""})
                         : await apiGet("/state", {"x-code": code, "x-token": S.token || "", "x-device": deviceId()});
  }catch(e){ fail = e; }
  if(S.role !== role || S.code !== code) return true;   // left, or changed code, while this was in the air
  if(S.token !== tok) return false;                      // got a new token while this was in the air (signed everyone else out)
  if(!fail && writes !== w) return false;                // a write crossed it: this board may be older
  if(fail){
    if(fail.status === 401 && wasSignedOut(fail.message)){
      // This device is the one signing everyone out, and its new token is on the way: an
      // answer to an older poll must not sign it out too. The next poll uses the new token.
      if(S.kicking) return false;
      thanksOut(); return true;
    }
    if(fail.status === 401 || fail.status === 403){
      signOut(role === "admin" ? "The admin code was not accepted. Enter it again." : CODE_GONE);
      return true;
    }
    S.lastError = fail.message || "could not reach the scoreboard";
  } else {
    applyState(d);
    S.lastError = null;
  }
  var sig = stateSig();
  if(sig !== lastSig){
    lastSig = sig;
    if(typeof lively === "function") lively();   // the board moved: poll at full speed again (main.js)
    render();
  }
  return true;
}

/* ---------------- time ---------------- */
/* The server's idea of now. Every countdown and every "has it started" goes by this, so a
   Chromebook with a wrong clock still agrees with the projector. */
function serverNow(){ return Date.now() + (S.skew || 0); }
function fmtBytes(n){
  n = Number(n) || 0;
  if(n < 1024) return n + " B";
  if(n < 1024*1024) return (n/1024 < 10 ? (n/1024).toFixed(1) : Math.round(n/1024)) + " KB";
  return (n/1048576).toFixed(1) + " MB";
}
function fmtTime(ms){ return new Date(ms).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"}); }
function fmtAgo(ms){
  if(!ms) return "–";
  var d = Math.max(0, Date.now()-ms), m = Math.floor(d/60000);
  if(m < 1) return "just now";
  if(m < 60) return m+" min ago";
  var h = Math.floor(m/60);
  if(h < 24) return h+" hr ago";
  return fmtTime(ms);
}
function fmtLeft(ms){
  if(ms <= 0) return "0:00";
  var t = Math.floor(ms/1000), h = Math.floor(t/3600), m = Math.floor(t%3600/60), s = t%60;
  function p(n){ return String(n).padStart(2,"0"); }
  return h > 0 ? h+":"+p(m)+":"+p(s) : m+":"+p(s);
}
function toLocalInput(ms){
  if(!ms) return "";
  var d = new Date(ms - new Date().getTimezoneOffset()*60000);
  return d.toISOString().slice(0,16);
}

/* ---------------- derived ---------------- */
function teamById(id){ for(var i=0;i<S.teams.length;i++) if(S.teams[i].id===id) return S.teams[i]; return null; }
function chalById(id){ for(var i=0;i<S.challenges.length;i++) if(S.challenges[i].id===id) return S.challenges[i]; return null; }
function teamColor(id){
  var i = -1, k;
  for(k=0;k<S.teams.length;k++) if(S.teams[k].id===id){ i=k; break; }
  return TEAM_COLORS[(i<0?0:i) % TEAM_COLORS.length];
}
function myTeamId(){ return S.myTeam ? S.myTeam.id : null; }
function visibleChallenges(){ return S.challenges.filter(function(c){ return c.visible !== 0; }); }

/* Everything that moved a score, oldest first: each solve, and each lot of points the
   organiser gave or took by hand (those carry `adjust: true` and a `reason` instead of a
   challenge). Charts and feeds that tell the story of the scores go by this. */
function scoreEvents(){
  return S.solves.map(function(s){ return {teamId:s.teamId, chalId:s.chalId, points:Number(s.points)||0, at:s.at||0, bonus:s.bonus||0}; })
    .concat(S.adjustments.map(function(a){ return {teamId:a.teamId, points:Number(a.points)||0, at:a.at||0, reason:a.reason||"", adjust:true}; }))
    .sort(function(a,b){ return a.at - b.at; });
}
// The server already applied the freeze cut to the public feed, so these are the solves to show.
// A team's points are its solves plus whatever the organiser gave or took by hand.
function standings(){
  var rows = S.teams.map(function(t){
    var mine = S.solves.filter(function(s){ return s.teamId===t.id; });
    var adj = S.adjustments.filter(function(a){ return a.teamId===t.id; });
    var adjust = adj.reduce(function(a,x){ return a + (Number(x.points)||0); }, 0);
    var points = mine.reduce(function(a,s){ return a + (Number(s.points)||0); }, 0) + adjust;
    var last = mine.reduce(function(a,s){ return Math.max(a, s.at||0); }, 0);
    return {team:t, points:points, solves:mine.length, last:last, list:mine, adjust:adjust, adjustments:adj};
  });
  rows.sort(function(a,b){
    return b.points - a.points
      || (a.last||Infinity) - (b.last||Infinity)
      || a.team.name.localeCompare(b.team.name);
  });
  var rank = 0, prevP = null, prevL = null;
  rows.forEach(function(r,i){
    if(r.points === 0){ r.rank = i+1; prevP = null; prevL = null; return; }
    if(r.points !== prevP || r.last !== prevL){ rank = i+1; prevP = r.points; prevL = r.last; }
    r.rank = rank;
  });
  return rows;
}
/* The solve that came first. The server marks the one that holds the first-blood bonus
   (`bonus`), because two solves a millisecond apart can carry their times the other way
   round. Where nothing is marked (no bonus set for the event), the earliest time decides. */
function firstBloodFor(chalId){
  var all = S.solves.filter(function(s){ return s.chalId===chalId; })
                    .sort(function(a,b){ return (b.bonus ? 1 : 0) - (a.bonus ? 1 : 0) || (a.at||0)-(b.at||0); });
  return all[0] || null;
}
/* Over: ended by the admins, or the clock ran out. The server stops sending the challenges'
   text, hints, files and written answers then; the page stops showing them the same second. */
function eventOver(){
  return !!(S.config && (S.config.ended || (S.config.endsAt && serverNow() >= S.config.endsAt)));
}
function eventState(){
  var now = serverNow();
  if(S.config.ended) return {k:"closed", label:"Final results", ended:true};
  if(!S.config.open) return {k:"closed", label:"Submissions closed"};
  if(S.config.endsAt && now >= S.config.endsAt) return {k:"closed", label:"Event ended"};
  if(S.config.waiting) return {k:"soon", label:"Waiting to start", waiting:true};
  if(S.config.startsAt && now < S.config.startsAt) return {k:"soon", label:"Starts soon"};
  if(S.config.freeze) return {k:"frozen", label:"Board frozen"};
  return {k:"live", label:"Live"};
}
/* The team's own score card: its live points, where it stands, how much of the board it has,
   and how accurate its guesses have been. Accuracy is correct over every flag it has tried;
   with nothing tried yet it reads 100%. Points and completion are the team's own live figures,
   so they keep moving while the shared board is frozen; `rank`/`frozenPoints` come from the
   standings a team is allowed to see, which stop at the freeze. */
function scoreCard(){
  if(!S.myTeam) return null;
  var my = mySolves(), solved = my.length, total = visibleChallenges().length;
  var tries = solved + (Number(S.myWrong) || 0);
  var liveAdj = S.adjustments.reduce(function(a,x){ return a + (x.teamId === S.myTeam.id ? Number(x.points)||0 : 0); }, 0);
  var points = my.reduce(function(a,s){ return a + (Number(s.points)||0); }, 0) + liveAdj;
  var row = myStanding();
  return {
    points: points, solved: solved, total: total,
    accuracy: tries ? solved / tries : 1,
    completion: total ? solved / total : 0,
    rank: row ? row.rank : null, teams: S.teams.length,
    frozen: !!S.config.freeze, frozenPoints: row ? row.points : points, tries: tries
  };
}
function pct(x){ return Math.round((Number(x)||0) * 100) + "%"; }
/* How long until the event ends (ms), or 0 when there is no end set or it has passed. */
function endsIn(){
  var e = Number(S.config.endsAt) || 0;
  if(!e) return 0;
  return Math.max(0, e - serverNow());
}

/* ---------------- announcements ----------------
   A note the organiser posts is a message to the whole room. When a new one lands it is
   thrown up large over every screen (team, dashboard and admin) so nobody misses it, clears
   itself after five seconds, and then lives on in the notes strip at the top of each view.
   seenNote holds the id of the newest one this device has already shown, so each note pops
   once and old ones never pop again when a device signs in. */
var announceTimer = null, announceWired = false;
document.addEventListener("keydown", function(e){
  var ov = $("announce");
  if(e.key === "Escape" && ov && !ov.hidden) hideAnnounce();
});
function maybeAnnounce(){
  var newest = (S.notes && S.notes.length) ? S.notes[0] : null;
  var id = newest ? Number(newest.id) || 0 : 0;
  // First load: do not pop what was already there. With nothing there yet, the first note
  // ever posted is news, so that counts as having seen note 0.
  if(S.seenNote === null){ S.seenNote = id; return; }
  if(newest && id > S.seenNote){
    S.seenNote = id;
    // A tab in the background keeps it until someone looks, so five seconds are not wasted on nobody.
    if(document.hidden) announceLater = newest; else flashAnnounce(newest);
  }
}
var announceLater = null;
document.addEventListener("visibilitychange", function(){
  if(!document.hidden && announceLater && S.role){ var n = announceLater; announceLater = null; flashAnnounce(n); }
});
function wireAnnounce(){
  if(announceWired) return;
  var ov = $("announce"); if(!ov) return;
  announceWired = true;
  ov.addEventListener("click", hideAnnounce);
  var x = $("announceClose"); if(x) x.addEventListener("click", function(e){ e.stopPropagation(); hideAnnounce(); });
}
function flashAnnounce(note){
  wireAnnounce();
  var ov = $("announce"); if(!ov) return;
  var body = $("announceBody"); if(body) body.textContent = String(note.body || "");
  ov.hidden = false;
  void ov.offsetWidth;            // let the browser see hidden removed before the transition
  ov.classList.add("show");
  if(announceTimer) clearTimeout(announceTimer);
  announceTimer = setTimeout(hideAnnounce, 5000);
}
function hideAnnounce(){
  var ov = $("announce"); if(!ov) return;
  ov.classList.remove("show");
  if(announceTimer){ clearTimeout(announceTimer); announceTimer = null; }
  setTimeout(function(){ var o = $("announce"); if(o && !o.classList.contains("show")) o.hidden = true; }, 350);
}

/* ---------------- challenges: the options a challenge can carry ----------------
   Every field here is optional on the wire. A challenge with none of them is a title, some
   text and a flag box, exactly as before.
     c.requires   id of a challenge that must be solved first. c.open === 1 once this team has.
     c.hints      [{id, cost}]; the text of an opened hint is in S.myHints[id]
     c.links      [{label, url}], https only
     c.files      [{id, name, size}]; fetch one with downloadFile(id)
     c.maxAttempts  wrong guesses allowed in total (0 = no limit); used so far: S.myAttempts[c.id]
     c.dynamic    1 when the value falls as more teams solve it. c.points is what it is worth now.
     c.difficulty, c.author, c.sort   labels and order */
function chalLocked(c){ return !!(c && c.requires && !c.open); }
function hintSpent(chalId){ return Number(S.mySpent[chalId]) || 0; }
/* What solving it now would add to this team's score: its value less the hints the team opened. */
function worthToMe(c){ return Math.max(0, (Number(c.points)||0) - hintSpent(c.id)); }
function guessesLeft(c){
  // A guess limit counts wrong flags. A one-click or hand-marked challenge has no flag to
  // guess, and the server takes those before it looks at the limit, so none applies, even
  // to a challenge that was a flag challenge when the team used its guesses up.
  if(Number(c.click) === 1 || Number(c.review) === 1) return Infinity;
  var cap = Number(c.maxAttempts) || 0;
  return cap > 0 ? Math.max(0, cap - (Number(S.myAttempts[c.id]) || 0)) : Infinity;
}
/* Categories in A to Z order, except that an introduction (or warm-up) category always
   comes first: it is where a team starts, so it is the first tab and the first lights. */
var FIRST_CATEGORIES = ["introduction", "intro", "warm-up", "warm up", "warmup"];
function categoryCompare(a, b){
  var x = String(a || ""), y = String(b || "");
  var fx = FIRST_CATEGORIES.indexOf(x.trim().toLowerCase()), fy = FIRST_CATEGORIES.indexOf(y.trim().toLowerCase());
  if(fx < 0) fx = FIRST_CATEGORIES.length;
  if(fy < 0) fy = FIRST_CATEGORIES.length;
  return (fx - fy) || x.localeCompare(y);
}
/* Category by category, then the organiser's order, then cheapest first. */
function sortChallenges(list){
  return list.slice().sort(function(a,b){
    return categoryCompare(a.category, b.category)
      || (Number(a.sort)||0) - (Number(b.sort)||0)
      || (Number(a.points)||0) - (Number(b.points)||0)
      || String(a.title||"").localeCompare(String(b.title||""));
  });
}
/* A team opens a hint. Resolves to the server's reply: {ok:true, id, body, cost} or
   {ok:false, reason}. On success the new state is already applied and drawn. */
async function openHint(hintId){
  var res = null, code = S.code;
  try{ res = await apiPost("/hint", {code: code, hintId: hintId}, {"x-token": S.token || ""}); }
  catch(e){ return {ok:false, reason:"Could not reach the server. Try again."}; }
  // Left, or signed in as another team, while it was in the air: that team's board is not this one.
  if(S.code !== code) return {ok:false, gone:true, reason:""};
  var d = res.data || {};
  if(res.status === 403 && !d.reason) d.reason = CODE_GONE;
  if(d.ok && d.state){ applyState(d.state); lastSig = stateSig(); render(); }
  return d.ok ? d : {ok:false, reason: d.reason || ("That did not work (HTTP " + res.status + ").")};
}
/* Fetch an attachment and hand it to the browser as a download. It arrives as base64 inside
   JSON and becomes a file only here, so nothing the server sends can be opened as a page.
   Throws an Error whose message can be shown as it is. */
async function downloadFile(id){
  var headers = S.role === "admin" ? {"x-admin-key": S.code || "", "x-token": S.token || ""}
                                   : {"x-code": S.code || "", "x-token": S.token || ""};
  var d = await apiGet("/file/" + encodeURIComponent(id), headers);
  var bin = atob(d.data || ""), bytes = new Uint8Array(bin.length);
  for(var i=0;i<bin.length;i++) bytes[i] = bin.charCodeAt(i);
  var url = URL.createObjectURL(new Blob([bytes], {type:"application/octet-stream"}));
  var a = document.createElement("a");
  a.href = url; a.download = d.name || "file"; a.rel = "noopener"; a.hidden = true;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function(){ URL.revokeObjectURL(url); }, 30000);
}
/* A file the organiser picked, as base64 text for /admin/file/add. */
function fileToBase64(file){
  return new Promise(function(resolve, reject){
    var fr = new FileReader();
    fr.onload = function(){ var s = String(fr.result || ""), i = s.indexOf(","); resolve(i < 0 ? "" : s.slice(i+1)); };
    fr.onerror = function(){ reject(new Error("That file could not be read.")); };
    fr.readAsDataURL(file);
  });
}

/* ---------------- header ---------------- */
/* The role label is built from spans so the stylesheet can set the word and the name
   differently. Its text still reads "Team: Null Pointers", "Admin" or "Dashboard". */
function setRole(el, word, name){
  var text = name === undefined ? word : word + ": " + name;
  if(el.textContent === text) return;   // the header redraws every second; only touch this on a change
  el.textContent = "";
  var k = document.createElement("span"); k.className = "role-k"; k.textContent = word;
  el.appendChild(k);
  if(name === undefined){ el.removeAttribute("title"); return; }
  var sep = document.createElement("span"); sep.className = "role-sep"; sep.textContent = ": ";
  var v = document.createElement("span"); v.className = "role-v"; v.textContent = name;
  el.appendChild(sep); el.appendChild(v);
  el.title = name;   // a long name is cut short in the bar
}
function renderHeader(){
  var signedIn = !!S.role, tp = $("teamPill");
  // The stylesheets key off these: body.in is any accepted code, data-role says which kind.
  document.body.classList.toggle("in", signedIn);
  document.body.setAttribute("data-role", S.role || "none");
  $("statusPill").hidden = !signedIn;
  $("projBtn").hidden = !signedIn;
  $("leaveBtn").hidden = !signedIn;
  tp.hidden = !signedIn;
  if(!signedIn){
    $("evName").textContent = "The Final Cut";
    $("evSub").textContent = "Enter your code to get in.";
    $("clock").textContent = "";
    tp.textContent = ""; tp.removeAttribute("title");
    return;
  }
  if(S.role === "team") setRole(tp, "Team", S.myTeam ? S.myTeam.name : "");
  else setRole(tp, S.role === "admin" ? "Admin" : "Dashboard");
  $("evName").textContent = S.config.name || "The Final Cut";
  if(S.lastError){
    $("evSub").textContent = "Cannot reach the scoreboard right now. Retrying.";
    $("statusPill").className = "pill closed";
    $("statusText").textContent = "Offline";
    $("clock").textContent = "";
    return;
  }
  if(!S.loaded){
    $("evSub").textContent = "Loading the scoreboard…";
    $("statusPill").className = "pill loading";
    $("statusText").textContent = "Loading";
    $("clock").textContent = "";
    return;
  }
  var st = eventState(), bits = [];
  if(S.config.subtitle) bits.push(S.config.subtitle);
  bits.push(S.teams.length + (S.teams.length===1?" team":" teams"));
  var vis = visibleChallenges().length;
  bits.push(vis + (vis===1?" challenge":" challenges"));
  $("evSub").textContent = bits.join("  ·  ");

  $("statusPill").className = "pill " + st.k;
  $("statusText").textContent = st.label;
  $("clock").textContent = st.k === "soon" ? (st.waiting ? "" : "starts in " + fmtLeft(S.config.startsAt - serverNow()))
    : (S.config.endsAt && st.k !== "closed") ? fmtLeft(S.config.endsAt - serverNow()) + " left" : "";
}

/* ---------------- inline editors ----------------
   An editor is a row that appears under the thing being changed. Which ones are open
   lives in S.open, so a redraw caused by somebody else's solve puts them straight back,
   and the draft restore in render() puts the half-typed text back inside them. */
function mkBtn(cls, text){
  var b = document.createElement("button"); b.className = cls; b.type = "button"; b.textContent = text;
  return b;
}
/* A button that has to be pressed twice before it does something that cannot be undone. */
function armed(btn, label, confirmText, fn){
  btn.addEventListener("click", async function(){
    if(btn.dataset.armed !== "1"){
      btn.dataset.armed = "1"; btn.textContent = confirmText;
      setTimeout(function(){ btn.dataset.armed = "0"; btn.textContent = label; }, 3500);
      return;
    }
    btn.disabled = true;
    try{ await fn(); }catch(e){}
    btn.disabled = false; btn.dataset.armed = "0"; btn.textContent = label;
  });
}
function openEditor(key){ S.open[key] = true; S.focusNext = "ed-" + key; render(); }
function closeEditor(key){ delete S.open[key]; render(); pull(); }
function editorRow(key, o){
  var box = document.createElement("div"); box.className = "lrow editor";
  var inp = document.createElement("input");
  inp.type = "text"; inp.id = "ed-" + key; inp.dataset.draft = "1";
  inp.value = o.value || ""; inp.placeholder = o.label; inp.setAttribute("aria-label", o.label);
  inp.autocomplete = "off"; inp.spellcheck = false;
  if(o.max) inp.maxLength = o.max;
  if(o.mono){ inp.style.fontFamily = "var(--font-mono)"; inp.style.textTransform = "uppercase"; }
  var ok = mkBtn("go", "Save"), no = mkBtn("ghost", "Cancel");
  var msg = document.createElement("div"); msg.className = "msg err";
  async function go(){
    var v = inp.value.trim();
    if(!v) return;
    ok.disabled = true; ok.textContent = "Saving…";
    var err = null;
    try{ err = await o.save(v); }catch(e){ err = "Could not reach the server. Try again."; }
    if(err){ msg.textContent = err; ok.disabled = false; ok.textContent = "Save"; return; }
    closeEditor(key);
  }
  ok.addEventListener("click", go);
  no.addEventListener("click", function(){ closeEditor(key); });
  inp.addEventListener("keydown", function(e){
    if(e.key === "Enter"){ e.preventDefault(); go(); }
    if(e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); closeEditor(key); }
  });
  box.appendChild(inp); box.appendChild(ok); box.appendChild(no); box.appendChild(msg);
  return box;
}
