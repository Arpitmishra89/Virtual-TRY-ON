import { describe, expect, it } from 'vitest';
import {
  QualityTierManager,
  WARMUP_SAMPLE_COUNT,
  classifyMeasuredTier,
  detectInitialTier,
} from '../tierManager';

describe('QualityTierManager (Phase 6 adaptive profiling)', () => {
  it('detects device hints for low, balanced, and high starting tiers', () => {
    expect(detectInitialTier({ deviceMemory: 2, hardwareConcurrency: 2, viewportWidth: 390 })).toBe(
      'low',
    );
    expect(
      detectInitialTier({ deviceMemory: 4, hardwareConcurrency: 8, viewportWidth: 1280 }),
    ).toBe('balanced');
    expect(
      detectInitialTier({ deviceMemory: 8, hardwareConcurrency: 8, viewportWidth: 1440 }),
    ).toBe('high');
  });

  it('classifies measured pose latency and render FPS into high, balanced, or low tiers', () => {
    expect(classifyMeasuredTier(16, 60, 'GPU')).toBe('high');
    expect(classifyMeasuredTier(35, 30, 'GPU')).toBe('balanced');
    expect(classifyMeasuredTier(18, 45, 'CPU')).toBe('balanced');
    expect(classifyMeasuredTier(68, 28, 'CPU')).toBe('low');
    expect(classifyMeasuredTier(20, 15, 'GPU')).toBe('low');
  });

  it('profiles warmup cycles before adapting auto tier and respects manual override', () => {
    const manager = new QualityTierManager({
      deviceMemory: 8,
      hardwareConcurrency: 8,
      viewportWidth: 1440,
    });
    expect(manager.getActiveTier()).toBe('high');

    // Feed 9 slow CPU samples: stays in initial tier until warmup sample #10 completes
    for (let i = 0; i < WARMUP_SAMPLE_COUNT - 1; i += 1) {
      const step = manager.recordPoseSample(65, 22, 'CPU');
      expect(step.changed).toBe(false);
    }

    const tenth = manager.recordPoseSample(65, 22, 'CPU');
    expect(tenth.changed).toBe(true);
    expect(tenth.profile.tier).toBe('low');
    expect(tenth.profile.segmenterStride).toBe(0);
    expect(tenth.profile.maxDpr).toBe(1.0);
    expect(tenth.profile.webcamIdealWidth).toBe(640);

    // Manual override bypasses auto adaptation
    const forcedHigh = manager.setMode('high');
    expect(forcedHigh.tier).toBe('high');
    expect(manager.recordPoseSample(75, 12, 'CPU').changed).toBe(false);
    expect(manager.getActiveTier()).toBe('high');
  });
});

