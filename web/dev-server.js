// Local preview: serves web/public and the relay at /api/fetch.  node web/dev-server.js [port]
const http = require('http'), fs = require('fs'), path = require('path');
const relay = require('./api/fetch.js');
const ROOT = path.join(__dirname, 'public'), PORT = +process.argv[2] || 8790;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p.startsWith('/api/fetch')) { if (process.env.NO_RELAY) { res.statusCode = 404; return res.end('no relay'); } return relay(req, res); }
  let f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream');
  fs.createReadStream(f).pipe(res);
}).listen(PORT, () => console.log('Nightjar web on http://localhost:' + PORT));
