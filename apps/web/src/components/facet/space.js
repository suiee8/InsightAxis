import { FacetCrystal } from "./crystal.js";

export function createFacetSpace({
  stars,
  ink,
  main,
  motionEnabled,
  subscribeMotion,
}) {
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  function random(seed) {
    return () => {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const lifecycle = new AbortController();
  const signal = lifecycle.signal;
  let motion = motionEnabled();
  let px = 0,
    py = 0,
    scroll = window.scrollY;
  const icons = {
    grid: "M3 3.5h6.5V10H3z M14.5 3.5H21V10h-6.5z M3 14h6.5v6.5H3z M14.5 14H21v6.5h-6.5z",
    atlas: "M3.3 12 12 2.8l8.7 9.2-8.7 9.2z M7.6 12 12 6.8l4.4 5.2-4.4 5.2z",
    star: "M12 1.5l2.4 7.9 7.9 2.6-7.9 2.5-2.4 8-2.5-8L1.6 12l7.9-2.6z",
    bookmark:
      "M6.5 3.6h11a.7.7 0 0 1 .7.7V21L12 17.1 5.8 21V4.3a.7.7 0 0 1 .7-.7z",
    saved:
      "M6.5 3.6h11a.7.7 0 0 1 .7.7V21L12 17.1 5.8 21V4.3a.7.7 0 0 1 .7-.7z",
    download: "M12 2.9v12.3m-4.6-4.3 4.6 4.6 4.6-4.6 M4.3 16v4.1h15.4V16",
    cube: "M12 2.4 21 7.6v9L12 22l-9-5.4v-9z M3.5 7.8l8.5 5.1 8.5-5.1 M12 13v8.5",
    plus: "M5 12h14 M12 5v14",
    minus: "M5 12h14",
    reset: "M4.5 9.2A8 8 0 1 1 4.9 16 M3.8 4v5.8h5.8",
    list: "M9 5.5h11 M9 12h11 M9 18.5h11 M3.5 5.5h1 M3.5 12h1 M3.5 18.5h1",
    wire: "M12 2.5 21.3 12 12 21.5 2.7 12z M12 2.5 8 12l4 9.5L16 12z M2.7 12h18.6",
  };
  function drawIcons(root = document) {
    const nodes = root.matches?.("[data-facet-icon]")
      ? [root]
      : root.querySelectorAll("[data-facet-icon]");
    for (const el of nodes) {
      const name = el.dataset.facetIcon,
        path = icons[name];
      if (!path) continue;
      const box = el.getBoundingClientRect(),
        dpr = Math.min(window.devicePixelRatio || 1, 3);
      if (!box.width || !box.height) continue;
      el.width = Math.ceil(box.width * dpr);
      el.height = Math.ceil(box.height * dpr);
      const c = el.getContext("2d"),
        s = Math.min(el.width, el.height) / 24;
      if (!c) continue;
      c.setTransform(
        s,
        0,
        0,
        s,
        (el.width - 24 * s) / 2,
        (el.height - 24 * s) / 2,
      );
      c.fillStyle = c.strokeStyle = getComputedStyle(el).color;
      c.lineWidth = 1.5;
      c.lineJoin = "round";
      c.lineCap = "round";
      if (["facet", "star", "saved"].includes(name))
        c.fill(new Path2D(path), "evenodd");
      else c.stroke(new Path2D(path));
    }
  }
  const sc = stars.getContext("2d"),
    ic = ink.getContext("2d");
  if (!sc || !ic) return () => {};
  const watched = new WeakSet();
  let width = 0,
    height = 0,
    starset = [],
    density = 1,
    starTime = 0,
    smoothX = 0,
    smoothY = 0;
  let starDirty = true,
    frame = 0,
    lastBackground = 0,
    lastTime = 0;
  let fragments = [],
    observer = null,
    group = 0,
    stage = null;
  function fitCanvas(canvas, ctx, w, h, dpr) {
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function resize() {
    width = document.documentElement.clientWidth;
    height = window.innerHeight;
    density = Math.min(devicePixelRatio || 1, 1.7);
    fitCanvas(stars, sc, width, height, density);
    fitCanvas(ink, ic, width, height, density);
    const rand = random(4871),
      n = Math.min(305, Math.max(75, Math.round((width * height) / 4500)));
    starset = Array.from({ length: n }, (_, i) => ({
      x: rand(),
      y: rand(),
      z: 0.15 + rand() * 0.87,
      r: 0.41 + rand() ** 2.4 * 0.85,
      a: 0.18 + rand() ** 1.65 * 0.7,
      phase: rand() * 6.28,
      flare: i % 41 === 9,
    }));
    starDirty = true;
    stage?.resize();
    drawIcons();
    requestFrame();
  }
  function sparkle(ctx, x, y, r, a) {
    ctx.fillStyle = "rgba(255,255,255," + a + ")";
    ctx.beginPath();
    ctx.moveTo(x, y - r * 3.0);
    ctx.quadraticCurveTo(x + r * 0.13, y - r * 0.18, x + r * 2.2, y);
    ctx.quadraticCurveTo(x + r * 0.15, y + r * 0.15, x, y + r * 3.0);
    ctx.quadraticCurveTo(x - r * 0.14, y + r * 0.15, x - r * 2.2, y);
    ctx.quadraticCurveTo(x - r * 0.18, y - r * 0.15, x, y - r * 3.0);
    ctx.fill();
  }
  function drawStars() {
    sc.clearRect(0, 0, width, height);
    for (const p of starset) {
      const x =
        ((((p.x * (width + 40) -
          smoothX * p.z * 12 +
          starTime * 0.38 * p.z +
          40) %
          (width + 40)) +
          (width + 40)) %
          (width + 40)) -
        20;
      const y =
        ((((p.y * (height + 40) -
          smoothY * p.z * 8 -
          scroll * p.z * 0.104 +
          20) %
          (height + 40)) +
          (height + 40)) %
          (height + 40)) -
        20;
      const alpha = p.a * (0.84 + 0.16 * Math.sin(starTime * 0.27 + p.phase));
      if (p.flare) sparkle(sc, x, y, Math.max(0.72, p.r) * 1.4, alpha * 0.87);
      else {
        sc.fillStyle = "rgba(255,255,255," + alpha + ")";
        sc.beginPath();
        sc.arc(x, y, p.r, 0, Math.PI * 2);
        sc.fill();
      }
    }
  }
  function imageTargets(img, rect, n, rand) {
    if (!img?.complete || !img.naturalWidth || rect.height < 2) return [];
    const sm = document.createElement("canvas");
    sm.width = 54;
    sm.height = 54;
    const c = sm.getContext("2d", { willReadFrequently: true });
    c.drawImage(img, 0, 0, 54, 54);
    let data;
    try {
      data = c.getImageData(0, 0, 54, 54).data;
    } catch {
      return [];
    }
    const side = Math.min(rect.width, rect.height),
      left = rect.left + (rect.width - side) / 2,
      top = rect.top + (rect.height - side) / 2;
    const hits = [];
    for (let j = 0; j < n * 16 && hits.length < n; j++) {
      const x = (rand() * 54) | 0,
        y = (rand() * 54) | 0,
        k = (y * 54 + x) * 4;
      if (data[k + 3] > 120 && data[k] > 18 && rand() < 0.27 + data[k] / 255) {
        hits.push([
          left + (side * (x + 0.5)) / 54,
          top + (side * (y + 0.5)) / 54,
        ]);
      }
    }
    return hits;
  }
  function typeTargets(el, n, rand) {
    const r = el.getBoundingClientRect(),
      s = getComputedStyle(el);
    if (!r.width || !r.height) return [];
    const mask = document.createElement("canvas"),
      scale = 0.38;
    mask.width = Math.ceil(r.width * scale) + 3;
    mask.height = Math.ceil(r.height * scale) + 3;
    const c = mask.getContext("2d", { willReadFrequently: true });
    c.scale(scale, scale);
    c.font = [s.fontStyle, s.fontWeight, s.fontSize, s.fontFamily].join(" ");
    if ("letterSpacing" in c)
      c.letterSpacing = s.letterSpacing === "normal" ? "0px" : s.letterSpacing;
    c.textBaseline = "alphabetic";
    const txt = el.textContent.trim(),
      m = c.measureText(txt);
    const y =
      (r.height + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    c.fillText(txt, 0, y);
    const b = c.getImageData(0, 0, mask.width, mask.height).data,
      out = [];
    for (let j = 0; j < n * 26 && out.length < n; j++) {
      const x = (rand() * mask.width) | 0,
        y = (rand() * mask.height) | 0;
      if (b[(y * mask.width + x) * 4 + 3] > 65)
        out.push([r.left + x / scale, r.top + y / scale]);
    }
    return out;
  }
  function addFragments(el, order, now) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 3) return;
    const rand = random(2000 + group * 83 + order * 117 + Math.round(r.left));
    const small = width < 600,
      type = el.dataset.build;
    let points = [];
    if (type === "title") {
      const parts = el.querySelectorAll("[data-sample]");
      for (const part of parts)
        points.push(...typeTargets(part, small ? 48 : 83, rand));
    } else if (type === "stage") {
      const img = el.querySelector(".facet-poster");
      if (img)
        points = imageTargets(
          img,
          img.getBoundingClientRect(),
          small ? 65 : 115,
          rand,
        );
      if (!points.length) {
        for (let j = 0; j < 65; j++) {
          const y = rand(),
            bias = 1 - Math.abs(2 * y - 1);
          points.push([
            r.left + r.width * (0.5 + (rand() - 0.5) * bias * 0.5),
            r.top + r.height * (0.1 + y * 0.78),
          ]);
        }
      }
    } else {
      const n = type === "card" ? (small ? 28 : 48) : 25;
      for (let j = 0; j < n; j++) {
        const t = rand();
        const u = rand();
        points.push(
          t < 0.45
            ? [r.left + r.width * u, r.top]
            : t < 0.78
              ? [r.left + r.width * u, r.bottom]
              : [t < 0.89 ? r.left : r.right, r.top + r.height * u],
        );
      }
      const img = el.querySelector("img");
      if (type === "card" && img)
        points.push(
          ...imageTargets(img, img.getBoundingClientRect(), 20, rand),
        );
    }
    const delay = Math.min(order, 4) * 42;
    let k = 0;
    for (const [x, y] of points) {
      if (x < -8 || x > width + 8 || y < -8 || y > height + 8) continue;
      const z = (rand() - 0.17) * 440,
        angle = rand() * Math.PI * 2;
      const spread = (small ? 50 : 75) + rand() * (small ? 150 : 260);
      const originX =
        (x - width / 2 + Math.cos(angle) * spread) * (1 - z / 800);
      const originY =
        (y - height / 2 + Math.sin(angle) * spread * 0.6 + 42) * (1 - z / 800);
      fragments.push({
        x: x - width / 2,
        y: y - height / 2,
        ox: originX,
        oy: originY,
        z,
        start: now + delay + rand() * 92,
        duration: 540 + rand() * 240,
        spin: angle,
        twist: rand() * 4 - 2,
        size: 0.62 + rand() ** 1.7 * 2.55,
        alpha: 0.34 + rand() * 0.58,
        bright: k++ % 9 === 0,
      });
    }
    el.style.setProperty("--delay", delay + 65 + "ms");
    el.classList.add("assembling");
    const settle = (event) => {
      if (event.target !== el || event.animationName !== "facet-settle") return;
      el.classList.remove("assembling");
      el.removeEventListener("animationend", settle);
      el.removeEventListener("animationcancel", settle);
    };
    el.addEventListener("animationend", settle, { signal });
    el.addEventListener("animationcancel", settle, { signal });
  }
  function drawAssembly(t) {
    ic.clearRect(0, 0, width, height);
    fragments = fragments.filter((p) => t < p.start + p.duration + 115);
    for (const p of fragments) {
      const q = (t - p.start) / p.duration;
      if (q < 0) continue;
      const progress = clamp(q, 0, 1),
        rem = (1 - progress) ** 2.35,
        z = p.z * rem,
        scale = 800 / (800 - z);
      const x = width / 2 + (p.x + (p.ox - p.x) * rem) * scale;
      const y = height / 2 + (p.y + (p.oy - p.y) * rem) * scale;
      const fade =
        Math.min(1, progress * 8) * clamp(1 - (q - 0.79) / 0.34, 0, 1);
      if (fade <= 0) continue;
      const a = p.spin + p.twist * rem,
        s = p.size * scale * (0.7 + rem * 1.35),
        co = Math.cos(a),
        si = Math.sin(a);
      const ax = co * s,
        ay = si * s,
        bx = -si * s * 0.42,
        by = co * s * 0.42;
      ic.fillStyle = "rgba(255,255,255," + p.alpha * fade + ")";
      ic.beginPath();
      ic.moveTo(x + ax, y + ay);
      ic.lineTo(x + bx, y + by);
      ic.lineTo(x - ax * 1.4, y - ay * 1.4);
      ic.closePath();
      ic.fill();
      if (p.bright) {
        ic.fillStyle = "rgba(255,255,255," + p.alpha * fade * 0.4 + ")";
        ic.beginPath();
        ic.moveTo(x + ax, y + ay);
        ic.lineTo(x - bx, y - by);
        ic.lineTo(x - ax * 1.4, y - ay * 1.4);
        ic.closePath();
        ic.fill();
      }
    }
  }
  const pending = new Set();
  let assemblyEnabled = true;
  let currentPath = window.location.pathname;
  let currentPageRoot = main.firstElementChild;
  function watchSections() {
    if (!motion || !assemblyEnabled) return;
    for (const el of pending) {
      if (main.contains(el)) continue;
      observer?.unobserve(el);
      pending.delete(el);
    }
    const now = performance.now();
    let order = 0;
    for (const el of main.querySelectorAll("[data-build]")) {
      if (watched.has(el) || el.closest("[hidden]")) continue;
      watched.add(el);
      const r = el.getBoundingClientRect();
      if (r.bottom > 0 && r.top < height - 10) {
        addFragments(el, order++, now);
      } else if (observer) {
        pending.add(el);
        observer.observe(el);
      }
    }
    requestFrame();
  }

  if ("IntersectionObserver" in window) {
    observer = new IntersectionObserver(
      (entries) => {
        let order = 0;
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting) continue;
          observer.unobserve(target);
          pending.delete(target);
          if (motion && assemblyEnabled && main.contains(target))
            addFragments(target, order++, performance.now());
        }
        requestFrame();
      },
      { threshold: 0.08 },
    );
  }
  function drawOrbits(canvas, w, h, yaw, variant) {
    const ctx = canvas.getContext("2d"),
      dpi = Math.min(devicePixelRatio || 1, 1.7);
    const pixelWidth = Math.max(1, Math.round(w * dpi));
    const pixelHeight = Math.max(1, Math.round(h * dpi));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight)
      fitCanvas(canvas, ctx, w, h, dpi);
    ctx.setTransform(dpi, 0, 0, dpi, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cx = w * 0.5,
      cy = h * 0.53,
      size = Math.min(w * 0.47, h * 0.78);
    const rings = [
      {
        rx: size,
        ry: size * 0.255,
        a: -0.235 + 0.04 * Math.sin(yaw),
        alpha: 0.2,
        start: 0,
        end: Math.PI * 2,
      },
      {
        rx: size * 0.9,
        ry: size * 0.344,
        a: -0.33,
        alpha: 0.13,
        start: Math.PI * 0.99,
        end: Math.PI * 1.85,
        dash: [1.0, 5.3],
      },
      {
        rx: size * 0.72,
        ry: size * 0.24,
        a: 0.62 + 0.035 * variant,
        alpha: 0.085,
        start: Math.PI * 1.06,
        end: Math.PI * 2.03,
      },
    ];
    rings.forEach((r) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(r.a);
      ctx.lineWidth = 0.72;
      ctx.strokeStyle = "rgba(255,255,255," + r.alpha + ")";
      ctx.setLineDash(r.dash || []);
      ctx.beginPath();
      ctx.ellipse(0, 0, r.rx, r.ry, 0, r.start, r.end);
      ctx.stroke();
      ctx.restore();
    });
    for (const [a, rad] of [
      [3.49, 1.55],
      [6.03, 1.25],
      [2.48, 0.8],
    ]) {
      const r = rings[0],
        x = r.rx * Math.cos(a),
        y = r.ry * Math.sin(a);
      const sx = cx + x * Math.cos(r.a) - y * Math.sin(r.a),
        sy = cy + x * Math.sin(r.a) + y * Math.cos(r.a);
      ctx.fillStyle = "rgba(255,255,255,.73)";
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    const tick = (x, y, k) => {
      ctx.beginPath();
      ctx.moveTo(x - k, y);
      ctx.lineTo(x + k, y);
      ctx.moveTo(x, y - k);
      ctx.lineTo(x, y + k);
      ctx.stroke();
    };
    ctx.strokeStyle = "rgba(255,255,255,.31)";
    ctx.lineWidth = 0.65;
    tick(w * 0.1, h * 0.28, 2.6);
    tick(w * 0.91, h * 0.67, 2.3);
    sparkle(ctx, w * 0.77, h * 0.16, 1.06, 0.47);
  }

  const surfaces = new Map();
  let liveCanvas = null,
    renderer = null,
    accelerated = false,
    lost = false;
  function prepareRenderer() {
    if (liveCanvas) return;
    liveCanvas = document.createElement("canvas");
    liveCanvas.className = "facet-crystal-canvas";
    liveCanvas.setAttribute("aria-hidden", "true");
    try {
      renderer = FacetCrystal.gpu(liveCanvas);
      accelerated = !!renderer;
    } catch {
      renderer = null;
    }
    if (renderer) {
      liveCanvas.addEventListener(
        "webglcontextlost",
        (event) => {
          event.preventDefault();
          lost = true;
          if (stage) {
            stage.el
              .querySelector(".facet-poster")
              .classList.remove("replaced");
            liveCanvas.classList.remove("ready");
          }
          liveCanvas?.remove();
          liveCanvas = null;
          renderer = null;
          accelerated = false;
          if (stage) stage.resize();
        },
        { once: true },
      );
    } else {
      liveCanvas = document.createElement("canvas");
      liveCanvas.className = "facet-crystal-canvas";
      liveCanvas.setAttribute("aria-hidden", "true");
      renderer = FacetCrystal.software(liveCanvas);
    }
  }
  function mountStage(el, index) {
    stage?.destroy();
    stage = null;
    if (!el || !Number.isInteger(index) || !FacetCrystal.angles[index]) return;
    const surf = el.querySelector(".facet-space-window"),
      poster = el.querySelector(".facet-poster"),
      orbit = el.querySelector(".facet-orbits");
    const base = FacetCrystal.angles[index],
      pieces = FacetCrystal.pieces(index);
    let yaw = base[0],
      pitch = base[1],
      zoom = 1,
      wire = false,
      held = null,
      manual = false,
      requested = true,
      visible = true;
    let last = 0,
      age = 0,
      w = 1,
      h = 1,
      ratio = 1,
      oldY = 0,
      oldX = 0,
      orientation = null,
      surface = null,
      orbitYaw = Infinity;
    let driftX = Infinity,
      driftY = Infinity;
    const listeners = new AbortController(),
      opts = { signal: listeners.signal };
    function attach() {
      if (!liveCanvas || !surf.contains(liveCanvas)) {
        if (lost && !liveCanvas) {
          liveCanvas = document.createElement("canvas");
          liveCanvas.className = "facet-crystal-canvas";
          liveCanvas.setAttribute("aria-hidden", "true");
          renderer = FacetCrystal.software(liveCanvas);
          accelerated = false;
        } else prepareRenderer();
        if (!accelerated && !surfaces.has(index)) {
          const img = new Image();
          img.onload = () => {
            stage?.refresh();
          };
          img.src =
            "/facet/surface-" + String(index + 1).padStart(2, "0") + ".webp";
          surfaces.set(index, img);
        }
        surface = surfaces.get(index);
        if (liveCanvas.parentElement !== surf) surf.append(liveCanvas);
        liveCanvas.classList.remove("ready");
      }
    }
    function sizeCrystal() {
      attach();
      const pixelWidth = Math.max(1, Math.round(w * ratio));
      const pixelHeight = Math.max(1, Math.round(h * ratio));
      if (liveCanvas.width !== pixelWidth) liveCanvas.width = pixelWidth;
      if (liveCanvas.height !== pixelHeight) liveCanvas.height = pixelHeight;
    }
    function measure() {
      const r = surf.getBoundingClientRect();
      w = Math.max(1, r.width);
      h = Math.max(1, r.height);
      ratio = Math.min(
        devicePixelRatio || 1,
        1.65,
        Math.sqrt(430000 / (w * h)),
      );
      drawOrbits(orbit, w, h, yaw, index);
      orbitYaw = yaw;
      requested = true;
      requestFrame();
    }
    function updateControls() {
      el.querySelectorAll("[data-mode]").forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          String((b.dataset.mode === "wire") === wire),
        ),
      );
      el.querySelectorAll("[data-zoom]").forEach((b) => {
        b.disabled = Number(b.dataset.zoom) > 0 ? zoom >= 1.5 : zoom <= 0.76;
      });
    }
    function action() {
      manual = true;
      requested = true;
      requestFrame();
    }
    function changeZoom(d) {
      zoom = clamp(Math.round((zoom + d) * 100) / 100, 0.76, 1.5);
      action();
      updateControls();
    }
    surf.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button !== 0 || held !== null) return;
        held = e.pointerId;
        oldX = e.clientX;
        oldY = e.clientY;
        orientation = e.pointerType === "touch" ? null : "rotate";
        surf.setPointerCapture?.(held);
        if (e.pointerType === "mouse") surf.focus({ preventScroll: true });
        surf.classList.add("dragging");
      },
      opts,
    );
    surf.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerId !== held) return;
        const dx = e.clientX - oldX,
          dy = e.clientY - oldY;
        if (!orientation && Math.abs(dx) + Math.abs(dy) > 4)
          orientation = Math.abs(dx) > Math.abs(dy) * 0.7 ? "rotate" : "scroll";
        if (orientation === "rotate") {
          yaw += dx * 0.009;
          pitch = clamp(pitch + dy * 0.008, -1.4, 1.4);
          oldX = e.clientX;
          oldY = e.clientY;
          action();
        }
      },
      opts,
    );
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"])
      surf.addEventListener(
        ev,
        (e) => {
          if (held === e.pointerId) {
            held = null;
            surf.classList.remove("dragging");
          }
        },
        opts,
      );
    surf.addEventListener(
      "keydown",
      (e) => {
        const step = 0.14;
        if (e.key === "ArrowLeft") yaw -= step;
        else if (e.key === "ArrowRight") yaw += step;
        else if (e.key === "ArrowUp") pitch = clamp(pitch - step, -1.4, 1.4);
        else if (e.key === "ArrowDown") pitch = clamp(pitch + step, -1.4, 1.4);
        else if (e.key === "Home") {
          reset();
          e.preventDefault();
          return;
        } else if (
          el.querySelector(".facet-toolbar") &&
          ["+", "=", "-"].includes(e.key)
        ) {
          changeZoom(e.key === "-" ? -0.15 : 0.15);
          e.preventDefault();
          return;
        } else return;
        e.preventDefault();
        action();
      },
      opts,
    );
    function reset() {
      yaw = base[0];
      pitch = base[1];
      manual = false;
      age = 0;
      zoom = 1;
      requested = true;
      updateControls();
      requestFrame();
    }
    el.addEventListener(
      "click",
      (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        if (b.hasAttribute("data-mode")) {
          wire = b.dataset.mode === "wire";
          requested = true;
          updateControls();
          requestFrame();
        }
        if (b.dataset.zoom) changeZoom(Number(b.dataset.zoom));
        if (b.hasAttribute("data-reset")) reset();
      },
      opts,
    );
    const ro = new ResizeObserver(measure);
    ro.observe(surf);
    const vi =
      "IntersectionObserver" in window
        ? new IntersectionObserver((e) => {
            visible = e[0].isIntersecting;
            requested = true;
            requestFrame();
          })
        : null;
    vi?.observe(surf);
    stage = {
      el,
      index,
      resize: measure,
      refresh: () => {
        requested = true;
        requestFrame();
      },
      destroy() {
        listeners.abort();
        ro.disconnect();
        vi?.disconnect();
        liveCanvas?.remove();
        liveCanvas?.classList.remove("ready");
      },
      draw(t, dt) {
        if (!visible) return;
        const dx = motion ? smoothX * 5.8 + Math.sin(starTime * 0.28) * 1.4 : 0;
        const dy = motion ? smoothY * 4.6 + Math.sin(starTime * 0.43) * 2.1 : 0;
        if (Math.abs(dx - driftX) > 0.09 || Math.abs(dy - driftY) > 0.09) {
          driftX = dx;
          driftY = dy;
          el.style.setProperty("--mx", dx.toFixed(2) + "px");
          el.style.setProperty("--my", dy.toFixed(2) + "px");
        }
        if (!renderer && (motion || manual || wire)) sizeCrystal();
        if (!renderer) return;
        const idle = accelerated && motion && !manual && held === null;
        if (!requested && (!idle || t - last < 1000 / 30)) return;
        if (!accelerated && !manual && !wire) {
          poster.classList.remove("replaced");
          liveCanvas.classList.remove("ready");
          requested = false;
          return;
        }
        if (idle) age += Math.min(0.12, (t - last) / 1000 || dt);
        const y = yaw + (idle ? 0.145 * Math.sin(age * 0.24) : 0),
          p = pitch + (idle ? 0.033 * Math.sin(age * 0.31) : 0);
        if (!motion && !manual && !wire) {
          poster.classList.remove("replaced");
          liveCanvas.classList.remove("ready");
          requested = false;
          return;
        }
        sizeCrystal();
        if (Math.abs(y - orbitYaw) > 0.025) {
          drawOrbits(orbit, w, h, y, index);
          orbitYaw = y;
        }
        const rot = FacetCrystal.rotation(y, p);
        renderer(
          pieces,
          rot,
          4.25 * zoom * Math.min(1, w / h),
          wire,
          ratio,
          surface,
        );
        liveCanvas.classList.add("ready");
        poster.classList.add("replaced");
        requested = false;
        last = t;
      },
    };
    updateControls();
    measure();
  }
  function requestFrame() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
  }
  function tick(t) {
    frame = 0;
    const dt = Math.min(0.12, Math.max(0, (t - lastTime) / 1000));
    lastTime = t;
    if (motion) {
      const smoothing = 1 - Math.exp(-dt * 5.7);
      smoothX += (px - smoothX) * smoothing;
      smoothY += (py - smoothY) * smoothing;
      starTime += dt;
    }
    if (starDirty || (motion && t - lastBackground > 1000 / 30)) {
      drawStars();
      lastBackground = t;
      starDirty = false;
    }
    if (fragments.length) drawAssembly(t);
    stage?.draw(t, dt);
    if (motion || fragments.length) requestFrame();
  }
  function reflectMotion() {
    motion = motionEnabled();
    document.documentElement.dataset.motion = motion ? "on" : "off";
    if (!motion) {
      fragments = [];
      ic.clearRect(0, 0, width, height);
      smoothX = 0;
      smoothY = 0;
      main
        .querySelectorAll(".assembling")
        .forEach((el) => el.classList.remove("assembling"));
      main
        .querySelectorAll(".facet-card")
        .forEach((el) => el.style.removeProperty("transform"));
    } else {
      watchSections();
    }
    starDirty = true;
    stage?.refresh();
    requestFrame();
  }
  const unsubscribe = subscribeMotion(reflectMotion);
  window.addEventListener(
    "pointermove",
    (e) => {
      if (!motion || e.pointerType === "touch") return;
      px = (e.clientX / window.innerWidth) * 2 - 1;
      py = (e.clientY / window.innerHeight) * 2 - 1;
      const card = e.target.closest?.(".facet-card");
      if (!card) return;
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      card.style.transform =
        "rotateX(" + -y * 3.4 + "deg) rotateY(" + x * 4.6 + "deg)";
    },
    { passive: true, signal },
  );
  document.addEventListener(
    "pointerout",
    (e) => {
      const card = e.target.closest?.(".facet-card");
      if (
        card &&
        !(e.relatedTarget instanceof Node && card.contains(e.relatedTarget))
      )
        card.style.removeProperty("transform");
    },
    { signal },
  );
  window.addEventListener(
    "scroll",
    () => {
      if (!motion) return;
      scroll = window.scrollY;
      requestFrame();
    },
    { passive: true, signal },
  );
  window.addEventListener("resize", resize, { passive: true, signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) {
        cancelAnimationFrame(frame);
        frame = 0;
      } else {
        lastTime = performance.now();
        requestFrame();
      }
    },
    { signal },
  );

  let syncFrame = 0;
  function sync() {
    syncFrame = 0;
    const path = window.location.pathname;
    const pageRoot = main.firstElementChild;
    if (path !== currentPath || (currentPageRoot && pageRoot !== currentPageRoot)) {
      currentPath = path;
      currentPageRoot = pageRoot;
      assemblyEnabled = false;
      fragments = [];
      ic.clearRect(0, 0, width, height);
      for (const el of pending) observer?.unobserve(el);
      pending.clear();
      main.querySelectorAll(".assembling").forEach((el) => el.classList.remove("assembling"));
    }
    const el = main.querySelector("[data-facet-stage]");
    const index = Number(el?.dataset.facetStage);
    if (el !== (stage?.el ?? null) || (el && index !== stage?.index)) {
      group++;
      fragments = [];
      ic.clearRect(0, 0, width, height);
      mountStage(el, index);
    }
    drawIcons();
    watchSections();
  }
  const sceneElements = "[data-build], [data-facet-icon], [data-facet-stage]";
  const hasSceneElement = (node) =>
    node instanceof Element &&
    (node.matches(sceneElements) || node.querySelector(sceneElements));
  const changes = new MutationObserver((records) => {
    const relevant = records.some(
      ({ type, target, addedNodes, removedNodes }) =>
        type === "attributes"
          ? hasSceneElement(target)
          : [...addedNodes, ...removedNodes].some(hasSceneElement),
    );
    if (relevant && !syncFrame) syncFrame = requestAnimationFrame(sync);
  });
  changes.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-facet-icon", "data-facet-stage", "hidden"],
  });
  resize();
  sync();
  reflectMotion();
  if (document.fonts)
    void document.fonts.ready.then(() => {
      if (!signal.aborted) drawIcons();
    });

  return () => {
    lifecycle.abort();
    unsubscribe();
    changes.disconnect();
    observer?.disconnect();
    stage?.destroy();
    cancelAnimationFrame(frame);
    cancelAnimationFrame(syncFrame);
    sc.clearRect(0, 0, width, height);
    ic.clearRect(0, 0, width, height);
  };
}
