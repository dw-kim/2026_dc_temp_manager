/**
 * 3D 트윈이 쓰는 Babylon.js 기능만 골라 가져온다.
 * '@babylonjs/core' 전체를 가져오면 쓰지 않는 기능까지 번들에 들어가 파일이 몇 배로 커진다.
 * 기능을 더 쓰려면 여기에 경로를 추가한다.
 */

// 클래스 정의 없이 장면에 기능만 붙이는 모듈
import '@babylonjs/core/Culling/ray' // 클릭 판정
import '@babylonjs/core/Meshes/thinInstanceMesh' // 랙·나무처럼 많은 같은 형상
import '@babylonjs/core/Rendering/edgesRenderer' // 고른 항온항습기 윤곽선
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent'
import '@babylonjs/core/Rendering/depthRendererSceneComponent'
import '@babylonjs/core/Rendering/geometryBufferRendererSceneComponent'
import '@babylonjs/core/Rendering/prePassRendererSceneComponent'
import '@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent'
import '@babylonjs/core/Layers/effectLayerSceneComponent'
import '@babylonjs/core/Engines/Extensions/engine.dynamicTexture'
import '@babylonjs/core/Engines/Extensions/engine.rawTexture'
import '@babylonjs/core/Engines/Extensions/engine.renderTarget'
import '@babylonjs/core/Engines/Extensions/engine.renderTargetCube'
import '@babylonjs/core/Engines/Extensions/engine.cubeTexture'
import '@babylonjs/core/Materials/Textures/baseTexture.polynomial' // 환경광의 확산 성분
import '@babylonjs/core/Particles/particleSystemComponent' // 기류 안개

export { Engine } from '@babylonjs/core/Engines/engine'
export { Constants } from '@babylonjs/core/Engines/constants'
export { Scene } from '@babylonjs/core/scene'
export { Node } from '@babylonjs/core/node'
export { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera'
export { Color3, Color4 } from '@babylonjs/core/Maths/math.color'
export { Matrix, Quaternion, Vector3, Vector4 } from '@babylonjs/core/Maths/math.vector'
export { Plane } from '@babylonjs/core/Maths/math.plane'
export { Curve3 } from '@babylonjs/core/Maths/math.path'
export { PickingInfo } from '@babylonjs/core/Collisions/pickingInfo'

export { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
export { Mesh } from '@babylonjs/core/Meshes/mesh'
export { TransformNode } from '@babylonjs/core/Meshes/transformNode'
export { Geometry } from '@babylonjs/core/Meshes/geometry'
export { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
export { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder'
export { ParticleSystem } from '@babylonjs/core/Particles/particleSystem'
export { CreateGreasedLine } from '@babylonjs/core/Meshes/Builders/greasedLineBuilder'
export { GreasedLineBaseMesh } from '@babylonjs/core/Meshes/GreasedLine/greasedLineBaseMesh'
export { GreasedLineMeshColorDistributionType, GreasedLineMeshColorMode, GreasedLineMeshMaterialType } from '@babylonjs/core/Materials/GreasedLine/greasedLineMaterialInterfaces'
export { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
export { NoiseProceduralTexture } from '@babylonjs/core/Materials/Textures/Procedurals/noiseProceduralTexture'

export { Light } from '@babylonjs/core/Lights/light'
export { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
export { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
export { PointLight } from '@babylonjs/core/Lights/pointLight'
export { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator'

export { Material } from '@babylonjs/core/Materials/material'
export { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
export { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial'
export { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
export { RegisterMaterialPlugin } from '@babylonjs/core/Materials/materialPluginManager'
export { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
export { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration'

export { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
export { Texture } from '@babylonjs/core/Materials/Textures/texture'
export { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture'
export { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
export { RawTexture3D } from '@babylonjs/core/Materials/Textures/rawTexture3D'
export { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture'
export { MirrorTexture } from '@babylonjs/core/Materials/Textures/mirrorTexture'
export { HDRFiltering } from '@babylonjs/core/Materials/Textures/Filtering/hdrFiltering'
export { ReflectionProbe } from '@babylonjs/core/Probes/reflectionProbe'

export { GlowLayer } from '@babylonjs/core/Layers/glowLayer'
export { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline'
export { SSAO2RenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline'
