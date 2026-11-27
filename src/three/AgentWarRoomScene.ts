import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type {
  AgentId,
  AutoTradeProfile,
  Candle,
  LiquidationHeatmapSummary,
  OrderbookLevel,
  PendingAutoOrder,
  PipelineCycle,
  PipelineStage,
  Position,
  TechnicalIndicators,
  TimeframeKey,
} from '../engine/types';
import {
  createMasterCommandWallSurface,
  createWorkstationScreenSurface,
  paintAgentWorkstationScreen,
  paintMasterCommandWall,
  type ScreenRenderData,
} from './WarRoomScreens';
import {
  buildWarRoomArchitecture,
  createWarRoomPostProcessing,
  type PostProcessPipeline,
  type WarRoomArchitectureHandles,
} from './WarRoomEnvironment';
import {
  clampSpatialTooltipCoords,
  computeOrderbook3DBars,
  computePriceOrbitLevels,
  selectAiDirectorShot,
  type CameraPreset,
  type HologramLayerMode,
  type PriceOrbitLevel,
} from './warRoomSpatialMath';

export type { CameraPreset, HologramLayerMode };

export interface HoverAgentInfo {
  agentId: AgentId;
  title: string;
  screenX: number;
  screenY: number;
  visible: boolean;
}

export interface SceneSyncPayload {
  candles: Candle[];
  indicators?: TechnicalIndicators;
  cycle: PipelineCycle | null;
  activeStage: PipelineStage;
  selectedAgentId: AgentId | null;
  simSpeed: number;
  hasActivePosition: boolean;
  positionSide: 'LONG' | 'SHORT' | null;
  activePosition?: Position | null;
  pendingAutoOrder?: PendingAutoOrder | null;
  orderbookBids?: OrderbookLevel[];
  orderbookAsks?: OrderbookLevel[];
  liquidationHeatmap?: LiquidationHeatmapSummary | null;
  hologramLayer?: HologramLayerMode;
  aiDirector?: boolean;
  drawerOpen?: boolean;
  tradingTimeframe?: TimeframeKey;
  autoExecute?: boolean;
  autoTradeProfile?: AutoTradeProfile;
}

const AGENT_ORDER: AgentId[] = [
  'macro_scout',
  'quant_analyst',
  'orderflow_radar',
  'liquidity_hunter',
  'regime_sentinel',
  'strategy_architect',
  'risk_guardian',
  'execution_commander',
];

const AGENT_COLORS: Record<AgentId, number> = {
  macro_scout: 0x38bdf8,
  quant_analyst: 0x818cf8,
  orderflow_radar: 0x2dd4bf,
  liquidity_hunter: 0x22d3ee,
  regime_sentinel: 0xc084fc,
  strategy_architect: 0xa78bfa,
  risk_guardian: 0xf59e0b,
  execution_commander: 0x10b981,
};

const STAGE_ACTIVE_AGENT: Record<PipelineStage, AgentId> = {
  INGEST_MARKET: 'macro_scout',
  QUANT_CONFLUENCE: 'quant_analyst',
  ORDERFLOW_SCAN: 'orderflow_radar',
  LIQUIDITY_HUNT: 'liquidity_hunter',
  REGIME_AUDIT: 'regime_sentinel',
  STRATEGY_SYNTHESIS: 'strategy_architect',
  RISK_VETO_GATE: 'risk_guardian',
  EXECUTION_SYNC: 'execution_commander',
};

const AGENT_SHORT_LABELS: Record<AgentId, string> = {
  macro_scout: '01 · TRINH SÁT VĨ MÔ',
  quant_analyst: '02 · ĐỊNH LƯỢNG',
  orderflow_radar: '03 · SỔ LỆNH DEPTH',
  liquidity_hunter: '04 · SĂN THANH KHOẢN',
  regime_sentinel: '05 · GIÁM SÁT CHẾ ĐỘ',
  strategy_architect: '06 · CHIẾN LƯỢC',
  risk_guardian: '07 · KHIÊN RỦI RO',
  execution_commander: '08 · KHỚP LỆNH',
};

// Pre-allocated scratch math helpers (zero GC inside animation loop)
const _scratchVec3 = new THREE.Vector3();
const _scratchDir = new THREE.Vector3();
const _scratchProj = new THREE.Vector3();
const _scratchColor = new THREE.Color();

function detectSoftwareGl(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createCurvedDisplayGeometry(
  width: number,
  height: number,
  curveDepth: number,
  widthSegments = 24,
): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(width, height, widthSegments, 1);
  const pos = geo.attributes.position;
  const halfW = width * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const normX = halfW > 0 ? x / halfW : 0;
    // Concave forward curve (+Z at outer edges) with clean left-to-right UVs preserved
    const zOffset = curveDepth * normX * normX;
    pos.setZ(i, zOffset);
  }
  geo.computeVertexNormals();
  return geo;
}

function createFloorTelemetryTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  const radii = [120, 220, 320, 420, 485];
  radii.forEach((r, idx) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = idx === 3 ? 'rgba(245, 158, 11, 0.34)' : 'rgba(148, 163, 184, 0.18)';
    ctx.lineWidth = idx === 3 ? 2.5 : 1.5;
    if (idx === 1 || idx === 4) {
      ctx.setLineDash([8, 10]);
    } else {
      ctx.setLineDash([]);
    }
    ctx.stroke();
  });

  ctx.setLineDash([]);

  for (let i = 0; i < 72; i++) {
    const angle = (i / 72) * Math.PI * 2;
    const inner = i % 6 === 0 ? 458 : 472;
    const outer = 485;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    ctx.strokeStyle = i % 6 === 0 ? 'rgba(245, 158, 11, 0.45)' : 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = i % 6 === 0 ? 2 : 1;
    ctx.stroke();
  }

  // Octagonal radial axis lines aligned to 8 robot stations (+PI/8 corridor offset)
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2 - Math.PI / 2 + Math.PI / 8;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * 125, cy + Math.sin(angle) * 125);
    ctx.lineTo(cx + Math.cos(angle) * 425, cy + Math.sin(angle) * 425);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.28)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBitcoinDialTextures(maxAnisotropy: number): {
  colorTex: THREE.CanvasTexture;
  bumpTex: THREE.CanvasTexture;
} {
  const size = 512;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const ctx = cCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  const cx = size / 2;
  const cy = size / 2;

  const bg = ctx.createRadialGradient(cx, cy, 18, cx, cy, size * 0.48);
  bg.addColorStop(0, '#2a1f0d');
  bg.addColorStop(0.55, '#131926');
  bg.addColorStop(0.88, '#0c111d');
  bg.addColorStop(1, '#1a140a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#606060';
  bCtx.fillRect(0, 0, size, size);

  for (let r = 36; r < 236; r += 6) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = r % 24 === 0 ? 'rgba(251, 191, 36, 0.22)' : 'rgba(245, 158, 11, 0.06)';
    ctx.lineWidth = r % 24 === 0 ? 1.8 : 1;
    ctx.stroke();

    bCtx.beginPath();
    bCtx.arc(cx, cy, r, 0, Math.PI * 2);
    bCtx.strokeStyle = r % 24 === 0 ? '#b8b8b8' : '#787878';
    bCtx.lineWidth = 1.2;
    bCtx.stroke();
  }

  for (let i = 0; i < 60; i++) {
    const angle = (i / 60) * Math.PI * 2;
    const isMajor = i % 5 === 0;
    const r0 = isMajor ? 186 : 198;
    const r1 = 222;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
    ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
    ctx.strokeStyle = isMajor ? 'rgba(251, 191, 36, 0.65)' : 'rgba(245, 158, 11, 0.24)';
    ctx.lineWidth = isMajor ? 2.6 : 1.2;
    ctx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
    bCtx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
    bCtx.strokeStyle = isMajor ? '#e8e8e8' : '#9c9c9c';
    bCtx.lineWidth = isMajor ? 2.4 : 1.1;
    bCtx.stroke();
  }

  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const x = cx + Math.cos(a) * 168;
    const y = cy + Math.sin(a) * 168;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const colorTex = new THREE.CanvasTexture(cCanvas);
  colorTex.colorSpace = THREE.SRGBColorSpace;
  colorTex.anisotropy = maxAnisotropy;

  const bumpTex = new THREE.CanvasTexture(bCanvas);
  bumpTex.anisotropy = maxAnisotropy;

  return { colorTex, bumpTex };
}

function createBitcoinGlyphGeometry(): THREE.ExtrudeGeometry {
  const bShape = new THREE.Shape();
  bShape.moveTo(-0.28, -0.37);
  bShape.lineTo(0.05, -0.37);
  bShape.bezierCurveTo(0.24, -0.37, 0.31, -0.29, 0.31, -0.175);
  bShape.bezierCurveTo(0.31, -0.06, 0.24, -0.015, 0.145, 0.008);
  bShape.bezierCurveTo(0.225, 0.028, 0.275, 0.085, 0.275, 0.19);
  bShape.bezierCurveTo(0.275, 0.305, 0.205, 0.37, 0.035, 0.37);
  bShape.lineTo(-0.28, 0.37);
  bShape.lineTo(-0.28, 0.275);
  bShape.lineTo(-0.175, 0.275);
  bShape.lineTo(-0.175, -0.275);
  bShape.lineTo(-0.28, -0.275);
  bShape.closePath();

  const upperHole = new THREE.Path();
  upperHole.moveTo(-0.048, 0.278);
  upperHole.lineTo(-0.048, 0.058);
  upperHole.lineTo(0.03, 0.058);
  upperHole.bezierCurveTo(0.125, 0.058, 0.165, 0.105, 0.165, 0.168);
  upperHole.bezierCurveTo(0.165, 0.232, 0.125, 0.278, 0.03, 0.278);
  upperHole.closePath();
  bShape.holes.push(upperHole);

  const lowerHole = new THREE.Path();
  lowerHole.moveTo(-0.048, -0.045);
  lowerHole.lineTo(-0.048, -0.278);
  lowerHole.lineTo(0.048, -0.278);
  lowerHole.bezierCurveTo(0.155, -0.278, 0.195, -0.228, 0.195, -0.162);
  lowerHole.bezierCurveTo(0.195, -0.095, 0.155, -0.045, 0.048, -0.045);
  lowerHole.closePath();
  bShape.holes.push(lowerHole);

  const geo = new THREE.ExtrudeGeometry(bShape, {
    depth: 0.16,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.014,
    bevelSegments: 3,
    curveSegments: 24,
  });
  geo.translate(0, 0, -0.08);
  return geo;
}

function createAgentLabelTexture(label: string, accentHex: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  const hexStr = `#${accentHex.toString(16).padStart(6, '0')}`;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = 'rgba(10, 15, 26, 0.9)';
  ctx.strokeStyle = hexStr;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(8, 10, 496, 76, 16);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = hexStr;
  ctx.fillRect(24, 28, 8, 40);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '600 26px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 48, 49);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface AgentRig {
  id: AgentId;
  group: THREE.Group;
  robotGroup: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArmGroup: THREE.Group;
  rightArmGroup: THREE.Group;
  holoGlyphGroup: THREE.Group;
  accentMeshes: THREE.Mesh[];
  statusMaterial: THREE.MeshStandardMaterial;
  haloMesh: THREE.Mesh;
  proxyMesh: THREE.Mesh;
  nameplateSprite: THREE.Sprite;
  screenCanvas: HTMLCanvasElement;
  screenTexture: THREE.CanvasTexture;
  screenWorldAnchor: THREE.Object3D;
  position: THREE.Vector3;
}

interface DataPulseUnit {
  mesh: THREE.Mesh;
  curveIndex: number;
  progress: number;
  speed: number;
  active: boolean;
}

interface DepthTowerSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  targetHeight: number;
  targetIntensity: number;
}

interface OrbitRingSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  targetY: number;
  targetOpacity: number;
  targetScale: number;
  active: boolean;
}

export class AgentWarRoomScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private isSoftwareGl: boolean;
  private maxAnisotropy: number;

  private startTimeMs = performance.now();
  private lastFrameMs = performance.now();
  private frameId = 0;
  private disposed = false;

  private agentRigs = new Map<AgentId, AgentRig>();
  private interactables: THREE.Object3D[] = [];
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private lastHoverCheck = 0;
  private hoveredAgentId: AgentId | null = null;
  private lastHoverEmitMs = 0;

  // Architectural Rotunda & GPU Post-Processing
  private archHandles: WarRoomArchitectureHandles | null = null;
  private postProcess: PostProcessPipeline | null = null;

  // Giant Master Command Wall
  private masterWallCanvas!: HTMLCanvasElement;
  private masterWallTexture!: THREE.CanvasTexture;
  private masterWallFrameMat!: THREE.MeshStandardMaterial;
  private masterWallProxy!: THREE.Mesh;

  // Central BTC core animated parts + 3D Orderbook Depth + Price/Liquidation Orbit Rings
  private btcCoinGroup = new THREE.Group();
  private emitterMat!: THREE.MeshStandardMaterial;
  private coreBeaconMat!: THREE.MeshBasicMaterial;
  private gimbalOuter!: THREE.Mesh;
  private gimbalInner!: THREE.Mesh;
  private candleBars: Array<{ body: THREE.Mesh; wick: THREE.Mesh; mat: THREE.MeshStandardMaterial }> = [];
  private bidDepthTowers: DepthTowerSlot[] = [];
  private askDepthTowers: DepthTowerSlot[] = [];
  private depthGroup = new THREE.Group();
  private orbitRingSlots: OrbitRingSlot[] = [];
  private orbitGroup = new THREE.Group();
  private lastOrderbookImbalanceRatio = 0;

  // Collaboration conduits & live debate beams
  private conduits: Array<{
    from: AgentId | 'core';
    to: AgentId | 'core';
    curve: THREE.CatmullRomCurve3;
    material: THREE.MeshStandardMaterial;
  }> = [];
  private pulseUnits: DataPulseUnit[] = [];
  private debateBeams: Array<{
    mesh: THREE.Mesh;
    material: THREE.MeshBasicMaterial;
  }> = [];
  private shockwaveRing!: THREE.Mesh;
  private shockwaveMat!: THREE.MeshBasicMaterial;
  private shockwaveTimer = 0;

  // Camera transition targets (cancelled on OrbitControls 'start')
  private camTransitionActive = false;
  private currentPreset: CameraPreset = 'overview';
  private lastDrawerOpen: boolean | undefined = undefined;
  private lastDirectorKey = '';
  private camDesiredPos = new THREE.Vector3(0, 9.4, 19.2);
  private camDesiredTarget = new THREE.Vector3(0, 2.55, -1.8);

  // Synced state ref
  private syncState: SceneSyncPayload = {
    candles: [],
    cycle: null,
    activeStage: 'INGEST_MARKET',
    selectedAgentId: null,
    simSpeed: 1,
    hasActivePosition: false,
    positionSide: null,
    activePosition: null,
    pendingAutoOrder: null,
    orderbookBids: [],
    orderbookAsks: [],
    liquidationHeatmap: null,
    hologramLayer: 'ALL',
    aiDirector: false,
    drawerOpen: false,
    tradingTimeframe: '15m',
    autoExecute: true,
    autoTradeProfile: 'TIMEFRAME_ADAPTIVE',
  };
  private lastScreenRenderKey = '';
  private userMovedCamera = false;
  private pointerDownPos = { x: 0, y: 0 };
  private ambientField: THREE.Points | null = null;
  private lastCycleId = -1;

  private onSelectAgentCb: (agentId: AgentId | null) => void;
  private onHoverAgentCb?: (info: HoverAgentInfo | null) => void;
  private onUserOrbitStartCb?: () => void;
  private shadowTex: THREE.CanvasTexture;
  private floorTex: THREE.CanvasTexture;
  private coinDialTex: THREE.CanvasTexture;
  private coinBumpTex: THREE.CanvasTexture;
  private envTexture: THREE.Texture | null = null;
  private contextLost = false;
  private pageHidden = typeof document !== 'undefined' ? document.hidden : false;

  constructor(
    container: HTMLElement,
    onSelectAgent: (agentId: AgentId | null) => void,
    options?: {
      onHoverAgent?: (info: HoverAgentInfo | null) => void;
      onUserOrbitStart?: () => void;
    },
  ) {
    this.container = container;
    this.onSelectAgentCb = onSelectAgent;
    this.onHoverAgentCb = options?.onHoverAgent;
    this.onUserOrbitStartCb = options?.onUserOrbitStart;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: this.isSoftwareGl,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2),
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);
    this.renderer.setSize(width, height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060a12);
    this.scene.fog = new THREE.FogExp2(0x060a12, 0.012);

    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    this.envTexture = envTarget.texture;
    this.scene.environment = this.envTexture;
    pmremGenerator.dispose();

    // Framing overview shows all 8 Robot Workstations + BTC Core + unobstructed Giant Master Command Wall
    this.camDesiredPos.set(0, 9.4, 19.2);
    this.camDesiredTarget.set(0, 2.55, -1.8);
    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 200);
    this.camera.position.copy(this.camDesiredPos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(this.camDesiredTarget);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.rotateSpeed = 0.95;
    this.controls.zoomSpeed = 1.15;
    this.controls.panSpeed = 0.85;
    this.controls.minDistance = 2.4;
    this.controls.maxDistance = 48;
    this.controls.minPolarAngle = 0.03;
    this.controls.maxPolarAngle = Math.PI * 0.92;
    this.controls.addEventListener('start', () => {
      this.camTransitionActive = false;
      this.userMovedCamera = true;
      this.onUserOrbitStartCb?.();
    });

    this.shadowTex = createContactShadowTexture();
    this.maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.floorTex = createFloorTelemetryTexture(this.maxAnisotropy);
    const coinTextures = createBitcoinDialTextures(this.maxAnisotropy);
    this.coinDialTex = coinTextures.colorTex;
    this.coinBumpTex = coinTextures.bumpTex;

    this.setupLighting();
    this.archHandles = buildWarRoomArchitecture({
      scene: this.scene,
      maxAnisotropy: this.maxAnisotropy,
      isSoftwareGl: this.isSoftwareGl,
    });
    this.buildArenaFloor();
    this.buildAmbientOrbitalField();
    this.buildCentralBtcCore();
    this.buildOrderbookDepthAndOrbitRings();
    this.buildMasterCommandWall();
    this.buildAllAgents();
    this.buildConduitsAndPulses();
    this.buildShockwaveRing();
    this.refreshAllDisplayTextures();

    this.postProcess = createWarRoomPostProcessing({
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      width,
      height,
      isSoftwareGl: this.isSoftwareGl,
    });

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.updateSceneKinematics(0.016, 0.016, 0);
    this.controls.update();
    this.renderFrame();
    this.startLoop();
  }

  private setupLighting(): void {
    const keyLight = new THREE.DirectionalLight(0xfff1db, 2.25);
    keyLight.position.set(8, 15, 11);
    keyLight.castShadow = !this.isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 40;
    const d = 14;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    this.scene.add(keyLight);

    const hemi = new THREE.HemisphereLight(0x88b4e6, 0x0b111c, 1.0);
    this.scene.add(hemi);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.95);
    rimLight.position.set(-9, 9, -11);
    this.scene.add(rimLight);
  }

  private buildArenaFloor(): void {
    const baseGeo = new THREE.CylinderGeometry(20.5, 21.0, 0.38, 64);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x0b111d,
      roughness: 0.82,
      metalness: 0.3,
    });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = -0.22;
    baseMesh.receiveShadow = true;
    this.scene.add(baseMesh);

    const innerDeckGeo = new THREE.CylinderGeometry(10.2, 10.6, 0.18, 64);
    const innerDeckMat = new THREE.MeshStandardMaterial({
      color: 0x111a2a,
      roughness: 0.58,
      metalness: 0.45,
    });
    const innerDeck = new THREE.Mesh(innerDeckGeo, innerDeckMat);
    innerDeck.position.y = -0.06;
    innerDeck.receiveShadow = true;
    this.scene.add(innerDeck);

    const bezelGeo = new THREE.TorusGeometry(10.25, 0.045, 10, 64);
    const bezelMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.3,
      roughness: 0.3,
      metalness: 0.85,
    });
    const bezel = new THREE.Mesh(bezelGeo, bezelMat);
    bezel.rotation.x = Math.PI / 2;
    bezel.position.y = 0.025;
    this.scene.add(bezel);

    const overlayGeo = new THREE.PlaneGeometry(19.6, 19.6);
    const overlayMat = new THREE.MeshBasicMaterial({
      map: this.floorTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const overlay = new THREE.Mesh(overlayGeo, overlayMat);
    overlay.rotation.x = -Math.PI / 2;
    overlay.position.y = 0.032;
    this.scene.add(overlay);
  }

  private buildAmbientOrbitalField(): void {
    const count = 240;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const radius = 12.2 + ((i * 73) % 100) * 0.16;
      const theta = (i / count) * Math.PI * 2 * 3.7;
      const y = -2.2 + ((i * 37) % 100) * 0.13;
      positions[i * 3] = Math.cos(theta) * radius;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(theta) * radius;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0x7dd3fc,
      size: 0.09,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.ambientField = new THREE.Points(geo, mat);
    this.scene.add(this.ambientField);
  }

  private buildCentralBtcCore(): void {
    const coreGroup = new THREE.Group();
    coreGroup.position.set(0, 0.02, 0);

    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(2.6, 32),
      new THREE.MeshBasicMaterial({
        map: this.shadowTex,
        transparent: true,
        depthWrite: false,
      }),
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.015;
    coreGroup.add(shadowDisc);

    const octShape = new THREE.Shape();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const r = 1.98;
      if (i === 0) octShape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else octShape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    octShape.closePath();

    const plinthGeo = new THREE.ExtrudeGeometry(octShape, {
      depth: 0.34,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.08,
      bevelSegments: 2,
    });
    plinthGeo.rotateX(-Math.PI / 2);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x161f30,
      roughness: 0.72,
      metalness: 0.35,
    });
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    coreGroup.add(plinth);

    const collarGeo = new THREE.CylinderGeometry(1.36, 1.54, 0.24, 32);
    const collarMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.28,
      metalness: 0.88,
    });
    const collar = new THREE.Mesh(collarGeo, collarMat);
    collar.position.y = 0.52;
    collar.castShadow = true;
    coreGroup.add(collar);

    const ringGeo = new THREE.TorusGeometry(1.3, 0.045, 12, 48);
    this.emitterMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.4,
      roughness: 0.2,
      metalness: 0.5,
    });
    const emitterRing = new THREE.Mesh(ringGeo, this.emitterMat);
    emitterRing.rotation.x = Math.PI / 2;
    emitterRing.position.y = 0.66;
    coreGroup.add(emitterRing);

    const beaconGeo = new THREE.CylinderGeometry(1.16, 1.26, 3.0, 32, 1, true);
    this.coreBeaconMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const coreBeacon = new THREE.Mesh(beaconGeo, this.coreBeaconMat);
    coreBeacon.position.y = 2.15;
    coreGroup.add(coreBeacon);

    const gimbalMat = new THREE.MeshPhysicalMaterial({
      color: 0xfbbf24,
      roughness: 0.16,
      metalness: 0.92,
      clearcoat: 0.8,
      clearcoatRoughness: 0.12,
    });
    this.gimbalOuter = new THREE.Mesh(
      new THREE.TorusGeometry(1.38, 0.024, 12, 64),
      collarMat,
    );
    this.gimbalOuter.position.y = 1.6;
    this.gimbalOuter.rotation.set(Math.PI / 2 - 0.16, 0, 0);
    coreGroup.add(this.gimbalOuter);

    this.gimbalInner = new THREE.Mesh(
      new THREE.TorusGeometry(1.12, 0.02, 12, 56),
      gimbalMat,
    );
    this.gimbalInner.position.y = 2.14;
    this.gimbalInner.rotation.set(Math.PI / 2 + 0.18, 0.15, 0);
    coreGroup.add(this.gimbalInner);

    this.btcCoinGroup.position.set(0, 2.18, 0);
    const coinGoldMat = new THREE.MeshPhysicalMaterial({
      color: 0xf7931a,
      emissive: 0x9a3412,
      emissiveIntensity: 0.24,
      roughness: 0.16,
      metalness: 0.94,
      clearcoat: 1.0,
      clearcoatRoughness: 0.1,
      anisotropy: 0.85,
    });
    const champagneGoldMat = new THREE.MeshPhysicalMaterial({
      color: 0xfbbf24,
      emissive: 0xb45309,
      emissiveIntensity: 0.32,
      roughness: 0.12,
      metalness: 0.95,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    const coinDialMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.coinDialTex,
      bumpMap: this.coinBumpTex,
      bumpScale: 0.018,
      roughness: 0.56,
      metalness: 0.34,
    });

    const rimPoints = [
      new THREE.Vector2(0.58, -0.055),
      new THREE.Vector2(0.66, -0.095),
      new THREE.Vector2(0.76, -0.095),
      new THREE.Vector2(0.79, -0.068),
      new THREE.Vector2(0.79, 0.068),
      new THREE.Vector2(0.76, 0.095),
      new THREE.Vector2(0.66, 0.095),
      new THREE.Vector2(0.58, 0.055),
    ];
    const coinRimGeo = new THREE.LatheGeometry(rimPoints, 48);
    coinRimGeo.rotateX(Math.PI / 2);
    const coinRimMesh = new THREE.Mesh(coinRimGeo, coinGoldMat);
    coinRimMesh.castShadow = true;
    this.btcCoinGroup.add(coinRimMesh);

    const dialPlateGeo = new THREE.CylinderGeometry(0.64, 0.64, 0.108, 48);
    dialPlateGeo.rotateX(Math.PI / 2);
    const dialPlate = new THREE.Mesh(dialPlateGeo, coinDialMat);
    this.btcCoinGroup.add(dialPlate);

    for (const zSign of [-1, 1]) {
      const innerBezel = new THREE.Mesh(
        new THREE.TorusGeometry(0.625, 0.02, 10, 48),
        champagneGoldMat,
      );
      innerBezel.position.z = zSign * 0.062;
      this.btcCoinGroup.add(innerBezel);
    }

    const fluteCount = 48;
    const fluteGeo = new THREE.BoxGeometry(0.022, 0.022, 0.132);
    const fluteInstanced = new THREE.InstancedMesh(fluteGeo, champagneGoldMat, fluteCount);
    const fluteDummy = new THREE.Object3D();
    for (let i = 0; i < fluteCount; i++) {
      const a = (i / fluteCount) * Math.PI * 2;
      fluteDummy.position.set(Math.cos(a) * 0.792, Math.sin(a) * 0.792, 0);
      fluteDummy.rotation.set(0, 0, a);
      fluteDummy.updateMatrix();
      fluteInstanced.setMatrixAt(i, fluteDummy.matrix);
    }
    fluteInstanced.instanceMatrix.needsUpdate = true;
    fluteInstanced.computeBoundingSphere();
    this.btcCoinGroup.add(fluteInstanced);

    const emblemGroup = new THREE.Group();
    emblemGroup.rotation.z = -0.244;
    emblemGroup.scale.setScalar(1.14);

    const bGlyphGeo = createBitcoinGlyphGeometry();
    const bGlyphMesh = new THREE.Mesh(bGlyphGeo, champagneGoldMat);
    bGlyphMesh.castShadow = true;
    emblemGroup.add(bGlyphMesh);

    const prongShape = new THREE.Shape();
    const pw = 0.038;
    const ph = 0.09;
    prongShape.moveTo(-pw, -ph);
    prongShape.lineTo(pw, -ph);
    prongShape.lineTo(pw, ph);
    prongShape.lineTo(-pw, ph);
    prongShape.closePath();

    const prongGeo = new THREE.ExtrudeGeometry(prongShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.011,
      bevelSegments: 2,
    });
    prongGeo.translate(0, 0, -0.08);

    const prongCoords: Array<[number, number]> = [
      [-0.08, 0.405],
      [0.065, 0.405],
      [-0.08, -0.405],
      [0.065, -0.405],
    ];
    for (const [px, py] of prongCoords) {
      const prong = new THREE.Mesh(prongGeo, champagneGoldMat);
      prong.position.set(px, py, 0);
      emblemGroup.add(prong);
    }

    this.btcCoinGroup.add(emblemGroup);
    coreGroup.add(this.btcCoinGroup);

    const candleArcCount = 24;
    const arcRadius = 2.55;
    for (let i = 0; i < candleArcCount; i++) {
      const t = i / (candleArcCount - 1);
      const angle = THREE.MathUtils.lerp(-Math.PI * 0.78, Math.PI * 0.78, t) + Math.PI / 2;
      const mat = new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: 0x10b981,
        emissiveIntensity: 0.45,
        roughness: 0.3,
        metalness: 0.4,
      });
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.5, 0.15), mat);
      const wick = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.75, 6), mat);

      const x = Math.cos(angle) * arcRadius;
      const z = Math.sin(angle) * arcRadius;
      body.position.set(x, 0.9, z);
      wick.position.set(x, 0.9, z);
      body.lookAt(0, 0.9, 0);

      coreGroup.add(body);
      coreGroup.add(wick);
      this.candleBars.push({ body, wick, mat });
    }

    // Raycast proxy so clicking the central BTC Hologram flies straight to BTC Core preset
    const btcProxy = new THREE.Mesh(
      new THREE.CylinderGeometry(2.15, 2.15, 3.2, 16),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    btcProxy.position.set(0, 1.6, 0);
    btcProxy.layers.set(1);
    btcProxy.userData.preset = 'btc_core';
    coreGroup.add(btcProxy);
    this.interactables.push(btcProxy);

    this.scene.add(coreGroup);
  }

  private buildOrderbookDepthAndOrbitRings(): void {
    // 1. Live 3D Orderbook Depth Towers flanking BTC Core (10 Bid emerald left wing + 10 Ask rose right wing)
    const barGeo = new THREE.BoxGeometry(0.2, 1.0, 0.28);
    const barCount = 10;
    const depthRadius = 3.68;

    for (let i = 0; i < barCount; i++) {
      const t = i / (barCount - 1);
      // Bids fan cleanly on left flank (122 deg -> 232 deg)
      const bidAngle = THREE.MathUtils.lerp(THREE.MathUtils.degToRad(122), THREE.MathUtils.degToRad(232), t);
      const bidMat = new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: 0x10b981,
        emissiveIntensity: 0.78,
        roughness: 0.26,
        metalness: 0.42,
        transparent: true,
        opacity: 0.84,
      });
      const bidMesh = new THREE.Mesh(barGeo, bidMat);
      bidMesh.position.set(Math.cos(bidAngle) * depthRadius, 0.22, Math.sin(bidAngle) * depthRadius);
      bidMesh.lookAt(0, 0.22, 0);
      this.depthGroup.add(bidMesh);
      this.bidDepthTowers.push({
        mesh: bidMesh,
        mat: bidMat,
        targetHeight: 0.35,
        targetIntensity: 0.65,
      });

      // Asks fan symmetrically on right flank (+58 deg -> -52 deg)
      const askAngle = THREE.MathUtils.lerp(THREE.MathUtils.degToRad(58), THREE.MathUtils.degToRad(-52), t);
      const askMat = new THREE.MeshStandardMaterial({
        color: 0xf43f5e,
        emissive: 0xf43f5e,
        emissiveIntensity: 0.78,
        roughness: 0.26,
        metalness: 0.42,
        transparent: true,
        opacity: 0.84,
      });
      const askMesh = new THREE.Mesh(barGeo, askMat);
      askMesh.position.set(Math.cos(askAngle) * depthRadius, 0.22, Math.sin(askAngle) * depthRadius);
      askMesh.lookAt(0, 0.22, 0);
      this.depthGroup.add(askMesh);
      this.askDepthTowers.push({
        mesh: askMesh,
        mat: askMat,
        targetHeight: 0.35,
        targetIntensity: 0.65,
      });
    }

    this.scene.add(this.depthGroup);

    // 2. Pool of 8 Holographic Price Orbit Rings (Spot, Entry, SL, TP1, TP2, Pullback, Short/Long Liq Magnet)
    const ringGeo = new THREE.TorusGeometry(1.0, 0.011, 8, 72);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = 1.2;
      mesh.visible = false;
      this.orbitGroup.add(mesh);
      this.orbitRingSlots.push({
        mesh,
        mat,
        targetY: 1.2,
        targetOpacity: 0,
        targetScale: 2.8,
        active: false,
      });
    }
    this.scene.add(this.orbitGroup);
  }

  private buildMasterCommandWall(): void {
    const wallGroup = new THREE.Group();
    wallGroup.position.set(0, 0, -10.85);

    const structuralMat = new THREE.MeshStandardMaterial({
      color: 0x161f30,
      roughness: 0.62,
      metalness: 0.42,
    });
    const brushedTitanium = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.24,
      metalness: 0.9,
    });
    this.masterWallFrameMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.65,
      roughness: 0.2,
      metalness: 0.6,
    });

    // Twin grounded architectural monolith support towers positioned cleanly BEHIND the curved display
    for (const side of [-1, 1]) {
      const xPos = side * 5.25;
      const zPos = -0.82;

      const shadowDisc = new THREE.Mesh(
        new THREE.CircleGeometry(1.5, 24),
        new THREE.MeshBasicMaterial({
          map: this.shadowTex,
          transparent: true,
          depthWrite: false,
        }),
      );
      shadowDisc.rotation.x = -Math.PI / 2;
      shadowDisc.position.set(xPos, 0.015, zPos);
      wallGroup.add(shadowDisc);

      const footPlinth = new THREE.Mesh(
        new THREE.BoxGeometry(1.45, 0.38, 1.55),
        structuralMat,
      );
      footPlinth.position.set(xPos, 0.19, zPos);
      footPlinth.castShadow = true;
      footPlinth.receiveShadow = true;
      wallGroup.add(footPlinth);

      const column = new THREE.Mesh(
        new THREE.BoxGeometry(0.52, 6.2, 0.64),
        brushedTitanium,
      );
      column.position.set(xPos, 3.3, zPos);
      column.castShadow = true;
      wallGroup.add(column);

      const trimStrip = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 5.4, 0.14),
        this.masterWallFrameMat,
      );
      trimStrip.position.set(xPos + side * 0.27, 3.4, zPos + 0.05);
      wallGroup.add(trimStrip);

      // Rear cantilevered steel mounting strut bridging tower cleanly into curved wall backing
      const rearArm = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.42, 1.35),
        structuralMat,
      );
      rearArm.position.set(xPos, 5.5, -0.18);
      wallGroup.add(rearArm);
    }

    // Elevated rear structural crossbeam behind the lower edge of the screen
    const crossBeam = new THREE.Mesh(
      new THREE.BoxGeometry(11.6, 0.34, 0.56),
      structuralMat,
    );
    crossBeam.position.set(0, 2.55, -0.55);
    crossBeam.castShadow = true;
    wallGroup.add(crossBeam);

    // Sleek Curved Panoramic OLED Chassis & Bezel
    const screenW = 14.4;
    const screenH = 5.4;
    const curveDepth = 1.25;
    const screenCenterY = 5.5;

    const backingGeo = createCurvedDisplayGeometry(screenW + 0.34, screenH + 0.34, curveDepth, 28);
    const backingMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.45,
      metalness: 0.78,
      side: THREE.DoubleSide,
    });
    const backingMesh = new THREE.Mesh(backingGeo, backingMat);
    backingMesh.position.set(0, screenCenterY, -0.06);
    backingMesh.castShadow = true;
    wallGroup.add(backingMesh);

    // Top & Bottom Illuminated Bezel Rails
    for (const ySign of [-1, 1]) {
      const railGeo = createCurvedDisplayGeometry(screenW + 0.36, 0.08, curveDepth, 28);
      const rail = new THREE.Mesh(railGeo, this.masterWallFrameMat);
      rail.position.set(0, screenCenterY + ySign * (screenH * 0.5 + 0.13), 0.01);
      wallGroup.add(rail);
    }

    // Rear architectural cooling ribs (looks sleek when user orbits behind the wall)
    for (let r = -2; r <= 2; r++) {
      const rib = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, screenH * 0.72, 0.22),
        brushedTitanium,
      );
      const rx = r * 2.45;
      const rz = -0.22 + curveDepth * Math.pow(rx / (screenW * 0.5), 2);
      rib.position.set(rx, screenCenterY, rz);
      wallGroup.add(rib);
    }

    // Crisp 1920x720 Live Display Surface
    const surface = createMasterCommandWallSurface(this.maxAnisotropy);
    this.masterWallCanvas = surface.canvas;
    this.masterWallTexture = surface.texture;

    const screenGeo = createCurvedDisplayGeometry(screenW, screenH, curveDepth, 32);
    const screenMat = new THREE.MeshBasicMaterial({
      map: this.masterWallTexture,
      toneMapped: false,
    });
    const screenMesh = new THREE.Mesh(screenGeo, screenMat);
    screenMesh.position.set(0, screenCenterY, 0.02);
    wallGroup.add(screenMesh);

    // Raycast proxy so clicking the Giant Screen glides camera directly to Command Wall view
    this.masterWallProxy = new THREE.Mesh(
      new THREE.BoxGeometry(screenW, screenH, 0.6),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.masterWallProxy.position.set(0, screenCenterY, 0.3);
    this.masterWallProxy.layers.set(1);
    this.masterWallProxy.userData.preset = 'command_wall';
    wallGroup.add(this.masterWallProxy);
    this.interactables.push(this.masterWallProxy);

    this.scene.add(wallGroup);
  }

  private buildAllAgents(): void {
    const stationRadius = 6.75;

    // Offset by +PI/8 so two north stations flank center symmetrically, keeping clear sightline to Giant Wall
    AGENT_ORDER.forEach((agentId, idx) => {
      const angle = (idx / AGENT_ORDER.length) * Math.PI * 2 - Math.PI / 2 + Math.PI / 8;
      const x = Math.cos(angle) * stationRadius;
      const z = Math.sin(angle) * stationRadius;

      const rig = this.createCompositeAgentRig(agentId, new THREE.Vector3(x, 0.02, z));
      rig.group.lookAt(0, 0.02, 0);

      this.scene.add(rig.group);
      this.agentRigs.set(agentId, rig);
      this.interactables.push(rig.proxyMesh);
    });
  }

  private createCompositeAgentRig(agentId: AgentId, pos: THREE.Vector3): AgentRig {
    const accentHex = AGENT_COLORS[agentId];
    const group = new THREE.Group();
    group.position.copy(pos);

    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(1.6, 24),
      new THREE.MeshBasicMaterial({
        map: this.shadowTex,
        transparent: true,
        depthWrite: false,
      }),
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.015;
    group.add(shadowDisc);

    const matteDark = new THREE.MeshStandardMaterial({
      color: 0x161f30,
      roughness: 0.72,
      metalness: 0.28,
    });
    const armorSlate = new THREE.MeshStandardMaterial({
      color: 0x243147,
      roughness: 0.44,
      metalness: 0.62,
    });
    const brushedMetal = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.24,
      metalness: 0.9,
    });
    const visorGlass = new THREE.MeshPhysicalMaterial({
      color: 0x090f1d,
      roughness: 0.08,
      metalness: 0.15,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    });
    const statusMaterial = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: 0.95,
      roughness: 0.22,
      metalness: 0.5,
    });

    const accentMeshes: THREE.Mesh[] = [];

    // Station Ground Deck Platform (grounded flush at y=0)
    const deckBase = new THREE.Mesh(
      new THREE.CylinderGeometry(1.24, 1.38, 0.2, 8),
      matteDark,
    );
    deckBase.position.y = 0.1;
    deckBase.castShadow = true;
    deckBase.receiveShadow = true;
    group.add(deckBase);

    const statusRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.22, 0.032, 10, 32),
      statusMaterial,
    );
    statusRing.rotation.x = Math.PI / 2;
    statusRing.position.y = 0.21;
    group.add(statusRing);
    accentMeshes.push(statusRing);

    // =========================================================================
    // 1. ARTICULATED HUMANOID QUANT ROBOT standing centered behind workstation
    // =========================================================================
    const robotGroup = new THREE.Group();
    robotGroup.position.set(0, 0.2, -0.5);
    robotGroup.rotation.y = 0.05; // Centered natural stance facing curved OLED screen

    // Articulated Boots & Legs
    for (const legSide of [-1, 1]) {
      const lx = legSide * 0.17;
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.11, 0.28), matteDark);
      boot.position.set(lx, 0.055, 0.04);
      boot.castShadow = true;
      robotGroup.add(boot);

      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.42, 10), armorSlate);
      shin.position.set(lx, 0.31, 0);
      shin.castShadow = true;
      robotGroup.add(shin);

      const knee = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 10), brushedMetal);
      knee.position.set(lx, 0.52, 0.02);
      robotGroup.add(knee);

      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.068, 0.36, 10), armorSlate);
      thigh.position.set(lx, 0.7, 0);
      thigh.castShadow = true;
      robotGroup.add(thigh);
    }

    // Pelvis & Waist Articulation
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.26), matteDark);
    pelvis.position.set(0, 0.9, 0);
    pelvis.castShadow = true;
    robotGroup.add(pelvis);

    const waistJoint = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.16, 12), brushedMetal);
    waistJoint.position.set(0, 1.03, 0);
    robotGroup.add(waistJoint);

    // Upper Torso + Chest Telemetry Core + Arms
    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, 1.1, 0);

    const chestArmor = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.5, 0.32), armorSlate);
    chestArmor.position.set(0, 0.24, 0);
    chestArmor.castShadow = true;
    torsoGroup.add(chestArmor);

    const chestPlate = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.06), brushedMetal);
    chestPlate.position.set(0, 0.27, 0.16);
    torsoGroup.add(chestPlate);

    const chestCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), statusMaterial);
    chestCore.position.set(0, 0.28, 0.2);
    torsoGroup.add(chestCore);

    const shoulderYoke = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.12, 0.28), brushedMetal);
    shoulderYoke.position.set(0, 0.45, 0);
    shoulderYoke.castShadow = true;
    torsoGroup.add(shoulderYoke);

    // Articulated Left & Right Robot Arms reaching smoothly toward workstation keyboard
    const buildArm = (side: -1 | 1): THREE.Group => {
      const armPivot = new THREE.Group();
      armPivot.position.set(side * 0.42, 0.42, 0);

      const pauldron = new THREE.Mesh(new THREE.SphereGeometry(0.105, 12, 10), brushedMetal);
      armPivot.add(pauldron);

      const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.3, 10), armorSlate);
      upperArm.position.set(0, -0.15, 0.04);
      upperArm.rotation.x = -0.32;
      armPivot.add(upperArm);

      const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), brushedMetal);
      elbow.position.set(0, -0.29, 0.1);
      armPivot.add(elbow);

      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.042, 0.28, 10), armorSlate);
      forearm.position.set(-side * 0.05, -0.36, 0.26);
      forearm.rotation.x = Math.PI * 0.44;
      forearm.rotation.z = side * 0.2;
      armPivot.add(forearm);

      const handGlow = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.045, 0.095), statusMaterial);
      handGlow.position.set(-side * 0.08, -0.4, 0.4);
      armPivot.add(handGlow);

      return armPivot;
    };

    const leftArmGroup = buildArm(-1);
    const rightArmGroup = buildArm(1);
    torsoGroup.add(leftArmGroup);
    torsoGroup.add(rightArmGroup);

    // Sculpted Robot Head + Optical Visor + Role Hardware Crest
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.12, 10), brushedMetal);
    neck.position.set(0, 0.54, 0);
    torsoGroup.add(neck);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.73, 0.02);

    const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.32, 0.42), brushedMetal);
    helmet.castShadow = true;
    headGroup.add(helmet);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.06), visorGlass);
    visor.position.set(0, 0.01, 0.2);
    headGroup.add(visor);

    const visorEyeStrip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.045, 0.025), statusMaterial);
    visorEyeStrip.position.set(0, 0.01, 0.23);
    headGroup.add(visorEyeStrip);
    accentMeshes.push(visorEyeStrip);

    // Role-specific Robot Head Crest / Sensor Silhouttes
    if (agentId === 'macro_scout') {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.28, 8), brushedMetal);
      mast.position.set(0, 0.26, -0.04);
      headGroup.add(mast);

      const dish = new THREE.Mesh(
        new THREE.SphereGeometry(0.2, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.42),
        brushedMetal,
      );
      dish.position.set(0, 0.4, 0.02);
      dish.rotation.x = Math.PI * 0.36;
      headGroup.add(dish);

      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.14, 8), statusMaterial);
      horn.position.set(0, 0.44, 0.09);
      headGroup.add(horn);
      accentMeshes.push(horn);
    } else if (agentId === 'quant_analyst') {
      for (let b = -1; b <= 1; b++) {
        const blade = new THREE.Mesh(
          new THREE.BoxGeometry(0.06, 0.28, 0.18),
          b === 0 ? statusMaterial : brushedMetal,
        );
        blade.position.set(b * 0.14, 0.28 + (b === 0 ? 0.05 : 0), 0);
        headGroup.add(blade);
        if (b === 0) accentMeshes.push(blade);
      }
    } else if (agentId === 'orderflow_radar') {
      const sonarOuter = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.02, 8, 24), statusMaterial);
      sonarOuter.position.y = 0.06;
      headGroup.add(sonarOuter);
      accentMeshes.push(sonarOuter);
    } else if (agentId === 'liquidity_hunter') {
      for (const s of [-1, 1]) {
        const earBlade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.36, 0.2), brushedMetal);
        earBlade.position.set(s * 0.27, 0.12, 0);
        earBlade.rotation.z = s * 0.25;
        headGroup.add(earBlade);
      }
      const reticle = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.018, 8, 4), statusMaterial);
      reticle.position.set(0, 0.36, 0.04);
      headGroup.add(reticle);
      accentMeshes.push(reticle);
    } else if (agentId === 'regime_sentinel') {
      const gyro = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.02, 8, 28), brushedMetal);
      gyro.rotation.x = Math.PI / 3;
      gyro.position.set(0, 0.24, 0);
      headGroup.add(gyro);

      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), statusMaterial);
      gem.position.set(0, 0.32, 0);
      headGroup.add(gem);
      accentMeshes.push(gem);
    } else if (agentId === 'strategy_architect') {
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(0.13, 0), statusMaterial);
      crown.position.set(0, 0.34, 0);
      headGroup.add(crown);
      accentMeshes.push(crown);
    } else if (agentId === 'risk_guardian') {
      for (const s of [-1, 1]) {
        const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 0.2), matteDark);
        pylon.position.set(s * 0.32, 0.06, 0.04);
        headGroup.add(pylon);
      }
      const shield = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), statusMaterial);
      shield.position.set(0, 0.36, 0);
      headGroup.add(shield);
      accentMeshes.push(shield);
    } else if (agentId === 'execution_commander') {
      const crest = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.26, 6), statusMaterial);
      crest.position.set(0, 0.33, 0);
      headGroup.add(crest);
      accentMeshes.push(crest);
    }

    torsoGroup.add(headGroup);
    robotGroup.add(torsoGroup);
    group.add(robotGroup);

    // =========================================================================
    // 2. MODERN HOLOGRAPHIC DESK + SLEEK CURVED OLED WORKSTATION MONITOR
    // =========================================================================
    const deskGroup = new THREE.Group();
    deskGroup.position.set(0, 0.2, 0.56);
    deskGroup.rotation.y = Math.PI; // Directly faces the Robot Operator (-Z)

    // Sleek Pedestal Desk Stand
    const deskStand = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 0.96, 12), brushedMetal);
    deskStand.position.set(0, 0.48, 0.12);
    deskStand.castShadow = true;
    deskGroup.add(deskStand);

    // Tilted Glass Holo-Keyboard Surface right beneath Robot's articulated hands
    const keyboardDeck = new THREE.Mesh(
      new THREE.BoxGeometry(1.14, 0.045, 0.46),
      matteDark,
    );
    keyboardDeck.position.set(0, 0.96, 0.24);
    keyboardDeck.rotation.x = 0.2;
    deskGroup.add(keyboardDeck);

    const holoKeyStrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.88, 0.015, 0.24),
      statusMaterial,
    );
    holoKeyStrip.position.set(0, 0.986, 0.25);
    holoKeyStrip.rotation.x = 0.2;
    deskGroup.add(holoKeyStrip);

    // Cantilevered Monitor Neck
    const monitorNeck = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.48, 0.08), brushedMetal);
    monitorNeck.position.set(0, 1.24, -0.02);
    monitorNeck.rotation.x = -0.16;
    deskGroup.add(monitorNeck);

    // Curved Glass OLED Display Frame + Crisp 512x320 Live CanvasTexture
    const monW = 1.66;
    const monH = 1.04;
    const monCurve = 0.16;
    const monitorCenterY = 1.66;

    const monitorShellGeo = createCurvedDisplayGeometry(monW + 0.08, monH + 0.08, monCurve, 18);
    const monitorShellMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.35,
      metalness: 0.82,
      side: THREE.DoubleSide,
    });
    const monitorShell = new THREE.Mesh(monitorShellGeo, monitorShellMat);
    monitorShell.position.set(0, monitorCenterY, -0.06);
    deskGroup.add(monitorShell);

    const screenSurface = createWorkstationScreenSurface(this.maxAnisotropy);
    const frontScreenGeo = createCurvedDisplayGeometry(monW, monH, monCurve, 20);
    const frontScreenMat = new THREE.MeshBasicMaterial({
      map: screenSurface.texture,
      toneMapped: false,
    });
    const frontScreen = new THREE.Mesh(frontScreenGeo, frontScreenMat);
    frontScreen.position.set(0, monitorCenterY, -0.035);
    deskGroup.add(frontScreen);

    // Subtle crisp outer holographic glass mirror pane on back so north stations remain legible too
    const rearGlassGeo = createCurvedDisplayGeometry(monW * 0.96, monH * 0.96, -monCurve * 0.7, 16);
    const rearGlassMat = new THREE.MeshBasicMaterial({
      map: screenSurface.texture,
      transparent: true,
      opacity: 0.9,
      toneMapped: false,
    });
    const rearGlass = new THREE.Mesh(rearGlassGeo, rearGlassMat);
    rearGlass.rotation.y = Math.PI;
    rearGlass.position.set(0, monitorCenterY, -0.088);
    deskGroup.add(rearGlass);

    // Sleek Angled Holographic Side-Wing Displays & Under-Desk Accent Strip
    for (const wingSide of [-1, 1]) {
      const wingPanel = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.64, 0.045),
        monitorShellMat,
      );
      wingPanel.position.set(wingSide * 1.06, monitorCenterY - 0.05, 0.08);
      wingPanel.rotation.y = -wingSide * 0.42;
      deskGroup.add(wingPanel);

      const wingGlow = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.52, 0.015),
        statusMaterial,
      );
      wingGlow.position.set(wingSide * 1.06, monitorCenterY - 0.05, 0.11);
      wingGlow.rotation.y = -wingSide * 0.42;
      deskGroup.add(wingGlow);
    }

    const underDeskStrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.96, 0.024, 0.04),
      statusMaterial,
    );
    underDeskStrip.position.set(0, 0.88, 0.36);
    deskGroup.add(underDeskStrip);

    // Floating 3D Specialist Role Hologram Glyph hovering above workstation
    const holoGlyphGroup = new THREE.Group();
    holoGlyphGroup.position.set(0, 2.38, -0.04);
    const glyphRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.22, 0.014, 8, 28),
      statusMaterial,
    );
    glyphRing.rotation.x = Math.PI / 2;
    holoGlyphGroup.add(glyphRing);

    const glyphCoreGeo =
      agentId === 'risk_guardian' || agentId === 'regime_sentinel'
        ? new THREE.OctahedronGeometry(0.11, 0)
        : agentId === 'strategy_architect'
          ? new THREE.IcosahedronGeometry(0.11, 0)
          : agentId === 'execution_commander'
            ? new THREE.ConeGeometry(0.1, 0.2, 6)
            : new THREE.TetrahedronGeometry(0.12, 0);
    const glyphCore = new THREE.Mesh(glyphCoreGeo, statusMaterial);
    glyphCore.position.y = 0.05;
    holoGlyphGroup.add(glyphCore);
    deskGroup.add(holoGlyphGroup);

    const screenWorldAnchor = new THREE.Object3D();
    screenWorldAnchor.position.set(0, monitorCenterY + 0.35, 0);
    deskGroup.add(screenWorldAnchor);

    group.add(deskGroup);

    // Floor Selection Halo
    const haloMesh = new THREE.Mesh(
      new THREE.RingGeometry(1.42, 1.58, 32),
      new THREE.MeshBasicMaterial({
        color: accentHex,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.25,
        depthWrite: false,
      }),
    );
    haloMesh.rotation.x = -Math.PI / 2;
    haloMesh.position.y = 0.03;
    group.add(haloMesh);

    // Simplified Raycast Proxy on Layer 1
    const proxyMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(1.55, 1.55, 2.85, 12),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    proxyMesh.position.y = 1.4;
    proxyMesh.layers.set(1);
    proxyMesh.userData.agentId = agentId;
    group.add(proxyMesh);

    // Floating Nameplate Sprite cleanly above Robot + Screen
    const labelTex = createAgentLabelTexture(AGENT_SHORT_LABELS[agentId], accentHex);
    const labelMat = new THREE.SpriteMaterial({
      map: labelTex,
      transparent: true,
      depthWrite: false,
    });
    const nameplateSprite = new THREE.Sprite(labelMat);
    nameplateSprite.position.set(0, 3.05, 0);
    nameplateSprite.scale.set(2.35, 0.44, 1);
    group.add(nameplateSprite);

    return {
      id: agentId,
      group,
      robotGroup,
      torsoGroup,
      headGroup,
      leftArmGroup,
      rightArmGroup,
      holoGlyphGroup,
      accentMeshes,
      statusMaterial,
      haloMesh,
      proxyMesh,
      nameplateSprite,
      screenCanvas: screenSurface.canvas,
      screenTexture: screenSurface.texture,
      screenWorldAnchor,
      position: pos.clone(),
    };
  }

  private buildConduitsAndPulses(): void {
    const links: Array<[AgentId | 'core', AgentId | 'core']> = [
      ['macro_scout', 'quant_analyst'],
      ['quant_analyst', 'orderflow_radar'],
      ['orderflow_radar', 'liquidity_hunter'],
      ['liquidity_hunter', 'regime_sentinel'],
      ['regime_sentinel', 'strategy_architect'],
      ['strategy_architect', 'risk_guardian'],
      ['risk_guardian', 'execution_commander'],
      ['execution_commander', 'core'],
    ];

    const coreFeeds: Array<[AgentId | 'core', AgentId | 'core']> = [
      ['core', 'macro_scout'],
      ['core', 'quant_analyst'],
      ['core', 'orderflow_radar'],
      ['core', 'liquidity_hunter'],
      ['core', 'regime_sentinel'],
    ];

    const allLinks = [...links, ...coreFeeds];

    allLinks.forEach(([fromId, toId]) => {
      const start =
        fromId === 'core'
          ? new THREE.Vector3(0, 1.1, 0)
          : this.agentRigs.get(fromId)!.position.clone().setY(1.1);
      const end =
        toId === 'core'
          ? new THREE.Vector3(0, 1.35, 0)
          : this.agentRigs.get(toId)!.position.clone().setY(1.1);

      const mid = start.clone().lerp(end, 0.5);
      mid.y += fromId === 'core' || toId === 'core' ? 0.6 : 0.85;

      const curve = new THREE.CatmullRomCurve3([start, mid, end]);
      const tubeGeo = new THREE.TubeGeometry(curve, 24, 0.03, 8, false);
      const tubeMat = new THREE.MeshStandardMaterial({
        color: fromId === 'core' ? 0xf59e0b : AGENT_COLORS[fromId],
        emissive: fromId === 'core' ? 0xf59e0b : AGENT_COLORS[fromId],
        emissiveIntensity: 0.35,
        roughness: 0.4,
        metalness: 0.5,
        transparent: true,
        opacity: 0.65,
      });

      const tube = new THREE.Mesh(tubeGeo, tubeMat);
      this.scene.add(tube);
      this.conduits.push({ from: fromId, to: toId, curve, material: tubeMat });
    });

    const packetGeo = new THREE.SphereGeometry(0.105, 12, 12);
    this.conduits.forEach((conduit, cIdx) => {
      for (let k = 0; k < 2; k++) {
        const colorHex =
          conduit.from === 'core' ? 0xfbbf24 : AGENT_COLORS[conduit.from];
        const mat = new THREE.MeshBasicMaterial({ color: colorHex });
        const mesh = new THREE.Mesh(packetGeo, mat);
        this.scene.add(mesh);
        this.pulseUnits.push({
          mesh,
          curveIndex: cIdx,
          progress: k * 0.5,
          speed: 0.48 + (cIdx % 3) * 0.08,
          active: true,
        });
      }
    });

    // Pool of up to 4 graceful overhead parabolic Debate Arcs (never pierce robots or screens)
    const unitArcPoints: THREE.Vector3[] = [];
    for (let s = 0; s <= 16; s++) {
      const t = s / 16;
      const x = t - 0.5;
      const y = Math.sin(t * Math.PI);
      unitArcPoints.push(new THREE.Vector3(x, y, 0));
    }
    const unitArcCurve = new THREE.CatmullRomCurve3(unitArcPoints);
    const sharedArcGeo = new THREE.TubeGeometry(unitArcCurve, 20, 0.014, 6, false);

    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(sharedArcGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.debateBeams.push({ mesh, material: mat });
    }
  }

  private buildShockwaveRing(): void {
    const geo = new THREE.RingGeometry(0.8, 1.15, 48);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.shockwaveRing = new THREE.Mesh(geo, this.shockwaveMat);
    this.shockwaveRing.rotation.x = -Math.PI / 2;
    this.shockwaveRing.position.y = 0.04;
    this.scene.add(this.shockwaveRing);
  }

  public triggerShockwave(type: 'LONG' | 'SHORT' | 'VETO'): void {
    this.shockwaveTimer = 1.0;
    this.shockwaveRing.scale.set(1, 1, 1);
    const hex = type === 'LONG' ? 0x10b981 : type === 'SHORT' ? 0xef4444 : 0xf59e0b;
    this.shockwaveMat.color.setHex(hex);
    this.shockwaveMat.opacity = 0.85;
  }

  private refreshAllDisplayTextures(): void {
    const screenData: ScreenRenderData = {
      candles: this.syncState.candles,
      indicators: this.syncState.indicators,
      cycle: this.syncState.cycle,
      activeStage: this.syncState.activeStage,
      selectedAgentId: this.syncState.selectedAgentId,
      hasActivePosition: this.syncState.hasActivePosition,
      positionSide: this.syncState.positionSide,
      pendingAutoOrder: this.syncState.pendingAutoOrder,
      liquidationHeatmap: this.syncState.liquidationHeatmap,
      orderbookImbalanceRatio: this.lastOrderbookImbalanceRatio,
      tradingTimeframe: this.syncState.tradingTimeframe,
      autoExecute: this.syncState.autoExecute,
      autoTradeProfile: this.syncState.autoTradeProfile,
    };
    const activeStageAgent = STAGE_ACTIVE_AGENT[this.syncState.activeStage];

    paintMasterCommandWall(
      this.masterWallCanvas,
      this.masterWallTexture,
      AGENT_COLORS,
      activeStageAgent,
      screenData,
    );

    this.agentRigs.forEach((rig, agentId) => {
      paintAgentWorkstationScreen(
        rig.screenCanvas,
        rig.screenTexture,
        agentId,
        AGENT_COLORS[agentId],
        agentId === activeStageAgent,
        agentId === this.syncState.selectedAgentId,
        screenData,
      );
    });
  }

  public syncData(payload: SceneSyncPayload): void {
    this.syncState = payload;
    this.updateCandlestickArc(payload.candles);
    this.updateOrderbookAndOrbitTargets(payload);

    const lastC = payload.candles[payload.candles.length - 1];
    const renderKey = [
      payload.cycle?.cycleId ?? -1,
      payload.activeStage,
      payload.selectedAgentId ?? 'none',
      payload.hasActivePosition ? payload.positionSide : 'flat',
      payload.pendingAutoOrder ? `${payload.pendingAutoOrder.id}:${payload.pendingAutoOrder.barsRemaining}` : 'nopend',
      payload.liquidationHeatmap?.magnetPrice ?? 0,
      lastC?.close ?? 0,
      payload.candles.length,
      payload.tradingTimeframe ?? '15m',
      payload.autoExecute ? '1' : '0',
      payload.autoTradeProfile ?? 'TIMEFRAME_ADAPTIVE',
    ].join('|');

    if (renderKey !== this.lastScreenRenderKey) {
      this.lastScreenRenderKey = renderKey;
      this.refreshAllDisplayTextures();
    }

    if (
      payload.aiDirector &&
      !this.userMovedCamera
    ) {
      const directorKey = `${payload.activeStage}|${payload.cycle?.cycleId ?? -1}|${payload.hasActivePosition}`;
      if (directorKey !== this.lastDirectorKey) {
        this.lastDirectorKey = directorKey;
        const shot = selectAiDirectorShot({
          activeStage: payload.activeStage,
          cycle: payload.cycle,
          hasActivePosition: payload.hasActivePosition,
          positionSide: payload.positionSide,
        });
        this.setCameraPreset(shot.preset, shot.agentId);
      }
    } else if (
      !this.userMovedCamera &&
      payload.drawerOpen !== undefined &&
      payload.drawerOpen !== this.lastDrawerOpen &&
      (this.currentPreset === 'overview' || this.currentPreset === 'btc_core')
    ) {
      const hadPrev = this.lastDrawerOpen !== undefined;
      this.lastDrawerOpen = payload.drawerOpen;
      if (hadPrev) {
        this.setCameraPreset(this.currentPreset, payload.selectedAgentId);
      }
    } else if (payload.drawerOpen !== undefined) {
      this.lastDrawerOpen = payload.drawerOpen;
    }

    if (payload.cycle && payload.cycle.cycleId !== this.lastCycleId) {
      this.lastCycleId = payload.cycle.cycleId;
      if (payload.cycle.actionTaken === 'OPEN_LONG') {
        this.triggerShockwave('LONG');
      } else if (payload.cycle.actionTaken === 'OPEN_SHORT') {
        this.triggerShockwave('SHORT');
      } else if (payload.cycle.actionTaken === 'VETO_SKIP') {
        this.triggerShockwave('VETO');
      }
    }
  }

  private updateOrderbookAndOrbitTargets(payload: SceneSyncPayload): void {
    const refPrice = payload.candles[payload.candles.length - 1]?.close ?? 92000;
    const depth = computeOrderbook3DBars({
      bids: payload.orderbookBids,
      asks: payload.orderbookAsks,
      referencePrice: refPrice,
      barCount: this.bidDepthTowers.length,
    });
    this.lastOrderbookImbalanceRatio = depth.imbalanceRatio;

    const bidSrcLen = Math.max(1, depth.bids.length);
    for (let i = 0; i < this.bidDepthTowers.length; i++) {
      const slot = this.bidDepthTowers[i];
      const mappedIdx = Math.min(
        bidSrcLen - 1,
        Math.floor((i * bidSrcLen) / this.bidDepthTowers.length),
      );
      const bar = depth.bids[mappedIdx];
      const subStepAtten = bidSrcLen < this.bidDepthTowers.length && i % 2 === 1 ? 0.86 : 1.0;
      if (bar) {
        slot.targetHeight = Number((bar.normalizedHeight * subStepAtten).toFixed(4));
        slot.targetIntensity = 0.38 + bar.intensity * 0.75 * subStepAtten;
      } else {
        slot.targetHeight = 0.22;
        slot.targetIntensity = 0.3;
      }
    }

    const askSrcLen = Math.max(1, depth.asks.length);
    for (let i = 0; i < this.askDepthTowers.length; i++) {
      const slot = this.askDepthTowers[i];
      const mappedIdx = Math.min(
        askSrcLen - 1,
        Math.floor((i * askSrcLen) / this.askDepthTowers.length),
      );
      const bar = depth.asks[mappedIdx];
      const subStepAtten = askSrcLen < this.askDepthTowers.length && i % 2 === 1 ? 0.86 : 1.0;
      if (bar) {
        slot.targetHeight = Number((bar.normalizedHeight * subStepAtten).toFixed(4));
        slot.targetIntensity = 0.38 + bar.intensity * 0.75 * subStepAtten;
      } else {
        slot.targetHeight = 0.22;
        slot.targetIntensity = 0.3;
      }
    }

    const levels: PriceOrbitLevel[] = computePriceOrbitLevels({
      candles: payload.candles,
      currentPrice: refPrice,
      activePosition: payload.activePosition,
      pendingAutoOrder: payload.pendingAutoOrder,
      liquidationHeatmap: payload.liquidationHeatmap,
    });

    for (let i = 0; i < this.orbitRingSlots.length; i++) {
      const slot = this.orbitRingSlots[i];
      const lvl = levels[i];
      if (lvl) {
        slot.active = true;
        slot.targetY = lvl.yWorld;
        slot.targetOpacity = lvl.opacity;
        slot.targetScale = lvl.radius;
        slot.mat.color.setHex(lvl.colorHex);
      } else {
        slot.active = false;
        slot.targetOpacity = 0;
      }
    }
  }

  private updateCandlestickArc(candles: Candle[]): void {
    if (candles.length === 0 || this.candleBars.length === 0) return;
    const recent = candles.slice(-this.candleBars.length);
    const minLow = Math.min(...recent.map((c) => c.low));
    const maxHigh = Math.max(...recent.map((c) => c.high));
    const range = Math.max(maxHigh - minLow, 1);

    for (let i = 0; i < this.candleBars.length; i++) {
      const bar = this.candleBars[i];
      const candle = recent[i] ?? recent[recent.length - 1];
      const isBull = candle.close >= candle.open;
      const bodyHeight = Math.max(
        0.12,
        (Math.abs(candle.close - candle.open) / range) * 1.45,
      );
      const wickHeight = Math.max(
        bodyHeight + 0.1,
        ((candle.high - candle.low) / range) * 1.55,
      );
      const midPriceNorm = ((candle.open + candle.close) / 2 - minLow) / range;
      const baseY = 0.45 + midPriceNorm * 1.05;

      bar.body.scale.y = bodyHeight / 0.5;
      bar.body.position.y = baseY;
      bar.wick.scale.y = wickHeight / 0.75;
      bar.wick.position.y = baseY;

      const targetHex = isBull ? 0x10b981 : 0xef4444;
      bar.mat.color.setHex(targetHex);
      bar.mat.emissive.setHex(targetHex);
    }
  }

  public setCameraPreset(preset: CameraPreset, agentId?: AgentId | null): void {
    this.currentPreset = preset;
    this.camTransitionActive = true;
    this.userMovedCamera = false;
    if (this.hoveredAgentId !== null) {
      this.hoveredAgentId = null;
      this.emitHoveredProjection(null);
      this.renderer.domElement.style.cursor = 'grab';
    }
    const desktopDrawerShift =
      this.syncState.drawerOpen === true && this.container.clientWidth >= 768 ? 1.5 : 0;

    if (preset === 'overview') {
      this.camDesiredPos.set(desktopDrawerShift, 9.4, 19.2);
      this.camDesiredTarget.set(desktopDrawerShift, 2.55, -1.8);
    } else if (preset === 'btc_core') {
      this.camDesiredPos.set(desktopDrawerShift * 0.5, 4.1, 5.8);
      this.camDesiredTarget.set(desktopDrawerShift * 0.5, 1.9, 0);
    } else if (preset === 'command_wall') {
      const aspect = Math.max(0.45, this.camera.aspect || 1.6);
      const wallCamZ = aspect < 1.15 ? 4.6 + (1.15 - aspect) * 14.5 : 4.8;
      this.camDesiredPos.set(0, 5.1, wallCamZ);
      this.camDesiredTarget.set(0, 5.1, -10.5);
    } else if (preset === 'risk_desk' || (preset === 'agent_focus' && agentId)) {
      const targetId = preset === 'risk_desk' ? 'risk_guardian' : agentId!;
      const rig = this.agentRigs.get(targetId);
      if (rig) {
        rig.group.updateMatrixWorld(true);
        // Exact station-local over-the-shoulder framing behind robot's left shoulder toward its screen
        this.camDesiredPos.set(-1.32, 2.42, -2.85);
        rig.group.localToWorld(this.camDesiredPos);

        this.camDesiredTarget.set(0.1, 1.74, 0.45);
        rig.group.localToWorld(this.camDesiredTarget);
      }
    }
  }

  private resizeObserver: ResizeObserver | null = null;

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.addEventListener('pointerleave', this.handlePointerLeave);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private handleVisibilityChange = (): void => {
    this.pageHidden = document.hidden;
    if (!this.pageHidden && !this.disposed && !this.contextLost) {
      this.lastFrameMs = performance.now();
      cancelAnimationFrame(this.frameId);
      clearTimeout(this.frameId);
      this.startLoop();
    }
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
  };

  private handleContextRestored = (): void => {
    this.contextLost = false;
    if (!this.disposed && !this.pageHidden) {
      this.lastFrameMs = performance.now();
      this.startLoop();
    }
  };

  private renderFrame(): void {
    if (this.postProcess) {
      this.postProcess.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private handleResize = (): void => {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 320);
    const height = Math.max(this.container.clientHeight, 320);
    const pr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.postProcess?.resize(width, height, pr);
    if (!this.contextLost && !this.pageHidden) {
      this.renderFrame();
    }
  };

  private updatePointerFromEvent(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const w = Math.max(rect.width, 1);
    const h = Math.max(rect.height, 1);
    this.pointer.x = ((e.clientX - rect.left) / w) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / h) * 2 + 1;
  }

  private emitHoveredProjection(agentId: AgentId | null): void {
    if (!this.onHoverAgentCb) return;
    if (!agentId) {
      this.onHoverAgentCb(null);
      return;
    }
    const rig = this.agentRigs.get(agentId);
    if (!rig) {
      this.onHoverAgentCb(null);
      return;
    }
    rig.screenWorldAnchor.getWorldPosition(_scratchProj);
    _scratchProj.project(this.camera);
    const box = clampSpatialTooltipCoords({
      ndcX: _scratchProj.x,
      ndcY: _scratchProj.y,
      ndcZ: _scratchProj.z,
      viewportWidth: this.container.clientWidth,
      viewportHeight: this.container.clientHeight,
    });
    this.onHoverAgentCb({
      agentId,
      title: AGENT_SHORT_LABELS[agentId],
      screenX: box.x,
      screenY: box.y,
      visible: box.visible,
    });
  }

  private handlePointerMove = (e: PointerEvent): void => {
    const now = performance.now();
    if (now - this.lastHoverCheck < 50) return;
    this.lastHoverCheck = now;

    this.updatePointerFromEvent(e);
    this.raycaster.layers.set(1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.interactables, false);
    const nextHover =
      hits.length > 0 ? ((hits[0].object.userData.agentId as AgentId) ?? null) : null;
    if (nextHover !== this.hoveredAgentId) {
      this.hoveredAgentId = nextHover;
      this.emitHoveredProjection(nextHover);
    }
    this.renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
  };

  private handlePointerLeave = (): void => {
    if (this.hoveredAgentId !== null) {
      this.hoveredAgentId = null;
      this.emitHoveredProjection(null);
    }
    this.renderer.domElement.style.cursor = 'grab';
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.pointerDownPos.x = e.clientX;
    this.pointerDownPos.y = e.clientY;
  };

  private handlePointerUp = (e: PointerEvent): void => {
    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    if (Math.hypot(dx, dy) > 6) {
      return;
    }
    this.updatePointerFromEvent(e);
    this.raycaster.layers.set(1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.interactables, false);
    if (hits.length > 0) {
      const hitData = hits[0].object.userData;
      if (hitData.preset === 'command_wall') {
        this.setCameraPreset('command_wall');
        return;
      }
      if (hitData.preset === 'btc_core') {
        this.onSelectAgentCb(null);
        this.setCameraPreset('btc_core');
        return;
      }
      const agentId = hitData.agentId as AgentId | undefined;
      if (agentId) {
        this.onSelectAgentCb(agentId);
        this.setCameraPreset('agent_focus', agentId);
      }
    } else if (this.syncState.selectedAgentId) {
      this.onSelectAgentCb(null);
    }
  };

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private renderCount = 0;

  private startLoop(): void {
    const tick = () => {
      if (this.disposed || this.contextLost || this.pageHidden) return;
      const nowMs = performance.now();
      const rawDt = Math.max((nowMs - this.lastFrameMs) / 1000, 0);
      const dt = Math.min(rawDt, 0.1);
      const camDt = Math.min(rawDt, 0.35);
      this.lastFrameMs = nowMs;
      const elapsed = (nowMs - this.startTimeMs) / 1000;

      this.updateSceneKinematics(dt, camDt, elapsed);
      this.controls.update();
      this.renderFrame();
      this.renderCount++;
      this.renderer.domElement.dataset.frames = String(this.renderCount);
      this.renderer.domElement.dataset.calls = String(this.renderer.info.render.calls);
      this.renderer.domElement.dataset.camDist = this.controls.getDistance().toFixed(2);
      this.renderer.domElement.dataset.camPolar = this.controls.getPolarAngle().toFixed(2);
      this.renderer.domElement.dataset.preset = this.currentPreset;
      this.renderer.domElement.dataset.hologramLayer = this.syncState.hologramLayer ?? 'ALL';
      this.renderer.domElement.dataset.director = this.syncState.aiDirector ? 'on' : 'off';
      this.renderer.domElement.dataset.hoveredAgent = this.hoveredAgentId ?? '';

      if (this.hoveredAgentId && nowMs - this.lastHoverEmitMs >= 110) {
        this.lastHoverEmitMs = nowMs;
        this.emitHoveredProjection(this.hoveredAgentId);
      }

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (!this.contextLost && !this.pageHidden) {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private updateSceneKinematics(dt: number, camDt: number, elapsed: number): void {
    const speedMult = this.syncState.simSpeed || 1;

    // 1. Smoothly damp camera preset transitions (wall-clock responsive on software WebGL)
    if (this.camTransitionActive) {
      this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, this.camDesiredPos.x, 6.2, camDt);
      this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, this.camDesiredPos.y, 6.2, camDt);
      this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, this.camDesiredPos.z, 6.2, camDt);
      this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, this.camDesiredTarget.x, 6.8, camDt);
      this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, this.camDesiredTarget.y, 6.8, camDt);
      this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, this.camDesiredTarget.z, 6.8, camDt);

      if (this.camera.position.distanceTo(this.camDesiredPos) < 0.08) {
        this.camTransitionActive = false;
      }
    }

    // 2. Central Bitcoin Medallion & Non-Occluding Equatorial Orbital Rings
    this.btcCoinGroup.rotation.y = Math.sin(elapsed * 0.72) * 0.48;
    this.btcCoinGroup.position.y = 2.18 + Math.sin(elapsed * 2.0) * 0.08;
    this.gimbalOuter.rotation.x = Math.PI / 2 - 0.18 + Math.sin(elapsed * 0.5) * 0.08;
    this.gimbalOuter.rotation.y = Math.cos(elapsed * 0.4) * 0.12;
    this.gimbalOuter.rotation.z = elapsed * 0.35;
    this.gimbalInner.rotation.x = Math.PI / 2 + 0.22 + Math.cos(elapsed * 0.6) * 0.08;
    this.gimbalInner.rotation.y = Math.sin(elapsed * 0.45) * 0.14;
    this.gimbalInner.rotation.z = -elapsed * 0.52;

    if (this.emitterMat) {
      const ringHex =
        this.syncState.positionSide === 'LONG'
          ? 0x10b981
          : this.syncState.positionSide === 'SHORT'
            ? 0xf43f5e
            : 0xf59e0b;
      _scratchColor.setHex(ringHex);
      this.emitterMat.color.lerp(_scratchColor, Math.min(1, dt * 6));
      this.emitterMat.emissive.lerp(_scratchColor, Math.min(1, dt * 6));
      this.emitterMat.emissiveIntensity = THREE.MathUtils.damp(
        this.emitterMat.emissiveIntensity,
        this.syncState.hasActivePosition ? 1.9 : 1.35,
        6,
        dt,
      );
      if (this.masterWallFrameMat) {
        this.masterWallFrameMat.color.lerp(_scratchColor, Math.min(1, dt * 4));
        this.masterWallFrameMat.emissive.lerp(_scratchColor, Math.min(1, dt * 4));
      }
    }

    if (this.coreBeaconMat) {
      const beaconTargetOpacity = this.syncState.hasActivePosition
        ? 0.08 + Math.sin(elapsed * 2.8) * 0.025
        : 0;
      const beaconHex = this.syncState.positionSide === 'SHORT' ? 0xf43f5e : 0x10b981;
      _scratchColor.setHex(beaconHex);
      this.coreBeaconMat.color.lerp(_scratchColor, Math.min(1, dt * 6));
      this.coreBeaconMat.opacity = THREE.MathUtils.damp(
        this.coreBeaconMat.opacity,
        beaconTargetOpacity,
        6,
        dt,
      );
    }

    // 3. Articulated Robot Operator Kinematics (typing on holo-deck & gesturing in debate)
    const activeStageAgent = STAGE_ACTIVE_AGENT[this.syncState.activeStage];
    const cycleSignals = this.syncState.cycle?.signals;
    const debateTurns = this.syncState.cycle?.debate?.turns ?? [];

    this.agentRigs.forEach((rig, id) => {
      const isStageActive = id === activeStageAgent;
      const isSelected = id === this.syncState.selectedAgentId;
      const isHovered = id === this.hoveredAgentId;
      const signal = cycleSignals?.[id];
      const debatingTurn = debateTurns.find((t) => t.challenger === id);
      const phase = rig.position.x * 0.7 + rig.position.z * 0.5;

      // Subtle breathing chest/torso + engaged operator lean toward screen
      rig.torsoGroup.rotation.x = THREE.MathUtils.damp(
        rig.torsoGroup.rotation.x,
        isStageActive ? 0.04 : 0.08 + Math.sin(elapsed * 1.8 + phase) * 0.02,
        6,
        dt,
      );
      rig.torsoGroup.rotation.y = THREE.MathUtils.damp(
        rig.torsoGroup.rotation.y,
        debatingTurn ? Math.sin(elapsed * 2.2 + phase) * 0.16 : Math.sin(elapsed * 0.9 + phase) * 0.06,
        5,
        dt,
      );

      // Head looks alternately at personal OLED display and across Council toward Giant Wall
      rig.headGroup.rotation.y = Math.sin(elapsed * 1.3 + phase) * (isStageActive ? 0.24 : 0.12);
      rig.headGroup.rotation.x = isStageActive ? -0.05 : 0.06;

      // Dual arms: typing rhythm on console OR raised executive gesture when debating/active
      const typeWaveL = Math.sin(elapsed * 5.2 * speedMult + phase) * 0.09;
      const typeWaveR = Math.cos(elapsed * 5.5 * speedMult + phase) * 0.09;
      rig.leftArmGroup.rotation.x = THREE.MathUtils.damp(
        rig.leftArmGroup.rotation.x,
        isStageActive ? -0.22 + typeWaveL * 0.5 : typeWaveL,
        7,
        dt,
      );
      rig.rightArmGroup.rotation.x = THREE.MathUtils.damp(
        rig.rightArmGroup.rotation.x,
        debatingTurn || isStageActive ? -0.58 + Math.sin(elapsed * 3.4 + phase) * 0.14 : typeWaveR,
        7,
        dt,
      );

      // Role crest & floating workstation glyph micro-animations
      rig.holoGlyphGroup.rotation.y = elapsed * (isStageActive ? 1.8 : 0.7) * speedMult + phase;
      rig.holoGlyphGroup.position.y = 2.38 + Math.sin(elapsed * 2.1 + phase) * 0.05;
      const glyphScale = isStageActive || isSelected ? 1.24 : isHovered ? 1.12 : 1.0;
      const nextGlyphScale = THREE.MathUtils.damp(rig.holoGlyphGroup.scale.x, glyphScale, 7, dt);
      rig.holoGlyphGroup.scale.setScalar(nextGlyphScale);
      rig.holoGlyphGroup.visible = (this.syncState.hologramLayer ?? 'ALL') !== 'MINIMAL';

      if (id === 'orderflow_radar' && rig.accentMeshes[2]) {
        rig.accentMeshes[2].rotation.z = elapsed * 1.4 * speedMult;
      }
      if (id === 'liquidity_hunter' && rig.accentMeshes[2]) {
        rig.accentMeshes[2].rotation.z = -elapsed * 1.6 * speedMult;
      }
      if (id === 'regime_sentinel' && rig.accentMeshes[2]) {
        rig.accentMeshes[2].rotation.y = elapsed * 1.6 * speedMult;
      }
      if (id === 'strategy_architect' && rig.accentMeshes[2]) {
        rig.accentMeshes[2].rotation.y = elapsed * 1.4;
      }
      if (id === 'risk_guardian' && rig.accentMeshes[2]) {
        rig.accentMeshes[2].rotation.y = elapsed * 1.8;
      }

      let targetColor = AGENT_COLORS[id];
      if (signal?.direction === 'UNAVAILABLE') targetColor = 0x64748b;
      else if (signal?.direction === 'VETO') targetColor = 0xef4444;
      else if (signal?.direction === 'LONG' && isStageActive) targetColor = 0x10b981;
      else if (signal?.direction === 'SHORT' && isStageActive) targetColor = 0xf43f5e;

      _scratchColor.setHex(targetColor);
      rig.statusMaterial.color.lerp(_scratchColor, Math.min(1, dt * 6));
      rig.statusMaterial.emissive.lerp(_scratchColor, Math.min(1, dt * 6));
      rig.statusMaterial.emissiveIntensity =
        signal?.direction === 'UNAVAILABLE'
          ? 0.35
          : isStageActive || isSelected
            ? 1.9
            : isHovered
              ? 1.35
              : 0.85;

      const haloMat = rig.haloMesh.material as THREE.MeshBasicMaterial;
      haloMat.opacity = THREE.MathUtils.damp(
        haloMat.opacity,
        isSelected ? 0.85 : isStageActive ? 0.65 : isHovered ? 0.48 : 0.2,
        6,
        dt,
      );
      const targetScale = isStageActive || isSelected ? 1.14 : isHovered ? 1.08 : 1.0;
      const nextScale = THREE.MathUtils.damp(rig.haloMesh.scale.x, targetScale, 6, dt);
      rig.haloMesh.scale.set(nextScale, nextScale, 1);
    });

    // 4. Conduit & Live Debate Challenge Beams between Agents
    const layerMode = this.syncState.hologramLayer ?? 'ALL';
    this.depthGroup.visible = layerMode !== 'MINIMAL';
    this.orbitGroup.visible = layerMode !== 'MINIMAL';

    if (this.depthGroup.visible) {
      const orderflowBoost = layerMode === 'ORDERFLOW' ? 1.35 : 1.0;
      for (const slot of this.bidDepthTowers) {
        const nextH = THREE.MathUtils.damp(slot.mesh.scale.y, slot.targetHeight * orderflowBoost, 6, dt);
        slot.mesh.scale.y = nextH;
        slot.mesh.position.y = 0.04 + nextH * 0.5;
        slot.mat.emissiveIntensity = THREE.MathUtils.damp(
          slot.mat.emissiveIntensity,
          slot.targetIntensity * orderflowBoost,
          6,
          dt,
        );
      }
      for (const slot of this.askDepthTowers) {
        const nextH = THREE.MathUtils.damp(slot.mesh.scale.y, slot.targetHeight * orderflowBoost, 6, dt);
        slot.mesh.scale.y = nextH;
        slot.mesh.position.y = 0.04 + nextH * 0.5;
        slot.mat.emissiveIntensity = THREE.MathUtils.damp(
          slot.mat.emissiveIntensity,
          slot.targetIntensity * orderflowBoost,
          6,
          dt,
        );
      }
    }

    if (this.orbitGroup.visible) {
      const orbitOpacityMult = layerMode === 'ORDERFLOW' ? 1.15 : 0.88;
      for (const slot of this.orbitRingSlots) {
        slot.mesh.visible = slot.active || slot.mat.opacity > 0.02;
        if (!slot.mesh.visible) continue;
        slot.mesh.position.y = THREE.MathUtils.damp(slot.mesh.position.y, slot.targetY, 6, dt);
        const s = THREE.MathUtils.damp(slot.mesh.scale.x, slot.targetScale, 6, dt);
        slot.mesh.scale.set(s, s, 1);
        slot.mat.opacity = THREE.MathUtils.damp(
          slot.mat.opacity,
          slot.active ? Math.min(0.92, slot.targetOpacity * orbitOpacityMult) : 0,
          6,
          dt,
        );
      }
    }

    // Smooth Rotunda architectural accent tinting toward regime / active position
    if (this.archHandles) {
      const archHex =
        this.syncState.positionSide === 'LONG'
          ? 0x10b981
          : this.syncState.positionSide === 'SHORT'
            ? 0xf43f5e
            : this.syncState.cycle?.debate?.criticalVetoTriggered
              ? 0xf59e0b
              : 0x38bdf8;
      _scratchColor.setHex(archHex);
      this.archHandles.architecturalAccentMat.color.lerp(_scratchColor, Math.min(1, dt * 3));
      this.archHandles.architecturalAccentMat.emissive.lerp(_scratchColor, Math.min(1, dt * 3));
      this.archHandles.oculusRingMesh.rotation.z = elapsed * 0.06;
    }

    const conduitDim = layerMode === 'MINIMAL' ? 0.35 : 1.0;
    this.conduits.forEach((c, idx) => {
      const isHighlighted = c.from === activeStageAgent || c.to === activeStageAgent;
      const relatedTurn = debateTurns.find(
        (t) => t.challenger === c.from || t.target === c.from || t.challenger === c.to,
      );

      let conduitHex = c.from === 'core' ? 0xf59e0b : AGENT_COLORS[c.from];
      let targetIntensity = isHighlighted ? 1.35 : 0.25;
      if (relatedTurn?.stance === 'VETO_TRIGGER') {
        conduitHex = 0xf43f5e;
        targetIntensity = Math.max(targetIntensity, 1.15);
      } else if (relatedTurn?.stance === 'CHALLENGE') {
        conduitHex = 0xf59e0b;
        targetIntensity = Math.max(targetIntensity, 0.95);
      } else if (
        this.syncState.cycle?.risk.approved &&
        relatedTurn?.stance === 'SUPPORT'
      ) {
        conduitHex = 0x10b981;
      }

      _scratchColor.setHex(conduitHex);
      c.material.color.lerp(_scratchColor, Math.min(1, dt * 6));
      c.material.emissive.lerp(_scratchColor, Math.min(1, dt * 6));
      c.material.emissiveIntensity = THREE.MathUtils.damp(
        c.material.emissiveIntensity,
        targetIntensity * conduitDim,
        6,
        dt,
      );
      c.material.opacity = THREE.MathUtils.damp(
        c.material.opacity,
        (isHighlighted || relatedTurn?.stance === 'VETO_TRIGGER' ? 0.95 : 0.46) * conduitDim,
        6,
        dt,
      );

      const pulseTensionMult = relatedTurn && relatedTurn.stance !== 'SUPPORT' ? 1.35 : 1.0;

      for (const unit of this.pulseUnits) {
        if (unit.curveIndex !== idx) continue;
        unit.mesh.visible = layerMode !== 'MINIMAL';
        unit.progress = (unit.progress + dt * unit.speed * speedMult * pulseTensionMult) % 1;
        c.curve.getPointAt(unit.progress, _scratchVec3);
        unit.mesh.position.copy(_scratchVec3);
        const unitMat = unit.mesh.material as THREE.MeshBasicMaterial;
        unitMat.color.lerp(_scratchColor, Math.min(1, dt * 8));
        const s = isHighlighted || relatedTurn?.stance === 'VETO_TRIGGER' ? 1.35 : 0.8;
        unit.mesh.scale.setScalar(s);
      }
    });

    // Update high-arching overhead holographic debate arcs (zero screen/robot clipping)
    for (let i = 0; i < this.debateBeams.length; i++) {
      const beam = this.debateBeams[i];
      const turn = debateTurns[i];
      if (!turn || layerMode === 'MINIMAL') {
        beam.mesh.visible = false;
        continue;
      }
      const fromRig = this.agentRigs.get(turn.challenger);
      if (!fromRig) {
        beam.mesh.visible = false;
        continue;
      }
      const targetRig =
        turn.target === 'PROPOSED_TRADE' ? undefined : this.agentRigs.get(turn.target);
      const toPos = targetRig
        ? _scratchVec3.copy(targetRig.position).setY(2.65)
        : _scratchVec3.set(0, 2.85, 0);
      const fromPos = _scratchDir.copy(fromRig.position).setY(2.65);
      const dx = toPos.x - fromPos.x;
      const dz = toPos.z - fromPos.z;
      const horizDist = Math.hypot(dx, dz);
      if (horizDist < 0.3) {
        beam.mesh.visible = false;
        continue;
      }
      beam.mesh.visible = true;
      beam.mesh.position.set(
        (fromPos.x + toPos.x) * 0.5,
        (fromPos.y + toPos.y) * 0.5,
        (fromPos.z + toPos.z) * 0.5,
      );
      const archHeight = 1.25 + (i % 2) * 0.35;
      beam.mesh.scale.set(horizDist, archHeight, 1);
      beam.mesh.rotation.set(0, -Math.atan2(dz, dx), 0);
      const bHex =
        turn.stance === 'VETO_TRIGGER'
          ? 0xf43f5e
          : turn.stance === 'CHALLENGE'
            ? 0xf59e0b
            : 0x10b981;
      beam.material.color.setHex(bHex);
      beam.material.opacity = 0.24 + Math.sin(elapsed * 4.5 + i) * 0.08;
    }

    // 5. Expanding trade/veto shockwave ring
    if (this.shockwaveTimer > 0) {
      this.shockwaveTimer = Math.max(0, this.shockwaveTimer - dt * 1.15);
      const progress = 1 - this.shockwaveTimer;
      const scale = 1 + progress * 7.5;
      this.shockwaveRing.scale.set(scale, scale, 1);
      this.shockwaveMat.opacity = this.shockwaveTimer * 0.75;
    }

    if (this.ambientField) {
      this.ambientField.visible = layerMode === 'ALL';
      this.ambientField.rotation.y = elapsed * 0.03;
    }
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.removeEventListener('pointerleave', this.handlePointerLeave);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);

    this.postProcess?.dispose();
    this.postProcess = null;

    this.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.geometry?.dispose();
        if (Array.isArray(m.material)) {
          m.material.forEach((mat) => mat.dispose());
        } else {
          m.material?.dispose();
        }
      } else if ((obj as THREE.Sprite).isSprite) {
        const sp = obj as THREE.Sprite;
        sp.material.map?.dispose();
        sp.material.dispose();
      }
    });

    this.archHandles?.textures.forEach((t) => t.dispose());
    this.archHandles?.rectLights.forEach((l) => l.dispose());
    this.archHandles = null;
    this.agentRigs.forEach((rig) => rig.screenTexture.dispose());
    this.masterWallTexture?.dispose();
    this.envTexture?.dispose();
    this.envTexture = null;
    this.shadowTex.dispose();
    this.floorTex.dispose();
    this.coinDialTex.dispose();
    this.coinBumpTex.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
