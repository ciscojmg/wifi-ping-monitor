'use strict';

/** Rango horario del heatmap: filas = cada hora, columnas = 60 minutos (0–59). end exclusivo. */
const HEATMAP_START_HOUR = parseInt(process.env.HEATMAP_START_HOUR || '8', 10);
const HEATMAP_END_HOUR = parseInt(process.env.HEATMAP_END_HOUR || '17', 10);

function localDateString(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Prefer fecha+hora (local del registro) antes que timestamp ISO */
function parseSampleTime(s) {
  if (s.fecha && s.hora) {
    const t = Date.parse(`${s.fecha}T${s.hora}`);
    if (!Number.isNaN(t)) return new Date(t);
  }
  if (s.timestamp) {
    const t = Date.parse(s.timestamp);
    if (!Number.isNaN(t)) return new Date(t);
  }
  return null;
}

/** Muestras del minuto de reloj actual (hora local del servidor). */
function countSamplesInCurrentMinute(samples, now = new Date()) {
  const h = now.getHours();
  const mi = now.getMinutes();
  let ok = 0;
  let fail = 0;
  for (const s of samples) {
    const d = parseSampleTime(s);
    if (!d) continue;
    if (d.getHours() !== h || d.getMinutes() !== mi) continue;
    if (s.ok) ok += 1;
    else fail += 1;
  }
  return {
    label: `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`,
    ok,
    fail,
    total: ok + fail,
    source: 'file',
  };
}

function computeKpis(samples) {
  const total = samples.length;
  if (total === 0) {
    return {
      uptimePct: null,
      avgLatencyMs: null,
      disconnects: 0,
      totalSamples: 0,
      successCount: 0,
    };
  }
  let success = 0;
  let latSum = 0;
  let latN = 0;
  let transitions = 0;
  let prevOk = true;

  for (let i = 0; i < samples.length; i++) {
    const ok = Boolean(samples[i].ok);
    if (ok) {
      success += 1;
      const ms = samples[i].latencyMs;
      if (typeof ms === 'number' && !Number.isNaN(ms)) {
        latSum += ms;
        latN += 1;
      }
    }
    if (i === 0) {
      prevOk = ok;
    } else {
      if (prevOk && !ok) transitions += 1;
      prevOk = ok;
    }
  }

  return {
    uptimePct: (100 * success) / total,
    avgLatencyMs: latN > 0 ? Math.round((latSum / latN) * 1000) / 1000 : null,
    disconnects: transitions,
    totalSamples: total,
    successCount: success,
  };
}

/**
 * Heatmap: una fila por hora (start..end-1), 60 celdas por minuto.
 * Cada celda acumula ok/fail en ese minuto concreto (hora local).
 */
function buildHeatmap(samples) {
  const start = HEATMAP_START_HOUR;
  const end = HEATMAP_END_HOUR;
  const numHours = end - start;
  if (numHours <= 0) {
    return {
      mode: 'minute-grid',
      startHour: start,
      endHour: end,
      hourRows: [],
      minuteTickLabels: [0, 10, 20, 30, 40, 50, 59],
    };
  }

  const grid = Array.from({ length: numHours }, () =>
    Array.from({ length: 60 }, () => ({ ok: 0, fail: 0 }))
  );

  for (const s of samples) {
    const d = parseSampleTime(s);
    if (!d) continue;
    const h = d.getHours();
    const m = d.getMinutes();
    if (h < start || h >= end || m < 0 || m > 59) continue;
    const ri = h - start;
    const cell = grid[ri][m];
    if (s.ok) cell.ok += 1;
    else cell.fail += 1;
  }

  const hourRows = grid.map((minuteCells, ri) => {
    const hour = start + ri;
    const minutes = minuteCells.map((c, mi) => {
      const count = c.ok + c.fail;
      const successRate = count > 0 ? c.ok / count : 0;
      return {
        minute: mi,
        ok: c.ok,
        fail: c.fail,
        count,
        successRate,
      };
    });
    return { hour, minutes };
  });

  return {
    mode: 'minute-grid',
    startHour: start,
    endHour: end,
    hourRows,
    minuteTickLabels: [0, 10, 20, 30, 40, 50, 59],
  };
}

function buildStats(samples, options = {}) {
  const kpis = computeKpis(samples);
  const heatmap = options.skipHeatmap ? null : buildHeatmap(samples);
  return {
    fecha: options.fecha || localDateString(),
    kpis,
    heatmap,
  };
}

module.exports = {
  computeKpis,
  buildHeatmap,
  buildStats,
  localDateString,
  countSamplesInCurrentMinute,
};
