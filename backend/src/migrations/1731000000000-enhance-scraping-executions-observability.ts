import { MigrationInterface, QueryRunner } from 'typeorm';

export class EnhanceScrapingExecutionsObservability1731000000000
  implements MigrationInterface
{
  name = 'EnhanceScrapingExecutionsObservability1731000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        ALTER COLUMN estado TYPE VARCHAR(30),
        ALTER COLUMN estado SET DEFAULT 'en_progreso',
        ALTER COLUMN estado SET NOT NULL;
    `);

    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        DROP CONSTRAINT IF EXISTS chk_ejecuciones_scraping_estado;
    `);

    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        ADD CONSTRAINT chk_ejecuciones_scraping_estado
        CHECK (estado IN ('en_progreso', 'exitoso', 'parcial', 'fallido', 'recuperada_atasco'));
    `);

    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        ADD COLUMN IF NOT EXISTS disparador VARCHAR(20) NOT NULL DEFAULT 'manual';
    `);

    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        DROP CONSTRAINT IF EXISTS chk_ejecuciones_scraping_disparador;
    `);

    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        ADD CONSTRAINT chk_ejecuciones_scraping_disparador
        CHECK (disparador IN ('programado', 'manual', 'independiente'));
    `);

    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        ADD COLUMN IF NOT EXISTS ultimo_latido TIMESTAMPTZ;
    `);

    await queryRunner.query(`
      UPDATE ejecuciones_scraping
      SET ultimo_latido = COALESCE(fin, inicio, NOW())
      WHERE ultimo_latido IS NULL;
    `);

    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        ALTER COLUMN ultimo_latido SET DEFAULT NOW(),
        ALTER COLUMN ultimo_latido SET NOT NULL;
    `);

    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        ADD COLUMN IF NOT EXISTS resumen_ligas JSONB NOT NULL DEFAULT '[]'::jsonb;
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_ejecuciones_disparador_inicio
        ON ejecuciones_scraping (disparador, inicio DESC);
    `);

    await queryRunner.query(`
      WITH duplicadas AS (
        SELECT id
        FROM (
          SELECT id, ROW_NUMBER() OVER (ORDER BY inicio DESC, id DESC) AS rn
          FROM ejecuciones_scraping
          WHERE estado = 'en_progreso'
        ) ranked
        WHERE rn > 1
      )
      UPDATE ejecuciones_scraping e
      SET
        estado = 'recuperada_atasco',
        fin = COALESCE(e.fin, GREATEST(e.inicio, NOW())),
        ultimo_latido = GREATEST(e.inicio, COALESCE(e.ultimo_latido, e.inicio))
      FROM duplicadas d
      WHERE e.id = d.id;
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_ejecuciones_scraping_en_progreso
        ON ejecuciones_scraping ((1))
        WHERE estado = 'en_progreso';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS uq_ejecuciones_scraping_en_progreso;
    `);

    await queryRunner.query(`
      DROP INDEX IF EXISTS idx_ejecuciones_disparador_inicio;
    `);

    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        DROP CONSTRAINT IF EXISTS chk_ejecuciones_scraping_disparador;
    `);

    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        DROP CONSTRAINT IF EXISTS chk_ejecuciones_scraping_estado;
    `);

    await queryRunner.query(`
      UPDATE ejecuciones_scraping
      SET estado = 'fallido'
      WHERE estado IN ('parcial', 'recuperada_atasco');
    `);

    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        DROP COLUMN IF EXISTS resumen_ligas,
        DROP COLUMN IF EXISTS ultimo_latido,
        DROP COLUMN IF EXISTS disparador;
    `);

    await queryRunner.query(`
      ALTER TABLE ejecuciones_scraping
        ALTER COLUMN estado TYPE VARCHAR(20),
        ALTER COLUMN estado SET DEFAULT 'en_progreso',
        ALTER COLUMN estado SET NOT NULL;
    `);
  }
}
