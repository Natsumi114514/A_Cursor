// Crisp 2D FX Overlay: Sprites (Sleep/Wake/Outfit), Click Ripples, Volume Bubbles, Hearts, Stars, Stomp Dust
(function (global) {
  const TAU = Math.PI * 2;

  class DianaFXOverlay {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.sheet = null;
      this.cells = {};
      this.sprites = {};
      this.spritePack = null;
      this._lastShadowKey = '';
      this._hadDynamicFx = true;
      this._lastSpriteDrawKey = '';
    }

    async loadSpritePack(baseUrl, manifest) {
      if (!manifest || !manifest.actions) {
        this.spritePack = null;
        return null;
      }
      const actions = {};
      const entries = Object.entries(manifest.actions);
      await Promise.all(entries.map(async ([act, relList]) => {
        const imgs = await Promise.all((relList || []).map((rel) => new Promise((res) => {
          const im = new Image();
          im.onload = () => res(im);
          im.onerror = () => res(null);
          im.src = `${baseUrl}/${rel.split('/').map(encodeURIComponent).join('/')}`;
        })));
        const valid = imgs.filter(Boolean);
        if (valid.length) actions[act] = valid;
      }));
      this.spritePack = { actions };
      return this.spritePack;
    }

    drawSpritePackFrame(actionKey, u, yawRad, pitchRad, zoom, showShadow, ripples, bubble) {
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      if (!this.spritePack || !this.spritePack.actions) return;

      const acts = this.spritePack.actions;
      const ax = Math.sin(yawRad || 0);
      const ay = Math.cos(yawRad || 0);
      let frames = null;
      let flipX = false;

      // Support full 8-direction directional sprites when available (idle, run, walk, patLeft, patRight, read/eating, AND carry with donut_prop!)
      const hasDonutProp = actionKey === 'carry' && acts.donut_prop && acts.donut_prop.length > 0 && acts.run;
      const dirBase = (actionKey === 'walk' || hasDonutProp) ? 'run' : actionKey;
      if (['idle', 'run', 'patLeft', 'patRight', 'read'].includes(dirBase)) {
        let suffix = '';
        if (Math.abs(ax) < 0.38) {
          suffix = ay < 0 ? '_up' : '_down';
        } else if (Math.abs(ay) < 0.38) {
          suffix = '';
          flipX = ax < 0;
        } else {
          suffix = ay < 0 ? '_up_right' : '_down_right';
          flipX = ax < 0;
        }
        if (suffix && acts[dirBase + suffix]) {
          frames = acts[dirBase + suffix];
        } else if (acts[dirBase]) {
          frames = acts[dirBase];
          flipX = ax < -0.25;
        }
      }

      if (!frames) {
        frames = acts[actionKey] || (actionKey === 'walk' ? acts.run : null) || (actionKey === 'volume_demo' ? acts.wave : null) || acts.idle;
        if (actionKey === 'carry' && !hasDonutProp) flipX = ax < -0.25;
      }
      if (!frames || !frames.length) return;

      const n = frames.length;
      const idx = Math.min(n - 1, Math.floor((((u % 1) + 1) % 1) * n));
      const z = zoom || 1.0;
      const hasDyn = (ripples && ripples.length > 0) || !!bubble || hasDonutProp;
      const dKey = `sp|${actionKey}|${idx}|${flipX ? 1 : 0}|${w}|${h}|${z.toFixed(2)}|${showShadow ? 1 : 0}`;
      if (!hasDyn && dKey === this._lastSpriteDrawKey) return;
      this._lastSpriteDrawKey = hasDyn ? '' : dKey;

      ctx.clearRect(0, 0, w, h);

      const ppu = (h / (4.5 / z));
      const footX = w * 0.50;
      const footY = h * 0.80;

      this.drawRipples(ctx, ripples, footX, footY, ppu);

      if (showShadow) {
        const grad = ctx.createRadialGradient(footX, footY, 2, footX, footY, ppu * 0.52);
        grad.addColorStop(0, 'rgba(30, 18, 28, 0.22)');
        grad.addColorStop(1, 'rgba(30, 18, 28, 0.0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(footX, footY, ppu * 0.52, ppu * 0.17, 0, 0, TAU);
        ctx.fill();
      }

      const img = frames[idx];
      const drawH = h * 0.58 * z;
      const drawW = (drawH * img.width) / Math.max(1, img.height);

      const drawRollingDonut = () => {
        if (!hasDonutProp) return;
        const dImg = acts.donut_prop[0];
        const dSz = drawH * 0.36;
        const dOffX = ax * drawH * 0.34;
        const dOffY = -drawH * 0.22 + ay * drawH * 0.16;
        const rollDir = ax < -0.15 ? -1 : 1;
        const rollAng = (((u % 1) + 1) % 1) * TAU * rollDir;
        ctx.save();
        ctx.translate(footX + dOffX, footY + dOffY);
        ctx.rotate(rollAng);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(dImg, -dSz * 0.5, -dSz * 0.5, dSz, dSz);
        ctx.restore();
      };

      const donutBehind = hasDonutProp && ay < -0.35;
      if (donutBehind) drawRollingDonut();

      ctx.save();
      ctx.translate(footX, footY);
      if (flipX) ctx.scale(-1, 1);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, -drawW * 0.5, -drawH * 0.955, drawW, drawH);
      ctx.restore();

      if (!donutBehind) drawRollingDonut();

      if (bubble) {
        this.drawBubble(ctx, bubble, w, h, ppu, [0, 2.2, 0], 0, pitchRad, z);
      }
      this._lastShadowKey = '';
      this._hadDynamicFx = true;
    }

    async loadStickers(baseDir, meta) {
      if (!meta || !meta.file) return;
      this.cells = meta.cells || {};
      this.sheet = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = `${baseDir}/${meta.file}`;
      });
    }

    async loadSprites(baseUrl, defs) {
      for (const [name, info] of Object.entries(defs)) {
        const folder = info.folder || name;
        const start = info.start ?? 0;
        const end = info.end ?? (info.count - 1);
        const frames = [];
        for (let i = start; i <= end; i++) {
          const idx = String(i).padStart(2, '0');
          const img = await new Promise((resolve, reject) => {
            const im = new Image();
            im.onload = () => resolve(im);
            im.onerror = reject;
            im.src = `${baseUrl}/${folder}/frame_${idx}.png`;
          });
          frames.push(img);
        }
        this.sprites[name] = { frames, footRatio: info.footRatio || 0.95, heightScale: info.heightScale || 0.58 };
      }
    }

    project(pt, yawRad, pitchRad, w, h, zoom) {
      const x = pt[0] * Math.cos(yawRad) + pt[2] * Math.sin(yawRad);
      const z = -pt[0] * Math.sin(yawRad) + pt[2] * Math.cos(yawRad);
      const y = pt[1];
      const yp = y * Math.cos(pitchRad) + z * Math.sin(pitchRad);
      const halfH = 2.25 / (zoom || 1);
      const aspect = w / Math.max(1, h);
      const halfW = halfH * aspect;
      const nx = x / halfW;
      const ny = yp / halfH - 0.60;
      return [(nx * 0.5 + 0.5) * w, (0.5 - ny * 0.5) * h];
    }

    drawHeart(ctx, x, y, size, alpha) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      ctx.fillStyle = '#ff7aa2';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, size * 0.14);
      ctx.beginPath();
      const s = size * 0.5;
      ctx.moveTo(0, s * 0.45);
      ctx.bezierCurveTo(-s * 1.1, -s * 0.3, -s * 0.9, -s * 1.15, 0, -s * 0.45);
      ctx.bezierCurveTo(s * 0.9, -s * 1.15, s * 1.1, -s * 0.3, 0, s * 0.45);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    drawStar(ctx, x, y, r, color, alpha) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      ctx.fillStyle = color;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, r * 0.18);
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const rad = i % 2 === 0 ? r : r * 0.42;
        if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
        else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    drawRipples(ctx, ripples, footX, footY, ppu) {
      if (!ripples || ripples.length === 0) return;
      for (const r of ripples) {
        const t = r.t; // 0..1
        const e = 1 - Math.pow(1 - t, 3);
        const rx = ppu * (0.18 + 0.58 * e);
        const a = Math.max(0, 1 - t);
        ctx.save();
        ctx.translate(footX, footY);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, rx * 0.36, 0, 0, TAU);
        ctx.fillStyle = `rgba(255, 138, 178, ${0.18 * a})`;
        ctx.fill();
        ctx.lineWidth = Math.max(2, ppu * 0.032);
        ctx.strokeStyle = `rgba(255, 118, 162, ${0.88 * a})`;
        ctx.stroke();
        ctx.restore();
      }
    }

    _wrapBubbleLines(ctx, text, maxW) {
      if (ctx.measureText(text).width <= maxW) return [text];
      const chars = Array.from(text);
      const totalW = ctx.measureText(text).width;
      const numLines = Math.min(3, Math.max(2, Math.ceil(totalW / maxW)));
      const targetW = Math.min(maxW, (totalW / numLines) * 1.12);
      const lines = [];
      let cur = '';
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        const next = cur + ch;
        const limit = lines.length < numLines - 1 ? targetW : maxW;
        if (cur && ctx.measureText(next).width > limit) {
          if (/[，。！？、~…,.!?]/.test(ch) && ctx.measureText(next).width <= maxW) {
            lines.push(next);
            cur = '';
            continue;
          }
          lines.push(cur);
          cur = ch;
        } else {
          cur = next;
        }
      }
      if (cur) lines.push(cur);
      return lines;
    }

    drawBubble(ctx, bubble, w, h, ppu, headPos, yawRad, pitchRad, zoom) {
      if (!bubble || !bubble.text) return;
      const hp = headPos || [0, 2.35, 0];
      const [hx, hy] = this.project([hp[0], hp[1] + 0.36, hp[2]], yawRad || 0, pitchRad || 0.25, w, h, zoom || 1);
      const fontSize = Math.max(11, Math.round(ppu * (bubble.loud ? 0.172 : 0.155)));
      ctx.save();
      ctx.globalAlpha = bubble.alpha ?? 1;
      ctx.font = `700 ${fontSize}px "Microsoft YaHei UI", "Segoe UI", sans-serif`;

      const padX = Math.max(10, fontSize * 0.72);
      const padY = Math.max(6, fontSize * 0.44);
      const maxContentW = Math.max(80, w - 16 - padX * 2);
      const lines = this._wrapBubbleLines(ctx, bubble.text, maxContentW);
      const lineH = fontSize * 1.32;

      let maxLineW = 0;
      for (const ln of lines) {
        const lw = ctx.measureText(ln).width;
        if (lw > maxLineW) maxLineW = lw;
      }

      const bw = Math.min(w - 12, maxLineW + padX * 2);
      const bh = lines.length * lineH + padY * 2 - (lineH - fontSize) * 0.4;
      const bx = Math.max(6, Math.min(w - bw - 6, hx - bw * 0.5));
      const by = Math.max(6, hy - bh - 10);

      // Cute pink-white rounded speech bubble
      ctx.fillStyle = bubble.loud ? '#fff0f5' : '#ffffff';
      ctx.strokeStyle = bubble.loud ? '#e8507a' : '#f28ca8';
      ctx.lineWidth = Math.max(1.8, fontSize * 0.12);
      const rad = Math.min(18, bh * 0.38);
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, rad);
      ctx.fill();
      ctx.stroke();

      // Little pointer tail
      const tx = Math.max(bx + 14, Math.min(bx + bw - 14, hx));
      ctx.beginPath();
      ctx.moveTo(tx - 6, by + bh - 1);
      ctx.lineTo(tx, by + bh + 7);
      ctx.lineTo(tx + 6, by + bh - 1);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = bubble.loud ? '#c82d5a' : '#6c3446';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const firstY = by + padY + fontSize * 0.52;
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], bx + bw * 0.5, firstY + i * lineH, bw - padX * 1.4);
      }
      ctx.restore();
    }

    drawSpriteFrame(name, u, showShadow, fxList, yawRad, pitchRad, zoom, ripples, bubble) {
      const sp = this.sprites[name];
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      ctx.clearRect(0, 0, w, h);
      if (!sp || !sp.frames.length) return;

      const z = zoom || 1.0;
      const ppu = (h / (4.5 / z));
      const footX = w * 0.50;
      const footY = h * 0.80;

      this.drawRipples(ctx, ripples, footX, footY, ppu);

      if (showShadow) {
        const grad = ctx.createRadialGradient(footX, footY, 2, footX, footY, ppu * 0.54);
        grad.addColorStop(0, 'rgba(30, 18, 28, 0.22)');
        grad.addColorStop(1, 'rgba(30, 18, 28, 0.0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(footX, footY, ppu * 0.54, ppu * 0.18, 0, 0, TAU);
        ctx.fill();
      }

      const n = sp.frames.length;
      const idx = Math.min(n - 1, Math.floor((((u % 1) + 1) % 1) * n));
      const img = sp.frames[idx];

      const drawH = h * sp.heightScale * z;
      const drawW = (drawH * img.width) / Math.max(1, img.height);
      const dx = footX - drawW * 0.5;
      const dy = footY - drawH * sp.footRatio;

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, dx, dy, drawW, drawH);
      ctx.restore();

      if (fxList && fxList.length > 0) {
        this._drawFxList(ctx, fxList, yawRad || 0, pitchRad || 0.25, w, h, z, ppu, [0, 2.2, 0]);
      }
      if (bubble) {
        this.drawBubble(ctx, bubble, w, h, ppu, [0, 2.2, 0], 0, pitchRad, z);
      }
    }

    drawImage2D(img, state, u, yawRad, pitchRad, zoom, showShadow, ripples, bubble) {
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      ctx.clearRect(0, 0, w, h);
      if (!img) return;

      const z = zoom || 1.0;
      const ppu = (h / (4.5 / z));
      const footX = w * 0.50;
      const footY = h * 0.80;

      this.drawRipples(ctx, ripples, footX, footY, ppu);

      if (showShadow) {
        const grad = ctx.createRadialGradient(footX, footY, 2, footX, footY, ppu * 0.50);
        grad.addColorStop(0, 'rgba(30, 18, 28, 0.22)');
        grad.addColorStop(1, 'rgba(30, 18, 28, 0.0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(footX, footY, ppu * 0.50, ppu * 0.17, 0, 0, TAU);
        ctx.fill();
      }

      const drawH = h * 0.58 * z;
      const drawW = (drawH * img.width) / Math.max(1, img.height);
      const phase = ((u % 1) + 1) % 1;
      let sx = 1, sy = 1, rot = 0, dyOff = 0;
      const flipX = Math.sin(yawRad || 0) < -0.18 ? -1 : 1;

      if (state === 'run' || state === 'walk') {
        const bounce = Math.abs(Math.sin(phase * TAU));
        dyOff = -bounce * drawH * (state === 'run' ? 0.11 : 0.06);
        rot = Math.sin(phase * TAU) * (state === 'run' ? 0.10 : 0.05);
      } else if (state === 'patLeft' || state === 'patRight' || state === 'staff') {
        const k = Math.sin(phase * Math.PI);
        sx = 1 + 0.14 * k;
        sy = 1 - 0.14 * k;
        dyOff = -k * drawH * 0.12;
        rot = (state === 'patLeft' ? -0.16 : state === 'patRight' ? 0.16 : 0) * k;
      } else if (state === 'shy') {
        rot = Math.sin(phase * TAU * 2) * 0.12;
      } else if (state === 'dizzy') {
        rot = phase < 0.45 ? (phase / 0.45) * TAU * 2 : -1.15;
      } else if (state === 'sleep') {
        sy = 0.94 + 0.04 * Math.sin(phase * TAU);
        sx = 1.04 - 0.03 * Math.sin(phase * TAU);
      } else {
        sy = 1 + 0.02 * Math.sin(phase * TAU);
      }

      ctx.save();
      ctx.translate(footX, footY + dyOff);
      ctx.rotate(rot);
      ctx.scale(flipX * sx, sy);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, -drawW * 0.5, -drawH, drawW, drawH);
      ctx.restore();

      const fxList = state === 'shy' ? [{ t: 'hearts', u: phase }] : state === 'dizzy' ? [{ t: 'stars', u: phase }] : [];
      if (fxList.length) this._drawFxList(ctx, fxList, 0, pitchRad || 0.25, w, h, z, ppu, [0, 2.2, 0]);
      if (bubble) this.drawBubble(ctx, bubble, w, h, ppu, [0, 2.2, 0], 0, pitchRad, z);
      this._lastShadowKey = '';
      this._hadDynamicFx = true;
      this._lastSpriteDrawKey = '';
    }

    draw(fxList, yawRad, pitchRad, zoom, showShadow, headPos, ripples, bubble) {
      this._lastSpriteDrawKey = '';
      const hasDynamic = (fxList && fxList.length > 0) || (ripples && ripples.length > 0) || !!bubble;
      const w = this.canvas.width;
      const h = this.canvas.height;
      const z = zoom || 1.0;
      const shadowKey = `${w}|${h}|${showShadow ? 1 : 0}|${z.toFixed(2)}`;

      if (!hasDynamic && !this._hadDynamicFx && shadowKey === this._lastShadowKey) {
        return;
      }

      const ctx = this.ctx;
      ctx.clearRect(0, 0, w, h);

      const ppu = (h / (4.5 / z));
      const [footX, footY] = this.project([0, 0.02, 0], yawRad, pitchRad, w, h, z);

      this.drawRipples(ctx, ripples, footX, footY, ppu);

      if (showShadow) {
        const grad = ctx.createRadialGradient(footX, footY, 2, footX, footY, ppu * 0.52);
        grad.addColorStop(0, 'rgba(30, 18, 28, 0.22)');
        grad.addColorStop(1, 'rgba(30, 18, 28, 0.0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(footX, footY, ppu * 0.52, ppu * 0.18, 0, 0, TAU);
        ctx.fill();
      }

      if (fxList && fxList.length > 0) {
        this._drawFxList(ctx, fxList, yawRad, pitchRad, w, h, z, ppu, headPos);
      }
      if (bubble) {
        this.drawBubble(ctx, bubble, w, h, ppu, headPos, yawRad, pitchRad, z);
      }
      this._hadDynamicFx = hasDynamic;
      this._lastShadowKey = shadowKey;
    }

    _drawFxList(ctx, fxList, yawRad, pitchRad, w, h, zoom, ppu, headPos) {
      const hp = headPos || [0, 2.25, 0];
      for (const f of fxList) {
        if (f.t === 'ring') continue;

        if (f.t === 'pic' && this.sheet && this.cells[f.n]) {
          const [cx, cy, cw, ch] = this.cells[f.n];
          let wx = f.x || 0, wy = f.y || 0, wz = f.z || 0;
          if (f.at === 'head') { wx += hp[0]; wy += hp[1]; wz += hp[2]; }
          else if (f.at === 'mouth') { wy += 1.78; wz += 0.42; }
          const [px, py] = this.project([wx, wy, wz], yawRad, pitchRad, w, h, zoom);
          const sz = (f.s || 0.4) * ppu;
          ctx.save();
          ctx.globalAlpha = f.a ?? 1;
          ctx.translate(px, py);
          if (f.r) ctx.rotate(f.r);
          ctx.drawImage(this.sheet, cx, cy, cw, ch, -sz * 0.5, -sz * 0.5, sz, sz);
          ctx.restore();
        } else if (f.t === 'hearts') {
          const u = f.u || 0;
          for (let i = 0; i < 3; i++) {
            const ph = (u + i * 0.33) % 1;
            const hx = hp[0] + (i - 1) * 0.42 + Math.sin(ph * TAU) * 0.12;
            const hy = hp[1] + 0.15 + ph * 0.82;
            const [px, py] = this.project([hx, hy, hp[2] + 0.2], yawRad, pitchRad, w, h, zoom);
            const al = Math.sin(ph * Math.PI);
            this.drawHeart(ctx, px, py, ppu * (0.24 + 0.12 * al), al * 0.92);
          }
        } else if (f.t === 'stars') {
          const u = f.u || 0;
          const a = f.a ?? 1;
          for (let i = 0; i < 4; i++) {
            const ang = u * TAU * 1.8 + (i * TAU) / 4;
            const sx = hp[0] + Math.cos(ang) * 0.48;
            const sz = hp[2] + Math.sin(ang) * 0.48;
            const sy = hp[1] + 0.36 + Math.sin(ang * 2) * 0.06;
            const [px, py] = this.project([sx, sy, sz], yawRad, pitchRad, w, h, zoom);
            this.drawStar(ctx, px, py, ppu * 0.15, i % 2 === 0 ? '#ffd24c' : '#ff7aa2', a);
          }
        } else if (f.t === 'stomp') {
          const u = f.u || 0;
          const [px, py] = this.project([f.x || 0, 0.08, f.z || 0.5], yawRad, pitchRad, w, h, zoom);
          const al = Math.max(0, 1 - u);
          ctx.save();
          ctx.globalAlpha = al * 0.85;
          for (let i = 0; i < 4; i++) {
            const ang = (i * TAU) / 4 + 0.4;
            const dist = ppu * (0.16 + 0.46 * u);
            const r = ppu * (0.16 * (1 - 0.35 * u));
            ctx.fillStyle = '#fff9f5';
            ctx.strokeStyle = '#6b4a4a';
            ctx.lineWidth = Math.max(1.5, ppu * 0.025);
            ctx.beginPath();
            ctx.arc(px + Math.cos(ang) * dist, py + Math.sin(ang) * dist * 0.42, r, 0, TAU);
            ctx.fill();
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }
  }

  global.DianaFXOverlay = DianaFXOverlay;
})(window);
