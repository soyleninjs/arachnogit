# Arachnogit: handoff de cambios → prueba → empaquetado

Regla fija: **todo cambio se prueba y se empaqueta antes de darlo por terminado.**

## Arquitectura (corta)
- Solo app de escritorio. `server/` es el motor de git (`router.js`: tabla de rutas + `handle()` + `watchRepo()`), sin dependencias de Electron, y se prueba llamando a `handle()` directo (`server/_util.js`). `web/` React + Vite.
- `electron/main.js`: ventana, protocolo `app://` (sirve `web/dist` con CSP), IPC (`api`, `watch:*`, `pick-folder`, `notify`, `badge`), menú (`menu.js`), bandeja, ventana recordada. `preload.cjs` (CommonJS) es la única puerta entre la página y el proceso principal. No poner lógica de negocio ahí.
- Datos del usuario: `~/Library/Application Support/Arachnogit` (ajustes, `window.json`).
- Dev: `npm run dev` (Vite + Electron con `ARACHNOGIT_DEV_URL`). E2E: `ARACHNOGIT_E2E=1` cambia el diálogo de carpetas, las notificaciones y el registro de llamadas por ganchos en `globalThis` (ver `e2e/fixtures.js`).
- Marca: `BRAND.md` (colores, capas, tipografía) y `DESIGN.md`. El logo vive en `web/public/mark.svg` e `icon.svg`.

## Flujo obligatorio por cada cambio
1. **Implementar** en `server/routes/` + `web/src/` (feature) o `electron/` (solo cosas nativas).
2. **Probar**:
   ```bash
   npm test            # unitarios
   npm run test:e2e    # Playwright sobre Electron
   ```
   Si algo falla, se corrige antes de seguir. Prohibido empaquetar con tests en rojo.
3. **Marca** (solo si cambió logo/colores/nombre): editar los SVG de `web/public/`, luego `npm run brand`. Regenera `build/icon.icns`, `build/icon.png`, `build/dmg-background.png` y `build/tray.png`. Revisar las imágenes a ojo.
4. **Empaquetar**: `npm run dist` → `dist/Arachnogit-<versión>-arm64.dmg`.
5. **Verificar el .app empaquetado** (no basta con que compile):
   ```bash
   ./dist/mac-arm64/Arachnogit.app/Contents/MacOS/Arachnogit &
   # la app no abre ningún puerto: `lsof -nP -iTCP -sTCP:LISTEN | grep Arachnogit` no debe devolver nada
   ```
   Para inspeccionar la ventana real: lanzar con `--remote-debugging-port=9333` y conectar con `chromium.connectOverCDP('http://127.0.0.1:9333')` (Playwright) para evaluar JS y sacar screenshot.
   Cerrar con `pkill -f "Arachnogit.app/Contents"`. Ejecutar el binario directo muestra errores que `open` oculta.
6. **Versión**: subir `version` en `package.json` si es una entrega nueva.

## Instalación (sin firma de Apple)
`package.json` firma ad-hoc (`mac.identity: "-"`, `hardenedRuntime: false`): sin eso la firma original de Electron queda inválida y macOS dice "está dañado". Sigue sin notarizar: el usuario debe quitar la cuarentena (`xattr`) o usar Ajustes > Privacidad y seguridad > Abrir igualmente. Para evitarlo hace falta Apple Developer ID + notarización.

Abrir el .dmg, arrastrar a Aplicaciones, primera vez clic derecho → Abrir, o `xattr -dr com.apple.quarantine /Applications/Arachnogit.app`.

## Trampas conocidas
- Ventana: la barra `.chrome` es la zona de arrastre (`.electron .chrome { -webkit-app-region: drag }`, padding-left 88px para los semáforos). Todo elemento clicable nuevo dentro de la barra debe tener `no-drag` (ya cubre `.tab`, `.pill`, `button`). Sin esto la ventana no se puede mover.
- Nativo: todo lo que use Electron entra por `electron/preload.cjs` (CommonJS) y se expone como `window.arachnogit`. La clase `mac` en `<html>` la pone el preload. Los atajos se editan en Preferencias y los maneja la página; el menú solo los muestra (`registerAccelerator: false`) y envía el mismo id de acción.
- Solo `arm64`; para Intel agregar `arch` en `build.mac.target`.
- `build.files` (package.json) decide qué entra al .app. `build/` NO entra: no leer ahí en runtime (ya rompió el arranque una vez: `app.dock.setIcon` solo corre con `!app.isPackaged`). Un archivo nuevo de runtime debe agregarse a `files`.
- Una `.app` abierta desde Finder no tiene el PATH del shell: `resolveShellEnv()` es obligatorio para encontrar `git`.
- npm bloquea el postinstall de electron: si falta el binario, `node node_modules/electron/install.js`.
- Sin firma ni notarización (uso personal). Si se distribuye: Apple Developer ID, `notarize`, y `electron-updater`.
- `scripts/brand.mjs` usa la fuente Geist si está instalada; si no, cae a Inter/sistema.
- No es repo git todavía (`dist`, `node_modules` ya están en `.gitignore`).

## Estado (30-oct-2026)
Lo marcado como hecho está probado (93 tests unitarios, 23 e2e, QA manual en la app real con un repo demo aislado vía `ARACHNOGIT_HOME`). Revisión final de seguridad/calidad hecha: ver "Seguridad" en README y los tests `server/hardening.test.js`.

## Pendiente conocido
- **Distribución**: firma + notarización de Apple (necesita Developer ID), auto-update (necesita dónde publicar), Windows/Linux sin probar nunca (targets en `build`, rutas con `/`, `code` sin `.cmd`, watcher con regex de `/`).
- **Producto**: terminal interactivo real (pty; hoy consola git y shell opt-in por comando), LFS (git-lfs no instalado aquí), cuentas GitHub/GitLab/Bitbucket y login propio, deshacer un commit deja los cambios fuera del árbol, redo de un solo nivel para commits.
- **Menores**: stash por índice puede ir desfasado si otro stash entra mientras tanto; `fs.watch` recursivo requiere Node >= 20 en Linux.
- Verificación visual del fondo del .dmg al montarlo.

## Windows / Linux (30-oct)
Código adaptado (rutas siempre con `/` hacia la UI, editor de rebase, shell por defecto, barra de título solo en macOS) pero **sin probar en esas plataformas**: `.github/workflows/test.yml` corre `npm test` en Ubuntu, Windows y macOS; revisa ese resultado antes de dar por buena la compatibilidad. Pendiente: probar el AppImage y el instalador nsis, atajos Ctrl en la UI real.


## Regla de pruebas (UI)
Cada cambio de UI (feature o ajuste de diseño) se agrega a `e2e/arachnogit.spec.js` en el mismo cambio (bloque `U-n`). Cierre de cada entrega: `npm test`, `npm run test:e2e` (cerrar antes el `npm run dev`: el lock de instancia única bloquea Playwright) y `npm run dist`.
