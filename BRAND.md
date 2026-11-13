# Arachnogit brand

## Idea
Una araña colgando de su hilo. El hilo es la rama principal, las ocho patas son ramas con los codos a 45° del grafo de git, y el cuerpo violeta es HEAD, el commit donde estás parado.

## Logo
- Símbolo: `web/public/mark.svg` (sin fondo, para usar sobre oscuro). App icon: `web/public/icon.svg` (+ PNG 192, 512 y maskable).
- Wordmark: "Arachnogit", una sola palabra, Geist 600, tracking -0.02em, blanco. Lleva el símbolo a la izquierda, a 22px en la UI.
- Mínimo: 16px (el hilo y las 8 patas siguen leyéndose). Margen libre: el alto del cuerpo (≈ 1/4 del símbolo) por cada lado.
- No: cambiar el color del cuerpo, usar patas sin codos, girar el símbolo, poner el cuerpo en otro color que no sea el acento.

## Capas de la interfaz (de atrás hacia delante)
| capa | token | valor | qué es |
| --- | --- | --- | --- |
| Chrome | `--color-chrome` | `#070709` | marca y pestañas de repos |
| Toolbar | `--color-toolbar` | `#101014` | rama actual y acciones; la pestaña activa toma este color |
| Lienzo | `--color-bg` | `#0b0b0e` | fondo detrás de los paneles |
| Paneles | `--color-surface` | `#141418` | ramas, grafo, cambios (con borde `#26262e`) |

Regla: cada capa es un paso más clara que la de atrás. Si dos áreas con funciones distintas tienen el mismo color, falta una capa.

## Color
Violeta `#b79cff` (Venom) solo para: pestaña activa, HEAD, foco, primer carril. Verde = preparar/live/rama actual, rojo = quitar/borrar, naranja = modificado. El color es señal, no decoración.

## Tipografía
Geist para interfaz y wordmark, Geist Mono para ramas, shas y diffs. Títulos de sección en minúsculas con mayúscula inicial, sin versalitas.

## Acciones de la toolbar
Tres grupos en cajas: Historial (Undo, Redo), Remoto (Fetch, Pull, Push), Local (Branch, Stash, Pop). Una acción nueva entra en el grupo cuyo efecto comparte.

