// Route B: High-Detail 3D Hidden-Line Engineering Blueprint Engine (Zero Dependencies WebGL)
// Models: 1978 Canon A-1 + FD 50mm f/1.4 S.S.C. & 1994 Konica 現場監督 28WB (Clean Rear)
(function (global) {
  'use strict';

  function createBlueprint3DEngine(canvas, options) {
    const opts = options || {};
    const autoStart = opts.autoStart !== false;
    const reducedMotionMq = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    function isReducedMotion() {
      return Boolean(opts.reducedMotion || (reducedMotionMq && reducedMotionMq.matches));
    }

    const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false }) ||
               canvas.getContext('experimental-webgl', { antialias: true, alpha: true, premultipliedAlpha: false });
    if (!gl) return null;

    // -------------------------------------------------------------------------
    // 1. Shaders — 2-Pass Depth Occluder + Black-Ink Technical Line Shader
    // -------------------------------------------------------------------------
    const occVS = `
      attribute vec3 aPos;
      uniform mat4 uProj;
      uniform mat4 uView;
      void main() {
        gl_Position = uProj * uView * vec4(aPos, 1.0);
      }
    `;
    const occFS = `
      precision mediump float;
      uniform vec4 uOccColor;
      void main() {
        gl_FragColor = uOccColor;
      }
    `;

    const lineVS = `
      attribute vec3 aPos;
      attribute float aOrder;
      attribute float aTier; // 0 = Primary jet-black contour, 1 = Fine graphite detail, 2 = Bold ink accent
      uniform mat4 uProj;
      uniform mat4 uView;
      varying float vOrder;
      varying float vTier;
      varying float vDepth;
      void main() {
        vOrder = aOrder;
        vTier = aTier;
        vec4 mvPos = uView * vec4(aPos, 1.0);
        vDepth = -mvPos.z;
        gl_Position = uProj * mvPos;
      }
    `;

    const lineFS = `
      precision mediump float;
      varying float vOrder;
      varying float vTier;
      varying float vDepth;

      uniform float uProgress;
      uniform float uOpacity;
      uniform float uRearGlow;

      void main() {
        if (vOrder > uProgress) discard;

        float tip = smoothstep(uProgress - 0.06, uProgress, vOrder) * step(uProgress, 1.08);
        float depthCue = clamp(1.14 - (vDepth - 3.5) * 0.048, 0.58, 1.0);

        vec3 primaryCol = vec3(0.04, 0.04, 0.04);
        vec3 detailCol  = vec3(0.18, 0.18, 0.18);
        vec3 accentCol  = vec3(0.00, 0.00, 0.00);
        vec3 nibCol     = vec3(0.00, 0.00, 0.00);

        vec3 col = primaryCol;
        float alpha = 0.94 * depthCue;

        if (vTier < 0.5) {
          col = primaryCol;
          alpha = 0.94 * depthCue;
        } else if (vTier < 1.5) {
          col = detailCol;
          alpha = 0.48 * depthCue;
        } else {
          col = accentCol;
          alpha = min(1.0, (0.98 + uRearGlow * 0.02) * depthCue);
        }

        col = mix(col, nibCol, tip * 0.9);
        alpha = max(alpha, tip);

        gl_FragColor = vec4(col, alpha * uOpacity);
      }
    `;

    function compile(type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    }

    function makeProgram(vs, fs) {
      const p = gl.createProgram();
      gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      return p;
    }

    const occProg = makeProgram(occVS, occFS);
    const lineProg = makeProgram(lineVS, lineFS);

    // -------------------------------------------------------------------------
    // 2. Shared High-Precision CAD Geometry Builder (1 unit = 50 mm)
    // -------------------------------------------------------------------------
    function createCADBuilder() {
      const triPos = [];
      const linePos = [];
      const lineOrder = [];
      const lineTier = [];

      function pushTri(a, b, c) {
        triPos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      }

      function addEdge(a, b, o0, o1, tier = 0) {
        linePos.push(a[0], a[1], a[2], b[0], b[1], b[2]);
        lineOrder.push(o0, o1);
        lineTier.push(tier, tier);
      }

      function addPolyline(pts, oS, oE, tier = 0) {
        const n = pts.length - 1;
        if (n < 1) return;
        for (let i = 0; i < n; i++) {
          const t0 = oS + (oE - oS) * (i / n);
          const t1 = oS + (oE - oS) * ((i + 1) / n);
          addEdge(pts[i], pts[i + 1], t0, t1, tier);
        }
      }

      function addExtrudedXZ(poly, y0, y1, oS, oE, tier = 0, solid = true, verticalStep = 0) {
        const n = poly.length;
        const bot = poly.map(([x, z]) => [x, y0, z]);
        const top = poly.map(([x, z]) => [x, y1, z]);

        if (solid) {
          let cx = 0, cz = 0;
          poly.forEach(([x, z]) => { cx += x; cz += z; });
          cx /= n; cz /= n;
          const cBot = [cx, y0, cz], cTop = [cx, y1, cz];
          for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            pushTri(bot[i], bot[j], top[j]);
            pushTri(bot[i], top[j], top[i]);
            pushTri(cBot, bot[j], bot[i]);
            pushTri(cTop, top[i], top[j]);
          }
        }

        const mid = (oS + oE) * 0.5;
        addPolyline([...bot, bot[0]], oS, mid, tier);
        addPolyline([...top, top[0]], mid, oE, tier);

        if (verticalStep > 0) {
          for (let i = 0; i < n; i += verticalStep) {
            const t = oS + (oE - oS) * (i / n);
            addEdge(bot[i], top[i], t, Math.min(oE, t + 0.02), tier);
          }
        }
      }

      function makeRoundedRectXZ(cx, cz, w, d, r, segsPerCorner = 6) {
        const rr = Math.min(r, w * 0.49, d * 0.49);
        const hx = w / 2 - rr;
        const hz = d / 2 - rr;
        const pts = [];
        const corners = [
          [cx + hx, cz + hz, 0, Math.PI * 0.5],
          [cx - hx, cz + hz, Math.PI * 0.5, Math.PI],
          [cx - hx, cz - hz, Math.PI, Math.PI * 1.5],
          [cx + hx, cz - hz, Math.PI * 1.5, Math.PI * 2]
        ];
        corners.forEach(([kx, kz, a0, a1]) => {
          for (let i = 0; i <= segsPerCorner; i++) {
            const a = a0 + (a1 - a0) * (i / segsPerCorner);
            pts.push([kx + rr * Math.cos(a), kz + rr * Math.sin(a)]);
          }
        });
        return pts;
      }

      function evalRoundedFrontZ(x, cx, cz, w, d, r) {
        const rr = Math.min(r, w * 0.49, d * 0.49);
        const hx = w / 2 - rr;
        const hz = d / 2 - rr;
        const dx = Math.abs(x - cx);
        if (dx <= hx) return cz + d / 2;
        const ex = Math.min(rr, dx - hx);
        return cz + hz + Math.sqrt(Math.max(0, rr * rr - ex * ex));
      }

      function addRoundedBody(cx, y0, y1, cz, w, d, r, oS, oE, tier = 0, solid = true, drawFlanks = true) {
        const poly = makeRoundedRectXZ(cx, cz, w, d, r, 6);
        addExtrudedXZ(poly, y0, y1, oS, oE, tier, solid, 0);
        if (drawFlanks) {
          const hx = w / 2, hz = d / 2;
          const flankPts = [
            [cx - hx, cz], [cx + hx, cz],
            [cx - hx + r, cz + hz], [cx + hx - r, cz + hz],
            [cx - hx + r, cz - hz], [cx + hx - r, cz - hz]
          ];
          flankPts.forEach(([px, pz], idx) => {
            const t = oS + (oE - oS) * (idx / flankPts.length);
            addEdge([px, y0, pz], [px, y1, pz], t, Math.min(oE, t + 0.025), tier === 0 ? 1 : tier);
          });
        }
      }

      function addBox(cx, cy, cz, sx, sy, sz, oS, oE, tier = 0, solid = true) {
        const hx = sx / 2, hy = sy / 2, hz = sz / 2;
        const v = [
          [cx-hx, cy-hy, cz+hz], [cx+hx, cy-hy, cz+hz],
          [cx+hx, cy+hy, cz+hz], [cx-hx, cy+hy, cz+hz],
          [cx-hx, cy-hy, cz-hz], [cx+hx, cy-hy, cz-hz],
          [cx+hx, cy+hy, cz-hz], [cx-hx, cy+hy, cz-hz]
        ];
        if (solid) {
          [[0,1,2,3],[5,4,7,6],[3,2,6,7],[4,5,1,0],[1,5,6,2],[4,0,3,7]].forEach((q) => {
            pushTri(v[q[0]], v[q[1]], v[q[2]]);
            pushTri(v[q[0]], v[q[2]], v[q[3]]);
          });
        }
        const ed = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
        ed.forEach((e, i) => {
          const t0 = oS + (oE - oS) * (i / ed.length);
          const t1 = oS + (oE - oS) * ((i + 1) / ed.length);
          addEdge(v[e[0]], v[e[1]], t0, t1, tier);
        });
      }

      function addLoft(loopA, loopB, oS, oE, tier = 0, solid = true, drawStruts = true) {
        const n = loopA.length;
        if (solid) {
          const avg = (arr) => {
            let x = 0, y = 0, z = 0;
            arr.forEach((p) => { x += p[0]; y += p[1]; z += p[2]; });
            return [x / n, y / n, z / n];
          };
          const cA = avg(loopA), cB = avg(loopB);
          for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            pushTri(loopA[i], loopA[j], loopB[j]);
            pushTri(loopA[i], loopB[j], loopB[i]);
            pushTri(cA, loopA[j], loopA[i]);
            pushTri(cB, loopB[i], loopB[j]);
          }
        }
        const mid = (oS + oE) * 0.5;
        addPolyline([...loopA, loopA[0]], oS, mid, tier);
        addPolyline([...loopB, loopB[0]], mid, oE, tier);
        if (drawStruts) {
          for (let i = 0; i < n; i++) {
            const t = oS + (oE - oS) * (i / n);
            addEdge(loopA[i], loopB[i], t, Math.min(oE, t + 0.02), tier);
          }
        }
      }

      function addCylinder(cx, cy, cz, r1, r2, len, segs, axis, oS, oE, tier = 0, ribCount = 0, ribTier = 1, solid = true, capEnds = true) {
        const half = len / 2;
        const ringA = [], ringB = [];
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          const c = Math.cos(a), s = Math.sin(a);
          if (axis === 'z') {
            ringA.push([cx + r1 * c, cy + r1 * s, cz - half]);
            ringB.push([cx + r2 * c, cy + r2 * s, cz + half]);
          } else if (axis === 'x') {
            ringA.push([cx - half, cy + r1 * c, cz + r1 * s]);
            ringB.push([cx + half, cy + r2 * c, cz + r2 * s]);
          } else {
            ringA.push([cx + r1 * c, cy - half, cz + r1 * s]);
            ringB.push([cx + r2 * c, cy + half, cz + r2 * s]);
          }
        }

        if (solid) {
          const capA = axis === 'z' ? [cx, cy, cz - half] : axis === 'x' ? [cx - half, cy, cz] : [cx, cy - half, cz];
          const capB = axis === 'z' ? [cx, cy, cz + half] : axis === 'x' ? [cx + half, cy, cz] : [cx, cy + half, cz];
          for (let i = 0; i < segs; i++) {
            pushTri(ringA[i], ringA[i + 1], ringB[i + 1]);
            pushTri(ringA[i], ringB[i + 1], ringB[i]);
            if (capEnds) {
              pushTri(capA, ringA[i + 1], ringA[i]);
              pushTri(capB, ringB[i], ringB[i + 1]);
            }
          }
        }

        const mid = (oS + oE) * 0.5;
        addPolyline(ringA, oS, mid, tier);
        addPolyline(ringB, mid, oE, tier);

        if (ribCount > 0) {
          for (let r = 0; r < ribCount; r++) {
            const idx = Math.floor((r / ribCount) * segs);
            const t = oS + (oE - oS) * (r / ribCount);
            addEdge(ringA[idx], ringB[idx], t, Math.min(oE, t + 0.025), ribTier);
          }
        }
      }

      function addHollowTubeZ(cx, cy, cz, rOuter, rInner, len, segs, oS, oE, tier = 0, innerTier = 1) {
        const half = len / 2;
        const z0 = cz - half, z1 = cz + half;
        const oA = [], oB = [], iA = [], iB = [];
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          const c = Math.cos(a), s = Math.sin(a);
          oA.push([cx + rOuter * c, cy + rOuter * s, z0]);
          oB.push([cx + rOuter * c, cy + rOuter * s, z1]);
          iA.push([cx + rInner * c, cy + rInner * s, z0]);
          iB.push([cx + rInner * c, cy + rInner * s, z1]);
        }
        for (let i = 0; i < segs; i++) {
          pushTri(oA[i], oA[i+1], oB[i+1]); pushTri(oA[i], oB[i+1], oB[i]);
          pushTri(iA[i+1], iA[i], iB[i]);   pushTri(iA[i+1], iB[i], iB[i+1]);
          pushTri(oB[i], oB[i+1], iB[i+1]); pushTri(oB[i], iB[i+1], iB[i]);
          pushTri(oA[i+1], oA[i], iA[i]);   pushTri(oA[i+1], iA[i], iA[i+1]);
        }
        const mid = (oS + oE) * 0.5;
        addPolyline(oB, oS, mid, tier);
        addPolyline(iB, mid, oE, innerTier);
        addPolyline(iA, mid, oE, innerTier);
        for (let k = 0; k < 4; k++) {
          const idx = Math.floor((k / 4) * segs);
          addEdge(oA[idx], oB[idx], oS, mid, innerTier);
        }
      }

      function addBeveledHollowZ(cx, cy, z0, z1, rOut0, rOut1, rIn0, rIn1, segs, oS, oE, tier = 0, innerTier = 1, drawFrontOut = true, drawFrontIn = true) {
        const oA = [], oB = [], iA = [], iB = [];
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          const c = Math.cos(a), s = Math.sin(a);
          oA.push([cx + rOut0 * c, cy + rOut0 * s, z0]);
          oB.push([cx + rOut1 * c, cy + rOut1 * s, z1]);
          iA.push([cx + rIn0 * c, cy + rIn0 * s, z0]);
          iB.push([cx + rIn1 * c, cy + rIn1 * s, z1]);
        }
        for (let i = 0; i < segs; i++) {
          pushTri(oA[i], oA[i+1], oB[i+1]); pushTri(oA[i], oB[i+1], oB[i]);
          pushTri(iA[i+1], iA[i], iB[i]);   pushTri(iA[i+1], iB[i], iB[i+1]);
          pushTri(oB[i], oB[i+1], iB[i+1]); pushTri(oB[i], iB[i+1], iB[i]);
          pushTri(oA[i+1], oA[i], iA[i]);   pushTri(oA[i+1], iA[i], iA[i+1]);
        }
        const mid = (oS + oE) * 0.5;
        addPolyline(oA, oS, mid, innerTier);
        if (drawFrontOut) addPolyline(oB, oS, mid, tier);
        if (drawFrontIn)  addPolyline(iB, mid, oE, tier);
        addPolyline(iA, mid, oE, innerTier);
      }

      function addDiscOccluderZ(cx, cy, z, r, segs) {
        const center = [cx, cy, z];
        for (let i = 0; i < segs; i++) {
          const a0 = (i / segs) * Math.PI * 2;
          const a1 = ((i + 1) / segs) * Math.PI * 2;
          pushTri(center, [cx + r * Math.cos(a0), cy + r * Math.sin(a0), z], [cx + r * Math.cos(a1), cy + r * Math.sin(a1), z]);
        }
      }

      function addRingZ(cx, cy, z, r, segs, oS, oE, tier = 0) {
        const pts = [];
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a), z]);
        }
        addPolyline(pts, oS, oE, tier);
      }

      function addRingY(cx, y, cz, r, segs, oS, oE, tier = 0) {
        const pts = [];
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          pts.push([cx + r * Math.cos(a), y, cz + r * Math.sin(a)]);
        }
        addPolyline(pts, oS, oE, tier);
      }

      function addRingX(x, cy, cz, r, segs, oS, oE, tier = 0) {
        const pts = [];
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          pts.push([x, cy + r * Math.cos(a), cz + r * Math.sin(a)]);
        }
        addPolyline(pts, oS, oE, tier);
      }

      function addPhillipsScrewZ(cx, cy, z, r, oS, oE, ringTier = 0, slotTier = 1) {
        addRingZ(cx, cy, z, r, 14, oS, oE, ringTier);
        const s = r * 0.62;
        addEdge([cx - s, cy, z], [cx + s, cy, z], oS, oE, slotTier);
        addEdge([cx, cy - s, z], [cx, cy + s, z], oS, oE, slotTier);
      }

      function addPhillipsScrewY(cx, y, cz, r, oS, oE, ringTier = 1, slotTier = 1) {
        addRingY(cx, y, cz, r, 12, oS, oE, ringTier);
        const s = r * 0.62;
        addEdge([cx - s, y, cz], [cx + s, y, cz], oS, oE, slotTier);
        addEdge([cx, y, cz - s], [cx, y, cz + s], oS, oE, slotTier);
      }

      function addPhillipsScrewX(x, cy, cz, r, oS, oE, ringTier = 1, slotTier = 1) {
        addRingX(x, cy, cz, r, 12, oS, oE, ringTier);
        const s = r * 0.62;
        addEdge([x, cy - s, cz], [x, cy + s, cz], oS, oE, slotTier);
        addEdge([x, cy, cz - s], [x, cy, cz + s], oS, oE, slotTier);
      }

      function addLensScaleTicks(cx, cy, z0, z1, r, degStart, degEnd, count, oS, oE, tier = 1) {
        for (let i = 0; i < count; i++) {
          const frac = count > 1 ? i / (count - 1) : 0;
          const rad = ((degStart + (degEnd - degStart) * frac) * Math.PI) / 180;
          const x = cx + r * Math.cos(rad);
          const y = cy + r * Math.sin(rad);
          const isMajor = (i % 3 === 0);
          const zz0 = isMajor ? z0 : z0 + (z1 - z0) * 0.28;
          const t = oS + (oE - oS) * frac;
          addEdge([x, y, zz0], [x, y, z1], t, Math.min(oE, t + 0.015), isMajor && i === Math.floor(count / 2) ? 2 : tier);
        }
      }

      function addDiamondKnurlZ(cx, cy, z0, z1, r, bands, oS, oE, tier = 1) {
        const stepDeg = 360 / bands;
        for (let i = 0; i < bands; i++) {
          const a0 = (i * stepDeg * Math.PI) / 180;
          const a1 = ((i + 1.35) * stepDeg * Math.PI) / 180;
          const a2 = ((i - 1.35) * stepDeg * Math.PI) / 180;
          const t = oS + (oE - oS) * (i / bands);
          addEdge([cx + r * Math.cos(a0), cy + r * Math.sin(a0), z0], [cx + r * Math.cos(a1), cy + r * Math.sin(a1), z1], t, Math.min(oE, t + 0.02), tier);
          addEdge([cx + r * Math.cos(a0), cy + r * Math.sin(a0), z0], [cx + r * Math.cos(a2), cy + r * Math.sin(a2), z1], t, Math.min(oE, t + 0.02), tier);
        }
      }

      function addRectZ(cx, cy, z, w, h, oS, oE, tier = 0) {
        const hw = w / 2, hh = h / 2;
        addPolyline([[cx - hw, cy - hh, z], [cx + hw, cy - hh, z], [cx + hw, cy + hh, z], [cx - hw, cy + hh, z], [cx - hw, cy - hh, z]], oS, oE, tier);
      }

      function addRoundedRectZ(cx, cy, z, w, h, r, oS, oE, tier = 0) {
        const rr = Math.min(r, w * 0.49, h * 0.49);
        const hx = w / 2 - rr, hy = h / 2 - rr;
        const pts = [];
        [[cx + hx, cy + hy, 0, Math.PI * 0.5], [cx - hx, cy + hy, Math.PI * 0.5, Math.PI], [cx - hx, cy - hy, Math.PI, Math.PI * 1.5], [cx + hx, cy - hy, Math.PI * 1.5, Math.PI * 2]].forEach(([kx, ky, a0, a1]) => {
          for (let i = 0; i <= 4; i++) {
            const a = a0 + (a1 - a0) * (i / 4);
            pts.push([kx + rr * Math.cos(a), ky + rr * Math.sin(a), z]);
          }
        });
        pts.push(pts[0]);
        addPolyline(pts, oS, oE, tier);
      }

      function addRectY(cx, y, cz, w, d, oS, oE, tier = 0) {
        const hw = w / 2, hd = d / 2;
        addPolyline([[cx - hw, y, cz - hd], [cx + hw, y, cz - hd], [cx + hw, y, cz + hd], [cx - hw, y, cz + hd], [cx - hw, y, cz - hd]], oS, oE, tier);
      }

      function addRoundedRectY(cx, y, cz, w, d, r, oS, oE, tier = 0) {
        const poly = makeRoundedRectXZ(cx, cz, w, d, r, 4);
        const pts = poly.map(([x, z]) => [x, y, z]);
        pts.push(pts[0]);
        addPolyline(pts, oS, oE, tier);
      }

      function addPlanarStrokes(strokes2D, origin, right, up, scale, oS, oE, tier = 0) {
        strokes2D.forEach((poly, idx) => {
          const pts3D = poly.map(([u, v]) => [
            origin[0] + right[0] * u * scale + up[0] * v * scale,
            origin[1] + right[1] * u * scale + up[1] * v * scale,
            origin[2] + right[2] * u * scale + up[2] * v * scale
          ]);
          const t0 = oS + (oE - oS) * (idx / strokes2D.length);
          const t1 = oS + (oE - oS) * ((idx + 1) / strokes2D.length);
          addPolyline(pts3D, t0, t1, tier);
        });
      }

      function addConformalFrontStrokes(strokes2D, origin, right, up, scale, zFn, oS, oE, tier = 0) {
        strokes2D.forEach((poly, idx) => {
          const pts3D = poly.map(([u, v]) => {
            const x = origin[0] + right[0] * u * scale + up[0] * v * scale;
            const y = origin[1] + right[1] * u * scale + up[1] * v * scale;
            return [x, y, zFn(x)];
          });
          const t0 = oS + (oE - oS) * (idx / strokes2D.length);
          const t1 = oS + (oE - oS) * ((idx + 1) / strokes2D.length);
          addPolyline(pts3D, t0, t1, tier);
        });
      }

      function build(vfTarget, defaultTarget) {
        const mk = (arr) => {
          const buf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
          return buf;
        };
        return {
          triBuf: mk(triPos), triCount: triPos.length / 3,
          lPosBuf: mk(linePos), lOrdBuf: mk(lineOrder), lTierBuf: mk(lineTier),
          lineCount: linePos.length / 3, vfTarget, defaultTarget
        };
      }

      return {
        addEdge, addPolyline, addExtrudedXZ, makeRoundedRectXZ, evalRoundedFrontZ,
        addRoundedBody, addBox, addLoft, addCylinder, addHollowTubeZ, addBeveledHollowZ,
        addDiscOccluderZ, addRingZ, addRingY, addRingX, addPhillipsScrewZ,
        addPhillipsScrewY, addPhillipsScrewX, addLensScaleTicks, addDiamondKnurlZ,
        addRectZ, addRoundedRectZ, addRectY, addRoundedRectY, addPlanarStrokes,
        addConformalFrontStrokes, build
      };
    }

    // -------------------------------------------------------------------------
    // 3. Model A: High-Detail 1978 Canon A-1 + FD 50mm f/1.4 S.S.C.
    // -------------------------------------------------------------------------
    function buildHighDetailCanonA1() {
      const b = createCADBuilder();

      b.addRoundedBody(0, -0.70, -0.57, 0, 2.82, 0.94, 0.22, 0.00, 0.06, 0, true);
      b.addRoundedBody(0, -0.57, -0.54, 0, 2.84, 0.96, 0.23, 0.04, 0.07, 1, false);
      b.addRoundedBody(0, -0.56, 0.39, 0, 2.80, 0.92, 0.21, 0.05, 0.14, 0, true);
      b.addRoundedBody(0, 0.39, 0.42, 0, 2.84, 0.96, 0.23, 0.11, 0.15, 1, false);
      b.addRoundedBody(0, 0.41, 0.67, 0, 2.82, 0.94, 0.22, 0.12, 0.21, 0, true);
      b.addRoundedBody(-0.62, 0.66, 0.74, -0.02, 1.06, 0.80, 0.18, 0.17, 0.22, 0, true);

      [-1, 1].forEach((side) => {
        const sx = side * 1.43;
        b.addCylinder(sx, 0.47, 0.0, 0.055, 0.055, 0.08, 14, 'x', 0.19, 0.21, 0, 0, 1, true);
        const tx = side * 1.49;
        b.addPolyline([[tx, 0.49, 0.0], [tx + side * 0.04, 0.37, -0.09], [tx + side * 0.04, 0.37, 0.09], [tx, 0.49, 0.0]], 0.20, 0.22, 1);
      });

      const prismBase = [[-0.50,0.66,0.48],[0.56,0.66,0.48],[0.58,0.66,0.14],[0.48,0.66,-0.44],[-0.42,0.66,-0.44],[-0.52,0.66,0.14]];
      const prismMid  = [[-0.46,0.84,0.54],[0.52,0.84,0.54],[0.54,0.84,0.16],[0.44,0.86,-0.42],[-0.38,0.86,-0.42],[-0.48,0.84,0.16]];
      const prismApex = [[-0.24,1.13,0.34],[0.30,1.13,0.34],[0.32,1.13,0.08],[0.26,1.13,-0.36],[-0.20,1.13,-0.36],[-0.26,1.13,0.08]];
      b.addLoft(prismBase, prismMid, 0.20, 0.26, 0, true, true);
      b.addLoft(prismMid, prismApex, 0.24, 0.31, 0, true, true);
      b.addEdge([-0.46, 0.77, 0.525], [0.52, 0.77, 0.525], 0.28, 0.31, 1);
      b.addRingZ(0.03, 0.715, 0.515, 0.022, 12, 0.29, 0.31, 2);

      const sLen = Math.hypot(0.29, -0.20);
      const canonGlyphs = [
        [[-1.45,0.42],[-1.75,0.50],[-2.08,0.36],[-2.22,0.02],[-2.08,-0.36],[-1.75,-0.48],[-1.42,-0.38]],
        [[-1.02,0.26],[-0.72,0.32],[-0.52,0.16],[-0.52,-0.42]],
        [[-0.52,0.00],[-0.82,0.04],[-1.04,-0.14],[-1.02,-0.36],[-0.76,-0.44],[-0.52,-0.30]],
        [[-0.12,-0.42],[-0.12,0.28]], [[-0.12,0.14],[0.14,0.30],[0.38,0.14],[0.38,-0.42]],
        [[1.02,0.30],[1.28,0.16],[1.34,-0.08],[1.24,-0.34],[1.02,-0.44],[0.78,-0.34],[0.70,-0.08],[0.78,0.18],[1.02,0.30]],
        [[1.72,-0.42],[1.72,0.28]], [[1.72,0.14],[1.98,0.30],[2.22,0.14],[2.22,-0.42]]
      ];
      b.addPlanarStrokes(canonGlyphs, [0.042, 0.965, 0.4565], [1, 0, 0], [0, 0.29 / sLen, -0.20 / sLen], 0.112, 0.30, 0.36, 0);

      b.addBox(0.03, 1.15, -0.02, 0.46, 0.035, 0.44, 0.31, 0.34, 0, true);
      b.addBox(-0.18, 1.185, -0.02, 0.055, 0.045, 0.44, 0.33, 0.36, 0, true);
      b.addBox( 0.24, 1.185, -0.02, 0.055, 0.045, 0.44, 0.33, 0.36, 0, true);
      b.addBox(-0.14, 1.21, -0.02, 0.10, 0.015, 0.44, 0.34, 0.37, 0, true);
      b.addBox( 0.20, 1.21, -0.02, 0.10, 0.015, 0.44, 0.34, 0.37, 0, true);
      b.addBox( 0.03, 1.185,  0.19, 0.38, 0.045, 0.04, 0.35, 0.37, 1, true);
      b.addRingY(0.03, 1.172,  0.00, 0.055, 16, 0.35, 0.37, 2);
      b.addRingY(-0.07, 1.172, -0.12, 0.024, 12, 0.36, 0.38, 1);
      b.addRingY( 0.13, 1.172, -0.12, 0.024, 12, 0.36, 0.38, 1);

      const lx = 0.03, ly = -0.04;
      b.addBox(lx, ly + 0.04, 0.50, 1.38, 1.16, 0.10, 0.35, 0.39, 0, true);
      b.addCylinder(lx, ly, 0.635, 0.66, 0.65, 0.16, 44, 'z', 0.38, 0.44, 0, 12, 1, true);
      b.addRingZ(lx, ly, 0.565, 0.68, 44, 0.39, 0.42, 1);
      b.addCylinder(lx, ly, 0.785, 0.625, 0.625, 0.13, 44, 'z', 0.43, 0.48, 0, 28, 1, true);
      b.addCylinder(lx + 0.46, ly + 0.44, 0.785, 0.032, 0.032, 0.05, 12, 'y', 0.46, 0.48, 2, 0, 1, true);
      b.addCylinder(lx, ly, 0.925, 0.635, 0.635, 0.15, 44, 'z', 0.47, 0.52, 0, 0, 1, true);
      b.addLensScaleTicks(lx, ly, 0.87, 0.97, 0.642, 42, 138, 13, 0.48, 0.52, 1);
      b.addCylinder(lx, ly, 1.145, 0.665, 0.660, 0.29, 48, 'z', 0.51, 0.57, 0, 0, 1, true);
      b.addRingZ(lx, ly, 1.07, 0.668, 48, 0.52, 0.55, 1);
      b.addLensScaleTicks(lx, ly, 1.01, 1.06, 0.670, 35, 145, 15, 0.52, 0.56, 1);
      b.addDiamondKnurlZ(lx, ly, 1.08, 1.275, 0.668, 36, 0.54, 0.60, 1);
      b.addCylinder(lx, ly, 1.32, 0.64, 0.60, 0.07, 48, 'z', 0.57, 0.60, 0, 0, 1, true, false);
      b.addHollowTubeZ(lx, ly, 1.405, 0.60, 0.50, 0.14, 48, 0.59, 0.63, 0, 1);
      b.addRingZ(lx, ly, 1.462, 0.555, 44, 0.60, 0.63, 1);
      b.addRingZ(lx, ly, 1.425, 0.460, 44, 0.61, 0.64, 0);
      b.addRingZ(lx, ly, 1.390, 0.375, 40, 0.62, 0.65, 2);
      b.addRingZ(lx, ly, 1.350, 0.265, 36, 0.63, 0.65, 1);
      b.addRingZ(lx, ly, 1.318, 0.170, 28, 0.64, 0.66, 0);
      const irisPts = [];
      for (let k = 0; k <= 8; k++) {
        const a = (k / 8) * Math.PI * 2 + 0.2;
        irisPts.push([lx + 0.125 * Math.cos(a), ly + 0.125 * Math.sin(a), 1.305]);
      }
      b.addPolyline(irisPts, 0.64, 0.66, 1);
      for (let k = 0; k < 8; k++) {
        const a0 = (k / 8) * Math.PI * 2 + 0.2, a1 = a0 + 0.35;
        b.addEdge([lx + 0.125 * Math.cos(a0), ly + 0.125 * Math.sin(a0), 1.305], [lx + 0.170 * Math.cos(a1), ly + 0.170 * Math.sin(a1), 1.312], 0.65, 0.66, 1);
      }

      const gripPoly = b.makeRoundedRectXZ(-1.08, 0.50, 0.44, 0.22, 0.06, 4);
      b.addExtrudedXZ(gripPoly, -0.52, 0.36, 0.62, 0.67, 0, true, 0);
      for (let g = 0; g < 6; g++) {
        const gx = -1.21 + g * 0.052;
        b.addEdge([gx, -0.46, 0.613], [gx, 0.31, 0.613], 0.64, 0.67, 1);
      }
      b.addCylinder(-1.31, -0.08, 0.50, 0.105, 0.105, 0.04, 20, 'x', 0.65, 0.68, 0, 0, 1, true);
      b.addEdge([-1.334, -0.15, 0.44], [-1.334, -0.01, 0.56], 0.66, 0.68, 1);
      b.addRectZ(-0.77, -0.07, 0.462, 0.16, 0.88, 0.66, 0.69, 1);

      const a1Glyphs = [
        [[-0.92,-0.35],[-0.46,0.38],[-0.14,0.38],[-0.14,-0.35]], [[-0.72,-0.10],[-0.14,-0.10]],
        [[0.04,0.00],[0.34,0.00]],
        [[0.52,0.24],[0.68,0.38],[0.68,-0.35]], [[0.48,-0.35],[0.88,-0.35]]
      ];
      b.addPlanarStrokes(a1Glyphs, [-1.01, 0.54, 0.4715], [1, 0, 0], [0, 1, 0], 0.140, 0.67, 0.71, 2);

      b.addCylinder(-0.68, 0.64, 0.41, 0.115, 0.115, 0.085, 20, 'y', 0.68, 0.72, 2, 14, 1, true);
      b.addBox(-0.66, 0.535, 0.455, 0.14, 0.21, 0.06, 0.69, 0.72, 0, true);
      for (let r = 0; r < 4; r++) b.addEdge([-0.71, 0.47 + r * 0.044, 0.488], [-0.61, 0.47 + r * 0.044, 0.488], 0.70, 0.72, 1);

      b.addCylinder(-0.82, 0.79, 0.10, 0.185, 0.175, 0.11, 28, 'y', 0.70, 0.74, 0, 12, 1, true);
      b.addCylinder(-0.82, 0.87, 0.10, 0.105, 0.100, 0.07, 24, 'y', 0.72, 0.75, 0, 0, 1, true);
      b.addRingY(-0.82, 0.908, 0.10, 0.045, 16, 0.73, 0.75, 2);
      b.addBox(-0.98, 0.79, 0.22, 0.09, 0.06, 0.10, 0.72, 0.75, 2, true);
      b.addRectY(-0.56, 0.744, 0.10, 0.18, 0.28, 0.72, 0.75, 0);
      b.addRectY(-0.56, 0.746, 0.10, 0.13, 0.22, 0.73, 0.75, 1);
      b.addRectY(-0.74, 0.744, -0.22, 0.16, 0.10, 0.73, 0.75, 1);
      b.addCylinder(-1.02, 0.76, 0.06, 0.028, 0.022, 0.04, 12, 'y', 0.74, 0.76, 2, 0, 2, true);
      b.addCylinder(-1.14, 0.75, -0.10, 0.19, 0.18, 0.12, 24, 'y', 0.74, 0.78, 0, 8, 1, true);
      b.addBox(-1.14, 0.825, 0.04, 0.05, 0.04, 0.16, 0.75, 0.78, 2, true);
      const leverPoly = [[-1.12,-0.12],[-1.24,-0.10],[-1.32,-0.22],[-1.24,-0.44],[-0.92,-0.58],[-0.74,-0.56],[-0.72,-0.46],[-0.94,-0.42],[-1.06,-0.26]];
      b.addExtrudedXZ(leverPoly, 0.74, 0.82, 0.76, 0.81, 0, true, 0);
      b.addBox(-0.98, 0.70, -0.42, 0.12, 0.04, 0.10, 0.79, 0.81, 1, true);

      const rx = 1.03, rz = -0.02;
      b.addCylinder(rx, 0.73, rz, 0.34, 0.33, 0.11, 36, 'y', 0.78, 0.83, 0, 28, 1, true);
      b.addCylinder(rx, 0.82, rz, 0.25, 0.24, 0.09, 32, 'y', 0.80, 0.84, 0, 20, 1, true);
      b.addRectY(rx - 0.14, 0.788, rz + 0.16, 0.10, 0.07, 0.81, 0.84, 2);
      b.addCylinder(rx + 0.26, 0.78, rz + 0.18, 0.032, 0.032, 0.06, 12, 'y', 0.81, 0.84, 1, 0, 1, true);
      b.addCylinder(rx - 0.24, 0.73, rz - 0.22, 0.042, 0.042, 0.07, 12, 'y', 0.82, 0.84, 1, 0, 1, true);
      b.addCylinder(rx, 0.90, rz, 0.145, 0.14, 0.09, 24, 'y', 0.82, 0.85, 0, 10, 1, true);
      b.addBox(rx + 0.06, 0.96, rz, 0.32, 0.035, 0.075, 0.83, 0.86, 0, true);
      b.addCylinder(rx + 0.19, 0.992, rz, 0.028, 0.028, 0.032, 12, 'y', 0.84, 0.86, 2, 4, 2, true);

      b.addCylinder(0.64, 0.72, 0.24, 0.075, 0.07, 0.09, 16, 'y', 0.83, 0.86, 0, 0, 1, true);
      b.addCylinder(0.64, 0.70, -0.14, 0.068, 0.068, 0.05, 16, 'y', 0.84, 0.86, 1, 0, 1, true);
      b.addRingY(0.64, 0.676, -0.34, 0.032, 12, 0.85, 0.86, 1);
      b.addEdge([0.57, 0.676, -0.34], [0.71, 0.676, -0.34], 0.85, 0.86, 1);

      b.addCylinder(0.95, 0.53, 0.47, 0.088, 0.082, 0.05, 20, 'z', 0.85, 0.87, 0, 0, 1, true);
      b.addRingZ(0.95, 0.53, 0.498, 0.042, 14, 0.86, 0.87, 1);
      b.addBox(0.74, 0.16, 0.50, 0.11, 0.24, 0.10, 0.86, 0.88, 0, true);
      b.addRingZ(0.75, 0.21, 0.555, 0.034, 12, 0.87, 0.89, 1);
      b.addRingZ(0.75, 0.09, 0.555, 0.034, 12, 0.87, 0.89, 2);
      b.addBox(0.88, -0.32, 0.47, 0.26, 0.24, 0.07, 0.87, 0.90, 0, true);
      b.addRectZ(0.88, -0.32, 0.51, 0.16, 0.16, 0.88, 0.90, 1);
      b.addBox(0.92, -0.32, 0.51, 0.06, 0.14, 0.04, 0.89, 0.90, 1, true);

      b.addBox(0.03, 0.86, -0.47, 0.46, 0.34, 0.09, 0.88, 0.92, 0, true);
      b.addRectZ(0.03, 0.86, -0.52, 0.31, 0.21, 0.90, 0.93, 2);
      b.addBox(-0.20, 0.86, -0.50, 0.035, 0.34, 0.04, 0.90, 0.92, 1, true);
      b.addBox( 0.26, 0.86, -0.50, 0.035, 0.34, 0.04, 0.90, 0.92, 1, true);
      b.addRingZ(-0.34, 0.72, -0.47, 0.025, 10, 0.91, 0.92, 1);
      b.addRingZ( 0.38, 0.72, -0.47, 0.025, 10, 0.91, 0.92, 1);
      b.addBox(0.38, 0.88, -0.47, 0.09, 0.20, 0.05, 0.91, 0.93, 0, true);
      b.addRingZ(0.38, 0.84, -0.50, 0.036, 12, 0.92, 0.93, 1);

      b.addRectZ(0.0, -0.08, -0.463, 2.52, 0.90, 0.91, 0.94, 1);
      b.addRectZ(0.02, -0.10, -0.466, 0.94, 0.68, 0.92, 0.95, 0);
      b.addRectZ(0.02, -0.10, -0.468, 0.62, 0.54, 0.93, 0.95, 1);
      b.addRingZ(-0.37, -0.10, -0.468, 0.025, 10, 0.93, 0.95, 1);
      b.addRingZ( 0.41, -0.10, -0.468, 0.025, 10, 0.93, 0.95, 1);
      b.addRectZ(-0.86, -0.34, -0.466, 0.54, 0.16, 0.93, 0.96, 1);
      b.addPlanarStrokes(canonGlyphs, [-0.77, -0.34, -0.468], [-1, 0, 0], [0, 1, 0], 0.042, 0.94, 0.96, 0);
      b.addPlanarStrokes(a1Glyphs,    [-0.99, -0.34, -0.468], [-1, 0, 0], [0, 1, 0], 0.070, 0.94, 0.96, 2);

      b.addRingY(0.84, -0.704, 0.02, 0.22, 24, 0.94, 0.97, 0);
      b.addEdge([0.72, -0.704, 0.02], [0.96, -0.704, 0.02], 0.95, 0.97, 1);
      b.addRingY(0.42, -0.704, 0.18, 0.075, 16, 0.95, 0.97, 1);
      b.addRingY(0.03, -0.704, -0.04, 0.11, 20, 0.95, 0.98, 0);
      b.addRingY(0.03, -0.704, -0.04, 0.055, 16, 0.96, 0.98, 2);
      for (let p = 0; p < 4; p++) b.addRingY(-0.76, -0.704, -0.18 + p * 0.11, 0.022, 10, 0.96, 0.99, 1);
      b.addRectY(-0.96, -0.704, 0.02, 0.10, 0.34, 0.96, 0.99, 1);

      return b.build([0.03, 0.86, -0.52], [0.0, 0.12, 0.18]);
    }

    // -------------------------------------------------------------------------
    // 4. Model B: High-Detail 1994 Konica 現場監督 28WB (Clean Non-Date Rear Door)
    // -------------------------------------------------------------------------
    function buildHighDetailKonica28WB() {
      const b = createCADBuilder();

      const konicaGlyphs = [
        [[-2.18,0.48],[-2.18,-0.44]], [[-1.58,0.48],[-2.18,0.02],[-1.54,-0.44]],
        [[-1.02,0.24],[-0.78,0.12],[-0.74,-0.10],[-0.82,-0.34],[-1.02,-0.44],[-1.24,-0.34],[-1.30,-0.10],[-1.22,0.14],[-1.02,0.24]],
        [[-0.46,-0.44],[-0.46,0.22]], [[-0.46,0.08],[-0.22,0.24],[0.06,0.08],[0.06,-0.44]],
        [[0.40,-0.44],[0.40,0.20]], [[0.40,0.36],[0.40,0.46]],
        [[1.28,0.14],[1.04,0.24],[0.80,0.12],[0.74,-0.12],[0.82,-0.34],[1.04,-0.44],[1.30,-0.34]],
        [[1.64,0.18],[1.92,0.24],[2.14,0.10],[2.14,-0.44]],
        [[2.14,-0.06],[1.86,-0.02],[1.62,-0.16],[1.64,-0.36],[1.88,-0.44],[2.14,-0.30]]
      ];

      const wb28Glyphs = [
        [[-1.95,0.26],[-1.78,0.44],[-1.42,0.44],[-1.26,0.24],[-1.32,0.02],[-1.95,-0.44],[-1.24,-0.44]],
        [[-0.60,0.44],[-0.34,0.34],[-0.30,0.14],[-0.46,0.02],[-0.74,0.02],[-0.90,0.14],[-0.86,0.34],[-0.60,0.44]],
        [[-0.74,0.02],[-0.92,-0.14],[-0.88,-0.36],[-0.60,-0.44],[-0.32,-0.36],[-0.28,-0.14],[-0.46,0.02]],
        [[0.04,0.44],[0.24,-0.44],[0.52,0.14],[0.80,-0.44],[1.00,0.44]],
        [[1.28,-0.44],[1.28,0.44],[1.74,0.44],[1.90,0.30],[1.86,0.10],[1.70,0.02],[1.28,0.02]],
        [[1.70,0.02],[1.92,-0.08],[1.95,-0.30],[1.76,-0.44],[1.28,-0.44]]
      ];

      const genbaKanji = [
        [[-2.85,0.34],[-2.44,0.34]],[[-2.64,0.34],[-2.64,-0.32]],[[-2.82,0.02],[-2.48,0.02]],[[-2.86,-0.38],[-2.42,-0.24]],
        [[-2.32,0.42],[-1.82,0.42],[-1.82,-0.12],[-2.32,-0.12],[-2.32,0.42]],[[-2.32,0.24],[-1.82,0.24]],[[-2.32,0.06],[-1.82,0.06]],
        [[-2.14,-0.12],[-2.36,-0.44]],[[-1.98,-0.12],[-1.98,-0.42],[-1.74,-0.42]],
        [[-1.42,0.10],[-1.06,0.10]],[[-1.24,0.42],[-1.24,-0.30]],[[-1.42,-0.38],[-1.04,-0.22]],
        [[-0.92,0.44],[-0.42,0.44],[-0.42,0.12],[-0.92,0.12],[-0.92,0.44]],[[-0.92,0.28],[-0.42,0.28]],[[-1.00,0.00],[-0.32,0.00]],
        [[-0.82,0.00],[-0.98,-0.20]],[[-0.88,-0.14],[-0.36,-0.14],[-0.42,-0.44],[-0.56,-0.40]],[[-0.72,-0.14],[-0.90,-0.42]],[[-0.56,-0.14],[-0.72,-0.44]],
        [[0.22,0.42],[0.22,0.00],[0.68,0.00]],[[0.22,0.42],[0.68,0.42]],[[0.44,0.42],[0.44,0.28]],
        [[0.22,0.28],[0.64,0.28],[0.64,0.14],[0.22,0.14]],[[0.44,0.14],[0.44,0.00]],
        [[0.84,0.44],[0.74,0.18]],[[0.80,0.30],[1.26,0.30]],[[0.84,0.08],[1.22,0.08]],
        [[0.28,-0.12],[1.22,-0.12],[1.22,-0.42],[0.28,-0.42],[0.28,-0.12]],[[0.58,-0.12],[0.58,-0.42]],[[0.90,-0.12],[0.90,-0.42]],[[0.16,-0.42],[1.32,-0.42]],
        [[1.96,0.46],[1.96,0.18]],[[1.96,0.34],[2.18,0.34]],[[1.72,0.18],[2.22,0.18]],[[1.96,0.18],[1.96,-0.02]],[[1.82,0.10],[1.72,-0.02]],[[2.10,0.10],[2.22,0.02]],
        [[2.34,0.38],[2.76,0.38],[2.56,0.12],[2.32,0.00]],[[2.38,0.28],[2.80,0.00]],
        [[1.86,-0.08],[2.68,-0.08],[2.68,-0.44],[1.86,-0.44],[1.86,-0.08]],[[1.86,-0.20],[2.68,-0.20]],[[1.86,-0.32],[2.68,-0.32]]
      ];

      b.addRoundedBody(0.06, -0.77, 0.75, 0.00, 2.72, 0.84, 0.16, 0.00, 0.09, 0, true, true);
      b.addRoundedBody(0.06,  0.75, 0.80, 0.00, 2.64, 0.78, 0.14, 0.06, 0.11, 0, true, false);
      b.addRoundedBody(0.06, -0.805, -0.77, 0.00, 2.64, 0.78, 0.14, 0.06, 0.10, 1, true, false);

      const gCx = -1.02, gCz = 0.20, gW = 0.88, gD = 1.12, gR = 0.30;
      b.addRoundedBody(gCx, -0.79, 0.54, gCz, gW, gD, gR, 0.08, 0.16, 0, true, true);
      b.addRoundedBody(gCx, 0.54, 0.74, gCz - 0.01, gW - 0.03, gD - 0.04, gR - 0.02, 0.13, 0.18, 0, true, true);
      b.addRoundedBody(gCx, 0.74, 0.805, gCz - 0.02, gW - 0.10, gD - 0.12, gR - 0.05, 0.15, 0.19, 0, true, false);

      for (let i = 0; i < 4; i++) b.addEdge([-1.462, -0.54 + i * 0.10, -0.02], [-1.462, -0.54 + i * 0.10, 0.28], 0.16, 0.19, 1);
      b.addBox(-1.475, 0.34, 0.12, 0.07, 0.34, 0.16, 0.16, 0.20, 0, true);
      b.addEdge([-1.512, 0.23, 0.08], [-1.512, 0.45, 0.08], 0.18, 0.20, 1);
      b.addEdge([-1.512, 0.23, 0.16], [-1.512, 0.45, 0.16], 0.18, 0.20, 1);
      b.addPhillipsScrewX(-1.463, 0.02, 0.12, 0.042, 0.18, 0.20, 0, 1);

      const gripZFn = (x) => b.evalRoundedFrontZ(x, gCx, gCz, gW, gD, gR) + 0.003;
      b.addConformalFrontStrokes(konicaGlyphs, [-0.78, -0.08, 0], [0, -1, 0], [1, 0, 0], 0.195, gripZFn, 0.18, 0.23, 1);

      const bumperLowPoly = [[1.06,0.42],[1.28,0.49],[1.44,0.44],[1.47,0.28],[1.47,-0.24],[1.34,-0.38],[1.26,-0.34],[1.26,0.24],[1.06,0.34]];
      b.addExtrudedXZ(bumperLowPoly, -0.78, 0.12, 0.17, 0.22, 0, true, 0);
      b.addRoundedBody(1.37, 0.12, 0.75, 0.14, 0.20, 0.68, 0.08, 0.19, 0.23, 0, true, false);
      for (let r = 0; r < 5; r++) b.addBox(0.62 + r * 0.13, 0.818, 0.02, 0.055, 0.032, 0.56, 0.20, 0.24, 0, true);

      const lx = 0.14, ly = -0.10;
      b.addDiscOccluderZ(lx, ly, 0.435, 0.48, 40);
      b.addBeveledHollowZ(lx, ly, 0.42, 0.63, 0.52, 0.495, 0.33, 0.32, 48, 0.23, 0.30, 0, 1, true, false);
      b.addBeveledHollowZ(lx, ly, 0.63, 0.70, 0.495, 0.455, 0.32, 0.305, 48, 0.28, 0.35, 0, 1, true, true);
      for (let s = 0; s < 6; s++) {
        const ang = (s * 60) * Math.PI / 180;
        const t0 = 0.33 + s * 0.015;
        b.addPhillipsScrewZ(lx + 0.382 * Math.cos(ang), ly + 0.382 * Math.sin(ang), 0.703, 0.044, t0, t0 + 0.018, 0, 2);
      }

      b.addRingZ(lx, ly, 0.688, 0.296, 44, 0.38, 0.41, 1);
      b.addRingZ(lx, ly, 0.632, 0.262, 40, 0.39, 0.42, 1);
      b.addRingZ(lx, ly, 0.578, 0.218, 36, 0.40, 0.43, 0);
      b.addRingZ(lx, ly, 0.532, 0.168, 32, 0.41, 0.45, 2);
      b.addRingZ(lx, ly, 0.492, 0.118, 28, 0.43, 0.46, 1);
      const irisPts = [];
      for (let k = 0; k <= 6; k++) {
        const a = (k / 6) * Math.PI * 2 + 0.3;
        irisPts.push([lx + 0.078 * Math.cos(a), ly + 0.078 * Math.sin(a), 0.462]);
      }
      b.addPolyline(irisPts, 0.44, 0.47, 0);
      for (let k = 0; k < 6; k++) {
        const a0 = (k / 6) * Math.PI * 2 + 0.3, a1 = a0 + 0.45;
        b.addEdge([lx + 0.078 * Math.cos(a0), ly + 0.078 * Math.sin(a0), 0.462], [lx + 0.118 * Math.cos(a1), ly + 0.118 * Math.sin(a1), 0.476], 0.45, 0.47, 1);
      }

      const ribYs = [-0.66, -0.52, -0.38, -0.24, -0.10, 0.04], clearR = 0.545;
      ribYs.forEach((ry, idx) => {
        const dy = Math.abs(ry - ly), t0 = 0.43 + idx * 0.008, xMin = -0.57, xMax = 1.04;
        if (dy >= clearR) {
          b.addEdge([xMin, ry, 0.422], [xMax, ry, 0.422], t0, t0 + 0.015, 1);
        } else {
          const hs = Math.sqrt(clearR * clearR - dy * dy);
          if (lx - hs > xMin + 0.04) b.addEdge([xMin, ry, 0.422], [lx - hs, ry, 0.422], t0, t0 + 0.012, 1);
          if (lx + hs < xMax - 0.04) b.addEdge([lx + hs, ry, 0.422], [xMax, ry, 0.422], t0, t0 + 0.012, 1);
        }
      });

      b.addRectZ(-0.26, 0.50, 0.422, 0.54, 0.25, 0.47, 0.51, 0);
      b.addRectZ(-0.26, 0.50, 0.424, 0.48, 0.20, 0.48, 0.51, 1);
      b.addRingZ(-0.40, 0.50, 0.425, 0.068, 18, 0.49, 0.52, 0);
      b.addRingZ(-0.40, 0.50, 0.425, 0.036, 14, 0.50, 0.52, 1);
      b.addRingZ(-0.12, 0.50, 0.425, 0.068, 18, 0.49, 0.52, 0);
      b.addRingZ(-0.12, 0.50, 0.425, 0.036, 14, 0.50, 0.52, 1);
      b.addEdge([-0.31, 0.54, 0.425], [-0.21, 0.54, 0.425], 0.50, 0.52, 1);
      b.addEdge([-0.30, 0.50, 0.425], [-0.22, 0.50, 0.425], 0.50, 0.52, 1);
      b.addEdge([-0.32, 0.46, 0.425], [-0.20, 0.46, 0.425], 0.50, 0.52, 1);
      b.addRingZ(-0.44, 0.22, 0.423, 0.056, 16, 0.51, 0.53, 0);
      b.addRingZ(-0.44, 0.22, 0.424, 0.032, 14, 0.52, 0.54, 2);

      b.addBox(0.24, 0.54, 0.44, 0.34, 0.38, 0.08, 0.52, 0.56, 0, true);
      b.addBox(0.24, 0.815, 0.02, 0.36, 0.065, 0.86, 0.53, 0.57, 0, true);
      b.addRectZ(0.24, 0.52, 0.483, 0.24, 0.24, 0.54, 0.57, 0);
      b.addRectZ(0.24, 0.52, 0.485, 0.16, 0.16, 0.55, 0.58, 1);

      b.addRectZ(0.84, 0.50, 0.422, 0.56, 0.30, 0.56, 0.60, 0);
      b.addRectZ(0.84, 0.50, 0.424, 0.50, 0.25, 0.57, 0.60, 1);
      for (let f = 0; f < 6; f++) b.addEdge([0.60, 0.405 + f * 0.038, 0.425], [1.08, 0.405 + f * 0.038, 0.425], 0.58, 0.61, 1);

      b.addPlanarStrokes(konicaGlyphs, [0.84, 0.24, 0.422], [1, 0, 0], [0, 1, 0], 0.082, 0.60, 0.63, 0);
      b.addPlanarStrokes(wb28Glyphs, [0.89, -0.59, 0.422], [1, 0, 0], [0, 1, 0], 0.078, 0.61, 0.65, 2);
      b.addEdge([0.75, -0.49, 0.422], [1.03, -0.49, 0.422], 0.62, 0.65, 1);

      b.addCylinder(-0.96, 0.825, 0.44, 0.215, 0.205, 0.055, 28, 'y', 0.64, 0.68, 0, 0, 1, true);
      b.addCylinder(-0.96, 0.855, 0.44, 0.145, 0.135, 0.055, 24, 'y', 0.66, 0.70, 0, 0, 1, true);
      b.addRingY(-0.96, 0.885, 0.44, 0.088, 20, 0.68, 0.70, 2);

      const topPlatePoly = b.makeRoundedRectXZ(-0.61, -0.09, 1.26, 0.50, 0.05, 4);
      b.addExtrudedXZ(topPlatePoly, 0.805, 0.814, 0.69, 0.73, 0, true, 0);
      const py = 0.815;
      b.addPhillipsScrewY(-1.18, py + 0.002, -0.28, 0.028, 0.71, 0.74, 1, 1);
      b.addPhillipsScrewY(-1.18, py + 0.002,  0.10, 0.028, 0.71, 0.74, 1, 1);
      b.addPhillipsScrewY(-0.04, py + 0.002, -0.28, 0.028, 0.71, 0.74, 1, 1);
      b.addPhillipsScrewY(-0.04, py + 0.002,  0.10, 0.028, 0.71, 0.74, 1, 1);
      b.addRoundedRectY(-1.05, py + 0.003,  0.00, 0.14, 0.22, 0.06, 0.72, 0.75, 2);
      b.addRoundedRectY(-0.82, py + 0.003,  0.04, 0.20, 0.11, 0.05, 0.73, 0.76, 0);
      b.addRingY(-1.05, py + 0.003, -0.20, 0.048, 16, 0.74, 0.76, 1);
      b.addRingY(-1.05, py + 0.003, -0.20, 0.022, 12, 0.74, 0.76, 2);
      b.addRectY(-0.38, py + 0.002, 0.02, 0.54, 0.19, 0.74, 0.78, 0);
      b.addRectY(-0.38, py + 0.003, 0.02, 0.48, 0.14, 0.75, 0.78, 1);
      b.addEdge([-0.52, py + 0.003, -0.05], [-0.52, py + 0.003, 0.09], 0.76, 0.78, 1);
      b.addEdge([-0.34, py + 0.003, -0.05], [-0.34, py + 0.003, 0.09], 0.76, 0.78, 1);
      b.addEdge([-0.22, py + 0.003,  0.02], [-0.16, py + 0.003, 0.02], 0.76, 0.78, 2);
      b.addPlanarStrokes(genbaKanji, [-0.40, py + 0.003, -0.18], [1, 0, 0], [0, 0, -1], 0.095, 0.76, 0.81, 2);
      b.addRectY(-0.82, py + 0.002, -0.19, 0.22, 0.14, 0.77, 0.81, 1);

      b.addCylinder(1.435, 0.00, -0.02, 0.175, 0.165, 0.055, 24, 'x', 0.80, 0.84, 0, 0, 1, true);
      b.addBox(1.47, 0.00, -0.02, 0.04, 0.30, 0.055, 0.81, 0.85, 2, true);
      b.addBox(1.465, 0.46, -0.02, 0.07, 0.28, 0.15, 0.82, 0.85, 0, true);
      for (let i = 0; i < 4; i++) b.addEdge([1.423, -0.56 + i * 0.10, -0.22], [1.423, -0.56 + i * 0.10, 0.08], 0.82, 0.85, 1);

      b.addPhillipsScrewZ(-0.96, 0.69, -0.423, 0.030, 0.83, 0.86, 1, 1);
      b.addPhillipsScrewZ(-0.34, 0.69, -0.423, 0.030, 0.83, 0.86, 1, 1);
      b.addPhillipsScrewZ( 0.94, 0.69, -0.423, 0.030, 0.83, 0.86, 1, 1);

      b.addBox(0.18, 0.54, -0.44, 0.48, 0.30, 0.05, 0.84, 0.88, 0, true);
      b.addRectZ(0.24, 0.54, -0.468, 0.24, 0.18, 0.85, 0.88, 2);
      b.addRingZ(0.02, 0.59, -0.468, 0.028, 12, 0.86, 0.89, 0);
      b.addRingZ(0.02, 0.49, -0.468, 0.028, 12, 0.86, 0.89, 2);

      // Clean Non-Date Rear Film Door (Perimeter Gasket, Hinge, Film Window & Thumb Rest)
      b.addRoundedRectZ(0.06, -0.18, -0.423, 2.48, 1.02, 0.08, 0.86, 0.90, 1);
      b.addBox(-1.24, -0.18, -0.435, 0.12, 0.96, 0.05, 0.87, 0.90, 0, true);
      b.addPhillipsScrewZ(-1.24, -0.71, -0.423, 0.028, 0.88, 0.90, 1, 1);
      b.addRoundedRectZ(0.88, -0.16, -0.425, 0.17, 0.50, 0.075, 0.88, 0.91, 0);
      b.addRoundedRectZ(0.88, -0.16, -0.426, 0.10, 0.40, 0.045, 0.89, 0.91, 1);
      b.addRoundedRectZ(-0.88, -0.16, -0.425, 0.34, 0.66, 0.08, 0.88, 0.92, 1);
      for (let t = 0; t < 3; t++) b.addEdge([-0.98, -0.32 + t * 0.16, -0.426], [-0.78, -0.32 + t * 0.16, -0.426], 0.89, 0.93, 1);

      const by = -0.807;
      [-0.22, 0.23].forEach((gz) => b.addEdge([-0.40, by, gz], [1.22, by, gz], 0.94, 0.97, 1));
      [-0.07, 0.08].forEach((gz) => {
        b.addEdge([-0.40, by, gz], [0.06, by, gz], 0.94, 0.97, 1);
        b.addEdge([ 0.78, by, gz], [1.22, by, gz], 0.94, 0.97, 1);
      });
      b.addRectY(0.42, by - 0.001, 0.005, 0.66, 0.24, 0.94, 0.97, 0);
      b.addRectY(0.42, by - 0.001, 0.005, 0.56, 0.14, 0.95, 0.97, 1);

      const bcx = -1.02, bcz = 0.20;
      b.addRingY(bcx, by - 0.001, bcz, 0.30, 28, 0.95, 0.98, 0);
      b.addRingY(bcx, by - 0.001, bcz, 0.24, 24, 0.95, 0.98, 1);
      b.addEdge([bcx - 0.16, by - 0.002, bcz - 0.12], [bcx + 0.12, by - 0.002, bcz + 0.16], 0.96, 0.99, 2);
      b.addEdge([bcx - 0.12, by - 0.002, bcz - 0.16], [bcx + 0.16, by - 0.002, bcz + 0.12], 0.96, 0.99, 2);
      b.addRingY(-1.24, by - 0.001, 0.58, 0.068, 16, 0.97, 0.99, 0);
      b.addRingY(-1.24, by - 0.001, 0.58, 0.034, 12, 0.97, 0.99, 2);
      b.addPhillipsScrewY(-0.68, by - 0.001, 0.54, 0.032, 0.97, 0.99, 1, 1);

      return b.build([0.24, 0.54, -0.468], [0.0, 0.02, 0.14]);
    }

    const models = {
      'canon-a1': buildHighDetailCanonA1(),
      'genba-kantoku': buildHighDetailKonica28WB()
    };

    let activeModelId = 'canon-a1';
    let drawProgress = 0;
    let isDrawing = autoStart;
    let drawStartTime = performance.now();
    const DRAW_DURATION = 2150;

    let phase = autoStart ? 'drawing' : 'standby'; // 'standby' | 'drawing' | 'idle' | 'flipping' | 'zooming' | 'done'
    let phaseStart = performance.now();
    let mouseX = 0, mouseY = 0, smoothMX = 0, smoothMY = 0;
    let onDrawCompleteCb = null;

    const cam = {
      az: -44, el: 24, dist: 7.0, tx: 0, ty: 0.12, tz: 0.18,
      tAz: -24, tEl: 15, tDist: 6.35, tTx: 0, tTy: 0.12, tTz: 0.18
    };

    function mat4Perspective(fovRad, aspect, near, far) {
      const f = 1 / Math.tan(fovRad / 2), nf = 1 / (near - far);
      return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0]);
    }

    function mat4LookAt(eye, center, up) {
      let zx = eye[0]-center[0], zy = eye[1]-center[1], zz = eye[2]-center[2];
      let zl = Math.hypot(zx, zy, zz) || 1; zx/=zl; zy/=zl; zz/=zl;
      let xx = up[1]*zz - up[2]*zy, xy = up[2]*zx - up[0]*zz, xz = up[0]*zy - up[1]*zx;
      let xl = Math.hypot(xx, xy, xz) || 1; xx/=xl; xy/=xl; xz/=xl;
      let yx = zy*xz - zz*xy, yy = zz*xx - zx*xz, yz = zx*xy - zy*xx;
      return new Float32Array([
        xx, yx, zx, 0,  xy, yy, zy, 0,  xz, yz, zz, 0,
        -(xx*eye[0]+xy*eye[1]+xz*eye[2]),
        -(yx*eye[0]+yy*eye[1]+yz*eye[2]),
        -(zx*eye[0]+zy*eye[1]+zz*eye[2]), 1
      ]);
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    }

    let rafId = 0;
    let lastTime = 0;

    function stopLoop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastTime = 0;
    }

    function startLoop() {
      if (rafId || phase === 'done' || phase === 'standby') return;
      lastTime = 0;
      rafId = requestAnimationFrame(render);
    }

    function render(now) {
      rafId = 0;
      if (phase === 'done' || phase === 'standby') return;

      const dt = lastTime > 0 ? Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000)) : 0.016;
      lastTime = now;
      resize();

      if (isDrawing) {
        const t = Math.min(1, Math.max(0, (now - drawStartTime) / DRAW_DURATION));
        drawProgress = (1 - Math.pow(1 - t, 2.3)) * 1.12;
        if (t >= 1) {
          isDrawing = false;
          drawProgress = 1.15;
          if (phase === 'drawing') {
            phase = 'idle';
            if (onDrawCompleteCb) onDrawCompleteCb();
          }
        }
      }

      const mEase = 1 - Math.exp(-5.5 * dt);
      smoothMX += (mouseX - smoothMX) * mEase;
      smoothMY += (mouseY - smoothMY) * mEase;

      const m = models[activeModelId] || models['canon-a1'];
      const dtgt = m.defaultTarget;
      let rearGlow = 0;
      let lineOpacity = 1.0;

      if (phase === 'drawing' || phase === 'idle') {
        cam.tAz = -24 + smoothMX * 28;
        cam.tEl = 15 - smoothMY * 14;
        cam.tDist = canvas.clientWidth < 680 ? 7.6 : 6.35;
        cam.tTx = dtgt[0];
        cam.tTy = dtgt[1] + Math.sin(now * 0.0014) * 0.045;
        cam.tTz = dtgt[2];
      } else if (phase === 'flipping') {
        const vf = m.vfTarget;
        cam.tEl = 4;
        cam.tDist = canvas.clientWidth < 680 ? 5.4 : 4.25;
        cam.tTx = vf[0];
        cam.tTy = vf[1];
        cam.tTz = vf[2];
        rearGlow = Math.min(1, (now - phaseStart) / 900);
      } else if (phase === 'zooming') {
        const vf = m.vfTarget;
        cam.tEl = 0;
        cam.tDist = 0.40;
        cam.tTx = vf[0];
        cam.tTy = vf[1];
        cam.tTz = vf[2];
        rearGlow = 1.0;
        const zt = Math.min(1, (now - phaseStart) / 950);
        lineOpacity = Math.max(0, 1 - Math.max(0, (zt - 0.55) / 0.45));
      } else if (phase === 'done') {
        lineOpacity = 0;
      }

      const ease = 1 - Math.exp(-(phase === 'zooming' ? 4.6 : phase === 'flipping' ? 5.0 : 6.2) * dt);
      cam.az += (cam.tAz - cam.az) * ease;
      cam.el += (cam.tEl - cam.el) * ease;
      cam.dist += (cam.tDist - cam.dist) * ease;
      cam.tx += (cam.tTx - cam.tx) * ease;
      cam.ty += (cam.tTy - cam.ty) * ease;
      cam.tz += (cam.tTz - cam.tz) * ease;

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (lineOpacity <= 0.005 || phase === 'done') {
        lastTime = 0;
        return;
      }

      const azRad = (cam.az * Math.PI) / 180;
      const elRad = (cam.el * Math.PI) / 180;
      const cEl = Math.cos(elRad);
      const eye = [
        cam.tx + cam.dist * cEl * Math.sin(azRad),
        cam.ty + cam.dist * Math.sin(elRad),
        cam.tz + cam.dist * cEl * Math.cos(azRad)
      ];

      const proj = mat4Perspective((33 * Math.PI) / 180, canvas.width / Math.max(1, canvas.height), 0.05, 50);
      const view = mat4LookAt(eye, [cam.tx, cam.ty, cam.tz], [0, 1, 0]);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);

      // Pass 1: Depth-Only Hidden-Line Occluder (#EAECEB Archival Paper Background)
      gl.useProgram(occProg);
      gl.colorMask(false, false, false, false);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.6, 1.8);
      gl.uniformMatrix4fv(gl.getUniformLocation(occProg, 'uProj'), false, proj);
      gl.uniformMatrix4fv(gl.getUniformLocation(occProg, 'uView'), false, view);
      gl.uniform4f(gl.getUniformLocation(occProg, 'uOccColor'), 0.9176, 0.9255, 0.9216, 1.0);
      const oPos = gl.getAttribLocation(occProg, 'aPos');
      gl.bindBuffer(gl.ARRAY_BUFFER, m.triBuf);
      gl.enableVertexAttribArray(oPos);
      gl.vertexAttribPointer(oPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, m.triCount);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.colorMask(true, true, true, true);

      // Pass 2: 3-Tier Blueprint 3D Engineering Lines
      gl.useProgram(lineProg);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'uProj'), false, proj);
      gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'uView'), false, view);
      gl.uniform1f(gl.getUniformLocation(lineProg, 'uProgress'), drawProgress);
      gl.uniform1f(gl.getUniformLocation(lineProg, 'uOpacity'), lineOpacity);
      gl.uniform1f(gl.getUniformLocation(lineProg, 'uRearGlow'), rearGlow);

      const lPos = gl.getAttribLocation(lineProg, 'aPos');
      gl.bindBuffer(gl.ARRAY_BUFFER, m.lPosBuf);
      gl.enableVertexAttribArray(lPos);
      gl.vertexAttribPointer(lPos, 3, gl.FLOAT, false, 0, 0);

      const lOrd = gl.getAttribLocation(lineProg, 'aOrder');
      gl.bindBuffer(gl.ARRAY_BUFFER, m.lOrdBuf);
      gl.enableVertexAttribArray(lOrd);
      gl.vertexAttribPointer(lOrd, 1, gl.FLOAT, false, 0, 0);

      const lTier = gl.getAttribLocation(lineProg, 'aTier');
      gl.bindBuffer(gl.ARRAY_BUFFER, m.lTierBuf);
      gl.enableVertexAttribArray(lTier);
      gl.vertexAttribPointer(lTier, 1, gl.FLOAT, false, 0, 0);

      gl.drawArrays(gl.LINES, 0, m.lineCount);
      gl.disable(gl.BLEND);

      if (phase !== 'done' && phase !== 'standby') {
        rafId = requestAnimationFrame(render);
      }
    }

    if (autoStart) {
      startLoop();
    } else {
      resize();
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }

    return {
      setCamera(id) {
        if (!models[id]) return;
        activeModelId = id;
        this.replayDraw();
      },
      setMouse(nx, ny) {
        mouseX = nx;
        mouseY = ny;
      },
      replayDraw() {
        const m = models[activeModelId] || models['canon-a1'];
        if (isReducedMotion()) {
          stopLoop();
          phase = 'idle';
          isDrawing = false;
          drawProgress = 1.15;
          cam.az = -24;
          cam.el = 15;
          cam.dist = canvas.clientWidth < 680 ? 7.6 : 6.35;
          cam.tx = m.defaultTarget[0];
          cam.ty = m.defaultTarget[1];
          cam.tz = m.defaultTarget[2];
          cam.tAz = -24;
          cam.tEl = 15;
          cam.tDist = cam.dist;
          cam.tTx = cam.tx;
          cam.tTy = cam.ty;
          cam.tTz = cam.tz;
          render(performance.now());
          stopLoop();
          if (onDrawCompleteCb) onDrawCompleteCb();
          return;
        }
        phase = 'drawing';
        isDrawing = true;
        drawProgress = 0;
        drawStartTime = performance.now();
        cam.az = -44;
        cam.el = 24;
        cam.dist = canvas.clientWidth < 680 ? 8.0 : 7.0;
        cam.tx = m.defaultTarget[0];
        cam.ty = m.defaultTarget[1];
        cam.tz = m.defaultTarget[2];
        cam.tAz = -24;
        cam.tEl = 15;
        startLoop();
      },
      startFlipToRear() {
        isDrawing = false;
        drawProgress = 1.15;
        phase = 'flipping';
        phaseStart = performance.now();
        // Smooth shortest 180° arc to rear viewfinder
        cam.tAz = cam.az >= 0 ? 180 : -180;
        startLoop();
      },
      startZoomIntoViewfinder() {
        phase = 'zooming';
        phaseStart = performance.now();
        startLoop();
      },
      setDone() {
        const wasDone = phase === 'done';
        phase = 'done';
        stopLoop();
        if (!wasDone && gl && (!gl.isContextLost || !gl.isContextLost())) {
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        }
      },
      onDrawComplete(cb) {
        onDrawCompleteCb = cb;
      }
    };
  }

  global.createBlueprint3DEngine = createBlueprint3DEngine;
})(window);
