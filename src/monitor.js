'use strict';

const EventEmitter = require('events');
const { probe } = require('./probe');
const { appendSample } = require('./store');
const { getWifiSsid, getMachineName, invalidateWifiCache } = require('./network');
const { localDateString } = require('./stats');

const INTERVAL_MS = parseInt(process.env.PING_INTERVAL_MS || '1000', 10);

function localTimeParts(d = new Date()) {
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  const s = String(d.getSeconds()).padStart(2, '0');
  return { fecha: localDateString(d), hora: `${h}:${m}:${s}`, iso: d.toISOString() };
}

class Monitor extends EventEmitter {
  constructor() {
    super();
    this.state = 'idle';
    this._timer = null;
    this._machine = getMachineName();
    this._runningTick = false;
    this._liveMinuteKey = null;
    this._liveMinuteOk = 0;
    this._liveMinuteFail = 0;
  }

  getState() {
    return this.state;
  }

  getLiveMinuteStats() {
    return {
      label: this._liveMinuteKey,
      ok: this._liveMinuteOk,
      fail: this._liveMinuteFail,
      total: this._liveMinuteOk + this._liveMinuteFail,
    };
  }

  _rollLiveMinute(horaHHMMSS) {
    const key = horaHHMMSS.slice(0, 5);
    if (this._liveMinuteKey !== key) {
      this._liveMinuteKey = key;
      this._liveMinuteOk = 0;
      this._liveMinuteFail = 0;
    }
  }

  _bumpLiveMinute(record) {
    this._rollLiveMinute(record.hora);
    if (record.ok) this._liveMinuteOk += 1;
    else this._liveMinuteFail += 1;
  }

  _clearTimer() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
  }

  /**
   * Un ping cada INTERVAL_MS como mínimo entre el inicio de uno y el del siguiente.
   * setInterval solapaba ejecuciones si el ping tardaba >1s y podía duplicar muestras por segundo.
   */
  _queueNext(delayMs) {
    if (this.state !== 'running') return;
    this._clearTimer();
    this._timer = setTimeout(() => {
      this._timer = null;
      if (this.state !== 'running') return;
      this._tick()
        .then(() => {
          if (this.state === 'running') this._queueNext(INTERVAL_MS);
        })
        .catch(() => {
          if (this.state === 'running') this._queueNext(INTERVAL_MS);
        });
    }, delayMs);
  }

  start() {
    if (this.state === 'running') return;
    this._clearTimer();
    invalidateWifiCache();
    this._liveMinuteKey = null;
    this._liveMinuteOk = 0;
    this._liveMinuteFail = 0;
    this.state = 'running';
    this.emit('state', { state: this.state });
    this._queueNext(0);
  }

  pause() {
    this._clearTimer();
    if (this.state === 'running') {
      this.state = 'paused';
      this.emit('state', { state: this.state });
    }
  }

  stop() {
    this._clearTimer();
    this.state = 'idle';
    this._liveMinuteKey = null;
    this._liveMinuteOk = 0;
    this._liveMinuteFail = 0;
    this.emit('state', { state: this.state });
  }

  async _tick() {
    if (this.state !== 'running' || this._runningTick) return;
    this._runningTick = true;
    try {
      const [result, red] = await Promise.all([probe(), getWifiSsid()]);
      const { fecha, hora, iso } = localTimeParts();
      const record = {
        fecha,
        hora,
        timestamp: iso,
        red: red || null,
        maquina: this._machine,
        ok: result.ok,
        latencyMs: result.latencyMs,
        error: result.error || null,
      };
      this._bumpLiveMinute(record);
      appendSample(record);
      this.emit('sample', record);
    } catch (e) {
      const { fecha, hora, iso } = localTimeParts();
      const record = {
        fecha,
        hora,
        timestamp: iso,
        red: null,
        maquina: this._machine,
        ok: false,
        latencyMs: null,
        error: e.message || 'tick_error',
      };
      this._bumpLiveMinute(record);
      appendSample(record);
      this.emit('sample', record);
    } finally {
      this._runningTick = false;
    }
  }
}

module.exports = { Monitor, INTERVAL_MS };
