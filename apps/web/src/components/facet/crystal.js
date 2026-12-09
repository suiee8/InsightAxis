import { FACET_MODELS } from "./forms.js";

/* Facet's renderer works with convex pieces. The surface ray follows two
   internal facets before it samples the same monochrome studio as the exterior. */
export const FacetCrystal = (() => {
  const vertex = `
    attribute vec3 aPosition, aNormal, aBary, aSharp;
    uniform mat3 uRotation;
    uniform float uAspect, uZoom;
    varying vec3 vP, vN, vBary, vSharp;
    void main() {
      vP = aPosition; vN = aNormal; vBary = aBary; vSharp = aSharp;
      vec3 p = uRotation * aPosition;
      float w = 6.0 - p.z;
      gl_Position = vec4(p.x * uZoom / uAspect, p.y * uZoom, w - 1.8, w);
    }`;
  const fragment = `
    #ifdef GL_ES
    #extension GL_OES_standard_derivatives : enable
    precision highp float;
    #endif
    varying vec3 vP, vN, vBary, vSharp;
    uniform mat3 uRotation;
    uniform vec4 uPlanes[80];
    uniform vec3 uEye;
    uniform int uCount;
    uniform float uSeed, uWire, uPixel;
    float softbox(vec3 d, vec3 c, vec3 right, vec2 size, float blur) {
      float facing = dot(d,c);
      if (facing < .035) return 0.0;
      vec2 uv = vec2(dot(d,right),dot(d,cross(c,right))) / facing;
      vec2 edge = abs(uv) - size;
      return (1.0 - smoothstep(-blur,blur,max(edge.x,edge.y))) *
             (.81 + .19 * clamp(uv.y / size.y, -1.0,1.0));
    }
    float studio(vec3 d) {
      d=normalize(d);
      vec3 c1=normalize(vec3(-.89,.52,.48));
      vec3 c2=normalize(vec3(.72,.70,-.40));
      vec3 c3=normalize(vec3(.91,-.23,.61));
      vec3 c4=normalize(vec3(-.42,-.63,-.84));
      vec3 c5=normalize(vec3(-.09,.97,-.12));
      float s=.010 + .055 * pow(max(0.0,d.y), 1.2) + .012 * max(d.x,0.0);
      s+=softbox(d,c1,normalize(vec3(c1.z,0.0,-c1.x)),vec2(.47,.99),.105)*1.55;
      s+=softbox(d,c2,normalize(vec3(c2.z,0.0,-c2.x)),vec2(.32,.91),.065)*1.63;
      s+=softbox(d,c3,normalize(vec3(c3.z,0.0,-c3.x)),vec2(.075,1.20),.028)*1.92;
      s+=softbox(d,c4,normalize(vec3(c4.z,0.0,-c4.x)),vec2(.38,.55),.09)*.82;
      s+=softbox(d,c5,normalize(vec3(c5.z,0.0,-c5.x)),vec2(.87,.50),.12)*.64;
      return s;
    }
    vec4 nextFace(vec3 p, vec3 d) {
      float t=1000.0; vec3 n=vec3(0.,1.,0.);
      for(int i=0;i<80;i++){
        if(i>=uCount) break;
        vec4 plane=uPlanes[i];
        float den=dot(d,plane.xyz);
        if(den>.00015) {
          float q=-(dot(p,plane.xyz)+plane.w)/den;
          if(q>.00002 && q<t){t=q;n=plane.xyz;}
        }
      }
      return vec4(n,min(t,4.0));
    }
    float hash(vec3 p) {
      p=fract(p*.31831+vec3(.11,.27,.39)); p*=17.0;
      return fract(p.x*p.y*p.z*(p.x+p.y+p.z));
    }
    float noise3(vec3 p) {
      vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
      return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),
                     mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
                 mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),
                     mix(hash(i+vec3(0,1,1)),hash(i+vec3(1)),f.x),f.y),f.z);
    }
    float cleavage(vec3 p, float seed) {
      vec3 q=p+vec3(seed*.28,seed*.13,seed*.22);
      float fault=dot(q,vec3(4.3,2.1,-3.4)) + .24*noise3(q*8.0)+.075*noise3(q*31.0);
      float lens=abs(fract(fault)-.5);
      float line=1.0-smoothstep(.004,.035,lens);
      float patch=smoothstep(.39,.79,noise3(q*7.6)) * smoothstep(.28,.68,noise3(q*2.7));
      float striae=pow(max(0.0,sin(fault*137.0+.7*noise3(q*33.0))),9.0);
      return patch*(line*.32 + striae*.060);
    }
    void main() {
      vec3 N=normalize(vN), I=normalize(vP-uEye);
      vec3 reflectDir=reflect(I,N);
      float facing=clamp(dot(-I,N),0.0,1.0);
      vec3 A=refract(I,N,1.0/1.56), p=vP+A*.00025;
      vec4 hit=nextFace(p,A);
      vec3 B=reflect(A,-hit.xyz), hitP=p+A*hit.w;
      vec3 tail=refract(A,-hit.xyz,1.56);
      float internal=dot(tail,tail);
      vec4 hit2=nextFace(hitP+B*.0003,B);
      vec3 tail2=refract(B,-hit2.xyz,1.56);
      if(dot(tail2,tail2)<.02) tail2=reflect(B,-hit2.xyz);
      if(internal<.02) tail=tail2;
      float through=studio(uRotation*tail);
      float across=studio(uRotation*tail2);
      float refl=studio(uRotation*reflectDir);
      float edgeF=pow(1.0-facing,3.3);
      float dust=noise3(hitP*5.7+uSeed);
      float light=.008+.019*dust+.008*max(0.,(uRotation*N).y);
      light += (.21+.48*edgeF)*refl;
      light += (.38*through+.23*across)*exp(-1.1*hit.w)*(.56+.44*dust);
      light += cleavage(hitP,uSeed)*(.30+.9*max(through,refl));
      light += cleavage(vP*.84,uSeed+4.1)*(.22+.44*refl);
      light += .007*noise3(vP*155.0+uSeed);
      vec3 px=vBary/max(fwidth(vBary),vec3(.00001));
      vec3 rim=(vec3(1.)-smoothstep(vec3(.0),vec3(max(.7,uPixel*.94)),px))*vSharp;
      float edge=max(rim.x,max(rim.y,rim.z));
      if(uWire>.5){
        float gray=.024+.053*facing+edge*(.64+.31*facing);
        gl_FragColor=vec4(vec3(gray),1.);
      }else{
        float value=pow(clamp(light,0.,1.),.79);
        value+=edge*(.25+.42*min(1.,max(refl,through))+.14*edgeF);
        gl_FragColor=vec4(vec3(min(1.,value)),1.);
      }
    }`;

  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  function normal(a, b, c) {
    const n = cross(sub(b, a), sub(c, a)),
      l = Math.hypot(...n);
    return n.map((v) => v / l);
  }
  function pack(piece) {
    const normals = piece.f.map(([a, b, c]) =>
      normal(piece.v[a], piece.v[b], piece.v[c]),
    );
    const adj = new Map(),
      key = (a, b) => (a < b ? a + "," + b : b + "," + a);
    piece.f.forEach((face, i) =>
      face.forEach((a, j) => {
        const k = key(a, face[(j + 1) % 3]);
        if (!adj.has(k)) adj.set(k, []);
        adj.get(k).push(i);
      }),
    );
    const data = [],
      planes = [];
    const faces = piece.f.map((face, i) => {
      const n = normals[i];
      planes.push(...n, -dot(n, piece.v[face[0]]));
      const sharp = face.map((_, j) => {
        const pair = adj.get(key(face[(j + 1) % 3], face[(j + 2) % 3]));
        const d =
          pair.length === 2 ? 1 - dot(normals[pair[0]], normals[pair[1]]) : 1;
        return Math.min(1, Math.sqrt(Math.max(d, 0)) * 1.62);
      });
      face.forEach((index, j) =>
        data.push(
          ...piece.v[index],
          ...n,
          +(j === 0),
          +(j === 1),
          +(j === 2),
          ...sharp,
        ),
      );
      return { idx: face, n, sharp };
    });
    return { data, planes, faces, points: piece.v, seed: piece.s };
  }
  const angles = [
    [-0.2, -0.11],
    [0.22, 0.17],
    [-0.41, 0.4],
    [-0.28, -0.13],
    [0.48, 0.12],
    [-0.15, -0.1],
  ];
  function rotation(yaw, pitch) {
    const a = Math.cos(yaw),
      b = Math.sin(yaw),
      c = Math.cos(pitch),
      d = Math.sin(pitch);
    return [a, d * b, -c * b, 0, c, d, b, -d * a, c * a];
  }
  function rotate(m, v) {
    return [
      m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
      m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
      m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
    ];
  }
  function program(gl) {
    const handle = gl.createProgram();
    for (const [kind, src] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ]) {
      const sh = gl.createShader(kind);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
        throw new Error("Shader unsupported");
      gl.attachShader(handle, sh);
      gl.deleteShader(sh);
    }
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS))
      throw new Error("3D program unsupported");
    gl.useProgram(handle);
    return handle;
  }
  function gpu(canvas) {
    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      premultipliedAlpha: false,
      powerPreference: "low-power",
    });
    if (!gl || !gl.getExtension("OES_standard_derivatives")) return null;
    const prog = program(gl);
    const locations = {};
    for (const key of [
      "uRotation",
      "uAspect",
      "uZoom",
      "uPlanes",
      "uCount",
      "uSeed",
      "uEye",
      "uWire",
      "uPixel",
    ]) {
      locations[key] = gl.getUniformLocation(
        prog,
        key === "uPlanes" ? "uPlanes[0]" : key,
      );
    }
    const attribs = ["aPosition", "aNormal", "aBary", "aSharp"].map((k) =>
      gl.getAttribLocation(prog, k),
    );
    attribs.forEach((i) => gl.enableVertexAttribArray(i));
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.clearColor(0, 0, 0, 0);
    const buffers = new Map();
    return (pieces, rot, zoom, wire, density) => {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix3fv(locations.uRotation, false, rot);
      gl.uniform3f(locations.uEye, 6 * rot[2], 6 * rot[5], 6 * rot[8]);
      gl.uniform1f(locations.uAspect, canvas.width / canvas.height);
      gl.uniform1f(locations.uZoom, zoom);
      gl.uniform1f(locations.uWire, +wire);
      gl.uniform1f(locations.uPixel, density);
      for (const piece of pieces) {
        if (!buffers.has(piece)) {
          const buf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(
            gl.ARRAY_BUFFER,
            new Float32Array(piece.data),
            gl.STATIC_DRAW,
          );
          buffers.set(piece, buf);
        } else gl.bindBuffer(gl.ARRAY_BUFFER, buffers.get(piece));
        attribs.forEach((i, j) =>
          gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 48, j * 12),
        );
        gl.uniform1i(locations.uCount, piece.planes.length / 4);
        gl.uniform4fv(locations.uPlanes, piece.planes);
        gl.uniform1f(locations.uSeed, piece.seed);
        gl.drawArrays(gl.TRIANGLES, 0, piece.data.length / 12);
      }
    };
  }
  function software(canvas) {
    const ctx = canvas.getContext("2d");
    const gray = (t) => "rgb(" + [t, t, t].join(",") + ")";
    return (pieces, rot, zoom, wire, density, surface) => {
      const w = canvas.width,
        h = canvas.height,
        draw = [];
      let tile = 0;
      ctx.clearRect(0, 0, w, h);
      for (const piece of pieces) {
        const pts = piece.points.map((p) => rotate(rot, p));
        const screen = pts.map(([x, y, z]) => [
          w / 2 + (x * h * 0.5 * zoom) / (6 - z),
          h / 2 - (y * h * 0.5 * zoom) / (6 - z),
        ]);
        for (const face of piece.faces) {
          const faceTile = tile++;
          const n = rotate(rot, face.n),
            a = pts[face.idx[0]];
          if (dot(n, [-a[0], -a[1], 6 - a[2]]) <= 0) continue;
          const poly = face.idx.map((i) => screen[i]);
          const depth = face.idx.reduce((s, i) => s + pts[i][2], 0) / 3;
          const light =
            0.035 +
            0.67 * Math.pow(Math.max(0, dot(n, [-0.48, 0.65, 0.59])), 7) +
            0.88 * Math.pow(Math.max(0, dot(n, [0.74, 0.45, 0.49])), 12) +
            0.21 * Math.pow(1 - Math.max(0, n[2]), 2) +
            0.13 * (0.5 + 0.5 * Math.sin(n[0] * 22 + n[1] * 13 + piece.seed));
          draw.push({
            poly,
            depth,
            sharp: face.sharp,
            light: Math.min(0.94, light),
            tile: faceTile,
          });
        }
      }
      draw.sort((a, b) => a.depth - b.depth);
      for (const f of draw) {
        const [a, b, c] = f.poly,
          l = f.light;
        const grad = ctx.createLinearGradient(
          a[0],
          a[1],
          c[0] + 0.1,
          c[1] + 0.1,
        );
        grad.addColorStop(0, gray(Math.round(255 * (wire ? 0.043 : l))));
        grad.addColorStop(1, gray(Math.round(255 * (wire ? 0.018 : l * 0.47))));
        ctx.beginPath();
        ctx.moveTo(...a);
        ctx.lineTo(...b);
        ctx.lineTo(...c);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
        // Project a baked reflection map onto its original face when WebGL is unavailable.
        if (!wire && surface?.complete && surface.naturalWidth) {
          const tileSize = 64,
            cols = surface.naturalWidth / tileSize;
          const tx = (f.tile % cols) * tileSize,
            ty = Math.floor(f.tile / cols) * tileSize;
          ctx.save();
          ctx.clip();
          ctx.transform(
            b[0] - a[0],
            b[1] - a[1],
            c[0] - a[0],
            c[1] - a[1],
            a[0],
            a[1],
          );
          ctx.drawImage(surface, tx, ty, tileSize, tileSize, 0, 0, 1, 1);
          ctx.restore();
        }
        for (let j = 0; j < 3; j++) {
          const strength = f.sharp[(j + 2) % 3];
          if (strength < 0.1) continue;
          ctx.beginPath();
          ctx.moveTo(...f.poly[j]);
          ctx.lineTo(...f.poly[(j + 1) % 3]);
          ctx.lineWidth = 0.7 * density;
          ctx.strokeStyle =
            "rgba(255,255,255," + (wire ? 0.83 : 0.3) * strength + ")";
          ctx.stroke();
        }
      }
    };
  }
  const packed = [];
  function pieces(index) {
    return packed[index] || (packed[index] = FACET_MODELS[index].map(pack));
  }
  return { vertex, fragment, pack, angles, rotation, pieces, gpu, software };
})();
