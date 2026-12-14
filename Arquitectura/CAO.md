# CAO (Cemaco All In One / Nova) — lo que SIP sabe y usa

CAO es el sistema de identidad de Cemaco: el usuario inicia sesión ahí y vuelve a SIP con un JWT. SIP **no administra
usuarios ni contraseñas** y **no puede cambiar CAO** (lo administra el equipo de Nova). Este documento reúne lo que SIP
consume y lo que falta confirmar. No hay swagger de CAO en el repo (sí lo hay de CATI: `CATI_swagger.json`).

## Flujo de entrada

1. El usuario inicia sesión en CemacoAllInOne y abre SIP.
2. CAO redirige a `/auth?token=<jwt>` de la SPA.
3. La SPA guarda el token, lo quita de la URL (`/auth` responde con `no-referrer` y `no-store`, H3a) y llama a
   `GET /api/v1/auth/sesion`.
4. Cada petición a la API va con `Authorization: Bearer <jwt>`; el backend la valida contra CAO.

## Rutas de CAO que usa SIP

| Ruta de CAO | Para qué | Dónde |
|---|---|---|
| `GET {CAO_BASE_URL}/auth/validar_token?cod_modulo={CAO_COD_MODULO}` con `Authorization: Bearer <jwt>` | Validar el token y obtener identidad, perfiles, permisos y tiendas del usuario en el módulo `PLANOGRAMA` | `back/src/infrastructure/cao/caoAuthClient.js` (`consultarCao`) |
| `POST {CAO_BASE_URL}/auth/keepalive` con `Authorization: Bearer <jwt>` | Extender la sesión mientras se usa la app (sin esperar la respuesta) | `caoAuthClient.js` (`mantenerSesionActiva`) |

Timeout de 5 s en las dos (H5). Ante timeout, cuerpo no JSON o vacío, SIP responde 503 sin usar claims del JWT.

## Respuesta de `validar_token` (forma usada por SIP)

```json
{
  "user": "<número de empleado>",
  "username": "<nombre completo>",
  "correo": "<correo, opcional>",
  "perfiles": [{ "cod_perfil": "TIENDA-EST", "perfil": "…", "permisos": ["PLA009", "PLA010"] }],
  "tiendas": [{ "cod_tienda": "T004", "nombre": "…", "cod_tipo": 1 }]
}
```

- Permisos efectivos = unión de los permisos de todos los perfiles del módulo (`SEGURIDAD_PERMISOS.md`).
- `tiendas` alimenta el filtro por tienda de la regla I (`FILTRO_TIENDA`, SIP-05/06/07). El formato de `cod_tienda` es
  el mismo que el código de tienda de la BD de SIP (validado por David).
- La respuesta cruda y el token nunca se guardan ni se exponen: `GET /auth/sesion` devuelve una lista blanca.

## Vigencia de la sesión (confirmada por David, 2026-12-07)

- El token vence a los **30 minutos sin uso**.
- Cada keepalive extiende la sesión **unos 15 minutos**.
- Vida máxima absoluta: **2 horas** desde el login, aun con keepalive.
- El keepalive **no emite un token nuevo ni cambia el `exp`** del JWT: por eso SIP no revisa el `exp` y depende de la
  respuesta de CAO (y los fronts, del 401 del back).
- SIP cachea una validación correcta **2 minutos** por token.

## Logout

- **CAO no tiene un endpoint de logout conocido** (pregunta P9 abierta con Nova).
- SIP hace un logout propio (`POST /api/v1/auth/salir`, sección 6 de la remediación): el backend pone el token en una
  lista de revocados en memoria hasta que CAO lo vencería de todos modos (2 h), borra la validación cacheada y el
  `accessToken` de CATI asociado. Desde ese momento SIP responde 401 con ese token, aunque CAO lo siga aceptando.
- Límite: la lista es por instancia del App Service. Con una sola instancia (lo actual) cubre todo; si se escala a
  varias, el logout solo se conoce en la instancia que lo recibió (DT-129).

## CATI y la sesión de CAO

SIP canjea el token de CAO por un `accessToken` de CATI (`POST {CATI_BASE_URL}/Auth/exchange`, `tokenManager.js`).
Regla: **SIP no usa `POST /Auth/refresh`**; al vencer el `accessToken` (30 min) vuelve a canjear, para que el acceso a
CATI quede atado a la sesión de CAO. El `refreshToken` que llega en el canje se revoca de inmediato con
`POST /Auth/logout` (no se guarda).

## Pendiente de confirmar con Nova (P9)

- Documentación oficial de CAO (rutas, formatos de error, vigencias).
- Si existe un endpoint de logout o revocación; si existe, `POST /auth/salir` lo llamará.
