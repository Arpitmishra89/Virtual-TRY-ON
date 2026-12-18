import * as THREE from 'three';
import type { GarmentTemplateSpec } from '../geometry/garmentTemplates';
import {
  computeCalibratedDepthContext,
  mapWorldDepthToSceneZ,
  type CalibratedDepthContext,
} from '../tracking/landmarkMapper';
import type {
  MappedLandmark,
  NormalizedLandmarkPoint,
  OcclusionMetrics,
} from '../types/ar';
import { TRACKED_LANDMARK_INDICES } from '../vision/config';
import type { GarmentPlacementResult } from './garmentPlacement';

export const OCCLUDER_HYSTERESIS_FRAMES = 3;

export interface HysteresisCounterState {
  active: boolean;
  consecutiveCloser: number;
  consecutiveBehind: number;
}

export function createHysteresisState(): HysteresisCounterState {
  return {
    active: false,
    consecutiveCloser: 0,
    consecutiveBehind: 0,
  };
}

export function resetHysteresisState(state: HysteresisCounterState): void {
  state.active = false;
  state.consecutiveCloser = 0;
  state.consecutiveBehind = 0;
}

/**
 * Advances a 3-frame hysteresis guard: requires `OCCLUDER_HYSTERESIS_FRAMES`
 * consecutive closer frames to activate, and 3 consecutive behind frames to deactivate.
 */
export function stepHysteresisGuard(
  state: HysteresisCounterState,
  isCloser: boolean,
  requiredFrames = OCCLUDER_HYSTERESIS_FRAMES,
): boolean {
  if (isCloser) {
    state.consecutiveCloser += 1;
    state.consecutiveBehind = 0;
    if (!state.active && state.consecutiveCloser >= requiredFrames) {
      state.active = true;
    }
  } else {
    state.consecutiveBehind += 1;
    state.consecutiveCloser = 0;
    if (state.active && state.consecutiveBehind >= requiredFrames) {
      state.active = false;
    }
  }
  return state.active;
}

/**
 * Phase 4 Depth-Proxy Occlusion Manager:
 * Renders invisible depth-writing CapsuleGeometry proxies for head, neck,
 * upper arms, and forearms at renderOrder=0 before the garment (renderOrder=1).
 * Pixels of the shirt physically behind closer limbs fail the GPU depth test.
 */
export class OcclusionManager {
  public readonly group: THREE.Group;

  private readonly capsuleGeometry: THREE.CapsuleGeometry;
  private readonly headGeometry: THREE.SphereGeometry;
  private readonly depthMaskMaterial: THREE.MeshBasicMaterial;
  private readonly limbDebugMaterial: THREE.MeshBasicMaterial;
  private readonly headDebugMaterial: THREE.MeshBasicMaterial;

  private readonly neckMesh: THREE.Mesh;
  private readonly headMesh: THREE.Mesh;
  private readonly leftUpperArmMesh: THREE.Mesh;
  private readonly rightUpperArmMesh: THREE.Mesh;
  private readonly leftForearmMesh: THREE.Mesh;
  private readonly rightForearmMesh: THREE.Mesh;

  private readonly depthContext: CalibratedDepthContext = {
    valid: false,
    shoulderMidWorldZ: 0,
    sceneUnitsPerMeter: 1,
  };

  private readonly leftForearmHysteresis = createHysteresisState();
  private readonly rightForearmHysteresis = createHysteresisState();

  private readonly vecStart = new THREE.Vector3();
  private readonly vecEnd = new THREE.Vector3();
  private readonly vecMid = new THREE.Vector3();
  private readonly vecDir = new THREE.Vector3();
  private readonly vecUp = new THREE.Vector3(0, 1, 0);
  private readonly quatScratch = new THREE.Quaternion();

  private enabled = true;
  private visualizeWireframes = false;
  private disposed = false;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'OcclusionProxyGroup';
    this.group.renderOrder = 0;

    // Unit capsule (radius=1, mid-cylinder=1 -> total height=3 along local Y)
    this.capsuleGeometry = new THREE.CapsuleGeometry(1, 1, 6, 12);
    this.headGeometry = new THREE.SphereGeometry(1, 14, 12);

    this.depthMaskMaterial = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
    });

    this.limbDebugMaterial = new THREE.MeshBasicMaterial({
      color: 0xf43f5e,
      wireframe: true,
      transparent: true,
      opacity: 0.65,
      depthWrite: true,
    });

    this.headDebugMaterial = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      wireframe: true,
      transparent: true,
      opacity: 0.65,
      depthWrite: true,
    });

    this.neckMesh = this.createProxyMesh('NeckOccluder', this.capsuleGeometry);
    this.headMesh = this.createProxyMesh('HeadOccluder', this.headGeometry);
    this.leftUpperArmMesh = this.createProxyMesh('LeftUpperArmOccluder', this.capsuleGeometry);
    this.rightUpperArmMesh = this.createProxyMesh('RightUpperArmOccluder', this.capsuleGeometry);
    this.leftForearmMesh = this.createProxyMesh('LeftForearmOccluder', this.capsuleGeometry);
    this.rightForearmMesh = this.createProxyMesh('RightForearmOccluder', this.capsuleGeometry);

    this.group.add(
      this.neckMesh,
      this.headMesh,
      this.leftUpperArmMesh,
      this.rightUpperArmMesh,
      this.leftForearmMesh,
      this.rightForearmMesh,
    );
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.group.visible = enabled;
    if (!enabled) {
      this.clear();
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setVisualizeWireframes(visualize: boolean): void {
    this.visualizeWireframes = visualize;
    const limbMat = visualize ? this.limbDebugMaterial : this.depthMaskMaterial;
    const headMat = visualize ? this.headDebugMaterial : this.depthMaskMaterial;

    this.neckMesh.material = headMat;
    this.headMesh.material = headMat;
    this.leftUpperArmMesh.material = limbMat;
    this.rightUpperArmMesh.material = limbMat;
    this.leftForearmMesh.material = limbMat;
    this.rightForearmMesh.material = limbMat;
  }

  public isVisualizingWireframes(): boolean {
    return this.visualizeWireframes;
  }

  public clear(): void {
    this.neckMesh.visible = false;
    this.headMesh.visible = false;
    this.leftUpperArmMesh.visible = false;
    this.rightUpperArmMesh.visible = false;
    this.leftForearmMesh.visible = false;
    this.rightForearmMesh.visible = false;
    this.depthContext.valid = false;
    resetHysteresisState(this.leftForearmHysteresis);
    resetHysteresisState(this.rightForearmHysteresis);
  }

  public update(
    landmarks: ReadonlyArray<MappedLandmark>,
    worldLandmarks: ReadonlyArray<NormalizedLandmarkPoint> | undefined,
    placement: GarmentPlacementResult,
    spec: GarmentTemplateSpec,
  ): void {
    if (this.disposed || !this.enabled || !placement.anchored) {
      this.clear();
      return;
    }

    const leftShoulder = landmarks[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER];
    const rightShoulder = landmarks[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER];
    if (!leftShoulder?.isValid || !rightShoulder?.isValid) {
      this.clear();
      return;
    }

    const shoulderW = placement.shoulderWidthScene;
    computeCalibratedDepthContext(worldLandmarks, shoulderW, this.depthContext);

    const leftShoulderZ = mapWorldDepthToSceneZ(
      worldLandmarks?.[TRACKED_LANDMARK_INDICES.LEFT_SHOULDER],
      this.depthContext,
      0,
    );
    const rightShoulderZ = mapWorldDepthToSceneZ(
      worldLandmarks?.[TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER],
      this.depthContext,
      0,
    );

    const sMidX = (leftShoulder.x + rightShoulder.x) * 0.5;
    const sMidY = (leftShoulder.y + rightShoulder.y) * 0.5;
    const sMidZ = (leftShoulderZ + rightShoulderZ) * 0.5;

    // 1. Neck proxy positioned behind the front collar rim and slightly wider than the inner collar
    // so it blocks the interior back collar wall cleanly without leaving vertical collar ears.
    const nose = landmarks[TRACKED_LANDMARK_INDICES.NOSE];
    const neckTopX = nose?.isValid ? sMidX + (nose.x - sMidX) * 0.35 : sMidX;
    const neckBottomY = sMidY + shoulderW * 0.08;
    const neckTopY = nose?.isValid
      ? Math.max(sMidY + shoulderW * 0.22, Math.min(sMidY + shoulderW * 0.46, nose.y - shoulderW * 0.08))
      : sMidY + shoulderW * 0.34;
    const neckRadius = spec.collarRadius * placement.scale.x * 1.06;
    const neckDepthRadius = spec.torsoDepth * placement.scale.z * 0.14;
    const neckDepthScale = neckRadius > 1e-4 ? neckDepthRadius / neckRadius : 0.4;
    const neckCenterZ = sMidZ - spec.torsoDepth * placement.scale.z * 0.24;

    this.orientCapsuleBetween(
      this.neckMesh,
      sMidX,
      neckBottomY,
      neckCenterZ,
      neckTopX,
      neckTopY,
      neckCenterZ,
      neckRadius,
      neckDepthScale,
    );
    this.neckMesh.visible = true;

    // 2. Head proxy positioned strictly above neck/collar to protect chin & face
    const headX = nose?.isValid ? nose.x : sMidX;
    const headY = nose?.isValid
      ? Math.max(sMidY + shoulderW * 0.46, nose.y + shoulderW * 0.08)
      : sMidY + shoulderW * 0.58;
    const noseZ = nose?.isValid
      ? mapWorldDepthToSceneZ(worldLandmarks?.[TRACKED_LANDMARK_INDICES.NOSE], this.depthContext, 0)
      : sMidZ;
    const headRadius = shoulderW * 0.18;
    this.headMesh.position.set(headX, headY, noseZ - shoulderW * 0.04);
    this.headMesh.scale.set(headRadius, headRadius * 1.1, headRadius * 0.85);
    this.headMesh.visible = true;

    // Chest front surface threshold for forearm 3-frame hysteresis
    const chestHalfDepth = spec.torsoDepth * 0.5 * placement.scale.z;
    const chestForearmThresholdZ = chestHalfDepth * 0.35;

    // 3. Left & Right Arm proxies
    this.updateArmOccluders(
      landmarks,
      worldLandmarks,
      TRACKED_LANDMARK_INDICES.LEFT_SHOULDER,
      TRACKED_LANDMARK_INDICES.LEFT_ELBOW,
      TRACKED_LANDMARK_INDICES.LEFT_WRIST,
      leftShoulderZ,
      shoulderW,
      chestForearmThresholdZ,
      this.leftUpperArmMesh,
      this.leftForearmMesh,
      this.leftForearmHysteresis,
    );

    this.updateArmOccluders(
      landmarks,
      worldLandmarks,
      TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER,
      TRACKED_LANDMARK_INDICES.RIGHT_ELBOW,
      TRACKED_LANDMARK_INDICES.RIGHT_WRIST,
      rightShoulderZ,
      shoulderW,
      chestForearmThresholdZ,
      this.rightUpperArmMesh,
      this.rightForearmMesh,
      this.rightForearmHysteresis,
    );
  }

  public getMetrics(): OcclusionMetrics {
    return {
      enabled: this.enabled,
      leftForearmActive: this.leftForearmHysteresis.active,
      rightForearmActive: this.rightForearmHysteresis.active,
      neckActive: this.neckMesh.visible,
      headActive: this.headMesh.visible,
      calibratedDepthValid: this.depthContext.valid,
    };
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.capsuleGeometry.dispose();
    this.headGeometry.dispose();
    this.depthMaskMaterial.dispose();
    this.limbDebugMaterial.dispose();
    this.headDebugMaterial.dispose();
  }

  private createProxyMesh(name: string, geometry: THREE.BufferGeometry): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, this.depthMaskMaterial);
    mesh.name = name;
    mesh.renderOrder = 0;
    mesh.frustumCulled = false;
    mesh.visible = false;
    return mesh;
  }

  private updateArmOccluders(
    landmarks: ReadonlyArray<MappedLandmark>,
    worldLandmarks: ReadonlyArray<NormalizedLandmarkPoint> | undefined,
    shoulderIdx: number,
    elbowIdx: number,
    wristIdx: number,
    shoulderZ: number,
    shoulderW: number,
    chestForearmThresholdZ: number,
    upperArmMesh: THREE.Mesh,
    forearmMesh: THREE.Mesh,
    forearmHysteresis: HysteresisCounterState,
  ): void {
    const shoulder = landmarks[shoulderIdx];
    const elbow = landmarks[elbowIdx];
    const wrist = landmarks[wristIdx];

    if (!shoulder?.isValid || !elbow?.isValid) {
      upperArmMesh.visible = false;
      forearmMesh.visible = false;
      stepHysteresisGuard(forearmHysteresis, false);
      return;
    }

    const elbowZ = mapWorldDepthToSceneZ(worldLandmarks?.[elbowIdx], this.depthContext, 0);
    const upperArmRadius = shoulderW * 0.075;

    // Activate upper-arm occluder only when the elbow itself moves in front of the chest,
    // starting 30% down the arm so the shoulder cap never punches a hole through the shirt seam.
    if (this.depthContext.valid && elbowZ > chestForearmThresholdZ * 0.9) {
      const startX = shoulder.x + (elbow.x - shoulder.x) * 0.3;
      const startY = shoulder.y + (elbow.y - shoulder.y) * 0.3;
      const startZ = shoulderZ + (elbowZ - shoulderZ) * 0.3;
      this.orientCapsuleBetween(
        upperArmMesh,
        startX,
        startY,
        startZ,
        elbow.x,
        elbow.y,
        elbowZ,
        upperArmRadius,
      );
      upperArmMesh.visible = true;
    } else {
      upperArmMesh.visible = false;
    }

    if (!wrist?.isValid) {
      forearmMesh.visible = false;
      stepHysteresisGuard(forearmHysteresis, false);
      return;
    }

    const wristZ = mapWorldDepthToSceneZ(worldLandmarks?.[wristIdx], this.depthContext, 0);
    const isForearmCloser =
      this.depthContext.valid && Math.max(elbowZ, wristZ) > chestForearmThresholdZ;
    const isForearmActive = stepHysteresisGuard(forearmHysteresis, isForearmCloser);

    if (isForearmActive) {
      const forearmRadius = shoulderW * 0.115;
      this.orientCapsuleBetween(
        forearmMesh,
        elbow.x,
        elbow.y,
        elbowZ,
        wrist.x,
        wrist.y,
        wristZ,
        forearmRadius,
      );
      forearmMesh.visible = true;
    } else {
      forearmMesh.visible = false;
    }
  }

  private orientCapsuleBetween(
    mesh: THREE.Mesh,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    radius: number,
    depthScale = 1,
  ): void {
    this.vecStart.set(ax, ay, az);
    this.vecEnd.set(bx, by, bz);
    this.vecMid.addVectors(this.vecStart, this.vecEnd).multiplyScalar(0.5);
    this.vecDir.subVectors(this.vecEnd, this.vecStart);

    const len = this.vecDir.length();
    if (len > 1e-5) {
      this.vecDir.divideScalar(len);
      this.quatScratch.setFromUnitVectors(this.vecUp, this.vecDir);
    } else {
      this.quatScratch.identity();
    }

    mesh.position.copy(this.vecMid);
    mesh.quaternion.copy(this.quatScratch);
    // CapsuleGeometry(1, 1) spans [-1.5, +1.5] along local Y (height=3)
    mesh.scale.set(radius, Math.max(0.01, (len + radius * 1.2) / 3), radius * depthScale);
  }
}

