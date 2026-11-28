// Dev stand-in for the phone: serves the web UI and performs HTTP lookups with curl.
const http = require('http'), fs = require('fs'), path = require('path'), { execFile } = require('child_process'), crypto = require('crypto'), os = require('os');
const WEB = path.join(__dirname, '../app/src/main/assets/web');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

function curlOnce(a, url) {
  return new Promise((res, rej) => {
    const bodyFile = path.join(os.tmpdir(), 'nj-' + crypto.randomBytes(6).toString('hex'));
    const args = ['-sS', '-X', a.method || 'GET', '--max-time', String(Math.ceil((a.timeout || 15000) / 1000)), '-D', '-', '-o', bodyFile,
      '-H', 'User-Agent: ' + (a.ua || 'Nightjar/1.0 (Android; OSINT research)'), '-H', 'Accept: ' + (a.accept || '*/*'), '--compressed', url];
    execFile('curl', args, { maxBuffer: 1e7 }, (err, stdout, stderr) => {
      if (err) { fs.rm(bodyFile, () => {}); return rej(new Error((stderr || err.message).trim().split('\n').pop().replace(/^curl: \(\d+\) /, ''))); }
      const blocks = stdout.split(/\r?\n\r?\n/).filter(b => /^HTTP\//.test(b));
      const last = blocks[blocks.length - 1] || 'HTTP/1.1 000';
      const lines = last.split(/\r?\n/);
      const status = +(lines[0].split(' ')[1]);
      const headers = {};
      lines.slice(1).forEach(l => { const i = l.indexOf(':'); if (i > 0) { const k = l.slice(0, i).trim().toLowerCase(); headers[k] = headers[k] ? headers[k] + ', ' + l.slice(i + 1).trim() : l.slice(i + 1).trim(); } });
      let body = ''; try { body = fs.readFileSync(bodyFile).toString(a.binary ? 'base64' : 'utf8'); } catch (e) { }
      fs.rm(bodyFile, () => {});
      res({ status, headers, body });
    });
  });
}

async function emulate(a) {
  let url = a.url; const chain = []; const t0 = Date.now(); const max = a.maxBytes || 400000;
  for (let hop = 0; hop < 10; hop++) {
    const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https links can be opened');
    const r = await curlOnce(a, url);
    const loc = r.headers.location; const redirect = r.status >= 300 && r.status < 400 && loc;
    const next = redirect ? new URL(loc, url).toString() : null;
    chain.push(next ? { url, status: r.status, location: next } : { url, status: r.status });
    if (redirect && a.follow) { url = next; continue; }
    const cert = u.protocol === 'https:' ? { sha256: crypto.createHash('sha256').update(u.hostname).digest('hex').toUpperCase(), subject: 'CN=' + u.hostname,
      issuer: /google/.test(u.hostname) ? 'CN=WR2, O=Google Trust Services, C=US' : /github/.test(u.hostname) ? 'CN=Sectigo ECC Domain Validation Secure Server CA, O=Sectigo Limited, C=GB' : 'CN=Dev Test CA, O=Dev Test CA, C=US', notBefore: new Date(Date.now() - 20 * 864e5).toISOString(), notAfter: new Date(Date.now() + 70 * 864e5).toISOString(),
      sans: [u.hostname, '*.' + u.hostname, 'other-brand.example'], chainLength: 3 } : null;
    return { status: r.status, url, headers: r.headers, contentType: r.headers['content-type'] || '', body: r.body.slice(0, max), truncated: r.body.length > max, cert, chain, ms: Date.now() - t0 };
  }
  throw new Error('Too many redirects');
}

http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/proxy') {
    let b = ''; req.on('data', d => b += d); req.on('end', async () => {
      res.setHeader('Content-Type', 'application/json');
      try { res.end(JSON.stringify(await emulate(JSON.parse(b)))); } catch (e) { res.end(JSON.stringify({ error: e.message })); }
    }); return;
  }
  let p = decodeURIComponent(req.url.split('?')[0]);
  let file;
  if (p.startsWith('/assets/web/')) file = path.join(WEB, p.slice('/assets/web/'.length));
  else if (p.startsWith('/tests/')) file = path.join(__dirname, p.slice('/tests/'.length));
  if (!file || !fs.existsSync(file)) { res.statusCode = 404; return res.end('nf'); }
  let data = fs.readFileSync(file);
  if (file.endsWith('index.html')) data = data.toString().replace('<script src="core.js">', '<script src="/tests/host.js"></script>\n  <script src="core.js">');
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  res.end(data);
}).listen(8765, () => console.log('dev server on 8765'));
