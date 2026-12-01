import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import React from 'react';
import { ObservabilityView } from '../../src/views/ObservabilityView';
import { observabilityApiClient } from '../../src/api/observabilityApi';
import * as authHook from '../../src/hooks/useAuth';

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe('ObservabilityNavbar Integration (US2)', () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  let logoutMock: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    vi.restoreAllMocks();
    logoutMock = vi.fn<() => void>();

    vi.spyOn(authHook, 'useAuth').mockReturnValue({
      estaAutenticado: true,
      cargando: false,
      usuario: {
        id: '1',
        email: 'admin@marketplace.com',
        nombre: 'Admin',
        rol: 'ADMIN',
        activo: true,
        creadoEn: '2026-01-01',
      } as any,
      tokenDeAcceso: 'jwt-admin',
      error: null,
      login: vi.fn(),
      logout: logoutMock,
      limpiarError: vi.fn(),
    });
  });

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
  });

  it('muestra la barra de navegación desde la carga inicial con los 7 enlaces ADMIN, marca enlazada a / y activo exclusivo en Observabilidad', async () => {
    let resolverReady!: (value: any) => void;
    vi.spyOn(observabilityApiClient, 'obtenerHealthReady').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolverReady = resolve;
        })
    );
    vi.spyOn(observabilityApiClient, 'obtenerHealthLive').mockResolvedValue({
      estadoGlobal: 'ok',
      memoriaHeapBytes: 100,
      umbralHeapBytes: 300,
      porcentajeHeap: 33,
      memoriaRssBytes: 200,
      umbralRssBytes: 1000,
      porcentajeRss: 20,
    });
    vi.spyOn(observabilityApiClient, 'obtenerMetrics').mockResolvedValue('');

    render(
      <MemoryRouter initialEntries={['/admin/observability']}>
        <Routes>
          <Route path="/admin/observability" element={<ObservabilityView />} />
        </Routes>
      </MemoryRouter>
    );

    // Visible incluso durante cargando === true (Spinner presente)
    const nav = screen.getByRole('navigation', { name: /Navegación principal/i });
    expect(nav).toBeInTheDocument();

    const brandLink = screen.getByRole('link', { name: /Football Token Marketplace/i });
    expect(brandLink).toHaveAttribute('href', '/');

    const enlacesEsperados = [
      'Inicio',
      'Marketplace',
      'Catálogo de Jugadores',
      'Portfolio',
      'Equipo de la Semana',
      'Gobernanza',
      'Observabilidad',
    ];
    for (const texto of enlacesEsperados) {
      expect(screen.getByRole('link', { name: texto })).toBeInTheDocument();
    }

    // Solo Observabilidad está activo (aria-current="page" y .app-navbar-link-active)
    const linkObservabilidad = screen.getByRole('link', { name: 'Observabilidad' });
    const linkGobernanza = screen.getByRole('link', { name: 'Gobernanza' });
    expect(linkObservabilidad).toHaveAttribute('aria-current', 'page');
    expect(linkObservabilidad.className).toContain('app-navbar-link-active');
    expect(linkGobernanza).not.toHaveAttribute('aria-current');
    expect(linkGobernanza.className).not.toContain('app-navbar-link-active');

    // Resolver carga inicial y verificar que Navbar sigue presente
    resolverReady({
      estadoGlobal: 'ok',
      baseDatos: { estado: 'up' },
      redis: { estado: 'up' },
      footballData: { estado: 'up' },
    });

    await waitFor(() => {
      expect(screen.getByText('Salud de Infraestructura y Servicios')).toBeInTheDocument();
    });
    expect(screen.getByRole('navigation', { name: /Navegación principal/i })).toBeInTheDocument();
  });

  it('navegar a /admin desmonta ObservabilityView, detiene el polling y aborta peticiones activas', async () => {
    const signalsCapturados: AbortSignal[] = [];
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    vi.spyOn(observabilityApiClient, 'obtenerHealthReady').mockImplementation(
      (signal?: AbortSignal) => {
        if (signal) signalsCapturados.push(signal);
        return new Promise(() => {}); // Petición pendiente
      }
    );
    vi.spyOn(observabilityApiClient, 'obtenerHealthLive').mockImplementation(
      () => new Promise(() => {})
    );
    vi.spyOn(observabilityApiClient, 'obtenerMetrics').mockImplementation(
      () => new Promise(() => {})
    );

    render(
      <MemoryRouter initialEntries={['/admin/observability']}>
        <Routes>
          <Route path="/admin/observability" element={<ObservabilityView />} />
          <Route path="/admin" element={<div>Vista Gobernanza</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(signalsCapturados.length).toBeGreaterThanOrEqual(1);
    expect(signalsCapturados[0].aborted).toBe(false);

    fireEvent.click(screen.getByRole('link', { name: 'Gobernanza' }));

    await waitFor(() => {
      expect(screen.getByText('Vista Gobernanza')).toBeInTheDocument();
    });
    expect(signalsCapturados[0].aborted).toBe(true);
    expect(clearIntervalSpy).toHaveBeenCalled();
  });

  it('ejecuta logout() al pulsar el botón Cerrar Sesión', async () => {
    vi.spyOn(observabilityApiClient, 'obtenerHealthReady').mockResolvedValue({
      estadoGlobal: 'ok',
      baseDatos: { estado: 'up' },
      redis: { estado: 'up' },
      footballData: { estado: 'up' },
    });
    vi.spyOn(observabilityApiClient, 'obtenerHealthLive').mockResolvedValue({
      estadoGlobal: 'ok',
      memoriaHeapBytes: 100,
      umbralHeapBytes: 300,
      porcentajeHeap: 33,
      memoriaRssBytes: 200,
      umbralRssBytes: 1000,
      porcentajeRss: 20,
    });
    vi.spyOn(observabilityApiClient, 'obtenerMetrics').mockResolvedValue('');

    render(
      <MemoryRouter initialEntries={['/admin/observability']}>
        <Routes>
          <Route path="/admin/observability" element={<ObservabilityView />} />
        </Routes>
      </MemoryRouter>
    );

    const logoutBtn = screen.getByRole('button', { name: /Cerrar sesión/i });
    fireEvent.click(logoutBtn);

    expect(logoutMock).toHaveBeenCalledTimes(1);
  });
});
