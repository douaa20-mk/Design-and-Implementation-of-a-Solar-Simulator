/* ═══════════════════════════════════════════════════════════════
   Solar Simulator Dashboard — script.js
   
   HOW TO USE WITH REAL HARDWARE:
   ─────────────────────────────────────────────────────────────
   All simulated values come from the readSensors() function.
   When you connect your Arduino / ESP32:
   
   Option A — Serial (Web Serial API):
     Replace readSensors() body with real serial port reads.
     See section "// ── HARDWARE INTERFACE ──" below.
   
   Option B — WebSocket (ESP32 WiFi):
     Connect a WebSocket to your ESP32 IP, parse JSON messages
     and update the sensorState object.
   
   Option C — HTTP polling (ESP32 web server):
     Use fetch() to GET /data from your ESP32 endpoint.
   
   Variable to replace: sensorState (updated in readSensors)
   Motor commands  : sendMotorCommand(direction, steps)
═══════════════════════════════════════════════════════════════ */

'use strict';

/* ══════════════════════════════════════════
   1. APPLICATION STATE
══════════════════════════════════════════ */
const appState = {
  running: false,        // acquisition active?
  sampleCount: 0,
  startTime: null,
  elapsedTimer: null,
  acquisitionTimer: null,
  sampleRate: 1000,      // ms between samples
  distance: 30,          // cm — lamp to cell
  stepSize: 2,
  dataLog: [],           // all acquired rows
  maxLogRows: 200,
};

/* Live sensor values — REPLACE these in readSensors() for hardware */
const sensorState = {
  irradiance:  0,   // W/m²
  temperature: 0,   // °C
  voltage:     0,   // V
  current:     0,   // mA
  power:       0,   // mW
};

/* Statistics */
const stats = {
  irr:  { min: Infinity, max: -Infinity, sum: 0, n: 0 },
  temp: { min: Infinity, max: -Infinity, sum: 0, n: 0 },
};

/* I-V sweep data buffer */
let ivSweepData = { voltage: [], current: [], power: [] };

/* ══════════════════════════════════════════
   2. HARDWARE INTERFACE  ← Replace this section
══════════════════════════════════════════ */

/**
 * readSensors()
 * Called every sampleRate ms while acquisition is running.
 * 
 * ── SIMULATED MODE (current) ──────────────────────────────────
 * Generates physically plausible randomised values based on
 * distance and a base irradiance derived from inverse-square law.
 * 
 * ── REAL HARDWARE (Arduino / ESP32) ──────────────────────────
 * Replace the body of this function with one of:
 *
 *  A) Web Serial API (USB):
 *     const line = await serialReader.readline();
 *     const [G, T, V, I] = line.split(',').map(Number);
 *
 *  B) Fetch from ESP32 HTTP server:
 *     const res  = await fetch('http://192.168.1.x/data');
 *     const {G, T, V, I} = await res.json();
 *
 *  C) WebSocket (already connected):
 *     Values pushed via wsMessage event (see setupWebSocket below)
 *
 * Then set:
 *     sensorState.irradiance  = G;
 *     sensorState.temperature = T;
 *     sensorState.voltage     = V;
 *     sensorState.current     = I;
 *     sensorState.power       = V * I;
 */
function readSensors() {
  /* ── Simulated inverse-square irradiance model ── */
  const REF_DIST   = 10;   // cm at which irradiance = 1000 W/m²
  const REF_IRR    = 1000;
  const baseIrr    = REF_IRR * Math.pow(REF_DIST / appState.distance, 2);
  const noise      = () => (Math.random() - 0.5) * 4;

  sensorState.irradiance  = Math.max(0, +(baseIrr + noise()).toFixed(1));
  sensorState.temperature = +(25 + (sensorState.irradiance / 1000) * 12 + noise() * 0.3).toFixed(1);

  /* ── Simulated I-V point (single operating point) ── */
  const Isc  = (sensorState.irradiance / 1000) * 260;   // mA
  const Voc  = 0.58 - (sensorState.temperature - 25) * 0.002;  // V
  const V_op = Voc * 0.72 + noise() * 0.005;            // ~Vmpp
  const I_op = Isc * 0.92 + noise() * 0.5;
  const P_op = V_op * I_op;

  sensorState.voltage = +V_op.toFixed(4);
  sensorState.current = +I_op.toFixed(2);
  sensorState.power   = +P_op.toFixed(3);
}

/**
 * sendMotorCommand(direction, steps)
 * 
 * ── SIMULATED MODE ───────────────────────────────────────────
 * Just updates the distance state locally.
 * 
 * ── REAL HARDWARE ────────────────────────────────────────────
 * Replace with your actual command:
 *
 *  Serial:    serialWriter.write(`MOVE,${direction},${steps}\n`);
 *  HTTP:      fetch(`http://esp32/motor?dir=${direction}&steps=${steps}`);
 *  WebSocket: ws.send(JSON.stringify({cmd:'move', dir:direction, steps}));
 */
function sendMotorCommand(direction, steps) {
  const delta = direction === 'closer' ? -steps : +steps;
  appState.distance = Math.max(5, Math.min(100, appState.distance + delta));

  /* Motor LED animation */
  const led = document.getElementById('motor-led');
  const txt = document.getElementById('motor-txt');
  led.classList.add('running');
  txt.textContent = direction === 'closer' ? '▲ Moving closer…' : '▼ Moving farther…';
  setPillState('pill-motor', 'warning', 'MOVING');

  setTimeout(() => {
    led.classList.remove('running');
    txt.textContent = 'Motor idle';
    setPillState('pill-motor', '', 'IDLE');
  }, 600);

  updateDistanceUI();
}

/* ══════════════════════════════════════════
   3. CHART SETUP
══════════════════════════════════════════ */

Chart.defaults.color = '#8892A4';
Chart.defaults.font.family = "'Share Tech Mono', monospace";
Chart.defaults.font.size = 11;

const CHART_OPTS = (xLabel, yLabel) => ({
  responsive: true,
  maintainAspectRatio: false,
  animation: { duration: 300 },
  interaction: { mode: 'index', intersect: false },
  plugins: {
    legend: { display: false },
    tooltip: {
      backgroundColor: '#1E2535',
      borderColor: 'rgba(255,255,255,0.1)',
      borderWidth: 1,
      padding: 10,
      titleFont: { family: "'Share Tech Mono', monospace", size: 11 },
      bodyFont:  { family: "'Share Tech Mono', monospace", size: 11 },
    },
  },
  scales: {
    x: {
      title: { display: true, text: xLabel, color: '#8892A4' },
      grid:  { color: 'rgba(255,255,255,0.04)' },
      ticks: { maxTicksLimit: 8 },
    },
    y: {
      title: { display: true, text: yLabel, color: '#8892A4' },
      grid:  { color: 'rgba(255,255,255,0.06)' },
    },
  },
});

/* I–V Chart */
const ivCtx = document.getElementById('ivChart').getContext('2d');
const ivChart = new Chart(ivCtx, {
  type: 'line',
  data: {
    labels: [],
    datasets: [{
      label: 'Current (mA)',
      data: [],
      borderColor: '#00D4FF',
      backgroundColor: 'rgba(0,212,255,0.08)',
      borderWidth: 2,
      pointRadius: 3,
      pointBackgroundColor: '#00D4FF',
      fill: true,
      tension: 0.3,
    }],
  },
  options: {
    ...CHART_OPTS('Voltage (V)', 'Current (mA)'),
  },
});

/* P–V Chart */
const pvCtx = document.getElementById('pvChart').getContext('2d');
const pvChart = new Chart(pvCtx, {
  type: 'line',
  data: {
    labels: [],
    datasets: [{
      label: 'Power (mW)',
      data: [],
      borderColor: '#00E676',
      backgroundColor: 'rgba(0,230,118,0.08)',
      borderWidth: 2,
      pointRadius: 3,
      pointBackgroundColor: '#00E676',
      fill: true,
      tension: 0.3,
    }],
  },
  options: {
    ...CHART_OPTS('Voltage (V)', 'Power (mW)'),
  },
});

/* ══════════════════════════════════════════
   4. I–V SWEEP  (simulated full curve)
══════════════════════════════════════════ */
function runIVSweep() {
  const btn = document.getElementById('btn-sweep');
  btn.disabled = true;
  btn.textContent = '⏳ Sweeping…';

  const Isc = (sensorState.irradiance / 1000) * 260;
  const Voc = 0.58 - (sensorState.temperature - 25) * 0.002;
  const n   = 1.3;  // diode ideality
  const Vt  = 0.02585;

  const voltages = [];
  const currents = [];
  const powers   = [];

  /* Generate I-V points from 0 → Voc */
  const steps = 50;
  for (let i = 0; i <= steps; i++) {
    const V = (i / steps) * Voc;
    /* Single-diode model approximation */
    const I = Math.max(0, Isc - Isc * (Math.exp(V / (n * Vt)) - 1) / (Math.exp(Voc / (n * Vt)) - 1));
    const P = V * I;
    voltages.push(+V.toFixed(4));
    currents.push(+I.toFixed(3));
    powers.push(+P.toFixed(4));
  }

  ivSweepData = { voltage: voltages, current: currents, power: powers };

  /* Update charts */
  ivChart.data.labels   = voltages.map(v => v.toFixed(3));
  ivChart.data.datasets[0].data = currents;
  ivChart.update();

  pvChart.data.labels   = voltages.map(v => v.toFixed(3));
  pvChart.data.datasets[0].data = powers;
  pvChart.update();

  /* Compute MPP */
  const pmaxIdx = powers.indexOf(Math.max(...powers));
  const Pmax = powers[pmaxIdx];
  const Vmpp = voltages[pmaxIdx];
  const Impp = currents[pmaxIdx];
  const FF   = Pmax / (Voc * Isc);
  const cellArea = 0.0004; // m² — 2x2 cm cell
  const eta  = (Pmax / 1000) / (sensorState.irradiance * cellArea) * 100;

  document.getElementById('val-voc').textContent  = Voc.toFixed(3);
  document.getElementById('val-vmpp').textContent = Vmpp.toFixed(3);
  document.getElementById('val-isc').textContent  = Isc.toFixed(1);
  document.getElementById('val-impp').textContent = Impp.toFixed(1);
  document.getElementById('val-pmax').textContent = (Pmax * 1000).toFixed(2);
  document.getElementById('val-ff').textContent   = FF.toFixed(3);
  document.getElementById('val-eta').textContent  = isFinite(eta) ? eta.toFixed(2) : '--';

  setTimeout(() => {
    btn.disabled = false;
    btn.textContent = '🔄 Run I–V Sweep';
  }, 800);
}

/* ══════════════════════════════════════════
   5. ACQUISITION LOOP
══════════════════════════════════════════ */
function startAcquisition() {
  appState.running    = true;
  appState.sampleCount = 0;
  appState.startTime  = Date.now();
  appState.dataLog    = [];
  clearLog();

  document.getElementById('btn-start').disabled = true;
  document.getElementById('btn-stop').disabled  = false;

  setPillState('pill-lamp', 'active', 'ON');
  setPillState('pill-acq',  'active', 'RUNNING');
  document.getElementById('lamp-state').textContent  = 'ON';
  document.getElementById('motor-state').textContent = 'READY';

  appState.acquisitionTimer = setInterval(acquisitionTick, appState.sampleRate);

  appState.elapsedTimer = setInterval(() => {
    const s = Math.floor((Date.now() - appState.startTime) / 1000);
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    document.getElementById('elapsed').textContent = `${mm}:${ss}`;
  }, 1000);
}

function stopAcquisition() {
  appState.running = false;
  clearInterval(appState.acquisitionTimer);
  clearInterval(appState.elapsedTimer);

  document.getElementById('btn-start').disabled = false;
  document.getElementById('btn-stop').disabled  = true;

  setPillState('pill-lamp', '', 'OFF');
  setPillState('pill-acq',  '', 'STOPPED');
  document.getElementById('lamp-state').textContent = 'OFF';
}

function acquisitionTick() {
  /* Read (simulated) sensors */
  readSensors();  // ← Replace body of this function for real hardware

  const ts = new Date();

  /* Update statistics */
  updateStat(stats.irr,  sensorState.irradiance);
  updateStat(stats.temp, sensorState.temperature);
  appState.sampleCount++;

  /* Update UI cards */
  setCard('irr',  sensorState.irradiance,  1000, 'W/m²');
  setCard('temp', sensorState.temperature, 80,   '°C');
  setCard('volt', sensorState.voltage,     0.6,  'V');
  setCard('curr', sensorState.current,     260,  'mA');
  setCard('pwr',  sensorState.power * 1000, 150, 'mW');

  updateStatDisplays();
  document.getElementById('sample-count').textContent = appState.sampleCount;

  /* Log row */
  const row = {
    n:    appState.sampleCount,
    time: ts.toTimeString().slice(0, 8),
    G:    sensorState.irradiance,
    T:    sensorState.temperature,
    V:    sensorState.voltage,
    I:    sensorState.current,
    P:    +(sensorState.power * 1000).toFixed(3),
    d:    appState.distance,
  };
  appState.dataLog.push(row);
  addLogRow(row);

  if (appState.sampleCount % 10 === 1) runIVSweep();  // Auto-sweep every 10 samples
}

/* ══════════════════════════════════════════
   6. UI UPDATE HELPERS
══════════════════════════════════════════ */
function setCard(id, value, maxVal, _unit) {
  document.getElementById(`val-${id}`).textContent =
    isNaN(value) ? '---' : Number(value).toFixed(id === 'volt' ? 4 : id === 'pwr' ? 2 : 1);

  const pct = Math.min(100, Math.max(0, (value / maxVal) * 100));
  const bar = document.getElementById(`bar-${id}`);
  if (bar) bar.style.width = pct + '%';
}

function updateStat(s, val) {
  if (val < s.min) s.min = val;
  if (val > s.max) s.max = val;
  s.sum += val;
  s.n++;
}

function updateStatDisplays() {
  ['irr', 'temp'].forEach(k => {
    const s = stats[k];
    if (s.n === 0) return;
    document.getElementById(`min-${k}`).textContent = s.min.toFixed(1);
    document.getElementById(`max-${k}`).textContent = s.max.toFixed(1);
    document.getElementById(`avg-${k}`).textContent = (s.sum / s.n).toFixed(1);
  });
}

function setPillState(pillId, cls, label) {
  const pill  = document.getElementById(pillId);
  const state = pill.querySelector('.pill-state');
  pill.className = 'status-pill' + (cls ? ` ${cls}` : '');
  state.textContent = label;
}

function updateDistanceUI() {
  const d   = appState.distance;
  const pct = ((d - 5) / 95) * 100;  // 5..100 cm → 0..100%

  document.getElementById('val-dist').textContent = d;

  /* Beam width = inverse: closer → wider beam representation */
  const beamPct = Math.max(5, 90 - pct);
  document.getElementById('dv-beam').style.width   = beamPct + '%';
  document.getElementById('dv-slider').style.left  = beamPct + '%';
}

/* ══════════════════════════════════════════
   7. DATA LOG
══════════════════════════════════════════ */
function addLogRow(row) {
  const tbody = document.getElementById('log-body');

  /* Remove placeholder */
  const empty = tbody.querySelector('.log-empty');
  if (empty) empty.remove();

  /* Limit displayed rows */
  while (tbody.rows.length >= 50) tbody.deleteRow(tbody.rows.length - 1);

  const tr = document.createElement('tr');
  tr.className = 'new-row';
  tr.innerHTML = `
    <td>${row.n}</td>
    <td>${row.time}</td>
    <td>${row.G}</td>
    <td>${row.T}</td>
    <td>${row.V}</td>
    <td>${row.I}</td>
    <td>${row.P}</td>
    <td>${row.d}</td>
  `;
  tbody.insertBefore(tr, tbody.firstChild);
  setTimeout(() => tr.classList.remove('new-row'), 800);

  document.getElementById('log-count').textContent =
    `${appState.dataLog.length} entr${appState.dataLog.length !== 1 ? 'ies' : 'y'}`;
}

function clearLog() {
  const tbody = document.getElementById('log-body');
  tbody.innerHTML =
    '<tr class="log-empty"><td colspan="8">No data yet. Press Start to begin acquisition.</td></tr>';
  document.getElementById('log-count').textContent = '0 entries';

  /* Reset stats */
  Object.keys(stats).forEach(k => {
    stats[k] = { min: Infinity, max: -Infinity, sum: 0, n: 0 };
  });
  appState.sampleCount = 0;
  document.getElementById('sample-count').textContent = '0';
  document.getElementById('elapsed').textContent = '00:00';
}

/* ══════════════════════════════════════════
   8. EXPORT
══════════════════════════════════════════ */
function exportCSV() {
  if (!appState.dataLog.length) { alert('No data to export yet.'); return; }
  const header = '#,Time,G(W/m2),T(°C),V(V),I(mA),P(mW),d(cm)\n';
  const rows   = appState.dataLog.map(r =>
    `${r.n},${r.time},${r.G},${r.T},${r.V},${r.I},${r.P},${r.d}`
  ).join('\n');
  downloadFile('solar_simulator_data.csv', header + rows, 'text/csv');
}

function exportJSON() {
  if (!appState.dataLog.length) { alert('No data to export yet.'); return; }
  const payload = {
    project: 'Design and Implementation of a Solar Simulator',
    exportedAt: new Date().toISOString(),
    sampleRate_ms: appState.sampleRate,
    totalSamples: appState.dataLog.length,
    measurements: appState.dataLog,
    ivSweep: ivSweepData,
  };
  downloadFile('solar_simulator_data.json', JSON.stringify(payload, null, 2), 'application/json');
}

function downloadFile(name, content, type) {
  const blob = new Blob([content], { type });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/* ══════════════════════════════════════════
   9. CLOCK
══════════════════════════════════════════ */
function updateClock() {
  const now  = new Date();
  document.getElementById('live-clock').textContent =
    now.toTimeString().slice(0, 8);
  document.getElementById('live-date').textContent =
    now.toDateString();
}

/* ══════════════════════════════════════════
   10. EVENT LISTENERS
══════════════════════════════════════════ */
document.getElementById('btn-start').addEventListener('click', startAcquisition);
document.getElementById('btn-stop').addEventListener('click',  stopAcquisition);

document.getElementById('btn-closer').addEventListener('click', () => {
  sendMotorCommand('closer', appState.stepSize);
});
document.getElementById('btn-farther').addEventListener('click', () => {
  sendMotorCommand('farther', appState.stepSize);
});

document.getElementById('step-range').addEventListener('input', function () {
  appState.stepSize = +this.value;
  document.getElementById('step-label').textContent = this.value + ' cm';
});

document.getElementById('rate-select').addEventListener('change', function () {
  appState.sampleRate = +this.value;
  document.getElementById('sample-rate').textContent =
    this.options[this.selectedIndex].text;
  if (appState.running) {
    clearInterval(appState.acquisitionTimer);
    appState.acquisitionTimer = setInterval(acquisitionTick, appState.sampleRate);
  }
});

document.getElementById('btn-sweep').addEventListener('click', () => {
  readSensors();
  runIVSweep();
});

document.getElementById('btn-export-csv').addEventListener('click',  exportCSV);
document.getElementById('btn-export-json').addEventListener('click', exportJSON);
document.getElementById('btn-clear').addEventListener('click', () => {
  if (appState.running) { alert('Stop acquisition before clearing.'); return; }
  clearLog();
  appState.dataLog = [];
  ivChart.data.labels = [];
  ivChart.data.datasets[0].data = [];
  ivChart.update();
  pvChart.data.labels = [];
  pvChart.data.datasets[0].data = [];
  pvChart.update();
});

/* ══════════════════════════════════════════
   11. INIT
══════════════════════════════════════════ */
(function init() {
  updateClock();
  setInterval(updateClock, 1000);
  updateDistanceUI();

  /* Boot: run one sweep to populate charts immediately */
  readSensors();
  runIVSweep();

  console.log('%c☀ Solar Simulator Dashboard loaded', 'color:#FFB800;font-size:14px;font-weight:bold');
  console.log('%cReplace readSensors() in script.js to connect real hardware.', 'color:#8892A4');
})();

/* ══════════════════════════════════════════
   12. WEBSOCKET TEMPLATE  (disabled — uncomment for ESP32)
══════════════════════════════════════════ */
/*
function setupWebSocket(ip = '192.168.1.100', port = 81) {
  const ws = new WebSocket(`ws://${ip}:${port}`);

  ws.onmessage = (event) => {
    try {
      const d = JSON.parse(event.data);
      // Expected JSON from ESP32: {"G":850.2,"T":28.4,"V":0.4521,"I":218.3}
      sensorState.irradiance  = d.G;
      sensorState.temperature = d.T;
      sensorState.voltage     = d.V;
      sensorState.current     = d.I;
      sensorState.power       = d.V * d.I / 1000;
    } catch (e) { console.error('WS parse error', e); }
  };

  ws.onerror = (e) => console.error('WebSocket error', e);
  ws.onclose = ()  => setTimeout(() => setupWebSocket(ip, port), 3000); // auto-reconnect
  return ws;
}
// const ws = setupWebSocket('192.168.1.100');
*/

/* ══════════════════════════════════════════
   13. WEB SERIAL TEMPLATE  (disabled — uncomment for Arduino USB)
══════════════════════════════════════════ */
/*
async function setupSerial() {
  const port   = await navigator.serial.requestPort();
  await port.open({ baudRate: 9600 });
  const reader = port.readable.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value);
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      // Expected Arduino Serial.println: "G,T,V,I" e.g. "850.2,28.4,0.452,218.3"
      const parts = line.trim().split(',').map(Number);
      if (parts.length === 4) {
        sensorState.irradiance  = parts[0];
        sensorState.temperature = parts[1];
        sensorState.voltage     = parts[2];
        sensorState.current     = parts[3];
        sensorState.power       = parts[2] * parts[3] / 1000;
      }
    }
  }
}
// document.getElementById('btn-connect-serial').addEventListener('click', setupSerial);
*/
