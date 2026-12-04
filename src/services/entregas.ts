import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import {
  BultoEnvio,
  EntregaNacex,
  Envio,
  EstadoEnvio,
  HistorialEstado,
  HistorialEstadoEnvio,
  LineaPedido,
  Pedido,
  RolUsuario,
} from '../types/pedido';
import {
  aplicarSyncEntregasNacexEnTx,
  buscarEnvioIdsParaPedidos,
  calcularSumaBultosEnvio,
  construirResumenYEnriquecerEnvio,
  personasEnvioCoinciden,
  prebuscarEntregasNacexPorEnvios,
  prepararActualizacionImputacionesPedido,
  recolectarIdsEntregasNacexParaLectura,
  redondearImporte,
  sanitizarBultoEnvio,
  sonBultosIguales,
  sonResumenesIguales,
} from './sincronizacion';

export interface ActualizacionEnvioInline {
  referencia?: string;
  fecha?: string;
  importe?: number;
  personaEnvio?: string;
  bultos?: Envio['bultos'];
  calcularImporteDesdeBultos?: boolean;
}

export interface OpcionesEntregaEnvio {
  fechaMs?: number;
  esAdmin?: boolean;
  esNacex?: boolean;
  actualizacionEnvio?: ActualizacionEnvioInline;
}

export interface ResultadoEntregaEnvio {
  envioId: number;
  nuevoEstadoEnvio: EstadoEnvio;
  pedidosCompletados: number[];
  pedidosParciales: number[];
  enviosRelacionadosCerrados: number[];
  notaIncompleta?: string;
}

export interface ResultadoReversionEnvio {
  envioId: number;
  pedidosRevertidos: number[];
}

function sanitizarLineaPedido(
  linea: LineaPedido,
  overrides?: {
    envioId?: number;
    entregado?: boolean;
    entregadoEn?: unknown;
    limpiarEntregadoEn?: boolean;
  }
): Record<string, unknown> {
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

  const envioIdFinal = overrides?.envioId ?? linea.envioId;
  if (typeof envioIdFinal === 'number' && envioIdFinal > 0) {
    resultado.envioId = Math.max(1, Math.trunc(envioIdFinal));
  }

  const entregadoFinal =
    overrides?.entregado !== undefined ? overrides.entregado : linea.entregado;
  if (typeof entregadoFinal === 'boolean') {
    resultado.entregado = entregadoFinal;
  }

  if (!overrides?.limpiarEntregadoEn && entregadoFinal === true) {
    const entregadoEnFinal =
      overrides?.entregadoEn !== undefined ? overrides.entregadoEn : linea.entregadoEn;
    if (entregadoEnFinal !== undefined && entregadoEnFinal !== null) {
      resultado.entregadoEn = entregadoEnFinal;
    }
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

function serializarHistorialEnvio(
  historial: HistorialEstadoEnvio[]
): Record<string, unknown>[] {
  return historial.slice(-50).map((h) => {
    const esTimestamp =
      typeof h.fecha === 'object' &&
      h.fecha !== null &&
      ('toDate' in h.fecha || 'seconds' in h.fecha || h.fecha instanceof Date);
    return {
      estado: h.estado,
      fecha: esTimestamp ? h.fecha : String(h.fecha || '').slice(0, 32),
      usuario: String(h.usuario || 'Usuario').trim().slice(0, 120),
      ...(h.nota && String(h.nota).trim()
        ? { nota: String(h.nota).trim().slice(0, 240) }
        : {}),
    };
  });
}

export function construirNotaEntregaIncompleta(
  envio: Pick<Envio, 'resumenPedidos'> | undefined | null
): string | undefined {
  if (!envio || !Array.isArray(envio.resumenPedidos)) return undefined;
  const incompletos = envio.resumenPedidos.filter((r) => r.faltan > 0);
  if (incompletos.length === 0) return undefined;

  const partes = incompletos.map(
    (r) =>
      `pedido #${r.pedidoId} (${r.faltan === 1 ? 'falta 1 bulto' : `faltan ${r.faltan} bultos`})`
  );
  return `Entrega incompleta: ${partes.join(', ')}`.slice(0, 240);
}

function aplicarActualizacionAEnvio(
  base: Envio,
  nuevoEstado: EstadoEnvio,
  actualizacion?: ActualizacionEnvioInline
): Envio {
  const bultosLimpios = actualizacion?.bultos
    ? actualizacion.bultos.slice(0, 100).map((b, idx) => sanitizarBultoEnvio(b, idx + 1))
    : (base.bultos || []).map((b, idx) => sanitizarBultoEnvio(b, idx + 1));

  const calcularDesdeBultos =
    actualizacion?.calcularImporteDesdeBultos !== undefined
      ? Boolean(actualizacion.calcularImporteDesdeBultos)
      : Boolean(base.calcularImporteDesdeBultos);

  const importeFinal = calcularDesdeBultos
    ? calcularSumaBultosEnvio(bultosLimpios)
    : actualizacion?.importe !== undefined
      ? redondearImporte(actualizacion.importe)
      : redondearImporte(base.importe);

  const personaEnvioFinal =
    actualizacion?.personaEnvio !== undefined
      ? String(actualizacion.personaEnvio).trim().slice(0, 120)
      : base.personaEnvio;

  return {
    ...base,
    referencia:
      actualizacion?.referencia !== undefined
        ? String(actualizacion.referencia).trim().toUpperCase().slice(0, 32) ||
          base.referencia
        : base.referencia,
    fecha:
      actualizacion?.fecha !== undefined
        ? String(actualizacion.fecha).trim().slice(0, 20) || base.fecha
        : base.fecha,
    personaEnvio: personaEnvioFinal,
    importe: importeFinal,
    bultos: bultosLimpios,
    calcularImporteDesdeBultos: calcularDesdeBultos,
    estado: nuevoEstado,
  };
}

function bultoCoincideConLineaEntrega(
  bulto: BultoEnvio,
  linea: LineaPedido
): boolean {
  if (bulto.lineaId && linea.id === bulto.lineaId) return true;
  return linea.producto.trim() === bulto.producto.trim();
}

export function traducirErrorTransaccionEntrega(error: unknown): string {
  const codigo =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code).toLowerCase()
      : '';

  switch (codigo) {
    case 'permission-denied':
      return 'No tienes permisos suficientes para completar la entrega o alguno de los pedidos ya estaba bloqueado.';
    case 'unavailable':
    case 'deadline-exceeded':
      return 'Error de conexión con Firestore. No se ha modificado ni el envío ni los pedidos.';
    case 'aborted':
      return 'El envío o uno de sus pedidos fue modificado simultáneamente. Inténtalo de nuevo.';
    case 'not-found':
      return 'El envío o alguno de sus pedidos ya no existe en Firestore.';
    default:
      if (error instanceof Error && error.message) {
        return error.message;
      }
      return 'No se pudo completar la transacción de entrega en Firestore.';
  }
}

async function predescubrirEnviosRelacionados(
  envioNumId: number,
  pedidoIdsObjetivo: number[],
  esNacex: boolean
): Promise<number[]> {
  let objetivos = new Set(
    pedidoIdsObjetivo
      .map((id) => Math.trunc(Number(id)))
      .filter((id) => Number.isInteger(id) && id > 0)
  );

  if (objetivos.size === 0) {
    try {
      const snapEnvio = await getDoc(doc(db, 'envios', String(envioNumId)));
      if (snapEnvio.exists()) {
        const data = snapEnvio.data() as Envio;
        objetivos = new Set(
          (data.bultos || [])
            .map((b) => Math.trunc(Number(b.pedidoId)))
            .filter((pid) => Number.isInteger(pid) && pid > 0)
        );
      }
    } catch {
      return [];
    }
  }

  if (objetivos.size === 0) return [];

  try {
    if (esNacex) {
      // Nacex solo puede listar envíos en estado == 'Enviado' según firestore.rules
      const snap = await getDocs(
        query(collection(db, 'envios'), where('estado', '==', 'Enviado'))
      );
      const ids = new Set<number>();
      for (const d of snap.docs) {
        const envio = d.data() as Envio;
        if (envio.id === envioNumId) continue;
        if ((envio.bultos || []).some((b) => objetivos.has(b.pedidoId))) {
          ids.add(envio.id);
        }
      }
      return Array.from(ids);
    }

    const todos = await buscarEnvioIdsParaPedidos(Array.from(objetivos));
    return todos.filter((eid) => eid !== envioNumId);
  } catch {
    return [];
  }
}

/**
 * Marca como entregados los bultos de `pedidoIds` dentro de un envío en estado "Enviado",
 * actualiza sus pedidos y recalcula este envío y otros envíos relacionados en UNA sola transacción atómica.
 *
 * - Si todas las líneas del pedido tienen `entregado == true`, el pedido pasa a "Entregado".
 * - Si faltan líneas, el pedido mantiene su estado y añade nota "Entrega incompleta: bulto X de M, falta N".
 * - El envío actual pasa a "Entregado" SOLO cuando todos sus bultos tienen `entregado == true`
 *   y ninguno de sus pedidos sigue incompleto (`faltan == 0`). En caso contrario permanece en "Enviado".
 * - Otros envíos relacionados anteriores también pasan automáticamente a "Entregado" si al completar
 *   este pedido quedan con todos sus bultos entregados y sin pedidos incompletos.
 */
export async function marcarPedidosEntregados(
  envioId: number | string,
  pedidoIds: number[],
  usuario: string,
  opciones?: OpcionesEntregaEnvio
): Promise<ResultadoEntregaEnvio> {
  const envioNumId = Math.max(1, Math.trunc(Number(envioId) || 0));
  const envioDocId = String(envioNumId);
  const nombreUsuario = (usuario || 'Nacex').trim().slice(0, 120) || 'Nacex';
  const ahoraTs = opciones?.fechaMs ? Timestamp.fromMillis(opciones.fechaMs) : Timestamp.now();
  const esAdmin = Boolean(opciones?.esAdmin);
  const esNacex = Boolean(opciones?.esNacex);

  const pedidoIdsSolicitados = Array.from(
    new Set(
      (pedidoIds || [])
        .map((id) => Math.trunc(Number(id)))
        .filter((id) => Number.isInteger(id) && id > 0)
    )
  );

  const idsParaDescubrir =
    pedidoIdsSolicitados.length > 0
      ? pedidoIdsSolicitados
      : Array.from(
          new Set(
            (opciones?.actualizacionEnvio?.bultos || [])
              .map((b) => Math.trunc(Number(b.pedidoId)))
              .filter((pid) => Number.isInteger(pid) && pid > 0)
          )
        );

  const otrosEnvioIdsCandidatos = await predescubrirEnviosRelacionados(
    envioNumId,
    idsParaDescubrir,
    esNacex
  );

  const entregasNacexPre = !esNacex
    ? await prebuscarEntregasNacexPorEnvios([envioNumId, ...otrosEnvioIdsCandidatos]).catch(
        () => [] as EntregaNacex[]
      )
    : [];

  return runTransaction(db, async (transaction) => {
    // 1. Leer envío actual y verificar estado "Enviado"
    const envioRef = doc(db, 'envios', envioDocId);
    const envioSnap = await transaction.get(envioRef);

    if (!envioSnap.exists()) {
      throw new Error(`El envío #${envioNumId} no existe en la base de datos.`);
    }

    const envioOriginal = envioSnap.data() as Envio;
    if (envioOriginal.estado !== 'Enviado') {
      throw new Error(
        `El envío #${envioNumId} está en estado "${envioOriginal.estado}". Solo se pueden entregar bultos de envíos en estado "Enviado".`
      );
    }

    const envioEfectivo = !esNacex
      ? aplicarActualizacionAEnvio(envioOriginal, envioOriginal.estado, opciones?.actualizacionEnvio)
      : envioOriginal;

    const todosPedidoIdsEnEnvio = Array.from(
      new Set(
        (envioEfectivo.bultos || [])
          .map((b) => Math.trunc(Number(b.pedidoId)))
          .filter((pid) => Number.isInteger(pid) && pid > 0)
      )
    );

    const pedidoIdsObjetivo =
      pedidoIdsSolicitados.length > 0
        ? pedidoIdsSolicitados.filter((pid) => todosPedidoIdsEnEnvio.includes(pid))
        : todosPedidoIdsEnEnvio;

    if (pedidoIdsSolicitados.length > 0 && pedidoIdsObjetivo.length === 0) {
      throw new Error('Ninguno de los pedidos seleccionados pertenece a este envío.');
    }

    const objetivoSet = new Set(pedidoIdsObjetivo);

    // 2. Leer TODOS los pedidos del envío y TODOS los otros envíos relacionados antes de escribir
    const otrosEnvioIds = otrosEnvioIdsCandidatos.filter((eid) => eid !== envioNumId);
    const [pedidoSnaps, otrosEnvioSnaps] = await Promise.all([
      Promise.all(todosPedidoIdsEnEnvio.map((pid) => transaction.get(doc(db, 'pedidos', String(pid))))),
      Promise.all(otrosEnvioIds.map((eid) => transaction.get(doc(db, 'envios', String(eid))))),
    ]);

    const pedidosMap = new Map<number, Pedido>();
    for (let i = 0; i < todosPedidoIdsEnEnvio.length; i++) {
      const snap = pedidoSnaps[i];
      if (snap.exists()) {
        pedidosMap.set(todosPedidoIdsEnEnvio[i], snap.data() as Pedido);
      }
    }

    const otrosEnviosExistentes: Envio[] = otrosEnvioSnaps
      .filter((s) => s.exists())
      .map((s) => s.data() as Envio)
      .filter((e) => !esNacex || e.estado === 'Enviado');

    // Leer pedidos adicionales referenciados por otrosEnviosExistentes antes de hacer ninguna escritura
    const extraPedidoIds = Array.from(
      new Set(
        otrosEnviosExistentes
          .flatMap((e) => (e.bultos || []).map((b) => Math.trunc(Number(b.pedidoId))))
          .filter((pid) => Number.isInteger(pid) && pid > 0 && !pedidosMap.has(pid))
      )
    );
    if (extraPedidoIds.length > 0) {
      const extraSnaps = await Promise.all(
        extraPedidoIds.map((pid) => transaction.get(doc(db, 'pedidos', String(pid))))
      );
      for (let i = 0; i < extraPedidoIds.length; i++) {
        if (extraSnaps[i].exists()) {
          pedidosMap.set(extraPedidoIds[i], extraSnaps[i].data() as Pedido);
        }
      }
    }

    // Si se pidieron pedidos concretos, verificar que tengan al menos 1 bulto sin entregar
    if (pedidoIdsSolicitados.length > 0) {
      const hayBultosPendientes = (envioEfectivo.bultos || []).some(
        (b) => objetivoSet.has(b.pedidoId) && b.entregado !== true
      );
      if (!hayBultosPendientes) {
        throw new Error('Los bultos seleccionados ya estaban marcados como entregados.');
      }
    }

    // 3. Marcar entregado = true y entregadoEn en los bultos de los pedidos seleccionados
    const bultosActualizadosBase: BultoEnvio[] = (envioEfectivo.bultos || []).map((b, idx) => {
      const esObjetivo = objetivoSet.has(b.pedidoId);
      const bConEntrega: BultoEnvio =
        esObjetivo && b.entregado !== true
          ? {
              ...b,
              entregado: true,
              entregadoEn: ahoraTs,
            }
          : { ...b };
      return sanitizarBultoEnvio(bConEntrega, idx + 1);
    });

    // 4. Actualizar líneas e historial de los pedidos afectados en memoria (pedidosMapFinal)
    const pedidosMapFinal = new Map<number, Pedido>(pedidosMap);
    const pedidosCompletados: number[] = [];
    const pedidosParciales: number[] = [];

    const borradorPedidos: Array<{
      pid: number;
      pedidoOriginal: Pedido;
      lineasSerializadas: Record<string, unknown>[];
      estadoFinal: Pedido['estado'];
      historialFinal: Record<string, unknown>[];
    }> = [];

    for (const pid of pedidoIdsObjetivo) {
      const pedidoData = pedidosMap.get(pid);
      if (!pedidoData) continue;

      const bultosDePedido = bultosActualizadosBase.filter((b) => b.pedidoId === pid);
      const lineaIdsDeBultos = new Set(
        bultosDePedido.map((b) => b.lineaId).filter((id): id is string => Boolean(id))
      );

      // Si no había lineaId guardado, emparejar bultos por índice disponible
      const bultosSinLineaId = bultosDePedido.filter((b) => !b.lineaId);
      const usadosPorFallback = new Set<number>();
      for (const bSin of bultosSinLineaId) {
        const idxMatch = (pedidoData.lineas || []).findIndex(
          (l, lIdx) =>
            !usadosPorFallback.has(lIdx) &&
            (l.envioId === envioNumId || !l.envioId) &&
            bultoCoincideConLineaEntrega(bSin, l)
        );
        if (idxMatch >= 0) usadosPorFallback.add(idxMatch);
      }

      const nuevasLineasTyped: LineaPedido[] = [];
      const nuevasLineasSerializadas: Record<string, unknown>[] = [];
      const numerosBultosEntregadosAhora: number[] = [];
      const totalLineasPedido = (pedidoData.lineas || []).length;

      (pedidoData.lineas || []).forEach((l, lIdx) => {
        const perteneceAEnvio =
          l.envioId === envioNumId ||
          (lineaIdsDeBultos.has(l.id) && (!l.envioId || l.envioId === envioNumId)) ||
          usadosPorFallback.has(lIdx);

        if (perteneceAEnvio) {
          const recienEntregada = l.entregado !== true;
          const entregadoEnFinal = recienEntregada
            ? ahoraTs
            : l.entregadoEn || ahoraTs;

          if (recienEntregada) {
            const numBulto =
              typeof l.numeroBultoPedido === 'number' &&
              Number.isInteger(l.numeroBultoPedido) &&
              l.numeroBultoPedido >= 1 &&
              l.numeroBultoPedido <= totalLineasPedido
                ? l.numeroBultoPedido
                : lIdx + 1;
            numerosBultosEntregadosAhora.push(numBulto);
          }

          const objSer = sanitizarLineaPedido(l, {
            envioId: envioNumId,
            entregado: true,
            entregadoEn: entregadoEnFinal,
          });
          nuevasLineasSerializadas.push(objSer);
          nuevasLineasTyped.push({
            ...l,
            envioId: envioNumId,
            entregado: true,
            entregadoEn: entregadoEnFinal,
          });
        } else {
          nuevasLineasSerializadas.push(sanitizarLineaPedido(l));
          nuevasLineasTyped.push({ ...l });
        }
      });

      const entregadasTotal = nuevasLineasTyped.filter((l) => l.entregado === true).length;
      const todasEntregadas = totalLineasPedido > 0 && entregadasTotal === totalLineasPedido;

      if (pedidoData.estado === 'Entregado' && !esAdmin) {
        // Un usuario no-admin no puede reescribir un pedido ya Entregado según firestore.rules
        continue;
      }

      let estadoFinal: Pedido['estado'] = pedidoData.estado;
      let historialPedido: Record<string, unknown>[];

      if (todasEntregadas) {
        estadoFinal = 'Entregado';
        historialPedido = serializarHistorialPedido([
          ...(pedidoData.historialEstados || []),
          {
            estado: 'Entregado',
            fecha: ahoraTs,
            usuario: nombreUsuario,
            nota: 'Entrega completa',
          },
        ]);
        if (pedidoData.estado !== 'Entregado') {
          pedidosCompletados.push(pid);
        }
      } else {
        const faltanPed = Math.max(0, totalLineasPedido - entregadasTotal);
        const listaNums =
          numerosBultosEntregadosAhora.length > 0
            ? numerosBultosEntregadosAhora
            : bultosDePedido
                .map((b) => b.numeroBultoPedido)
                .filter((n): n is number => typeof n === 'number' && n >= 1);
        const textoBultos =
          listaNums.length <= 1
            ? `bulto ${listaNums[0] || 1} de ${totalLineasPedido}`
            : `bultos ${listaNums.join(', ')} de ${totalLineasPedido}`;
        const notaIncompletaPed = `Entrega incompleta: ${textoBultos}, ${
          faltanPed === 1 ? 'falta 1' : `faltan ${faltanPed}`
        }`;

        historialPedido = serializarHistorialPedido([
          ...(pedidoData.historialEstados || []),
          {
            estado: pedidoData.estado,
            fecha: ahoraTs,
            usuario: nombreUsuario,
            nota: notaIncompletaPed,
          },
        ]);
        if (pedidoData.estado !== 'Entregado') {
          pedidosParciales.push(pid);
        }
      }

      const pedActualizado: Pedido = {
        ...pedidoData,
        estado: estadoFinal,
        lineas: nuevasLineasTyped,
      };
      pedidosMapFinal.set(pid, pedActualizado);

      borradorPedidos.push({
        pid,
        pedidoOriginal: pedidoData,
        lineasSerializadas: nuevasLineasSerializadas,
        estadoFinal,
        historialFinal: historialPedido,
      });
    }

    // 5. Recalcular resumenPedidos y determinar nuevo estado del envío actual y otros envíos relacionados
    const resumenActual = construirResumenYEnriquecerEnvio(
      { id: envioNumId, bultos: bultosActualizadosBase },
      pedidosMapFinal
    );

    const todosBultosEntregadosActual =
      resumenActual.bultos.length === 0 ||
      resumenActual.bultos.every((b) => b.entregado === true);
    const algunPedidoIncompletoActual = resumenActual.resumenPedidos.some(
      (r) => r.faltan > 0
    );
    const nuevoEstadoEnvio: EstadoEnvio =
      todosBultosEntregadosActual && !algunPedidoIncompletoActual
        ? 'Entregado'
        : 'Enviado';

    const notaIncompleta = construirNotaEntregaIncompleta({
      resumenPedidos: resumenActual.resumenPedidos,
    });

    const historialEnvioActualBase = [...(envioOriginal.historialEstados || [])];
    if (nuevoEstadoEnvio === 'Entregado') {
      historialEnvioActualBase.push({
        estado: 'Entregado',
        fecha: ahoraTs,
        usuario: nombreUsuario,
        ...(notaIncompleta ? { nota: notaIncompleta } : {}),
      });
    } else {
      const partesNota: string[] = [];
      if (pedidosCompletados.length > 0) {
        partesNota.push(
          `completado(s): ${pedidosCompletados.map((p) => `#${p}`).join(', ')}`
        );
      }
      if (pedidosParciales.length > 0) {
        partesNota.push(
          `parcial(es): ${pedidosParciales.map((p) => `#${p}`).join(', ')}`
        );
      }
      const notaParcial =
        partesNota.length > 0
          ? `Entrega parcial de pedidos (${partesNota.join(' · ')})`
          : 'Entrega parcial registrada';
      historialEnvioActualBase.push({
        estado: 'Enviado',
        fecha: ahoraTs,
        usuario: nombreUsuario,
        nota: notaParcial,
      });
    }
    const historialEnvioActualSerializado = serializarHistorialEnvio(
      historialEnvioActualBase
    );

    const envioActualizadoParaRecalculo: Envio = {
      ...envioEfectivo,
      estado: nuevoEstadoEnvio,
      bultos: resumenActual.bultos,
      resumenPedidos: resumenActual.resumenPedidos,
    };

    const enviosRelacionadosCerrados: number[] = [];
    const actualizacionesOtrosEnvios: Array<{
      ref: ReturnType<typeof doc>;
      payload: Record<string, unknown>;
      envioActualizado: Envio;
    }> = [];
    const enviosSinCambiosParaRecalculo: Envio[] = [];

    for (const otroEnvio of otrosEnviosExistentes) {
      const bloqueadoOperador = !esAdmin && !esNacex && otroEnvio.estado === 'Entregado';
      if (bloqueadoOperador) {
        enviosSinCambiosParaRecalculo.push(otroEnvio);
        continue;
      }

      const resOtro = construirResumenYEnriquecerEnvio(otroEnvio, pedidosMapFinal);
      const otroTodosEntregados =
        resOtro.bultos.length > 0 && resOtro.bultos.every((b) => b.entregado === true);
      const otroAlgunoIncompleto = resOtro.resumenPedidos.some((r) => r.faltan > 0);
      const cerrarOtroEnvio =
        otroEnvio.estado === 'Enviado' && otroTodosEntregados && !otroAlgunoIncompleto;

      if (cerrarOtroEnvio) {
        const historialOtro = serializarHistorialEnvio([
          ...(otroEnvio.historialEstados || []),
          {
            estado: 'Entregado',
            fecha: ahoraTs,
            usuario: nombreUsuario,
            nota: `Completado al entregar el bulto pendiente en envío #${envioNumId}`,
          },
        ]);
        enviosRelacionadosCerrados.push(otroEnvio.id);
        actualizacionesOtrosEnvios.push({
          ref: doc(db, 'envios', String(otroEnvio.id)),
          payload: {
            estado: 'Entregado',
            bultos: resOtro.bultos,
            resumenPedidos: resOtro.resumenPedidos,
            historialEstados: historialOtro,
            actualizadoEn: serverTimestamp(),
          },
          envioActualizado: {
            ...otroEnvio,
            estado: 'Entregado',
            bultos: resOtro.bultos,
            resumenPedidos: resOtro.resumenPedidos,
          },
        });
      } else if (
        !sonBultosIguales(otroEnvio.bultos, resOtro.bultos) ||
        !sonResumenesIguales(otroEnvio.resumenPedidos, resOtro.resumenPedidos)
      ) {
        actualizacionesOtrosEnvios.push({
          ref: doc(db, 'envios', String(otroEnvio.id)),
          payload: {
            bultos: resOtro.bultos,
            resumenPedidos: resOtro.resumenPedidos,
            actualizadoEn: serverTimestamp(),
          },
          envioActualizado: {
            ...otroEnvio,
            bultos: resOtro.bultos,
            resumenPedidos: resOtro.resumenPedidos,
          },
        });
      } else {
        enviosSinCambiosParaRecalculo.push(otroEnvio);
      }
    }

    const enviosParaRecalculo: Envio[] = [
      envioActualizadoParaRecalculo,
      ...actualizacionesOtrosEnvios.map((a) => a.envioActualizado),
      ...enviosSinCambiosParaRecalculo,
    ];

    // 6. Preparar escrituras en pedidos (Nacex solo toca estado, historialEstados, lineas, actualizadoEn)
    const actualizacionesPedidos: Array<{
      ref: ReturnType<typeof doc>;
      payload: Record<string, unknown>;
    }> = [];

    for (const itemPed of borradorPedidos) {
      const payloadPedido: Record<string, unknown> = {
        estado: itemPed.estadoFinal,
        historialEstados: itemPed.historialFinal,
        lineas: itemPed.lineasSerializadas,
        actualizadoEn: serverTimestamp(),
      };

      if (!esNacex) {
        const tieneOtrosEnviosNoCargados = (itemPed.pedidoOriginal.imputacionesEnvio || []).some(
          (imp) => imp.envioId !== envioNumId && !otrosEnvioIds.includes(imp.envioId)
        );
        if (tieneOtrosEnviosNoCargados) {
          const restoImps = (itemPed.pedidoOriginal.imputacionesEnvio || []).filter(
            (imp) => imp.envioId !== envioNumId
          );
          const recalcEste = prepararActualizacionImputacionesPedido(itemPed.pedidoOriginal, [
            envioActualizadoParaRecalculo,
          ]);
          const combinadas = [...restoImps, ...recalcEste.imputacionesEnvio].sort(
            (a, b) => a.envioId - b.envioId
          );
          const manuales = itemPed.pedidoOriginal.imputacionesManuales || [];
          const sumaEnv = combinadas.reduce((acc, x) => acc + (x.importe || 0), 0);
          const sumaMan = manuales.reduce((acc, x) => acc + (x.importe || 0), 0);
          const personas = Array.from(
            new Set(
              [...combinadas.map((x) => x.persona), ...manuales.map((x) => x.persona)]
                .map((p) => p.trim())
                .filter(Boolean)
            )
          )
            .join(', ')
            .slice(0, 120);
          payloadPedido.imputacionesEnvio = combinadas;
          payloadPedido.importeTotal = redondearImporte(sumaEnv + sumaMan);
          payloadPedido.personaEnvio = personas;
        } else {
          const recalc = prepararActualizacionImputacionesPedido(
            itemPed.pedidoOriginal,
            enviosParaRecalculo
          );
          payloadPedido.imputacionesEnvio = recalc.imputacionesEnvio;
          payloadPedido.importeTotal = recalc.importeTotal;
          payloadPedido.personaEnvio = recalc.personaEnvio;
        }
      }

      actualizacionesPedidos.push({
        ref: doc(db, 'pedidos', String(itemPed.pid)),
        payload: payloadPedido,
      });
    }

    // 6.5. Si es Admin/Operador, pre-leer docs entregasNacex en la fase de lectura antes de escribir
    const snapshotsEntregasNacex = new Map<string, EntregaNacex>();
    if (!esNacex) {
      const enviosASync = [
        envioActualizadoParaRecalculo,
        ...actualizacionesOtrosEnvios.map((a) => a.envioActualizado),
      ];
      const entregaIdsALeer = recolectarIdsEntregasNacexParaLectura(
        enviosASync,
        entregasNacexPre,
        pedidosMapFinal
      );
      if (entregaIdsALeer.length > 0) {
        const entregaSnaps = await Promise.all(
          entregaIdsALeer.map((id) => transaction.get(doc(db, 'entregasNacex', id)))
        );
        for (const s of entregaSnaps) {
          if (s.exists()) {
            snapshotsEntregasNacex.set(s.id, {
              ...(s.data() as Omit<EntregaNacex, 'id'>),
              id: s.id,
            });
          }
        }
      }
    }

    // 7. Ejecutar TODAS las escrituras atómicamente (todas las lecturas ya terminaron)
    if (!esNacex && opciones?.actualizacionEnvio) {
      transaction.update(envioRef, {
        referencia: envioEfectivo.referencia,
        fecha: envioEfectivo.fecha,
        importe: envioEfectivo.importe,
        personaEnvio: envioEfectivo.personaEnvio,
        calcularImporteDesdeBultos: Boolean(envioEfectivo.calcularImporteDesdeBultos),
        estado: nuevoEstadoEnvio,
        bultos: resumenActual.bultos,
        resumenPedidos: resumenActual.resumenPedidos,
        historialEstados: historialEnvioActualSerializado,
        actualizadoEn: serverTimestamp(),
      });
    } else {
      transaction.update(envioRef, {
        estado: nuevoEstadoEnvio,
        bultos: resumenActual.bultos,
        resumenPedidos: resumenActual.resumenPedidos,
        historialEstados: historialEnvioActualSerializado,
        actualizadoEn: serverTimestamp(),
      });
    }

    for (const actOtro of actualizacionesOtrosEnvios) {
      transaction.update(actOtro.ref, actOtro.payload);
    }

    for (const actPed of actualizacionesPedidos) {
      transaction.update(actPed.ref, actPed.payload);
    }

    if (!esNacex) {
      aplicarSyncEntregasNacexEnTx(
        transaction,
        envioActualizadoParaRecalculo,
        snapshotsEntregasNacex,
        pedidosMapFinal
      );
      for (const actOtro of actualizacionesOtrosEnvios) {
        aplicarSyncEntregasNacexEnTx(
          transaction,
          actOtro.envioActualizado,
          snapshotsEntregasNacex,
          pedidosMapFinal
        );
      }
    }

    return {
      envioId: envioNumId,
      nuevoEstadoEnvio,
      pedidosCompletados,
      pedidosParciales,
      enviosRelacionadosCerrados,
      notaIncompleta,
    };
  });
}

/**
 * Marca todos los pedidos pendientes de un envío como entregados usando la misma transacción
 * unificada (`marcarPedidosEntregados`). Se usa desde la sección Envíos al pasar un envío a "Entregado".
 */
export async function marcarEnvioEntregado(
  envioId: number | string,
  usuario: string,
  opciones?: OpcionesEntregaEnvio
): Promise<ResultadoEntregaEnvio> {
  return marcarPedidosEntregados(envioId, [], usuario, opciones);
}

/**
 * Revierte atómicamente la entrega cuando un administrador cambia un envío
 * de "Entregado" a otro estado: marca entregado = false en los bultos del envío y en las líneas
 * de sus pedidos, devuelve a "Enviado" los pedidos que habían pasado a "Entregado" y sincroniza
 * el estado/imputaciones del envío en todos los pedidos afectados.
 */
export async function revertirEntregaEnvio(
  envioId: number | string,
  usuario: string,
  nuevoEstado: EstadoEnvio,
  actualizacionEnvio?: ActualizacionEnvioInline
): Promise<ResultadoReversionEnvio> {
  if (nuevoEstado === 'Entregado') {
    throw new Error(
      'El nuevo estado para revertir una entrega debe ser distinto de Entregado.'
    );
  }

  const envioNumId = Math.max(1, Math.trunc(Number(envioId) || 0));
  const envioDocId = String(envioNumId);
  const nombreUsuario =
    (usuario || 'Administrador').trim().slice(0, 120) || 'Administrador';
  const ahoraTs = Timestamp.now();

  let candidatosEnvioIds: number[] = [];
  if (actualizacionEnvio?.bultos) {
    try {
      candidatosEnvioIds = await buscarEnvioIdsParaPedidos(
        actualizacionEnvio.bultos.map((b) => b.pedidoId)
      );
    } catch {
      candidatosEnvioIds = [];
    }
  } else {
    candidatosEnvioIds = await predescubrirEnviosRelacionados(envioNumId, [], false);
  }

  const entregasNacexPre = await prebuscarEntregasNacexPorEnvios([
    envioNumId,
    ...candidatosEnvioIds,
  ]).catch(() => [] as EntregaNacex[]);

  return runTransaction(db, async (transaction) => {
    const envioRef = doc(db, 'envios', envioDocId);
    const envioSnap = await transaction.get(envioRef);

    if (!envioSnap.exists()) {
      throw new Error(`El envío #${envioNumId} ya no existe.`);
    }

    const envioOriginal = envioSnap.data() as Envio;
    if (envioOriginal.estado !== 'Entregado') {
      throw new Error(`El envío #${envioNumId} ya no está en estado Entregado.`);
    }

    const envioEfectivoBase = aplicarActualizacionAEnvio(
      envioOriginal,
      nuevoEstado,
      actualizacionEnvio
    );
    const envioEfectivo: Envio = {
      ...envioEfectivoBase,
      bultos: (envioEfectivoBase.bultos || []).map((b, idx) =>
        sanitizarBultoEnvio(
          {
            ...b,
            entregado: false,
            entregadoEn: undefined,
          },
          idx + 1
        )
      ),
    };

    const pedidoIds = Array.from(
      new Set(
        (envioEfectivo.bultos || [])
          .map((b) => Number(b.pedidoId))
          .filter((pid) => Number.isInteger(pid) && pid > 0)
      )
    );

    const otrosEnvioIds = candidatosEnvioIds.filter((eid) => eid !== envioNumId);

    const [pedidoSnaps, otrosEnvioSnaps] = await Promise.all([
      Promise.all(pedidoIds.map((pid) => transaction.get(doc(db, 'pedidos', String(pid))))),
      Promise.all(otrosEnvioIds.map((eid) => transaction.get(doc(db, 'envios', String(eid))))),
    ]);

    const otrosEnviosExistentes: Envio[] = otrosEnvioSnaps
      .filter((s) => s.exists())
      .map((s) => s.data() as Envio);

    const pedidosMapForResumen = new Map<number, Pedido>();
    for (let i = 0; i < pedidoIds.length; i++) {
      const snap = pedidoSnaps[i];
      if (snap.exists()) {
        pedidosMapForResumen.set(pedidoIds[i], snap.data() as Pedido);
      }
    }

    const extraPedidoIds = Array.from(
      new Set(
        otrosEnviosExistentes
          .flatMap((e) => (e.bultos || []).map((b) => Math.trunc(Number(b.pedidoId))))
          .filter((pid) => Number.isInteger(pid) && pid > 0 && !pedidosMapForResumen.has(pid))
      )
    );
    if (extraPedidoIds.length > 0) {
      const extraSnaps = await Promise.all(
        extraPedidoIds.map((pid) => transaction.get(doc(db, 'pedidos', String(pid))))
      );
      for (let i = 0; i < extraPedidoIds.length; i++) {
        if (extraSnaps[i].exists()) {
          pedidosMapForResumen.set(extraPedidoIds[i], extraSnaps[i].data() as Pedido);
        }
      }
    }

    const pedidosMapFinal = new Map<number, Pedido>(pedidosMapForResumen);
    const pedidosRevertidos: number[] = [];
    const borradorPedidosRev: Array<{
      pedidoData: Pedido;
      nuevasLineas: Record<string, unknown>[];
      revertidoAEnviado: boolean;
    }> = [];

    for (let i = 0; i < pedidoIds.length; i++) {
      const snap = pedidoSnaps[i];
      if (!snap.exists()) continue;

      const pedidoData = snap.data() as Pedido;
      const bultosDePedido = (envioEfectivo.bultos || []).filter(
        (b) => b.pedidoId === pedidoData.id
      );
      const lineaIdsDeBultos = new Set(
        bultosDePedido.map((b) => b.lineaId).filter((id): id is string => Boolean(id))
      );

      let algunaLineaDeEsteEnvio = false;
      const nuevasLineasTyped: LineaPedido[] = [];
      const nuevasLineas = (pedidoData.lineas || []).map((l) => {
        const perteneceAEnvio =
          l.envioId === envioNumId ||
          (lineaIdsDeBultos.has(l.id) && (!l.envioId || l.envioId === envioNumId));

        if (perteneceAEnvio) {
          algunaLineaDeEsteEnvio = true;
          const copia = { ...l, entregado: false };
          delete copia.entregadoEn;
          nuevasLineasTyped.push(copia);
          return sanitizarLineaPedido(l, {
            entregado: false,
            limpiarEntregadoEn: true,
          });
        }
        nuevasLineasTyped.push({ ...l });
        return sanitizarLineaPedido(l);
      });

      if (!algunaLineaDeEsteEnvio) continue;

      const revertidoAEnviado = pedidoData.estado === 'Entregado';
      pedidosMapFinal.set(pedidoData.id, {
        ...pedidoData,
        estado: revertidoAEnviado ? 'Enviado' : pedidoData.estado,
        lineas: nuevasLineasTyped,
      });

      borradorPedidosRev.push({
        pedidoData,
        nuevasLineas,
        revertidoAEnviado,
      });
    }

    const resumenRev = construirResumenYEnriquecerEnvio(envioEfectivo, pedidosMapFinal);
    const envioConResumenRev: Envio = {
      ...envioEfectivo,
      bultos: resumenRev.bultos,
      resumenPedidos: resumenRev.resumenPedidos,
    };

    const enviosParaRecalculo: Envio[] = [
      envioConResumenRev,
      ...otrosEnviosExistentes,
    ];

    const actualizacionesPedidos: Array<{
      ref: ReturnType<typeof doc>;
      payload: Record<string, unknown>;
    }> = [];

    for (const item of borradorPedidosRev) {
      const { pedidoData, nuevasLineas, revertidoAEnviado } = item;
      let camposImputacion: Record<string, unknown> = {};
      const tieneOtrosEnviosSinCargar = (pedidoData.imputacionesEnvio || []).some(
        (imp) => imp.envioId !== envioNumId && !otrosEnvioIds.includes(imp.envioId)
      );

      if (tieneOtrosEnviosSinCargar) {
        const restoImps = (pedidoData.imputacionesEnvio || []).filter(
          (imp) => imp.envioId !== envioNumId
        );
        const recalcEste = prepararActualizacionImputacionesPedido(pedidoData, [
          envioConResumenRev,
        ]);
        const combinadas = [...restoImps, ...recalcEste.imputacionesEnvio].sort(
          (a, b) => a.envioId - b.envioId
        );
        const manuales = pedidoData.imputacionesManuales || [];
        const sumaEnv = combinadas.reduce((acc, x) => acc + (x.importe || 0), 0);
        const sumaMan = manuales.reduce((acc, x) => acc + (x.importe || 0), 0);
        const personas = Array.from(
          new Set(
            [...combinadas.map((x) => x.persona), ...manuales.map((x) => x.persona)]
              .map((p) => p.trim())
              .filter(Boolean)
          )
        )
          .join(', ')
          .slice(0, 120);
        camposImputacion = {
          imputacionesEnvio: combinadas,
          importeTotal: redondearImporte(sumaEnv + sumaMan),
          personaEnvio: personas,
        };
      } else {
        const recalc = prepararActualizacionImputacionesPedido(
          pedidoData,
          enviosParaRecalculo
        );
        camposImputacion = {
          imputacionesEnvio: recalc.imputacionesEnvio,
          importeTotal: recalc.importeTotal,
          personaEnvio: recalc.personaEnvio,
        };
      }

      if (revertidoAEnviado) {
        const historialPedido = serializarHistorialPedido([
          ...(pedidoData.historialEstados || []),
          {
            estado: 'Enviado',
            fecha: ahoraTs,
            usuario: nombreUsuario,
            nota: `Entrega revertida por cambio en envío #${envioNumId}`,
          },
        ]);

        actualizacionesPedidos.push({
          ref: doc(db, 'pedidos', String(pedidoData.id)),
          payload: {
            estado: 'Enviado',
            historialEstados: historialPedido,
            lineas: nuevasLineas,
            ...camposImputacion,
            actualizadoEn: serverTimestamp(),
          },
        });
        pedidosRevertidos.push(pedidoData.id);
      } else {
        actualizacionesPedidos.push({
          ref: doc(db, 'pedidos', String(pedidoData.id)),
          payload: {
            lineas: nuevasLineas,
            ...camposImputacion,
            actualizadoEn: serverTimestamp(),
          },
        });
      }
    }

    const historialEnvio = serializarHistorialEnvio([
      ...(envioOriginal.historialEstados || []),
      {
        estado: nuevoEstado,
        fecha: ahoraTs,
        usuario: nombreUsuario,
      },
    ]);

    const envioConResumenRevFinal: Envio = {
      ...envioConResumenRev,
      estado: nuevoEstado,
    };

    const otrosEnviosActualizadosRev: Envio[] = [];
    for (const otroEnvio of otrosEnviosExistentes) {
      const resOtro = construirResumenYEnriquecerEnvio(otroEnvio, pedidosMapFinal);
      if (
        !sonBultosIguales(otroEnvio.bultos, resOtro.bultos) ||
        !sonResumenesIguales(otroEnvio.resumenPedidos, resOtro.resumenPedidos)
      ) {
        otrosEnviosActualizadosRev.push({
          ...otroEnvio,
          bultos: resOtro.bultos,
          resumenPedidos: resOtro.resumenPedidos,
        });
      }
    }

    const entregaIdsALeer = recolectarIdsEntregasNacexParaLectura(
      [envioConResumenRevFinal, ...otrosEnviosActualizadosRev],
      entregasNacexPre,
      pedidosMapFinal
    );
    const snapshotsEntregasNacex = new Map<string, EntregaNacex>();
    if (entregaIdsALeer.length > 0) {
      const entregaSnaps = await Promise.all(
        entregaIdsALeer.map((id) => transaction.get(doc(db, 'entregasNacex', id)))
      );
      for (const s of entregaSnaps) {
        if (s.exists()) {
          snapshotsEntregasNacex.set(s.id, {
            ...(s.data() as Omit<EntregaNacex, 'id'>),
            id: s.id,
          });
        }
      }
    }

    if (actualizacionEnvio) {
      transaction.update(envioRef, {
        referencia: envioConResumenRev.referencia,
        fecha: envioConResumenRev.fecha,
        importe: envioConResumenRev.importe,
        personaEnvio: envioConResumenRev.personaEnvio,
        bultos: envioConResumenRev.bultos,
        resumenPedidos: envioConResumenRev.resumenPedidos,
        calcularImporteDesdeBultos: Boolean(envioConResumenRev.calcularImporteDesdeBultos),
        estado: nuevoEstado,
        historialEstados: historialEnvio,
        actualizadoEn: serverTimestamp(),
      });
    } else {
      transaction.update(envioRef, {
        bultos: envioConResumenRev.bultos,
        resumenPedidos: envioConResumenRev.resumenPedidos,
        estado: nuevoEstado,
        historialEstados: historialEnvio,
        actualizadoEn: serverTimestamp(),
      });
    }

    for (const otroEnvioAct of otrosEnviosActualizadosRev) {
      transaction.update(doc(db, 'envios', String(otroEnvioAct.id)), {
        bultos: otroEnvioAct.bultos,
        resumenPedidos: otroEnvioAct.resumenPedidos,
        actualizadoEn: serverTimestamp(),
      });
    }

    for (const act of actualizacionesPedidos) {
      transaction.update(act.ref, act.payload);
    }

    aplicarSyncEntregasNacexEnTx(
      transaction,
      envioConResumenRevFinal,
      snapshotsEntregasNacex,
      pedidosMapFinal
    );
    for (const otroEnvioAct of otrosEnviosActualizadosRev) {
      aplicarSyncEntregasNacexEnTx(
        transaction,
        otroEnvioAct,
        snapshotsEntregasNacex,
        pedidosMapFinal
      );
    }

    return {
      envioId: envioNumId,
      pedidosRevertidos,
    };
  });
}

export interface UsuarioEntregaPersona {
  uid: string;
  nombre: string;
  rol?: RolUsuario;
  esAdmin?: boolean;
}

export interface ResultadoConfirmacionNacex {
  entregaId: string;
  envioId: number;
  pedidoId: number;
  personaEnvio: string;
  registradoPor?: string;
}

/**
 * Confirma en una única transacción atómica sobre `entregasNacex/{entregaId}`
 * que la Persona de envío ha entregado ese pedido a Nacex.
 * - NO lee ni modifica `envios` ni `pedidos`.
 */
export async function confirmarEntregaNacex(
  entregaId: string,
  usuario: UsuarioEntregaPersona | string
): Promise<ResultadoConfirmacionNacex> {
  const docId = String(entregaId || '').trim();
  if (!docId) {
    throw new Error('Identificador de entrega a Nacex inválido.');
  }

  const uidQuienPulso =
    typeof usuario === 'string'
      ? (auth.currentUser?.uid || '').trim().slice(0, 128)
      : String(usuario.uid || auth.currentUser?.uid || '').trim().slice(0, 128);
  const nombreQuienPulso =
    (typeof usuario === 'string' ? usuario : usuario.nombre || 'Persona de envío')
      .trim()
      .slice(0, 120) || 'Persona de envío';
  const esAdmin =
    typeof usuario === 'object' && usuario !== null
      ? usuario.rol === 'admin' || Boolean(usuario.esAdmin)
      : false;

  if (!uidQuienPulso) {
    throw new Error('No se pudo identificar al usuario autenticado para confirmar la entrega a Nacex.');
  }

  return runTransaction(db, async (transaction) => {
    const ref = doc(db, 'entregasNacex', docId);
    const snap = await transaction.get(ref);

    if (!snap.exists()) {
      throw new Error('Este pedido pendiente de entregar a Nacex ya no existe.');
    }

    const entrega = snap.data() as Omit<EntregaNacex, 'id'>;
    if (entrega.estado !== 'Pendiente') {
      throw new Error(
        entrega.estado === 'Entregado'
          ? `El pedido #${entrega.pedidoId} ya fue confirmado como entregado a Nacex.`
          : `El pedido #${entrega.pedidoId} ya no está pendiente (estado actual: "${entrega.estado}").`
      );
    }

    const personaEntrega = (entrega.personaEnvio || nombreQuienPulso).trim().slice(0, 120);
    const registradoPorValor =
      esAdmin && !personasEnvioCoinciden(nombreQuienPulso, personaEntrega)
        ? nombreQuienPulso.slice(0, 120)
        : undefined;

    const payload: Record<string, unknown> = {
      estado: 'Entregado',
      entregadoANacexEn: serverTimestamp(),
      entregadoANacexPor: esAdmin ? personaEntrega : nombreQuienPulso,
      entregadoANacexUid: uidQuienPulso,
      modificadoTrasEntrega: false,
      actualizadoEn: serverTimestamp(),
      ...(registradoPorValor ? { registradoPor: registradoPorValor } : {}),
    };

    transaction.update(ref, payload);

    return {
      entregaId: docId,
      envioId: entrega.envioId,
      pedidoId: entrega.pedidoId,
      personaEnvio: personaEntrega,
      ...(registradoPorValor ? { registradoPor: registradoPorValor } : {}),
    };
  });
}
