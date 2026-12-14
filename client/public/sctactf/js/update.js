"use strict";

/* SCTA CTF · a new version goes live without anyone losing their place.

   Every published copy of this page carries its version in <html data-build> (stamped by
   script/stampCtfVersion.ts), and /sctactf/version.json says which version is live now.
   An open page checks that small file every half minute; it is a static file, so the
   check costs no database reads. When the two differ:

     1. a full-screen "Updating" panel counts down from ten (or "Update now"),
     2. the page waits for any flag or save that is still on its way,
     3. it writes down where everyone was: the tab, the category, open editors, anything
        half typed, the scroll position, projector and full screen,
     4. reloads, and puts all of that back.

   A tab nobody is looking at skips the countdown and refreshes straight away. Browsers do
   not let a page go full screen by itself, so a dashboard that was full screen shows a
   bar asking for one click to go back. In the local harness the page is "dev" and never
   checks. Built with createElement and textContent only, like every other view. */

var BUILD = document.documentElement.getAttribute("data-build") || "dev";
var SS_RESUME = "sctactf.resume.v1";
var UPDATE_SECONDS = 10;
var UPDATE_EVERY_MS = 30000;
var upd = {on:false, left:0, timer:null, target:"", resume:null, resumeRenders:0, quietUntil:0};

async function checkForUpdate(){
  if(BUILD === "dev" || upd.on || Date.now() < upd.quietUntil) return;
  var d = null;
  try{
    // A fresh address each time, so no cache between here and the site can answer for it.
    var r = await fetch("/sctactf/version.json?t=" + Date.now(), {cache:"no-store", credentials:"same-origin"});
    if(r.ok) d = await r.json();
  }catch(e){ d = null; }
  var v = d && typeof d.v === "string" ? d.v : "";
  if(!v || v === BUILD || !/^[a-z0-9]{6,64}$/i.test(v)) return;
  upd.target = v;
  // Nobody is looking: no countdown to watch, so straight to the new version.
  if(document.hidden) doUpdate();
  else startUpdate();
}

function startUpdate(){
  if(upd.on) return;
  upd.on = true;
  upd.left = UPDATE_SECONDS;
  if(typeof hideAnnounce === "function") hideAnnounce();
  var ov = $("updating");
  ov.hidden = false;
  void ov.offsetWidth;   // let the browser see it unhidden before the fade starts
  ov.classList.add("show");
  paintUpdate();
  try{ $("updNow").focus({preventScroll:true}); }catch(e){}
  upd.timer = setInterval(function(){
    upd.left--;
    paintUpdate();
    if(upd.left <= 0){ clearInterval(upd.timer); upd.timer = null; doUpdate(); }
  }, 1000);
}
function paintUpdate(){
  var n = Math.max(0, upd.left);
  $("updNum").textContent = String(n);
  // The ring empties as the seconds run out.
  var arc = $("updArc"), full = 2 * Math.PI * 52;
  arc.style.strokeDasharray = full.toFixed(1);
  arc.style.strokeDashoffset = (full * (1 - n / UPDATE_SECONDS)).toFixed(1);
}

var updating = false;
async function doUpdate(){
  if(updating) return;
  updating = true;
  if(upd.timer){ clearInterval(upd.timer); upd.timer = null; }
  $("updNum").textContent = "";
  $("updTitle").textContent = "Updating…";
  // A flag, an answer or a save that is still on its way is let land first (up to 8 seconds).
  var t0 = Date.now();
  while(typeof inflight === "number" && inflight > 0 && Date.now() - t0 < 8000){
    await new Promise(function(done){ setTimeout(done, 150); });
  }
  saveResume();
  location.reload();
}

/* ---------------- what is kept across the reload ---------------- */
function saveResume(){
  if(!S.role) return;   // the code box: nothing to keep, and the code is not written down
  var drafts = {};
  try{ drafts = snapshotDrafts(); }catch(e){ drafts = {}; }
  if(typeof playKept === "object"){
    Object.keys(playKept).forEach(function(id){ if(!drafts[id]) drafts[id] = {v: playKept[id], all:false}; });
  }
  if(S.role === "admin") saveAdminForms(drafts);
  var r = {
    at: Date.now(), from: BUILD, target: upd.target, role: S.role, tab: S.tab, playCat: S.playCat,
    open: S.open || {}, drafts: drafts, y: Math.round(window.scrollY || 0), seenNote: S.seenNote,
    fs: !!document.fullscreenElement, proj: document.body.classList.contains("projector")
  };
  try{ sessionStorage.setItem(SS_RESUME, JSON.stringify(r)); }catch(e){}
}

/* The organizer's own forms (event settings, the announcement box, a new challenge, a new
   team, a score to adjust...) live in the page's markup, not in the drafts a redraw keeps,
   so they are read here one by one. A field is kept only when it holds something other than
   what the page starts with. The event settings are kept only while they have unsaved
   changes; otherwise they come fresh from the server. The END and REOPEN confirmations are
   never carried over: those have to be done again on purpose. */
var UPDATE_NEVER_KEEP = {endType:1, endSure:1, undoType:1, clkMin:1, endMasterType:1, endMasterKey:1, resetKey:1, resetType:1, stSure:1, stHoldType:1, kickType:1};
function saveAdminForms(drafts){
  var cfg = typeof ADM_CFG !== "undefined" ? ADM_CFG : [];
  var cfgOpen = typeof cfgDirty !== "undefined" && cfgDirty;
  document.querySelectorAll("#view-admin input[id], #view-admin textarea[id], #view-admin select[id]").forEach(function(el){
    if(UPDATE_NEVER_KEEP[el.id] || drafts[el.id] || el.type === "file" || el.type === "password") return;
    var isCfg = cfg.indexOf(el.id) >= 0;
    if(isCfg && !cfgOpen) return;
    var v, changed;
    if(el.type === "checkbox"){ v = el.checked; changed = isCfg || el.checked !== el.defaultChecked; }
    else if(el.tagName === "SELECT"){ v = el.value; changed = isCfg || el.selectedIndex > 0; }
    else { v = el.value; changed = isCfg || (v !== "" && v !== el.defaultValue); }
    if(changed) drafts[el.id] = {v: v, all: true, form: true};
  });
}

/* Called once at start, after the device's code is read back (main.js). */
function resumeAfterUpdate(){
  var r = null;
  try{
    r = JSON.parse(sessionStorage.getItem(SS_RESUME) || "null");
    sessionStorage.removeItem(SS_RESUME);
  }catch(e){ r = null; }
  if(!r || typeof r !== "object" || !r.at || Date.now() - r.at > 2 * 60000) return;
  // Still the old version after the reload (a cache somewhere is behind): do not loop.
  // Try again in five minutes.
  if(r.target && BUILD !== r.target) upd.quietUntil = Date.now() + 5 * 60000;
  if(r.role !== S.role) return;
  if(typeof r.tab === "string") S.tab = r.tab;
  if(typeof r.playCat === "string") S.playCat = r.playCat;
  if(r.open && typeof r.open === "object") S.open = r.open;
  if(typeof r.seenNote === "number") S.seenNote = r.seenNote;
  var drafts = r.drafts && typeof r.drafts === "object" ? r.drafts : {};
  // Flags and answers go through the play tab's own keeper, so one in a tab that is not
  // open comes back when that tab is.
  if(typeof playKept === "object"){
    Object.keys(drafts).forEach(function(id){
      if(/^flag-/.test(id) && drafts[id] && typeof drafts[id].v === "string"){ playKept[id] = drafts[id].v; delete drafts[id]; }
    });
  }
  upd.resume = {drafts: drafts, y: Number(r.y) || 0, scrolled: false};
  if(r.proj){ document.body.classList.add("projector"); $("projBtn").textContent = "Exit projector"; }
  if(r.fs) offerFullscreen();
  if(r.from && r.from !== BUILD) showUpdated();
}

/* After each draw (main.js): put back what was typed, once its field exists, and the scroll
   position once the page has its content. Gives up after a few draws. */
function applyResume(){
  var res = upd.resume;
  if(!res) return;
  Object.keys(res.drafts).forEach(function(id){
    var el = document.getElementById(id), d = res.drafts[id];
    if(!el || !d) return;
    // The organizer's forms wait for the first full board, so the server's settings are in
    // place before what was being typed over them goes back.
    if(d.form){
      if(!S.loaded) return;
      if(el.type === "checkbox") el.checked = !!d.v; else el.value = d.v;
      el.dispatchEvent(new Event("input", {bubbles:true}));
      el.dispatchEvent(new Event("change", {bubbles:true}));
      delete res.drafts[id];
      return;
    }
    if(el.type === "checkbox") el.checked = !!d.v;
    else if(!el.value){
      el.value = d.v;
      if(el.tagName === "TEXTAREA") el.dispatchEvent(new Event("input"));
    }
    delete res.drafts[id];
  });
  if(S.loaded && !res.scrolled){
    res.scrolled = true;
    var y = res.y;
    requestAnimationFrame(function(){ window.scrollTo(0, y); });
  }
  if(S.loaded) upd.resumeRenders++;
  if(upd.resumeRenders >= 4) upd.resume = null;
}

function showUpdated(){
  var t = $("updToast");
  t.hidden = false;
  void t.offsetWidth;
  t.classList.add("show");
  setTimeout(function(){
    t.classList.remove("show");
    setTimeout(function(){ t.hidden = true; }, 400);
  }, 3500);
}

/* A page cannot put itself back in full screen; one click from anyone in the room does. */
function offerFullscreen(){
  var b = $("fsBack");
  b.hidden = false;
  function back(){
    document.removeEventListener("pointerdown", back, true);
    document.removeEventListener("keydown", back, true);
    b.hidden = true;
    try{ document.documentElement.requestFullscreen(); }catch(e){}
  }
  document.addEventListener("pointerdown", back, true);
  document.addEventListener("keydown", back, true);
}

$("updNow").addEventListener("click", function(){ doUpdate(); });
document.addEventListener("visibilitychange", function(){
  if(!document.hidden) checkForUpdate();
  else if(upd.on && !updating) doUpdate();   // the countdown was running and they looked away
});
setInterval(checkForUpdate, UPDATE_EVERY_MS);
