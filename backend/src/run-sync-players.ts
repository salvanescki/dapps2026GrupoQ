import { NestFactory } from '@nestjs/core';
import { INestApplicationContext, Logger } from '@nestjs/common';
import { Logger as PinoNestLogger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { SincronizacionJugadoresService } from './services/sincronizacion-jugadores.service';

export async function bootstrapSyncPlayers(exitProcess = true): Promise<number> {
  const logger = new Logger('RunSyncPlayers');
  logger.log(
    'Iniciando contexto de aplicación standalone para sincronización con football-data.org...',
  );

  let app: INestApplicationContext | null = null;
  let exitCode = 0;

  try {
    app = await NestFactory.createApplicationContext(AppModule, {
      bufferLogs: true,
      logger: ['log', 'error', 'warn'],
    });

    if (typeof app.useLogger === 'function') {
      try {
        const pinoLogger = app.get(PinoNestLogger, { strict: false });
        if (pinoLogger) {
          app.useLogger(pinoLogger);
        }
      } catch {
        // Fallback silencioso si LoggerModule no está registrado
      }
    }

    const sincronizacionService = app.get(SincronizacionJugadoresService);
    logger.log('Disparando sincronización de ligas, equipos y planteles...');
    const resultado = await sincronizacionService.sincronizarLigasYPlanteles();

    if (resultado.estado === 'fallido') {
      const msg = 'Sincronización de catálogo finalizada en estado FALLIDO.';
      logger.error(msg);
      if (process.env.GITHUB_ACTIONS === 'true') {
        console.error(`::error::${msg}`);
      }
      exitCode = 1;
    } else if (
      resultado.estado === 'parcial' &&
      resultado.ligasFallidas &&
      resultado.ligasFallidas.length > 0
    ) {
      for (const fallo of resultado.ligasFallidas) {
        const aviso = `Sincronización parcial — fallo en liga ${fallo.codigo}: ${fallo.mensaje}`;
        logger.warn(aviso);
        if (process.env.GITHUB_ACTIONS === 'true') {
          console.warn(`::warning::${aviso}`);
        }
      }
      logger.warn(
        `Sincronización completada con advertencias (${resultado.ligasFallidas.length} liga(s) fallida(s)). Ligas: ${resultado.totalLigas}, Equipos: ${resultado.totalEquipos}, Jugadores procesados: ${resultado.totalJugadores}`,
      );
      exitCode = 0;
    } else {
      logger.log(
        `Sincronización completada exitosamente. Ligas: ${resultado.totalLigas}, Equipos: ${resultado.totalEquipos}, Jugadores procesados: ${resultado.totalJugadores}`,
      );
      exitCode = 0;
    }
  } catch (error) {
    const msg = `Error durante sincronización standalone: ${(error as Error).message}`;
    logger.error(msg, (error as Error).stack);
    if (process.env.GITHUB_ACTIONS === 'true') {
      console.error(`::error::${msg}`);
    }
    exitCode = 1;
  } finally {
    if (app) {
      await app.close();
      logger.log('Contexto standalone cerrado.');
    }
  }

  if (exitProcess) {
    process.exit(exitCode);
  }
  return exitCode;
}

if (require.main === module) {
  void bootstrapSyncPlayers(true);
}
