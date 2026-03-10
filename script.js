// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const DOT_COLOR      = '#FFFFFF'; // white for all dots
const CHILD_COLOR    = '#FFFFFF'; // white (small dots)
const GEN_SIZES      = [null, 80, 30, 10, 5]; // px per generation (1-indexed)
const MAX_GEN        = 4;         // gen 4 is final — no more breaking
const BREAK_COUNT    = 10;        // children spawned per click
const FLOAT_SPEED    = 0.6;       // max px/frame for drifting
const DOT_COUNT      = 10;        // number of initial dots

// Audio Config
const CLAP_THRESHOLD = 0.25;      // Amplitude threshold for a clap (0.0 to 1.0)
const CLAP_COOLDOWN  = 350;       // ms between allowed shatters
let lastClapTime     = 0;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const floatingDots = new Set(); // dots that move
const staticDots   = [];         // placed (non-moving) dots for overlap checks
let rafId = null;
let audioContext = null;
let isListening = false;

// ---------------------------------------------------------------------------
// Audio Logic
// ---------------------------------------------------------------------------

async function toggleAudio() {
  const btn = document.getElementById('audio-control');
  
  if (isListening) {
    isListening = false;
    btn.classList.remove('active');
    if (audioContext) audioContext.close();
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioContext.createMediaStreamSource(stream);
    const analyser = audioContext.createAnalyser();
    
    analyser.fftSize = 256;
    source.connect(analyser);

    isListening = true;
    btn.classList.add('active');
    
    startClapDetection(analyser);
  } catch (err) {
    console.error('Microphone access denied:', err);
    alert('Microphone access is required for clap detection.');
  }
}

function startClapDetection(analyser) {
  const bufferLength = analyser.frequencyBinCount;
  const dataArray = new Uint8Array(bufferLength);

  function check() {
    if (!isListening) return;

    analyser.getByteFrequencyData(dataArray);
    
    // Simple peak detection: calculate average volume
    let sum = 0;
    for (let i = 0; i < bufferLength; i++) {
      sum += dataArray[i];
    }
    const average = sum / bufferLength / 255; // Normalize to 0-1

    const now = Date.now();
    if (average > CLAP_THRESHOLD && (now - lastClapTime) > CLAP_COOLDOWN) {
      lastClapTime = now;
      shatterRandomDot();
    }

    requestAnimationFrame(check);
  }

  check();
}

function shatterRandomDot() {
  // Find all shatterable dots (generations 1, 2, 3)
  const shatterable = [];
  
  // Check floating dots
  for (const dot of floatingDots) {
    if (dot.generation < MAX_GEN) shatterable.push(dot);
  }
  
  // Check static dots
  for (const dot of staticDots) {
    if (dot.generation < MAX_GEN) shatterable.push(dot);
  }

  if (shatterable.length > 0) {
    const target = shatterable[Math.floor(Math.random() * shatterable.length)];
    shatter(target);
  }
}

document.getElementById('audio-control').onclick = toggleAudio;


// ---------------------------------------------------------------------------
// Dot factory
// ---------------------------------------------------------------------------

function createDot({ x, y, size, color, vx = 0, vy = 0, floats = false, generation = 1 }) {
  const el = document.createElement('div');
  el.className = 'dot';
  el.style.width      = size + 'px';
  el.style.height     = size + 'px';
  el.style.background = color;
  el.style.left       = (x - size / 2) + 'px';
  el.style.top        = (y - size / 2) + 'px';
  document.body.appendChild(el);

  const dot = { el, x, y, size, color, vx, vy, floats, generation };

  if (floats) floatingDots.add(dot);
  else        staticDots.push(dot);

  return dot;
}

// ---------------------------------------------------------------------------
// Placement helper — find the emptiest random spot that doesn't overlap
// ---------------------------------------------------------------------------

// Returns the distance between two dot center points minus their radii sum.
// Negative → they overlap.
function clearance(ax, ay, ar, bx, by, br) {
  const dx = ax - bx, dy = ay - by;
  return Math.sqrt(dx * dx + dy * dy) - ar - br;
}

// Try CANDIDATES random positions; return the one with the most clearance
// from every existing static dot (i.e. deepest into empty space).
const CANDIDATES = 60;

function bestEmptyPosition(radius) {
  const margin = radius;
  const W = window.innerWidth  - margin;
  const H = window.innerHeight - margin;

  let bestX = margin + Math.random() * (W - margin);
  let bestY = margin + Math.random() * (H - margin);
  let bestScore = -Infinity;

  for (let attempt = 0; attempt < CANDIDATES; attempt++) {
    const cx = margin + Math.random() * (W - margin);
    const cy = margin + Math.random() * (H - margin);

    // Score = minimum clearance to any existing static dot
    // (if no static dots yet, score by distance from screen edges)
    let minClear = Infinity;
    if (staticDots.length === 0) {
      minClear = Math.min(cx - margin, W - cx, cy - margin, H - cy);
    } else {
      for (const d of staticDots) {
        const c = clearance(cx, cy, radius, d.x, d.y, d.size / 2);
        if (c < minClear) minClear = c;
      }
    }

    if (minClear > bestScore) {
      bestScore = minClear;
      bestX = cx;
      bestY = cy;
    }
  }

  return { x: bestX, y: bestY };
}

// ---------------------------------------------------------------------------
// Shatter: break a dot into static smaller children
// ---------------------------------------------------------------------------

function shatter(dot) {
  // Gen 4 is final — clicking does nothing
  if (dot.generation >= MAX_GEN) return;

  dot.el.remove();
  floatingDots.delete(dot);
  const si = staticDots.indexOf(dot);
  if (si !== -1) staticDots.splice(si, 1);

  const childGen  = dot.generation + 1;
  const childSize = GEN_SIZES[childGen];
  const childRadius = childSize / 2;

  for (let i = 0; i < BREAK_COUNT; i++) {
    const { x, y } = bestEmptyPosition(childRadius);
    createDot({ x, y, size: childSize, color: CHILD_COLOR, floats: false, generation: childGen });
  }
}

// ---------------------------------------------------------------------------
// Float loop — runs continuously, all floating dots drift & bounce
// ---------------------------------------------------------------------------

function floatTick() {
  for (const dot of floatingDots) {
    dot.x += dot.vx;
    dot.y += dot.vy;

    const half = dot.size / 2;

    // Bounce off walls
    if (dot.x - half < 0) { dot.x = half; dot.vx = Math.abs(dot.vx); }
    if (dot.x + half > window.innerWidth)  { dot.x = window.innerWidth  - half; dot.vx = -Math.abs(dot.vx); }
    if (dot.y - half < 0) { dot.y = half; dot.vy = Math.abs(dot.vy); }
    if (dot.y + half > window.innerHeight) { dot.y = window.innerHeight - half; dot.vy = -Math.abs(dot.vy); }

    dot.el.style.left = (dot.x - half) + 'px';
    dot.el.style.top  = (dot.y - half) + 'px';
  }

  rafId = requestAnimationFrame(floatTick);
}

// ---------------------------------------------------------------------------
// Init — grid layout of floating dots
// ---------------------------------------------------------------------------

function init() {
  const pad  = GEN_SIZES[1];

  for (let i = 0; i < DOT_COUNT; i++) {
    const x = pad + Math.random() * (window.innerWidth  - pad * 2);
    const y = pad + Math.random() * (window.innerHeight - pad * 2);

    const angle = Math.random() * Math.PI * 2;
    const speed = FLOAT_SPEED * (0.5 + Math.random() * 0.5);

    createDot({
      x, y,
      size: GEN_SIZES[1],
      color: DOT_COLOR,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      floats: true,
      generation: 1,
    });
  }

  floatTick();
}

init();
