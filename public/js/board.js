// Teken-engine: houdt de lijst met operaties bij (spiegel van de server) en rendert die op een 2D canvas.
// Dat canvas wordt in de 3D-scène als textuur op het whiteboard gebruikt.

export const BOARD_W = 1600;
export const BOARD_H = 1000;
export const BOARD_BG = '#f6f7f3';

export class Board {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = BOARD_W;
    this.canvas.height = BOARD_H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.ops = [];
    this.dirty = true;
    this.onInk = null; // callback(x, y, color) voor vonkjes in 3D
    this.clear();
  }

  clear() {
    this.ctx.fillStyle = BOARD_BG;
    this.ctx.fillRect(0, 0, BOARD_W, BOARD_H);
    this.dirty = true;
  }

  /** Vervangt alles (bv. bij een nieuwe beurt of na terugkeren). */
  reset(ops = []) {
    this.ops = ops.map((op) => (op.k === 's' ? { ...op, p: [...op.p] } : { ...op }));
    this.redraw();
  }

  redraw() {
    const ink = this.onInk;
    this.onInk = null; // geen vonkenregen bij het opnieuw opbouwen
    this.clear();
    for (const op of this.ops) this.renderOp(op);
    this.onInk = ink;
    this.dirty = true;
  }

  renderOp(op) {
    if (op.k === 's') this.drawStroke(op, 0);
    else if (op.k === 'f') this.floodFill(op.x, op.y, op.c);
    else if (op.k === 'x') this.clear();
  }

  /** Past een netwerk-operatie toe, met dezelfde regels als server/game.js#applyDrawOp. */
  apply(op) {
    switch (op.k) {
      case 'b': {
        const stroke = { k: 's', c: op.c, w: op.w, e: op.e, p: [op.x, op.y] };
        this.ops.push(stroke);
        this.drawStroke(stroke, 0);
        break;
      }
      case 'p': {
        const last = this.ops[this.ops.length - 1];
        if (!last || last.k !== 's') return;
        const from = last.p.length / 2;
        last.p.push(...op.p);
        this.drawStroke(last, from);
        break;
      }
      case 'f':
        this.ops.push({ k: 'f', x: op.x, y: op.y, c: op.c });
        this.floodFill(op.x, op.y, op.c);
        break;
      case 'u':
        this.ops.pop();
        this.redraw();
        break;
      case 'x':
        this.ops.push({ k: 'x' });
        this.clear();
        break;
    }
    this.dirty = true;
  }

  /**
   * Tekent een lijn vanaf punt `from` met kwadratische krommen door de middens,
   * zodat lijnen vloeiend ogen. Incrementeel bruikbaar tijdens het tekenen.
   */
  drawStroke(stroke, from) {
    const ctx = this.ctx;
    const p = stroke.p;
    const n = p.length / 2;
    const X = (i) => p[i * 2] * BOARD_W;
    const Y = (i) => p[i * 2 + 1] * BOARD_H;
    const color = stroke.e ? BOARD_BG : stroke.c;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = stroke.w;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (from === 0) {
      ctx.beginPath();
      ctx.arc(X(0), Y(0), stroke.w / 2, 0, Math.PI * 2);
      ctx.fill();
      from = 1;
    }
    for (let i = Math.max(1, from); i < n; i++) {
      ctx.beginPath();
      if (i === 1) {
        ctx.moveTo(X(0), Y(0));
        ctx.lineTo((X(0) + X(1)) / 2, (Y(0) + Y(1)) / 2);
      } else {
        const mx0 = (X(i - 2) + X(i - 1)) / 2, my0 = (Y(i - 2) + Y(i - 1)) / 2;
        const mx1 = (X(i - 1) + X(i)) / 2, my1 = (Y(i - 1) + Y(i)) / 2;
        ctx.moveTo(mx0, my0);
        ctx.quadraticCurveTo(X(i - 1), Y(i - 1), mx1, my1);
      }
      // Staart tot het laatste punt; dekkende kleur dus overlap is onzichtbaar.
      ctx.lineTo(X(i), Y(i));
      ctx.stroke();
    }
    if (n > 0 && !stroke.e && this.onInk) this.onInk(p[(n - 1) * 2], p[(n - 1) * 2 + 1], color);
  }

  /** Scanline flood fill met tolerantie, zodat ook anti-aliasranden mee gevuld worden. */
  floodFill(nx, ny, hex) {
    const sx = Math.floor(nx * (BOARD_W - 1));
    const sy = Math.floor(ny * (BOARD_H - 1));
    const img = this.ctx.getImageData(0, 0, BOARD_W, BOARD_H);
    const d = img.data;
    const fr = parseInt(hex.slice(1, 3), 16), fg = parseInt(hex.slice(3, 5), 16), fb = parseInt(hex.slice(5, 7), 16);
    const start = (sy * BOARD_W + sx) * 4;
    const tr = d[start], tg = d[start + 1], tb = d[start + 2];
    if (Math.abs(tr - fr) < 8 && Math.abs(tg - fg) < 8 && Math.abs(tb - fb) < 8) return;
    const TOL = 70;
    const match = (i) => Math.abs(d[i] - tr) <= TOL && Math.abs(d[i + 1] - tg) <= TOL && Math.abs(d[i + 2] - tb) <= TOL;
    const seen = new Uint8Array(BOARD_W * BOARD_H);
    const stack = [sx, sy];
    while (stack.length) {
      const y = stack.pop();
      let x = stack.pop();
      let idx = y * BOARD_W + x;
      while (x >= 0 && !seen[idx] && match(idx * 4)) { x--; idx--; }
      x++; idx++;
      let up = false, down = false;
      while (x < BOARD_W && !seen[idx] && match(idx * 4)) {
        seen[idx] = 1;
        const i = idx * 4;
        d[i] = fr; d[i + 1] = fg; d[i + 2] = fb; d[i + 3] = 255;
        if (y > 0) {
          const u = idx - BOARD_W;
          if (!seen[u] && match(u * 4)) { if (!up) { stack.push(x, y - 1); up = true; } } else up = false;
        }
        if (y < BOARD_H - 1) {
          const dn = idx + BOARD_W;
          if (!seen[dn] && match(dn * 4)) { if (!down) { stack.push(x, y + 1); down = true; } } else down = false;
        }
        x++; idx++;
      }
    }
    this.ctx.putImageData(img, 0, 0);
  }

  /** Speelt een opgeslagen tekening geleidelijk af (achtergrond op het startscherm). */
  replay(ops, { duration = 7000, onDone } = {}) {
    this.stopReplay();
    this.reset([]);
    // Elke lijn opknippen in kleine stukjes zodat de tekening 'groeit'.
    const steps = [];
    for (const op of ops) {
      if (op.k === 's') {
        steps.push({ k: 'b', c: op.c, w: op.w, e: op.e, x: op.p[0], y: op.p[1] });
        for (let i = 2; i < op.p.length; i += 8) steps.push({ k: 'p', p: op.p.slice(i, i + 8) });
      } else steps.push(op.k === 'f' ? { k: 'f', x: op.x, y: op.y, c: op.c } : { k: op.k });
    }
    if (!steps.length) return onDone?.();
    const startedAt = performance.now();
    let i = 0;
    const tick = () => {
      const target = Math.min(steps.length, Math.ceil(((performance.now() - startedAt) / duration) * steps.length));
      while (i < target) this.apply(steps[i++]);
      if (i < steps.length) this.replayRaf = requestAnimationFrame(tick);
      else {
        this.replayRaf = null;
        onDone?.();
      }
    };
    this.replayRaf = requestAnimationFrame(tick);
  }

  stopReplay() {
    if (this.replayRaf) cancelAnimationFrame(this.replayRaf);
    this.replayRaf = null;
  }

  /** Schrijft tekst in 'handschrift' op het bord (fallback als er nog geen tekeningen zijn). */
  writeTitle(text, sub) {
    this.reset([]);
    const ctx = this.ctx;
    ctx.fillStyle = '#1d2a5c';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '260px "Caveat Brush", "Comic Sans MS", cursive';
    ctx.fillText(text, BOARD_W / 2, BOARD_H / 2 - 60);
    if (sub) {
      ctx.fillStyle = '#d62839';
      ctx.font = '84px "Caveat Brush", "Comic Sans MS", cursive';
      ctx.fillText(sub, BOARD_W / 2, BOARD_H / 2 + 150);
    }
    this.dirty = true;
  }
}
