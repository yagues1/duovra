// Archivo abierto en el visor del Workbench por espacio (1.0.27). Lo usa la variable `{file}` de los
// snippets. Es estado efímero de la interfaz: no se guarda ni sale del equipo.
const files = new Map<string, string>();

export function setActiveFile(space: string, path: string | null) {
  if (path) files.set(space, path);
  else files.delete(space);
}

export function activeFile(space: string): string | undefined {
  return files.get(space);
}
