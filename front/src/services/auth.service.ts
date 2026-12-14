import { httpClient } from './httpClient';
import type { UsuarioSesion } from '../types/usuario';

export const authService = {
  /** Valida el token guardado (vía backend → CAO) y devuelve el usuario de la sesión. */
  obtenerSesion: () => httpClient.get<UsuarioSesion>('/auth/sesion'),
  /** Latido de la sesión: el backend renueva la sesión en CAO. Un 401 la invalida (interceptor). */
  mantenerSesion: () => httpClient.post<void>('/auth/keepalive'),
  /** Logout del lado de SIP: el backend deja de aceptar este token (CAO no tiene logout conocido). */
  cerrarSesion: () => httpClient.post<void>('/auth/salir'),
};

/** Tiempo máximo que "Salir" espera al backend antes de cerrar la sesión local de todos modos. */
export const ESPERA_MAXIMA_SALIR_MS = 3000;

/**
 * Avisa al backend del logout y nunca falla ni se queda colgado: si el backend no responde a tiempo
 * o responde con error, la sesión local se cierra igual. Se llama ANTES de borrar el token local,
 * porque la petición lo necesita.
 */
export async function avisarSalidaAlServidor(
  cerrar: () => Promise<unknown> = authService.cerrarSesion,
  esperaMs: number = ESPERA_MAXIMA_SALIR_MS,
): Promise<void> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<void>((resolve) => { temporizador = setTimeout(resolve, esperaMs); });
  try {
    await Promise.race([cerrar().catch(() => undefined), limite]);
  } finally {
    clearTimeout(temporizador);
  }
}
