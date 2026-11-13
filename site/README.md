# Landing de Arachnogit

HTML estático, sin build ni fuentes externas. Se sirve con nginx desde Dokploy (`Dockerfile` + `nginx.conf`).

- `index.html`: página única (inicio, funciones, descargas, preguntas). Estilos en `assets/site.css`.
- Los instaladores **no van en git**: viven en Cloudflare R2 (bucket `arachnogit-descargas`, dominio `descargas.soylenin.com`) y los botones de la sección Descargar de `index.html` apuntan a `https://descargas.soylenin.com/<archivo>`.

## Desplegar en Dokploy
1. Application → Provider **Git** (GitHub o deploy key) → repo `arachnogit`, rama `main`.
2. Build Type **Dockerfile**, Docker Context Path `site`, Dockerfile Path `Dockerfile`.
3. Domains: `arachnogit.soylenin.com`, puerto 80, HTTPS con Let's Encrypt.
4. Auto Deploy activado: cada push a `main` redepliega.

## Publicar una versión
Sube los instaladores al bucket con estos nombres fijos (panel de R2 → Objects → Upload, o `wrangler r2 object put`):
`Arachnogit-arm64.dmg`, `Arachnogit-x64.dmg`, `Arachnogit-setup.exe`, `Arachnogit.AppImage`. Si sobrescribes un archivo, purga su caché en Cloudflare. Actualiza también el texto "Versión 0.1.0" en `index.html`.

- Las funciones y la privacidad se verificaron contra el código; si cambian, actualízalas.
- `assets/arachnogit-main.png` es una captura de la app: vuelve a tomarla cuando cambie la interfaz.

## SEO y GEO
- `index.html`: título, descripción, canonical, Open Graph/Twitter (`assets/og.png`, 1200×630) y JSON-LD (`WebSite`, `SoftwareApplication`, `FAQPage`). El `FAQPage` debe reflejar las preguntas visibles; si cambias la sección Preguntas, actualiza el JSON-LD.
- `robots.txt` (permite buscadores y bots de IA), `sitemap.xml` y `llms.txt` (resumen para asistentes de IA). Si cambia la versión o las funciones, actualiza `softwareVersion` en el JSON-LD, `llms.txt` y `lastmod` del sitemap.
- Pendiente fuera del repo: dar de alta el sitio en Google Search Console y Bing Webmaster Tools y enviar `https://arachnogit.soylenin.com/sitemap.xml`.
