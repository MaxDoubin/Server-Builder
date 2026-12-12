"use strict";

/* SCTA CTF · the scoreboard tab (teams and admins): podium, standings table, score chart. */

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
