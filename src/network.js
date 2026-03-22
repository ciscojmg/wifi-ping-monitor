'use strict';

const { execFile } = require('child_process');
const os = require('os');
const fs = require('fs');
const path = require('path');

const CACHE_MS = parseInt(process.env.SSID_CACHE_MS || '45000', 10);

const AIRPORT =
  '/System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/Resources/airport';

let cachedSsid = null;
let cachedAt = 0;
let cachedDevice = null;

function parseNetworksetupOutput(stdout) {
  const s = stdout.toString();
  const m = s.match(/Current Wi-Fi Network:\s*(.+)\s*$/im);
  if (m) return m[1].trim();
  if (/not associated|You are not associated|AirPort is off/i.test(s)) return null;
  return null;
}

function parseListHardwarePorts(stdout) {
  const out = [];
  const lines = stdout.toString().split('\n');
  let currentPort = null;
  for (const line of lines) {
    const hp = line.match(
      /^\s*(?:Hardware Port|Puerto de hardware|Puerto):\s*(.+)\s*$/i
    );
    if (hp) {
      currentPort = hp[1].trim();
      continue;
    }
    const dev = line.match(/^\s*(?:Device|Dispositivo):\s*(\w+)\s*$/i);
    if (dev && currentPort) {
      out.push({ port: currentPort, device: dev[1].trim() });
      currentPort = null;
    }
  }
  return out;
}

function getDarwinWifiDevices() {
  return new Promise((resolve) => {
    execFile('networksetup', ['-listallhardwareports'], { timeout: 8000 }, (err, stdout) => {
      if (err || !stdout) {
        resolve(['en0', 'en1']);
        return;
      }
      const ports = parseListHardwarePorts(stdout);
      const wifi = ports
        .filter((p) =>
          /wi-?fi|airport|wlan|inal[áa]mbrica|wireless|802\.11/i.test(p.port)
        )
        .map((p) => p.device);
      const ordered = [];
      for (const d of wifi) {
        if (!ordered.includes(d)) ordered.push(d);
      }
      for (const fallback of ['en0', 'en1', 'en2']) {
        if (!ordered.includes(fallback)) ordered.push(fallback);
      }
      resolve(ordered.length ? ordered : ['en0']);
    });
  });
}

function tryGetAirportNetwork(device) {
  return new Promise((resolve) => {
    execFile('networksetup', ['-getairportnetwork', device], { timeout: 5000 }, (err, stdout) => {
      if (err) {
        resolve(null);
        return;
      }
      resolve(parseNetworksetupOutput(stdout));
    });
  });
}

function tryAirportI() {
  return new Promise((resolve) => {
    if (!fs.existsSync(AIRPORT)) {
      resolve(null);
      return;
    }
    execFile(AIRPORT, ['-I'], { timeout: 5000 }, (err, stdout) => {
      if (err || !stdout) {
        resolve(null);
        return;
      }
      const s = stdout.toString();
      const m = s.match(/^\s*SSID:\s*(.+)\s*$/im);
      if (m) return resolve(m[1].trim());
      resolve(null);
    });
  });
}

async function resolveSsidDarwin() {
  const devices = await getDarwinWifiDevices();
  for (const device of devices) {
    const ssid = await tryGetAirportNetwork(device);
    if (ssid) {
      cachedDevice = device;
      return ssid;
    }
  }
  const fromAirport = await tryAirportI();
  if (fromAirport) return fromAirport;
  return null;
}

function invalidateWifiCache() {
  cachedSsid = null;
  cachedAt = 0;
  cachedDevice = null;
}

function getWifiSsid() {
  return new Promise((resolve) => {
    const now = Date.now();
    if (cachedAt > 0 && now - cachedAt < CACHE_MS) {
      resolve(cachedSsid);
      return;
    }

    if (process.platform !== 'darwin') {
      cachedSsid = null;
      cachedAt = now;
      resolve(null);
      return;
    }

    resolveSsidDarwin()
      .then((ssid) => {
        cachedAt = Date.now();
        cachedSsid = ssid;
        resolve(ssid);
      })
      .catch(() => {
        cachedAt = Date.now();
        cachedSsid = null;
        resolve(null);
      });
  });
}

function getWifiMeta() {
  return { device: cachedDevice, cacheMs: CACHE_MS };
}

function getMachineName() {
  return os.hostname();
}

module.exports = {
  getWifiSsid,
  getMachineName,
  getWifiMeta,
  invalidateWifiCache,
  CACHE_MS,
};
