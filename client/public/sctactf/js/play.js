"use strict";

/* SCTA CTF · the challenges tab (teams only): cards, flag submission, renaming the team. */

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
