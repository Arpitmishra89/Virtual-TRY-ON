import { PoseLandmarker } from '@mediapipe/tasks-vision';
import * as THREE from 'three';
import type { MappedLandmark } from '../types/ar';
import { POSE_LANDMARK_COUNT, TRACKED_INDEX_SET, TRACKED_LANDMARK_INDICES } from '../vision/config';

export interface PoseConnectionPair {
  start: number;
  end: number;
}

const FALLBACK_POSE_CONNECTIONS: ReadonlyArray<PoseConnectionPair> = [
  { start: 0, end: 1 },
  { start: 1, end: 2 },
  { start: 2, end: 3 },
  { start: 3, end: 7 },
  { start: 0, end: 4 },
  { start: 4, end: 5 },
  { start: 5, end: 6 },
  { start: 6, end: 8 },
  { start: 9, end: 10 },
  { start: 11, end: 12 },
  { start: 11, end: 13 },
  { start: 13, end: 15 },
  { start: 12, end: 14 },
  { start: 14, end: 16 },
  { start: 11, end: 23 },
  { start: 12, end: 24 },
  { start: 23, end: 24 },
  { start: 23, end: 25 },
  { start: 25, end: 27 },
  { start: 24, end: 26 },
  { start: 26, end: 28 },
];

const COLOR_TORSO_ANCHOR = new THREE.Color(0x34d399); // Shoulders & hips
const COLOR_TRACKED_LIMB = new THREE.Color(0x38bdf8); // Nose, elbows, wrists
const COLOR_SECONDARY = new THREE.Color(0x94a3b8); // Remaining 24 landmarks

/**
 * Renders all 33 MediaPipe pose landmarks and skeleton connections using
 * preallocated InstancedMesh + LineSegments buffers (zero per-frame allocations).
 */
export class LandmarkOverlay {
  public readonly group: THREE.Group;

  private readonly connections: ReadonlyArray<PoseConnectionPair>;
  private readonly sphereGeometry: THREE.SphereGeometry;
  private readonly sphereMaterial: THREE.MeshBasicMaterial;
  private readonly pointsMesh: THREE.InstancedMesh;

  private readonly linePositions: Float32Array;
  private readonly lineGeometry: THREE.BufferGeometry;
  private readonly linePositionAttr: THREE.BufferAttribute;
  private readonly lineMaterial: THREE.LineBasicMaterial;
  private readonly linesMesh: THREE.LineSegments;

  private readonly dummy = new THREE.Object3D();

  constructor(landmarkCount = POSE_LANDMARK_COUNT) {
    this.group = new THREE.Group();
    this.group.name = 'PoseLandmarkOverlay';

    const mpConnections = PoseLandmarker?.POSE_CONNECTIONS;
    this.connections =
      Array.isArray(mpConnections) && mpConnections.length > 0
        ? mpConnections
        : FALLBACK_POSE_CONNECTIONS;

    this.sphereGeometry = new THREE.SphereGeometry(0.032, 12, 10);
    this.sphereMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    this.pointsMesh = new THREE.InstancedMesh(
      this.sphereGeometry,
      this.sphereMaterial,
      landmarkCount,
    );
    this.pointsMesh.frustumCulled = false;
    this.pointsMesh.renderOrder = 2;

    for (let i = 0; i < landmarkCount; i += 1) {
      this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.pointsMesh.setMatrixAt(i, this.dummy.matrix);
      this.pointsMesh.setColorAt(i, this.getLandmarkColor(i));
    }
    this.pointsMesh.instanceMatrix.needsUpdate = true;
    if (this.pointsMesh.instanceColor) {
      this.pointsMesh.instanceColor.needsUpdate = true;
    }

    // 2 vertices * 3 floats per connection
    this.linePositions = new Float32Array(this.connections.length * 6);
    this.lineGeometry = new THREE.BufferGeometry();
    this.linePositionAttr = new THREE.BufferAttribute(this.linePositions, 3);
    this.linePositionAttr.setUsage(THREE.DynamicDrawUsage);
    this.lineGeometry.setAttribute('position', this.linePositionAttr);
    this.lineGeometry.setDrawRange(0, 0);

    this.lineMaterial = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
    });
    this.linesMesh = new THREE.LineSegments(this.lineGeometry, this.lineMaterial);
    this.linesMesh.frustumCulled = false;
    this.linesMesh.renderOrder = 1;

    this.group.add(this.linesMesh);
    this.group.add(this.pointsMesh);
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public isVisible(): boolean {
    return this.group.visible;
  }

  public clear(): void {
    for (let i = 0; i < this.pointsMesh.count; i += 1) {
      this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.pointsMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.pointsMesh.instanceMatrix.needsUpdate = true;
    this.lineGeometry.setDrawRange(0, 0);
  }

  public update(mappedLandmarks: ReadonlyArray<MappedLandmark>): void {
    const pointCount = Math.min(this.pointsMesh.count, mappedLandmarks.length);

    for (let i = 0; i < pointCount; i += 1) {
      const lm = mappedLandmarks[i];
      if (lm.isValid) {
        this.dummy.position.set(lm.x, lm.y, lm.z);
        const radiusScale = TRACKED_INDEX_SET.has(i) ? 1.35 : 0.82;
        this.dummy.scale.setScalar(radiusScale);
      } else {
        this.dummy.scale.setScalar(0);
      }
      this.dummy.updateMatrix();
      this.pointsMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.pointsMesh.instanceMatrix.needsUpdate = true;

    let vertexCount = 0;
    let offset = 0;
    for (let i = 0; i < this.connections.length; i += 1) {
      const conn = this.connections[i];
      const a = mappedLandmarks[conn.start];
      const b = mappedLandmarks[conn.end];
      if (!a?.isValid || !b?.isValid) {
        continue;
      }

      this.linePositions[offset] = a.x;
      this.linePositions[offset + 1] = a.y;
      this.linePositions[offset + 2] = a.z;
      this.linePositions[offset + 3] = b.x;
      this.linePositions[offset + 4] = b.y;
      this.linePositions[offset + 5] = b.z;
      offset += 6;
      vertexCount += 2;
    }

    this.linePositionAttr.needsUpdate = true;
    this.lineGeometry.setDrawRange(0, vertexCount);
  }

  public dispose(): void {
    this.sphereGeometry.dispose();
    this.sphereMaterial.dispose();
    this.lineGeometry.dispose();
    this.lineMaterial.dispose();
  }

  private getLandmarkColor(index: number): THREE.Color {
    if (
      index === TRACKED_LANDMARK_INDICES.LEFT_SHOULDER ||
      index === TRACKED_LANDMARK_INDICES.RIGHT_SHOULDER ||
      index === TRACKED_LANDMARK_INDICES.LEFT_HIP ||
      index === TRACKED_LANDMARK_INDICES.RIGHT_HIP
    ) {
      return COLOR_TORSO_ANCHOR;
    }
    if (TRACKED_INDEX_SET.has(index)) {
      return COLOR_TRACKED_LIMB;
    }
    return COLOR_SECONDARY;
  }
}

