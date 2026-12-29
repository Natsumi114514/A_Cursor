// Standalone WebGL2 GPU-Skinned 3D Renderer for Diana Cursor
(function (global) {
  const { M } = global.DianaMath;

  const VS_SRC = `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 aPos;
  layout(location = 1) in vec3 aNor;
  layout(location = 2) in vec2 aUv;
  layout(location = 3) in vec4 aCol;
  layout(location = 4) in uvec4 aSeg;
  layout(location = 5) in vec4 aWt;

  uniform mat4 uBones[40];
  uniform mat4 uViewProj;
  uniform mat3 uViewRot;

  out vec3 vViewNor;
  out vec2 vUv;
  out vec4 vCol;

  void main() {
    mat4 skin = uBones[aSeg.x] * aWt.x
              + uBones[aSeg.y] * aWt.y
              + uBones[aSeg.z] * aWt.z
              + uBones[aSeg.w] * aWt.w;
    vec4 wp = skin * vec4(aPos, 1.0);
    vec3 wn = normalize(mat3(skin) * aNor);
    vViewNor = normalize(uViewRot * wn);
    vUv = aUv;
    vCol = aCol;
    gl_Position = uViewProj * wp;
  }`;

  const FS_SRC = `#version 300 es
  precision highp float;
  in vec3 vViewNor;
  in vec2 vUv;
  in vec4 vCol;

  uniform sampler2D uTex0;
  uniform sampler2D uTex1;
  uniform sampler2D uTex2;

  out vec4 outColor;

  void main() {
    float layer = floor(vCol.a * 255.0 + 0.5);
    vec4 base = vec4(vCol.rgb, 1.0);
    if (layer < 0.5) {
      base = texture(uTex0, vUv) * vec4(vCol.rgb, 1.0);
    } else if (layer < 1.5) {
      base = texture(uTex1, vUv) * vec4(vCol.rgb, 1.0);
    } else if (layer < 2.5) {
      base = texture(uTex2, vUv);
      if (base.a < 0.08) discard;
    }

    // View-space constant soft top-front anime lighting:
    // Brightness stays 100% identical across all 360 degrees (front/left/right/back) with ZERO washout!
    vec3 N = normalize(vViewNor);
    vec3 L = normalize(vec3(0.12, 0.82, 0.56));
    float ndl = dot(N, L) * 0.5 + 0.5;
    float lit = smoothstep(0.22, 0.78, ndl);
    vec3 lightCol = mix(vec3(0.92, 0.89, 0.91), vec3(1.01, 1.00, 1.00), lit);

    vec3 rgb = clamp(base.rgb * lightCol, 0.0, 1.0);
    outColor = vec4(rgb * base.a, base.a);
  }`;

  function compile(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(s));
    }
    return s;
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(new Error('Failed to load image: ' + url));
      img.src = url;
    });
  }

  class DianaWebGLRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      const gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: true,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
        powerPreference: 'low-power',
      });
      if (!gl) throw new Error('WebGL2 not supported');
      this.gl = gl;
      this._viewRot = new Float32Array(9);

      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS_SRC));
      gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS_SRC));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(prog));
      }
      this.prog = prog;
      this.uBones = gl.getUniformLocation(prog, 'uBones[0]');
      this.uViewProj = gl.getUniformLocation(prog, 'uViewProj');
      this.uViewRot = gl.getUniformLocation(prog, 'uViewRot');
      this.uTex0 = gl.getUniformLocation(prog, 'uTex0');
      this.uTex1 = gl.getUniformLocation(prog, 'uTex1');
      this.uTex2 = gl.getUniformLocation(prog, 'uTex2');

      this.outfits = {};
      this.active = null;
      this._glCleared = false;
    }

    createTexture(img) {
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tex;
    }

    async loadOutfit(name, baseDir) {
      const charRes = await fetch(`${baseDir}/character.json`);
      const charDef = await charRes.json();
      const layers = (charDef.mesh && charDef.mesh.layers) || [];
      const fallbackLayer = layers[0] || '';
      const loadOptImg = (f) => (f ? loadImage(`${baseDir}/${f}`).catch(() => loadImage(`${baseDir}/${fallbackLayer}`)) : loadImage(`${baseDir}/${fallbackLayer}`));
      const [binRes, motRes, img0, img1, img2] = await Promise.all([
        fetch(`${baseDir}/${charDef.mesh.file}`).then((r) => r.arrayBuffer()),
        fetch(`${baseDir}/${charDef.motions}`).then((r) => r.json()),
        loadOptImg(layers[0]),
        loadOptImg(layers[1] || layers[0]),
        loadOptImg(layers[2] || layers[0]),
      ]);

      const n = charDef.mesh.points;
      const f = charDef.mesh.faces;
      let off = 0;
      const pos = new Float32Array(binRes, off, n * 3); off += n * 12;
      const nor = new Float32Array(binRes, off, n * 3); off += n * 12;
      const uv  = new Float32Array(binRes, off, n * 2); off += n * 8;
      const col = new Uint8Array(binRes, off, n * 4);   off += n * 4;
      const seg = new Uint8Array(binRes, off, n * 4);   off += n * 4;
      const wt  = new Uint8Array(binRes, off, n * 4);   off += n * 4;
      const tris = new Uint32Array(binRes, off, f * 3);

      const gl = this.gl;
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);

      const bindBuf = (loc, data, size, type, normalized, isInt) => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc);
        if (isInt) {
          gl.vertexAttribIPointer(loc, size, type, 0, 0);
        } else {
          gl.vertexAttribPointer(loc, size, type, normalized, 0, 0);
        }
      };

      bindBuf(0, pos, 3, gl.FLOAT, false, false);
      bindBuf(1, nor, 3, gl.FLOAT, false, false);
      bindBuf(2, uv,  2, gl.FLOAT, false, false);
      bindBuf(3, col, 4, gl.UNSIGNED_BYTE, true, false);
      bindBuf(4, seg, 4, gl.UNSIGNED_BYTE, false, true);
      bindBuf(5, wt,  4, gl.UNSIGNED_BYTE, true, false);

      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tris, gl.STATIC_DRAW);
      gl.bindVertexArray(null);

      const outfit = {
        name,
        charDef,
        motions: motRes,
        vao,
        indexCount: f * 3,
        texs: [this.createTexture(img0), this.createTexture(img1), this.createTexture(img2)],
        boneComp: global.DianaMath.createBoneComputer(charDef.mesh),
        soft: charDef.mesh.soft || { shade: [0.9, 0.85, 0.88], edge: [1.05, 1.03, 1.04], gloss: 0.12 },
      };
      this.outfits[name] = outfit;
      this.active = outfit;
      return outfit;
    }

    setOutfit(name) {
      if (this.outfits[name]) this.active = this.outfits[name];
    }

    clear() {
      if (this._glCleared) return;
      this._glCleared = true;
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }

    render(bones, yawRad, pitchRad, scaleZoom) {
      this._glCleared = false;
      const gl = this.gl;
      const outfit = this.active;
      if (!outfit) return;

      const w = this.canvas.width;
      const h = this.canvas.height;
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      // Orthographic camera with feet (0, 0, 0) anchored EXACTLY at (0.5, 0.80) of the window!
      const aspect = w / Math.max(1, h);
      const halfH = 2.25 / (scaleZoom || 1);
      const halfW = halfH * aspect;
      const proj = [
        1 / halfW, 0, 0, 0,
        0, 1 / halfH, 0, 0,
        0, 0, -1 / 12.0, 0,
        0, -0.60, 0, 1,
      ];
      // Rotate model around feet origin (0, 0, 0) by yaw & gentle isometric pitch
      const view = M.chain(M.RX(pitchRad), M.RY(yawRad));
      const vp = M.mul(proj, view);

      gl.useProgram(this.prog);
      gl.uniformMatrix4fv(this.uBones, false, bones);
      gl.uniformMatrix4fv(this.uViewProj, false, vp);
      const vr = this._viewRot;
      vr[0] = view[0]; vr[1] = view[1]; vr[2] = view[2];
      vr[3] = view[4]; vr[4] = view[5]; vr[5] = view[6];
      vr[6] = view[8]; vr[7] = view[9]; vr[8] = view[10];
      gl.uniformMatrix3fv(this.uViewRot, false, vr);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, outfit.texs[0]);
      gl.uniform1i(this.uTex0, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, outfit.texs[1]);
      gl.uniform1i(this.uTex1, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, outfit.texs[2]);
      gl.uniform1i(this.uTex2, 2);

      gl.bindVertexArray(outfit.vao);
      gl.drawElements(gl.TRIANGLES, outfit.indexCount, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
    }
  }

  global.DianaWebGLRenderer = DianaWebGLRenderer;
})(window);
