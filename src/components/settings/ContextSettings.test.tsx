import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { api } from '../../lib/ipc';
import { setLocale } from '../../i18n';
import {
  AUTO_COMPACT_ENABLED_KEY,
  AUTO_COMPACT_MAX_TOKENS,
  AUTO_COMPACT_MIN_TOKENS,
  AUTO_COMPACT_THRESHOLD_KEY,
  readAutoCompactConfig,
} from '../../lib/context';
import { useStore } from '../../state/store';
import { AutoCompactionCard } from './ContextSettings';

const originalState = useStore.getState();

beforeEach(() => {
  useStore.setState({ settings: {} });
  vi.spyOn(api, 'setSetting').mockResolvedValue();
});

afterEach(() => {
  setLocale('es');
  useStore.setState(originalState);
  vi.restoreAllMocks();
});

describe('ContextSettings — compactación automática', () => {
  it('renderiza interruptor y selector de umbral en español e inglés', () => {
    const noop = () => {};

    setLocale('es');
    const htmlEs = renderToStaticMarkup(
      <AutoCompactionCard
        enabled
        rawThreshold={150_000}
        resend
        onEnabledChange={noop}
        onThresholdChange={noop}
        onResendChange={noop}
      />,
    );
    expect(htmlEs).toContain('aria-label="Compactación automática"');
    expect(htmlEs).toContain('aria-checked="true"');
    expect(htmlEs).toContain('Umbral de tokens');
    expect(htmlEs).toContain('150 k tokens');
    expect(htmlEs).not.toContain('compact-threshold-input');

    setLocale('en');
    const htmlEn = renderToStaticMarkup(
      <AutoCompactionCard
        enabled
        rawThreshold={150_000}
        resend
        onEnabledChange={noop}
        onThresholdChange={noop}
        onResendChange={noop}
      />,
    );
    expect(htmlEn).toContain('aria-label="Automatic compaction"');
    expect(htmlEn).toContain('Token threshold');
    expect(htmlEn).toContain('150 k tokens');
  });

  it('muestra el campo numérico acotado cuando se guarda un umbral personalizado', () => {
    const noop = () => {};
    setLocale('es');
    const html = renderToStaticMarkup(
      <AutoCompactionCard
        enabled
        rawThreshold={95_000}
        resend
        onEnabledChange={noop}
        onThresholdChange={noop}
        onResendChange={noop}
      />,
    );
    expect(html).toContain('compact-threshold-input');
    expect(html).toContain('aria-label="Umbral personalizado en tokens"');
    expect(html).toContain(`min="${AUTO_COMPACT_MIN_TOKENS}"`);
    expect(html).toContain(`max="${AUTO_COMPACT_MAX_TOKENS}"`);
    expect(html).toContain('value="95000"');
  });

  it('persiste la activación y el umbral mediante store.setSetting', async () => {
    await useStore.getState().setSetting(AUTO_COMPACT_ENABLED_KEY, true);
    await useStore.getState().setSetting(AUTO_COMPACT_THRESHOLD_KEY, 200_000);

    expect(api.setSetting).toHaveBeenNthCalledWith(1, AUTO_COMPACT_ENABLED_KEY, true);
    expect(api.setSetting).toHaveBeenNthCalledWith(2, AUTO_COMPACT_THRESHOLD_KEY, 200_000);
    expect(readAutoCompactConfig(useStore.getState().settings)).toEqual({
      enabled: true,
      thresholdTokens: 200_000,
    });
  });
});
