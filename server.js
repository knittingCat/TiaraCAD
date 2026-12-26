#!/usr/bin/env node
// Tiny static server for TiaraCAD. No dependencies.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec } = require('child_process');

const ROOT = path.join(__dirname, 'public');
const HOST = '127.0.0.1';
const START_PORT = Number(process.env.PORT) || 4200;
const MAX_TRIES = 20;
const PID_FILE = path.join(os.homedir(), '.tiaracad.pid');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
};

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/tutorial') { res.writeHead(302, { Location: '/tutorial/' }).end(); return; }
  if (urlPath.endsWith('/')) urlPath += 'index.html';
  const file = path.normalize(path.join(ROOT, urlPath));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

function cleanup() {
  try {
    if (fs.readFileSync(PID_FILE, 'utf8').split(' ')[0] === String(process.pid)) fs.unlinkSync(PID_FILE);
  } catch {}
}
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

function listen(port, triesLeft) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && triesLeft > 0) listen(port + 1, triesLeft - 1);
    else throw err;
  });
  server.listen(port, HOST, () => {
    fs.writeFileSync(PID_FILE, `${process.pid} ${port}\n`);
    const url = `http://${HOST}:${port}/`;
    console.log(`TiaraCAD running at ${url}  (stop with: tiaracad-stop)`);
    if (!process.env.NO_OPEN) {
      const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open';
      exec(`${opener} ${url}`, () => {});
    }
  });
}

listen(START_PORT, MAX_TRIES);
