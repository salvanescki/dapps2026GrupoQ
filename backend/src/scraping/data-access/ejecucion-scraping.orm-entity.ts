import { Entity, PrimaryColumn, Column, Index } from 'typeorm';
import {
  DisparadorEjecucion,
  EstadoEjecucion,
  ErrorScrapingDetalle,
  ResumenLigaEjecucion,
} from '../domain/ejecucion-scraping.entity';

@Entity('ejecuciones_scraping')
@Index('idx_ejecuciones_disparador_inicio', ['disparador', 'inicio'])
export class EjecucionScrapingOrmEntity {
  @PrimaryColumn('uuid')
  id: string;

  @Index('idx_ejecuciones_inicio')
  @Column({ type: 'timestamptz' })
  inicio: Date;

  @Column({ type: 'timestamptz', nullable: true })
  fin: Date | null;

  @Column({ type: 'timestamptz', name: 'ultimo_latido', default: () => 'NOW()' })
  ultimoLatido: Date;

  @Column({ type: 'varchar', length: 20, default: 'manual' })
  disparador: DisparadorEjecucion;

  @Column({ type: 'integer', default: 0, name: 'jugadores_procesados' })
  jugadoresProcesados: number;

  @Column({ type: 'integer', default: 0 })
  errores: number;

  @Index('idx_ejecuciones_estado')
  @Column({ type: 'varchar', length: 30, default: 'en_progreso' })
  estado: EstadoEjecucion;

  @Column({
    type: 'jsonb',
    name: 'resumen_ligas',
    default: () => "'[]'::jsonb",
  })
  resumenLigas: ResumenLigaEjecucion[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  detalle: ErrorScrapingDetalle[];
}
