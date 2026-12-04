import { Envio } from '../types/pedido';

const STORAGE_COLA_NACEX_KEY = 'fotocine_nacex_envios_entregas_pendientes_v1';
const STORAGE_CACHE_NACEX_KEY = 'fotocine_nacex_envios_cache_v1';
const MAX_ENVIOS_CACHE = 50;

export interface EntregaOfflinePendiente {
  idCola?: string;
  envioId: number;
  docId: string;
  referencia: string;
  pedidoIds?: number[];
  esIncompleta?: boolean;
  fechaMs: number;
  usuario: string;
  uid: string;
  errorSync?: string;
}

export interface EnvioCacheNacex {
  docId: string;
  envio: Envio;
  guardadoEnMs: number;
}

export function generarIdColaEntrega(envioId: number, pedidoIds?: number[]): string {
  const ordenados = Array.isArray(pedidoIds)
    ? Array.from(new Set(pedidoIds.filter((x) => Number.isInteger(x) && x > 0))).sort(
        (a, b) => a - b
      )
    : [];
  return ordenados.length > 0 ? `${envioId}::${ordenados.join(',')}` : `${envioId}::all`;
}

export function cargarColaEntregasOffline(): EntregaOfflinePendiente[] {
  try {
    const raw = localStorage.getItem(STORAGE_COLA_NACEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is EntregaOfflinePendiente =>
          typeof item === 'object' &&
          item !== null &&
          typeof item.envioId === 'number' &&
          typeof item.docId === 'string' &&
          typeof item.fechaMs === 'number' &&
          typeof item.usuario === 'string'
      )
      .map((item) => ({
        ...item,
        idCola: item.idCola || generarIdColaEntrega(item.envioId, item.pedidoIds),
      }));
  } catch {
    return [];
  }
}

export function guardarColaEntregasOffline(cola: EntregaOfflinePendiente[]): void {
  try {
    if (cola.length === 0) {
      localStorage.removeItem(STORAGE_COLA_NACEX_KEY);
    } else {
      localStorage.setItem(STORAGE_COLA_NACEX_KEY, JSON.stringify(cola));
    }
  } catch {
    // Ignorar errores de almacenamiento (modo privado o cuota excedida)
  }
}

export function encolarEntregaOffline(
  nueva: EntregaOfflinePendiente
): EntregaOfflinePendiente[] {
  const actual = cargarColaEntregasOffline();
  const idColaNueva = nueva.idCola || generarIdColaEntrega(nueva.envioId, nueva.pedidoIds);
  const sinDuplicado = actual.filter((item) => {
    const idItem = item.idCola || generarIdColaEntrega(item.envioId, item.pedidoIds);
    return idItem !== idColaNueva;
  });
  const siguiente = [...sinDuplicado, { ...nueva, idCola: idColaNueva }];
  guardarColaEntregasOffline(siguiente);
  return siguiente;
}

export function eliminarDeColaOffline(
  envioId: number,
  idCola?: string
): EntregaOfflinePendiente[] {
  const actual = cargarColaEntregasOffline();
  const siguiente = idCola
    ? actual.filter((item) => (item.idCola || generarIdColaEntrega(item.envioId, item.pedidoIds)) !== idCola)
    : actual.filter((item) => item.envioId !== envioId);
  guardarColaEntregasOffline(siguiente);
  return siguiente;
}

function serializarTimestampParaCache(valor: unknown): unknown {
  if (
    typeof valor === 'object' &&
    valor !== null &&
    'toMillis' in valor &&
    typeof (valor as { toMillis?: () => number }).toMillis === 'function'
  ) {
    return {
      seconds: Math.floor((valor as { toMillis: () => number }).toMillis() / 1000),
    };
  }
  return valor;
}

/**
 * Guarda una copia mínima (solo ID, referencia, fecha, estado y bultos, sin datos internos)
 * para permitir consultar los envíos pendientes si se pierde la cobertura temporalmente.
 */
export function guardarListaEnviadosCacheNacex(
  items: Array<{ docId: string; envio: Envio }>
): void {
  try {
    const ahora = Date.now();
    const lista: EnvioCacheNacex[] = items.slice(0, MAX_ENVIOS_CACHE).map((item) => ({
      docId: item.docId,
      guardadoEnMs: ahora,
      envio: {
        id: item.envio.id,
        referencia: item.envio.referencia,
        fecha: item.envio.fecha,
        importe: 0,
        personaEnvio: String(item.envio.personaEnvio || '').trim().slice(0, 120),
        estado: item.envio.estado,
        bultos: (item.envio.bultos || []).map((b) => ({
          numeroBulto: b.numeroBulto,
          pedidoId: b.pedidoId,
          pedidoReferencia: b.pedidoReferencia,
          producto: b.producto,
          cantidad: b.cantidad,
          ...(b.lineaId ? { lineaId: b.lineaId } : {}),
          ...(typeof b.numeroBultoPedido === 'number'
            ? { numeroBultoPedido: b.numeroBultoPedido }
            : {}),
          ...(typeof b.totalBultosPedido === 'number'
            ? { totalBultosPedido: b.totalBultosPedido }
            : {}),
          ...(typeof b.personaEnvio === 'string' && b.personaEnvio.trim()
            ? { personaEnvio: b.personaEnvio.trim().slice(0, 120) }
            : {}),
          ...(typeof b.entregado === 'boolean' ? { entregado: b.entregado } : {}),
          ...(b.entregado === true && b.entregadoEn
            ? { entregadoEn: serializarTimestampParaCache(b.entregadoEn) }
            : {}),
        })),
        ...(Array.isArray(item.envio.resumenPedidos)
          ? {
              resumenPedidos: item.envio.resumenPedidos.map((r) => ({
                pedidoId: r.pedidoId,
                pedidoReferencia: r.pedidoReferencia,
                total: r.total,
                enEsteEnvio: r.enEsteEnvio,
                faltan: r.faltan,
                ...(typeof r.completo === 'boolean' ? { completo: r.completo } : {}),
                faltantes: Array.isArray(r.faltantes)
                  ? r.faltantes.map((f) => ({
                      producto: f.producto,
                      envioId: f.envioId ?? null,
                    }))
                  : [],
              })),
            }
          : {}),
        historialEstados: [],
        actualizadoEn: serializarTimestampParaCache(item.envio.actualizadoEn),
      },
    }));
    localStorage.setItem(STORAGE_CACHE_NACEX_KEY, JSON.stringify(lista));
  } catch {
    // Ignorar error de localStorage
  }
}

export function cargarListaEnviadosCacheNacex(): Array<{ docId: string; envio: Envio }> {
  try {
    const raw = localStorage.getItem(STORAGE_CACHE_NACEX_KEY);
    if (!raw) return [];
    const lista = JSON.parse(raw);
    if (!Array.isArray(lista)) return [];
    return lista
      .filter(
        (entry): entry is EnvioCacheNacex =>
          typeof entry === 'object' &&
          entry !== null &&
          typeof entry.docId === 'string' &&
          typeof entry.envio === 'object' &&
          entry.envio !== null &&
          entry.envio.estado === 'Enviado'
      )
      .map((entry) => ({ docId: entry.docId, envio: entry.envio }));
  } catch {
    return [];
  }
}

export function esErrorDeConexionFirestore(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return true;
  }

  const codigo =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code).toLowerCase()
      : '';

  if (
    codigo === 'unavailable' ||
    codigo === 'deadline-exceeded' ||
    codigo === 'aborted' ||
    codigo === 'failed-precondition'
  ) {
    return true;
  }

  const msg =
    error instanceof Error
      ? error.message.toLowerCase()
      : String(error || '').toLowerCase();

  return (
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('transport') ||
    msg.includes('timeout') ||
    msg.includes('unavailable')
  );
}
