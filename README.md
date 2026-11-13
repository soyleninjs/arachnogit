# Arachnogit

Cliente git de escritorio (Electron) con grafo de ramas. Trae su propio git (no instalas nada) y se conecta a tu cuenta de GitHub desde la app: autorizas en el navegador y el token se guarda cifrado con el llavero del sistema. Sin servidor propio ni nube.

```bash
npm install
npm run dev         # Vite con recarga en caliente + la app de Electron
npm run app         # la app sobre el build (primero `npm run build`)
npm run dist        # .dmg arm64 + x64 en dist/
```

- Repos y pestañas se guardan en `~/Library/Application Support/Arachnogit/settings.json` (macOS).
- Usa el `git` de tu sistema y [GitHub CLI](https://github.com/cli/cli#installation) (`gh`, con `gh auth login`) para issues, pull requests y Actions. Si falta `gh` o no tiene sesión, la app abre un diálogo con las instrucciones. Perfiles (nombre, email, firma) en Preferencias > Perfiles.
- Nativo: menú de aplicación (muestra tus atajos), recientes en el Dock y en Archivo, abrir una carpeta soltándola en la ventana o en el icono del Dock, notificaciones del sistema (clic abre el repo), insignia en el Dock con los conflictos pendientes, ventana que recuerda tamaño y posición, icono en la bandeja y abrir al iniciar sesión (Preferencias > General).

## Qué incluye
- **Grafo**: carriles, avatares (foto o iniciales), separadores de tiempo, commits solo-remotos y stashes como nodos huecos, columnas Autor/Fecha/SHA configurables, nota `# Conflicts`, first-parent, solo/ocultar ramas, historial con carga perezosa (hasta «mostrar todos»).
- **Cambios**: Ruta/Árbol, stage por archivo, bloque o línea, diff unificado o dividido, sin espacios, blame, historial, editor integrado, diff externo, descartar con recuperación.
- **Ramas y operaciones**: merge, rebase (también interactivo), cherry-pick, revert, reset, tags, stash, worktrees, submódulos, Gitflow, arrastrar una rama sobre otra, parches.
- **Conflictos**: columnas A/B con casilla por línea, salida en vivo, base común (diff3), navegación y editor externo.
- **Undo/Redo** de commits, checkouts, rebase, stage y descartes (⌘Z / ⇧⌘Z).
- **Preferencias**: tema claro/oscuro/sistema, perfiles de autor (identidad, SSH, firma), notificaciones, atajos editables, pull por defecto, auto-prune, herramientas externas.
- **Consola git** (`⌘J`): `git <comando>` sin shell; shell opcional (apagado por defecto).

## Pruebas y empaquetado
```bash
npm test            # unitarios (router de la API + web)
npm run test:e2e    # Playwright sobre la app de Electron real (repos temporales en e2e/.tmp)
npm run bench       # repo sintético de 100k commits: tiempos de apertura
npm run dist        # .dmg arm64 + x64 en dist/ (sin firmar: ver HANDOFF.md)
```
Para probar la app sin tocar tus ajustes: `ARACHNOGIT_HOME=/ruta/temporal npm run app`.

## Arquitectura y seguridad
- La ventana habla con el motor de git (`server/router.js`) por IPC de Electron: **no hay servidor HTTP, ni puerto, ni token**. La interfaz se sirve desde `app://arachnogit/` (carpeta `web/dist`) con una CSP estricta (`script-src 'self'`, sin red salvo avatares).
- Cada manejador IPC comprueba que quien pregunta es la propia ventana (`electron/main.js`); la navegación a otros orígenes se bloquea y los enlaces `https` se abren en el navegador del sistema. `sandbox` y `contextIsolation` activos.
- **La frontera es la interfaz**: la consola git acepta `submodule foreach`, `rebase -x`, alias, etc.; `ui.shell`, `ui.editorCmd` y `ui.diffTool` se guardan en `settings.json`. Quien pueda escribir ese archivo o ejecutar código en la ventana puede ejecutar comandos como tú.
- Repositorios hostiles: rutas validadas con realpath (un symlink no saca del repo), nombres de archivo literales (`*` no es un glob), el journal de deshacer en `.git` se valida y `core.fsmonitor` va apagado. `diff.external`, hooks y filtros de un `.git/config` ajeno pueden seguir ejecutando comandos al usar git: abre solo repos en los que confíes.
- Avatares: se piden a Gravatar/GitHub con un hash del correo del autor; se pueden apagar en Preferencias > General.
