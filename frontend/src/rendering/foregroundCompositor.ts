import * as THREE from 'three';
import { SEGMENTER_MASK_SIZE } from '../vision/config';

const RING_BUFFER_SIZE = 3;

const COMPOSITOR_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const COMPOSITOR_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uGarmentTex;
  uniform sampler2D uMask0;
  uniform sampler2D uMask1;
  uniform sampler2D uMask2;
  uniform vec2 uMaskTexelSize;
  uniform vec2 uGarmentTexelSize;
  uniform float uMirror;
  uniform float uMaskStrength;
  uniform float uDebugMask;
  uniform float uTime;

  varying vec2 vUv;

  vec4 sampleFeathered(sampler2D tex, vec2 uv) {
    vec2 dx = vec2(uMaskTexelSize.x, 0.0);
    vec2 dy = vec2(0.0, uMaskTexelSize.y);
    vec4 c = texture2D(tex, uv) * 2.0;
    c += texture2D(tex, uv + dx);
    c += texture2D(tex, uv - dx);
    c += texture2D(tex, uv + dy);
    c += texture2D(tex, uv - dy);
    return c / 6.0;
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 acesFilmicToneMapping(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  vec3 linearToSrgb(vec3 c) {
    return pow(max(c, vec3(1e-5)), vec3(1.0 / 2.2));
  }

  void main() {
    vec4 garment = texture2D(uGarmentTex, vUv);

    // Gentle 1.25px outer silhouette feathering so 3D edges blend into compressed webcam video
    vec2 gDx = vec2(uGarmentTexelSize.x * 1.25, 0.0);
    vec2 gDy = vec2(0.0, uGarmentTexelSize.y * 1.25);
    float neighborAlpha =
      texture2D(uGarmentTex, vUv + gDx).a +
      texture2D(uGarmentTex, vUv - gDx).a +
      texture2D(uGarmentTex, vUv + gDy).a +
      texture2D(uGarmentTex, vUv - gDy).a;
    float edgeCoverage = (garment.a * 2.0 + neighborAlpha) / 6.0;
    float softSilhouette = garment.a * smoothstep(0.08, 0.85, edgeCoverage);

    // Match renderer ACES Filmic + sRGB output encoding for offscreen WebGLRenderTarget pixels
    vec3 mappedRgb = vec3(0.0);
    if (garment.a > 0.001) {
      vec3 straightRgb = garment.rgb / garment.a;
      mappedRgb = linearToSrgb(acesFilmicToneMapping(straightRgb * 1.05));
      // Subtle webcam sensor grain so smooth 3D fabric shading matches video noise floor
      float grain = (hash12(vUv * 640.0 + vec2(uTime * 23.0, uTime * 11.0)) - 0.5) * 0.022;
      mappedRgb = clamp(mappedRgb + vec3(grain), 0.0, 1.0);
    }

    // MediaPipe mask buffers have top-left origin; flip Y and apply mirror X consistently.
    vec2 maskUv = vec2(uMirror > 0.5 ? 1.0 - vUv.x : vUv.x, 1.0 - vUv.y);
    vec4 m0 = sampleFeathered(uMask0, maskUv);
    vec4 m1 = sampleFeathered(uMask1, maskUv);
    vec4 m2 = sampleFeathered(uMask2, maskUv);
    vec4 maskAvg = (m0 + m1 + m2) / 3.0;

    // Foreground classes: R=hair(1), G=body-skin(2), B=face-skin(3)
    float fgConf = max(maskAvg.r, max(maskAvg.g, maskAvg.b));
    float fgSmooth = 1.0 / (1.0 + exp(-12.0 * (fgConf - 0.5)));
    float keepFactor = clamp(1.0 - fgSmooth * uMaskStrength, 0.0, 1.0);

    float outAlpha = softSilhouette * keepFactor;
    vec4 outColor = vec4(mappedRgb * outAlpha, outAlpha);

    if (uDebugMask > 0.5) {
      vec3 debugRgb =
        maskAvg.r * vec3(0.96, 0.62, 0.04) + // hair: amber
        maskAvg.g * vec3(0.96, 0.25, 0.37) + // body-skin: rose
        maskAvg.b * vec3(0.22, 0.74, 0.97) + // face-skin: cyan
        maskAvg.a * vec3(0.20, 0.83, 0.60);  // clothes: emerald
      float debugAlpha = clamp(max(fgConf, maskAvg.a) * 0.45, 0.0, 0.45);
      // Composite debug tint behind/over premultiplied garment output
      outColor = vec4(
        outColor.rgb + debugRgb * debugAlpha * (1.0 - outColor.a),
        clamp(outColor.a + debugAlpha * (1.0 - outColor.a), 0.0, 1.0)
      );
    }

    gl_FragColor = outColor;
  }
`;

/**
 * Manages an offscreen WebGLRenderTarget for the 3D garment + depth-capsule pass,
 * a 3-frame temporal DataTexture ring buffer for MediaPipe multiclass masks,
 * and a fullscreen GLSL compositor quad preserving foreground skin, hair, and hands.
 */
export class ForegroundCompositor {
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly maskTextures: THREE.DataTexture[];
  private readonly maskBuffers: Uint8Array[];
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.OrthographicCamera;
  private readonly quadGeometry: THREE.PlaneGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly quadMesh: THREE.Mesh;

  private ringIndex = 0;
  private maskWidth = SEGMENTER_MASK_SIZE;
  private maskHeight = SEGMENTER_MASK_SIZE;
  private hasMaskData = false;
  private disposed = false;

  constructor(width = 640, height = 360, maskSize = SEGMENTER_MASK_SIZE) {
    this.maskWidth = maskSize;
    this.maskHeight = maskSize;

    this.renderTarget = new THREE.WebGLRenderTarget(Math.max(1, width), Math.max(1, height), {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });

    this.maskTextures = [];
    this.maskBuffers = [];
    for (let i = 0; i < RING_BUFFER_SIZE; i += 1) {
      const buf = new Uint8Array(maskSize * maskSize * 4);
      const tex = new THREE.DataTexture(buf, maskSize, maskSize, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.flipY = false;
      tex.needsUpdate = true;
      this.maskBuffers.push(buf);
      this.maskTextures.push(tex);
    }

    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeometry = new THREE.PlaneGeometry(2, 2);

    this.material = new THREE.ShaderMaterial({
      vertexShader: COMPOSITOR_VERTEX_SHADER,
      fragmentShader: COMPOSITOR_FRAGMENT_SHADER,
      uniforms: {
        uGarmentTex: { value: this.renderTarget.texture },
        uMask0: { value: this.maskTextures[0] },
        uMask1: { value: this.maskTextures[1] },
        uMask2: { value: this.maskTextures[2] },
        uMaskTexelSize: { value: new THREE.Vector2(1 / maskSize, 1 / maskSize) },
        uGarmentTexelSize: { value: new THREE.Vector2(1 / Math.max(1, width), 1 / Math.max(1, height)) },
        uMirror: { value: 1.0 },
        uMaskStrength: { value: 0.0 },
        uDebugMask: { value: 0.0 },
        uTime: { value: 0.0 },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    this.quadMesh = new THREE.Mesh(this.quadGeometry, this.material);
    this.quadMesh.frustumCulled = false;
    this.scene.add(this.quadMesh);
  }

  public getRenderTarget(): THREE.WebGLRenderTarget {
    return this.renderTarget;
  }

  public resize(width: number, height: number): void {
    if (this.disposed) {
      return;
    }
    const safeW = Math.max(1, Math.round(width));
    const safeH = Math.max(1, Math.round(height));
    if (this.renderTarget.width !== safeW || this.renderTarget.height !== safeH) {
      this.renderTarget.setSize(safeW, safeH);
    }
    this.material.uniforms.uGarmentTexelSize.value.set(1 / safeW, 1 / safeH);
  }

  public pushMaskFrame(rgbaData: Uint8Array, width: number, height: number): void {
    if (this.disposed || width <= 0 || height <= 0) {
      return;
    }

    if (width !== this.maskWidth || height !== this.maskHeight) {
      this.reallocateMaskRing(width, height);
    }

    const slot = this.ringIndex;
    const dstBuf = this.maskBuffers[slot];
    const copyLen = Math.min(dstBuf.length, rgbaData.length);
    dstBuf.set(rgbaData.subarray(0, copyLen));

    const tex = this.maskTextures[slot];
    tex.needsUpdate = true;

    // On first received mask frame, seed all 3 ring slots so initial frame isn't diluted 1/3
    if (!this.hasMaskData) {
      for (let i = 0; i < RING_BUFFER_SIZE; i += 1) {
        if (i !== slot) {
          this.maskBuffers[i].set(dstBuf);
          this.maskTextures[i].needsUpdate = true;
        }
      }
      this.hasMaskData = true;
    }

    this.ringIndex = (slot + 1) % RING_BUFFER_SIZE;
  }

  public clearMask(): void {
    for (let i = 0; i < RING_BUFFER_SIZE; i += 1) {
      this.maskBuffers[i].fill(0);
      this.maskTextures[i].needsUpdate = true;
    }
    this.ringIndex = 0;
    this.hasMaskData = false;
  }

  public renderComposite(
    renderer: THREE.WebGLRenderer,
    options: {
      mirrored: boolean;
      maskEnabled: boolean;
      debugMask: boolean;
      timeSec?: number;
    },
  ): void {
    if (this.disposed) {
      return;
    }

    this.material.uniforms.uMirror.value = options.mirrored ? 1.0 : 0.0;
    this.material.uniforms.uMaskStrength.value = options.maskEnabled && this.hasMaskData ? 1.0 : 0.0;
    this.material.uniforms.uDebugMask.value = options.debugMask && this.hasMaskData ? 1.0 : 0.0;
    this.material.uniforms.uTime.value = (options.timeSec ?? 0) % 60;

    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
  }

  public getUniformSnapshot(): {
    mirror: number;
    maskStrength: number;
    debugMask: number;
    hasMaskData: boolean;
    ringIndex: number;
  } {
    return {
      mirror: this.material.uniforms.uMirror.value as number,
      maskStrength: this.material.uniforms.uMaskStrength.value as number,
      debugMask: this.material.uniforms.uDebugMask.value as number,
      hasMaskData: this.hasMaskData,
      ringIndex: this.ringIndex,
    };
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.renderTarget.dispose();
    for (const tex of this.maskTextures) {
      tex.dispose();
    }
    this.quadGeometry.dispose();
    this.material.dispose();
  }

  private reallocateMaskRing(width: number, height: number): void {
    this.maskWidth = width;
    this.maskHeight = height;
    this.material.uniforms.uMaskTexelSize.value.set(1 / width, 1 / height);
    this.hasMaskData = false;
    this.ringIndex = 0;

    for (let i = 0; i < RING_BUFFER_SIZE; i += 1) {
      this.maskTextures[i].dispose();
      const buf = new Uint8Array(width * height * 4);
      const tex = new THREE.DataTexture(buf, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.flipY = false;
      tex.needsUpdate = true;
      this.maskBuffers[i] = buf;
      this.maskTextures[i] = tex;
      this.material.uniforms[`uMask${i}`].value = tex;
    }
  }
}

