/**
 * tokenManager.js
 * Intercambia el JWT CAO del usuario de la request actual (lo deja el middleware de
 * autenticación en el contexto de la solicitud) por un accessToken de CATI
 * (POST {CATI_BASE_URL}/Auth/exchange) y lo cachea en memoria por token CAO hasta que expira.
 *
 * Sesión de CATI (documentación del nuevo CATI, 2026-12-07): el exchange devuelve
 *   { success, message, data: { accessToken (30 min), accessTokenExpiresAt,
 *                               refreshToken (120 min, de un solo uso), refreshTokenExpiresAt }, ... }
 * Regla (DECISIONES-FASE9, índice del proyecto): **SIP no usa POST /Auth/refresh**. Al vencer el
 * accessToken se vuelve a canjear el token de CAO, para que el acceso a CATI quede atado a la sesión
 * de CAO (un refresh daría 120 min nuevos sin volver a revisar CAO). Como SIP no usa el refreshToken,
 * se revoca en cuanto llega (POST /Auth/logout, sin esperar la respuesta).
 * olvidarSesion() borra el accessToken cacheado de un token de CAO (logout de SIP).
 */

const env                  = require('../../config/env');
const { obtenerContexto }  = require('../http/contextoSolicitud');

const TIMEOUT_EXCHANGE_MS = 5000;
const TIMEOUT_LOGOUT_MS   = 5000;
const MENSAJE_CATI_NO_DISPONIBLE = 'CATI no está disponible en este momento';
const MARGEN_EXPIRACION_MS = 60 * 1000;
const TTL_FALLBACK_MS      = 10 * 60 * 1000; // si el JWT no trae `exp` decodificable

const cache = new Map(); // tokenCAO → { accessToken, expiraEn }

// La causa va en `cause` (solo al log); nunca en `details` ni en el mensaje público.
function errorServicioNoDisponible(causa) {
  const err = new Error(MENSAJE_CATI_NO_DISPONIBLE, causa ? { cause: causa } : undefined);
  err.status = 503;
  err.code   = 'SERVICE_UNAVAILABLE';
  return err;
}

function errorSinSesion() {
  const err = new Error('No hay una sesión de usuario para consultar CATI');
  err.status = 401;
  err.code   = 'UNAUTHORIZED';
  return err;
}

function decodificarExpiracionJwt(token) {
  try {
    const payload = token.split('.')[1];
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return exp ? exp * 1000 : null;
  } catch {
    return null;
  }
}

async function intercambiarToken(tokenCAO) {
  let response;
  try {
    response = await fetch(`${env.cati.baseUrl}/Auth/exchange`, {
      method:  'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key':    env.cati.apiKey,
      },
      body:   JSON.stringify({ tokenCemacoAllInOne: tokenCAO }),
      signal: AbortSignal.timeout(TIMEOUT_EXCHANGE_MS),
    });
  } catch (err) {
    throw errorServicioNoDisponible(err);
  }

  // Cualquier status no OK (incluidos 401/403) es 503: un problema entre servidores no cierra la sesión.
  if (!response.ok) {
    throw errorServicioNoDisponible(new Error(`CATI status ${response.status} en el exchange`));
  }

  // El SyntaxError trae un fragmento del cuerpo (el accessToken): la causa no lo incluye.
  let body;
  try {
    body = await response.json();
  } catch (err) {
    throw errorServicioNoDisponible(new Error(`cuerpo ilegible (${err.name})`));
  }
  // Forma documentada: { success, data: { accessToken, refreshToken, ... } }. Se acepta también la
  // forma plana mientras no se confirme qué versión de CATI usa cada ambiente (ver Arquitectura/CAO.md).
  if (body?.success === false) {
    throw errorServicioNoDisponible(new Error('exchange con success=false'));
  }
  const datos = body?.data ?? body;
  const accessToken = datos?.accessToken;
  if (!accessToken) {
    throw errorServicioNoDisponible(new Error('exchange sin accessToken'));
  }
  revocarRefreshToken(datos?.refreshToken);
  return accessToken;
}

/**
 * Revoca en CATI el refreshToken que SIP no va a usar. Nunca lanza ni bloquea: si falla, solo
 * registra el motivo (nunca el token).
 * @param {unknown} refreshToken
 */
function revocarRefreshToken(refreshToken) {
  if (typeof refreshToken !== 'string' || refreshToken === '') return;
  fetch(`${env.cati.baseUrl}/Auth/logout`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': env.cati.apiKey },
    body:    JSON.stringify({ refreshToken }),
    signal:  AbortSignal.timeout(TIMEOUT_LOGOUT_MS),
  }).then((response) => {
    if (!response.ok) console.warn(`[tokenManager] CATI respondió ${response.status} al revocar el refreshToken`);
  }, (err) => {
    console.warn('[tokenManager] No se pudo revocar el refreshToken de CATI:', err?.name, err?.message);
  });
}

/**
 * Logout de SIP: olvida el accessToken de CATI asociado a un token de CAO.
 * @param {string} tokenCAO
 */
function olvidarSesion(tokenCAO) {
  cache.delete(tokenCAO);
}

function limpiarExpirados(ahora) {
  for (const [clave, entrada] of cache) {
    if (ahora >= entrada.expiraEn) cache.delete(clave);
  }
}

/**
 * Retorna un accessToken de CATI válido para el usuario de la request actual, reutilizando el
 * cacheado si no ha expirado.
 * @returns {Promise<string>}
 */
async function obtenerAccessToken() {
  const tokenCAO = obtenerContexto()?.tokenCAO;
  if (!tokenCAO) throw errorSinSesion();

  const ahora   = Date.now();
  const enCache = cache.get(tokenCAO);
  if (enCache && ahora < enCache.expiraEn) {
    return enCache.accessToken;
  }

  const accessToken = await intercambiarToken(tokenCAO);

  const expiracion = decodificarExpiracionJwt(accessToken);
  cache.set(tokenCAO, {
    accessToken,
    expiraEn: (expiracion ?? ahora + TTL_FALLBACK_MS) - MARGEN_EXPIRACION_MS,
  });
  limpiarExpirados(ahora);

  return accessToken;
}

// TIMEOUT_EXCHANGE_MS y TIMEOUT_LOGOUT_MS se exportan solo para pruebas.
module.exports = { obtenerAccessToken, olvidarSesion, TIMEOUT_EXCHANGE_MS, TIMEOUT_LOGOUT_MS };
