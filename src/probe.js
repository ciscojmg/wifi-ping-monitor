'use strict';

const { spawn } = require('child_process');
const https = require('https');
const http = require('http');
const { URL } = require('url');

const PROBE_MODE = (process.env.PROBE_MODE || 'icmp').toLowerCase();
const PING_HOST = process.env.PING_HOST || 'google.com';
const HTTP_PROBE_URL = process.env.HTTP_PROBE_URL || 'https://www.google.com/generate_204';

function parsePingMs(output) {
  const text = output.toString();
  const m = text.match(/time[=<]([\d.]+)\s*ms/i);
  if (m) return parseFloat(m[1], 10);
  const m2 = text.match(/=\s*([\d.]+)\s*ms/);
  if (m2) return parseFloat(m2[1], 10);
  return null;
}

function pingIcmp(host) {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const isDarwin = process.platform === 'darwin';

    let args;
    if (isWin) {
      args = ['-n', '1', '-w', '3000', host];
    } else if (isDarwin) {
      args = ['-c', '1', '-W', '3000', host];
    } else {
      args = ['-c', '1', '-W', '3', host];
    }

    const bin = isWin ? 'ping' : 'ping';
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const t = setTimeout(() => {
      child.kill('SIGKILL');
    }, 4000);

    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.on('data', (d) => {
      err += d;
    });
    child.on('error', (e) => {
      clearTimeout(t);
      resolve({ ok: false, latencyMs: null, error: e.message });
    });
    child.on('close', (code) => {
      clearTimeout(t);
      if (code === 0) {
        const ms = parsePingMs(out);
        if (ms != null && !Number.isNaN(ms)) {
          resolve({ ok: true, latencyMs: ms, error: null });
        } else {
          resolve({ ok: false, latencyMs: null, error: 'unparsed_ping_output' });
        }
      } else {
        const msg = (err || out || `exit_${code}`).toString().trim().slice(0, 200);
        resolve({ ok: false, latencyMs: null, error: msg || 'ping_failed' });
      }
    });
  });
}

function probeHttp(urlStr) {
  return new Promise((resolve) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch (e) {
      resolve({ ok: false, latencyMs: null, error: 'bad_url' });
      return;
    }
    const lib = u.protocol === 'https:' ? https : http;
    const started = Date.now();
    const req = lib.request(
      {
        method: 'HEAD',
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        timeout: 5000,
        headers: { 'User-Agent': 'wifi-ping-monitor/1.0' },
      },
      (res) => {
        res.resume();
        const ms = Date.now() - started;
        const ok = res.statusCode >= 200 && res.statusCode < 400;
        resolve({ ok, latencyMs: ok ? ms : null, error: ok ? null : `http_${res.statusCode}` });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, latencyMs: null, error: 'timeout' });
    });
    req.on('error', (e) => {
      resolve({ ok: false, latencyMs: null, error: e.message });
    });
    req.end();
  });
}

async function probe() {
  if (PROBE_MODE === 'http') {
    return probeHttp(HTTP_PROBE_URL);
  }
  const r = await pingIcmp(PING_HOST);
  if (!r.ok && process.env.PROBE_FALLBACK_HTTP === '1') {
    return probeHttp(HTTP_PROBE_URL);
  }
  return r;
}

module.exports = { probe, pingIcmp, probeHttp, PING_HOST, PROBE_MODE };
