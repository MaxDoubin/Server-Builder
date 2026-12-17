"use strict";

/* SCTA CTF · the challenges tab (teams only): the notes from the organiser, the team bar,
   one list of challenges per category with everything a challenge can carry (labels, links,
   files, hints, a limit on guesses, a lock), flag submission, renaming the team. */

var playBusy = {};      // challenge id -> true while its flag is with the server
var playOpen = {};      // solved challenges whose text has been opened again
var playLanded = {};    // challenge id -> the moment its "solved" light was shown coming on
var playLocked = null;  // challenge id -> true for the ones that were locked at the last draw
var playSaid = {};      // "hint:<challenge id>" or "file:<challenge id>" -> the line of feedback shown there
var playOpening = {};   // hint id -> true while the server is being asked for it
var playFetching = {};  // file id -> true while it is being downloaded
var playKept = {};      // "flag-<challenge id>" -> what was typed there when its category tab was closed

/* ---------------- challenges (teams only) ---------------- */
function renderPlay(){
  renderNotes($("playNotes"));
  var banner = $("playBanner");
  banner.textContent = "";
  var st = eventState();
  if(S.loaded && st.k === "closed"){
    var d = document.createElement("div"); d.className = "banner bad";
    d.textContent = eventOver()
      ? "The event is over. The challenges are put away; your solves and your score stand."
      : "Submissions are closed. Your teacher can reopen them.";
    banner.appendChild(d);
  }
  var order = challengeOrder();
  var done = {};
  mySolves().forEach(function(s){ done[s.chalId] = s; });
  if(S.myTeam) banner.appendChild(teamBar(order, done));

  var host = $("challengeList");
  host.textContent = "";
  var now = serverNow();
  if(!S.loaded){ playLocked = null; playSaid = {}; }   // a new sign-in starts with nothing remembered
  // On hold until the organizers press START: no time to count down to yet.
  // Over always wins: once the time is up it is over, never "waiting" (the list below shows
  // the challenges put away).
  var over = S.loaded && eventOver();
  if(S.loaded && S.config.waiting && !over){
    host.appendChild(holdCard());
    playLocked = null;
    return;
  }
  // Before the start the server sends no challenges at all: say when, and count down to it.
  if(S.loaded && !over && S.config.startsAt && now < S.config.startsAt){
    host.appendChild(waitCard("Not started yet", "Starts", S.config.startsAt,
      "The challenges show up here by themselves when it starts. Keep this page open."));
    playLocked = null;
    return;
  }
  if(!order.length){
    // Started, but every challenge opens later.
    if(S.loaded && S.upcoming.count > 0 && S.upcoming.nextAt > now){
      host.appendChild(waitCard("Nothing open yet", "The first challenge opens", S.upcoming.nextAt,
        "It shows up here by itself. Keep this page open."));
      return;
    }
    var e = document.createElement("div"); e.className = "card";
    var b = document.createElement("div"); b.className = "empty" + (S.loaded ? "" : " loading");   // .loading: board.css
    var strong = document.createElement("strong"); strong.textContent = S.loaded ? "No challenges yet" : "Loading…";
    b.appendChild(strong);
    if(S.loaded) b.appendChild(document.createTextNode("Your teacher has not published any challenges yet."));
    e.appendChild(b); host.appendChild(e);
    return;
  }

  // A challenge that was locked at the last draw and is not now has just been opened by this
  // team's own solve: its row shows that once.
  var locked = {}, opened = {};
  order.forEach(function(c){
    if(chalLocked(c)) locked[c.id] = true;
    else if(playLocked && playLocked[c.id]) opened[c.id] = true;
  });
  playLocked = locked;

  // One tab per category, the way NCL groups its modules. challengeOrder() keeps each
  // category in one run, so the categories come out in order. Each tab shows how many of its
  // challenges the team has solved, and one category is open at a time (S.playCat).
  // No prototype: a category is typed by the organizer and may be "constructor" or "__proto__".
  var cats = [], byCat = Object.create(null);
  order.forEach(function(c){
    var k = c.category || "Misc";
    if(!byCat[k]){ byCat[k] = []; cats.push(k); }
    byCat[k].push(c);
  });
  var cur = (S.playCat && byCat[S.playCat]) ? S.playCat : cats[0];
  S.playCat = cur;

  var tabs = document.createElement("div"); tabs.className = "cattabs no-proj"; tabs.setAttribute("role", "tablist");
  cats.forEach(function(k){
    var list = byCat[k], got = list.filter(function(c){ return done[c.id]; }).length;
    var b = document.createElement("button"); b.type = "button";
    b.className = "cattab" + (k === cur ? " on" : "") + (got === list.length ? " full" : "");
    b.setAttribute("role", "tab"); b.setAttribute("aria-selected", k === cur ? "true" : "false");
    var nm = document.createElement("span"); nm.className = "cattab-n"; nm.textContent = k;
    var ct = document.createElement("span"); ct.className = "cattab-c" + (got === list.length ? " done" : "");
    ct.textContent = got + "/" + list.length;
    b.appendChild(nm); b.appendChild(ct);
    b.addEventListener("click", function(){
      if(S.playCat === k) return;
      // A flag or written answer half typed in the tab being closed is kept, not thrown away.
      document.querySelectorAll('#challengeList [id^="flag-"]').forEach(function(el){ if(el.value) playKept[el.id] = el.value; });
      S.playCat = k; lastSig = null; render();
    });
    tabs.appendChild(b);
  });
  host.appendChild(tabs);

  var curList = byCat[cur], curGot = curList.filter(function(c){ return done[c.id]; }).length;
  var group = document.createElement("section"); group.className = "catgroup";
  var head = document.createElement("div"); head.className = "cathead";
  var h = document.createElement("h2"); h.className = "marker-unit"; h.textContent = "· " + cur;
  var rule = document.createElement("span"); rule.className = "rule";
  var count = document.createElement("span"); count.className = "cat-count"; count.textContent = curGot + " of " + curList.length + " solved";
  head.appendChild(h); head.appendChild(rule); head.appendChild(count);
  var units = document.createElement("div"); units.className = "units";
  curList.forEach(function(c){
    var card = challengeCard(c);
    if(opened[c.id]) card.classList.add("opened");
    units.appendChild(card);
  });
  group.appendChild(head); group.appendChild(units);
  host.appendChild(group);
  // Back in a tab: what was typed in it before is put back once.
  Object.keys(playKept).forEach(function(id){
    var el = document.getElementById(id);
    if(!el) return;
    if(!el.value){
      el.value = playKept[id];
      if(el.tagName === "TEXTAREA") el.dispatchEvent(new Event("input"));   // the character count
    }
    delete playKept[id];
  });

  var later = upcomingLine();
  if(later) host.appendChild(later);
}

/* ---------------- waiting ----------------
   Every countdown carries its moment in data-until and is put right once a second, by the
   server's clock, so the whole room counts down together. */
function fmtCountdown(ms){
  return ms >= 48 * 3600000 ? Math.floor(ms / 86400000) + " days" : fmtLeft(ms);
}
function countdownEl(at){
  var e = document.createElement("span"); e.className = "data";
  e.dataset.until = String(at);
  e.textContent = fmtCountdown(at - serverNow());
  return e;
}
setInterval(function(){
  if(S.role !== "team" || !S.loaded || document.hidden) return;
  document.querySelectorAll("#view-play [data-until]").forEach(function(e){
    var t = fmtCountdown(Number(e.dataset.until) - serverNow());
    if(e.textContent !== t) e.textContent = t;
  });
}, 1000);

/* The list is not there yet: when it will be, and how long that is from now. */
function waitCard(eyebrow, lead, at, note){
  var card = document.createElement("div"); card.className = "card waitcard";
  var eb = document.createElement("p"); eb.className = "marker-unit"; eb.textContent = "· " + eyebrow;
  var h = document.createElement("h2"); h.className = "wait-title";
  var l1 = document.createElement("span"); l1.textContent = lead + " at " + fmtWhen(at) + ".";
  var l2 = document.createElement("span"); l2.className = "signal-text wait-clock"; l2.setAttribute("role", "timer");
  l2.appendChild(document.createTextNode("In "));
  l2.appendChild(countdownEl(at));
  l2.appendChild(document.createTextNode("."));
  h.appendChild(l1); h.appendChild(document.createTextNode(" ")); h.appendChild(l2);
  var p = document.createElement("p"); p.className = "wait-note"; p.textContent = note;
  card.appendChild(eb); card.appendChild(h); card.appendChild(p);
  return card;
}

/* On hold: the organizers start it with START. A countdown may come first, full screen. */
function holdCard(){
  var card = document.createElement("div"); card.className = "card waitcard";
  var eb = document.createElement("p"); eb.className = "marker-unit"; eb.textContent = "· Not started yet";
  var h = document.createElement("h2"); h.className = "wait-title";
  var l1 = document.createElement("span"); l1.textContent = "Waiting for the start.";
  var l2 = document.createElement("span"); l2.className = "signal-text wait-clock"; l2.textContent = "Get ready.";
  h.appendChild(l1); h.appendChild(document.createTextNode(" ")); h.appendChild(l2);
  var p = document.createElement("p"); p.className = "wait-note";
  p.textContent = "Your teacher starts the event from here. The challenges show up by themselves the moment it starts. Keep this page open.";
  card.appendChild(eb); card.appendChild(h); card.appendChild(p);
  return card;
}

/* Challenges that are published but not open yet: one quiet line under the list, with one
   unlit light for each of them. */
function upcomingLine(){
  var n = Number(S.upcoming.count) || 0, at = Number(S.upcoming.nextAt) || 0;
  if(n < 1) return null;
  var el = document.createElement("p"); el.className = "upnext";
  if(n <= 16){
    var leds = document.createElement("span"); leds.className = "leds"; leds.setAttribute("aria-hidden", "true");
    for(var i = 0; i < n; i++){ var l = document.createElement("span"); l.className = "led"; leds.appendChild(l); }
    el.appendChild(leds);
  }
  var text = document.createElement("span");
  text.appendChild(document.createTextNode(n === 1 ? "1 more challenge is not open yet." : n + " more challenges are not open yet."));
  if(at > serverNow()){
    text.appendChild(document.createTextNode((n === 1 ? " It opens at " : " The next one opens at ") + fmtWhen(at) + ", in "));
    text.appendChild(countdownEl(at));
    text.appendChild(document.createTextNode("."));
  }
  el.appendChild(text);
  return el;
}

/* This team's line of the standings: its total, and the points given or taken by hand. */
function myStanding(){
  var id = myTeamId(), row = null;
  if(id) standings().forEach(function(r){ if(r.team.id === id) row = r; });
  return row;
}
/* One stat tile for the score card: a big value with a small label under it. */
/* One tile of the score card: a big figure, its label, and, if given, a thin meter (0 to 1)
   or any other node under it. */
function statTile(value, label, cls, extra){
  var t = document.createElement("div"); t.className = "sc-tile" + (cls ? " " + cls : "");
  var v = document.createElement("div"); v.className = "sc-val"; v.textContent = value;
  var l = document.createElement("div"); l.className = "sc-lab"; l.textContent = label;
  t.appendChild(v); t.appendChild(l);
  if(typeof extra === "number"){
    var m = document.createElement("div"); m.className = "sc-meter"; m.setAttribute("aria-hidden", "true");
    var i = document.createElement("i"); i.style.width = Math.max(0, Math.min(100, Math.round(extra * 100))) + "%";
    m.appendChild(i); t.appendChild(m);
  } else if(extra) t.appendChild(extra);
  return t;
}
/* Every team as one pip, best first, with this team's lit: where it stands at a glance. */
function rankPips(){
  var rows = standings(), box = document.createElement("div");
  box.className = "sc-pips"; box.setAttribute("aria-hidden", "true");
  if(rows.length > 24) return null;
  rows.forEach(function(r){
    var p = document.createElement("span");
    p.className = "sc-pip" + (S.myTeam && r.team.id === S.myTeam.id ? " me" : "");
    box.appendChild(p);
  });
  return box;
}
/* The score card's lower part: one light per challenge, and points from the teacher. */
function scoreLights(wrap, order, done){
  var bar = document.createElement("div"); bar.className = "lrow sc-leds-row";
  var myS = mySolves(), row = myStanding();
  var score = document.createElement("div"); score.className = "tb-score";
  var sm = document.createElement("div"); sm.className = "tb-count";
  if(S.loaded) sm.textContent = nSolvesText(myS.length) + " of " + order.length;
  score.appendChild(sm);
  if(order.length){
    // One light per challenge, in the order below, the same lights as the team's scoreboard row.
    var leds = document.createElement("div"); leds.className = "leds tb-leds"; leds.setAttribute("role", "img");
    var lit = 0, g = null, cat = null;
    order.forEach(function(c){
      var k = c.category || "Misc";
      if(k !== cat){ cat = k; g = document.createElement("span"); g.className = "leds"; leds.appendChild(g); }
      var l = document.createElement("span"); l.className = "led" + (done[c.id] ? " signal" : "");
      if(done[c.id]) lit++;
      g.appendChild(l);
    });
    leds.setAttribute("aria-label", lit + " of " + order.length + " challenges solved");
    score.appendChild(leds);
  }
  bar.appendChild(score);
  wrap.appendChild(bar);
  // Points the organizer gave or took by hand: each one, with its reason and when.
  if(row && row.adjustments.length){
    var adj = document.createElement("div"); adj.className = "lrow tb-adj";
    var ak = document.createElement("span"); ak.className = "label"; ak.textContent = "From your teacher";
    adj.appendChild(ak);
    adj.appendChild(adjustList(row.adjustments, true));
    wrap.appendChild(adj);
  }
}
/* The team's score card, the first thing it sees: who it is, where it stands against the
   other teams, how accurate its guesses are, how much of the board it has, and the time left.
   This replaces the old thin team bar. */
function teamBar(order, done){
  var wrap = document.createElement("div"); wrap.className = "row-list teambar scorecard no-proj";
  // Before the start there is nothing to score yet: the card is the name and the time to go.
  var soon = !!(S.loaded && eventState().k === "soon");
  var sc = S.loaded && !soon ? scoreCard() : null;

  // Top line: who you are, a frozen badge and the time left, and the rename button.
  var top = document.createElement("div"); top.className = "sc-top";
  var who = document.createElement("div"); who.className = "tb-who";
  var lab = document.createElement("span"); lab.className = "label"; lab.textContent = "Playing as";
  var name = document.createElement("span"); name.className = "tb-name"; name.textContent = S.myTeam.name;
  who.appendChild(lab); who.appendChild(document.createTextNode(" ")); who.appendChild(name);
  top.appendChild(who);

  var badges = document.createElement("div"); badges.className = "sc-badges";
  if(S.loaded && S.config.freeze){
    var fb = document.createElement("span"); fb.className = "frozen-badge";
    fb.title = "The scoreboard every team sees stopped moving" + (S.config.frozenAt ? " at " + fmtTime(S.config.frozenAt) : "") + ". Your own score keeps counting.";
    var fl = document.createElement("span"); fl.className = "led amber"; fl.setAttribute("aria-hidden", "true");
    var ft = document.createElement("span"); ft.textContent = "Standings frozen";
    fb.appendChild(fl); fb.appendChild(ft);
    badges.appendChild(fb);
  }
  if(soon){
    var sw = document.createElement("span"); sw.className = "sc-left";
    var sl = document.createElement("span"); sl.className = "led cyan"; sl.setAttribute("aria-hidden", "true");
    sw.appendChild(sl);
    if(S.config.waiting){
      var swt = document.createElement("span"); swt.className = "sc-left-w"; swt.textContent = "Waiting to start";
      sw.appendChild(swt);
    } else {
      sw.appendChild(countdownEl(S.config.startsAt));
      var sww = document.createElement("span"); sww.className = "sc-left-w"; sww.textContent = "to start";
      sw.appendChild(sww);
    }
    badges.appendChild(sw);
  }
  var left = S.loaded && !soon ? endsIn() : 0;
  if(left > 0){
    var ch = document.createElement("span"); ch.className = "sc-left" + (left < 5 * 60000 ? " soon" : "");
    var cl = document.createElement("span"); cl.className = "led " + (left < 5 * 60000 ? "danger" : "cyan"); cl.setAttribute("aria-hidden", "true");
    ch.appendChild(cl);
    ch.appendChild(countdownEl(S.config.endsAt));
    var cw = document.createElement("span"); cw.className = "sc-left-w"; cw.textContent = "left";
    ch.appendChild(cw);
    badges.appendChild(ch);
  }
  if(S.config.renames !== 0 && !S.open.me){
    var rn = mkBtn("ghost sc-rename", "Rename team");
    rn.addEventListener("click", function(){ openEditor("me"); });
    badges.appendChild(rn);
  }
  top.appendChild(badges);
  wrap.appendChild(top);

  // The four tiles, the way an NCL score card reads: points, standing, accuracy, completion.
  if(sc){
    var tiles = document.createElement("div"); tiles.className = "sc-tiles";
    tiles.appendChild(statTile(fmtScore(sc.points), "Points", "sc-points"));
    tiles.appendChild(statTile(sc.rank ? "#" + sc.rank : "–", sc.teams ? "Rank of " + sc.teams + (sc.frozen ? " · frozen" : "") : "Rank", "sc-rank", rankPips()));
    tiles.appendChild(statTile(sc.tries ? pct(sc.accuracy) : "–", sc.tries ? "Accuracy · " + sc.solved + " of " + sc.tries + " tries" : "Accuracy · no tries yet", "sc-acc", sc.tries ? sc.accuracy : 0));
    tiles.appendChild(statTile(pct(sc.completion), "Completion · " + sc.solved + " of " + sc.total, "sc-comp", sc.completion));
    wrap.appendChild(tiles);
    if(S.config.freeze && sc.frozenPoints !== sc.points){
      var fz = document.createElement("div"); fz.className = "tb-frozen";
      fz.textContent = "The frozen scoreboard shows " + nPoints(sc.frozenPoints) + " for your team. Your real score keeps counting.";
      wrap.appendChild(fz);
    }
  }

  if(soon) wrap.classList.add("is-waiting");
  else scoreLights(wrap, order, done);
  if(S.open.me && S.config.renames !== 0){
    wrap.appendChild(editorRow("me", {label:"New team name", value:S.myTeam.name, max:60, save: async function(v){
      var res = await apiPost("/team/rename", {code: S.code, name: v}, {"x-token": S.token || ""});
      if(res.status === 403){ signOut(CODE_GONE); return null; }
      if(res.data && res.data.ok){ S.myTeam.name = res.data.teamName; saveSession(); return null; }
      return (res.data && res.data.reason) ? res.data.reason : "Could not rename the team.";
    }}));
  }
  return wrap;
}

/* Once the event is over: the challenge is put away. One quiet row with its light, its
   points, its name and whether this team solved it. No text, hints, files or flag box. */
function overCard(c, solve){
  var el = document.createElement("div");
  el.className = "ch over" + (solve ? " solved" : "");
  el.id = "ch-" + c.id;
  el.appendChild(railFor(c, solve, false));
  var main = document.createElement("div"); main.className = "ch-main";
  var t = document.createElement("h3"); t.className = "ch-title"; t.textContent = c.title;
  main.appendChild(t);
  el.appendChild(main);
  var act = document.createElement("div"); act.className = "ch-act";
  var bar = document.createElement("div"); bar.className = "solvedbar";
  var line = document.createElement("span");
  line.textContent = solve ? "Solved by your team" : "Not solved";
  bar.appendChild(line);
  if(solve && solve.at){
    bar.appendChild(document.createTextNode("  ·  "));
    bar.appendChild(agoEl("span", solve.at));
  }
  act.appendChild(bar);
  el.appendChild(act);
  return el;
}

/* ---------------- the challenge text ----------------
   Whatever the organiser typed, shown as typed: mono, line breaks kept, nothing cut off.
   A paragraph that is one unbroken run of characters (ciphertext, a hash, a blob of base64)
   is set apart in a well so it can be picked out and copied cleanly, and web addresses
   become links. Two marks are read, the two people type without thinking: lines between
   two lines of three backticks are a block of code and keep their spacing exactly, and a
   phrase in single backticks is set as code within its line. Everything is built with text
   nodes; no markup is ever read from the text. */
function looksLikeData(par){
  if(par.length < 8 || /\s/.test(par.replace(/\n/g, "")) || /^https?:\/\//i.test(par)) return false;
  var bare = par.replace(/[.,;:!?]+$/, "");
  return /[0-9{}=+\/_\\|<>\[\]#$%^]/.test(bare) || /^[A-Z\n]+$/.test(bare) || bare.length >= 24;
}
/* A long hex or base64 string has to break somewhere. Let it break between bytes
   (or base64 quads), never in the middle of one. Copying it still gives one string. */
function appendBreakable(host, text){
  var size = /^[0-9a-fA-F\n]+$/.test(text) ? 2 : /^[A-Za-z0-9+\/=\n]+$/.test(text) ? 4 : 0;
  if(!size || text.length < 24){ host.appendChild(document.createTextNode(text)); return; }
  text.split("\n").forEach(function(line, li){
    if(li) host.appendChild(document.createTextNode("\n"));
    for(var i = 0; i < line.length; i += size){
      if(i) host.appendChild(document.createElement("wbr"));
      host.appendChild(document.createTextNode(line.slice(i, i + size)));
    }
  });
}
function appendWithLinks(host, text){
  var re = /https?:\/\/[^\s<>"']+/gi, at = 0, m;
  while((m = re.exec(text))){
    var url = m[0].replace(/[.,;:!?)\]}]+$/, "");
    if(m.index > at) host.appendChild(document.createTextNode(text.slice(at, m.index)));
    var a = document.createElement("a");
    a.href = url; a.textContent = url; a.target = "_blank"; a.rel = "noopener noreferrer";
    host.appendChild(a);
    at = m.index + url.length;
    re.lastIndex = at;
  }
  if(at < text.length) host.appendChild(document.createTextNode(text.slice(at)));
}
/* A run of text with `code` in it. What is inside the backticks is shown exactly, and is
   never turned into a link. */
function appendRich(host, text){
  var re = /`([^`\n]+)`/g, at = 0, m;
  while((m = re.exec(text))){
    if(m.index > at) appendWithLinks(host, text.slice(at, m.index));
    var code = document.createElement("code"); code.className = "ch-inline"; code.textContent = m[1];
    host.appendChild(code);
    at = m.index + m[0].length;
  }
  if(at < text.length) appendWithLinks(host, text.slice(at));
}
function descriptionBlock(text){
  var box = document.createElement("div"); box.className = "ch-desc";
  var prose = [], code = null;
  function flushProse(){
    prose.join("\n").split(/\n[ \t]*\n+/).forEach(function(par){
      par = par.replace(/^\n+/, "").replace(/\s+$/, "");
      if(!par) return;
      var p = document.createElement("p"), one = /^`([^`\n]+)`$/.exec(par);
      if(one){ p.className = "ch-data"; appendBreakable(p, one[1]); }
      else if(looksLikeData(par)){ p.className = "ch-data"; appendBreakable(p, par); }
      else appendRich(p, par);
      box.appendChild(p);
    });
    prose = [];
  }
  function flushCode(){
    while(code.length && !code[code.length - 1].trim()) code.pop();
    if(code.length){
      var pre = document.createElement("pre"); pre.className = "ch-code";
      var c = document.createElement("code"); c.textContent = code.join("\n");
      pre.appendChild(c); box.appendChild(pre);
    }
    code = null;
  }
  String(text).replace(/\r\n?/g, "\n").split("\n").forEach(function(line){
    if(code === null){
      // Three backticks open a block. A word after them (the language) is allowed and not shown.
      if(/^ {0,3}```[^`]*$/.test(line)){ flushProse(); code = []; }
      else prose.push(line);
    }
    else if(/^ {0,3}```\s*$/.test(line)) flushCode();
    else code.push(line);
  });
  if(code !== null) flushCode();   // a block that was never closed runs to the end
  flushProse();
  return box;
}

/* ---------------- feedback that outlives a redraw ---------------- */
function keptMsg(id){
  var kept = S.msgs[id];
  if(kept && Date.now() - kept.at < 12000) return kept;
  delete S.msgs[id];
  return null;
}
/* The same for the hint and file lines of a card, which are not about its flag. */
function paintSaid(el, key){
  var kept = playSaid[key];
  if(kept && Date.now() - kept.at >= 12000){ delete playSaid[key]; kept = null; }
  el.className = kept ? kept.cls : "msg";
  el.textContent = kept ? kept.text : "";
}
function say(key, cls, text){
  var at = Date.now();
  playSaid[key] = {cls: cls, text: text, at: at};
  setTimeout(function(){
    if(!playSaid[key] || playSaid[key].at !== at) return;
    delete playSaid[key];
    var el = $("say-" + key);
    if(el) paintSaid(el, key);
  }, 12050);
}
function saidLine(key){
  var el = document.createElement("div");
  el.id = "say-" + key; el.setAttribute("role", "status");
  paintSaid(el, key);
  return el;
}

/* ---------------- guesses, where a challenge limits them ----------------
   One light per guess while there are few enough to count at a glance: lit for a guess the
   team still has, out for one it has used. The words always say the number. */
function leftLine(c){
  if(!(Number(c.maxAttempts) > 0)) return null;
  var el = document.createElement("div"); el.id = "left-" + c.id;
  paintLeft(c, el);
  return el;
}
function paintLeft(c, el){
  var cap = Number(c.maxAttempts) || 0, left = guessesLeft(c);
  el.className = "ch-left" + (left === 0 ? " none" : left === 1 ? " last" : "");
  el.textContent = "";
  var leds = document.createElement("span"); leds.className = "leds"; leds.setAttribute("aria-hidden", "true");
  var lit = left === 1 ? " amber" : " cyan", i, l;
  if(cap <= 10){
    for(i = 0; i < cap; i++){ l = document.createElement("span"); l.className = "led" + (i < left ? lit : ""); leds.appendChild(l); }
  } else {
    l = document.createElement("span"); l.className = "led" + (left === 0 ? "" : lit); leds.appendChild(l);
  }
  var t = document.createElement("span");
  t.textContent = left === 0 ? "No guesses left. Your team has used all " + cap + "."
    : left === 1 ? "Last guess: 1 of " + cap + " left."
    : left + " of " + cap + " guesses left";
  el.appendChild(leds); el.appendChild(t);
}

/* ---------------- sending a flag ---------------- */
/* Put a card's message, button and field in the state the data says. */
function paintParts(c, msg, btn, inp, left){
  var busy = !!playBusy[c.id], kept = keptMsg(c.id), closed = eventState().k === "closed";
  var out = guessesLeft(c) === 0;
  msg.className = kept ? kept.cls : "msg";
  msg.textContent = kept ? kept.text : "";
  if(btn){
    btn.disabled = busy || closed || out;
    btn.textContent = busy ? (btn.dataset.busy || "Checking…") : btn.dataset.idle;
    if(busy) btn.setAttribute("aria-busy", "true"); else btn.removeAttribute("aria-busy");
  }
  if(inp){
    inp.disabled = closed || out;
    // Out of guesses, the box says so itself, so it cannot be read as an empty box waiting.
    if(inp.tagName === "INPUT") inp.placeholder = out ? "No guesses left" : "flag{…}";
    if(kept && kept.bad) inp.setAttribute("aria-invalid", "true"); else inp.removeAttribute("aria-invalid");
  }
  if(left) paintLeft(c, left);
}
/* The card may have been redrawn while its flag was with the server, so find the live
   elements again by id rather than trusting the ones the click came from. */
function paintCard(c){
  var msg = $("msg-" + c.id);
  if(!msg) return;
  var card = msg.closest(".ch");
  var form = card.querySelector("form.submit-row");
  if(form) card.classList.toggle("out", guessesLeft(c) === 0);
  paintParts(c, msg, card.querySelector(".ch-act button.go"), $("flag-" + c.id), $("left-" + c.id));
}
function sayOn(c, cls, text, bad){
  var at = Date.now();
  S.msgs[c.id] = {cls:cls, text:text, at:at, bad:!!bad};   // bad: the flag itself was wrong
  // The message has had its twelve seconds: take it down, unless a newer one replaced it.
  setTimeout(function(){
    if(S.msgs[c.id] && S.msgs[c.id].at === at){ delete S.msgs[c.id]; paintCard(c); }
  }, 12050);
}
/* "A", "A and B", "A, B and C". */
function listOf(names){
  return names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}
/* One request path for both kinds of challenge: a typed flag, or a one-click point. */
async function sendFlag(c, flag){
  if(playBusy[c.id]) return;
  // Was the keyboard on this challenge? Asked now: the button is about to be disabled while
  // it waits, and a disabled button lets go of the focus.
  var here = document.activeElement;
  var held = !!(here && here.closest && here.closest("#ch-" + c.id));
  playBusy[c.id] = true;
  delete S.msgs[c.id];
  paintCard(c);
  var res = null, lost = false, code = S.code;
  try{
    res = await apiPost("/submit", {code: code, challengeId: c.id, flag: flag}, {"x-token": S.token || ""});
  }catch(err){ lost = true; }
  delete playBusy[c.id];
  if(S.code !== code) return;   // left, or signed out, while the answer was in the air
  if(lost){
    sayOn(c, "msg err", "Could not reach the server. Check your connection and try again.");
  } else if(res.status === 403){
    signOut(CODE_GONE); return;
  } else if(res.data && res.data.pending){
    // A written answer for the teacher to mark. The server has it (HTTP 202): that is a
    // success, even though nothing is scored yet. (`ok` is false on purpose, for old pages.)
    delete S.open["ans:" + c.id];
    if(held) S.focusNext = "ansedit-" + c.id;   // the box is gone: the keyboard goes to Change answer
    if(res.data.state) applyState(res.data.state);
    sayOn(c, "msg ok", res.data.reason || "Sent. Your answer is waiting to be marked.");
    S.msgs[c.id].pending = true;   // true only while the answer waits: see challengeCard()
    if(res.data.state){ lastSig = stateSig(); render(); }
    else pull();
    return;
  } else if(res.data && res.data.ok){
    var p = Number(res.data.points)||0;
    var behind = S.challenges.filter(chalLocked).map(function(x){ return x.id; });
    var inp = $("flag-" + c.id);
    if(inp) inp.value = "";
    // The form is about to be replaced by the solved row: keep the keyboard on this challenge.
    if(held) S.focusNext = "sum-" + c.id;
    if(res.data.state) applyState(res.data.state);
    // Solving this one may have opened what sat behind it. The reply already carries its text.
    var opened = behind.map(chalById).filter(function(x){ return x && !chalLocked(x); }).map(function(x){ return x.title; });
    sayOn(c, "msg ok", "Correct. +" + p + (p===1?" point.":" points.")
      + (opened.length ? " " + listOf(opened) + (opened.length === 1 ? " is" : " are") + " now open." : ""));
    if(res.data.state){ lastSig = stateSig(); render(); }
    else pull();
    var won = null;
    mySolves().forEach(function(s){ if(s.chalId === c.id) won = s; });
    solveFx(c, p, opened, won ? Number(won.bonus) || 0 : 0);
    return;
  } else {
    // Too many guesses is a wait, not a wrong answer: it gets the warning colour.
    sayOn(c, res.status === 429 ? "msg wait" : "msg err",
      (res.data && res.data.reason) ? res.data.reason : ("Could not submit (HTTP " + res.status + ")."),
      res.status === 200);
    // 423: the challenge has just been put behind another one (or a teammate's device is ahead
    // of this one). The sentence says which. Ask again, so the row is drawn as it now stands.
    if(res.status === 423) pull();
    // Where guesses are limited the reply says how many are left. Show that at once, on this
    // card only, so the field keeps its text and its shake.
    var cap = Number(c.maxAttempts) || 0;
    if(cap > 0){
      if(typeof res.data.left === "number"){ S.myAttempts[c.id] = Math.max(0, cap - res.data.left); lastSig = stateSig(); }
      else pull();
    }
  }
  paintCard(c);
  var field = $("flag-" + c.id);
  // Sent with the button, which let go of the focus while it waited: give it back to the field.
  if(held && field && !field.disabled && (!document.activeElement || document.activeElement === document.body)) field.focus();
  // A wrong flag sent with Enter: select it, so the next paste or keystroke replaces it.
  if(field && S.msgs[c.id] && S.msgs[c.id].bad){
    // The field shakes once, the way the code screen says no. (Off and on again, so a second wrong flag shakes too.)
    field.classList.remove("refused"); void field.offsetWidth; field.classList.add("refused");
    if(document.activeElement === field) field.select();
  }
}

/* ---------------- the moment a flag lands ---------------- */
/* A short terminal types out the check, then ACCESS GRANTED and the points. It is decoration only:
   hidden from screen readers (the card's own message already says "Correct. +N points"), it never
   takes the focus, and any click or key puts it away. Under reduced motion it shows still and
   leaves sooner. Only the device that sent the flag sees it. */
var fxRun = 0;
var FX_TAGS = ["PRINT IT.", "CHECK THE GATE. CLEAN.", "CUT. PERFECT TAKE.", "THAT'S A WRAP ON THIS ONE.", "MOVING ON TO THE NEXT SETUP."];
var FX_GLYPHS = "0123456789ABCDEF#$%&*+=<>/\\|";
function fxEl(tag, cls, text){
  var e = document.createElement(tag);
  if(cls) e.className = cls;
  if(text != null) e.textContent = text;
  return e;
}
function fxHex(n){
  var s = "";
  for(var i = 0; i < n; i++) s += FX_GLYPHS.charAt(Math.floor(Math.random() * 16));
  return s;
}
function solveFx(c, points, opened, firstBonus){
  var old = $("solveFx");
  if(old) old.remove();
  var run = ++fxRun;
  var calm = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var alive = function(){ return run === fxRun && box.isConnected; };
  var later = function(ms, fn){ setTimeout(function(){ if(alive()) fn(); }, calm ? 0 : ms); };

  var box = fxEl("div", "sfx"); box.id = "solveFx"; box.setAttribute("aria-hidden", "true");
  var rain = fxEl("canvas", "sfx-rain");
  var term = fxEl("div", "sfx-term");
  var bar = fxEl("div", "sfx-bar");
  bar.appendChild(fxEl("i")); bar.appendChild(fxEl("i")); bar.appendChild(fxEl("i"));
  bar.appendChild(fxEl("span", null, "crew@silverreel: ~/final-cut"));
  var body = fxEl("div", "sfx-body");
  term.appendChild(bar); term.appendChild(body);
  box.appendChild(rain); box.appendChild(term);
  document.body.appendChild(box);

  // The lines it types. A status of "" is a prompt line; anything else is a check with its result.
  var lines = [
    {text: "./submit --target \"" + c.title + "\"", prompt: true},
    {text: "uplink to the scoreboard", st: "OK"},
    {text: "flag checked", st: "MATCH"},
    {text: "solve logged \u00b7 ticket " + fxHex(8), st: "OK"},
    {text: (c.category || "challenge") + (c.difficulty ? " \u00b7 " + c.difficulty : ""), st: "CLEARED"}
  ];
  (opened || []).forEach(function(t){ lines.push({text: "unlocked: " + t, st: "OPEN", tone: "cyan"}); });
  if(firstBonus > 0) lines.push({text: "first team to solve it", st: "+" + firstBonus, tone: "amber"});

  var t = 140;
  lines.forEach(function(ln){
    var row = fxEl("div", "sfx-line" + (ln.prompt ? " prompt" : "") + (ln.tone ? " " + ln.tone : ""));
    if(ln.prompt) row.appendChild(fxEl("span", "sfx-ps", "$"));
    var label = fxEl("span", "sfx-txt");
    row.appendChild(label);
    var lead = null, st = null;
    if(!ln.prompt){
      lead = fxEl("span", "sfx-lead"); st = fxEl("span", "sfx-st", "[ " + ln.st + " ]");
      row.appendChild(lead); row.appendChild(st);
    }
    var at = t;
    later(at, function(){
      body.appendChild(row);
      if(calm){ label.textContent = ln.text; row.classList.add("done"); return; }
      var n = 0, step = Math.max(1, Math.ceil(ln.text.length / 14));
      (function type(){
        if(!alive()) return;
        n = Math.min(ln.text.length, n + step);
        label.textContent = ln.text.slice(0, n);
        if(n < ln.text.length) setTimeout(type, 12);
        else setTimeout(function(){ if(alive()) row.classList.add("done"); }, 70);
      })();
    });
    t += ln.prompt ? 260 : 170;
  });

  // Then the big line, which decodes out of noise, and the points, which count up.
  var head = fxEl("div", "sfx-head");
  var big = fxEl("div", "sfx-big");
  var pts = fxEl("div", "sfx-pts");
  var tag = fxEl("div", "sfx-tag", FX_TAGS[Math.floor(Math.random() * FX_TAGS.length)]);
  head.appendChild(big); head.appendChild(pts); head.appendChild(tag);
  var word = "ACCESS GRANTED", total = Number(points) || 0;
  later(t + 120, function(){
    term.appendChild(head);
    box.classList.add("granted");
    if(calm){ big.textContent = word; pts.textContent = "+" + total + (total === 1 ? " POINT" : " POINTS"); head.classList.add("done"); return; }
    var start = performance.now(), dur = 560;
    (function decode(now){
      if(!alive()) return;
      var k = Math.min(1, (now - start) / dur), out = "";
      for(var i = 0; i < word.length; i++){
        var ch = word.charAt(i);
        out += (ch === " " || i < Math.floor(k * word.length)) ? ch : FX_GLYPHS.charAt(Math.floor(Math.random() * FX_GLYPHS.length));
      }
      big.textContent = out;
      var shown = Math.round(total * Math.min(1, k * 1.2));
      pts.textContent = "+" + shown + (total === 1 ? " POINT" : " POINTS");
      if(k < 1) requestAnimationFrame(decode);
      else { big.textContent = word; pts.textContent = "+" + total + (total === 1 ? " POINT" : " POINTS"); head.classList.add("done"); }
    })(start);
  });

  // Code falling behind the terminal. Stops itself when the effect goes.
  if(!calm && rain.getContext){
    var ctx = rain.getContext("2d");
    var dpr = Math.min(1.5, window.devicePixelRatio || 1);
    var W = window.innerWidth, H = window.innerHeight, size = 15;
    rain.width = Math.round(W * dpr); rain.height = Math.round(H * dpr);
    ctx.scale(dpr, dpr);
    var cols = Math.ceil(W / size), drops = [];
    for(var i = 0; i < cols; i++) drops.push(Math.random() * -H / size);
    ctx.font = "600 " + (size - 2) + "px " + "JetBrains Mono, ui-monospace, monospace";
    var last = 0;
    (function fall(now){
      if(!alive()) return;
      if(now - last > 45){
        last = now;
        ctx.fillStyle = "rgba(4,5,6,.16)";
        ctx.fillRect(0, 0, W, H);
        for(var j = 0; j < cols; j++){
          var y = drops[j] * size;
          if(y > 0){
            ctx.fillStyle = Math.random() < .08 ? "rgba(236,255,180,.95)" : "rgba(204,255,0,.55)";
            ctx.fillText(FX_GLYPHS.charAt(Math.floor(Math.random() * FX_GLYPHS.length)), j * size, y);
          }
          drops[j] += 1;
          if(y > H && Math.random() > .96) drops[j] = 0;
        }
      }
      requestAnimationFrame(fall);
    })(0);
  }

  // Away again: on its own after a few seconds, or at once on any click or key.
  var gone = false;
  function away(fast){
    if(gone || !box.isConnected) return;
    gone = true;
    document.removeEventListener("keydown", onKey, true);
    box.classList.add("off");
    setTimeout(function(){ box.remove(); }, calm ? 0 : (fast ? 180 : 380));
  }
  function onKey(){ away(true); }
  box.addEventListener("click", function(){ away(true); });
  document.addEventListener("keydown", onKey, true);
  requestAnimationFrame(function(){ box.classList.add("on"); });
  setTimeout(function(){ if(run === fxRun) away(false); }, calm ? 1800 : t + 2700);
}

/* ---------------- what a challenge can carry: links, files, hints ---------------- */
/* A named part of a card: its tracked label, then its content. */
function cardPart(name, cls){
  var sec = document.createElement("div"); sec.className = "ch-sec " + cls;
  var k = document.createElement("span"); k.className = "label ch-sec-k"; k.textContent = name;
  var body = document.createElement("div"); body.className = "ch-sec-body";
  sec.appendChild(k); sec.appendChild(body);
  return {el: sec, body: body};
}

function linksBlock(c){
  var part = null, ul = null;
  (c.links || []).forEach(function(l){
    var url = String((l && l.url) || "");
    if(!/^https:\/\//i.test(url)) return;   // the server keeps https only; nothing else is ever made a link
    if(!part){ part = cardPart("Links", "ch-links"); ul = document.createElement("ul"); ul.className = "ch-list"; part.body.appendChild(ul); }
    var li = document.createElement("li"), a = document.createElement("a");
    a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.textContent = String(l.label || "") || url.replace(/^https:\/\//i, "");
    li.appendChild(a);
    // The label is the organiser's. Where it leads is said beside it.
    var host = "";
    try{ host = new URL(url).hostname.replace(/^www\./i, ""); }catch(e){ host = ""; }
    if(host && a.textContent.toLowerCase().indexOf(host.toLowerCase()) < 0){
      var h = document.createElement("span"); h.className = "link-host"; h.textContent = host;
      li.appendChild(h);
    }
    ul.appendChild(li);
  });
  return part ? part.el : null;
}

function paintFileBtn(btn, id){
  var busy = !!playFetching[id];
  btn.disabled = busy;
  btn.textContent = busy ? "Fetching…" : "Download";
  if(busy) btn.setAttribute("aria-busy", "true"); else btn.removeAttribute("aria-busy");
}
async function getFile(c, f){
  if(playFetching[f.id]) return;
  var key = "file:" + c.id, code = S.code, err = "";
  playFetching[f.id] = true;
  delete playSaid[key];
  function repaint(){
    var btn = $("file-" + f.id), line = $("say-" + key);
    if(btn) paintFileBtn(btn, f.id);
    if(line) paintSaid(line, key);
  }
  repaint();
  var status = 0;
  try{ await downloadFile(f.id); }
  catch(e){
    // A refusal comes with a sentence from the server. Anything else is the connection.
    status = (e && e.status) || 0;
    err = status ? String(e.message || "") : "";
    if(!err) err = "Could not fetch the file. Check your connection and try again.";
  }
  delete playFetching[f.id];
  if(S.code !== code) return;
  // 403: this code is no longer valid. 423: the challenge has just been put behind another
  // one; the sentence says which, and the next look at the board draws it locked.
  if(status === 403){ signOut(CODE_GONE); return; }
  if(status === 423) pull();
  if(err) say(key, "msg err", err);
  else say(key, "msg ok", "Downloaded " + f.name + ".");
  repaint();
}
function filesBlock(c){
  var list = c.files || [];
  if(!list.length) return null;
  var part = cardPart("Files", "ch-files");
  var ul = document.createElement("ul"); ul.className = "ch-list";
  list.forEach(function(f){
    var li = document.createElement("li"); li.className = "file";
    var nm = document.createElement("span"); nm.className = "file-name"; nm.textContent = f.name;
    var sz = document.createElement("span"); sz.className = "file-size"; sz.textContent = fmtBytes(f.size);
    var btn = mkBtn("ghost file-get", "Download"); btn.id = "file-" + f.id;
    btn.setAttribute("aria-label", "Download " + f.name);
    paintFileBtn(btn, f.id);
    btn.addEventListener("click", function(){ getFile(c, f); });
    li.appendChild(nm); li.appendChild(sz); li.appendChild(btn);
    ul.appendChild(li);
  });
  part.body.appendChild(ul);
  part.body.appendChild(saidLine("file:" + c.id));
  return part.el;
}

/* Hints. One button per hint, with its price on it. A priced one takes two presses, and
   while it waits for the second the line under the buttons says in numbers what that press
   does. An opened hint is text from then on. Once the team has solved the challenge every
   hint is free. */
async function takeHint(c, h){
  if(playOpening[h.id]) return;
  var key = "hint:" + c.id, code = S.code, btn = $("hintbtn-" + h.id);
  var held = !!btn && document.activeElement === btn;
  playOpening[h.id] = true;
  delete playSaid[key];
  if(btn){ btn.disabled = true; btn.textContent = "Opening…"; }
  var res = await openHint(h.id);
  delete playOpening[h.id];
  if(S.code !== code) return;
  if(res.ok){
    if(held) S.focusNext = "hint-" + h.id;   // the button is gone: the keyboard goes to the hint it opened
  } else {
    say(key, "msg err", res.reason || "Could not open the hint.");
    pull();   // a refusal may mean the board moved (a lock, a hint removed): draw it as it stands
  }
  render();
}
function hintsBlock(c, solve){
  var list = c.hints || [];
  if(!list.length) return null;
  var part = cardPart("Hints", "ch-hints");
  var closed = eventState().k === "closed";
  var full = Number(c.points) || 0, spent = hintSpent(c.id), worth = worthToMe(c);
  var row = null, priced = 0;   // unopened hints that follow one another share a row of buttons
  var why = document.createElement("p"); why.className = "hint-note hint-why";
  var rest = "A hint's cost comes off what this challenge is worth to your team, and never takes that below zero. Points your team already has are not touched.";

  list.forEach(function(h, i){
    var name = "Hint " + (i + 1), cost = Number(h.cost) || 0;
    if(Object.prototype.hasOwnProperty.call(S.myHints, h.id)){
      var item = document.createElement("div"); item.className = "hint"; item.id = "hint-" + h.id; item.tabIndex = -1;
      var k = document.createElement("span"); k.className = "label hint-k"; k.textContent = name;
      var p = document.createElement("p"); p.className = "hint-body"; appendRich(p, String(S.myHints[h.id]));
      item.appendChild(k); item.appendChild(p);
      part.body.appendChild(item);
      row = null;
      return;
    }
    var free = !!solve || cost === 0;
    var label = name + "  ·  " + (cost === 0 ? "free" : solve ? "free now" : nPoints(cost));
    var btn = mkBtn("ghost hint-btn", label); btn.id = "hintbtn-" + h.id;
    if(free){
      btn.addEventListener("click", function(){ takeHint(c, h); });
    } else {
      priced++;
      armed(btn, label, "Spend " + nPoints(cost) + "?", function(){ return takeHint(c, h); });
      // While the button waits for its second press, the line under it gives the numbers.
      new MutationObserver(function(){
        var on = btn.dataset.armed === "1";
        why.classList.toggle("armed", on);
        why.textContent = !on ? rest
          : name + " takes " + cost + " off what this challenge is worth to your team"
            + (cost > worth ? ", but not below zero" : "") + ": solving it would then score "
            + Math.max(0, worth - cost) + ", not " + worth + ". Points your team already has are not touched. Press again to open it.";
      }).observe(btn, {attributes:true, attributeFilter:["data-armed"]});
    }
    if(playOpening[h.id]){ btn.disabled = true; btn.textContent = "Opening…"; }
    else if(closed && !solve) btn.disabled = true;
    if(!row){ row = document.createElement("div"); row.className = "hint-row"; part.body.appendChild(row); }
    row.appendChild(btn);
  });

  // What the hints have cost so far, and what that leaves, beside the full value.
  if(spent > 0){
    var paid = document.createElement("p"); paid.className = "hint-note hint-spent";
    paid.textContent = solve ? "Your team spent " + nPoints(spent) + " on hints for this one."
      : "Your team has spent " + nPoints(spent) + " on hints here. Solving it now scores " + worth + " of " + full + ".";
    part.body.appendChild(paid);
  }
  if(priced){ why.textContent = rest; part.body.appendChild(why); }
  part.body.appendChild(saidLine("hint:" + c.id));
  return part.el;
}

/* ---------------- an answer the teacher marks by hand ----------------
   No flag: the team writes an answer, up to 2000 characters, and sends it. While it waits,
   the row shows what was sent and that it is waiting, and the team may change it and send
   it again. Turned down, the teacher's comment comes first and the box is open again with
   what the team wrote still in it. Accepted, it is a solved row like any other. */
var ANSWER_MAX = 2000, ANSWER_NEAR = 1800;   // the count shows from 1800 characters

/* What the team sent, in a well, as they wrote it. */
function sentAnswer(a, label){
  var box = document.createElement("div"); box.className = "ans-sent";
  var k = document.createElement("span"); k.className = "label"; k.textContent = label;
  var p = document.createElement("p"); p.className = "ans-body"; p.textContent = a.body || "";
  box.appendChild(k); box.appendChild(p);
  return box;
}
/* The teacher's comment, set apart: a rule at its left, in the danger colour when the
   answer was turned down. The words say which, so the colour is never the only sign. */
function teacherSaid(text, turnedDown){
  var box = document.createElement("div"); box.className = "ans-said" + (turnedDown ? " no" : "");
  var k = document.createElement("span"); k.className = "label"; k.textContent = "Your teacher";
  var p = document.createElement("p"); p.className = "ans-comment"; p.textContent = text;
  box.appendChild(k); box.appendChild(p);
  return box;
}
function paintCount(ta, el){
  var n = ta.value.length;
  el.hidden = n < ANSWER_NEAR;
  el.className = "ans-count" + (n >= ANSWER_MAX ? " full" : "");
  el.textContent = n.toLocaleString("en-US") + " of " + ANSWER_MAX.toLocaleString("en-US") + " characters";
}
function answerParts(c, act, msg){
  var a = S.myAnswers[c.id] || null, key = "ans:" + c.id;
  var closed = eventState().k === "closed";

  // Waiting to be marked: what was sent, that it is waiting, and a way to change it.
  if(a && a.status === "pending" && !S.open[key]){
    var st = document.createElement("div"); st.className = "ans-state";
    var led = document.createElement("span"); led.className = "led cyan"; led.setAttribute("aria-hidden", "true");
    var t = document.createElement("span");
    t.appendChild(document.createTextNode("Sent "));
    t.appendChild(agoEl("span", a.at));
    t.appendChild(document.createTextNode(". Waiting for your teacher to mark it."));
    st.appendChild(led); st.appendChild(t);
    act.appendChild(st);
    act.appendChild(sentAnswer(a, "Your answer"));
    var ch = mkBtn("ghost ans-edit", "Change answer"); ch.id = "ansedit-" + c.id;
    ch.disabled = closed;
    ch.addEventListener("click", function(){ S.open[key] = true; S.focusNext = "flag-" + c.id; render(); });
    act.appendChild(ch);
    act.appendChild(msg);
    paintParts(c, msg, null, null, null);
    return;
  }

  // Accepted, but the solve is not on the team's list (the organizer took it off by hand).
  // The server takes a new answer in this state and puts it in line, so the box comes back,
  // holding what was sent, the same as after a turned-down answer.
  var retaken = !!(a && a.status === "accepted");
  if(retaken){
    var acc = document.createElement("div"); acc.className = "ans-state";
    acc.textContent = "Your teacher accepted this answer, but it is not on your team's score right now. You can send it again below to have it marked.";
    act.appendChild(acc);
    if(a.comment) act.appendChild(teacherSaid(a.comment, true));
  }

  // Turned down: the teacher's comment first, then the box again, holding what was sent.
  if(a && a.status === "rejected"){
    var v = document.createElement("div"); v.className = "ans-state no";
    var vl = document.createElement("span"); vl.className = "led danger"; vl.setAttribute("aria-hidden", "true");
    var vt = document.createElement("span");
    vt.textContent = "Not accepted. Your answer is in the box below: change it and send it again.";
    v.appendChild(vl); v.appendChild(vt);
    act.appendChild(v);
    if(a.comment) act.appendChild(teacherSaid(a.comment, true));
  }

  var editingSent = !!(a && a.status === "pending");
  var form = document.createElement("form"); form.className = "submit-row answer";
  var ta = document.createElement("textarea");
  ta.id = "flag-" + c.id; ta.dataset.draft = "1";   // a redraw puts half-written text back (see render())
  ta.rows = 5; ta.maxLength = ANSWER_MAX; ta.spellcheck = true;
  ta.placeholder = "Write your answer here.";
  ta.setAttribute("aria-label", "Your answer for " + c.title);
  // What was sent before, to change and send again.
  if(a && (a.status === "rejected" || retaken || editingSent)) ta.value = a.body || "";
  var foot = document.createElement("div"); foot.className = "ans-foot";
  var label = a && (a.status === "rejected" || retaken) ? "Send again" : editingSent ? "Send changes" : "Send";
  var btn = document.createElement("button"); btn.className = "go"; btn.type = "submit"; btn.textContent = label;
  btn.dataset.idle = label; btn.dataset.busy = "Sending…";
  var count = document.createElement("span"); count.id = "count-" + c.id; count.setAttribute("aria-live", "polite");
  paintCount(ta, count);
  ta.setAttribute("aria-describedby", msg.id + " " + count.id);
  foot.appendChild(btn);
  if(editingSent){
    var no = mkBtn("ghost", "Cancel");
    no.addEventListener("click", function(){ delete S.open[key]; render(); });
    foot.appendChild(no);
  }
  foot.appendChild(count);
  var how = document.createElement("p"); how.className = "ans-how";
  how.textContent = editingSent ? "Sending again replaces the answer that is waiting."
    : a && (a.status === "rejected" || retaken) ? "Sending it again puts it back in line to be marked."
    : "There is no flag for this one. Your teacher reads your answer and marks it by hand.";
  form.appendChild(ta); form.appendChild(foot); form.appendChild(how);

  ta.addEventListener("input", function(){ paintCount(ta, count); });
  // render() puts half-written text back after this card is drawn: count that, not the start.
  Promise.resolve().then(function(){ paintCount(ta, count); });
  ta.addEventListener("keydown", function(e){
    // Enter is a new line. Ctrl+Enter (Cmd+Enter on a Mac) sends, as in most places people write.
    if(e.key === "Enter" && (e.ctrlKey || e.metaKey)){ e.preventDefault(); form.requestSubmit(); }
    if(e.key === "Escape" && editingSent){ e.preventDefault(); delete S.open[key]; render(); }
  });
  form.addEventListener("submit", function(ev){
    ev.preventDefault();
    if(!ta.value.trim()){ sayOn(c, "msg err", "Write your answer first."); paintCard(c); ta.focus(); return; }
    sendFlag(c, ta.value);
  });
  act.appendChild(form);
  act.appendChild(msg);
  paintParts(c, msg, btn, ta, null);
}

/* ---------------- one challenge ---------------- */
/* The rail: this challenge's light (lit once your team has it) and what it is worth to this
   team. That is its value less the hints the team opened, or, once solved, what the solve
   scored. Where that is not the full value, the full value is under it. */
function railFor(c, solve, locked){
  var full = Number(c.points) || 0;
  var pts = solve ? Number(solve.points) || 0 : worthToMe(c);
  // A written answer that is with the teacher: the light is on in the activity colour.
  var ans = S.myAnswers[c.id], waiting = !solve && !locked && c.review && ans && ans.status === "pending";
  var rail = document.createElement("div"); rail.className = "ch-rail";
  var val = document.createElement("div"); val.className = "ch-val";
  var led = document.createElement("span"); led.className = "led" + (solve ? " signal" : waiting ? " cyan" : "");
  led.setAttribute("role", "img");
  led.setAttribute("aria-label", solve ? "Solved" : locked ? "Locked" : waiting ? "Answer waiting to be marked" : "Not solved yet");
  var pv = document.createElement("span"); pv.className = "ch-pts"; pv.textContent = pts;
  var pu = document.createElement("span"); pu.className = "ch-unit"; pu.textContent = pts === 1 ? " pt" : " pts";
  val.appendChild(led); val.appendChild(pv); val.appendChild(pu);
  rail.appendChild(val);
  if(!solve && pts !== full){
    var of = document.createElement("span"); of.className = "ch-sub ch-of"; of.textContent = "of " + full;
    rail.appendChild(of);
  }
  if(c.dynamic){
    var fall = document.createElement("span"); fall.className = "ch-sub ch-fall";
    var arrow = document.createElement("span"); arrow.setAttribute("aria-hidden", "true"); arrow.textContent = "↘";
    var word = document.createElement("span"); word.className = "ch-fall-w"; word.textContent = "falling";
    fall.appendChild(arrow); fall.appendChild(word);
    rail.appendChild(fall);
  }
  return rail;
}
/* The labels the organiser gave it: how hard, and who wrote it. */
function metaFor(c){
  if(!c.difficulty && !c.author) return null;
  var meta = document.createElement("div"); meta.className = "ch-meta";
  if(c.difficulty){ var df = document.createElement("span"); df.className = "ch-diff"; df.textContent = c.difficulty; meta.appendChild(df); }
  if(c.author){ var by = document.createElement("span"); by.className = "ch-by"; by.textContent = "by " + c.author; meta.appendChild(by); }
  return meta;
}
/* Who has solved it and who was first. */
function solversLine(c){
  var solvers = S.solves.filter(function(s){ return s.chalId===c.id; });
  var fb = firstBloodFor(c.id);
  var bonus = Number(S.config.firstBlood) || 0;
  var sv = document.createElement("div"); sv.className = "ch-solvers";
  var cnt = document.createElement("span");
  var f = document.createElement("span"); f.className = "ch-first";
  var fl = document.createElement("span"); fl.setAttribute("aria-hidden", "true");
  if(!solvers.length){
    cnt.textContent = "No team has solved it yet";
    sv.appendChild(cnt);
    // The bonus for being first is still there to take. (Not said while the board is frozen:
    // solves made since the freeze are not shown here, so it may already be gone.)
    if(bonus && !S.config.freeze){
      fl.className = "led sq";
      f.appendChild(fl); f.appendChild(document.createTextNode("First solve: +" + bonus));
      sv.appendChild(f);
    }
  } else {
    var fbTeam = fb ? teamById(fb.teamId) : null;
    cnt.textContent = solvers.length + " of " + S.teams.length + (S.teams.length === 1 ? " team" : " teams") + " solved it";
    sv.appendChild(cnt);
    if(fbTeam){
      fl.className = "led amber sq";
      f.appendChild(fl);
      f.appendChild(document.createTextNode("First: " + fbTeam.name + (Number(fb.bonus) > 0 ? ", +" + Number(fb.bonus) : "")));
      sv.appendChild(f);
    }
  }
  return sv;
}
/* The one sentence about a value that falls. The rail carries the mark; this says what it means. */
function fallNote(){
  var p = document.createElement("p"); p.className = "ch-fallnote";
  var arrow = document.createElement("span"); arrow.setAttribute("aria-hidden", "true"); arrow.textContent = "↘";
  p.appendChild(arrow);
  p.appendChild(document.createTextNode("Its value falls each time another team solves it, and that includes teams that already have it."));
  return p;
}
/* Everything under the title: the text, then what the challenge carries, then who has it. */
function fillBody(host, c, solve){
  if(c.description) host.appendChild(descriptionBlock(c.description));
  [linksBlock(c), filesBlock(c), hintsBlock(c, solve)].forEach(function(b){ if(b) host.appendChild(b); });
  host.appendChild(solversLine(c));
  if(c.dynamic) host.appendChild(fallNote());
}

function challengeCard(c){
  var mine = S.myTeam;
  var solve = null;
  if(mine) mySolves().forEach(function(s){ if(s.chalId === c.id) solve = s; });
  if(eventOver()) return overCard(c, solve);
  var locked = !solve && chalLocked(c);
  var out = !solve && !locked && guessesLeft(c) === 0;
  var meta = metaFor(c);
  // "Sent, waiting to be marked" is over once the teacher has marked it: do not leave it
  // standing beside the verdict for the rest of its twelve seconds.
  var said = S.msgs[c.id], sent = S.myAnswers[c.id];
  if(said && said.pending && !(sent && sent.status === "pending")) delete S.msgs[c.id];

  var el = document.createElement("div");
  el.className = "ch" + (solve ? " solved" : locked ? " locked" : out ? " out" : "");
  el.id = "ch-" + c.id;
  el.appendChild(railFor(c, solve, locked));

  var main = document.createElement("div"); main.className = "ch-main";
  var t = document.createElement("h3"); t.className = "ch-title"; t.textContent = c.title;

  var act = document.createElement("div"); act.className = "ch-act";
  var msg = document.createElement("div"); msg.className = "msg";
  msg.id = "msg-" + c.id; msg.setAttribute("role", "status");

  if(solve){
    // Done: the row closes up so the work that is left stands out. The text is one click away.
    var det = document.createElement("details"); det.className = "ch-more";
    det.open = !!playOpen[c.id];
    det.addEventListener("toggle", function(){ if(det.open) playOpen[c.id] = true; else delete playOpen[c.id]; });
    var sum = document.createElement("summary"); sum.id = "sum-" + c.id;
    sum.appendChild(t);
    det.appendChild(sum);
    var more = document.createElement("div"); more.className = "ch-more-body";
    if(meta) more.appendChild(meta);
    fillBody(more, c, solve);
    var acc = c.review ? S.myAnswers[c.id] : null;
    if(acc && acc.body) more.appendChild(sentAnswer(acc, "Your answer"));
    det.appendChild(more);
    main.appendChild(det);
    // Marked by the teacher and accepted: what the teacher said about it, under the title,
    // where it stays in view with the row closed. (What the team wrote is inside.)
    if(acc && acc.comment) main.appendChild(teacherSaid(acc.comment, false));
    el.appendChild(main);

    var okbar = document.createElement("div"); okbar.className = "solvedbar";
    var line = document.createElement("div");
    var okt = document.createElement("span"); okt.textContent = "Solved by your team";
    line.appendChild(okt);
    if(solve.at){
      line.appendChild(document.createTextNode("  ·  "));
      line.appendChild(agoEl("span", solve.at));
    }
    okbar.appendChild(line);
    // The first team to solve a challenge keeps the event's bonus. It is part of the number on the rail.
    if(Number(solve.bonus) > 0){
      var fb = document.createElement("div"); fb.className = "ch-first";
      var fl = document.createElement("span"); fl.className = "led amber sq"; fl.setAttribute("aria-hidden", "true");
      fb.appendChild(fl); fb.appendChild(document.createTextNode("+" + Number(solve.bonus) + " first solve"));
      okbar.appendChild(fb);
    }
    act.appendChild(okbar); act.appendChild(msg);
    el.appendChild(act);
    paintParts(c, msg, null, null, null);
    // The moment it lands: the light comes on once, not again on every redraw.
    var kept = keptMsg(c.id);
    if(kept && kept.cls === "msg ok" && Date.now() - kept.at < 1500 && playLanded[c.id] !== kept.at){
      playLanded[c.id] = kept.at;
      el.classList.add("landed");
    }
    return el;
  }

  if(meta){
    var head = document.createElement("div"); head.className = "ch-head";
    head.appendChild(t); head.appendChild(meta);
    main.appendChild(head);
  } else main.appendChild(t);

  // Behind another challenge: its title and points, and what opens it. The server has not
  // sent its text, and there is nowhere to put a flag.
  if(locked){
    el.appendChild(main);
    var gate = chalById(c.requires);
    var plate = document.createElement("div"); plate.className = "ch-lock";
    var lk = document.createElement("span"); lk.className = "label"; lk.textContent = "Locked";
    var lt = document.createElement("span"); lt.className = "ch-lock-t";
    lt.appendChild(document.createTextNode("Solve "));
    var gt = document.createElement("strong"); gt.textContent = gate ? gate.title : "the challenge before it";
    lt.appendChild(gt);
    lt.appendChild(document.createTextNode(" first."));
    plate.appendChild(lk); plate.appendChild(lt);
    act.appendChild(plate);
    el.appendChild(act);
    return el;
  }

  fillBody(main, c, null);
  el.appendChild(main);
  if(!mine) return el;

  // Marked by the teacher: a written answer instead of a flag.
  if(c.review){
    answerParts(c, act, msg);
    el.appendChild(act);
    return el;
  }

  // A one-click challenge has no flag: pressing the button is the whole thing.
  if(c.click){
    var pts = worthToMe(c);
    var label = "Click here for " + pts + (pts===1?" point":" points");
    var hit = mkBtn("go big", label);
    hit.dataset.idle = label;
    hit.addEventListener("click", function(){ sendFlag(c, ""); });
    act.appendChild(hit); act.appendChild(msg);
    el.appendChild(act);
    paintParts(c, msg, hit, null, null);
    return el;
  }

  var form = document.createElement("form"); form.className = "submit-row";
  var inp = document.createElement("input");
  inp.type = "text"; inp.placeholder = "flag{…}"; inp.autocomplete = "off"; inp.spellcheck = false;
  inp.setAttribute("autocapitalize", "off"); inp.setAttribute("autocorrect", "off");
  inp.setAttribute("enterkeyhint", "send");
  inp.id = "flag-" + c.id;
  inp.setAttribute("aria-label", "Flag for " + c.title);
  var left = leftLine(c);
  inp.setAttribute("aria-describedby", left ? msg.id + " " + left.id : msg.id);
  var foot = document.createElement("div"); foot.className = "submit-foot";
  var btn = document.createElement("button"); btn.className="go"; btn.type="submit"; btn.textContent="Submit";
  btn.dataset.idle = "Submit";
  foot.appendChild(btn); foot.appendChild(msg);
  form.appendChild(inp);
  if(left) form.appendChild(left);
  form.appendChild(foot);

  // Typing again answers the "wrong flag" mark: it comes off the field, the message stays its time.
  inp.addEventListener("input", function(){
    if(S.msgs[c.id]) S.msgs[c.id].bad = false;
    inp.removeAttribute("aria-invalid");
  });
  form.addEventListener("submit", function(ev){
    ev.preventDefault();
    if(!inp.value.trim()) return;
    sendFlag(c, inp.value);
  });

  act.appendChild(form);
  el.appendChild(act);
  paintParts(c, msg, btn, inp, left);
  return el;
}
