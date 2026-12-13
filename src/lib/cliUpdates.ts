export interface Semver {
  major: number;
  minor: number;
  patch: number;
}

/**
 * Extrae la primera versión semver `X.Y.Z` limpia de salidas heterogéneas como
 * `2.1.337 (Claude Code)`, `codex-cli 0.173.0`, `rust-v0.174.0`, `v1.5.30` o `1.5.30`.
 */
export function parseSemver(raw: string | null | undefined): Semver | null {
  if (!raw) return null;
  const re = /(?:^|[\s/\-_vV(:@])(\d+)\.(\d+)\.(\d+)(?=$|[\s),;\-+])/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const major = Number(match[1]);
    const minor = Number(match[2]);
    const patch = Number(match[3]);
    if (Number.isSafeInteger(major) && Number.isSafeInteger(minor) && Number.isSafeInteger(patch)) {
      return { major, minor, patch };
    }
  }
  return null;
}

/** Formatea una cadena de versión a `X.Y.Z` cuando contiene un semver reconocible. */
export function formatSemver(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const parsed = parseSemver(raw);
  if (parsed) return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  const trimmed = raw.trim();
  return trimmed.length ? trimmed : null;
}

/** Devuelve `true` solo si ambas versiones tienen semver válido y `latest > installed`. */
export function isNewerSemver(installed: string | null | undefined, latest: string | null | undefined): boolean {
  const cur = parseSemver(installed);
  const rem = parseSemver(latest);
  if (!cur || !rem) return false;
  if (rem.major !== cur.major) return rem.major > cur.major;
  if (rem.minor !== cur.minor) return rem.minor > cur.minor;
  return rem.patch > cur.patch;
}
