import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Edit3,
  FileDown,
  Loader2,
  Plus,
  Search,
  Truck,
  X,
} from 'lucide-react';
import { EstadoBadge } from '../components/EstadoBadge';
import { EstadoVacio } from '../components/EstadoVacio';
import { ModalGenerarEnvio } from '../components/ModalGenerarEnvio';
import { useAuth } from '../context/AuthContext';
import { usePedidos } from '../context/PedidosContext';
import {
  calcularTotalesPedido,
  formatearEstadoIncompletoPedido,
  formatearImporteEUR,
  normalizarPersonaEnvio,
  obtenerPersonaEfectivaBulto,
  obtenerPosicionBultoEnPedido,
} from '../services/sincronizacion';
import { ESTADOS_PEDIDO, EstadoPedido, Pedido } from '../types/pedido';
import { generarReportePedidosPDF } from '../utils/pdf';
import { formatearFechaHoraHistorial } from '../utils/fechas';

function obtenerTotalesPedidoParaListado(pedido: Pedido): {
  importeTotal: number | undefined;
  personaEnvio: string;
} {
  const tieneEnvio = (pedido.imputacionesEnvio?.length || 0) > 0;
  const tieneManual = (pedido.imputacionesManuales?.length || 0) > 0;
  if (tieneEnvio || tieneManual) {
    return calcularTotalesPedido(
      pedido.imputacionesEnvio || [],
      pedido.imputacionesManuales || []
    );
  }
  return {
    importeTotal: pedido.importeTotal,
    personaEnvio: pedido.personaEnvio || '',
  };
}

type ColumnaOrden =
  | 'id'
  | 'referencia'
  | 'fecha'
  | 'personaEnvio'
  | 'transportista'
  | 'importeTotal'
  | 'productos'
  | 'estado';

export const ListadoPedidosView: React.FC = () => {
  const { userProfile } = useAuth();
  const {
    pedidos,
    envios,
    entregasNacex,
    pedidosFiltrados,
    filtros,
    setFiltros,
    limpiarFiltros,
    avisosPorPedido,
    abrirDetallePedido,
    abrirNuevoPedido,
    abrirDetalleEnvio,
    cambiarEstadoMasivo,
    seleccionBultos,
    envioDestinoParaAnadirId,
    cancelarAnadirBultosAEnvio,
    anadirBultosAEnvio,
    toggleSeleccionLineaEnvio,
    toggleSeleccionarTodosProductosPedido,
    limpiarSeleccionEnvio,
    agregarToast,
  } = usePedidos();

  const esAdmin = userProfile?.rol === 'admin';
  const [ordenCol, setOrdenCol] = useState<ColumnaOrden>('id');
  const [ordenDir, setOrdenDir] = useState<'asc' | 'desc'>('desc');
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(10);
  const [seleccionados, setSeleccionados] = useState<Set<number>>(new Set());
  const [expandidos, setExpandidos] = useState<Set<number>>(new Set());
  const [estadoMasivo, setEstadoMasivo] = useState<EstadoPedido>('Enviado');
  const [modalGenerarEnvioAbierto, setModalGenerarEnvioAbierto] = useState(false);
  const [anadiendoAlEnvio, setAnadiendoAlEnvio] = useState(false);

  const seleccionBultosKeys = useMemo(
    () => new Set(seleccionBultos.map((i) => `${i.pedidoId}::${i.lineaId}`)),
    [seleccionBultos]
  );

  const avisosSeleccionIncompleta = useMemo(() => {
    if (seleccionBultos.length === 0) return [];
    const conteoPorPedido = new Map<number, number>();
    const ordenPedidos: number[] = [];
    for (const item of seleccionBultos) {
      if (!conteoPorPedido.has(item.pedidoId)) {
        ordenPedidos.push(item.pedidoId);
      }
      conteoPorPedido.set(item.pedidoId, (conteoPorPedido.get(item.pedidoId) || 0) + 1);
    }
    const pedidosById = new Map(pedidos.map((p) => [p.id, p]));
    const avisos: Array<{ pedidoId: number; seleccionados: number; total: number }> = [];
    for (const pid of ordenPedidos) {
      const ped = pedidosById.get(pid);
      const sel = conteoPorPedido.get(pid) || 0;
      const tot = ped?.lineas.length || sel;
      if (ped && sel < tot) {
        avisos.push({ pedidoId: pid, seleccionados: sel, total: tot });
      }
    }
    return avisos;
  }, [seleccionBultos, pedidos]);

  // Ordenar pedidos filtrados
  const pedidosOrdenados = useMemo(() => {
    const copia = [...pedidosFiltrados];
    copia.sort((a, b) => {
      let cmp = 0;
      switch (ordenCol) {
        case 'id':
          cmp = a.id - b.id;
          break;
        case 'referencia':
          cmp = a.referencia.localeCompare(b.referencia);
          break;
        case 'fecha':
          cmp = (a.fecha || '').localeCompare(b.fecha || '');
          break;
        case 'personaEnvio': {
          const pa = obtenerTotalesPedidoParaListado(a).personaEnvio;
          const pb = obtenerTotalesPedidoParaListado(b).personaEnvio;
          cmp = pa.localeCompare(pb, 'es');
          break;
        }
        case 'transportista':
          cmp = (a.transportista || '').localeCompare(b.transportista || '', 'es');
          break;
        case 'importeTotal': {
          const ia = obtenerTotalesPedidoParaListado(a).importeTotal ?? -1;
          const ib = obtenerTotalesPedidoParaListado(b).importeTotal ?? -1;
          cmp = ia - ib;
          break;
        }
        case 'productos': {
          const ua = a.lineas.reduce((s, l) => s + l.cantidad, 0);
          const ub = b.lineas.reduce((s, l) => s + l.cantidad, 0);
          cmp = ua - ub;
          break;
        }
        case 'estado':
          cmp = a.estado.localeCompare(b.estado, 'es');
          break;
      }
      return ordenDir === 'asc' ? cmp : -cmp;
    });
    return copia;
  }, [pedidosFiltrados, ordenCol, ordenDir]);

  const totalPaginas = Math.max(1, Math.ceil(pedidosOrdenados.length / porPagina));
  const paginaSegura = Math.min(pagina, totalPaginas);
  const pedidosPagina = pedidosOrdenados.slice(
    (paginaSegura - 1) * porPagina,
    paginaSegura * porPagina
  );

  const toggleOrden = (col: ColumnaOrden) => {
    if (ordenCol === col) {
      setOrdenDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setOrdenCol(col);
      setOrdenDir('asc');
    }
    setPagina(1);
  };

  const renderIconoOrden = (col: ColumnaOrden) => {
    if (ordenCol !== col) {
      return <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />;
    }
    return ordenDir === 'asc' ? (
      <ArrowUp className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
    ) : (
      <ArrowDown className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
    );
  };

  const todosPaginaSeleccionados =
    pedidosPagina.length > 0 && pedidosPagina.every((p) => seleccionados.has(p.id));

  const toggleSeleccionarTodosPagina = () => {
    setSeleccionados((prev) => {
      const next = new Set(prev);
      if (todosPaginaSeleccionados) {
        pedidosPagina.forEach((p) => next.delete(p.id));
      } else {
        pedidosPagina.forEach((p) => next.add(p.id));
      }
      return next;
    });
  };

  const toggleSeleccion = (id: number) => {
    setSeleccionados((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleExpandir = (id: number) => {
    setExpandidos((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const aplicarCambioMasivo = () => {
    if (seleccionados.size === 0) return;
    void cambiarEstadoMasivo(Array.from(seleccionados), estadoMasivo);
    setSeleccionados(new Set());
  };

  const handleDescargarPDF = () => {
    if (pedidosOrdenados.length === 0) {
      agregarToast({
        tipo: 'aviso',
        titulo: 'No hay pedidos para generar el PDF',
        descripcion: 'Ajusta los filtros de búsqueda para incluir al menos un pedido.',
      });
      return;
    }
    generarReportePedidosPDF(pedidosOrdenados, filtros);
    agregarToast({
      tipo: 'exito',
      titulo: 'Reporte PDF generado',
      descripcion: `${pedidosOrdenados.length} pedido${pedidosOrdenados.length === 1 ? '' : 's'} listo${pedidosOrdenados.length === 1 ? '' : 's'} para imprimir`,
    });
  };

  const hayFiltrosActivos =
    filtros.busqueda !== '' ||
    filtros.estado !== 'Todos' ||
    filtros.pais !== 'Todos' ||
    filtros.provincia !== 'Todas' ||
    filtros.soloConAvisos;

  const contarTotalAvisosPedidos = avisosPorPedido.size;

  const handleAnadirAlEnvioDestino = async () => {
    if (!envioDestinoParaAnadirId || seleccionBultos.length === 0 || anadiendoAlEnvio) return;
    setAnadiendoAlEnvio(true);
    try {
      await anadirBultosAEnvio(envioDestinoParaAnadirId, seleccionBultos);
    } finally {
      setAnadiendoAlEnvio(false);
    }
  };

  return (
    <div className={`space-y-4 ${seleccionBultos.length > 0 ? 'pb-24' : ''}`}>
      {/* Banner si estamos en modo "Añadir más bultos a un envío existente" */}
      {envioDestinoParaAnadirId !== null && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-200">
          <div className="flex items-center gap-2">
            <Truck className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
            <span>
              Modo selección para <strong>Envío #{envioDestinoParaAnadirId}</strong>: expande los
              pedidos, marca los productos que deseas añadir y confirma en la barra inferior.
            </span>
          </div>
          <button
            type="button"
            onClick={cancelarAnadirBultosAEnvio}
            className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-slate-900 dark:text-red-300"
          >
            Cancelar
          </button>
        </div>
      )}

      {/* Barra de búsqueda y filtros */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="relative md:col-span-9">
            <label htmlFor="buscador-pedidos" className="sr-only">
              Buscar pedidos
            </label>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="buscador-pedidos"
              type="search"
              value={filtros.busqueda}
              onChange={(e) => {
                setFiltros((prev) => ({ ...prev, busqueda: e.target.value }));
                setPagina(1);
              }}
              placeholder="Buscar por ID, referencia, nº de seguimiento o producto..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-900"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="filtro-estado" className="sr-only">
              Filtrar por estado
            </label>
            <select
              id="filtro-estado"
              value={filtros.estado}
              onChange={(e) => {
                setFiltros((prev) => ({
                  ...prev,
                  estado: e.target.value as EstadoPedido | 'Todos',
                }));
                setPagina(1);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="Todos">Todos los estados</option>
              {ESTADOS_PEDIDO.map((est) => (
                <option key={est} value={est}>
                  {est}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setFiltros((prev) => ({ ...prev, soloConAvisos: !prev.soloConAvisos }));
                setPagina(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                filtros.soloConAvisos
                  ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Solo con avisos ({contarTotalAvisosPedidos})</span>
            </button>

            {hayFiltrosActivos && (
              <button
                type="button"
                onClick={() => {
                  limpiarFiltros();
                  setPagina(1);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Limpiar filtros</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
              Mostrando <strong className="text-slate-800 dark:text-slate-200">{pedidosOrdenados.length}</strong> de{' '}
              {pedidos.length} pedidos
            </p>
            <button
              type="button"
              disabled={pedidosOrdenados.length === 0}
              onClick={handleDescargarPDF}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 whitespace-nowrap hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileDown className="h-3.5 w-3.5 text-red-600 dark:text-red-400" aria-hidden="true" />
              <span>Descargar PDF</span>
            </button>
          </div>
        </div>
      </div>

      {/* Barra de acción masiva */}
      {seleccionados.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 dark:border-blue-900 dark:bg-blue-950/40">
          <div className="flex items-center gap-2 text-sm font-medium text-blue-900 dark:text-blue-200">
            <span className="tabular-nums">{seleccionados.size}</span>
            <span>pedido{seleccionados.size === 1 ? '' : 's'} seleccionado{seleccionados.size === 1 ? '' : 's'}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="select-estado-masivo" className="text-xs text-blue-800 dark:text-blue-300">
              Cambiar estado a:
            </label>
            <select
              id="select-estado-masivo"
              value={estadoMasivo}
              onChange={(e) => setEstadoMasivo(e.target.value as EstadoPedido)}
              className="rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:outline-none dark:border-blue-800 dark:bg-slate-900 dark:text-slate-100"
            >
              {ESTADOS_PEDIDO.map((est) => (
                <option key={est} value={est}>
                  {est}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={aplicarCambioMasivo}
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              Aplicar
            </button>
            <button
              type="button"
              onClick={() => setSeleccionados(new Set())}
              className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:text-blue-300 dark:hover:bg-blue-900/50"
            >
              Deseleccionar
            </button>
          </div>
        </div>
      )}

      {/* Tabla principal o estado vacío */}
      {pedidosOrdenados.length === 0 ? (
        <EstadoVacio
          titulo="No hay pedidos que coincidan con los filtros"
          descripcion="Prueba a cambiar los criterios de búsqueda o restablece los filtros activos."
          textoAccion={hayFiltrosActivos ? 'Limpiar filtros' : 'Crear pedido'}
          onAccion={hayFiltrosActivos ? limpiarFiltros : abrirNuevoPedido}
          textoSecundario={hayFiltrosActivos ? 'Nuevo pedido' : undefined}
          onSecundario={hayFiltrosActivos ? abrirNuevoPedido : undefined}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm dark:divide-slate-800">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                <tr>
                  <th scope="col" className="w-10 px-3 py-3">
                    <input
                      type="checkbox"
                      aria-label="Seleccionar todos los pedidos de esta página"
                      checked={todosPaginaSeleccionados}
                      onChange={toggleSeleccionarTodosPagina}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                  </th>
                  <th scope="col" className="w-9 px-1 py-3">
                    <span className="sr-only">Expandir</span>
                  </th>
                  <th scope="col" className="px-3 py-3">
                    <button
                      type="button"
                      onClick={() => toggleOrden('id')}
                      className="inline-flex items-center gap-1 whitespace-nowrap hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>ID</span>
                      {renderIconoOrden('id')}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-3">
                    <button
                      type="button"
                      onClick={() => toggleOrden('referencia')}
                      className="inline-flex items-center gap-1 whitespace-nowrap hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Referencia</span>
                      {renderIconoOrden('referencia')}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-3">
                    <button
                      type="button"
                      onClick={() => toggleOrden('fecha')}
                      className="inline-flex items-center gap-1 whitespace-nowrap hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Fecha</span>
                      {renderIconoOrden('fecha')}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-3">
                    <button
                      type="button"
                      onClick={() => toggleOrden('personaEnvio')}
                      className="inline-flex items-center gap-1 whitespace-nowrap hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Persona de envío</span>
                      {renderIconoOrden('personaEnvio')}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-3">
                    <button
                      type="button"
                      onClick={() => toggleOrden('transportista')}
                      className="inline-flex items-center gap-1 whitespace-nowrap hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Logística / Seg.</span>
                      {renderIconoOrden('transportista')}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleOrden('importeTotal')}
                      className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Importe</span>
                      {renderIconoOrden('importeTotal')}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleOrden('productos')}
                      className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Productos</span>
                      {renderIconoOrden('productos')}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-3">
                    <button
                      type="button"
                      onClick={() => toggleOrden('estado')}
                      className="inline-flex items-center gap-1 whitespace-nowrap hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Estado</span>
                      {renderIconoOrden('estado')}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    Acciones
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {pedidosPagina.map((pedido: Pedido) => {
                  const estaSeleccionado = seleccionados.has(pedido.id);
                  const estaExpandido = expandidos.has(pedido.id);
                  const avisosPedido = avisosPorPedido.get(pedido.id) || [];
                  const totalUnidades = pedido.lineas.reduce((acc, l) => acc + l.cantidad, 0);
                  const totalesListado = obtenerTotalesPedidoParaListado(pedido);

                  return (
                    <React.Fragment key={pedido.id}>
                      <tr
                        className={`transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40 ${
                          estaSeleccionado ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''
                        }`}
                      >
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Seleccionar pedido ${pedido.id}`}
                            checked={estaSeleccionado}
                            onChange={() => toggleSeleccion(pedido.id)}
                            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                        </td>
                        <td className="px-1 py-3">
                          <button
                            type="button"
                            onClick={() => toggleExpandir(pedido.id)}
                            aria-expanded={estaExpandido}
                            aria-label={
                              estaExpandido
                                ? `Ocultar productos del pedido ${pedido.id}`
                                : `Ver productos del pedido ${pedido.id}`
                            }
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          >
                            {estaExpandido ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>
                        </td>
                        <td className="px-3 py-3 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap dark:text-slate-100">
                          <div className="inline-flex items-center gap-1.5">
                            <span>#{pedido.id}</span>
                            {avisosPedido.length > 0 && (
                              <button
                                type="button"
                                onClick={() => abrirDetallePedido(pedido.id)}
                                title={avisosPedido.map((a) => a.mensaje).join(' · ')}
                                aria-label={`${avisosPedido.length} avisos de calidad de datos`}
                                className="shrink-0 rounded p-0.5 text-amber-600 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/60"
                              >
                                <AlertTriangle className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-600 whitespace-nowrap dark:text-slate-300">
                          {pedido.referencia}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap dark:text-slate-300">
                          {pedido.fecha || '—'}
                        </td>
                        <td className="px-3 py-3 text-xs font-medium text-slate-800 whitespace-nowrap dark:text-slate-200">
                          {totalesListado.personaEnvio || '—'}
                        </td>
                        <td className="px-3 py-3">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                              {pedido.transportista || 'Nacex'}
                            </p>
                            {pedido.numeroSeguimiento && (
                              <p className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">
                                {pedido.numeroSeguimiento}
                              </p>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap dark:text-slate-100">
                          {totalesListado.importeTotal !== undefined &&
                          totalesListado.importeTotal !== null
                            ? formatearImporteEUR(totalesListado.importeTotal)
                            : '—'}
                        </td>
                        <td className="px-3 py-3 text-right whitespace-nowrap">
                          <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                            {totalUnidades}
                          </span>
                          <span className="ml-1 text-xs text-slate-500 dark:text-slate-400">
                            ({pedido.lineas.length} {pedido.lineas.length === 1 ? 'lín.' : 'líns.'})
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <EstadoBadge estado={pedido.estado} compacto />
                              {(() => {
                                const estadoIncompleto = formatearEstadoIncompletoPedido(pedido);
                                if (!estadoIncompleto.esIncompleto) return null;
                                return (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-orange-300 bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-800 tabular-nums dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                                    <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                                    <span>{estadoIncompleto.textoBadge}</span>
                                  </span>
                                );
                              })()}
                            </div>
                            {(() => {
                              if (pedido.estado !== 'Entregado') return null;
                              const entradas = pedido.historialEstados || [];
                              for (let i = entradas.length - 1; i >= 0; i--) {
                                if (entradas[i]?.estado === 'Entregado' && entradas[i]?.usuario) {
                                  return (
                                    <span className="text-[10px] leading-tight text-emerald-700 dark:text-emerald-400">
                                      {entradas[i].usuario} · {formatearFechaHoraHistorial(entradas[i].fecha)}
                                    </span>
                                  );
                                }
                              }
                              return null;
                            })()}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => abrirDetallePedido(pedido.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Editar</span>
                          </button>
                        </td>
                      </tr>

                      {/* Fila expandida con líneas de productos, selección para envíos, logística y avisos */}
                      {estaExpandido && (
                        <tr className="bg-slate-50/70 dark:bg-slate-800/30">
                          <td colSpan={11} className="px-6 py-4">
                            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                              <div className="lg:col-span-2">
                                {(() => {
                                  const pedidoBloqueadoOperador =
                                    !esAdmin && pedido.estado === 'Entregado';
                                  const lineasElegibles = pedido.lineas.filter(
                                    (l) => !l.envioId && l.producto.trim() !== ''
                                  );
                                  const todasMarcadas =
                                    !pedidoBloqueadoOperador &&
                                    lineasElegibles.length > 0 &&
                                    lineasElegibles.every((l) =>
                                      seleccionBultosKeys.has(`${pedido.id}::${l.id}`)
                                    );

                                  return (
                                    <>
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                                          Líneas del pedido
                                        </p>

                                        {lineasElegibles.length > 0 && (
                                          <label
                                            className={`inline-flex items-center gap-2 text-xs font-medium ${
                                              pedidoBloqueadoOperador
                                                ? 'cursor-not-allowed text-slate-400 dark:text-slate-500'
                                                : 'cursor-pointer text-slate-700 dark:text-slate-200'
                                            }`}
                                            title={
                                              pedidoBloqueadoOperador
                                                ? 'Los operadores no pueden seleccionar productos de pedidos Entregados'
                                                : 'Seleccionar o desmarcar todos los productos libres de este pedido'
                                            }
                                          >
                                            <input
                                              type="checkbox"
                                              disabled={pedidoBloqueadoOperador}
                                              checked={todasMarcadas}
                                              onChange={() =>
                                                toggleSeleccionarTodosProductosPedido(pedido)
                                              }
                                              className="h-4 w-4 rounded border-slate-300 text-red-600 focus:ring-red-500 disabled:opacity-40"
                                            />
                                            <span>Seleccionar todos los productos del pedido</span>
                                          </label>
                                        )}
                                      </div>

                                      {pedidoBloqueadoOperador && (
                                        <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                                          Pedido Entregado: solo un administrador puede seleccionar
                                          sus productos para un envío.
                                        </p>
                                      )}

                                      <ul className="mt-2 divide-y divide-slate-200/70 rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                                        {pedido.lineas.map((linea) => {
                                          const yaEnEnvio =
                                            typeof linea.envioId === 'number' && linea.envioId > 0;
                                          const deshabilitada =
                                            yaEnEnvio || pedidoBloqueadoOperador;
                                          const marcada = seleccionBultosKeys.has(
                                            `${pedido.id}::${linea.id}`
                                          );
                                          const posBulto = obtenerPosicionBultoEnPedido(
                                            pedido,
                                            linea.id,
                                            linea.producto
                                          );
                                          const envioAsignado = yaEnEnvio
                                            ? envios.find((e) => e.id === linea.envioId)
                                            : undefined;
                                          const bultoAsignado = envioAsignado?.bultos?.find(
                                            (b) =>
                                              b.pedidoId === pedido.id &&
                                              (b.lineaId
                                                ? b.lineaId === linea.id
                                                : b.producto === linea.producto)
                                          );

                                          return (
                                            <li
                                              key={linea.id}
                                              className={`flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-xs ${
                                                marcada
                                                  ? 'bg-red-50/70 dark:bg-red-950/20'
                                                  : ''
                                              }`}
                                            >
                                              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                                <input
                                                  type="checkbox"
                                                  aria-label={`Seleccionar ${linea.producto} del pedido ${pedido.id} para envío`}
                                                  disabled={deshabilitada}
                                                  checked={marcada}
                                                  onChange={() =>
                                                    toggleSeleccionLineaEnvio(pedido, linea)
                                                  }
                                                  className="h-4 w-4 shrink-0 rounded border-slate-300 text-red-600 focus:ring-red-500 disabled:cursor-not-allowed disabled:opacity-40"
                                                />
                                                {posBulto && (
                                                  <span className="inline-flex shrink-0 items-center rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                                    Bulto {posBulto.numero} de {posBulto.total}
                                                  </span>
                                                )}
                                                <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                                                  {linea.producto}
                                                </span>
                                                {linea.entregado === true && (
                                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                                                    <CheckCircle2
                                                      className="h-3 w-3 shrink-0"
                                                      aria-hidden="true"
                                                    />
                                                    <span>
                                                      Entregado
                                                      {linea.entregadoEn
                                                        ? ` · ${formatearFechaHoraHistorial(linea.entregadoEn)}`
                                                        : ''}
                                                    </span>
                                                  </span>
                                                )}
                                                {(() => {
                                                  if (!yaEnEnvio || !envioAsignado) return null;
                                                  const personaBulto = bultoAsignado
                                                    ? obtenerPersonaEfectivaBulto(
                                                        bultoAsignado,
                                                        envioAsignado
                                                      )
                                                    : '';
                                                  const clavePersona =
                                                    normalizarPersonaEnvio(personaBulto);
                                                  const entregaDoc = entregasNacex.find(
                                                    (ent) =>
                                                      ent.envioId === linea.envioId &&
                                                      ent.pedidoId === pedido.id &&
                                                      (clavePersona
                                                        ? ent.personaClave === clavePersona
                                                        : true)
                                                  );

                                                  if (entregaDoc?.estado === 'Entregado') {
                                                    return (
                                                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                                                        <CheckCircle2
                                                          className="h-3 w-3 shrink-0"
                                                          aria-hidden="true"
                                                        />
                                                        <span>
                                                          Entregado a Nacex por{' '}
                                                          {entregaDoc.entregadoANacexPor ||
                                                            personaBulto ||
                                                            'Persona'}
                                                          {entregaDoc.entregadoANacexEn
                                                            ? ` (${formatearFechaHoraHistorial(
                                                                entregaDoc.entregadoANacexEn
                                                              )})`
                                                            : ''}
                                                        </span>
                                                      </span>
                                                    );
                                                  }

                                                  if (
                                                    envioAsignado.estado === 'Enviado' &&
                                                    entregaDoc?.estado === 'Pendiente'
                                                  ) {
                                                    return (
                                                      <span className="inline-flex shrink-0 items-center rounded-md border border-orange-300 bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                                                        Pendiente de entregar a Nacex
                                                      </span>
                                                    );
                                                  }

                                                  return null;
                                                })()}
                                                {yaEnEnvio && (
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      abrirDetalleEnvio(linea.envioId!)
                                                    }
                                                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
                                                  >
                                                    <Truck
                                                      className="h-3 w-3"
                                                      aria-hidden="true"
                                                    />
                                                    <span>En envío #{linea.envioId}</span>
                                                  </button>
                                                )}
                                              </div>
                                              <span className="shrink-0 font-mono font-semibold text-slate-600 tabular-nums dark:text-slate-300">
                                                {linea.cantidad} ud{linea.cantidad === 1 ? '' : 's'}.
                                              </span>
                                            </li>
                                          );
                                        })}
                                      </ul>
                                    </>
                                  );
                                })()}
                              </div>

                              <div className="space-y-2 text-xs">
                                <p className="font-semibold text-slate-500 dark:text-slate-400">
                                  Identificación y logística
                                </p>
                                <p className="text-slate-600 dark:text-slate-400">
                                  Persona de envío:{' '}
                                  <strong className="font-bold text-red-700 dark:text-red-400">
                                    {totalesListado.personaEnvio || 'No especificada'}
                                  </strong>
                                </p>
                                <p className="text-slate-600 dark:text-slate-400">
                                  Importe total:{' '}
                                  <strong className="font-mono font-bold text-red-700 tabular-nums dark:text-red-400">
                                    {totalesListado.importeTotal !== undefined
                                      ? formatearImporteEUR(totalesListado.importeTotal)
                                      : '—'}
                                  </strong>
                                </p>
                                <p className="text-slate-600 dark:text-slate-400">
                                  Transportista:{' '}
                                  <strong className="text-slate-800 dark:text-slate-200">
                                    {pedido.transportista || 'Nacex'}
                                  </strong>{' '}
                                  {pedido.numeroSeguimiento && (
                                    <span className="font-mono">({pedido.numeroSeguimiento})</span>
                                  )}
                                </p>
                                {pedido.notas && (
                                  <p className="text-slate-600 dark:text-slate-400">
                                    Notas: {pedido.notas}
                                  </p>
                                )}

                                {((pedido.imputacionesEnvio?.length || 0) > 0 ||
                                  (pedido.imputacionesManuales?.length || 0) > 0) && (
                                  <div className="pt-2">
                                    <p className="font-semibold text-slate-500 dark:text-slate-400">
                                      Envíos e imputaciones
                                    </p>
                                    <ul className="mt-1.5 space-y-1.5">
                                      {(pedido.imputacionesEnvio || []).map((imp, idx) => (
                                        <li
                                          key={`${imp.envioId}-${imp.persona}-${idx}`}
                                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                                        >
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() => abrirDetalleEnvio(imp.envioId)}
                                              className="font-mono font-bold text-blue-600 hover:underline dark:text-blue-400"
                                            >
                                              Envío #{imp.envioId}
                                            </button>
                                            <EstadoBadge estado={imp.estado} compacto />
                                          </div>
                                          <div className="flex items-center gap-2">
                                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                                              {imp.persona || 'Sin persona'}
                                            </span>
                                            <span className="font-mono font-bold text-red-700 tabular-nums dark:text-red-400">
                                              {formatearImporteEUR(imp.importe)}
                                            </span>
                                          </div>
                                        </li>
                                      ))}
                                      {(pedido.imputacionesManuales || []).map((man) => (
                                        <li
                                          key={man.id}
                                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/80 bg-white px-2.5 py-1.5 text-[11px] dark:border-amber-900/60 dark:bg-slate-900"
                                        >
                                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                                            Manual
                                          </span>
                                          <div className="flex items-center gap-2">
                                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                                              {man.persona || 'Sin persona'}
                                            </span>
                                            <span className="font-mono font-bold text-red-700 tabular-nums dark:text-red-400">
                                              {formatearImporteEUR(man.importe)}
                                            </span>
                                          </div>
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}

                                {pedido.historialEstados && pedido.historialEstados.length > 0 && (
                                  <div className="pt-2">
                                    <p className="font-semibold text-slate-500 dark:text-slate-400">
                                      Historial de estados
                                    </p>
                                    <ol className="mt-1.5 space-y-2 border-l border-slate-200 pl-3 dark:border-slate-700">
                                      {pedido.historialEstados.map((item, idx) => (
                                        <li key={idx} className="text-[11px]">
                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <EstadoBadge estado={item.estado} compacto />
                                            <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                                              {formatearFechaHoraHistorial(item.fecha)}
                                            </span>
                                          </div>
                                          {item.usuario && (
                                            <p className="mt-0.5 font-medium text-emerald-700 dark:text-emerald-400">
                                              Marcado por: {item.usuario}
                                            </p>
                                          )}
                                          {item.nota && (
                                            <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                                              {item.nota}
                                            </p>
                                          )}
                                        </li>
                                      ))}
                                    </ol>
                                  </div>
                                )}

                                {avisosPedido.length > 0 && (
                                  <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                                    <p className="font-semibold">Avisos detectados:</p>
                                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                                      {avisosPedido.map((a, i) => (
                                        <li key={i}>{a.mensaje}</li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Paginación */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
            <div className="flex items-center gap-2">
              <label htmlFor="filas-por-pagina">Filas por página:</label>
              <select
                id="filas-por-pagina"
                value={porPagina}
                onChange={(e) => {
                  setPorPagina(Number(e.target.value));
                  setPagina(1);
                }}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </div>

            <div className="flex items-center gap-3">
              <span className="tabular-nums">
                Página {paginaSegura} de {totalPaginas}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={paginaSegura <= 1}
                  onClick={() => setPagina((p) => Math.max(1, p - 1))}
                  aria-label="Página anterior"
                  className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={paginaSegura >= totalPaginas}
                  onClick={() => setPagina((p) => Math.min(totalPaginas, p + 1))}
                  aria-label="Página siguiente"
                  className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Acceso rápido inferior */}
      <div className="flex justify-end">
        <button
          type="button"
          onClick={abrirNuevoPedido}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Añadir otro pedido manualmente</span>
        </button>
      </div>

      {/* Barra flotante inferior fija para generar envío */}
      {seleccionBultos.length > 0 && (
        <div className="no-print fixed right-4 bottom-4 left-4 z-40 mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-300 bg-slate-900 px-4 py-3 text-white shadow-2xl lg:left-64 dark:border-slate-700 dark:bg-slate-800">
          <div className="flex items-start gap-2.5 text-sm font-semibold">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-600 text-white">
              <Truck className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <p className="tabular-nums">
                {seleccionBultos.length} {seleccionBultos.length === 1 ? 'bulto' : 'bultos'}{' '}
                seleccionado{seleccionBultos.length === 1 ? '' : 's'}
              </p>
              {avisosSeleccionIncompleta.length > 0 && (
                <div className="mt-1 space-y-0.5">
                  {avisosSeleccionIncompleta.map((av) => (
                    <p
                      key={av.pedidoId}
                      className="flex items-center gap-1 text-[11px] font-medium text-amber-300"
                    >
                      <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>
                        Pedido #{av.pedidoId}: seleccionados {av.seleccionados} de {av.total} bultos
                      </span>
                    </p>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {envioDestinoParaAnadirId !== null && (
              <button
                type="button"
                disabled={anadiendoAlEnvio}
                onClick={() => void handleAnadirAlEnvioDestino()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {anadiendoAlEnvio ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Añadir al envío #{envioDestinoParaAnadirId}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setModalGenerarEnvioAbierto(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-red-700"
            >
              <Truck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Generar envío</span>
            </button>

            <button
              type="button"
              onClick={limpiarSeleccionEnvio}
              className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              Limpiar selección
            </button>
          </div>
        </div>
      )}

      <ModalGenerarEnvio
        abierto={modalGenerarEnvioAbierto}
        onCerrar={() => setModalGenerarEnvioAbierto(false)}
      />
    </div>
  );
};
