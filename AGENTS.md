# AGENTS.md

Instrucciones compartidas para agentes que trabajan en este proyecto (Claude Code y Codex).

## Proyecto

Aplicación de escritorio para Windows y Linux (Tauri + React + TypeScript) que permite usar Claude Code y Codex desde una misma interfaz, con selección manual de agente y modelo por mensaje e historial compartido.

Nombre: **Duovra**. Proyecto open source con licencia MIT en `yagues1/duovra`; rama principal `main`. Arquitectura en `docs/architecture.md`; integración con los agentes en `docs/agent-integration.md`.

## Reglas

- Respeta las decisiones de diseño: Duovra, propuesta B. Superficies oscuras estables, conversación central y fondo campo de luz localizado. Consulta `docs/design-references.md`.
- No introduzcas elementos visuales genéricos que contradigan ese estilo.
- Mantén el código modular y prioriza funcionalidad y rendimiento.
- Reutiliza las skills y herramientas ya instaladas en `.agents/skills` antes de añadir otras nuevas.
- No modifiques archivos ajenos a este proyecto ni configuraciones globales de Claude Code o Codex.
- No agregues funcionalidades no solicitadas.
- Completa cada release estable sincronizando y verificando la web oficial en ES/EN. Sigue [el procedimiento de publicación y sincronización](docs/RELEASE-WEB-SYNC.md).
- No inventes resultados de pruebas, compatibilidad ni rendimiento: informa solo de lo que has ejecutado y verificado.
- No copies credenciales, tokens ni archivos `.env` de otros proyectos.
- No introduzcas servicios, servidores ni MCP de coordinación entre Claude y Codex: está descartado. Duo Mode (1.0.13–1.0.19) se retiró en 1.0.20; `docs/duo-mode-1.0.13.md` queda como registro histórico. **Excepción acotada (Bots — Bloque 3):** se permite la delegación y mensajería entre bots **exclusivamente en proceso dentro del supervisor Rust y SQLite de Duovra**, sin servidores MCP ni servicios externos y reutilizando el protocolo interno `duovra-bot`.
- Documentación y comunicación en español; términos técnicos e identificadores en su forma original.

## Pruebas con proveedores reales (política permanente)

- Toda prueba que invoque de verdad a un proveedor usa **solo**: Codex **Luna 6.0 (`gpt-6-luna`) / Alto** y Claude Code **Haiku 5.5 (`haiku` → `claude-haiku-5-5`) / Medio**. Ningún otro modelo ni nivel.
- Antes de probar, verifica los IDs con `node scripts/qa/check-test-models.mjs` (no invoca modelos). Si un modelo autorizado no está disponible, registra NOT TESTED y no lo sustituyas por otro sin autorización del usuario.
- Pocas llamadas, mensajes breves y un directorio temporal aislado. Las pruebas con mocks son válidas para lógica local, pero nunca se presentan como verificación de un proveedor.
- No cambies los modelos predeterminados de la aplicación por esta política: solo rige para las pruebas.
- Detalle y procedimiento: `docs/qa/test-model-policy.md`.

## Skills

- Las skills del proyecto viven en `.agents/skills/<nombre>/SKILL.md`. Es la única copia. Son herramientas opcionales de terceros y no se distribuyen en el repositorio público: cada colaborador las instala desde las fuentes de `docs/skills.md`.
- Claude Code las lee desde `.claude/skills`, que es una junction a `.agents/skills` creada por `scripts/link-skills.ps1`.
- Inventario, fuentes y verificación: `docs/skills.md`.
