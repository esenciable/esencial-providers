# Feature: reparar embed69 y cinemitas (resolvers compartidos)

Dos providers `enabled` devuelven 0 streams por deriva de nuestros parsers, no por sitios caídos. Toca `lib/` compartido, así que todo cambio se valida con la suite completa y con un diferencial vivo contra el baseline medido.

## Specs

**S1 — Estado medido (baseline, 2026-12-02, `node test.mjs`)**
- `embed69 Coco` → 0 streams · `embed69 Breaking Bad S1E1` → 0 streams
- `cinemitas Coco` → 0 streams; 6 embeds intentados: `waaw.to` ×3, `uqload.org` ×3, todos "resolve sin resultado"
- Sano y no se puede degradar: `seriesmetro Coco` 1 (`s28.fastream.to`), `seriesmetro BB S1E1` 1 (`s40.fastream.to`), `hackstore-plain Coco` 1 (`p2.vimeos.zip`), `hackstore-plain BB S1E1` 1
- `magis` 0 por portal rechazado (`portal200001 版本已停止使用`) → **fuera de alcance de esta feature**
- Offline: 39 checks `ok`, 0 `FAIL`

**S2 — Los hosts no están caídos (verificado 2026-12-02)**
- `https://embed69.org/f/tt2380307` → 200, 67014 bytes; el HTML trae `dataLink`, `linkKeyBytes`, `LINK_CHALLENGE`, `LINK_SALT`, `iv`, `ciphertext`
- `https://waaw.to/f/mdpJDoLlPpgQ` → 200, 13234 bytes
- `https://uqload.org/embed-zosn5r0qwbj4.html` → 200, 27183 bytes
- `https://cinemitas.org/?s=coco` → 403 (Cloudflare "Just a moment"); solo la búsqueda, las fichas sí resuelven

**S3 — Cinemitas vuelve a servir**: agregar al resolver compartido la familia `waaw.to` (mayoría de sus embeds) y arreglar `uqload.org` si el layout cambió.

**S4 — Embed69 vuelve a servir**: realinear la derivación de clave/descifrado (`flatDeriveKey` / `flatDecryptLink` / `flatResolveEmbed69Page`, el que corresponda) con el HTML actual (`linkKeyBytes`, `LINK_CHALLENGE`, `LINK_SALT`), sin quitar el tope de dificultad PoW ya existente ni convertirlo en un bucle bloqueante en TV.

**S5 — No romper lo que anda**: los 39 checks offline siguen en verde y seriesmetro / hackstore-plain conservan su stream por caso.

**S6 — Sin debilitar chequeos**: no se borra, comenta, relaja ni saltea ningún check existente. Los nuevos van como selftest offline con HTML stub (fixture), no dependen de la red.

**S7 — morencius cuenta como 'Online'** (decisión del dueño, 2026-12-02): los embeds servidos por `morencius.com` (vidhide bajo dominio propio, 2 de 3 por caso en embed69) tienen que etiquetarse `Online` y pasar la whitelist `flatOwnerServerOk` con calidad HD/720p/1080p, **sin abrir `streamwish` ni `vidhide` enteros** y sin tocar el resolver que los descifra. Con test offline que fije el caso.

**S8 — cinemitas no intenta waaw.to** (decisión del dueño, 2026-12-02): sacar del listado de embeds de cinemitas las URLs de `waaw.to` (gateadas con captcha server-side; nunca resuelven y gastan requests por título). cinemitas queda sirviendo por uqload. Con test offline que fije que ninguna URL de waaw llega al resolver.

**S9 — Entrega**: commit + push a `main` de `esenciable/esencial-providers` (decisión del dueño). Antes del push corre la suite completa; si algún caso vivo baja respecto del baseline S1, no se pushea.

## Tasks
- **T1** (S1, S2) — reproducir y registrar el estado. Route: inline (hecho; evidencia arriba).
- **T2** (S3) — familia `waaw.to` en `lib/resolvers.js` + `uqload` si aplica. Route: worker.
- **T3** (S4) — derive/clave de embed69 en `lib/pow.js` y/o `lib/flat-prelude.js`. Route: worker.
- **T4** (S5, S6) — rebuild de `dist/`, bump de versión en `manifest.json`, suite completa y diferencial vivo. Route: worker.

## Log
L1 (usuario, verbatim): "bussca en la memoria como se realizo en el pasado para extraer contendio de esta apk aparte esta el .md con todo la informacion se usa esta herramienta apktool la tareas agrega el contenido a nuvio ver si viable realizar como mediante el plugin esencial-providers o que recomiendas /Users/mr.stoute/Documents/Proyect/nuvio/docs/ppcinees-static-analysis.md /Users/mr.stoute/Documents/Proyect/nuvio/ppcinees.apk"
L2 (usuario, verbatim): "de eso se encarga nuvio nosotros solo servimos el contenido no creo que haya que descartar nada verifica como estan las demas"
L3 (usuario, verbatim): "que recomiendas pro y contras"
L4 (usuario, verbatim): "vamos con lo recomendado" → autoriza C: embed69 + cinemitas primero, con test-first.
L5 (evidencia, 2026-12-02): probe de embeds → embed69 y los hosts de cinemitas responden 200; el fallo es de parsing. Baseline vivo registrado en S1.
L6 (usuario, verbatim, tres respuestas): "Mapear morencius a 'Online' (recomendado)" · "Sacar los embeds waaw del listado (recomendado)" · "Commit y push a main".
L7 (evidencia, 2026-12-02): tras T2-T4 y verificación independiente, `node test.mjs` = 51 ok / 0 FAIL; vivo: cinemitas 1 (uqload), embed69 0-1 inestable, seriesmetro 1/1, hackstore-plain 1/1, magis 0 (portal rechaza `版本已停止使用` incluso con los hosts publicados del 2026-11-13; fuera de alcance).
