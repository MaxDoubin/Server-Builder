"""Turns animations-gallery.html into the wrapper-less, theme-token page the Artifact tool publishes."""
import re
src = open('animations-gallery.html', encoding='utf-8').read()
for tag in ['<!doctype html>\n', '<html lang="en">\n', '<head>\n', '<meta charset="utf-8">\n',
            '<meta name="viewport" content="width=device-width, initial-scale=1">\n', '</head>\n', '<body>\n']:
    src = src.replace(tag, '', 1)
src = src.replace('</body>\n', '').replace('</body>', '').replace('</html>\n', '').replace('</html>', '')
src = src.replace('<title>Server animation gallery</title>\n',
  '<title>Server animation gallery</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n', 1)
old_root = re.search(r'^:root \{[^\n]*\}\n@media \(prefers-color-scheme: light\) \{[^\n]*\}\n', src, re.M).group(0)
LIGHT = '--bg:#f5f7f4; --panel:#ffffff; --line:#d5ded8; --text:#14201a; --dim:#51635a; --accent:#3f7d00; --ok:#14804a; --wait:#9a6700; --on-accent:#ffffff; color-scheme:light;'
new_root = (
 ':root { --bg:#0b0f0d; --panel:#121915; --line:#22302a; --text:#e6efe9; --dim:#9db0a5; --accent:#b8f23a; --ok:#3ddc84; --wait:#f2b53a; --on-accent:#10200a; color-scheme:dark; }\n'
 '@media (prefers-color-scheme: light) { :root:not([data-theme="dark"]) { ' + LIGHT + ' } }\n'
 ':root[data-theme="light"] { ' + LIGHT + ' }\n')
src = src.replace(old_root, new_root, 1)
src = src.replace('background:var(--accent); color:#10200a; font-weight:700;', 'background:var(--accent); color:var(--on-accent); font-weight:700;')
src = src.replace('background:var(--accent); color:#10200a; text-decoration:none;', 'background:var(--accent); color:var(--on-accent); text-decoration:none;')
src = src.replace('main { max-width:1180px; margin:0 auto; padding:24px 16px 80px; }',
  'main { max-width:1180px; margin:0 auto; padding-block:24px 80px; padding-left:max(16px, env(safe-area-inset-left, 0px)); padding-right:max(16px, env(safe-area-inset-right, 0px)); }')
src = src.replace('.card { background:var(--panel);', '.card { min-width:0; background:var(--panel);')
open('gallery/animations-gallery-artifact.html', 'w', encoding='utf-8').write(src)
print(round(len(src)/1e6, 2), 'MB; article count', src.count('class="card"'))
