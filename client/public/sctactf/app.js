"use strict";

/* One box, three kinds of code:
     team       a join code for a team's devices: the board, the challenges, flag submission
     dashboard  view only: the big leaderboard for a projector or whiteboard
     admin      the organiser: every code, every flag, every setting
   The server decides which kind a code is. Nothing is shown until a code is accepted. */

var API = "/api/sctactf";
var LS_SESSION = "sctactf.session.v2";  // a team or dashboard code: survives a reload on that device
var SS_ADMIN = "sctactf.adminkey.v1";   // the admin code: gone when the tab closes
var TEAM_COLORS = ["#2a4fd6","#0f9b6c","#c2410c","#8b36c9","#0d8ab5","#b8860b","#c0366b","#4b6b1f","#6d4ac4","#a3471b","#1f7a7a","#8c2f4a"];
var DASH_COLORS = ["#7d97ff","#4cc98b","#ff9a5c","#c78bff","#4cc3e8","#e6c14a","#ff7fae","#a5cf5a","#a995ff","#f0a070","#5fd1d1","#f08aa5"];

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
    S.solves.map(function(x){ return x.teamId+":"+x.chalId+":"+x.at; }).sort().join(","),
    S.teams.map(function(t){ return t.id+":"+t.name+":"+(t.code||""); }).join(","),
    S.dashboards.map(function(d){ return d.id+":"+d.name+":"+(d.code||""); }).join(","),
    S.level + S.admins.map(function(a){ return a.id+":"+a.name+":"+(a.code||"")+":"+(a.super||0); }).join(","),
    S.challenges.map(function(c){ return [c.id,c.title,c.category,c.points,c.visible,c.click?1:0,c.flag||"",c.ignoreCase,c.description||""].join(":"); }).join(","),
    S.mine ? S.mine.map(function(x){ return x.chalId+":"+x.at; }).sort().join(",") : "-",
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
  var pal = S.role === "dashboard" ? DASH_COLORS : TEAM_COLORS;
  return pal[(i<0?0:i) % pal.length];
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
function renderHeader(){
  var signedIn = !!S.role, tp = $("teamPill");
  $("statusPill").hidden = !signedIn;
  $("projBtn").hidden = !signedIn;
  $("leaveBtn").hidden = !signedIn;
  tp.hidden = !signedIn;
  if(!signedIn){
    $("evName").textContent = "South CTA CTF";
    $("evSub").textContent = "Enter your code to get in.";
    $("clock").textContent = "";
    return;
  }
  tp.textContent = S.role === "team" ? "Team: " + (S.myTeam ? S.myTeam.name : "") : S.role === "admin" ? "Admin" : "Dashboard";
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
    $("statusPill").className = "pill live";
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

/* ---------------- scoreboard ---------------- */
function renderBoard(){
  var rows = standings(), banner = $("boardBanner"), d;
  banner.textContent = "";
  if(S.lastError){
    d = document.createElement("div"); d.className = "banner bad";
    d.textContent = "Cannot reach the scoreboard: " + S.lastError + ". It will reconnect on its own.";
    banner.appendChild(d);
  } else if(S.config.freeze && !(S.role === "admin")){
    d = document.createElement("div"); d.className = "banner";
    d.textContent = "The board is frozen. Teams are still scoring, but these standings are from "
      + (S.config.frozenAt ? fmtTime(S.config.frozenAt) : "the freeze") + ".";
    banner.appendChild(d);
  } else if(S.config.freeze && (S.role === "admin")){
    d = document.createElement("div"); d.className = "banner";
    d.textContent = "Board frozen for everyone else. You are seeing the real, live standings.";
    banner.appendChild(d);
  }

  var pod = $("podium");
  pod.textContent = "";
  var medals = [["First","var(--gold)"],["Second","var(--silver)"],["Third","var(--bronze)"]];
  rows.slice(0,3).forEach(function(r,i){
    if(r.points === 0) return;
    var el = document.createElement("div");
    el.className = "pod";
    el.style.setProperty("--medal", medals[i][1]);
    var p = document.createElement("div"); p.className="place"; p.textContent = medals[i][0];
    var n = document.createElement("div"); n.className="nm"; n.textContent = r.team.name;
    var v = document.createElement("div"); v.className="pts"; v.textContent = r.points;
    var m = document.createElement("div"); m.className="meta";
    m.textContent = r.solves + (r.solves===1?" solve":" solves") + (r.last ? "  ·  last " + fmtAgo(r.last) : "");
    el.appendChild(p); el.appendChild(n); el.appendChild(v); el.appendChild(m);
    pod.appendChild(el);
  });
  pod.hidden = pod.children.length === 0;

  var body = $("boardBody");
  body.textContent = "";
  $("boardEmpty").hidden = !S.loaded || rows.length > 0;
  var totalPts = visibleChallenges().reduce(function(a,c){ return a+(Number(c.points)||0); }, 0);
  $("boardNote").textContent = totalPts ? totalPts + " points on the table" : "";

  rows.forEach(function(r){
    var tr = document.createElement("tr");

    var tdR = document.createElement("td");
    tdR.className = "rank" + (r.rank<=3 && r.points>0 ? " r"+r.rank : "");
    tdR.textContent = r.rank;
    tr.appendChild(tdR);

    var tdN = document.createElement("td");
    var wrapN = document.createElement("div"); wrapN.className = "tname";
    var sw = document.createElement("span"); sw.className="swatch"; sw.style.background = teamColor(r.team.id);
    var nm = document.createElement("span"); nm.textContent = r.team.name;
    wrapN.appendChild(sw); wrapN.appendChild(nm);
    if(r.team.id === myTeamId()){
      var y = document.createElement("span"); y.className="you"; y.textContent="You"; wrapN.appendChild(y);
    }
    tdN.appendChild(wrapN);
    if(r.list.length){
      var chips = document.createElement("div"); chips.className="chips";
      r.list.slice().sort(function(a,b){ return (a.at||0)-(b.at||0); }).forEach(function(s){
        var c = chalById(s.chalId); if(!c) return;
        var fb = firstBloodFor(s.chalId);
        var isFirst = !!(fb && fb.teamId===r.team.id);
        var ch = document.createElement("span");
        ch.className = "chip" + (isFirst ? " first" : "");
        ch.textContent = c.title;
        if(isFirst) ch.title = "First team to solve this";
        chips.appendChild(ch);
      });
      tdN.appendChild(chips);
    }
    tr.appendChild(tdN);

    var tdS = document.createElement("td"); tdS.className="num"; tdS.textContent = r.solves; tr.appendChild(tdS);
    var tdP = document.createElement("td"); tdP.className="pts"; tdP.textContent = r.points; tr.appendChild(tdP);
    var tdL = document.createElement("td"); tdL.className="num"; tdL.textContent = r.last ? fmtAgo(r.last) : "—"; tr.appendChild(tdL);

    body.appendChild(tr);
  });

  renderChart(rows, $("chartCard"), $("chart"), $("chartNote"));
}

function renderChart(rows, card, svg, note){
  var list = S.solves.slice().sort(function(a,b){ return (a.at||0)-(b.at||0); });
  if(list.length < 2){ card.hidden = true; return; }

  var top = rows.filter(function(r){ return r.points > 0; }).slice(0, 6);
  if(!top.length){ card.hidden = true; return; }
  card.hidden = false;

  var W = 860, H = 230, padL = 46, padR = 100, padT = 14, padB = 26;
  var t0 = list[0].at, t1 = Math.max(list[list.length-1].at, Date.now());
  var span = Math.max(1, t1 - t0);
  var maxY = Math.max.apply(null, top.map(function(r){ return r.points; }).concat([1]));

  function x(t){ return padL + (t - t0) / span * (W - padL - padR); }
  function y(v){ return H - padB - (v / maxY) * (H - padT - padB); }

  var ns = "http://www.w3.org/2000/svg";
  svg.textContent = "";
  function mk(n, attrs){ var e = document.createElementNS(ns, n); for(var k in attrs) e.setAttribute(k, attrs[k]); return e; }

  var steps = 4, i;
  for(i = 0; i <= steps; i++){
    var v = Math.round(maxY * i / steps);
    svg.appendChild(mk("line", {"class":"grid", x1:padL, x2:W-padR, y1:y(v), y2:y(v)}));
    var lb = mk("text", {"class":"axis", x:padL-8, y:y(v)+4, "text-anchor":"end"});
    lb.textContent = v; svg.appendChild(lb);
  }
  var lt = mk("text", {"class":"axis", x:padL, y:H-7}); lt.textContent = fmtTime(t0); svg.appendChild(lt);
  var rt = mk("text", {"class":"axis", x:W-padR, y:H-7, "text-anchor":"end"}); rt.textContent = fmtTime(t1); svg.appendChild(rt);

  var labs = [];
  top.forEach(function(r){
    var col = teamColor(r.team.id);
    var mine = list.filter(function(s){ return s.teamId === r.team.id; });
    var run = 0, pts = [[t0, 0]];
    mine.forEach(function(s){
      var add = Number(s.points)||0;
      pts.push([s.at, run]);
      run += add;
      pts.push([s.at, run]);
    });
    pts.push([t1, run]);
    var d = pts.map(function(p, idx){ return (idx?"L":"M") + x(p[0]).toFixed(1) + " " + y(p[1]).toFixed(1); }).join(" ");
    svg.appendChild(mk("path", {"class":"line", d:d, stroke:col}));
    svg.appendChild(mk("circle", {cx:x(t1), cy:y(run), r:3.5, fill:col}));
    var lab = mk("text", {"class":"endlabel", x:x(t1)+8, fill:col});
    lab.textContent = r.team.name.length > 13 ? r.team.name.slice(0,12)+"…" : r.team.name;
    labs.push({el:lab, y:y(run)+4});
  });
  // Teams level on points would print their names on top of each other, so spread them out.
  labs.sort(function(a,b){ return a.y - b.y; });
  for(i = 1; i < labs.length; i++) if(labs[i].y - labs[i-1].y < 13) labs[i].y = labs[i-1].y + 13;
  var over = labs.length ? labs[labs.length-1].y - (H - padB + 4) : 0;
  labs.forEach(function(l){ l.el.setAttribute("y", (l.y - Math.max(0, over)).toFixed(1)); svg.appendChild(l.el); });

  if(note) note.textContent = top.length + (top.length===1?" team scoring":" teams scoring");
}

/* ---------------- dashboard: the big leaderboard ---------------- */
var dashRows = {};    // team id -> row element, kept between redraws so a row can slide to its new place
var dashPoints = {};  // team id -> points at the last redraw, so a row that just scored can flash

function renderDashClock(){
  var st = eventState();
  $("dashPill").className = "pill " + (S.lastError ? "closed" : S.loaded ? st.k : "live");
  $("dashPillText").textContent = S.lastError ? "Offline" : S.loaded ? st.label : "Loading";
  var counting = !!(S.loaded && S.config.endsAt && st.k !== "closed");
  $("dashClock").textContent = counting ? fmtLeft(S.config.endsAt - Date.now()) : fmtTime(Date.now());
  $("dashClockNote").textContent = counting ? "left" : "";
}

function renderDash(){
  $("dashName").textContent = S.config.name || "South CTA CTF";
  var sub = [];
  if(S.config.subtitle) sub.push(S.config.subtitle);
  if(S.lastError) sub.push("Reconnecting…");
  else if(S.config.freeze) sub.push("Board frozen" + (S.config.frozenAt ? " at " + fmtTime(S.config.frozenAt) : ""));
  $("dashSub").textContent = sub.join("  ·  ");
  renderDashClock();

  var rows = standings(), host = $("dashRows");
  var max = rows.reduce(function(a,r){ return Math.max(a, r.points); }, 0);
  // Past eight teams the rows shrink so the whole table still fits one screen.
  host.style.setProperty("--k", String(Math.max(0.5, Math.min(1, 8 / Math.max(1, rows.length)))));
  $("dashEmpty").hidden = !S.loaded || rows.length > 0;

  var before = {}, keep = {};
  Object.keys(dashRows).forEach(function(id){ before[id] = dashRows[id].getBoundingClientRect().top; });

  rows.forEach(function(r){
    var id = r.team.id, el = dashRows[id];
    if(!el){
      el = document.createElement("div");
      ["bar","rk","mid","pt"].forEach(function(c){ var x = document.createElement("div"); x.className = c; el.appendChild(x); });
      var nm = document.createElement("div"); nm.className = "nm";
      var meta = document.createElement("div"); meta.className = "meta";
      el.children[2].appendChild(nm); el.children[2].appendChild(meta);
      dashRows[id] = el;
    }
    keep[id] = true;
    var scored = dashPoints[id] !== undefined && r.points > dashPoints[id];
    dashPoints[id] = r.points;
    el.className = "drow" + (r.points > 0 && r.rank <= 3 ? " r" + r.rank : "");
    el.style.setProperty("--c", teamColor(id));
    el.children[0].style.width = (max > 0 ? Math.round(r.points / max * 100) : 0) + "%";
    el.children[1].textContent = r.rank;
    el.children[2].children[0].textContent = r.team.name;
    el.children[2].children[1].textContent = r.solves + (r.solves===1?" solve":" solves") + (r.last ? "  ·  last " + fmtAgo(r.last) : "");
    el.children[3].textContent = r.points;
    host.appendChild(el);   // appending a row that is already there moves it: this is the reorder
    if(scored){ void el.offsetWidth; el.classList.add("bump"); }
  });
  Object.keys(dashRows).forEach(function(id){
    if(!keep[id]){ dashRows[id].remove(); delete dashRows[id]; delete dashPoints[id]; }
  });

  // Each row starts where it was and slides to where it now belongs.
  rows.forEach(function(r){
    var el = dashRows[r.team.id], was = before[r.team.id];
    if(was === undefined) return;
    var dy = was - el.getBoundingClientRect().top;
    if(!dy) return;
    el.style.transition = "none";
    el.style.transform = "translateY(" + dy + "px)";
    void el.offsetWidth;
    el.style.transition = "";
    el.style.transform = "";
  });

  var feed = $("dashFeed");
  feed.textContent = "";
  var latest = S.solves.slice().sort(function(a,b){ return (b.at||0)-(a.at||0); }).slice(0, 7);
  if(!latest.length){
    var none = document.createElement("div"); none.className = "none";
    none.textContent = S.loaded ? "No solves yet. First blood is still up for grabs." : "";
    feed.appendChild(none);
  }
  latest.forEach(function(s){
    var t = teamById(s.teamId), c = chalById(s.chalId);
    if(!t) return;
    var fb = firstBloodFor(s.chalId);
    var item = document.createElement("div"); item.className = "fitem";
    var sw = document.createElement("span"); sw.className = "swatch"; sw.style.background = teamColor(t.id);
    var txt = document.createElement("div"); txt.className = "txt";
    var who = document.createElement("span"); who.className = "who"; who.textContent = t.name;
    var what = document.createElement("span"); what.className = "what"; what.textContent = " solved " + (c ? c.title : "a challenge");
    var when = document.createElement("span"); when.className = "when";
    when.textContent = fmtAgo(s.at) + (fb && fb.teamId === s.teamId && fb.at === s.at ? "  ·  first blood" : "");
    txt.appendChild(who); txt.appendChild(what); txt.appendChild(when);
    var plus = document.createElement("span"); plus.className = "plus"; plus.textContent = "+" + (Number(s.points)||0);
    item.appendChild(sw); item.appendChild(txt); item.appendChild(plus);
    feed.appendChild(item);
  });

  renderChart(rows, $("dashChartCard"), $("dashChart"), null);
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


/* ---------------- challenges (teams only) ---------------- */
function renderPlay(){
  var banner = $("playBanner");
  banner.textContent = "";
  var st = eventState();
  if(S.loaded && st.k === "closed"){
    var d = document.createElement("div"); d.className = "banner bad";
    d.textContent = !S.config.open
      ? "Submissions are closed. Your teacher can reopen them."
      : "The event has ended. Flags are no longer accepted.";
    banner.appendChild(d);
  }
  if(S.myTeam){
    var bar = document.createElement("div"); bar.className = "lrow no-proj";
    var g = document.createElement("div"); g.className = "grow";
    var n = document.createElement("div"); n.className = "nm"; n.textContent = "Playing as " + S.myTeam.name;
    var myS = mySolves();
    var sm = document.createElement("div"); sm.className = "sm";
    sm.textContent = nSolvesText(myS.length) + "  ·  "
      + nPoints(myS.reduce(function(a,x){ return a+(Number(x.points)||0); }, 0));
    g.appendChild(n); g.appendChild(sm);
    bar.appendChild(g);
    if(S.config.renames !== 0 && !S.open.me){
      var rn = mkBtn("ghost", "Rename team");
      rn.addEventListener("click", function(){ openEditor("me"); });
      bar.appendChild(rn);
    }
    banner.appendChild(bar);
    if(S.open.me && S.config.renames !== 0){
      banner.appendChild(editorRow("me", {label:"New team name", value:S.myTeam.name, max:60, save: async function(v){
        var res = await apiPost("/team/rename", {code: S.code, name: v}, {"x-token": S.token || ""});
        if(res.status === 403){ signOut(CODE_GONE); return null; }
        if(res.data && res.data.ok){ S.myTeam.name = res.data.teamName; saveSession(); return null; }
        return (res.data && res.data.reason) ? res.data.reason : "Could not rename the team.";
      }}));
    }
  }

  var host = $("challengeList");
  host.textContent = "";
  var visible = visibleChallenges();
  if(!visible.length){
    var e = document.createElement("div"); e.className = "card";
    var b = document.createElement("div"); b.className = "empty";
    var strong = document.createElement("strong"); strong.textContent = S.loaded ? "No challenges yet" : "Loading…";
    b.appendChild(strong);
    if(S.loaded) b.appendChild(document.createTextNode("Your teacher has not published any challenges yet."));
    e.appendChild(b); host.appendChild(e);
    return;
  }

  var cats = [];
  visible.forEach(function(c){ var k = c.category || "Misc"; if(cats.indexOf(k) < 0) cats.push(k); });
  cats.sort(function(a,b){ return a.localeCompare(b); });

  cats.forEach(function(cat){
    var group = document.createElement("div"); group.className = "catgroup";
    var head = document.createElement("div"); head.className = "cathead";
    var h3 = document.createElement("h3"); h3.textContent = cat;
    var rule = document.createElement("div"); rule.className = "rule";
    head.appendChild(h3); head.appendChild(rule);
    group.appendChild(head);

    var grid = document.createElement("div"); grid.className = "grid-ch";
    visible.filter(function(c){ return (c.category||"Misc") === cat; })
      .sort(function(a,b){ return (Number(a.points)||0) - (Number(b.points)||0) || a.title.localeCompare(b.title); })
      .forEach(function(c){ grid.appendChild(challengeCard(c)); });
    group.appendChild(grid);
    host.appendChild(group);
  });
}

/* One request path for both kinds of challenge: a typed flag, or a one-click point. */
async function sendFlag(c, flag, btn, idleText, msg, inp){
  btn.disabled = true; btn.textContent = "Checking…";
  msg.className = "msg"; msg.textContent = "";
  function say(cls, text){ msg.className = cls; msg.textContent = text; S.msgs[c.id] = {cls:cls, text:text, at:Date.now()}; }
  try{
    var res = await apiPost("/submit", {code: S.code, challengeId: c.id, flag: flag}, {"x-token": S.token || ""});
    if(res.status === 403){ signOut(CODE_GONE); return; }
    if(res.data && res.data.ok){
      var p = Number(res.data.points)||0;
      say("msg ok", "Correct. +" + p + (p===1?" point.":" points."));
      if(inp) inp.value = "";
      if(res.data.state){ applyState(res.data.state); lastSig = stateSig(); render(); }
      else pull();
    } else {
      say("msg err", (res.data && res.data.reason) ? res.data.reason : ("Could not submit (HTTP " + res.status + ")."));
    }
  }catch(err){
    say("msg err", "Could not reach the server. Check your connection and try again.");
  }
  btn.disabled = false; btn.textContent = idleText;
}

function challengeCard(c){
  var mine = S.myTeam;
  var solvedByMe = !!(mine && mySolves().some(function(s){ return s.chalId===c.id; }));
  var solvers = S.solves.filter(function(s){ return s.chalId===c.id; });
  var fb = firstBloodFor(c.id);
  var pts = Number(c.points)||0;

  var el = document.createElement("div");
  el.className = "ch" + (solvedByMe ? " solved" : "");

  var top = document.createElement("div"); top.className="ch-top";
  var t = document.createElement("div"); t.className="ch-title"; t.textContent = c.title;
  var p = document.createElement("span"); p.className="ptbadge"; p.textContent = pts + (pts===1?" pt":" pts");
  top.appendChild(t); top.appendChild(p);
  el.appendChild(top);

  if(c.description){
    var dsc = document.createElement("div"); dsc.className="ch-desc"; dsc.textContent = c.description;
    el.appendChild(dsc);
  }

  var sv = document.createElement("div"); sv.className="ch-solvers";
  if(!solvers.length){ sv.textContent = "Unsolved"; }
  else {
    var fbTeam = fb ? teamById(fb.teamId) : null;
    sv.textContent = solvers.length + (solvers.length===1?" team solved it":" teams solved it")
      + (fbTeam ? "  ·  first: " + fbTeam.name : "");
  }
  el.appendChild(sv);

  if(solvedByMe){
    var okbar = document.createElement("div"); okbar.className="solvedbar";
    okbar.textContent = "Solved by your team";
    el.appendChild(okbar);
    return el;
  }
  if(!mine) return el;

  var msg = document.createElement("div"); msg.className="msg";
  msg.id = "msg-" + c.id;
  var kept = S.msgs[c.id];
  if(kept && Date.now() - kept.at < 12000){ msg.className = kept.cls; msg.textContent = kept.text; }
  else delete S.msgs[c.id];
  var closed = eventState().k === "closed";

  // A one-click challenge has no flag: pressing the button is the whole thing.
  if(c.click){
    var label = "Click here for " + pts + (pts===1?" point":" points");
    var hit = mkBtn("go big", label);
    hit.disabled = closed;
    hit.addEventListener("click", function(){ sendFlag(c, "", hit, label, msg, null); });
    el.appendChild(hit); el.appendChild(msg);
    return el;
  }

  var form = document.createElement("form"); form.className="submit-row";
  var inp = document.createElement("input");
  inp.type = "text"; inp.placeholder = "flag{…}"; inp.autocomplete = "off"; inp.spellcheck = false;
  inp.id = "flag-" + c.id;
  inp.setAttribute("aria-label", "Flag for " + c.title);
  var btn = document.createElement("button"); btn.className="go"; btn.type="submit"; btn.textContent="Submit";
  form.appendChild(inp); form.appendChild(btn);
  if(closed){ inp.disabled = true; btn.disabled = true; }

  form.addEventListener("submit", function(ev){
    ev.preventDefault();
    if(!inp.value.trim()) return;
    sendFlag(c, inp.value, btn, "Submit", msg, inp);
  });

  el.appendChild(form); el.appendChild(msg);
  return el;
}


/* ---------------- admin ---------------- */
function adminFailed(where, res){
  if(S.role !== "admin") return;
  var m = $("adminMsg");
  m.textContent = where + " failed: " + ((res && res.data && res.data.reason) ? res.data.reason : "unknown error");
  clearTimeout(adminFailed.timer);
  adminFailed.timer = setTimeout(function(){ m.textContent = ""; }, 7000);
}

/* A team and a dashboard are the same shape to the organiser: a name and a code. */
function codeRows(host, kind, item, sub){
  var row = document.createElement("div"); row.className = "lrow";
  if(kind === "team"){
    var sw = document.createElement("span"); sw.className = "swatch"; sw.style.background = teamColor(item.id);
    row.appendChild(sw);
  }
  var g = document.createElement("div"); g.className = "grow";
  var n = document.createElement("div"); n.className = "nm"; n.textContent = item.name;
  var sm = document.createElement("div"); sm.className = "sm"; sm.textContent = sub;
  g.appendChild(n); g.appendChild(sm);
  var code = document.createElement("code"); code.className = "codechip"; code.textContent = item.code || "";

  var acts = document.createElement("div"); acts.className = "inline-actions";
  var copy = mkBtn("ghost", "Copy code");
  copy.addEventListener("click", async function(){
    try{ await navigator.clipboard.writeText(item.code); copy.textContent = "Copied"; }
    catch(e){ copy.textContent = "Copy failed"; }
    setTimeout(function(){ copy.textContent = "Copy code"; }, 1400);
  });
  var kN = kind.charAt(0) + "n:" + item.id, kC = kind.charAt(0) + "c:" + item.id;
  var ren = mkBtn("ghost", "Rename");
  ren.addEventListener("click", function(){ openEditor(kN); });
  var setc = mkBtn("ghost", "Set code");
  setc.addEventListener("click", function(){ openEditor(kC); });
  var roll = mkBtn("ghost", "New code");
  armed(roll, "New code", "Replace the code?", async function(){
    var res = await adminPost("/admin/" + kind + "/code", {id: item.id});
    if(!res.data.ok) adminFailed("Replacing the code", res);
    await pull();
  });
  var del = mkBtn("ghost danger", "Delete");
  armed(del, "Delete", "Delete for good?", async function(){
    var res = await adminPost("/admin/" + kind + "/delete", {id: item.id});
    if(!res.data.ok) adminFailed("Deleting", res);
    await pull();
  });
  acts.appendChild(copy); acts.appendChild(ren); acts.appendChild(setc); acts.appendChild(roll); acts.appendChild(del);
  row.appendChild(g); row.appendChild(code); row.appendChild(acts);
  host.appendChild(row);

  if(S.open[kN]) host.appendChild(editorRow(kN, {label:"New name", value:item.name, max:60, save: async function(v){
    var res = await adminPost("/admin/" + kind + "/rename", {id: item.id, name: v});
    return res.data.ok ? null : (res.data.reason || "Could not rename.");
  }}));
  var isAdm = kind === "admin";
  if(S.open[kC]) host.appendChild(editorRow(kC, {label: isAdm ? "New code: 8 to 24 letters and digits" : "New code: 5 to 12 letters and digits", value:"", mono:true, max: isAdm ? 24 : 12, save: async function(v){
    var res = await adminPost("/admin/" + kind + "/code", {id: item.id, code: v});
    return res.data.ok ? null : (res.data.reason || "Could not set the code.");
  }}));
}

function challengeEditor(ch){
  var key = "ce:" + ch.id;
  var box = document.createElement("div"); box.className = "lrow editor";
  var grid = document.createElement("div"); grid.className = "formgrid";
  function field(suffix, label, el, wide){
    var f = document.createElement("div"); f.className = "field" + (wide ? " wide" : "");
    var l = document.createElement("label"); l.textContent = label;
    el.id = "ed-" + key + ":" + suffix; el.dataset.draft = "1"; l.htmlFor = el.id;
    f.appendChild(l); f.appendChild(el); grid.appendChild(f);
    return el;
  }
  function text(v){ var i = document.createElement("input"); i.type = "text"; i.value = v; i.autocomplete = "off"; i.spellcheck = false; return i; }
  function check(suffix, label, on){
    var line = document.createElement("div"); line.className = "checkline"; line.style.flex = "1 1 100%";
    var i = document.createElement("input"); i.type = "checkbox"; i.checked = on;
    i.id = "ed-" + key + ":" + suffix; i.dataset.draft = "1";
    var l = document.createElement("label"); l.htmlFor = i.id; l.textContent = label;
    line.appendChild(i); line.appendChild(l); box.appendChild(line);
    return i;
  }
  var title = field("t", "Title", text(ch.title || ""));
  var cat = field("c", "Category", text(ch.category || "")); cat.setAttribute("list", "catlist");
  var pts = document.createElement("input"); pts.type = "number"; pts.min = "0"; pts.step = "1"; pts.value = String(Number(ch.points)||0);
  field("p", "Points", pts);
  var desc = document.createElement("textarea"); desc.rows = 3; desc.value = ch.description || "";
  field("d", "Description", desc, true);
  var flag = field("f", "Flag", text(ch.flag || ""), true); flag.style.fontFamily = "var(--font-mono)";
  box.appendChild(grid);
  var click = check("k", "No flag: one click scores it", !!ch.click);
  var ic = check("i", "Ignore capitalisation when checking", Number(ch.ignoreCase) !== 0);

  var ok = mkBtn("go", "Save changes"), no = mkBtn("ghost", "Cancel");
  var msg = document.createElement("div"); msg.className = "msg err";
  ok.addEventListener("click", async function(){
    ok.disabled = true; ok.textContent = "Saving…";
    var res = await adminPost("/admin/challenge/update", {
      id: ch.id, title: title.value, category: cat.value, points: Number(pts.value)||0,
      description: desc.value, flag: flag.value, ignoreCase: ic.checked, click: click.checked
    });
    if(res.data.ok){ closeEditor(key); return; }
    msg.textContent = res.data.reason || "Could not save.";
    ok.disabled = false; ok.textContent = "Save changes";
  });
  no.addEventListener("click", function(){ closeEditor(key); });
  box.appendChild(ok); box.appendChild(no); box.appendChild(msg);
  return box;
}

function fillSelect(sel, items, labelOf){
  var was = sel.value;
  sel.textContent = "";
  items.forEach(function(it){
    var o = document.createElement("option"); o.value = it.id; o.textContent = labelOf(it); sel.appendChild(o);
  });
  if(was) sel.value = was;
  if(sel.selectedIndex < 0 && sel.options.length) sel.selectedIndex = 0;
}

function renderAdmin(){
  var c = S.config;
  if(!cfgDirty){
    $("cfgName").value = c.name || "";
    $("cfgSub").value = c.subtitle || "";
    $("cfgEnds").value = toLocalInput(c.endsAt);
    $("cfgOpen").checked = !!c.open;
    $("cfgRenames").checked = c.renames !== 0;
    $("cfgFreeze").checked = !!c.freeze;
  }

  $("teamCount").textContent = S.teams.length + (S.teams.length===1?" team":" teams");
  var tl = $("teamList"); tl.textContent = "";
  S.teams.forEach(function(t){
    var own = S.solves.filter(function(s){ return s.teamId===t.id; });
    codeRows(tl, "team", t, nPoints(own.reduce(function(a,s){ return a+(Number(s.points)||0); },0)) + "  ·  " + nSolvesText(own.length));
  });

  $("dashCount").textContent = S.dashboards.length + (S.dashboards.length===1?" dashboard":" dashboards");
  var dl2 = $("dashList"); dl2.textContent = "";
  S.dashboards.forEach(function(d){ codeRows(dl2, "dashboard", d, "View only"); });

  // Admin codes are managed by the owner and by super admins. An ordinary admin is not
  // shown the card, and the server does not send them the codes either.
  var canAdmins = S.level === "owner" || S.level === "super";
  $("adminsCard").hidden = !canAdmins;
  $("newAdminSuperLine").hidden = S.level !== "owner";
  $("adminCount").textContent = S.admins.length + (S.admins.length===1?" admin code":" admin codes");
  var al = $("adminList"); al.textContent = "";
  if(canAdmins) S.admins.forEach(function(a){
    codeRows(al, "admin", a, Number(a.super) === 1 ? "Super admin: can also add and remove admins" : "Sees and changes everything");
  });

  var dl = $("catlist"); dl.textContent = "";
  var seen = [];
  S.challenges.forEach(function(c2){
    if(c2.category && seen.indexOf(c2.category) < 0){
      seen.push(c2.category);
      var o = document.createElement("option"); o.value = c2.category; dl.appendChild(o);
    }
  });

  $("chalCount").textContent = S.challenges.length + (S.challenges.length===1?" challenge":" challenges");
  var cl = $("chalList"); cl.textContent = "";
  S.challenges.slice().sort(function(a,b){
    return (a.category||"").localeCompare(b.category||"") || (Number(a.points)||0)-(Number(b.points)||0);
  }).forEach(function(ch){
    var row = document.createElement("div"); row.className="lrow";
    var g = document.createElement("div"); g.className="grow";
    var n = document.createElement("div"); n.className="nm"; n.textContent = ch.title;
    var nSolves = S.solves.filter(function(s){ return s.chalId===ch.id; }).length;
    var sm = document.createElement("div"); sm.className="sm";
    sm.textContent = (ch.category||"Misc") + "  ·  " + nPoints(ch.points) + "  ·  "
      + nSolvesText(nSolves) + (ch.click ? "  ·  one click, no flag" : "") + (ch.visible===0 ? "  ·  hidden" : "");
    g.appendChild(n); g.appendChild(sm);
    row.appendChild(g);

    if(ch.flag && !ch.click){
      var f = document.createElement("code"); f.className="codechip"; f.style.letterSpacing="normal";
      f.textContent = ch.flag;
      row.appendChild(f);
    }

    var acts = document.createElement("div"); acts.className="inline-actions";
    var vis = mkBtn("ghost", ch.visible===0 ? "Publish" : "Hide");
    vis.addEventListener("click", async function(){
      var res = await adminPost("/admin/challenge/update", {id: ch.id, visible: ch.visible===0});
      if(!res.data.ok) adminFailed("Changing the challenge", res);
      pull();
    });
    var edit = mkBtn("ghost", "Edit");
    edit.addEventListener("click", function(){ S.open["ce:" + ch.id] = true; S.focusNext = "ed-ce:" + ch.id + ":t"; render(); });
    var del = mkBtn("ghost danger", "Delete");
    armed(del, "Delete", "Delete for good?", async function(){
      var res = await adminPost("/admin/challenge/delete", {id: ch.id});
      if(!res.data.ok) adminFailed("Deleting the challenge", res);
      await pull();
    });
    acts.appendChild(vis); acts.appendChild(edit); acts.appendChild(del);
    row.appendChild(acts);
    cl.appendChild(row);
    if(S.open["ce:" + ch.id]) cl.appendChild(challengeEditor(ch));
  });

  fillSelect($("giveTeam"), S.teams, function(t){ return t.name; });
  fillSelect($("giveChal"), S.challenges, function(ch){ return ch.title + " (" + (Number(ch.points)||0) + ")"; });
  $("giveBtn").disabled = !S.teams.length || !S.challenges.length;
  $("solveCount").textContent = S.solves.length + (S.solves.length===1?" solve":" solves");
  var sl = $("solveList"); sl.textContent = "";
  S.solves.slice().sort(function(a,b){ return (b.at||0)-(a.at||0); }).forEach(function(s){
    var t = teamById(s.teamId), ch = chalById(s.chalId);
    var row = document.createElement("div"); row.className = "lrow";
    var g = document.createElement("div"); g.className = "grow";
    var n = document.createElement("div"); n.className = "nm";
    n.textContent = (t ? t.name : "deleted team") + " → " + (ch ? ch.title : "deleted challenge");
    var sm = document.createElement("div"); sm.className = "sm";
    sm.textContent = "+" + (Number(s.points)||0) + "  ·  " + fmtTime(s.at||0);
    g.appendChild(n); g.appendChild(sm);
    var rm = mkBtn("ghost danger", "Remove");
    armed(rm, "Remove", "Take it away?", async function(){
      var res = await adminPost("/admin/solve/delete", {teamId: s.teamId, challengeId: s.chalId});
      if(!res.data.ok) adminFailed("Removing the solve", res);
      await pull();
    });
    row.appendChild(g); row.appendChild(rm);
    sl.appendChild(row);
  });

  var log = $("attemptLog"); log.textContent = "";
  if(!S.attempts.length){
    var e2 = document.createElement("div"); e2.className="empty";
    e2.textContent = "Nothing yet. Wrong guesses show up here as teams play.";
    log.appendChild(e2);
  }
  S.attempts.forEach(function(a){
    var t = teamById(a.teamId), c3 = chalById(a.chalId);
    var d = document.createElement("div"); d.className="logline";
    var ts = document.createElement("span"); ts.className="t"; ts.textContent = fmtTime(a.at||0);
    var who = document.createElement("span");
    who.textContent = (t?t.name:"deleted team") + " → " + (c3?c3.title:"deleted challenge");
    var v = document.createElement("span"); v.className="v"; v.textContent = a.value || "";
    d.appendChild(ts); d.appendChild(who); d.appendChild(v);
    log.appendChild(d);
  });
}

/* ---------------- render ---------------- */
function allowedTabs(){
  return S.role === "team" ? ["board","play"] : S.role === "admin" ? ["board","admin"] : [];
}
/* Which screen is on: the code box, the dashboard, or the tabbed views. */
function syncChrome(){
  var tabs = allowedTabs(), dash = S.role === "dashboard";
  if(tabs.length && tabs.indexOf(S.tab) < 0) S.tab = tabs[0];
  document.body.classList.toggle("dash", dash);
  if(dash) document.documentElement.setAttribute("data-theme", "dark");
  else document.documentElement.removeAttribute("data-theme");
  $("view-enter").hidden = !!S.role;
  $("view-dash").hidden = !dash;
  ["board","play","admin"].forEach(function(n){
    var has = tabs.indexOf(n) >= 0;
    $("view-"+n).hidden = !(has && n === S.tab);
    $("tab-"+n).hidden = !has;
    $("tab-"+n).setAttribute("aria-selected", String(n === S.tab));
  });
  $("tabs").hidden = tabs.length < 2;
}

var rafQueued = false;
function render(){
  if(rafQueued) return;
  rafQueued = true;
  requestAnimationFrame(function(){
    rafQueued = false;
    var active = document.activeElement;
    var activeId = isDraft(active) ? active.id : null;
    var selStart = null, selEnd = null;
    if(activeId){ try{ selStart = active.selectionStart; selEnd = active.selectionEnd; }catch(e){} }
    var drafts = snapshotDrafts();

    syncChrome();
    renderHeader();
    if(!S.role){
      $("enterMsg").textContent = S.enterMsg || "";
    } else if(S.role === "dashboard"){
      renderDash();
    } else {
      if(S.tab === "board") renderBoard();
      if(S.tab === "play") renderPlay();
      if(S.tab === "admin") renderAdmin();
    }

    Object.keys(drafts).forEach(function(id){
      var el = document.getElementById(id), d = drafts[id];
      if(!el) return;
      if(el.type === "checkbox") el.checked = !!d.v;
      else if(d.all || !el.value) el.value = d.v;
    });
    if(S.focusNext){
      var f = document.getElementById(S.focusNext);
      S.focusNext = null;
      if(f){ f.focus(); if(f.select) f.select(); }
    } else if(activeId){
      var back = document.getElementById(activeId);
      if(back && document.activeElement !== back){
        back.focus();
        if(selStart != null && back.setSelectionRange){
          try{ back.setSelectionRange(selStart, selEnd); }catch(e){}
        }
      }
    }
  });
}

/* ---------------- tabs, projector, full screen ---------------- */
function setTab(name){ S.tab = name; render(); }
$("tab-board").addEventListener("click", function(){ setTab("board"); });
$("tab-play").addEventListener("click", function(){ setTab("play"); });
$("tab-admin").addEventListener("click", function(){ setTab("admin"); });

$("projBtn").addEventListener("click", function(){
  document.body.classList.toggle("projector");
  var on = document.body.classList.contains("projector");
  $("projBtn").textContent = on ? "Exit projector" : "Projector";
  if(on) setTab("board");
});
document.addEventListener("keydown", function(e){
  if(e.key === "Escape" && document.body.classList.contains("projector")){
    document.body.classList.remove("projector");
    $("projBtn").textContent = "Projector";
  }
});
$("fsBtn").addEventListener("click", function(){
  try{
    if(document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  }catch(e){}
});
document.addEventListener("fullscreenchange", function(){
  $("fsBtn").textContent = document.fullscreenElement ? "Exit full screen" : "Full screen";
});

/* ---------------- the code box ---------------- */
async function doEnter(){
  var inp = $("codeInput"), btn = $("enterBtn"), msg = $("enterMsg");
  var typed = inp.value.trim();
  if(!typed){ S.enterMsg = "Type your code first."; msg.textContent = S.enterMsg; inp.focus(); return; }
  btn.disabled = true; btn.textContent = "Checking…";
  S.enterMsg = ""; msg.textContent = "";
  var res = null;
  try{ res = await apiPost("/enter", {code: typed}); }catch(e){ res = null; }
  btn.disabled = false; btn.textContent = "Enter";
  var d = res ? res.data : null;
  if(!d || !d.ok){
    S.enterMsg = !res ? "Could not reach the server. Check your connection and try again."
      : (d && d.reason) ? d.reason : ("That did not work (HTTP " + res.status + ").");
    msg.textContent = S.enterMsg;
    inp.focus(); inp.select();
    return;
  }
  inp.value = ""; inp.type = "password"; $("showCode").checked = false;
  S.code = String(d.code || typed); S.token = String(d.token || "");
  if(d.kind === "admin"){ S.role = "admin"; S.tab = "admin"; }
  else if(d.kind === "team"){ S.role = "team"; S.myTeam = {id: d.teamId, name: d.teamName}; S.tab = "play"; }
  else { S.role = "dashboard"; S.dashName = d.name || ""; S.tab = "board"; }
  saveSession();
  lastSig = null;
  render();
  pull();
}
$("enterBtn").addEventListener("click", doEnter);
$("codeInput").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); doEnter(); } });
$("showCode").addEventListener("change", function(){ $("codeInput").type = $("showCode").checked ? "text" : "password"; });

armed($("leaveBtn"), "Leave", "Leave this device?", async function(){ signOut(""); });
armed($("dashLeave"), "Leave", "Leave this device?", async function(){
  if(document.fullscreenElement){ try{ document.exitFullscreen(); }catch(e){} }
  signOut("");
});

/* ---------------- admin actions ---------------- */
["cfgName","cfgSub","cfgEnds","cfgOpen","cfgRenames","cfgFreeze"].forEach(function(id){
  $(id).addEventListener("input", function(){ cfgDirty = true; });
  $(id).addEventListener("change", function(){ cfgDirty = true; });
});
$("cfgSave").addEventListener("click", async function(){
  var endsRaw = $("cfgEnds").value;
  var m = $("cfgMsg");
  var res = await adminPost("/admin/config", {
    name: $("cfgName").value.trim(),
    subtitle: $("cfgSub").value.trim(),
    endsAt: endsRaw ? new Date(endsRaw).getTime() : 0,
    open: $("cfgOpen").checked,
    renames: $("cfgRenames").checked,
    freeze: $("cfgFreeze").checked
  });
  if(res.data.ok){
    cfgDirty = false;
    m.className = "msg ok"; m.textContent = "Saved.";
    setTimeout(function(){ m.textContent = ""; }, 2000);
    pull();
  } else {
    m.className = "msg err";
    m.textContent = "Could not save: " + (res.data.reason || ("HTTP " + res.status));
  }
});

function wireAdd(inputId, btnId, kind, what){
  $(btnId).addEventListener("click", async function(){
    var name = $(inputId).value.trim();
    if(!name) return;
    var res = await adminPost("/admin/" + kind + "/add", {name: name});
    if(res.data.ok){ $(inputId).value = ""; pull(); }
    else adminFailed(what, res);
  });
  $(inputId).addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $(btnId).click(); } });
}
wireAdd("newTeam", "addTeam", "team", "Adding the team");
wireAdd("newDash", "addDash", "dashboard", "Adding the dashboard");
$("addAdmin").addEventListener("click", async function(){
  var name = $("newAdmin").value.trim();
  if(!name) return;
  var res = await adminPost("/admin/admin/add", {name: name, super: $("newAdminSuper").checked});
  if(res.data.ok){ $("newAdmin").value = ""; $("newAdminSuper").checked = false; pull(); }
  else adminFailed("Adding the admin", res);
});
$("newAdmin").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $("addAdmin").click(); } });

$("addChal").addEventListener("click", async function(){
  var title = $("nTitle").value.trim(), flag = $("nFlag").value, m = $("chalMsg");
  if(!title){ m.className="msg err"; m.textContent="Give it a title."; return; }
  var click = $("nClick").checked;
  if(!click && !flag.trim()){ m.className="msg err"; m.textContent="Give it a flag, or tick the one-click box."; return; }
  var btn = $("addChal");
  btn.disabled = true; btn.textContent = "Saving…";
  m.className = "msg"; m.textContent = "";
  var res = await adminPost("/admin/challenge/add", {
    title: title,
    category: $("nCat").value.trim() || "Misc",
    points: Number($("nPts").value) || 0,
    description: $("nDesc").value.trim(),
    flag: click ? "" : flag,
    click: click,
    ignoreCase: $("nCase").checked
  });
  btn.disabled = false; btn.textContent = "Add challenge";
  if(res.data.ok){
    $("nTitle").value = ""; $("nFlag").value = ""; $("nDesc").value = ""; $("nClick").checked = false;
    m.className = "msg ok"; m.textContent = "Added.";
    setTimeout(function(){ m.textContent = ""; }, 2000);
    pull();
  } else adminFailed("Adding the challenge", res);
});

$("giveBtn").addEventListener("click", async function(){
  var teamId = $("giveTeam").value, chalId = $("giveChal").value;
  if(!teamId || !chalId) return;
  var res = await adminPost("/admin/solve/add", {teamId: teamId, challengeId: chalId});
  if(!res.data.ok) adminFailed("Giving the solve", res);
  pull();
});

$("resetBtn").addEventListener("click", async function(){
  var b = $("resetBtn"), m = $("resetMsg");
  if(b.dataset.armed !== "1"){
    b.dataset.armed = "1";
    b.textContent = "Really clear " + S.solves.length + " solves?";
    setTimeout(function(){ b.dataset.armed="0"; b.textContent="Clear every solve and wrong guess"; }, 4000);
    return;
  }
  b.disabled = true; b.textContent = "Clearing…";
  var res = await adminPost("/admin/reset", {});
  b.disabled = false; b.dataset.armed = "0"; b.textContent = "Clear every solve and wrong guess";
  if(res.data.ok){
    m.className = "msg ok"; m.textContent = "Scores cleared.";
    setTimeout(function(){ m.textContent = ""; }, 2500);
    pull();
  } else { m.className = "msg err"; m.textContent = res.data.reason || "Could not clear."; }
});

/* ---------------- boot ---------------- */
loadSession();
render();
pull();

/* A team's own solve comes straight back in the submit reply, so teams can poll gently.
   The dashboard is one screen that everyone is watching, so it polls fastest.
   A hidden tab costs nothing: polling pauses until someone looks again. */
function pollDelay(){ return S.role === "dashboard" ? 3000 : S.role === "team" ? 6000 : 4000; }
(function loop(){
  setTimeout(function(){ if(!document.hidden) pull(); loop(); }, pollDelay());
})();
document.addEventListener("visibilitychange", function(){ if(!document.hidden) pull(); });
setInterval(function(){
  if(S.role === "dashboard") renderDashClock();
  else if(S.role && S.loaded) renderHeader();
}, 1000);
// "2 min ago" goes stale on a board nobody is touching, so the dashboard redraws on a slow timer too.
setInterval(function(){ if(S.role === "dashboard" && S.loaded && !document.hidden) render(); }, 30000);
