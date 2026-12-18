import type { GarmentTemplateId } from '../types/ar';
import type { GarmentFitParameters, GarmentFitPreset } from './types';

export const BASE_FIT_PRESETS: Record<GarmentFitPreset, GarmentFitParameters> = {
  slim: {
    preset: 'slim',
    shoulderEase: -0.03,
    torsoEase: -0.06,
    sleeveEase: -0.08,
    lengthAdjustment: -0.03,
    widthAdjustment: -0.05,
    chestDepthEase: -0.04,
    waistTaperRatio: 0.94,
    maxDeformationRatio: 0.22,
  },
  regular: {
    preset: 'regular',
    shoulderEase: 0.0,
    torsoEase: 0.0,
    sleeveEase: 0.0,
    lengthAdjustment: 0.0,
    widthAdjustment: 0.0,
    chestDepthEase: 0.0,
    waistTaperRatio: 1.0,
    maxDeformationRatio: 0.28,
  },
  relaxed: {
    preset: 'relaxed',
    shoulderEase: 0.045,
    torsoEase: 0.075,
    sleeveEase: 0.09,
    lengthAdjustment: 0.035,
    widthAdjustment: 0.055,
    chestDepthEase: 0.05,
    waistTaperRatio: 1.04,
    maxDeformationRatio: 0.34,
  },
  oversized: {
    preset: 'oversized',
    shoulderEase: 0.11,
    torsoEase: 0.16,
    sleeveEase: 0.18,
    lengthAdjustment: 0.085,
    widthAdjustment: 0.08,
    chestDepthEase: 0.1,
    waistTaperRatio: 1.09,
    maxDeformationRatio: 0.4,
  },
};

const TEMPLATE_PRESET_OVERRIDES: Partial<
  Record<GarmentTemplateId, Partial<Record<GarmentFitPreset, Partial<GarmentFitParameters>>>>
> = {
  oversized: {
    // Dropped-shoulder template already builds inherent drape into spec dimensions
    oversized: {
      shoulderEase: 0.075,
      torsoEase: 0.11,
      sleeveEase: 0.12,
      lengthAdjustment: 0.055,
      widthAdjustment: 0.05,
    },
    slim: {
      shoulderEase: -0.015,
      torsoEase: -0.03,
      waistTaperRatio: 0.97,
    },
  },
  longsleeve: {
    // Keep sleeve cuffs near wrists even in relaxed/oversized fits
    relaxed: {
      sleeveEase: 0.07,
      lengthAdjustment: 0.03,
    },
    oversized: {
      shoulderEase: 0.09,
      torsoEase: 0.13,
      sleeveEase: 0.11,
      lengthAdjustment: 0.065,
    },
  },
};

export function resolveGarmentFitParameters(
  preset: GarmentFitPreset,
  templateId: GarmentTemplateId,
): GarmentFitParameters {
  const base = BASE_FIT_PRESETS[preset];
  const override = TEMPLATE_PRESET_OVERRIDES[templateId]?.[preset];
  if (!override) {
    return { ...base };
  }
  return {
    ...base,
    ...override,
    preset,
  };
}

