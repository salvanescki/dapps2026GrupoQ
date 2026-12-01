import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import * as promClient from 'prom-client';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AuthModule } from '../../../src/auth/auth.module';
import { HttpExceptionFilter } from '../../../src/common/filters/http-exception.filter';
import { UsuarioOrmEntity } from '../../../src/data-access/usuario.orm-entity';
import { ObservabilityModule } from '../../../src/observability/observability.module';
import { ObservabilityIngestionController } from '../../../src/scraping/controllers/observability-ingestion.controller';
import { EjecucionScrapingOrmEntity } from '../../../src/scraping/data-access/ejecucion-scraping.orm-entity';
import { EjecucionScrapingTypeOrmRepository } from '../../../src/scraping/data-access/ejecucion-scraping.typeorm-repository';
import {
  EjecucionScraping,
  ResumenLigaEjecucion,
} from '../../../src/scraping/domain/ejecucion-scraping.entity';
import { I_EJECUCION_SCRAPING_REPOSITORY } from '../../../src/scraping/domain/ejecucion-scraping.repository.interface';
import { IngestionObservabilityService } from '../../../src/scraping/services/ingestion-observability.service';

const JWT_SECRET =
  process.env.JWT_SECRET ||
  'super_secreto_para_desarrollo_tokens_2026_grupo_q';

function crearCincoLigasResumen(): ResumenLigaEjecucion[] {
  return ['PL', 'PD', 'SA', 'BL1', 'FL1'].map((liga, idx) => ({
    liga,
    estado: 'aprobada',
    duracionSegundos: 30 + idx * 5,
    descubiertos: 450,
    deduplicados: 440,
    asociados: 420,
    descartados: 20,
    tasaAsociacion: 95.45,
    incidentes: 0,
    motivo: null,
  }));
}

function limpiarRegistrosPrometheus(): void {
  promClient.register.clear();
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const prometheusIoClient = require('@prometheus-io/client');
    prometheusIoClient?.register?.clear?.();
  } catch {
    // opcional
  }
}

async function iniciarAplicacionObservabilidad(
  container: StartedPostgreSqlContainer,
): Promise<{
  app: INestApplication;
  moduleFixture: TestingModule;
  dataSource: DataSource;
  ejecucionRepo: EjecucionScrapingTypeOrmRepository;
}> {
  limpiarRegistrosPrometheus();

  const moduleFixture = await Test.createTestingModule({
    imports: [
      TypeOrmModule.forRoot({
        type: 'postgres',
        host: container.getHost(),
        port: container.getPort(),
        username: container.getUsername(),
        password: container.getPassword(),
        database: container.getDatabase(),
        entities: [UsuarioOrmEntity, EjecucionScrapingOrmEntity],
        synchronize: true,
      }),
      TypeOrmModule.forFeature([EjecucionScrapingOrmEntity]),
      AuthModule,
      ObservabilityModule,
    ],
    controllers: [ObservabilityIngestionController],
    providers: [
      IngestionObservabilityService,
      EjecucionScrapingTypeOrmRepository,
      {
        provide: I_EJECUCION_SCRAPING_REPOSITORY,
        useExisting: EjecucionScrapingTypeOrmRepository,
      },
    ],
  }).compile();

  const app = moduleFixture.createNestApplication();
  app.useGlobalFilters(new HttpExceptionFilter());
  await app.init();

  const dataSource = moduleFixture.get(DataSource);
  const ejecucionRepo = moduleFixture.get(EjecucionScrapingTypeOrmRepository);
  return { app, moduleFixture, dataSource, ejecucionRepo };
}

describe('Ingestion Observability & Metrics Persistence (Integration Testcontainers)', () => {
  let container: StartedPostgreSqlContainer;
  let adminToken: string;
  let userToken: string;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('test_ingestion_obs_db')
      .withUsername('test_user')
      .withPassword('test_password')
      .start();

    const boot = await iniciarAplicacionObservabilidad(container);
    const usuarioRepo = boot.dataSource.getRepository(UsuarioOrmEntity);
    const passwordHash = bcrypt.hashSync('Password123!', 4);
    const jwtService = new JwtService({ secret: JWT_SECRET });

    const admin = await usuarioRepo.save(
      usuarioRepo.create({
        id: randomUUID(),
        nombre: 'Admin Observabilidad',
        correo: 'admin-ingestion@test.com',
        contrasenaHash: passwordHash,
        rol: 'ADMIN',
        saldo: 1000,
        activo: true,
      }),
    );

    const normalUser = await usuarioRepo.save(
      usuarioRepo.create({
        id: randomUUID(),
        nombre: 'Usuario Normal',
        correo: 'user-ingestion@test.com',
        contrasenaHash: passwordHash,
        rol: 'USUARIO',
        saldo: 1000,
        activo: true,
      }),
    );

    adminToken = jwtService.sign({ sub: admin.id, email: admin.correo });
    userToken = jwtService.sign({
      sub: normalUser.id,
      email: normalUser.correo,
    });

    await boot.app.close();
  }, 90000);

  afterAll(async () => {
    limpiarRegistrosPrometheus();
    if (container) {
      await container.stop();
    }
  });

  it('refleja corridas programadas insertadas externamente, sobrevive reinicio del servidor, coexiste con corrida manual y aplica RBAC 401/403/200', async () => {
    // 1) Arrancar primera instancia del servidor web
    const instancia1 = await iniciarAplicacionObservabilidad(container);

    // Simular ejecución automática dominical persistida por proceso efímero (GitHub Actions)
    const ahora = new Date();
    const inicioProgramada = new Date(ahora.getTime() - 2 * 3600 * 1000);
    const finProgramada = new Date(ahora.getTime() - 1 * 3600 * 1000);
    const corridaProgramada = EjecucionScraping.reconstituir({
      id: randomUUID(),
      inicio: inicioProgramada,
      fin: finProgramada,
      ultimoLatido: finProgramada,
      disparador: 'programado',
      estado: 'exitoso',
      jugadoresProcesados: 2100,
      errores: 0,
      resumenLigas: crearCincoLigasResumen(),
      detalle: [],
    });
    await instancia1.ejecucionRepo.guardar(corridaProgramada);

    // Control RBAC en GET /observability/ingestion y GET /metrics
    await request(instancia1.app.getHttpServer())
      .get('/observability/ingestion')
      .expect(401);
    await request(instancia1.app.getHttpServer())
      .get('/observability/ingestion')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
    await request(instancia1.app.getHttpServer())
      .get('/metrics')
      .expect(401);
    await request(instancia1.app.getHttpServer())
      .get('/metrics')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);

    // Acceso ADMIN autorizado: refleja inmediatamente la corrida programada
    const res1 = await request(instancia1.app.getHttpServer())
      .get('/observability/ingestion')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(res1.body.contadores.exitosas).toBe(1);
    expect(res1.body.ultimaEjecucion.disparador).toBe('programado');
    expect(res1.body.saludProgramacion.estado).toBe('al_dia');
    expect(res1.body.resumenLigas).toHaveLength(5);

    const metricsRes1 = await request(instancia1.app.getHttpServer())
      .get('/metrics')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(metricsRes1.text).toContain(
      'scraping_executions_total{estado="exitoso"} 1',
    );
    expect(metricsRes1.text).toContain(
      'scraping_player_match_rate{liga="PL"} 95.45',
    );

    // 2) Simular reinicio completo del servidor web (cierre + nuevo contexto NestJS con memoria en cero)
    await instancia1.app.close();
    const instancia2 = await iniciarAplicacionObservabilidad(container);

    const resPostReinicio = await request(instancia2.app.getHttpServer())
      .get('/observability/ingestion')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(resPostReinicio.body.contadores.exitosas).toBe(1);
    expect(resPostReinicio.body.ultimaEjecucion.id).toBe(corridaProgramada.id);
    expect(resPostReinicio.body.resumenLigas).toHaveLength(5);

    const metricsPostReinicio = await request(instancia2.app.getHttpServer())
      .get('/metrics')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(metricsPostReinicio.text).toContain(
      'scraping_executions_total{estado="exitoso"} 1',
    );

    // 3) Coexistencia de corrida manual posterior sin sobrescribir ni duplicar la programada
    const inicioManual = new Date(ahora.getTime() - 10 * 60 * 1000);
    const finManual = new Date(ahora.getTime() - 2 * 60 * 1000);
    const corridaManual = EjecucionScraping.reconstituir({
      id: randomUUID(),
      inicio: inicioManual,
      fin: finManual,
      ultimoLatido: finManual,
      disparador: 'manual',
      estado: 'parcial',
      jugadoresProcesados: 1680,
      errores: 1,
      resumenLigas: [
        ...crearCincoLigasResumen().slice(0, 4),
        {
          liga: 'FL1',
          estado: 'rechazada',
          duracionSegundos: 25,
          descubiertos: 0,
          deduplicados: 0,
          asociados: 0,
          descartados: 0,
          tasaAsociacion: 0,
          incidentes: 1,
          motivo: 'Bloqueo anti-bot persistente',
        },
      ],
      detalle: [],
    });
    await instancia2.ejecucionRepo.guardar(corridaManual);

    const resCoexistencia = await request(instancia2.app.getHttpServer())
      .get('/observability/ingestion')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(resCoexistencia.body.contadores.exitosas).toBe(1);
    expect(resCoexistencia.body.contadores.parciales).toBe(1);
    expect(resCoexistencia.body.ultimaEjecucion.disparador).toBe('manual');
    expect(
      resCoexistencia.body.saludProgramacion.ultimaEjecucionProgramada.id,
    ).toBe(corridaProgramada.id);

    await instancia2.app.close();
  }, 90000);
});
