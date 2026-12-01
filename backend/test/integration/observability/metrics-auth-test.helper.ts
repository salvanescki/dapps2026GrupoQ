import { INestApplication, ModuleMetadata } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule, TestingModuleBuilder } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import * as bcrypt from 'bcryptjs';
import type { StringValue } from 'ms';
import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { AuthModule } from '../../../src/auth/auth.module';
import { HttpExceptionFilter } from '../../../src/common/filters/http-exception.filter';
import { UsuarioOrmEntity } from '../../../src/data-access/usuario.orm-entity';
import { RolUsuario } from '../../../src/domain/usuario.entity';
import { ObservabilityModule } from '../../../src/observability/observability.module';
import { AppMetricsService } from '../../../src/observability/services/app-metrics.service';

export interface OpcionesContextoMetricasAuth {
  extraImports?: ModuleMetadata['imports'];
  configurarBuilder?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
}

export interface CrearUsuarioTestParams {
  id?: string;
  nombre?: string;
  correo?: string;
  rol?: RolUsuario;
  activo?: boolean;
  saldo?: number;
}

export interface OpcionesTokenTest {
  secret?: string;
  expiresIn?: StringValue | number;
  omitirSub?: boolean;
}

export interface ContextoMetricasAuth {
  container: StartedPostgreSqlContainer;
  moduleFixture: TestingModule;
  app: INestApplication;
  dataSource: DataSource;
  usuarioRepo: Repository<UsuarioOrmEntity>;
  metricsService: AppMetricsService;
  adminUsuario: UsuarioOrmEntity;
  adminToken: string;
  crearUsuario: (params?: CrearUsuarioTestParams) => Promise<UsuarioOrmEntity>;
  generarToken: (
    usuario: Pick<UsuarioOrmEntity, 'id' | 'correo'>,
    opciones?: OpcionesTokenTest,
  ) => string;
  actualizarRolUsuario: (usuarioId: string, rol: RolUsuario) => Promise<void>;
  actualizarEstadoUsuario: (
    usuarioId: string,
    activo: boolean,
  ) => Promise<void>;
  eliminarUsuario: (usuarioId: string) => Promise<void>;
  cerrar: () => Promise<void>;
}

function obtenerJwtSecret(): string {
  return (
    process.env.JWT_SECRET ||
    'super_secreto_para_desarrollo_tokens_2026_grupo_q'
  );
}

export async function crearContextoMetricasAuth(
  opciones: OpcionesContextoMetricasAuth = {},
): Promise<ContextoMetricasAuth> {
  const container = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('test_metrics_auth_db')
    .withUsername('test_user')
    .withPassword('test_password')
    .start();

  const jwtSecret = obtenerJwtSecret();
  const passwordHash = bcrypt.hashSync('Password123!', 4);

  let builder = Test.createTestingModule({
    imports: [
      TypeOrmModule.forRoot({
        type: 'postgres',
        host: container.getHost(),
        port: container.getPort(),
        username: container.getUsername(),
        password: container.getPassword(),
        database: container.getDatabase(),
        entities: [UsuarioOrmEntity],
        synchronize: true,
      }),
      AuthModule,
      ObservabilityModule,
      ...(opciones.extraImports ?? []),
    ],
  });

  if (opciones.configurarBuilder) {
    builder = opciones.configurarBuilder(builder);
  }

  const moduleFixture = await builder.compile();
  const app = moduleFixture.createNestApplication();
  app.useGlobalFilters(new HttpExceptionFilter());
  await app.init();

  const dataSource = moduleFixture.get(DataSource);
  const usuarioRepo = dataSource.getRepository(UsuarioOrmEntity);
  const metricsService = moduleFixture.get(AppMetricsService);

  const crearUsuario = async (
    params: CrearUsuarioTestParams = {},
  ): Promise<UsuarioOrmEntity> => {
    const id = params.id ?? randomUUID();
    const entidad = usuarioRepo.create({
      id,
      nombre: params.nombre ?? `Usuario ${id.slice(0, 8)}`,
      correo: params.correo ?? `usuario-${id.slice(0, 8)}@test.com`,
      contrasenaHash: passwordHash,
      rol: params.rol ?? 'USUARIO',
      saldo: params.saldo ?? 1000,
      activo: params.activo ?? true,
    });
    return usuarioRepo.save(entidad);
  };

  const generarToken = (
    usuario: Pick<UsuarioOrmEntity, 'id' | 'correo'>,
    tokenOpts: OpcionesTokenTest = {},
  ): string => {
    const signer = new JwtService({
      secret: tokenOpts.secret ?? jwtSecret,
    });
    const payload = tokenOpts.omitirSub
      ? { email: usuario.correo }
      : { sub: usuario.id, email: usuario.correo };

    return signer.sign(payload, {
      expiresIn: tokenOpts.expiresIn ?? '1h',
    });
  };

  const actualizarRolUsuario = async (
    usuarioId: string,
    rol: RolUsuario,
  ): Promise<void> => {
    await usuarioRepo.update({ id: usuarioId }, { rol });
  };

  const actualizarEstadoUsuario = async (
    usuarioId: string,
    activo: boolean,
  ): Promise<void> => {
    await usuarioRepo.update({ id: usuarioId }, { activo });
  };

  const eliminarUsuario = async (usuarioId: string): Promise<void> => {
    await usuarioRepo.delete({ id: usuarioId });
  };

  const adminUsuario = await crearUsuario({
    nombre: 'Admin Observabilidad',
    correo: `admin-obs-${randomUUID().slice(0, 8)}@test.com`,
    rol: 'ADMIN',
    activo: true,
  });
  const adminToken = generarToken(adminUsuario);

  const cerrar = async (): Promise<void> => {
    await app.close();
    await container.stop();
  };

  return {
    container,
    moduleFixture,
    app,
    dataSource,
    usuarioRepo,
    metricsService,
    adminUsuario,
    adminToken,
    crearUsuario,
    generarToken,
    actualizarRolUsuario,
    actualizarEstadoUsuario,
    eliminarUsuario,
    cerrar,
  };
}
