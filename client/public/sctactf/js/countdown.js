"use strict";

/* SCTA CTF · the start countdown, full screen on every team and dashboard.

   When the organizers press START with a countdown (or a start time is ten minutes away or
   less), every team and dashboard screen shows the event name and the time left, very
   large: minutes and seconds first, then just the seconds, the last ten pulsing. At zero it
   says GO for a moment and gets out of the way while the challenges arrive (the page asks
   for the board that second; see S.dueAt in core.js). Organizers keep their own screen: the
   Start card in the admin tab shows the same countdown. Every time is the server's, so the
   whole room reaches zero together. */

var SD_SHOW_MS = 10 * 60000;   // shown once the start is this close
var sd = {on:false, total:0, goUntil:0, timer:null, lastText:""};

function sdWanted(){
  if(!S.loaded || !(S.role === "team" || S.role === "dashboard")) return 0;
  if(S.config.waiting || S.config.ended || !S.config.startsAt || eventOver()) return 0;
  var left = S.config.startsAt - serverNow();
  return left > 0 && left <= SD_SHOW_MS ? left : 0;
}

function sdTick(){
  var ov = $("startdown");
  if(!ov) return;
  var left = sdWanted(), now = Date.now();
  if(left > 0){
    if(!sd.on){
      sd.on = true; sd.total = left; sd.goUntil = 0;
      $("sdName").textContent = S.config.name || "The Final Cut";
      ov.hidden = false; void ov.offsetWidth; ov.classList.add("show");
    }
    var secs = Math.ceil(left / 1000);
    var text = secs > 60 ? Math.floor(secs / 60) + ":" + String(secs % 60).padStart(2, "0") : String(secs);
    if(text !== sd.lastText){
      sd.lastText = text;
      $("sdNum").textContent = text;
      ov.classList.toggle("final", secs <= 10);
      ov.classList.toggle("short", secs <= 60);
      // A beat on each of the last ten seconds.
      if(secs <= 10){ var n = $("sdNum"); n.classList.remove("beat"); void n.offsetWidth; n.classList.add("beat"); }
    }
    $("sdLabel").textContent = "starts in";
    var frac = sd.total ? Math.max(0, Math.min(1, left / sd.total)) : 0;
    $("sdBar").style.transform = "scaleX(" + frac.toFixed(4) + ")";
    return;
  }
  var reached = S.loaded && (S.role === "team" || S.role === "dashboard") && !S.config.waiting &&
    !S.config.ended && S.config.startsAt && S.config.startsAt <= serverNow();
  if(sd.on && !sd.goUntil && !reached){
    // Stopped (back on hold), or this device left: away at once, no GO.
    sd.on = false; sd.lastText = "";
    ov.classList.remove("show", "final", "short", "go");
    ov.hidden = true;
    return;
  }
  if(sd.on && !sd.goUntil){
    // Zero: GO, for a moment, then away.
    sd.goUntil = now + 1600;
    sd.lastText = "";
    $("sdLabel").textContent = "";
    $("sdNum").textContent = "GO";
    $("sdBar").style.transform = "scaleX(0)";
    ov.classList.remove("final", "short");
    ov.classList.add("go");
    return;
  }
  if(sd.on && now >= sd.goUntil){
    sd.on = false; sd.goUntil = 0; sd.lastText = "";
    ov.classList.remove("show");
    setTimeout(function(){ if(!sd.on){ ov.hidden = true; ov.classList.remove("go", "final", "short"); } }, 450);
  }
}
setInterval(sdTick, 200);
