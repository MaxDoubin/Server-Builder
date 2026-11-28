"""Builds one self-contained HTML gallery of the server animation PRs.

Contact sheets are downscaled to JPEG and embedded as data URIs so the file
opens anywhere with no network. Live previews are plain links to the branch
deploys, because the site's headers do not allow it to be framed.
"""
import base64
import html
import io
import sys
from pathlib import Path

from PIL import Image

ANIM = Path("/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim")
OUT = ANIM / "animations-gallery.html"
PREVIEW = "https://claude-anim-{}.server-builder.pages.dev/{}"
PR = "https://github.com/MaxDoubin/Server-Builder/pull/{}"

# group: "home" cards all edit the same home-page canvas file and collide.
CARDS = [
    dict(n=1, title="Exploded view", pr=338, sheet="exploded-view-contact.png", group="teardown",
         slug="exploded-view", path="teardown", tag="Teardown page, 3D",
         status=("ok", "Codex clean, CI done"),
         where="The PowerEdge R760 teardown page (/teardown). Scroll the page past the model, or drag the slider. Picking a part in the list shows its callout.",
         shows="Dashed center lines follow every real Dell part as it lifts out; green leader lines and part names draw in as each part settles; it reassembles on scroll back.",
         take="The strongest of the set: it reads like an engineering drawing. It also fixes a real bug on main (the model loader renamed nodes with spaces or dots, so drives, memory, CPUs and power supplies never matched and never moved).",
         weak="Labels can overlap at full explode (Front bezel and PERC controller), phones are cramped, and wheel zoom on the model is turned off while this is on.",
         switch="EXPLODED_VIEW_ENABLED"),
    dict(n=2, title="Power failover (2N)", pr=339, sheet="failover-contact.png", group="home",
         slug="failover", path="", tag="Home page rack, 3D",
         status=("ok", "Codex clean after WebGL 1 fix"),
         where="Home page, the final hall pull-back at the end of the pinned rack scroll (the Highlights beat). The loop starts once the hall settles.",
         shows="Utility lost, UPS carries the load, generators start, transfer switch moves, utility returns, then Path A goes out of service and Path B carries the load. Each step has a caption.",
         take="The clearest story of the rack set. The diagram is correct but small, so the caption does a lot of the work.",
         weak="Cramped on a phone. The sequence is drawn from recalled IEC 62040-3 and NFPA 110; those sources were not re-fetched this session.",
         switch="POWER_FAILOVER_ENABLED"),
    dict(n=3, title="Spine-leaf ECMP flows", pr=330, sheet="spine-leaf-contact.png", group="post",
         slug="spine-leaf", path="blog/vxlan-network-virtualization", tag="Blog post, 2D canvas",
         status=("ok", "Codex clean, CI green"),
         where="Blog post 'VXLAN network virtualization', under the ECMP paragraph in 'The encapsulation, byte by byte'. A 23 second loop; a link fails about 9 seconds in.",
         shows="Each flow is hashed onto one spine. The large flow stays on S1 until a link fails, then flows are hashed again over the remaining spines and some move that never needed to.",
         take="Clean, readable and technically honest, not a jaw-dropper. The large flow jumping from S1 to S2 is the striking moment.",
         weak="Small comets get busy where links cross, there is dead space above the spines on desktop, and the figure is anchored by a phrase, so editing that sentence silently removes it.",
         switch="SPINE_LEAF_FIGURE (PostFigures.tsx)"),
    dict(n=4, title="Packet flow along the cables", pr=333, sheet="packet-flow-contact.png", group="home",
         slug="packet-flow", path="", tag="Home page rack, 3D",
         status=("ok", "Codex clean after 2 fixes"),
         where="Home page, pinned rack section, about a third of the way in (the Leadership beat).",
         shows="Colored light pulses with white-hot heads glide along patch cables seen through the rack's side panel.",
         take="Striking on the side-view beats. From the front you only get small glints at the ports.",
         weak="The light shows through the panel via a 7 cm depth bias, a deliberate cheat. Phone screenshots and the reduced-motion fallback were not re-checked.",
         switch="SHOW_PACKET_FLOW (ContinuousRackScene.tsx)"),
    dict(n=5, title="Airflow, cold to hot aisle", pr=334, sheet="airflow-contact.png", group="home",
         slug="airflow", path="", tag="Home page hall, 3D",
         status=("ok", "Codex clean, CI done"),
         where="Home page, the hall reveal at the very end of the pinned rack scroll (about the last 7%). Desktop, reduced motion off.",
         shows="Blue supply-air streaks rise and are pulled into the racks.",
         take="Half striking. The camera stands in the cold aisle, so the warm exhaust and hot-aisle plume are almost out of frame and the cool-to-amber ramp does not show.",
         weak="Sparse on phones, no caption, judged from stills only. One camera tweak would reveal the hot aisle.",
         switch="HALL_AIRFLOW_ENABLED"),
    dict(n=6, title="Link bring-up", pr=337, sheet="link-bringup-contact.png", group="home",
         slug="link-negotiation", path="", tag="Home page rack, 3D",
         status=("ok", "Codex clean, superseded by Link bring-up on every rack"),
         where="Home page, about 74% through the pinned rack scene (the Unit 05 Hardware beat). Scroll back above 70% to replay.",
         shows="Cables draw on and seat, then port LEDs go dark, amber, green, then blink slowly.",
         take="Tasteful, not striking. The ports are a few pixels across and the headline sits over them.",
         weak="Weak on a phone. Amber 'negotiating' is a simplification: most real ports stay dark until link, and on Cisco gear amber means link up but not forwarding. The caption says so.",
         switch="LINK_BRINGUP_ENABLED"),
    dict(n=7, title="Boot cascade", pr=332, sheet="boot-cascade-contact.png", group="home",
         slug="boot-cascade", path="", tag="Home page rack, 3D",
         status=("ok", "Codex clean after 5 fixes"),
         where="Home page, first beat of the pinned rack. Plays once on load; replays after you scroll past 45% and come back. Watch the rack for about 12 seconds.",
         shows="LEDs fill in bottom up through dark, standby and drive spin-up, with small intake motes.",
         take="Correct and cheap but subtle. The rack is small and dark behind the headline, so it reads as LEDs filling in, not a dramatic power-up.",
         weak="The frames here predate the review fixes. It also adds a CI gate and a ci.yml step, and its offscreen pause covers the whole home canvas.",
         switch="BOOT_CASCADE_ENABLED"),
    dict(n=8, title="Port LED strip", pr=341, sheet="led-matrix-contact.png", group="footer",
         slug="led-matrix", path="about", tag="Site footer, 2D canvas",
         status=("ok", "Codex clean, CI done"),
         where="The bottom bar of the footer, to the right of the copyright line, on any page (for example /about, scroll to the bottom).",
         shows="A 48-port switch faceplate in miniature: ports link up one by one, then settle to green with slow, sparse activity dips.",
         take="A tidy, believable ambient detail, not a showpiece. It looks right in dark and flatter in light.",
         weak="Adds 302 bytes to the entry bundle because the footer loads eagerly (the budget still has 2.0 KB of headroom). Not profiled on a phone. It does not touch the home canvas, so it does not conflict with the others.",
         switch="SHOW_PORT_LED_STRIP"),
    dict(n=9, title="Hall flythrough", pr=342, sheet="flythrough-contact.png", group="hyperscale",
         slug="flythrough", path="game", tag="Hyperscale floor (/game), 3D",
         status=("ok", "Codex clean after 2 rounds of fixes"),
         where="/game, the Hyperscale floor: press Cinematic next to Explore Mode in the left control panel. Raise Rack density first for a longer aisle.",
         shows="The camera flies down the hall aisle between racks with light shafts, depth and a wider lens. It has pause, scrub, replay and Escape controls.",
         take="The in-aisle frames are striking. The overhead opening and closing shots are dark and plain in night lighting.",
         weak="Cost. At the in-aisle peak it draws about 13,300 objects and 688,000 triangles, against about 550 and 27,700 overhead, because the scene's near-camera rack detail all switches on at once. It needs a look on real hardware before merging. The offscreen pause was written but never exercised in a browser, and the camera is left where the run ended. The cut-off 31 RACKS VISIBLE label is now hidden during the run. While paused, the camera and light shafts hold exactly, but the hall's own LEDs and dust keep animating. It does not touch the home canvas file.",
         switch="HALL_FLYTHROUGH_ENABLED"),
    dict(n=10, title="RAID heartbeat", pr=343, sheet="raid-heartbeat-contact.png", group="home",
         slug="raid-heartbeat", path="", tag="Home page rack, 3D",
         status=("ok", "Codex clean, CI done"),
         where="Home page, desktop width: scroll to the Unit 02 Leadership beat and stop. A stripe map appears over the lower rack; a full loop takes 30 seconds. The bay LEDs on the 4U disk shelf run the loop on every device.",
         shows="A RAID 6 loop on the disk shelf: full-stripe writes with rotating parity blocks, healthy reads, one drive fails and goes dark, the hot spare takes its place, the array rebuilds stripe by stripe, then calm.",
         take="The stripe map is the good part. The diagonal parity rotation, the amber failed column and the spare filling row by row read clearly and follow the Linux md layout.",
         weak="Weak on phones: the map is off there because the beat copy covers the rack, leaving only small bay LEDs. It shows in a beat about leadership, not storage, so many visitors will scroll past it. No offscreen pause in this PR. Drawn from the Linux md source only; other RAID 6 implementations rotate parity differently.",
         switch="RAID_HEARTBEAT"),
    dict(n=11, title="Home unrack and exploded view", pr=344, sheet="home-unrack-before-after.png", group="home",
         slug="home-unrack-expl", path="", tag="Home page rack, 3D (your urgent request)",
         status=("ok", "Codex clean, CI done"),
         where="Home page: scroll into the rack section until the beat counter reads 03, then 04. The image shows the Teardown page exploded view (left) next to the home page (right) at the same explode points.",
         shows="The server slides out of the rack on three-section rails, lifts to a hero pose, then explodes into the real Dell R760 parts. The explode itself is the Teardown page animation: it uses the same code (parts, directions, order, ease, labels, viewing direction), so the two cannot drift apart. Scrolling on reassembles it and slides it home.",
         take="Now the same exploded view as the Teardown page, with an unrack and lift before it and a reassembly after. The old version was a black slab with tiny dark fragments behind the headline. The one visible cost: it is about half the frame width on the home page (smaller than the Teardown) because the headline owns the top of the screen. The fade from the old chassis to the real model is a real fade now (it used to pop).",
         weak="Smaller than on the Teardown page. The Front bezel label is partly covered by PERC controller at full explode (the Teardown page has the same overlap). The 80 degree turn while it lifts is a big move in a short stretch, and the return is the fastest part. Heavy: about 3,200 objects and 520,000 triangles when exploded, so it needs a real-phone check. No pause when the page is scrolled away (the scene never had one). The low-end fallback is clean but plain boxes. Includes the teardown exploded view commits, so merging this makes the Exploded view card redundant.",
         switch="UNRACK_GLTF_ENABLED"),
    dict(n=12, title="Link bring-up on every rack", pr=345, sheet="link-bringup-v2-before-after.png", group="home",
         slug="link-bringup-all", path="", tag="Home page rack, 3D (your request: all racks, way cooler)",
         status=("ok", "Codex clean after 3 fixes, CI done"),
         where="Home page, desktop width. The hero rack sequence starts at about 83% of the scroll (Unit 05 Hardware). The hall wave starts at about 95% (Unit 06 Highlights) and spreads outward from the hero rack. Scroll back up and return to replay.",
         shows="Bigger glowing ports and light pulses along the cables on the hero rack, then a wave of link-up across the whole hall: an amber front runs along each row, every rack ripples from dark to amber to green, and the hall settles into steady green with slow activity dips. The wave is now carried by your scroll, so it plays even if you keep scrolling. The hero rack starts with no cables and they draw on. 75 racks on the high tier (59 on mid, 43 on low).",
         take="On desktop this is striking, and the whole hall costs one extra draw call. The before and after in the first image show the difference from the first Link bring-up.",
         weak="On a phone the camera frames only the hero rack and one neighbor at the end, so the whole hall barely shows there. A faint floor glow still sits behind the Highlights text. Not checked on a real GPU or phone. The final one-line tweak was not rebuilt. At exactly the end of the scroll the Highlights counters read 0 in some test frames (not investigated, may be a test artifact). Switch-off state and the pause when offscreen were not re-measured after the review fixes. Replaces the first Link bring-up, so merge this one and not both.",
         switch="LINK_BRINGUP_ENABLED"),
]

PENDING = [
]

IDEAS = [
    ("Airflow through the server", "/teardown, real R760 geometry"),
    ("Hot-swap drive and RAID rebuild", "/teardown"),
    ("Fan failure and thermal ramp", "/teardown"),
    ("TCP handshake and teardown (TIME_WAIT)", "inline diagram, RFC 9293"),
    ("TLS 1.3 handshake flights with byte sizes", "post-quantum post, RFC 8446"),
    ("DNS recursive resolution with TTLs and DNSSEC", "DNS posts"),
    ("OSPF Hello to Full and RSTP handshake", "the two new articles"),
    ("BGP announce, withdraw and a caught route leak", "BGP post"),
    ("A packet through the netfilter hooks", "netfilter post"),
    ("Linux memory pressure and the OOM kill", "OOM posts"),
    ("Subnet bit-boundary slider", "subnet calculator"),
    ("CIDR overlap on a number line", "the new CIDR tool"),
]


def data_uri(name: str) -> str:
    im = Image.open(ANIM / name).convert("RGB")
    if im.width > 1500:
        im = im.resize((1500, round(im.height * 1500 / im.width)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=80, optimize=True)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


def e(s: str) -> str:
    return html.escape(s, quote=True)


def card(c: dict) -> str:
    url = PREVIEW.format(c["slug"], c["path"])
    kind, label = c["status"]
    group_note = ""
    if c["group"] == "home":
        group_note = '<p class="note">Edits the shared home canvas file, so it conflicts with the other home page PRs.</p>'
    return f"""
<article class="card" id="a{c['n']}">
  <header>
    <span class="num">{c['n']}</span>
    <div><h2>{e(c['title'])}</h2><p class="meta">{e(c['tag'])} &middot; <a href="{PR.format(c['pr'])}" target="_blank" rel="noopener">PR #{c['pr']}</a></p></div>
    <span class="chip {kind}">{e(label)}</span>
  </header>
  <button class="shot" type="button" aria-label="Enlarge frames for {e(c['title'])}">
    <img loading="lazy" alt="Frames from the {e(c['title'])} animation" src="{data_uri(c['sheet'])}">
    <span>Click to enlarge</span>
  </button>
  <dl>
    <dt>What you see</dt><dd>{e(c['shows'])}</dd>
    <dt>Where to look</dt><dd>{e(c['where'])}</dd>
    <dt>Honest take</dt><dd>{e(c['take'])}</dd>
    <dt>Weak spots</dt><dd>{e(c['weak'])}</dd>
    <dt>Switch to turn it off</dt><dd><code>{e(c['switch'])}</code></dd>
  </dl>
  {group_note}
  <a class="btn" href="{url}" target="_blank" rel="noopener">Open live preview</a>
</article>"""


REMOVED_PRS = {339, 343}  # owner dropped these: Power failover (2N), RAID heartbeat


def main() -> None:
    global CARDS
    CARDS = [c for c in CARDS if c["pr"] not in REMOVED_PRS]
    for i, c in enumerate(CARDS, 1):
        c["n"] = i
    home = [str(c["n"]) for c in CARDS if c["group"] == "home"]
    other = [str(c["n"]) for c in CARDS if c["group"] != "home"]
    cards = "\n".join(card(c) for c in CARDS)
    pending = "\n".join(f"<li><strong>{e(a)}</strong> <span>{e(b)}</span></li>" for a, b in PENDING)
    ideas = "\n".join(f"<li><strong>{i + 1}. {e(a)}</strong> <span>{e(b)}</span></li>" for i, (a, b) in enumerate(IDEAS))
    toc = "\n".join(
        f'<a href="#a{c["n"]}"><b>{c["n"]}</b> {e(c["title"])}</a>' for c in CARDS
    )
    def fmt(xs):
        return ", ".join(xs[:-1]) + " and " + xs[-1] if len(xs) > 1 else xs[0]
    page = TEMPLATE.replace("{{HOME}}", fmt(home)).replace("{{OTHER}}", fmt(other)).replace("{{TOC}}", toc).replace("{{CARDS}}", cards).replace("{{PENDING}}", pending).replace("{{IDEAS}}", ideas)
    if not PENDING:
        import re
        page = re.sub(r'  <section class="more">\n    <h2>Still being built</h2>.*?</section>\n', '', page, count=1, flags=re.S)
    OUT.write_text(page, encoding="utf-8")
    print(OUT, round(OUT.stat().st_size / 1e6, 2), "MB")


TEMPLATE = r"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Server animation gallery</title>
<style>
:root { --bg:#0b0f0d; --panel:#121915; --line:#22302a; --text:#e6efe9; --dim:#9db0a5; --accent:#b8f23a; --ok:#3ddc84; --wait:#f2b53a; }
@media (prefers-color-scheme: light) { :root { --bg:#f5f7f4; --panel:#fff; --line:#d5ded8; --text:#14201a; --dim:#51635a; --accent:#3f7d00; --ok:#14804a; --wait:#9a6700; } }
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif; }
main { max-width:1180px; margin:0 auto; padding:24px 16px 80px; }
h1 { font-size:clamp(26px,4vw,38px); margin:8px 0 6px; letter-spacing:-.02em; }
h2 { font-size:20px; margin:0; }
.lede { color:var(--dim); max-width:70ch; margin:0 0 18px; }
.toc { display:flex; flex-wrap:wrap; gap:8px; margin:0 0 28px; }
.toc a { border:1px solid var(--line); background:var(--panel); border-radius:999px; padding:6px 14px; color:var(--text); text-decoration:none; font-size:14px; }
.toc a:hover, .toc a:focus-visible { border-color:var(--accent); }
.toc b { color:var(--accent); margin-right:4px; }
.banner { border:1px solid var(--wait); background:color-mix(in srgb, var(--wait) 10%, var(--panel)); border-radius:12px; padding:14px 16px; margin:0 0 28px; }
.banner strong { color:var(--wait); }
.grid { display:grid; gap:20px; grid-template-columns:repeat(auto-fit,minmax(min(100%,520px),1fr)); }
.card { background:var(--panel); border:1px solid var(--line); border-radius:16px; padding:16px; display:flex; flex-direction:column; gap:12px; }
.card header { display:flex; flex-wrap:wrap; gap:8px 12px; align-items:flex-start; }
.card header > div { flex:1; min-width:0; }
.num { width:32px; height:32px; flex:none; display:grid; place-items:center; border-radius:50%; background:var(--accent); color:#10200a; font-weight:700; }
.meta { margin:2px 0 0; color:var(--dim); font-size:14px; }
.meta a { color:var(--accent); }
.chip { font-size:12px; border:1px solid currentColor; border-radius:999px; padding:3px 10px; max-width:100%; align-self:flex-start; }
.chip.ok { color:var(--ok); } .chip.wait { color:var(--wait); }
.shot { position:relative; padding:0; border:1px solid var(--line); border-radius:10px; overflow:hidden; background:#000; cursor:zoom-in; display:block; width:100%; }
.shot img { display:block; width:100%; height:auto; }
.shot span { position:absolute; right:8px; bottom:8px; font-size:12px; padding:2px 8px; border-radius:6px; background:rgba(0,0,0,.7); color:#fff; }
dl { margin:0; display:grid; grid-template-columns:130px 1fr; gap:6px 12px; font-size:14.5px; }
dt { color:var(--dim); } dd { margin:0; overflow-wrap:anywhere; min-width:0; }
code { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:13px; background:color-mix(in srgb, var(--text) 8%, transparent); padding:1px 6px; border-radius:5px; }
.note { margin:0; font-size:13px; color:var(--wait); }
.btn { align-self:flex-start; background:var(--accent); color:#10200a; text-decoration:none; font-weight:600; border-radius:10px; padding:10px 16px; }
.btn:hover, .btn:focus-visible { filter:brightness(1.1); outline:2px solid var(--text); outline-offset:2px; }
section.more { margin-top:40px; }
section.more h2 { font-size:22px; margin-bottom:6px; }
ul.list { list-style:none; padding:0; margin:12px 0 0; display:grid; gap:8px; grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr)); }
ul.list li { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:10px 12px; display:flex; flex-direction:column; }
ul.list span { color:var(--dim); font-size:14px; }
dialog { border:0; padding:0; background:transparent; max-width:96vw; max-height:96vh; }
dialog::backdrop { background:rgba(0,0,0,.85); }
dialog img { max-width:96vw; max-height:92vh; border-radius:8px; display:block; }
@media (max-width:520px) { dl { grid-template-columns:1fr; } dt { margin-top:6px; } .card header > div { flex-basis:calc(100% - 48px); } }
</style>
</head>
<body>
<main>
  <h1>Server animation gallery</h1>
  <p class="lede">Ten finished animation PRs, strongest first. Each card shows frames from the animation, where to find it on the live preview, and an honest note on what is weak. Nothing here is merged: you choose.</p>
  <nav class="toc" aria-label="Jump to an animation">
{{TOC}}
  </nav>
  <div class="banner"><strong>Heads-up on picking.</strong> Animations {{HOME}} all edit the same home page canvas file and each adds its own pause-when-offscreen logic, so they cannot all be merged as they are. Pick any combination and I will reconcile them into one change. Numbers {{OTHER}} live on other pages and do not conflict. No frame rates were measured: this box has no GPU, so everything was judged on software rendering.</div>
  <div class="grid">
{{CARDS}}
  </div>
  <section class="more">
    <h2>Still being built</h2>
    <p class="lede">These agents are working now and will get a card when their PR opens.</p>
    <ul class="list">
{{PENDING}}
    </ul>
  </section>
  <section class="more">
    <h2>New options you can pick from</h2>
    <p class="lede">None of these are built yet. Tell me the numbers you want.</p>
    <ul class="list">
{{IDEAS}}
    </ul>
  </section>
</main>
<dialog id="zoom"><img alt=""></dialog>
<script>
(function () {
  var dlg = document.getElementById('zoom');
  var big = dlg.querySelector('img');
  document.querySelectorAll('.shot').forEach(function (b) {
    b.addEventListener('click', function () { big.src = b.querySelector('img').src; dlg.showModal(); });
  });
  dlg.addEventListener('click', function () { dlg.close(); });
})();
</script>
</body>
</html>
"""

if __name__ == "__main__":
    sys.exit(main())
