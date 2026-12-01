import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { MarketplaceMetricsCard } from '../../../src/components/admin/observability/MarketplaceMetricsCard';
import { MetricaDeMarketplace } from '../../../src/types/observability.types';

class MockResizeObserver {
  private callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }
  observe(target: Element) {
    this.callback(
      [
        {
          target,
          contentRect: {
            width: 500,
            height: 300,
            top: 0,
            left: 0,
            bottom: 300,
            right: 500,
            x: 0,
            y: 0,
            toJSON: () => {},
          },
        } as unknown as ResizeObserverEntry,
      ],
      this as unknown as ResizeObserver
    );
  }
  unobserve() {}
  disconnect() {}
}

describe('MarketplaceMetricsCard — Limpieza de Transacciones y exclusión Venta (primario) (US3 & US4)', () => {
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
  });

  it('muestra únicamente la etiqueta y total consolidado en Transacciones sin <small> ni desglose secundario por mercado', () => {
    const marketplace: MetricaDeMarketplace = {
      ordenesTotales: 35,
      ordenesDesglose: [
        { tipo: 'compra', mercado: 'primario', estado: 'completada', cantidad: 12 },
        { tipo: 'compra', mercado: 'secundario', estado: 'completada', cantidad: 8 },
        { tipo: 'venta', mercado: 'secundario', estado: 'creada', cantidad: 15 },
      ],
      transaccionesTotales: 18,
      transaccionesDesglose: [
        { mercado: 'primario', estrategiaVersion: 'GLOBAL_v1', cantidad: 10 },
        { mercado: 'secundario', estrategiaVersion: 'GLOBAL_v1', cantidad: 8 },
      ],
      volumenCentavosTotal: 250000,
      volumenMonetarioFormateado: '$ 2.500,00',
      ordenesVentaActivas: 7,
      rechazosSlippage: 2,
      latenciaLiquidacionPromedioSegundos: 0.125,
    };

    const { container } = render(<MarketplaceMetricsCard marketplace={marketplace} />);

    // Ningún elemento <small> ni textos de desglose secundario bajo Transacciones
    expect(container.querySelectorAll('small')).toHaveLength(0);
    expect(screen.queryByText(/primario:\s*10/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/secundario:\s*8/i)).not.toBeInTheDocument();

    // Preserva el valor consolidado y todos los demás indicadores
    expect(screen.getByText('Transacciones')).toBeInTheDocument();
    expect(screen.getByText('18')).toBeInTheDocument();
    expect(screen.getByText('Volumen Total')).toBeInTheDocument();
    expect(screen.getByText('$ 2.500,00')).toBeInTheDocument();
    expect(screen.getByText('Órdenes Venta Activas')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('Rechazos Slippage')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('Latencia Liquidación')).toBeInTheDocument();
    expect(screen.getByText('0.1250 s')).toBeInTheDocument();
  });

  it('muestra 0 en Transacciones sin <small> cuando no hay transacciones registradas', () => {
    const { container } = render(<MarketplaceMetricsCard marketplace={null} />);

    expect(container.querySelectorAll('small')).toHaveLength(0);
    expect(screen.getByText('Transacciones')).toBeInTheDocument();
    expect(screen.getByText('No hay órdenes registradas en el período')).toBeInTheDocument();
  });

  it('excluye Venta (primario) aunque se pase por prop y mantiene coherente el total del encabezado del gráfico', () => {
    const marketplaceConResidual: MetricaDeMarketplace = {
      ordenesTotales: 29,
      ordenesDesglose: [
        { tipo: 'compra', mercado: 'primario', estado: 'completada', cantidad: 10 },
        { tipo: 'venta', mercado: 'primario', estado: 'creada', cantidad: 14 },
        { tipo: 'venta', mercado: 'secundario', estado: 'creada', cantidad: 5 },
      ],
      transaccionesTotales: 4,
      transaccionesDesglose: [],
      volumenCentavosTotal: 50000,
      volumenMonetarioFormateado: '$ 500,00',
      ordenesVentaActivas: 2,
      rechazosSlippage: 0,
      latenciaLiquidacionPromedioSegundos: 0.05,
    };

    const { container } = render(
      <MarketplaceMetricsCard marketplace={marketplaceConResidual} />
    );

    expect(container.textContent).not.toMatch(/Venta\s*\(primario\)/i);
    expect(
      screen.getByText('Distribución de Órdenes Creadas (15 totales)')
    ).toBeInTheDocument();
  });

  it('renderiza estado vacío cuando solo llegan registros inválidos de venta/primario', () => {
    const marketplaceSoloInvalido: MetricaDeMarketplace = {
      ordenesTotales: 3,
      ordenesDesglose: [
        { tipo: 'venta', mercado: 'primario', estado: 'creada', cantidad: 3 },
      ],
      transaccionesTotales: 0,
      transaccionesDesglose: [],
      volumenCentavosTotal: 0,
      volumenMonetarioFormateado: '$ 0,00',
      ordenesVentaActivas: 0,
      rechazosSlippage: 0,
      latenciaLiquidacionPromedioSegundos: 0,
    };

    render(<MarketplaceMetricsCard marketplace={marketplaceSoloInvalido} />);

    expect(
      screen.getByText('Distribución de Órdenes Creadas (0 totales)')
    ).toBeInTheDocument();
    expect(screen.getByText('No hay órdenes registradas en el período')).toBeInTheDocument();
  });
});
