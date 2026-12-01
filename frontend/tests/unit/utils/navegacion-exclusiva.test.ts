import { describe, it, expect } from 'vitest';
import {
  construirItemsNavegacion,
  esRutaActiva,
  obtenerRutaActivaMasEspecifica,
} from '../../../src/utils/navegacion';

describe('navegacion — obtenerRutaActivaMasEspecifica (US2)', () => {
  const itemsAdmin = construirItemsNavegacion('ADMIN');

  it('selecciona exclusivamente /admin/observability y nunca /admin cuando pathname es /admin/observability', () => {
    expect(obtenerRutaActivaMasEspecifica('/admin/observability', itemsAdmin)).toBe(
      '/admin/observability'
    );
  });

  it('selecciona /admin cuando pathname es /admin', () => {
    expect(obtenerRutaActivaMasEspecifica('/admin', itemsAdmin)).toBe('/admin');
  });

  it('selecciona /team-of-the-week para subrutas como /team-of-the-week/2026/45', () => {
    expect(obtenerRutaActivaMasEspecifica('/team-of-the-week/2026/45', itemsAdmin)).toBe(
      '/team-of-the-week'
    );
  });

  it('selecciona / cuando pathname es exactamente /', () => {
    expect(obtenerRutaActivaMasEspecifica('/', itemsAdmin)).toBe('/');
  });

  it('retorna null cuando ningún ítem coincide con el pathname', () => {
    expect(obtenerRutaActivaMasEspecifica('/ruta-inexistente', itemsAdmin)).toBeNull();
  });

  it('preserva retrocompatibilidad intacta de esRutaActiva()', () => {
    expect(esRutaActiva('/', '/')).toBe(true);
    expect(esRutaActiva('/marketplace', '/')).toBe(false);
    expect(esRutaActiva('/marketplace/detalle', '/marketplace')).toBe(true);
    expect(esRutaActiva('/team-of-the-week/2026/45', '/team-of-the-week')).toBe(true);
  });
});
