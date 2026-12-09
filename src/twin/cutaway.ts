/**
 * 랙 하나를 정면에서 볼 때 마주 보는 앞줄이 가리지 않도록 바닥 위쪽만 잘라낸다.
 * 모든 PBR 재질에 붙는 플러그인이 두 평면의 바깥(통로 건너편이면서 바닥보다 위)을 버린다.
 */
import { MaterialPluginBase, PBRMaterial, RegisterMaterialPlugin, Vector3, Vector4, type Material, type UniformBuffer } from './babylon'
import { DZ, RACKS } from '../model/layout'
import { setHiddenTest } from './engine'
import { toWorld, turn } from './world'

const FAR = 1e6
/** 앞쪽 평면 (법선, 상수)와 그 위로 잘리는 높이. 직접 만든 셰이더도 이 값을 쓴다. */
export const cut = { plane: new Vector4(0, 0, 0, FAR), y: FAR }

class CutPlugin extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, 'Cut', 300, { CUTAWAY: false })
    this._enable(true)
  }
  override prepareDefines(defines: Record<string, unknown>) {
    defines.CUTAWAY = true
  }
  override getClassName() {
    return 'CutPlugin'
  }
  override getUniforms() {
    return {
      ubo: [{ name: 'cutPlane', size: 4, type: 'vec4' }, { name: 'cutY', size: 1, type: 'float' }],
      fragment: 'uniform vec4 cutPlane;\nuniform float cutY;',
    }
  }
  override bindForSubMesh(ubo: UniformBuffer) {
    ubo.updateVector4('cutPlane', cut.plane)
    ubo.updateFloat('cutY', cut.y)
  }
  override getCustomCode(type: string) {
    return type === 'fragment'
      ? { CUSTOM_FRAGMENT_MAIN_BEGIN: 'if (dot(cutPlane.xyz, vPositionW) + cutPlane.w < 0.0 && vPositionW.y > cutY) discard;' }
      : null
  }
}
RegisterMaterialPlugin('Cut', (m) => (m instanceof PBRMaterial ? new CutPlugin(m) : null))

/**
 * 화면을 향해 펼치는 GreasedLine은 vPositionW에 화면 좌표를 넣으므로 위 플러그인을 쓸 수 없다.
 * 월드 좌표를 따로 넘겨 같은 기준으로 자르고, 카메라에 너무 가까운 부분도 버린다.
 */
class LineCutPlugin extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, 'LineCut', 300, { LINECUT: false })
    this._enable(true)
  }
  override prepareDefines(defines: Record<string, unknown>) {
    defines.LINECUT = true
  }
  override getClassName() {
    return 'LineCutPlugin'
  }
  override getUniforms() {
    return {
      ubo: [{ name: 'cutPlane', size: 4, type: 'vec4' }, { name: 'cutY', size: 1, type: 'float' }],
      fragment: 'uniform vec4 cutPlane;\nuniform float cutY;',
    }
  }
  override bindForSubMesh(ubo: UniformBuffer) {
    ubo.updateVector4('cutPlane', cut.plane)
    ubo.updateFloat('cutY', cut.y)
  }
  override getCustomCode(type: string): Record<string, string> {
    return type === 'vertex'
      ? { CUSTOM_VERTEX_DEFINITIONS: 'varying vec3 vCutW;', CUSTOM_VERTEX_MAIN_END: 'vCutW = worldPos.xyz;' }
      : {
          CUSTOM_FRAGMENT_DEFINITIONS: 'varying vec3 vCutW;',
          // 카메라 바로 앞을 지나는 선은 굵은 띠가 되어 앞을 가리므로 그리지 않는다
          CUSTOM_FRAGMENT_MAIN_BEGIN: 'if (dot(cutPlane.xyz, vCutW) + cutPlane.w < 0.0 && vCutW.y > cutY) discard;\nif (distance(vCutW, vEyePosition.xyz) < 2.4) discard;',
        }
  }
}
export const cutLines = (m: Material) => new LineCutPlugin(m)

export function setCutaway(at: { hall: number; rack: number } | null) {
  if (!at) {
    cut.plane.set(0, 0, 0, FAR)
    cut.y = FAR
    return
  }
  const { row } = RACKS[at.rack]
  // 통로 폭(2칸)보다 조금 앞에서 자른다
  const edge = new Vector3(...toWorld(at.hall, [0, 0, (row.z + 1) * DZ + row.facing * 2.9 * DZ]))
  const n = new Vector3(...turn([0, 0, -row.facing]))
  cut.plane.set(n.x, n.y, n.z, -Vector3.Dot(n, edge))
  cut.y = edge.y - 0.005
}

/** 잘려서 보이지 않는 지점인지. 보이지 않는 랙이 눌리지 않게 한다. */
export const isCut = (p: Vector3) => cut.plane.x * p.x + cut.plane.y * p.y + cut.plane.z * p.z + cut.plane.w < 0 && p.y > cut.y
setHiddenTest(isCut)
