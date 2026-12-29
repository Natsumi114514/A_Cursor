// Diana Cursor Complete State Machine:
// - NO loading animation (cleanly removed per user request)
// - Typing auto-fade + Hover link/button auto-shrink + Click ripples + Volume bubbles + Chime
// - 3D active motions + 2D pajama sleep/wake/outfit-change sprites
(function (global) {
  const { REST, mixPose, clamp, lerp, PI } = global.DianaMath;
  const TAU = PI * 2;

  function sampleBaked(anim, u) {
    if (!anim) return { pose: Object.assign({}, REST), fx: [] };
    const n = anim.frames;
    const t = anim.loop ? (((u % 1) + 1) % 1) * n : clamp(u, 0, 1) * (n - 1);
    const i0 = Math.floor(t) % n;
    const i1 = anim.loop ? (i0 + 1) % n : Math.min(n - 1, i0 + 1);
    const frac = t - Math.floor(t);
    const p = Object.assign({}, REST, anim.still || {});
    const keys = anim.keys || [];
    const d0 = anim.data[i0];
    const d1 = anim.data[i1];
    for (let k = 0; k < keys.length; k++) {
      p[keys[k]] = d0[k] + (d1[k] - d0[k]) * frac;
    }
    const fx = anim.fx && anim.fx[i0] ? anim.fx[i0] : [];
    return { pose: p, fx };
  }

  // Cute Web Audio API soft chime for volume reaction (zero external audio files needed)
  let audioCtx = null;
  function playCuteChime(vol, muted) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      const baseFreq = muted ? 330 : 480 + vol * 420;
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(muted ? 260 : baseFreq * 1.25, now + 0.14);
      const amp = muted ? 0.03 : Math.min(0.14, 0.04 + vol * 0.10);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(amp, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.19);
    } catch (_) {}
  }

  class DianaPetEngine {
    constructor(renderer, fxOverlay) {
      this.renderer = renderer;
      this.fx = fxOverlay;

      this.config = {
        size: 165,
        sitAfterSec: 30,
        enableSmall: true,
        smallScale: 65,      // % size when hovering buttons/links/text fields
        typingFade: 70,      // % fade when typing (70% fade => 0.30 opacity)
        volumeReact: true,   // react to system volume changes
        volumeSound: true,   // play cute chime on volume change
        clickRipple: true,   // pink ripple on clicks
        showShadow: true,
      };

      this.curId = 'idle';
      this.u = 0;
      this.blendT = 1;
      this.blendDur = 0.15;
      this.fromPose = Object.assign({}, REST);
      this.lastPose = Object.assign({}, REST);

      this.yaw = 0;
      this.targetYaw = 0;
      this.pitch = 0.25;

      // Visual polish states
      this.zoom = 1.0;
      this.hoverSmall = false;
      this.typingFadeActive = false;
      this.opacity = 1.0;
      this.volumeLockFadeUntil = 0;
      this.ripples = []; // { t: 0..1 }
      this.bubble = null; // { text, loud, t, dur }
      this.paused = false;

      // Interaction states
      this.forceTestId = null;
      this.forceTestTimer = 0;
      this.isDragging = false;
      this.readTimer = 0;
      this.shyTimer = 0;
      this.oneShot = null;
      this.idleSec = 0;
      this.moveSpeed = 0;
      this.lastLocked = false;
      this.lastStatusSent = '';

      this.spriteAnim = null;
      this.inPajamaSleep = false;
      this.activeModel = { id: 'builtin_diana', kind: 'mesh3d', hasPajama: true };
      this.image2dObj = null;
      this.lastTs = performance.now();
    }

    setModelMode(model, imgObj) {
      this.activeModel = model || { id: 'builtin_diana', kind: 'mesh3d', hasPajama: true };
      this.image2dObj = imgObj || null;
      this.spriteAnim = null;
      this.inPajamaSleep = false;
      this.oneShot = null;
      this.forceTestId = null;
      this.curId = 'idle';
      this.u = 0;
    }

    getAnim(id) {
      const m = this.renderer.active && this.renderer.active.motions;
      if (m && m.anims && m.anims[id]) return m.anims[id];
      return (m && m.anims && m.anims.idle) || { dur: 3.6, loop: true };
    }

    playSprite(name, dur, loop, nextSprite = null, fx = []) {
      this.spriteAnim = { name, u: 0, dur, loop, nextSprite, fx };
    }

    switchTo(id, blendDur = 0.15) {
      if (this.curId === id) return;
      this.fromPose = Object.assign({}, this.lastPose);
      this.curId = id;
      this.u = 0;
      this.blendT = 0;
      this.blendDur = Math.max(0.02, blendDur);
    }

    triggerOneShot(id, faceYaw = null, lock = false) {
      if (this.oneShot && this.oneShot.lock && !lock && id !== 'dizzy') return;
      const anim = this.getAnim(id);
      this.oneShot = { id, u: 0, dur: anim.dur || 0.6, lock: !!lock };
      this.fromPose = Object.assign({}, this.lastPose);
      this.curId = id;
      this.u = 0;
      this.blendT = 0;
      this.blendDur = 0.08;
      if (faceYaw !== null) this.targetYaw = faceYaw;
      this.idleSec = 0;
    }

    triggerVolumeReaction(vol, muted) {
      if (!this.config.volumeReact) return;
      this.idleSec = 0;
      this.inPajamaSleep = false;
      this.spriteAnim = null;
      this.typingFadeActive = false;
      this.volumeLockFadeUntil = performance.now() + 2600;

      // Unified random pool of classic Diana quotes (NOT segmented by volume level!)
      const QUOTES = [
        '关注嘉然，顿顿解馋！',
        'OK嘉人们！全体目光向我看齐，我宣布个事儿！',
        '这里是嘉然，别看我小小的，我超能吃还超可爱的哦~',
        '然语言是世界上最美的语言！',
        '宝宝睡觉这么乖哦，一把抱住！',
        '看好了，我只教一次！',
        '哟哟哟哟哟哟~',
        '叭叭叭！嘉心糖今天也要开心呀！',
        '诶？原来我才是 AI 吗？',
        '已连接灭亡迅雷.net！',
        '谁说嘉然屁用没有的！',
        '你们答应的别忘了喔，一天就够辣！',
        '然然今天吃什么？甜甜圈还是白米饭~',
        '宅舞二十连准备！嘉心糖们跟上节奏！',
        '今天不当伪然！嘉心糖冲呀！',
        '嘘… 嘉然偷偷吃小零食中……',
      ];

      let text = QUOTES[Math.floor(Math.random() * QUOTES.length)];
      if (text === this._lastQuote && QUOTES.length > 1) {
        text = QUOTES[(QUOTES.indexOf(text) + 1) % QUOTES.length];
      }
      this._lastQuote = text;

      const loud = !muted && vol > 0.65;
      this.triggerOneShot(loud ? 'staff' : 'wave', 0, false);
      this.bubble = { text, loud, t: 0, dur: 2.4 };
      if (this.config.volumeSound) playCuteChime(vol, muted);
    }

    onHookEvent(ev) {
      if (this._wakeTimer && ev.t !== 'move_info') this._wakeNow();
      if (ev.t === 'paused') {
        this.paused = !!ev.v;
        if (this.paused) {
          this.renderer.clear();
          this.fx.ctx.clearRect(0, 0, this.fx.canvas.width, this.fx.canvas.height);
        } else {
          this.lastTs = performance.now();
        }
        return;
      }

      if (ev.t === 'typing') {
        if (performance.now() >= this.volumeLockFadeUntil && !this.bubble) {
          this.typingFadeActive = true;
        }
        return;
      }

      if (ev.t === 'small') {
        this.hoverSmall = !!ev.v;
        return;
      }

      if (ev.t === 'vol') {
        this.triggerVolumeReaction(ev.v || 0, !!ev.m);
        return;
      }

      if (ev.t === 'move_info') {
        this.moveSpeed = ev.speed || 0;
        if (ev.moved) {
          this.typingFadeActive = false;
          if (this.inPajamaSleep) {
            this.inPajamaSleep = false;
            if (this.forceTestId === 'sleep') {
              this.forceTestId = null;
              this.forceTestTimer = 0;
            }
            this.playSprite('pajama_wake', 0.65, false, { name: 'outfit_change', dur: 0.45, loop: false });
            this.oneShot = { id: 'wakeUp', u: 0, dur: 1.12, lock: true };
          }
          this.idleSec = 0;
        }
        if (ev.moveAngle !== null && ev.moveAngle !== undefined && this.moveSpeed > 22) {
          this.targetYaw = ev.moveAngle;
        }
        return;
      }

      if (ev.t === 'click') {
        this.typingFadeActive = false;
        this.idleSec = 0;
        this.inPajamaSleep = false;
        this.spriteAnim = null;
        if (this.config.clickRipple) this.ripples.push({ t: 0 });
        const yawAim = ev.aimYaw !== undefined ? ev.aimYaw : null;
        if (ev.btn === 'left') this.triggerOneShot('patLeft', yawAim, false);
        else if (ev.btn === 'right') this.triggerOneShot('patRight', yawAim, false);
        else if (ev.btn === 'middle') this.triggerOneShot('staff', null, false);
        return;
      }

      if (ev.t === 'drag') {
        this.typingFadeActive = false;
        this.isDragging = !!ev.v;
        this.idleSec = 0;
        if (this.isDragging) {
          this.inPajamaSleep = false;
          this.spriteAnim = null;
          this.oneShot = null;
          this.shyTimer = 0;
        }
        return;
      }

      if (ev.t === 'wheel') {
        this.typingFadeActive = false;
        this.idleSec = 0;
        this.inPajamaSleep = false;
        this.spriteAnim = null;
        this.readTimer = 0.72;
        return;
      }

      if (ev.t === 'shake') {
        this.typingFadeActive = false;
        this.idleSec = 0;
        this.inPajamaSleep = false;
        this.spriteAnim = null;
        if (ev.level === 'hard') {
          this.shyTimer = 0;
          this.forceTestId = null;
          this.triggerOneShot('dizzy', 0, true);
        } else {
          if (this.oneShot && this.oneShot.lock) return;
          this.shyTimer = 2.2;
          this.targetYaw = 0;
        }
        return;
      }

      if (ev.t === 'test_anim') {
        this.typingFadeActive = false;
        const id = ev.id;
        if (id === 'stop_test') {
          this.forceTestId = null;
          this.forceTestTimer = 0;
          this.oneShot = null;
          this.spriteAnim = null;
          this.inPajamaSleep = false;
          this.shyTimer = 0;
          return;
        }
        if (id === 'volume_demo') {
          this.triggerVolumeReaction(0.82, false);
          return;
        }
        if (id === 'sleep') {
          this.forceTestId = 'sleep';
          this.forceTestTimer = 7.0;
          this.inPajamaSleep = true;
          this.playSprite('outfit_change', 0.50, false, {
            name: 'pajama_doze', dur: 0.85, loop: false,
            nextSprite: { name: 'pajama_snooze', dur: 1.5, loop: true, fx: [] },
          });
          return;
        }
        if (id === 'outfit_change') {
          this.forceTestId = null;
          this.inPajamaSleep = false;
          this.playSprite('outfit_change', 0.65, false);
          this.oneShot = { id: 'outfit_change', u: 0, dur: 0.65, lock: true };
          return;
        }
        if (id === 'wakeUp') {
          this.forceTestId = null;
          this.inPajamaSleep = false;
          this.playSprite('pajama_wake', 0.65, false, { name: 'outfit_change', dur: 0.45, loop: false });
          this.oneShot = { id: 'wakeUp', u: 0, dur: 1.12, lock: true };
          return;
        }
        this.spriteAnim = null;
        this.inPajamaSleep = false;
        if (id === 'patLeft' || id === 'patRight') {
          if (this.config.clickRipple) this.ripples.push({ t: 0 });
        }
        const a = this.getAnim(id);
        const lockIt = id === 'dizzy';
        if (!a.loop) {
          this.forceTestId = null;
          this.triggerOneShot(id, 0, lockIt);
        } else {
          this.forceTestId = id;
          this.forceTestTimer = 4.5;
          this.targetYaw = id === 'walk' || id === 'run' || id === 'carry' ? 0.55 : 0;
          this.switchTo(id, 0.14);
        }
        return;
      }

      if (ev.t === 'config') {
        Object.assign(this.config, ev.config || {});
      }
    }

    step(now) {
      if (this.paused) return;
      const dt = Math.min(0.16, Math.max(0.001, (now - this.lastTs) / 1000));
      this.lastTs = now;

      // Smooth typing opacity fade
      const wantOpacity = this.typingFadeActive ? clamp(1 - (this.config.typingFade || 0) / 100, 0.05, 1) : 1.0;
      this.opacity += (wantOpacity - this.opacity) * Math.min(1, dt * 10);
      document.body.style.opacity = this.opacity.toFixed(3);

      // Smooth hover-link/button auto-shrink (respects enableSmall toggle!)
      const allowShrink = this.config.enableSmall !== false && this.hoverSmall && !this.isDragging && !(this.oneShot && this.oneShot.lock) && !this.inPajamaSleep;
      const wantZoom = allowShrink ? clamp((this.config.smallScale || 65) / 100, 0.4, 1.0) : 1.0;
      this.zoom += (wantZoom - this.zoom) * Math.min(1, dt * 11);

      // Update click ripples & speech bubble
      for (const r of this.ripples) r.t += dt / 0.58;
      this.ripples = this.ripples.filter((r) => r.t < 1.0);
      if (this.bubble) {
        this.bubble.t += dt;
        const p = this.bubble.t / this.bubble.dur;
        this.bubble.alpha = p < 0.1 ? p / 0.1 : p > 0.82 ? Math.max(0, (1 - p) / 0.18) : 1;
        if (this.bubble.t >= this.bubble.dur) this.bubble = null;
      }

      if (this.readTimer > 0) this.readTimer = Math.max(0, this.readTimer - dt);
      if (this.shyTimer > 0) this.shyTimer = Math.max(0, this.shyTimer - dt);
      if (this.forceTestTimer > 0) {
        this.forceTestTimer -= dt;
        if (this.forceTestTimer <= 0) {
          this.forceTestId = null;
          if (this.inPajamaSleep) {
            this.inPajamaSleep = false;
            this.spriteAnim = null;
          }
        }
      }

      // Priority State Machine (NO loading animation!)
      let desired = 'idle';
      if (this.forceTestId) {
        desired = this.forceTestId;
      } else if (this.oneShot) {
        desired = this.oneShot.id;
      } else if (this.isDragging) {
        desired = 'carry';
      } else if (this.readTimer > 0) {
        desired = 'read';
      } else if (this.shyTimer > 0) {
        desired = 'shy';
        this.targetYaw = 0;
      } else if (this.moveSpeed > 28) {
        desired = this.moveSpeed > 280 ? 'run' : 'walk';
      } else {
        this.idleSec += dt;
        if (this.idleSec >= this.config.sitAfterSec) {
          if (this.activeModel && this.activeModel.hasPajama) {
            if (!this.inPajamaSleep) {
              this.inPajamaSleep = true;
              this.playSprite('outfit_change', 0.50, false, {
                name: 'pajama_doze', dur: 0.90, loop: false,
                nextSprite: { name: 'pajama_snooze', dur: 1.6, loop: true, fx: [] },
              });
            }
          }
          desired = 'sleep';
          this.targetYaw = 0;
        } else {
          desired = 'idle';
          // In 3D mode gently face front after 4s; in 2D 8-way mode keep standing facing last direction longer (12s)
          const turnFrontAfter = (this.activeModel && this.activeModel.kind === 'sprite2d') ? 12.0 : 4.0;
          if (this.idleSec > turnFrontAfter) this.targetYaw = 0;
        }
      }

      // Notify Control Center Playground which tile is live!
      const statusKey = this.bubble ? 'volume_demo' : desired;
      if (statusKey !== this.lastStatusSent) {
        this.lastStatusSent = statusKey;
        if (window.dianaAPI && window.dianaAPI.reportStatus) {
          window.dianaAPI.reportStatus(statusKey);
        }
      }

      // Lock position in place during dizzy/shy/wakeUp/sleep/outfit sprites
      const isLockedNow =
        (this.oneShot && this.oneShot.lock) ||
        this.shyTimer > 0 ||
        this.inPajamaSleep ||
        !!this.spriteAnim ||
        (this.forceTestId && ['sleep', 'shy', 'read'].includes(this.forceTestId));
      if (isLockedNow !== this.lastLocked) {
        this.lastLocked = isLockedNow;
        if (window.dianaAPI && window.dianaAPI.setLocked) {
          window.dianaAPI.setLocked(isLockedNow);
        }
      }

      // 2D Multi-Action Sprite Pack mode (e.g. 2D Diana 8-direction frames!)
      if (this.activeModel && this.activeModel.kind === 'sprite2d') {
        const durs = { idle: 2.25, walk: 0.62, run: 0.48, patLeft: 0.42, patRight: 0.42, staff: 0.62, carry: 0.62, read: 0.72, shy: 0.85, dizzy: 1.4, wave: 0.72, sleep: 1.9, wakeUp: 0.65 };
        if (this.spriteAnim) {
          const sa = this.spriteAnim;
          sa.u += dt / sa.dur;
          if (!sa.loop && sa.u >= 1.0) {
            if (sa.nextSprite) {
              const nx = sa.nextSprite;
              this.spriteAnim = { name: nx.name, u: 0, dur: nx.dur, loop: nx.loop, nextSprite: nx.nextSprite || null, fx: nx.fx || [] };
            } else {
              this.spriteAnim = null;
              if (this.oneShot && (this.oneShot.id === 'wakeUp' || this.oneShot.id === 'outfit_change')) {
                this.oneShot = null;
              }
            }
          }
          if (this.spriteAnim) {
            this.renderer.clear();
            this.fx.drawSpritePackFrame(this.spriteAnim.name, this.spriteAnim.u, 0, this.pitch, this.zoom, this.config.showShadow, this.ripples, this.bubble);
            return;
          }
        }
        const dur = durs[desired] || 0.8;
        this.u = (this.u + dt / dur) % 1.0;
        if (this.oneShot) {
          this.oneShot.u += dt / (durs[this.oneShot.id] || 0.55);
          if (this.oneShot.u >= 1.0) this.oneShot = null;
        }
        let dyawS = (this.targetYaw - this.yaw) % TAU;
        if (dyawS > PI) dyawS -= TAU;
        if (dyawS < -PI) dyawS += TAU;
        this.yaw += dyawS * Math.min(1, dt * 14.0);
        this.renderer.clear();
        this.fx.drawSpritePackFrame(desired, this.oneShot ? this.oneShot.u : this.u, this.yaw, this.pitch, this.zoom, this.config.showShadow, this.ripples, this.bubble);
        return;
      }

      // 2D Image Character mode (user-imported single PNG/WEBP/GIF)
      if (this.activeModel && this.activeModel.kind === 'image2d' && this.image2dObj) {
        this.u = (this.u + dt / 0.85) % 1.0;
        if (this.oneShot) {
          this.oneShot.u += dt / (this.oneShot.dur || 0.55);
          if (this.oneShot.u >= 1.0) this.oneShot = null;
        }
        let dyaw2 = (this.targetYaw - this.yaw) % TAU;
        if (dyaw2 > PI) dyaw2 -= TAU;
        if (dyaw2 < -PI) dyaw2 += TAU;
        this.yaw += dyaw2 * Math.min(1, dt * 11.0);
        this.renderer.clear();
        this.fx.drawImage2D(this.image2dObj, desired, this.oneShot ? this.oneShot.u : this.u, this.yaw, this.pitch, this.zoom, this.config.showShadow, this.ripples, this.bubble);
        return;
      }

      // 2D Sprite rendering for Pajama Sleep / Wake / Outfit Change
      if (this.spriteAnim && this.activeModel && this.activeModel.hasPajama) {
        const sa = this.spriteAnim;
        sa.u += dt / sa.dur;
        if (!sa.loop && sa.u >= 1.0) {
          if (sa.nextSprite) {
            const nx = sa.nextSprite;
            this.spriteAnim = { name: nx.name, u: 0, dur: nx.dur, loop: nx.loop, nextSprite: nx.nextSprite || null, fx: nx.fx || [] };
          } else {
            this.spriteAnim = null;
            if (this.oneShot && (this.oneShot.id === 'wakeUp' || this.oneShot.id === 'outfit_change')) {
              this.oneShot = null;
            }
          }
        }
        if (this.spriteAnim) {
          const curSa = this.spriteAnim;
          const fxOut = (curSa.fx || []).map((f) => ({ ...f, u: curSa.u % 1 }));
          this.renderer.clear();
          this.fx.drawSpriteFrame(curSa.name, curSa.u, this.config.showShadow, fxOut, 0, this.pitch, this.zoom, this.ripples, this.bubble);
          return;
        }
      }

      if (desired !== this.curId) {
        this.switchTo(desired, desired === 'run' || desired === 'walk' ? 0.12 : 0.18);
      }

      const anim = this.getAnim(this.curId);
      const dur = anim.dur || 1.0;
      this.u += dt / dur;

      if (this.oneShot) {
        this.oneShot.u = this.u;
        if (this.u >= 1.0) {
          this.oneShot = null;
          this.u = 0;
        }
      } else if (anim.loop) {
        this.u = this.u % 1.0;
      } else {
        this.u = Math.min(1.0, this.u);
      }

      const sampled = sampleBaked(anim, this.u);
      let pose = sampled.pose;
      if (this.blendT < 1) {
        this.blendT = Math.min(1, this.blendT + dt / this.blendDur);
        const s = this.blendT * this.blendT * (3 - 2 * this.blendT);
        pose = mixPose(this.fromPose, sampled.pose, s);
      }
      this.lastPose = pose;

      let dyaw = (this.targetYaw - this.yaw) % TAU;
      if (dyaw > PI) dyaw -= TAU;
      if (dyaw < -PI) dyaw += TAU;
      this.yaw += dyaw * Math.min(1, dt * 11.0);

      if (this.renderer.active) {
        const { bones, J } = this.renderer.active.boneComp.compute(pose, this.yaw);
        const headTop = global.DianaMath.M.pt(J.head, 0, 0.72, 0.05);
        this.renderer.render(bones, this.yaw, this.pitch, this.zoom);
        this.fx.draw(sampled.fx, this.yaw, this.pitch, this.zoom, this.config.showShadow, headTop, this.ripples, this.bubble);
      }
    }

    _desiredFrameIntervalMs() {
      if (this.paused) return 300;
      const isActiveMotion =
        this.moveSpeed > 18 ||
        this.isDragging ||
        !!this.oneShot ||
        this.readTimer > 0 ||
        this.shyTimer > 0 ||
        !!this.forceTestId ||
        this.ripples.length > 0 ||
        !!this.bubble ||
        this.blendT < 0.99;
      if (isActiveMotion) return 16; // Smooth 60 fps during active interaction
      if (this.inPajamaSleep && this.spriteAnim && this.spriteAnim.name === 'pajama_snooze') return 160; // ~6 fps for slow sleep loop
      if (this.activeModel && this.activeModel.kind === 'sprite2d') return 95; // ~10.5 fps for 6-frame 2D idle
      return 66; // 15 fps gentle breathing for 3D idle (huge GPU & CPU savings!)
    }

    _wakeNow() {
      if (this._wakeTimer) {
        clearTimeout(this._wakeTimer);
        this._wakeTimer = null;
        if (this._tickFn) requestAnimationFrame(this._tickFn);
      }
    }

    start() {
      this._lastDrawMs = 0;
      this._wakeTimer = null;
      const tick = (now) => {
        const interval = this._desiredFrameIntervalMs();
        if (now - this._lastDrawMs >= interval - 2) {
          this._lastDrawMs = now;
          this.step(now);
        }
        const nextInterval = this._desiredFrameIntervalMs();
        if (nextInterval >= 35) {
          // Let Chromium compositor & GPU process go completely idle between low-rate frames!
          this._wakeTimer = setTimeout(() => {
            this._wakeTimer = null;
            requestAnimationFrame(tick);
          }, nextInterval);
        } else {
          requestAnimationFrame(tick);
        }
      };
      this._tickFn = tick;
      requestAnimationFrame(tick);
    }
  }

  global.DianaPetEngine = DianaPetEngine;
})(window);
