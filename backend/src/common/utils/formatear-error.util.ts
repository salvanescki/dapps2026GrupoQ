/**
 * Serializa de forma segura un valor de error `unknown` en una representación
 * textual legible para diagnóstico, evitando `'[object Object]'` y excepciones
 * secundarias ante objetos estructurados o referencias circulares.
 */
export function formatearValorError(
  valor: unknown,
  fallback = 'Error desconocido',
): string {
  if (valor === null || valor === undefined) {
    return fallback;
  }

  if (typeof valor === 'string') {
    return valor;
  }

  if (valor instanceof Error) {
    return valor.message;
  }

  if (
    typeof valor === 'number' ||
    typeof valor === 'boolean' ||
    typeof valor === 'bigint'
  ) {
    return `${valor}`;
  }

  if (typeof valor === 'symbol') {
    return valor.description ?? fallback;
  }

  if (typeof valor === 'function') {
    return valor.name || fallback;
  }

  try {
    return JSON.stringify(valor) ?? fallback;
  } catch {
    return fallback;
  }
}
