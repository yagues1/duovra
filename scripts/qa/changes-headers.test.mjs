import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

test('F8: las cabeceras Git crecientes se validan en un proceso con plazo externo', () => {
  execFileSync(process.execPath, ['--input-type=module', '--eval', String.raw`
    import assert from 'node:assert/strict';
    import { createServer } from 'vite';

    const server = await createServer({
      configFile: false, envFile: false, appType: 'custom',
      server: { middlewareMode: true, watch: null, hmr: false },
    });
    try {
      const { splitTurnDiff, resolveTurnChanges, rawChangePatch } = await server.ssrLoadModule('/src/lib/changes.ts');
      const binary = '\nBinary files differ\n';
      for (const size of [8, 64, 512, 2048, 65536, 262144]) {
        const path = 'folder b/n'.repeat(size);
        const octal = '\\303\\241'.repeat(size);
        const header = 'diff --git ';
        const valid = header + 'a/' + path + ' b/' + path + binary;
        const malformed = [
          header + '"a/' + 'x'.repeat(size) + ' b/valid' + binary,
          header + 'a/valid "b/' + 'x'.repeat(size) + binary,
          header + 'a/' + path + ' b/another name' + binary,
          header + '"a/' + octal + '" "b/' + octal + '\\999"' + binary,
        ];
        for (const diff of malformed) {
          assert.deepEqual(splitTurnDiff(diff, ['valid']), []);
          const result = resolveTurnChanges([{ id: 'diff', kind: 'diff', status: 'completed', diff }]);
          assert.equal(result.total.state, 'partial');
          assert.equal(result.changes[0].diff, diff);
          assert.equal(rawChangePatch(result.full), undefined);
        }
        assert.deepEqual(splitTurnDiff(valid).map(c => c.path), size <= 512 ? [path] : []);
        const quoted = header + '"a/' + octal + '" "b/' + octal + '"' + binary;
        assert.deepEqual(splitTurnDiff(quoted).map(c => c.path), size <= 2048 ? ['á'.repeat(size)] : []);
      }
    } finally {
      await server.close();
    }
  `], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    timeout: 45_000,
    windowsHide: true,
    stdio: 'pipe',
  });
});
