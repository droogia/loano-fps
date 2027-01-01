// Loano FPS - minimap (rotating, heading up) and full map with click-to-teleport
import { AREA } from './geo.js';

export class Minimap {
  constructor(canvas, bigCanvas, T, osm, buildings, roadWays) {
    this.cv = canvas; this.big = bigCanvas;
    const M = 300;
    this.x0 = AREA.xmin - M; this.y1 = AREA.ymax + M;
    this.W = AREA.xmax - AREA.xmin + 2 * M; this.H = AREA.ymax - AREA.ymin + 2 * M;
    this.scale = 4096 / Math.max(this.W, this.H);          // px per metre (~1.1 m per pixel)
    const map = document.createElement('canvas');
    map.width = Math.ceil(this.W * this.scale); map.height = Math.ceil(this.H * this.scale);
    this.map = map;
    const c = map.getContext('2d');
    const X = (x) => (x - this.x0) * this.scale, Y = (y) => (this.y1 - y) * this.scale;
    // terrain: sea / land / elevation tint (computed at 1/4 resolution, then scaled up)
    const bg = document.createElement('canvas');
    bg.width = Math.ceil(map.width / 4); bg.height = Math.ceil(map.height / 4);
    const img = bg.getContext('2d').createImageData(bg.width, bg.height);
    for (let py = 0; py < bg.height; py++) for (let px = 0; px < bg.width; px++) {
      const x = this.x0 + px * 4 / this.scale, y = this.y1 - py * 4 / this.scale;
      const h = T.heightAt(x, y), k = (py * bg.width + px) * 4;
      if (h < 0.05) { const d = Math.min(1, -h / 15); img.data[k] = 70 - 40 * d; img.data[k + 1] = 140 - 60 * d; img.data[k + 2] = 165 - 40 * d; }
      else { const e = Math.min(1, h / 250); img.data[k] = 196 - 60 * e; img.data[k + 1] = 196 - 40 * e; img.data[k + 2] = 176 - 70 * e; }
      img.data[k + 3] = 255;
    }
    bg.getContext('2d').putImageData(img, 0, 0);
    c.imageSmoothingEnabled = true; c.drawImage(bg, 0, 0, map.width, map.height);
    const poly = (ring, fill) => { c.beginPath(); ring.forEach(([x, y], i) => i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))); c.closePath(); c.fillStyle = fill; c.fill(); };
    for (const a of osm.areas) {
      const t = a.tags;
      if (t.natural === 'beach' || t.natural === 'sand') poly(a.outer, '#e2d2a8');
      else if (t.landuse === 'forest' || t.natural === 'wood' || t.natural === 'scrub') poly(a.outer, '#8fa678');
      else if (/park|garden|pitch/.test(t.leisure || '') || /grass|meadow|orchard|cemetery/.test(t.landuse || '')) poly(a.outer, '#a8c08c');
    }
    for (const b of buildings) poly(b.ring, '#8c8278');
    const order = roadWays.filter(w => w.S).sort((a, b) => a.rank - b.rank);
    for (const w of order) {
      c.beginPath();
      w.S.forEach((p, i) => i ? c.lineTo(X(p.x), Y(p.y)) : c.moveTo(X(p.x), Y(p.y)));
      c.lineCap = 'round'; c.lineJoin = 'round';
      if (w.rail) { c.strokeStyle = '#555'; c.lineWidth = 3; c.setLineDash([9, 6]); }
      else { c.strokeStyle = w.rank >= 4 ? '#f6d68a' : w.rank >= 2 ? '#ffffff' : w.tunnel === 'passage' ? '#e9d2a6' : '#f4efe6'; c.lineWidth = Math.max(2, w.w * this.scale); c.setLineDash([]); }
      c.stroke();
    }
    c.setLineDash([]);
    this.zoom = 0.8;
    this.northUp = false;
    this.bigOpen = false;
  }

  draw(px, py, yaw) {
    const c = this.cv.getContext('2d');
    const S = this.cv.width;
    c.clearRect(0, 0, S, S);
    c.save();
    c.beginPath(); c.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); c.clip();
    c.fillStyle = '#2a4a5a'; c.fillRect(0, 0, S, S);
    c.translate(S / 2, S / 2);
    if (!this.northUp) c.rotate(yaw);
    const k = this.zoom;
    c.scale(k, k);
    c.drawImage(this.map, -(px - this.x0) * this.scale, -(this.y1 - py) * this.scale);
    c.restore();
    // player arrow
    c.save(); c.translate(S / 2, S / 2);
    if (this.northUp) c.rotate(-yaw);
    c.fillStyle = '#ff4d2e'; c.strokeStyle = '#fff'; c.lineWidth = 2.5;
    c.beginPath(); c.moveTo(0, -13); c.lineTo(9, 10); c.lineTo(0, 5); c.lineTo(-9, 10); c.closePath(); c.fill(); c.stroke();
    c.restore();
    // north marker
    const a = this.northUp ? 0 : yaw;
    const nx = S / 2 + Math.sin(-a) * -(S / 2 - 16), ny = S / 2 - Math.cos(a) * (S / 2 - 16);
    c.fillStyle = 'rgba(0,0,0,0.55)'; c.beginPath(); c.arc(nx, ny, 12, 0, 7); c.fill();
    c.fillStyle = '#fff'; c.font = 'bold 15px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('N', nx, ny + 1);
    c.beginPath(); c.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); c.strokeStyle = 'rgba(255,255,255,0.8)'; c.lineWidth = 3; c.stroke();
  }

  drawBig(px, py, yaw) {
    const cv = this.big, c = cv.getContext('2d');
    const r = cv.getBoundingClientRect();
    cv.width = r.width * devicePixelRatio; cv.height = r.height * devicePixelRatio;
    const s = Math.min(cv.width / this.map.width, cv.height / this.map.height);
    const ox = (cv.width - this.map.width * s) / 2, oy = (cv.height - this.map.height * s) / 2;
    this.bigXf = { s, ox, oy };
    c.fillStyle = '#1d3440'; c.fillRect(0, 0, cv.width, cv.height);
    c.drawImage(this.map, ox, oy, this.map.width * s, this.map.height * s);
    const X = ox + (px - this.x0) * this.scale * s, Y = oy + (this.y1 - py) * this.scale * s;
    c.save(); c.translate(X, Y); c.rotate(-yaw);
    const k = devicePixelRatio * 1.4;
    c.fillStyle = '#ff4d2e'; c.strokeStyle = '#fff'; c.lineWidth = 2 * k;
    c.beginPath(); c.moveTo(0, -12 * k); c.lineTo(8 * k, 9 * k); c.lineTo(0, 4 * k); c.lineTo(-8 * k, 9 * k); c.closePath(); c.fill(); c.stroke();
    c.restore();
  }
  bigToWorld(clientX, clientY) {
    const r = this.big.getBoundingClientRect();
    const { s, ox, oy } = this.bigXf;
    const cx = (clientX - r.left) * devicePixelRatio, cy = (clientY - r.top) * devicePixelRatio;
    return [this.x0 + (cx - ox) / s / this.scale, this.y1 - (cy - oy) / s / this.scale];
  }
}
