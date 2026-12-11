import { afterEach, describe, expect, it } from 'vitest';
import { setPlatform } from '../../lib/platform';
import { systemMetricsMeasured, visibleMetrics } from './TelemetryPrivacy';

afterEach(() => setPlatform(null));

describe('CPU y RAM fuera de Windows (1.0.26)', () => {
  it('en Windows se anuncian como siempre', () => {
    setPlatform('windows');
    expect(systemMetricsMeasured()).toBe(true);
    expect(visibleMetrics(['opens', 'ram_mib', 'cpu_percent'])).toEqual(['opens', 'ram_mib', 'cpu_percent']);
  });

  it('en macOS y Linux no se presentan como datos recogidos', () => {
    for (const platform of ['macos', 'linux'] as const) {
      setPlatform(platform);
      expect(systemMetricsMeasured()).toBe(false);
      expect(visibleMetrics(['opens', 'ram_mib', 'cpu_percent', 'errors'])).toEqual(['opens', 'errors']);
    }
  });
});
