import { describe, expect, it } from 'vitest';
import { insideRoot, isDocumentPath, mentionText, planDrop } from './chatDrop';

const ROOT = 'C:\\Proyectos\\App';

describe('chatDrop', () => {
  it('reconoce imágenes y documentos', () => {
    expect(isDocumentPath('C:\\a\\captura.PNG')).toBe(true);
    expect(isDocumentPath('C:\\a\\informe.pdf')).toBe(true);
    expect(isDocumentPath('C:\\a\\notas.docx')).toBe(true);
    expect(isDocumentPath('C:\\a\\main.ts')).toBe(false);
  });

  it('calcula la ruta relativa sin distinguir mayúsculas ni salir de la carpeta', () => {
    expect(insideRoot('c:\\proyectos\\app\\src\\main.ts', ROOT)).toBe('src/main.ts');
    expect(insideRoot('C:/Proyectos/App/src/', ROOT)).toBe('src');
    expect(insideRoot('C:\\Proyectos\\AppOtra\\x.ts', ROOT)).toBeNull();
    expect(insideRoot('C:\\Proyectos\\App', ROOT)).toBeNull();
    expect(insideRoot('C:\\Proyectos\\App\\..\\x.ts', ROOT)).toBeNull();
    expect(insideRoot('C:\\x.ts', undefined)).toBeNull();
  });

  it('adjunta imágenes, documentos y rutas externas; menciona código y carpetas del proyecto', () => {
    const dirs = new Set([`${ROOT}\\src`, 'D:\\Fuera']);
    const plan = planDrop([
      `${ROOT}\\src\\main.ts`, `${ROOT}\\src`, `${ROOT}\\docs\\guia.pdf`, `${ROOT}\\captura.png`, 'D:\\Fuera\\util.ts', 'D:\\Fuera',
    ], ROOT, (p) => dirs.has(p));
    expect(plan.mention).toEqual(['src/main.ts', 'src/']);
    expect(plan.attach).toEqual([`${ROOT}\\docs\\guia.pdf`, `${ROOT}\\captura.png`, 'D:\\Fuera\\util.ts', 'D:\\Fuera']);
  });

  it('escribe las menciones con el formato de Workbench', () => {
    expect(mentionText(['src/main.ts', 'mi carpeta/'])).toBe('@"src/main.ts" @"mi carpeta/"');
  });
});
