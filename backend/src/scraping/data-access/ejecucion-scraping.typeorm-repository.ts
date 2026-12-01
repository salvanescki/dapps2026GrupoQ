import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import {
  DisparadorEjecucion,
  EjecucionScraping,
  ESTADOS_EJECUCION_VALIDOS,
  EstadoEjecucion,
} from '../domain/ejecucion-scraping.entity';
import { IEjecucionScrapingRepository } from '../domain/ejecucion-scraping.repository.interface';
import { EjecucionScrapingOrmEntity } from './ejecucion-scraping.orm-entity';
import { EjecucionScrapingMapper } from './ejecucion-scraping.mapper';

@Injectable()
export class EjecucionScrapingTypeOrmRepository
  implements IEjecucionScrapingRepository
{
  constructor(
    @InjectRepository(EjecucionScrapingOrmEntity)
    private readonly ormRepository: Repository<EjecucionScrapingOrmEntity>,
  ) {}

  async guardar(ejecucion: EjecucionScraping): Promise<EjecucionScraping> {
    const ormEntity = EjecucionScrapingMapper.toOrm(ejecucion);
    if (!ormEntity) {
      throw new Error('No se pudo mapear la ejecución a entidad ORM');
    }
    const guardado = await this.ormRepository.save(ormEntity);
    return EjecucionScrapingMapper.toDomain(guardado)!;
  }

  async buscarPorId(id: string): Promise<EjecucionScraping | null> {
    const orm = await this.ormRepository.findOne({ where: { id } });
    return orm ? EjecucionScrapingMapper.toDomain(orm) : null;
  }

  async buscarUltima(): Promise<EjecucionScraping | null> {
    const orm = await this.ormRepository.findOne({
      where: {},
      order: { inicio: 'DESC' },
    });
    return orm ? EjecucionScrapingMapper.toDomain(orm) : null;
  }

  async buscarEnProgreso(): Promise<EjecucionScraping | null> {
    const orm = await this.ormRepository.findOne({
      where: { estado: 'en_progreso' },
      order: { inicio: 'DESC' },
    });
    return orm ? EjecucionScrapingMapper.toDomain(orm) : null;
  }

  async buscarTodasEnProgreso(): Promise<EjecucionScraping[]> {
    const orms = await this.ormRepository.find({
      where: { estado: 'en_progreso' },
      order: { inicio: 'DESC' },
    });
    return orms
      .map((o) => EjecucionScrapingMapper.toDomain(o))
      .filter((e): e is EjecucionScraping => e !== null);
  }

  async obtenerContadoresPorEstado(): Promise<Record<EstadoEjecucion, number>> {
    const contadores: Record<EstadoEjecucion, number> = {
      en_progreso: 0,
      exitoso: 0,
      parcial: 0,
      fallido: 0,
      recuperada_atasco: 0,
    };

    const filas = await this.ormRepository
      .createQueryBuilder('e')
      .select('e.estado', 'estado')
      .addSelect('COUNT(*)', 'total')
      .groupBy('e.estado')
      .getRawMany<{ estado: string; total: string }>();

    for (const fila of filas) {
      if (ESTADOS_EJECUCION_VALIDOS.includes(fila.estado as EstadoEjecucion)) {
        contadores[fila.estado as EstadoEjecucion] =
          Number.parseInt(fila.total, 10) || 0;
      }
    }

    return contadores;
  }

  async buscarUltimaPorDisparador(
    disparador: DisparadorEjecucion,
  ): Promise<EjecucionScraping | null> {
    const orm = await this.ormRepository.findOne({
      where: { disparador },
      order: { inicio: 'DESC' },
    });
    return orm ? EjecucionScrapingMapper.toDomain(orm) : null;
  }

  async buscarUltimaPorEstado(
    estado: EstadoEjecucion,
    disparador?: DisparadorEjecucion,
  ): Promise<EjecucionScraping | null> {
    const where = disparador ? { estado, disparador } : { estado };
    const orm = await this.ormRepository.findOne({
      where,
      order: { inicio: 'DESC' },
    });
    return orm ? EjecucionScrapingMapper.toDomain(orm) : null;
  }

  async listarRecientesFinalizadas(
    limite: number,
  ): Promise<EjecucionScraping[]> {
    const take = Math.max(1, limite);
    const orms = await this.ormRepository.find({
      where: { estado: Not('en_progreso') },
      order: { inicio: 'DESC' },
      take,
    });
    return orms
      .map((o) => EjecucionScrapingMapper.toDomain(o))
      .filter((e): e is EjecucionScraping => e !== null);
  }

  async listarPaginado(
    pagina: number,
    limite: number,
  ): Promise<{ datos: EjecucionScraping[]; total: number }> {
    const skip = (Math.max(1, pagina) - 1) * Math.max(1, limite);
    const take = Math.max(1, limite);

    const [orms, total] = await this.ormRepository.findAndCount({
      order: { inicio: 'DESC' },
      skip,
      take,
    });

    const datos = orms
      .map((o) => EjecucionScrapingMapper.toDomain(o))
      .filter((e): e is EjecucionScraping => e !== null);

    return { datos, total };
  }
}
