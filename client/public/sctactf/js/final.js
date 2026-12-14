"use strict";

/* SCTA CTF · the end of the event: the final podium.

   When two admins end the event (see the End card in admin.js), every team and dashboard
   screen turns into this: first place in the middle on the tallest block, second on the
   left, third on the right, and everyone else listed underneath. A team also sees where it
   finished. Ending lifts any freeze, so these are the true final standings.

   The organizer keeps the admin tools; for them the same podium sits on top of the
   Scoreboard tab. Built with createElement and textContent only, like every other view. */

var finalSig = null;     // what the podium on the final screen was last drawn from
var boardPodSig = null;  // the same, for the podium on the organizer's Scoreboard tab
var finalCheered = false;

function isEnded(){ return !!(S.loaded && S.config && S.config.ended); }

function finEl(tag, cls, text){
  var e = document.createElement(tag);
  if(cls) e.className = cls;
  if(text != null) e.textContent = text;
  return e;
}
function ordinalText(n){
  n = Number(n) || 0;
  var t = n % 100, s = "th";
  if(t < 11 || t > 13){ s = ({1:"st", 2:"nd", 3:"rd"})[n % 10] || "th"; }
  return n + s;
}

/* One step of the podium. place is 1, 2 or 3 (which block); row is a standings row. */
function podiumStep(place, row){
  var col = finEl("div", "pod-col p" + place);
  if(!row){ col.classList.add("is-empty"); col.setAttribute("aria-hidden", "true"); return col; }
  col.setAttribute("role", "listitem");
  if(S.myTeam && row.team.id === S.myTeam.id) col.classList.add("is-you");
  var who = finEl("div", "pod-who");
  if(place === 1){
    var crown = finEl("div", "pod-crown");
    crown.setAttribute("aria-hidden", "true");
    for(var i = 0; i < 3; i++) crown.appendChild(finEl("span", "led signal"));
    who.appendChild(crown);
  }
  var sw = finEl("span", "pod-swatch"); sw.style.background = teamColor(row.team.id);
  sw.setAttribute("aria-hidden", "true");
  var name = finEl("div", "pod-name");
  name.appendChild(sw);
  name.appendChild(finEl("span", "", row.team.name));
  who.appendChild(name);
  var pts = finEl("div", "pod-pts");
  pts.appendChild(finEl("span", "pod-pts-n", fmtScore(row.points)));
  pts.appendChild(finEl("span", "pod-pts-u", Math.abs(row.points) === 1 ? "point" : "points"));
  who.appendChild(pts);
  who.appendChild(finEl("div", "pod-meta", nSolvesText(row.solves)));
  if(S.myTeam && row.team.id === S.myTeam.id) who.appendChild(finEl("div", "pod-you", "Your team"));

  var block = finEl("div", "pod-block");
  block.appendChild(finEl("span", "pod-rank", ordinalText(row.rank)));
  col.setAttribute("aria-label", ordinalText(row.rank) + " place: " + row.team.name + ", " + nPoints(row.points) + ", " + nSolvesText(row.solves));
  col.appendChild(who);
  col.appendChild(block);
  return col;
}

/* The podium and the list under it, for the given standings. */
function buildPodium(rows){
  var wrap = finEl("div", "pod");
  var stage = finEl("div", "pod-stage");
  stage.setAttribute("role", "list");
  stage.setAttribute("aria-label", "Top three");
  // Read in place order (1, 2, 3) by a screen reader; shown 2, 1, 3 by the stylesheet.
  stage.appendChild(podiumStep(1, rows[0]));
  stage.appendChild(podiumStep(2, rows[1]));
  stage.appendChild(podiumStep(3, rows[2]));
  wrap.appendChild(stage);

  var rest = rows.slice(3);
  if(rest.length){
    var list = finEl("ol", "pod-rest");
    list.setAttribute("aria-label", "Everyone else");
    // Four or more: a wide screen shows them in two columns, read down the first, then
    // the second, so the whole page still fits on one screen of a wall.
    var half = Math.ceil(rest.length / 2), split = rest.length >= 4;
    if(split){ list.classList.add("is-split"); list.style.setProperty("--rows", String(half)); }
    rest.forEach(function(r, i){
      var li = finEl("li", "pod-row");
      li.style.setProperty("--i", String(i));
      if(split && i === half) li.classList.add("is-colhead");
      if(S.myTeam && r.team.id === S.myTeam.id) li.classList.add("is-you");
      li.appendChild(finEl("span", "pod-row-rk", ordinalText(r.rank)));
      var nm = finEl("span", "pod-row-nm");
      var sw = finEl("span", "pod-swatch"); sw.style.background = teamColor(r.team.id);
      sw.setAttribute("aria-hidden", "true");
      nm.appendChild(sw);
      nm.appendChild(finEl("span", "", r.team.name));
      li.appendChild(nm);
      li.appendChild(finEl("span", "pod-row-sv", nSolvesText(r.solves)));
      li.appendChild(finEl("span", "pod-row-pt", fmtScore(r.points)));
      list.appendChild(li);
    });
    wrap.appendChild(list);
  }
  return wrap;
}

function podiumKey(rows){
  return JSON.stringify([S.config.name || "", S.config.endedAt || 0, S.myTeam ? S.myTeam.id : "",
    rows.map(function(r){ return [r.team.id, r.team.name, r.points, r.solves, r.rank]; })]);
}

/* A short burst of lime and bone sparks over the podium, once per device. None at all for
   someone who has asked their system for less motion. */
function cheer(host){
  if(finalCheered) return;
  finalCheered = true;
  if(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var box = finEl("div", "fin-sparks");
  box.setAttribute("aria-hidden", "true");
  var colors = ["var(--gold)", "var(--silver)", "hsl(var(--cyan))", "hsl(var(--amber))"];
  for(var i = 0; i < 42; i++){
    var p = finEl("span", "fin-spark");
    p.style.left = (Math.random() * 100).toFixed(1) + "%";
    p.style.background = colors[i % colors.length];
    p.style.setProperty("--d", (2.2 + Math.random() * 1.8).toFixed(2) + "s");
    p.style.setProperty("--w", (0.6 + Math.random() * 1.6).toFixed(2) + "s");
    p.style.setProperty("--x", ((Math.random() - 0.5) * 160).toFixed(0) + "px");
    p.style.setProperty("--r", ((Math.random() - 0.5) * 900).toFixed(0) + "deg");
    box.appendChild(p);
  }
  host.appendChild(box);
  setTimeout(function(){ if(box.parentNode) box.parentNode.removeChild(box); }, 5200);
}

/* The whole final screen, for teams and dashboards. */
function renderFinal(){
  var host = $("view-final");
  var rows = standings();
  var key = podiumKey(rows) + "|" + S.role + "|" + (S.lastError ? 1 : 0);
  if(key === finalSig) return;
  finalSig = key;
  host.textContent = "";

  var head = finEl("div", "fin-head");
  head.appendChild(finEl("p", "marker-unit fin-kicker", "· Final standings"));
  var title = finEl("h2", "fin-title", S.config.name || "The Final Cut");
  title.setAttribute("tabindex", "-1");
  head.appendChild(title);
  var bits = [];
  if(S.config.endedAt) bits.push("Ended " + fmtTime(S.config.endedAt));
  bits.push(S.teams.length + (S.teams.length === 1 ? " team" : " teams"));
  var vis = visibleChallenges().length;
  bits.push(vis + (vis === 1 ? " challenge" : " challenges"));
  head.appendChild(finEl("p", "fin-sub", bits.join("  ·  ")));
  host.appendChild(head);

  if(S.lastError){
    var off = finEl("div", "banner bad", "Cannot reach the scoreboard right now. These are the last standings it sent.");
    host.appendChild(off);
  }

  // A team is told where it finished, in words, before the podium.
  if(S.role === "team" && S.myTeam){
    var me = null;
    rows.forEach(function(r){ if(r.team.id === S.myTeam.id) me = r; });
    if(me){
      var you = finEl("div", "fin-you" + (me.rank <= 3 ? " is-top" : ""));
      you.appendChild(finEl("span", "fin-you-k", "Your team"));
      var line = finEl("span", "fin-you-line");
      line.appendChild(finEl("strong", "", me.team.name));
      line.appendChild(document.createTextNode(" finished "));
      line.appendChild(finEl("strong", "fin-you-rk", ordinalText(me.rank)));
      line.appendChild(document.createTextNode(" of " + S.teams.length + " with " + nPoints(me.points) + "."));
      you.appendChild(line);
      host.appendChild(you);
    }
  }

  if(!rows.length){
    host.appendChild(finEl("div", "empty", "No teams took part."));
  } else {
    host.appendChild(buildPodium(rows));
  }

  host.appendChild(finEl("p", "fin-thanks", "Thanks for playing. Flags are no longer accepted."));

  // A dashboard has no top bar, so its own way out is here.
  if(S.role === "dashboard"){
    var tools = finEl("div", "fin-tools");
    var fs = mkBtn("ghost", document.fullscreenElement ? "Exit full screen" : "Full screen");
    fs.addEventListener("click", function(){
      try{ if(document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen(); }catch(e){}
    });
    var leave = mkBtn("ghost", "Leave");
    armed(leave, "Leave", "Leave this device?", async function(){
      if(document.fullscreenElement){ try{ document.exitFullscreen(); }catch(e){} }
      signOut("");
    });
    tools.appendChild(fs); tools.appendChild(leave);
    host.appendChild(tools);
  }
  cheer(host);
}

/* The organizer's Scoreboard tab: the same podium above the usual table once it is over. */
function renderBoardPodium(){
  var pod = $("podium");
  if(!isEnded()){
    if(!pod.hidden){ pod.hidden = true; pod.textContent = ""; }
    boardPodSig = null;
    return;
  }
  var rows = standings(), key = podiumKey(rows);
  pod.hidden = false;
  if(key === boardPodSig) return;
  boardPodSig = key;
  pod.textContent = "";
  var card = finEl("div", "card fin-card");
  var head = finEl("div", "card-head");
  head.appendChild(finEl("h2", "", "Final podium"));
  var by = S.config.endedBy && S.config.endedBy.length ? " by " + S.config.endedBy.join(" and ") : "";
  head.appendChild(finEl("span", "note", (S.config.endedAt ? "Ended " + fmtTime(S.config.endedAt) : "Ended") + by));
  card.appendChild(head);
  card.appendChild(rows.length ? buildPodium(rows) : finEl("div", "empty", "No teams took part."));
  pod.appendChild(card);
}

function resetFinal(){ finalSig = null; boardPodSig = null; finalCheered = false; }
