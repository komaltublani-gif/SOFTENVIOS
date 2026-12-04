import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  CloudOff,
  Loader2,
  LogOut,
  Moon,
  Package,
  Printer,
  RefreshCw,
  Search,
  Sun,
  Trash2,
  Truck,
  WifiOff,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocFromServer,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { EstadoBadge } from '../components/EstadoBadge';
import { ModalConfirmacion } from '../components/ModalConfirmacion';
import { ModalEtiquetasBultos } from '../components/ModalEtiquetasBultos';
import { useAuth } from '../context/AuthContext';
import { usePedidos } from '../context/PedidosContext';
import { OperationType, db, handleFirestoreError } from '../firebase';
import {
  marcarPedidosEntregados,
  traducirErrorTransaccionEntrega,
} from '../services/entregas';
import {
  esEnvioEntregadoParcialmente,
  esEnvioIncompleto,
  obtenerPersonaEfectivaBulto,
} from '../services/sincronizacion';
import { BultoEnvio, Envio, ResumenPedidoEnvio } from '../types/pedido';
import {
  EntregaOfflinePendiente,
  cargarColaEntregasOffline,
  cargarListaEnviadosCacheNacex,
  eliminarDeColaOffline,
  encolarEntregaOffline,
  esErrorDeConexionFirestore,
  generarIdColaEntrega,
  guardarColaEntregasOffline,
  guardarListaEnviadosCacheNacex,
} from '../utils/colaOfflineNacex';
import { formatearFechaHoraHistorial } from '../utils/fechas';

interface EnvioNacexItem {
  docId: string;
  envio: Envio;
}

interface SolicitudConfirmacionNacex {
  item: EnvioNacexItem;
  tipo: 'pedido_completo' | 'pedido_incompleto' | 'todos_completos';
  pedidoIds: number[];
  pedidoReferencia?: string;
  resumenIncompleto?: ResumenPedidoEnvio;
  bultosObjetivo: BultoEnvio[];
  paso: 1 | 2;
}

interface ConfigEtiquetasNacex {
  envios: Envio[];
  filtroPedidoId: number | null;
  filtroNumeroBulto: number | null;
}

const TIMEOUT_RED_MS = 8000;

function conTimeoutRed<T>(promesa: Promise<T>, ms: number = TIMEOUT_RED_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error('network-timeout: Sin respuesta del servidor Firestore'));
    }, ms);
    promesa.then(
      (valor) => {
        window.clearTimeout(timer);
        resolve(valor);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function extraerMillisActualizado(valor: unknown): number {
  if (!valor) return 0;
  if (typeof valor === 'number') return valor;
  if (valor instanceof Date) return valor.getTime();
  if (typeof valor === 'object') {
    const obj = valor as { toMillis?: () => number; seconds?: number };
    if (typeof obj.toMillis === 'function') {
      return obj.toMillis();
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000;
    }
  }
  return 0;
}

function ordenarEnviadosMasRecientePrimero(items: EnvioNacexItem[]): EnvioNacexItem[] {
  return [...items].sort((a, b) => {
    const msB = extraerMillisActualizado(b.envio.actualizadoEn);
    const msA = extraerMillisActualizado(a.envio.actualizadoEn);
    if (msB !== msA) return msB - msA;
    return b.envio.id - a.envio.id;
  });
}

function traducirErrorFirestoreNacex(error: unknown): string {
  const codigo =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  switch (codigo) {
    case 'permission-denied':
      return 'No tienes permisos para realizar esta operación o el estado del envío ya cambió en el servidor.';
    case 'unavailable':
    case 'deadline-exceeded':
      return 'Error de conexión con Firestore. Comprueba tu cobertura e inténtalo de nuevo.';
    case 'not-found':
      return 'El envío ya no existe en la base de datos.';
    default:
      if (esErrorDeConexionFirestore(error)) {
        return 'Error de red al conectar con Firestore. El envío permanece en la lista y no se ha modificado ningún pedido.';
      }
      return traducirErrorTransaccionEntrega(error);
  }
}

function registrarErrorPermisos(error: unknown, op: OperationType, ruta: string): void {
  const codigo =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  if (codigo === 'permission-denied') {
    try {
      handleFirestoreError(error, op, ruta);
    } catch {
      // handleFirestoreError registra el error estructurado en consola; la UI muestra el aviso claro
    }
  }
}

export const PanelNacexView: React.FC = () => {
  const { userProfile, cerrarSesion } = useAuth();
  const { tema, alternarTema, agregarToast } = usePedidos();

  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [colaPendiente, setColaPendiente] = useState<EntregaOfflinePendiente[]>(() =>
    cargarColaEntregasOffline()
  );
  const [sincronizando, setSincronizando] = useState(false);

  const [itemsEnviados, setItemsEnviados] = useState<EnvioNacexItem[]>(() =>
    ordenarEnviadosMasRecientePrimero(cargarListaEnviadosCacheNacex())
  );
  const [cargandoLista, setCargandoLista] = useState(true);
  const [filtroTexto, setFiltroTexto] = useState('');
  const [forzarTecladoNumerico, setForzarTecladoNumerico] = useState(false);
  const [errorOperacion, setErrorOperacion] = useState('');

  const [confirmacion, setConfirmacion] = useState<SolicitudConfirmacionNacex | null>(null);
  const [actualizandoKey, setActualizandoKey] = useState<string | null>(null);
  const [etiquetasConfig, setEtiquetasConfig] = useState<ConfigEtiquetasNacex | null>(null);

  const syncEnCursoRef = useRef(false);
  const esStandalone = userProfile?.rol === 'nacex';

  // Suscripción en tiempo real a la colección "envios" filtrando SOLO estado == "Enviado"
  useEffect(() => {
    if (!userProfile) {
      setCargandoLista(false);
      return;
    }

    setCargandoLista(true);
    const q = query(
      collection(db, 'envios'),
      where('estado', '==', 'Enviado')
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const lista = ordenarEnviadosMasRecientePrimero(
          snapshot.docs.map((docSnap) => ({
            docId: docSnap.id,
            envio: docSnap.data() as Envio,
          }))
        );
        setItemsEnviados(lista);
        guardarListaEnviadosCacheNacex(lista);
        setCargandoLista(false);
        setErrorOperacion((prev) => (prev.includes('permisos') ? '' : prev));
      },
      (error) => {
        setCargandoLista(false);
        if (esErrorDeConexionFirestore(error)) {
          const cache = ordenarEnviadosMasRecientePrimero(
            cargarListaEnviadosCacheNacex()
          );
          setItemsEnviados(cache);
          return;
        }
        registrarErrorPermisos(error, OperationType.LIST, 'envios');
        const msg = traducirErrorFirestoreNacex(error);
        setErrorOperacion(msg);
      }
    );

    return () => unsubscribe();
  }, [userProfile]);

  // Sincronización automática de entregas guardadas en localStorage al recuperar conexión
  const sincronizarColaPendiente = useCallback(
    async (silenciosoSiVacia: boolean = true) => {
      if (syncEnCursoRef.current || !userProfile) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      const colaActual = cargarColaEntregasOffline();
      if (colaActual.length === 0) {
        setColaPendiente([]);
        if (!silenciosoSiVacia) {
          agregarToast({
            tipo: 'info',
            titulo: 'No hay entregas pendientes de sincronizar',
          });
        }
        return;
      }

      syncEnCursoRef.current = true;
      setSincronizando(true);

      let sincronizados = 0;
      let fallosPermanentes = 0;
      let interrumpidoPorRed = false;
      const colaRestante: EntregaOfflinePendiente[] = [];

      for (let i = 0; i < colaActual.length; i++) {
        const item = colaActual[i];

        if (interrumpidoPorRed) {
          colaRestante.push(item);
          continue;
        }

        const rutaDoc = `envios/${item.docId}`;

        try {
          const snap = await conTimeoutRed(getDocFromServer(doc(db, 'envios', item.docId)));

          if (!snap.exists()) {
            fallosPermanentes++;
            colaRestante.push({
              ...item,
              errorSync: 'El envío ya no existe en Firestore.',
            });
            continue;
          }

          const envioServidor = snap.data() as Envio;

          if (envioServidor.estado === 'Entregado') {
            sincronizados++;
            continue;
          }

          if (envioServidor.estado !== 'Enviado') {
            fallosPermanentes++;
            colaRestante.push({
              ...item,
              errorSync: `El envío está en estado "${envioServidor.estado}" (se requiere "Enviado").`,
            });
            continue;
          }

          const pedidoIdsTarget =
            item.pedidoIds && item.pedidoIds.length > 0
              ? item.pedidoIds
              : Array.from(new Set((envioServidor.bultos || []).map((b) => b.pedidoId)));

          const hayBultosSinEntregar = (envioServidor.bultos || []).some(
            (b) => pedidoIdsTarget.includes(b.pedidoId) && b.entregado !== true
          );
          if (!hayBultosSinEntregar) {
            sincronizados++;
            continue;
          }

          await conTimeoutRed(
            marcarPedidosEntregados(item.envioId, pedidoIdsTarget, item.usuario, {
              fechaMs: item.fechaMs,
              esAdmin: userProfile.rol === 'admin',
              esNacex: userProfile.rol === 'nacex',
            })
          );

          sincronizados++;
        } catch (err) {
          if (esErrorDeConexionFirestore(err)) {
            interrumpidoPorRed = true;
            colaRestante.push({ ...item, errorSync: undefined });
          } else {
            registrarErrorPermisos(err, OperationType.UPDATE, rutaDoc);
            fallosPermanentes++;
            colaRestante.push({
              ...item,
              errorSync:
                err instanceof Error && err.message
                  ? err.message
                  : 'El envío ya no está en estado "Enviado" o no hay permisos para actualizarlo.',
            });
          }
        }
      }

      guardarColaEntregasOffline(colaRestante);
      setColaPendiente(colaRestante);
      syncEnCursoRef.current = false;
      setSincronizando(false);

      if (sincronizados > 0) {
        agregarToast({
          tipo: 'exito',
          titulo:
            sincronizados === 1
              ? '1 entrega offline sincronizada con Firestore'
              : `${sincronizados} entregas offline sincronizadas con Firestore`,
        });
      }
      if (fallosPermanentes > 0) {
        agregarToast({
          tipo: 'error',
          titulo: 'Algunas entregas requieren revisión',
          descripcion: `${fallosPermanentes} entrega(s) no se pudieron sincronizar por cambio de estado o permisos.`,
        });
      }
    },
    [userProfile, agregarToast]
  );

  useEffect(() => {
    const manejarOnline = () => {
      setOnline(true);
      void sincronizarColaPendiente(true);
    };
    const manejarOffline = () => {
      setOnline(false);
    };

    window.addEventListener('online', manejarOnline);
    window.addEventListener('offline', manejarOffline);

    if (navigator.onLine && cargarColaEntregasOffline().length > 0) {
      void sincronizarColaPendiente(true);
    }

    const intervalo = window.setInterval(() => {
      if (navigator.onLine && cargarColaEntregasOffline().length > 0) {
        void sincronizarColaPendiente(true);
      }
    }, 30000);

    return () => {
      window.removeEventListener('online', manejarOnline);
      window.removeEventListener('offline', manejarOffline);
      window.clearInterval(intervalo);
    };
  }, [sincronizarColaPendiente]);

  // Mapa rápido de pedidos encolados offline por envío
  const colaPorEnvio = useMemo(() => {
    const mapa = new Map<number, { todoElEnvio: boolean; pedidoIds: Set<number> }>();
    for (const c of colaPendiente) {
      let entry = mapa.get(c.envioId);
      if (!entry) {
        entry = { todoElEnvio: false, pedidoIds: new Set<number>() };
        mapa.set(c.envioId, entry);
      }
      if (!c.pedidoIds || c.pedidoIds.length === 0) {
        entry.todoElEnvio = true;
      } else {
        c.pedidoIds.forEach((pid) => entry!.pedidoIds.add(pid));
      }
    }
    return mapa;
  }, [colaPendiente]);

  const estaPedidoEnCola = useCallback(
    (envioId: number, pedidoId: number): boolean => {
      const entry = colaPorEnvio.get(envioId);
      if (!entry) return false;
      return entry.todoElEnvio || entry.pedidoIds.has(pedidoId);
    },
    [colaPorEnvio]
  );

  // Filtrado en vivo por ID envío, referencia envío, ID pedido, referencia pedido o producto
  const enviosFiltrados = useMemo(() => {
    const q = filtroTexto.trim().toLowerCase();
    if (!q) return itemsEnviados;
    return itemsEnviados.filter(({ envio }) => {
      const idEnvioStr = String(envio.id).toLowerCase();
      const refEnvioStr = (envio.referencia || '').toLowerCase();
      if (idEnvioStr.includes(q) || refEnvioStr.includes(q)) return true;

      return (envio.bultos || []).some(
        (b) =>
          String(b.pedidoId).toLowerCase().includes(q) ||
          (b.pedidoReferencia || '').toLowerCase().includes(q) ||
          (b.producto || '').toLowerCase().includes(q)
      );
    });
  }, [itemsEnviados, filtroTexto]);

  const totalBultosPendientes = useMemo(
    () =>
      itemsEnviados.reduce(
        (acc, { envio }) =>
          acc + (envio.bultos || []).filter((b) => b.entregado !== true).length,
        0
      ),
    [itemsEnviados]
  );

  const guardarEntregaOfflineEnLocalStorage = (
    item: EnvioNacexItem,
    pedidoIds: number[],
    esIncompleta: boolean,
    fechaMs: number,
    nombreUsuario: string,
    uid: string
  ) => {
    const idCola = generarIdColaEntrega(item.envio.id, pedidoIds);
    const nuevaCola = encolarEntregaOffline({
      idCola,
      envioId: item.envio.id,
      docId: item.docId,
      referencia: item.envio.referencia,
      pedidoIds,
      esIncompleta,
      fechaMs,
      usuario: nombreUsuario,
      uid,
    });
    setColaPendiente(nuevaCola);

    agregarToast({
      tipo: 'aviso',
      titulo:
        pedidoIds.length === 1
          ? `Pedido #${pedidoIds[0]} (Envío #${item.envio.id}) guardado sin conexión`
          : `Entrega en envío #${item.envio.id} guardada sin conexión`,
      descripcion: 'Se sincronizará automáticamente con Firestore al recuperar la conexión.',
    });
  };

  const ejecutarEntregaConfirmada = async (sol: SolicitudConfirmacionNacex) => {
    if (!userProfile || actualizandoKey !== null) return;

    const { item, pedidoIds, tipo } = sol;
    const idEnvio = item.envio.id;
    const keyOperacion =
      tipo === 'todos_completos'
        ? `${idEnvio}::completos`
        : `${idEnvio}::${pedidoIds.join(',')}`;
    const ahoraMs = Date.now();
    const nombreUsuario = (userProfile.nombre || userProfile.usuario || 'Nacex')
      .trim()
      .slice(0, 120);

    setActualizandoKey(keyOperacion);
    setErrorOperacion('');

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      guardarEntregaOfflineEnLocalStorage(
        item,
        pedidoIds,
        tipo === 'pedido_incompleto',
        ahoraMs,
        nombreUsuario,
        userProfile.uid
      );
      setActualizandoKey(null);
      return;
    }

    const rutaDoc = `envios/${item.docId}`;

    try {
      const res = await conTimeoutRed(
        marcarPedidosEntregados(idEnvio, pedidoIds, nombreUsuario, {
          esAdmin: userProfile.rol === 'admin',
          esNacex: userProfile.rol === 'nacex',
        })
      );

      setColaPendiente(eliminarDeColaOffline(idEnvio, generarIdColaEntrega(idEnvio, pedidoIds)));

      const extrasCerrados =
        res.enviosRelacionadosCerrados.length > 0
          ? ` · Envío(s) anterior(es) completado(s): ${res.enviosRelacionadosCerrados
              .map((eid) => `#${eid}`)
              .join(', ')}`
          : '';

      if (tipo === 'pedido_incompleto' || res.pedidosParciales.length > 0) {
        const pid = pedidoIds[0];
        const r = sol.resumenIncompleto;
        agregarToast({
          tipo: 'aviso',
          titulo: `Entrega parcial registrada en pedido #${pid}`,
          descripcion: r
            ? `El envío #${idEnvio} permanece abierto a la espera de ${
                r.faltan === 1 ? '1 bulto que falta' : `${r.faltan} bultos que faltan`
              }.${extrasCerrados}`
            : `El pedido sigue pendiente de completar los bultos que faltan.${extrasCerrados}`,
        });
      } else {
        const resumenCompletados =
          res.pedidosCompletados.length > 0
            ? `Pedidos completados: ${res.pedidosCompletados.map((pid) => `#${pid}`).join(', ')}`
            : `Entrega confirmada en envío #${idEnvio}`;

        agregarToast({
          tipo: 'exito',
          titulo:
            res.nuevoEstadoEnvio === 'Entregado'
              ? `Envío #${idEnvio} completado y marcado como Entregado`
              : `${
                  pedidoIds.length === 1
                    ? `Pedido #${pedidoIds[0]} entregado`
                    : `${pedidoIds.length} pedidos completos entregados`
                }`,
          descripcion: `${resumenCompletados}${extrasCerrados}`,
        });
      }
    } catch (error) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setOnline(false);
        guardarEntregaOfflineEnLocalStorage(
          item,
          pedidoIds,
          tipo === 'pedido_incompleto',
          ahoraMs,
          nombreUsuario,
          userProfile.uid
        );
      } else {
        registrarErrorPermisos(error, OperationType.UPDATE, rutaDoc);
        const msg = traducirErrorFirestoreNacex(error);
        setErrorOperacion(msg);
        agregarToast({
          tipo: 'error',
          titulo: `No se pudo completar la entrega en envío #${idEnvio}`,
          descripcion: msg,
        });
      }
    } finally {
      setActualizandoKey(null);
    }
  };

  const handleDescartarPendiente = (item: EntregaOfflinePendiente) => {
    setColaPendiente(eliminarDeColaOffline(item.envioId, item.idCola));
  };

  const contadorEnviosTexto =
    itemsEnviados.length === 1
      ? '1 envío pendiente de entrega'
      : `${itemsEnviados.length} envíos pendientes de entrega`;

  const contadorBultosTexto =
    totalBultosPendientes === 1
      ? '1 bulto pendiente de entrega'
      : `${totalBultosPendientes} bultos pendientes de entrega`;

  const usaTecladoNumerico =
    forzarTecladoNumerico ||
    (filtroTexto.trim().length > 0 && /^\d+$/.test(filtroTexto.trim()));

  const contenidoPanel = (
    <div className="mx-auto w-full max-w-xl space-y-4">
      {/* Aviso de modo sin conexión */}
      {!online && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 sm:text-sm dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
        >
          <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-semibold">Sin conexión a internet</p>
            <p className="mt-0.5 text-xs">
              Las entregas que confirmes se guardarán en localStorage y se sincronizarán
              automáticamente con Firestore al recuperar la conexión.
            </p>
          </div>
        </div>
      )}

      {/* Cola de entregas pendientes de sincronizar */}
      {colaPendiente.length > 0 && (
        <section className="rounded-xl border border-amber-200 bg-white p-4 shadow-xs dark:border-amber-800/80 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CloudOff className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <h2 className="text-xs font-bold tracking-wide text-slate-800 uppercase dark:text-slate-100">
                Pendientes de sincronizar ({colaPendiente.length})
              </h2>
            </div>

            {online && (
              <button
                type="button"
                disabled={sincronizando}
                onClick={() => void sincronizarColaPendiente(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${sincronizando ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{sincronizando ? 'Sincronizando...' : 'Sincronizar ahora'}</span>
              </button>
            )}
          </div>

          <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {colaPendiente.map((item) => {
              const keyItem = item.idCola || generarIdColaEntrega(item.envioId, item.pedidoIds);
              return (
                <li
                  key={keyItem}
                  className="flex items-start justify-between gap-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      Envío #{item.envioId}{' '}
                      <span className="font-normal text-slate-500 dark:text-slate-400">
                        · {item.referencia}
                      </span>
                      {item.pedidoIds && item.pedidoIds.length > 0 && (
                        <span className="ml-1.5 text-blue-700 dark:text-blue-400">
                          ({item.pedidoIds.map((pid) => `#${pid}`).join(', ')})
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Confirmado sin conexión el{' '}
                      {formatearFechaHoraHistorial(new Date(item.fechaMs))}
                    </p>
                    {item.errorSync && (
                      <p className="mt-1 font-medium text-red-600 dark:text-red-400">
                        {item.errorSync}
                      </p>
                    )}
                  </div>

                  {item.errorSync && (
                    <button
                      type="button"
                      onClick={() => handleDescartarPendiente(item)}
                      title="Descartar entrega fallida"
                      aria-label={`Descartar envío #${item.envioId}`}
                      className="shrink-0 rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Cabecera con contadores y buscador */}
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {contadorEnviosTexto}
            </p>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {contadorBultosTexto}
            </p>
          </div>
          {filtroTexto.trim() && (
            <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
              Mostrando {enviosFiltrados.length}
            </span>
          )}
        </div>

        <div className="relative">
          <label htmlFor="nacex-filtro-envio" className="sr-only">
            Buscar por ID de envío, referencia, pedido o producto
          </label>
          <Search
            className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            id="nacex-filtro-envio"
            type="text"
            inputMode={usaTecladoNumerico ? 'numeric' : 'search'}
            autoComplete="off"
            value={filtroTexto}
            onChange={(e) => setFiltroTexto(e.target.value)}
            placeholder="Buscar envío, referencia, pedido o producto..."
            className="w-full rounded-xl border border-slate-300 bg-slate-50 py-3 pr-24 pl-12 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-900"
          />
          <div className="absolute top-1/2 right-2.5 flex -translate-y-1/2 items-center gap-1">
            {filtroTexto && (
              <button
                type="button"
                onClick={() => setFiltroTexto('')}
                aria-label="Limpiar filtro"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setForzarTecladoNumerico((v) => !v)}
              title={
                usaTecladoNumerico
                  ? 'Teclado numérico activo (toca para cambiar a texto)'
                  : 'Cambiar a teclado numérico en móvil'
              }
              className={`rounded-lg border px-2 py-1 font-mono text-[11px] font-bold transition-colors ${
                usaTecladoNumerico
                  ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-700'
              }`}
            >
              {usaTecladoNumerico ? '123' : 'ABC'}
            </button>
          </div>
        </div>
      </section>

      {/* Error de conexión o permisos */}
      {errorOperacion && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
          <div>
            <p className="font-semibold">Error en la operación</p>
            <p className="mt-0.5 text-xs sm:text-sm">{errorOperacion}</p>
          </div>
        </div>
      )}

      {/* Lista en tiempo real o estado vacío */}
      {cargandoLista ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600 dark:text-blue-400" />
          <p className="mt-3 text-sm font-medium text-slate-600 dark:text-slate-300">
            Cargando envíos pendientes de entrega...
          </p>
        </div>
      ) : itemsEnviados.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <CheckCircle2
            className="mx-auto h-12 w-12 text-emerald-500 dark:text-emerald-400"
            aria-hidden="true"
          />
          <p className="mt-3 text-base font-bold text-slate-900 dark:text-slate-100">
            No hay envíos pendientes de entrega
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Cuando un envío pase a estado Enviado aparecerá aquí automáticamente.
          </p>
        </div>
      ) : enviosFiltrados.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
          <Package className="mx-auto h-10 w-10 text-slate-400 dark:text-slate-500" />
          <p className="mt-3 text-base font-semibold text-slate-800 dark:text-slate-200">
            Ningún envío coincide con "{filtroTexto.trim()}"
          </p>
          <button
            type="button"
            onClick={() => setFiltroTexto('')}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <X className="h-3.5 w-3.5" />
            <span>Limpiar filtro</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {enviosFiltrados.map((item) => {
            const { envio } = item;
            const bultos = envio.bultos || [];
            const envioIncompleto = esEnvioIncompleto(envio);
            const entregaParcialEnvio = esEnvioEntregadoParcialmente(envio);
            const resumenPorPedido = new Map<number, ResumenPedidoEnvio>(
              (envio.resumenPedidos || []).map((r) => [r.pedidoId, r])
            );

            // Agrupar bultos por pedidoId conservando el orden de aparición
            const gruposPedido: Array<{
              pedidoId: number;
              pedidoReferencia: string;
              bultos: BultoEnvio[];
              resumen?: ResumenPedidoEnvio;
            }> = [];
            const idxGrupoPorPedido = new Map<number, number>();
            for (const b of bultos) {
              let gIdx = idxGrupoPorPedido.get(b.pedidoId);
              if (gIdx === undefined) {
                gIdx = gruposPedido.length;
                idxGrupoPorPedido.set(b.pedidoId, gIdx);
                gruposPedido.push({
                  pedidoId: b.pedidoId,
                  pedidoReferencia: b.pedidoReferencia,
                  bultos: [],
                  resumen: resumenPorPedido.get(b.pedidoId),
                });
              }
              gruposPedido[gIdx].bultos.push(b);
            }

            const pedidosCompletosPendientes = gruposPedido
              .filter((g) => {
                const todosEntregadosGrupo =
                  g.bultos.length > 0 && g.bultos.every((b) => b.entregado === true);
                const faltan = g.resumen?.faltan ?? 0;
                return (
                  !todosEntregadosGrupo &&
                  faltan === 0 &&
                  !estaPedidoEnCola(envio.id, g.pedidoId)
                );
              })
              .map((g) => g.pedidoId);

            const keyGeneralCompletos = `${envio.id}::completos`;
            const guardandoGeneral = actualizandoKey === keyGeneralCompletos;

            return (
              <article
                key={item.docId}
                className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
              >
                {/* ID del envío, Referencia, Fecha, Badge Enviado y alertas */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3.5 dark:border-slate-800">
                  <div>
                    <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
                      Envío #{envio.id}
                    </p>
                    <p className="mt-0.5 font-mono text-sm font-bold tracking-wider text-red-700 dark:text-red-400">
                      Ref: {envio.referencia}
                    </p>
                    {envio.fecha && (
                      <p className="mt-1 inline-flex items-center gap-1.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                        <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{envio.fecha}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col items-end gap-1.5">
                    <EstadoBadge estado={envio.estado} />
                    {entregaParcialEnvio ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-300 bg-orange-50 px-2.5 py-1 text-xs font-bold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/70 dark:text-orange-300">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Entregado parcialmente</span>
                      </span>
                    ) : (
                      envioIncompleto && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-300 bg-orange-50 px-2.5 py-1 text-xs font-bold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/70 dark:text-orange-300">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Contiene pedidos incompletos</span>
                        </span>
                      )
                    )}
                  </div>
                </div>

                {/* Lista de bultos agrupada por pedido */}
                {bultos.length === 0 ? (
                  <div>
                    <h2 className="text-xs font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                      Bultos del envío (0)
                    </h2>
                    <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                      Sin bultos registrados.
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <h2 className="text-xs font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                      Pedidos y bultos del envío ({bultos.length})
                    </h2>

                    {gruposPedido.map((grupo) => {
                      const resumen = grupo.resumen;
                      const faltan = resumen?.faltan ?? 0;
                      const faltantes = resumen?.faltantes || [];
                      const esCompleto = faltan === 0;
                      const todosEntregadosGrupo =
                        grupo.bultos.length > 0 &&
                        grupo.bultos.every((b) => b.entregado === true);
                      const enColaOffline = estaPedidoEnCola(envio.id, grupo.pedidoId);

                      const keyPedido = `${envio.id}::${grupo.pedidoId}`;
                      const guardandoPedido = actualizandoKey === keyPedido;
                      const algunGuardando = actualizandoKey !== null;

                      return (
                        <div
                          key={grupo.pedidoId}
                          className={`overflow-hidden rounded-xl border ${
                            todosEntregadosGrupo
                              ? esCompleto
                                ? 'border-emerald-200 bg-emerald-50/30 dark:border-emerald-900/60 dark:bg-emerald-950/20'
                                : 'border-amber-300 bg-amber-50/30 dark:border-amber-800/70 dark:bg-amber-950/20'
                              : !esCompleto
                                ? 'border-orange-300 bg-orange-50/30 dark:border-orange-800/80 dark:bg-orange-950/20'
                                : 'border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/40'
                          }`}
                        >
                          {/* Cabecera del bloque de pedido */}
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/85 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/70">
                            <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                              Pedido #{grupo.pedidoId} · {grupo.pedidoReferencia}
                            </span>

                            <div className="flex flex-wrap items-center gap-2">
                              {todosEntregadosGrupo ? (
                                esCompleto ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                                    <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                    <span>Entregado</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-800/80 dark:bg-amber-950/70 dark:text-amber-300">
                                    <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                                    <span>Entregado parcialmente, a la espera del bulto que falta</span>
                                  </span>
                                )
                              ) : enColaOffline ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-800/80 dark:bg-amber-950/70 dark:text-amber-300">
                                  <CloudOff className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span>Pendiente de sincronizar</span>
                                </span>
                              ) : esCompleto ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEtiquetasConfig({
                                        envios: [envio],
                                        filtroPedidoId: grupo.pedidoId,
                                        filtroNumeroBulto: null,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                                  >
                                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Imprimir etiqueta</span>
                                  </button>
                                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                                    <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                    <span>Pedido completo</span>
                                  </span>
                                </>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full border border-orange-300 bg-orange-100 px-2.5 py-0.5 text-[11px] font-extrabold text-orange-900 dark:border-orange-700 dark:bg-orange-950/80 dark:text-orange-200">
                                  <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span>
                                    INCOMPLETO: falta {faltan === 1 ? '1 bulto' : `${faltan} bultos`}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Bultos presentes en este envío */}
                          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                            {grupo.bultos.map((bulto, idx) => {
                              const personaEf = obtenerPersonaEfectivaBulto(bulto, envio);
                              const tieneNumPedido =
                                typeof bulto.numeroBultoPedido === 'number' &&
                                typeof bulto.totalBultosPedido === 'number' &&
                                bulto.totalBultosPedido > 0;
                              const bultoEntregado = bulto.entregado === true;

                              return (
                                <li
                                  key={`${bulto.numeroBulto}-${bulto.pedidoId}-${idx}`}
                                  className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm transition-opacity ${
                                    bultoEntregado || todosEntregadosGrupo ? 'opacity-65' : ''
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="inline-flex items-center rounded bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-white dark:bg-slate-700">
                                        {tieneNumPedido
                                          ? `Bulto ${bulto.numeroBultoPedido} de ${bulto.totalBultosPedido}`
                                          : `Bulto ${bulto.numeroBulto}`}
                                      </span>
                                      {tieneNumPedido && (
                                        <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                          Bulto {bulto.numeroBulto} envío
                                        </span>
                                      )}
                                      {personaEf && (
                                        <span className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 shadow-2xs dark:bg-slate-900 dark:text-slate-200">
                                          Persona: {personaEf}
                                        </span>
                                      )}
                                      {bultoEntregado && (
                                        <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300">
                                          <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                          <span>
                                            Entregado
                                            {bulto.entregadoEn
                                              ? ` · ${formatearFechaHoraHistorial(bulto.entregadoEn)}`
                                              : ''}
                                          </span>
                                        </span>
                                      )}
                                    </div>
                                    <p className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                                      {bulto.producto}
                                    </p>
                                  </div>

                                  <div className="flex shrink-0 items-center gap-2">
                                    {!todosEntregadosGrupo &&
                                      !bultoEntregado &&
                                      !enColaOffline &&
                                      !esCompleto && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setEtiquetasConfig({
                                              envios: [envio],
                                              filtroPedidoId: null,
                                              filtroNumeroBulto: bulto.numeroBulto,
                                            })
                                          }
                                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                                        >
                                          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                                          <span>Imprimir etiqueta</span>
                                        </button>
                                      )}
                                    <span className="rounded-md bg-white px-2.5 py-1 font-mono text-xs font-bold text-slate-700 tabular-nums shadow-2xs dark:bg-slate-900 dark:text-slate-200">
                                      x{bulto.cantidad}
                                    </span>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>

                          {/* Lista de bultos que faltan en este pedido */}
                          {faltan > 0 && faltantes.length > 0 && (
                            <div className="border-t border-orange-200 bg-orange-50 px-4 py-2.5 text-xs text-orange-900 dark:border-orange-800/70 dark:bg-orange-950/50 dark:text-orange-200">
                              <ul className="space-y-1">
                                {faltantes.map((f, fIdx) => (
                                  <li key={fIdx} className="flex items-start gap-1.5 font-medium">
                                    <AlertTriangle
                                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-600 dark:text-orange-400"
                                      aria-hidden="true"
                                    />
                                    <span>
                                      Falta: <strong>{f.producto}</strong>{' '}
                                      <span className="text-orange-700 dark:text-orange-300">
                                        {f.envioId !== null
                                          ? `(va en el envío #${f.envioId})`
                                          : '(sin preparar)'}
                                      </span>
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {/* Botón de entrega propio de este pedido */}
                          {!todosEntregadosGrupo && !enColaOffline && (
                            <div className="border-t border-slate-200/80 bg-white/80 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/60">
                              {esCompleto ? (
                                <button
                                  type="button"
                                  disabled={algunGuardando}
                                  onClick={() =>
                                    setConfirmacion({
                                      item,
                                      tipo: 'pedido_completo',
                                      pedidoIds: [grupo.pedidoId],
                                      pedidoReferencia: grupo.pedidoReferencia,
                                      bultosObjetivo: grupo.bultos,
                                      paso: 1,
                                    })
                                  }
                                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-55"
                                >
                                  {guardandoPedido ? (
                                    <>
                                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                                      <span>Guardando...</span>
                                    </>
                                  ) : (
                                    <>
                                      <Check className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
                                      <span>OK ENTREGADO</span>
                                    </>
                                  )}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={algunGuardando}
                                  onClick={() =>
                                    setConfirmacion({
                                      item,
                                      tipo: 'pedido_incompleto',
                                      pedidoIds: [grupo.pedidoId],
                                      pedidoReferencia: grupo.pedidoReferencia,
                                      resumenIncompleto: resumen,
                                      bultosObjetivo: grupo.bultos,
                                      paso: 1,
                                    })
                                  }
                                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-orange-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 disabled:cursor-not-allowed disabled:opacity-55"
                                >
                                  {guardandoPedido ? (
                                    <>
                                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                                      <span>Guardando...</span>
                                    </>
                                  ) : (
                                    <>
                                      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                                      <span>Entregar INCOMPLETO</span>
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Botón general de la tarjeta: solo pedidos completos */}
                <div className="space-y-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={
                      pedidosCompletosPendientes.length === 0 || actualizandoKey !== null
                    }
                    onClick={() =>
                      setConfirmacion({
                        item,
                        tipo: 'todos_completos',
                        pedidoIds: pedidosCompletosPendientes,
                        bultosObjetivo: bultos.filter(
                          (b) =>
                            pedidosCompletosPendientes.includes(b.pedidoId) &&
                            b.entregado !== true
                        ),
                        paso: 1,
                      })
                    }
                    className="inline-flex w-full items-center justify-center gap-2.5 rounded-xl bg-emerald-600 px-6 py-3.5 text-base font-bold text-white shadow-sm hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none dark:disabled:bg-slate-800 dark:disabled:text-slate-400"
                  >
                    {guardandoGeneral ? (
                      <>
                        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                        <span>Guardando...</span>
                      </>
                    ) : (
                      <>
                        <Check className="h-5 w-5 stroke-[2.5]" aria-hidden="true" />
                        <span>OK ENTREGADO (pedidos completos)</span>
                      </>
                    )}
                  </button>
                  {pedidosCompletosPendientes.length === 0 && (
                    <p className="text-center text-xs font-medium text-slate-500 dark:text-slate-400">
                      Ningún pedido completo en este envío
                    </p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modales 1 y 2 de doble confirmación */}
      {(() => {
        if (!confirmacion) return null;

        const esIncompleto = confirmacion.tipo === 'pedido_incompleto';
        const resumenInc = confirmacion.resumenIncompleto;
        const pid = confirmacion.pedidoIds[0];

        const bannerIncompleto = esIncompleto ? (
          <div className="rounded-lg border border-orange-300 bg-orange-50 p-3 text-xs font-semibold text-orange-900 dark:border-orange-800 dark:bg-orange-950/60 dark:text-orange-200">
            {(() => {
              const totalPed = resumenInc?.total || confirmacion.bultosObjetivo[0]?.totalBultosPedido || confirmacion.bultosObjetivo.length;
              const faltanPed = resumenInc?.faltan ?? Math.max(1, totalPed - confirmacion.bultosObjetivo.length);
              const textoBulto =
                confirmacion.bultosObjetivo.length === 1 &&
                confirmacion.bultosObjetivo[0]?.numeroBultoPedido
                  ? `Se entrega el bulto ${confirmacion.bultosObjetivo[0].numeroBultoPedido} de ${totalPed}`
                  : confirmacion.bultosObjetivo.length === 1
                    ? `Se entrega 1 bulto de ${totalPed}`
                    : `Se entregan ${confirmacion.bultosObjetivo.length} bultos de ${totalPed}`;
              const textoFaltan =
                faltanPed === 1 ? 'Falta 1 bulto' : `Faltan ${faltanPed} bultos`;
              return (
                <p>
                  Pedido #{pid} INCOMPLETO. {textoBulto}. {textoFaltan}.
                </p>
              );
            })()}
          </div>
        ) : undefined;

        const mensajePaso1 =
          confirmacion.tipo === 'todos_completos'
            ? `¿Confirmas la entrega de ${confirmacion.pedidoIds.length} ${
                confirmacion.pedidoIds.length === 1 ? 'pedido completo' : 'pedidos completos'
              } del envío #${confirmacion.item.envio.id}?`
            : `¿Confirmas la entrega del pedido #${pid}${
                confirmacion.pedidoReferencia ? ` (${confirmacion.pedidoReferencia})` : ''
              }?`;

        return (
          <>
            <ModalConfirmacion
              abierto={confirmacion.paso === 1}
              titulo={
                esIncompleto
                  ? `Entrega incompleta · Pedido #${pid}`
                  : confirmacion.tipo === 'todos_completos'
                    ? `Envío #${confirmacion.item.envio.id} · Pedidos completos`
                    : `Pedido #${pid}`
              }
              contenidoAntes={bannerIncompleto}
              mensaje={mensajePaso1}
              textoCancelar="Cancelar"
              textoConfirmar="Sí, continuar"
              variante={esIncompleto ? 'naranja' : 'aviso'}
              onConfirmar={() => {
                setConfirmacion((prev) => (prev ? { ...prev, paso: 2 } : null));
              }}
              onCancelar={() => setConfirmacion(null)}
            />

            <ModalConfirmacion
              abierto={confirmacion.paso === 2}
              titulo="Última confirmación"
              contenidoAntes={bannerIncompleto}
              mensaje="ÚLTIMA CONFIRMACIÓN: se marcará como ENTREGADO y no podrás deshacerlo"
              textoCancelar="Cancelar"
              textoConfirmar={
                esIncompleto ? 'Confirmar entrega INCOMPLETA' : 'Confirmar entrega'
              }
              variante={esIncompleto ? 'naranja' : 'exito'}
              onConfirmar={() => {
                const sol = confirmacion;
                setConfirmacion(null);
                void ejecutarEntregaConfirmada(sol);
              }}
              onCancelar={() => setConfirmacion(null)}
            />
          </>
        );
      })()}

      {/* Modal de impresión de etiquetas A4 */}
      <ModalEtiquetasBultos
        envios={etiquetasConfig?.envios ?? null}
        filtroPedidoId={etiquetasConfig?.filtroPedidoId ?? null}
        filtroNumeroBulto={etiquetasConfig?.filtroNumeroBulto ?? null}
        onCerrar={() => setEtiquetasConfig(null)}
      />
    </div>
  );

  if (!esStandalone) {
    return (
      <div className="space-y-5">
        <div className="mx-auto flex w-full max-w-xl flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-blue-600">
              <Truck className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Panel Nacex
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {userProfile?.nombre} · @{userProfile?.usuario}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void cerrarSesion()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Cerrar sesión</span>
          </button>
        </div>

        {contenidoPanel}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-blue-600">
              <Truck className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Panel Nacex
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {userProfile?.nombre} · @{userProfile?.usuario}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={alternarTema}
              aria-label={tema === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              {tema === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => void cerrarSesion()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Salir</span>
            </button>
          </div>
        </div>
      </header>

      <main className="px-4 py-6">{contenidoPanel}</main>
    </div>
  );
};
