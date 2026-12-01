import type { RolUsuario } from '../types/auth.types';
import type { NavItem } from '../types/ui.types';

export function construirItemsNavegacion(rol?: RolUsuario): NavItem[] {
  const items: NavItem[] = [
    {
      label: 'Inicio',
      to: '/',
      id: 'nav-dashboard',
    },
    {
      label: 'Marketplace',
      to: '/marketplace',
      id: 'nav-marketplace',
    },
    {
      label: 'Catálogo de Jugadores',
      to: '/players',
      id: 'nav-players-catalog',
    },
    {
      label: 'Portfolio',
      to: '/portfolio',
      id: 'nav-portfolio',
    },
    {
      label: 'Equipo de la Semana',
      to: '/team-of-the-week',
      id: 'nav-team-of-the-week',
    },
  ];

  if (rol === 'ADMIN') {
    items.push(
      {
        label: 'Gobernanza',
        to: '/admin',
        id: 'nav-admin',
      },
      {
        label: 'Observabilidad',
        to: '/admin/observability',
        id: 'nav-observability',
      },
    );
  }

  return items;
}

export function esRutaActiva(pathname: string, itemTo: string): boolean {
  if (itemTo === '/') {
    return pathname === '/';
  }
  return pathname === itemTo || pathname.startsWith(`${itemTo}/`);
}

export function obtenerRutaActivaMasEspecifica(
  pathname: string,
  items: NavItem[],
): string | null {
  let rutaMasEspecifica: string | null = null;
  for (const item of items) {
    if (
      esRutaActiva(pathname, item.to) &&
      (rutaMasEspecifica === null || item.to.length > rutaMasEspecifica.length)
    ) {
      rutaMasEspecifica = item.to;
    }
  }
  return rutaMasEspecifica;
}
