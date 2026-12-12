"use strict";

/* SCTA CTF · the admin tab: rendering and every admin action. */

/* ---------------- admin ---------------- */
function adminFailed(where, res){
  if(S.role !== "admin") return;
  var m = $("adminMsg");
  m.textContent = where + " failed: " + ((res && res.data && res.data.reason) ? res.data.reason : "unknown error");
  clearTimeout(adminFailed.timer);
  adminFailed.timer = setTimeout(function(){ m.textContent = ""; }, 7000);
}

/* A team and a dashboard are the same shape to the organiser: a name and a code. */
function codeRows(host, kind, item, sub){
  var row = document.createElement("div"); row.className = "lrow";
  if(kind === "team"){
    var sw = document.createElement("span"); sw.className = "swatch"; sw.style.background = teamColor(item.id);
    row.appendChild(sw);
  }
  var g = document.createElement("div"); g.className = "grow";
  var n = document.createElement("div"); n.className = "nm"; n.textContent = item.name;
  var sm = document.createElement("div"); sm.className = "sm"; sm.textContent = sub;
  g.appendChild(n); g.appendChild(sm);
  var code = document.createElement("code"); code.className = "codechip"; code.textContent = item.code || "";

  var acts = document.createElement("div"); acts.className = "inline-actions";
  var copy = mkBtn("ghost", "Copy code");
  copy.addEventListener("click", async function(){
    try{ await navigator.clipboard.writeText(item.code); copy.textContent = "Copied"; }
    catch(e){ copy.textContent = "Copy failed"; }
    setTimeout(function(){ copy.textContent = "Copy code"; }, 1400);
  });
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
  acts.appendChild(copy); acts.appendChild(ren); acts.appendChild(setc); acts.appendChild(roll); acts.appendChild(del);
  row.appendChild(g); row.appendChild(code); row.appendChild(acts);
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
  var box = document.createElement("div"); box.className = "lrow editor";
  var grid = document.createElement("div"); grid.className = "formgrid";
  function field(suffix, label, el, wide){
    var f = document.createElement("div"); f.className = "field" + (wide ? " wide" : "");
    var l = document.createElement("label"); l.textContent = label;
    el.id = "ed-" + key + ":" + suffix; el.dataset.draft = "1"; l.htmlFor = el.id;
    f.appendChild(l); f.appendChild(el); grid.appendChild(f);
    return el;
  }
  function text(v){ var i = document.createElement("input"); i.type = "text"; i.value = v; i.autocomplete = "off"; i.spellcheck = false; return i; }
  function check(suffix, label, on){
    var line = document.createElement("div"); line.className = "checkline"; line.style.flex = "1 1 100%";
    var i = document.createElement("input"); i.type = "checkbox"; i.checked = on;
    i.id = "ed-" + key + ":" + suffix; i.dataset.draft = "1";
    var l = document.createElement("label"); l.htmlFor = i.id; l.textContent = label;
    line.appendChild(i); line.appendChild(l); box.appendChild(line);
    return i;
  }
  var title = field("t", "Title", text(ch.title || ""));
  var cat = field("c", "Category", text(ch.category || "")); cat.setAttribute("list", "catlist");
  var pts = document.createElement("input"); pts.type = "number"; pts.min = "0"; pts.step = "1"; pts.value = String(Number(ch.points)||0);
  field("p", "Points", pts);
  var desc = document.createElement("textarea"); desc.rows = 3; desc.value = ch.description || "";
  field("d", "Description", desc, true);
  var flag = field("f", "Flag", text(ch.flag || ""), true); flag.style.fontFamily = "var(--font-mono)";
  box.appendChild(grid);
  var click = check("k", "No flag: one click scores it", !!ch.click);
  var ic = check("i", "Ignore capitalisation when checking", Number(ch.ignoreCase) !== 0);

  var ok = mkBtn("go", "Save changes"), no = mkBtn("ghost", "Cancel");
  var msg = document.createElement("div"); msg.className = "msg err";
  ok.addEventListener("click", async function(){
    ok.disabled = true; ok.textContent = "Saving…";
    var res = await adminPost("/admin/challenge/update", {
      id: ch.id, title: title.value, category: cat.value, points: Number(pts.value)||0,
      description: desc.value, flag: flag.value, ignoreCase: ic.checked, click: click.checked
    });
    if(res.data.ok){ closeEditor(key); return; }
    msg.textContent = res.data.reason || "Could not save.";
    ok.disabled = false; ok.textContent = "Save changes";
  });
  no.addEventListener("click", function(){ closeEditor(key); });
  box.appendChild(ok); box.appendChild(no); box.appendChild(msg);
  return box;
}

function fillSelect(sel, items, labelOf){
  var was = sel.value;
  sel.textContent = "";
  items.forEach(function(it){
    var o = document.createElement("option"); o.value = it.id; o.textContent = labelOf(it); sel.appendChild(o);
  });
  if(was) sel.value = was;
  if(sel.selectedIndex < 0 && sel.options.length) sel.selectedIndex = 0;
}

function renderAdmin(){
  var c = S.config;
  if(!cfgDirty){
    $("cfgName").value = c.name || "";
    $("cfgSub").value = c.subtitle || "";
    $("cfgEnds").value = toLocalInput(c.endsAt);
    $("cfgOpen").checked = !!c.open;
    $("cfgRenames").checked = c.renames !== 0;
    $("cfgFreeze").checked = !!c.freeze;
  }

  $("teamCount").textContent = S.teams.length + (S.teams.length===1?" team":" teams");
  var tl = $("teamList"); tl.textContent = "";
  S.teams.forEach(function(t){
    var own = S.solves.filter(function(s){ return s.teamId===t.id; });
    codeRows(tl, "team", t, nPoints(own.reduce(function(a,s){ return a+(Number(s.points)||0); },0)) + "  ·  " + nSolvesText(own.length));
  });

  $("dashCount").textContent = S.dashboards.length + (S.dashboards.length===1?" dashboard":" dashboards");
  var dl2 = $("dashList"); dl2.textContent = "";
  S.dashboards.forEach(function(d){ codeRows(dl2, "dashboard", d, "View only"); });

  // Admin codes are managed by the owner and by super admins. An ordinary admin is not
  // shown the card, and the server does not send them the codes either.
  var canAdmins = S.level === "owner" || S.level === "super";
  $("adminsCard").hidden = !canAdmins;
  $("newAdminSuperLine").hidden = S.level !== "owner";
  $("adminCount").textContent = S.admins.length + (S.admins.length===1?" admin code":" admin codes");
  var al = $("adminList"); al.textContent = "";
  if(canAdmins) S.admins.forEach(function(a){
    codeRows(al, "admin", a, Number(a.super) === 1 ? "Super admin: can also add and remove admins" : "Sees and changes everything");
  });

  var dl = $("catlist"); dl.textContent = "";
  var seen = [];
  S.challenges.forEach(function(c2){
    if(c2.category && seen.indexOf(c2.category) < 0){
      seen.push(c2.category);
      var o = document.createElement("option"); o.value = c2.category; dl.appendChild(o);
    }
  });

  $("chalCount").textContent = S.challenges.length + (S.challenges.length===1?" challenge":" challenges");
  var cl = $("chalList"); cl.textContent = "";
  S.challenges.slice().sort(function(a,b){
    return (a.category||"").localeCompare(b.category||"") || (Number(a.points)||0)-(Number(b.points)||0);
  }).forEach(function(ch){
    var row = document.createElement("div"); row.className="lrow";
    var g = document.createElement("div"); g.className="grow";
    var n = document.createElement("div"); n.className="nm"; n.textContent = ch.title;
    var nSolves = S.solves.filter(function(s){ return s.chalId===ch.id; }).length;
    var sm = document.createElement("div"); sm.className="sm";
    sm.textContent = (ch.category||"Misc") + "  ·  " + nPoints(ch.points) + "  ·  "
      + nSolvesText(nSolves) + (ch.click ? "  ·  one click, no flag" : "") + (ch.visible===0 ? "  ·  hidden" : "");
    g.appendChild(n); g.appendChild(sm);
    row.appendChild(g);

    if(ch.flag && !ch.click){
      var f = document.createElement("code"); f.className="codechip"; f.style.letterSpacing="normal";
      f.textContent = ch.flag;
      row.appendChild(f);
    }

    var acts = document.createElement("div"); acts.className="inline-actions";
    var vis = mkBtn("ghost", ch.visible===0 ? "Publish" : "Hide");
    vis.addEventListener("click", async function(){
      var res = await adminPost("/admin/challenge/update", {id: ch.id, visible: ch.visible===0});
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
    acts.appendChild(vis); acts.appendChild(edit); acts.appendChild(del);
    row.appendChild(acts);
    cl.appendChild(row);
    if(S.open["ce:" + ch.id]) cl.appendChild(challengeEditor(ch));
  });

  fillSelect($("giveTeam"), S.teams, function(t){ return t.name; });
  fillSelect($("giveChal"), S.challenges, function(ch){ return ch.title + " (" + (Number(ch.points)||0) + ")"; });
  $("giveBtn").disabled = !S.teams.length || !S.challenges.length;
  $("solveCount").textContent = S.solves.length + (S.solves.length===1?" solve":" solves");
  var sl = $("solveList"); sl.textContent = "";
  S.solves.slice().sort(function(a,b){ return (b.at||0)-(a.at||0); }).forEach(function(s){
    var t = teamById(s.teamId), ch = chalById(s.chalId);
    var row = document.createElement("div"); row.className = "lrow";
    var g = document.createElement("div"); g.className = "grow";
    var n = document.createElement("div"); n.className = "nm";
    n.textContent = (t ? t.name : "deleted team") + " → " + (ch ? ch.title : "deleted challenge");
    var sm = document.createElement("div"); sm.className = "sm";
    sm.textContent = "+" + (Number(s.points)||0) + "  ·  " + fmtTime(s.at||0);
    g.appendChild(n); g.appendChild(sm);
    var rm = mkBtn("ghost danger", "Remove");
    armed(rm, "Remove", "Take it away?", async function(){
      var res = await adminPost("/admin/solve/delete", {teamId: s.teamId, challengeId: s.chalId});
      if(!res.data.ok) adminFailed("Removing the solve", res);
      await pull();
    });
    row.appendChild(g); row.appendChild(rm);
    sl.appendChild(row);
  });

  var log = $("attemptLog"); log.textContent = "";
  if(!S.attempts.length){
    var e2 = document.createElement("div"); e2.className="empty";
    e2.textContent = "Nothing yet. Wrong guesses show up here as teams play.";
    log.appendChild(e2);
  }
  S.attempts.forEach(function(a){
    var t = teamById(a.teamId), c3 = chalById(a.chalId);
    var d = document.createElement("div"); d.className="logline";
    var ts = document.createElement("span"); ts.className="t"; ts.textContent = fmtTime(a.at||0);
    var who = document.createElement("span");
    who.textContent = (t?t.name:"deleted team") + " → " + (c3?c3.title:"deleted challenge");
    var v = document.createElement("span"); v.className="v"; v.textContent = a.value || "";
    d.appendChild(ts); d.appendChild(who); d.appendChild(v);
    log.appendChild(d);
  });
}

/* ---------------- admin actions ---------------- */
["cfgName","cfgSub","cfgEnds","cfgOpen","cfgRenames","cfgFreeze"].forEach(function(id){
  $(id).addEventListener("input", function(){ cfgDirty = true; });
  $(id).addEventListener("change", function(){ cfgDirty = true; });
});
$("cfgSave").addEventListener("click", async function(){
  var endsRaw = $("cfgEnds").value;
  var m = $("cfgMsg");
  var res = await adminPost("/admin/config", {
    name: $("cfgName").value.trim(),
    subtitle: $("cfgSub").value.trim(),
    endsAt: endsRaw ? new Date(endsRaw).getTime() : 0,
    open: $("cfgOpen").checked,
    renames: $("cfgRenames").checked,
    freeze: $("cfgFreeze").checked
  });
  if(res.data.ok){
    cfgDirty = false;
    m.className = "msg ok"; m.textContent = "Saved.";
    setTimeout(function(){ m.textContent = ""; }, 2000);
    pull();
  } else {
    m.className = "msg err";
    m.textContent = "Could not save: " + (res.data.reason || ("HTTP " + res.status));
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
