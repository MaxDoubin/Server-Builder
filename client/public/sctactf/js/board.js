"use strict";

/* SCTA CTF · the scoreboard tab (teams and admins): the standings table, with one light
   per challenge on every team's row, and the score chart (the dashboard draws it too).
   Also here, because both tabs use them: the order challenges are listed in, and the
   notes from the organiser that sit at the top of the Scoreboard and Challenges tabs. */

/* The challenges in the order every screen lists them: by category, then the order the
   organiser gave them, then by points. The lights on a scoreboard row and the cards on
   the Challenges tab both follow it, so the third light is the third card. A category is
   kept in one run, whatever it sorts as (a challenge with none is listed under "Misc"). */
function challengeOrder(){
  // No prototype: a category is typed by the organizer and may be "constructor" or "__proto__".
  var names = [], runs = Object.create(null);
  sortChallenges(visibleChallenges()).forEach(function(c){
    var k = c.category || "Misc";
    if(!runs[k]){ runs[k] = []; names.push(k); }
    runs[k].push(c);
  });
  return names.reduce(function(all, k){ return all.concat(runs[k]); }, []);
}

/* A moment as people say it: the time, with the day in front when it is not today. */
function fmtWhen(ms){
  var d = new Date(ms), now = new Date(serverNow());
  if(d.toDateString() === now.toDateString()) return fmtTime(ms);
  return d.toLocaleDateString([], {weekday:"short", month:"short", day:"numeric"}) + ", " + fmtTime(ms);
}

/* "12 min ago" goes stale on a screen nobody is touching. Anything that shows such a
   time carries the moment in data-at, and this puts the words right again. */
function agoEl(tag, ms){
  var e = document.createElement(tag);
  e.dataset.at = String(ms);
  e.textContent = fmtAgo(ms);
  return e;
}
function tickAgo(){
  document.querySelectorAll("#view-board [data-at], #view-play [data-at]").forEach(function(e){
    var t = fmtAgo(Number(e.dataset.at));
    if(e.textContent !== t) e.textContent = t;
  });
}
setInterval(function(){ if(S.role && S.loaded && !document.hidden) tickAgo(); }, 20000);

/* ---------------- scoreboard ---------------- */
var boardSeen = null;    // what the last draw showed, per team: points and which lights were on
var boardFresh = true;   // the tab was just opened: draw it still, with nothing "landing"
$("tab-board").addEventListener("click", function(){ boardFresh = true; });
$("projBtn").addEventListener("click", function(){ boardFresh = true; });

/* Leaving wipes the page (signOut in core.js). The legend and the two notes are this view's
   own and are not on that list, so they are wiped here when the role goes back to none. */
new MutationObserver(function(){
  if(document.body.getAttribute("data-role") !== "none") return;
  ["boardKey", "boardNote", "chartNote", "boardNotes", "playNotes"].forEach(function(id){
    $(id).textContent = ""; $(id).removeAttribute("data-unread");
  });
  boardSeen = null; boardFresh = true;
  notesKnown = null; notesOpen = false;
}).observe(document.body, {attributes:true, attributeFilter:["data-role"]});

/* ---------------- notes from the organiser ----------------
   The newest note sits at the top of the Scoreboard and the Challenges tab, with the time
   it was sent. Older ones fold away under it. On a team's device a note it has not marked
   as read is "new": its light is on, and the strip stays in view under the tabs while the
   page scrolls, so a note that arrives while someone is halfway down the list is still
   seen. "Got it" puts the light out and lets the strip go back to its place. Which notes
   were read is remembered on the device, as the time of the newest one. */
var LS_NOTES = "sctactf.notes.v1";
var noteSeenAt = null;   // the newest note this device marked as read (its time), once looked up
var notesKnown = null;   // ids already drawn once; a note that is not in here arrived while the page was open
var notesOpen = false;   // the earlier notes are unfolded
function notesSeen(){
  if(noteSeenAt === null){
    noteSeenAt = 0;
    try{ noteSeenAt = Number(localStorage.getItem(LS_NOTES)) || 0; }catch(e){}
  }
  return noteSeenAt;
}
function markNotesRead(){
  noteSeenAt = S.notes.reduce(function(a, n){ return Math.max(a, Number(n.at) || 0); }, notesSeen());
  try{ localStorage.setItem(LS_NOTES, String(noteSeenAt)); }catch(e){}
  render();
}
function noteRow(n, unread, lead){
  var row = document.createElement("div"); row.className = "note-row" + (lead ? " lead" : "") + (unread ? " unread" : "");
  var meta = document.createElement("div"); meta.className = "note-meta";
  var led = document.createElement("span"); led.className = "led" + (unread ? " cyan" : "");
  led.setAttribute("aria-hidden", "true");
  var k = document.createElement("span"); k.className = "label note-k"; k.textContent = unread ? "New note" : "Note";
  var at = document.createElement("time"); at.className = "note-at"; at.textContent = fmtWhen(n.at);
  at.dateTime = new Date(n.at).toISOString();
  meta.appendChild(led); meta.appendChild(k); meta.appendChild(at);
  var body = document.createElement("p"); body.className = "note-body"; body.textContent = n.body;
  row.appendChild(meta); row.appendChild(body);
  if(lead && unread){
    var ok = mkBtn("ghost no-proj note-ok", "Got it");
    ok.addEventListener("click", markNotesRead);
    row.appendChild(ok);
  }
  return row;
}
function renderNotes(host){
  var list = S.notes.slice(0, 5);   // a team is sent five at most; the organiser's own list is longer
  host.textContent = "";
  host.removeAttribute("data-unread");
  if(!S.loaded) return;   // nothing is known yet, so nothing can be said to have just arrived
  if(!list.length){ notesKnown = notesKnown || {}; return; }

  // Only a team marks notes as read. The organiser wrote them.
  var seen = S.role === "team" ? notesSeen() : Infinity;
  function isNew(n){ return (Number(n.at) || 0) > seen; }
  var box = document.createElement("section"); box.className = "notes";
  box.setAttribute("aria-label", S.role === "team" ? "Notes from your teacher" : "Notes sent to every team");
  box.appendChild(noteRow(list[0], isNew(list[0]), true));
  if(isNew(list[0])){ box.classList.add("unread"); host.setAttribute("data-unread", "1"); }

  if(list.length > 1){
    var rest = list.slice(1), det = document.createElement("details"); det.className = "note-older";
    det.open = notesOpen;
    det.addEventListener("toggle", function(){ notesOpen = det.open; });
    var sum = document.createElement("summary");
    var unread = rest.filter(isNew).length;
    if(unread){ var sl = document.createElement("span"); sl.className = "led cyan"; sl.setAttribute("aria-hidden", "true"); sum.appendChild(sl); }
    var st = document.createElement("span");
    st.textContent = rest.length + (rest.length === 1 ? " earlier note" : " earlier notes") + (unread ? ", " + unread + " new" : "");
    sum.appendChild(st);
    det.appendChild(sum);
    rest.forEach(function(n){ det.appendChild(noteRow(n, isNew(n), false)); });
    box.appendChild(det);
  }

  // A note that arrives while the page is open lights the strip once, and is read out once
  // to someone who cannot see it land. (Not on later redraws: it is the same note by then.)
  var fresh = !!notesKnown && list.some(function(n){ return !notesKnown[n.id]; });
  if(!notesKnown) notesKnown = {};
  list.forEach(function(n){ notesKnown[n.id] = true; });
  if(fresh){
    box.classList.add("landed");
    box.querySelector(".lead .note-body").setAttribute("role", "alert");
  }
  host.appendChild(box);
}

/* ---------------- points given or taken by hand ----------------
   The organizer can give a team points, or take some away, with a reason. Each one is shown
   with that reason wherever the team's total is: under its row on the scoreboard, and in the
   team's own bar on the Challenges tab. The word and the sign say which it is ("Penalty −30"),
   and a penalty also takes the danger colour, so colour is never the only sign. */
function adjustList(list, withTime){
  var ul = document.createElement("ul"); ul.className = "adj-list";
  list.forEach(function(a){
    var p = Number(a.points) || 0, neg = p < 0;
    var li = document.createElement("li"); li.className = "adj" + (neg ? " neg" : "");
    var k = document.createElement("span"); k.className = "adj-k"; k.textContent = neg ? "Penalty" : "Bonus";
    var n = document.createElement("span"); n.className = "adj-n data"; n.textContent = (neg ? "−" : "+") + Math.abs(p);
    var why = document.createElement("span"); why.className = "adj-why"; why.textContent = a.reason || "";
    li.appendChild(k); li.appendChild(n); li.appendChild(why);
    if(withTime && a.at){ var t = agoEl("span", a.at); t.className = "adj-at"; li.appendChild(t); }
    ul.appendChild(li);
  });
  return ul;
}

function boardCell(tr, cls){
  var td = document.createElement("td");
  td.className = cls; td.setAttribute("role", "cell");
  tr.appendChild(td);
  return td;
}
/* One light. A challenge is no longer worth the same to every team (a hint costs the team
   that opened it, the first solve can carry a bonus, a decaying challenge moves), so a lit
   light names what this team got for it. An unlit one on your own row says what it is worth
   to your team now. On another team's row it says only that it is not solved: what it would
   be worth to them depends on hints nobody else can see. */
function boardLamp(c, state, solve, mine){
  var cell = document.createElement("span"), led = document.createElement("span");
  cell.className = "lamp";
  led.className = "led" + (state === 2 ? " amber sq" : state === 1 ? " signal" : "");
  var what;
  if(solve){
    what = (state === 2 ? "solved first for " : "solved for ") + nPoints(solve.points);
    if(Number(solve.bonus) > 0) what += ", +" + Number(solve.bonus) + " first solve included";
  } else {
    what = "not solved yet" + (mine ? "  ·  worth " + nPoints(worthToMe(c)) + " to your team" + (c.dynamic ? " now" : "") : "");
  }
  cell.title = c.title + "  ·  " + (c.category||"Misc") + "  ·  " + what;
  cell.appendChild(led);
  return cell;
}

function renderBoard(){
  var rows = standings(), banner = $("boardBanner"), d;
  renderNotes($("boardNotes"));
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
  // Said once more where the eye goes, on the standings themselves.
  var fz = $("boardFrozen"), frozenNow = !!(S.loaded && S.config.freeze && !S.config.ended);
  fz.hidden = !frozenNow;
  if(frozenNow) $("boardFrozenText").textContent = S.role === "admin" ? "Frozen for teams" : "Frozen" + (S.config.frozenAt ? " · " + fmtTime(S.config.frozenAt) : "");
  renderBoardPodium();

  var chals = challengeOrder(), first = {}, cats = [];
  chals.forEach(function(c){
    var fb = firstBloodFor(c.id);
    if(fb) first[c.id] = fb.teamId;
    var k = c.category || "Misc", last = cats[cats.length-1];
    if(last && last.name === k) last.list.push(c); else cats.push({name:k, list:[c]});
  });

  var body = $("boardBody");
  // Where each row is now, so a team that changes rank can slide to its new place.
  // (Measured from the top of the table body, so a banner coming or going moves nothing.)
  var live = !boardFresh && !!boardSeen && body.children.length > 0, was = {};
  function rowTop(tr){ return tr.getBoundingClientRect().top - body.getBoundingClientRect().top; }
  if(live) Array.prototype.forEach.call(body.children, function(tr){
    if(tr.dataset.team) was[tr.dataset.team] = rowTop(tr);
  });
  body.textContent = "";

  $("boardTable").hidden = rows.length === 0;
  $("boardEmpty").hidden = !S.loaded || rows.length > 0;
  $("boardLoading").hidden = S.loaded || rows.length > 0;
  $("boardTable").classList.toggle("no-lamps", chals.length === 0);
  // What is open, at what each challenge is worth today. A decaying challenge moves, so say so.
  var totalPts = chals.reduce(function(a,c){ return a+(Number(c.points)||0); }, 0);
  var moving = chals.some(function(c){ return !!c.dynamic || Number(c.decay) > 0; });
  $("boardNote").textContent = !totalPts ? "" : nPoints(totalPts) + " on the table"
    + (!moving ? "" : S.role === "admin" ? " at full value" : " at today's values");   // the organiser is sent starting values

  var seen = {}, mineId = myTeamId();
  rows.forEach(function(r){
    var id = r.team.id, prev = live ? boardSeen[id] : null;
    var tr = document.createElement("tr");
    tr.setAttribute("role", "row");
    tr.dataset.team = id;
    tr.style.setProperty("--c", teamColor(id));
    var top3 = r.points > 0 && r.rank <= 3;
    tr.className = (id === mineId ? "me" : "") + (top3 ? " r" + r.rank : "");

    var tdR = boardCell(tr, "c-rank");
    tdR.textContent = r.rank;

    var tdN = boardCell(tr, "c-team");
    var wrapN = document.createElement("div"); wrapN.className = "tname";
    var sw = document.createElement("span"); sw.className = "swatch"; sw.style.background = teamColor(id);
    var nm = document.createElement("span"); nm.className = "tn"; nm.textContent = r.team.name;
    wrapN.appendChild(sw); wrapN.appendChild(nm);
    if(id === mineId){
      // Inside the name, so it follows the last word even when a long name wraps.
      var y = document.createElement("span"); y.className = "you";
      var yl = document.createElement("span"); yl.className = "led signal";
      y.appendChild(yl); y.appendChild(document.createTextNode("You"));
      nm.appendChild(y);
    }
    tdN.appendChild(wrapN);

    // One light per challenge: lit when this team has solved it, amber and square when it got there first.
    var tdC = boardCell(tr, "c-leds");
    var has = {}, lit = {}, names = [];
    r.list.forEach(function(s){ has[s.chalId] = s; });
    if(chals.length){
      var strip = document.createElement("div"); strip.setAttribute("role", "img");
      strip.className = "lamps" + (chals.length > 24 ? " dense" : "");
      cats.forEach(function(cat){
        var g = document.createElement("span"); g.className = "lampgroup";
        cat.list.forEach(function(c){
          var state = !has[c.id] ? 0 : first[c.id] === id ? 2 : 1;
          var lamp = boardLamp(c, state, has[c.id] || null, id === mineId);
          if(state){
            lit[c.id] = true;
            names.push(c.title + (state === 2 ? " (first)" : ""));
            if(prev && !prev.lit[c.id]) lamp.classList.add("new");
          }
          g.appendChild(lamp);
        });
        strip.appendChild(g);
      });
      strip.setAttribute("aria-label", "Solved " + names.length + " of " + chals.length + (names.length ? ": " + names.join(", ") : ""));
      tdC.appendChild(strip);
    }

    var tdS = boardCell(tr, "c-num");
    var sn = document.createElement("span"); sn.textContent = r.solves;
    var su = document.createElement("span"); su.className = "u"; su.textContent = r.solves === 1 ? " solve" : " solves";
    tdS.appendChild(sn); tdS.appendChild(su);

    var tdP = boardCell(tr, "c-pts");
    tdP.textContent = fmtScore(r.points);

    var tdL = boardCell(tr, "c-last");
    if(r.last){
      var lu = document.createElement("span"); lu.className = "u"; lu.textContent = "last ";
      tdL.appendChild(lu); tdL.appendChild(agoEl("span", r.last));
    } else {
      var none = document.createElement("span"); none.className = "u-none"; none.textContent = "–";
      none.setAttribute("aria-hidden", "true");
      tdL.appendChild(none);
    }

    if(prev && r.points > prev.points) tr.classList.add("bump");
    seen[id] = {points: r.points, lit: lit};
    body.appendChild(tr);

    // Points given or taken by hand are already in the total. Each is said, with its reason,
    // on a quiet line under the row it changed, so the number is never left unexplained.
    if(r.adjustments.length){
      tr.classList.add("has-adj");
      var ar = document.createElement("tr");
      ar.setAttribute("role", "row");
      ar.className = "adj-row" + (id === mineId ? " me" : "");
      ar.dataset.team = id + ":adj";   // slides with its team (see below), and is told apart from it
      boardCell(ar, "c-rank");
      var ac = boardCell(ar, "c-adj");
      ac.colSpan = 5;
      ac.appendChild(adjustList(r.adjustments, false));
      body.appendChild(ar);
    }
  });

  // Each row starts where it was and slides to where it now belongs.
  if(live) Array.prototype.forEach.call(body.children, function(tr){
    var from = was[tr.dataset.team];
    if(from === undefined) return;
    var dy = from - rowTop(tr);
    if(Math.abs(dy) < 1) return;
    tr.style.transition = "none";
    tr.style.transform = "translateY(" + dy + "px)";
    void tr.offsetWidth;
    tr.style.transition = "";
    tr.style.transform = "";
  });
  boardSeen = seen; boardFresh = false;

  // What the lights mean, in words, and which light is which.
  var key = $("boardKey");
  key.textContent = "";
  key.hidden = !(rows.length && chals.length);
  if(!key.hidden){
    // The first team to solve a challenge keeps the event's bonus, where the organiser set one.
    var bonus = Number(S.config.firstBlood) || 0;
    [["led signal", "Solved"], ["led amber sq", "Solved first" + (bonus ? ", +" + bonus : "")], ["led", "Not yet"]].forEach(function(k){
      var item = document.createElement("span"); item.className = "key-item";
      var led = document.createElement("span"); led.className = k[0];
      item.appendChild(led); item.appendChild(document.createTextNode(k[1]));
      key.appendChild(item);
    });
    var order = document.createElement("span"); order.className = "key-order";
    order.textContent = "One light per challenge, left to right: "
      + cats.map(function(c){ return c.list.length + " " + c.name; }).join(", ") + ".";
    key.appendChild(order);
  }

  renderChart(rows, $("chartCard"), $("chart"), $("chartNote"));
}

/* ---------------- the score chart ----------------
   Cumulative points over time for the leading teams, as step lines in the teams' colours.
   It draws at the svg's real size (one unit is one CSS pixel), so the text is the size the
   stylesheet gives .chart, on a phone and on a projector alike. The svg's box is the canvas:
   whatever CSS gives it, or the shape of the viewBox written in the markup. */
function chartStep(raw){
  var p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), n = raw / p;
  // 25, 250 and so on as well, so a scale of about a thousand gets four lines, not two.
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 && p >= 10 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
function renderChart(rows, card, svg, note){
  // Everything that moved a score: the solves, and the points given or taken by hand.
  var list = scoreEvents();
  if(list.length < 2){ card.hidden = true; return; }

  var scoring = rows.filter(function(r){ return r.points > 0; });
  var top = scoring.slice(0, 6);
  if(!top.length){ card.hidden = true; return; }
  // A team always gets its own line, even from outside the top six.
  var mineId = myTeamId();
  if(mineId && !top.some(function(r){ return r.team.id === mineId; })){
    scoring.forEach(function(r){ if(r.team.id === mineId) top.push(r); });
  }
  card.hidden = false;

  var box = svg.getBoundingClientRect(), vb = svg.viewBox && svg.viewBox.baseVal;
  var W = box.width || (vb && vb.width) || 860, H = box.height || (vb && vb.height) || 230;
  svg.setAttribute("viewBox", "0 0 " + W.toFixed(2) + " " + H.toFixed(2));
  var fs = parseFloat(getComputedStyle(svg).fontSize) || 11;

  // The time axis runs from just before the first solve to now. A frozen board stops at the
  // freeze for everyone but the organiser, and an event that has ended stops at its end.
  var frozenAt = S.config.freeze && S.config.frozenAt ? S.config.frozenAt : 0;
  var lastAt = list[list.length-1].at, now = Date.now();
  if(frozenAt && S.role !== "admin") now = Math.min(now, frozenAt);
  if(S.config.endsAt) now = Math.min(now, S.config.endsAt);
  var t1 = Math.max(lastAt, now);
  var t0 = list[0].at - Math.max(1000, (t1 - list[0].at) * 0.03);
  var span = Math.max(1, t1 - t0);

  // Each line is the team's running total, step by step. A penalty can take a total below
  // zero; the line stops at zero rather than leave the chart. The scale goes up to the most
  // any team shown has ever had, so a team that lost points to a penalty still fits where
  // it once stood.
  var series = {};
  top.forEach(function(r){
    var run = 0, peak = 0, pts = [[t0, 0]], marks = [];
    list.forEach(function(e){
      if(e.teamId !== r.team.id) return;
      pts.push([e.at, Math.max(0, run)]);
      run += e.points;
      pts.push([e.at, Math.max(0, run)]);
      peak = Math.max(peak, run);
      if(e.adjust) marks.push({at: e.at, v: Math.max(0, run), e: e});
    });
    pts.push([t1, Math.max(0, run)]);
    series[r.team.id] = {pts: pts, end: Math.max(0, run), peak: peak, marks: marks};
  });
  var maxY = Math.max.apply(null, top.map(function(r){ return series[r.team.id].peak; }).concat([1]));

  var ns = "http://www.w3.org/2000/svg";
  svg.textContent = "";
  function mk(n, attrs){ var e = document.createElementNS(ns, n); for(var k in attrs) e.setAttribute(k, attrs[k]); return e; }

  // Team names sit at the right-hand end of their lines. Measure them first: they set the margin.
  var maxChars = W < 520 ? 11 : 18, gap = Math.round(fs * 0.9);
  var labs = top.map(function(r){
    var el = mk("text", {"class":"endlabel" + (r.team.id === mineId ? " mine" : ""), fill: teamColor(r.team.id)});
    el.textContent = r.team.name.length > maxChars ? r.team.name.slice(0, maxChars-1) + "…" : r.team.name;
    svg.appendChild(el);
    var w = 0;
    try{ w = el.getComputedTextLength(); }catch(e){ w = 0; }
    return {el: el, r: r, w: w || el.textContent.length * fs * 0.62};
  });
  var padR = Math.ceil(labs.reduce(function(a,l){ return Math.max(a, l.w); }, 0)) + gap + 6;
  var padL = Math.ceil(String(Math.round(maxY)).length * fs * 0.62 + fs * 1.1);
  // The organiser keeps seeing live scores during a freeze, so their chart marks where
  // everyone else's board stops. The mark's label gets a line of headroom above the plot.
  var showFreeze = !!(frozenAt && S.role === "admin" && frozenAt > t0 && frozenAt < t1);
  var padT = Math.round(fs * (showFreeze ? 2.2 : 0.8)), padB = Math.round(fs * 2.3);
  var x1 = W - padR, y0 = H - padB;

  function x(t){ return padL + (t - t0) / span * (x1 - padL); }
  function y(v){ return y0 - (v / maxY) * (y0 - padT); }

  // Horizontal grid at round numbers of points.
  var stepY = chartStep(maxY / Math.max(2, Math.floor((y0 - padT) / (fs * 4.2)))), v, yy, i;
  if(stepY < 1) stepY = 1;
  for(v = 0; v <= maxY + 1e-9; v += stepY){
    yy = Math.round(y(v)) + 0.5;
    svg.insertBefore(mk("line", {"class":"grid" + (v === 0 ? " base" : ""), x1:padL, x2:x1, y1:yy, y2:yy}), labs[0].el);
    var lb = mk("text", {"class":"axis", x:padL - Math.round(fs * 0.7), y:yy, "text-anchor":"end", "dominant-baseline":"central"});
    lb.textContent = v; svg.insertBefore(lb, labs[0].el);
  }

  // Time ticks at round clock times. A span too short to hold two of them gets its two ends instead.
  var room = Math.max(1, Math.floor((x1 - padL) / (fs * 8.5))), stepT = 0, ticks = [];
  [1,2,5,10,15,30,60,120,180,360,720,1440].some(function(m){ stepT = m * 60000; return span / stepT <= room; });
  var off = new Date(t0).getTimezoneOffset() * 60000, tk;
  for(tk = Math.ceil((t0 - off) / stepT) * stepT + off; tk <= t1; tk += stepT) ticks.push(tk);
  if(ticks.length < 2) ticks = [t0, t1];
  ticks.forEach(function(tk){
    var tx = Math.round(x(tk)) + 0.5;
    svg.insertBefore(mk("line", {"class":"tick", x1:tx, x2:tx, y1:y0, y2:y0 + Math.round(fs * 0.45)}), labs[0].el);
    var tl = mk("text", {"class":"axis", x:tx, y:H - Math.round(fs * 0.45),
      "text-anchor": tx - padL < fs * 2.6 ? "start" : x1 - tx < fs * 2.6 ? "end" : "middle"});
    tl.textContent = fmtTime(tk); svg.insertBefore(tl, labs[0].el);
  });

  if(showFreeze){
    var fx = Math.round(x(frozenAt)) + 0.5;
    svg.insertBefore(mk("line", {"class":"freeze", x1:fx, x2:fx, y1:padT - Math.round(fs * 0.4), y2:y0}), labs[0].el);
    var fl = mk("text", {"class":"axis freeze-label", x:fx, y:Math.round(fs * 1.1),
      "text-anchor": fx - padL < fs * 6 ? "start" : x1 - fx < fs * 6 ? "end" : "middle"});
    fl.textContent = "Frozen " + fmtTime(frozenAt); svg.insertBefore(fl, labs[0].el);
  }

  // The lines, drawn last-placed first so the leader's line lies on top.
  labs.slice().reverse().forEach(function(l){
    var r = l.r, col = teamColor(r.team.id), mine = r.team.id === mineId, sr = series[r.team.id];
    var dd = sr.pts.map(function(p, idx){ return (idx?"L":"M") + x(p[0]).toFixed(1) + " " + y(p[1]).toFixed(1); }).join(" ");
    svg.insertBefore(mk("path", {"class":"line" + (mine ? " mine" : ""), d:dd, stroke:col}), labs[0].el);
    // A step made by hand is marked where it lands: a ring in the team's colour. Its reason
    // is in the list under the standings; here it is the ring's title.
    sr.marks.forEach(function(m){
      var ring = mk("circle", {"class":"adjmark", cx:x(m.at).toFixed(1), cy:y(m.v).toFixed(1), r:4, stroke:col});
      var tt = mk("title", {});
      tt.textContent = r.team.name + ": " + (m.e.points < 0 ? "penalty −" + Math.abs(m.e.points) : "bonus +" + m.e.points) + (m.e.reason ? ", " + m.e.reason : "");
      ring.appendChild(tt);
      svg.insertBefore(ring, labs[0].el);
    });
    svg.insertBefore(mk("circle", {"class":"enddot", cx:x(t1).toFixed(1), cy:y(sr.end).toFixed(1), r:mine ? 4.5 : 3.5, fill:col}), labs[0].el);
    l.y = y(sr.end);
  });

  // Teams level on points would print their names on top of each other, so spread them out.
  var lh = fs * 1.3;
  labs.sort(function(a,b){ return a.y - b.y; });
  for(i = 1; i < labs.length; i++) if(labs[i].y - labs[i-1].y < lh) labs[i].y = labs[i-1].y + lh;
  var over = labs[labs.length-1].y - y0;
  if(over > 0){
    labs[labs.length-1].y = y0;
    for(i = labs.length - 2; i >= 0; i--) if(labs[i+1].y - labs[i].y < lh) labs[i].y = labs[i+1].y - lh;
  }
  labs.forEach(function(l){
    l.el.setAttribute("x", (x1 + gap).toFixed(1));
    l.el.setAttribute("y", l.y.toFixed(1));
    l.el.setAttribute("dominant-baseline", "central");
  });

  if(note){
    var shown = Math.min(6, top.length);
    var txt = shown < scoring.length ? "Top " + shown + " of " + scoring.length + " teams scoring" + (top.length > shown ? ", and yours" : "")
      : shown + (shown === 1 ? " team scoring" : " teams scoring");
    if(frozenAt && S.role !== "admin") txt += "  ·  frozen at " + fmtTime(frozenAt);
    note.textContent = txt;
  }
}

/* The chart is drawn to the pixel, so a change of width (a rotated phone, a resized window)
   or the web fonts arriving after the first draw means drawing it again. */
function redrawChart(){
  if(S.role === "dashboard" || (S.role && S.tab === "board")){ boardFresh = true; render(); }
}
var chartW = window.innerWidth;
window.addEventListener("resize", function(){
  if(window.innerWidth === chartW) return;
  chartW = window.innerWidth;
  redrawChart();
});
if(document.fonts && document.fonts.addEventListener) document.fonts.addEventListener("loadingdone", redrawChart);
