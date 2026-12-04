import {
  Transaction,
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import { EntregaNacex, Envio, Pedido } from '../types/pedido';
import {
  construirOperacionesSyncEntregasNacex,
  prepararActualizacionImputacionesPedido,
  traducirErrorSincronizacion,
} from './sincronizacionPure';

export * from './sincronizacionPure';

const MAX_PEDIDOS_POR_TRANSACCION = 300;
const MAX_OPERACIONES_LOTE = 400;

/**
 * Obtiene los IDs de todos los envíos existentes en Firestore que contienen algún bulto
 * perteneciente a cualquiera de los `pedidoIds` indicados.
 */
export async function buscarEnvioIdsParaPedidos(pedidoIds: number[]): Promise<number[]> {
  const objetivos = new Set(
    pedidoIds.filter((id) => Number.isInteger(id) && id > 0)
  );
  if (objetivos.size === 0) return [];

  const snap = await getDocs(collection(db, 'envios'));
  const envioIds = new Set<number>();
  for (const docSnap of snap.docs) {
    const envio = docSnap.data() as Envio;
    if ((envio.bultos || []).some((b) => objetivos.has(b.pedidoId))) {
      envioIds.add(envio.id);
    }
  }
  return Array.from(envioIds);
}

/**
 * Recalcula `imputacionesEnvio`, `importeTotal` y `personaEnvio` de todos los pedidos indicados
 * leyendo siempre el estado actual de sus envíos en transacciones atómicas (lotes <= 400).
 * Si ocurre un error en un lote, no se aplican escrituras parciales en ese lote y se lanza un error claro.
 */
export async function recalcularPedidos(pedidoIds: number[]): Promise<number> {
  const idsUnicos = Array.from(
    new Set(
      pedidoIds
        .map((id) => Math.trunc(Number(id)))
        .filter((id) => Number.isInteger(id) && id > 0)
    )
  );
  if (idsUnicos.length === 0) return 0;

  try {
    const envioIdsRelacionados = await buscarEnvioIdsParaPedidos(idsUnicos);
    const tamanoLote = Math.min(
      MAX_OPERACIONES_LOTE,
      Math.max(50, MAX_PEDIDOS_POR_TRANSACCION)
    );

    let totalActualizados = 0;

    for (let i = 0; i < idsUnicos.length; i += tamanoLote) {
      const trozoIds = idsUnicos.slice(i, i + tamanoLote);

      await runTransaction(db, async (transaction) => {
        const pedidoRefs = trozoIds.map((pid) => doc(db, 'pedidos', String(pid)));
        const envioRefs = envioIdsRelacionados.map((eid) => doc(db, 'envios', String(eid)));

        const [pedidoSnaps, envioSnaps] = await Promise.all([
          Promise.all(pedidoRefs.map((ref) => transaction.get(ref))),
          Promise.all(envioRefs.map((ref) => transaction.get(ref))),
        ]);

        const enviosActuales: Envio[] = envioSnaps
          .filter((s) => s.exists())
          .map((s) => s.data() as Envio);

        for (let idx = 0; idx < trozoIds.length; idx++) {
          const snap = pedidoSnaps[idx];
          if (!snap.exists()) continue;

          const pedidoData = snap.data() as Pedido;
          const { imputacionesEnvio, importeTotal, personaEnvio } =
            prepararActualizacionImputacionesPedido(pedidoData, enviosActuales);

          transaction.update(pedidoRefs[idx], {
            imputacionesEnvio,
            importeTotal,
            personaEnvio,
            actualizadoEn: serverTimestamp(),
          });
          totalActualizados++;
        }
      });
    }

    return totalActualizados;
  } catch (error) {
    throw new Error(traducirErrorSincronizacion(error));
  }
}

export async function prebuscarEntregasNacexPorEnvios(
  envioIds: number[]
): Promise<EntregaNacex[]> {
  const idsUnicos = Array.from(
    new Set(
      (envioIds || [])
        .map((id) => Math.trunc(Number(id)))
        .filter((id) => Number.isInteger(id) && id > 0)
    )
  );
  if (idsUnicos.length === 0) return [];

  const encontrados: EntregaNacex[] = [];
  for (let i = 0; i < idsUnicos.length; i += 30) {
    const chunk = idsUnicos.slice(i, i + 30);
    const snap = await getDocs(
      query(collection(db, 'entregasNacex'), where('envioId', 'in', chunk))
    );
    for (const d of snap.docs) {
      encontrados.push({
        ...(d.data() as Omit<EntregaNacex, 'id'>),
        id: d.id,
      });
    }
  }
  return encontrados;
}

export async function prebuscarEntregasNacexPorPedido(
  pedidoId: number
): Promise<EntregaNacex[]> {
  const pid = Math.trunc(Number(pedidoId));
  if (!Number.isInteger(pid) || pid <= 0) return [];
  const snap = await getDocs(
    query(collection(db, 'entregasNacex'), where('pedidoId', '==', pid))
  );
  return snap.docs.map((d) => ({
    ...(d.data() as Omit<EntregaNacex, 'id'>),
    id: d.id,
  }));
}

export function aplicarSyncEntregasNacexEnTx(
  transaction: Transaction,
  envio: Pick<Envio, 'id' | 'referencia' | 'estado' | 'personaEnvio' | 'bultos'>,
  snapshotsPorId: Map<string, EntregaNacex>,
  pedidosMap?: Map<number, Pedido>,
  opciones?: { eliminado?: boolean }
): void {
  const existentesEnvio: EntregaNacex[] = [];
  for (const item of snapshotsPorId.values()) {
    if (item.envioId === envio.id) {
      existentesEnvio.push(item);
    }
  }

  const ops = construirOperacionesSyncEntregasNacex(
    envio,
    existentesEnvio,
    pedidosMap,
    opciones
  );

  for (const op of ops) {
    const ref = doc(db, 'entregasNacex', op.id);
    if (op.tipo === 'set' && op.data) {
      transaction.set(ref, op.data);
    } else if (op.tipo === 'update' && op.data) {
      transaction.update(ref, op.data);
    } else if (op.tipo === 'delete') {
      transaction.delete(ref);
    }
  }
}
