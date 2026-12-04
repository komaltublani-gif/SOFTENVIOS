import { serverTimestamp } from 'firebase/firestore';
import {
  ESTADOS_ENVIO,
  EntregaNacex,
  Envio,
  EstadoEnvio,
  HistorialEstado,
  LineaPedido,
  Pedido,
  RolUsuario,
  TicketEnvio,
} from '../types/pedido';
import {
  construirOperacionesSyncEntregasNacex,
  construirResumenYEnriquecerEnvio,
  normalizarNumeracionLineasPedido,
  prepararActualizacionImputacionesPedido,
  sonBultosIguales,
  sonResumenesIguales,
} from './sincronizacionPure';

export const MAX_ESCRITURAS_LOTE = 450;
export const MAX_ENVIO_IDS_POR_REGISTRO = 1000;

export interface ResumenPreEliminacion {
  totalSeleccionados: number;
  conteoPorEstadoSeleccionados: Record<EstadoEnvio, number>;
  conteoPorEstadoAEliminar: Record<EstadoEnvio, number>;
  cantidadEntregadosSeleccionados: number;
  enviosAEliminar: Envio[];
  enviosOmitidos: Envio[];
  bultosLiberados: number;
  pedidosAfectadosIds: number[];
  pedidosRevertidosIds: number[];
  ticketsAEliminarCount: number;
  constanciasNacexAConservarCount: number;
  entregasNacexABorrarCount: number;
}

export interface OperacionEscrituraLote {
  coleccion: 'pedidos' | 'envios' | 'ticketsEnvio' | 'entregasNacex';
  docId: string;
  tipo: 'set' | 'update' | 'delete';
  data?: Record<string, unknown>;
}

export interface LotePlanEliminacion {
  indice: number;
  envioIds: number[];
  operaciones: OperacionEscrituraLote[];
  pedidosAfectadosIds: number[];
  pedidosRevertidosIds: number[];
  ticketsEliminadosIds: number[];
  entregasConservadasIds: string[];
  entregasEliminadasIds: string[];
}

export interface PlanEliminacionEnvios {
  enviosAEliminarIds: number[];
  omitidosIds: number[];
  lotes: LotePlanEliminacion[];
}

export interface EstadoPlanSnapshot {
  enviosVivosMap: Map<number, Envio>;
  pedidosVivosMap: Map<number, Pedido>;
  ticketsVivosSet: Set<number>;
  entregasVivosMap: Map<string, EntregaNacex>;
}

export interface ResultadoLoteSimulado {
  operaciones: OperacionEscrituraLote[];
  siguienteEstado: EstadoPlanSnapshot;
  pedidosAfectadosIds: number[];
  pedidosRevertidosIds: number[];
  ticketsEliminadosIds: number[];
  entregasConservadasIds: string[];
  entregasEliminadasIds: string[];
}

function inicializarConteoPorEstado(): Record<EstadoEnvio, number> {
  return {
    Pendiente: 0,
    Preparado: 0,
    Enviado: 0,
    Entregado: 0,
    Incidencia: 0,
  };
}

function sanitizarLineaPedidoLimpia(linea: LineaPedido): Record<string, unknown> {
  const resultado: Record<string, unknown> = {
    id: String(linea.id || '').slice(0, 64),
    producto: String(linea.producto || '').trim().slice(0, 240),
    cantidad: Math.max(1, Math.trunc(Number(linea.cantidad) || 1)),
  };

  if (
    typeof linea.numeroBultoPedido === 'number' &&
    Number.isInteger(linea.numeroBultoPedido) &&
    linea.numeroBultoPedido >= 1
  ) {
    resultado.numeroBultoPedido = Math.trunc(linea.numeroBultoPedido);
  }

  if (typeof linea.envioId === 'number' && Number.isInteger(linea.envioId) && linea.envioId > 0) {
    resultado.envioId = Math.trunc(linea.envioId);
  }

  if (typeof linea.entregado === 'boolean') {
    resultado.entregado = linea.entregado;
  }

  if (linea.entregado === true && linea.entregadoEn !== undefined && linea.entregadoEn !== null) {
    resultado.entregadoEn = linea.entregadoEn;
  }

  return resultado;
}

function serializarHistorialPedido(historial: HistorialEstado[]): Record<string, unknown>[] {
  return historial.slice(-50).map((h) => {
    const esTimestamp =
      typeof h.fecha === 'object' &&
      h.fecha !== null &&
      ('toDate' in h.fecha || 'seconds' in h.fecha || h.fecha instanceof Date);
    return {
      estado: h.estado,
      fecha: esTimestamp ? h.fecha : String(h.fecha || '').slice(0, 32),
      ...(h.nota && String(h.nota).trim()
        ? { nota: String(h.nota).trim().slice(0, 200) }
        : {}),
      ...(h.usuario && String(h.usuario).trim()
        ? { usuario: String(h.usuario).trim().slice(0, 120) }
        : {}),
    };
  });
}

function clonarPedido(p: Pedido): Pedido {
  return {
    ...p,
    destinatario: { ...p.destinatario },
    lineas: (p.lineas || []).map((l) => ({ ...l })),
    historialEstados: (p.historialEstados || []).map((h) => ({ ...h })),
    ...(p.imputacionesEnvio
      ? {
          imputacionesEnvio: p.imputacionesEnvio.map((imp) => ({
            ...imp,
            bultos: (imp.bultos || []).map((b) => ({ ...b })),
          })),
        }
      : {}),
    ...(p.imputacionesManuales
      ? { imputacionesManuales: p.imputacionesManuales.map((m) => ({ ...m })) }
      : {}),
  };
}

function clonarEnvio(e: Envio): Envio {
  return {
    ...e,
    bultos: (e.bultos || []).map((b) => ({ ...b })),
    ...(e.resumenPedidos
      ? {
          resumenPedidos: e.resumenPedidos.map((r) => ({
            ...r,
            faltantes: (r.faltantes || []).map((f) => ({ ...f })),
          })),
        }
      : {}),
    historialEstados: (e.historialEstados || []).map((h) => ({ ...h })),
  };
}

function clonarEntregaNacex(ent: EntregaNacex): EntregaNacex {
  return {
    ...ent,
    bultos: (ent.bultos || []).map((b) => ({ ...b })),
  };
}

function lineaPerteneceAEnviosEliminados(
  linea: LineaPedido,
  deletedIdsSet: Set<number>,
  bultosEliminadosPorPedidoLineaId: Map<number, Set<string>>
): number | null {
  if (typeof linea.envioId === 'number' && deletedIdsSet.has(linea.envioId)) {
    return linea.envioId;
  }
  for (const [eid, lineaIds] of bultosEliminadosPorPedidoLineaId.entries()) {
    if (linea.id && lineaIds.has(linea.id) && (!linea.envioId || deletedIdsSet.has(linea.envioId))) {
      return eid;
    }
  }
  return null;
}

/**
 * Calcula el resumen previo antes de eliminar envíos, actualizando las cifras en vivo
 * según el estado del checkbox `incluirEntregados`.
 */
export function calcularResumenEliminacionEnvios(
  enviosSeleccionados: Envio[],
  pedidos: Pedido[],
  ticketsPorEnvioId: Map<number, TicketEnvio> | Set<number>,
  entregasNacex: EntregaNacex[],
  incluirEntregados: boolean
): ResumenPreEliminacion {
  const conteoPorEstadoSeleccionados = inicializarConteoPorEstado();
  const conteoPorEstadoAEliminar = inicializarConteoPorEstado();
  const enviosAEliminar: Envio[] = [];
  const enviosOmitidos: Envio[] = [];

  for (const e of enviosSeleccionados) {
    if (ESTADOS_ENVIO.includes(e.estado)) {
      conteoPorEstadoSeleccionados[e.estado]++;
    }
    if (!incluirEntregados && e.estado === 'Entregado') {
      enviosOmitidos.push(e);
    } else {
      enviosAEliminar.push(e);
      if (ESTADOS_ENVIO.includes(e.estado)) {
        conteoPorEstadoAEliminar[e.estado]++;
      }
    }
  }

  const eliminarIdsSet = new Set(enviosAEliminar.map((e) => e.id));
  const enviosPorIdMap = new Map(enviosAEliminar.map((e) => [e.id, e]));
  const pedidosPorIdMap = new Map(pedidos.map((p) => [p.id, p]));

  let bultosLiberados = 0;
  const pedidosAfectadosSet = new Set<number>();
  const bultosLineaPorPedidoEnvio = new Map<number, Set<string>>();

  for (const e of enviosAEliminar) {
    const bultos = e.bultos || [];
    bultosLiberados += bultos.length;
    for (const b of bultos) {
      if (b.pedidoId > 0) {
        pedidosAfectadosSet.add(b.pedidoId);
      }
      if (b.lineaId) {
        if (!bultosLineaPorPedidoEnvio.has(e.id)) {
          bultosLineaPorPedidoEnvio.set(e.id, new Set());
        }
        bultosLineaPorPedidoEnvio.get(e.id)!.add(b.lineaId);
      }
    }
  }

  for (const p of pedidos) {
    if ((p.imputacionesEnvio || []).some((imp) => eliminarIdsSet.has(imp.envioId))) {
      pedidosAfectadosSet.add(p.id);
    }
    if ((p.lineas || []).some((l) => l.envioId && eliminarIdsSet.has(l.envioId))) {
      pedidosAfectadosSet.add(p.id);
    }
  }

  const pedidosRevertidosIds: number[] = [];
  for (const pid of pedidosAfectadosSet) {
    const p = pedidosPorIdMap.get(pid);
    if (!p || p.estado !== 'Entregado') continue;
    let tocadoPorEnvioEntregado = false;
    let tocadoPorLineaEntregada = false;

    for (const l of p.lineas || []) {
      const eid = lineaPerteneceAEnviosEliminados(l, eliminarIdsSet, bultosLineaPorPedidoEnvio);
      if (eid !== null) {
        if (l.entregado === true) tocadoPorLineaEntregada = true;
        if (enviosPorIdMap.get(eid)?.estado === 'Entregado') {
          tocadoPorEnvioEntregado = true;
        }
      }
    }

    if (!tocadoPorEnvioEntregado) {
      for (const imp of p.imputacionesEnvio || []) {
        if (eliminarIdsSet.has(imp.envioId) && enviosPorIdMap.get(imp.envioId)?.estado === 'Entregado') {
          tocadoPorEnvioEntregado = true;
          break;
        }
      }
    }

    if (tocadoPorEnvioEntregado || tocadoPorLineaEntregada) {
      pedidosRevertidosIds.push(pid);
    }
  }

  let ticketsAEliminarCount = 0;
  for (const e of enviosAEliminar) {
    const tieneTicket =
      ticketsPorEnvioId instanceof Set
        ? ticketsPorEnvioId.has(e.id)
        : ticketsPorEnvioId.has(e.id);
    if (tieneTicket) ticketsAEliminarCount++;
  }

  let constanciasNacexAConservarCount = 0;
  let entregasNacexABorrarCount = 0;
  for (const ent of entregasNacex || []) {
    if (!eliminarIdsSet.has(ent.envioId)) continue;
    if (ent.estado === 'Entregado') {
      constanciasNacexAConservarCount++;
    } else {
      entregasNacexABorrarCount++;
    }
  }

  return {
    totalSeleccionados: enviosSeleccionados.length,
    conteoPorEstadoSeleccionados,
    conteoPorEstadoAEliminar,
    cantidadEntregadosSeleccionados: conteoPorEstadoSeleccionados.Entregado,
    enviosAEliminar,
    enviosOmitidos,
    bultosLiberados,
    pedidosAfectadosIds: Array.from(pedidosAfectadosSet).sort((a, b) => a - b),
    pedidosRevertidosIds: pedidosRevertidosIds.sort((a, b) => a - b),
    ticketsAEliminarCount,
    constanciasNacexAConservarCount,
    entregasNacexABorrarCount,
  };
}

/**
 * Ordena los envíos candidatos agrupando componentes conexas por pedidos compartidos
 * para maximizar que envíos que tocan el mismo pedido queden en el mismo lote.
 */
function ordenarEnviosPorComponentes(envios: Envio[]): Envio[] {
  if (envios.length <= 1) return [...envios];

  const ordenadosPorId = [...envios].sort((a, b) => a.id - b.id);
  const enviosPorPedido = new Map<number, number[]>();
  const envioPorId = new Map<number, Envio>();

  for (const e of ordenadosPorId) {
    envioPorId.set(e.id, e);
    for (const b of e.bultos || []) {
      if (b.pedidoId <= 0) continue;
      const arr = enviosPorPedido.get(b.pedidoId) || [];
      arr.push(e.id);
      enviosPorPedido.set(b.pedidoId, arr);
    }
  }

  const visitados = new Set<number>();
  const resultado: Envio[] = [];

  for (const inicio of ordenadosPorId) {
    if (visitados.has(inicio.id)) continue;
    const cola: number[] = [inicio.id];
    visitados.add(inicio.id);

    while (cola.length > 0) {
      const eid = cola.shift()!;
      const env = envioPorId.get(eid);
      if (!env) continue;
      resultado.push(env);

      for (const b of env.bultos || []) {
        const vecinos = enviosPorPedido.get(b.pedidoId) || [];
        for (const vId of vecinos) {
          if (!visitados.has(vId)) {
            visitados.add(vId);
            cola.push(vId);
          }
        }
      }
    }
  }

  return resultado;
}

/**
 * Simula atómicamente la eliminación de `loteEnvios` contra `estadoActual`,
 * devolviendo todas las escrituras necesarias y el nuevo estado consistente.
 */
export function simularLoteEliminacion(
  loteEnvios: Envio[],
  estadoActual: EstadoPlanSnapshot,
  nombreUsuario: string,
  ahoraFecha: unknown
): ResultadoLoteSimulado {
  const deletedIdsSet = new Set(loteEnvios.map((e) => e.id));
  const envioPorIdLote = new Map(loteEnvios.map((e) => [e.id, e]));

  const nextEnviosMap = new Map<number, Envio>();
  for (const [eid, env] of estadoActual.enviosVivosMap.entries()) {
    if (!deletedIdsSet.has(eid)) {
      nextEnviosMap.set(eid, clonarEnvio(env));
    }
  }

  const nextPedidosMap = new Map<number, Pedido>();
  for (const [pid, ped] of estadoActual.pedidosVivosMap.entries()) {
    nextPedidosMap.set(pid, clonarPedido(ped));
  }

  const nextTicketsSet = new Set(estadoActual.ticketsVivosSet);
  const nextEntregasMap = new Map<string, EntregaNacex>();
  for (const [id, ent] of estadoActual.entregasVivosMap.entries()) {
    nextEntregasMap.set(id, clonarEntregaNacex(ent));
  }

  const enviosSupervivientes = Array.from(nextEnviosMap.values());
  const bultosEliminadosPorEnvioLinea = new Map<number, Set<string>>();
  const pedidoEnviosEliminadosMap = new Map<number, Set<number>>();

  for (const env of loteEnvios) {
    const lineaIds = new Set<string>();
    for (const b of env.bultos || []) {
      if (b.lineaId) lineaIds.add(b.lineaId);
      if (b.pedidoId > 0) {
        const setE = pedidoEnviosEliminadosMap.get(b.pedidoId) || new Set<number>();
        setE.add(env.id);
        pedidoEnviosEliminadosMap.set(b.pedidoId, setE);
      }
    }
    bultosEliminadosPorEnvioLinea.set(env.id, lineaIds);
  }

  for (const ped of nextPedidosMap.values()) {
    for (const l of ped.lineas || []) {
      if (l.envioId && deletedIdsSet.has(l.envioId)) {
        const setE = pedidoEnviosEliminadosMap.get(ped.id) || new Set<number>();
        setE.add(l.envioId);
        pedidoEnviosEliminadosMap.set(ped.id, setE);
      }
    }
    for (const imp of ped.imputacionesEnvio || []) {
      if (deletedIdsSet.has(imp.envioId)) {
        const setE = pedidoEnviosEliminadosMap.get(ped.id) || new Set<number>();
        setE.add(imp.envioId);
        pedidoEnviosEliminadosMap.set(ped.id, setE);
      }
    }
  }

  const pedidosAfectadosIds = Array.from(pedidoEnviosEliminadosMap.keys()).sort((a, b) => a - b);
  const pedidosAfectadosSet = new Set(pedidosAfectadosIds);
  const pedidosRevertidosIds: number[] = [];
  const operaciones: OperacionEscrituraLote[] = [];

  // 1. Actualizar cada pedido afectado ONCE en este lote
  for (const pid of pedidosAfectadosIds) {
    const pedido = nextPedidosMap.get(pid);
    if (!pedido) continue;

    const enviosQueTocan = Array.from(pedidoEnviosEliminadosMap.get(pid) || []).sort(
      (a, b) => a - b
    );
    let tuvoLineaEntregadaEliminada = false;
    let tuvoEnvioEntregadoEliminado = enviosQueTocan.some(
      (eid) => envioPorIdLote.get(eid)?.estado === 'Entregado'
    );

    const lineasActualizadas: LineaPedido[] = normalizarNumeracionLineasPedido(
      (pedido.lineas || []).map((l) => {
        const eidMatch = lineaPerteneceAEnviosEliminados(
          l,
          deletedIdsSet,
          bultosEliminadosPorEnvioLinea
        );
        if (eidMatch !== null) {
          if (l.entregado === true) {
            tuvoLineaEntregadaEliminada = true;
          }
          if (envioPorIdLote.get(eidMatch)?.estado === 'Entregado') {
            tuvoEnvioEntregadoEliminado = true;
          }
          const copia: Record<string, unknown> = { ...l };
          delete copia.envioId;
          delete copia.entregado;
          delete copia.entregadoEn;
          delete copia.entregadoANacex;
          delete copia.entregadoANacexPor;
          delete copia.entregadoANacexUid;
          delete copia.entregadoANacexEn;
          delete copia.registradoPor;
          return copia as unknown as LineaPedido;
        }
        return { ...l };
      })
    );

    const todasLineasEntregadas =
      lineasActualizadas.length > 0 && lineasActualizadas.every((l) => l.entregado === true);

    const debeRevertirAEnviado =
      pedido.estado === 'Entregado' &&
      (tuvoEnvioEntregadoEliminado || tuvoLineaEntregadaEliminada) &&
      (!todasLineasEntregadas || tuvoEnvioEntregadoEliminado);

    const historialNuevo: HistorialEstado[] = [...(pedido.historialEstados || [])];
    if (debeRevertirAEnviado) {
      const etiquetaEnvios =
        enviosQueTocan.length <= 1
          ? `Envío #${enviosQueTocan[0] ?? ''}`
          : `Envío #${enviosQueTocan[0]} (y ${enviosQueTocan.slice(1).map((x) => `#${x}`).join(', ')})`;
      historialNuevo.push({
        estado: 'Enviado',
        fecha: ahoraFecha,
        usuario: nombreUsuario,
        nota: `${etiquetaEnvios} eliminado por ${nombreUsuario}`.slice(0, 200),
      });
      pedidosRevertidosIds.push(pid);
    }

    const pedidoActualizado: Pedido = {
      ...pedido,
      estado: debeRevertirAEnviado ? 'Enviado' : pedido.estado,
      lineas: lineasActualizadas,
      historialEstados: historialNuevo,
    };

    const recalc = prepararActualizacionImputacionesPedido(
      pedidoActualizado,
      enviosSupervivientes
    );
    pedidoActualizado.imputacionesEnvio = recalc.imputacionesEnvio;
    pedidoActualizado.importeTotal = recalc.importeTotal;
    pedidoActualizado.personaEnvio = recalc.personaEnvio;
    nextPedidosMap.set(pid, pedidoActualizado);

    const payloadPedido: Record<string, unknown> = {
      lineas: lineasActualizadas.slice(0, 50).map(sanitizarLineaPedidoLimpia),
      imputacionesEnvio: recalc.imputacionesEnvio,
      importeTotal: recalc.importeTotal,
      personaEnvio: recalc.personaEnvio,
      actualizadoEn: serverTimestamp(),
    };

    if (debeRevertirAEnviado) {
      payloadPedido.estado = 'Enviado';
      payloadPedido.historialEstados = serializarHistorialPedido(historialNuevo);
    }

    operaciones.push({
      coleccion: 'pedidos',
      docId: String(pid),
      tipo: 'update',
      data: payloadPedido,
    });
  }

  // 2. Recalcular bultos y resumenPedidos en envíos NO eliminados que comparten pedidos afectados
  const enviosSupervivientesActualizados: Envio[] = [];
  for (const otroEnvio of enviosSupervivientes) {
    const compartePedido =
      (otroEnvio.bultos || []).some((b) => pedidosAfectadosSet.has(b.pedidoId)) ||
      (otroEnvio.resumenPedidos || []).some((r) => pedidosAfectadosSet.has(r.pedidoId));
    if (!compartePedido) continue;

    const resOtro = construirResumenYEnriquecerEnvio(otroEnvio, nextPedidosMap);
    if (
      !sonBultosIguales(otroEnvio.bultos, resOtro.bultos) ||
      !sonResumenesIguales(otroEnvio.resumenPedidos, resOtro.resumenPedidos)
    ) {
      const otroActualizado: Envio = {
        ...otroEnvio,
        bultos: resOtro.bultos,
        resumenPedidos: resOtro.resumenPedidos,
      };
      nextEnviosMap.set(otroEnvio.id, otroActualizado);
      enviosSupervivientesActualizados.push(otroActualizado);

      operaciones.push({
        coleccion: 'envios',
        docId: String(otroEnvio.id),
        tipo: 'update',
        data: {
          bultos: resOtro.bultos,
          resumenPedidos: resOtro.resumenPedidos,
          actualizadoEn: serverTimestamp(),
        },
      });
    }
  }

  // Sincronizar entregasNacex si algún envío superviviente cambió
  for (const otroAct of enviosSupervivientesActualizados) {
    const existentesOtro = Array.from(nextEntregasMap.values()).filter(
      (ent) => ent.envioId === otroAct.id
    );
    const opsNacexOtro = construirOperacionesSyncEntregasNacex(
      otroAct,
      existentesOtro,
      nextPedidosMap
    );
    for (const op of opsNacexOtro) {
      if (op.tipo === 'set' && op.data) {
        operaciones.push({
          coleccion: 'entregasNacex',
          docId: op.id,
          tipo: 'set',
          data: op.data,
        });
      } else if (op.tipo === 'update' && op.data) {
        operaciones.push({
          coleccion: 'entregasNacex',
          docId: op.id,
          tipo: 'update',
          data: op.data,
        });
      } else if (op.tipo === 'delete') {
        nextEntregasMap.delete(op.id);
        operaciones.push({
          coleccion: 'entregasNacex',
          docId: op.id,
          tipo: 'delete',
        });
      }
    }
  }

  // 3. Tickets, entregasNacex y borrado final de cada envío del lote
  const ticketsEliminadosIds: number[] = [];
  const entregasConservadasIds: string[] = [];
  const entregasEliminadasIds: string[] = [];

  for (const env of loteEnvios) {
    if (nextTicketsSet.has(env.id)) {
      nextTicketsSet.delete(env.id);
      ticketsEliminadosIds.push(env.id);
      operaciones.push({
        coleccion: 'ticketsEnvio',
        docId: String(env.id),
        tipo: 'delete',
      });
    }

    const entregasDelEnvio = Array.from(nextEntregasMap.values()).filter(
      (ent) => ent.envioId === env.id
    );
    const opsEntregas = construirOperacionesSyncEntregasNacex(
      env,
      entregasDelEnvio,
      nextPedidosMap,
      { eliminado: true }
    );
    for (const op of opsEntregas) {
      if (op.tipo === 'update' && op.data) {
        const prevEnt = nextEntregasMap.get(op.id);
        if (prevEnt) {
          nextEntregasMap.set(op.id, { ...prevEnt, envioEliminado: true });
        }
        entregasConservadasIds.push(op.id);
        operaciones.push({
          coleccion: 'entregasNacex',
          docId: op.id,
          tipo: 'update',
          data: op.data,
        });
      } else if (op.tipo === 'delete') {
        nextEntregasMap.delete(op.id);
        entregasEliminadasIds.push(op.id);
        operaciones.push({
          coleccion: 'entregasNacex',
          docId: op.id,
          tipo: 'delete',
        });
      }
    }

    // Incluir en conservadas las ya marcadas previamente como envioEliminado: true
    for (const ent of entregasDelEnvio) {
      if (ent.estado === 'Entregado' && ent.envioEliminado === true) {
        entregasConservadasIds.push(ent.id);
      }
    }

    operaciones.push({
      coleccion: 'envios',
      docId: String(env.id),
      tipo: 'delete',
    });
  }

  return {
    operaciones,
    siguienteEstado: {
      enviosVivosMap: nextEnviosMap,
      pedidosVivosMap: nextPedidosMap,
      ticketsVivosSet: nextTicketsSet,
      entregasVivosMap: nextEntregasMap,
    },
    pedidosAfectadosIds,
    pedidosRevertidosIds,
    ticketsEliminadosIds,
    entregasConservadasIds,
    entregasEliminadasIds,
  };
}

export interface ParamsPlanEliminacion {
  envioIdsSeleccionados: number[];
  incluirEntregados: boolean;
  rol: RolUsuario | undefined | null;
  nombreUsuario: string;
  enviosIniciales: Envio[];
  pedidosIniciales: Pedido[];
  ticketsExistentesIds: Set<number>;
  entregasNacexIniciales: EntregaNacex[];
  maxWritesPerBatch?: number;
  ahoraFecha?: unknown;
}

/**
 * Calcula un plan completo de eliminación secuencial dividido en lotes atómicos
 * de como máximo `maxWritesPerBatch` escrituras (450 por defecto).
 * Cada lote individual deja la base de datos en un estado completamente coherente.
 */
export function calcularPlanEliminacionEnvios(
  params: ParamsPlanEliminacion
): PlanEliminacionEnvios {
  if (params.rol !== 'admin') {
    throw new Error('Solo un administrador puede eliminar envíos.');
  }

  const maxWrites = Math.max(
    10,
    Math.min(MAX_ESCRITURAS_LOTE, params.maxWritesPerBatch ?? MAX_ESCRITURAS_LOTE)
  );
  const nombreUsuario = (params.nombreUsuario || 'Administrador').trim().slice(0, 120);
  const ahoraFecha =
    params.ahoraFecha ?? new Date().toISOString().slice(0, 16).replace('T', ' ');

  const enviosInicialesMap = new Map<number, Envio>();
  for (const e of params.enviosIniciales) {
    enviosInicialesMap.set(e.id, clonarEnvio(e));
  }

  const idsUnicos = Array.from(
    new Set(
      (params.envioIdsSeleccionados || [])
        .map((id) => Math.trunc(Number(id)))
        .filter((id) => Number.isInteger(id) && id > 0 && enviosInicialesMap.has(id))
    )
  );

  const candidatosRaw: Envio[] = [];
  const omitidosIds: number[] = [];

  for (const eid of idsUnicos) {
    const env = enviosInicialesMap.get(eid)!;
    if (!params.incluirEntregados && env.estado === 'Entregado') {
      omitidosIds.push(eid);
    } else {
      candidatosRaw.push(env);
    }
  }

  const candidatos = ordenarEnviosPorComponentes(candidatosRaw);

  let estadoRolling: EstadoPlanSnapshot = {
    enviosVivosMap: enviosInicialesMap,
    pedidosVivosMap: new Map(params.pedidosIniciales.map((p) => [p.id, clonarPedido(p)])),
    ticketsVivosSet: new Set(params.ticketsExistentesIds),
    entregasVivosMap: new Map(
      params.entregasNacexIniciales.map((ent) => [ent.id, clonarEntregaNacex(ent)])
    ),
  };

  const lotes: LotePlanEliminacion[] = [];
  let loteActualEnvios: Envio[] = [];
  let ultimaSimulacionValida: ResultadoLoteSimulado | null = null;

  const empujarLoteFinal = (enviosLote: Envio[], sim: ResultadoLoteSimulado) => {
    if (sim.operaciones.length <= maxWrites) {
      lotes.push({
        indice: lotes.length + 1,
        envioIds: enviosLote.map((e) => e.id),
        operaciones: sim.operaciones,
        pedidosAfectadosIds: sim.pedidosAfectadosIds,
        pedidosRevertidosIds: sim.pedidosRevertidosIds,
        ticketsEliminadosIds: sim.ticketsEliminadosIds,
        entregasConservadasIds: sim.entregasConservadasIds,
        entregasEliminadasIds: sim.entregasEliminadasIds,
      });
    } else {
      // Respaldo defensivo extremo si 1 solo envío tiene > maxWrites actualizaciones auxiliares
      const esenciales = sim.operaciones.filter(
        (op) => !(op.coleccion === 'envios' && op.tipo === 'update')
      );
      const auxEnvios = sim.operaciones.filter(
        (op) => op.coleccion === 'envios' && op.tipo === 'update'
      );

      for (let i = 0; i < esenciales.length; i += maxWrites) {
        const trozo = esenciales.slice(i, i + maxWrites);
        const esPrimero = i === 0;
        lotes.push({
          indice: lotes.length + 1,
          envioIds: esPrimero ? enviosLote.map((e) => e.id) : [],
          operaciones: trozo,
          pedidosAfectadosIds: esPrimero ? sim.pedidosAfectadosIds : [],
          pedidosRevertidosIds: esPrimero ? sim.pedidosRevertidosIds : [],
          ticketsEliminadosIds: esPrimero ? sim.ticketsEliminadosIds : [],
          entregasConservadasIds: esPrimero ? sim.entregasConservadasIds : [],
          entregasEliminadasIds: esPrimero ? sim.entregasEliminadasIds : [],
        });
      }
      for (let i = 0; i < auxEnvios.length; i += maxWrites) {
        lotes.push({
          indice: lotes.length + 1,
          envioIds: [],
          operaciones: auxEnvios.slice(i, i + maxWrites),
          pedidosAfectadosIds: [],
          pedidosRevertidosIds: [],
          ticketsEliminadosIds: [],
          entregasConservadasIds: [],
          entregasEliminadasIds: [],
        });
      }
    }
    estadoRolling = sim.siguienteEstado;
  };

  for (const env of candidatos) {
    const intento = [...loteActualEnvios, env];
    const simIntento = simularLoteEliminacion(
      intento,
      estadoRolling,
      nombreUsuario,
      ahoraFecha
    );

    if (loteActualEnvios.length > 0 && simIntento.operaciones.length > maxWrites) {
      // Cerrar lote anterior dentro del límite y empezar nuevo lote con `env`
      empujarLoteFinal(loteActualEnvios, ultimaSimulacionValida!);
      loteActualEnvios = [env];
      ultimaSimulacionValida = simularLoteEliminacion(
        loteActualEnvios,
        estadoRolling,
        nombreUsuario,
        ahoraFecha
      );
    } else {
      loteActualEnvios = intento;
      ultimaSimulacionValida = simIntento;
    }
  }

  if (loteActualEnvios.length > 0 && ultimaSimulacionValida) {
    empujarLoteFinal(loteActualEnvios, ultimaSimulacionValida);
  }

  return {
    enviosAEliminarIds: candidatos.map((e) => e.id),
    omitidosIds,
    lotes,
  };
}

export interface PayloadRegistroEliminacion {
  usuario: string;
  uid: string;
  cantidadEliminada: number;
  envioIds: number[];
  incluyeEntregados: boolean;
  copiaDescargada: boolean;
  omitidos: number;
  fallidos: number;
}

/**
 * Divide `envioIds` en bloques de máximo 1000 IDs por documento de `registroEliminaciones`
 * para cumplir con el límite de tamaño de lista en Firestore Rules.
 */
export function construirPayloadsRegistroEliminacion(params: {
  usuario: string;
  uid: string;
  envioIds: number[];
  incluyeEntregados: boolean;
  copiaDescargada: boolean;
  omitidos: number;
  fallidos: number;
}): PayloadRegistroEliminacion[] {
  const usuarioLimpio = (params.usuario || 'Administrador').trim().slice(0, 120) || 'Administrador';
  const uidLimpio = (params.uid || '').trim().slice(0, 128);
  const idsLimpios = (params.envioIds || [])
    .map((id) => Math.trunc(Number(id)))
    .filter((id) => Number.isInteger(id) && id > 0);
  const omitidosLimpio = Math.max(0, Math.trunc(params.omitidos || 0));
  const fallidosLimpio = Math.max(0, Math.trunc(params.fallidos || 0));

  if (idsLimpios.length === 0) {
    return [
      {
        usuario: usuarioLimpio,
        uid: uidLimpio,
        cantidadEliminada: 0,
        envioIds: [],
        incluyeEntregados: Boolean(params.incluyeEntregados),
        copiaDescargada: Boolean(params.copiaDescargada),
        omitidos: omitidosLimpio,
        fallidos: fallidosLimpio,
      },
    ];
  }

  const chunks: PayloadRegistroEliminacion[] = [];
  for (let i = 0; i < idsLimpios.length; i += MAX_ENVIO_IDS_POR_REGISTRO) {
    const slice = idsLimpios.slice(i, i + MAX_ENVIO_IDS_POR_REGISTRO);
    const esPrimero = i === 0;
    chunks.push({
      usuario: usuarioLimpio,
      uid: uidLimpio,
      cantidadEliminada: slice.length,
      envioIds: slice,
      incluyeEntregados: Boolean(params.incluyeEntregados),
      copiaDescargada: Boolean(params.copiaDescargada),
      omitidos: esPrimero ? omitidosLimpio : 0,
      fallidos: esPrimero ? fallidosLimpio : 0,
    });
  }

  return chunks;
}
