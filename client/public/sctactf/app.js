"use strict";

var API = "/api/sctactf";
var LS_TEAM = "sctactf.team.v1";
var SS_KEY = "sctactf.adminkey.v1";
var POLL_MS = 4000;
var TEAM_COLORS = ["#2a4fd6","#0f9b6c","#c2410c","#8b36c9","#0d8ab5","#b8860b","#c0366b","#4b6b1f","#6d4ac4","#a3471b","#1f7a7a","#8c2f4a"];

var S = {
  config:{}, teams:[], challenges:[], solves:[], attempts:[],
  myTeam:null, tab:"board", adminKey:null, adminReady:false,
  loaded:false, lastError:null,
  msgs:{}        // per-challenge feedback, kept across re-renders
};
var lastSig = null;

/* A poll usually brings back exactly what we already have. Re-rendering then would
   throw away whatever a student is halfway through typing, so only redraw on a real
   change, and put half-typed flags back when we do. */
function stateSig(){
  return [
    S.solves.map(function(x){ return x.teamId+":"+x.chalId+":"+x.at; }).sort().join(","),
    S.teams.map(function(t){ return t.id+":"+t.name+":"+(t.code||""); }).join(","),
    S.challenges.map(function(c){ return c.id+":"+c.title+":"+c.category+":"+c.points+":"+c.visible+":"+(c.flag||""); }).join(","),
    JSON.stringify(S.config),
    S.attempts.length,
    S.lastError || "",
    S.adminReady ? "a" : "-",
    S.myTeam ? S.myTeam.id : "-"
  ].join("|");
}
function snapshotDrafts(){
  var out = {};
  document.querySelectorAll('input[id^="flag-"], input[id^="reflag-"]').forEach(function(el){
    if(el.value) out[el.id] = el.value;
  });
  return out;
}
try { S.myTeam = JSON.parse(localStorage.getItem(LS_TEAM) || "null"); } catch (e) { S.myTeam = null; }
try { S.adminKey = sessionStorage.getItem(SS_KEY) || null; } catch (e) { S.adminKey = null; }

function $(id){ return document.getElementById(id); }

/* ---------------- talking to the API ---------------- */
async function apiGet(path, headers){
  var r = await fetch(API + path, {headers: headers || {}, credentials:"same-origin"});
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
function adminHeaders(){ return {"x-admin-key": S.adminKey || ""}; }

function applyState(d){
  if(!d) return;
  S.config = d.config || {};
  S.teams = d.teams || [];
  S.challenges = d.challenges || [];
  S.solves = d.solves || [];
  if(d.attempts) S.attempts = d.attempts;
  S.loaded = true;
}

var pulling = false;
async function pull(){
  if(pulling) return;
  pulling = true;
  try{
    if(S.adminReady && S.adminKey){
      applyState(await apiGet("/admin/state", adminHeaders()));
    } else {
      applyState(await apiGet("/state"));
    }
    S.lastError = null;
  }catch(e){
    if(e.status === 401 && S.adminReady){
      // The passphrase was changed or the session expired; drop back to the public board.
      S.adminReady = false; S.adminKey = null;
      try{ sessionStorage.removeItem(SS_KEY); }catch(err){}
      pulling = false;
      return pull();
    }
    S.lastError = e.message || "could not reach the scoreboard";
  }
  pulling = false;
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
function renderHeader(){
  $("evName").textContent = S.config.name || "South CTA CTF";
  var st = eventState(), bits = [];
  if(S.lastError){
    $("evSub").textContent = "Cannot reach the scoreboard right now. Retrying.";
    $("statusPill").className = "pill closed";
    $("statusText").textContent = "Offline";
    $("clock").textContent = "";
    return;
  }
  if(S.config.subtitle) bits.push(S.config.subtitle);
  bits.push(S.teams.length + (S.teams.length===1?" team":" teams"));
  var vis = visibleChallenges().length;
  bits.push(vis + (vis===1?" challenge":" challenges"));
  $("evSub").textContent = bits.join("  ·  ");

  $("statusPill").className = "pill " + st.k;
  $("statusText").textContent = st.label;
  $("clock").textContent = (S.config.endsAt && st.k !== "closed")
    ? fmtLeft(S.config.endsAt - Date.now()) + " left" : "";

  var tp = $("teamPill");
  if(S.myTeam){ tp.hidden = false; tp.textContent = "Team: " + S.myTeam.name; } else { tp.hidden = true; }
}

/* ---------------- scoreboard ---------------- */
function renderBoard(){
  var rows = standings(), banner = $("boardBanner"), d;
  banner.textContent = "";
  if(S.lastError){
    d = document.createElement("div"); d.className = "banner bad";
    d.textContent = "Cannot reach the scoreboard: " + S.lastError + ". It will reconnect on its own.";
    banner.appendChild(d);
  } else if(S.config.freeze && !S.adminReady){
    d = document.createElement("div"); d.className = "banner";
    d.textContent = "The board is frozen. Teams are still scoring, but these standings are from "
      + (S.config.frozenAt ? fmtTime(S.config.frozenAt) : "the freeze") + ".";
    banner.appendChild(d);
  } else if(S.config.freeze && S.adminReady){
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
  $("boardEmpty").hidden = rows.length > 0;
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

  renderChart(rows);
}

function renderChart(rows){
  var card = $("chartCard"), svg = $("chart");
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
    var lab = mk("text", {"class":"endlabel", x:x(t1)+8, y:y(run)+4, fill:col});
    lab.textContent = r.team.name.length > 13 ? r.team.name.slice(0,12)+"…" : r.team.name;
    svg.appendChild(lab);
  });

  $("chartNote").textContent = top.length + (top.length===1?" team scoring":" teams scoring");
}

/* ---------------- challenges ---------------- */
function renderPlay(){
  $("joinCard").hidden = !!S.myTeam;

  var banner = $("playBanner");
  banner.textContent = "";
  var st = eventState();
  if(st.k === "closed"){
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
    var myS = S.solves.filter(function(x){ return x.teamId === S.myTeam.id; });
    var sm = document.createElement("div"); sm.className = "sm";
    sm.textContent = myS.length + (myS.length===1?" solve  ·  ":" solves  ·  ")
      + myS.reduce(function(a,x){ return a+(Number(x.points)||0); }, 0) + " points";
    g.appendChild(n); g.appendChild(sm);
    var btn = document.createElement("button"); btn.className="ghost"; btn.type="button"; btn.textContent="Switch team";
    btn.addEventListener("click", function(){
      S.myTeam = null;
      try{ localStorage.removeItem(LS_TEAM); }catch(e){}
      render();
    });
    bar.appendChild(g); bar.appendChild(btn);
    banner.appendChild(bar);
  }

  var host = $("challengeList");
  host.textContent = "";
  var visible = visibleChallenges();
  if(!visible.length){
    var e = document.createElement("div"); e.className = "card";
    var b = document.createElement("div"); b.className = "empty";
    var strong = document.createElement("strong"); strong.textContent = "No challenges yet";
    b.appendChild(strong);
    b.appendChild(document.createTextNode(S.adminReady
      ? "Add your first one in the Admin tab."
      : "Your teacher has not published any challenges yet."));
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

function challengeCard(c){
  var mine = S.myTeam;
  var solvedByMe = !!(mine && S.solves.some(function(s){ return s.chalId===c.id && s.teamId===mine.id; }));
  var solvers = S.solves.filter(function(s){ return s.chalId===c.id; });
  var fb = firstBloodFor(c.id);

  var el = document.createElement("div");
  el.className = "ch" + (solvedByMe ? " solved" : "");

  var top = document.createElement("div"); top.className="ch-top";
  var t = document.createElement("div"); t.className="ch-title"; t.textContent = c.title;
  var p = document.createElement("span"); p.className="ptbadge"; p.textContent = (Number(c.points)||0) + " pts";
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
  if(!mine){
    var note = document.createElement("div"); note.className="ch-solvers";
    note.textContent = "Join your team above to submit.";
    el.appendChild(note);
    return el;
  }

  var form = document.createElement("form"); form.className="submit-row";
  var inp = document.createElement("input");
  inp.type = "text"; inp.placeholder = "flag{…}"; inp.autocomplete = "off"; inp.spellcheck = false;
  inp.id = "flag-" + c.id;
  inp.setAttribute("aria-label", "Flag for " + c.title);
  var btn = document.createElement("button"); btn.className="go"; btn.type="submit"; btn.textContent="Submit";
  form.appendChild(inp); form.appendChild(btn);
  var msg = document.createElement("div"); msg.className="msg";
  msg.id = "msg-" + c.id;
  var kept = S.msgs[c.id];
  if(kept && Date.now() - kept.at < 12000){ msg.className = kept.cls; msg.textContent = kept.text; }
  else delete S.msgs[c.id];

  if(eventState().k === "closed"){ inp.disabled = true; btn.disabled = true; }

  form.addEventListener("submit", async function(ev){
    ev.preventDefault();
    if(!inp.value.trim()) return;
    btn.disabled = true; btn.textContent = "Checking…";
    msg.className = "msg"; msg.textContent = "";
    try{
      var res = await apiPost("/submit", {code: mine.code, challengeId: c.id, flag: inp.value});
      if(res.data && res.data.ok){
        msg.className = "msg ok";
        msg.textContent = "Correct. +" + (Number(res.data.points)||0) + " points.";
        S.msgs[c.id] = {cls:"msg ok", text:msg.textContent, at:Date.now()};
        inp.value = "";
        if(res.data.state && !S.adminReady){ applyState(res.data.state); render(); }
        else { pull(); }
      } else {
        msg.className = "msg err";
        msg.textContent = (res.data && res.data.reason) ? res.data.reason : ("Could not submit (HTTP " + res.status + ").");
        S.msgs[c.id] = {cls:"msg err", text:msg.textContent, at:Date.now()};
      }
    }catch(err){
      msg.className = "msg err";
      msg.textContent = "Could not reach the server. Check your connection and try again.";
      S.msgs[c.id] = {cls:"msg err", text:msg.textContent, at:Date.now()};
    }
    btn.disabled = false; btn.textContent = "Submit";
  });

  el.appendChild(form); el.appendChild(msg);
  return el;
}

/* ---------------- admin ---------------- */
function adminFailed(where, res){
  var m = $("chalMsg");
  m.className = "msg err";
  m.textContent = where + " failed: " + ((res && res.data && res.data.reason) ? res.data.reason : "unknown error") + ".";
}

function renderAdmin(){
  $("lockCard").hidden = S.adminReady;
  $("adminPanel").hidden = !S.adminReady;
  if(!S.adminReady) return;

  var c = S.config;
  if(document.activeElement !== $("cfgName")) $("cfgName").value = c.name || "";
  if(document.activeElement !== $("cfgSub")) $("cfgSub").value = c.subtitle || "";
  if(document.activeElement !== $("cfgEnds")) $("cfgEnds").value = toLocalInput(c.endsAt);
  $("cfgOpen").checked = !!c.open;
  $("cfgFreeze").checked = !!c.freeze;

  $("teamCount").textContent = S.teams.length + (S.teams.length===1?" team":" teams");
  var tl = $("teamList"); tl.textContent = "";
  S.teams.forEach(function(t){
    var row = document.createElement("div"); row.className="lrow";
    var sw = document.createElement("span"); sw.className="swatch"; sw.style.background = teamColor(t.id);
    var g = document.createElement("div"); g.className="grow";
    var n = document.createElement("div"); n.className="nm"; n.textContent = t.name;
    var own = S.solves.filter(function(s){ return s.teamId===t.id; });
    var sm = document.createElement("div"); sm.className="sm";
    sm.textContent = own.reduce(function(a,s){ return a+(Number(s.points)||0); },0) + " points  ·  "
      + own.length + (own.length===1?" solve":" solves");
    g.appendChild(n); g.appendChild(sm);
    var code = document.createElement("code"); code.className="codechip"; code.textContent = t.code || "";
    var acts = document.createElement("div"); acts.className="inline-actions";
    var copy = document.createElement("button"); copy.className="ghost"; copy.type="button"; copy.textContent="Copy code";
    copy.addEventListener("click", async function(){
      try{ await navigator.clipboard.writeText(t.code); copy.textContent = "Copied"; }
      catch(e){ copy.textContent = "Copy failed"; }
      setTimeout(function(){ copy.textContent = "Copy code"; }, 1400);
    });
    var del = document.createElement("button"); del.className="ghost danger"; del.type="button"; del.textContent="Delete";
    del.addEventListener("click", async function(){
      if(del.dataset.armed !== "1"){
        del.dataset.armed = "1"; del.textContent = "Delete for good?";
        setTimeout(function(){ del.dataset.armed="0"; del.textContent="Delete"; }, 3500);
        return;
      }
      var res = await apiPost("/admin/team/delete", {id: t.id}, adminHeaders());
      if(!res.data.ok) adminFailed("Deleting the team", res);
      pull();
    });
    acts.appendChild(copy); acts.appendChild(del);
    row.appendChild(sw); row.appendChild(g); row.appendChild(code); row.appendChild(acts);
    tl.appendChild(row);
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
    sm.textContent = (ch.category||"Misc") + "  ·  " + (Number(ch.points)||0) + " pts  ·  "
      + nSolves + (nSolves===1?" solve":" solves") + (ch.visible===0 ? "  ·  hidden" : "");
    g.appendChild(n); g.appendChild(sm);
    row.appendChild(g);

    if(ch.flag){
      var f = document.createElement("code"); f.className="codechip"; f.style.letterSpacing="normal";
      f.textContent = ch.flag;
      row.appendChild(f);
    }

    var acts = document.createElement("div"); acts.className="inline-actions";
    var vis = document.createElement("button"); vis.className="ghost"; vis.type="button";
    vis.textContent = ch.visible===0 ? "Publish" : "Hide";
    vis.addEventListener("click", async function(){
      var res = await apiPost("/admin/challenge/update", {id: ch.id, visible: ch.visible===0}, adminHeaders());
      if(!res.data.ok) adminFailed("Changing the challenge", res);
      pull();
    });
    var reflag = document.createElement("button"); reflag.className="ghost"; reflag.type="button"; reflag.textContent="New flag";
    reflag.addEventListener("click", function(){
      if(row.nextSibling && row.nextSibling.dataset && row.nextSibling.dataset.reflag === ch.id) return;
      var box = document.createElement("div"); box.className="lrow"; box.dataset.reflag = ch.id;
      var inp = document.createElement("input"); inp.type="text";
      inp.id = "reflag-" + ch.id;
      inp.placeholder = "New flag for " + ch.title;
      inp.style.fontFamily = "var(--font-mono)";
      var ok = document.createElement("button"); ok.className="go"; ok.type="button"; ok.textContent="Set flag";
      ok.addEventListener("click", async function(){
        if(!inp.value.trim()) return;
        ok.disabled = true; ok.textContent = "Saving…";
        var res = await apiPost("/admin/challenge/update", {id: ch.id, flag: inp.value}, adminHeaders());
        if(res.data.ok){ box.remove(); pull(); }
        else { adminFailed("Setting the flag", res); ok.disabled = false; ok.textContent = "Set flag"; }
      });
      box.appendChild(inp); box.appendChild(ok);
      row.parentNode.insertBefore(box, row.nextSibling);
      inp.focus();
    });
    var del = document.createElement("button"); del.className="ghost danger"; del.type="button"; del.textContent="Delete";
    del.addEventListener("click", async function(){
      if(del.dataset.armed !== "1"){
        del.dataset.armed = "1"; del.textContent = "Delete for good?";
        setTimeout(function(){ del.dataset.armed="0"; del.textContent="Delete"; }, 3500);
        return;
      }
      var res = await apiPost("/admin/challenge/delete", {id: ch.id}, adminHeaders());
      if(!res.data.ok) adminFailed("Deleting the challenge", res);
      pull();
    });
    acts.appendChild(vis); acts.appendChild(reflag); acts.appendChild(del);
    row.appendChild(acts);
    cl.appendChild(row);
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
var rafQueued = false;
function render(){
  if(rafQueued) return;
  rafQueued = true;
  requestAnimationFrame(function(){
    rafQueued = false;
    var active = document.activeElement;
    var activeId = (active && active.id && /^(flag|reflag)-/.test(active.id)) ? active.id : null;
    var selStart = null, selEnd = null;
    if(activeId){ try{ selStart = active.selectionStart; selEnd = active.selectionEnd; }catch(e){} }
    var drafts = snapshotDrafts();

    renderHeader();
    if(S.tab === "board") renderBoard();
    if(S.tab === "play") renderPlay();
    if(S.tab === "admin") renderAdmin();

    Object.keys(drafts).forEach(function(id){
      var el = document.getElementById(id);
      if(el && !el.value) el.value = drafts[id];
    });
    if(activeId){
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

/* ---------------- tabs and projector ---------------- */
function setTab(name){
  S.tab = name;
  ["board","play","admin"].forEach(function(n){
    $("view-"+n).hidden = n !== name;
    $("tab-"+n).setAttribute("aria-selected", String(n === name));
  });
  render();
}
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

/* ---------------- joining a team ---------------- */
async function doJoin(){
  var raw = $("joinCode").value.trim().toUpperCase(), msg = $("joinMsg");
  if(!raw){ msg.textContent = "Type the code first."; return; }
  msg.textContent = "";
  var btn = $("joinBtn");
  btn.disabled = true; btn.textContent = "Joining…";
  var res = await apiPost("/join", {code: raw});
  btn.disabled = false; btn.textContent = "Join team";
  if(res.data && res.data.ok){
    S.myTeam = {id: res.data.teamId, name: res.data.teamName, code: raw};
    try{ localStorage.setItem(LS_TEAM, JSON.stringify(S.myTeam)); }catch(e){}
    $("joinCode").value = "";
    pull();
  } else {
    msg.textContent = (res.data && res.data.reason) ? res.data.reason : "Could not join. Try again.";
  }
}
$("joinBtn").addEventListener("click", doJoin);
$("joinCode").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); doJoin(); } });

/* ---------------- admin actions ---------------- */
async function unlock(key){
  var r = await fetch(API + "/admin/check", {
    method:"POST", credentials:"same-origin",
    headers:{"content-type":"application/json","x-admin-key":key},
    body:"{}"
  });
  var d = null;
  try{ d = await r.json(); }catch(e){ d = null; }
  if(r.ok && d && d.ok){
    S.adminKey = key; S.adminReady = true;
    try{ sessionStorage.setItem(SS_KEY, key); }catch(e){}
    await pull();
    return null;
  }
  return (d && d.reason) ? d.reason : "Wrong passphrase.";
}
$("unlockBtn").addEventListener("click", async function(){
  var btn = $("unlockBtn"), key = $("adminKey").value;
  if(!key) { $("lockMsg").textContent = "Type the passphrase."; return; }
  btn.disabled = true; btn.textContent = "Checking…";
  var err = await unlock(key);
  btn.disabled = false; btn.textContent = "Unlock";
  $("lockMsg").textContent = err || "";
  if(!err) $("adminKey").value = "";
});
$("adminKey").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $("unlockBtn").click(); } });

$("cfgSave").addEventListener("click", async function(){
  var endsRaw = $("cfgEnds").value;
  var m = $("cfgMsg");
  var res = await apiPost("/admin/config", {
    name: $("cfgName").value.trim(),
    subtitle: $("cfgSub").value.trim(),
    endsAt: endsRaw ? new Date(endsRaw).getTime() : 0,
    open: $("cfgOpen").checked,
    freeze: $("cfgFreeze").checked
  }, adminHeaders());
  if(res.data.ok){
    m.className = "msg ok"; m.textContent = "Saved.";
    setTimeout(function(){ m.textContent = ""; }, 2000);
    pull();
  } else {
    m.className = "msg err";
    m.textContent = "Could not save: " + (res.data.reason || ("HTTP " + res.status));
  }
});

$("addTeam").addEventListener("click", async function(){
  var name = $("newTeam").value.trim();
  if(!name) return;
  var res = await apiPost("/admin/team/add", {name: name}, adminHeaders());
  if(res.data.ok){ $("newTeam").value = ""; pull(); }
  else adminFailed("Adding the team", res);
});
$("newTeam").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $("addTeam").click(); } });

$("addChal").addEventListener("click", async function(){
  var title = $("nTitle").value.trim(), flag = $("nFlag").value, m = $("chalMsg");
  if(!title){ m.className="msg err"; m.textContent="Give it a title."; return; }
  if(!flag.trim()){ m.className="msg err"; m.textContent="Give it a flag."; return; }
  var btn = $("addChal");
  btn.disabled = true; btn.textContent = "Saving…";
  m.className = "msg"; m.textContent = "";
  var res = await apiPost("/admin/challenge/add", {
    title: title,
    category: $("nCat").value.trim() || "Misc",
    points: Number($("nPts").value) || 0,
    description: $("nDesc").value.trim(),
    flag: flag,
    ignoreCase: $("nCase").checked
  }, adminHeaders());
  btn.disabled = false; btn.textContent = "Add challenge";
  if(res.data.ok){
    $("nTitle").value = ""; $("nFlag").value = ""; $("nDesc").value = "";
    m.className = "msg ok"; m.textContent = "Added.";
    setTimeout(function(){ m.textContent = ""; }, 2000);
    pull();
  } else adminFailed("Adding the challenge", res);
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
  var res = await apiPost("/admin/reset", {}, adminHeaders());
  b.disabled = false; b.dataset.armed = "0"; b.textContent = "Clear every solve and wrong guess";
  if(res.data.ok){
    m.className = "msg ok"; m.textContent = "Scores cleared.";
    setTimeout(function(){ m.textContent = ""; }, 2500);
    pull();
  } else { m.className = "msg err"; m.textContent = res.data.reason || "Could not clear."; }
});

/* ---------------- boot ---------------- */
(async function boot(){
  if(S.adminKey){
    var err = await unlock(S.adminKey);
    if(err){ S.adminKey = null; S.adminReady = false; try{ sessionStorage.removeItem(SS_KEY); }catch(e){} }
  }
  await pull();
})();

// A hidden tab costs nothing: polling pauses until the student looks again.
setInterval(function(){ if(!document.hidden) pull(); }, POLL_MS);
document.addEventListener("visibilitychange", function(){ if(!document.hidden) pull(); });
setInterval(function(){ if(S.loaded) renderHeader(); }, 1000);
render();
