'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.resolve(process.cwd(), process.env.DATA_DIR || 'data');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function pathForDate(fecha) {
  return path.join(DATA_DIR, `${fecha}.jsonl`);
}

function appendSample(record) {
  ensureDataDir();
  const line = JSON.stringify(record) + '\n';
  const file = pathForDate(record.fecha);
  fs.appendFileSync(file, line, 'utf8');
}

function readSamplesForFile(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split('\n').filter(Boolean);
  const out = [];
  for (const line of lines) {
    try {
      out.push(JSON.parse(line));
    } catch (_) {
      /* skip bad line */
    }
  }
  return out;
}

function listDateFiles() {
  ensureDataDir();
  return fs
    .readdirSync(DATA_DIR)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => f.replace(/\.jsonl$/, ''))
    .sort();
}

function readSamplesInRange(fechaFrom, fechaTo) {
  ensureDataDir();
  const files = listDateFiles();
  const from = fechaFrom || files[0];
  const to = fechaTo || files[files.length - 1];
  if (!from || !to) return [];

  const all = [];
  for (const name of files) {
    if (name < from || name > to) continue;
    const samples = readSamplesForFile(path.join(DATA_DIR, `${name}.jsonl`));
    all.push(...samples);
  }
  return all.sort((a, b) => {
    const ta = a.timestamp || `${a.fecha}T${a.hora}`;
    const tb = b.timestamp || `${b.fecha}T${b.hora}`;
    return ta.localeCompare(tb);
  });
}

function readSamplesForDay(fecha) {
  return readSamplesForFile(pathForDate(fecha));
}

function readRecentSamples(fecha, limit) {
  const n = Math.max(1, Math.min(parseInt(limit, 10) || 100, 2000));
  const all = readSamplesForDay(fecha);
  if (all.length <= n) return all;
  return all.slice(-n);
}

/** Página 1 = muestras más recientes primero */
function readSamplesPageNewestFirst(fecha, page, pageSize) {
  const all = readSamplesForFile(pathForDate(fecha));
  const total = all.length;
  const size = Math.min(Math.max(1, parseInt(pageSize, 10) || 50), 500);
  let p = Math.max(1, parseInt(page, 10) || 1);
  const totalPages = Math.max(1, Math.ceil(total / size));
  if (p > totalPages) p = totalPages;
  const rev = all.slice().reverse();
  const start = (p - 1) * size;
  const samples = rev.slice(start, start + size);
  return {
    samples,
    total,
    page: p,
    pageSize: size,
    totalPages,
  };
}

module.exports = {
  DATA_DIR,
  appendSample,
  readSamplesInRange,
  readSamplesForDay,
  readRecentSamples,
  readSamplesPageNewestFirst,
  pathForDate,
  ensureDataDir,
};
