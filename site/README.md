# Landing de Arachnogit

HTML estático, sin build ni fuentes externas. Se sirve con nginx desde Dokploy (`Dockerfile` + `nginx.conf`).

- `index.html`: inicio. `descargar.html`: descargas por sistema. Estilos en `assets/site.css`.
- Los instaladores **no van en git**: nginx los sirve en `/descargas/` desde el volumen montado en `/downloads`.

## Desplegar en Dokploy
1. Application → Provider **Git** (GitHub o deploy key) → repo `arachnogit`, rama `main`.
2. Build Type **Dockerfile**, Docker Context Path `site`, Dockerfile Path `Dockerfile`.
3. Domains: `arachnogit.soylenin.com`, puerto 80, HTTPS con Let's Encrypt.
4. Advanced → Volumes → **Bind Mount**: host `/opt/arachnogit-descargas` → container `/downloads`.
5. Auto Deploy activado: cada push a `main` redepliega.

## Publicar una versión
Desde la raíz del proyecto (`npm run dist:all` genera los instaladores en `dist/`). Los nombres que espera la landing son fijos:

```bash
V=0.1.0; D=dist; H=usuario@tu-vps; P=/opt/arachnogit-descargas
scp "$D/Arachnogit-$V-arm64.dmg" $H:$P/Arachnogit-arm64.dmg
scp "$D/Arachnogit-$V.dmg"       $H:$P/Arachnogit-x64.dmg
scp "$D/Arachnogit Setup $V.exe" $H:$P/Arachnogit-setup.exe     # si compilaste Windows
scp "$D/Arachnogit-$V.AppImage"  $H:$P/Arachnogit.AppImage      # si compilaste Linux
```
Si cambia la versión, actualiza el texto "Versión 0.1.0" en ambas páginas.

- Las funciones y la privacidad se verificaron contra el código; si cambian, actualízalas.
- `assets/arachnogit-main.png` es una captura de la app: vuelve a tomarla cuando cambie la interfaz.
