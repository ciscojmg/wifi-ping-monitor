(function () {
  const $ = (id) => document.getElementById(id);

  const elUptime = $('kpi-uptime');
  const elUptimeSub = $('kpi-uptime-sub');
  const elLatency = $('kpi-latency');
  const elLatencySub = $('kpi-latency-sub');
  const elDisconnects = $('kpi-disconnects');
  const elDisconnectsSub = $('kpi-disconnects-sub');
  const elKpiMinuteOk = $('kpi-minute-ok');
  const elKpiMinuteOkSub = $('kpi-minute-ok-sub');
  const elKpiMinuteFail = $('kpi-minute-fail');
  const elKpiMinuteFailSub = $('kpi-minute-fail-sub');
  const elHeatmapRoot = $('heatmap-root');
  const elHeatmapDesc = $('heatmap-desc');
  const elRange = $('heatmap-range');
  const elUpdated = $('heatmap-updated');
  const elLiveBadge = $('live-badge');
  const elLiveDot = $('live-dot');
  const elLiveLabel = $('live-label');
  const elHeaderSsid = $('header-ssid');
  const elPingBody = $('ping-log-body');
  const elPingShell = $('ping-shell');
  const elPingPageInfo = $('ping-page-info');
  const elPingPrev = $('ping-prev');
  const elPingNext = $('ping-next');
  const elPingPageSize = $('ping-page-size');
  const btnRefreshLog = $('btn-refresh-log');

  const btnStart = $('btn-start');
  const btnPause = $('btn-pause');
  const btnStop = $('btn-stop');

  let statsTimer = null;
  const STATS_DEBOUNCE_MS = 250;

  let pingPage = 1;
  let pingPageSize = 25;
  let pingTotal = 0;
  let pingTotalPages = 1;
  let monitorState = 'idle';

  let heatmapTooltipEl = null;
  let heatmapTooltipTarget = null;
  let heatmapMoveRaf = null;

  let heatmapActiveTimer = null;
  let lastPingHM = { h: null, m: null };
  let heatmapHourRange = { start: 8, end: 17 };

  const WORK_HOUR_START = 8;
  const WORK_HOUR_END = 17;

  function isWithinWorkHours() {
    const h = new Date().getHours();
    return h >= WORK_HOUR_START && h < WORK_HOUR_END;
  }

  function parseHMFromHora(horaStr) {
    if (!horaStr || typeof horaStr !== 'string') return null;
    const p = horaStr.split(':');
    if (p.length < 2) return null;
    const h = parseInt(p[0], 10);
    const m = parseInt(p[1], 10);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return { h, m };
  }

  function clearHeatmapActiveTimer() {
    if (heatmapActiveTimer) {
      clearInterval(heatmapActiveTimer);
      heatmapActiveTimer = null;
    }
  }

  function updateHeatmapActiveHighlight() {
    const wrap = elHeatmapRoot.querySelector('.overflow-x-auto');
    if (!wrap) return;
    wrap.querySelectorAll('.heatmap-cell-active').forEach((el) => el.classList.remove('heatmap-cell-active'));
    let h;
    let m;
    if (monitorState === 'running') {
      const d = new Date();
      h = d.getHours();
      m = d.getMinutes();
    } else if (lastPingHM.h != null && lastPingHM.m != null) {
      h = lastPingHM.h;
      m = lastPingHM.m;
    } else {
      return;
    }
    if (h < heatmapHourRange.start || h >= heatmapHourRange.end) return;
    const cell = wrap.querySelector(`[data-heatmap-tip][data-hour="${h}"][data-minute="${m}"]`);
    if (cell) cell.classList.add('heatmap-cell-active');
  }

  function scheduleHeatmapActivePulse() {
    clearHeatmapActiveTimer();
    updateHeatmapActiveHighlight();
    if (monitorState === 'running') {
      heatmapActiveTimer = setInterval(updateHeatmapActiveHighlight, 1000);
    }
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function cellGreenStyle(ok, fail) {
    const t = ok + fail;
    if (t === 0) {
      return { backgroundColor: 'rgba(69, 70, 77, 0.5)', empty: true };
    }
    const r = ok / t;
    const R = Math.round(18 + 60 * r);
    const G = Math.round(32 + 190 * r);
    const B = Math.round(28 + 135 * r);
    return { backgroundColor: `rgb(${R},${G},${B})`, empty: false };
  }

  function setHeaderSsid(red) {
    if (!elHeaderSsid) return;
    const label = red && String(red).trim() ? red : 'Sin SSID';
    elHeaderSsid.textContent = `Red: ${label}`;
    elHeaderSsid.setAttribute('title', label);
  }

  function setMonitorRunningUi(running) {
    document.body.classList.toggle('monitor-running', running);
    if (elPingShell) elPingShell.classList.toggle('ping-log-active', running);
  }

  function ensureHeatmapTooltip() {
    if (heatmapTooltipEl) return heatmapTooltipEl;
    heatmapTooltipEl = document.createElement('div');
    heatmapTooltipEl.id = 'heatmap-custom-tooltip';
    heatmapTooltipEl.className =
      'fixed opacity-0 pointer-events-none transition-opacity duration-100 rounded-lg border border-primary/35 bg-[#171f33] shadow-2xl shadow-black/50 px-3 py-2 text-left';
    heatmapTooltipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(heatmapTooltipEl);
    return heatmapTooltipEl;
  }

  function hideHeatmapTooltip() {
    if (!heatmapTooltipEl) return;
    heatmapTooltipEl.classList.add('opacity-0');
    heatmapTooltipTarget = null;
  }

  function showHeatmapTooltip(html, clientX, clientY) {
    const el = ensureHeatmapTooltip();
    el.innerHTML = html;
    el.classList.remove('opacity-0');
    requestAnimationFrame(() => positionHeatmapTooltip(clientX, clientY));
  }

  function positionHeatmapTooltip(clientX, clientY) {
    if (!heatmapTooltipEl) return;
    const pad = 14;
    const w = heatmapTooltipEl.offsetWidth || 200;
    const h = heatmapTooltipEl.offsetHeight || 80;
    let x = clientX + pad;
    let y = clientY + pad;
    if (x + w > window.innerWidth - 8) x = clientX - w - pad;
    if (y + h > window.innerHeight - 8) y = clientY - h - pad;
    if (x < 8) x = 8;
    if (y < 8) y = 8;
    heatmapTooltipEl.style.left = `${x}px`;
    heatmapTooltipEl.style.top = `${y}px`;
  }

  function bindHeatmapTooltipOnWrap(wrap) {
    const onEnter = (e) => {
      const cell = e.target.closest('[data-heatmap-tip]');
      if (!cell || !wrap.contains(cell)) return;
      heatmapTooltipTarget = cell;
      const hour = cell.getAttribute('data-hour');
      const minute = cell.getAttribute('data-minute');
      const ok = cell.getAttribute('data-ok');
      const fail = cell.getAttribute('data-fail');
      const total = parseInt(cell.getAttribute('data-total') || '0', 10);
      const rate = cell.getAttribute('data-rate');
      const pct = total > 0 ? `${(parseFloat(rate) * 100).toFixed(1)}%` : '—';
      const warn =
        total > 60
          ? '<div class="text-amber-300/95 text-[10px] mt-2 leading-snug">Más de 60 muestras en el minuto: suele haber <strong>varios procesos</strong> <code class="text-[9px]">node</code> o intervalo &lt; 1 s. Deja solo un <code class="text-[9px]">npm start</code>.</div>'
          : '';
      const html = `
        <div class="text-[10px] font-bold uppercase tracking-widest text-primary mb-1">Minuto ${pad2(hour)}:${pad2(minute)}</div>
        <div class="text-xs text-on-surface space-y-0.5">
          <div><span class="text-tertiary font-semibold">Aciertos:</span> ${ok}</div>
          <div><span class="text-error/90 font-semibold">Fallos:</span> ${fail}</div>
          <div class="text-outline text-[11px] pt-1 border-t border-outline-variant/30 mt-1">Total: ${total} · Éxito: ${pct}</div>
        </div>${warn}`;
      showHeatmapTooltip(html, e.clientX, e.clientY);
    };
    const onLeave = (e) => {
      const cell = e.target.closest('[data-heatmap-tip]');
      if (!cell || !wrap.contains(cell)) return;
      const rel = e.relatedTarget;
      if (rel && cell.contains(rel)) return;
      if (rel && wrap.contains(rel) && rel.closest && rel.closest('[data-heatmap-tip]')) return;
      hideHeatmapTooltip();
    };
    const onMove = (e) => {
      if (!heatmapTooltipTarget || !heatmapTooltipEl || heatmapTooltipEl.classList.contains('opacity-0')) return;
      if (heatmapMoveRaf) cancelAnimationFrame(heatmapMoveRaf);
      heatmapMoveRaf = requestAnimationFrame(() => {
        heatmapMoveRaf = null;
        positionHeatmapTooltip(e.clientX, e.clientY);
      });
    };
    wrap.addEventListener('mouseover', onEnter);
    wrap.addEventListener('mouseout', onLeave);
    wrap.addEventListener('mousemove', onMove);
  }

  function renderHeatmap(heatmap) {
    clearHeatmapActiveTimer();
    elHeatmapRoot.innerHTML = '';
    if (!heatmap || heatmap.mode !== 'minute-grid' || !heatmap.hourRows || heatmap.hourRows.length === 0) {
      elHeatmapRoot.innerHTML =
        '<p class="text-secondary text-sm">Sin datos en el rango del mapa. Inicia el test y genera muestras entre las horas configuradas (por defecto 08:00–16:59).</p>';
      return;
    }

    const { startHour, endHour, hourRows, minuteTickLabels } = heatmap;
    heatmapHourRange.start = startHour;
    heatmapHourRange.end = endHour;
    const ticks = new Set(minuteTickLabels || [0, 10, 20, 30, 40, 50]);

    if (elHeatmapDesc) {
      elHeatmapDesc.textContent = `Cada fila es una hora (${pad2(startHour)}:00–${pad2(endHour - 1)}:59). Cada columna es un minuto (0–59).`;
    }

    const wrap = document.createElement('div');
    wrap.className = 'overflow-x-auto pb-2 -mx-1 px-1';

    const grid = document.createElement('div');
    grid.style.display = 'grid';
    grid.style.gridTemplateColumns = `52px repeat(60, minmax(4px, 1fr))`;
    grid.style.gap = '3px';
    grid.style.alignItems = 'stretch';
    grid.style.minWidth = '520px';

    const corner = document.createElement('div');
    corner.className = 'text-[8px] text-outline self-end pb-0.5';
    corner.textContent = 'Hora →';
    corner.setAttribute('title', 'Primera columna: hora. Arriba: número de minuto (0–59).');
    grid.appendChild(corner);

    for (let m = 0; m < 60; m++) {
      const lab = document.createElement('div');
      lab.className =
        'text-[8px] font-bold text-outline text-center leading-none min-w-0 ' +
        (m % 10 === 0 ? 'border-l border-outline-variant/40' : '');
      lab.textContent = ticks.has(m) ? String(m) : '';
      grid.appendChild(lab);
    }

    for (const row of hourRows) {
      const hLab = document.createElement('div');
      hLab.className =
        'text-[10px] font-bold uppercase tracking-wider text-primary self-center text-right pr-1 border-r border-outline-variant/30';
      hLab.textContent = `${pad2(row.hour)}:00`;
      grid.appendChild(hLab);

      for (let m = 0; m < 60; m++) {
        const cellData = row.minutes[m];
        const cell = document.createElement('div');
        const st = cellGreenStyle(cellData.ok, cellData.fail);
        cell.style.backgroundColor = st.backgroundColor;
        cell.style.minHeight = '22px';
        cell.style.borderRadius = '2px';
        cell.style.transition = 'transform 0.12s ease, box-shadow 0.12s ease';
        if (m % 10 === 0) cell.style.boxShadow = 'inset 1px 0 0 rgba(148,163,184,0.15)';
        cell.className =
          'heatmap-cell-data cursor-crosshair hover:ring-1 hover:ring-primary/60 hover:z-10 hover:scale-y-110';
        cell.setAttribute('data-heatmap-tip', '1');
        cell.setAttribute('data-hour', String(row.hour));
        cell.setAttribute('data-minute', String(cellData.minute));
        cell.setAttribute('data-ok', String(cellData.ok));
        cell.setAttribute('data-fail', String(cellData.fail));
        cell.setAttribute('data-total', String(cellData.count));
        cell.setAttribute('data-rate', String(cellData.successRate));
        grid.appendChild(cell);
      }
    }

    bindHeatmapTooltipOnWrap(wrap);
    wrap.appendChild(grid);
    elHeatmapRoot.appendChild(wrap);
    scheduleHeatmapActivePulse();
  }

  function formatUptime(pct) {
    if (pct == null || Number.isNaN(pct)) return '—';
    return `${pct.toFixed(2)}%`;
  }

  function applyKpis(kpis, kpisYesterday) {
    elUptime.textContent = formatUptime(kpis.uptimePct);
    elDisconnects.textContent =
      kpis.disconnects != null ? String(kpis.disconnects).padStart(2, '0') : '—';

    if (kpis.avgLatencyMs != null && !Number.isNaN(kpis.avgLatencyMs)) {
      elLatency.textContent = String(Math.round(kpis.avgLatencyMs));
    } else {
      elLatency.textContent = '—';
    }

    if (kpisYesterday && kpisYesterday.uptimePct != null && kpis.uptimePct != null) {
      const d = kpis.uptimePct - kpisYesterday.uptimePct;
      const sign = d >= 0 ? '+' : '';
      elUptimeSub.textContent = `${sign}${d.toFixed(2)}% respecto a ayer`;
    } else {
      elUptimeSub.textContent =
        kpis.totalSamples > 0 ? 'Datos de hoy (archivo)' : 'Sin datos hoy';
    }

    if (kpis.avgLatencyMs != null && kpis.avgLatencyMs < 120) {
      elLatencySub.textContent = 'Conexión estable';
    } else if (kpis.avgLatencyMs != null) {
      elLatencySub.textContent = 'Latencia alta';
    } else {
      elLatencySub.textContent = 'Sin datos de latencia';
    }

    elDisconnectsSub.textContent =
      kpis.totalSamples > 0
        ? `${kpis.successCount}/${kpis.totalSamples} correctos hoy`
        : 'Sin muestras hoy';
  }

  function applyLiveMinute(lm) {
    if (!lm || !elKpiMinuteOk || !elKpiMinuteFail) return;
    const ok = lm.ok != null ? lm.ok : 0;
    const fail = lm.fail != null ? lm.fail : 0;
    const total = lm.total != null ? lm.total : ok + fail;
    elKpiMinuteOk.textContent = String(ok);
    elKpiMinuteFail.textContent = String(fail);
    const label = lm.label ? `Minuto ${lm.label}` : 'Minuto —';
    const src =
      lm.source === 'monitor'
        ? 'contador en vivo'
        : monitorState === 'paused'
          ? 'archivo (pausado)'
          : 'archivo del día';
    if (elKpiMinuteOkSub) elKpiMinuteOkSub.textContent = `${label} · ${src}`;
    if (elKpiMinuteFailSub) {
      elKpiMinuteFailSub.textContent =
        total > 60
          ? 'Supera 60: revisa un solo servidor'
          : 'Objetivo: hasta ~60 pings/min';
    }
  }

  function applyMonitorButtonState(state) {
    const buttons = [btnStart, btnPause, btnStop];
    const ring = 'ring-2';
    const ringOff = 'ring-offset-2';
    const dim = 'opacity-[0.52]';
    const bright = 'opacity-100';
    buttons.forEach((b) => {
      if (!b) return;
      b.classList.remove(
        ring,
        'ring-tertiary-fixed',
        'ring-amber-200',
        'ring-error',
        ringOff,
        'ring-offset-[#2d3449]',
        'shadow-lg',
        'shadow-tertiary/25',
        'brightness-110',
        dim,
        bright
      );
      b.classList.add(bright);
    });
    if (state === 'running') {
      btnStart.classList.add(ring, 'ring-tertiary-fixed', ringOff, 'ring-offset-[#2d3449]', 'shadow-lg', 'shadow-tertiary/20');
      btnPause.classList.add(dim);
      btnStop.classList.add(dim);
    } else if (state === 'paused') {
      btnPause.classList.add(ring, 'ring-amber-200', ringOff, 'ring-offset-[#2d3449]', 'shadow-lg', 'brightness-110');
      btnStart.classList.add(dim);
      btnStop.classList.add(dim);
    } else {
      btnStop.classList.add(ring, 'ring-error', ringOff, 'ring-offset-[#2d3449]', 'shadow-md');
      btnStart.classList.add('opacity-95');
      btnPause.classList.add('opacity-95');
    }
  }

  function rowFromSample(r, flash) {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-surface-container-highest/40';
    if (flash) tr.classList.add('ping-row-flash');
    tr.dataset.key = `${r.timestamp || ''}|${r.hora}|${r.latencyMs}`;
    const ok = Boolean(r.ok);
    const lat =
      r.latencyMs != null && !Number.isNaN(r.latencyMs) ? `${Math.round(r.latencyMs)} ms` : '—';
    const err = r.error ? String(r.error).slice(0, 80) : '—';
    tr.innerHTML = `
      <td class="px-4 py-2 font-mono text-xs text-primary">${r.hora || '—'}</td>
      <td class="px-4 py-2 text-xs text-secondary max-w-[140px] truncate" title="${r.red || ''}">${r.red || '—'}</td>
      <td class="px-4 py-2"><span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${
        ok ? 'bg-tertiary/20 text-tertiary' : 'bg-error/20 text-error'
      }">${ok ? 'OK' : 'FALLO'}</span></td>
      <td class="px-4 py-2 font-mono text-xs">${lat}</td>
      <td class="px-4 py-2 text-xs text-on-surface-variant truncate max-w-[160px]" title="${r.maquina || ''}">${
      r.maquina || '—'
    }</td>
      <td class="px-4 py-2 text-xs text-outline font-mono truncate max-w-[200px]" title="${err}">${err}</td>
    `;
    return tr;
  }

  function renderPingTable(samples) {
    elPingBody.innerHTML = '';
    samples.forEach((s) => elPingBody.appendChild(rowFromSample(s, false)));
  }

  function updatePaginationUi() {
    if (!elPingPageInfo) return;
    if (pingTotal === 0) {
      elPingPageInfo.textContent = 'Sin muestras hoy.';
    } else {
      elPingPageInfo.textContent = `Página ${pingPage} de ${pingTotalPages} · ${pingTotal} muestras · orden: más recientes primero`;
    }
    if (elPingPrev) elPingPrev.disabled = pingPage <= 1;
    if (elPingNext) elPingNext.disabled = pingPage >= pingTotalPages || pingTotalPages === 0;
  }

  async function fetchSamplesPage(page, opts) {
    const day = todayStr();
    const p = page != null ? page : pingPage;
    const size = opts && opts.pageSize != null ? opts.pageSize : pingPageSize;
    try {
      const res = await fetch(
        `/api/samples?fecha=${encodeURIComponent(day)}&page=${encodeURIComponent(p)}&pageSize=${encodeURIComponent(size)}`
      );
      const data = await res.json();
      pingPage = data.page || 1;
      pingPageSize = data.pageSize || size;
      pingTotal = data.total || 0;
      pingTotalPages = data.totalPages || 1;
      if (elPingPageSize && String(elPingPageSize.value) !== String(pingPageSize)) {
        elPingPageSize.value = String(pingPageSize);
      }
      renderPingTable(data.samples || []);
      updatePaginationUi();
    } catch (e) {
      console.error(e);
    }
  }

  async function fetchStats() {
    const day = todayStr();
    try {
      const res = await fetch(`/api/stats?from=${encodeURIComponent(day)}&to=${encodeURIComponent(day)}&compare=1`);
      const data = await res.json();
      applyKpis(data.kpis, data.kpisYesterday);
      if (data.liveMinute) applyLiveMinute(data.liveMinute);
      renderHeatmap(data.heatmap);
      if (data.lastRed) setHeaderSsid(data.lastRed);
      const sh = data.heatmap && data.heatmap.startHour;
      const eh = data.heatmap && data.heatmap.endHour;
      if (sh != null && eh != null) {
        elRange.textContent = `Rango: ${pad2(sh)}:00 – ${pad2(eh - 1)}:59 · hora local`;
      }
      if (data.lastSampleHora) {
        elUpdated.textContent = `Último ping: ${data.lastSampleHora} · ${data.fecha || day}`;
        const parsed = parseHMFromHora(data.lastSampleHora);
        if (parsed) lastPingHM = parsed;
      }
    } catch (e) {
      console.error(e);
    }
  }

  function scheduleStatsRefresh() {
    if (statsTimer) clearTimeout(statsTimer);
    statsTimer = setTimeout(() => {
      fetchStats();
      fetchSamplesPage(pingPage);
      statsTimer = null;
    }, STATS_DEBOUNCE_MS);
  }

  function setLiveUi(state) {
    monitorState = state || 'idle';
    const running = monitorState === 'running';
    setMonitorRunningUi(running);
    applyMonitorButtonState(monitorState);

    elLiveLabel.textContent =
      monitorState === 'running'
        ? 'Sistema en vivo · OK'
        : monitorState === 'paused'
          ? 'Pausado'
          : 'Inactivo';
    elLiveDot.classList.remove('bg-tertiary', 'bg-amber-400', 'bg-outline-variant', 'status-pulse');
    elLiveBadge.classList.remove('border-tertiary/20', 'bg-tertiary/10');
    if (monitorState === 'running') {
      elLiveDot.classList.add('bg-tertiary', 'status-pulse');
      elLiveBadge.classList.add('border-tertiary/20', 'bg-tertiary/10');
    } else if (monitorState === 'paused') {
      elLiveDot.classList.add('bg-amber-400');
    } else {
      elLiveDot.classList.add('bg-outline-variant');
    }
    scheduleHeatmapActivePulse();
  }

  async function postMonitor(path) {
    try {
      const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Error al ejecutar la acción');
        return;
      }
      if (data.state) setLiveUi(data.state);
      fetchStats();
      fetchSamplesPage(1);
      pingPage = 1;
    } catch (e) {
      console.error(e);
    }
  }

  btnStart.addEventListener('click', () => {
    if (!isWithinWorkHours()) {
      alert(`Fuera del horario laboral. Solo se puede iniciar entre las 08:00 y las 16:59.`);
      return;
    }
    postMonitor('/api/monitor/start');
  });
  btnPause.addEventListener('click', () => postMonitor('/api/monitor/pause'));
  btnStop.addEventListener('click', () => postMonitor('/api/monitor/stop'));
  btnRefreshLog.addEventListener('click', () => fetchSamplesPage(pingPage));

  if (elPingPrev) {
    elPingPrev.addEventListener('click', () => {
      if (pingPage > 1) fetchSamplesPage(pingPage - 1);
    });
  }
  if (elPingNext) {
    elPingNext.addEventListener('click', () => {
      if (pingPage < pingTotalPages) fetchSamplesPage(pingPage + 1);
    });
  }
  if (elPingPageSize) {
    elPingPageSize.addEventListener('change', () => {
      pingPageSize = parseInt(elPingPageSize.value, 10) || 25;
      fetchSamplesPage(1, { pageSize: pingPageSize });
    });
  }

  const es = new EventSource('/api/stream');
  es.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'hello') {
        if (msg.state) setLiveUi(msg.state);
        if (msg.liveMinute) applyLiveMinute(msg.liveMinute);
      }
      if (msg.type === 'state' && msg.state) setLiveUi(msg.state);
      if (msg.type === 'sample' && msg.record) {
        const r = msg.record;
        if (msg.liveMinute) applyLiveMinute(msg.liveMinute);
        if (r.red) setHeaderSsid(r.red);
        elUpdated.textContent = `Último ping: ${r.hora} · ${r.fecha || todayStr()}`;
        const hm = parseHMFromHora(r.hora);
        if (hm) {
          lastPingHM = hm;
          updateHeatmapActiveHighlight();
        }
        if (pingPage === 1) {
          const tr = rowFromSample(r, true);
          elPingBody.insertBefore(tr, elPingBody.firstChild);
          if (elPingBody.rows.length > pingPageSize) {
            elPingBody.removeChild(elPingBody.lastChild);
          }
          pingTotal += 1;
          pingTotalPages = Math.max(1, Math.ceil(pingTotal / pingPageSize));
          updatePaginationUi();
          setTimeout(() => tr.classList.remove('ping-row-flash'), 900);
        }
        scheduleStatsRefresh();
      }
    } catch (e) {
      /* ignore */
    }
  };

  window.addEventListener('scroll', () => hideHeatmapTooltip(), true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideHeatmapTooltip();
  });

  fetch('/api/status')
    .then((r) => r.json())
    .then((d) => {
      if (d.state) setLiveUi(d.state);
      else applyMonitorButtonState('idle');
      if (d.liveMinute) applyLiveMinute(d.liveMinute);
    })
    .catch(() => applyMonitorButtonState('idle'));

  fetch('/api/network')
    .then((r) => r.json())
    .then((d) => {
      if (d && d.red) setHeaderSsid(d.red);
    })
    .catch(() => {});

  if (elPingPageSize) {
    pingPageSize = parseInt(elPingPageSize.value, 10) || 25;
  }

  fetchStats().then(() => fetchSamplesPage(1));
  setInterval(() => {
    fetchStats();
    fetchSamplesPage(pingPage);
  }, 30000);
})();
