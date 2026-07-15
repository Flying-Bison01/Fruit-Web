import React, { useEffect, useRef, useState, useCallback } from 'react';

/**
 * Ball Ninja — Dual Blade Ultra Edition
 * --------------------------------------------------------------
 * Upgraded with a high-performance fullscreen layout, responsive styling,
 * hyper-fast arcade physics, and smooth MediaPipe tracking.
 */

const WIDTH = 960;
const HEIGHT = 720;

// Upgraded to faster, snappy arcade physics
const GRAVITY = 0.42; 
const TRAIL_LENGTH = 15;
const MAX_MISSED = 15;
const INITIAL_SPAWN_INTERVAL = 1400; 
const MIN_SPAWN_INTERVAL = 500;
const SPAWN_RAMP = 0.985; 

const BALL_CONFIG = {
  red: { color: '#ff4757', shade: '#b23848', radius: 32, points: 1, isBomb: false },
  blue: { color: '#3498db', shade: '#215f8c', radius: 32, points: 1, isBomb: false },
  green: { color: '#2ecc71', shade: '#1f8a4f', radius: 32, points: 1, isBomb: false },
  yellow: { color: '#f1c40f', shade: '#b8930b', radius: 30, points: 1, isBomb: false },
  purple: { color: '#9b59b6', shade: '#6d3d80', radius: 32, points: 1, isBomb: false },
  orange: { color: '#ff9f43', shade: '#c97a2e', radius: 32, points: 1, isBomb: false },
  gold: { color: '#ffd700', shade: '#b8960a', radius: 40, points: 5, isBomb: false },
  bomb: { color: '#1a1a1a', shade: '#000000', radius: 34, points: 0, isBomb: true },
};

const BALL_POOL = [
  ...Array(4).fill('red'),
  ...Array(4).fill('blue'),
  ...Array(3).fill('green'),
  ...Array(3).fill('yellow'),
  ...Array(3).fill('purple'),
  ...Array(3).fill('orange'),
  'gold',
  ...Array(3).fill('bomb'),
];

const MEDIAPIPE_SCRIPTS = [
  'https://cdn.jsdelivr.net/npm/@mediapipe/hands/hands.js',
  'https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils/camera_utils.js',
];

const HAND_TRAIL_COLORS = {
  Left: { core: '#00f2fe', glow: 'rgba(0,242,254,0.4)' },
  Right: { core: '#ff007f', glow: 'rgba(255,0,127,0.4)' },
};

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.body.appendChild(script);
  });
}

function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function makeBall(type) {
  const cfg = BALL_CONFIG[type];
  return {
    ...cfg,
    type,
    x: Math.random() * (WIDTH - 160) + 80,
    y: HEIGHT + cfg.radius,
    vx: (Math.random() - 0.5) * 6,
    vy: -(Math.random() * 5 + 14),
    rotation: Math.random() * 360,
    rotSpeed: (Math.random() - 0.5) * 8,
  };
}

function makeBurst(x, y, color, count, spreadSpeed) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = Math.random() * spreadSpeed + 3;
    out.push({
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 3,
      color,
      radius: Math.random() * 3 + 2,
      life: 25,
      maxLife: 25,
    });
  }
  return out;
}

export default function App() {
  const canvasRef = useRef(null);
  const videoRef = useRef(null);
  const handsRef = useRef(null);
  const cameraRef = useRef(null);
  const animationIdRef = useRef(null);
  const mountedRef = useRef(true);
  const lastTimeRef = useRef(0);

  const stateRef = useRef({
    score: 0,
    missed: 0,
    gameOver: false,
    balls: [],
    sliceHalves: [],
    particles: [],
    combos: [],
    trails: { Left: [], Right: [] },
    flashTimer: 0,
    spawnInterval: INITIAL_SPAWN_INTERVAL,
    lastSpawnTime: 0,
  });

  const [uiScore, setUiScore] = useState(0);
  const [uiMissed, setUiMissed] = useState(0);
  const [uiGameOver, setUiGameOver] = useState(false);
  const [loadStatus, setLoadStatus] = useState('loading');
  const [errorMessage, setErrorMessage] = useState('');

  const restartGame = useCallback(() => {
    stateRef.current = {
      score: 0,
      missed: 0,
      gameOver: false,
      balls: [],
      sliceHalves: [],
      particles: [],
      combos: [],
      trails: { Left: [], Right: [] },
      flashTimer: 0,
      spawnInterval: INITIAL_SPAWN_INTERVAL,
      lastSpawnTime: Date.now(),
    };
    setUiScore(0);
    setUiMissed(0);
    setUiGameOver(false);
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.key === 'r' || e.key === 'R') && stateRef.current.gameOver) {
        restartGame();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [restartGame]);

  useEffect(() => {
    mountedRef.current = true;
    const videoElement = videoRef.current;
    const canvasElement = canvasRef.current;
    if (!videoElement || !canvasElement) return;
    const ctx = canvasElement.getContext('2d');
    if (!ctx) return;

    stateRef.current.lastSpawnTime = Date.now();
    lastTimeRef.current = performance.now();

    const spawnBall = () => {
      const type = BALL_POOL[Math.floor(Math.random() * BALL_POOL.length)];
      stateRef.current.balls.push(makeBall(type));
    };

    const handleSliceResult = (ball) => {
      const state = stateRef.current;
      if (ball.isBomb) {
        state.gameOver = true;
        state.flashTimer = 12;
        setUiGameOver(true);
        state.particles.push(...makeBurst(ball.x, ball.y, '#ff3300', 50, 16));
        return;
      }
      state.score += ball.points;
      setUiScore(state.score);
      state.sliceHalves.push(
        { ...ball, dir: -1, vx: ball.vx - 3, vy: ball.vy - 1, life: 20, maxLife: 20 },
        { ...ball, dir: 1, vx: ball.vx + 3, vy: ball.vy - 1, life: 20, maxLife: 20 }
      );
      state.particles.push(...makeBurst(ball.x, ball.y, ball.color, 16, 8));
    };

    const addComboPopup = (x, y, count) => {
      stateRef.current.combos.push({
        x, y,
        text: `🔥 ${count}x COMBO!`,
        life: 45,
        maxLife: 45,
      });
    };

    const onResults = (results) => {
      if (!mountedRef.current) return;
      setLoadStatus('ready');
      const state = stateRef.current;
      if (state.gameOver) return;

      const seenLabels = new Set();

      if (results.multiHandLandmarks && results.multiHandedness) {
        results.multiHandLandmarks.forEach((landmarks, i) => {
          const handedness = results.multiHandedness[i];
          const label = (handedness && handedness.label) || (i === 0 ? 'Left' : 'Right');
          seenLabels.add(label);

          const tip = landmarks[8];
          const pos = { x: (1 - tip.x) * WIDTH, y: tip.y * HEIGHT };

          if (!state.trails[label]) state.trails[label] = [];
          state.trails[label].push(pos);
          if (state.trails[label].length > TRAIL_LENGTH) state.trails[label].shift();
        });
      }

      Object.keys(state.trails).forEach((label) => {
        if (!seenLabels.has(label) && state.trails[label].length > 0) {
          state.trails[label].shift();
        }
      });

      const slicedIndices = new Set();
      let hitCenter = null;

      Object.keys(state.trails).forEach((label) => {
        const trail = state.trails[label];
        if (trail.length < 2) return;
        const p1 = trail[trail.length - 2];
        const p2 = trail[trail.length - 1];

        state.balls.forEach((ball, idx) => {
          if (slicedIndices.has(idx)) return;
          if (distanceToSegment(ball.x, ball.y, p1.x, p1.y, p2.x, p2.y) < ball.radius) {
            slicedIndices.add(idx);
            hitCenter = { x: ball.x, y: ball.y };
            handleSliceResult(ball);
          }
        });
      });

      if (slicedIndices.size > 0) {
        state.balls = state.balls.filter((_, idx) => !slicedIndices.has(idx));
        if (slicedIndices.size >= 2 && hitCenter) {
          addComboPopup(hitCenter.x, hitCenter.y, slicedIndices.size);
        }
      }
    };

    let hands;
    let camera;
    let cancelled = false;

    async function init() {
      try {
        await Promise.all(MEDIAPIPE_SCRIPTS.map(loadScript));
        if (cancelled || !mountedRef.current) return;

        const Win = window;
        if (!Win.Hands || !Win.Camera) {
          throw new Error('MediaPipe script resources could not set up completely.');
        }

        hands = new Win.Hands({
          locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
        });
        hands.setOptions({
          maxNumHands: 2,
          modelComplexity: 1,
          minDetectionConfidence: 0.65,
          minTrackingConfidence: 0.5,
        });
        hands.onResults(onResults);
        handsRef.current = hands;

        camera = new Win.Camera(videoElement, {
          onFrame: async () => {
            if (!cancelled) await hands.send({ image: videoElement });
          },
          width: WIDTH,
          height: HEIGHT,
        });
        cameraRef.current = camera;
        await camera.start();
      } catch (err) {
        if (mountedRef.current) {
          setLoadStatus('error');
          setErrorMessage(err?.message || 'Failed running camera/hand tracking initialization.');
        }
      }
    }
    init();

    const drawBall = (b) => {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate((b.rotation * Math.PI) / 180);

      const grad = ctx.createRadialGradient(-b.radius * 0.3, -b.radius * 0.3, b.radius * 0.1, 0, 0, b.radius);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.3, b.color);
      grad.addColorStop(1, b.shade);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      if (b.isBomb) {
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, -b.radius);
        ctx.quadraticCurveTo(8, -b.radius - 8, 12, -b.radius - 16);
        ctx.stroke();

        ctx.fillStyle = '#ff007f';
        ctx.shadowBlur = 10;
        ctx.shadowColor = '#ff007f';
        ctx.beginPath();
        ctx.arc(12, -b.radius - 16, Math.random() * 3 + 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    const drawTrail = (trail, colors) => {
      if (trail.length < 2) return;
      const n = trail.length;

      ctx.save();
      ctx.strokeStyle = colors.glow;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(trail[0].x, trail[0].y);
      for (let i = 1; i < n; i++) ctx.lineTo(trail[i].x, trail[i].y);
      ctx.lineWidth = 22;
      ctx.stroke();

      ctx.strokeStyle = colors.core;
      for (let i = 1; i < n; i++) {
        ctx.beginPath();
        ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
        ctx.lineTo(trail[i].x, trail[i].y);
        ctx.lineWidth = (i / n) * 9 + 3;
        ctx.stroke();
      }
      ctx.restore();
    };

    const renderLoop = () => {
      const state = stateRef.current;
      const now = performance.now();
      let dt = now - lastTimeRef.current;
      lastTimeRef.current = now;
      dt = Math.min(dt, 50); 
      const timeScale = dt / 16.6667; 

      ctx.clearRect(0, 0, WIDTH, HEIGHT);
      ctx.save();
      ctx.translate(WIDTH, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(videoElement, 0, 0, WIDTH, HEIGHT);
      ctx.restore();

      // Premium sleek lens contrast filter over video
      ctx.fillStyle = 'rgba(6, 11, 25, 0.35)';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);

      if (!state.gameOver) {
        const nowMs = Date.now();
        if (nowMs - state.lastSpawnTime > state.spawnInterval) {
          spawnBall();
          state.lastSpawnTime = nowMs;
          state.spawnInterval = Math.max(MIN_SPAWN_INTERVAL, state.spawnInterval * SPAWN_RAMP);
        }

        const survivors = [];
        for (let i = 0; i < state.balls.length; i++) {
          const b = state.balls[i];
          b.vy += GRAVITY * timeScale;
          b.x += b.vx * timeScale;
          b.y += b.vy * timeScale;
          b.rotation += b.rotSpeed * timeScale;

          if (b.y - b.radius > HEIGHT + 20) {
            if (!b.isBomb) {
              state.missed += 1;
              setUiMissed(state.missed);
              if (state.missed >= MAX_MISSED) {
                state.gameOver = true;
                setUiGameOver(true);
              }
            }
          } else {
            drawBall(b);
            survivors.push(b);
          }
        }
        state.balls = survivors;
      }

      // Halves
      const remainingHalves = [];
      for (let i = 0; i < state.sliceHalves.length; i++) {
        const sh = state.sliceHalves[i];
        sh.vy += GRAVITY * timeScale;
        sh.x += sh.vx * timeScale;
        sh.y += sh.vy * timeScale;
        sh.life -= timeScale;
        if (sh.life <= 0) continue;

        ctx.save();
        ctx.translate(sh.x, sh.y);
        ctx.rotate((sh.rotation * Math.PI) / 180);
        ctx.fillStyle = sh.color;
        ctx.globalAlpha = Math.max(0, sh.life / sh.maxLife);
        ctx.beginPath();
        if (sh.dir === -1) {
          ctx.arc(0, 0, sh.radius, Math.PI * 0.5, Math.PI * 1.5);
        } else {
          ctx.arc(0, 0, sh.radius, Math.PI * 1.5, Math.PI * 0.5);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        remainingHalves.push(sh);
      }
      ctx.globalAlpha = 1.0;
      state.sliceHalves = remainingHalves;

      // Particles
      const remainingParticles = [];
      for (let i = 0; i < state.particles.length; i++) {
        const p = state.particles[i];
        p.vy += GRAVITY * 0.3 * timeScale;
        p.x += p.vx * timeScale;
        p.y += p.vy * timeScale;
        p.life -= timeScale;
        if (p.life <= 0) continue;

        ctx.fillStyle = p.color;
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
        remainingParticles.push(p);
      }
      ctx.globalAlpha = 1.0;
      state.particles = remainingParticles;

      // Combo callouts
      const remainingCombos = [];
      ctx.save();
      for (let i = 0; i < state.combos.length; i++) {
        const c = state.combos[i];
        c.life -= timeScale;
        c.y -= 0.6 * timeScale;
        if (c.life <= 0) continue;

        ctx.globalAlpha = Math.max(0, c.life / c.maxLife);
        ctx.font = 'italic bold 36px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fffb00';
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 6;
        ctx.strokeText(c.text, c.x, c.y);
        ctx.fillText(c.text, c.x, c.y);
        remainingCombos.push(c);
      }
      ctx.restore();
      state.combos = remainingCombos;

      // Interactive trails
      drawTrail(state.trails.Left, HAND_TRAIL_COLORS.Left);
      drawTrail(state.trails.Right, HAND_TRAIL_COLORS.Right);

      if (state.flashTimer > 0) {
        ctx.fillStyle = `rgba(255, 30, 30, ${state.flashTimer * 0.06})`;
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
        state.flashTimer -= 1;
      }

      animationIdRef.current = requestAnimationFrame(renderLoop);
    };

    renderLoop();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (animationIdRef.current) cancelAnimationFrame(animationIdRef.current);
      if (cameraRef.current) cameraRef.current.stop();
      if (handsRef.current) handsRef.current.close();
    };
  }, []);

  const missedPct = Math.min(100, (uiMissed / MAX_MISSED) * 100);
  const meterColor = missedPct > 75 ? '#ff0055' : missedPct > 45 ? '#ffaa00' : '#00ffcc';

  return (
    <div style={inlineStyles.pageContainer}>
      {/* Dynamic Cyber HUD Top Bar */}
      <div style={inlineStyles.glassHeader}>
        <div style={inlineStyles.brandUnit}>
          <h1 style={inlineStyles.mainTitle}>BALL NINJA</h1>
          <div style={inlineStyles.badgeRow}>
            <span style={{ ...inlineStyles.miniBadge, color: HAND_TRAIL_COLORS.Left.core, borderColor: HAND_TRAIL_COLORS.Left.core }}>LEFT INDEX</span>
            <span style={{ ...inlineStyles.miniBadge, color: HAND_TRAIL_COLORS.Right.core, borderColor: HAND_TRAIL_COLORS.Right.core }}>RIGHT INDEX</span>
          </div>
        </div>

        <div style={inlineStyles.hudMetrics}>
          <div style={inlineStyles.metricBlock}>
            <span style={inlineStyles.metricLabel}>SCORE</span>
            <span style={inlineStyles.scoreDisplay}>{uiScore}</span>
          </div>

          <div style={inlineStyles.metricBlock}>
            <div style={inlineStyles.missedHeader}>
              <span style={inlineStyles.metricLabel}>FAIL METER</span>
              <span style={{ ...inlineStyles.missedCounter, color: meterColor }}>{uiMissed}/{MAX_MISSED}</span>
            </div>
            <div style={inlineStyles.meterTrack}>
              <div
                style={{
                  ...inlineStyles.meterFill,
                  width: `${missedPct}%`,
                  backgroundColor: meterColor,
                  boxShadow: `0 0 12px ${meterColor}`,
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Main Fullscreen Adaptive Gameplay Window */}
      <div style={inlineStyles.gameScreenFrame}>
        {loadStatus !== 'ready' && (
          <div style={inlineStyles.loadingOverlay}>
            {loadStatus === 'loading' && (
              <div style={{ textAlign: 'center' }}>
                <div style={inlineStyles.spinner} />
                <p style={inlineStyles.loadingText}>SYNCING CAMERA & BIOMETRICS...</p>
              </div>
            )}
            {loadStatus === 'error' && (
              <div style={{ textAlign: 'center', maxWidth: '400px' }}>
                <p style={{ ...inlineStyles.loadingText, color: '#ff4d4d', fontWeight: 'bold' }}>
                  {errorMessage || 'CRITICAL ARCHITECTURE ERROR.'}
                </p>
                <p style={{ color: '#94a3b8', fontSize: '0.9rem', marginTop: '8px' }}>
                  Please enable system camera permissions and reload to initialize interface.
                </p>
              </div>
            )}
          </div>
        )}

        <video ref={videoRef} style={{ display: 'none' }} playsInline muted autoPlay />
        <canvas ref={canvasRef} width={WIDTH} height={HEIGHT} style={inlineStyles.primaryCanvas} />

        {uiGameOver && (
          <div style={inlineStyles.gameOverModal}>
            <h2 style={inlineStyles.modalTitle}>SYSTEM OVERLOAD</h2>
            <p style={inlineStyles.modalScoreText}>FINAL SCORE: <span style={{ color: '#00ffcc' }}>{uiScore}</span></p>
            <p style={inlineStyles.modalReason}>
              {uiMissed >= MAX_MISSED ? 'TERMINATED: MAXIMUM MISS LIMIT BREACHED' : 'TERMINATED: INCINERATED BY BOMB'}
            </p>
            <button onClick={restartGame} style={inlineStyles.actionButton}>
              REBOOT SYSTEM <span style={inlineStyles.btnKeyhint}>(PRESS R)</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const inlineStyles = {
  pageContainer: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '100vh',
    backgroundColor: '#030712',
    color: '#f9fafb',
    fontFamily: '"Courier New", Courier, monospace, system-ui',
    padding: '24px',
    boxSizing: 'border-box',
  },
  glassHeader: {
    width: '100%',
    maxWidth: `${WIDTH}px`,
    background: 'rgba(15, 23, 42, 0.75)',
    border: '2px solid #1e293b',
    borderRadius: '16px',
    padding: '16px 28px',
    boxSizing: 'border-box',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '20px',
    marginBottom: '20px',
    backdropFilter: 'blur(8px)',
    boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
  },
  brandUnit: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  mainTitle: {
    margin: 0,
    fontSize: '1.75rem',
    fontWeight: 900,
    letterSpacing: '3px',
    background: 'linear-gradient(to right, #00f2fe, #ff007f)',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
  },
  badgeRow: {
    display: 'flex',
    gap: '8px',
    marginTop: '4px',
  },
  miniBadge: {
    fontSize: '0.68rem',
    fontWeight: 'bold',
    padding: '2px 8px',
    borderRadius: '4px',
    border: '1px solid',
    letterSpacing: '1px',
    background: 'rgba(0,0,0,0.2)',
  },
  hudMetrics: {
    display: 'flex',
    alignItems: 'center',
    gap: '36px',
    flexWrap: 'wrap',
  },
  metricBlock: {
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
  },
  metricLabel: {
    fontSize: '0.75rem',
    color: '#64748b',
    fontWeight: 'bold',
    letterSpacing: '2px',
    marginBottom: '4px',
  },
  scoreDisplay: {
    fontSize: '2rem',
    fontWeight: 'bold',
    color: '#00ffcc',
    lineHeight: 1,
    fontFamily: 'monospace',
    textShadow: '0 0 10px rgba(0,255,204,0.3)',
  },
  missedHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    minWidth: '180px',
    marginBottom: '6px',
  },
  missedCounter: {
    fontSize: '0.85rem',
    fontWeight: 'bold',
  },
  meterTrack: {
    width: '180px',
    height: '10px',
    borderRadius: '999px',
    backgroundColor: '#1e293b',
    overflow: 'hidden',
    border: '1px solid #334155',
  },
  meterFill: {
    height: '100%',
    borderRadius: '999px',
    transition: 'width 0.15s ease-out, background-color 0.2s ease',
  },
  gameScreenFrame: {
    position: 'relative',
    width: '100%',
    maxWidth: `${WIDTH}px`,
    aspectRatio: `${WIDTH} / ${HEIGHT}`,
    borderRadius: '20px',
    overflow: 'hidden',
    border: '3px solid #1e293b',
    boxShadow: '0 25px 60px -15px rgba(0, 0, 0, 0.7)',
    background: '#020617',
  },
  primaryCanvas: {
    display: 'block',
    width: '100%',
    height: '100%',
    objectFit: 'cover', 
  },
  loadingOverlay: {
    position: 'absolute',
    inset: 0,
    backgroundColor: '#090d16',
    zIndex: 20,
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    padding: '32px',
  },
  spinner: {
    width: '40px',
    height: '40px',
    border: '4px solid #1e293b',
    borderTopColor: '#00f2fe',
    borderRadius: '50%',
    margin: '0 auto 16px auto',
    animation: 'spin 1s linear infinite',
  },
  loadingText: {
    fontSize: '0.95rem',
    letterSpacing: '2px',
    color: '#94a3b8',
    margin: 0,
  },
  gameOverModal: {
    position: 'absolute',
    inset: 0,
    backgroundColor: 'rgba(3, 7, 18, 0.88)',
    backdropFilter: 'blur(6px)',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 15,
    animation: 'fadeIn 0.25s ease-out',
  },
  modalTitle: {
    color: '#ff0055',
    fontSize: '3.5rem',
    fontWeight: 900,
    margin: '0 0 12px 0',
    letterSpacing: '4px',
    textShadow: '0 0 20px rgba(255,0,85,0.4)',
  },
  modalScoreText: {
    fontSize: '1.5rem',
    color: '#fff',
    margin: '0 0 8px 0',
    fontWeight: 'bold',
    letterSpacing: '1px',
  },
  modalReason: {
    color: '#64748b',
    fontSize: '0.95rem',
    margin: '0 0 32px 0',
    letterSpacing: '1px',
  },
  actionButton: {
    background: 'linear-gradient(135deg, #00f2fe 0%, #4facfe 100%)',
    color: '#030712',
    border: 'none',
    padding: '14px 40px',
    fontSize: '1.1rem',
    fontWeight: 'bold',
    borderRadius: '8px',
    cursor: 'pointer',
    letterSpacing: '2px',
    boxShadow: '0 0 20px rgba(0,242,254,0.4)',
    transition: 'transform 0.1s ease',
  },
  btnKeyhint: {
    opacity: 0.7,
    fontSize: '0.8rem',
    marginLeft: '6px',
    fontWeight: 'normal',
  },
};