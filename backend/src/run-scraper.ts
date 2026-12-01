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

    const scrapingService = app.get(ScrapingService);
    const ejecucion = await scrapingService.ejecutarPipeline(trigger);

    escribirResumenPasoGithub(ejecucion);

    if (ejecucion?.estado === 'fallido') {
      const ligasFallidas = (ejecucion.resumenLigas ?? [])
        .filter((l) => l.estado !== 'aprobada')
        .map((l) => `${l.liga}: ${l.motivo ?? l.estado}`)
        .join(' | ');
      const msg = `Pipeline de scraping finalizado en estado FALLIDO (id=${ejecucion.id}, jugadores=${ejecucion.jugadoresProcesados}, errores=${ejecucion.errores}${ligasFallidas ? `, detalle=${ligasFallidas}` : ''}).`;
      logger.error(msg);
      if (process.env.GITHUB_ACTIONS === 'true') {
        console.error(`::error::${msg}`);
      }
      exitCode = 1;
    } else if (ejecucion?.estado === 'parcial') {
      const ligasAfectadas = (ejecucion.resumenLigas ?? [])
        .filter((l) => l.estado !== 'aprobada')
        .map((l) => `${l.liga} (${l.motivo ?? l.estado})`)
        .join('; ');
      const msg = `Pipeline de scraping finalizado en estado PARCIAL/DEGRADADO (id=${ejecucion.id}, jugadores=${ejecucion.jugadoresProcesados}, errores=${ejecucion.errores}${ligasAfectadas ? `, afectadas=${ligasAfectadas}` : ''}).`;
      logger.warn(msg);
      if (process.env.GITHUB_ACTIONS === 'true') {
        console.warn(`::warning::${msg}`);
      }
      exitCode = process.env.SCRAPING_FAIL_ON_PARTIAL === 'true' ? 1 : 0;
    } else {
      logger.log('Scraper standalone finalizado exitosamente.');
      exitCode = 0;
    }
  } catch (error) {
    const msg = `Error durante ejecución standalone: ${(error as Error).message}`;
    logger.error(msg, (error as Error).stack);
    if (process.env.GITHUB_ACTIONS === 'true') {
      console.error(`::error::${msg}`);
    }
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
