// De 3D-studio: een whiteboard in een donkere game-show-ruimte, met inktklodder-spelers
// die bovenop het bord zitten en de pen met hun ogen volgen.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const BW = 16; // breedte van het tekenvlak in wereldeenheden
const BH = 10;
const PERCH_Y = BH / 2 + 0.36; // bovenkant van het kader
const UI_FONT = '"Bricolage Grotesque", system-ui, sans-serif';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));

export class Stage {
  constructor(container, board) {
    this.board = board;
    this.mode = 'home';
    this.rect = null;
    this.tension = 0;
    this.shake = false;
    this.pointer = new THREE.Vector2();
    this.mouse = { x: 0, y: 0 };
    this.blobs = new Map();
    this.drawerId = null;
    this.pen = { x: 0.5, y: 0.5, down: false, visible: false, color: '#1e1e24', lastSeen: 0 };
    this.popups = [];
    this.cam = { d: 30, cy: 0.7, yaw: 0, pitch: 0 };
    this.clock = new THREE.Clock();
    this.heartbeat = 0;

    const renderer = (this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);
    this.canvas = renderer.domElement;

    const scene = (this.scene = new THREE.Scene());
    scene.background = new THREE.Color('#0d1430');
    scene.fog = new THREE.Fog('#0d1430', 30, 70);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.28;

    this.camera = new THREE.PerspectiveCamera(32, window.innerWidth / window.innerHeight, 0.1, 200);
    this.raycaster = new THREE.Raycaster();

    this.buildRoom();
    this.buildBoard();
    this.buildLights();
    this.buildDust();
    this.buildPen();
    this.buildSparks();
    this.buildConfetti();
    this.buildPodium();

    window.addEventListener('resize', () => this.resize());
    window.addEventListener('pointermove', (e) => {
      this.mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.mouse.y = (e.clientY / window.innerHeight) * 2 - 1;
    });
    document.fonts?.ready.then(() => {
      for (const blob of this.blobs.values()) blob.labelKey = '';
    });

    this.resize();
    renderer.setAnimationLoop(() => this.frame());
  }

  // ───────────────────────── opbouw ─────────────────────────

  buildRoom() {
    const wallMat = new THREE.MeshStandardMaterial({ color: '#1b2550', roughness: 0.92, metalness: 0 });
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(120, 60), wallMat);
    wall.position.set(0, 4, -0.7);
    wall.receiveShadow = true;
    this.scene.add(wall);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(120, 60),
      new THREE.MeshStandardMaterial({ color: '#0b1027', roughness: 0.55, metalness: 0.2 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -9.2, 20);
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Geeltjes op de muur rond het bord: kleine verwijzing naar de whiteboard-wereld.
    const noteColors = ['#ffd23f', '#ff8fab', '#7bdff2', '#b9fbc0'];
    const notes = [[-11.6, 3.6, 0.12], [-12.4, -1.2, -0.18], [11.8, 2.4, -0.1], [12.6, -2.8, 0.2], [-11.2, -4.6, 0.06]];
    notes.forEach(([x, y, rot], i) => {
      const note = new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.MeshStandardMaterial({ color: noteColors[i % noteColors.length], roughness: 0.8 }),
      );
      note.position.set(x, y, -0.66);
      note.rotation.z = rot;
      note.castShadow = true;
      this.scene.add(note);
      const lines = this.noteScribble(i);
      lines.position.set(x, y, -0.65);
      lines.rotation.z = rot;
      this.scene.add(lines);
    });
  }

  noteScribble(seed) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.strokeStyle = 'rgba(30,30,60,0.55)';
    g.lineWidth = 4;
    g.lineCap = 'round';
    let r = seed * 9301 + 49297;
    const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
    for (let l = 0; l < 4; l++) {
      g.beginPath();
      const y = 30 + l * 22;
      g.moveTo(18, y);
      for (let x = 18; x < 100 - rnd() * 30; x += 8) g.lineTo(x, y + (rnd() - 0.5) * 6);
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  }

  buildBoard() {
    const group = (this.boardGroup = new THREE.Group());
    this.scene.add(group);

    const tex = (this.boardTex = new THREE.CanvasTexture(this.board.canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    tex.generateMipmaps = true;
    const surfaceMat = new THREE.MeshPhysicalMaterial({
      map: tex,
      emissive: '#ffffff',
      emissiveMap: tex,
      emissiveIntensity: 0.16,
      roughness: 0.42,
      clearcoat: 0.6,
      clearcoatRoughness: 0.18,
    });
    const surface = (this.surface = new THREE.Mesh(new THREE.PlaneGeometry(BW, BH), surfaceMat));
    surface.receiveShadow = true;
    group.add(surface);

    // Vage vegen van eerdere tekeningen, net als op een echt whiteboard.
    const smudge = document.createElement('canvas');
    smudge.width = 512;
    smudge.height = 320;
    const sg = smudge.getContext('2d');
    sg.filter = 'blur(14px)';
    for (let i = 0; i < 14; i++) {
      sg.fillStyle = `rgba(${90 + Math.random() * 40},${100 + Math.random() * 30},${140 + Math.random() * 40},${0.25 + Math.random() * 0.3})`;
      sg.beginPath();
      sg.ellipse(Math.random() * 512, Math.random() * 320, 20 + Math.random() * 90, 6 + Math.random() * 26, Math.random() * Math.PI, 0, Math.PI * 2);
      sg.fill();
    }
    const smudgeTex = new THREE.CanvasTexture(smudge);
    const smudgeMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(BW, BH),
      new THREE.MeshBasicMaterial({ map: smudgeTex, transparent: true, opacity: 0.07, depthWrite: false }),
    );
    smudgeMesh.position.z = 0.004;
    smudgeMesh.raycast = () => {};
    group.add(smudgeMesh);

    const frameMat = new THREE.MeshStandardMaterial({ color: '#c9ced8', metalness: 0.9, roughness: 0.28 });
    const t = 0.36;
    const bars = [
      [BW + t * 2, t, 0, BH / 2 + t / 2],
      [BW + t * 2, t, 0, -BH / 2 - t / 2],
      [t, BH, -BW / 2 - t / 2, 0],
      [t, BH, BW / 2 + t / 2, 0],
    ];
    for (const [w, h, x, y] of bars) {
      const bar = new THREE.Mesh(new RoundedBoxGeometry(w, h, 0.32, 3, 0.08), frameMat);
      bar.position.set(x, y, 0.05);
      bar.castShadow = true;
      bar.receiveShadow = true;
      group.add(bar);
    }
    const backing = new THREE.Mesh(new THREE.BoxGeometry(BW + 0.4, BH + 0.4, 0.3), new THREE.MeshStandardMaterial({ color: '#8b93a3' }));
    backing.position.z = -0.17;
    backing.castShadow = true;
    group.add(backing);

    // Pennenbakje met stiften
    const tray = new THREE.Mesh(new RoundedBoxGeometry(11, 0.22, 0.75, 2, 0.06), frameMat);
    tray.position.set(0, -BH / 2 - 0.48, 0.38);
    tray.castShadow = true;
    tray.receiveShadow = true;
    group.add(tray);
    const markerColors = ['#1e1e24', '#1d6fd8', '#e63946', '#14a05c'];
    markerColors.forEach((c, i) => {
      const m = this.makeMarker(c);
      m.rotation.z = Math.PI / 2 + (i % 2 ? 0.06 : -0.04);
      m.position.set(-3.2 + i * 1.9, -BH / 2 - 0.22, 0.42 + (i % 2) * 0.12);
      group.add(m);
    });
    const eraser = new THREE.Mesh(new RoundedBoxGeometry(1.4, 0.42, 0.55, 2, 0.08), new THREE.MeshStandardMaterial({ color: '#2a3550', roughness: 0.7 }));
    eraser.position.set(4.3, -BH / 2 - 0.16, 0.42);
    eraser.castShadow = true;
    group.add(eraser);

    // Magneetjes in de hoeken
    const magnetColors = ['#e63946', '#ffd23f', '#1d6fd8', '#14a05c'];
    [[-1, 1], [1, 1], [-1, -1], [1, -1]].forEach(([sx, sy], i) => {
      const mg = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.14, 24), new THREE.MeshStandardMaterial({ color: magnetColors[i], roughness: 0.35 }));
      mg.rotation.x = Math.PI / 2;
      mg.position.set(sx * (BW / 2 - 0.5), sy * (BH / 2 - 0.5), 0.07);
      mg.castShadow = true;
      group.add(mg);
    });
  }

  makeMarker(color) {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: '#f1f2f4', roughness: 0.4 });
    const capMat = new THREE.MeshStandardMaterial({ color, roughness: 0.3 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 1.0, 20), bodyMat);
    body.position.y = 0.75;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.35, 20), capMat);
    band.position.y = 0.6;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.42, 20), capMat);
    cap.position.y = 1.35;
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.05, 0.22, 20), bodyMat);
    cone.position.y = 0.15;
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.02, 0.08, 12), capMat);
    tip.position.y = 0.0;
    for (const m of [body, band, cap, cone, tip]) {
      m.castShadow = true;
      g.add(m);
    }
    g.userData.capMat = capMat;
    return g;
  }

  buildLights() {
    this.scene.add(new THREE.HemisphereLight('#7083c4', '#090c1a', 0.55));

    const key = (this.key = new THREE.SpotLight('#fff1dc', 900, 60, 0.5, 0.65, 1.6));
    key.position.set(0, 15, 17);
    key.target.position.set(0, 0.5, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    this.scene.add(key, key.target);
    this.keyBase = new THREE.Color('#fff1dc');
    this.keyRed = new THREE.Color('#ff5a4a');

    const blue = new THREE.PointLight('#3f6dff', 160, 40, 1.6);
    blue.position.set(-15, 7, 3);
    const pink = new THREE.PointLight('#ff3d8b', 110, 40, 1.6);
    pink.position.set(15, -5, 3);
    this.scene.add(blue, pink);
    this.rims = [blue, pink];

    this.danger = new THREE.PointLight('#ff2020', 0, 50, 1.4);
    this.danger.position.set(0, 1, 10);
    this.scene.add(this.danger);
  }

  buildDust() {
    const n = 500;
    const pos = new Float32Array(n * 3);
    this.dustSeeds = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 30;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 20 + 1;
      pos[i * 3 + 2] = Math.random() * 14 + 0.5;
      this.dustSeeds[i] = Math.random() * 100;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.07, color: '#ffe9c4', transparent: true, opacity: 0.55, depthWrite: false,
      blending: THREE.AdditiveBlending, map: this.dotTexture(),
    }));
    this.scene.add(this.dust);
  }

  dotTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.6)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }

  buildPen() {
    const pen = (this.penMesh = this.makeMarker('#1e1e24'));
    pen.visible = false;
    pen.scale.setScalar(1.15);
    this.scene.add(pen);
  }

  buildSparks() {
    const n = 360;
    this.sparkData = Array.from({ length: n }, () => ({ life: 0, vx: 0, vy: 0, vz: 0 }));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.sparks = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.16, vertexColors: true, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, map: this.dotTexture(),
    }));
    this.sparks.frustumCulled = false;
    this.sparkCursor = 0;
    this.scene.add(this.sparks);
  }

  buildConfetti() {
    const n = 500;
    const mesh = (this.confetti = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.16, 0.26),
      new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.5, metalness: 0.2 }),
      n,
    ));
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.confettiData = Array.from({ length: n }, () => ({
      life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(),
    }));
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      mesh.setMatrixAt(i, zero);
      mesh.setColorAt(i, col.set('#ffffff'));
    }
    this.confettiCursor = 0;
    this.scene.add(mesh);
  }

  buildPodium() {
    const group = (this.podium = new THREE.Group());
    group.position.set(0, -9.2, 5);
    group.visible = false;
    const specs = [
      { place: 1, x: 0, h: 4.2, color: '#ffd23f' },
      { place: 2, x: -3.4, h: 3.0, color: '#d6dbe6' },
      { place: 3, x: 3.4, h: 2.2, color: '#f0a167' },
    ];
    this.podiumSteps = specs.map((s) => {
      const mat = new THREE.MeshStandardMaterial({ color: s.color, metalness: 0.3, roughness: 0.35 });
      const step = new THREE.Mesh(new RoundedBoxGeometry(3.2, s.h, 2.6, 3, 0.12), mat);
      step.position.set(s.x, s.h / 2, 0);
      step.castShadow = true;
      step.receiveShadow = true;
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d');
      g.fillStyle = '#141c3d';
      g.font = `800 96px ${UI_FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(s.place), 64, 70);
      const label = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
      label.position.set(0, s.h / 2 - 0.9, 1.31);
      step.add(label);
      const pivot = new THREE.Group();
      pivot.add(step);
      pivot.position.x = 0;
      group.add(pivot);
      return { ...s, pivot, step, grow: 0 };
    });
    this.scene.add(group);
  }

  // ───────────────────────── spelers (klodders) ─────────────────────────

  makeBlob(player) {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshPhysicalMaterial({ color: player.color, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.12, transparent: true });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.58, 48, 32), bodyMat);
    body.castShadow = true;
    group.add(body);

    const eyeWhite = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.2 });
    const pupilMat = new THREE.MeshStandardMaterial({ color: '#10131c', roughness: 0.1 });
    const eyes = [-0.21, 0.21].map((x) => {
      const eye = new THREE.Group();
      eye.position.set(x, 0.14, 0.46);
      const white = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 16), eyeWhite);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 12), pupilMat);
      pupil.position.z = 0.11;
      eye.add(white, pupil);
      body.add(eye);
      return { eye, white, pupil };
    });

    // Stift-hoedje voor de tekenaar, kroontje voor de leider
    const hat = this.makeMarker(player.color);
    hat.scale.setScalar(0.55);
    hat.rotation.z = -1.15;
    hat.position.set(0.3, 0.32, 0.05);
    hat.visible = false;
    body.add(hat);

    const crown = new THREE.Mesh(
      new THREE.CylinderGeometry(0.26, 0.3, 0.22, 6, 1, true),
      new THREE.MeshStandardMaterial({ color: '#ffd23f', metalness: 0.85, roughness: 0.25, side: THREE.DoubleSide }),
    );
    crown.position.set(-0.08, 0.6, 0);
    crown.rotation.z = 0.15;
    crown.visible = false;
    body.add(crown);

    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 512;
    labelCanvas.height = 128;
    const labelTex = new THREE.CanvasTexture(labelCanvas);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthWrite: false }));
    label.scale.set(2.2, 0.55, 1);
    label.position.y = 1.05;
    group.add(label);

    group.position.set(0, PERCH_Y + 0.6, 0.12);
    this.scene.add(group);
    return {
      id: player.id, group, body, bodyMat, eyes, hat, crown, label, labelCanvas, labelTex, labelKey: '',
      home: new THREE.Vector3(0, PERCH_Y + 0.6, 0.12), target: new THREE.Vector3(),
      vy: 0, hop: 0, phase: Math.random() * 10, blinkAt: 2 + Math.random() * 4, blink: 0,
      happy: 0, look: new THREE.Vector3(0, 0, 20), podium: null, player,
    };
  }

  drawLabel(blob) {
    const p = blob.player;
    const key = `${p.name}|${p.guessed}|${p.connected}|${p.id === this.drawerId}`;
    if (key === blob.labelKey) return;
    blob.labelKey = key;
    const g = blob.labelCanvas.getContext('2d');
    g.clearRect(0, 0, 512, 128);
    g.font = `700 54px ${UI_FONT}`;
    const text = (p.id === this.drawerId ? '✎ ' : p.guessed ? '✓ ' : '') + p.name;
    const w = Math.min(500, g.measureText(text).width + 56);
    const bg = p.guessed ? '#14a05c' : p.id === this.drawerId ? '#ffd23f' : 'rgba(10,15,40,0.78)';
    const fg = p.id === this.drawerId ? '#141c3d' : '#ffffff';
    g.fillStyle = bg;
    g.beginPath();
    g.roundRect((512 - w) / 2, 22, w, 84, 42);
    g.fill();
    g.fillStyle = fg;
    g.globalAlpha = p.connected ? 1 : 0.5;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 256, 66, 470);
    blob.labelTex.needsUpdate = true;
  }

  /** players: publieke spelerslijst uit room:state */
  setPlayers(players, { drawerId = null } = {}) {
    this.drawerId = drawerId;
    const ids = new Set(players.map((p) => p.id));
    for (const [id, blob] of this.blobs) {
      if (!ids.has(id)) {
        this.scene.remove(blob.group);
        this.blobs.delete(id);
      }
    }
    const leader = players.reduce((best, p) => (p.score > (best?.score ?? 0) ? p : best), null);
    const n = players.length;
    const spacing = Math.min(1.9, (BW - 1) / Math.max(1, n));
    players.forEach((p, i) => {
      let blob = this.blobs.get(p.id);
      if (!blob) {
        blob = this.makeBlob(p);
        blob.group.position.y += 6; // valt van boven binnen
        this.blobs.set(p.id, blob);
      }
      blob.player = p;
      blob.bodyMat.color.set(p.color);
      blob.hat.userData.capMat.color.set(p.color);
      blob.home.set((i - (n - 1) / 2) * spacing, PERCH_Y + 0.6, 0.12);
      blob.hat.visible = p.id === drawerId;
      blob.crown.visible = !!leader && leader.id === p.id && p.score > 0;
      blob.bodyMat.opacity = p.connected ? 1 : 0.35;
      this.drawLabel(blob);
    });
  }

  playerJump(id, strength = 1) {
    const blob = this.blobs.get(id);
    if (!blob) return;
    blob.vy = 7 * strength;
    blob.happy = 2.5;
  }

  /** Zwevend scorelabel boven een speler. */
  scorePop(id, text, color = '#ffd23f') {
    const blob = this.blobs.get(id);
    if (!blob) return;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 96;
    const g = c.getContext('2d');
    g.font = `800 72px ${UI_FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 10;
    g.strokeStyle = '#0d1430';
    g.strokeText(text, 128, 50);
    g.fillStyle = color;
    g.fillText(text, 128, 50);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sprite.scale.set(2, 0.75, 1);
    sprite.position.copy(blob.group.position).add(new THREE.Vector3(0, 1.6, 0.4));
    this.scene.add(sprite);
    this.popups.push({ sprite, age: 0 });
  }

  blobScreenPos(id) {
    const blob = this.blobs.get(id);
    if (!blob) return null;
    const v = blob.group.position.clone().project(this.camera);
    return { x: (v.x + 1) / 2 * window.innerWidth, y: (1 - v.y) / 2 * window.innerHeight };
  }

  // ───────────────────────── effecten ─────────────────────────

  boardToWorld(x, y, z = 0.03) {
    return new THREE.Vector3((x - 0.5) * BW, (0.5 - y) * BH, z);
  }

  inkSpark(x, y, color) {
    if (reduceMotion) return;
    const pos = this.sparks.geometry.attributes.position;
    const col = this.sparks.geometry.attributes.color;
    const c = new THREE.Color(color);
    const w = this.boardToWorld(x, y, 0.08);
    for (let k = 0; k < 2; k++) {
      const i = this.sparkCursor;
      this.sparkCursor = (this.sparkCursor + 1) % this.sparkData.length;
      const s = this.sparkData[i];
      s.life = 0.5 + Math.random() * 0.4;
      s.vx = (Math.random() - 0.5) * 2.4;
      s.vy = (Math.random() - 0.2) * 2.4;
      s.vz = 0.6 + Math.random() * 1.6;
      pos.setXYZ(i, w.x, w.y, w.z);
      col.setXYZ(i, c.r * 1.4 + 0.2, c.g * 1.4 + 0.2, c.b * 1.4 + 0.2);
    }
  }

  /** origin: speler-id, 'board' of null (boven het podium). */
  confettiBurst(origin = null, count = 80) {
    if (reduceMotion) count = Math.min(count, 20);
    let o;
    if (origin && this.blobs.has(origin)) o = this.blobs.get(origin).group.position.clone();
    else if (origin === 'board') o = new THREE.Vector3(0, 2, 2);
    else o = new THREE.Vector3(0, 6, 6);
    const palette = ['#e63946', '#ffd23f', '#1d6fd8', '#14a05c', '#ff8fab', '#7bdff2', '#ffffff'];
    const col = new THREE.Color();
    for (let k = 0; k < count; k++) {
      const i = this.confettiCursor;
      this.confettiCursor = (this.confettiCursor + 1) % this.confettiData.length;
      const d = this.confettiData[i];
      d.life = 3 + Math.random() * 2;
      d.p.copy(o).add(new THREE.Vector3((Math.random() - 0.5) * 0.6, 0, (Math.random() - 0.5) * 0.6));
      const a = Math.random() * Math.PI * 2;
      const sp = 3 + Math.random() * 6;
      d.v.set(Math.cos(a) * sp * 0.7, 5 + Math.random() * 7, Math.sin(a) * sp * 0.4 + 2.5);
      d.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      d.w.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
      this.confetti.setColorAt(i, col.set(palette[k % palette.length]));
    }
    this.confetti.instanceColor.needsUpdate = true;
  }

  setPen({ x, y, down, color, visible }) {
    Object.assign(this.pen, { x, y, down, visible });
    if (color) {
      this.pen.color = color;
      this.penMesh.userData.capMat.color.set(color);
    }
    this.pen.lastSeen = performance.now();
  }

  setTension(t, shake = false) {
    this.tension = t;
    this.shake = shake;
  }

  /** Hartslag-puls: rood licht flitst mee met het geluid. */
  pulse(strength = 1) {
    this.heartbeat = strength;
  }

  setMode(mode) {
    this.mode = mode;
    this.podium.visible = mode === 'podium';
    if (mode !== 'podium') {
      for (const blob of this.blobs.values()) blob.podium = null;
      for (const s of this.podiumSteps) s.grow = 0;
    }
    this.fit();
  }

  showPodium(standings) {
    this.setMode('podium');
    standings.slice(0, 3).forEach((s, i) => {
      const blob = this.blobs.get(s.id);
      const step = this.podiumSteps[i];
      if (blob) blob.podium = new THREE.Vector3(step.x, this.podium.position.y + step.h + 0.65, this.podium.position.z);
    });
    setTimeout(() => this.confettiBurst(null, 220), 900);
    setTimeout(() => this.confettiBurst(null, 160), 1900);
  }

  setStageRect(rect) {
    this.rect = rect;
    this.fit();
  }

  /** Bord + klodders passend maken in het vrije vak tussen de UI-panelen. */
  fit() {
    const W = window.innerWidth, H = window.innerHeight;
    const r = this.rect && this.rect.width > 10 && this.rect.height > 10 ? this.rect : { left: 0, top: 0, width: W, height: H };
    const box = this.mode === 'podium' ? { w: 18, h: 17, cy: -2.6 } : this.mode === 'home' ? { w: 19, h: 14.4, cy: 0.9 } : { w: 17.4, h: 13.4, cy: 0.95 };
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const aspect = W / H;
    const dH = (box.h * H) / (2 * tan * r.height);
    const dW = (box.w * W) / (2 * tan * aspect * r.width);
    this.camTarget = { d: Math.max(dH, dW), cy: box.cy };
    this.camera.setViewOffset(W, H, W / 2 - (r.left + r.width / 2), H / 2 - (r.top + r.height / 2), W, H);
  }

  resize() {
    const W = window.innerWidth, H = window.innerHeight;
    this.renderer.setSize(W, H);
    this.camera.aspect = W / H;
    this.camera.updateProjectionMatrix();
    this.fit();
  }

  /** Schermcoördinaat → genormaliseerde bordpositie (0..1) of null buiten het bord. */
  boardPoint(clientX, clientY, clampToBoard = false) {
    this.pointer.set((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (clampToBoard) {
      // Snijpunt met het bordvlak (z=0), ook buiten de rand: lijnen lopen netjes door tot de rand.
      const ray = this.raycaster.ray;
      if (Math.abs(ray.direction.z) < 1e-6) return null;
      const t = -ray.origin.z / ray.direction.z;
      const p = ray.origin.clone().addScaledVector(ray.direction, t);
      return { x: Math.min(1, Math.max(0, p.x / BW + 0.5)), y: Math.min(1, Math.max(0, 0.5 - p.y / BH)) };
    }
    const hit = this.raycaster.intersectObject(this.surface, false)[0];
    if (!hit) return null;
    return { x: hit.uv.x, y: 1 - hit.uv.y };
  }

  // ───────────────────────── animatielus ─────────────────────────

  frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;

    if (this.board.dirty) {
      this.boardTex.needsUpdate = true;
      this.board.dirty = false;
    }

    // Camera
    const target = this.camTarget || { d: 30, cy: 0.7 };
    this.cam.d = damp(this.cam.d, target.d, 3, dt);
    this.cam.cy = damp(this.cam.cy, target.cy, 3, dt);
    const homeYaw = this.mode === 'home' && !reduceMotion ? Math.sin(t * 0.12) * 0.22 : 0;
    const parallax = this.mode === 'game' && this.localDrawing ? 0 : 1;
    this.cam.yaw = damp(this.cam.yaw, homeYaw + this.mouse.x * 0.035 * parallax, 2, dt);
    this.cam.pitch = damp(this.cam.pitch, (this.mode === 'podium' ? 0.12 : 0.02) - this.mouse.y * 0.02 * parallax, 2, dt);
    const d = this.cam.d;
    // Mist meeschalen met de afstand: op smalle schermen staat de camera veel verder weg.
    this.scene.fog.near = d + 4;
    this.scene.fog.far = d + 45;
    this.camera.far = d + 120;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(Math.sin(this.cam.yaw) * d, this.cam.cy + Math.sin(this.cam.pitch) * d, Math.cos(this.cam.yaw) * d);
    if (this.shake && this.tension > 0.75 && !reduceMotion) {
      const amp = (this.tension - 0.75) * 0.25;
      this.camera.position.x += (Math.random() - 0.5) * amp;
      this.camera.position.y += (Math.random() - 0.5) * amp;
    }
    this.camera.lookAt(0, this.cam.cy, 0);

    // Spanning: licht kleurt rood, hartslag laat het rode licht pulseren
    this.heartbeat = Math.max(0, this.heartbeat - dt * 3.2);
    const tens = this.tension;
    this.key.color.copy(this.keyBase).lerp(this.keyRed, tens * 0.55);
    this.key.intensity = 900 * (1 - tens * 0.25) + this.heartbeat * 260;
    this.danger.intensity = tens * 60 + this.heartbeat * 420 * Math.max(0.3, tens);
    this.rims[0].intensity = 160 * (1 - tens * 0.6);
    this.rims[1].intensity = 110 + tens * 140;

    // Stof dwarrelt in het licht
    const dp = this.dust.geometry.attributes.position;
    for (let i = 0; i < dp.count; i++) {
      const s = this.dustSeeds[i];
      dp.setY(i, dp.getY(i) + Math.sin(t * 0.3 + s) * 0.002 + 0.0015);
      dp.setX(i, dp.getX(i) + Math.cos(t * 0.2 + s) * 0.002);
      if (dp.getY(i) > 11) dp.setY(i, -9);
    }
    dp.needsUpdate = true;

    this.updatePen(dt, t);
    this.updateBlobs(dt, t);
    this.updateSparks(dt);
    this.updateConfetti(dt);
    this.updatePodium(dt);

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.age += dt;
      p.sprite.position.y += dt * 1.2;
      p.sprite.material.opacity = Math.max(0, 1 - Math.max(0, p.age - 0.8) / 0.8);
      if (p.age > 1.6) {
        this.scene.remove(p.sprite);
        p.sprite.material.map.dispose();
        p.sprite.material.dispose();
        this.popups.splice(i, 1);
      }
    }

    this.renderer.render(this.scene, this.camera);
  }

  updatePen(dt, t) {
    const pen = this.penMesh;
    const visible = this.pen.visible && performance.now() - this.pen.lastSeen < 2500;
    pen.visible = visible;
    if (!visible) return;
    const w = this.boardToWorld(this.pen.x, this.pen.y, this.pen.down ? 0.02 : 0.35);
    pen.position.x = damp(pen.position.x, w.x, 30, dt);
    pen.position.y = damp(pen.position.y, w.y, 30, dt);
    pen.position.z = damp(pen.position.z, w.z, 18, dt);
    pen.rotation.set(1.05 + Math.sin(t * 2) * 0.03, 0, -0.35);
  }

  updateBlobs(dt, t) {
    const penWorld = this.boardToWorld(this.pen.x, this.pen.y, 0);
    const penActive = this.pen.visible && performance.now() - this.pen.lastSeen < 2500;
    let i = 0;
    for (const blob of this.blobs.values()) {
      i++;
      const g = blob.group;
      const home = blob.podium || blob.home;
      // Positie: veer richting thuis, met sprongen
      blob.vy -= 22 * dt;
      blob.hop += blob.vy * dt;
      if (blob.hop < 0) {
        blob.hop = 0;
        blob.vy = 0;
      }
      const bob = reduceMotion ? 0 : Math.sin(t * 2 + blob.phase) * 0.06;
      g.position.x = damp(g.position.x, home.x, 4, dt);
      g.position.z = damp(g.position.z, home.z, 4, dt);
      g.position.y = damp(g.position.y, home.y + blob.hop + bob, blob.podium ? 3 : 8, dt);

      // Knijpen en rekken: plat bij de landing, lang in de lucht
      const stretch = Math.min(0.25, Math.abs(blob.vy) * 0.03);
      const squish = Math.sin(t * 3 + blob.phase) * 0.025;
      blob.body.scale.set(1 - stretch * 0.5 + squish, 1 + stretch - squish, 1 - stretch * 0.5 + squish);
      blob.body.rotation.z = Math.sin(t * 1.3 + blob.phase) * 0.06;
      if (blob.happy > 0) blob.body.rotation.y += dt * 9;
      else blob.body.rotation.y = damp(blob.body.rotation.y % (Math.PI * 2), 0, 6, dt);

      // Ogen volgen de pen (of kijken naar het publiek)
      let lookTarget;
      if (penActive && blob.id !== this.drawerId) lookTarget = penWorld;
      else if (blob.id === this.drawerId && penActive) lookTarget = penWorld;
      else lookTarget = new THREE.Vector3(this.camera.position.x + Math.sin(t * 0.5 + i) * 3, this.camera.position.y, this.camera.position.z);
      blob.look.lerp(lookTarget, 1 - Math.exp(-8 * dt));
      for (const { eye, pupil } of blob.eyes) {
        const local = eye.worldToLocal(blob.look.clone()).normalize();
        pupil.position.set(local.x * 0.1, local.y * 0.1, 0.06 + Math.max(0, local.z) * 0.06);
      }
      // Knipperen; dichte ogen voor wie weg is; blije spleetjes na een juiste gok
      blob.blinkAt -= dt;
      if (blob.blinkAt < 0) {
        blob.blink = 0.15;
        blob.blinkAt = 2 + Math.random() * 5;
      }
      blob.blink -= dt;
      blob.happy = Math.max(0, blob.happy - dt);
      const closed = !blob.player.connected ? 0.08 : blob.blink > 0 ? 0.1 : blob.happy > 0 ? 0.35 : 1;
      for (const { eye } of blob.eyes) eye.scale.y = damp(eye.scale.y, closed, 25, dt);
    }
  }

  updateSparks(dt) {
    const pos = this.sparks.geometry.attributes.position;
    const col = this.sparks.geometry.attributes.color;
    let any = false;
    for (let i = 0; i < this.sparkData.length; i++) {
      const s = this.sparkData[i];
      if (s.life <= 0) continue;
      any = true;
      s.life -= dt;
      s.vy -= 3 * dt;
      pos.setXYZ(i, pos.getX(i) + s.vx * dt, pos.getY(i) + s.vy * dt, pos.getZ(i) + s.vz * dt);
      if (s.life <= 0) pos.setXYZ(i, 0, -999, 0);
      else col.setXYZ(i, col.getX(i) * 0.97, col.getY(i) * 0.97, col.getZ(i) * 0.97);
    }
    if (any) {
      pos.needsUpdate = true;
      col.needsUpdate = true;
    }
  }

  updateConfetti(dt) {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const zero = new THREE.Vector3(0, 0, 0);
    let any = false;
    for (let i = 0; i < this.confettiData.length; i++) {
      const d = this.confettiData[i];
      if (d.life <= 0) continue;
      any = true;
      d.life -= dt;
      d.v.y -= 9 * dt;
      d.v.multiplyScalar(1 - 1.6 * dt);
      d.p.addScaledVector(d.v, dt);
      d.r.x += d.w.x * dt;
      d.r.y += d.w.y * dt;
      d.r.z += d.w.z * dt;
      q.setFromEuler(d.r);
      m.compose(d.p, q, d.life > 0 ? s : zero);
      this.confetti.setMatrixAt(i, m);
    }
    if (any) this.confetti.instanceMatrix.needsUpdate = true;
  }

  updatePodium(dt) {
    if (!this.podium.visible) return;
    this.podiumSteps.forEach((s, i) => {
      s.grow = Math.min(1, s.grow + dt * (1.2 - i * 0.2));
      const e = 1 - Math.pow(1 - s.grow, 3);
      s.pivot.scale.y = Math.max(0.001, e);
    });
  }
}
