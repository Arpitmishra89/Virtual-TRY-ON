import type { GarmentTemplateId } from '../types/ar';

export interface GarmentTemplateSpec {
  id: GarmentTemplateId;
  label: string;
  description: string;
  /** Canonical chest/shoulder width before body-relative scaling */
  torsoWidth: number;
  /** Canonical bottom hem width */
  hemWidth: number;
  /** Canonical torso vertical length from hem to shoulder top */
  torsoLength: number;
  /** Canonical front-to-back chest depth */
  torsoDepth: number;
  /** Collar opening half-width */
  collarRadius: number;
  /** Front crew neckline dip depth */
  collarDip: number;
  /** Normalized Y fraction of torsoLength where shoulder anchor sits (-0.5..+0.5) */
  shoulderAnchorYRatio: number;
  /** Sleeve length from shoulder socket to cuff */
  sleeveLength: number;
  /** Sleeve radius at shoulder socket */
  sleeveRadius: number;
  /** Sleeve radius at cuff */
  cuffRadius: number;
  /** Downward angle from horizontal in radians */
  sleeveAngleRad: number;
  /** Material PBR roughness */
  roughness: number;
  /** Material PBR metalness */
  metalness: number;
  /** Primary fabric hex color */
  baseColor: string;
  /** Accent stripe / graphic hex color */
  accentColor: string;
  /** Collar / cuff ribbing hex color */
  trimColor: string;
}

/**
 * Multiplier converting skeletal glenohumeral shoulder distance (landmarks 11-12)
 * into outer garment shoulder width (accounts for deltoids and clothing thickness).
 */
export const GARMENT_SHOULDER_FIT_MULTIPLIER = 1.62;

/**
 * Multiplier converting measured torso height into garment vertical scale.
 */
export const GARMENT_TORSO_HEIGHT_MULTIPLIER = 1.18;

/**
 * Fallback torso height-to-shoulder-width ratio when hips (23, 24) are outside the frame.
 */
export const FALLBACK_TORSO_TO_SHOULDER_RATIO = 1.42;

export const GARMENT_TEMPLATES: Record<GarmentTemplateId, GarmentTemplateSpec> = {
  crewneck: {
    id: 'crewneck',
    label: 'Crewneck Tee',
    description: 'Classic athletic fit with short sleeves and rib crew collar',
    torsoWidth: 1.0,
    hemWidth: 0.96,
    torsoLength: 1.24,
    torsoDepth: 0.36,
    collarRadius: 0.26,
    collarDip: 0.13,
    shoulderAnchorYRatio: 0.43,
    sleeveLength: 0.36,
    sleeveRadius: 0.165,
    cuffRadius: 0.14,
    sleeveAngleRad: 0.54,
    roughness: 0.86,
    metalness: 0.02,
    baseColor: '#1d4ed8',
    accentColor: '#93c5fd',
    trimColor: '#1e3a8a',
  },
  oversized: {
    id: 'oversized',
    label: 'Oversized Boxy',
    description: 'Relaxed dropped-shoulder silhouette with wider hem and sleeves',
    torsoWidth: 1.16,
    hemWidth: 1.18,
    torsoLength: 1.34,
    torsoDepth: 0.42,
    collarRadius: 0.27,
    collarDip: 0.11,
    shoulderAnchorYRatio: 0.43,
    sleeveLength: 0.48,
    sleeveRadius: 0.2,
    cuffRadius: 0.18,
    sleeveAngleRad: 0.62,
    roughness: 0.9,
    metalness: 0.02,
    baseColor: '#334155',
    accentColor: '#f59e0b',
    trimColor: '#1e293b',
  },
  longsleeve: {
    id: 'longsleeve',
    label: 'Long Sleeve',
    description: 'Tailored knit torso with full-length tapered sleeves',
    torsoWidth: 0.98,
    hemWidth: 0.94,
    torsoLength: 1.24,
    torsoDepth: 0.36,
    collarRadius: 0.25,
    collarDip: 0.12,
    shoulderAnchorYRatio: 0.43,
    sleeveLength: 0.92,
    sleeveRadius: 0.155,
    cuffRadius: 0.095,
    sleeveAngleRad: 0.78,
    roughness: 0.84,
    metalness: 0.03,
    baseColor: '#0f766e',
    accentColor: '#5eead4',
    trimColor: '#115e59',
  },
};

export const GARMENT_TEMPLATE_LIST: ReadonlyArray<GarmentTemplateSpec> = [
  GARMENT_TEMPLATES.crewneck,
  GARMENT_TEMPLATES.oversized,
  GARMENT_TEMPLATES.longsleeve,
];

export function getGarmentTemplate(id: GarmentTemplateId): GarmentTemplateSpec {
  return GARMENT_TEMPLATES[id];
}

