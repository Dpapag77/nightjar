#!/usr/bin/env bash
# Builds the web app into web/public from the same UI code the Android app ships.
set -euo pipefail
cd "$(dirname "$0")"
SRC=../app/src/main/assets/web
VERSION=$(grep "versionName" ../app/build.gradle | grep -oE "'[0-9.]+'" | tr -d "'")
# A new name per build makes installed copies drop their old offline files.
VERSION="$VERSION${GITHUB_RUN_NUMBER:+-$GITHUB_RUN_NUMBER}"
rm -rf public && mkdir -p public/vendor
cp "$SRC"/*.js "$SRC"/*.css public/
cp "$SRC"/vendor/*.js public/vendor/
cp src/web-host.js public/
cp pwa/manifest.webmanifest pwa/*.png pwa/icon.svg public/
python3 - "$VERSION" <<'PY'
import sys, json, os, re
v = sys.argv[1]
src = open('../app/src/main/assets/web/index.html').read()
head_add = ('  <link rel="manifest" href="manifest.webmanifest">\n'
            '  <link rel="icon" href="icon.svg" type="image/svg+xml">\n'
            '  <link rel="apple-touch-icon" href="apple-touch-icon.png">\n'
            '  <meta name="apple-mobile-web-app-capable" content="yes">\n'
            '  <meta name="description" content="Nightjar: pivot on domains, IPs, emails, links and phone numbers; hunt copycat domains; check scam messages.">\n')
src = src.replace('<link rel="stylesheet" href="style.css">', '<link rel="stylesheet" href="style.css">\n' + head_add, 1)
src = src.replace('<script src="core.js"></script>', '<script src="web-host.js"></script>\n  <script src="core.js"></script>', 1)
src = src.replace('</body>', '''  <script>
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
    // Shared from another app (PWA share target): hand the text to Nightjar.
    (() => { const q = new URLSearchParams(location.search); const t = [q.get('title'), q.get('text'), q.get('url')].filter(Boolean).join(' ').trim();
      if (t) { history.replaceState(null, '', location.pathname); setTimeout(() => window.njShared && window.njShared(t), 300); } })();
  </script>
</body>''', 1)
open('public/index.html', 'w').write(src)
files = sorted(f for f in os.listdir('public') if not f.startswith('.') and os.path.isfile(os.path.join('public', f))) + ['vendor/' + f for f in sorted(os.listdir('public/vendor'))]
shell = ['./'] + [f for f in files if f not in ('sw.js',)]
sw = open('pwa/sw.js').read().replace('__VERSION__', v).replace('__SHELL__', json.dumps(shell))
open('public/sw.js', 'w').write(sw)
print('built', v, len(shell), 'files')
PY
