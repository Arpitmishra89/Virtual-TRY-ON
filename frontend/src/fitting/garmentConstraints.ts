import type { GarmentTemplateId } from '../types/ar';
import type { UnconstrainedFitSolution } from './fitSolver';
import type { FittingConfidence, GarmentConstraints } from './types';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function stepLimited(current: number, target: number, maxDelta: number): number {
  const delta = target - current;
  if (Math.abs(delta) <= maxDelta) {
    return target;
  }
  return current + Math.sign(delta) * maxDelta;
}

export const GARMENT_CONSTRAINTS: Record<GarmentTemplateId, GarmentConstraints> = {
  crewneck: {
    minWidthScale: 0.35,
    maxWidthScale: 3.4,
    minHeightScale: 0.38,
    maxHeightScale: 3.5,
    maxShoulderExpansion: 0.16,
    maxSleeveDeformation: 0.24,
    maxTorsoDeformation: 0.22,
    maxFrameDelta: 0.08,
  },
  oversized: {
    minWidthScale: 0.38,
    maxWidthScale: 3.7,
    minHeightScale: 0.4,
    maxHeightScale: 3.8,
    maxShoulderExpansion: 0.2,
    maxSleeveDeformation: 0.28,
    maxTorsoDeformation: 0.28,
    maxFrameDelta: 0.08,
  },
  longsleeve: {
    minWidthScale: 0.35,
    maxWidthScale: 3.4,
    minHeightScale: 0.38,
    maxHeightScale: 3.5,
    maxShoulderExpansion: 0.15,
    maxSleeveDeformation: 0.2,
    maxTorsoDeformation: 0.2,
    maxFrameDelta: 0.075,
  },
};

export function getGarmentConstraints(templateId: GarmentTemplateId): GarmentConstraints {
  return GARMENT_CONSTRAINTS[templateId];
}

export interface ConstrainedFitOutput extends UnconstrainedFitSolution {
  constrained: boolean;
}

/**
 * Enforces template min/max scale bounds, shoulder/torso/sleeve deformation limits,
 * and smooth frame-to-frame parameter deltas; preserves the last valid fit on unreliable frames.
 */
export function applyGarmentConstraints(
  raw: UnconstrainedFitSolution,
  confidence: FittingConfidence,
  prevValid: ConstrainedFitOutput | null,
  constraints: GarmentConstraints,
  deltaTimeSec: number,
): ConstrainedFitOutput {
  if (!confidence.isReliable && prevValid) {
    return {
      ...prevValid,
      constrained: true,
    };
  }

  let constrained = false;

  const boundedWidth = clamp(raw.widthScale, constraints.minWidthScale, constraints.maxWidthScale);
  const boundedHeight = clamp(raw.heightScale, constraints.minHeightScale, constraints.maxHeightScale);
  const boundedDepth = clamp(raw.depthScale, constraints.minWidthScale, constraints.maxWidthScale);
  const boundedShoulder = clamp(
    raw.shoulderAdjustment,
    -constraints.maxShoulderExpansion * 0.5,
    constraints.maxShoulderExpansion,
  );
  const boundedTorso = clamp(
    raw.torsoAdjustment,
    -constraints.maxTorsoDeformation * 0.5,
    constraints.maxTorsoDeformation,
  );
  const boundedSleeveLen = clamp(
    raw.sleeveLengthAdjustment,
    -constraints.maxSleeveDeformation * 0.75,
    constraints.maxSleeveDeformation,
  );
  const boundedSleeveRad = clamp(
    raw.sleeveRadiusAdjustment,
    -constraints.maxSleeveDeformation * 0.65,
    constraints.maxSleeveDeformation,
  );
  const boundedLen = clamp(
    raw.lengthAdjustment,
    -constraints.maxTorsoDeformation * 0.5,
    constraints.maxTorsoDeformation,
  );
  const boundedAnchorShift = clamp(raw.verticalAnchorShiftRatio, -0.025, 0.05);

  if (
    boundedWidth !== raw.widthScale ||
    boundedHeight !== raw.heightScale ||
    boundedDepth !== raw.depthScale ||
    boundedShoulder !== raw.shoulderAdjustment ||
    boundedTorso !== raw.torsoAdjustment ||
    boundedSleeveLen !== raw.sleeveLengthAdjustment ||
    boundedSleeveRad !== raw.sleeveRadiusAdjustment ||
    boundedLen !== raw.lengthAdjustment
  ) {
    constrained = true;
  }

  if (!prevValid) {
    return {
      widthScale: boundedWidth,
      heightScale: boundedHeight,
      depthScale: boundedDepth,
      shoulderAdjustment: boundedShoulder,
      torsoAdjustment: boundedTorso,
      sleeveLengthAdjustment: boundedSleeveLen,
      sleeveRadiusAdjustment: boundedSleeveRad,
      lengthAdjustment: boundedLen,
      verticalAnchorShiftRatio: boundedAnchorShift,
      constrained,
    };
  }

  // Allow smooth preset switches and motion tracking while blocking abrupt single-frame pops
  const dtNorm = clamp(deltaTimeSec * 60, 0.25, 3.0);
  const scaleStep = constraints.maxFrameDelta * dtNorm;
  const ratioStep = Math.max(0.015, scaleStep * 0.45);

  return {
    widthScale: stepLimited(prevValid.widthScale, boundedWidth, scaleStep),
    heightScale: stepLimited(prevValid.heightScale, boundedHeight, scaleStep),
    depthScale: stepLimited(prevValid.depthScale, boundedDepth, scaleStep),
    shoulderAdjustment: stepLimited(prevValid.shoulderAdjustment, boundedShoulder, ratioStep),
    torsoAdjustment: stepLimited(prevValid.torsoAdjustment, boundedTorso, ratioStep),
    sleeveLengthAdjustment: stepLimited(
      prevValid.sleeveLengthAdjustment,
      boundedSleeveLen,
      ratioStep,
    ),
    sleeveRadiusAdjustment: stepLimited(
      prevValid.sleeveRadiusAdjustment,
      boundedSleeveRad,
      ratioStep,
    ),
    lengthAdjustment: stepLimited(prevValid.lengthAdjustment, boundedLen, ratioStep),
    verticalAnchorShiftRatio: stepLimited(
      prevValid.verticalAnchorShiftRatio,
      boundedAnchorShift,
      ratioStep * 0.5,
    ),
    constrained,
  };
}

