import { NestFactory } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { TestDatabaseHelper } from '../test-database.helper';
import { SincronizacionJugadoresService } from '../../../src/services/sincronizacion-jugadores.service';
import { FootballDataClient } from '../../../src/services/clients/football-data.client';
import { LigaOrmEntity } from '../../../src/data-access/liga.orm-entity';
import { EquipoOrmEntity } from '../../../src/data-access/equipo.orm-entity';
import { JugadorOrmEntity } from '../../../src/data-access/jugador.orm-entity';
import { LigaTypeOrmRepository } from '../../../src/data-access/liga.typeorm-repository';
import { EquipoTypeOrmRepository } from '../../../src/data-access/equipo.typeorm-repository';
import { JugadorTypeOrmRepository } from '../../../src/data-access/jugador.typeorm-repository';
import {
  I_EQUIPO_REPOSITORY,
  I_JUGADOR_REPOSITORY,
  I_LIGA_REPOSITORY,
} from '../../../src/domain/jugador.repository.interface';
import { bootstrapSyncPlayers } from '../../../src/run-sync-players';

describe('SincronizacionJugadoresService Failure Propagation (Integration Testcontainers)', () => {
  let service: SincronizacionJugadoresService;
  let mockFootballDataClient: { obtenerEquiposYJugadoresPorLiga: jest.Mock };

  beforeAll(async () => {
    const { dataSource } = await TestDatabaseHelper.start();
    const ligaRepo = new LigaTypeOrmRepository(
      dataSource.getRepository(LigaOrmEntity),
    );
    const equipoRepo = new EquipoTypeOrmRepository(
      dataSource.getRepository(EquipoOrmEntity),
    );
    const jugadorRepo = new JugadorTypeOrmRepository(
      dataSource.getRepository(JugadorOrmEntity),
    );

    mockFootballDataClient = {
      obtenerEquiposYJugadoresPorLiga: jest.fn(),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      providers: [
        SincronizacionJugadoresService,
        { provide: FootballDataClient, useValue: mockFootballDataClient },
        { provide: I_LIGA_REPOSITORY, useValue: ligaRepo },
        { provide: I_EQUIPO_REPOSITORY, useValue: equipoRepo },
        { provide: I_JUGADOR_REPOSITORY, useValue: jugadorRepo },
      ],
    }).compile();

    service = moduleFixture.get(SincronizacionJugadoresService);
  }, 90000);

  afterAll(async () => {
    await TestDatabaseHelper.stop();
  });

  beforeEach(async () => {
    await TestDatabaseHelper.cleanDatabase();
    mockFootballDataClient.obtenerEquiposYJugadoresPorLiga.mockReset();
  });

  it('lanza excepción explícita cuando todas las ligas fallan y bootstrapSyncPlayers retorna código 1 cerrando contexto', async () => {
    mockFootballDataClient.obtenerEquiposYJugadoresPorLiga.mockRejectedValue(
      new Error('401 Unauthorized API key inválida'),
    );

    await expect(service.sincronizarLigasYPlanteles()).rejects.toThrow(
      /fallida en todas las ligas/i,
    );

    const closeMock = jest.fn().mockResolvedValue(undefined);
    const createCtxSpy = jest
      .spyOn(NestFactory, 'createApplicationContext')
      .mockResolvedValue({
        get: jest.fn().mockImplementation((token) => {
          if (token === SincronizacionJugadoresService) return service;
          return null;
        }),
        close: closeMock,
      } as any);

    try {
      const exitCode = await bootstrapSyncPlayers(false);
      expect(exitCode).toBe(1);
      expect(closeMock).toHaveBeenCalledTimes(1);
    } finally {
      createCtxSpy.mockRestore();
    }
  });

  it('reporta estado parcial y detalle de ligasFallidas cuando algunas ligas fallan y otras completan', async () => {
    const codigos = ['PL', 'PD', 'SA', 'BL1', 'FL1'];
    mockFootballDataClient.obtenerEquiposYJugadoresPorLiga.mockImplementation(
      async (codigo: string) => {
        if (codigo === 'FL1') {
          throw new Error('429 Too Many Requests');
        }
        const indice = codigos.indexOf(codigo) + 1;
        return {
          competition: { id: indice, name: codigo, code: codigo },
          teams: [
            {
              id: 100 + indice,
              name: `Club ${codigo}`,
              shortName: codigo,
              tla: codigo.slice(0, 3),
              squad: [
                {
                  id: 1000 + indice,
                  name: `Jugador ${codigo}`,
                  position: 'Midfielder',
                  nationality: 'Test',
                  shirtNumber: 10,
                },
              ],
            },
          ],
        };
      },
    );

    const resultado = await service.sincronizarLigasYPlanteles();

    expect(resultado.estado).toBe('parcial');
    expect(resultado.ligasFallidas).toEqual([
      { codigo: 'FL1', mensaje: '429 Too Many Requests' },
    ]);
    expect(resultado.ligasExitosas).toEqual(['PL', 'PD', 'SA', 'BL1']);
    expect(resultado.totalJugadores).toBe(4);
  });
});
