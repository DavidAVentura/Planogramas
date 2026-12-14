import { describe, expect, it, vi } from 'vitest';

vi.mock('./httpClient', () => ({ httpClient: { get: vi.fn(), post: vi.fn() } }));

import { httpClient } from './httpClient';
import { authService, avisarSalidaAlServidor } from './auth.service';

describe('logout (sección 6.1)', () => {
  it('cerrarSesion llama POST /auth/salir', async () => {
    vi.mocked(httpClient.post).mockResolvedValueOnce(undefined);
    await authService.cerrarSesion();
    expect(httpClient.post).toHaveBeenCalledWith('/auth/salir');
  });

  it('avisarSalidaAlServidor no falla si el backend responde con error', async () => {
    await expect(avisarSalidaAlServidor(() => Promise.reject(new Error('503')), 50)).resolves.toBeUndefined();
  });

  it('avisarSalidaAlServidor no se queda colgado si el backend no responde', async () => {
    vi.useFakeTimers();
    const promesa = avisarSalidaAlServidor(() => new Promise(() => {}), 3000);
    await vi.advanceTimersByTimeAsync(3000);
    await expect(promesa).resolves.toBeUndefined();
    vi.useRealTimers();
  });
});
