import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { automaticMetrics, clientContract, collectionReady, loadLegalBasis, pendingRequirements, regimeProblems, REQUIREMENTS } from './telemetry-regime.mjs';
import { AUTOMATIC_METRICS, METRICS, MIN_VERSION, VERSION, isValidVersion } from '../../services/analytics/contract.mjs';

const basis = loadLegalBasis();
const contract = clientContract();
const complete = 'Política completa sin marcadores';
const clone = () => structuredClone(basis);
const ready = (b) => { for (const name of REQUIREMENTS) b.requirements[name] = true; return b; };
const accredit = (b, names) => {
  for (const m of b.metrics) if (names.includes(m.metric)) Object.assign(m, { category: 'automatic', accredited: true, evidence: 'Informe jurídico interno de referencia sintético' });
  return ready(b);
};

test('el manifiesto actual es coherente: recopilación autorizada, solo con consentimiento', () => {
  assert.deepEqual(regimeProblems(basis), []);
  assert.deepEqual(pendingRequirements(basis), []);
  assert.equal(collectionReady(basis), true);
  assert.deepEqual(automaticMetrics(basis), [], 'sin acreditación no hay estadísticas automáticas');
  assert.ok(basis.metrics.every((m) => m.category !== 'automatic' && (m.category === 'external') === m.accredited));
  for (const name of REQUIREMENTS) assert.ok(basis.requirementsEvidence?.[name]?.length > 40, `evidencia de ${name}`);
  assert.equal(basis.metrics.length, 22);
});
test('declara las 22 métricas y las alinea con el cliente Rust y el Worker', () => {
  assert.equal(contract.metrics.length, 21);
  assert.deepEqual(contract.metrics.toSorted(), Object.keys(METRICS).toSorted(), 'mismo catálogo en Rust y en el Worker');
  assert.deepEqual(contract.eligible, [...AUTOMATIC_METRICS], 'mismas métricas automáticas admisibles');
  assert.equal(contract.noticeRevision, basis.noticeRevision);
  const b = clone(); b.metrics.pop();
  assert.ok(regimeProblems(b).some((p) => /exactamente las 22/.test(p)));
  const v1 = clone(); v1.schema = 1;
  assert.ok(regimeProblems(v1).some((p) => /Esquema/.test(p)));
});
test('una métrica no elegible nunca puede pasar a automática', () => {
  for (const name of ['language', 'ram_mib', 'cpu_percent', 'errors', 'failed_operations', 'unexpected_closes', 'updater']) {
    const problems = regimeProblems(accredit(clone(), [name]), { contract, privacy: complete });
    assert.ok(problems.some((p) => p.includes(name) && /AUTOMATIC_ELIGIBLE/.test(p)), name);
  }
});
test('el Worker admite las versiones que el cliente conserva en su cola', () => {
  const rust = readFileSync(new URL('../../src-tauri/src/telemetry.rs', import.meta.url), 'utf8');
  const manifest = readFileSync(new URL('../../src-tauri/Cargo.toml', import.meta.url), 'utf8');
  const current = manifest.match(/^version\s*=\s*"([^"]+)"\s*$/m)?.[1];
  assert.equal(VERSION, current, 'contract.mjs y Cargo.toml declaran la misma versión');
  assert.ok(isValidVersion(current));
  // Validación abierta con el mismo mínimo a ambos lados: una release nueva no exige redesplegar el Worker.
  const minimum = rust.match(/const MIN_VERSION_TUPLE[^=]*=\s*\((\d+), (\d+), (\d+)\)/)?.slice(1).join('.');
  assert.equal(minimum, MIN_VERSION);
  const legacyList = rust.match(/const LEGACY_V2_VERSIONS[^=]*=\s*\[([^\]]+)\]/)?.[1];
  assert.ok(legacyList, 'lista de versiones de la migración v2');
  const legacy = JSON.parse(`[${legacyList}]`);
  assert.ok(legacy.every(isValidVersion), legacy.join(', '));
});
test('sin acreditación ni requisitos generales la activación automática queda bloqueada', () => {
  const unaccredited = clone();
  unaccredited.metrics.find((m) => m.metric === 'opens').category = 'automatic';
  assert.ok(regimeProblems(ready(unaccredited), { contract, privacy: complete }).some((p) => /sin base jurídica acreditada/.test(p)));
  const b = accredit(clone(), ['opens']);
  assert.ok(regimeProblems(b, { contract, privacy: 'x [PENDIENTE: correo] x' }).some((p) => /privacyPolicyComplete/.test(p)));
  for (const name of REQUIREMENTS) {
    const missing = accredit(clone(), ['opens']); missing.requirements[name] = false;
    assert.ok(regimeProblems(missing, { contract, privacy: complete }).some((p) => p.includes(name)), name);
    assert.deepEqual(automaticMetrics(missing, complete), []);
  }
  const revision = accredit(clone(), ['opens']); revision.noticeRevision = 1;
  assert.ok(regimeProblems(revision, { contract, privacy: complete }).some((p) => /NOTICE_REVISION/.test(p)));
});
test('con todo acreditado solo pasan a automáticas las métricas acreditadas', () => {
  const b = accredit(clone(), ['opens', 'active_installations']);
  assert.deepEqual(regimeProblems(b, { contract, privacy: complete }), []);
  assert.equal(collectionReady(b, complete), true);
  assert.deepEqual(automaticMetrics(b, complete), ['opens', 'active_installations']);
  // Requisitos cumplidos sin acreditaciones: recopilación solo con consentimiento.
  assert.deepEqual(automaticMetrics(ready(clone()), complete), []);
});
test('el empaquetador solo incrusta el endpoint con la recopilación autorizada y descarta el heredado', () => {
  const builder = readFileSync(new URL('./build-windows.mjs', import.meta.url), 'utf8');
  assert.match(builder, /regimeProblems\(legalBasis\)/);
  assert.match(builder, /collectionReady\(legalBasis\)/);
  assert.match(builder, /if \(collecting\) \{\s*env\.STUDIO_TELEMETRY_ENDPOINT = TELEMETRY_ENDPOINT;\s*env\.STUDIO_TELEMETRY_AUTOMATIC = automaticMetrics\(legalBasis\)\.join\(','\);/);
  assert.match(builder, /STUDIO_TELEMETRY_ENDPOINT\|STUDIO_TELEMETRY_AUTOMATIC/);
});
