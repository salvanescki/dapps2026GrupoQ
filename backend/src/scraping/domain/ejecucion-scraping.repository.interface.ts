import {
  DisparadorEjecucion,
  EjecucionScraping,
  EstadoEjecucion,
} from './ejecucion-scraping.entity';

export const I_EJECUCION_SCRAPING_REPOSITORY = 'IEjecucionScrapingRepository';

export interface IEjecucionScrapingRepository {
  guardar(ejecucion: EjecucionScraping): Promise<EjecucionScraping>;
  buscarPorId(id: string): Promise<EjecucionScraping | null>;
  buscarUltima(): Promise<EjecucionScraping | null>;
  buscarEnProgreso(): Promise<EjecucionScraping | null>;
  buscarTodasEnProgreso(): Promise<EjecucionScraping[]>;
  obtenerContadoresPorEstado(): Promise<Record<EstadoEjecucion, number>>;
  buscarUltimaPorDisparador(
    disparador: DisparadorEjecucion,
  ): Promise<EjecucionScraping | null>;
  buscarUltimaPorEstado(
    estado: EstadoEjecucion,
    disparador?: DisparadorEjecucion,
  ): Promise<EjecucionScraping | null>;
  listarRecientesFinalizadas(limite: number): Promise<EjecucionScraping[]>;
  listarPaginado(
    pagina: number,
    limite: number,
  ): Promise<{ datos: EjecucionScraping[]; total: number }>;
}
