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
  mine:null,       // this team's own solves while the board is frozen (the server sends them then)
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
  enterMsg:""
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
    S.challenges.map(function(c){ return [c.id,c.title,c.category,c.points,c.visible,c.click?1:0,c.flag||"",c.ignoreCase,c.description||""].join(":"); }).join(","),
    S.mine ? S.mine.map(function(x){ return x.chalId+":"+x.at+":"+x.points; }).sort().join(",") : "-",
    JSON.stringify(S.config),
    S.attempts.length + ":" + (S.attempts[0] ? S.attempts[0].at : 0),
    S.lastError || "",
    S.loaded ? "1" : "0",
    S.myTeam ? S.myTeam.id + ":" + S.myTeam.name : "-"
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
function nPoints(n){ n = Number(n)||0; return n + (n === 1 ? " point" : " points"); }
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
  S.admins = []; S.level = "admin";
  S.loaded = false; S.lastError = null; S.msgs = {}; S.open = {}; S.focusNext = null;
  S.enterMsg = why || "";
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
    s.src = "scene.js"; s.async = true;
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
async function apiPost(path, data, headers){
  var h = {"content-type":"application/json"};
  if(headers) for(var k in headers) h[k] = headers[k];
  var r = await fetch(API + path, {method:"POST", headers:h, credentials:"same-origin", body: JSON.stringify(data || {})});
  var d = null;
  try { d = await r.json(); } catch (e) { d = null; }
  return {status: r.status, ok: r.ok, data: d || {}};
}
async function adminPost(path, data){
  var res = await apiPost(path, data, {"x-admin-key": S.code || "", "x-token": S.token || ""});
  if(res.status === 401) signOut("The admin code was not accepted. Enter it again.");
  return res;
}
var CODE_GONE = "That code is no longer valid. Ask your teacher for the new one.";

function applyState(d){
  if(!d) return;
  S.config = d.config || {};
  S.teams = d.teams || [];
  S.dashboards = d.dashboards || [];
  S.admins = d.admins || [];
  S.level = d.level || "admin";
  S.challenges = d.challenges || [];
  S.solves = d.solves || [];
  S.mine = Array.isArray(d.mine) ? d.mine : null;
  if(d.attempts) S.attempts = d.attempts;
  if(d.me && d.me.kind === "team" && S.myTeam && (d.me.name !== S.myTeam.name || d.me.id !== S.myTeam.id)){
    S.myTeam = {id: d.me.id, name: d.me.name}; saveSession();
  }
  if(d.me && d.me.kind === "dashboard" && d.me.name !== S.dashName){ S.dashName = d.me.name; saveSession(); }
  S.loaded = true;
}

var pulling = false;
async function pull(){
  if(pulling || !S.role) return;
  pulling = true;
  var role = S.role, code = S.code, d = null, fail = null;
  try{
    d = role === "admin" ? await apiGet("/admin/state", {"x-admin-key": code, "x-token": S.token || ""})
                         : await apiGet("/state", {"x-code": code, "x-token": S.token || ""});
  }catch(e){ fail = e; }
  pulling = false;
  if(S.role !== role || S.code !== code) return;   // left, or changed code, while this was in the air
  if(fail){
    if(fail.status === 401 || fail.status === 403){
      signOut(role === "admin" ? "The admin code was not accepted. Enter it again." : CODE_GONE);
      return;
    }
    S.lastError = fail.message || "could not reach the scoreboard";
  } else {
    applyState(d);
    S.lastError = null;
  }
  var sig = stateSig();
  if(sig !== lastSig){ lastSig = sig; render(); }
}

/* ---------------- time ---------------- */
function fmtTime(ms){ return new Date(ms).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"}); }
function fmtAgo(ms){
  if(!ms) return "—";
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

// The server already applied the freeze cut to the public feed, so these are the solves to show.
function standings(){
  var rows = S.teams.map(function(t){
    var mine = S.solves.filter(function(s){ return s.teamId===t.id; });
    var points = mine.reduce(function(a,s){ return a + (Number(s.points)||0); }, 0);
    var last = mine.reduce(function(a,s){ return Math.max(a, s.at||0); }, 0);
    return {team:t, points:points, solves:mine.length, last:last, list:mine};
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
function firstBloodFor(chalId){
  var all = S.solves.filter(function(s){ return s.chalId===chalId; })
                    .sort(function(a,b){ return (a.at||0)-(b.at||0); });
  return all[0] || null;
}
function eventState(){
  if(!S.config.open) return {k:"closed", label:"Submissions closed"};
  if(S.config.endsAt && Date.now() > S.config.endsAt) return {k:"closed", label:"Event ended"};
  if(S.config.freeze) return {k:"frozen", label:"Board frozen"};
  return {k:"live", label:"Live"};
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
    $("evName").textContent = "South CTA CTF";
    $("evSub").textContent = "Enter your code to get in.";
    $("clock").textContent = "";
    tp.textContent = ""; tp.removeAttribute("title");
    return;
  }
  if(S.role === "team") setRole(tp, "Team", S.myTeam ? S.myTeam.name : "");
  else setRole(tp, S.role === "admin" ? "Admin" : "Dashboard");
  $("evName").textContent = S.config.name || "South CTA CTF";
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
  $("clock").textContent = (S.config.endsAt && st.k !== "closed")
    ? fmtLeft(S.config.endsAt - Date.now()) + " left" : "";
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
