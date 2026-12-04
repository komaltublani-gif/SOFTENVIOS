import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import { EntregaNacex, Envio, Pedido, RolUsuario } from '../types/pedido';
import {
  MAX_ESCRITURAS_LOTE,
  OperacionEscrituraLote,
  calcularPlanEliminacionEnvios,
  construirPayloadsRegistroEliminacion,
  simularLoteEliminacion,
} from './eliminarEnviosPlan';
import { prebuscarEntregasNacexPorEnvios } from './sincronizacion';

export * from './eliminarEnviosPlan';

export interface ProgresoEliminacionEnvios {
  eliminados: number;
  total: number;
  loteActual: number;
  totalLotes: number;
}

export interface FalloEliminacionEnvios {
  envioIds: number[];
  motivo: string;
}

export interface ResultadoEliminacionMasivaEnvios {
  eliminadosIds: number[];
  omitidosIds: number[];
  fallidos: FalloEliminacionEnvios[];
  fallidosIds: number[];
  detenido: boolean;
  registroIds: string[];
  errorAuditoria?: string;
}

export interface SolicitudEliminacionMasiva {
  envioIdsSeleccionados: number[];
  incluirEntregados: boolean;
  copiaDescargada: boolean;
  rol: RolUsuario | undefined | null;
  nombreUsuario: string;
  uidUsuario: string;
  debeDetener?: () => boolean;
  onProgreso?: (progreso: ProgresoEliminacionEnvios) => void;
}

function traducirErrorEliminacionFirestore(error: unknown): string {
  const codigo =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code).toLowerCase()
      : '';

  switch (codigo) {
    case 'permission-denied':
      return 'Permisos insuficientes en Firestore (solo un administrador activo puede eliminar envíos o modificar entregas).';
    case 'unavailable':
    case 'deadline-exceeded':
      return 'Sin conexión o tiempo de espera agotado con Firestore al ejecutar el lote.';
    case 'aborted':
      return 'Conflicto de escritura simultánea en Firestore.';
    default:
      return error instanceof Error && error.message
        ? error.message
        : 'Error desconocido al ejecutar el lote de eliminación.';
  }
}

async function leerDocsPorIdsEnChunks<T>(
  coleccionNombre: string,
  ids: Array<number | string>,
  mapper: (id: string, data: Record<string, unknown>) => T
): Promise<T[]> {
  const resultados: T[] = [];
  const unicos = Array.from(new Set(ids.map((id) => String(id))));
  const CONCURRENCIA = 25;

  for (let i = 0; i < unicos.length; i += CONCURRENCIA) {
    const trozo = unicos.slice(i, i + CONCURRENCIA);
    const snaps = await Promise.all(
      trozo.map((id) => getDoc(doc(db, coleccionNombre, id)))
    );
    for (const s of snaps) {
      if (s.exists()) {
        resultados.push(mapper(s.id, s.data() as Record<string, unknown>));
      }
    }
  }
  return resultados;
}

async function cargarEstadoFrescoParaEliminacion(
  envioIdsSeleccionados: number[]
): Promise<{
  enviosIniciales: Envio[];
  pedidosIniciales: Pedido[];
  ticketsExistentesIds: Set<number>;
  entregasNacexIniciales: EntregaNacex[];
}> {
  // Leer todos los envíos para descubrir cualquier envío superviviente que comparta pedido
  const enviosSnap = await getDocs(collection(db, 'envios'));
  const enviosMap = new Map<number, Envio>();
  for (const s of enviosSnap.docs) {
    const env = s.data() as Envio;
    enviosMap.set(env.id, env);
  }

  const pedidosIdsNecesarios = new Set<number>();
  const seleccionadosSet = new Set(envioIdsSeleccionados);

  for (const eid of seleccionadosSet) {
    const env = enviosMap.get(eid);
    if (!env) continue;
    for (const b of env.bultos || []) {
      if (b.pedidoId > 0) pedidosIdsNecesarios.add(b.pedidoId);
    }
  }

  // También incluir otros envíos que compartan alguno de esos pedidos, y sus pedidos
  const enviosRelevantes = new Map<number, Envio>();
  for (const env of enviosMap.values()) {
    const esSeleccionado = seleccionadosSet.has(env.id);
    const compartePedido = (env.bultos || []).some((b) => pedidosIdsNecesarios.has(b.pedidoId));
    if (esSeleccionado || compartePedido) {
      enviosRelevantes.set(env.id, env);
      for (const b of env.bultos || []) {
        if (b.pedidoId > 0) pedidosIdsNecesarios.add(b.pedidoId);
      }
    }
  }

  // Leer también pedidos que tengan imputaciones de alguno de los envíos seleccionados
  if (pedidosIdsNecesarios.size > 0 || enviosSnap.docs.length > 0) {
    const pedidosLista = await leerDocsPorIdsEnChunks<Pedido>(
      'pedidos',
      Array.from(pedidosIdsNecesarios),
      (_id, data) => data as unknown as Pedido
    );

    // Verificar si algún envío relevante tenía pedidos extra no cargados en la primera pasada
    const faltantesPedidosIds = new Set<number>();
    for (const env of enviosRelevantes.values()) {
      for (const b of env.bultos || []) {
        if (b.pedidoId > 0 && !pedidosIdsNecesarios.has(b.pedidoId)) {
          faltantesPedidosIds.add(b.pedidoId);
        }
      }
    }
    if (faltantesPedidosIds.size > 0) {
      const extraPedidos = await leerDocsPorIdsEnChunks<Pedido>(
        'pedidos',
        Array.from(faltantesPedidosIds),
        (_id, data) => data as unknown as Pedido
      );
      pedidosLista.push(...extraPedidos);
    }

    // Comprobar tickets existentes solo de los envíos seleccionados
    const ticketsSnapDocs = await leerDocsPorIdsEnChunks<number>(
      'ticketsEnvio',
      envioIdsSeleccionados,
      (id) => Number(id)
    );
    const ticketsExistentesIds = new Set<number>(
      ticketsSnapDocs.filter((n) => Number.isInteger(n) && n > 0)
    );

    const todosEnviosRelevantesIds = Array.from(enviosRelevantes.keys());
    const entregasNacexIniciales =
      todosEnviosRelevantesIds.length > 0
        ? await prebuscarEntregasNacexPorEnvios(todosEnviosRelevantesIds)
        : [];

    // También asegurar que los envios en estado Enviado tengan en cuenta entregas por in-query
    return {
      enviosIniciales: Array.from(enviosRelevantes.values()),
      pedidosIniciales: pedidosLista,
      ticketsExistentesIds,
      entregasNacexIniciales,
    };
  }

  return {
    enviosIniciales: [],
    pedidosIniciales: [],
    ticketsExistentesIds: new Set(),
    entregasNacexIniciales: [],
  };
}

function aplicarOperacionEnBatch(
  batch: ReturnType<typeof writeBatch>,
  op: OperacionEscrituraLote
): void {
  const ref = doc(db, op.coleccion, op.docId);
  if (op.tipo === 'set' && op.data) {
    batch.set(ref, op.data);
  } else if (op.tipo === 'update' && op.data) {
    batch.update(ref, op.data);
  } else if (op.tipo === 'delete') {
    batch.delete(ref);
  }
}

async function guardarRegistroEliminacion(params: {
  usuario: string;
  uid: string;
  envioIds: number[];
  incluyeEntregados: boolean;
  copiaDescargada: boolean;
  omitidos: number;
  fallidos: number;
}): Promise<string[]> {
  const payloads = construirPayloadsRegistroEliminacion(params);
  const creadosIds: string[] = [];

  for (const p of payloads) {
    const ref = doc(collection(db, 'registroEliminaciones'));
    await setDoc(ref, {
      ...p,
      fecha: serverTimestamp(),
    });
    creadosIds.push(ref.id);
  }

  return creadosIds;
}

/**
 * Ejecuta la eliminación masiva de envíos en lotes atómicos secuenciales (<= 450 operaciones/lote),
 * soporta detención limpia tras el lote activo y registra auditoría inmutable en `registroEliminaciones`.
 */
export async function ejecutarEliminacionMasivaEnvios(
  solicitud: SolicitudEliminacionMasiva
): Promise<ResultadoEliminacionMasivaEnvios> {
  if (solicitud.rol !== 'admin') {
    throw new Error('Solo un administrador puede eliminar envíos.');
  }

  const uidFinal = (solicitud.uidUsuario || auth.currentUser?.uid || '').trim();
  if (!uidFinal) {
    throw new Error('No se pudo identificar el usuario administrador autenticado.');
  }

  const nombreFinal =
    (solicitud.nombreUsuario || 'Administrador').trim().slice(0, 120) || 'Administrador';

  const estadoFresco = await cargarEstadoFrescoParaEliminacion(
    solicitud.envioIdsSeleccionados
  );

  // Obtener también pedidos que referencien alguno de los envíos eliminados en sus líneas/imputaciones
  // (por si un envío estaba dañado sin bultos pero con referencia en el pedido)
  const pedidosIdsCargados = new Set(estadoFresco.pedidosIniciales.map((p) => p.id));
  const extraSnap = await getDocs(collection(db, 'pedidos')).catch(() => null);
  if (extraSnap) {
    const selSet = new Set(solicitud.envioIdsSeleccionados);
    for (const d of extraSnap.docs) {
      const ped = d.data() as Pedido;
      if (pedidosIdsCargados.has(ped.id)) continue;
      const toca =
        (ped.lineas || []).some((l) => l.envioId && selSet.has(l.envioId)) ||
        (ped.imputacionesEnvio || []).some((imp) => selSet.has(imp.envioId));
      if (toca) {
        estadoFresco.pedidosIniciales.push(ped);
        pedidosIdsCargados.add(ped.id);
      }
    }
  }

  const ahoraTs = Timestamp.now();
  const planInicial = calcularPlanEliminacionEnvios({
    envioIdsSeleccionados: solicitud.envioIdsSeleccionados,
    incluirEntregados: solicitud.incluirEntregados,
    rol: solicitud.rol,
    nombreUsuario: nombreFinal,
    enviosIniciales: estadoFresco.enviosIniciales,
    pedidosIniciales: estadoFresco.pedidosIniciales,
    ticketsExistentesIds: estadoFresco.ticketsExistentesIds,
    entregasNacexIniciales: estadoFresco.entregasNacexIniciales,
    maxWritesPerBatch: MAX_ESCRITURAS_LOTE,
    ahoraFecha: ahoraTs,
  });

  const totalObjetivo = planInicial.enviosAEliminarIds.length;
  const totalLotesEst = Math.max(1, planInicial.lotes.length);

  if (totalObjetivo === 0) {
    let registroIds: string[] = [];
    let errorAuditoria: string | undefined;
    if (planInicial.omitidosIds.length > 0) {
      try {
        registroIds = await guardarRegistroEliminacion({
          usuario: nombreFinal,
          uid: uidFinal,
          envioIds: [],
          incluyeEntregados: solicitud.incluirEntregados,
          copiaDescargada: solicitud.copiaDescargada,
          omitidos: planInicial.omitidosIds.length,
          fallidos: 0,
        });
      } catch (err) {
        errorAuditoria = traducirErrorEliminacionFirestore(err);
      }
    }

    return {
      eliminadosIds: [],
      omitidosIds: planInicial.omitidosIds,
      fallidos: [],
      fallidosIds: [],
      detenido: false,
      registroIds,
      errorAuditoria,
    };
  }

  const eliminadosIds: number[] = [];
  const fallidos: FalloEliminacionEnvios[] = [];
  const fallidosIdsSet = new Set<number>();
  let detenido = false;

  // Ejecutar secuencialmente lote a lote; si un lote falla, recalcular el plan restante
  // con los envíos fallidos conservados como vivos para mantener coherencia de pedidos y resumenPedidos.
  let idsPendientes = [...planInicial.enviosAEliminarIds];
  let enviosVivos = estadoFresco.enviosIniciales;
  let pedidosVivos = estadoFresco.pedidosIniciales;
  let ticketsVivos = estadoFresco.ticketsExistentesIds;
  let entregasVivas = estadoFresco.entregasNacexIniciales;
  let loteNumero = 0;

  while (idsPendientes.length > 0) {
    if (solicitud.debeDetener && solicitud.debeDetener()) {
      detenido = true;
      break;
    }

    const subPlan = calcularPlanEliminacionEnvios({
      envioIdsSeleccionados: idsPendientes,
      incluirEntregados: solicitud.incluirEntregados,
      rol: solicitud.rol,
      nombreUsuario: nombreFinal,
      enviosIniciales: enviosVivos,
      pedidosIniciales: pedidosVivos,
      ticketsExistentesIds: ticketsVivos,
      entregasNacexIniciales: entregasVivas,
      maxWritesPerBatch: MAX_ESCRITURAS_LOTE,
      ahoraFecha: ahoraTs,
    });

    if (subPlan.lotes.length === 0) break;

    const lote = subPlan.lotes[0];
    // Si 1 envío tuvo que dividirse en lotes auxiliares sin envioIds, incluirlos secuencialmente junto a él
    const lotesGrupo = [lote];
    for (let j = 1; j < subPlan.lotes.length; j++) {
      if (subPlan.lotes[j].envioIds.length === 0) {
        lotesGrupo.push(subPlan.lotes[j]);
      } else {
        break;
      }
    }

    loteNumero++;

    solicitud.onProgreso?.({
      eliminados: eliminadosIds.length,
      total: totalObjetivo,
      loteActual: loteNumero,
      totalLotes: Math.max(loteNumero, totalLotesEst),
    });

    try {
      for (const subLote of lotesGrupo) {
        const batch = writeBatch(db);
        for (const op of subLote.operaciones) {
          aplicarOperacionEnBatch(batch, op);
        }
        await batch.commit();
      }

      eliminadosIds.push(...lote.envioIds);

      const sim = simularLoteEliminacion(
        enviosVivos.filter((e) => lote.envioIds.includes(e.id)),
        {
          enviosVivosMap: new Map(enviosVivos.map((e) => [e.id, e])),
          pedidosVivosMap: new Map(pedidosVivos.map((p) => [p.id, p])),
          ticketsVivosSet: ticketsVivos,
          entregasVivosMap: new Map(entregasVivas.map((ent) => [ent.id, ent])),
        },
        nombreFinal,
        ahoraTs
      );
      enviosVivos = Array.from(sim.siguienteEstado.enviosVivosMap.values());
      pedidosVivos = Array.from(sim.siguienteEstado.pedidosVivosMap.values());
      ticketsVivos = sim.siguienteEstado.ticketsVivosSet;
      entregasVivas = Array.from(sim.siguienteEstado.entregasVivosMap.values());

      const ejecutadosSet = new Set(lote.envioIds);
      idsPendientes = idsPendientes.filter((id) => !ejecutadosSet.has(id));
    } catch (error) {
      const motivo = traducirErrorEliminacionFirestore(error);
      if (lote.envioIds.length > 0) {
        fallidos.push({
          envioIds: [...lote.envioIds],
          motivo,
        });
        for (const eid of lote.envioIds) {
          fallidosIdsSet.add(eid);
        }
        const fallidosLoteSet = new Set(lote.envioIds);
        idsPendientes = idsPendientes.filter((id) => !fallidosLoteSet.has(id));
      } else {
        break;
      }
    }

    solicitud.onProgreso?.({
      eliminados: eliminadosIds.length,
      total: totalObjetivo,
      loteActual: loteNumero,
      totalLotes: Math.max(loteNumero, totalLotesEst),
    });

    if (solicitud.debeDetener && solicitud.debeDetener() && idsPendientes.length > 0) {
      detenido = true;
      break;
    }
  }

  let registroIds: string[] = [];
  let errorAuditoria: string | undefined;

  if (eliminadosIds.length > 0 || fallidosIdsSet.size > 0) {
    try {
      registroIds = await guardarRegistroEliminacion({
        usuario: nombreFinal,
        uid: uidFinal,
        envioIds: eliminadosIds,
        incluyeEntregados: solicitud.incluirEntregados,
        copiaDescargada: solicitud.copiaDescargada,
        omitidos: planInicial.omitidosIds.length,
        fallidos: fallidosIdsSet.size,
      });
    } catch (error) {
      errorAuditoria = traducirErrorEliminacionFirestore(error);
    }
  }

  return {
    eliminadosIds,
    omitidosIds: planInicial.omitidosIds,
    fallidos,
    fallidosIds: Array.from(fallidosIdsSet),
    detenido,
    registroIds,
    errorAuditoria,
  };
}
