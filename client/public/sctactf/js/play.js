"use strict";

/* SCTA CTF · the challenges tab (teams only): the team bar, one list of challenges per
   category, flag submission, renaming the team. */

var playBusy = {};    // challenge id -> true while its flag is with the server
var playOpen = {};    // solved challenges whose text has been opened again
var playLanded = {};  // challenge id -> the moment its "solved" light was shown coming on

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
  var order = challengeOrder();
  var done = {};
  mySolves().forEach(function(s){ done[s.chalId] = s; });
  if(S.myTeam) banner.appendChild(teamBar(order, done));

  var host = $("challengeList");
  host.textContent = "";
  if(!order.length){
    var e = document.createElement("div"); e.className = "card";
    var b = document.createElement("div"); b.className = "empty" + (S.loaded ? "" : " loading");   // .loading: board.css
    var strong = document.createElement("strong"); strong.textContent = S.loaded ? "No challenges yet" : "Loading…";
    b.appendChild(strong);
    if(S.loaded) b.appendChild(document.createTextNode("Your teacher has not published any challenges yet."));
    e.appendChild(b); host.appendChild(e);
    return;
  }

  // challengeOrder() is already sorted by category, so a new category starts a new group.
  var group = null, units = null, cat = null, count = null, n = 0, got = 0;
  function closeGroup(){
    if(count) count.textContent = got + " of " + n + " solved";
  }
  order.forEach(function(c){
    var k = c.category || "Misc";
    if(k !== cat){
      closeGroup();
      cat = k; n = 0; got = 0;
      group = document.createElement("section"); group.className = "catgroup";
      var head = document.createElement("div"); head.className = "cathead";
      var h = document.createElement("h2"); h.className = "marker-unit"; h.textContent = "· " + k;
      var rule = document.createElement("span"); rule.className = "rule";
      count = document.createElement("span"); count.className = "cat-count";
      head.appendChild(h); head.appendChild(rule); head.appendChild(count);
      units = document.createElement("div"); units.className = "units";
      group.appendChild(head); group.appendChild(units);
      host.appendChild(group);
    }
    n++; if(done[c.id]) got++;
    units.appendChild(challengeCard(c));
  });
  closeGroup();
}

/* Who this device is playing as, how far the team has got, and the rename button. */
function teamBar(order, done){
  var wrap = document.createElement("div"); wrap.className = "row-list teambar no-proj";
  var bar = document.createElement("div"); bar.className = "lrow";

  var who = document.createElement("div"); who.className = "tb-who";
  var lab = document.createElement("span"); lab.className = "label"; lab.textContent = "Playing as";
  var name = document.createElement("span"); name.className = "tb-name"; name.textContent = S.myTeam.name;
  who.appendChild(lab); who.appendChild(document.createTextNode(" ")); who.appendChild(name);
  bar.appendChild(who);

  var myS = mySolves();
  var score = document.createElement("div"); score.className = "tb-score";
  var sm = document.createElement("div"); sm.className = "tb-count";
  // Nothing is known until the first answer from the server, so no "0 solves" before then.
  if(S.loaded) sm.textContent = nSolvesText(myS.length) + "  ·  "
    + nPoints(myS.reduce(function(a,x){ return a+(Number(x.points)||0); }, 0)
        // and whatever the organiser gave or took by hand, as the standings count it
        + S.adjustments.reduce(function(a,x){ return a + (x.teamId === S.myTeam.id ? Number(x.points)||0 : 0); }, 0));
  score.appendChild(sm);
  if(order.length){
    // The same lights as this team's row on the scoreboard: one per challenge, in the order below.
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

  if(S.config.renames !== 0 && !S.open.me){
    var rn = mkBtn("ghost", "Rename team");
    rn.addEventListener("click", function(){ openEditor("me"); });
    bar.appendChild(rn);
  }
  wrap.appendChild(bar);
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

/* ---------------- the challenge text ----------------
   Whatever the organiser typed, shown as typed: mono, line breaks kept, nothing cut off.
   A paragraph that is one unbroken run of characters (ciphertext, a hash, a blob of base64)
   is set apart in a well so it can be picked out and copied cleanly, and web addresses
   become links. Everything is built with text nodes; no markup is ever read from the text. */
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
function descriptionBlock(text){
  var box = document.createElement("div"); box.className = "ch-desc";
  String(text).replace(/\r\n?/g, "\n").split(/\n[ \t]*\n+/).forEach(function(par){
    par = par.replace(/^\n+/, "").replace(/\s+$/, "");
    if(!par) return;
    var p = document.createElement("p");
    if(looksLikeData(par)){ p.className = "ch-data"; appendBreakable(p, par); }
    else appendWithLinks(p, par);
    box.appendChild(p);
  });
  return box;
}

/* ---------------- sending a flag ---------------- */
function keptMsg(id){
  var kept = S.msgs[id];
  if(kept && Date.now() - kept.at < 12000) return kept;
  delete S.msgs[id];
  return null;
}
/* Put a card's message, button and field in the state the data says. */
function paintParts(c, msg, btn, inp){
  var busy = !!playBusy[c.id], kept = keptMsg(c.id), closed = eventState().k === "closed";
  msg.className = kept ? kept.cls : "msg";
  msg.textContent = kept ? kept.text : "";
  if(btn){
    btn.disabled = busy || closed;
    btn.textContent = busy ? "Checking…" : btn.dataset.idle;
    if(busy) btn.setAttribute("aria-busy", "true"); else btn.removeAttribute("aria-busy");
  }
  if(inp){
    inp.disabled = closed;
    if(kept && kept.bad) inp.setAttribute("aria-invalid", "true"); else inp.removeAttribute("aria-invalid");
  }
}
/* The card may have been redrawn while its flag was with the server, so find the live
   elements again by id rather than trusting the ones the click came from. */
function paintCard(c){
  var msg = $("msg-" + c.id);
  if(!msg) return;
  var card = msg.closest(".ch");
  paintParts(c, msg, card.querySelector("button.go"), card.querySelector('input[id^="flag-"]'));
}
function sayOn(c, cls, text, bad){
  var at = Date.now();
  S.msgs[c.id] = {cls:cls, text:text, at:at, bad:!!bad};   // bad: the flag itself was wrong
  // The message has had its twelve seconds: take it down, unless a newer one replaced it.
  setTimeout(function(){
    if(S.msgs[c.id] && S.msgs[c.id].at === at){ delete S.msgs[c.id]; paintCard(c); }
  }, 12050);
}
/* One request path for both kinds of challenge: a typed flag, or a one-click point. */
async function sendFlag(c, flag){
  if(playBusy[c.id]) return;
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
  } else if(res.data && res.data.ok){
    var p = Number(res.data.points)||0;
    sayOn(c, "msg ok", "Correct. +" + p + (p===1?" point.":" points."));
    var inp = $("flag-" + c.id), here = document.activeElement;
    if(inp) inp.value = "";
    // The form is about to be replaced by the solved row: keep the keyboard on this challenge.
    if(here && here.closest && here.closest("#ch-" + c.id)) S.focusNext = "sum-" + c.id;
    if(res.data.state){ applyState(res.data.state); lastSig = stateSig(); render(); }
    else pull();
    return;
  } else {
    // Too many guesses is a wait, not a wrong answer: it gets the warning colour.
    sayOn(c, res.status === 429 ? "msg wait" : "msg err",
      (res.data && res.data.reason) ? res.data.reason : ("Could not submit (HTTP " + res.status + ")."),
      res.status === 200);
  }
  paintCard(c);
  // A wrong flag sent with Enter: select it, so the next paste or keystroke replaces it.
  var field = $("flag-" + c.id);
  if(field && S.msgs[c.id] && S.msgs[c.id].bad){
    // The field shakes once, the way the code screen says no. (Off and on again, so a second wrong flag shakes too.)
    field.classList.remove("refused"); void field.offsetWidth; field.classList.add("refused");
    if(document.activeElement === field) field.select();
  }
}

/* ---------------- one challenge ---------------- */
function challengeCard(c){
  var mine = S.myTeam;
  var solve = null;
  if(mine) mySolves().forEach(function(s){ if(s.chalId === c.id) solve = s; });
  var solvers = S.solves.filter(function(s){ return s.chalId===c.id; });
  var fb = firstBloodFor(c.id);
  var pts = Number(c.points)||0;

  var el = document.createElement("div");
  el.className = "ch" + (solve ? " solved" : "");
  el.id = "ch-" + c.id;

  // The rail: this challenge's light (lit once your team has it) and what it is worth.
  var rail = document.createElement("div"); rail.className = "ch-rail";
  var led = document.createElement("span"); led.className = "led" + (solve ? " signal" : "");
  led.setAttribute("role", "img"); led.setAttribute("aria-label", solve ? "Solved" : "Not solved yet");
  var pv = document.createElement("span"); pv.className = "ch-pts"; pv.textContent = pts;
  var pu = document.createElement("span"); pu.className = "ch-unit"; pu.textContent = pts === 1 ? " pt" : " pts";
  rail.appendChild(led); rail.appendChild(pv); rail.appendChild(pu);
  el.appendChild(rail);

  var main = document.createElement("div"); main.className = "ch-main";
  var t = document.createElement("h3"); t.className = "ch-title"; t.textContent = c.title;

  var sv = document.createElement("div"); sv.className = "ch-solvers";
  if(!solvers.length){ sv.textContent = "No team has solved it yet"; }
  else {
    var fbTeam = fb ? teamById(fb.teamId) : null;
    var cnt = document.createElement("span");
    cnt.textContent = solvers.length + " of " + S.teams.length + (S.teams.length === 1 ? " team" : " teams") + " solved it";
    sv.appendChild(cnt);
    if(fbTeam){
      var f = document.createElement("span"); f.className = "ch-first";
      var fl = document.createElement("span"); fl.className = "led amber sq";
      f.appendChild(fl); f.appendChild(document.createTextNode("First: " + fbTeam.name));
      sv.appendChild(f);
    }
  }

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
    if(c.description) det.appendChild(descriptionBlock(c.description));
    det.appendChild(sv);
    main.appendChild(det);
    el.appendChild(main);

    var okbar = document.createElement("div"); okbar.className = "solvedbar";
    var okt = document.createElement("span"); okt.textContent = "Solved by your team";
    okbar.appendChild(okt);
    if(solve.at){
      okbar.appendChild(document.createTextNode("  ·  "));
      okbar.appendChild(agoEl("span", solve.at));
    }
    act.appendChild(okbar); act.appendChild(msg);
    el.appendChild(act);
    paintParts(c, msg, null, null);
    // The moment it lands: the light comes on once, not again on every redraw.
    var kept = keptMsg(c.id);
    if(kept && kept.cls === "msg ok" && Date.now() - kept.at < 1500 && playLanded[c.id] !== kept.at){
      playLanded[c.id] = kept.at;
      el.classList.add("landed");
    }
    return el;
  }

  main.appendChild(t);
  if(c.description) main.appendChild(descriptionBlock(c.description));
  main.appendChild(sv);
  el.appendChild(main);
  if(!mine) return el;

  // A one-click challenge has no flag: pressing the button is the whole thing.
  if(c.click){
    var label = "Click here for " + pts + (pts===1?" point":" points");
    var hit = mkBtn("go big", label);
    hit.dataset.idle = label;
    hit.addEventListener("click", function(){ sendFlag(c, ""); });
    act.appendChild(hit); act.appendChild(msg);
    el.appendChild(act);
    paintParts(c, msg, hit, null);
    return el;
  }

  var form = document.createElement("form"); form.className = "submit-row";
  var inp = document.createElement("input");
  inp.type = "text"; inp.placeholder = "flag{…}"; inp.autocomplete = "off"; inp.spellcheck = false;
  inp.setAttribute("autocapitalize", "off"); inp.setAttribute("autocorrect", "off");
  inp.setAttribute("enterkeyhint", "send");
  inp.id = "flag-" + c.id;
  inp.setAttribute("aria-label", "Flag for " + c.title);
  inp.setAttribute("aria-describedby", msg.id);
  var foot = document.createElement("div"); foot.className = "submit-foot";
  var btn = document.createElement("button"); btn.className="go"; btn.type="submit"; btn.textContent="Submit";
  btn.dataset.idle = "Submit";
  foot.appendChild(btn); foot.appendChild(msg);
  form.appendChild(inp); form.appendChild(foot);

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
  paintParts(c, msg, btn, inp);
  return el;
}
