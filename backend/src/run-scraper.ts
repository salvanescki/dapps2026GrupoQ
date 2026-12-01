import { NestFactory } from '@nestjs/core';
import { INestApplicationContext, Logger } from '@nestjs/common';
import { Logger as PinoNestLogger } from 'nestjs-pino';
import * as fs from 'node:fs';
import { AppModule } from './app.module';
import { ScrapingService } from './scraping/services/scraping.service';
import {
  DisparadorEjecucion,
  EjecucionScraping,
} from './scraping/domain/ejecucion-scraping.entity';

function resolverDisparadorScraper(): DisparadorEjecucion {
  const raw = (process.env.SCRAPING_TRIGGER || 'programado')
    .trim()
    .toLowerCase();
  if (raw === 'manual') return 'manual';
  if (raw === 'independiente' || raw === 'standalone') return 'independiente';
  return 'programado';
}

function escribirResumenPasoGithub(ejecucion: EjecucionScraping | undefined): void {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath || !ejecucion) {
    return;
  }

  try {
    const filasLigas = (ejecucion.resumenLigas ?? [])
      .map(
        (l) =>
          `| ${l.liga} | ${l.estado} | ${l.asociados}/${l.deduplicados} | ${l.tasaAsociacion.toFixed(2)}% | ${l.duracionSegundos.toFixed(2)} s | ${l.incidentes} | ${l.motivo ?? '-'} |`,
      )
      .join('\n');

    const markdown = [
      '## Resumen de Ejecución del Pipeline de Scraping WhoScored',
      '',
      `- **ID**: \`${ejecucion.id}\``,
      `- **Disparador**: \`${ejecucion.disparador}\``,
      `- **Estado Final**: \`${ejecucion.estado}\``,
      `- **Jugadores Procesados**: ${ejecucion.jugadoresProcesados}`,
      `- **Errores**: ${ejecucion.errores}`,
      '',
      filasLigas
        ? '| Liga | Estado | Asociados/Dedup | Tasa | Duración | Incidentes | Motivo |\n| --- | --- | --- | --- | --- | --- | --- |\n' +
          filasLigas
        : '_Sin detalle estructurado por liga._',
      '',
    ].join('\n');

    fs.appendFileSync(summaryPath, markdown, 'utf8');
  } catch {
    // No bloquear el cierre si el archivo de resumen no es escribible
  }
}

function configurarLoggerStandalone(app: INestApplicationContext): void {
  if (typeof app.useLogger !== 'function') {
    return;
  }
  try {
    const pinoLogger = app.get(PinoNestLogger, { strict: false });
    if (pinoLogger) {
      app.useLogger(pinoLogger);
    }
  } catch {
    // Fallback silencioso si LoggerModule no está registrado
  }
}

function formatearLigasNoAprobadas(
  ejecucion: EjecucionScraping,
  formato: 'fallido' | 'parcial',
): string {
  const noAprobadas = (ejecucion.resumenLigas ?? []).filter(
    (l) => l.estado !== 'aprobada',
  );
  if (formato === 'fallido') {
    return noAprobadas
      .map((l) => `${l.liga}: ${l.motivo ?? l.estado}`)
      .join(' | ');
  }
  return noAprobadas
    .map((l) => `${l.liga} (${l.motivo ?? l.estado})`)
    .join('; ');
}

function emitirAnotacionGithub(
  nivel: 'error' | 'warning',
  mensaje: string,
): void {
  if (process.env.GITHUB_ACTIONS !== 'true') {
    return;
  }
  if (nivel === 'error') {
    console.error(`::error::${mensaje}`);
  } else {
    console.warn(`::warning::${mensaje}`);
  }
}

function reportarResultadoEjecucionScraper(
  ejecucion: EjecucionScraping | undefined,
  logger: Logger,
): number {
  if (ejecucion?.estado === 'fallido') {
    const ligasFallidas = formatearLigasNoAprobadas(ejecucion, 'fallido');
    const sufijoDetalle = ligasFallidas ? `, detalle=${ligasFallidas}` : '';
    const msg = `Pipeline de scraping finalizado en estado FALLIDO (id=${ejecucion.id}, jugadores=${ejecucion.jugadoresProcesados}, errores=${ejecucion.errores}${sufijoDetalle}).`;
    logger.error(msg);
    emitirAnotacionGithub('error', msg);
    return 1;
  }

  if (ejecucion?.estado === 'parcial') {
    const ligasAfectadas = formatearLigasNoAprobadas(ejecucion, 'parcial');
    const sufijoAfectadas = ligasAfectadas ? `, afectadas=${ligasAfectadas}` : '';
    const msg = `Pipeline de scraping finalizado en estado PARCIAL/DEGRADADO (id=${ejecucion.id}, jugadores=${ejecucion.jugadoresProcesados}, errores=${ejecucion.errores}${sufijoAfectadas}).`;
    logger.warn(msg);
    emitirAnotacionGithub('warning', msg);
    return process.env.SCRAPING_FAIL_ON_PARTIAL === 'true' ? 1 : 0;
  }

  logger.log('Scraper standalone finalizado exitosamente.');
  return 0;
}

export async function bootstrapScraper(exitProcess = true): Promise<number> {
  const logger = new Logger('RunScraper');
  const trigger = resolverDisparadorScraper();
  logger.log(
    `Iniciando contexto de aplicación standalone para WhoScored scraper (trigger=${trigger})...`,
  );

  let app: INestApplicationContext | null = null;
  let exitCode = 0;

  try {
    app = await NestFactory.createApplicationContext(AppModule, {
      bufferLogs: true,
      logger: ['log', 'error', 'warn'],
    });

    configurarLoggerStandalone(app);

    const scrapingService = app.get(ScrapingService);
    const ejecucion = await scrapingService.ejecutarPipeline(trigger);

    escribirResumenPasoGithub(ejecucion);
    exitCode = reportarResultadoEjecucionScraper(ejecucion, logger);
  } catch (error) {
    const msg = `Error durante ejecución standalone: ${(error as Error).message}`;
    logger.error(msg, (error as Error).stack);
    emitirAnotacionGithub('error', msg);
    exitCode = 1;
  } finally {
    if (app) {
      await app.close();
    }
  }

  if (exitProcess) {
    process.exit(exitCode);
  }
  return exitCode;
}

if (require.main === module) {
  void bootstrapScraper(true);
}
