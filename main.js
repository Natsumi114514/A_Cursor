const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, protocol, net, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { spawn, execFileSync } = require('child_process');
const readline = require('readline');

protocol.registerSchemesAsPrivileged([
  { scheme: 'diana', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

let overlayWin = null;
let settingsWin = null;
let tray = null;
let hookProc = null;

const DEFAULT_CONFIG = {
  size: 165,
  sitAfterSec: 30,
  enableSmall: true,
  smallScale: 65,
  typingFade: 70,
  shakeForce: 85,
  volumeReact: true,
  volumeSound: true,
  clickRipple: true,
  showShadow: true,
  customCursor: false,
  cursorSize: 36,
  activeModel: 'builtin_diana',
  activeCursorPack: 'builtin_jxt',
  pauseFullscreen: true,
  pauseApps: [],
  keyToggle: 'F9',
  keyGameMode: 'F7',
  keyCursor: 'F8',
  keySettings: 'CommandOrControl+Alt+D',
  autoLaunch: false,
  visible: true,
};

let config = Object.assign({}, DEFAULT_CONFIG);

function configFilePath() {
  return path.join(app.getPath('userData'), 'diana_config.json');
}

function resPath(...parts) {
  const inRes = process.resourcesPath ? path.join(process.resourcesPath, ...parts) : '';
  if (inRes && fs.existsSync(inRes)) return inRes;
  const inDir = path.join(__dirname, ...parts);
  if (fs.existsSync(inDir)) return inDir;
  return app.isPackaged && inRes ? inRes : inDir;
}

function loadConfig() {
  try {
    const raw = fs.readFileSync(configFilePath(), 'utf-8');
    const saved = JSON.parse(raw);
    if (saved.keyToggle === 'CommandOrControl+Alt+D') saved.keyToggle = 'F9';
    if (saved.keyCursor === 'CommandOrControl+Alt+C') saved.keyCursor = 'F8';
    if (saved.activeModel === 'diana_2d') saved.activeModel = 'builtin_diana_2d';
    config = Object.assign({}, DEFAULT_CONFIG, saved);
    if (!Array.isArray(config.pauseApps)) config.pauseApps = [];
  } catch (_) {
    config = Object.assign({}, DEFAULT_CONFIG);
  }
}

function saveConfig() {
  try {
    fs.writeFileSync(configFilePath(), JSON.stringify(config, null, 2), 'utf-8');
  } catch (_) {}
}

// =========================================================================
// User Model & Cursor Pack Library Storage (%APPDATA%/diana-cursor/)
// =========================================================================
function userModelsDir() {
  const d = path.join(app.getPath('userData'), 'models');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function userCursorsDir() {
  const d = path.join(app.getPath('userData'), 'cursors');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function makeSafeId(prefix, rawName) {
  const clean = String(rawName || 'item').replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_').slice(0, 24) || 'item';
  return `${prefix}_${Date.now().toString(36)}_${clean}`;
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (ent.name === '__MACOSX' || ent.name.startsWith('.')) continue;
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

function extractZipToDir(zipPath, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  const ps = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${dstDir.replace(/'/g, "''")}' -Force`;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 30000 });
}

function findNestedFileDir(rootDir, fileName, maxDepth = 3) {
  const direct = path.join(rootDir, fileName);
  if (fs.existsSync(direct)) return rootDir;
  if (maxDepth <= 0) return null;
  for (const ent of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (ent.isDirectory() && ent.name !== '__MACOSX' && !ent.name.startsWith('.')) {
      const found = findNestedFileDir(path.join(rootDir, ent.name), fileName, maxDepth - 1);
      if (found) return found;
    }
  }
  return null;
}

function listAllModels() {
  const builtin = [{
    id: 'builtin_diana',
    name: '嘉然 3D',
    kind: 'mesh3d',
    builtin: true,
    baseUrl: 'diana://casual',
    thumbUrl: 'diana://casual/thumb.png',
    hasPajama: true,
  }];
  const builtin2dManifest = resPath('assets', 'diana_2d', 'sprite2d.json');
  const hasBuiltin2d = fs.existsSync(builtin2dManifest);
  if (hasBuiltin2d) {
    try {
      const s = JSON.parse(fs.readFileSync(builtin2dManifest, 'utf-8'));
      builtin.push({
        id: 'builtin_diana_2d',
        name: s.name || '嘉然 2D',
        kind: 'sprite2d',
        builtin: true,
        baseUrl: 'diana://diana_2d',
        manifestUrl: 'diana://diana_2d/sprite2d.json',
        thumbUrl: s.thumb ? `diana://diana_2d/${s.thumb.split('/').map(encodeURIComponent).join('/')}` : 'diana://diana_2d/casual_idle/frame_00.png',
        hasPajama: !!(s.actions && (s.actions.pajama_snooze || s.actions.pajama_doze)),
      });
    } catch (_) {}
  }
  const root = userModelsDir();
  const mine = [];
  for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const id = ent.name;
    if (hasBuiltin2d && id === 'diana_2d') continue;
    const dir = path.join(root, id);
    const baseUrl = `diana://user-models/${encodeURIComponent(id)}`;
    const charJsonPath = path.join(dir, 'character.json');
    const sprite2dPath = path.join(dir, 'sprite2d.json');
    const metaJsonPath = path.join(dir, 'meta.json');
    try {
      if (fs.existsSync(charJsonPath)) {
        const c = JSON.parse(fs.readFileSync(charJsonPath, 'utf-8'));
        const nm = typeof c.name === 'object' ? (c.name.zh || c.name.en || id) : (c.name || id);
        const hasThumb = fs.existsSync(path.join(dir, 'thumb.png'));
        const firstSkin = c.mesh && c.mesh.layers && c.mesh.layers[0];
        mine.push({
          id,
          name: nm,
          kind: 'mesh3d',
          builtin: false,
          baseUrl,
          thumbUrl: hasThumb ? `${baseUrl}/thumb.png` : (firstSkin ? `${baseUrl}/${firstSkin}` : ''),
          hasPajama: false,
        });
      } else if (fs.existsSync(sprite2dPath)) {
        const s = JSON.parse(fs.readFileSync(sprite2dPath, 'utf-8'));
        mine.push({
          id,
          name: s.name || id,
          kind: 'sprite2d',
          builtin: false,
          baseUrl,
          manifestUrl: `${baseUrl}/sprite2d.json`,
          thumbUrl: s.thumb ? `${baseUrl}/${s.thumb.split('/').map(encodeURIComponent).join('/')}` : '',
          hasPajama: !!(s.actions && (s.actions.pajama_snooze || s.actions.pajama_doze)),
        });
      } else if (fs.existsSync(metaJsonPath)) {
        const m = JSON.parse(fs.readFileSync(metaJsonPath, 'utf-8'));
        if (m.kind === 'image2d' && m.image && fs.existsSync(path.join(dir, m.image))) {
          mine.push({
            id,
            name: m.name || id,
            kind: 'image2d',
            builtin: false,
            baseUrl,
            imageUrl: `${baseUrl}/${encodeURIComponent(m.image)}`,
            thumbUrl: `${baseUrl}/${encodeURIComponent(m.image)}`,
            hasPajama: false,
          });
        }
      }
    } catch (_) {}
  }
  return [...builtin, ...mine];
}

function listAllCursorPacks() {
  let jxtMeta = {
    arrow: { file: 'jxt_arrow_hd.png', hx: 0.05, hy: 0.05 },
    hand: { file: 'jxt_hand_hd.png', hx: 0.08, hy: 0.06 },
    ibeam: { file: 'jxt_ibeam_hd.png', hx: 0.5, hy: 0.5 },
  };
  try {
    jxtMeta = JSON.parse(fs.readFileSync(resPath('assets', 'cursors', 'cursors_meta.json'), 'utf-8'));
  } catch (_) {}

  const builtin = [{
    id: 'builtin_jxt',
    name: '嘉心糖高清',
    builtin: true,
    baseUrl: 'diana://cursors',
    meta: jxtMeta,
  }];

  const root = userCursorsDir();
  const mine = [];
  for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const id = ent.name;
    const dir = path.join(root, id);
    const metaPath = path.join(dir, 'cursors_meta.json');
    if (!fs.existsSync(metaPath)) continue;
    try {
      const m = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
      const baseUrl = `diana://user-cursors/${encodeURIComponent(id)}`;
      mine.push({
        id,
        name: m.name || id,
        builtin: false,
        baseUrl,
        meta: {
          arrow: m.arrow || { file: 'arrow.png', hx: 0.06, hy: 0.06 },
          hand: m.hand || m.arrow || { file: 'arrow.png', hx: 0.08, hy: 0.06 },
          ibeam: m.ibeam || m.arrow || { file: 'arrow.png', hx: 0.5, hy: 0.5 },
        },
      });
    } catch (_) {}
  }
  return [...builtin, ...mine];
}

function getActiveModelObj() {
  const all = listAllModels();
  return all.find((m) => m.id === config.activeModel) || all[0];
}

function getActiveCursorPackObj() {
  const all = listAllCursorPacks();
  return all.find((c) => c.id === config.activeCursorPack) || all[0];
}

function broadcastLibrary() {
  const payload = {
    models: listAllModels(),
    cursors: listAllCursorPacks(),
    activeModel: config.activeModel,
    activeCursorPack: config.activeCursorPack,
  };
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('library-sync', payload);
  }
  return payload;
}

function syncActiveAssetsToOverlay() {
  sendPet({ t: 'set_model', model: getActiveModelObj() });
  sendPet({ t: 'set_cursor_pack', pack: getActiveCursorPackObj() });
}

function buildSprite2DManifestFromDir(dir, name) {
  const subs = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== '__MACOSX');
  if (!subs.length) return null;

  const byLow = {};
  for (const s of subs) {
    const imgs = fs.readdirSync(path.join(dir, s.name))
      .filter((f) => /\.(png|webp|gif)$/i.test(f))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (imgs.length) {
      byLow[s.name.toLowerCase()] = imgs.map((f) => `${s.name}/${f}`);
    }
  }
  const keys = Object.keys(byLow);
  if (!keys.length) return null;

  const pick = (...cands) => {
    for (const c of cands) {
      if (byLow[c.toLowerCase()]) return byLow[c.toLowerCase()];
    }
    return null;
  };

  const actions = {};
  const mapDef = [
    ['idle', ['casual_idle_right', 'casual_idle', 'idle', '待机']],
    ['idle_down', ['casual_idle_down', 'casual_idle', 'idle_down']],
    ['idle_up', ['casual_idle_up', 'idle_up']],
    ['idle_up_right', ['casual_idle_up_right', 'idle_up_right']],
    ['idle_down_right', ['casual_idle_down_right', 'idle_down_right']],
    ['run', ['casual_run', 'run', '跑']],
    ['walk', ['casual_walk', 'walk', 'casual_run', 'run', '走']],
    ['run_up', ['casual_run_up', 'run_up']],
    ['run_down', ['casual_run_down', 'run_down']],
    ['run_up_right', ['casual_run_up_right', 'run_up_right']],
    ['run_down_right', ['casual_run_down_right', 'run_down_right']],
    ['patLeft', ['casual_left_click', 'patleft', 'left_click', 'click', '点击']],
    ['patLeft_up', ['casual_left_click_up', 'left_click_up']],
    ['patLeft_down', ['casual_left_click_down', 'left_click_down']],
    ['patLeft_up_right', ['casual_left_click_up_right', 'left_click_up_right']],
    ['patLeft_down_right', ['casual_left_click_down_right', 'left_click_down_right']],
    ['patRight', ['casual_right_click', 'patright', 'right_click']],
    ['patRight_up', ['casual_right_click_up', 'right_click_up']],
    ['patRight_down', ['casual_right_click_down', 'right_click_down']],
    ['patRight_up_right', ['casual_right_click_up_right', 'right_click_up_right']],
    ['patRight_down_right', ['casual_right_click_down_right', 'right_click_down_right']],
    ['staff', ['casual_middle_jump', 'staff', 'jump', '中键']],
    ['carry', ['casual_drag_donut', 'carry', 'drag', '拖动']],
    ['read', ['casual_eat_right', 'casual_eat', 'eat', 'casual_roll', 'read', 'scroll', '滚轮']],
    ['read_down', ['casual_eat_down', 'casual_eat', 'eat_down']],
    ['read_up', ['casual_eat_up', 'eat_up']],
    ['read_up_right', ['casual_eat_up_right', 'eat_up_right']],
    ['read_down_right', ['casual_eat_down_right', 'eat_down_right']],
    ['shy', ['casual_happy_hearts', 'shy', '害羞']],
    ['dizzy', ['casual_dizzy_fall', 'dizzy', '晕']],
    ['wave', ['casual_volume_cheer', 'wave', 'speak', 'volume', '音量']],
    ['outfit_change', ['outfit_change', '换装']],
    ['pajama_wake', ['pajama_wake', 'wakeup', 'wake', '惊醒']],
    ['donut_prop', ['donut_prop', 'donut', '甜甜圈']],
  ];
  for (const [act, cands] of mapDef) {
    const f = pick(...cands);
    if (f) actions[act] = f;
  }

  const sleepFrames = pick('pajama_sleep', 'sleep', '睡觉');
  if (sleepFrames) {
    if (sleepFrames.length >= 6) {
      actions.pajama_doze = sleepFrames.slice(0, 3);
      actions.pajama_snooze = sleepFrames.slice(3, 6);
    } else {
      actions.pajama_doze = sleepFrames;
      actions.pajama_snooze = sleepFrames;
    }
    actions.sleep = actions.pajama_snooze;
  }

  if (!actions.idle) {
    actions.idle = byLow[keys[0]];
  }
  const thumb = (actions.idle_down && actions.idle_down[0]) || (actions.idle && actions.idle[0]) || byLow[keys[0]][0];
  return { name, kind: 'sprite2d', thumb, actions };
}

function importModelFromPath(srcPath, customName) {
  if (!srcPath || !fs.existsSync(srcPath)) return { ok: false, error: '找不到指定文件或文件夹' };
  const stat = fs.statSync(srcPath);
  const ext = path.extname(srcPath).toLowerCase();
  const baseName = customName || path.basename(srcPath, ext);

  if (!stat.isDirectory() && ['.png', '.webp', '.gif'].includes(ext)) {
    const id = makeSafeId('m2d', baseName);
    const dst = path.join(userModelsDir(), id);
    fs.mkdirSync(dst, { recursive: true });
    const imgName = 'avatar' + ext;
    fs.copyFileSync(srcPath, path.join(dst, imgName));
    fs.writeFileSync(path.join(dst, 'meta.json'), JSON.stringify({ name: baseName, kind: 'image2d', image: imgName }, null, 2));
    config.activeModel = id;
    saveConfig();
    syncActiveAssetsToOverlay();
    broadcastLibrary();
    return { ok: true, id, name: baseName };
  }

  let workDir = srcPath;
  let tmpExtract = null;
  try {
    if (!stat.isDirectory()) {
      if (ext !== '.zip') return { ok: false, error: '支持导入 3D 角色包 / 2D 动作序列包 (.zip / 文件夹) 或透明图片 (.png / .webp / .gif)' };
      tmpExtract = path.join(app.getPath('temp'), 'diana_imp_' + Date.now());
      extractZipToDir(srcPath, tmpExtract);
      workDir = tmpExtract;
    }

    // 1. Check for pre-packaged sprite2d.json
    const s2dDir = findNestedFileDir(workDir, 'sprite2d.json', 3);
    if (s2dDir) {
      const s = JSON.parse(fs.readFileSync(path.join(s2dDir, 'sprite2d.json'), 'utf-8'));
      const nm = customName || s.name || baseName;
      const id = makeSafeId('s2d', nm);
      const dst = path.join(userModelsDir(), id);
      copyDirRecursive(s2dDir, dst);
      s.name = nm;
      fs.writeFileSync(path.join(dst, 'sprite2d.json'), JSON.stringify(s, null, 2));
      config.activeModel = id;
      saveConfig();
      syncActiveAssetsToOverlay();
      broadcastLibrary();
      return { ok: true, id, name: nm };
    }

    // 2. Check for 3D character pack (character.json)
    const packRoot = findNestedFileDir(workDir, 'character.json', 3);
    if (!packRoot) {
      // 3. Check for multi-action 2D sprite frame folder (like assets/frames/ with casual_idle/, casual_run/, etc.)
      let framesRoot = workDir;
      let manifest = buildSprite2DManifestFromDir(framesRoot, baseName);
      if (!manifest) {
        const subDirs = fs.readdirSync(workDir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== '__MACOSX');
        if (subDirs.length === 1) {
          framesRoot = path.join(workDir, subDirs[0].name);
          manifest = buildSprite2DManifestFromDir(framesRoot, customName || subDirs[0].name);
        }
      }
      if (manifest) {
        const id = makeSafeId('s2d', manifest.name);
        const dst = path.join(userModelsDir(), id);
        copyDirRecursive(framesRoot, dst);
        fs.writeFileSync(path.join(dst, 'sprite2d.json'), JSON.stringify(manifest, null, 2));
        config.activeModel = id;
        saveConfig();
        syncActiveAssetsToOverlay();
        broadcastLibrary();
        return { ok: true, id, name: manifest.name };
      }

      // 4. Fallback: single PNG/WEBP/GIF inside folder
      const imgs = fs.readdirSync(workDir).filter((f) => /\.(png|webp|gif)$/i.test(f));
      if (imgs.length > 0) {
        const pickImg = imgs.find((f) => /idle|待机/i.test(f)) || imgs[0];
        return importModelFromPath(path.join(workDir, pickImg), baseName);
      }
      return { ok: false, error: '未找到 3D 角色包 (character.json) 或 2D 动作帧文件夹' };
    }

    const charDef = JSON.parse(fs.readFileSync(path.join(packRoot, 'character.json'), 'utf-8'));
    if (!charDef.mesh || !charDef.mesh.file || !fs.existsSync(path.join(packRoot, charDef.mesh.file))) {
      return { ok: false, error: '该角色包缺少 figure.bin 网格文件，暂不支持' };
    }
    const nm = customName || (typeof charDef.name === 'object' ? (charDef.name.zh || charDef.name.en || baseName) : (charDef.name || baseName));
    const id = makeSafeId('m3d', nm);
    const dst = path.join(userModelsDir(), id);
    copyDirRecursive(packRoot, dst);

    config.activeModel = id;
    saveConfig();
    syncActiveAssetsToOverlay();
    broadcastLibrary();
    return { ok: true, id, name: nm };
  } catch (e) {
    return { ok: false, error: '导入失败：' + (e.message || String(e)) };
  } finally {
    if (tmpExtract) {
      try { fs.rmSync(tmpExtract, { recursive: true, force: true }); } catch (_) {}
    }
  }
}

function importCursorFromPath(srcPath) {
  if (!srcPath || !fs.existsSync(srcPath)) return { ok: false, error: '找不到指定文件或文件夹' };
  const stat = fs.statSync(srcPath);
  const ext = path.extname(srcPath).toLowerCase();
  const baseName = path.basename(srcPath, ext);

  if (!stat.isDirectory() && ['.png', '.webp', '.gif', '.ico', '.cur'].includes(ext)) {
    const id = makeSafeId('cur', baseName);
    const dst = path.join(userCursorsDir(), id);
    fs.mkdirSync(dst, { recursive: true });
    const fName = 'arrow' + ext;
    fs.copyFileSync(srcPath, path.join(dst, fName));
    const meta = {
      name: baseName,
      arrow: { file: fName, hx: 0.06, hy: 0.06 },
      hand: { file: fName, hx: 0.08, hy: 0.06 },
      ibeam: { file: fName, hx: 0.5, hy: 0.5 },
    };
    fs.writeFileSync(path.join(dst, 'cursors_meta.json'), JSON.stringify(meta, null, 2));
    config.activeCursorPack = id;
    config.customCursor = true;
    saveConfig();
    sendPet({ t: 'config', config });
    syncActiveAssetsToOverlay();
    syncCustomCursor();
    broadcastLibrary();
    pushConfigToSettings();
    return { ok: true, id, name: baseName };
  }

  let workDir = srcPath;
  let tmpExtract = null;
  try {
    if (!stat.isDirectory()) {
      if (ext !== '.zip') return { ok: false, error: '支持导入光标图片 (.png/.webp/.ico/.cur) 或光标包 (.zip / 文件夹)' };
      tmpExtract = path.join(app.getPath('temp'), 'diana_cur_' + Date.now());
      extractZipToDir(srcPath, tmpExtract);
      workDir = tmpExtract;
    }

    const metaDir = findNestedFileDir(workDir, 'cursors_meta.json', 3);
    const id = makeSafeId('cur', baseName);
    const dst = path.join(userCursorsDir(), id);

    if (metaDir) {
      copyDirRecursive(metaDir, dst);
      const meta = JSON.parse(fs.readFileSync(path.join(dst, 'cursors_meta.json'), 'utf-8'));
      if (!meta.name) meta.name = baseName;
      fs.writeFileSync(path.join(dst, 'cursors_meta.json'), JSON.stringify(meta, null, 2));
    } else {
      const files = fs.readdirSync(workDir).filter((f) => /\.(png|webp|ico|cur)$/i.test(f));
      if (!files.length) return { ok: false, error: '文件夹或压缩包内没有找到图片 (.png/.webp/.ico/.cur)' };
      fs.mkdirSync(dst, { recursive: true });
      for (const f of files) fs.copyFileSync(path.join(workDir, f), path.join(dst, f));
      const fArrow = files.find((f) => /arrow|normal|default|pointer|箭头/i.test(f)) || files[0];
      const fHand = files.find((f) => /hand|link|click|手/i.test(f)) || files[1] || fArrow;
      const fBeam = files.find((f) => /beam|text|input|edit|工|输入/i.test(f)) || files[2] || fArrow;
      const meta = {
        name: baseName,
        arrow: { file: fArrow, hx: 0.06, hy: 0.06 },
        hand: { file: fHand, hx: 0.08, hy: 0.06 },
        ibeam: { file: fBeam, hx: 0.5, hy: 0.5 },
      };
      fs.writeFileSync(path.join(dst, 'cursors_meta.json'), JSON.stringify(meta, null, 2));
    }

    config.activeCursorPack = id;
    config.customCursor = true;
    saveConfig();
    sendPet({ t: 'config', config });
    syncActiveAssetsToOverlay();
    syncCustomCursor();
    broadcastLibrary();
    pushConfigToSettings();
    return { ok: true, id, name: baseName };
  } catch (e) {
    return { ok: false, error: '导入失败：' + (e.message || String(e)) };
  } finally {
    if (tmpExtract) {
      try { fs.rmSync(tmpExtract, { recursive: true, force: true }); } catch (_) {}
    }
  }
}

// Smooth follower & screen-edge anti-clipping physics
let cursorX = 800, cursorY = 500;
let petX = 800, petY = 500;
let vx = 0, vy = 0;
let isMovingState = false;
let isDraggingNow = false;
let isLockedInPlace = false;
let isAutoPaused = false;
let isManualGameMode = false;
let lastCursorMoveMs = Date.now();
let followTimer = null;
let lastBoxSize = 0;

// Ported directly from Cute Cursor's proven Shake detector
class ShakeDetector {
  constructor() {
    this.list = [];
    this.since = null;
    this.cool = 0;
    this.calm = 0;
  }
  clear() {
    this.list = [];
    this.since = null;
  }
  feed(x, y, nowSec) {
    if (isDraggingNow || isAutoPaused || !config.visible) return this.clear();
    const prev = this.list[this.list.length - 1];
    this.list.push({ t: nowSec, x, y, d: prev ? Math.hypot(x - prev.x, y - prev.y) : 0 });
    while (this.list.length > 1 && nowSec - this.list[0].t > 1.2) this.list.shift();
    if (this.list.length > 0) this.list[0].d = 0;

    let way = 0, near = 0;
    let l = x, r = x, t = y, b = y;
    for (const p of this.list) {
      way += p.d;
      if (nowSec - p.t < 0.5) near += p.d;
      if (p.x < l) l = p.x;
      if (p.x > r) r = p.x;
      if (p.y < t) t = p.y;
      if (p.y > b) b = p.y;
    }
    const diag = Math.hypot(r - l, b - t);
    const v = near / 0.5;
    const hard = 900 * Math.pow((config.shakeForce || 85) / 100, 0.9);
    if (diag < 18 || way < 2.6 * diag || v < hard * 0.45) {
      this.since = null;
      return;
    }
    if (this.since === null) this.since = nowSec;
    if (v >= hard) {
      if (nowSec >= this.cool) {
        this.cool = this.calm = nowSec + 3.6;
        this.clear();
        sendPet({ t: 'shake', level: 'hard' });
      }
    } else if (nowSec - this.since > 0.30 && nowSec >= this.calm) {
      this.calm = nowSec + 2.8;
      sendPet({ t: 'shake', level: 'gentle' });
    }
  }
}
const shakeDetector = new ShakeDetector();

function winBoxSize() {
  return Math.round(config.size * 2.25);
}

let isQuitting = false;

function sendHookCmd(cmd) {
  if (!hookProc || !hookProc.stdin) return;
  if (hookProc.stdin.destroyed || hookProc.stdin.writableEnded || !hookProc.stdin.writable) return;
  try { hookProc.stdin.write(cmd + '\n'); } catch (_) {}
}

function effectivePaused() {
  return isAutoPaused || isManualGameMode;
}

function pushConfigToSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('config-sync', config);
    settingsWin.webContents.send('game-mode-update', effectivePaused());
  }
}

function syncCustomCursor() {
  if (config.customCursor && config.visible && !effectivePaused()) {
    const dir = resPath('assets', 'cursors');
    sendHookCmd(`CURSOR_ON ${dir}`);
  } else {
    sendHookCmd('CURSOR_OFF');
  }
}

function syncShortcuts() {
  const payload = {
    toggle: config.keyToggle || '',
    game: config.keyGameMode || '',
    cursor: config.keyCursor || '',
    settings: config.keySettings || '',
  };
  sendHookCmd(`HOTKEYS ${JSON.stringify(payload)}`);
}

function handleHotkeyAction(action) {
  if (action === 'toggle') {
    config.visible = !config.visible;
    saveConfig();
    applyVisibilityAndPause();
    rebuildTrayMenu();
    pushConfigToSettings();
  } else if (action === 'game') {
    if (isAutoPaused && !isManualGameMode) {
      isAutoPaused = false;
    } else {
      isManualGameMode = !isManualGameMode;
    }
    applyVisibilityAndPause();
    rebuildTrayMenu();
    pushConfigToSettings();
  } else if (action === 'cursor') {
    config.customCursor = !config.customCursor;
    saveConfig();
    sendPet({ t: 'config', config });
    syncCustomCursor();
    rebuildTrayMenu();
    pushConfigToSettings();
  } else if (action === 'settings') {
    createSettingsWindow();
  }
}

function syncAutoLaunch() {
  try {
    const exePath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    app.setLoginItemSettings({
      openAtLogin: !!config.autoLaunch,
      path: exePath,
      args: app.isPackaged ? [] : [__dirname],
    });
  } catch (_) {}
}

function applyVisibilityAndPause() {
  const shouldShow = config.visible && !effectivePaused();
  if (overlayWin && !overlayWin.isDestroyed()) {
    if (shouldShow) {
      overlayWin.showInactive();
      sendOverlayHwndToHook();
    } else {
      overlayWin.hide();
    }
  }
  sendPet({ t: 'paused', v: !shouldShow });
  syncCustomCursor();
}

const TOP_CLIP = 36;
let overlayBounds = { x: 0, y: -TOP_CLIP, width: 1920, height: 1080 + TOP_CLIP };

function createOverlayWindow() {
  // Fullscreen stationary transparent click-through overlay shifted up by TOP_CLIP (36px)
  // and physically clipped via Win32 SetWindowRgn -> 100% eliminates Windows light-blue caption bar!
  const disp = screen.getPrimaryDisplay();
  const b = disp.bounds;
  overlayBounds = { x: b.x, y: b.y - TOP_CLIP, width: b.width, height: b.height + TOP_CLIP };
  overlayWin = new BrowserWindow({
    x: overlayBounds.x,
    y: overlayBounds.y,
    width: overlayBounds.width,
    height: overlayBounds.height,
    title: '',
    transparent: true,
    frame: false,
    autoHideMenuBar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.setIgnoreMouseEvents(true);
  overlayWin.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
}

function createSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 752,
    height: 468,
    minWidth: 700,
    minHeight: 440,
    title: 'A Cursor',
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    backgroundColor: '#ececef',
    icon: resPath('assets', 'app_icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWin.on('blur', () => { if (!isQuitting) sendHookCmd('RECORD_KEY_OFF'); });
  settingsWin.on('closed', () => {
    if (!isQuitting) sendHookCmd('RECORD_KEY_OFF');
    settingsWin = null;
  });
}

function sendPet(ev) {
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send('pet-event', ev);
  }
}

function sendOverlayHwndToHook() {
  if (!hookProc || !overlayWin || overlayWin.isDestroyed()) return;
  try {
    const buf = overlayWin.getNativeWindowHandle();
    const hwnd = buf.length >= 8 ? buf.readBigUInt64LE(0).toString() : String(buf.readUInt32LE(0));
    const ob = overlayBounds;
    sendHookCmd(`CLIP ${hwnd} ${ob.x} ${ob.y} ${ob.width} ${ob.height} ${TOP_CLIP}`);
  } catch (_) {}
}

function startFollowLoop() {
  let lastT = Date.now();
  let cachedBounds = screen.getPrimaryDisplay().bounds;
  let lastBoundsRefresh = 0;
  let lastSentWx = -99999, lastSentWy = -99999, lastSentBox = 0;
  let wasIdleSent = false;

  followTimer = setInterval(() => {
    if (!overlayWin || overlayWin.isDestroyed() || !config.visible || effectivePaused()) return;
    const now = Date.now();
    const dt = Math.min(0.05, Math.max(0.004, (now - lastT) / 1000));
    lastT = now;

    const movedRecently = (now - lastCursorMoveMs) < 120;
    // Skip work & IPC completely when stationary and already synced!
    if (!movedRecently && !isMovingState && wasIdleSent && lastSentBox === winBoxSize()) {
      return;
    }

    if (now - lastBoundsRefresh > 1200) {
      cachedBounds = screen.getDisplayNearestPoint({ x: cursorX, y: cursorY }).bounds;
      lastBoundsRefresh = now;
    }
    const b = cachedBounds;
    const h = config.size;
    let tx = cursorX;
    let ty = cursorY;
    const topMargin = Math.round(h * 1.05);
    if (ty < b.y + topMargin) {
      const push = (b.y + topMargin) - ty;
      ty = b.y + topMargin;
      tx += Math.min(push * 0.7, h * 0.55) * (cursorX > b.x + b.width - h * 1.1 ? -1 : 1);
    }
    tx = Math.max(b.x + Math.round(h * 0.45), Math.min(b.x + b.width - Math.round(h * 0.45), tx));
    ty = Math.min(b.y + b.height - 4, ty);

    const dx = tx - petX;
    const dy = ty - petY;
    const dist = Math.hypot(dx, dy);

    if (!isMovingState && dist > 26) isMovingState = true;
    else if (isMovingState && dist < 10) isMovingState = false;

    let speed = 0;
    let moveAngle = null;
    if (!isLockedInPlace && isMovingState && dist > 1) {
      const k = Math.min(1, dt * 8.5);
      const nx = petX + dx * k;
      const ny = petY + dy * k;
      vx = (nx - petX) / dt;
      vy = (ny - petY) / dt;
      petX = nx;
      petY = ny;
      speed = Math.hypot(vx, vy);
      moveAngle = Math.atan2(vx, vy);
    } else {
      vx *= 0.6;
      vy *= 0.6;
      speed = 0;
    }

    const box = winBoxSize();
    const wx = Math.round(petX - overlayBounds.x - box * 0.5);
    const wy = Math.round(petY - overlayBounds.y - box * 0.80);

    if (speed === 0 && !movedRecently && wx === lastSentWx && wy === lastSentWy && box === lastSentBox && wasIdleSent) {
      return;
    }
    lastSentWx = wx;
    lastSentWy = wy;
    lastSentBox = box;
    wasIdleSent = (speed === 0 && !movedRecently && !isMovingState);

    sendPet({ t: 'move_info', speed, moveAngle, moved: movedRecently, wx, wy, box });
  }, 16);
}

function startMouseHook() {
  const hookPath = resPath('bin', 'diana_hook.exe');
  // Pass our PID + detached: true so even if A Cursor.exe crashes or is force-killed in Task Manager,
  // diana_hook.exe survives for 1ms, wakes on WaitForSingleObject(parentPid), restores system cursors, and exits!
  hookProc = spawn(hookPath, ['--parent-pid', String(process.pid)], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    detached: true,
  });
  sendOverlayHwndToHook();

  const rl = readline.createInterface({ input: hookProc.stdout });
  rl.on('line', (line) => {
    try {
      const ev = JSON.parse(line);
      if (ev.t === 'ready') {
        sendOverlayHwndToHook();
        syncCustomCursor();
        syncShortcuts();
        return;
      }
      if (ev.t === 'hotkey') {
        handleHotkeyAction(ev.action);
        return;
      }
      if (ev.t === 'key_rec') {
        if (settingsWin && !settingsWin.isDestroyed()) {
          settingsWin.webContents.send('key-recorded', ev);
        }
        return;
      }
      if (ev.t === 'apps') {
        if (settingsWin && !settingsWin.isDestroyed()) {
          settingsWin.webContents.send('running-apps', ev.list || []);
        }
        return;
      }
      if (ev.t === 'fg') {
        const appLow = (ev.app || '').toLowerCase();
        const inList = (config.pauseApps || []).some((a) => a.toLowerCase() === appLow);
        const shouldPause = inList || (config.pauseFullscreen && !!ev.fs);
        if (shouldPause !== isAutoPaused) {
          isAutoPaused = shouldPause;
          applyVisibilityAndPause();
          rebuildTrayMenu();
          pushConfigToSettings();
        }
        return;
      }
      if (ev.t === 'move') {
        cursorX = ev.x;
        cursorY = ev.y;
        lastCursorMoveMs = Date.now();
        shakeDetector.feed(ev.x, ev.y, lastCursorMoveMs / 1000);
        if (config.customCursor && config.visible && !effectivePaused()) {
          sendPet({ t: 'ptr', x: ev.x - overlayBounds.x, y: ev.y - overlayBounds.y });
        }
        return;
      }
      if (ev.t === 'drag') {
        isDraggingNow = !!ev.v;
        if (isDraggingNow) shakeDetector.clear();
      }
      if (ev.t === 'click') {
        const dx = ev.x - petX;
        const dy = ev.y - petY;
        if (Math.hypot(dx, dy) > 14) {
          ev.aimYaw = Math.atan2(dx, dy);
        }
      }
      if (!effectivePaused() && config.visible) {
        sendPet(ev);
      }
    } catch (_) {}
  });

  hookProc.on('exit', () => { hookProc = null; });
}

function rebuildTrayMenu() {
  if (!tray) return;
  const kT = config.keyToggle ? ` (${config.keyToggle})` : '';
  const kG = config.keyGameMode ? ` (${config.keyGameMode})` : '';
  const kC = config.keyCursor ? ` (${config.keyCursor})` : '';
  const menu = Menu.buildFromTemplate([
    { label: '打开控制中心 / 动作展示', click: () => createSettingsWindow() },
    {
      label: (config.visible ? '隐藏嘉然' : '显示嘉然') + kT,
      click: () => {
        config.visible = !config.visible;
        saveConfig();
        applyVisibilityAndPause();
        rebuildTrayMenu();
        pushConfigToSettings();
      },
    },
    {
      label: (effectivePaused() ? '退出游戏/暂停模式' : '进入游戏/暂停模式') + kG,
      click: () => {
        if (isAutoPaused && !isManualGameMode) isAutoPaused = false;
        else isManualGameMode = !isManualGameMode;
        applyVisibilityAndPause();
        rebuildTrayMenu();
        pushConfigToSettings();
      },
    },
    {
      label: (config.customCursor ? '切回系统原生光标' : '启用嘉心糖高清光标') + kC,
      click: () => {
        config.customCursor = !config.customCursor;
        saveConfig();
        sendPet({ t: 'config', config });
        syncCustomCursor();
        rebuildTrayMenu();
        pushConfigToSettings();
      },
    },
    { type: 'separator' },
    { label: '退出 A Cursor（自动还原原生指针）', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const iconPath = resPath('assets', 'app_icon_tray.png');
  const icon = nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32, quality: 'best' });
  tray = new Tray(icon);
  tray.setToolTip('A Cursor');
  rebuildTrayMenu();
  tray.on('double-click', () => createSettingsWindow());
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    createSettingsWindow();
  });

  app.whenReady().then(() => {
  loadConfig();
  protocol.handle('diana', (req) => {
    const u = new URL(req.url);
    const subPath = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    let full;
    if (u.hostname === 'user-models') {
      full = path.join(userModelsDir(), subPath);
    } else if (u.hostname === 'user-cursors') {
      full = path.join(userCursorsDir(), subPath);
    } else {
      full = resPath('assets', u.hostname, subPath);
    }
    return net.fetch(pathToFileURL(full).toString());
  });

  const pt = screen.getCursorScreenPoint();
  cursorX = pt.x;
  cursorY = pt.y;
  petX = pt.x;
  petY = pt.y;

  createOverlayWindow();
  createTray();
  createSettingsWindow();
  startMouseHook();
  startFollowLoop();
  syncShortcuts();
  syncAutoLaunch();
});
}

ipcMain.on('overlay-ready', () => {
  sendOverlayHwndToHook();
  sendPet({ t: 'config', config });
  syncActiveAssetsToOverlay();
  applyVisibilityAndPause();
});

ipcMain.on('set-locked', (_e, locked) => {
  isLockedInPlace = !!locked;
  if (isLockedInPlace) isMovingState = false;
});

ipcMain.on('report-status', (_e, id) => {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('status-update', id);
  }
});

ipcMain.handle('get-config', () => config);

ipcMain.on('update-config', (_e, patch) => {
  const prevCursor = config.customCursor;
  const prevAuto = config.autoLaunch;
  const prevModel = config.activeModel;
  const prevCursorPack = config.activeCursorPack;
  const prevKeys = [config.keyToggle, config.keyGameMode, config.keyCursor, config.keySettings].join('|');
  Object.assign(config, patch || {});
  saveConfig();
  sendPet({ t: 'config', config });
  if (config.activeModel !== prevModel || config.activeCursorPack !== prevCursorPack) {
    syncActiveAssetsToOverlay();
    broadcastLibrary();
  }
  if (config.customCursor !== prevCursor) {
    syncCustomCursor();
    rebuildTrayMenu();
  }
  if (config.autoLaunch !== prevAuto) syncAutoLaunch();
  const nextKeys = [config.keyToggle, config.keyGameMode, config.keyCursor, config.keySettings].join('|');
  if (nextKeys !== prevKeys) {
    syncShortcuts();
    rebuildTrayMenu();
  }
});

// Model & Cursor Library IPC
ipcMain.handle('get-library', () => ({
  models: listAllModels(),
  cursors: listAllCursorPacks(),
  activeModel: config.activeModel,
  activeCursorPack: config.activeCursorPack,
}));

ipcMain.handle('import-model-file', async (_e, directPath) => {
  let target = directPath;
  if (!target) {
    const r = await dialog.showOpenDialog(settingsWin, {
      title: '导入角色模型包或透明图片',
      properties: ['openFile'],
      filters: [
        { name: '角色包 / 透明图片', extensions: ['zip', 'png', 'webp', 'gif'] },
      ],
    });
    if (r.canceled || !r.filePaths.length) return { canceled: true };
    target = r.filePaths[0];
  }
  return importModelFromPath(target);
});

ipcMain.handle('import-model-folder', async () => {
  const r = await dialog.showOpenDialog(settingsWin, {
    title: '选择角色模型文件夹',
    properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  return importModelFromPath(r.filePaths[0]);
});

ipcMain.handle('rename-model', (_e, { id, name }) => {
  if (!id || id.startsWith('builtin_') || !name || !name.trim()) return { ok: false };
  const dir = path.join(userModelsDir(), id);
  const cPath = path.join(dir, 'character.json');
  const sPath = path.join(dir, 'sprite2d.json');
  const mPath = path.join(dir, 'meta.json');
  try {
    if (fs.existsSync(cPath)) {
      const c = JSON.parse(fs.readFileSync(cPath, 'utf-8'));
      c.name = name.trim();
      fs.writeFileSync(cPath, JSON.stringify(c, null, 2));
    } else if (fs.existsSync(sPath)) {
      const s = JSON.parse(fs.readFileSync(sPath, 'utf-8'));
      s.name = name.trim();
      fs.writeFileSync(sPath, JSON.stringify(s, null, 2));
    } else if (fs.existsSync(mPath)) {
      const m = JSON.parse(fs.readFileSync(mPath, 'utf-8'));
      m.name = name.trim();
      fs.writeFileSync(mPath, JSON.stringify(m, null, 2));
    }
    broadcastLibrary();
    return { ok: true };
  } catch (_) { return { ok: false }; }
});

ipcMain.handle('delete-model', (_e, id) => {
  if (!id || id.startsWith('builtin_')) return { ok: false };
  try {
    fs.rmSync(path.join(userModelsDir(), id), { recursive: true, force: true });
    if (config.activeModel === id) {
      config.activeModel = 'builtin_diana';
      saveConfig();
      syncActiveAssetsToOverlay();
    }
    broadcastLibrary();
    return { ok: true };
  } catch (_) { return { ok: false }; }
});

ipcMain.handle('import-cursor-file', async (_e, directPath) => {
  let target = directPath;
  if (!target) {
    const r = await dialog.showOpenDialog(settingsWin, {
      title: '导入光标包或图片',
      properties: ['openFile'],
      filters: [
        { name: '光标包 / 图片', extensions: ['zip', 'png', 'webp', 'ico', 'cur'] },
      ],
    });
    if (r.canceled || !r.filePaths.length) return { canceled: true };
    target = r.filePaths[0];
  }
  return importCursorFromPath(target);
});

ipcMain.handle('import-cursor-folder', async () => {
  const r = await dialog.showOpenDialog(settingsWin, {
    title: '选择光标文件夹',
    properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  return importCursorFromPath(r.filePaths[0]);
});

ipcMain.handle('pick-image-file', async () => {
  const r = await dialog.showOpenDialog(settingsWin, {
    title: '选择光标图片',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['png', 'webp', 'ico', 'cur', 'gif'] }],
  });
  if (r.canceled || !r.filePaths.length) return '';
  return r.filePaths[0];
});

ipcMain.handle('create-custom-cursor', (_e, { name, arrowPath, handPath, ibeamPath, hotspotMode }) => {
  if (!arrowPath || !fs.existsSync(arrowPath)) return { ok: false, error: '请至少选择「常规箭头」图片' };
  const nm = (name || '').trim() || '自定义光标';
  const id = makeSafeId('cur', nm);
  const dst = path.join(userCursorsDir(), id);
  try {
    fs.mkdirSync(dst, { recursive: true });
    const copySlot = (src, prefix) => {
      const ext = path.extname(src).toLowerCase() || '.png';
      const fn = `${prefix}${ext}`;
      fs.copyFileSync(src, path.join(dst, fn));
      return fn;
    };
    const fArrow = copySlot(arrowPath, 'arrow');
    const fHand = handPath && fs.existsSync(handPath) ? copySlot(handPath, 'hand') : fArrow;
    const fBeam = ibeamPath && fs.existsSync(ibeamPath) ? copySlot(ibeamPath, 'ibeam') : fArrow;
    const center = hotspotMode === 'center';
    const meta = {
      name: nm,
      arrow: { file: fArrow, hx: center ? 0.5 : 0.06, hy: center ? 0.5 : 0.06 },
      hand: { file: fHand, hx: center ? 0.5 : 0.08, hy: center ? 0.5 : 0.06 },
      ibeam: { file: fBeam, hx: 0.5, hy: 0.5 },
    };
    fs.writeFileSync(path.join(dst, 'cursors_meta.json'), JSON.stringify(meta, null, 2));
    config.activeCursorPack = id;
    config.customCursor = true;
    saveConfig();
    sendPet({ t: 'config', config });
    syncActiveAssetsToOverlay();
    syncCustomCursor();
    broadcastLibrary();
    pushConfigToSettings();
    return { ok: true, id, name: nm };
  } catch (e) {
    return { ok: false, error: '创建失败：' + (e.message || String(e)) };
  }
});

ipcMain.handle('delete-cursor', (_e, id) => {
  if (!id || id.startsWith('builtin_')) return { ok: false };
  try {
    fs.rmSync(path.join(userCursorsDir(), id), { recursive: true, force: true });
    if (config.activeCursorPack === id) {
      config.activeCursorPack = 'builtin_jxt';
      saveConfig();
      syncActiveAssetsToOverlay();
    }
    broadcastLibrary();
    return { ok: true };
  } catch (_) { return { ok: false }; }
});

ipcMain.on('open-library-dir', (_e, kind) => {
  shell.openPath(kind === 'cursors' ? userCursorsDir() : userModelsDir());
});

ipcMain.on('pause-shortcuts', (_e, pause) => {
  sendHookCmd(pause ? 'RECORD_KEY_ON' : 'RECORD_KEY_OFF');
});

ipcMain.on('toggle-game-mode', () => {
  if (isAutoPaused && !isManualGameMode) isAutoPaused = false;
  else isManualGameMode = !isManualGameMode;
  applyVisibilityAndPause();
  rebuildTrayMenu();
  pushConfigToSettings();
});

ipcMain.on('test-anim', (_e, id) => {
  sendPet({ t: 'test_anim', id });
});

ipcMain.on('request-apps', () => {
  sendHookCmd('LIST_APPS');
});

ipcMain.on('toggle-visible', () => {
  config.visible = !config.visible;
  saveConfig();
  applyVisibilityAndPause();
  rebuildTrayMenu();
});

ipcMain.on('win-minimize', () => {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.minimize();
});

ipcMain.on('win-close', () => {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
});

ipcMain.on('quit-app', () => app.quit());

app.on('before-quit', () => {
  isQuitting = true;
  if (followTimer) clearInterval(followTimer);
  sendHookCmd('RECORD_KEY_OFF');
  sendHookCmd('CURSOR_OFF');
  sendHookCmd('QUIT');
  if (hookProc && hookProc.stdin && !hookProc.stdin.destroyed && !hookProc.stdin.writableEnded) {
    try { hookProc.stdin.end(); } catch (_) {}
  }
  const hp = hookProc;
  hookProc = null;
  if (hp) {
    setTimeout(() => { try { hp.kill(); } catch (_) {} }, 600);
  }
});

app.on('window-all-closed', (e) => {
  e.preventDefault();
});
