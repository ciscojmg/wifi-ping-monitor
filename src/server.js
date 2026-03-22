'use strict';

const express = require('express');
const path = require('path');
const { Monitor } = require('./monitor');
const store = require('./store');
const stats = require('./stats');
const { getWifiMeta, getWifiSsid } = require('./network');

const PORT = parseInt(process.env.PORT || '3000', 10);
const app = express();
const monitor = new Monitor();
const sseClients = new Set();

function broadcastSse(obj) {
  const line = `data: ${JSON.stringify(obj)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(line);
    } catch (_) {
      sseClients.delete(res);
    }
  }
}

monitor.on('sample', (record) => {
  broadcastSse({
    type: 'sample',
    record,
    liveMinute: { ...monitor.getLiveMinuteStats(), source: 'monitor' },
  });
});

monitor.on('state', (payload) => {
  broadcastSse({ type: 'state', ...payload });
});

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/status', (req, res) => {
  const state = monitor.getState();
  const body = { state };
  if (state === 'running') {
    body.liveMinute = { ...monitor.getLiveMinuteStats(), source: 'monitor' };
  }
  res.json(body);
});

app.get('/api/network', (req, res) => {
  getWifiSsid()
    .then((red) => {
      res.json({ red, ...getWifiMeta() });
    })
    .catch(() => {
      res.json({ red: null, ...getWifiMeta() });
    });
});

const WORK_HOUR_START = 8;
const WORK_HOUR_END = 17;

function isWithinWorkHours() {
  const h = new Date().getHours();
  return h >= WORK_HOUR_START && h < WORK_HOUR_END;
}

app.post('/api/monitor/start', (req, res) => {
  if (!isWithinWorkHours()) {
    res.status(403).json({
      ok: false,
      error: 'Fuera del horario laboral. Solo se puede iniciar entre las 08:00 y las 16:59.',
    });
    return;
  }
  monitor.start();
  res.json({ ok: true, state: monitor.getState() });
});

app.post('/api/monitor/pause', (req, res) => {
  monitor.pause();
  res.json({ ok: true, state: monitor.getState() });
});

app.post('/api/monitor/stop', (req, res) => {
  monitor.stop();
  res.json({ ok: true, state: monitor.getState() });
});

function lastNonNullRed(samples) {
  for (let i = samples.length - 1; i >= 0; i--) {
    const r = samples[i].red;
    if (r != null && String(r).trim() !== '') return r;
  }
  return null;
}

app.get('/api/samples', (req, res) => {
  const today = stats.localDateString();
  const fecha = (req.query.fecha || req.query.date || today).toString();
  const page = req.query.page;
  const pageSize = req.query.pageSize || req.query.page_size;

  if (page != null || pageSize != null) {
    const result = store.readSamplesPageNewestFirst(
      fecha,
      page || '1',
      pageSize || '50'
    );
    return res.json({
      fecha,
      page: result.page,
      pageSize: result.pageSize,
      total: result.total,
      totalPages: result.totalPages,
      samples: result.samples,
    });
  }

  const limit = req.query.limit || '150';
  const rows = store.readRecentSamples(fecha, limit);
  res.json({ fecha, limit: parseInt(limit, 10) || 150, samples: rows });
});

app.get('/api/stats', (req, res) => {
  const today = stats.localDateString();
  const from = (req.query.from || today).toString();
  const to = (req.query.to || from).toString();
  const samples = store.readSamplesInRange(from, to);
  const body = stats.buildStats(samples, { fecha: to });
  body.lastRed = lastNonNullRed(samples);
  body.wifiMeta = getWifiMeta();
  body.liveMinute =
    monitor.getState() === 'running'
      ? { ...monitor.getLiveMinuteStats(), source: 'monitor' }
      : stats.countSamplesInCurrentMinute(samples);
  if (samples.length) {
    const last = samples[samples.length - 1];
    body.lastSampleHora = last.hora;
    body.lastSampleTimestamp = last.timestamp || null;
  }

  if (req.query.compare === '1') {
    const p = to.split('-').map((x) => parseInt(x, 10));
    const dt = new Date(p[0], p[1] - 1, p[2]);
    dt.setDate(dt.getDate() - 1);
    const prevStr = stats.localDateString(dt);
    const prevSamples = store.readSamplesInRange(prevStr, prevStr);
    body.kpisYesterday = stats.computeKpis(prevSamples);
  }

  res.json(body);
});

app.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  sseClients.add(res);
  const hello = { type: 'hello', state: monitor.getState() };
  if (monitor.getState() === 'running') {
    hello.liveMinute = { ...monitor.getLiveMinuteStats(), source: 'monitor' };
  }
  res.write(`data: ${JSON.stringify(hello)}\n\n`);
  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch (_) {
      clearInterval(keepAlive);
      sseClients.delete(res);
    }
  }, 25000);
  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  });
});

app.listen(PORT, () => {
  console.log(`Observatorio listo: http://127.0.0.1:${PORT}`);
});
