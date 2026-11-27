import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export interface WarRoomArchitectureHandles {
  rotundaGroup: THREE.Group;
  architecturalAccentMat: THREE.MeshStandardMaterial;
  oculusRingMesh: THREE.Mesh;
  textures: THREE.Texture[];
  rectLights: THREE.RectAreaLight[];
}

export interface PostProcessPipeline {
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
  resize: (width: number, height: number, pixelRatio: number) => void;
  dispose: () => void;
}

/**
 * Generates a tileable procedural brushed-carbon & subtle grid roughness/color map
 * so the dark floor catches studio specular highlights from RoomEnvironment and rim lights.
 */
function createArchitecturalDeckTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const ctx = cCanvas.getContext('2d')!;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;

  ctx.fillStyle = '#0c1322';
  ctx.fillRect(0, 0, size, size);

  rCtx.fillStyle = '#929292';
  rCtx.fillRect(0, 0, size, size);

  // Fine architectural tile seams
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.085)';
  ctx.lineWidth = 1.5;
  rCtx.strokeStyle = '#d4d4d4';
  rCtx.lineWidth = 2;

  for (let i = 0; i <= size; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();

    rCtx.beginPath();
    rCtx.moveTo(i, 0);
    rCtx.lineTo(i, size);
    rCtx.stroke();
    rCtx.beginPath();
    rCtx.moveTo(0, i);
    rCtx.lineTo(size, i);
    rCtx.stroke();
  }

  // Subtle corner fastener dots for machined obsidian deck plates
  ctx.fillStyle = 'rgba(203, 213, 225, 0.14)';
  for (let x = 8; x < size; x += 64) {
    for (let y = 8; y < size; y += 64) {
      ctx.fillRect(x, y, 2, 2);
      ctx.fillRect(x + 48, y + 48, 2, 2);
    }
  }

  const map = new THREE.CanvasTexture(cCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(12, 12);
  map.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(12, 12);
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, roughnessMap };
}

/**
 * Builds the institutional Quant Rotunda enclosure:
 * - Stepped obsidian floor terrace & illuminated cable trench
 * - 6 curved titanium perimeter monolith pillars & overhead ribs (clear of north wall & south overview camera)
 * - Recessed overhead Oculus Halo crown framing the BTC Core from above
 * - GPU-only studio RectAreaLight overhead softboxes (cleanly skipped on software WebGL)
 */
export function buildWarRoomArchitecture(params: {
  scene: THREE.Scene;
  maxAnisotropy: number;
  isSoftwareGl: boolean;
}): WarRoomArchitectureHandles {
  const { scene, maxAnisotropy, isSoftwareGl } = params;
  const rotundaGroup = new THREE.Group();
  const { map: deckMap, roughnessMap: deckRoughness } = createArchitecturalDeckTextures(maxAnisotropy);

  const obsidianFloorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: deckMap,
    roughnessMap: deckRoughness,
    roughness: 0.62,
    metalness: 0.36,
  });

  const brushedTitaniumMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.26,
    metalness: 0.88,
  });

  const matteStructuralMat = new THREE.MeshStandardMaterial({
    color: 0x111927,
    roughness: 0.78,
    metalness: 0.28,
  });

  const smokedGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0f172a,
    roughness: 0.12,
    metalness: 0.18,
    transparent: true,
    opacity: isSoftwareGl ? 0.32 : 0.42,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    depthWrite: false,
  });

  const architecturalAccentMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.85,
    roughness: 0.22,
    metalness: 0.6,
  });

  // Outer Perimeter Amphitheater Terrace (sits below inner deck with >= 0.18 Y separation)
  const outerTerrace = new THREE.Mesh(
    new THREE.CylinderGeometry(23.5, 24.4, 0.36, 64),
    obsidianFloorMat,
  );
  outerTerrace.position.y = -0.34;
  outerTerrace.receiveShadow = true;
  rotundaGroup.add(outerTerrace);

  // Sunken Perimeter Trench & Illuminated Concentric Guide Ring
  const perimeterRing = new THREE.Mesh(
    new THREE.TorusGeometry(15.35, 0.055, 10, 80),
    architecturalAccentMat,
  );
  perimeterRing.rotation.x = Math.PI / 2;
  perimeterRing.position.y = -0.11;
  rotundaGroup.add(perimeterRing);

  // Stepped Perimeter Balustrade Segments (open on south camera corridor & north wall)
  const railArcs = [
    { start: Math.PI * 0.16, length: Math.PI * 0.22 },
    { start: Math.PI * 0.62, length: Math.PI * 0.22 },
    { start: -Math.PI * 0.38, length: Math.PI * 0.22 },
    { start: -Math.PI * 0.84, length: Math.PI * 0.22 },
  ];
  for (const arc of railArcs) {
    const railGeo = new THREE.TorusGeometry(15.35, 0.045, 8, 24, arc.length);
    const rail = new THREE.Mesh(railGeo, brushedTitaniumMat);
    rail.rotation.x = Math.PI / 2;
    rail.rotation.z = arc.start;
    rail.position.y = 0.88;
    rotundaGroup.add(rail);

    const glassArcGeo = new THREE.CylinderGeometry(
      15.32,
      15.32,
      0.84,
      20,
      1,
      true,
      arc.start + Math.PI / 2,
      arc.length,
    );
    const glassArc = new THREE.Mesh(glassArcGeo, smokedGlassMat);
    glassArc.position.y = 0.42;
    rotundaGroup.add(glassArc);
  }

  // 6 Composite Architectural Structural Rib Monoliths cradling the Rotunda
  // Carefully positioned outside agent ring (r=15.9) without crossing camera overview (z=+18.8) or Master Wall (z=-10.85)
  const pillarAnglesDeg = [22, 56, 124, 158, 206, 334];
  const plinthGeo = new THREE.BoxGeometry(1.35, 0.44, 1.35);
  const shaftGeo = new THREE.BoxGeometry(0.56, 10.2, 0.72);
  const finGeo = new THREE.BoxGeometry(0.14, 9.6, 1.05);
  const stripGeo = new THREE.BoxGeometry(0.07, 9.2, 0.07);
  const trussArmGeo = new THREE.BoxGeometry(0.32, 0.28, 3.65);

  for (const deg of pillarAnglesDeg) {
    const rad = THREE.MathUtils.degToRad(deg);
    const r = 15.9;
    const x = Math.cos(rad) * r;
    const z = Math.sin(rad) * r;

    const pillarGroup = new THREE.Group();
    pillarGroup.position.set(x, -0.14, z);
    pillarGroup.lookAt(0, -0.14, 0);

    const plinth = new THREE.Mesh(plinthGeo, matteStructuralMat);
    plinth.position.y = 0.22;
    plinth.castShadow = !isSoftwareGl;
    plinth.receiveShadow = true;
    pillarGroup.add(plinth);

    const shaft = new THREE.Mesh(shaftGeo, brushedTitaniumMat);
    shaft.position.y = 5.3;
    shaft.castShadow = !isSoftwareGl;
    pillarGroup.add(shaft);

    const fin = new THREE.Mesh(finGeo, matteStructuralMat);
    fin.position.set(0, 5.2, 0.14);
    pillarGroup.add(fin);

    const strip = new THREE.Mesh(stripGeo, architecturalAccentMat);
    strip.position.set(0, 5.2, 0.68);
    pillarGroup.add(strip);

    // Cantilevered overhead truss sweeping inward toward elevated Ceiling Oculus
    const trussArm = new THREE.Mesh(trussArmGeo, brushedTitaniumMat);
    trussArm.position.set(0, 10.8, 1.75);
    trussArm.rotation.x = 0.26;
    pillarGroup.add(trussArm);

    rotundaGroup.add(pillarGroup);
  }

  // Grand Overhead Architectural Oculus Halo (frames cathedral ceiling well above Command Wall)
  const oculusGroup = new THREE.Group();
  oculusGroup.position.set(0, 11.45, 0);

  const oculusCrown = new THREE.Mesh(
    new THREE.TorusGeometry(12.6, 0.14, 12, 72),
    brushedTitaniumMat,
  );
  oculusCrown.rotation.x = Math.PI / 2;
  oculusGroup.add(oculusCrown);

  const oculusRingMesh = new THREE.Mesh(
    new THREE.TorusGeometry(12.3, 0.045, 10, 72),
    architecturalAccentMat,
  );
  oculusRingMesh.rotation.x = Math.PI / 2;
  oculusRingMesh.position.y = -0.1;
  oculusGroup.add(oculusRingMesh);

  // 8 Angled Overhead Acoustic/Lighting Baffle Fins around Oculus
  const baffleGeo = new THREE.BoxGeometry(1.15, 0.12, 0.36);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const baffle = new THREE.Mesh(baffleGeo, matteStructuralMat);
    baffle.position.set(Math.cos(a) * 12.45, 0.04, Math.sin(a) * 12.45);
    baffle.lookAt(0, 0.04, 0);
    oculusGroup.add(baffle);
  }

  rotundaGroup.add(oculusGroup);
  scene.add(rotundaGroup);

  // Studio RectAreaLight Softboxes (GPU only per Three.js skill §2.2 & §3.1)
  const rectLights: THREE.RectAreaLight[] = [];
  if (!isSoftwareGl) {
    RectAreaLightUniformsLib.init();

    const coreSoftbox = new THREE.RectAreaLight(0xfff4e0, 2.8, 6.5, 4.0);
    coreSoftbox.position.set(0, 8.2, 2.2);
    coreSoftbox.lookAt(0, 1.8, 0);
    scene.add(coreSoftbox);
    rectLights.push(coreSoftbox);

    const wallSoftbox = new THREE.RectAreaLight(0x7dd3fc, 2.1, 10.0, 2.2);
    wallSoftbox.position.set(0, 8.4, -7.2);
    wallSoftbox.lookAt(0, 4.6, -10.8);
    scene.add(wallSoftbox);
    rectLights.push(wallSoftbox);
  }

  return {
    rotundaGroup,
    architecturalAccentMat,
    oculusRingMesh,
    textures: [deckMap, deckRoughness],
    rectLights,
  };
}

/**
 * Configures calibrated subtle UnrealBloomPass + OutputPass post-processing on hardware GPUs.
 * Returns null when running on Software WebGL (SwiftShader/llvmpipe) to preserve responsiveness.
 */
export function createWarRoomPostProcessing(params: {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  width: number;
  height: number;
  isSoftwareGl: boolean;
}): PostProcessPipeline | null {
  const { renderer, scene, camera, width, height, isSoftwareGl } = params;
  if (isSoftwareGl) return null;

  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  composer.setSize(width, height);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // Calibrated subtle selective bloom (threshold 0.90 ensures crisp text on OLED monitors stays razor sharp)
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    0.34, // strength
    0.32, // radius
    0.9, // threshold
  );
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  return {
    composer,
    bloomPass,
    resize: (w: number, h: number, pr: number) => {
      composer.setPixelRatio(pr);
      composer.setSize(w, h);
      bloomPass.resolution.set(w, h);
    },
    dispose: () => {
      bloomPass.dispose();
      outputPass.dispose();
      composer.dispose();
    },
  };
}
