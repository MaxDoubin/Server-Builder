"use strict";

/* SCTA CTF · the admin tab: rendering and every admin action.

   The tab is one page in this order: a bar of section links that stays under the header,
   the event console (what is live now, the three switches, the event details), teams
   beside the two logs (solves and wrong guesses), challenges, dashboards and admin codes,
   and the reset on its own at the bottom. */

/* ---------------- small builders ---------------- */
function admEl(tag, cls, text){
  var e = document.createElement(tag);
  if(cls) e.className = cls;
  if(text != null) e.textContent = text;
  return e;
}
function admLed(colour, label){
  var l = admEl("span", "led" + (colour ? " " + colour : ""));
  if(label){ l.setAttribute("role", "img"); l.setAttribute("aria-label", label); }
  else l.setAttribute("aria-hidden", "true");
  return l;
}
/* Several buttons that act on the same row, joined into one capsule. */
function admGroup(label, buttons){
  var g = admEl("div", "adm-group");
  g.setAttribute("role", "group"); g.setAttribute("aria-label", label);
  buttons.forEach(function(b){ g.appendChild(b); });
  return g;
}
/* A code is read out loud and copied by hand, so it is set large and in short groups.
   The groups are spans with a gap between them: the text of the element is still the
   plain code, with nothing in between. */
function admCodeChip(code){
  var c = admEl("code", "codechip adm-code");
  var s = String(code || ""), n = s.length, groups = Math.max(1, Math.ceil(n / 4)), i = 0, k, size;
  for(k = 0; k < groups; k++){
    size = Math.ceil((n - i) / (groups - k));
    c.appendChild(admEl("span", "", s.slice(i, i + size)));
    i += size;
  }
  return c;
}
function admNone(host, text){ host.appendChild(admEl("div", "adm-none", text)); }
function admCount(n, one, many){ return n + " " + (n === 1 ? one : many); }
function admWhen(ms){
  var d = new Date(ms);
  if(d.toDateString() === new Date().toDateString()) return fmtTime(ms);
  return d.toLocaleDateString([], {month:"short", day:"numeric"}) + ", " + fmtTime(ms);
}
function admChallengeOrder(){
  return S.challenges.slice().sort(function(a,b){
    return (a.category||"").localeCompare(b.category||"") || (Number(a.points)||0)-(Number(b.points)||0);
  });
}

/* ---------------- errors ---------------- */
function adminFailed(where, res){
  if(S.role !== "admin") return;
  var m = $("adminMsg");
  m.textContent = where + " failed: " + ((res && res.data && res.data.reason) ? res.data.reason : "unknown error");
  clearTimeout(adminFailed.timer);
  adminFailed.timer = setTimeout(function(){ m.textContent = ""; }, 7000);
}

/* ---------------- the event console ---------------- */
var ADM_CFG = ["cfgName","cfgSub","cfgEnds","cfgOpen","cfgRenames","cfgFreeze"];
var admCfgSaving = false;
function admCfgSaved(){
  var c = S.config;
  return {
    cfgName: c.name || "", cfgSub: c.subtitle || "", cfgEnds: toLocalInput(c.endsAt),
    cfgOpen: !!c.open, cfgRenames: c.renames !== 0, cfgFreeze: !!c.freeze
  };
}
function admCfgFill(){
  var saved = admCfgSaved();
  ADM_CFG.forEach(function(id){
    var f = $(id);
    if(f.type === "checkbox") f.checked = saved[id]; else f.value = saved[id];
  });
}
/* What is on the form against what the server holds. cfgDirty stays true only while they
   differ, so undoing a change by hand lets the next poll through again. Each changed
   control is marked, and the save button lights only when there is something to save. */
function admCfgSync(){
  var saved = admCfgSaved(), changed = 0;
  ADM_CFG.forEach(function(id){
    var f = $(id);
    var now = f.type === "checkbox" ? f.checked : id === "cfgEnds" ? f.value : f.value.trim();
    var diff = now !== saved[id];
    f.parentNode.classList.toggle("is-changed", diff);
    if(diff) changed++;
  });
  cfgDirty = changed > 0;
  $("cfgSave").disabled = !cfgDirty || admCfgSaving;
  $("cfgDiscard").hidden = !cfgDirty;
  $("cfgDirtyNote").hidden = !cfgDirty;
  if(cfgDirty && $("cfgMsg").className === "msg ok") $("cfgMsg").textContent = "";
}
/* The left of the console says what is true on the server right now, in words. It is
   redrawn every second so the countdown runs and the state turns over at the end time. */
function admEventState(){
  var led = $("cfgStateLed"), text = $("cfgStateText"), note = $("cfgStateNote");
  var st, lines = [], c = S.config;
  if(S.lastError){
    st = {k:"closed", label:"Offline"};
    lines.push("Cannot reach the scoreboard right now. Retrying.");
  } else if(!S.loaded){
    st = {k:"loading", label:"Loading"};
  } else {
    st = eventState();
    if(c.endsAt){
      if(Date.now() > c.endsAt) lines.push("Ended " + admWhen(c.endsAt));
      else { lines.push(fmtLeft(c.endsAt - Date.now()) + " left"); lines.push("Ends " + admWhen(c.endsAt)); }
    } else lines.push("No end time set");
    if(c.freeze && c.frozenAt) lines.push("Frozen since " + admWhen(c.frozenAt));
    if(c.renames === 0) lines.push("Team names are locked");
  }
  var cls = "led " + ({live:"signal", frozen:"amber", closed:"danger", loading:"cyan"}[st.k] || "");
  if(led.className !== cls) led.className = cls;
  if(text.textContent !== st.label) text.textContent = st.label;
  var joined = lines.join("\n");
  if(note.dataset.v !== joined){
    note.dataset.v = joined;
    note.textContent = "";
    lines.forEach(function(l){ note.appendChild(admEl("span", / left$/.test(l) ? "adm-left" : "", l)); });
  }
}

/* ---------------- rows ---------------- */
/* A team, a dashboard and an admin code are the same shape to the organiser: a name and
   a code. sub is the line under the name: text, or a node. */
function codeRows(host, kind, item, sub){
  var row = admEl("div", "lrow coderow");
  var id = admEl("div", "adm-id");
  if(kind === "team"){
    var sw = admEl("span", "swatch"); sw.style.background = teamColor(item.id);
    id.appendChild(sw);
  }
  var g = admEl("div", "grow");
  g.appendChild(admEl("div", "nm", item.name));
  var sm = admEl("div", "sm");
  if(typeof sub === "string") sm.textContent = sub; else sm.appendChild(sub);
  g.appendChild(sm);
  id.appendChild(g);

  var cc = admEl("div", "adm-cc");
  var copy = mkBtn("ghost", "Copy code");
  copy.addEventListener("click", async function(){
    try{ await navigator.clipboard.writeText(item.code); copy.textContent = "Copied"; }
    catch(e){ copy.textContent = "Copy failed"; }
    setTimeout(function(){ copy.textContent = "Copy code"; }, 1400);
  });
  cc.appendChild(admCodeChip(item.code)); cc.appendChild(copy);

  var kN = kind.charAt(0) + "n:" + item.id, kC = kind.charAt(0) + "c:" + item.id;
  var ren = mkBtn("ghost", "Rename");
  ren.addEventListener("click", function(){ openEditor(kN); });
  var setc = mkBtn("ghost", "Set code");
  setc.addEventListener("click", function(){ openEditor(kC); });
  var roll = mkBtn("ghost", "New code");
  armed(roll, "New code", "Replace the code?", async function(){
    var res = await adminPost("/admin/" + kind + "/code", {id: item.id});
    if(!res.data.ok) adminFailed("Replacing the code", res);
    await pull();
  });
  var del = mkBtn("ghost danger", "Delete");
  armed(del, "Delete", "Delete for good?", async function(){
    var res = await adminPost("/admin/" + kind + "/delete", {id: item.id});
    if(!res.data.ok) adminFailed("Deleting", res);
    await pull();
  });
  var acts = admEl("div", "inline-actions");
  acts.appendChild(admGroup("Change " + item.name, [ren, setc, roll, del]));

  row.appendChild(id); row.appendChild(cc); row.appendChild(acts);
  host.appendChild(row);

  if(S.open[kN]) host.appendChild(editorRow(kN, {label:"New name", value:item.name, max:60, save: async function(v){
    var res = await adminPost("/admin/" + kind + "/rename", {id: item.id, name: v});
    return res.data.ok ? null : (res.data.reason || "Could not rename.");
  }}));
  var isAdm = kind === "admin";
  if(S.open[kC]) host.appendChild(editorRow(kC, {label: isAdm ? "New code: 8 to 24 letters and digits" : "New code: 5 to 12 letters and digits", value:"", mono:true, max: isAdm ? 24 : 12, save: async function(v){
    var res = await adminPost("/admin/" + kind + "/code", {id: item.id, code: v});
    return res.data.ok ? null : (res.data.reason || "Could not set the code.");
  }}));
}

function challengeEditor(ch){
  var key = "ce:" + ch.id;
  var box = admEl("div", "lrow editor adm-chal-ed");
  var grid = admEl("div", "formgrid");
  function field(suffix, label, el, cls){
    var f = admEl("div", "field" + (cls ? " " + cls : ""));
    var l = admEl("label", "", label);
    el.id = "ed-" + key + ":" + suffix; el.dataset.draft = "1"; l.htmlFor = el.id;
    f.appendChild(l); f.appendChild(el); grid.appendChild(f);
    return el;
  }
  function text(v){ var i = document.createElement("input"); i.type = "text"; i.value = v; i.autocomplete = "off"; i.spellcheck = false; return i; }
  function check(suffix, label, on){
    var line = admEl("div", "checkline");
    var i = document.createElement("input"); i.type = "checkbox"; i.checked = on;
    i.id = "ed-" + key + ":" + suffix; i.dataset.draft = "1";
    var l = admEl("label", "", label); l.htmlFor = i.id;
    line.appendChild(i); line.appendChild(l); box.appendChild(line);
    return i;
  }
  var title = field("t", "Title", text(ch.title || ""), "f-title");
  var cat = field("c", "Category", text(ch.category || ""), "f-cat"); cat.setAttribute("list", "catlist");
  var pts = document.createElement("input"); pts.type = "number"; pts.min = "0"; pts.step = "1"; pts.value = String(Number(ch.points)||0);
  field("p", "Points", pts, "f-pts");
  var desc = document.createElement("textarea"); desc.rows = 3; desc.value = ch.description || "";
  field("d", "Description", desc, "wide");
  // Answers are a list, one per line. A one-line box would drop the line breaks and save
  // "one" and "two" back as "onetwo", so this is a box that keeps them.
  var flag = document.createElement("textarea");
  flag.rows = Math.max(1, Math.min(6, String(ch.flag || "").split("\n").length));
  flag.value = ch.flag || ""; flag.autocomplete = "off"; flag.spellcheck = false;
  field("f", "Flag (one accepted answer per line)", flag, "wide");
  box.appendChild(grid);
  var click = check("k", "No flag: one click scores it", !!ch.click);
  var ic = check("i", "Ignore capitalisation when checking", Number(ch.ignoreCase) !== 0);
  // A one-click challenge has no flag to check. A redraw puts a half-made choice back
  // just after this runs, so the field is synced again on the next frame.
  function syncFlag(){ flag.disabled = click.checked; }
  click.addEventListener("change", syncFlag);
  syncFlag(); requestAnimationFrame(syncFlag);

  var ok = mkBtn("go", "Save changes"), no = mkBtn("ghost", "Cancel");
  var msg = admEl("div", "msg err");
  ok.addEventListener("click", async function(){
    ok.disabled = true; ok.textContent = "Saving…";
    var res = null;
    try{
      res = await adminPost("/admin/challenge/update", {
        id: ch.id, title: title.value, category: cat.value, points: Number(pts.value)||0,
        description: desc.value, flag: flag.value, ignoreCase: ic.checked, click: click.checked
      });
    }catch(e){ res = null; }
    if(res && res.data.ok){ closeEditor(key); return; }
    msg.textContent = !res ? "Could not reach the server. Try again." : (res.data.reason || "Could not save.");
    ok.disabled = false; ok.textContent = "Save changes";
  });
  no.addEventListener("click", function(){ closeEditor(key); });
  var bar = admEl("div", "adm-ed-actions");
  bar.appendChild(ok); bar.appendChild(no); bar.appendChild(msg);
  box.appendChild(bar);
  return box;
}

/* none is what the box says while there is nothing to choose from. */
function fillSelect(sel, items, labelOf, none){
  var was = sel.value;
  sel.textContent = "";
  items.forEach(function(it){
    var o = document.createElement("option"); o.value = it.id; o.textContent = labelOf(it); sel.appendChild(o);
  });
  sel.disabled = !items.length;
  if(!items.length && none && S.loaded){
    var e = document.createElement("option"); e.value = ""; e.textContent = none; sel.appendChild(e);
  }
  if(was) sel.value = was;
  if(sel.selectedIndex < 0 && sel.options.length) sel.selectedIndex = 0;
}

/* A number in the section bar. It blinks once when it changes, so activity further down
   the page shows while you are looking at something else. */
var admNavReady = false;   // true once the loaded numbers have been shown: only later changes blink
function admNavCount(id, n, shown){
  var e = $(id), text = !S.loaded ? "" : shown == null ? String(n) : shown;
  if(e.textContent === text) return;
  e.textContent = text;
  if(!admNavReady || !S.loaded) return;
  e.classList.remove("is-new");
  void e.offsetWidth;   // restart the animation
  e.classList.add("is-new");
}

/* Which solves and wrong guesses were already on screen, so a new one can be marked as
   it lands. Null until the first loaded draw: nothing is new on arrival. */
var admSeenSolves = null, admSeenTries = null;

function renderAdmin(){
  var loaded = S.loaded;
  if(!cfgDirty) admCfgFill();
  admCfgSync();
  admEventState();

  var order = admChallengeOrder();
  var canAdmins = S.level === "owner" || S.level === "super";

  /* ---- teams ---- */
  // Who solved what, and who got there first, for the lights on each team's row.
  var solved = {}, first = {};
  S.solves.forEach(function(s){
    (solved[s.teamId] = solved[s.teamId] || {})[s.chalId] = true;
    if(!first[s.chalId] || (s.at||0) < first[s.chalId].at) first[s.chalId] = {at: s.at||0, teamId: s.teamId};
  });
  $("teamCount").textContent = admCount(S.teams.length, "team", "teams");
  var tl = $("teamList"); tl.textContent = "";
  S.teams.forEach(function(t){
    var own = S.solves.filter(function(s){ return s.teamId===t.id; });
    // Solves plus whatever was given or taken by hand, the same total the standings show.
    var adjusted = S.adjustments.reduce(function(a,x){ return a + (x.teamId === t.id ? Number(x.points)||0 : 0); }, 0);
    var words = nPoints(own.reduce(function(a,s){ return a+(Number(s.points)||0); },0) + adjusted) + "  ·  " + nSolvesText(own.length);
    var sub = document.createDocumentFragment();
    if(order.length){
      var mine = solved[t.id] || {}, got = 0;
      var leds = admEl("span", "leds");
      order.forEach(function(ch){
        var on = !!mine[ch.id], firstHere = on && first[ch.id] && first[ch.id].teamId === t.id;
        if(on) got++;
        var l = admEl("span", "led" + (firstHere ? " amber" : on ? " signal" : ""));
        l.title = ch.title + (firstHere ? ": solved first" : on ? ": solved" : ": not yet");
        leds.appendChild(l);
      });
      leds.setAttribute("role", "img");
      leds.setAttribute("aria-label", "Solved " + got + " of " + order.length + " challenges");
      sub.appendChild(leds);
    }
    sub.appendChild(admEl("span", "", words));
    codeRows(tl, "team", t, sub);
  });
  if(loaded && !S.teams.length) admNone(tl, "No teams yet. Add the first one above and it gets a join code.");
  $("teamLegend").hidden = !(S.teams.length && order.length);

  /* ---- dashboards ---- */
  $("dashCount").textContent = admCount(S.dashboards.length, "dashboard", "dashboards");
  var dl2 = $("dashList"); dl2.textContent = "";
  S.dashboards.forEach(function(d){ codeRows(dl2, "dashboard", d, "View only"); });
  if(loaded && !S.dashboards.length) admNone(dl2, "No dashboards yet.");

  /* ---- admin codes ----
     Managed by the owner and by super admins. An ordinary admin is not shown the card
     or its link, and the server does not send them the codes either. */
  $("adminsCard").hidden = !canAdmins;
  $("navAdminsLink").hidden = !canAdmins;
  $("newAdminSuperLine").hidden = S.level !== "owner";
  $("ownerNote").hidden = S.level !== "owner";
  $("adminCount").textContent = admCount(S.admins.length, "admin code", "admin codes");
  var al = $("adminList"); al.textContent = "";
  if(canAdmins){
    S.admins.forEach(function(a){
      codeRows(al, "admin", a, Number(a.super) === 1 ? "Super admin: can also add and remove admins" : "Sees and changes everything");
    });
    if(loaded && !S.admins.length) admNone(al, "No admin codes yet.");
  }

  /* ---- challenges ---- */
  var dl = $("catlist"); dl.textContent = "";
  var seen = [];
  S.challenges.forEach(function(c2){
    if(c2.category && seen.indexOf(c2.category) < 0){
      seen.push(c2.category);
      var o = document.createElement("option"); o.value = c2.category; dl.appendChild(o);
    }
  });
  $("nFlag").disabled = $("nClick").checked;

  $("chalCount").textContent = admCount(S.challenges.length, "challenge", "challenges");
  var cl = $("chalList"); cl.textContent = "";
  order.forEach(function(ch){
    var hidden = ch.visible === 0;
    var row = admEl("div", "lrow chalrow" + (hidden ? " is-off" : ""));
    var id = admEl("div", "adm-id");
    id.appendChild(admLed(hidden ? "" : "signal", hidden ? "Hidden from teams" : "Teams can see it"));
    var g = admEl("div", "grow");
    g.appendChild(admEl("div", "nm", ch.title));
    var nSolves = S.solves.filter(function(s){ return s.chalId===ch.id; }).length;
    var sm = admEl("div", "sm");
    sm.appendChild(admEl("span", "adm-cat", ch.category||"Misc"));
    sm.appendChild(document.createTextNode("  ·  " + nPoints(ch.points) + "  ·  " + nSolvesText(nSolves)
      + (ch.click ? "  ·  one click, no flag" : "") + (hidden ? "  ·  hidden" : "")));
    g.appendChild(sm);
    id.appendChild(g);
    row.appendChild(id);

    if(ch.flag && !ch.click) row.appendChild(admEl("code", "codechip adm-flag", ch.flag));

    var vis = mkBtn("ghost", hidden ? "Publish" : "Hide");
    vis.addEventListener("click", async function(){
      var res = await adminPost("/admin/challenge/update", {id: ch.id, visible: hidden});
      if(!res.data.ok) adminFailed("Changing the challenge", res);
      pull();
    });
    var edit = mkBtn("ghost", "Edit");
    edit.addEventListener("click", function(){ S.open["ce:" + ch.id] = true; S.focusNext = "ed-ce:" + ch.id + ":t"; render(); });
    var del = mkBtn("ghost danger", "Delete");
    armed(del, "Delete", "Delete for good?", async function(){
      var res = await adminPost("/admin/challenge/delete", {id: ch.id});
      if(!res.data.ok) adminFailed("Deleting the challenge", res);
      await pull();
    });
    var acts = admEl("div", "inline-actions");
    acts.appendChild(admGroup("Change " + ch.title, [vis, edit, del]));
    row.appendChild(acts);
    cl.appendChild(row);
    if(S.open["ce:" + ch.id]) cl.appendChild(challengeEditor(ch));
  });
  if(loaded && !order.length) admNone(cl, "No challenges yet. Fill in the form above to add the first one.");

  /* ---- solves ---- */
  fillSelect($("giveTeam"), S.teams, function(t){ return t.name; }, "No teams yet");
  fillSelect($("giveChal"), S.challenges, function(ch){ return ch.title + " (" + (Number(ch.points)||0) + ")"; }, "No challenges yet");
  $("giveBtn").disabled = !S.teams.length || !S.challenges.length;
  $("solveCount").textContent = admCount(S.solves.length, "solve", "solves");
  var sl = $("solveList"); sl.textContent = "";
  var nowSolves = {};
  S.solves.slice().sort(function(a,b){ return (b.at||0)-(a.at||0); }).forEach(function(s){
    var t = teamById(s.teamId), ch = chalById(s.chalId);
    var key = s.teamId + ":" + s.chalId + ":" + (s.at||0);
    nowSolves[key] = true;
    var row = admEl("div", "lrow solverow" + (admSeenSolves && !admSeenSolves[key] ? " is-new" : ""));
    var id = admEl("div", "adm-id");
    if(t){ var sw = admEl("span", "swatch"); sw.style.background = teamColor(t.id); id.appendChild(sw); }
    var g = admEl("div", "grow");
    g.appendChild(admEl("div", "nm", t ? t.name : "deleted team"));
    g.appendChild(admEl("div", "sm", ch ? ch.title : "deleted challenge"));
    id.appendChild(g);
    var meta = admEl("div", "adm-meta");
    meta.appendChild(admEl("span", "t", fmtTime(s.at||0)));
    meta.appendChild(admEl("span", "adm-pts", "+" + (Number(s.points)||0)));
    var rm = mkBtn("ghost danger", "Remove");
    armed(rm, "Remove", "Take it away?", async function(){
      var res = await adminPost("/admin/solve/delete", {teamId: s.teamId, challengeId: s.chalId});
      if(!res.data.ok) adminFailed("Removing the solve", res);
      await pull();
    });
    row.appendChild(meta); row.appendChild(id); row.appendChild(rm);
    sl.appendChild(row);
  });
  if(loaded && !S.solves.length) admNone(sl, "No solves yet. They land here, newest first, as teams score.");
  admSeenSolves = loaded ? nowSolves : null;

  /* ---- wrong guesses ---- */
  var log = $("attemptLog"); log.textContent = "";
  var nowTries = {};
  S.attempts.forEach(function(a){
    var t = teamById(a.teamId), c3 = chalById(a.chalId);
    var key = a.teamId + ":" + a.chalId + ":" + (a.at||0) + ":" + (a.value||"");
    nowTries[key] = true;
    var d = admEl("div", "logline" + (admSeenTries && !admSeenTries[key] ? " is-new" : ""));
    d.appendChild(admEl("span", "t", fmtTime(a.at||0)));
    var who = admEl("span", "adm-who");
    if(t){ var sw = admEl("span", "swatch"); sw.style.background = teamColor(t.id); who.appendChild(sw); }
    who.appendChild(admEl("span", "adm-tm", t ? t.name : "deleted team"));
    who.appendChild(admEl("span", "adm-on", " → " + (c3 ? c3.title : "deleted challenge")));
    d.appendChild(who);
    d.appendChild(admEl("span", "v", a.value || ""));
    log.appendChild(d);
  });
  if(loaded && !S.attempts.length) admNone(log, "Nothing yet. Wrong guesses show up here as teams play.");
  admSeenTries = loaded ? nowTries : null;
  // The server sends the latest hundred and no more.
  $("wrongNote").textContent = (S.attempts.length >= 100 ? "Latest 100  ·  " : "") + "Only you can read these";

  /* ---- the section bar ---- */
  admNavCount("navTeams", S.teams.length);
  admNavCount("navSolves", S.solves.length);
  admNavCount("navWrong", S.attempts.length, S.attempts.length >= 100 ? "100+" : null);
  admNavCount("navChals", S.challenges.length);
  admNavCount("navDash", S.dashboards.length);
  admNavCount("navAdmins", S.admins.length);
  admNavReady = loaded;
}

/* ---------------- the section bar ----------------
   A link scrolls its section to just under the bar and marks the card for a moment, so
   the eye lands on it. The two logs ride in a column that stays on screen beside the
   teams on a wide window: for those the page moves only when they are out of view. */
function admJump(id){
  var card = $(id), bar = $("admBar");
  if(!card || card.hidden) return;
  var line = (parseFloat(getComputedStyle(bar).top) || 0) + $("admNav").offsetHeight;
  var target = card, rail = card.parentNode;
  if(rail && rail.classList.contains("adm-watch-in") && getComputedStyle(rail).position === "sticky"){
    target = rail.parentNode.parentNode;
  }
  var r = card.getBoundingClientRect();
  var inView = r.top >= line - 1 && r.bottom <= window.innerHeight + 1;
  if(!inView){
    var calm = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    var y = id === "adm-event" ? 0 : target.getBoundingClientRect().top + window.scrollY - line - 16;
    window.scrollTo({top: Math.max(0, y), behavior: calm ? "auto" : "smooth"});
  }
  card.classList.remove("is-target");
  void card.offsetWidth;
  card.classList.add("is-target");
  var h = card.querySelector("h2");
  if(h){ try{ h.focus({preventScroll:true}); }catch(e){} }
}
$("admNav").addEventListener("click", function(e){
  var a = e.target.closest ? e.target.closest("a[data-jump]") : null;
  if(!a) return;
  e.preventDefault();
  admJump(a.getAttribute("data-jump"));
});

/* A button that is waiting for its second press takes over its whole group: the other
   buttons step aside, so the confirm sits under the pointer and nothing next to it can
   be hit by mistake. The group keeps the width it had, so the row does not move. */
$("view-admin").addEventListener("click", function(e){
  var g = e.target.closest ? e.target.closest(".adm-group") : null;
  if(g && !g.classList.contains("is-armed")) g.style.minWidth = g.offsetWidth + "px";
}, true);
if(window.MutationObserver){
  new MutationObserver(function(list){
    list.forEach(function(m){
      var g = m.target.parentNode;
      if(g && g.classList && g.classList.contains("adm-group")){
        var on = !!g.querySelector('[data-armed="1"]');
        g.classList.toggle("is-armed", on);
        if(!on) g.style.minWidth = "";
      }
    });
  }).observe($("view-admin"), {subtree:true, attributes:true, attributeFilter:["data-armed"]});
}

setInterval(function(){
  if(S.role === "admin" && S.tab === "admin" && !document.hidden) admEventState();
}, 1000);

/* ---------------- admin actions ---------------- */
ADM_CFG.forEach(function(id){
  $(id).addEventListener("input", admCfgSync);
  $(id).addEventListener("change", admCfgSync);
});
$("cfgDiscard").addEventListener("click", function(){
  cfgDirty = false;
  $("cfgMsg").textContent = "";
  render();
});
$("cfgSave").addEventListener("click", async function(){
  var endsRaw = $("cfgEnds").value;
  var m = $("cfgMsg"), b = $("cfgSave");
  admCfgSaving = true; b.disabled = true; b.textContent = "Saving…";
  m.className = "msg"; m.textContent = "";
  var res = null;
  try{
    res = await adminPost("/admin/config", {
      name: $("cfgName").value.trim(),
      subtitle: $("cfgSub").value.trim(),
      endsAt: endsRaw ? new Date(endsRaw).getTime() : 0,
      open: $("cfgOpen").checked,
      renames: $("cfgRenames").checked,
      freeze: $("cfgFreeze").checked
    });
  }catch(e){ res = null; }
  admCfgSaving = false; b.textContent = "Save event settings";
  if(res && res.data.ok){
    // The reply carries the settings as stored, so the form and the server agree at once.
    if(res.data.config) S.config = res.data.config;
    cfgDirty = false;
    m.className = "msg ok"; m.textContent = "Saved.";
    setTimeout(function(){ if(m.className === "msg ok") m.textContent = ""; }, 2000);
    render();
    pull();
  } else {
    m.className = "msg err";
    m.textContent = !res ? "Could not reach the server. Try again."
      : "Could not save: " + (res.data.reason || ("HTTP " + res.status));
    admCfgSync();
  }
});

function wireAdd(inputId, btnId, kind, what){
  $(btnId).addEventListener("click", async function(){
    var name = $(inputId).value.trim();
    if(!name) return;
    var res = await adminPost("/admin/" + kind + "/add", {name: name});
    if(res.data.ok){ $(inputId).value = ""; pull(); }
    else adminFailed(what, res);
  });
  $(inputId).addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $(btnId).click(); } });
}
wireAdd("newTeam", "addTeam", "team", "Adding the team");
wireAdd("newDash", "addDash", "dashboard", "Adding the dashboard");
$("addAdmin").addEventListener("click", async function(){
  var name = $("newAdmin").value.trim();
  if(!name) return;
  var res = await adminPost("/admin/admin/add", {name: name, super: $("newAdminSuper").checked});
  if(res.data.ok){ $("newAdmin").value = ""; $("newAdminSuper").checked = false; pull(); }
  else adminFailed("Adding the admin", res);
});
$("newAdmin").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $("addAdmin").click(); } });

$("nClick").addEventListener("change", function(){ $("nFlag").disabled = $("nClick").checked; });
$("addChal").addEventListener("click", async function(){
  var title = $("nTitle").value.trim(), flag = $("nFlag").value, m = $("chalMsg");
  if(!title){ m.className="msg err"; m.textContent="Give it a title."; return; }
  var click = $("nClick").checked;
  if(!click && !flag.trim()){ m.className="msg err"; m.textContent="Give it a flag, or tick the one-click box."; return; }
  var btn = $("addChal");
  btn.disabled = true; btn.textContent = "Saving…";
  m.className = "msg"; m.textContent = "";
  var res = await adminPost("/admin/challenge/add", {
    title: title,
    category: $("nCat").value.trim() || "Misc",
    points: Number($("nPts").value) || 0,
    description: $("nDesc").value.trim(),
    flag: click ? "" : flag,
    click: click,
    ignoreCase: $("nCase").checked
  });
  btn.disabled = false; btn.textContent = "Add challenge";
  if(res.data.ok){
    $("nTitle").value = ""; $("nFlag").value = ""; $("nDesc").value = ""; $("nClick").checked = false;
    $("nFlag").disabled = false;
    m.className = "msg ok"; m.textContent = "Added.";
    setTimeout(function(){ m.textContent = ""; }, 2000);
    pull();
  } else adminFailed("Adding the challenge", res);
});

$("giveBtn").addEventListener("click", async function(){
  var teamId = $("giveTeam").value, chalId = $("giveChal").value;
  if(!teamId || !chalId) return;
  var res = await adminPost("/admin/solve/add", {teamId: teamId, challengeId: chalId});
  if(!res.data.ok) adminFailed("Giving the solve", res);
  pull();
});

$("resetBtn").addEventListener("click", async function(){
  var b = $("resetBtn"), m = $("resetMsg");
  if(b.dataset.armed !== "1"){
    b.dataset.armed = "1";
    b.textContent = "Really clear " + S.solves.length + " solves?";
    setTimeout(function(){ b.dataset.armed="0"; b.textContent="Clear every solve and wrong guess"; }, 4000);
    return;
  }
  b.disabled = true; b.textContent = "Clearing…";
  var res = await adminPost("/admin/reset", {});
  b.disabled = false; b.dataset.armed = "0"; b.textContent = "Clear every solve and wrong guess";
  if(res.data.ok){
    m.className = "msg ok"; m.textContent = "Scores cleared.";
    setTimeout(function(){ m.textContent = ""; }, 2500);
    pull();
  } else { m.className = "msg err"; m.textContent = res.data.reason || "Could not clear."; }
});
