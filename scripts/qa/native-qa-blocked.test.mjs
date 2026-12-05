import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {test} from 'node:test';

test('historical QA hard-fails without attaching to a browser or invoking a CLI',async()=>{
  await assert.rejects(import('./native-qa-blocked.mjs'),{code:'QA_NATIVE_ISOLATION_REQUIRED'});
});

// Los lanzadores phase7-integration y rc1-lifecycle se retiraron en 116e5bd.
const historicalEntrypoints = [
  'activity-webview.mjs',
  'agent-capabilities-webview.mjs',
  'background-webview.mjs',
  'beta2-webview.mjs',
  'composer-motion.mjs',
  'context-engine-webview.mjs',
  'context-settings-webview.mjs',
  'control-claude-protocol.mjs',
  'control-codex-protocol.mjs',
  'control-webview.mjs',
  'execution-queue-steer-real.mjs',
  'execution-queue-webview.mjs',
  'instructions-claude-protocol.mjs',
  'instructions-codex-protocol.mjs',
  'mascot-states.mjs',
  'notification-tap.mjs',
  'pattern-review.mjs',
  'pattern-webview.mjs',
  'personal-beta-lifecycle.mjs',
  'phase6-visual-corrections.mjs',
  'planning-claude-protocol.mjs',
  'planning-codex-protocol.mjs',
  'planning-real-claude.mjs',
  'planning-restart-check.mjs',
  'planning-shots.mjs',
  'planning-webview.mjs',
  'session-manager-webview.mjs',
  'studio-persistencia.mjs',
  'studio.mjs',
  'update-flow-lifecycle.mjs',
  'visual-webview.mjs',
  'webview.mjs',
  'workbench.mjs',
];

test('known historical CDP and provider entrypoints import the gate first',()=>{
  const files=readdirSync(new URL('.',import.meta.url)).filter(n=>n.endsWith('.mjs')&&!n.endsWith('.test.mjs'));
  const gated=files.filter(n=>readFileSync(new URL(n,import.meta.url),'utf8').includes("import './native-qa-blocked.mjs';"));
  assert.deepEqual(gated.sort(), historicalEntrypoints);
  for(const name of gated){
    const source=readFileSync(new URL(name,import.meta.url),'utf8').replace(/^#![^\n]*\n/,'');
    assert.match(source,/^import '\.\/native-qa-blocked\.mjs';/,name);
  }
});
