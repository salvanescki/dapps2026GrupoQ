import { WhoScoredPlaywrightService } from '../../../src/scraping/services/whoscored-playwright.service';
import { LigaScrapingConfig } from '../../../src/config/scraping.config';

describe('WhoScoredPlaywrightService Discovery Resilience & Anti-Bot Diagnostics (US3 Unit)', () => {
  let service: WhoScoredPlaywrightService;
  const ligue1Config: LigaScrapingConfig = {
    liga: 'FL1',
    regionId: 74,
    tournamentId: 22,
    seasonId: 12349,
    stageId: 22349,
    nombreTorneo: 'Ligue 1',
  };

  beforeEach(() => {
    service = new WhoScoredPlaywrightService();
    (service as any).scrapingConfig = {
      ...(service as any).scrapingConfig,
      delayMinMs: 0,
      delayMaxMs: 0,
      discoveryMaxRetries: 3,
    };
  });

  it('se recupera en reintento acotado tras bloqueo intersticial transitorio y retorna equipos sin bloqueoDetectado', async () => {
    let intento = 0;
    const mockBrowser = {
      isConnected: jest.fn().mockReturnValue(true),
      newContext: jest.fn().mockImplementation(async () => {
        intento += 1;
        const esPrimerIntento = intento === 1;
        const mockPage = {
          route: jest.fn().mockResolvedValue(null),
          goto: jest.fn().mockResolvedValue({
            status: () => (esPrimerIntento ? 503 : 200),
          }),
          evaluate: jest.fn().mockResolvedValue(null),
          $eval: jest.fn().mockResolvedValue('Ligue 1'),
          $$eval: jest.fn().mockResolvedValue([
            {
              whoScoredTeamId: '304',
              nombre: 'PSG',
              url: '/Teams/304/Show/France-PSG',
            },
          ]),
          close: jest.fn().mockResolvedValue(null),
        };
        return {
          newPage: jest.fn().mockResolvedValue(mockPage),
          close: jest.fn().mockResolvedValue(null),
        };
      }),
    };

    jest
      .spyOn(service, 'obtenerNavegador')
      .mockResolvedValue(mockBrowser as any);

    const estructura = await service.descubrirEstructuraCompeticion({
      ...ligue1Config,
    });

    expect(intento).toBe(2);
    expect(estructura.equipos).toHaveLength(1);
    expect(estructura.bloqueoDetectado).toBeUndefined();
    expect(estructura.motivoBloqueo).toBeUndefined();
  });

  it('agota los reintentos ante bloqueo anti-bot persistente y propaga diagnóstico explícito en descubrirEstructuraCompeticion y extraerEstadisticasLigaPorEquipos', async () => {
    let intentos = 0;
    const mockBrowser = {
      isConnected: jest.fn().mockReturnValue(true),
      newContext: jest.fn().mockImplementation(async () => {
        intentos += 1;
        const mockPage = {
          route: jest.fn().mockResolvedValue(null),
          goto: jest.fn().mockResolvedValue({ status: () => 200 }),
          evaluate: jest.fn().mockResolvedValue('just a moment'),
          $eval: jest.fn().mockResolvedValue(''),
          $$eval: jest.fn().mockResolvedValue([]),
          close: jest.fn().mockResolvedValue(null),
        };
        return {
          newPage: jest.fn().mockResolvedValue(mockPage),
          close: jest.fn().mockResolvedValue(null),
        };
      }),
    };

    jest
      .spyOn(service, 'obtenerNavegador')
      .mockResolvedValue(mockBrowser as any);

    const estructura = await service.descubrirEstructuraCompeticion({
      ...ligue1Config,
    });

    expect(intentos).toBe(3);
    expect(estructura.equipos).toEqual([]);
    expect(estructura.bloqueoDetectado).toBe(true);
    expect(estructura.motivoBloqueo).toBe(
      'Bloqueo anti-bot persistente durante el descubrimiento de equipos',
    );

    // Verificar propagación de incidencia diagnóstica en extraerEstadisticasLigaPorEquipos
    jest
      .spyOn(service, 'descubrirEstructuraCompeticion')
      .mockResolvedValueOnce(estructura);

    const resultado = await service.extraerEstadisticasLigaPorEquipos({
      ...ligue1Config,
    });

    expect(resultado.jugadores.size).toBe(0);
    expect(resultado.incidencias).toContainEqual({
      tipo: 'BLOQUEO_ANTIBOT_PERSISTENTE',
      detalle:
        'Bloqueo anti-bot persistente durante el descubrimiento de equipos',
    });
  });

  it('preserva el flujo normal en el primer intento cuando no existe bloqueo', async () => {
    const mockPage = {
      route: jest.fn().mockResolvedValue(null),
      goto: jest.fn().mockResolvedValue({ status: () => 200 }),
      evaluate: jest.fn().mockResolvedValue(null),
      $eval: jest.fn().mockResolvedValue('Ligue 1'),
      $$eval: jest.fn().mockResolvedValue([
        {
          whoScoredTeamId: '304',
          nombre: 'PSG',
          url: '/Teams/304/Show/France-PSG',
        },
        {
          whoScoredTeamId: '249',
          nombre: 'Marseille',
          url: '/Teams/249/Show/France-Marseille',
        },
      ]),
      close: jest.fn().mockResolvedValue(null),
    };
    const mockContext = {
      newPage: jest.fn().mockResolvedValue(mockPage),
      close: jest.fn().mockResolvedValue(null),
    };
    const mockBrowser = {
      isConnected: jest.fn().mockReturnValue(true),
      newContext: jest.fn().mockResolvedValue(mockContext),
    };

    jest
      .spyOn(service, 'obtenerNavegador')
      .mockResolvedValue(mockBrowser as any);

    const estructura = await service.descubrirEstructuraCompeticion({
      ...ligue1Config,
    });

    expect(mockBrowser.newContext).toHaveBeenCalledTimes(1);
    expect(estructura.equipos).toHaveLength(2);
    expect(estructura.bloqueoDetectado).toBeUndefined();
  });
});
