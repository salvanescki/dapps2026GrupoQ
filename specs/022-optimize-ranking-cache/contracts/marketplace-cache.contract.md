# Contract: MarketplaceCacheService (Redis L1 Cache & Single-Flight Lock)

**Componente**: `MarketplaceCacheService`  
**Ubicación**: `backend/src/services/marketplace-cache.service.ts`  
**Superclase**: `BaseRedisCacheService`  

---

## 1. Contrato de la API Pública Existente (Inmutable)

Para preservar la compatibilidad estricta con los tests unitarios e integraciones existentes, se mantienen inalteradas las siguientes firmas:

```typescript
export class MarketplaceCacheService extends BaseRedisCacheService {
  /**
   * Guarda los datos de ranking bajo la clave marketplace:ranking:{clave}.
   * @param clave Identificador de la categoría (ej: 'TODOS', 'Delantero').
   * @param datos Datos a serializar en JSON (ElementoRankingBase[]).
   * @param ttlSegundos Tiempo de vida en segundos (por defecto 300 = 5 minutos).
   */
  public async guardarRanking(
    clave: string,
    datos: any,
    ttlSegundos: number = 300,
  ): Promise<void>;

  /**
   * Obtiene los datos del ranking deserializados desde marketplace:ranking:{clave}.
   * Retorna null en cache miss o fallo de Redis (degradación controlada).
   */
  public async obtenerRanking<T>(clave: string): Promise<T | null>;

  /**
   * Invalida todas las claves de ranking utilizando eliminarPorPatron('marketplace:ranking:*').
   * Utiliza KEYS + DEL en Redis, asegurando retrocompatibilidad con los tests.
   */
  public async invalidarRanking(): Promise<void>;
}
```

---

## 2. Contrato de Concurrencia y Single-Flight Lock

Se incorporan métodos para exclusión mutua distribuida y protección contra Cache Stampede:

```typescript
export class MarketplaceCacheService extends BaseRedisCacheService {
  /**
   * Intenta adquirir un lock atómico de recálculo en Redis usando SET key token NX PX ttlMs.
   * Clave generada: marketplace:ranking-lock:{clave}.
   * @param clave Categoría o posición (ej: 'TODOS', 'Delantero').
   * @param ttlMs Tiempo de vida en milisegundos (por defecto 3000 ms).
   * @returns Token aleatorio único (string) si el lock fue adquirido, o null si ya estaba ocupado o Redis falló.
   */
  public async adquirirLockRanking(
    clave: string,
    ttlMs: number = 3000,
  ): Promise<string | null>;

  /**
   * Libera de forma segura el lock en Redis solo si el valor coincide con el token recibido.
   * Utiliza borrado seguro garantizando que nunca arroja excepción al invocador.
   * @param clave Categoría o posición.
   * @param token Token único retornado en la adquisición.
   */
  public async liberarLockRanking(
    clave: string,
    token: string,
  ): Promise<void>;

  /**
   * Realiza polling corto sobre la caché de ranking esperando que otra solicitud termine de poblarla.
   * Reintenta cada intervaloMs (por defecto 50 ms) hasta un máximo de maxEsperaMs (por defecto 1500 ms).
   * @param clave Categoría o posición.
   * @param maxEsperaMs Tiempo máximo de espera en milisegundos.
   * @param intervaloMs Intervalo de pausa entre reintentos.
   * @returns Datos deserializados si aparecieron en caché, o null si expiró el tiempo de espera.
   */
  public async esperarRanking<T>(
    clave: string,
    maxEsperaMs: number = 1500,
    intervaloMs: number = 50,
  ): Promise<T | null>;

  /**
   * Orquestador de lectura y cómputo con protección anti-estampida:
   * 1. Consulta la caché. Si hay hit, retorna el dato.
   * 2. Si hay miss, intenta adquirir lock atómico.
   * 3. Si adquiere el lock: evalúa caché de nuevo, invoca calcularFn(), persiste resultado y libera lock en finally.
   * 4. Si no adquiere el lock: espera activamente a que aparezca en caché. Si expira o falla, ejecuta calcularFn() como fallback.
   */
  public async obtenerOCalcularRanking<T>(
    clave: string,
    calcularFn: () => Promise<T>,
    ttlSegundos?: number,
  ): Promise<T>;
}
```

---

## 3. Garantías de Resiliencia y Stateless

1. **Liberación en Finally**: El lock siempre se libera en el bloque `finally` del proceso que lo adquirió.
2. **Degradación Controlada**: Si `redisClient` es nulo o falla la conexión, la adquisición retorna `null` y `obtenerOCalcularRanking` invoca directamente `calcularFn()`, asegurando que el backend nunca arroje un error 500 por incidentes de caché.
3. **Backend Stateless**: Ningún estado de bloqueo, promesa compartida o semáforo se almacena en memoria de Node.js. Toda la sincronización se delega en Redis mediante claves efímeras con TTL.
