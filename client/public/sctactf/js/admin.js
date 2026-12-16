"use strict";

/* SCTA CTF · the admin tab: rendering and every admin action.

   The tab is one page in this order: a bar of section links that stays under the header,
   the event console (what is live now, the three switches, the event details), then
   the written answers waiting to be marked, notes, teams, points given or taken by hand
   and the hints teams have opened, beside the two live logs (solves and wrong guesses),
   challenges with their import and export, dashboards and admin codes, and the reset on
   its own at the bottom. */

/* ---------------- small builders ---------------- */
function admEl(tag, cls, text){
  var e = document.createElement(tag);
  if(cls) e.className = cls;
  if(text != null) e.textContent = text;
  return e;
}
function admLed(color, label){
  var l = admEl("span", "led" + (color ? " " + color : ""));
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
/* The order teams see: category, then the order set on each challenge, then points. */
function admChallengeOrder(){ return sortChallenges(S.challenges); }
function admTrim(s){ return String(s).trim(); }
/* A whole number that is zero or more, from a number field that may be empty. */
function admInt(v){ var n = Math.round(Number(v)); return isFinite(n) && n > 0 ? n : 0; }
/* A moment as the text of a date and time field, in this device's time zone on that day. */
function admLocalInput(ms){
  ms = Number(ms) || 0;
  if(!ms) return "";
  return new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function admFromInput(v){
  var t = v ? new Date(v).getTime() : 0;
  return isFinite(t) && t > 0 ? t : 0;
}
/* What a challenge is worth to the next team that solves it. Teams are sent this number
   ready made; the admin state carries the stored settings, so the same sum is done here. */
function admWorthNow(ch, solves){
  var initial = Number(ch.points) || 0, decay = Number(ch.decay) || 0;
  if(decay <= 0) return initial;
  var min = Math.min(initial, Number(ch.minPoints) || 0), span = Math.max(1, decay - 1);
  var n = Math.min(span, Math.max(0, solves));
  return Math.max(min, Math.ceil(((min - initial) / (span * span)) * (n * n) + initial));
}
/* ---- walkthroughs ----
   How each challenge is solved, step by step with a screenshot per step, for organizers
   answering a team's question. Fetched only when opened, and only ever from admin routes:
   no team or dashboard is sent any of it. */
var admGuides = {};   // "wt:<challenge id>" -> the open panel, kept while it stays open
var admGuideGen = 0;  // goes up on leaving: a walkthrough still loading then is thrown away
/* Close a panel for good: empty it and let go of its screenshots. */
function admGuideDrop(box){
  Array.prototype.forEach.call(box.querySelectorAll("img"), function(img){
    if(String(img.src).indexOf("blob:") === 0){ try{ URL.revokeObjectURL(img.src); }catch(e){} }
  });
  box.textContent = "";
  if(box.parentNode) box.parentNode.removeChild(box);
}
/* Leaving: no walkthrough text or screenshot may stay in the page or in memory. */
function admGuidesWipe(){
  admGuideGen++;
  Object.keys(admGuides).forEach(function(k){ admGuideDrop(admGuides[k]); });
  admGuides = {};
}
function admGuideFor(id){
  var list = S.guides || [];
  for(var i = 0; i < list.length; i++) if(list[i].chalId === id) return list[i];
  return null;
}
function admGuidePanel(ch){
  var box = admEl("div", "adm-guide");
  box.setAttribute("aria-label", "Walkthrough for " + ch.title);
  box.appendChild(admEl("p", "adm-note", "Loading the walkthrough…"));
  var gen = admGuideGen;
  (async function(){
    var d = null;
    try{ d = await apiGet("/admin/guide/" + encodeURIComponent(ch.id), admExportHeaders()); }catch(e){ d = null; }
    if(gen !== admGuideGen || S.role !== "admin") return;   // left while it was on its way
    box.textContent = "";
    var g = d && d.guide;
    if(!g){ box.appendChild(admEl("p", "adm-note", d ? "No walkthrough for this challenge yet." : "Could not load the walkthrough. Close it and try again.")); return; }
    var head = admEl("div", "adm-guide-head");
    head.appendChild(admEl("span", "pill " + (g.online ? "live" : "frozen"), g.online ? "Free online tools only" : "Needs a free download"));
    if(g.tools && g.tools.length) head.appendChild(admEl("span", "adm-guide-tools", g.tools.join("  ·  ")));
    box.appendChild(head);
    if(g.summary) box.appendChild(admEl("p", "adm-guide-sum", g.summary));
    var ol = admEl("ol", "adm-guide-steps");
    (g.steps || []).forEach(function(st){
      var li = admEl("li", "adm-guide-step");
      li.appendChild(admEl("p", "adm-guide-text", st.body));
      if(st.imageType){
        var img = document.createElement("img");
        img.className = "adm-guide-img"; img.alt = "Screenshot for this step"; img.title = "Click to enlarge";
        img.addEventListener("click", function(){ img.classList.toggle("is-big"); });
        li.appendChild(img);
        admGuideImage(st.id, img);
      }
      ol.appendChild(li);
    });
    box.appendChild(ol);
    if(g.stuck){
      var hint = admEl("div", "adm-guide-stuck");
      hint.appendChild(admEl("b", "", "If a team is stuck: "));
      hint.appendChild(document.createTextNode(g.stuck));
      box.appendChild(hint);
    }
  })();
  return box;
}
async function admGuideImage(stepId, img){
  var gen = admGuideGen;
  try{
    var d = await apiGet("/admin/guide/image/" + encodeURIComponent(stepId), admExportHeaders());
    if(gen !== admGuideGen || S.role !== "admin" || !img.isConnected) return;   // left, or closed, meanwhile
    var bin = atob(d.data), bytes = new Uint8Array(bin.length);
    for(var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    img.src = URL.createObjectURL(new Blob([bytes], {type: d.type}));
  }catch(e){ img.alt = "Could not load this screenshot."; }
}

/* Hand the browser some text as a file to save. */
function admSave(name, text, type){
  var url = URL.createObjectURL(new Blob([text], {type: type}));
  var a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener"; a.hidden = true;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function(){ URL.revokeObjectURL(url); }, 30000);
}
/* The event's name as the start of a file name. */
function admFileStem(){
  var s = String(S.config.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return s || "ctf";
}
function admSay(el, kind, text){ el.className = "msg" + (kind ? " " + kind : ""); el.textContent = text || ""; }
var NO_SERVER = "Could not reach the server. Try again.";
/* The lines of an answers box: one accepted answer each, blank lines dropped. */
function admLines(v){ return String(v || "").replace(/\r\n?/g, "\n").split("\n").map(admTrim).filter(Boolean); }
/* Points as typed, with a sign: a minus takes points away. */
function admSigned(v){ var n = Math.round(Number(v)); return isFinite(n) ? Math.max(-10000, Math.min(10000, n)) : 0; }
function admSignedText(n){ return (n < 0 ? "−" : "+") + Math.abs(n); }

/* What kind of challenge it is. One choice of three, so a challenge is never two at once. */
function admKindOf(c){ return !c ? "flag" : Number(c.review) === 1 ? "review" : Number(c.click) === 1 ? "click" : "flag"; }
var ADM_KINDS = [
  {k:"flag", t:"Checked against the answer", n:"The team types it and is told at once whether it is right."},
  {k:"click", t:"Scored by one click", n:"There is no answer. Pressing the button scores it."},
  {k:"review", t:"Marked by hand", n:"The team writes an answer. You accept it or turn it down under Answers to mark."}
];
/* The line under an answers box. The example pattern is kept on one line. */
function admAnswerHelp(el){
  el.textContent = "One per line, any of them scores. A line starting re: is a pattern, like ";
  el.appendChild(admEl("span", "adm-nowrap", "re:sctf{[0-9]+}"));
  el.appendChild(document.createTextNode("."));
}
var ADM_ANSWER_OFF = {
  click: "Not used: a one-click challenge has no answer.",
  review: "Not used: the team writes an answer and you mark it by hand."
};
var ADM_NO_ANSWER = "Type the answer, or under More options make it scored by one click or marked by hand.";

/* ---------------- errors ---------------- */
function adminFailed(where, res){
  if(S.role !== "admin") return;
  var m = $("adminMsg");
  m.textContent = where + " failed: " + ((res && res.data && res.data.reason) ? res.data.reason : "unknown error");
  clearTimeout(adminFailed.timer);
  adminFailed.timer = setTimeout(function(){ m.textContent = ""; }, 7000);
}

/* ---------------- the event console ---------------- */
var ADM_CFG = ["cfgName","cfgSub","cfgStarts","cfgEnds","cfgBlood","cfgOpen","cfgRenames","cfgFreeze"];
var admCfgSaving = false;
function admCfgSaved(){
  var c = S.config, blood = admInt(c.firstBlood);
  return {
    cfgName: c.name || "", cfgSub: c.subtitle || "",
    cfgStarts: admLocalInput(c.startsAt), cfgEnds: admLocalInput(c.endsAt),
    cfgBlood: blood ? String(blood) : "",
    cfgOpen: !!c.open, cfgRenames: c.renames !== 0, cfgFreeze: !!c.freeze
  };
}
/* What a control holds, in the same form admCfgSaved() gives. An empty bonus and a bonus
   of 0 are the same thing. */
function admCfgNow(id){
  var f = $(id);
  if(f.type === "checkbox") return f.checked;
  if(id === "cfgBlood"){ var n = admInt(f.value); return n ? String(n) : ""; }
  if(f.type === "datetime-local") return f.value;
  return f.value.trim();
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
    var diff = admCfgNow(id) !== saved[id];
    $(id).parentNode.classList.toggle("is-changed", diff);
    if(diff) changed++;
  });
  cfgDirty = changed > 0;
  $("cfgSave").disabled = !cfgDirty || admCfgSaving;
  $("cfgDiscard").hidden = !cfgDirty;
  $("cfgDirtyNote").hidden = !cfgDirty;
  if(cfgDirty && $("cfgMsg").className === "msg ok") $("cfgMsg").textContent = "";
}
/* The left of the console says what is true on the server right now, in words. It is
   redrawn every second so the countdowns run and the state turns over at the start and
   at the end. Every time here is the server's, like the countdown in the header. */
function admEventState(){
  var led = $("cfgStateLed"), text = $("cfgStateText"), note = $("cfgStateNote");
  var st, lines = [], c = S.config, now = serverNow();
  if(S.lastError){
    st = {k:"closed", label:"Offline"};
    lines.push("Cannot reach the scoreboard right now. Retrying.");
  } else if(!S.loaded){
    st = {k:"loading", label:"Loading"};
  } else {
    st = eventState();
    var waiting = !c.waiting && !!(c.startsAt && now < c.startsAt);
    if(c.waiting) lines.push("On hold until START");
    if(waiting){ lines.push("Starts in " + fmtLeft(c.startsAt - now)); lines.push("Starts " + admWhen(c.startsAt)); }
    else if(c.startsAt) lines.push("Started " + admWhen(c.startsAt));
    if(c.endsAt){
      if(now > c.endsAt) lines.push("Ended " + admWhen(c.endsAt));
      else {
        if(!waiting) lines.push(fmtLeft(c.endsAt - now) + " left");
        lines.push("Ends " + admWhen(c.endsAt));
      }
    } else lines.push("No end time set");
    if(admInt(c.firstBlood)) lines.push("First solve of each challenge earns +" + admInt(c.firstBlood));
    if(c.freeze && c.frozenAt) lines.push("Frozen since " + admWhen(c.frozenAt));
    if(c.renames === 0) lines.push("Team names are locked");
  }
  var cls = "led " + ({live:"signal", soon:"cyan", frozen:"amber", closed:"danger", loading:"cyan"}[st.k] || "");
  if(led.className !== cls) led.className = cls;
  if(text.textContent !== st.label) text.textContent = st.label;
  var joined = lines.join("\n");
  if(note.dataset.v !== joined){
    note.dataset.v = joined;
    note.textContent = "";
    lines.forEach(function(l){ note.appendChild(admEl("span", / left$|^Starts in /.test(l) ? "adm-left" : "", l)); });
  }
}

/* ---------------- rows ---------------- */
/* A team, a dashboard and an admin code are the same shape to the organizer: a name and
   a code. sub is the line under the name: text, or a node. */
function codeRows(host, kind, item, sub){
  var row = admEl("div", "lrow coderow");
  var id = admEl("div", "adm-id");
  if(kind === "team"){
    var sw = admEl("span", "swatch"); sw.style.background = teamColor(item.id);
    id.appendChild(sw);
  }
  var g = admEl("div", "grow");
  var nmRow = admEl("div", "nm-row");
  nmRow.appendChild(admEl("div", "nm", item.name));
  // How many browsers have this code open right now (teams and dashboards).
  if(kind !== "admin"){
    var n = Number((S.online[kind] || {})[item.id]) || 0;
    var chip = admEl("span", "online-chip" + (n ? " is-on" : ""));
    chip.appendChild(admEl("span", "led" + (n ? " signal" : ""), null));
    chip.appendChild(admEl("span", "", n + " online"));
    chip.title = n === 1 ? "1 browser has this code open right now" : n + " browsers have this code open right now";
    nmRow.appendChild(chip);
  }
  g.appendChild(nmRow);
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

/* ---------------- a challenge's options ----------------
   Everything a challenge can carry beyond a title, some text and its answers sits behind
   one "More options" button, in the form that adds a challenge and in the editor under a
   row alike. This builds that button and the panel it opens.

     pre   the start of every id inside, so two panels never share one
     ch    the challenge being edited, or null for a new one
     o     points()     the points typed above, for the sentence about a falling value
           answer       the answers box above: switched off for the two kinds that have none
           answerNote   the line under that box, which then says why it is off
           ids          {click, ignoreCase}: ids these two controls had before they moved in here

   The panel is built once and stays in the page for as long as its form is open. A redraw
   never rebuilds it, so half-written hints, a picked date and the place of the cursor are
   simply still there. What a redraw does bring is news from the server: refresh(ch) puts
   that into the two parts that show it, the list of challenges to sit behind and the
   files. */
var ADM_FILE_MAX = 1000000;   // bytes in one attachment
var ADM_FILES = 5, ADM_HINTS = 6, ADM_LINKS = 8;
var ADM_URL = /^https:\/\/[^\s<>"']+$/i;
var ADM_TRIES_NOTE = "Wrong guesses a team gets in total. After that it is locked out of this one.";
var admMoreOpen = false;      // how "More options" was last left: the next form starts the same way
var admUid = 0;

function admOptions(pre, ch, o){
  var isNew = !ch;
  var cur = ch || {};
  var ids = o.ids || {};
  var self = {};
  var panel = admEl("div", "adm-opts");
  panel.id = pre + "opts";

  function field(label, el, suffix, note, cls){
    var f = admEl("div", "field" + (cls ? " " + cls : ""));
    var l = admEl("label", "", label);
    el.id = pre + suffix; l.htmlFor = el.id;
    f.appendChild(l); f.appendChild(el);
    if(note){
      var n = admEl("p", "adm-note", note);
      n.id = el.id + "-n"; el.setAttribute("aria-describedby", n.id);
      f.appendChild(n);
    }
    return f;
  }
  function box(type, value, placeholder){
    var i = document.createElement("input");
    i.type = type; i.value = value == null ? "" : value;
    if(placeholder) i.placeholder = placeholder;
    i.autocomplete = "off";
    if(type === "text") i.spellcheck = false;
    if(type === "number"){ i.min = "0"; i.step = "1"; i.inputMode = "numeric"; }
    return i;
  }
  function check(label, id, on){
    var line = admEl("div", "checkline");
    var i = document.createElement("input"); i.type = "checkbox"; i.checked = !!on; i.id = id;
    var l = admEl("label", "", label); l.htmlFor = i.id;
    line.appendChild(i); line.appendChild(l);
    return {line: line, input: i};
  }
  function section(title, note){
    var s = admEl("div", "adm-opt");
    var h = admEl("div", "adm-opt-h");
    h.appendChild(admEl("h3", "", title));
    var p = admEl("p", "adm-note", note || "");
    h.appendChild(p);
    var b = admEl("div", "adm-opt-b");
    s.appendChild(h); s.appendChild(b); panel.appendChild(s);
    return {body: b, note: p};
  }

  /* ---- how it is scored ----
     One choice of three. The answers box above, the two ways of checking an answer and
     the guess limit only mean something for the first, so they switch off for the others. */
  var kind = admKindOf(ch);
  var sKind = section("How it is scored", "Most challenges are checked against the answer.");
  var group = admEl("div", "adm-kind");
  group.setAttribute("role", "radiogroup"); group.setAttribute("aria-label", "How it is scored");
  var radios = {};
  ADM_KINDS.forEach(function(K){
    var r = document.createElement("input");
    r.type = "radio"; r.name = pre + "kind"; r.value = K.k;
    r.id = K.k === "click" && ids.click ? ids.click : pre + "kind-" + K.k;
    var lab = admEl("label", "adm-kind-opt"); lab.htmlFor = r.id;
    var words = admEl("span", "adm-kind-w");
    words.appendChild(admEl("span", "adm-kind-t", K.t));
    words.appendChild(admEl("span", "adm-kind-n", K.n));
    lab.appendChild(r); lab.appendChild(words);
    group.appendChild(lab);
    radios[K.k] = r;
    r.addEventListener("change", function(){ if(r.checked) setKind(K.k); });
  });
  sKind.body.appendChild(group);
  var onlyFlag = admEl("div", "adm-flagonly");
  var ic = check("Ignore capitalization when checking", ids.ignoreCase || pre + "case", isNew ? true : Number(cur.ignoreCase) !== 0);
  var len = check("Accept the answer with or without its wrapper: sctf{abc} and abc both score", pre + "len", Number(cur.lenient) === 1);
  var pat = admEl("p", "adm-note", "A pattern must match the whole answer. It can use . [a-z] [^a-z] \\d \\w \\s ( ) | and the repeats * + ? {2,4}. Lookarounds, backreferences, \\b, and ^ or $ in the middle are refused when you save.");
  onlyFlag.appendChild(ic.line); onlyFlag.appendChild(len.line); onlyFlag.appendChild(pat);
  sKind.body.appendChild(onlyFlag);

  /* ---- hints ---- */
  var sHints = section("Hints", "Opening one takes its cost off what this challenge is worth to that team. Up to six.");
  var hintRows = admEl("div", "adm-opt-rows");
  var addHint = mkBtn("ghost", "Add a hint");
  function syncHints(){
    var rows = hintRows.children;
    for(var i = 0; i < rows.length; i++){
      rows[i].querySelector("label").textContent = "Hint " + (i + 1);
      rows[i].querySelector("button").setAttribute("aria-label", "Remove hint " + (i + 1));
    }
    addHint.disabled = rows.length >= ADM_HINTS;
  }
  function hintRow(h){
    var u = "u" + (++admUid);
    var row = admEl("div", "adm-opt-row adm-hintrow");
    row.dataset.hid = (h && h.id) || "";   // kept, so teams keep what they opened and paid
    var body = document.createElement("textarea");
    body.rows = 2; body.maxLength = 1000; body.value = h ? h.body || "" : "";
    body.placeholder = "A nudge in the right direction.";
    var cost = box("number", h && Number(h.cost) ? String(Number(h.cost)) : "", "Free");
    cost.step = "5"; cost.max = "10000";
    var rm = mkBtn("ghost", "Remove");
    rm.addEventListener("click", function(){ row.remove(); syncHints(); addHint.focus(); });
    row.appendChild(field("Hint", body, "h" + u + "-text"));
    row.appendChild(field("Cost (points)", cost, "h" + u + "-cost", "", "f-cost"));
    row.appendChild(rm);
    hintRows.appendChild(row);
    syncHints();
    return body;
  }
  (cur.hints || []).forEach(function(h){ hintRow(h); });
  addHint.addEventListener("click", function(){ hintRow(null).focus(); });
  sHints.body.appendChild(hintRows); sHints.body.appendChild(admEl("div", "adm-opt-add")).appendChild(addHint);
  syncHints();

  /* ---- links ---- */
  var sLinks = section("Links", "Shown on the challenge. Only addresses that start with https:// are kept. Up to eight.");
  var linkRows = admEl("div", "adm-opt-rows");
  var addLink = mkBtn("ghost", "Add a link");
  function syncLinks(){
    var rows = linkRows.children;
    for(var i = 0; i < rows.length; i++){
      rows[i].querySelector("label").textContent = "Link " + (i + 1) + " label";
      rows[i].querySelector("button").setAttribute("aria-label", "Remove link " + (i + 1));
    }
    addLink.disabled = rows.length >= ADM_LINKS;
  }
  function linkRow(l){
    var u = "u" + (++admUid);
    var row = admEl("div", "adm-opt-row adm-linkrow");
    var label = box("text", l ? l.label || "" : "", "Wireshark"); label.maxLength = 80;
    var url = box("text", l ? l.url || "" : "", "https://"); url.maxLength = 500; url.inputMode = "url";
    var rm = mkBtn("ghost", "Remove");
    rm.addEventListener("click", function(){ row.remove(); syncLinks(); addLink.focus(); });
    row.appendChild(field("Link label", label, "l" + u + "-label"));
    row.appendChild(field("Address", url, "l" + u + "-url", "", "f-url"));
    row.appendChild(rm);
    linkRows.appendChild(row);
    syncLinks();
    return label;
  }
  (cur.links || []).forEach(function(l){ linkRow(l); });
  addLink.addEventListener("click", function(){ linkRow(null).focus(); });
  sLinks.body.appendChild(linkRows); sLinks.body.appendChild(admEl("div", "adm-opt-add")).appendChild(addLink);
  syncLinks();

  /* ---- files ----
     A file belongs to a challenge that exists. The form for a new one says so and where
     to go; in the editor of a saved one a picked file is sent at once. */
  var sFiles = section("Files", "Up to five, 1 MB each. Attached or deleted the moment you press, without Save.");
  var fileRows = admEl("div", "adm-opt-rows adm-filerows");
  var attach = mkBtn("ghost", "Attach a file");
  var fileSig = null;
  function fileCount(){ return isNew ? 0 : (cur.files || []).length; }
  var drawFiles = function(){};
  if(isNew){
    sFiles.note.textContent = "Up to five, 1 MB each.";
    sFiles.body.appendChild(admEl("p", "adm-opt-say", "A file is attached to a challenge that already exists. Add this one first, then press Edit on its row to attach files."));
  } else {
    var pick = document.createElement("input");
    pick.type = "file"; pick.multiple = true; pick.hidden = true; pick.id = pre + "file";
    pick.setAttribute("aria-label", "Pick files to attach");
    var fmsg = admEl("div", "msg"); fmsg.setAttribute("role", "status");
    drawFiles = function(){
      fileRows.textContent = "";
      (cur.files || []).forEach(function(f){
        var row = admEl("div", "adm-filerow");
        var get = mkBtn("adm-textbtn adm-fname", f.name);
        get.title = "Download " + f.name;
        get.addEventListener("click", async function(){
          try{ await downloadFile(f.id); }
          catch(e){ admSay(fmsg, "err", (e && e.message) || "That file could not be downloaded."); }
        });
        row.appendChild(get);
        row.appendChild(admEl("span", "adm-fsize data", fmtBytes(f.size)));
        var del = mkBtn("ghost danger", "Delete");
        del.setAttribute("aria-label", "Delete " + f.name);
        armed(del, "Delete", "Delete for good?", async function(){
          var res = null;
          try{ res = await adminPost("/admin/file/delete", {id: f.id}); }catch(e){ res = null; }
          if(res && res.data.ok){
            cur.files = (cur.files || []).filter(function(x){ return x.id !== f.id; });
            fileSig = null; drawFiles(); admSay(fmsg, "", "");
          } else admSay(fmsg, "err", !res ? NO_SERVER : (res.data.reason || "Could not delete that file."));
          pull();
        });
        row.appendChild(del);
        fileRows.appendChild(row);
      });
      attach.disabled = fileCount() >= ADM_FILES;
    };
    var takeFiles = async function(files){
      admSay(fmsg, "", "");
      var sent = 0;
      for(var i = 0; i < files.length; i++){
        var f = files[i], q = '"' + f.name + '"';
        if(fileCount() >= ADM_FILES){ admSay(fmsg, "err", "A challenge can have at most " + ADM_FILES + " files, so " + q + " was not attached."); break; }
        // Refused here, before anything is read or sent: the server would refuse it too,
        // after a long wait on a slow school network.
        if(f.size > ADM_FILE_MAX){
          var mb = f.size / 1e6;
          admSay(fmsg, "err", q + " is " + (mb < 10 ? mb.toFixed(2) : Math.round(mb)) + " MB. A file can be 1 MB at most, so it was not attached. Link to it instead.");
          break;
        }
        if(!f.size){ admSay(fmsg, "err", q + " is empty, so it was not attached."); break; }
        attach.disabled = true; attach.textContent = "Attaching…";
        var res = null, why = "";
        try{
          var data = await fileToBase64(f);
          res = await adminPost("/admin/file/add", {challengeId: cur.id, name: f.name, data: data});
        }catch(e){ why = (e && e.message) || ""; }
        attach.textContent = "Attach a file";
        if(res && res.data.ok && res.data.file){
          cur.files = (cur.files || []).concat([res.data.file]);
          fileSig = null; drawFiles(); sent++;
        } else {
          drawFiles();
          admSay(fmsg, "err", q + " was not attached: " + (res ? (res.data.reason || ("HTTP " + res.status)) : (why || NO_SERVER)));
          break;
        }
      }
      if(sent){
        if(!fmsg.textContent) admSay(fmsg, "ok", sent === 1 ? "Attached." : sent + " files attached.");
        pull();
      }
    };
    attach.addEventListener("click", function(){ pick.click(); });
    pick.addEventListener("change", function(){
      var files = Array.prototype.slice.call(pick.files || []);
      pick.value = "";   // so the same file can be picked again after a refusal
      takeFiles(files);
    });
    var fadd = admEl("div", "adm-opt-add");
    fadd.appendChild(attach); fadd.appendChild(pick); fadd.appendChild(fmsg);
    sFiles.body.appendChild(fileRows); sFiles.body.appendChild(fadd);
    drawFiles();
  }

  /* ---- when, and how often ---- */
  var sLim = section("Limits", "When a team can open it, and how many times it can guess.");
  var opens = box("datetime-local", admLocalInput(cur.opensAt));
  var behind = document.createElement("select");
  var tries = box("number", admInt(cur.maxAttempts) ? String(admInt(cur.maxAttempts)) : "", "No limit"); tries.max = "1000";
  var gLim = admEl("div", "adm-opt-grid");
  gLim.appendChild(field("Opens at (optional)", opens, "opens", "Not on the board, and not solvable, before then."));
  gLim.appendChild(field("Sits behind", behind, "behind", "Teams see only its title until they have solved the one it sits behind."));
  var fTries = field("Guess limit", tries, "tries", ADM_TRIES_NOTE);
  var triesNote = fTries.querySelector(".adm-note");
  gLim.appendChild(fTries);
  sLim.body.appendChild(gLim);
  var behindSig = null;
  function fillBehind(want){
    // Only when the choices have changed: remaking the list under an open menu would shut it.
    var list = admChallengeOrder().filter(function(c){ return c.id !== cur.id; });
    var sig = list.map(function(c){ return c.id + "\u0001" + c.title; }).join("\u0002");
    if(sig === behindSig) return;
    behindSig = sig;
    behind.textContent = "";
    var none = document.createElement("option"); none.value = ""; none.textContent = "Nothing";
    behind.appendChild(none);
    list.forEach(function(c){
      var op = document.createElement("option"); op.value = c.id; op.textContent = c.title;
      behind.appendChild(op);
    });
    behind.value = want || "";
    if(behind.selectedIndex < 0) behind.selectedIndex = 0;
  }
  fillBehind(cur.requires);

  /* ---- a value that falls ---- */
  var sDyn = section("Falling value", "Worth less the more teams solve it.");
  var dynOn = Number(cur.decay) > 0;
  var dyn = check("The value falls as more teams solve it", pre + "dyn", dynOn);
  var min = box("number", dynOn ? String(admInt(cur.minPoints)) : "", "50"); min.max = "10000"; min.step = "5";
  var dec = box("number", dynOn ? String(admInt(cur.decay)) : "", "10"); dec.max = "1000";
  var gDyn = admEl("div", "adm-opt-grid is-short");
  var say = admEl("p", "adm-opt-say");
  say.id = pre + "dyn-n"; dyn.input.setAttribute("aria-describedby", say.id);
  gDyn.appendChild(field("Lowest value (points)", min, "min"));
  gDyn.appendChild(field("Reached after (solves)", dec, "decay"));
  sDyn.body.appendChild(dyn.line); sDyn.body.appendChild(gDyn); sDyn.body.appendChild(say);
  function syncDyn(){
    var on = dyn.input.checked, p = o && o.points ? o.points() : 0, lo = admInt(min.value), n = admInt(dec.value);
    min.disabled = dec.disabled = !on;
    say.textContent = !on
      ? "When this is on, the challenge is worth its full points to the first team and less with every solve, down to a lowest value. Every team that solved it holds the current value."
      : (n >= 2 && lo < p)
        ? "Worth " + p + " to the first team. It falls with every solve, to " + lo + " once " + n + " teams have solved it, and every team that solved it holds the current value."
        : "Fill in both numbers: a lowest value below the challenge's points, and how many solves it takes to get there (2 or more).";
  }
  self.syncDyn = syncDyn;
  [dyn.input, min, dec].forEach(function(el){ el.addEventListener("input", syncDyn); el.addEventListener("change", syncDyn); });
  syncDyn();

  /* ---- labels ---- */
  var sLab = section("Labels", "Shown on the challenge card. A lower order number comes first in its category.");
  var diff = box("text", cur.difficulty || "", "Easy"); diff.maxLength = 20;
  var auth = box("text", cur.author || "", "Who wrote it"); auth.maxLength = 60;
  var sort = box("number", Number(cur.sort) ? String(Number(cur.sort)) : "", "0"); sort.min = "-9999"; sort.max = "9999";
  var gLab = admEl("div", "adm-opt-grid");
  gLab.appendChild(field("Difficulty", diff, "diff"));
  gLab.appendChild(field("Author", auth, "auth"));
  gLab.appendChild(field("Order in its category", sort, "sort"));
  sLab.body.appendChild(gLab);

  /* ---- the kind, applied ---- */
  function setKind(k){
    kind = k;
    radios[k].checked = true;
    var on = k === "flag";
    ic.input.disabled = len.input.disabled = !on;
    onlyFlag.classList.toggle("is-off", !on);
    tries.disabled = !on;
    triesNote.textContent = on ? ADM_TRIES_NOTE : "Only for a challenge checked against the answer.";
    if(o.answer) o.answer.disabled = !on;
    if(o.answerNote){ if(on) admAnswerHelp(o.answerNote); else o.answerNote.textContent = ADM_ANSWER_OFF[k]; }
  }
  self.kind = function(){ return kind; };
  setKind(kind);

  /* ---- reading it back ---- */
  /* The option fields as the API takes them. */
  self.read = function(){
    var hints = [], links = [], i, r, text, label, url, h;
    for(i = 0; i < hintRows.children.length; i++){
      r = hintRows.children[i];
      text = r.querySelector("textarea").value.trim();
      if(!text) continue;
      h = {body: text, cost: admInt(r.querySelector('input[type="number"]').value)};
      if(r.dataset.hid) h.id = r.dataset.hid;
      hints.push(h);
    }
    for(i = 0; i < linkRows.children.length; i++){
      r = linkRows.children[i];
      label = r.querySelectorAll("input")[0].value.trim(); url = r.querySelectorAll("input")[1].value.trim();
      if(label || url) links.push({label: label, url: url});
    }
    var so = Math.round(Number(sort.value));
    return {
      click: kind === "click", review: kind === "review",
      ignoreCase: ic.input.checked, lenient: len.input.checked,
      hints: hints, links: links,
      opensAt: admFromInput(opens.value), requires: behind.value, maxAttempts: admInt(tries.value),
      decay: dyn.input.checked ? admInt(dec.value) : 0,
      minPoints: dyn.input.checked ? admInt(min.value) : (isNew ? 0 : admInt(cur.minPoints)),
      difficulty: diff.value.trim(), author: auth.value.trim(), sort: isFinite(so) ? so : 0
    };
  };
  /* What is wrong with it, as a sentence, or "". The server checks everything again; these
     are the slips it would let through without a word. */
  self.problem = function(v, points){
    var i, r;
    for(i = 0; i < hintRows.children.length; i++){
      r = hintRows.children[i];
      if(!r.querySelector("textarea").value.trim() && admInt(r.querySelector('input[type="number"]').value))
        return "Hint " + (i + 1) + " has a cost but no text. Write the hint or remove it.";
    }
    for(i = 0; i < v.links.length; i++){
      if(!ADM_URL.test(v.links[i].url)) return "Link " + (i + 1) + " needs an address that starts with https:// and has no spaces.";
    }
    if(dyn.input.checked){
      if(v.decay < 2) return "Falling value: say after how many solves it reaches its lowest value (2 or more).";
      if(v.minPoints >= points) return "Falling value: the lowest value has to be below the challenge's points.";
    }
    return "";
  };
  /* Which options are in use, for the line beside the closed button. */
  function inUse(){
    var v = self.read(), bits = [];
    if(kind === "click") bits.push("one click");
    if(kind === "review") bits.push("marked by hand");
    if(kind === "flag" && !v.ignoreCase) bits.push("capitals count");
    if(kind === "flag" && v.lenient) bits.push("wrapper optional");
    if(v.hints.length) bits.push(admCount(v.hints.length, "hint", "hints"));
    if(v.links.length) bits.push(admCount(v.links.length, "link", "links"));
    if(fileCount()) bits.push(admCount(fileCount(), "file", "files"));
    if(v.opensAt) bits.push("an opening time");
    if(v.requires) bits.push("a lock");
    if(kind === "flag" && v.maxAttempts) bits.push("a guess limit");
    if(dyn.input.checked) bits.push("a falling value");
    if(v.difficulty || v.author || v.sort) bits.push("labels");
    return bits;
  }
  self.refresh = function(ch2){
    if(ch2) cur = ch2;
    fillBehind(behind.value);
    if(!isNew){
      var sig = (cur.files || []).map(function(f){ return f.id; }).join(",");
      if(sig !== fileSig){ fileSig = sig; drawFiles(); }
    }
  };
  if(!isNew) fileSig = (cur.files || []).map(function(f){ return f.id; }).join(",");

  /* ---- the button ---- */
  var bar = admEl("div", "adm-more");
  var tog = mkBtn("ghost adm-more-btn", "More options");
  tog.setAttribute("aria-controls", panel.id);
  var sum = admEl("span", "adm-note adm-more-sum");
  bar.appendChild(tog); bar.appendChild(sum);
  function setOpen(on){
    panel.hidden = !on;
    tog.setAttribute("aria-expanded", String(on));
    var used = on ? [] : inUse();
    sum.textContent = on ? "" : used.length ? "In use: " + used.join(", ")
      : "How it is scored, hints, links, files, an opening time, a lock, a guess limit, a falling value, labels";
  }
  tog.addEventListener("click", function(){ admMoreOpen = panel.hidden; setOpen(admMoreOpen); });
  self.open = function(){ setOpen(true); };
  setOpen(admMoreOpen || inUse().length > 0);

  self.bar = bar; self.panel = panel;
  return self;
}

/* ---------------- the editor under a challenge row ----------------
   Built once when Edit is pressed and kept in admEds until it is closed, so a redraw
   leaves it exactly as it is. Save sends only what was changed: with four people running
   an event, an editor that has been open for a while must not write its old copy of a
   field over what somebody else has saved since. */
var admEds = {};
function challengeEditor(ch){
  var key = "ce:" + ch.id, pre = "ed-" + key + ":";
  var box = admEl("div", "lrow editor adm-chal-ed");
  var grid = admEl("div", "adm-chal-fields");
  function field(suffix, label, el, cls){
    var f = admEl("div", "field" + (cls ? " " + cls : ""));
    var l = admEl("label", "", label);
    el.id = pre + suffix; el.dataset.draft = "1"; l.htmlFor = el.id;
    f.appendChild(l); f.appendChild(el); grid.appendChild(f);
    return f;
  }
  function text(v, max){ var i = document.createElement("input"); i.type = "text"; i.value = v; i.autocomplete = "off"; i.spellcheck = false; if(max) i.maxLength = max; return i; }
  var title = text(ch.title || "", 60); field("t", "Title", title, "f-title");
  var cat = text(ch.category || "", 40); cat.setAttribute("list", "catlist"); field("c", "Category", cat, "f-cat");
  var pts = document.createElement("input"); pts.type = "number"; pts.min = "0"; pts.step = "1"; pts.value = String(Number(ch.points)||0);
  field("p", "Points", pts, "f-pts");
  var desc = document.createElement("textarea"); desc.rows = 3; desc.maxLength = 8000; desc.value = ch.description || "";
  field("d", "Description", desc, "f-desc");
  // Every accepted answer, one per line, in one box: a one-line field would run them together.
  var flag = document.createElement("textarea"); flag.rows = 3; flag.spellcheck = false; flag.autocomplete = "off";
  flag.value = admLines(ch.flag).join("\n"); flag.placeholder = "sctf{sunny_side_up}";
  var fFlag = field("f", "Answer", flag, "f-flag");
  var flagNote = admEl("p", "adm-note");
  admAnswerHelp(flagNote);
  flagNote.id = flag.id + "-n"; flag.setAttribute("aria-describedby", flagNote.id);
  fFlag.appendChild(flagNote);
  box.appendChild(grid);
  var opts = admOptions(pre, ch, {
    points: function(){ return Number(pts.value) || 0; },
    answer: flag, answerNote: flagNote,
    ids: {click: pre + "k", ignoreCase: pre + "i"}
  });
  pts.addEventListener("input", opts.syncDyn);
  box.appendChild(opts.bar); box.appendChild(opts.panel);

  function collect(){
    var v = opts.read();
    v.title = title.value; v.category = cat.value; v.points = Number(pts.value) || 0;
    v.description = desc.value;
    v.flag = admLines(flag.value).join("\n");
    return v;
  }
  var first = collect();   // what the form held when it opened: the measure of "changed"
  function changes(now){
    var k = opts.kind(), out = {};
    Object.keys(now).forEach(function(f){
      if(f === "flag" && k !== "flag") return;   // a box that is switched off is not sent
      if(JSON.stringify(now[f]) !== JSON.stringify(first[f])) out[f] = now[f];
    });
    return out;
  }

  var ok = mkBtn("go", "Save changes"), no = mkBtn("ghost", "Cancel");
  var msg = admEl("div", "msg err"); msg.setAttribute("role", "alert");
  function done(){ delete admEds[key]; closeEditor(key); }
  ok.addEventListener("click", async function(){
    var now = collect();
    var why = !now.title.trim() ? "Give it a title."
      : (opts.kind() === "flag" && !now.flag) ? ADM_NO_ANSWER
      : opts.problem(now, now.points);
    if(why){ msg.textContent = why; if(/^(Hint|Link|Falling)/.test(why)) opts.open(); return; }
    var body = changes(now), keys = Object.keys(body);
    if(!keys.length){ done(); return; }
    body.id = ch.id;
    ok.disabled = true; ok.textContent = "Saving…"; msg.textContent = "";
    var res = null;
    try{ res = await adminPost("/admin/challenge/update", body); }catch(e){ res = null; }
    if(res && res.data.ok){ done(); return; }
    // Refused: the server's sentence, here beside Save, and every field as it was typed.
    msg.textContent = !res ? NO_SERVER : (res.data.reason || ("Could not save (HTTP " + res.status + ")."));
    ok.disabled = false; ok.textContent = "Save changes";
  });
  // Cancel throws away what was typed, so once something has been changed it asks again.
  no.addEventListener("click", function(){
    var changed = Object.keys(changes(collect())).length > 0;
    if(!changed || no.dataset.armed === "1"){ done(); return; }
    no.dataset.armed = "1"; no.textContent = "Discard changes?";
    setTimeout(function(){ no.dataset.armed = "0"; no.textContent = "Cancel"; }, 3500);
  });
  var bar = admEl("div", "adm-ed-actions");
  bar.appendChild(ok); bar.appendChild(no); bar.appendChild(msg);
  box.appendChild(bar);
  return {node: box, refresh: opts.refresh, open: opts.open};
}

/* ---------------- the form that adds a challenge ----------------
   Its first fields are in the page. The options are the same panel the editor uses, made
   the first time the admin tab is drawn and again each time a challenge has been added.
   They are not in the page of anyone who has not typed an admin code. */
var admNew = null;
function admNewOptions(){
  var host = $("nMore");
  host.textContent = "";
  admNew = admOptions("nx-", null, {
    points: function(){ return Number($("nPts").value) || 0; },
    answer: $("nFlag"), answerNote: $("nFlagNote"),
    ids: {click: "nClick", ignoreCase: "nCase"}
  });
  host.appendChild(admNew.bar); host.appendChild(admNew.panel);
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

/* Which solves, wrong guesses and opened hints were already on screen, so a new one can
   be marked as it lands. Null until the first loaded draw: nothing is new on arrival. */
var admSeenSolves = null, admSeenTries = null, admSeenHints = null;
/* The next moment a challenge opens by itself. Nothing is written then, so nothing would
   redraw its row: the one-second timer below does. */
var admNextOpen = 0;

/* When a challenge comes on the board: its own opening time, or later if it sits behind one
   that opens later, because it appears only when the one in front does. A hidden challenge
   in front locks nothing, so the walk stops there. The server works it out the same way. */
function admOpensAt(ch){
  var at = Number(ch.opensAt) || 0, walked = {};
  walked[ch.id] = true;
  for(var g = ch.requires ? chalById(ch.requires) : null; g && g.visible !== 0 && !walked[g.id]; g = g.requires ? chalById(g.requires) : null){
    walked[g.id] = true;
    at = Math.max(at, Number(g.opensAt) || 0);
  }
  return at;
}
/* The line under a challenge's title that says which options it uses, in words. */
function admUses(ch, now){
  var bits = [], gate = ch.requires ? chalById(ch.requires) : null, kind = admKindOf(ch);
  var hints = ch.hints || [], files = ch.files || [], links = ch.links || [], p = Number(ch.points) || 0;
  var own = Number(ch.opensAt) || 0, opens = admOpensAt(ch);
  // A hidden challenge locks nothing, and a row that only said "behind" would be read as locked.
  if(gate) bits.push("behind " + gate.title + (gate.visible === 0 ? " (hidden, so not locked)" : ""));
  if(opens > now) bits.push("opens " + admWhen(opens) + (opens > own ? " with the one in front" : ""));
  else if(own) bits.push("opened " + admWhen(own));
  if(kind === "flag" && Number(ch.ignoreCase) === 0) bits.push("capitals count");
  if(kind === "flag" && Number(ch.lenient) === 1) bits.push("wrapper optional");
  if(hints.length) bits.push(admCount(hints.length, "hint", "hints"));
  if(files.length) bits.push(admCount(files.length, "file", "files"));
  if(links.length) bits.push(admCount(links.length, "link", "links"));
  if(kind === "flag" && admInt(ch.maxAttempts)) bits.push(admCount(admInt(ch.maxAttempts), "guess", "guesses") + " per team");
  if(Number(ch.decay) > 0) bits.push("falls from " + p + " to " + Math.min(p, admInt(ch.minPoints)) + " by " + admCount(Number(ch.decay), "solve", "solves"));
  return bits;
}

/* ---------------- answers to mark ----------------
   A challenge marked by hand has no answer to check against. Each team writes one, and it
   waits here until someone accepts it or turns it down. The waiting ones come first, oldest
   first, each with its whole text, a comment box and the two buttons. Under them the marked
   ones, latest first, each of which can be changed.

   The list is drawn again on each change, like the rest of the tab. What has to outlive a
   redraw is kept by key: the comment being typed (a draft field, which render() puts back),
   which long answers are open in full, which marked ones are being changed, and the
   sentence the last press brought back. */
var admAnsMsg = {};     // team:challenge -> {kind, text, until}: what came of the last press
var admAnsFull = {};    // team:challenge:at -> true: shown in full
var admAnsOpen = {};    // team:challenge:at -> true: a marked answer whose decision is being changed
var admAnsBusy = {};    // team:challenge -> true while a decision is on its way
var admAnsNewer = {};   // team:challenge -> at: a newer answer that replaced the one on screen
var admAnsSeen = null;  // team:challenge -> at, as last drawn. Null until the first loaded draw.
function admAnsKey(a){ return a.teamId + ":" + a.chalId; }

async function admDecide(a, accept, comment){
  var key = admAnsKey(a);
  admAnsBusy[key] = true; delete admAnsMsg[key]; render();
  var res = null;
  try{ res = await adminPost("/admin/answer/decide", {teamId: a.teamId, challengeId: a.chalId, accept: accept, comment: comment, at: a.at}); }
  catch(e){ res = null; }
  delete admAnsBusy[key];
  if(S.role !== "admin") return;
  if(res && res.data.ok){
    delete admAnsOpen[key + ":" + a.at]; delete admAnsNewer[key];
    admAnsMsg[key] = {kind: "ok", text: accept ? "Accepted. The team has the solve." : "Turned down. The team can write again.", until: Date.now() + 5000};
    setTimeout(render, 5100);
  } else {
    // A 409 means the team wrote again while this one was being read. Nothing was marked;
    // the next state brings the new answer into this same place, with this sentence over it.
    admAnsMsg[key] = {kind: "err", text: !res ? NO_SERVER : (res.data.reason || ("Could not mark it (HTTP " + res.status + ")."))};
  }
  await pull();
  render();
}

function admAnswerItem(a, waiting){
  var t = teamById(a.teamId), ch = chalById(a.chalId);
  var key = admAnsKey(a), ver = key + ":" + a.at, m = admAnsMsg[key];
  var arrived = waiting && admAnsSeen && !(key in admAnsSeen);
  var replaced = waiting && admAnsSeen && (key in admAnsSeen) && admAnsSeen[key] !== a.at;
  if(replaced) admAnsNewer[key] = a.at;
  var row = admEl("div", "adm-ans" + (waiting ? "" : " is-marked") + (arrived ? " is-new" : ""));

  var head = admEl("div", "adm-ans-h");
  if(t){ var sw = admEl("span", "swatch"); sw.style.background = teamColor(t.id); head.appendChild(sw); }
  var who = admEl("div", "adm-ans-who");
  who.appendChild(admEl("span", "nm", t ? t.name : "deleted team"));
  who.appendChild(admEl("span", "adm-ans-on", ch ? ch.title : "deleted challenge"));
  head.appendChild(who);
  var when = admEl("span", "t", waiting ? "sent " + admWhen(a.at)
    : (a.status === "accepted" ? "accepted " : "turned down ") + admWhen(a.decidedAt || a.at));
  when.title = "Sent " + new Date(a.at).toLocaleString();
  head.appendChild(when);
  row.appendChild(head);

  if(!waiting){
    var out = admEl("div", "adm-ans-out");
    var yes = a.status === "accepted";
    out.appendChild(admLed(yes ? "signal" : "", ""));
    out.appendChild(admEl("span", "adm-ans-st", yes ? "Accepted" : "Turned down"));
    if(a.comment) out.appendChild(admEl("span", "adm-ans-com", "Comment: " + a.comment));
    row.appendChild(out);
  }

  // The whole answer, line breaks kept. A long one is cut to a few lines with a button
  // that opens all of it; admAnsMeasure() shows that button only when something is cut.
  if(admAnsNewer[key] === a.at) row.appendChild(admEl("div", "label adm-ans-newl", "New answer"));
  var body = admEl("div", "adm-ans-body" + (replaced ? " is-new" : ""), a.body);
  var full = !!admAnsFull[ver];
  body.dataset.clamp = full ? "0" : "1";
  var more = mkBtn("adm-textbtn adm-ans-more", "");
  function moreText(){
    var on = !!admAnsFull[ver];
    more.textContent = on ? "Show less" : "Show all " + a.body.length + " characters";
    more.setAttribute("aria-expanded", String(on));
  }
  moreText();
  more.hidden = !full;
  more.addEventListener("click", function(){
    if(admAnsFull[ver]) delete admAnsFull[ver]; else admAnsFull[ver] = true;
    body.dataset.clamp = admAnsFull[ver] ? "0" : "1";
    body.classList.toggle("is-clamped", !admAnsFull[ver]);
    moreText();
  });
  row.appendChild(body); row.appendChild(more);

  var msg = admEl("div", "msg"); msg.setAttribute("role", "status");
  if(m){
    if(m.until && Date.now() > m.until) delete admAnsMsg[key];
    else admSay(msg, m.kind, m.text);
  }
  var busy = !!admAnsBusy[key];

  if(waiting || admAnsOpen[ver]){
    var act = admEl("div", "adm-ans-act");
    var f = admEl("div", "field");
    var inp = document.createElement("input");
    inp.type = "text"; inp.maxLength = 280; inp.autocomplete = "off";
    inp.id = (waiting ? "ans-c:" : "ans-m:") + key; inp.dataset.draft = "1";
    if(!waiting) inp.value = a.comment || "";
    inp.placeholder = "Optional. The team reads it.";
    var lab = admEl("label", "", "Comment for the team"); lab.htmlFor = inp.id;
    f.appendChild(lab); f.appendChild(inp);
    act.appendChild(f);
    var btns = admEl("div", "adm-ans-btns");
    var accepted = !waiting && a.status === "accepted";
    var go = function(accept){ return function(){ admDecide(a, accept, inp.value.trim()); }; };
    var first, second;
    if(waiting){
      first = mkBtn("go", "Accept"); first.addEventListener("click", go(true));
      second = mkBtn("ghost", "Turn down"); second.addEventListener("click", go(false));
    } else if(accepted){
      first = mkBtn("go", "Save comment"); first.addEventListener("click", go(true));
      // Turning down an accepted answer takes the team's solve away, so it says so and asks twice.
      second = mkBtn("ghost danger", "Turn down and take back the solve");
      armed(second, "Turn down and take back the solve", "Take the solve back?", async function(){ await admDecide(a, false, inp.value.trim()); });
    } else {
      first = mkBtn("go", "Accept"); first.addEventListener("click", go(true));
      second = mkBtn("ghost", "Save comment"); second.addEventListener("click", go(false));
    }
    first.disabled = second.disabled = busy;
    if(busy) first.textContent = "Saving…";
    btns.appendChild(first); btns.appendChild(second);
    if(!waiting){
      var cancel = mkBtn("adm-textbtn", "Cancel");
      cancel.addEventListener("click", function(){ delete admAnsOpen[ver]; render(); });
      inp.addEventListener("keydown", function(e){ if(e.key === "Escape"){ e.preventDefault(); delete admAnsOpen[ver]; render(); } });
      btns.appendChild(cancel);
    }
    act.appendChild(btns);
    act.appendChild(msg);
    row.appendChild(act);
  } else {
    var foot = admEl("div", "adm-ans-foot");
    var change = mkBtn("ghost", "Change");
    change.setAttribute("aria-label", "Change the mark for " + (t ? t.name : "this team") + " on " + (ch ? ch.title : "this challenge"));
    change.addEventListener("click", function(){ admAnsOpen[ver] = true; S.focusNext = "ans-m:" + key; render(); });
    foot.appendChild(change); foot.appendChild(msg);
    row.appendChild(foot);
  }
  return row;
}
/* Cut an answer short only where it really is longer than its few lines at this width, and
   only then offer the button that opens the rest. */
function admAnsMeasure(){
  ["answerList", "answerDone"].forEach(function(id){
    $(id).querySelectorAll(".adm-ans").forEach(function(r){
      var b = r.querySelector(".adm-ans-body"), more = r.querySelector(".adm-ans-more");
      if(!b || !more || b.dataset.clamp !== "1") return;
      b.classList.add("is-clamped");
      var cut = b.scrollHeight > b.clientHeight + 1;
      if(!cut) b.classList.remove("is-clamped");
      more.hidden = !cut;
    });
  });
}
window.addEventListener("resize", function(){ if(S.role === "admin" && S.tab === "admin") admAnsMeasure(); });

function admRenderAnswers(loaded){
  // The card and its link are there once a challenge is marked by hand, or answers exist.
  var any = S.challenges.some(function(c){ return admKindOf(c) === "review"; }) || S.answers.length > 0;
  $("adm-answers").hidden = !any;
  $("navAnswersLink").hidden = !any;
  var waiting = [], marked = [], live = {}, seen = {};
  S.answers.forEach(function(a){
    (a.status === "pending" ? waiting : marked).push(a);
    live[admAnsKey(a)] = true; seen[admAnsKey(a)] = a.at;
  });
  // What belonged to answers that are gone (a reset, a deleted team) goes with them.
  [admAnsMsg, admAnsNewer, admAnsBusy].forEach(function(map){ Object.keys(map).forEach(function(k){ if(!live[k]) delete map[k]; }); });
  [admAnsFull, admAnsOpen].forEach(function(map){
    Object.keys(map).forEach(function(v){ if(!S.answers.some(function(a){ return admAnsKey(a) + ":" + a.at === v; })) delete map[v]; });
  });

  var wl = $("answerList"); wl.textContent = "";
  waiting.forEach(function(a){ wl.appendChild(admAnswerItem(a, true)); });
  if(loaded && !waiting.length) admNone(wl, marked.length
    ? "Nothing waiting. A new answer lands here the moment a team sends it."
    : "Nothing to mark yet. When a team writes an answer to a challenge marked by hand, it lands here, oldest first.");
  var dl = $("answerDone"); dl.textContent = "";
  marked.forEach(function(a){ dl.appendChild(admAnswerItem(a, false)); });
  $("answerMarked").hidden = !marked.length;
  admAnsSeen = loaded ? seen : null;
  admAnsMeasure();

  $("answerNote").textContent = !S.answers.length ? "" : waiting.length + " waiting  ·  " + marked.length + " marked";
  var link = $("navAnswersLink");
  link.classList.toggle("is-waiting", waiting.length > 0);
  link.title = waiting.length ? admCount(waiting.length, "answer", "answers") + " waiting to be marked" : "Nothing waiting to be marked";
  admNavCount("navAnswers", waiting.length);
}

/* ---------------- points given or taken by hand ----------------
   A bonus for the best write-up, a penalty for sharing flags. Every one carries a reason
   that teams and the projector show beside the points, so the form will not send one
   without it. The button says what will happen: give, or take away. */
var admSeenAdj = null;
function admAdjSync(){
  var b = $("adjAdd"), n = admSigned($("adjPts").value);
  if(b.dataset.busy === "1") return;
  b.textContent = n > 0 ? "Give " + nPoints(n) : n < 0 ? "Take " + nPoints(-n) + " away" : "Give points";
  b.disabled = !S.teams.length;
  // The light is out until there is a number and a reason to send.
  b.classList.toggle("is-idle", !n || !$("adjReason").value.trim());
}
function admRenderAdjust(loaded){
  fillSelect($("adjTeam"), S.teams, function(t){ return t.name; }, "No teams yet");
  admAdjSync();
  var list = $("adjList"); list.textContent = "";
  var nowAdj = {};
  S.adjustments.slice().sort(function(a, b){ return (b.at||0) - (a.at||0) || (Number(b.id)||0) - (Number(a.id)||0); }).forEach(function(x){
    var t = teamById(x.teamId), p = Number(x.points) || 0;
    nowAdj[x.id] = true;
    var row = admEl("div", "lrow solverow adjrow" + (admSeenAdj && !admSeenAdj[x.id] ? " is-new" : ""));
    var id = admEl("div", "adm-id");
    if(t){ var sw = admEl("span", "swatch"); sw.style.background = teamColor(t.id); id.appendChild(sw); }
    var g = admEl("div", "grow");
    g.appendChild(admEl("div", "nm", t ? t.name : "deleted team"));
    g.appendChild(admEl("div", "sm", x.reason || ""));
    id.appendChild(g);
    var meta = admEl("div", "adm-meta");
    meta.appendChild(admEl("span", "t", fmtTime(x.at || 0)));
    meta.appendChild(admEl("span", "adm-pts data" + (p < 0 ? " is-minus" : ""), admSignedText(p)));
    var rm = mkBtn("ghost danger", "Remove");
    rm.setAttribute("aria-label", "Remove " + admSignedText(p) + " for " + (t ? t.name : "deleted team"));
    armed(rm, "Remove", "Remove for good?", async function(){
      var res = null;
      try{ res = await adminPost("/admin/adjust/delete", {id: x.id}); }catch(e){ res = null; }
      if(!res || !res.data.ok) adminFailed("Removing the points", res);
      await pull();
    });
    row.appendChild(meta); row.appendChild(id); row.appendChild(rm);
    list.appendChild(row);
  });
  if(loaded && !S.adjustments.length) admNone(list, "Nothing yet. Points given or taken by hand are listed here with their reason, newest first.");
  admSeenAdj = loaded ? nowAdj : null;
  var net = S.adjustments.reduce(function(s, x){ return s + (Number(x.points) || 0); }, 0);
  $("adjNote").textContent = !S.adjustments.length ? "" : admCount(S.adjustments.length, "change", "changes") + "  ·  " + admSignedText(net) + " in all";
}

function renderAdmin(){
  var loaded = S.loaded;
  if(!cfgDirty) admCfgFill();
  admCfgSync();
  admEventState();
  renderNotes($("admNotes"));
  admClock();
  admStartCard();
  admEndCard();

  var order = admChallengeOrder();
  var canAdmins = S.level === "owner" || S.level === "super";
  var now = serverNow();

  /* ---- notes ---- */
  var nl = $("noteList"); nl.textContent = "";
  S.notes.forEach(function(n, i){
    // Teams and dashboards are sent the newest five. The rest are kept here for you.
    if(i === 5) nl.appendChild(admEl("div", "label adm-cut", "No longer sent to teams"));
    var row = admEl("div", "lrow adm-noterow" + (i >= 5 ? " is-old" : ""));
    row.appendChild(admEl("span", "t", admWhen(n.at || 0)));
    row.appendChild(admEl("div", "adm-notebody", n.body));
    var del = mkBtn("ghost danger", "Delete");
    armed(del, "Delete", "Delete for good?", async function(){
      var res = await adminPost("/admin/note/delete", {id: n.id});
      if(!res.data.ok) adminFailed("Deleting the note", res);
      await pull();
    });
    row.appendChild(del);
    nl.appendChild(row);
  });
  if(loaded && !S.notes.length) admNone(nl, "Nothing posted. A note shows on every team's page and on the dashboard.");
  $("noteCount").textContent = !S.notes.length ? "" : S.notes.length >= 20 ? "Latest 20" : admCount(S.notes.length, "note", "notes");

  /* ---- teams ---- */
  // Who solved what, and who got there first, for the lights on each team's row.
  var solved = {}, first = {};
  S.solves.forEach(function(s){
    (solved[s.teamId] = solved[s.teamId] || {})[s.chalId] = true;
    // The solve that holds the first-blood bonus is first, whatever the times say.
    var f = first[s.chalId];
    if(!f || (!f.bonus && (s.bonus || (s.at||0) < f.at))) first[s.chalId] = {at: s.at||0, teamId: s.teamId, bonus: !!s.bonus};
  });
  var onTeams = 0;
  S.teams.forEach(function(t){ onTeams += Number((S.online.team || {})[t.id]) || 0; });
  $("teamCount").textContent = admCount(S.teams.length, "team", "teams") + (S.teams.length ? "  ·  " + onTeams + " online" : "");
  var tl = $("teamList"); tl.textContent = "";
  // A team's points are its solves and whatever was given or taken by hand.
  var stand = {};
  standings().forEach(function(r){ stand[r.team.id] = r; });
  S.teams.forEach(function(t){
    var r = stand[t.id] || {points:0, solves:0, adjust:0};
    var words = nPoints(r.points) + "  ·  " + nSolvesText(r.solves) + (r.adjust ? "  ·  " + admSignedText(r.adjust) + " by hand" : "");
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
  $("expScores").disabled = !S.teams.length;

  /* ---- dashboards ---- */
  var onDash = 0;
  S.dashboards.forEach(function(d){ onDash += Number((S.online.dashboard || {})[d.id]) || 0; });
  $("dashCount").textContent = admCount(S.dashboards.length, "dashboard", "dashboards") + (S.dashboards.length ? "  ·  " + onDash + " online" : "");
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
  if(!admNew) admNewOptions();
  admNew.refresh(null);
  var toMark = {};   // challenge id -> written answers waiting to be marked
  S.answers.forEach(function(a){ if(a.status === "pending") toMark[a.chalId] = (toMark[a.chalId] || 0) + 1; });

  var cl = $("chalList");
  var want = [], live = {};
  // The light on a row is lit only while teams really are sent that challenge: not while
  // it is hidden, not before its own opening time, and not before the event has started.
  var unstarted = Number(S.config.startsAt) > now;
  $("chalCount").textContent = admCount(S.challenges.length, "challenge", "challenges")
    + (unstarted && S.challenges.length ? "  ·  teams see none until the event starts" : "");
  admNextOpen = unstarted ? Number(S.config.startsAt) : 0;
  order.forEach(function(ch){
    var opensAt = admOpensAt(ch), kind = admKindOf(ch);
    var hidden = ch.visible === 0, later = opensAt > now, key = "ce:" + ch.id;
    if(later && (!admNextOpen || opensAt < admNextOpen)) admNextOpen = opensAt;
    var row = admEl("div", "lrow chalrow" + (hidden ? " is-off" : ""));
    var id = admEl("div", "adm-id");
    id.appendChild(hidden ? admLed("", "Hidden from teams") : later ? admLed("cyan", "Not open yet")
      : unstarted ? admLed("cyan", "On the board when the event starts") : admLed("signal", "Teams can see it"));
    var g = admEl("div", "grow");
    g.appendChild(admEl("div", "nm", ch.title));
    var nSolves = S.solves.filter(function(s){ return s.chalId===ch.id; }).length;
    var falls = Number(ch.decay) > 0;
    var sm = admEl("div", "sm");
    sm.appendChild(admEl("span", "adm-cat", ch.category||"Misc"));
    // What it is worth now is the number teams are shown: for a falling value, what the
    // next solve brings (and what every team that has it then holds).
    var mark = toMark[ch.id] || 0;
    sm.appendChild(document.createTextNode("  ·  " + nPoints(falls ? admWorthNow(ch, nSolves) : ch.points) + (falls ? " now" : "")
      + "  ·  " + nSolvesText(nSolves)
      + (kind === "click" ? "  ·  one click, no flag" : kind === "review" ? "  ·  marked by hand" + (mark ? ", " + mark + " waiting" : "") : "")
      + (hidden ? "  ·  hidden" : "")));
    g.appendChild(sm);
    var uses = admUses(ch, now);
    if(uses.length) g.appendChild(admEl("div", "sm adm-uses", uses.join("  ·  ")));
    id.appendChild(g);
    row.appendChild(id);

    // The first answer is set as the flag. The rest are in the editor.
    var answers = String(ch.flag || "").split("\n").filter(Boolean);
    if(answers.length && kind === "flag"){
      var fb = admEl("div", "adm-flag");
      fb.appendChild(admEl("code", "codechip", answers[0]));
      if(answers.length > 1){
        fb.appendChild(admEl("span", "adm-note", "+" + (answers.length - 1) + " more"));
        fb.title = "Accepted answers:\n" + answers.join("\n");
      }
      row.appendChild(fb);
    }

    var vis = mkBtn("ghost", hidden ? "Publish" : "Hide");
    vis.addEventListener("click", async function(){
      var res = await adminPost("/admin/challenge/update", {id: ch.id, visible: hidden});
      if(!res.data.ok) adminFailed("Changing the challenge", res);
      pull();
    });
    var edit = mkBtn("ghost", "Edit");
    edit.addEventListener("click", function(){ S.open[key] = true; S.focusNext = "ed-" + key + ":t"; render(); });
    var del = mkBtn("ghost danger", "Delete");
    armed(del, "Delete", "Delete for good?", async function(){
      var res = await adminPost("/admin/challenge/delete", {id: ch.id});
      if(!res.data.ok) adminFailed("Deleting the challenge", res);
      await pull();
    });
    var acts = admEl("div", "inline-actions");
    // The walkthrough: how this one is solved, for whoever is answering a team's question.
    var guide = admGuideFor(ch.id), gkey = "wt:" + ch.id;
    if(guide){
      var wt = mkBtn("ghost", S.open[gkey] ? "Hide walkthrough" : "Walkthrough");
      wt.setAttribute("aria-expanded", S.open[gkey] ? "true" : "false");
      wt.addEventListener("click", function(){ S.open[gkey] = !S.open[gkey]; render(); });
      acts.appendChild(admGroup("Walkthrough for " + ch.title, [wt]));
    }
    acts.appendChild(admGroup("Change " + ch.title, [vis, edit, del]));
    row.appendChild(acts);
    want.push(row);
    if(S.open[key]){
      if(admEds[key]) admEds[key].refresh(ch); else admEds[key] = challengeEditor(ch);
      live[key] = true;
      want.push(admEds[key].node);
    }
    if(guide && S.open[gkey]){
      if(!admGuides[gkey]) admGuides[gkey] = admGuidePanel(ch);
      live[gkey] = true;
      want.push(admGuides[gkey]);
    }
  });
  Object.keys(admEds).forEach(function(k){ if(!live[k]) delete admEds[k]; });
  Object.keys(admGuides).forEach(function(k){ if(!live[k]){ admGuideDrop(admGuides[k]); delete admGuides[k]; } });
  if(loaded && !order.length) want.push(admEl("div", "adm-none", "No challenges yet. Fill in the form above to add the first one."));
  // Everything is made new except an open editor, which stays where it is: taking it out
  // of the page and putting it back would close a date picker and drop the cursor.
  Array.prototype.slice.call(cl.childNodes).forEach(function(n){ if(want.indexOf(n) < 0) cl.removeChild(n); });
  var at = cl.firstChild;
  want.forEach(function(n){
    if(n === at) at = at.nextSibling; else cl.insertBefore(n, at);
  });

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

  /* ---- hints opened ----
     The card and its link are there once any challenge has a hint. An event without
     hints never sees them. */
  var anyHints = S.challenges.some(function(c4){ return c4.hints && c4.hints.length; }) || S.unlocks.length > 0;
  $("adm-hints").hidden = !anyHints;
  $("navHintsLink").hidden = !anyHints;
  var ul = $("unlockList"); ul.textContent = "";
  var nowHints = {}, spent = 0;
  S.unlocks.forEach(function(u){
    var t = teamById(u.teamId), ch = chalById(u.chalId), cost = Number(u.cost) || 0;
    var key = u.teamId + ":" + u.hintId;
    nowHints[key] = true; spent += cost;
    var nth = 0, priced = false;
    ((ch && ch.hints) || []).forEach(function(h, i){ if(h.id === u.hintId){ nth = i + 1; priced = Number(h.cost) > 0; } });
    var row = admEl("div", "lrow solverow" + (admSeenHints && !admSeenHints[key] ? " is-new" : ""));
    var id = admEl("div", "adm-id");
    if(t){ var sw = admEl("span", "swatch"); sw.style.background = teamColor(t.id); id.appendChild(sw); }
    var g = admEl("div", "grow");
    g.appendChild(admEl("div", "nm", t ? t.name : "deleted team"));
    g.appendChild(admEl("div", "sm", (ch ? ch.title : "deleted challenge") + (nth ? "  ·  hint " + nth : "")));
    id.appendChild(g);
    var meta = admEl("div", "adm-meta");
    meta.appendChild(admEl("span", "t", fmtTime(u.at||0)));
    // A hint that has a price and cost this team nothing was refunded, or opened after the solve.
    var paid = admEl("span", "adm-pts" + (cost ? "" : " is-free"), cost ? "−" + cost : priced ? "no charge" : "free");
    if(!cost && priced) paid.title = "Refunded, or opened after the team had solved it";
    meta.appendChild(paid);
    row.appendChild(meta); row.appendChild(id);
    if(cost > 0){
      var back = mkBtn("ghost", "Refund");
      armed(back, "Refund", "Give " + cost + " back?", async function(){
        var res = await adminPost("/admin/unlock/refund", {teamId: u.teamId, hintId: u.hintId});
        if(!res.data.ok) adminFailed("Refunding the hint", res);
        await pull();
      });
      row.appendChild(back);
    }
    ul.appendChild(row);
  });
  if(loaded && !S.unlocks.length) admNone(ul, "No hints opened yet. Each one lands here with what it cost the team.");
  admSeenHints = loaded ? nowHints : null;
  $("unlockNote").textContent = !S.unlocks.length ? "" : S.unlocks.length + " opened" + (spent ? "  ·  " + nPoints(spent) + " spent" : "");

  admRenderAnswers(loaded);
  admRenderAdjust(loaded, stand);

  /* ---- the section bar ---- */
  admNavCount("navNotes", S.notes.length, S.notes.length >= 20 ? "20+" : null);
  admNavCount("navTeams", S.teams.length);
  admNavCount("navAdjust", S.adjustments.length);
  admNavCount("navSolves", S.solves.length);
  admNavCount("navWrong", S.attempts.length, S.attempts.length >= 100 ? "100+" : null);
  admNavCount("navHints", S.unlocks.length);
  admNavCount("navChals", S.challenges.length);
  admNavCount("navDash", S.dashboards.length);
  admNavCount("navAdmins", S.admins.length);
  admNavReady = loaded;
}

/* ---------------- the section bar ----------------
   A link scrolls its section to just under the bar and marks the card for a moment, so
   the eye lands on it. The two live logs ride in a column that stays on screen beside
   the teams on a wide window: for those the page moves only when they are out of view. */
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
  if(S.role !== "admin" || S.tab !== "admin" || document.hidden) return;
  admEventState();
  admClock();
  admStartTick();
  admEndTick();
  if(admNextOpen && serverNow() >= admNextOpen){ admNextOpen = 0; render(); }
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
  var m = $("cfgMsg"), b = $("cfgSave"), saved = admCfgSaved();
  // A time that was not touched goes back exactly as stored, to the millisecond.
  var startsRaw = $("cfgStarts").value, endsRaw = $("cfgEnds").value;
  var startsAt = startsRaw === saved.cfgStarts ? Number(S.config.startsAt) || 0 : admFromInput(startsRaw);
  var endsAt = endsRaw === saved.cfgEnds ? Number(S.config.endsAt) || 0 : admFromInput(endsRaw);
  if(startsAt && endsAt && endsAt <= startsAt){
    admSay(m, "err", "The end time is not after the start time. Change one of them.");
    return;
  }
  admCfgSaving = true; b.disabled = true; b.textContent = "Saving…";
  admSay(m, "", "");
  var res = null;
  try{
    res = await adminPost("/admin/config", {
      name: $("cfgName").value.trim(),
      subtitle: $("cfgSub").value.trim(),
      startsAt: startsAt,
      endsAt: endsAt,
      firstBlood: admInt($("cfgBlood").value),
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
    admSay(m, "ok", "Saved.");
    setTimeout(function(){ if(m.className === "msg ok") m.textContent = ""; }, 2000);
    render();
    pull();
    // A poll that left before the save can land after it with the old settings, and would
    // put them back in the form for a few seconds. Asking once more shortly settles it.
    setTimeout(pull, 800);
  } else {
    admSay(m, "err", !res ? NO_SERVER : "Could not save: " + (res.data.reason || ("HTTP " + res.status)));
    admCfgSync();
  }
});

/* ---- notes ---- */
function admNoteCount(){ $("noteLeft").textContent = $("noteBody").value.length + " / 280"; }
async function admPostNote(){
  var box = $("noteBody"), b = $("noteAdd"), m = $("noteMsg"), text = box.value.trim();
  if(!text || b.disabled) return;
  b.disabled = true; b.textContent = "Posting…";
  admSay(m, "", "");
  var res = null;
  try{ res = await adminPost("/admin/note/add", {body: text}); }catch(e){ res = null; }
  b.disabled = false; b.textContent = "Announce";
  if(res && res.data.ok){
    box.value = ""; admNoteCount();
    admSay(m, "ok", "Sent to every screen.");
    setTimeout(function(){ if(m.className === "msg ok") m.textContent = ""; }, 2000);
    pull();
  } else admSay(m, "err", !res ? NO_SERVER : (res.data.reason || "Could not post the note."));
}
$("noteBody").addEventListener("input", admNoteCount);
$("noteBody").addEventListener("keydown", function(e){
  // A note is one line to the server, so Enter posts it, as it adds a team in the box below.
  if(e.key === "Enter" && !e.shiftKey && !e.isComposing){ e.preventDefault(); admPostNote(); }
});
$("noteAdd").addEventListener("click", admPostNote);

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

/* ---- adding a challenge ---- */
$("nPts").addEventListener("input", function(){ if(admNew) admNew.syncDyn(); });
$("addChal").addEventListener("click", async function(){
  if(!admNew) return;
  var title = $("nTitle").value.trim(), m = $("chalMsg"), btn = $("addChal");
  var kind = admNew.kind(), points = Number($("nPts").value) || 0;
  var v = admNew.read();
  // The answers box is switched off for the two kinds that have no answer, and not sent.
  var flag = kind === "flag" ? admLines($("nFlag").value).join("\n") : "";
  var why = !title ? "Give it a title."
    : (kind === "flag" && !flag) ? ADM_NO_ANSWER
    : admNew.problem(v, points);
  if(why){ admSay(m, "err", why); if(/^(Hint|Link|Falling)/.test(why)) admNew.open(); return; }
  v.title = title;
  v.category = $("nCat").value.trim() || "Misc";
  v.points = points;
  v.description = $("nDesc").value.trim();
  v.flag = flag;
  btn.disabled = true; btn.textContent = "Saving…";
  admSay(m, "", "");
  var res = null;
  try{ res = await adminPost("/admin/challenge/add", v); }catch(e){ res = null; }
  btn.disabled = false; btn.textContent = "Add challenge";
  if(S.role !== "admin") return;   // left while it was on its way
  if(!res || !res.data.ok){
    // Nothing typed is touched: the sentence says what to change, and the button is there again.
    admSay(m, "err", !res ? NO_SERVER : (res.data.reason || ("Could not add the challenge (HTTP " + res.status + ").")));
    return;
  }
  // Category and points stay for the next one: challenges usually come in a run of one kind.
  $("nTitle").value = ""; $("nFlag").value = ""; $("nDesc").value = "";
  admNewOptions();
  admSay(m, "ok", "Added.");
  setTimeout(function(){ if(m.className === "msg ok") m.textContent = ""; }, 2500);
  await pull();
  render();
});

$("giveBtn").addEventListener("click", async function(){
  var teamId = $("giveTeam").value, chalId = $("giveChal").value;
  if(!teamId || !chalId) return;
  var res = await adminPost("/admin/solve/add", {teamId: teamId, challengeId: chalId});
  if(!res.data.ok) adminFailed("Giving the solve", res);
  pull();
});

/* ---- export and import ---- */
/* The standings as a spreadsheet file. Built here from what is on the page: the admin is
   sent every solve, so this is the true board even while it is frozen for everyone else. */
function admStamp(ms){
  var d = new Date(ms);
  function p(n){ return String(n).padStart(2, "0"); }
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
}
function admCsvCell(v){
  v = String(v == null ? "" : v);
  // A team picks its own name. One that starts like a formula must not run in a spreadsheet.
  if(/^[=+\-@\t\r]/.test(v)) v = "'" + v;
  return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}
/* points is the total, adjustments the part of it given (or, below zero, taken) by hand. */
function admScoresCsv(){
  var lines = ["rank,team,points,solves,adjustments,last solve"];
  standings().forEach(function(r){
    lines.push([r.rank, admCsvCell(r.team.name), r.points, r.solves, r.adjust || 0, r.last ? admStamp(r.last) : ""].join(","));
  });
  // The mark at the start tells a spreadsheet that the names are UTF-8.
  return "\ufeff" + lines.join("\r\n") + "\r\n";
}
$("expScores").addEventListener("click", function(){
  admSave(admFileStem() + "-scores.csv", admScoresCsv(), "text/csv;charset=utf-8");
});

var admParts = [];    // a large export comes as several files: their text, until each is saved
var admImport = null; // a picked file that is waiting for the second press: {name, body, count}
function admExportHeaders(){ return {"x-admin-key": S.code || "", "x-token": S.token || ""}; }
/* Two spaces of indent and no more: a part has to stay small enough to import again. */
function admExportText(d){ return JSON.stringify(d, null, 2) + "\n"; }
function admPartsDraw(){
  var host = $("expParts");
  host.textContent = "";
  host.hidden = !admParts.length;
  if(!admParts.length) return;
  host.appendChild(admEl("span", "", "This event is too large for one file, so it comes in " + admParts.length
    + " parts. Save each one, and import them in order, part 1 first."));
  admParts.forEach(function(p, i){
    var b = mkBtn("ghost", "Save part " + (i + 1) + " of " + admParts.length);
    b.addEventListener("click", function(){
      admSave(admFileStem() + "-challenges-part-" + (i + 1) + "-of-" + admParts.length + ".json", p, "application/json");
    });
    host.appendChild(b);
  });
}
$("expChals").addEventListener("click", async function(){
  var b = $("expChals"), m = $("ioMsg");
  b.disabled = true; b.textContent = "Exporting…";
  admSay(m, "", "");
  admParts = []; admPartsDraw();
  var texts = [], n = 0, fail = null;
  try{
    var first = await apiGet("/admin/export", admExportHeaders());
    var parts = Math.max(1, Math.round(Number(first.parts)) || 1);
    texts.push(admExportText(first)); n += (first.challenges || []).length;
    for(var k = 2; k <= parts; k++){
      var d = await apiGet("/admin/export?part=" + k, admExportHeaders());
      texts.push(admExportText(d)); n += (d.challenges || []).length;
    }
  }catch(e){ fail = e; }
  b.disabled = false; b.textContent = "Export challenges";
  if(fail){
    if(fail.status === 401){ signOut("The admin code was not accepted. Enter it again."); return; }
    admSay(m, "err", "Could not export: " + (fail.message || NO_SERVER));
    return;
  }
  if(S.role !== "admin") return;   // left while it was on its way
  var files = S.challenges.reduce(function(a, c){ return a + (c.files ? c.files.length : 0); }, 0);
  var tail = files ? " The " + (files === 1 ? "attached file is" : files + " attached files are") + " not in it." : "";
  if(texts.length === 1){
    admSave(admFileStem() + "-challenges.json", texts[0], "application/json");
    admSay(m, "ok", admCount(n, "challenge", "challenges") + " exported." + tail);
  } else {
    admParts = texts; admPartsDraw();
    admSay(m, "ok", admCount(n, "challenge", "challenges") + " in " + texts.length + " files." + tail);
  }
});

function admImportAsk(){
  var ask = $("impAsk");
  ask.hidden = !admImport;
  if(!admImport) return;
  // Counted the way the server will match them: an entry from an export carries the id of
  // its challenge and means that one. An entry without an id goes by its title, whatever
  // its capitals.
  // No prototype: ids and titles come from the file, and "constructor" is a fine title.
  var ids = Object.create(null), titles = Object.create(null), fresh = 0, same = 0;
  S.challenges.forEach(function(c){ ids[c.id] = true; titles[String(c.title || "").trim().toLowerCase()] = true; });
  admImport.body.challenges.forEach(function(c){
    var id = c && c.id != null ? String(c.id).trim() : "";
    var known = /^[A-Za-z0-9_-]{1,40}$/.test(id) ? !!ids[id]
      : !!titles[String((c && c.title) || "").trim().slice(0, 60).toLowerCase()];
    if(known) same++; else fresh++;
  });
  var n = admImport.count;
  $("impText").textContent = '"' + admImport.name + '" holds ' + admCount(n, "challenge", "challenges") + ": "
    + (!same ? (n === 1 ? "it is new." : "all new.")
      : !fresh ? (n === 1 ? "it is already here, so it is updated in place." : "all are already here, so they are updated in place.")
      : fresh + " new, and " + same + " already here. " + (same === 1 ? "That one is" : "Those " + same + " are") + " updated in place.");
  $("impGo").textContent = "Import " + admCount(n, "challenge", "challenges");
}
$("impChals").addEventListener("click", function(){ $("impFile").click(); });
$("impFile").addEventListener("change", async function(){
  var f = ($("impFile").files || [])[0], m = $("ioMsg");
  $("impFile").value = "";
  if(!f) return;
  admImport = null; admImportAsk();
  admSay(m, "", "");
  var q = '"' + f.name + '"';
  if(f.size > 6000000){ admSay(m, "err", q + " is too large to be a challenge file."); return; }
  var text = "", d = null;
  try{ text = await f.text(); }catch(e){ admSay(m, "err", q + " could not be read."); return; }
  try{ d = JSON.parse(text); }catch(e){ admSay(m, "err", q + " is not a JSON file. Export one to see the shape it needs."); return; }
  // A file is sent as it is. A bare list of challenges is taken as one too.
  var body = Array.isArray(d) ? {challenges: d} : d;
  if(!body || typeof body !== "object" || !Array.isArray(body.challenges) || !body.challenges.length){
    admSay(m, "err", q + " has no challenges in it."); return;
  }
  if(new Blob([JSON.stringify(body)]).size > 1450000){
    admSay(m, "err", q + " is too large to import in one go. Split it into smaller files."); return;
  }
  admImport = {name: f.name, body: body, count: body.challenges.length};
  admImportAsk();
  $("impGo").focus();
});
$("impNo").addEventListener("click", function(){ admImport = null; admImportAsk(); $("impChals").focus(); });
$("impGo").addEventListener("click", async function(){
  if(!admImport) return;
  var b = $("impGo"), m = $("ioMsg"), job = admImport;
  b.disabled = true; b.textContent = "Importing…";
  admSay(m, "", "");
  var res = null;
  try{ res = await adminPost("/admin/import", job.body); }catch(e){ res = null; }
  b.disabled = false;
  if(S.role !== "admin") return;
  // Either way the question is answered. After a refusal nothing was written, and the
  // sentence names the entry that is wrong, so the file can be fixed and picked again.
  admImport = null; admImportAsk();
  if(res && res.data.ok){
    admSay(m, "ok", "Added " + (Number(res.data.added) || 0) + ", updated " + (Number(res.data.updated) || 0) + ".");
    pull();
  } else {
    admSay(m, "err", !res ? NO_SERVER : "Nothing was imported. " + (res.data.reason || ("HTTP " + res.status)));
  }
});

/* ---- points by hand ---- */
async function admAdjAdd(){
  var b = $("adjAdd"), m = $("adjMsg");
  if(b.disabled) return;
  var teamId = $("adjTeam").value, n = admSigned($("adjPts").value), reason = $("adjReason").value.trim();
  var t = teamById(teamId);
  var why = !teamId ? "Add a team first."
    : !n ? "Type how many points. A minus sign takes them away, like -10."
    : !reason ? "Say what it is for. Teams and the projector read the reason."
    : "";
  if(why){ admSay(m, "err", why); (!teamId ? $("adjTeam") : !n ? $("adjPts") : $("adjReason")).focus(); return; }
  b.disabled = true; b.dataset.busy = "1"; b.textContent = "Saving…";
  admSay(m, "", "");
  var res = null;
  try{ res = await adminPost("/admin/adjust/add", {teamId: teamId, points: n, reason: reason}); }catch(e){ res = null; }
  delete b.dataset.busy;
  if(S.role !== "admin") return;
  if(res && res.data.ok){
    $("adjPts").value = ""; $("adjReason").value = "";
    var name = t ? t.name : "the team";
    admSay(m, "ok", n > 0 ? "Gave " + name + " " + nPoints(n) + "." : "Took " + nPoints(-n) + " from " + name + ".");
    setTimeout(function(){ if(m.className === "msg ok") m.textContent = ""; }, 3000);
    admAdjSync();
    pull();
  } else {
    // Refused: the server's sentence, and the number and reason stay as typed.
    admAdjSync();
    admSay(m, "err", !res ? NO_SERVER : (res.data.reason || ("Could not save (HTTP " + res.status + ").")));
  }
}
$("adjAdd").addEventListener("click", admAdjAdd);
["adjPts", "adjReason"].forEach(function(id){
  $(id).addEventListener("input", admAdjSync);
  $(id).addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); admAdjAdd(); } });
});

/* Reset the event: a super admin, the master key and RESET typed, then a second click. The
   server checks all of it again. The key is never kept: the box empties after every try. */
function admResetSync(){
  $("resetBtn").disabled = !$("resetKey").value || $("resetType").value.trim().toUpperCase() !== "RESET";
}
["input", "change"].forEach(function(ev){
  $("resetKey").addEventListener(ev, admResetSync);
  $("resetType").addEventListener(ev, admResetSync);
});
armed($("resetBtn"), "Reset the event", "Really reset for everyone?", async function(){
  var m = $("resetMsg"), res = null;
  var key = $("resetKey").value;
  $("resetKey").value = "";
  try{ res = await adminPost("/admin/reset", {confirm: $("resetType").value.trim(), master: key}); }catch(e){ res = null; }
  key = "";
  if(res && res.data.ok){
    $("resetType").value = "";
    admSay(m, "ok", "The event is reset and on hold. Set the end time if you want one, then press START.");
    setTimeout(function(){ if(m.className === "msg ok") m.textContent = ""; }, 4000);
    await pull();
  } else admSay(m, "err", !res ? NO_SERVER : (res.data.reason || "Could not reset."));
  setTimeout(admResetSync, 0);   // after armed() hands the button back: off again until a key is typed
});

/* Sign everyone out: a super admin, LOGOUT typed, then a second click. Every other device
   goes to the thank-you screen; this one is handed a fresh token and stays in. */
function admKickSync(){ $("kickBtn").disabled = $("kickType").value.trim().toUpperCase() !== "LOGOUT"; }
["input", "change"].forEach(function(ev){ $("kickType").addEventListener(ev, admKickSync); });
armed($("kickBtn"), "Sign everyone out", "Really sign everyone out?", async function(){
  var m = $("kickMsg"), res = null;
  S.kicking = true;
  try{ res = await adminPost("/admin/kick", {confirm: $("kickType").value.trim()}); }catch(e){ res = null; }
  if(res && res.data.ok && res.data.token){ S.token = String(res.data.token); saveSession(); }
  S.kicking = false;
  if(res && res.data.ok){
    $("kickType").value = "";
    admSay(m, "ok", "Everyone else is signed out. They see the thank-you screen and can come back in with their code.");
    setTimeout(function(){ if(m.className === "msg ok") m.textContent = ""; }, 8000);
    await pull();
  } else if(S.role === "admin") admSay(m, "err", !res ? NO_SERVER : (res.data.reason || "Could not sign everyone out."));
  setTimeout(admKickSync, 0);
});

/* The full game log, as the server keeps it: one JSON file with everything, or the timeline
   alone as a spreadsheet. Any admin. */
async function admResults(){
  var m = $("logMsg");
  admSay(m, "", "Getting the log…");
  try{ return await apiGet("/admin/results", admExportHeaders()); }
  catch(e){
    if(e.status === 401){ if(wasSignedOut(e.message)) thanksOut(); else signOut("The admin code was not accepted. Enter it again."); return null; }
    admSay(m, "err", "Could not get the log: " + (e.message || NO_SERVER));
    return null;
  }
}
function admLogStem(){ return admFileStem() + "-game-log-" + admStamp(Date.now()).replace(/[: ]/g, "-"); }
$("logJson").addEventListener("click", async function(){
  var b = $("logJson"); b.disabled = true;
  var d = await admResults();
  b.disabled = false;
  if(!d || S.role !== "admin") return;
  admSave(admLogStem() + ".json", JSON.stringify(d, null, 2) + "\n", "application/json");
  admSay($("logMsg"), "ok", "Saved: " + (d.standings || []).length + " teams, " + (d.timeline || []).length + " things that happened.");
});
$("logCsv").addEventListener("click", async function(){
  var b = $("logCsv"); b.disabled = true;
  var d = await admResults();
  b.disabled = false;
  if(!d || S.role !== "admin") return;
  var lines = ["time,what,team,challenge,points,detail"];
  (d.timeline || []).forEach(function(x){
    lines.push([x.at ? admStamp(x.at) : "", admCsvCell(x.type), admCsvCell(x.team), admCsvCell(x.challenge), admCsvCell(x.points), admCsvCell(x.detail)].join(","));
  });
  lines.push("");
  lines.push("final rank,team,points,solves,wrong guesses,hints opened,points by hand,last solve");
  (d.standings || []).forEach(function(r){
    lines.push([r.rank, admCsvCell(r.team), r.points, r.solves, r.wrongGuesses, r.hintsOpened, r.pointsByHand, r.lastSolveAt ? admStamp(r.lastSolveAt) : ""].join(","));
  });
  admSave(admLogStem() + ".csv", "\ufeff" + lines.join("\r\n") + "\r\n", "text/csv;charset=utf-8");
  admSay($("logMsg"), "ok", "Saved: " + (d.timeline || []).length + " things that happened, then the final standings.");
});

/* ---------------- the clock ----------------
   Start now (only while everyone is still on the countdown), and move the end time by a few
   minutes either way. Each one is a single write; every screen's countdown picks it up on
   its next poll. Taking time away never sets the end in the past: at most it ends now. */
function admClock(){
  var c = S.config, now = serverNow(), big = $("clkBig"), note = $("clkNote");
  var waiting = !!(S.loaded && c.startsAt && now < c.startsAt);
  var text, sub;
  if(!S.loaded){ text = "…"; sub = ""; }
  else if(c.ended){ text = "Ended"; sub = "The event was ended by two admins. See End the event below."; }
  else if(!c.endsAt){ text = "No end time"; sub = "Add minutes to start a countdown from now, or set Ends at above."; }
  else if(now >= c.endsAt){ text = "Time is up"; sub = "Ended " + admWhen(c.endsAt) + ". Add minutes to reopen the clock."; }
  else { text = fmtLeft(c.endsAt - now) + " left"; sub = "Ends " + admWhen(c.endsAt) + (waiting ? " · starts in " + fmtLeft(c.startsAt - now) : ""); }
  if(big.textContent !== text) big.textContent = text;
  big.classList.toggle("soon", !!(S.loaded && c.endsAt && !c.ended && now < c.endsAt && c.endsAt - now < 300000));
  if(note.textContent !== sub) note.textContent = sub;
  var noEnd = !c.endsAt || !!c.ended;
  Array.prototype.forEach.call(document.querySelectorAll("#adm-clock .clk-b.is-minus"), function(b){ b.disabled = noEnd || admClockBusy; });
  Array.prototype.forEach.call(document.querySelectorAll("#adm-clock .clk-b.is-plus"), function(b){ b.disabled = !!c.ended || admClockBusy; });
  $("clkAdd").disabled = !!c.ended || admClockBusy;
  $("clkSub").disabled = noEnd || admClockBusy;
}
var admClockBusy = false;
async function admShift(minutes){
  var m = $("clkMsg");
  if(admClockBusy || !minutes) return;
  admClockBusy = true; admClock();
  admSay(m, "", "");
  var res = null;
  try{ res = await adminPost("/admin/time", {op: "shift", minutes: minutes}); }catch(e){ res = null; }
  admClockBusy = false;
  if(res && res.data.ok){
    var ends = res.data.config && res.data.config.endsAt;
    admSay(m, "ok", (minutes > 0 ? "+" : "−") + Math.abs(minutes) + " min. Now ends " + (ends ? fmtTime(ends) : "now") + ".");
    clearTimeout(admShift.t);
    admShift.t = setTimeout(function(){ if(m.className === "msg ok") m.textContent = ""; }, 4000);
    await pull();
  } else admSay(m, "err", !res ? NO_SERVER : (res.data.reason || "Could not move the clock."));
  admClock();
}
Array.prototype.forEach.call(document.querySelectorAll("#adm-clock .clk-b"), function(b){
  b.addEventListener("click", function(){ admShift(Number(b.dataset.min) || 0); });
});
function admCustomMinutes(){
  var v = Math.round(Number($("clkMin").value));
  if(!v || v < 1){ admSay($("clkMsg"), "err", "Type how many minutes first."); $("clkMin").focus(); return 0; }
  return Math.min(v, 1440);
}
$("clkAdd").addEventListener("click", function(){ var v = admCustomMinutes(); if(v) admShift(v).then(function(){ $("clkMin").value = ""; }); });
$("clkSub").addEventListener("click", function(){ var v = admCustomMinutes(); if(v) admShift(-v).then(function(){ $("clkMin").value = ""; }); });
$("clkMin").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $("clkAdd").click(); } });
/* ---------------- starting the event ----------------
   Like the end, one admin cannot do it alone: an admin asks, a DIFFERENT admin confirms on
   their own device within ten minutes. A super admin can start it alone. Either way it can
   start with a countdown that every team and dashboard sees full screen (countdown.js). On
   hold, every team waits on a waiting screen until START. */
var stDelay = 60, stBusy = false;
function stDelayText(sec){
  sec = Number(sec) || 0;
  if(!sec) return "right away";
  if(sec < 60) return "with a " + sec + " second countdown";
  var m = Math.round(sec / 60);
  return "with a " + m + " minute countdown";
}
function admStartPhase(){
  var c = S.config, now = serverNow();
  if(c.ended) return "ended";
  if(c.endsAt && now >= c.endsAt) return "timeup";   // over wins: no hold or start until minutes are added
  if(c.waiting) return "held";
  if(c.startsAt && c.startsAt > now) return "counting";
  return "live";
}
function admStartChips(){
  Array.prototype.forEach.call(document.querySelectorAll("#adm-start .st-chip"), function(b){
    var on = Number(b.dataset.delay) === stDelay && !$("stCustom").value;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", on ? "true" : "false");
  });
}
function admStartSync(){
  var superish = S.level === "owner" || S.level === "super";
  $("stGo").disabled = stBusy || !$("stSure").checked;
  $("stGoSub").textContent = stDelayText(stDelay);
  $("stGo").querySelector(".st-start-k").textContent = superish ? "Start" : "Ask to start";
  $("stGoNote").textContent = superish
    ? "As a super admin you can start it alone. A second click makes sure."
    : "A different admin confirms it on their own device, within 10 minutes.";
  $("stHold").disabled = stBusy || $("stHoldType").value.trim().toUpperCase() !== "HOLD";
}
function admStartTick(){
  var c = S.config, now = serverNow(), phase = admStartPhase();
  if(phase === "counting") $("stBig").textContent = fmtLeft(c.startsAt - now);
  var r = S.startReq, t = $("stAsk").querySelector(".end-left");
  if(r && t) t.textContent = fmtLeft(Math.max(0, r.exp - now));
  // The countdown reaching zero turns the card over to "live" by itself.
  if($("adm-start").dataset.phase !== phase) admStartCard();
}
function admStartCard(){
  var c = S.config, phase = admStartPhase(), r = S.startReq, card = $("adm-start");
  card.dataset.phase = phase;
  var led = {ended:"danger", timeup:"danger", held:"amber", counting:"cyan", live:"signal"}[phase];
  $("stLed").className = "led " + led;
  $("navStartLed").className = "led " + led;
  var pill = $("stPill");
  pill.className = "pill " + ({ended:"closed", timeup:"closed", held:"frozen", counting:"soon", live:"live"}[phase]);
  pill.textContent = {ended:"Ended", timeup:"Time is up", held:"On hold", counting:"Counting down", live:"Live"}[phase];
  var lead = "";
  if(phase === "ended") lead = "The event has ended. See End the event below.";
  else if(phase === "timeup") lead = "Time ran out at " + admWhen(c.endsAt) + ". Every team sees the event as over. Add minutes on the clock above to keep going; then you can hold or start it again.";
  else if(phase === "held") lead = "Every team is on a waiting screen. Pick a countdown and press Start.";
  else if(phase === "counting") lead = "Every team and dashboard sees the countdown full screen. The challenges appear at zero.";
  else lead = "The event is live" + (c.startsAt ? " since " + admWhen(c.startsAt) : "") + ".";
  $("stLead").textContent = lead;

  var asking = phase === "held" && !!r;
  $("stSetup").hidden = phase !== "held" || (asking && r.mine) || (asking && !r.mine && !(S.level === "owner" || S.level === "super"));
  $("stCounting").hidden = phase !== "counting";
  $("stLive").hidden = phase !== "live";
  var st = $("stAsk");
  var key = asking ? (r.mine ? "m" : "o") + r.name + r.at + r.delay : "";
  if(st.dataset.k !== key){
    st.dataset.k = key;
    st.textContent = "";
    if(asking){
      if(r.mine){
        st.appendChild(admEl("b", "", "You asked to start " + stDelayText(r.delay) + "."));
        st.appendChild(document.createTextNode(" Waiting for a different admin to confirm it on their own device. The ask runs out in "));
      } else {
        st.appendChild(admEl("b", "", r.name + " asked to start " + stDelayText(r.delay) + "."));
        st.appendChild(document.createTextNode(" Confirm it to start for everyone, or turn it down. It runs out in "));
      }
      st.appendChild(admEl("span", "end-left", fmtLeft(Math.max(0, r.exp - serverNow()))));
      st.appendChild(document.createTextNode("."));
    }
  }
  st.hidden = !asking;
  st.className = "end-status" + (asking && !r.mine ? " is-urgent" : "");
  $("stAskActs").hidden = !asking;
  $("stConfirm").hidden = !asking || r.mine;
  $("stCancelAsk").textContent = asking && r.mine ? "Cancel the ask" : "Turn it down";
  admStartChips();
  admStartSync();
  if(phase === "counting") $("stBig").textContent = fmtLeft(c.startsAt - serverNow());
}
async function admStartSend(path, body, okText){
  stBusy = true; admStartSync();
  var m = $("stMsg"), res = null;
  admSay(m, "", "");
  try{ res = await adminPost(path, body || {}); }catch(e){ res = null; }
  stBusy = false;
  if(res && res.data.ok){
    if(okText){ admSay(m, "ok", okText); setTimeout(function(){ if(m.className === "msg ok") m.textContent = ""; }, 4000); }
    $("stSure").checked = false;
  } else admSay(m, "err", !res ? NO_SERVER : (res.data.reason || "That did not go through."));
  await pull();
  admStartCard();
  return !!(res && res.data.ok);
}
Array.prototype.forEach.call(document.querySelectorAll("#adm-start .st-chip"), function(b){
  b.addEventListener("click", function(){ stDelay = Number(b.dataset.delay) || 0; $("stCustom").value = ""; admStartChips(); admStartSync(); });
});
$("stCustom").addEventListener("input", function(){
  var v = Math.round(Number($("stCustom").value));
  if(v >= 1) stDelay = Math.min(60, v) * 60;
  admStartChips(); admStartSync();
});
["input", "change"].forEach(function(ev){
  $("stSure").addEventListener(ev, admStartSync);
  $("stHoldType").addEventListener(ev, admStartSync);
});
$("stGo").addEventListener("click", function(e){
  var b = $("stGo"), superish = S.level === "owner" || S.level === "super";
  if(b.disabled) return;
  if(!superish){ admStartSend("/admin/start/request", {delay: stDelay}, "Asked. A different admin confirms it now."); return; }
  // A super admin starts it alone: a second click within a few seconds makes sure.
  if(b.dataset.armed !== "1"){
    b.dataset.armed = "1";
    b.querySelector(".st-start-k").textContent = "Really start?";
    clearTimeout(b.armTimer);
    b.armTimer = setTimeout(function(){ b.dataset.armed = "0"; admStartSync(); }, 3500);
    return;
  }
  b.dataset.armed = "0";
  admStartSend("/admin/start/now", {delay: stDelay}, stDelay ? "Counting down on every screen." : "Started. Every team has the challenges.");
});
armed($("stConfirm"), "Confirm the start", "Really start for everyone?", async function(){
  await admStartSend("/admin/start/confirm", {}, "Confirmed.");
});
$("stCancelAsk").addEventListener("click", function(){ admStartSend("/admin/start/cancel", {}, ""); });
armed($("stStop"), "Stop the countdown", "Stop it and go back on hold?", async function(){
  await admStartSend("/admin/start/cancel", {}, "Stopped. Back on hold.");
});
armed($("stHold"), "Put on hold until START", "Really hide the challenges from everyone?", async function(){
  var ok = await admStartSend("/admin/start/hold", {confirm: $("stHoldType").value.trim()}, "On hold. Every team is waiting for START.");
  if(ok) $("stHoldType").value = "";
  setTimeout(admStartSync, 0);
});

/* ---------------- ending the event ----------------
   Two different admins, and every step on purpose: tick the box, type END, then press and
   hold for three seconds. The first admin's hold asks; a second admin, on their own device,
   does the same to confirm. The server checks that the two are different and that the ask
   is less than ten minutes old. Then every team and dashboard screen turns to the podium. */
var END_HOLD_MS = 3000;
var endHolding = null, endBusy = false;
function admEndPhase(){
  if(S.config.ended) return "done";
  if(S.endReq && S.endReq.mine) return "waiting";
  if(S.endReq) return "confirm";
  return "ask";
}
function admEndSync(){
  var phase = admEndPhase();
  var typed = $("endType").value.trim().toUpperCase() === "END";
  var ready = (phase === "ask" || phase === "confirm") && $("endSure").checked && typed && !endBusy && S.loaded;
  $("endHold").disabled = !ready;
  $("endHold").classList.toggle("is-ready", ready);
  $("undoBtn").disabled = $("undoType").value.trim().toUpperCase() !== "REOPEN" || endBusy;
}
function admEndTick(){
  var st = $("endStatus"), r = S.endReq, phase = admEndPhase();
  if(phase !== "waiting" && phase !== "confirm") return;
  var left = r ? Math.max(0, r.exp - serverNow()) : 0;
  var t = st.querySelector(".end-left");
  if(t) t.textContent = left ? fmtLeft(left) : "now";
}
function admEndCard(){
  var phase = admEndPhase(), r = S.endReq, c = S.config;
  var card = $("adm-end");
  card.dataset.phase = phase;
  var led = $("navEndLed");
  led.className = "led" + (phase === "confirm" ? " amber" : phase === "waiting" ? " cyan" : phase === "done" ? " danger" : "");
  // The steps: what is done, what is next.
  var at = {ask:1, waiting:2, confirm:2, done:4}[phase];
  [1, 2, 3].forEach(function(n){
    var li = $("endStep" + n);
    li.classList.toggle("is-done", n < at);
    li.classList.toggle("is-now", n === at);
  });
  var st = $("endStatus");
  var key = phase + "|" + (r ? r.name + ":" + r.at : "") + "|" + (c.endedAt || 0);
  if(st.dataset.k !== key){
    st.dataset.k = key;
    st.textContent = "";
    if(phase === "waiting"){
      st.appendChild(admEl("b", "", "You asked to end the event at " + fmtTime(r.at) + "."));
      st.appendChild(document.createTextNode(" Waiting for a different admin to confirm it on their own device. The request runs out in "));
      st.appendChild(admEl("span", "end-left", fmtLeft(r.exp - serverNow())));
      st.appendChild(document.createTextNode("."));
    } else if(phase === "confirm"){
      st.appendChild(admEl("b", "", r.name + " asked to end the event at " + fmtTime(r.at) + "."));
      st.appendChild(document.createTextNode(" As the second admin, confirm below, or cancel it. It runs out in "));
      st.appendChild(admEl("span", "end-left", fmtLeft(r.exp - serverNow())));
      st.appendChild(document.createTextNode("."));
    }
  }
  st.hidden = !(phase === "waiting" || phase === "confirm");
  st.className = "end-status" + (phase === "confirm" ? " is-urgent" : "");
  $("endForm").hidden = !(phase === "ask" || phase === "confirm");
  $("endWait").hidden = !(phase === "waiting" || phase === "confirm");
  $("endDone").hidden = phase !== "done";
  var canMaster = S.level === "owner" || S.level === "super";
  $("endMaster").hidden = !canMaster || phase === "done";
  $("resetAct").hidden = !canMaster;
  $("resetOnlySuper").hidden = canMaster || !S.loaded;
  $("kickAct").hidden = !canMaster;
  $("kickOnlySuper").hidden = canMaster || !S.loaded;
  $("endSureLabel").textContent = phase === "confirm" ? "I am the second admin, and I am sure. Every team stops scoring." : "I am sure. Every team stops scoring.";
  $("endTypeLabel").textContent = phase === "confirm" ? "Type END to confirm" : "Type END to ask";
  if(!endHolding) $("endHoldText").textContent = phase === "confirm" ? "Hold to end the event" : "Hold to ask for the end";
  $("endCancel").textContent = phase === "confirm" ? "Turn it down" : "Cancel the request";
  if(phase === "done"){
    var by = c.endedBy && c.endedBy.length ? ", by " + c.endedBy.join(" and ") : "";
    $("endDoneText").textContent = "The event ended at " + (c.endedAt ? fmtTime(c.endedAt) : "?") + by + ". Every team and dashboard screen shows the final podium.";
  }
  admEndSync();
}
async function admEndSend(path, body, msgEl){
  endBusy = true; admEndSync();
  admSay(msgEl, "", "");
  var res = null;
  try{ res = await adminPost(path, body); }catch(e){ res = null; }
  endBusy = false;
  if(!res || !res.data.ok) admSay(msgEl, "err", !res ? NO_SERVER : (res.data.reason || "That did not go through."));
  await pull();
  admEndSync();
  return !!(res && res.data.ok);
}
function endHoldStart(e){
  var b = $("endHold");
  if(b.disabled || endHolding) return;
  if(e && e.type === "pointerdown"){ try{ b.setPointerCapture(e.pointerId); }catch(err){} }
  b.classList.add("holding");
  var phase = admEndPhase();
  $("endHoldText").textContent = "Keep holding…";
  endHolding = setTimeout(async function(){
    endHolding = null;
    b.classList.remove("holding");
    b.classList.add("fired");
    setTimeout(function(){ b.classList.remove("fired"); }, 600);
    var ok = await admEndSend(phase === "confirm" ? "/admin/end/confirm" : "/admin/end/request", {confirm: $("endType").value.trim()}, $("endMsg"));
    if(ok){ $("endType").value = ""; $("endSure").checked = false; }
    render();
  }, END_HOLD_MS);
}
function endHoldStop(){
  if(!endHolding) return;
  clearTimeout(endHolding); endHolding = null;
  var b = $("endHold");
  b.classList.remove("holding");
  $("endHoldText").textContent = "Let go too soon. Hold for 3 seconds.";
  setTimeout(function(){ if(!endHolding) admEndCard(); }, 1600);
}
(function(){
  var b = $("endHold");
  b.addEventListener("pointerdown", endHoldStart);
  ["pointerup", "pointercancel", "lostpointercapture"].forEach(function(ev){ b.addEventListener(ev, endHoldStop); });
  b.addEventListener("keydown", function(e){
    if((e.key === " " || e.key === "Enter") && !e.repeat){ e.preventDefault(); endHoldStart(e); }
  });
  b.addEventListener("keyup", function(e){ if(e.key === " " || e.key === "Enter") endHoldStop(); });
  b.addEventListener("blur", endHoldStop);
  b.addEventListener("contextmenu", function(e){ e.preventDefault(); });   // a long press on a phone
  b.addEventListener("click", function(e){ e.preventDefault(); });
  ["input", "change"].forEach(function(ev){
    $("endSure").addEventListener(ev, admEndSync);
    $("endType").addEventListener(ev, admEndSync);
    $("undoType").addEventListener(ev, admEndSync);
  });
})();
$("endCancel").addEventListener("click", async function(){
  await admEndSend("/admin/end/cancel", {}, $("endMsg"));
  render();
});
$("endShow").addEventListener("click", function(){ setTab("board"); window.scrollTo(0, 0); });
/* A super admin ending it alone: the master key in place of a second admin. */
function admForceSync(){
  $("endForce").disabled = endBusy || !$("endMasterKey").value || $("endMasterType").value.trim().toUpperCase() !== "END";
}
["input", "change"].forEach(function(ev){
  $("endMasterKey").addEventListener(ev, admForceSync);
  $("endMasterType").addEventListener(ev, admForceSync);
});
armed($("endForce"), "End now with the master key", "Really end it for everyone?", async function(){
  var key = $("endMasterKey").value;
  $("endMasterKey").value = "";
  var ok = await admEndSend("/admin/end/force", {confirm: $("endMasterType").value.trim(), master: key}, $("endForceMsg"));
  key = "";
  if(ok) $("endMasterType").value = "";
  setTimeout(admForceSync, 0);   // after armed() hands the button back: off again until a key is typed
  render();
});
armed($("undoBtn"), "Undo the end", "Reopen for everyone?", async function(){
  var ok = await admEndSend("/admin/end/undo", {confirm: $("undoType").value.trim()}, $("undoMsg"));
  if(ok) $("undoType").value = "";
  render();
});

/* ---------------- leaving ----------------
   Leaving has to empty the page: no flag, hint, note or written answer may stay behind in
   a part of it that is merely hidden. signOut() in core.js empties the parts it knows
   about. The parts this file has added since are emptied here, just before it runs. */
function admWipe(){
  admGuidesWipe();
  admEds = {}; admParts = []; admImport = null;
  admSeenSolves = admSeenTries = admSeenHints = admSeenAdj = admAnsSeen = null; admNextOpen = 0; admMoreOpen = false;
  admAnsMsg = {}; admAnsFull = {}; admAnsOpen = {}; admAnsBusy = {}; admAnsNewer = {};
  ["noteList","unlockList","expParts","impText","ioMsg","chalMsg","noteMsg","cfgMsg","noteCount","unlockNote",
   "answerList","answerDone","answerNote","adjList","adjNote","adjMsg","adjTeam"].forEach(function(id){ $(id).textContent = ""; });
  ["noteBody","cfgStarts","cfgBlood","adjPts","adjReason"].forEach(function(id){ $(id).value = ""; });
  $("nFlag").disabled = false; admAnswerHelp($("nFlagNote"));
  $("impAsk").hidden = true; $("expParts").hidden = true;
  $("adm-answers").hidden = true; $("navAnswersLink").hidden = true; $("answerMarked").hidden = true;
  $("nMore").textContent = ""; admNew = null;
  admNoteCount(); admAdjSync();
  ["clkMin","endType","undoType","endMasterKey","endMasterType","resetKey","resetType","stCustom","stHoldType","kickType"].forEach(function(id){ $(id).value = ""; });
  $("stSure").checked = false;
  $("endSure").checked = false;
  ["clkMsg","endMsg","undoMsg","endStatus"].forEach(function(id){ $(id).textContent = ""; });
  admEndSync();
}
var admCoreSignOut = signOut;
signOut = function(why){
  try{ admWipe(); }catch(e){}
  admCoreSignOut(why);
};
