# WiFi Ping Monitor

Monitor de conectividad WiFi con ping periódico, KPIs y heatmap. Registra la latencia y disponibilidad de la red a lo largo del día y ofrece un panel de control en tiempo real.

## Requisitos

- Node.js 16.20.2 o compatible
- macOS (para captura del SSID; el resto funciona en cualquier plataforma)

## Instalación

```bash
npm install
```

## Uso

```bash
npm start
```

Por defecto el servidor se inicia en `http://127.0.0.1:3000`. Abre esa URL en el navegador para ver el dashboard.

## Funcionalidades

- **Probe ICMP/HTTP**: Ping periódico (1 s por defecto) a un host para medir latencia y conectividad
- **Persistencia**: Registros en JSONL, un archivo por día (`data/YYYY-MM-DD.jsonl`)
- **KPIs**: Uptime %, latencia media, desconexiones
- **Heatmap**: Visualización por bloques de 1 minuto en horario laboral (08:00–16:59)
- **Stream en vivo**: Actualización en tiempo real vía Server-Sent Events
- **Restricción horaria**: El monitor solo puede iniciarse entre las 08:00 y las 16:59

## Estructura del proyecto

```
wifi-ping-monitor/
├── public/
│   ├── index.html      # Dashboard
│   └── dashboard.js    # Lógica del frontend
├── src/
│   ├── server.js       # API Express
│   ├── monitor.js      # Ciclo de ping y estados
│   ├── probe.js        # Probe ICMP/HTTP
│   ├── store.js        # Persistencia JSONL
│   ├── stats.js        # Cálculo de KPIs y heatmap
│   └── network.js      # Obtención del SSID (macOS)
├── data/               # Archivos JSONL por día
└── package.json
```

## Variables de entorno

| Variable | Predeterminado | Descripción |
|----------|----------------|-------------|
| `PORT` | `3000` | Puerto del servidor HTTP |
| `PING_HOST` | `google.com` | Host para el ping ICMP |
| `PROBE_MODE` | `icmp` | Modo de probe: `icmp` o `http` |
| `HTTP_PROBE_URL` | `https://www.google.com/generate_204` | URL para probe HTTP |
| `PROBE_FALLBACK_HTTP` | - | Si es `1`, usa HTTP cuando falla ICMP |
| `PING_INTERVAL_MS` | `1000` | Intervalo entre pings (ms) |
| `DATA_DIR` | `data` | Directorio de archivos JSONL |
| `SSID_CACHE_MS` | `45000` | Tiempo de caché del SSID (ms) |
| `HEATMAP_START_HOUR` | `8` | Hora inicio heatmap (08:00) |
| `HEATMAP_END_HOUR` | `17` | Hora fin heatmap (17:00, exclusivo) |

## API

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/status` | Estado actual del monitor |
| GET | `/api/network` | SSID y metadatos de red |
| POST | `/api/monitor/start` | Iniciar monitor (solo 08:00–16:59) |
| POST | `/api/monitor/pause` | Pausar monitor |
| POST | `/api/monitor/stop` | Detener monitor |
| GET | `/api/samples` | Muestras con paginación (`?fecha=YYYY-MM-DD&page=1&pageSize=50`) |
| GET | `/api/stats` | KPIs y heatmap (`?from=YYYY-MM-DD&to=YYYY-MM-DD`) |
| GET | `/api/stream` | SSE con muestras y estado en vivo |

## Formato de registro

Cada línea del JSONL contiene:

```json
{
  "fecha": "2026-03-22",
  "hora": "12:46:13",
  "timestamp": "2026-03-22T17:46:13.449Z",
  "red": "MiRedWiFi",
  "maquina": "MacBook-Air-de-usuario.local",
  "ok": true,
  "latencyMs": 34.979,
  "error": null
}
```

## Licencia

MIT
