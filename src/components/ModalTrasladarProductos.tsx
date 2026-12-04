import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Loader2,
  Package,
  Search,
  X,
} from 'lucide-react';
import { EstadoBadge } from './EstadoBadge';
import { ModalConfirmacion } from './ModalConfirmacion';
import { SolicitudTrasladoLinea } from '../context/PedidosContext';
import { LineaPedido, Pedido } from '../types/pedido';

interface ModalTrasladarProductosProps {
  abierto: boolean;
  pedidoOrigen: Pedido;
  lineasSeleccionadas: LineaPedido[];
  todosLosPedidos: Pedido[];
  esAdmin: boolean;
  onCerrar: () => void;
  onConfirmarTraslado: (params: {
    destinoId: number;
    lineasATrasladar: SolicitudTrasladoLinea[];
  }) => Promise<void>;
}

export const ModalTrasladarProductos: React.FC<ModalTrasladarProductosProps> = ({
  abierto,
  pedidoOrigen,
  lineasSeleccionadas,
  todosLosPedidos,
  esAdmin,
  onCerrar,
  onConfirmarTraslado,
}) => {
  const [cantidades, setCantidades] = useState<Record<string, number>>({});
  const [busquedaDestino, setBusquedaDestino] = useState('');
  const [dropdownAbierto, setDropdownAbierto] = useState(false);
  const [destinoId, setDestinoId] = useState<number | null>(null);
  const [confirmandoFinal, setConfirmandoFinal] = useState(false);
  const [trasladando, setTrasladando] = useState(false);
  const [errorModal, setErrorModal] = useState('');

  useEffect(() => {
    if (!abierto) return;
    const iniciales: Record<string, number> = {};
    for (const l of lineasSeleccionadas) {
      iniciales[l.id] = Math.max(1, l.cantidad);
    }
    setCantidades(iniciales);
    setBusquedaDestino('');
    setDropdownAbierto(false);
    setDestinoId(null);
    setConfirmandoFinal(false);
    setTrasladando(false);
    setErrorModal('');
  }, [abierto, lineasSeleccionadas]);

  const pedidosElegibles = useMemo(() => {
    return todosLosPedidos.filter((p) => {
      if (p.id === pedidoOrigen.id) return false;
      if (!esAdmin && p.estado === 'Entregado') return false;
      return true;
    });
  }, [todosLosPedidos, pedidoOrigen.id, esAdmin]);

  const resultadosBusqueda = useMemo(() => {
    const q = busquedaDestino.trim().toLowerCase();
    if (!q) return pedidosElegibles.slice(0, 15);
    return pedidosElegibles
      .filter(
        (p) =>
          String(p.id).toLowerCase().includes(q) ||
          (p.referencia || '').toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [pedidosElegibles, busquedaDestino]);

  const hayEntregadosOcultosPorOperador = useMemo(() => {
    if (esAdmin) return false;
    const q = busquedaDestino.trim().toLowerCase();
    if (!q) return false;
    return todosLosPedidos.some(
      (p) =>
        p.id !== pedidoOrigen.id &&
        p.estado === 'Entregado' &&
        (String(p.id).toLowerCase().includes(q) ||
          (p.referencia || '').toLowerCase().includes(q))
    );
  }, [todosLosPedidos, pedidoOrigen.id, esAdmin, busquedaDestino]);

  const pedidoDestino = useMemo(
    () => (destinoId !== null ? pedidosElegibles.find((p) => p.id === destinoId) || null : null),
    [pedidosElegibles, destinoId]
  );

  const lineasATrasladar: SolicitudTrasladoLinea[] = useMemo(() => {
    return lineasSeleccionadas.map((l) => {
      const val = cantidades[l.id] ?? l.cantidad;
      const segura = Math.min(Math.max(1, Math.trunc(Number(val) || 1)), l.cantidad);
      return {
        lineaId: l.id,
        producto: l.producto,
        cantidadTrasladar: segura,
      };
    });
  }, [lineasSeleccionadas, cantidades]);

  const totalUnidades = useMemo(
    () => lineasATrasladar.reduce((acc, item) => acc + item.cantidadTrasladar, 0),
    [lineasATrasladar]
  );

  const infoLimiteDestino = useMemo(() => {
    if (!pedidoDestino) {
      return { supera: false, totalProyectado: 0 };
    }
    const nombresExistentes = new Set(
      (pedidoDestino.lineas || []).map((l) => l.producto.trim().toLowerCase())
    );
    const nombresNuevos = new Set<string>();
    for (const sol of lineasATrasladar) {
      const clave = sol.producto.trim().toLowerCase();
      if (!nombresExistentes.has(clave)) {
        nombresNuevos.add(clave);
      }
    }
    const totalProyectado = (pedidoDestino.lineas || []).length + nombresNuevos.size;
    return {
      supera: totalProyectado > 50,
      totalProyectado,
    };
  }, [pedidoDestino, lineasATrasladar]);

  if (!abierto) return null;

  const ejecutarConfirmacion = async () => {
    if (!pedidoDestino || trasladando) return;
    setTrasladando(true);
    setErrorModal('');
    try {
      await onConfirmarTraslado({
        destinoId: pedidoDestino.id,
        lineasATrasladar,
      });
      setConfirmandoFinal(false);
      onCerrar();
    } catch (err) {
      setConfirmandoFinal(false);
      setErrorModal(
        err instanceof Error && err.message
          ? err.message
          : 'No se pudo completar el traslado.'
      );
    } finally {
      setTrasladando(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-modal-trasladar"
      >
        <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
          {/* Cabecera */}
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                <ArrowLeftRight className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2
                  id="titulo-modal-trasladar"
                  className="text-base font-bold text-slate-900 dark:text-slate-100"
                >
                  Trasladar productos
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Origen: Pedido <span className="font-mono font-semibold">#{pedidoOrigen.id}</span>{' '}
                  (<span className="font-mono">{pedidoOrigen.referencia}</span>) ·{' '}
                  {pedidoOrigen.estado}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={trasladando}
              onClick={onCerrar}
              aria-label="Cerrar modal de traslado"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Cuerpo desplazable */}
          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {/* 1. Resumen de productos a trasladar */}
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                  1. Productos a trasladar ({totalUnidades} ud{totalUnidades === 1 ? '' : 's'}.)
                </h3>
              </div>
              <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/60 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-800/40">
                {lineasSeleccionadas.map((linea) => {
                  const valorActual = cantidades[linea.id] ?? linea.cantidad;
                  return (
                    <li
                      key={linea.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {linea.producto}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Disponible en origen:{' '}
                          <span className="font-mono font-semibold tabular-nums">
                            {linea.cantidad}
                          </span>
                        </p>
                      </div>

                      {linea.cantidad > 1 ? (
                        <div className="flex items-center gap-2">
                          <label
                            htmlFor={`traslado-cant-${linea.id}`}
                            className="text-xs font-medium text-slate-600 dark:text-slate-300"
                          >
                            Cantidad a trasladar:
                          </label>
                          <input
                            id={`traslado-cant-${linea.id}`}
                            type="number"
                            min={1}
                            max={linea.cantidad}
                            disabled={trasladando}
                            value={valorActual}
                            onChange={(e) => {
                              const parsed = parseInt(e.target.value, 10);
                              const clamped = Number.isNaN(parsed)
                                ? 1
                                : Math.min(Math.max(1, parsed), linea.cantidad);
                              setCantidades((prev) => ({ ...prev, [linea.id]: clamped }));
                            }}
                            className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-right font-mono text-sm font-semibold text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </div>
                      ) : (
                        <span className="rounded-md bg-white px-2.5 py-1 font-mono text-xs font-bold text-slate-700 tabular-nums shadow-2xs dark:bg-slate-900 dark:text-slate-200">
                          1 ud.
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>

              {lineasSeleccionadas.some((l) => Boolean(l.envioId)) && (
                <div
                  role="status"
                  className="mt-3 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                >
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-semibold">
                      Hay productos asignados a un envío (
                      {Array.from(
                        new Set(
                          lineasSeleccionadas
                            .filter((l) => Boolean(l.envioId))
                            .map((l) => `#${l.envioId}`)
                        )
                      ).join(', ')}
                      )
                    </p>
                    <p className="mt-0.5">
                      Al trasladar la línea completa, el bulto se reasignará automáticamente al
                      pedido destino dentro del envío. En traslados parciales, el bulto se
                      actualizará con la cantidad restante en el pedido origen.
                    </p>
                  </div>
                </div>
              )}
            </section>

            {/* 2. Selector de pedido destino */}
            <section className="space-y-3">
              <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                2. Pedido destino
              </h3>

              <div className="relative">
                <label htmlFor="buscar-pedido-destino" className="sr-only">
                  Buscar pedido destino por ID o referencia
                </label>
                <Search
                  className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="buscar-pedido-destino"
                  type="text"
                  autoComplete="off"
                  disabled={trasladando}
                  value={busquedaDestino}
                  onFocus={() => setDropdownAbierto(true)}
                  onChange={(e) => {
                    setBusquedaDestino(e.target.value);
                    setDropdownAbierto(true);
                  }}
                  placeholder="Buscar pedido destino por ID o referencia..."
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pr-9 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
                {busquedaDestino && (
                  <button
                    type="button"
                    onClick={() => {
                      setBusquedaDestino('');
                      setDropdownAbierto(true);
                    }}
                    aria-label="Limpiar búsqueda de destino"
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}

                {dropdownAbierto && (
                  <div className="mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-800">
                    {resultadosBusqueda.length === 0 ? (
                      <div className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                        <p>No se encontraron pedidos destino disponibles.</p>
                        {hayEntregadosOcultosPorOperador && (
                          <p className="mt-1 text-amber-700 dark:text-amber-400">
                            Los pedidos en estado Entregado no están disponibles para operadores.
                          </p>
                        )}
                      </div>
                    ) : (
                      <ul className="divide-y divide-slate-100 dark:divide-slate-700/70">
                        {resultadosBusqueda.map((p) => {
                          const seleccionado = p.id === destinoId;
                          return (
                            <li key={p.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  setDestinoId(p.id);
                                  setBusquedaDestino(`#${p.id} · ${p.referencia}`);
                                  setDropdownAbierto(false);
                                  setErrorModal('');
                                }}
                                className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-xs transition-colors hover:bg-slate-50 dark:hover:bg-slate-700/60 ${
                                  seleccionado ? 'bg-blue-50/70 dark:bg-blue-950/40' : ''
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <span className="font-mono font-bold text-slate-900 tabular-nums dark:text-slate-100">
                                    #{p.id}
                                  </span>
                                  <span className="font-mono text-slate-600 dark:text-slate-300">
                                    {p.referencia}
                                  </span>
                                  <span className="text-slate-400 dark:text-slate-500">
                                    ({p.lineas.length} lín.)
                                  </span>
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                  <EstadoBadge estado={p.estado} compacto />
                                  {seleccionado && (
                                    <Check className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                                  )}
                                </div>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              {/* Tarjeta del pedido destino seleccionado */}
              {pedidoDestino && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/50">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
                          Pedido #{pedidoDestino.id}
                        </span>
                        <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
                          {pedidoDestino.referencia}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {pedidoDestino.fecha ? `Fecha: ${pedidoDestino.fecha} · ` : ''}
                        Transportista: {pedidoDestino.transportista || 'Nacex'}
                        {pedidoDestino.personaEnvio
                          ? ` · Envía: ${pedidoDestino.personaEnvio}`
                          : ''}
                      </p>
                    </div>
                    <EstadoBadge estado={pedidoDestino.estado} compacto />
                  </div>

                  <div>
                    <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                      <Package className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        Productos actuales en #{pedidoDestino.id} ({pedidoDestino.lineas.length})
                      </span>
                    </p>
                    {pedidoDestino.lineas.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
                        Este pedido está vacío actualmente.
                      </p>
                    ) : (
                      <ul className="divide-y divide-slate-200/80 rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
                        {pedidoDestino.lineas.map((l) => (
                          <li
                            key={l.id}
                            className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                          >
                            <span className="text-slate-800 dark:text-slate-200">
                              {l.producto}
                            </span>
                            <span className="font-mono font-semibold text-slate-600 tabular-nums dark:text-slate-300">
                              x{l.cantidad}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              {/* 3. Aviso si estados distintos */}
              {pedidoDestino && pedidoDestino.estado !== pedidoOrigen.estado && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                >
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-semibold">
                      El pedido destino está en estado {pedidoDestino.estado}
                    </p>
                    <p className="mt-0.5">
                      El pedido origen está en estado {pedidoOrigen.estado}. El traslado moverá los
                      productos sin cambiar el estado de ninguno de los dos pedidos.
                    </p>
                  </div>
                </div>
              )}

              {/* Aviso de límite de 50 líneas */}
              {infoLimiteDestino.supera && pedidoDestino && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
                >
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
                    aria-hidden="true"
                  />
                  <span>
                    El pedido destino #{pedidoDestino.id} superaría el límite máximo de 50 líneas (
                    {infoLimiteDestino.totalProyectado}/50).
                  </span>
                </div>
              )}

              {/* Error de operación */}
              {errorModal && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
                >
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
                    aria-hidden="true"
                  />
                  <span>{errorModal}</span>
                </div>
              )}
            </section>
          </div>

          {/* Pie de botones */}
          <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-6 py-4 dark:border-slate-800 dark:bg-slate-900/80">
            <button
              type="button"
              disabled={trasladando}
              onClick={onCerrar}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={
                !pedidoDestino ||
                totalUnidades <= 0 ||
                infoLimiteDestino.supera ||
                trasladando
              }
              onClick={() => setConfirmandoFinal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {trasladando ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Trasladando...</span>
                </>
              ) : (
                <>
                  <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Trasladar</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Confirmación final */}
      {pedidoDestino && (
        <ModalConfirmacion
          abierto={confirmandoFinal}
          titulo="Confirmar traslado"
          mensaje={`¿Trasladar ${totalUnidades} producto(s) del pedido #${pedidoOrigen.id} al pedido #${pedidoDestino.id}?`}
          textoCancelar="Cancelar"
          textoConfirmar={trasladando ? 'Trasladando...' : 'Confirmar'}
          variante="aviso"
          onConfirmar={() => void ejecutarConfirmacion()}
          onCancelar={() => {
            if (!trasladando) setConfirmandoFinal(false);
          }}
        />
      )}
    </>
  );
};
