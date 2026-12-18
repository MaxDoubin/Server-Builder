"use strict";

/* SCTA CTF · which screen is showing, the code box, leaving, polling. Loaded last. */

/* ---------------- render ---------------- */
function allowedTabs(){
  return S.role === "team" ? ["board","play"] : S.role === "admin" ? ["board","admin"] : [];
}
/* Which screen is on: the code box, the dashboard, or the tabbed views. */
/* Once the event is ended, a team or a dashboard sees nothing but the final podium. */
function showsFinal(){ return isEnded() && (S.role === "team" || S.role === "dashboard"); }
function syncChrome(){
  var tabs = allowedTabs(), dash = S.role === "dashboard", fin = showsFinal();
  if(tabs.length && tabs.indexOf(S.tab) < 0) S.tab = tabs[0];
  document.body.classList.toggle("dash", dash);
  document.body.classList.toggle("final", fin);
  $("view-enter").hidden = !!S.role || !!S.thanks;
  $("view-thanks").hidden = !!S.role || !S.thanks;
  $("view-dash").hidden = !dash || fin;
  $("view-final").hidden = !fin;
  ["board","play","admin"].forEach(function(n){
    var has = tabs.indexOf(n) >= 0;
    $("view-"+n).hidden = fin || !(has && n === S.tab);
    $("tab-"+n).hidden = !has;
    $("tab-"+n).setAttribute("aria-selected", String(n === S.tab));
  });
  $("tabs").hidden = fin || tabs.length < 2;
  syncRack();
}
/* The moment the event ends, an organizer's page turns to the podium too, once. */
var sawEnded = null;
function noticeEnd(){
  if(!S.loaded) return;
  var now = isEnded();
  if(sawEnded === false && now && S.role === "admin"){ S.tab = "board"; setTimeout(function(){ window.scrollTo(0, 0); }, 0); }
  if(sawEnded === false && now && showsFinal()) setTimeout(function(){ var t = document.querySelector("#view-final .fin-title"); if(t) t.focus(); }, 50);
  sawEnded = now;
}

var rafQueued = false;
function render(){
  if(rafQueued) return;
  rafQueued = true;
  requestAnimationFrame(function(){
    rafQueued = false;
    var active = document.activeElement;
    var activeId = isDraft(active) ? active.id : null;
    var selStart = null, selEnd = null;
    if(activeId){ try{ selStart = active.selectionStart; selEnd = active.selectionEnd; }catch(e){} }
    var drafts = snapshotDrafts();

    if(!S.role) sawEnded = null;
    noticeEnd();
    syncChrome();
    renderHeader();
    if(!S.role){
      $("enterMsg").textContent = S.enterMsg || "";
      if(S.thanks){
        $("thxSub").textContent = "The organizer signed everyone out of " + (S.thanks.name || "the CTF") + ".";
        $("thxTeam").hidden = !S.thanks.team;
        $("thxTeam").textContent = S.thanks.team ? "Great work, " + S.thanks.team + "." : "";
      }
    } else if(showsFinal()){
      // The podium covers everything, but a page that was open when the event ended still
      // held the last challenge list in hidden elements. Empty it, so Inspect shows nothing.
      ["challengeList","catlist","playBanner"].forEach(function(id){ var e = $(id); if(e && e.firstChild) e.textContent = ""; });
      renderFinal();
    } else if(S.role === "dashboard"){
      renderDash();
    } else {
      if(S.tab === "board") renderBoard();
      if(S.tab === "play") renderPlay();
      if(S.tab === "admin") renderAdmin();
    }

    Object.keys(drafts).forEach(function(id){
      var el = document.getElementById(id), d = drafts[id];
      if(!el) return;
      if(el.type === "checkbox") el.checked = !!d.v;
      else if(d.all || !el.value) el.value = d.v;
    });
    // Just back from an update: what was typed before it (update.js).
    applyResume();
    if(S.focusNext){
      var f = document.getElementById(S.focusNext);
      S.focusNext = null;
      if(f){ f.focus(); if(f.select) f.select(); }
    } else if(activeId){
      var back = document.getElementById(activeId);
      if(back && document.activeElement !== back){
        back.focus();
        if(selStart != null && back.setSelectionRange){
          try{ back.setSelectionRange(selStart, selEnd); }catch(e){}
        }
      }
    }
  });
}

/* ---------------- tabs, projector, full screen ---------------- */
function setTab(name){ S.tab = name; render(); }
$("tab-board").addEventListener("click", function(){ setTab("board"); });
$("tab-play").addEventListener("click", function(){ setTab("play"); });
$("tab-admin").addEventListener("click", function(){ setTab("admin"); });

$("projBtn").addEventListener("click", function(){
  document.body.classList.toggle("projector");
  var on = document.body.classList.contains("projector");
  $("projBtn").textContent = on ? "Exit projector" : "Projector";
  if(on) setTab("board");
});
document.addEventListener("keydown", function(e){
  if(e.key === "Escape" && document.body.classList.contains("projector")){
    document.body.classList.remove("projector");
    $("projBtn").textContent = "Projector";
  }
});
$("fsBtn").addEventListener("click", function(){
  try{
    if(document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  }catch(e){}
});
document.addEventListener("fullscreenchange", function(){
  $("fsBtn").textContent = document.fullscreenElement ? "Exit full screen" : "Full screen";
});

/* ---------------- the code box ---------------- */
async function doEnter(){
  var inp = $("codeInput"), btn = $("enterBtn"), msg = $("enterMsg");
  var typed = inp.value.trim();
  if(!typed){ S.enterMsg = "Type your code first."; msg.textContent = S.enterMsg; inp.focus(); return; }
  // The demo code is not one the server knows. It plays the last game back on its own (demo.js).
  var demoTyped = typed.replace(/[\s_.-]/g, "").toUpperCase();
  if(demoTyped === DEMO_LOW_CODE){ inp.value = ""; S.enterMsg = ""; msg.textContent = ""; startDemo(true); return; }
  if(demoTyped === DEMO_CODE){ inp.value = ""; S.enterMsg = ""; msg.textContent = ""; startDemo(); return; }
  btn.disabled = true; btn.textContent = "Checking…";
  document.body.classList.add("checking");   // the stylesheet shows the wait: see enter.css
  S.enterMsg = ""; msg.textContent = "";
  var res = null;
  try{ res = await apiPost("/enter", {code: typed}); }catch(e){ res = null; }
  btn.disabled = false; btn.textContent = "Enter";
  document.body.classList.remove("checking");
  var d = res ? res.data : null;
  if(!d || !d.ok){
    S.enterMsg = !res ? "Could not reach the server. Check your connection and try again."
      : (d && d.reason) ? d.reason : ("That did not work (HTTP " + res.status + ").");
    msg.textContent = S.enterMsg;
    if(rack) rack.flash("deny");
    inp.focus(); inp.select();
    return;
  }
  // With the rack on screen, let it answer first: a short surge of light, then the page moves on.
  if(rack){
    rack.flash("ok");
    await new Promise(function(done){ setTimeout(done, 420); });
  }
  inp.value = ""; inp.type = "password"; $("showCode").checked = false;
  S.code = String(d.code || typed); S.token = String(d.token || "");
  if(d.kind === "admin"){ S.role = "admin"; S.tab = "admin"; }
  else if(d.kind === "team"){ S.role = "team"; S.myTeam = {id: d.teamId, name: d.teamName}; S.tab = "play"; }
  else { S.role = "dashboard"; S.dashName = d.name || ""; S.tab = "board"; }
  saveSession();
  lastSig = null;
  render();
  pull();
}
$("enterBtn").addEventListener("click", doEnter);
$("codeInput").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); doEnter(); } });
$("showCode").addEventListener("change", function(){ $("codeInput").type = $("showCode").checked ? "text" : "password"; });

armed($("leaveBtn"), "Leave", "Leave this device?", async function(){ signOut(""); });
armed($("dashLeave"), "Leave", "Leave this device?", async function(){
  if(document.fullscreenElement){ try{ document.exitFullscreen(); }catch(e){} }
  signOut("");
});

/* ---------------- boot ---------------- */
loadSession();
resumeAfterUpdate();   // back from an update: the tab, the category, what was typed (update.js)
render();
pull();

/* A team's own solve comes straight back in the submit reply, so teams can poll gently.
   The dashboard is one screen that everyone is watching, so it polls fastest.
   A hidden tab costs nothing: polling pauses until someone looks again.

   A screen where nothing has changed for a while asks less often. Every poll is a request
   against a daily allowance, and a projector left on overnight would otherwise spend a
   quarter of it showing a board that is not moving. The first change, or a touch of the
   keyboard or mouse, puts it straight back to full speed. */
var lastLively = Date.now();   // the last time the board changed or somebody used this screen
function lively(){ lastLively = Date.now(); }
function pollDelay(){
  // On hold, the START can come any second, often with a short countdown: every screen
  // checks often so the whole room sees the countdown from its first second.
  if(S.config && S.config.waiting && (S.role === "team" || S.role === "dashboard")) return 3000;
  var base = S.role === "dashboard" ? 6000 : S.role === "team" ? 12000 : 8000;
  var quiet = Date.now() - lastLively;
  if(quiet > 30 * 60000) return Math.max(base, 45000);
  if(quiet > 5 * 60000) return Math.max(base, 20000);
  return base;
}
["pointerdown", "keydown"].forEach(function(ev){ document.addEventListener(ev, lively, {passive: true, capture: true}); });
/* A tab in the background still checks in about once a minute, so a student working in
   another tab still counts as online on the admin page, and comes back to a fresh board. */
(function loop(){
  setTimeout(function(){
    if(!document.hidden) pull(true);
    else if(S.role && S.role !== "admin" && Date.now() - lastPollAt > 60000) pull(true);
    loop();
  }, pollDelay());
})();
document.addEventListener("visibilitychange", function(){ if(!document.hidden){ lively(); pull(); } });
setInterval(function(){
  if(S.role === "dashboard") renderDashClock();
  else if(S.role && S.loaded) renderHeader();
  // The start of the event, or a challenge opening: ask again the second it happens.
  if(S.role && S.loaded && S.dueAt && serverNow() >= S.dueAt && !document.hidden){ S.dueAt = 0; pull(); }
}, 1000);
// "2 min ago" goes stale on a board nobody is touching, so the dashboard redraws on a slow timer too.
setInterval(function(){ if(S.role === "dashboard" && S.loaded && !document.hidden) render(); }, 30000);

/* The thank-you screen's way back: the code box, with nothing in it. */
$("thxBack").addEventListener("click", function(){
  S.thanks = null;
  render();
  setTimeout(function(){ var c = document.getElementById("codeInput"); if(c) c.focus(); }, 60);
});
