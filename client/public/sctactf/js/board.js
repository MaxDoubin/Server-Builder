"use strict";

/* SCTA CTF · the scoreboard tab (teams and admins): the standings table, with one light
   per challenge on every team's row, and the score chart (the dashboard draws it too). */

/* The challenges in the order every screen lists them: by category, then by points.
   The lights on a scoreboard row and the cards on the Challenges tab both follow it,
   so the third light is the third card. */
function challengeOrder(){
  return visibleChallenges().slice().sort(function(a,b){
    return (a.category||"Misc").localeCompare(b.category||"Misc")
      || (Number(a.points)||0) - (Number(b.points)||0)
      || String(a.title).localeCompare(String(b.title));
  });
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
  ["boardKey", "boardNote", "chartNote"].forEach(function(id){ $(id).textContent = ""; });
  boardSeen = null; boardFresh = true;
}).observe(document.body, {attributes:true, attributeFilter:["data-role"]});

function boardCell(tr, cls){
  var td = document.createElement("td");
  td.className = cls; td.setAttribute("role", "cell");
  tr.appendChild(td);
  return td;
}
function boardLamp(c, state){
  var cell = document.createElement("span"), led = document.createElement("span");
  var pts = Number(c.points)||0;
  cell.className = "lamp";
  led.className = "led" + (state === 2 ? " amber sq" : state === 1 ? " signal" : "");
  cell.title = c.title + "  ·  " + (c.category||"Misc") + "  ·  " + nPoints(pts)
    + (state === 2 ? "  ·  solved first" : state === 1 ? "  ·  solved" : "  ·  not solved");
  cell.appendChild(led);
  return cell;
}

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
  var totalPts = chals.reduce(function(a,c){ return a+(Number(c.points)||0); }, 0);
  $("boardNote").textContent = totalPts ? nPoints(totalPts) + " on the table" : "";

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
    r.list.forEach(function(s){ has[s.chalId] = true; });
    if(chals.length){
      var strip = document.createElement("div"); strip.setAttribute("role", "img");
      strip.className = "lamps" + (chals.length > 24 ? " dense" : "");
      cats.forEach(function(cat){
        var g = document.createElement("span"); g.className = "lampgroup";
        cat.list.forEach(function(c){
          var state = !has[c.id] ? 0 : first[c.id] === id ? 2 : 1;
          var lamp = boardLamp(c, state);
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
    tdP.textContent = r.points;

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
    [["led signal", "Solved"], ["led amber sq", "Solved first"], ["led", "Not yet"]].forEach(function(k){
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
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
function renderChart(rows, card, svg, note){
  // Solves, and points the organiser gave or took by hand, oldest first: every step a score took.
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
  // The tallest any of these teams has ever stood, not only where they stand now: a team
  // that lost points to a penalty was higher once, and that part of its line must fit too.
  var maxY = 1;
  top.forEach(function(r){
    var run = 0;
    list.forEach(function(s){ if(s.teamId === r.team.id){ run += Number(s.points)||0; if(run > maxY) maxY = run; } });
  });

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
    var r = l.r, col = teamColor(r.team.id), mine = r.team.id === mineId;
    var run = 0, pts = [[t0, 0]];
    list.forEach(function(s){
      if(s.teamId !== r.team.id) return;
      // No room below zero: a team the organiser has put there is drawn on the floor.
      pts.push([s.at, Math.max(0, run)]);
      run += Number(s.points)||0;
      pts.push([s.at, Math.max(0, run)]);
    });
    run = Math.max(0, run);
    pts.push([t1, run]);
    var dd = pts.map(function(p, idx){ return (idx?"L":"M") + x(p[0]).toFixed(1) + " " + y(p[1]).toFixed(1); }).join(" ");
    svg.insertBefore(mk("path", {"class":"line" + (mine ? " mine" : ""), d:dd, stroke:col}), labs[0].el);
    svg.insertBefore(mk("circle", {"class":"enddot", cx:x(t1).toFixed(1), cy:y(run).toFixed(1), r:mine ? 4.5 : 3.5, fill:col}), labs[0].el);
    l.y = y(run);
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
