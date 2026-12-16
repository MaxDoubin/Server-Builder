"use strict";

/* SCTA CTF · the dashboard: the big leaderboard a dashboard code opens.

   The screen is one drawing. The 3D rack stands in the left 40% with one server per team,
   ranked from the top down (scene.js, reached through the `rack` handle in core.js). The
   standings are on the right, and a leader line runs from each server to its team's row.
   Beside the standings: the latest solves as log lines, and the score over time.

   Nothing here is decoration. Every light on a row is one challenge, lit when that team
   has solved it and amber when it was the first to. Things move only when the data does:
   a row slides when its rank changes, and a solve lights its lamp, its row, its line and
   its server once. */

var dashRows = {};    // team id -> row element, kept between redraws so a row can slide to its new place
var dashPoints = {};  // team id -> points at the last redraw, so a row that just scored can react

/* What else the dashboard remembers between redraws. signOut() in core.js swaps dashPoints
   for a fresh object; dashMemory() notices the swap and starts this over too, so a second
   sign-in on the same page begins clean without core.js having to know about any of it. */
var dashMem = null;
function dashMemory(){
  if(!dashMem || dashMem.key !== dashPoints){
    dashMem = {
      key: dashPoints,
      solved: null,     // team id -> {challenge id: true} at the last loaded redraw
      seen: null,       // solve key -> true at the last loaded redraw
      hot: {},          // team id -> time until which its row stays lit after a solve
      toldRack: null,   // the rack handle that was last given the teams
      teamsSig: "",     // and exactly what it was given
      state: ""         // the event state the notice was last written for
    };
  }
  return dashMem;
}

var dashAnchors = null;   // from the rack: team id -> {x, y}, the front right edge of its server
var dashAnchorRack = null;
var dashLineEls = {};     // team id -> {g, ln, run, tip}
var dashFollowUntil = 0;  // while rows are sliding, the lines are redrawn every frame until then
var dashFollowing = false;
var DASH_NS = "http://www.w3.org/2000/svg";

function dashEl(tag, cls, text){
  var e = document.createElement(tag);
  if(cls) e.className = cls;
  if(text !== undefined) e.textContent = text;
  return e;
}
function dashSvg(tag, attrs){
  var e = document.createElementNS(DASH_NS, tag), k;
  for(k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}
function dashReduced(){
  return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}
/* In a narrow or upright window the stylesheet stacks the page and drops the leader lines. */
function dashStacked(){ return getComputedStyle($("dashLines")).display === "none"; }

/* ---------------- the clock and the event state (every second) ---------------- */
function renderDashClock(){
  var st = eventState();
  $("dashPill").className = "pill " + (S.lastError ? "closed" : S.loaded ? st.k : "loading");
  $("dashPillText").textContent = S.lastError ? "Offline" : S.loaded ? st.label : "Loading";
  // Before the start the clock counts down to it; during the event, to the end if one is set.
  var waiting = !!(S.loaded && st.k === "soon" && !S.config.waiting);
  // On hold there is nothing to count to yet: the wall shows the time of day.
  var counting = waiting || !!(S.loaded && S.config.endsAt && st.k !== "closed" && !S.config.waiting);
  var until = waiting ? S.config.startsAt : S.config.endsAt;
  var text = counting ? fmtLeft(until - serverNow()) : fmtTime(Date.now());
  var note = waiting ? "to start" : counting ? "left" : "";
  if(!counting){
    // "10:42 AM": the digits are the clock, the AM or PM goes in the small note beside it.
    var m = /^(.*\d)\s*([^\d\s:.]+)$/.exec(text);
    if(m){ text = m[1]; note = m[2]; }
  }
  $("dashClock").textContent = text;
  $("dashClockNote").textContent = note;
  // The last five minutes of a countdown are a warning, and are shown as one.
  $("dashClock").parentNode.classList.toggle("soon", counting && !waiting && S.config.endsAt - serverNow() < 300000);
  // The countdown can run out between two redraws. Say so the second it happens, and
  // redraw, because the notice takes room that the rows were sized without.
  if(dashMem && dashMem.state !== dashStateKey()){ dashNotice(); render(); }
}

function dashStateKey(){
  var n = dashNoteNow();
  return [S.loaded ? 1 : 0, S.lastError ? 1 : 0, eventState().k, S.config.waiting ? 1 : 0, S.config.freeze ? 1 : 0, S.config.frozenAt || 0, S.config.endsAt || 0,
          S.config.startsAt || 0, n ? n.id : 0].join(":");
}
/* The organizer's newest note. It pops up large over the whole wall when it is posted
   (see flashAnnounce in core.js), then stays pinned here at the top until a newer note
   replaces it or the organizer deletes it. */
function dashNoteNow(){
  var n = S.loaded && S.notes && S.notes[0];
  return n || null;
}
/* Frozen, ended, closed or offline, said in words under the event name. */
function dashNotice(){
  var el = $("dashNotice"), st = eventState(), text = "", bad = false;
  var frozen = S.loaded && S.config.freeze;
  var since = frozen && S.config.frozenAt ? fmtTime(S.config.frozenAt) : "the freeze";
  if(S.lastError){
    bad = true;
    text = S.loaded ? "Cannot reach the scoreboard. These are the last standings it sent. Trying again."
                    : "Cannot reach the scoreboard. Trying again.";
  } else if(S.loaded && st.k === "closed"){
    bad = true;
    text = !S.config.open ? "Submissions are closed."
      : "The event ended at " + fmtTime(S.config.endsAt) + ". Flags are no longer accepted.";
    if(frozen) text += " The board is frozen: these standings are from " + since + ".";
  } else if(S.loaded && st.k === "soon"){
    text = S.config.waiting ? "Waiting for the start. The challenges appear the moment the organizers press START."
      : "The event starts at " + fmtTime(S.config.startsAt) + ". The challenges appear then.";
  } else if(frozen){
    text = "The board is frozen. Teams are still scoring, but these standings are from " + since + ".";
  }
  el.textContent = text;
  el.className = "banner" + (bad ? " bad" : "");
  el.hidden = !text;
  // FROZEN, large enough to read from the back of the room, beside the clock.
  var fz = $("dashFrozen"), on = !!(S.loaded && frozen && !S.lastError);
  fz.hidden = !on;
  if(on) $("dashFrozenText").textContent = "Frozen" + (S.config.frozenAt ? " · " + fmtTime(S.config.frozenAt) : "");
  // The note has its own line, so it is never lost behind "the board is frozen".
  var note = dashNoteNow(), ne = $("dashNote");
  ne.textContent = "";
  if(note){
    ne.appendChild(dashEl("span", "dash-note-k", "Note · " + fmtTime(note.at)));
    ne.appendChild(dashEl("span", "dash-note-v", note.body));
  }
  ne.hidden = !note;
  dashMemory().state = dashStateKey();
}

/* ---------------- challenges as lights ---------------- */
/* One fixed order for every row, so the lights line up in columns: by category (the
   introduction first, like the tabs), and inside a category the cheapest challenge first. */
function dashChallenges(){
  return visibleChallenges().slice().sort(function(a, b){
    return categoryCompare(a.category, b.category)
      || (Number(a.points) || 0) - (Number(b.points) || 0)
      || String(a.title || "").localeCompare(String(b.title || ""))
      || (String(a.id) < String(b.id) ? -1 : 1);
  });
}
/* challenge id -> the solve that came first. The server marks the solve that holds the
   first-blood bonus (two solves a millisecond apart can carry their times the other way
   round), so that mark wins; the earliest time decides only when nothing is marked. */
function dashFirsts(){
  var out = {};
  S.solves.forEach(function(s){
    var f = out[s.chalId];
    if(!f || (s.bonus && !f.bonus) || (!f.bonus === !s.bonus && (s.at || 0) < (f.at || 0))) out[s.chalId] = s;
  });
  return out;
}
/* How the lights fit in the room a row has for them: at the size asked for on one line,
   then smaller, then on two or three lines where there is height for that, and when even
   that is too wide, a meter with a count instead. */
function dashLightPlan(count, groups, pref, maxW, maxH, tight){
  if(!count) return {mode:"none", w:0};
  var lines, s, g, gg, cols, w;
  pref = Math.max(5, Math.min(pref, Math.floor(maxH)));
  for(lines = 1; lines <= 3; lines++){
    cols = Math.ceil(count / lines);
    for(s = pref; s >= (lines === 1 && pref > 6 ? 6 : 5); s--){
      g = Math.max(2, Math.round(s * (tight ? 0.36 : 0.5)));
      if(lines > 1 && lines * s + (lines - 1) * g > maxH) continue;
      gg = lines === 1 ? g + Math.round(s * (tight ? 0.6 : 0.9)) : g;
      w = cols * s + (cols - 1) * g + (lines === 1 ? (groups - 1) * (gg - g) : 0);
      if(w <= maxW) return {mode:"leds", lines:lines, cols:cols, s:s, g:g, gg:gg, w:w};
    }
  }
  return {mode:"bar", w:Math.round(maxW)};
}
/* The sizes of a row, for a given row height. A row is laid out one of two ways. Stacked:
   the name with its lights under it, which shows long names whole. In line: the lights
   beside the name, which leaves the whole height of a short row to the type. Whichever
   gives the bigger name wins, so tall rows stack and a full board of sixteen goes in line. */
function dashRowPlan(rh, inline, o){
  var u = o.unit;   // 1 on a 1080p screen and below, 2 on a 4K one: the largest sizes grow with the screen
  var clamp = function(lo, v, hi){ return Math.round(Math.max(lo, Math.min(v, hi * u))); };
  var p = {inline: inline, rh: rh};
  p.fsPt = clamp(13, rh * (inline ? 0.64 : 0.56), 56);
  p.fsRk = clamp(11, rh * (inline ? 0.46 : 0.4), 34);
  p.ptw = Math.max(Math.ceil(o.digits * p.fsPt * 0.62), o.headPt);
  p.rkw = Math.ceil(o.rankDigits * p.fsRk * 0.62) + 2;
  var bodyW = Math.max(60, o.width - p.rkw - p.ptw - 2 * o.gap - o.padL);
  if(inline){
    p.lights = dashLightPlan(o.count, o.groups, clamp(5, rh * 0.17, 10), bodyW * 0.4, rh * 0.62, true);
    if(p.lights.mode === "bar") p.lights.w = Math.round(bodyW * 0.3);
    p.fsNm = clamp(12, Math.min(rh * 0.6, (bodyW - p.lights.w - o.gap) / 8.5), 46);
  } else {
    p.fsNm = clamp(12, Math.min(rh * 0.5, bodyW / 8.5), 46);
    p.lights = dashLightPlan(o.count, o.groups, clamp(5, rh * 0.14, 14), bodyW, rh * 0.8 - p.fsNm * 1.12);
    if(p.lights.mode === "bar") p.lights.w = Math.round(bodyW * 0.6);
  }
  return p;
}
function dashDrawLights(cell, plan, chals, has, firsts, teamId, before){
  var nSolved = 0, nFirst = 0, sig = [plan.mode, plan.lines, plan.cols], states = [];
  chals.forEach(function(c){
    var on = !!has[c.id], first = on && firsts[c.id] && firsts[c.id].teamId === teamId;
    if(on) nSolved++;
    if(first) nFirst++;
    states.push(first ? 2 : on ? 1 : 0);
  });
  var words = nSolved + " of " + chals.length + " solved" + (nFirst ? ", first on " + nFirst : "");
  sig = sig.concat(states).join("");
  if(cell.dataset.sig === sig) return words;
  cell.dataset.sig = sig;
  cell.textContent = "";
  if(plan.mode === "none") return words;
  var box;
  if(plan.mode === "bar"){
    box = dashEl("div", "dmeter");
    var track = dashEl("div", "track");
    var a = dashEl("span", "first"), b = dashEl("span", "rest");
    a.style.width = (nFirst / chals.length * 100) + "%";
    b.style.width = ((nSolved - nFirst) / chals.length * 100) + "%";
    track.appendChild(a); track.appendChild(b);
    box.appendChild(track);
    box.appendChild(dashEl("span", "data", nSolved + "/" + chals.length));
  } else {
    box = dashEl("div", "dleds" + (plan.lines > 1 ? " multi" : ""));
    var cat = null;
    chals.forEach(function(c, i){
      var led = dashEl("span", "led sq" + (states[i] === 2 ? " amber" : states[i] === 1 ? " signal" : ""));
      var k = c.category || "";
      if(plan.lines === 1 && i > 0 && k !== cat) led.className += " gap";
      cat = k;
      // A lamp that was dark at the last redraw comes on with a flare.
      if(states[i] && before && !before[c.id]) led.className += " new";
      box.appendChild(led);
    });
  }
  box.setAttribute("role", "img");
  box.setAttribute("aria-label", words);
  cell.appendChild(box);
  return words;
}

/* ---------------- the board ---------------- */
function renderDash(){
  var mem = dashMemory(), now = Date.now();
  var rows = standings(), chals = dashChallenges(), firsts = dashFirsts();
  var board = $("dashBoard"), host = $("dashRows");

  // An event name that does not fit on one line at full size is set smaller, on up to two.
  var title = $("dashName");
  title.textContent = S.config.name || "The Final Cut";
  title.className = "dash-title";
  if(title.scrollWidth > title.clientWidth) title.className = "dash-title long";
  $("dashWho").textContent = S.dashName || "";
  // The organiser's subtitle gives way when the line is short; the counts are never cut.
  var facts = !S.loaded ? (S.lastError ? "" : "Loading the scoreboard…")
    : S.teams.length + (S.teams.length === 1 ? " team" : " teams") + " · " + chals.length + (chals.length === 1 ? " challenge" : " challenges")
      + (S.upcoming && S.upcoming.count && S.upcoming.nextAt ? " · " + S.upcoming.count + " more at " + fmtTime(S.upcoming.nextAt) : "");
  var subEl = $("dashSub"), subText = S.config.subtitle || "";
  subEl.textContent = "";
  if(subText) subEl.appendChild(dashEl("span", "said", subText));
  if(subText && facts) subEl.appendChild(dashEl("span", "sep", " · "));
  if(facts) subEl.appendChild(dashEl("span", "facts", facts));
  dashNotice();
  renderDashClock();

  $("view-dash").classList.toggle("is-loading", !S.loaded);
  // Everything that changes how much room the rows get is settled before they are measured.
  $("dashEmpty").hidden = !S.loaded || rows.length > 0;
  board.classList.toggle("is-empty", rows.length === 0);
  var cats = Object.create(null);   // keyed by typed category names, so no prototype
  chals.forEach(function(c){ cats[c.category || ""] = true; });
  var stacked = dashStacked();

  // Row height: the rows share the height there is. Past a point a taller row is only
  // emptier, so few teams leave black below them; many teams get shorter rows and type.
  var n = Math.max(1, rows.length);
  var rh = stacked ? 60 : Math.max(20, Math.min(Math.floor(host.clientHeight / n), Math.round(window.innerHeight * 0.125)));
  var headStyle = getComputedStyle($("dashHead"));
  var room = {
    width: host.clientWidth, gap: parseFloat(headStyle.columnGap) || 0, padL: parseFloat(headStyle.paddingLeft) || 0,
    headPt: $("dashHeadPt").offsetWidth, rankDigits: String(rows.length).length,
    digits: rows.reduce(function(a, r){ return Math.max(a, String(r.points).length); }, 2),
    count: chals.length, groups: Object.keys(cats).length,
    unit: Math.max(1, window.innerHeight / 1080)
  };
  var plan = dashRowPlan(rh, false, room), inl = stacked ? null : dashRowPlan(rh, true, room);
  if(inl && inl.fsNm > plan.fsNm + 1) plan = inl;
  var lights = plan.lights, roomy = !plan.inline && rh >= 72;
  host.classList.toggle("inline", plan.inline);
  [["--rh", rh], ["--fs-nm", plan.fsNm], ["--fs-rk", plan.fsRk], ["--fs-pt", plan.fsPt], ["--ptw", plan.ptw], ["--rkw", plan.rkw],
   ["--lamp", lights.s || 0], ["--lampgap", lights.g || 0], ["--lampgg", lights.gg || 0], ["--lampw", lights.w || 0]
  ].forEach(function(p){ board.style.setProperty(p[0], p[1] + "px"); });
  board.style.setProperty("--lampcols", String(lights.cols || 1));
  var legend = $("dashLegend");
  legend.hidden = !S.loaded || lights.mode === "none" || !rows.length;
  legend.setAttribute("data-mode", lights.mode);
  $("dashLegendBar").textContent = lights.mode === "bar" ? "Meter: how many of the " + chals.length + " challenges" : "";

  var before = {}, keep = {}, scored = [], solvedNow = {};
  Object.keys(dashRows).forEach(function(id){ before[id] = dashRows[id].getBoundingClientRect().top; });

  rows.forEach(function(r){
    var id = r.team.id, el = dashRows[id];
    if(!el){
      el = dashEl("div");
      el.setAttribute("role", "listitem");
      el.appendChild(dashEl("span", "sw"));
      el.appendChild(dashEl("div", "rk"));
      var body = dashEl("div", "body");
      body.appendChild(dashEl("div", "nm")); body.appendChild(dashEl("div", "cell"));
      el.appendChild(body);
      el.appendChild(dashEl("div", "pt"));
      dashRows[id] = el;
    }
    keep[id] = true;
    if(dashPoints[id] !== undefined && r.points > dashPoints[id]){ scored.push(id); mem.hot[id] = now + 2400; }
    dashPoints[id] = r.points;
    var hot = (mem.hot[id] || 0) > now;
    el.className = "drow" + (r.points > 0 && r.rank <= 3 ? " r" + r.rank : "") + (r.points > 0 ? "" : " zero") + (hot ? " scored" : "");
    el.style.setProperty("--c", teamColor(id));
    var nm = el.children[2].children[0];
    el.children[1].textContent = r.rank;
    nm.textContent = r.team.name;
    nm.className = "nm";
    var has = {};
    r.list.forEach(function(s){ has[s.chalId] = true; });
    solvedNow[id] = has;
    var words = dashDrawLights(el.children[2].children[1], lights, chals, has, firsts, id, mem.solved && mem.solved[id]);
    el.children[3].textContent = fmtScore(r.points);
    el.setAttribute("aria-label", "Rank " + r.rank + ", " + r.team.name + ", " + nPoints(r.points) + (chals.length ? ", " + words : ""));
    host.appendChild(el);   // appending a row that is already there moves it: this is the reorder
    // A name too long for its line is set a little smaller until it fits. When that is
    // not enough, a tall row gives it two lines; a short row cuts it with an ellipsis.
    nm.style.fontSize = "";
    var over = nm.scrollWidth / Math.max(1, nm.clientWidth);
    if(over > 1){
      if(over <= 1.27) nm.style.fontSize = Math.floor(plan.fsNm / over * 0.99) + "px";
      else if(roomy) nm.className = "nm long";
      else nm.style.fontSize = Math.round(plan.fsNm * 0.78) + "px";
    }
  });
  Object.keys(dashRows).forEach(function(id){
    if(!keep[id]){ dashRows[id].remove(); delete dashRows[id]; delete dashPoints[id]; delete mem.hot[id]; }
  });
  if(S.loaded) mem.solved = solvedNow;

  // Each row starts where it was and slides to where it now belongs.
  var moved = false;
  rows.forEach(function(r){
    var el = dashRows[r.team.id], was = before[r.team.id];
    if(was === undefined) return;
    var dy = was - el.getBoundingClientRect().top;
    if(!dy) return;
    moved = true;
    el.style.transition = "none";
    el.style.transform = "translateY(" + dy + "px)";
    void el.offsetWidth;
    el.style.transition = "";
    el.style.transform = "";
  });

  // A row that just scored: restart its wash, and let the light go out again on its own.
  scored.forEach(function(id){
    var el = dashRows[id];
    el.classList.remove("scored"); void el.offsetWidth; el.classList.add("scored");
    setTimeout(function(){
      if(dashRows[id] === el && (dashMemory().hot[id] || 0) <= Date.now()) el.classList.remove("scored");
    }, 2450);
  });

  dashChart(rows);
  dashFeed(mem, firsts, stacked);

  // The rack: tell it the order, flash the servers that scored, keep the lines on the rows.
  dashTellRack(rows);
  if(rack && !dashReduced()) scored.forEach(function(id){ try{ rack.pulse(id); }catch(e){} });
  scored.forEach(dashLineHot);
  if(moved) dashFollow(900);
  dashDrawLines();
}

/* ---------------- latest solves ---------------- */
function dashFeed(mem, firsts, stacked){
  var feed = $("dashFeed");
  feed.textContent = "";
  // Solves, and points the organiser gave or took by hand, newest first.
  var latest = scoreEvents().reverse().slice(0, stacked ? 8 : 16);
  var seen = {};
  if(!latest.length){
    feed.appendChild(dashEl("div", "none", S.loaded ? "No solves yet. First blood is still up for grabs." : ""));
  }
  latest.forEach(function(s){
    var t = teamById(s.teamId), c = s.adjust ? null : chalById(s.chalId);
    if(!t) return;
    var key = s.teamId + ":" + (s.adjust ? "adj:" + s.reason : s.chalId) + ":" + s.at, fb = s.adjust ? null : firsts[s.chalId];
    seen[key] = true;
    var item = dashEl("div", "fitem" + (s.adjust ? " adj" : "") + (mem.seen && !mem.seen[key] ? " new" : ""));
    var sw = dashEl("span", "swatch"); sw.style.background = teamColor(t.id);
    var txt = dashEl("div", "txt"), l1 = dashEl("div", "l1"), l2 = dashEl("div", "l2");
    l1.appendChild(dashEl("span", "who", t.name));
    l1.appendChild(dashEl("span", "plus" + (s.points < 0 ? " minus" : ""), (s.points < 0 ? "\u2212" : "+") + Math.abs(Number(s.points) || 0)));
    if(s.adjust){
      // Given or taken by the organiser: the reason stands where a challenge's name would.
      l2.appendChild(dashEl("span", "what", s.reason || (s.points < 0 ? "Points taken by the organiser" : "Points from the organiser")));
      l2.appendChild(dashEl("span", "when", fmtAgo(s.at)));
      txt.appendChild(l1); txt.appendChild(l2);
      item.appendChild(sw); item.appendChild(txt);
      feed.appendChild(item);
      return;
    }
    // First blood: the amber lamp the rows use, and the words.
    var first = !!(fb && fb.teamId === s.teamId && fb.at === s.at), what = dashEl("span", "what", c ? c.title : "a challenge");
    if(first) l2.appendChild(dashEl("span", "led amber"));
    l2.appendChild(what);
    if(first) l2.appendChild(dashEl("span", "fb", "first blood"));
    l2.appendChild(dashEl("span", "when", fmtAgo(s.at)));
    txt.appendChild(l1); txt.appendChild(l2);
    item.appendChild(sw); item.appendChild(txt);
    feed.appendChild(item);
    // In a narrow column the words would cut the challenge's name short. Then they step
    // aside (a screen reader still gets them) and the lamp, which the legend explains, stays.
    if(first && what.scrollWidth > what.clientWidth) item.className += " tight";
  });
  // Only whole lines: drop from the old end until what is left fits the column.
  if(!stacked){
    while(feed.children.length > 1 && feed.scrollHeight > feed.clientHeight + 1) feed.lastChild.remove();
  }
  if(S.loaded) mem.seen = seen;
}

/* ---------------- score over time ----------------
   Drawn here, in real pixels, because the chart on the scoreboard tab is laid out for a
   card four times this wide. The six leading teams as stepped lines in their own colours.
   Each line ends in its team's rank, the same numeral that starts its row. */
function dashChart(rows){
  var card = $("dashChartCard"), svg = $("dashChart");
  var list = scoreEvents();
  var scoring = rows.filter(function(r){ return r.points > 0; }), top = scoring.slice(0, 6);
  svg.textContent = "";
  if(list.length < 2 || !top.length){ card.hidden = true; return; }
  card.hidden = false;
  $("dashChartNote").textContent = scoring.length > top.length ? "Top " + top.length : "";

  var box = svg.getBoundingClientRect(), W = Math.round(box.width), H = Math.round(box.height);
  if(W < 80 || H < 60) return;
  svg.setAttribute("viewBox", "0 0 " + W + " " + H);
  var fs = parseFloat(getComputedStyle(card.querySelector(".label")).fontSize) || 11;   // the size of the tracked labels
  var now = Date.now(), end = now;
  // A frozen board stops at the freeze and an ended event at its end: nothing is drawn past what is shown.
  if(S.config.freeze && S.config.frozenAt) end = Math.min(end, S.config.frozenAt);
  if(S.config.endsAt && now > S.config.endsAt) end = Math.min(end, S.config.endsAt);
  var t0 = list[0].at, t1 = Math.max(list[list.length - 1].at, end), span = Math.max(1, t1 - t0);
  // The tallest any of these teams has ever stood, not only where they stand now: a team
  // that lost points to a penalty was higher once, and that part of its line must fit too.
  var maxY = 1;
  top.forEach(function(r){
    var run = 0;
    list.forEach(function(s){ if(s.teamId === r.team.id){ run += Number(s.points) || 0; if(run > maxY) maxY = run; } });
  });

  var padL = Math.ceil(String(maxY).length * fs * 0.62) + 8, padR = Math.ceil(fs * 2.4), padT = Math.ceil(fs * 0.9), padB = Math.ceil(fs * 1.9);
  function x(t){ return padL + (t - t0) / span * (W - padL - padR); }
  function y(v){ return H - padB - (v / maxY) * (H - padT - padB); }

  // Gridlines on round numbers, two or three of them, and the baseline.
  var step = Math.pow(10, Math.floor(Math.log(maxY) / Math.LN10)), i, v;
  if(maxY / step < 2) step /= 2; else if(maxY / step >= 5) step *= 2.5;
  if(step < 1) step = 1;
  for(v = 0; v <= maxY; v += step){
    svg.appendChild(dashSvg("line", {"class":"grid", x1:padL, x2:W - padR, y1:Math.round(y(v)) + 0.5, y2:Math.round(y(v)) + 0.5}));
    var lb = dashSvg("text", {"class":"axis", x:padL - 8, y:y(v) + fs * 0.35, "text-anchor":"end"});
    lb.textContent = v; svg.appendChild(lb);
  }
  var lt = dashSvg("text", {"class":"axis", x:padL, y:H - 2}); lt.textContent = fmtTime(t0); svg.appendChild(lt);
  var rt = dashSvg("text", {"class":"axis", x:W - padR, y:H - 2, "text-anchor":"end"}); rt.textContent = fmtTime(t1); svg.appendChild(rt);

  var ends = [];
  top.slice().reverse().forEach(function(r){   // the leader is drawn last, on top
    var col = teamColor(r.team.id), run = 0, pts = [[t0, 0]];
    list.forEach(function(s){
      if(s.teamId !== r.team.id) return;
      // The chart has no room below zero: a team the organiser has put there is drawn on the floor.
      pts.push([s.at, Math.max(0, run)]);
      run += Number(s.points) || 0;
      pts.push([s.at, Math.max(0, run)]);
    });
    run = Math.max(0, run);
    pts.push([t1, run]);
    var d = pts.map(function(p, idx){ return (idx ? "L" : "M") + x(p[0]).toFixed(1) + " " + y(p[1]).toFixed(1); }).join(" ");
    svg.appendChild(dashSvg("path", {"class":"line", d:d, stroke:col}));
    ends.push({y:y(run), at:y(run), col:col, rank:r.rank});
  });
  // Rank numerals at the line ends. Teams level on points would print on top of each
  // other, so they are spread and a short tick ties each numeral back to its line.
  ends.sort(function(a, b){ return a.y - b.y || a.rank - b.rank; });
  var gapY = fs * 1.15;
  for(i = 1; i < ends.length; i++) if(ends[i].y - ends[i - 1].y < gapY) ends[i].y = ends[i - 1].y + gapY;
  var over = ends.length ? Math.max(0, ends[ends.length - 1].y - (H - padB)) : 0;
  ends.forEach(function(e){
    e.y -= over;
    var ex = x(t1);
    if(Math.abs(e.y - e.at) > 2) svg.appendChild(dashSvg("path", {"class":"lead", fill:"none", d:"M" + (ex + 5) + " " + e.at.toFixed(1) + " L" + (ex + fs * 0.9) + " " + e.y.toFixed(1)}));
    svg.appendChild(dashSvg("circle", {"class":"end", cx:ex, cy:e.at.toFixed(1), r:Math.max(4, fs * 0.32).toFixed(1), fill:e.col}));
    var lab = dashSvg("text", {"class":"endlabel", x:ex + fs * 1.1, y:(e.y + fs * 0.35).toFixed(1)});
    lab.textContent = e.rank; svg.appendChild(lab);
  });
  svg.setAttribute("aria-label", "Cumulative points over time for the " + (top.length === 1 ? "leading team" : top.length + " leading teams")
    + ". " + top[0].team.name + " leads with " + nPoints(top[0].points) + ".");
}

/* ---------------- the rack and the leader lines ---------------- */
function dashTellRack(rows){
  var mem = dashMemory();
  if(!rack || S.role !== "dashboard" || !S.loaded) return;   // an empty rack means "no teams", not "not loaded yet"
  var list = rows.map(function(r){
    return {id:r.team.id, name:r.team.name, color:teamColor(r.team.id), rank:r.rank, points:r.points};
  });
  var sig = JSON.stringify(list);
  if(mem.toldRack === rack && mem.teamsSig === sig) return;
  mem.toldRack = rack; mem.teamsSig = sig;
  try{ rack.setTeams(list); }catch(e){}
}
onRack(function(handle){
  if(dashAnchorRack && dashAnchorRack !== handle){ try{ dashAnchorRack.onAnchors(null); }catch(e){} }
  dashAnchorRack = handle; dashAnchors = null;
  if(handle){
    try{ handle.onAnchors(function(a){ dashAnchors = a || null; dashDrawLines(); }); }catch(e){}
    if(S.role === "dashboard" && S.loaded) dashTellRack(standings());
  }
  dashDrawLines();
});

/* A leader line: a short run out of the server, one slanted run across to the height of
   the row, then straight into the row. Every line slants at the same angle, and the
   servers and the rows are in the same order, so the lines never cross while at rest. */
function dashDrawLines(){
  var svg = $("dashLines"), ids = Object.keys(dashRows), items = [], live = {};
  var show = S.role === "dashboard" && rack && dashAnchors && !dashStacked();
  if(show) ids.forEach(function(id){
    var a = dashAnchors[id];
    if(!a || !isFinite(a.x) || !isFinite(a.y)) return;
    var b = dashRows[id].getBoundingClientRect();
    if(!b.height) return;
    items.push({id:id, ax:a.x, ay:a.y, rx:b.left, ry:b.top + b.height / 2});
  });
  if(items.length){
    var vw = window.innerWidth, out = Math.max(10, vw * 0.008), into = Math.max(12, vw * 0.012);
    var x0 = -Infinity, x1 = Infinity, far = 0;
    items.forEach(function(it){
      x0 = Math.max(x0, it.ax); x1 = Math.min(x1, it.rx); far = Math.max(far, Math.abs(it.ry - it.ay));
    });
    x0 += out;
    var room = Math.max(8, x1 - into - x0), steep = Math.max(1, far / room);
    items.forEach(function(it){
      var el = dashLineEls[it.id];
      if(!el){
        el = dashLineEls[it.id] = {g: dashSvg("g", {}), ln: dashSvg("path", {"class":"ln"}), run: dashSvg("path", {"class":"run", pathLength:"100"}), tip: dashSvg("circle", {"class":"tip", r:"2"})};
        el.g.appendChild(el.ln); el.g.appendChild(el.run); el.g.appendChild(el.tip);
        svg.appendChild(el.g);
      }
      live[it.id] = true;
      var ay = Math.round(it.ay) + 0.5, ry = Math.round(it.ry) + 0.5;
      var d = "M" + it.ax.toFixed(1) + " " + ay + " H" + x0.toFixed(1)
        + " L" + (x0 + Math.abs(ry - ay) / steep).toFixed(1) + " " + ry + " H" + (it.rx - 3).toFixed(1);
      el.g.style.setProperty("--c", teamColor(it.id));
      el.ln.setAttribute("d", d); el.run.setAttribute("d", d);
      el.tip.setAttribute("cx", it.ax.toFixed(1)); el.tip.setAttribute("cy", ay);
    });
  }
  Object.keys(dashLineEls).forEach(function(id){
    if(!live[id]){ dashLineEls[id].g.remove(); delete dashLineEls[id]; }
  });
}
/* While rows slide, their ends of the lines have to slide with them. */
function dashFollow(ms){
  dashFollowUntil = Math.max(dashFollowUntil, performance.now() + ms);
  if(dashFollowing) return;
  dashFollowing = true;
  requestAnimationFrame(function tick(){
    dashDrawLines();
    if(performance.now() < dashFollowUntil && S.role === "dashboard") requestAnimationFrame(tick);
    else dashFollowing = false;
  });
}
/* The line of a team that just scored: bright for as long as its server is, and a short
   dash runs along it from the server to the row. */
function dashLineHot(id){
  var el = dashLineEls[id];
  if(!el) return;
  el.g.classList.remove("hot"); void el.g.getBoundingClientRect(); el.g.classList.add("hot");
  setTimeout(function(){ if(dashLineEls[id] === el) el.g.classList.remove("hot"); }, 2000);
}

/* When the dashboard is put away (Leave, or a code that stopped working), nothing it
   showed stays behind in the hidden page. signOut() in core.js empties the rows, the feed
   and the chart; this clears the rest of what this file wrote. */
function dashReset(){
  ["dashSub", "dashWho", "dashNotice", "dashNote", "dashLegendBar", "dashChartNote", "dashLines", "dashClock", "dashClockNote"].forEach(function(id){ $(id).textContent = ""; });
  $("dashName").textContent = "The Final Cut";
  $("dashPill").className = "pill loading";
  $("dashPillText").textContent = "Loading";
  $("dashNotice").hidden = true;
  $("dashNote").hidden = true;
  $("dashLegend").hidden = true;
  $("dashChartCard").hidden = true;
  $("dashChart").setAttribute("aria-label", "Cumulative points per team over time");
  dashLineEls = {};
}
if(window.MutationObserver){
  new MutationObserver(function(){ if($("view-dash").hidden) dashReset(); })
    .observe($("view-dash"), {attributes:true, attributeFilter:["hidden"]});
}

/* Row sizes are worked out from the window, so a new window size is a redraw. Names are
   measured to fit them, so the web fonts arriving is a redraw too. */
window.addEventListener("resize", function(){ if(S.role === "dashboard") render(); });
if(document.fonts && document.fonts.addEventListener){
  document.fonts.addEventListener("loadingdone", function(){ if(S.role === "dashboard") render(); });
}
