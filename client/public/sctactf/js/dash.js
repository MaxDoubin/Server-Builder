"use strict";

/* SCTA CTF · the dashboard: the big leaderboard a dashboard code opens. */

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
