/**
 * 랙 전면·후면: 물리 재질 위에 장비 그림과 열화상을 입힌다.
 * Babylon PBR 재질에 플러그인으로 셰이더 조각을 끼워 넣는다. 조명과 그림자는 PBR이 그대로 계산한다.
 */
import { MaterialPluginBase, PBRMaterial, type BaseTexture, type Scene, type UniformBuffer } from './babylon'
import { RACK_U } from '../model/equipment'
import { EQUIP } from '../ui/format'
import { std } from './materials'
import { CABLE_VARIANTS, FACES } from './textures'

const FRAG_DEFS = /* glsl */ `
  uniform sampler2D uFaces, uCables, uRack, uMap;
  varying vec2 vFace;
  varying float vRack, vAlert;
  vec3 rfAlbedo, rfEmissive;
  vec4 cellAt(float u) {
    return texelFetch(uRack, ivec2(int(vRack + 0.5), int(clamp(u, 0.0, ${RACK_U - 1}.0))), 0);
  }
  void rackFace() {
    float u = vFace.y * ${RACK_U}.0;
    vec4 cell = cellAt(floor(u));
    // 종류별 그림에서 이 U에 해당하는 부분을 가져온다. 장비 경계에서 밉맵이 튀지 않도록 기울기를 직접 준다.
    float fx = (vFace.x - 0.055) / 0.89;
    vec2 fs = vec2(1.0 / (0.89 * ${FACES.cols}.0), ${RACK_U}.0 / ${FACES.maxU}.0);
    vec2 faceUv = vec2((cell.g + clamp(fx, 0.004, 0.996)) / ${FACES.cols}.0, (cell.b + fract(u)) / ${FACES.maxU}.0);
    vec3 base = toLinearSpace(textureGrad(uFaces, faceUv, dFdx(vFace) * fs, dFdy(vFace) * fs).rgb);
    if (fx < 0.0 || fx > 1.0) base = vec3(0.0086, 0.0097, 0.0116);
    // LED는 랙마다 다른 박자로 깜박인다
    float led = smoothstep(0.35, 0.7, max(base.g, base.r) - base.b);
    float beat = fract(sin(dot(vec3(floor(faceUv * 260.0), vRack), vec3(12.99, 78.23, 37.7))) * 43758.5);
    led *= 0.35 + 0.65 * step(0.35, fract(uTime * (0.4 + beat * 1.7) + beat));
    float variant = floor(mod(vRack + 0.5, ${CABLE_VARIANTS}.0));
    vec4 cable = texture(uCables, vec2((variant + vFace.x) / ${CABLE_VARIANTS}.0, vFace.y));
    base = mix(base, toLinearSpace(cable.rgb), cable.a * (1.0 - uDrawer));
    if (uRear > 0.5) base *= 0.6;

    // 장비 경계는 유지하면서 위아래로 열이 번지는 느낌을 섞는다
    float soft = 0.0, sw = 0.0;
    for (int i = -5; i <= 5; i++) {
      float k = exp(-float(i * i) / 9.0);
      soft += k * cellAt(floor(u) + float(i)).r;
      sw += k;
    }
    soft /= sw;
    float edge = smoothstep(0.0, 0.16, vFace.x) * smoothstep(0.0, 0.16, 1.0 - vFace.x);
    float temp = mix(soft - 2.5, mix(soft, cell.r, 0.72), edge);
    float tf = clamp((temp - uMin) / (uMax - uMin), 0.004, 0.996);
    vec3 heat = texture(uMap, vec2(tf, 0.5)).rgb;
    float lum = dot(base, vec3(0.3, 0.59, 0.11));
    float on = 0.94 * (uMode < 0.5 ? 0.0 : (uMode < 1.5 ? 1.0 : vAlert));
    vec3 thermal = heat * (0.42 + 2.6 * lum) + heat * smoothstep(0.6, 1.0, tf) * 0.35;
    // 실사에서는 장비가 검은 랙에 묻히지 않도록 푸른 기를 더해 밝힌다
    vec3 lit = uMode < 0.5 ? base * vec3(3.0, 3.5, 4.0) : base * 1.6;
    rfAlbedo = min(lit, vec3(0.85)) * (1.0 - on);
    rfEmissive = thermal * on + base * led * (1.0 - on) * 1.5 + (uMode < 0.5 ? lit * 0.16 : vec3(0.0));
  }
`

export interface FaceTextures {
  faces: BaseTexture
  cables: BaseTexture
  rack: BaseTexture
  map: BaseTexture
}

class RackFacePlugin extends MaterialPluginBase {
  mode = 1
  time = 0
  constructor(material: PBRMaterial, private tex: FaceTextures, private rear: boolean, private drawer: boolean) {
    super(material, 'RackFace', 200, { RACKFACE: false })
    this._enable(true)
  }
  override prepareDefines(defines: Record<string, unknown>) {
    defines.RACKFACE = true
  }
  override getClassName() {
    return 'RackFacePlugin'
  }
  override getAttributes(attributes: string[]) {
    attributes.push('aRack', 'aAlert', 'aUv')
  }
  override getSamplers(samplers: string[]) {
    samplers.push('uFaces', 'uCables', 'uRack', 'uMap')
  }
  override getUniforms() {
    const names = ['uMode', 'uMin', 'uMax', 'uRear', 'uTime', 'uDrawer']
    return { ubo: names.map((name) => ({ name, size: 1, type: 'float' })), fragment: names.map((n) => `uniform float ${n};`).join('\n') }
  }
  override bindForSubMesh(ubo: UniformBuffer) {
    ubo.updateFloat('uMode', this.mode)
    ubo.updateFloat('uMin', EQUIP.min)
    ubo.updateFloat('uMax', EQUIP.max)
    ubo.updateFloat('uRear', this.rear ? 1 : 0)
    ubo.updateFloat('uTime', this.time)
    ubo.updateFloat('uDrawer', this.drawer ? 1 : 0)
    ubo.setTexture('uFaces', this.tex.faces)
    ubo.setTexture('uCables', this.tex.cables)
    ubo.setTexture('uRack', this.tex.rack)
    ubo.setTexture('uMap', this.tex.map)
  }
  override getCustomCode(type: string): Record<string, string> | null {
    if (type === 'vertex')
      return {
        CUSTOM_VERTEX_DEFINITIONS: 'attribute float aRack;\nattribute float aAlert;\nattribute vec2 aUv;\nvarying vec2 vFace;\nvarying float vRack;\nvarying float vAlert;',
        CUSTOM_VERTEX_MAIN_END: 'vFace = aUv; vRack = aRack; vAlert = aAlert;',
      }
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: FRAG_DEFS,
      CUSTOM_FRAGMENT_MAIN_BEGIN: 'rackFace();',
      CUSTOM_FRAGMENT_UPDATE_ALBEDO: 'surfaceAlbedo = rfAlbedo;',
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: 'finalEmissive += rfEmissive;',
    }
  }
}

/** 장비 그림과 열화상을 입히는 재질. drawer: 앞으로 빼낸 장비 하나의 앞면이라 케이블을 그리지 않는다. */
export function faceMaterial(scene: Scene, tex: FaceTextures, rear: boolean, drawer = false) {
  const m = std(scene, 'rack-face', '#ffffff', 0.5, 0.1)
  const plugin = new RackFacePlugin(m, tex, rear, drawer)
  return { material: m, plugin }
}
export type FacePlugin = RackFacePlugin
