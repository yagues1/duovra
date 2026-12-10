// Firma aislada de la distribución de Windows preparada con `build:windows -- --stage` (DUO-SEC-0005).
//
// Desde 1.0.25 la lógica es común a las tres plataformas (sign-stage.mjs). Este módulo la fija a
// Windows para el comando histórico y para la QA de firma (scripts/qa/release-signing-dryrun.mjs).
// El resultado incluye el fragmento `latest-windows.json`; package-release.mjs genera `latest.json`.
//
// Uso: node scripts/release/sign-windows.mjs <carpeta-stage> <carpeta-destino>
// Entorno: TAURI_SIGNING_PRIVATE_KEY (+ _PASSWORD), DUOVRA_EXPECTED_COMMIT, DUOVRA_EXPECTED_STAGE_SUMS.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signFromCommandLine, signStage as signPlatform, tauriSigner, verifyStage as verifyPlatform } from './sign-stage.mjs';

export { tauriSigner };

export const verifyStage = (directory, options) => verifyPlatform(directory, { ...options, platform: 'windows' });

export const signStage = (stageDir, outputDir, options) => signPlatform(stageDir, outputDir, { ...options, platform: 'windows' });

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [stageDir, outputDir] = process.argv.slice(2);
  signFromCommandLine('windows', stageDir, outputDir);
}
