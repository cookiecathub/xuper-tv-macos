# XuperTV para macOS

Port de escritorio, **no oficial**, del port comunitario de XuperTV para LG
webOS: [cristianco7/XUPER-HYDRA-PORT-WEBOS](https://github.com/cristianco7/XUPER-HYDRA-PORT-WEBOS).

La interfaz es la misma app web (catálogo, TV en vivo, mandos y fichas). En
macOS se ejecuta contra un espejo local del servicio (`app/tools/dev_service.mjs`)
y añade **reproducción en reproductores externos**:

- **IINA** (mpv): recomendado. Historial y reanudación exacta.
- **VLC**: reproducción de VOD y directos. El historial guarda posición y
  duración; en MPEG-TS de red VLC no permite seek/reanudación fiable.
- **Por defecto**: el reproductor nativo de la app/navegador. Es el
  comportamiento original del port.

## Requisitos

- macOS (probado en Apple Silicon).
- Node.js 18+ y Python 3.
- Safari para el modo «Por defecto».
- `ffmpeg` de Homebrew: `brew install ffmpeg`.
- Opcional: `brew install --cask iina` y/o `brew install --cask vlc`.

## Arranque

```bash
git clone https://github.com/cookiecathub/xuper-tv-macos.git
cd xuper-tv-macos
./scripts/start.sh
```

Abre Safari en:

```
http://127.0.0.1:8899/index.html?service=http://127.0.0.1:8910
```

Para parar: `./scripts/stop.sh`.

En el primer arranque la app pregunta con qué reproductor quieres ver
(**IINA**, **VLC** o **Por defecto**). Después se cambia con el botón **⚙** de
la esquina inferior derecha. El **Play** de la app y la tecla **I** usan el
reproductor elegido.

## Reproducción externa

- **IINA** lee el TS/HLS directamente del proxy local, sin remultiplexar. Al
  cerrar, su posición se guarda en «Continuar viendo».
- **VLC** se lanza con su interfaz HTTP local (solo `127.0.0.1`) para leer la
  posición; al cerrar también guarda el historial. Los directos no guardan
  historial.
- **Por defecto** desactiva el puente externo y deja el `<video>` de la app.
- Un solo reproductor: al abrir otro título se cierra el anterior.
- Rutas personalizables: `XUPER_IINA` y `XUPER_VLC`.

## Privacidad

- Todo escucha solo en `127.0.0.1`; nada se expone a la red.
- Sin telemetría, analítica, cookies propias ni fingerprinting.
- El repositorio no incluye logs, cachés, sesiones, claves, cuentas ni
  contenido audiovisual. `cache/`, `logs/` y `run/` están en `.gitignore`.
- `data/portal.js` es la instantánea de catálogo ya publicada por el proyecto
  original; los derechos de los recursos gráficos y del catálogo siguen siendo
  de sus autores (ver `THIRD_PARTY.md`).
- El contenido se sirve desde el portal en tiempo de ejecución.

## Estructura

```
app/tools/dev_service.mjs        espejo local del servicio (catálogo, proxy, HLS)
app/webos/fidelity               la app web
app/webos/fidelity/js/
  app.js                         app original + puente de historial
  iina-handoff.js                selector IINA/VLC/por defecto y handoff
app/webos/services/...           módulos del servicio webOS
scripts/start.sh, stop.sh        arranque/parada en macOS
```

## Créditos y licencia

- Código original: [cristianco7/XUPER-HYDRA-PORT-WEBOS](https://github.com/cristianco7/XUPER-HYDRA-PORT-WEBOS),
  MIT (ver `LICENSE`).
- Recursos gráficos, catálogo y nombre XuperTV: de sus titulares; se incluyen
  para interoperabilidad y estudio (ver `THIRD_PARTY.md`).
- Integración macOS, IINA/VLC y sincronización de historial: este fork.

Este proyecto no está afiliado a LG, XuperTV ni a los autores del portal.
