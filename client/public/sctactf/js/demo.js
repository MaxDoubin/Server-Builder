"use strict";

/* SCTA CTF · DEMO. Typing SOUTHCTADEMO18 in the code box (or opening the page at
   #southctademo18) plays back
   the last saved game on a loop with nobody touching anything: a title card, the whole
   game squeezed into under three minutes, then the podium. Made for a big screen at a
   showcase. The screen is an ops room: the live leaderboard pinned across the top and a
   wall of the seven team computers, each typing out its own submissions as they happened.
   Click a computer to open that team's view of the challenge page.
   Everything it shows comes from /api/sctactf/demo. Wrong guesses arrive as typed, and a solved
   challenge brings its official flag when the saved game includes it. Never hint text. Esc or Exit goes back to the code box. */

var demo = null;   // while the demo is on: its elements, the replay, and where it is

var DEMO_CODE = "SOUTHCTADEMO18";             // typed in the code box (main.js)
var DEMO_HASH = "#" + DEMO_CODE.toLowerCase();
var DEMO_LOW_CODE = "LOWMOTIONDEMO";
var DEMO_LOW_HASH = "#" + DEMO_LOW_CODE.toLowerCase();  // the same, as a link: /sctactf/#southctademo18
var DEMO_INTRO_MS = 6000;
var DEMO_PLAY_MS = 160000;
var DEMO_FINAL_MS = 14000;
var DEMO_TAIL_MS = 3000;      // the last moments of the replay hold on the finished wall
var DEMO_TERM_MAX = 30;       // terminal lines kept per computer
var DEMO_AUTO_BACK_MS = 20000;

var DEMO_SKILLS = {
  "Audio": "Hidden signals in sound files",
  "Crypto": "Decoding ciphers",
  "Forensics": "Recovering files from disk images",
  "Introduction": "Checking in at the start of the game",
  "Log Analysis": "Finding events in server logs",
  "Network Traffic": "Reading packet captures",
  "OSINT": "Open-source research from public info",
  "Password Cracking": "Recovering passwords from hashes",
  "Reassembly": "Putting torn or cut pieces back together",
  "Steganography": "Data hidden inside images or video",
  "Web": "Finding flaws in a web app"
};
var DEMO_CODES = {
  "Audio": "AUD", "Crypto": "CRY", "Forensics": "FOR", "Introduction": "INT", "Log Analysis": "LOG",
  "Network Traffic": "NET", "OSINT": "OSI", "Password Cracking": "PWD", "Reassembly": "REA",
  "Steganography": "STG", "Web": "WEB"
};

function dEl(tag, cls, txt){
  var e = document.createElement(tag);
  if(cls) e.className = cls;
  if(txt != null) e.textContent = txt;
  return e;
}
/* LOWMOTIONDEMO: the same replay for a smart board. Nothing moves across the screen (no
   typing, code rain, sliding, shaking or spotlight), but the glows, color flashes and
   fades all stay. */
var demoLow = false;
function demoOsReduced(){ return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); }
function demoReduced(){ return demoLow || demoOsReduced(); }
function demoNarrow(){ return window.innerWidth < 760; }
function demo2(n){ return (n < 10 ? "0" : "") + n; }
function demoClock(sec, short){
  var h = Math.floor(sec / 3600) % 24, m = Math.floor(sec / 60) % 60, s = Math.floor(sec) % 60;
  var h12 = h % 12 || 12;
  if(short) return demo2(h12) + ":" + demo2(m) + ":" + demo2(s);
  return h12 + ":" + demo2(m) + ":" + demo2(s) + " " + (h >= 12 ? "PM" : "AM");
}
function demoSpan(sec){ sec = Math.max(0, Math.floor(sec)); return demo2(Math.floor(sec / 60)) + ":" + demo2(sec % 60); }
function demoDate(iso){
  var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if(!p) return "";
  var mon = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(p[2]) - 1] || "";
  return mon + " " + Number(p[3]) + ", " + p[1];
}
function demoCode(cat){ return DEMO_CODES[cat] || String(cat || "").replace(/[^A-Za-z]/g, "").slice(0, 3).toUpperCase(); }
function demoAnim(el, frames, opts){
  if(!el || !el.animate || demoOsReduced()) return null;
  if(demoLow){
    // Keep the light (glow, color, fade), drop the movement.
    frames = frames.map(function(f){ var g = {}; for(var k in f){ if(k !== "transform") g[k] = f[k]; } return g; });
    if(!frames.some(function(f){ return Object.keys(f).some(function(k){ return k !== "offset" && k !== "easing"; }); })) return null;
  }
  try{ return el.animate(frames, opts); }catch(e){ return null; }
}

/* ---------------- the screen ---------------- */
function demoBuild(){
  var root = dEl("section", "demo");
  root.id = "view-demo";
  root.setAttribute("aria-label", "Demo: a replay of the last game");

  var rain = dEl("canvas", "dm-rain");
  rain.setAttribute("aria-hidden", "true");
  root.appendChild(rain);

  // top bar
  var top = dEl("header", "dm-top");
  var brand = dEl("div", "dm-brand");
  brand.appendChild(dEl("span", "dm-mark"));
  var name = dEl("span", "dm-name", "The Final Cut");
  var sub = dEl("span", "dm-sub", "South CTA · Cyber II");
  brand.append(name, sub);
  var status = dEl("div", "dm-status");
  var rec = dEl("span", "dm-rec");
  rec.append(dEl("span", "dm-rec-dot"), dEl("span", "dm-rec-txt", "Replay"));
  var speed = dEl("span", "dm-speed", "");
  var date = dEl("span", "dm-date", "");
  var clock = dEl("span", "dm-clock", "");
  status.append(rec, speed, date, clock);
  var prog = dEl("div", "dm-prog");
  var progFill = dEl("i");
  prog.appendChild(progFill);
  top.append(brand, status, prog);

  // the leaderboard, pinned across the top
  var lbWrap = dEl("div", "dm-lb-wrap");
  var lbTag = dEl("div", "dm-lb-tag");
  lbTag.append(dEl("span", "dm-led"), dEl("span", null, "Live"), dEl("b", null, "Leaderboard"));
  var lbScroll = dEl("div", "dm-lb-scroll");
  var lb = dEl("div", "dm-lb");
  lb.setAttribute("role", "list");
  lb.setAttribute("aria-label", "Leaderboard");
  lbScroll.appendChild(lb);
  lbWrap.append(lbTag, lbScroll);

  // the stage: the wall, and whatever sits over it
  var stage = dEl("div", "dm-stage");
  var wall = dEl("div", "dm-wall");
  var call = dEl("div", "dm-call");
  call.setAttribute("aria-hidden", "true");
  var callTag = dEl("div", "dm-call-tag"), callName = dEl("div", "dm-call-name"), callSub = dEl("div", "dm-call-sub");
  call.append(callTag, callName, callSub);
  var detail = dEl("div", "dm-detail");
  detail.hidden = true;
  var card = dEl("div", "dm-card");
  card.hidden = true;
  stage.append(wall, call, detail, card);

  var ctl = dEl("div", "dm-ctl");
  var fs = dEl("button", "dm-btn", "Full screen");
  fs.type = "button";
  var exit = dEl("button", "dm-btn", "Exit demo");
  exit.type = "button";
  ctl.append(fs, exit);
  fs.addEventListener("click", function(){
    try{ if(document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen(); }catch(e){}
  });
  exit.addEventListener("click", stopDemo);

  root.append(top, lbWrap, stage, ctl);
  document.body.appendChild(root);

  // The whole screen is sized in em from one number, so it fills a projector the same way it fills a laptop.
  function fit(){
    var w = window.innerWidth, h = window.innerHeight;
    var fsz = w < 760 ? 14 : Math.max(10, Math.min(w / 100, h / 56.25));
    root.style.fontSize = fsz.toFixed(2) + "px";
    root.classList.toggle("narrow", w < 760);
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    rain.width = Math.floor(w * dpr / 2);
    rain.height = Math.floor(h * dpr / 2);
    if(demo) demo.rainCols = null;
  }
  fit();
  window.addEventListener("resize", fit);

  return {root: root, rain: rain, name: name, sub: sub, speed: speed, date: date, clock: clock, progFill: progFill,
    lb: lb, stage: stage, wall: wall, call: call, callTag: callTag, callName: callName, callSub: callSub,
    detail: detail, card: card, fit: fit};
}

/* ---------------- the replay model ---------------- */
function demoPrepare(d){
  var cats = [];
  d.challenges.forEach(function(c){ if(cats.indexOf(c.category) < 0) cats.push(c.category); });
  cats.sort();
  var ev = [];
  d.solves.forEach(function(s){ ev.push({t: s[0], k: d.challenges[s[2]] && d.challenges[s[2]].points ? "solve" : "checkin", team: s[1], chal: s[2], pts: s[3]}); });
  d.wrong.forEach(function(s){ ev.push({t: s[0], k: "wrong", team: s[1], chal: s[2], guess: String(s[3] || "")}); });
  d.hints.forEach(function(s){ ev.push({t: s[0], k: "hint", team: s[1], chal: s[2], cost: s[3]}); });
  ev = ev.filter(function(e){ return d.teams[e.team] != null && d.challenges[e.chal]; });
  ev.sort(function(a, b){ return a.t - b.t; });
  var seen = {};
  ev.forEach(function(e){ if(e.k === "solve" && !seen[e.chal]){ seen[e.chal] = 1; e.blood = true; } });
  var intro = -1;
  d.challenges.forEach(function(c, i){ if(intro < 0 && !c.points) intro = i; });
  return {cats: cats, events: ev, intro: intro, real: d.challenges.filter(function(c){ return c.points; }).length};
}

function demoRankTeams(){
  var order = demo.teams.slice().sort(function(a, b){
    if(b.score !== a.score) return b.score - a.score;
    if(a.lastT !== b.lastT) return a.lastT < b.lastT ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  order.forEach(function(t, i){ t.rank = i; });
  demo.order = order;
}

/* Builds the wall and the leaderboard for a fresh run. Called at the top of every loop. */
function demoReset(){
  var d = demo.data, ui = demo.ui, m = demo.model;
  clearTimeout(demo.spotT);
  clearTimeout(demo.callT);
  demo.calls = [];
  demo.callBusy = false;
  demo.spot = null;
  demo.idx = 0;
  demo.gt = 0;
  demo.counts = {sub: 0, ok: 0, bad: 0, hint: 0};
  demo.leader = null;
  demo.chalSolves = d.challenges.map(function(){ return 0; });
  ui.wall.classList.remove("has-spot");
  ui.call.classList.remove("on");
  ui.wall.textContent = "";
  ui.lb.textContent = "";
  ui.lb.style.setProperty("--n", String(d.teams.length));

  demo.teams = d.teams.map(function(name, i){
    var t = {i: i, name: name, score: 0, shown: 0, lastT: Infinity, rank: i, solved: {}, nSolve: 0, nWrong: 0, nHint: 0,
      tries: {}, cur: -1, since: 0, hist: [], queue: [], typing: null, on: false, shownRank: -1, shownWhen: ""};

    // the computer on the wall
    var mon = dEl("div", "dm-mon");
    mon.tabIndex = 0;
    mon.setAttribute("role", "button");
    mon.setAttribute("aria-label", "Open " + name + "'s screen");
    var head = dEl("div", "dm-mon-head");
    var led = dEl("span", "dm-led");
    var rank = dEl("span", "dm-mon-rank", "#" + (i + 1));
    var nm = dEl("span", "dm-mon-name", name);
    var sc = dEl("span", "dm-mon-score");
    var scN = dEl("b", null, "0");
    sc.append(scN, dEl("i", null, "pts"));
    head.append(led, rank, nm, sc);
    var tabs = dEl("div", "dm-mon-tabs");
    var tabEls = {};
    m.cats.forEach(function(c){ var x = dEl("span", null, demoCode(c)); tabEls[c] = x; tabs.appendChild(x); });
    var nowRow = dEl("div", "dm-mon-now");
    var nowT = dEl("span", "dm-now-title", "Waiting for check-in");
    var nowM = dEl("span", "dm-now-meta", "");
    var nowW = dEl("span", "dm-now-when", "");
    nowRow.append(dEl("span", "dm-now-arrow", "▸"), nowT, nowM, nowW, dEl("span", "dm-now-bar"));
    var term = dEl("div", "dm-term");
    var lines = dEl("div", "dm-lines");
    var idle = dEl("div", "dm-line dm-idle");
    idle.append(dEl("span", "dm-pr", ">"), dEl("span", "dm-cur"));
    term.append(lines, idle);
    var foot = dEl("div", "dm-mon-foot");
    var pips = dEl("span", "dm-pips");
    var pipEls = {};
    d.challenges.forEach(function(c, ci){ if(!c.points) return; var p = dEl("i"); pipEls[ci] = p; pips.appendChild(p); });
    var fOk = dEl("span", "dm-f ok", "✓ 0"), fBad = dEl("span", "dm-f bad", "✗ 0"), fHint = dEl("span", "dm-f hnt", "? 0");
    foot.append(pips, fOk, fBad, fHint);
    var fx = dEl("div", "dm-fx");
    var badge = dEl("div", "dm-badge", "");
    mon.append(head, tabs, nowRow, term, foot, fx, badge);
    mon.addEventListener("click", function(){ demoOpenTeam(i); });
    mon.addEventListener("keydown", function(e){
      if(e.key === "Enter" || e.key === " "){ e.preventDefault(); demoOpenTeam(i); }
    });
    ui.wall.appendChild(mon);

    // the tile in the leaderboard strip
    var li = dEl("div", "dm-lbi");
    li.setAttribute("role", "listitem");
    var lin = dEl("div", "dm-lbi-in");
    var lr = dEl("span", "dm-lbi-rank", String(i + 1));
    var lmid = dEl("span", "dm-lbi-mid");
    var lname = dEl("span", "dm-lbi-name", name);
    var lbar = dEl("span", "dm-lbi-bar");
    var lfill = dEl("i");
    lbar.appendChild(lfill);
    lmid.append(lname, lbar);
    var lpts = dEl("span", "dm-lbi-pts");
    var lptsN = dEl("b", null, "0");
    var lgain = dEl("em", "dm-lbi-gain", "");
    lpts.append(lptsN, lgain);
    lin.append(lr, lmid, lpts);
    li.appendChild(lin);
    li.style.transform = "translateX(" + (i * 100) + "%)";
    ui.lb.appendChild(li);

    t.el = {mon: mon, rank: rank, scN: scN, tabs: tabEls, nowT: nowT, nowM: nowM, nowW: nowW, nowRow: nowRow, lines: lines,
      idle: idle, pips: pipEls, fOk: fOk, fBad: fBad, fHint: fHint, fx: fx, badge: badge,
      li: li, lin: lin, lr: lr, lfill: lfill, lptsN: lptsN, lgain: lgain};
    return t;
  });

  // the eighth screen: everything, as it happens
  var feed = dEl("div", "dm-feed");
  var fh = dEl("div", "dm-mon-head");
  fh.append(dEl("span", "dm-led"), dEl("span", "dm-mon-name", "Mission feed"), dEl("span", "dm-feed-all", "All teams"));
  var stats = dEl("div", "dm-feed-stats");
  var sEls = {};
  [["sub", "Submissions"], ["ok", "Accepted"], ["bad", "Rejected"], ["hint", "Hints"]].forEach(function(p){
    var b = dEl("div", "dm-stat k-" + p[0]);
    var n = dEl("b", null, "0");
    b.append(n, dEl("span", null, p[1]));
    sEls[p[0]] = n;
    stats.appendChild(b);
  });
  var flist = dEl("div", "dm-feed-list");
  var grid = dEl("div", "dm-feed-grid");
  var gEls = {};
  d.challenges.forEach(function(c, ci){
    if(!c.points) return;
    var g = dEl("span", "dm-g");
    g.title = c.title;
    var n = dEl("b", null, "0");
    g.append(dEl("i", null, demoCode(c.category)), n);
    gEls[ci] = {el: g, n: n};
    grid.appendChild(g);
  });
  feed.append(fh, stats, flist, dEl("div", "dm-feed-cap", "Solves per challenge"), grid);
  ui.wall.appendChild(feed);
  demo.feed = {list: flist, stats: sEls, grid: gEls};

  demoRankTeams();
  demoPaintRanks();
  if(demo.open != null) demoDetailRender();
}

/* ---------------- terminal lines ---------------- */
function demoLine(spec, stamp){
  var ln = dEl("div", "dm-line " + spec.k);
  if(stamp) ln.appendChild(dEl("span", "dm-ts", demoClock(demo.data.startsAt + spec.t, true)));
  ln.appendChild(dEl("span", "dm-pr", spec.k === "open" ? "$" : spec.k === "sys" ? "#" : ">"));
  var tx = dEl("span", "dm-tx", spec.text);
  ln.appendChild(tx);
  var v = dEl("span", "dm-v", spec.verdict || "");
  ln.appendChild(v);
  return {ln: ln, tx: tx, v: v};
}
function demoTrim(box, max){ while(box.childNodes.length > max) box.removeChild(box.firstChild); }
function demoPush(t, spec){
  t.hist.push(spec);
  var a = demoLine(spec, false);
  t.el.lines.appendChild(a.ln);
  demoTrim(t.el.lines, DEMO_TERM_MAX);
  var b = null;
  if(demo.open === t.i && demo.dv){
    b = demoLine(spec, true);
    demo.dv.lines.appendChild(b.ln);
    demoTrim(demo.dv.lines, 200);
    demo.dv.term.scrollTop = demo.dv.term.scrollHeight;
  }
  return [a, b];
}

/* A team moved to a different challenge: note it in the terminal and light its tab. */
function demoFocusChal(t, e){
  if(t.cur === e.chal) return;
  var c = demo.data.challenges[e.chal];
  t.cur = e.chal;
  t.since = e.t;
  if(c.points) demoPush(t, {k: "open", t: e.t, text: "open \"" + c.title + "\"", verdict: c.category});
  demoPaintNow(t);
}
function demoPaintNow(t){
  var c = demo.data.challenges[t.cur], el = t.el;
  if(!c) return;
  for(var k in el.tabs) el.tabs[k].classList.toggle("on", k === c.category);
  el.nowT.textContent = c.title;
  el.nowM.textContent = c.points ? c.category + " · " + c.points + " pts" : "Check-in";
  el.nowRow.classList.toggle("done", !!t.solved[t.cur]);
  el.nowRow.classList.add("live");
}

/* An event's turn has come: start typing it on that team's computer. */
function demoBegin(t, e, now, fast){
  demoFocusChal(t, e);
  var text, verdict, cls;
  if(e.k === "checkin"){ text = "check-in " + t.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"); verdict = "✓ ONLINE"; cls = "in"; }
  else if(e.k === "solve"){ text = "submit " + (demo.data.challenges[e.chal].flag || "[flag redacted]"); verdict = "✓ ACCEPTED +" + e.pts; cls = "ok"; }
  else if(e.k === "wrong"){ text = "submit " + e.guess; verdict = "✗ WRONG"; cls = "bad"; }
  else{ text = "hint --open"; verdict = "hint opened (−" + e.cost + ")"; cls = "hnt"; }
  var spec = {k: cls, t: e.t, text: "", verdict: ""};
  var pair = demoPush(t, spec);
  spec.text = text;
  spec.verdict = verdict;
  var chars = Array.from(text);
  t.typing = {e: e, spec: spec, pair: pair, chars: chars, n: -1, at: now, dur: fast ? 0 : Math.min(900, 160 + chars.length * 24)};
  t.el.mon.classList.add("typing");
  pair.forEach(function(p){ if(p) p.ln.classList.add("live"); });
}

/* The typing is done: the verdict lands and the game state moves. */
function demoLand(t, now){
  var ty = t.typing, e = ty.e, d = demo.data, c = d.challenges[e.chal];
  t.typing = null;
  t.el.mon.classList.remove("typing");
  ty.pair.forEach(function(p){
    if(!p) return;
    p.tx.textContent = ty.spec.text;
    p.v.textContent = ty.spec.verdict;
    p.ln.classList.remove("live");
  });
  t.since = e.t;
  var cs = demo.counts;
  if(e.k === "checkin"){
    t.on = true;
    t.el.mon.classList.add("online");
    demoFeed(e, t, "online", "in");
  }else if(e.k === "solve"){
    cs.sub++; cs.ok++;
    t.score += e.pts;
    t.lastT = e.t;
    t.nSolve++;
    t.solved[e.chal] = e.t;
    demo.chalSolves[e.chal]++;
    if(t.el.pips[e.chal]) t.el.pips[e.chal].className = "on";
    var g = demo.feed.grid[e.chal];
    if(g){ g.n.textContent = String(demo.chalSolves[e.chal]); g.el.classList.add("on"); g.el.style.setProperty("--heat", String(Math.min(1, demo.chalSolves[e.chal] / 4))); }
    t.el.fOk.textContent = "✓ " + t.nSolve;
    t.el.nowRow.classList.add("done");
    t.shownWhen = "";
    t.el.nowW.textContent = "";
    var was = demo.leader;
    demoRankTeams();
    demoPaintRanks();
    var lead = demo.order[0];
    var took = lead === t && was !== t;
    demo.leader = lead.score > 0 ? lead : null;
    demoFlash(t, "ok");
    t.el.lgain.textContent = "+" + e.pts;
    demoAnim(t.el.lgain, [{opacity: 0, transform: "translateY(60%)"}, {opacity: 1, transform: "translateY(-10%)", offset: .2}, {opacity: 1, transform: "translateY(-30%)", offset: .8}, {opacity: 0, transform: "translateY(-90%)"}], {duration: 2200, easing: "ease-out"});
    demoAnim(t.el.lin, [{boxShadow: "0 0 0 1px hsl(72 100% 50% / .9), 0 0 2.4em hsl(72 100% 50% / .55)", background: "hsl(72 100% 50% / .22)"}, {boxShadow: "0 0 0 1px hsl(72 100% 50% / 0), 0 0 0 hsl(72 100% 50% / 0)", background: "hsl(72 100% 50% / 0)"}], {duration: 1800, easing: "ease-out"});
    demoFeed(e, t, "+" + e.pts + " " + c.title, "ok");
    if(e.blood){
      demoBadge(t, "First blood");
      demoCall("blood", "First blood", t.name, c.title + " · " + c.category + " · +" + e.pts + (took && was ? " · takes the lead" : ""));
    }else if(took && was){
      demoCall("lead", "New leader", t.name, "Passes " + was.name + " with " + t.score + " pts");
    }else if(e.pts >= 50){
      demoCall("big", "Big solve", t.name, c.title + " · " + c.category + " · +" + e.pts);
    }
    if(e.blood || e.pts >= 50 || (took && was)) demoSpot(t);
  }else if(e.k === "wrong"){
    cs.sub++; cs.bad++;
    t.nWrong++;
    t.tries[e.chal] = (t.tries[e.chal] || 0) + 1;
    t.el.fBad.textContent = "✗ " + t.nWrong;
    demoFlash(t, "bad");
    demoFeed(e, t, "wrong on " + c.title, "bad");
  }else{
    cs.hint++;
    t.nHint++;
    t.el.fHint.textContent = "? " + t.nHint;
    demoFlash(t, "hint");
    demoFeed(e, t, "hint on " + c.title, "hnt");
  }
  var s = demo.feed.stats;
  s.sub.textContent = String(cs.sub); s.ok.textContent = String(cs.ok); s.bad.textContent = String(cs.bad); s.hint.textContent = String(cs.hint);
  if(demo.open === t.i) demoDetailSync();
}

function demoFeed(e, t, text, cls){
  var r = dEl("div", "dm-fl " + cls);
  r.append(dEl("span", "dm-ts", demoClock(demo.data.startsAt + e.t, true)), dEl("b", null, t.name), dEl("span", "dm-fl-t", text));
  var box = demo.feed.list;
  box.insertBefore(r, box.firstChild);
  while(box.childNodes.length > 14) box.removeChild(box.lastChild);
  demoAnim(r, [{opacity: 0, transform: "translateX(-1em)"}, {opacity: 1, transform: "none"}], {duration: 320, easing: "ease-out"});
}

/* ---------------- effects ---------------- */
function demoFlash(t, kind){
  var mon = t.el.mon, fx = t.el.fx;
  var col = kind === "ok" ? "72 100% 50%" : kind === "bad" ? "358 88% 66%" : "36 100% 54%";
  demoAnim(fx, [
    {opacity: kind === "ok" ? .55 : .3, background: "radial-gradient(ellipse at 50% 60%, hsl(" + col + " / .9), hsl(" + col + " / .15) 70%)"},
    {opacity: 0, background: "radial-gradient(ellipse at 50% 60%, hsl(" + col + " / .5), hsl(" + col + " / 0) 70%)"}
  ], {duration: kind === "ok" ? 1500 : 600, easing: "ease-out"});
  demoAnim(mon, [
    {borderColor: "hsl(" + col + ")", boxShadow: "0 0 0 1px hsl(" + col + " / .9), 0 0 3em hsl(" + col + " / " + (kind === "ok" ? ".6" : ".35") + ")"},
    {borderColor: "hsl(" + col + " / 0)", boxShadow: "0 0 0 1px hsl(" + col + " / 0), 0 0 0 hsl(" + col + " / 0)"}
  ], {duration: kind === "ok" ? 2200 : 700, easing: "ease-out", composite: "replace"});
  if(kind === "bad" && demo.spot !== t){
    demoAnim(mon, [
      {transform: "translateX(0)"}, {transform: "translateX(-.45em) skewX(-1.5deg)"}, {transform: "translateX(.4em) skewX(1.2deg)"},
      {transform: "translateX(-.25em)"}, {transform: "translateX(.15em)"}, {transform: "translateX(0)"}
    ], {duration: 380, easing: "linear"});
  }
}
function demoBadge(t, text){
  var b = t.el.badge;
  b.textContent = text;
  b.classList.add("on");
  setTimeout(function(){ b.classList.remove("on"); }, 5200);
}
function demoCall(kind, tag, name, sub){
  if(demo.calls.length > 2) demo.calls.shift();
  demo.calls.push({kind: kind, tag: tag, name: name, sub: sub});
  if(!demo.callBusy) demoCallNext();
}
function demoCallNext(){
  var mine = demo, ui = demo.ui, c = demo.calls.shift();
  if(!c){ demo.callBusy = false; return; }
  demo.callBusy = true;
  ui.call.className = "dm-call on " + c.kind;
  ui.callTag.textContent = c.tag;
  ui.callName.textContent = c.name;
  ui.callSub.textContent = c.sub;
  demoAnim(ui.call, [{opacity: 0, transform: "translate(-50%,-40%) scale(.92)"}, {opacity: 1, transform: "translate(-50%,0) scale(1)"}], {duration: 420, easing: "cubic-bezier(.22,1,.36,1)"});
  demo.callT = setTimeout(function(){
    if(mine !== demo) return;
    ui.call.classList.remove("on");
    demo.callT = setTimeout(function(){ if(mine === demo) demoCallNext(); }, 350);
  }, 2900);
}
/* A big moment pulls that team's computer to the middle of the wall for a beat. */
function demoSpot(t){
  if(demoReduced() || demoNarrow() || demo.open != null) return;
  demoUnspot();
  var mine = demo, mon = t.el.mon;
  var a = mon.getBoundingClientRect(), s = demo.ui.stage.getBoundingClientRect();
  var k = Math.min(1.7, (s.height * .78) / a.height, (s.width * .5) / a.width);
  var dx = (s.left + s.width / 2) - (a.left + a.width / 2), dy = (s.top + s.height * .54) - (a.top + a.height / 2);
  demo.spot = t;
  demo.ui.wall.classList.add("has-spot");
  mon.classList.add("spot");
  mon.style.transform = "translate(" + dx.toFixed(1) + "px," + dy.toFixed(1) + "px) scale(" + k.toFixed(3) + ")";
  demo.spotT = setTimeout(function(){ if(mine === demo) demoUnspot(); }, 3000);
}
function demoUnspot(){
  clearTimeout(demo.spotT);
  var t = demo.spot;
  if(!t) return;
  demo.spot = null;
  demo.ui.wall.classList.remove("has-spot");
  t.el.mon.style.transform = "";
  var mon = t.el.mon;
  setTimeout(function(){ mon.classList.remove("spot"); }, 520);
}

/* Ranks moved: slide the leaderboard tiles and relabel the computers. */
function demoPaintRanks(){
  var top = Math.max(1, demo.order[0].score);
  demo.teams.forEach(function(t){
    var el = t.el;
    if(t.shownRank !== t.rank){
      t.shownRank = t.rank;
      el.li.style.transform = "translateX(" + (t.rank * 100) + "%)";
      el.li.style.zIndex = String(10 - t.rank);
      el.lr.textContent = String(t.rank + 1);
      el.rank.textContent = "#" + (t.rank + 1);
    }
    var lead = t.rank === 0 && t.score > 0;
    el.li.classList.toggle("lead", lead);
    el.mon.classList.toggle("lead", lead);
    el.li.classList.toggle("podium", t.rank < 3 && t.score > 0);
    el.lfill.style.transform = "scaleX(" + (t.score / top).toFixed(3) + ")";
  });
}

/* ---------------- the team view ---------------- */
function demoOpenTeam(i){
  if(!demo || !demo.teams || !demo.teams[i]) return;
  if(demo.phase === "intro") return;
  demoUnspot();
  demo.open = i;
  demo.pin = null;
  demo.touchAt = performance.now();
  demoDetailRender();
}
function demoCloseTeam(){
  if(!demo || demo.open == null) return;
  var t = demo.teams[demo.open];
  demo.open = null;
  demo.dv = null;
  demo.ui.detail.hidden = true;
  demo.ui.detail.textContent = "";
  demo.ui.root.classList.remove("zoom");
  if(t && document.activeElement === document.body){ try{ t.el.mon.focus({preventScroll: true}); }catch(e){} }
}
function demoDetailRender(){
  var ui = demo.ui, t = demo.teams[demo.open], m = demo.model;
  if(!t){ demoCloseTeam(); return; }
  var box = ui.detail;
  box.textContent = "";
  box.hidden = false;
  ui.root.classList.add("zoom");
  var win = dEl("div", "dm-win");
  win.setAttribute("role", "dialog");
  win.setAttribute("aria-label", t.name + ": their screen");

  var bar = dEl("div", "dm-win-bar");
  var back = dEl("button", "dm-btn dm-back", "← Back to the wall");
  back.type = "button";
  back.addEventListener("click", demoCloseTeam);
  var url = dEl("div", "dm-url");
  url.append(dEl("span", "dm-lock", "●"), dEl("span", null, "maxdoubin.com/ctf"), dEl("i", null, " / play"));
  var who = dEl("div", "dm-who");
  var whoN = dEl("b", null, t.name);
  var whoR = dEl("span", "dm-who-rank", "");
  who.append(dEl("span", "dm-led"), whoN, whoR);
  bar.append(back, url, who);

  var stats = dEl("div", "dm-win-stats");
  var sv = {};
  [["score", "Score"], ["rank", "Rank"], ["ok", "Solved"], ["bad", "Wrong guesses"], ["hint", "Hints opened"]].forEach(function(p){
    var s = dEl("div", "dm-ws k-" + p[0]);
    var b = dEl("b", null, "0");
    s.append(b, dEl("span", null, p[1]));
    sv[p[0]] = b;
    stats.appendChild(s);
  });

  var tabs = dEl("div", "dm-tabs");
  tabs.setAttribute("role", "tablist");
  var tabEls = {};
  m.cats.forEach(function(c){
    var b = dEl("button", "dm-tab");
    b.type = "button";
    b.setAttribute("role", "tab");
    var n = dEl("i", null, "");
    b.append(dEl("span", null, c), n);
    b.addEventListener("click", function(){ demo.pin = c; demoDetailSync(); });
    tabEls[c] = {b: b, n: n};
    tabs.appendChild(b);
  });

  var body = dEl("div", "dm-win-body");
  var left = dEl("div", "dm-pane dm-list-pane");
  var skill = dEl("div", "dm-skill");
  var list = dEl("div", "dm-clist");
  left.append(skill, list);
  var mid = dEl("div", "dm-pane dm-chal");
  var right = dEl("div", "dm-pane dm-hist");
  right.appendChild(dEl("div", "dm-pane-h", "Submission history"));
  var term = dEl("div", "dm-term dm-term-big");
  var lines = dEl("div", "dm-lines");
  var idle = dEl("div", "dm-line dm-idle");
  idle.append(dEl("span", "dm-pr", ">"), dEl("span", "dm-cur"));
  term.append(lines, idle);
  right.append(term, dEl("div", "dm-private", "Wrong guesses are shown as typed. Accepted lines show the challenge's official flag."));
  body.append(left, mid, right);

  win.append(bar, stats, tabs, body);
  box.appendChild(win);
  box.onclick = function(e){ if(e.target === box) demoCloseTeam(); };

  t.hist.forEach(function(spec){ lines.appendChild(demoLine(spec, true).ln); });
  demo.dv = {t: t, whoR: whoR, sv: sv, tabs: tabEls, skill: skill, list: list, mid: mid, lines: lines, term: term};
  demoDetailSync();
  term.scrollTop = term.scrollHeight;
  try{ back.focus({preventScroll: true}); }catch(e){}
}
/* Repaints the team view from the team's state. Cheap: a dozen rows at most. */
function demoDetailSync(){
  var dv = demo.dv, d = demo.data;
  if(!dv) return;
  var t = dv.t;
  var curI = t.cur >= 0 ? t.cur : demo.model.intro;
  var cur = d.challenges[curI] || d.challenges[0];
  if(demo.pin && demo.pinFor !== curI && demo.pinFor != null && demo.pinFor !== -2){ demo.pin = null; }
  demo.pinFor = demo.pin ? curI : null;
  var cat = demo.pin || cur.category;

  dv.whoR.textContent = "Rank " + (t.rank + 1) + " of " + demo.teams.length;
  dv.sv.score.textContent = String(t.score);
  dv.sv.rank.textContent = "#" + (t.rank + 1);
  dv.sv.ok.textContent = t.nSolve + " / " + demo.model.real;
  dv.sv.bad.textContent = String(t.nWrong);
  dv.sv.hint.textContent = String(t.nHint);

  demo.model.cats.forEach(function(c){
    var total = 0, done = 0;
    d.challenges.forEach(function(ch, ci){ if(ch.category === c){ total++; if(t.solved[ci] != null || (!ch.points && t.on)) done++; } });
    var x = dv.tabs[c];
    x.b.classList.toggle("on", c === cat);
    x.b.classList.toggle("here", c === cur.category);
    x.b.classList.toggle("full", done === total);
    x.b.setAttribute("aria-selected", c === cat ? "true" : "false");
    x.n.textContent = done + "/" + total;
  });

  dv.skill.textContent = "";
  dv.skill.append(dEl("b", null, cat), dEl("span", null, DEMO_SKILLS[cat] || "A category of challenges"));

  dv.list.textContent = "";
  d.challenges.forEach(function(ch, ci){
    if(ch.category !== cat) return;
    var solved = t.solved[ci] != null || (!ch.points && t.on);
    var row = dEl("div", "dm-crow" + (solved ? " solved" : "") + (ci === curI ? " cur" : ""));
    row.append(dEl("span", "dm-check", solved ? "✓" : ""), dEl("span", "dm-crow-t", ch.title));
    if(ci === curI && !solved) row.appendChild(dEl("span", "dm-crow-w", "working"));
    if(ch.difficulty) row.appendChild(dEl("span", "dm-diff", ch.difficulty));
    row.appendChild(dEl("span", "dm-crow-p", ch.points ? ch.points + " pts" : "check-in"));
    dv.list.appendChild(row);
  });

  var solvedCur = t.solved[curI] != null || (!cur.points && t.on);
  dv.mid.textContent = "";
  dv.mid.className = "dm-pane dm-chal" + (solvedCur ? " solved" : "");
  dv.mid.appendChild(dEl("div", "dm-pane-h", "On screen now"));
  var kick = dEl("div", "dm-chal-kick");
  kick.append(dEl("span", "dm-chip cat", cur.category));
  if(cur.difficulty) kick.appendChild(dEl("span", "dm-chip", cur.difficulty));
  kick.appendChild(dEl("span", "dm-chip pts", cur.points ? cur.points + " pts" : "0 pts"));
  dv.mid.appendChild(kick);
  dv.mid.appendChild(dEl("h2", "dm-chal-title", cur.title));
  dv.mid.appendChild(dEl("p", "dm-chal-skill", (DEMO_SKILLS[cur.category] || "A challenge") + "."));
  var st = dEl("div", "dm-chal-state");
  st.append(dEl("span", "dm-led"), dEl("b", null, solvedCur ? (cur.points ? "Solved" : "Checked in") : "In progress"));
  if(solvedCur && t.solved[curI] != null) st.appendChild(dEl("span", null, "at " + demoClock(d.startsAt + t.solved[curI])));
  dv.mid.appendChild(st);
  var meta = dEl("div", "dm-chal-meta");
  var tries = t.tries[curI] || 0;
  var others = demo.chalSolves[curI] || 0;
  [[String(tries), tries === 1 ? "wrong guess here" : "wrong guesses here"], [others + " / " + demo.teams.length, "teams solved it"]].forEach(function(p){
    var b = dEl("div", "dm-cm");
    b.append(dEl("b", null, p[0]), dEl("span", null, p[1]));
    meta.appendChild(b);
  });
  if(cur.points) dv.mid.appendChild(meta);
  var box = dEl("div", "dm-flagbox");
  box.append(dEl("span", "dm-pr", ">"), dEl("span", "dm-flag-ph", solvedCur ? (cur.flag || "[flag redacted]") : "CTF{...}"), dEl("span", solvedCur ? "dm-flag-ok" : "dm-cur"));
  if(solvedCur) box.lastChild.textContent = "✓ accepted";
  dv.mid.appendChild(box);
}

/* ---------------- the cards over the wall ---------------- */
function demoIntro(){
  var ui = demo.ui, d = demo.data, m = demo.model, card = ui.card;
  card.textContent = "";
  card.className = "dm-card intro";
  card.hidden = false;
  var title = dEl("div", "dm-ctitle", "");
  var boot = dEl("div", "dm-boot");
  var nSub = d.solves.length + d.wrong.length;
  var rows = [
    ["ok", "archive loaded: " + (d.title || "last game")],
    ["ok", m.real + " challenges · " + (m.cats.length - (m.intro >= 0 ? 1 : 0)) + " categories · " + d.teams.length + " teams"],
    ["ok", nSub + " submissions · " + Math.round(d.seconds / 60) + " minutes of play"],
    ["run", "replaying " + (d.subtitle || "the last game") + ", " + demoDate(d.date)]
  ].map(function(r){
    var ln = dEl("div", "dm-boot-ln");
    ln.append(dEl("span", "dm-boot-k " + r[0], r[0] === "ok" ? "[ ok ]" : "[ >> ]"), dEl("span", null, r[1]));
    boot.appendChild(ln);
    return ln;
  });
  card.append(dEl("div", "dm-ck", "South CTA · Capture the Flag"), title, dEl("div", "dm-crule"), boot);
  demo.intro = {title: title, text: (d.name || "The Final Cut").toUpperCase(), rows: rows, shown: "", last: 0};
}
var DEMO_GLYPHS = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%&/<>[]{}=+*";
function demoIntroTick(el, now){
  var it = demo.intro;
  if(!it) return;
  var still = demoReduced();
  it.rows.forEach(function(r, i){ if(el > 1500 + i * 650) r.classList.add("on"); });
  if(now - it.last < 45) return;
  it.last = now;
  var p = still ? 1 : Math.min(1, el / 1900), out = "";
  for(var i = 0; i < it.text.length; i++){
    var ch = it.text.charAt(i);
    out += (ch === " " || i < p * it.text.length) ? ch : DEMO_GLYPHS.charAt(Math.floor(Math.random() * DEMO_GLYPHS.length));
  }
  if(out !== it.shown){ it.shown = out; it.title.textContent = out; }
}
function demoFinalCard(){
  var ui = demo.ui, d = demo.data, card = ui.card, o = demo.order;
  demoCloseTeam();
  demoUnspot();
  card.textContent = "";
  card.className = "dm-card final";
  card.hidden = false;
  card.append(dEl("div", "dm-ck", "Final results · " + (d.subtitle || "") + " · " + demoDate(d.date)), dEl("div", "dm-ctitle small", (d.name || "The Final Cut").toUpperCase()));
  var pod = dEl("div", "dm-podium");
  [1, 0, 2].forEach(function(r){
    var t = o[r];
    if(!t) return;
    var col = dEl("div", "dm-pod p" + (r + 1));
    col.append(dEl("div", "dm-pod-name", t.name), dEl("div", "dm-pod-pts", t.score + " pts"), dEl("div", "dm-pod-sub", t.nSolve + " solved · " + t.nWrong + " wrong"));
    var block = dEl("div", "dm-pod-block");
    block.appendChild(dEl("b", null, String(r + 1)));
    col.appendChild(block);
    pod.appendChild(col);
  });
  var rest = dEl("div", "dm-rest");
  o.slice(3).forEach(function(t){
    var row = dEl("div", "dm-rest-row");
    row.append(dEl("span", "dm-rest-r", String(t.rank + 1)), dEl("span", "dm-rest-n", t.name), dEl("span", "dm-rest-p", t.score + " pts"));
    rest.appendChild(row);
  });
  var cs = demo.counts;
  card.append(pod, rest, dEl("div", "dm-cfoot", cs.ok + " flags captured · " + cs.bad + " wrong guesses · " + cs.hint + " hints · the replay starts again in a moment"));
}

/* ---------------- code rain, kept cheap ---------------- */
function demoRain(now){
  if(demoReduced() || now - (demo.rainAt || 0) < 90) return;
  demo.rainAt = now;
  var cv = demo.ui.rain, cx = cv.getContext("2d");
  if(!cx || !cv.width) return;
  var step = 13;
  if(!demo.rainCols){
    demo.rainCols = [];
    for(var i = 0; i < Math.ceil(cv.width / step); i++) demo.rainCols.push(Math.floor(Math.random() * cv.height / step));
    cx.clearRect(0, 0, cv.width, cv.height);
  }
  cx.fillStyle = "rgba(8,9,11,.16)";
  cx.fillRect(0, 0, cv.width, cv.height);
  cx.font = "11px monospace";
  var cols = demo.rainCols;
  for(var c = 0; c < cols.length; c++){
    if(c % 2 && Math.random() < .6) continue;
    cx.fillStyle = Math.random() < .06 ? "rgba(230,255,160,.9)" : "rgba(180,255,0,.5)";
    cx.fillText(DEMO_GLYPHS.charAt(Math.floor(Math.random() * DEMO_GLYPHS.length)), c * step, cols[c] * step);
    cols[c] = cols[c] * step > cv.height && Math.random() > .96 ? 0 : cols[c] + 1;
  }
}

/* ---------------- the loop ---------------- */
function demoPlayStart(now){
  demo.phase = "play";
  demo.phaseAt = now;
  demo.intro = null;
  demo.ui.card.hidden = true;
  demo.ui.root.classList.add("live");
}
function demoType(now, force){
  var ts = demo.teams;
  for(var i = 0; i < ts.length; i++){
    var t = ts[i], guard = 0;
    while(guard++ < 200){
      if(!t.typing){
        if(!t.queue.length) break;
        demoBegin(t, t.queue.shift(), now, force || t.queue.length > 2 || demoReduced());
      }
      var ty = t.typing;
      var p = ty.dur ? (now - ty.at) / ty.dur : 1;
      if(p >= 1 || force){
        if(!force && ty.dur && now - ty.at < ty.dur + 260){
          // a short beat between the last key and the verdict
          if(ty.n !== ty.chars.length){ ty.n = ty.chars.length; ty.pair.forEach(function(q){ if(q) q.tx.textContent = ty.spec.text; }); }
          break;
        }
        demoLand(t, now);
        continue;
      }
      var n = Math.floor(p * ty.chars.length);
      if(n !== ty.n){
        ty.n = n;
        var s = ty.chars.slice(0, n).join("");
        ty.pair.forEach(function(q){ if(q) q.tx.textContent = s; });
      }
      break;
    }
  }
}
function demoPaint(now){
  var d = demo.data, ui = demo.ui;
  var ck = demoClock(d.startsAt + demo.gt);
  if(ck !== demo.shownClock){ demo.shownClock = ck; ui.clock.textContent = ck; }
  ui.progFill.style.transform = "scaleX(" + (demo.gt / d.seconds).toFixed(4) + ")";
  var slow = now - (demo.slowAt || 0) > 110;
  if(slow) demo.slowAt = now;
  for(var i = 0; i < demo.teams.length; i++){
    var t = demo.teams[i];
    if(t.shown !== t.score){
      var gap = t.score - t.shown;
      t.shown = Math.abs(gap) < .6 ? t.score : t.shown + gap * .12;
      var txt = String(Math.round(t.shown));
      if(txt !== t.shownTxt){ t.shownTxt = txt; t.el.scN.textContent = txt; t.el.lptsN.textContent = txt; }
    }
    if(slow && t.cur >= 0){
      var w = demo.phase === "play" && !t.solved[t.cur] && demo.data.challenges[t.cur].points ? demoSpan(demo.gt - t.since) : "";
      if(w !== t.shownWhen){ t.shownWhen = w; t.el.nowW.textContent = w; }
    }
  }
}
function demoTick(now){
  if(!demo) return;
  demo.raf = requestAnimationFrame(demoTick);
  demoRain(now);
  var d = demo.data;
  if(!d) return;
  var el = now - demo.phaseAt;
  if(demo.phase === "intro"){
    demoIntroTick(el, now);
    if(el >= DEMO_INTRO_MS) demoPlayStart(now);
    return;
  }
  if(demo.phase === "play"){
    demo.gt = Math.min(d.seconds, el / Math.max(1, DEMO_PLAY_MS - DEMO_TAIL_MS) * d.seconds);
    var ev = demo.model.events;
    while(demo.idx < ev.length && ev[demo.idx].t <= demo.gt){ var e = ev[demo.idx++]; demo.teams[e.team].queue.push(e); }
    demoType(now, false);
    demoPaint(now);
    if(demo.gt >= d.seconds && !demo.over){
      demo.over = true;
      demo.ui.root.classList.remove("live");
      demoCall("lead", "Time", "Game over", "Final scores are in");
    }
    if(el >= DEMO_PLAY_MS){
      demoType(now, true);
      // Points the organizer gave or took by hand land at the final whistle, so the
      // podium matches the saved standings.
      (Array.isArray(d.adjust) ? d.adjust : []).forEach(function(a, i){
        if(demo.teams[i] && Number(a)) demo.teams[i].score += Number(a);
      });
      demoRankTeams();
      demo.phase = "final";
      demo.phaseAt = now;
      demoFinalCard();
    }
  }else if(demo.phase === "final"){
    demoPaint(now);
    if(el >= DEMO_FINAL_MS){
      demo.over = false;
      demo.shownClock = "";
      demoCloseTeam();
      demoReset();
      demoPaint(now);
      demoIntro();
      demo.phase = "intro";
      demo.phaseAt = now;
    }
  }
  if(demo.open != null && now - demo.touchAt > DEMO_AUTO_BACK_MS) demoCloseTeam();
}

/* ---------------- start, stop, and staying awake ---------------- */
/* The replay comes from the server. If the server cannot answer (a network that blocks it, a
   database hiccup), a saved copy shipped with the page plays instead, so a showcase screen
   never sits on "Loading". */
async function demoFetchJson(){
  try{
    var ctl = window.AbortController ? new AbortController() : null;
    var t = ctl ? setTimeout(function(){ ctl.abort(); }, 6000) : 0;
    var r = await fetch(API + "/demo", {cache: "no-store", credentials: "same-origin", signal: ctl ? ctl.signal : undefined});
    clearTimeout(t);
    if(r.ok){ var j = await r.json(); if(j && j.ok) return j; }
  }catch(e){}
  try{
    var s = await fetch("/sctactf/demo-replay.json", {cache: "no-cache"});
    if(s.ok) return await s.json();
  }catch(e){}
  return null;
}
async function demoLoad(){
  try{
    var d = await demoFetchJson();
    if(!d || !d.ok || !Array.isArray(d.teams) || !d.teams.length || !Array.isArray(d.challenges) || !Array.isArray(d.solves) || !(d.seconds > 0)) return null;
    d.wrong = Array.isArray(d.wrong) ? d.wrong : [];
    d.hints = Array.isArray(d.hints) ? d.hints : [];
    d.startsAt = Number(d.startsAt) || 0;
    return d;
  }catch(e){ return null; }
}
function demoWake(){
  if(!demo || !navigator.wakeLock || document.hidden) return;
  navigator.wakeLock.request("screen").then(function(l){ if(demo) demo.lock = l; else l.release(); }).catch(function(){});
}
var demoIdleT = 0;
function demoStir(){
  if(!demo) return;
  demo.touchAt = performance.now();
  document.body.classList.remove("demo-idle");
  clearTimeout(demoIdleT);
  demoIdleT = setTimeout(function(){ document.body.classList.add("demo-idle"); }, 2500);
}

async function startDemo(low){
  if(demo) return;
  demoLow = !!low;
  var a = document.activeElement;
  if(a && a.blur) a.blur();
  demo = {ui: demoBuild(), data: null, phase: "intro", phaseAt: performance.now(), open: null, calls: [], touchAt: 0};
  document.body.classList.add("demo");
  if(demoReduced()) document.body.classList.add("demo-still");
  if(demoLow) document.body.classList.add("demo-low");
  try{ history.replaceState(null, "", demoLow ? DEMO_LOW_HASH : DEMO_HASH); }catch(e){}
  demoWake();
  demoStir();
  var card = demo.ui.card;
  card.className = "dm-card intro";
  var wait = dEl("div", "dm-boot");
  var ln = dEl("div", "dm-boot-ln on");
  ln.append(dEl("span", "dm-boot-k run", "[ >> ]"), dEl("span", null, "Loading the replay"), dEl("span", "dm-cur"));
  wait.appendChild(ln);
  card.append(dEl("div", "dm-ck", "South CTA · Capture the Flag"), dEl("div", "dm-ctitle", "THE FINAL CUT"), dEl("div", "dm-crule"), wait);
  card.hidden = false;
  demo.raf = requestAnimationFrame(demoTick);
  var mine = demo, data = null;
  // A showcase screen can start before the network is up. Keep trying, quietly.
  while(mine === demo && !(data = await demoLoad())) await new Promise(function(r){ setTimeout(r, 4000); });
  if(mine !== demo) return;
  demo.model = demoPrepare(data);
  demo.data = data;
  var ui = demo.ui;
  ui.name.textContent = data.name || "The Final Cut";
  ui.sub.textContent = data.subtitle || "South CTA · Cyber II";
  ui.date.textContent = demoDate(data.date);
  ui.speed.textContent = Math.round(data.seconds / ((DEMO_PLAY_MS - DEMO_TAIL_MS) / 1000)) + "x speed";
  demoReset();
  demoPaint(performance.now());
  demoIntro();
  demo.phase = "intro";
  demo.phaseAt = performance.now();
}

function stopDemo(){
  if(!demo) return;
  cancelAnimationFrame(demo.raf);
  clearTimeout(demo.spotT);
  clearTimeout(demo.callT);
  if(demo.lock){ try{ demo.lock.release(); }catch(e){} }
  window.removeEventListener("resize", demo.ui.fit);
  demo.ui.root.remove();
  demo = null;
  clearTimeout(demoIdleT);
  document.body.classList.remove("demo", "demo-idle", "demo-still", "demo-low");
  demoLow = false;
  try{ history.replaceState(null, "", location.pathname + location.search); }catch(e){}
  if(document.fullscreenElement){ try{ document.exitFullscreen(); }catch(e){} }
  setTimeout(function(){ var c = document.getElementById("codeInput"); if(c && !c.closest("[hidden]")) c.focus(); }, 60);
}

document.addEventListener("keydown", function(e){
  if(!demo || e.key !== "Escape") return;
  e.preventDefault();
  if(demo.open != null) demoCloseTeam(); else stopDemo();
});
["pointermove", "pointerdown", "keydown"].forEach(function(ev){ document.addEventListener(ev, demoStir, {passive: true}); });
document.addEventListener("visibilitychange", function(){ if(!document.hidden) demoWake(); });
function demoFromHash(){
  var h = location.hash.toLowerCase();
  if(h === DEMO_HASH) startDemo(false);
  else if(h === DEMO_LOW_HASH) startDemo(true);
}
window.addEventListener("hashchange", demoFromHash);
demoFromHash();
