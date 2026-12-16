import {
  AdditiveBlending,
  Box3,
  CanvasTexture,
  CircleGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  Fog,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  Spherical,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js"
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js"
import { FramePacer } from "../framepacer"
import { DiskDoorAnimation, DOOR_HINGE, splitDriveDoorGeometry } from "./virtualdrives"
import { KEY_TRAVEL, splitKeyboardGeometry, VirtualKeyboardAnimation } from "./virtualkeyboard"
import { VIRTUAL_KEY_EVENT, type VirtualKeyActivity } from "./virtualkeyboardinput"
import {
  combineCameraMoveSteps,
  easeInOutCubic,
  getCameraMoveStep,
  getFramingDistance,
  getScreenTextureWindow,
  isCaseLogoPoint,
  isTap,
  normalizeUvRange,
  type VirtualFocusTarget,
  type VirtualSelectTarget,
} from "./virtualcontrols"

type DriveTarget = Exclude<VirtualFocusTarget, "monitor">

export type VirtualSceneOptions = {
  canvas: HTMLCanvasElement
  // The emulator's 2D canvas, shown on the monitor's screen.
  screenSource: HTMLCanvasElement
  modelUrl: string
  // xmargin/ymargin of the Apple II picture inside screenSource (graphics.ts).
  getScreenMargins: () => [number, number]
  // Picture lines to draw scanlines over, or 0 when scanlines are off.
  getScanlineCount: () => number
  isDriveActive: (target: DriveTarget) => boolean
  getDriveMedia: (target: DriveTarget) => { filename: string, revision: number }
  onDriveMediaChange: (target: DriveTarget, inserted: boolean) => void
  // Called once the first frame showing the model has been drawn.
  onLoad: () => void
  onError: (error: unknown) => void
  onSelect: (target: VirtualSelectTarget | null, clientX: number, clientY: number) => void
}

type CameraView = { position: Vector3, target: Vector3 }

type CameraAnimation = {
  fromTarget: Vector3
  toTarget: Vector3
  fromOffset: Spherical
  toOffset: Spherical
  start: number
}

type PointerStart = { x: number, y: number, time: number, button: number }

// Node names in public/assets/apple_ii_computer.glb.
const MODEL_NODES: Record<VirtualFocusTarget, string> = {
  monitor: "monitor_base_19",
  drive1: "disk1_12",
  drive2: "disk2_15",
}
const SCREEN_NODE = "screen_18"

const FIELD_OF_VIEW = 40
const BACKGROUND = 0x111318
const FOCUS_DURATION_MS = 750
// The opening shot, fitted to a reference screenshot of a 1.3:1 window: the
// computer straight on from just above the keyboard, the drives to its right.
const DEFAULT_CAMERA_POSITION = new Vector3(-0.0341, 0.2501, 0.8309)
const DEFAULT_CAMERA_TARGET = new Vector3(-0.0217, 0.1772, -0.0161)
const DEFAULT_VIEW_ASPECT = 1.3
// Fraction of the CRT glass mesh the Apple II picture fills. The bezel covers
// the outer edge of the glass, so this leaves a thin black border in view.
const SCREEN_FILL = 0.88
const SCANLINE_STRENGTH = 0.3
const HOVER_EMISSIVE = new Color(0x1c1c1c)
const NO_EMISSIVE = new Color(0x000000)
// The "IN USE" lamp is a round opening in each drive's front panel. These are
// drive-local model units, measured from the hole in the panel geometry.
const LAMP_POSITION = new Vector3(-0.3635, -0.1655, 0.864)
const LAMP_RADIUS = 0.036
const LAMP_ON = new Color(0xff3a22)
const LAMP_OFF = new Color(0x2a0d0a)

const makeGlowTexture = () => {
  const canvas = document.createElement("canvas")
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext("2d")!
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32)
  gradient.addColorStop(0, "rgba(255, 255, 255, 1)")
  gradient.addColorStop(0.3, "rgba(255, 255, 255, 0.45)")
  gradient.addColorStop(1, "rgba(255, 255, 255, 0)")
  context.fillStyle = gradient
  context.fillRect(0, 0, 64, 64)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

const findMesh = (root: Object3D | undefined) => {
  let found: Mesh | null = null
  root?.traverse(object => {
    if (!found && object instanceof Mesh) found = object
  })
  return found as Mesh | null
}

const disposeMaterial = (material: Mesh["material"] | SpriteMaterial) => {
  for (const item of Array.isArray(material) ? material : [material]) {
    for (const value of Object.values(item)) {
      if (value instanceof Texture) value.dispose()
    }
    item.dispose()
  }
}

export class VirtualScene {
  private readonly options: VirtualSceneOptions
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.01, 30)
  private readonly controls: OrbitControls
  private readonly environment: Texture
  private readonly raycaster = new Raycaster()
  private readonly pointer = new Vector2()
  private readonly pacer = new FramePacer()
  private readonly resizeObserver: ResizeObserver
  // Held camera keys by physical code, so a release always matches its press.
  private readonly keys = new Map<string, [number, number]>()
  private readonly pointers = new Map<number, PointerStart>()
  private readonly selectable = new Map<VirtualFocusTarget, Object3D>()
  private readonly focusBoxes = new Map<VirtualFocusTarget, Box3>()
  private readonly hoverMaterials = new Map<VirtualFocusTarget, MeshStandardMaterial[]>()
  private readonly lamps = new Map<DriveTarget, { material: MeshBasicMaterial, glow: Sprite }>()
  private readonly doors = new Map<DriveTarget, { pivot: Object3D, animation: DiskDoorAnimation }>()
  private readonly keycaps = new Map<string, Mesh>()
  private readonly keyboard = new VirtualKeyboardAnimation()
  private readonly reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
  private readonly scanlineUniforms = {
    scanlineStrength: { value: 0 },
    scanlineCount: { value: 192 },
    scanlineMargin: { value: 0 },
  }
  private model: Object3D | null = null
  private caseBody: Object3D | null = null
  private screenTexture: CanvasTexture | null = null
  private screenSourceSize: [number, number] = [0, 0]
  private screenNormal = new Vector3(0, 0, 1)
  private glassAspect = 4 / 3
  private animation: CameraAnimation | null = null
  private hovered: VirtualSelectTarget | null = null
  private hoverPoint: [number, number] | null = null
  private multiTouch = false
  private pendingTap: { target: VirtualSelectTarget | null, clientX: number, clientY: number } | null = null
  private lastFrameTime: number | null = null
  // Nothing is drawn until the model can be shown complete.
  private visible = false
  private revealPending = false
  private disposed = false

  constructor(options: VirtualSceneOptions) {
    this.options = options
    const { canvas } = options
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.toneMapping = NeutralToneMapping
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = PCFShadowMap
    // Refresh static shadows only when a drive door moves.
    this.renderer.shadowMap.autoUpdate = false

    this.scene.background = new Color(BACKGROUND)
    this.scene.fog = new Fog(BACKGROUND, 2.2, 5.5)
    const pmrem = new PMREMGenerator(this.renderer)
    const room = new RoomEnvironment()
    this.environment = pmrem.fromScene(room, 0.04).texture
    room.dispose()
    pmrem.dispose()
    this.scene.environment = this.environment
    this.scene.environmentIntensity = 0.6
    this.addLightsAndFloor()

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.12
    this.controls.rotateSpeed = 0.6
    this.controls.screenSpacePanning = true
    this.controls.zoomToCursor = true
    this.controls.minDistance = 0.08
    this.controls.maxDistance = 3
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03
    // Keep the orbit target near the computer so it cannot be panned away.
    this.controls.cursor.set(0.03, 0.2, -0.02)
    this.controls.maxTargetRadius = 1.2
    this.controls.addEventListener("start", this.cancelAnimation)

    canvas.addEventListener("pointerdown", this.handlePointerDown)
    canvas.addEventListener("pointerup", this.handlePointerUp)
    canvas.addEventListener("pointercancel", this.handlePointerCancel)
    canvas.addEventListener("pointermove", this.handlePointerMove)
    canvas.addEventListener("pointerleave", this.handlePointerLeave)
    canvas.addEventListener("click", this.handleClick)
    canvas.addEventListener("contextmenu", this.handleContextMenu)
    // Clicking the 3D view must not move keyboard focus by itself: only
    // selecting the monitor, a drive or empty space decides where keys go.
    canvas.addEventListener("mousedown", this.preventFocusChange)
    canvas.addEventListener("keydown", this.handleKeyDown)
    canvas.addEventListener("keyup", this.handleKeyUp)
    canvas.addEventListener("blur", this.handleBlur)
    window.addEventListener(VIRTUAL_KEY_EVENT, this.handleKeyboardActivity)
    window.addEventListener("keyup", this.handleKeyboardRelease)
    window.addEventListener("blur", this.releaseKeyboard)
    options.screenSource.addEventListener("blur", this.releaseKeyboard)
    document.addEventListener("visibilitychange", this.handleKeyboardVisibility)
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas)
    this.resize()
    this.setView(this.getDefaultView())
    this.updateCursor()

    this.loadModel()
    this.renderer.setAnimationLoop(this.tick)
  }

  // Fly the camera to the monitor or a drive and orbit around it from then on.
  focusOn(target: VirtualFocusTarget) {
    const view = this.getFocusView(target)
    if (view) this.animateTo(view)
  }

  dispose() {
    this.disposed = true
    this.renderer.setAnimationLoop(null)
    this.resizeObserver.disconnect()
    const { canvas } = this.options
    canvas.removeEventListener("pointerdown", this.handlePointerDown)
    canvas.removeEventListener("pointerup", this.handlePointerUp)
    canvas.removeEventListener("pointercancel", this.handlePointerCancel)
    canvas.removeEventListener("pointermove", this.handlePointerMove)
    canvas.removeEventListener("pointerleave", this.handlePointerLeave)
    canvas.removeEventListener("click", this.handleClick)
    canvas.removeEventListener("contextmenu", this.handleContextMenu)
    canvas.removeEventListener("mousedown", this.preventFocusChange)
    canvas.removeEventListener("keydown", this.handleKeyDown)
    canvas.removeEventListener("keyup", this.handleKeyUp)
    canvas.removeEventListener("blur", this.handleBlur)
    window.removeEventListener(VIRTUAL_KEY_EVENT, this.handleKeyboardActivity)
    window.removeEventListener("keyup", this.handleKeyboardRelease)
    window.removeEventListener("blur", this.releaseKeyboard)
    this.options.screenSource.removeEventListener("blur", this.releaseKeyboard)
    document.removeEventListener("visibilitychange", this.handleKeyboardVisibility)
    this.controls.removeEventListener("start", this.cancelAnimation)
    this.controls.dispose()
    this.scene.traverse(object => {
      if (object instanceof Mesh) {
        object.geometry.dispose()
        disposeMaterial(object.material)
      } else if (object instanceof Sprite) {
        disposeMaterial(object.material)
      }
    })
    this.environment.dispose()
    this.renderer.dispose()
  }

  private addLightsAndFloor() {
    const key = new DirectionalLight(0xffffff, 1.8)
    key.position.set(0.9, 1.6, 1.1)
    key.target.position.set(0.03, 0.12, -0.02)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.camera.left = -0.6
    key.shadow.camera.right = 0.6
    key.shadow.camera.top = 0.6
    key.shadow.camera.bottom = -0.6
    key.shadow.camera.near = 0.5
    key.shadow.camera.far = 4
    key.shadow.bias = -0.0005
    key.shadow.normalBias = 0.002
    key.shadow.radius = 4
    this.scene.add(key, key.target)
    this.scene.add(new HemisphereLight(0xe8eeff, 0x2b2621, 0.4))

    const floor = new Mesh(new PlaneGeometry(12, 12),
      new MeshStandardMaterial({ color: 0x24262c, roughness: 0.95 }))
    floor.rotation.x = -Math.PI / 2
    floor.position.y = -0.0005
    floor.receiveShadow = true
    this.scene.add(floor)
  }

  private loadModel() {
    const loader = new GLTFLoader()
    loader.setMeshoptDecoder(MeshoptDecoder)
    loader.load(this.options.modelUrl, gltf => {
      if (this.disposed) return
      this.showModel(gltf.scene).catch(error => {
        if (!this.disposed) this.options.onError(error)
      })
    }, undefined, error => {
      if (!this.disposed) this.options.onError(error)
    })
  }

  private async showModel(model: Object3D) {
    this.setupModel(model)
    // Compile every shader before the first frame, so the model appears in
    // one piece instead of stalling the page while it draws for the first time.
    await this.renderer.compileAsync(this.scene, this.camera)
    if (this.disposed) return
    this.visible = true
    this.revealPending = true
  }

  private setupModel(model: Object3D) {
    model.traverse(object => {
      if (object instanceof Mesh) {
        object.castShadow = true
        object.receiveShadow = true
      }
    })
    this.scene.add(model)
    model.updateMatrixWorld(true)
    this.model = model
    this.caseBody = model.getObjectByName("appleII_body_6") ?? null

    const screenMesh = findMesh(model.getObjectByName(SCREEN_NODE))
    if (!screenMesh) throw new Error("The 3D model has no monitor screen")
    this.setupScreen(screenMesh)
    const keyboardMesh = findMesh(model.getObjectByName("keyboard_4"))
    if (!keyboardMesh) throw new Error("The 3D model has no keyboard")
    const keyGeometry = splitKeyboardGeometry(keyboardMesh.geometry)
    keyboardMesh.geometry.dispose()
    // The white POWER indicator is not a movable key.
    keyboardMesh.geometry = keyGeometry.get("Power")!
    for (const [code, geometry] of keyGeometry) {
      if (code === "Power") continue
      const keycap = new Mesh(geometry, keyboardMesh.material)
      keycap.name = `key-${code}`
      keycap.castShadow = true
      keycap.receiveShadow = true
      keyboardMesh.add(keycap)
      this.keycaps.set(code, keycap)
    }

    for (const target of Object.keys(MODEL_NODES) as VirtualFocusTarget[]) {
      const node = model.getObjectByName(MODEL_NODES[target])
      if (!node) continue
      this.selectable.set(target, node)
      this.focusBoxes.set(target, new Box3().setFromObject(target === "monitor" ? screenMesh : node))
      // The drives share their materials, so each selectable object gets its
      // own copies for the hover highlight.
      const materials: MeshStandardMaterial[] = []
      node.traverse(object => {
        if (object instanceof Mesh && object.material instanceof MeshStandardMaterial) {
          object.material = object.material.clone()
          materials.push(object.material)
        }
      })
      this.hoverMaterials.set(target, materials)
      if (target !== "monitor") {
        this.addDriveDoor(target, node)
        this.addDriveLamp(target, node)
      }
    }
    this.renderer.shadowMap.needsUpdate = true
  }

  private addDriveDoor(target: DriveTarget, drive: Object3D) {
    const body = findMesh(drive)
    if (!body) throw new Error(`The Virtual model has no ${target} mesh`)
    const geometry = splitDriveDoorGeometry(body.geometry)
    body.geometry = geometry.body
    const door = new Mesh(geometry.door, body.material)
    door.name = `${target}-door`
    door.castShadow = true
    door.receiveShadow = true
    const pivot = new Object3D()
    pivot.name = `${target}-door-hinge`
    pivot.position.set(...DOOR_HINGE)
    door.position.copy(pivot.position).negate()
    pivot.add(door)
    body.add(pivot)
    const { filename, revision } = this.options.getDriveMedia(target)
    const animation = new DiskDoorAnimation(filename, revision)
    pivot.rotation.x = animation.angle
    this.doors.set(target, { pivot, animation })
  }

  private setupScreen(mesh: Mesh) {
    const geometry = mesh.geometry
    const uv = geometry.getAttribute("uv")
    const values = new Float32Array(uv.count * 2)
    for (let i = 0; i < uv.count; i++) {
      values[2 * i] = uv.getX(i)
      values[2 * i + 1] = uv.getY(i)
    }
    geometry.setAttribute("uv", new Float32BufferAttribute(normalizeUvRange(values), 2))

    // The glass is slightly curved, so face the camera along its mean normal.
    const normals = geometry.getAttribute("normal")
    const normal = new Vector3()
    const sum = new Vector3()
    for (let i = 0; i < normals.count; i++) {
      sum.add(normal.fromBufferAttribute(normals, i).transformDirection(mesh.matrixWorld))
    }
    if (sum.lengthSq() > 0) this.screenNormal = sum.normalize()
    const size = new Box3().setFromObject(mesh).getSize(new Vector3())
    if (size.y > 0) this.glassAspect = size.x / size.y

    const texture = new CanvasTexture(this.options.screenSource)
    texture.colorSpace = SRGBColorSpace
    texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy()
    this.screenTexture = texture
    const material = new MeshBasicMaterial({ map: texture, toneMapped: false })
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, this.scanlineUniforms)
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
uniform float scanlineStrength;
uniform float scanlineCount;
uniform float scanlineMargin;`)
        .replace("#include <map_fragment>", `#include <map_fragment>
#ifdef USE_MAP
if (scanlineStrength > 0.0) {
  // Same pattern as the flat theme's CSS overlay: the lower 38% of every
  // picture line is darkened. It fades out before it would alias.
  float line = (1.0 - vMapUv.y - scanlineMargin) / (1.0 - 2.0 * scanlineMargin) * scanlineCount;
  float fade = 1.0 - smoothstep(0.3, 0.6, fwidth(line));
  diffuseColor.rgb *= 1.0 - scanlineStrength * fade * step(0.62, fract(line));
}
#endif`)
    }
    disposeMaterial(mesh.material)
    mesh.material = material
    mesh.castShadow = false
  }

  private addDriveLamp(target: DriveTarget, drive: Object3D) {
    const material = new MeshBasicMaterial({ color: LAMP_OFF.clone(), toneMapped: false })
    const lamp = new Mesh(new CircleGeometry(LAMP_RADIUS, 24), material)
    lamp.position.copy(LAMP_POSITION)
    const glow = new Sprite(new SpriteMaterial({
      map: makeGlowTexture(),
      color: LAMP_ON,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }))
    glow.position.copy(LAMP_POSITION).setZ(LAMP_POSITION.z + 0.02)
    glow.scale.set(0.2, 0.2, 1)
    glow.visible = false
    drive.add(lamp, glow)
    this.lamps.set(target, { material, glow })
  }

  private getDefaultView(): CameraView {
    // A narrower window backs the camera off along the same line, so the
    // computer and drives keep their place across the width of the view.
    const scale = Math.max(1, DEFAULT_VIEW_ASPECT / this.camera.aspect)
    return {
      target: DEFAULT_CAMERA_TARGET.clone(),
      position: DEFAULT_CAMERA_POSITION.clone().sub(DEFAULT_CAMERA_TARGET)
        .multiplyScalar(scale).add(DEFAULT_CAMERA_TARGET),
    }
  }

  private getFocusView(target: VirtualFocusTarget): CameraView | null {
    const box = this.focusBoxes.get(target)
    if (!box) return null
    const center = box.getCenter(new Vector3())
    const size = box.getSize(new Vector3())
    if (target === "monitor") {
      const distance = getFramingDistance(size.x, size.y, FIELD_OF_VIEW, this.camera.aspect, 0.9)
      return { target: center, position: center.clone().addScaledVector(this.screenNormal, distance) }
    }
    // Look at a drive's front panel from slightly above and to the right,
    // orbiting around the panel rather than the middle of the drive.
    const panel = new Vector3(center.x, center.y, box.max.z)
    const direction = new Vector3(0.15, 0.25, 1).normalize()
    const distance = getFramingDistance(size.x, size.y, FIELD_OF_VIEW, this.camera.aspect, 0.75)
    return { target: panel, position: panel.clone().addScaledVector(direction, distance) }
  }

  private setView(view: CameraView) {
    this.animation = null
    this.camera.position.copy(view.position)
    this.controls.target.copy(view.target)
    this.controls.update()
  }

  private animateTo(view: CameraView) {
    const target = this.controls.target
    this.animation = {
      fromTarget: target.clone(),
      toTarget: view.target.clone(),
      fromOffset: new Spherical().setFromVector3(this.camera.position.clone().sub(target)),
      toOffset: new Spherical().setFromVector3(view.position.clone().sub(view.target)),
      start: performance.now(),
    }
  }

  private readonly cancelAnimation = () => {
    this.animation = null
  }

  // Orbit around the moving target instead of cutting straight through the
  // model when flying between the front and the side of the computer.
  private stepAnimation(now: number) {
    const animation = this.animation
    if (!animation) return
    const progress = (now - animation.start) / FOCUS_DURATION_MS
    const k = easeInOutCubic(progress)
    const { fromOffset, toOffset } = animation
    const theta = Math.atan2(Math.sin(toOffset.theta - fromOffset.theta), Math.cos(toOffset.theta - fromOffset.theta))
    this.controls.target.lerpVectors(animation.fromTarget, animation.toTarget, k)
    this.camera.position.setFromSphericalCoords(
      fromOffset.radius + (toOffset.radius - fromOffset.radius) * k,
      fromOffset.phi + (toOffset.phi - fromOffset.phi) * k,
      fromOffset.theta + theta * k,
    ).add(this.controls.target)
    if (progress >= 1) this.animation = null
  }

  private moveWithKeys(seconds: number) {
    const [x, y] = combineCameraMoveSteps(this.keys.values())
    if (x === 0 && y === 0) return
    // Scale with the zoom level so movement feels the same close up and far away.
    const step = Math.max(0.05, this.camera.position.distanceTo(this.controls.target)) * 0.4 * seconds
    const move = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).multiplyScalar(x * step)
      .addScaledVector(new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1), y * step)
    this.camera.position.add(move)
    this.controls.target.add(move)
  }

  private updateScreen() {
    const texture = this.screenTexture
    if (!texture) return
    const source = this.options.screenSource
    if (source.width !== this.screenSourceSize[0] || source.height !== this.screenSourceSize[1]) {
      // GPU storage for the texture is sized on first upload; a resized
      // emulator canvas needs a fresh texture.
      this.screenSourceSize = [source.width, source.height]
      texture.dispose()
    }
    const [xmargin, ymargin] = this.options.getScreenMargins()
    const textureWindow = getScreenTextureWindow(source.width, source.height,
      xmargin, ymargin, this.glassAspect, SCREEN_FILL)
    texture.offset.set(textureWindow.offsetX, textureWindow.offsetY)
    texture.repeat.set(textureWindow.repeatX, textureWindow.repeatY)
    texture.needsUpdate = true
    const lines = this.options.getScanlineCount()
    this.scanlineUniforms.scanlineStrength.value = lines > 0 ? SCANLINE_STRENGTH : 0
    this.scanlineUniforms.scanlineCount.value = lines > 0 ? lines : 192
    this.scanlineUniforms.scanlineMargin.value = ymargin
  }

  private updateLamps() {
    for (const [target, lamp] of this.lamps) {
      const active = this.options.isDriveActive(target)
      if (lamp.glow.visible === active) continue
      lamp.glow.visible = active
      lamp.material.color.copy(active ? LAMP_ON : LAMP_OFF)
    }
  }

  private updateDoors(now: number) {
    for (const [target, { pivot, animation }] of this.doors) {
      const { filename, revision } = this.options.getDriveMedia(target)
      if (animation.update(filename, now, this.reducedMotion.matches, revision)) {
        this.options.onDriveMediaChange(target, Boolean(filename))
      }
      if (pivot.rotation.x !== animation.angle) {
        pivot.rotation.x = animation.angle
        this.renderer.shadowMap.needsUpdate = true
      }
    }
  }

  private updateKeyboard(now: number) {
    for (const [code, keycap] of this.keycaps) {
      const y = -KEY_TRAVEL * this.keyboard.depth(code, now, this.reducedMotion.matches)
      if (keycap.position.y !== y) {
        keycap.position.y = y
        this.renderer.shadowMap.needsUpdate = true
      }
    }
  }

  private readonly handleKeyboardActivity = (event: Event) => {
    this.keyboard.setKey((event as CustomEvent<VirtualKeyActivity>).detail, performance.now())
  }

  private readonly handleKeyboardRelease = (event: KeyboardEvent) => {
    this.keyboard.setKey({ code: event.code, isDown: false }, performance.now())
  }

  private readonly releaseKeyboard = () => {
    this.keyboard.releaseAll(performance.now())
  }

  private readonly handleKeyboardVisibility = () => {
    if (document.hidden) this.releaseKeyboard()
  }

  private readonly tick = (time: number) => {
    // Match the rest of the GUI, which never redraws faster than 60 fps.
    if (!this.visible || !this.pacer.shouldRender(time)) return
    const seconds = this.lastFrameTime === null ? 0 : Math.min(0.1, (time - this.lastFrameTime) / 1000)
    this.lastFrameTime = time
    this.stepAnimation(performance.now())
    this.moveWithKeys(seconds)
    this.controls.update(seconds)
    if (this.hoverPoint) {
      this.setHovered(this.pick(this.hoverPoint[0], this.hoverPoint[1]))
      this.hoverPoint = null
    }
    this.updateScreen()
    this.updateLamps()
    this.updateDoors(time)
    this.updateKeyboard(time)
    this.renderer.render(this.scene, this.camera)
    if (this.revealPending) {
      this.revealPending = false
      this.options.onLoad()
    }
  }

  private resize() {
    const { canvas } = this.options
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (width === 0 || height === 0) return
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private pick(clientX: number, clientY: number): VirtualSelectTarget | null {
    if (!this.model) return null
    const rect = this.options.canvas.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1)
    this.raycaster.setFromCamera(this.pointer, this.camera)
    // The nearest visible surface decides, so a drive behind the monitor or
    // the computer cannot be picked through them.
    const hit = this.raycaster.intersectObject(this.model, true).find(intersection => intersection.object.visible)
    if (hit && this.caseBody && isCaseLogoPoint(this.caseBody.worldToLocal(hit.point.clone()))) {
      return "settings"
    }
    for (let object = hit?.object ?? null; object; object = object.parent) {
      for (const [target, node] of this.selectable) {
        if (node === object) return target
      }
    }
    return null
  }

  private setHovered(target: VirtualSelectTarget | null) {
    if (target === this.hovered) return
    if (this.hovered && this.hovered !== "settings") {
      for (const material of this.hoverMaterials.get(this.hovered) ?? []) material.emissive.copy(NO_EMISSIVE)
    }
    this.hovered = target
    if (target && target !== "settings") {
      for (const material of this.hoverMaterials.get(target) ?? []) material.emissive.copy(HOVER_EMISSIVE)
    }
    this.updateCursor()
  }

  private updateCursor() {
    this.options.canvas.style.cursor = this.pointers.size > 0 ? "grabbing" : this.hovered ? "pointer" : "grab"
  }

  private readonly handlePointerDown = (event: PointerEvent) => {
    this.pendingTap = null
    this.pointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      time: performance.now(),
      button: event.button,
    })
    // A pinch or two-finger pan never ends in a tap, even when one finger lifts first.
    if (this.pointers.size > 1) this.multiTouch = true
    this.updateCursor()
  }

  private readonly handlePointerUp = (event: PointerEvent) => {
    const start = this.pointers.get(event.pointerId)
    this.pointers.delete(event.pointerId)
    const wasMultiTouch = this.multiTouch
    if (this.pointers.size === 0) this.multiTouch = false
    this.updateCursor()
    if (!start || wasMultiTouch || start.button !== 0) return
    if (!isTap(event.clientX - start.x, event.clientY - start.y,
      performance.now() - start.time, event.pointerType)) return
    const target = this.pick(event.clientX, event.clientY)
    this.pendingTap = { target, clientX: event.clientX, clientY: event.clientY }
  }

  private readonly handleClick = () => {
    const tap = this.pendingTap
    this.pendingTap = null
    if (!tap) return
    // Open on click, not pointerup: a touch's compatibility click would
    // otherwise land on the newly opened popup's dismissal overlay.
    if (tap.target && tap.target !== "settings") this.focusOn(tap.target)
    this.options.onSelect(tap.target, tap.clientX, tap.clientY)
  }

  private readonly handleContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    this.pendingTap = null
    const target = this.pick(event.clientX, event.clientY)
    if (target === "drive1" || target === "drive2") {
      this.options.onSelect(target, event.clientX, event.clientY)
    }
  }

  private readonly handlePointerCancel = (event: PointerEvent) => {
    this.pendingTap = null
    this.pointers.delete(event.pointerId)
    if (this.pointers.size === 0) this.multiTouch = false
    this.updateCursor()
  }

  private readonly handlePointerMove = (event: PointerEvent) => {
    if (event.pointerType !== "mouse" || this.pointers.size > 0) return
    this.hoverPoint = [event.clientX, event.clientY]
  }

  private readonly handlePointerLeave = () => {
    this.hoverPoint = null
    this.setHovered(null)
  }

  private readonly preventFocusChange = (event: MouseEvent) => {
    event.preventDefault()
  }

  private readonly handleKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return
    const step = getCameraMoveStep(event.code, event.key)
    if (!step) return
    event.preventDefault()
    this.keys.set(event.code, step)
    this.animation = null
  }

  private readonly handleKeyUp = (event: KeyboardEvent) => {
    this.keys.delete(event.code)
  }

  private readonly handleBlur = () => {
    this.keys.clear()
  }
}
