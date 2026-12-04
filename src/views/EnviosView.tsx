import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  FileDown,
  FileSpreadsheet,
  Loader2,
  Package,
  Plus,
  Printer,
  Receipt,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { EstadoBadge } from '../components/EstadoBadge';
import { EstadoVacio } from '../components/EstadoVacio';
import { ModalConfirmacion } from '../components/ModalConfirmacion';
import { ModalEtiquetasBultos } from '../components/ModalEtiquetasBultos';
import { useAuth } from '../context/AuthContext';
import { obtenerFechaLocalHoy, usePedidos } from '../context/PedidosContext';
import {
  calcularImportesPorBulto,
  calcularSumaBultosEnvio,
  esEnvioEntregadoParcialmente,
  esEnvioIncompleto,
  formatearImporteEUR,
  normalizarPersonaEnvio,
  obtenerPersonaEfectivaBulto,
  obtenerPersonasUnicasEnvio,
  obtenerResumenesIncompletosEnvio,
  redondearImporte,
  resumirEntregasNacexPorEnvio,
  tieneImportePropioBulto,
} from '../services/sincronizacion';
import {
  AnchoPapelTicket,
  BultoEnvio,
  ESTADOS_ENVIO,
  Envio,
  EstadoEnvio,
  FORMAS_PAGO_TICKET,
  FormaPagoTicket,
} from '../types/pedido';
import type {
  ProgresoEliminacionEnvios,
  ResultadoEliminacionMasivaEnvios,
} from '../services/eliminarEnvios';
import {
  ResumenPreEliminacion,
  calcularResumenEliminacionEnvios,
} from '../services/eliminarEnviosPlan';
import {
  exportarCopiaSeguridadEnviosExcel,
  exportarEnviosExcel,
} from '../utils/excel';
import { formatearFechaHoraHistorial } from '../utils/fechas';
import { generarReporteEnviosPDF } from '../utils/pdf';
import {
  LineaTicketEntrada,
  MAX_LINEAS_TICKET,
  calcularImporteLineaCent,
  calcularTotalesTicket,
  centimosAEuros,
  formatearFechaHoraAndorra,
  formatearImporteTicket,
  formatearRedondeoTicket,
  normalizarDescuento,
  parsearPrecioEurosACentimos,
  sanitizarAnchoPapel,
} from '../utils/ticketCalculos';

type ColumnaOrdenEnvio =
  | 'id'
  | 'referencia'
  | 'fecha'
  | 'personaEnvio'
  | 'importe'
  | 'bultos'
  | 'estado';

interface LineaTicketDetalleForm {
  id: string;
  pedidoId?: number;
  numeroBultoPedido?: number;
  totalBultosPedido?: number;
  descripcion: string;
  unidadesStr: string;
  precioStr: string;
  descuentoStr: string;
  tipoIgi: number;
  manual: boolean;
}

const ESTILOS_KPI_ESTADO: Record<
  EstadoEnvio,
  { bordeActivo: string; bgActivo: string; texto: string }
> = {
  Pendiente: {
    bordeActivo: 'border-slate-500 ring-1 ring-slate-500/30',
    bgActivo: 'bg-slate-100/80 dark:bg-slate-800/80',
    texto: 'text-slate-700 dark:text-slate-200',
  },
  Preparado: {
    bordeActivo: 'border-blue-500 ring-1 ring-blue-500/30',
    bgActivo: 'bg-blue-50/80 dark:bg-blue-950/50',
    texto: 'text-blue-700 dark:text-blue-300',
  },
  Enviado: {
    bordeActivo: 'border-violet-500 ring-1 ring-violet-500/30',
    bgActivo: 'bg-violet-50/80 dark:bg-violet-950/50',
    texto: 'text-violet-700 dark:text-violet-300',
  },
  Entregado: {
    bordeActivo: 'border-emerald-500 ring-1 ring-emerald-500/30',
    bgActivo: 'bg-emerald-50/80 dark:bg-emerald-950/50',
    texto: 'text-emerald-700 dark:text-emerald-300',
  },
  Incidencia: {
    bordeActivo: 'border-red-500 ring-1 ring-red-500/30',
    bgActivo: 'bg-red-50/80 dark:bg-red-950/50',
    texto: 'text-red-700 dark:text-red-300',
  },
};

export const EnviosView: React.FC = () => {
  const { userProfile } = useAuth();
  const {
    pedidos,
    envios,
    entregasNacex,
    cargandoEnvios,
    envioSeleccionadoId,
    setEnvioSeleccionadoId,
    filtroPendientesANacex,
    setFiltroPendientesANacex,
    abrirDetallePedido,
    iniciarAnadirBultosAEnvio,
    actualizarEnvio,
    quitarBultoDeEnvio,
    cambiarEstadoMasivoEnvios,
    eliminarEnvio,
    eliminarEnviosMasivo,
    registroEliminaciones,
    cargandoRegistroEliminaciones,
    ticketsPorEnvioId,
    configTicket,
    abrirVistaPreviaTicket,
    crearTicketParaEnvioExistente,
    actualizarTicketEnvio,
    setVista,
    agregarToast,
  } = usePedidos();

  const esAdmin = userProfile?.rol === 'admin';

  // Pestaña activa en Envios (solo admin ve Historial de eliminaciones)
  const [pestanaEnvios, setPestanaEnvios] = useState<'listado' | 'historial'>('listado');
  const [registrosExpandidosIds, setRegistrosExpandidosIds] = useState<Set<string>>(new Set());

  // Filtros de lista
  const [busqueda, setBusqueda] = useState('');
  const [filtroEstado, setFiltroEstado] = useState<EstadoEnvio | 'Todos'>('Todos');
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [ordenCol, setOrdenCol] = useState<ColumnaOrdenEnvio>('id');
  const [ordenDir, setOrdenDir] = useState<'asc' | 'desc'>('desc');
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(10);
  const [seleccionados, setSeleccionados] = useState<Set<number>>(new Set());
  const [expandidos, setExpandidos] = useState<Set<number>>(new Set());
  const [estadoMasivo, setEstadoMasivo] = useState<EstadoEnvio>('Enviado');
  const [etiquetasEnvios, setEtiquetasEnvios] = useState<Envio[] | null>(null);

  // Estado de eliminación masiva (solo admin)
  const [modalConfirmarMasivoAbierto, setModalConfirmarMasivoAbierto] = useState(false);
  const [incluirEntregadosMasivo, setIncluirEntregadosMasivo] = useState(false);
  const [descargarCopiaMasivo, setDescargarCopiaMasivo] = useState(true);
  const [textoConfirmarEliminar, setTextoConfirmarEliminar] = useState('');
  const [modalProgresoMasivoAbierto, setModalProgresoMasivoAbierto] = useState(false);
  const [ejecutandoEliminacionMasiva, setEjecutandoEliminacionMasiva] = useState(false);
  const [progresoMasivo, setProgresoMasivo] = useState<ProgresoEliminacionEnvios>({
    eliminados: 0,
    total: 0,
    loteActual: 0,
    totalLotes: 0,
  });
  const [resultadoMasivo, setResultadoMasivo] = useState<ResultadoEliminacionMasivaEnvios | null>(
    null
  );
  const [incluirEntregadosUltimoIntento, setIncluirEntregadosUltimoIntento] = useState(false);
  const [copiaDescargadaUltimoIntento, setCopiaDescargadaUltimoIntento] = useState(false);
  const detenerEliminacionRef = useRef(false);

  // Estado de edición cuando hay un envío seleccionado
  const envioActual = useMemo(
    () =>
      envioSeleccionadoId !== null
        ? envios.find((e) => e.id === envioSeleccionadoId) || null
        : null,
    [envios, envioSeleccionadoId]
  );

  const ticketActual = useMemo(
    () => (envioActual ? ticketsPorEnvioId.get(envioActual.id) || null : null),
    [envioActual, ticketsPorEnvioId]
  );

  const [formRef, setFormRef] = useState('');
  const [formPersona, setFormPersona] = useState('');
  const [formImporte, setFormImporte] = useState('');
  const [formCalcularDesdeBultos, setFormCalcularDesdeBultos] = useState(false);
  const [formFecha, setFormFecha] = useState('');
  const [formEstado, setFormEstado] = useState<EstadoEnvio>('Pendiente');
  const [formBultos, setFormBultos] = useState<BultoEnvio[]>([]);
  const [bultosPersonalizadosAbiertos, setBultosPersonalizadosAbiertos] = useState<Set<number>>(
    new Set()
  );
  const [guardandoDetalle, setGuardandoDetalle] = useState(false);
  const [confirmarEliminarEnvio, setConfirmarEliminarEnvio] = useState(false);
  const [bultoAQuitar, setBultoAQuitar] = useState<BultoEnvio | null>(null);
  const [quitandoBulto, setQuitandoBulto] = useState(false);

  // Estado edición/generación de ticket del envío
  const [editandoTicketNuevo, setEditandoTicketNuevo] = useState(false);
  const [lineasTicketDet, setLineasTicketDet] = useState<LineaTicketDetalleForm[]>([]);
  const [formaPagoTicketDet, setFormaPagoTicketDet] = useState<FormaPagoTicket>('');
  const [anchoPapelTicketDet, setAnchoPapelTicketDet] = useState<AnchoPapelTicket>(
    configTicket.anchoPapelDefecto
  );
  const [preciosConIgiTicketDet, setPreciosConIgiTicketDet] = useState<boolean>(
    configTicket.preciosConIgi
  );
  const [guardandoTicketDet, setGuardandoTicketDet] = useState(false);
  const [errorTicketDet, setErrorTicketDet] = useState('');
  const [verHistorialImpresiones, setVerHistorialImpresiones] = useState(false);

  useEffect(() => {
    setBultosPersonalizadosAbiertos(new Set());
    setVerHistorialImpresiones(false);
  }, [envioSeleccionadoId]);

  useEffect(() => {
    if (!esAdmin && pestanaEnvios !== 'listado') {
      setPestanaEnvios('listado');
    }
  }, [esAdmin, pestanaEnvios]);

  useEffect(() => {
    const idsVivos = new Set(envios.map((e) => e.id));
    setSeleccionados((prev) => {
      if (prev.size === 0) return prev;
      let cambio = false;
      const next = new Set<number>();
      for (const id of prev) {
        if (idsVivos.has(id)) {
          next.add(id);
        } else {
          cambio = true;
        }
      }
      return cambio ? next : prev;
    });
  }, [envios]);

  useEffect(() => {
    if (!envioActual) return;
    setFormRef(envioActual.referencia || '');
    setFormPersona(envioActual.personaEnvio || '');
    setFormImporte(String(envioActual.importe ?? 0));
    setFormCalcularDesdeBultos(Boolean(envioActual.calcularImporteDesdeBultos));
    setFormFecha(envioActual.fecha || obtenerFechaLocalHoy());
    setFormEstado(envioActual.estado || 'Pendiente');
    setFormBultos((envioActual.bultos || []).map((b) => ({ ...b })));
  }, [envioActual]);

  useEffect(() => {
    if (!envioActual) {
      setEditandoTicketNuevo(false);
      setLineasTicketDet([]);
      setErrorTicketDet('');
      return;
    }
    if (ticketActual) {
      setEditandoTicketNuevo(false);
      setLineasTicketDet(
        ticketActual.lineas.map((l, idx) => ({
          id: `t-${envioActual.id}-${idx}`,
          ...(l.pedidoId !== undefined ? { pedidoId: l.pedidoId } : {}),
          ...(l.numeroBultoPedido !== undefined
            ? { numeroBultoPedido: l.numeroBultoPedido }
            : {}),
          ...(l.totalBultosPedido !== undefined
            ? { totalBultosPedido: l.totalBultosPedido }
            : {}),
          descripcion: l.descripcion,
          unidadesStr: String(l.unidades),
          precioStr: centimosAEuros(l.precioCent).toFixed(2),
          descuentoStr: String(l.descuento ?? 0),
          tipoIgi: l.tipoIgi,
          manual: Boolean(l.manual),
        }))
      );
      setFormaPagoTicketDet(ticketActual.formaPago || '');
      setAnchoPapelTicketDet(sanitizarAnchoPapel(ticketActual.anchoPapel));
      setPreciosConIgiTicketDet(
        typeof ticketActual.preciosConIgi === 'boolean'
          ? ticketActual.preciosConIgi
          : configTicket.preciosConIgi
      );
      setErrorTicketDet('');
    } else {
      setEditandoTicketNuevo(false);
      setLineasTicketDet([]);
      setFormaPagoTicketDet('');
      setAnchoPapelTicketDet(configTicket.anchoPapelDefecto);
      setPreciosConIgiTicketDet(configTicket.preciosConIgi);
      setErrorTicketDet('');
    }
  }, [
    envioActual,
    ticketActual,
    configTicket.anchoPapelDefecto,
    configTicket.preciosConIgi,
  ]);

  const sumaFormBultos = useMemo(() => calcularSumaBultosEnvio(formBultos), [formBultos]);

  const importesFormPorBulto = useMemo(() => {
    const total = formCalcularDesdeBultos
      ? sumaFormBultos
      : formImporte.trim() === ''
        ? 0
        : redondearImporte(Number(formImporte) || 0);
    return calcularImportesPorBulto({
      importe: total,
      bultos: formBultos,
      calcularImporteDesdeBultos: formCalcularDesdeBultos,
    });
  }, [formBultos, formCalcularDesdeBultos, sumaFormBultos, formImporte]);

  const pedidosPorId = useMemo(
    () => new Map(pedidos.map((p) => [p.id, p])),
    [pedidos]
  );

  const opcionesIgiTicket = useMemo(() => {
    const base =
      configTicket.tiposIgi.length > 0
        ? configTicket.tiposIgi
        : [0, 1, 2.5, 4.5, 9.5];
    const set = new Set<number>(base);
    if (ticketActual) {
      for (const l of ticketActual.lineas) {
        set.add(l.tipoIgi);
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [configTicket.tiposIgi, ticketActual]);

  const totalesTicketDet = useMemo(() => {
    const entradas: LineaTicketEntrada[] = lineasTicketDet.map((l) => {
      const uds = Math.max(0, Number(String(l.unidadesStr).replace(',', '.')) || 0);
      const precioCent = parsearPrecioEurosACentimos(l.precioStr) ?? 0;
      const desc = normalizarDescuento(Number(String(l.descuentoStr).replace(',', '.')) || 0);
      return {
        ...(l.pedidoId !== undefined ? { pedidoId: l.pedidoId } : {}),
        ...(l.numeroBultoPedido !== undefined
          ? { numeroBultoPedido: l.numeroBultoPedido }
          : {}),
        ...(l.totalBultosPedido !== undefined
          ? { totalBultosPedido: l.totalBultosPedido }
          : {}),
        descripcion: l.descripcion.trim() || 'Artículo',
        unidades: uds > 0 ? uds : 1,
        precioCent,
        descuento: desc,
        tipoIgi: l.tipoIgi,
        manual: l.manual,
      };
    });
    return calcularTotalesTicket(
      entradas,
      preciosConIgiTicketDet,
      configTicket.reglaRedondeo
    );
  }, [lineasTicketDet, preciosConIgiTicketDet, configTicket.reglaRedondeo]);

  const hayCambiosTicketDet = useMemo(() => {
    if (!ticketActual) return true;
    const preciosOriginal =
      typeof ticketActual.preciosConIgi === 'boolean'
        ? ticketActual.preciosConIgi
        : configTicket.preciosConIgi;
    if (preciosOriginal !== preciosConIgiTicketDet) return true;
    if ((ticketActual.formaPago || '') !== formaPagoTicketDet) return true;
    if (sanitizarAnchoPapel(ticketActual.anchoPapel) !== anchoPapelTicketDet) return true;
    if (ticketActual.lineas.length !== lineasTicketDet.length) return true;
    for (let i = 0; i < lineasTicketDet.length; i++) {
      const f = lineasTicketDet[i];
      const o = ticketActual.lineas[i];
      const uds = Math.round((Number(String(f.unidadesStr).replace(',', '.')) || 0) * 100) / 100;
      const pCent = parsearPrecioEurosACentimos(f.precioStr);
      const desc = normalizarDescuento(Number(String(f.descuentoStr || '0').replace(',', '.')) || 0);
      if (
        f.descripcion.trim() !== o.descripcion ||
        uds !== o.unidades ||
        pCent !== o.precioCent ||
        desc !== o.descuento ||
        f.tipoIgi !== o.tipoIgi ||
        f.manual !== o.manual
      ) {
        return true;
      }
    }
    return false;
  }, [
    ticketActual,
    configTicket.preciosConIgi,
    preciosConIgiTicketDet,
    formaPagoTicketDet,
    anchoPapelTicketDet,
    lineasTicketDet,
  ]);

  // KPIs globales sobre todos los envíos
  const kpis = useMemo(() => {
    const conteoPorEstado: Record<EstadoEnvio, number> = {
      Pendiente: 0,
      Preparado: 0,
      Enviado: 0,
      Entregado: 0,
      Incidencia: 0,
    };
    let totalBultos = 0;
    let totalUnidades = 0;
    for (const e of envios) {
      if (e.estado in conteoPorEstado) {
        conteoPorEstado[e.estado]++;
      }
      totalBultos += e.bultos?.length || 0;
      totalUnidades += (e.bultos || []).reduce((acc, b) => acc + (b.cantidad || 0), 0);
    }
    return { conteoPorEstado, totalBultos, totalUnidades };
  }, [envios]);

  const resumenANacexPorEnvio = useMemo(() => {
    const mapa = new Map<number, ReturnType<typeof resumirEntregasNacexPorEnvio>>();
    for (const e of envios) {
      mapa.set(e.id, resumirEntregasNacexPorEnvio(entregasNacex, e));
    }
    return mapa;
  }, [envios, entregasNacex]);

  // Filtrado y ordenación de envíos
  const enviosFiltrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return envios.filter((e) => {
      if (filtroEstado !== 'Todos' && e.estado !== filtroEstado) return false;
      if (filtroPendientesANacex && !resumenANacexPorEnvio.get(e.id)?.esPendienteANacex) return false;
      if (fechaDesde && (e.fecha || '') < fechaDesde) return false;
      if (fechaHasta && (e.fecha || '') > fechaHasta) return false;

      if (q) {
        const matchId = String(e.id).includes(q);
        const matchRef = (e.referencia || '').toLowerCase().includes(q);
        const matchPersona =
          (e.personaEnvio || '').toLowerCase().includes(q) ||
          obtenerPersonasUnicasEnvio(e).some((p) => p.toLowerCase().includes(q));
        const matchBultos = (e.bultos || []).some(
          (b) =>
            String(b.pedidoId).includes(q) ||
            (b.pedidoReferencia || '').toLowerCase().includes(q) ||
            (b.producto || '').toLowerCase().includes(q) ||
            (b.personaEnvio || '').toLowerCase().includes(q)
        );
        if (!matchId && !matchRef && !matchPersona && !matchBultos) return false;
      }
      return true;
    });
  }, [
    envios,
    resumenANacexPorEnvio,
    busqueda,
    filtroEstado,
    filtroPendientesANacex,
    fechaDesde,
    fechaHasta,
  ]);

  const enviosOrdenados = useMemo(() => {
    const copia = [...enviosFiltrados];
    copia.sort((a, b) => {
      let cmp = 0;
      switch (ordenCol) {
        case 'id':
          cmp = a.id - b.id;
          break;
        case 'referencia':
          cmp = (a.referencia || '').localeCompare(b.referencia || '');
          break;
        case 'fecha':
          cmp = (a.fecha || '').localeCompare(b.fecha || '');
          break;
        case 'personaEnvio':
          cmp = obtenerPersonasUnicasEnvio(a)
            .join(', ')
            .localeCompare(obtenerPersonasUnicasEnvio(b).join(', '), 'es');
          break;
        case 'importe':
          cmp = (a.importe || 0) - (b.importe || 0);
          break;
        case 'bultos':
          cmp = (a.bultos?.length || 0) - (b.bultos?.length || 0);
          break;
        case 'estado':
          cmp = (a.estado || '').localeCompare(b.estado || '', 'es');
          break;
      }
      return ordenDir === 'asc' ? cmp : -cmp;
    });
    return copia;
  }, [enviosFiltrados, ordenCol, ordenDir]);

  const totalPaginas = Math.max(1, Math.ceil(enviosOrdenados.length / porPagina));
  const paginaSegura = Math.min(pagina, totalPaginas);
  const enviosPagina = enviosOrdenados.slice(
    (paginaSegura - 1) * porPagina,
    paginaSegura * porPagina
  );

  const toggleOrden = (col: ColumnaOrdenEnvio) => {
    if (ordenCol === col) {
      setOrdenDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setOrdenCol(col);
      setOrdenDir('asc');
    }
    setPagina(1);
  };

  const renderIconoOrden = (col: ColumnaOrdenEnvio) => {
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
    enviosPagina.length > 0 && enviosPagina.every((e) => seleccionados.has(e.id));

  const todosFiltroSeleccionados =
    enviosOrdenados.length > 0 && enviosOrdenados.every((e) => seleccionados.has(e.id));

  const esSeleccionTotalFiltro =
    todosFiltroSeleccionados && seleccionados.size === enviosOrdenados.length;

  const enviosSeleccionadosLista = useMemo(
    () => envios.filter((e) => seleccionados.has(e.id)),
    [envios, seleccionados]
  );

  const resumenPreEliminacion: ResumenPreEliminacion | null = useMemo(() => {
    if (!esAdmin || !modalConfirmarMasivoAbierto) return null;
    return calcularResumenEliminacionEnvios(
      enviosSeleccionadosLista,
      pedidos,
      ticketsPorEnvioId,
      entregasNacex,
      incluirEntregadosMasivo
    );
  }, [
    esAdmin,
    modalConfirmarMasivoAbierto,
    enviosSeleccionadosLista,
    pedidos,
    ticketsPorEnvioId,
    entregasNacex,
    incluirEntregadosMasivo,
  ]);

  const toggleSeleccionarTodosPagina = () => {
    setSeleccionados((prev) => {
      const next = new Set(prev);
      if (todosPaginaSeleccionados) {
        enviosPagina.forEach((e) => next.delete(e.id));
      } else {
        enviosPagina.forEach((e) => next.add(e.id));
      }
      return next;
    });
  };

  const seleccionarTodosFiltroActual = () => {
    setSeleccionados(new Set(enviosOrdenados.map((e) => e.id)));
  };

  const toggleSeleccion = (id: number) => {
    setSeleccionados((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const abrirModalConfirmarEliminacionMasiva = () => {
    if (!esAdmin || seleccionados.size === 0) return;
    setIncluirEntregadosMasivo(false);
    setDescargarCopiaMasivo(true);
    setTextoConfirmarEliminar('');
    setModalConfirmarMasivoAbierto(true);
  };

  const ejecutarEliminacionIds = async (params: {
    enviosObjetivo: Envio[];
    incluirEntregados: boolean;
    generarCopiaExcel: boolean;
  }) => {
    if (!esAdmin || params.enviosObjetivo.length === 0 || ejecutandoEliminacionMasiva) return;

    let copiaRealizada = false;
    if (params.generarCopiaExcel) {
      try {
        exportarCopiaSeguridadEnviosExcel(
          params.enviosObjetivo,
          ticketsPorEnvioId,
          entregasNacex
        );
        copiaRealizada = true;
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'No se pudo generar el archivo Excel de respaldo.';
        agregarToast({
          tipo: 'error',
          titulo: 'Copia de seguridad fallida: eliminación cancelada',
          descripcion: msg,
        });
        return;
      }
    }

    detenerEliminacionRef.current = false;
    setModalConfirmarMasivoAbierto(false);
    setIncluirEntregadosUltimoIntento(params.incluirEntregados);
    setCopiaDescargadaUltimoIntento(copiaRealizada);
    setResultadoMasivo(null);
    setProgresoMasivo({
      eliminados: 0,
      total: params.enviosObjetivo.length,
      loteActual: 1,
      totalLotes: 1,
    });
    setEjecutandoEliminacionMasiva(true);
    setModalProgresoMasivoAbierto(true);

    try {
      const res = await eliminarEnviosMasivo({
        envioIds: params.enviosObjetivo.map((e) => e.id),
        incluirEntregados: params.incluirEntregados,
        copiaDescargada: copiaRealizada,
        debeDetener: () => detenerEliminacionRef.current,
        onProgreso: (p) => setProgresoMasivo(p),
      });

      setResultadoMasivo(res);

      if (res.eliminadosIds.length > 0) {
        const eliminadosSet = new Set(res.eliminadosIds);
        setSeleccionados((prev) => {
          const next = new Set<number>();
          for (const id of prev) {
            if (!eliminadosSet.has(id)) next.add(id);
          }
          return next;
        });
      }

      if (res.fallidosIds.length === 0 && !res.detenido && !res.errorAuditoria) {
        agregarToast({
          tipo: 'exito',
          titulo: `Se han eliminado ${res.eliminadosIds.length} envíos`,
          descripcion:
            res.omitidosIds.length > 0
              ? `Omitidos ${res.omitidosIds.length} envíos en estado Entregado.`
              : undefined,
        });
      } else {
        agregarToast({
          tipo: 'aviso',
          titulo: res.detenido
            ? 'Eliminación detenida por el usuario'
            : 'Eliminación completada con incidencias',
          descripcion: `Eliminados: ${res.eliminadosIds.length} · Omitidos: ${res.omitidosIds.length} · Fallidos: ${res.fallidosIds.length}`,
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Error inesperado al ejecutar la eliminación masiva.';
      setResultadoMasivo({
        eliminadosIds: [],
        omitidosIds: [],
        fallidos: [{ envioIds: params.enviosObjetivo.map((e) => e.id), motivo: msg }],
        fallidosIds: params.enviosObjetivo.map((e) => e.id),
        detenido: false,
        registroIds: [],
      });
      agregarToast({
        tipo: 'aviso',
        titulo: 'Error en eliminación masiva',
        descripcion: msg,
      });
    } finally {
      setEjecutandoEliminacionMasiva(false);
    }
  };

  const reintentarFallidosMasivo = async () => {
    if (!esAdmin || !resultadoMasivo || resultadoMasivo.fallidosIds.length === 0) return;
    const fallidosSet = new Set(resultadoMasivo.fallidosIds);
    const objetivos = envios.filter((e) => fallidosSet.has(e.id));
    if (objetivos.length === 0) {
      setModalProgresoMasivoAbierto(false);
      return;
    }
    await ejecutarEliminacionIds({
      enviosObjetivo: objetivos,
      incluirEntregados: incluirEntregadosUltimoIntento,
      generarCopiaExcel: copiaDescargadaUltimoIntento,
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

  const limpiarFiltros = () => {
    setBusqueda('');
    setFiltroEstado('Todos');
    setFiltroPendientesANacex(false);
    setFechaDesde('');
    setFechaHasta('');
    setPagina(1);
  };

  const hayFiltrosActivos =
    busqueda !== '' ||
    filtroEstado !== 'Todos' ||
    filtroPendientesANacex ||
    fechaDesde !== '' ||
    fechaHasta !== '';

  const subtituloExportacion = useMemo(() => {
    const partes: string[] = [];
    if (busqueda.trim()) partes.push(`Búsqueda: "${busqueda.trim()}"`);
    if (filtroEstado !== 'Todos') partes.push(`Estado: ${filtroEstado}`);
    if (filtroPendientesANacex) partes.push('Pendientes de entregar a Nacex');
    if (fechaDesde) partes.push(`Desde: ${fechaDesde}`);
    if (fechaHasta) partes.push(`Hasta: ${fechaHasta}`);
    return partes.length > 0
      ? `Filtros: ${partes.join(' · ')}`
      : 'Sin filtros activos (todos los envíos)';
  }, [busqueda, filtroEstado, filtroPendientesANacex, fechaDesde, fechaHasta]);

  // =====================================================================
  // SUBVISTA: DETALLE Y EDICIÓN DE UN ENVÍO
  // =====================================================================
  if (envioSeleccionadoId !== null) {
    if (!envioActual) {
      return (
        <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            No se encontró el envío #{envioSeleccionadoId}.
          </p>
          <button
            type="button"
            onClick={() => setEnvioSeleccionadoId(null)}
            className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            Volver a envíos
          </button>
        </div>
      );
    }

    const soloLecturaOperador = !esAdmin && envioActual.estado === 'Entregado';

    const togglePersonalizarBultoDetalle = (numeroBulto: number) => {
      setBultosPersonalizadosAbiertos((prev) => {
        const next = new Set(prev);
        if (next.has(numeroBulto)) next.delete(numeroBulto);
        else next.add(numeroBulto);
        return next;
      });
    };

    const actualizarImporteBultoDetalle = (numeroBulto: number, valor: string) => {
      setFormBultos((prev) =>
        prev.map((b) => {
          if (b.numeroBulto !== numeroBulto) return b;
          if (valor.trim() === '') {
            const copia = { ...b };
            delete copia.importe;
            return copia;
          }
          const num = Number(valor);
          return {
            ...b,
            importe: Number.isNaN(num) || num < 0 ? 0 : redondearImporte(num),
          };
        })
      );
    };

    const actualizarPersonaBultoDetalle = (numeroBulto: number, valor: string) => {
      setFormBultos((prev) =>
        prev.map((b) => {
          if (b.numeroBulto !== numeroBulto) return b;
          if (!valor.trim()) {
            const copia = { ...b };
            delete copia.personaEnvio;
            return copia;
          }
          return {
            ...b,
            personaEnvio: valor,
          };
        })
      );
    };

    const ejecutarGuardadoDetalle = async () => {
      if (soloLecturaOperador || guardandoDetalle) return;
      let impFinal = sumaFormBultos;
      if (!formCalcularDesdeBultos) {
        const imp = formImporte.trim() === '' ? 0 : Number(formImporte);
        if (Number.isNaN(imp) || imp < 0) {
          agregarToast({
            tipo: 'error',
            titulo: 'Importe no válido',
            descripcion: 'El importe debe ser un número mayor o igual que 0.',
          });
          return;
        }
        impFinal = redondearImporte(imp);
      }

      setGuardandoDetalle(true);
      try {
        await actualizarEnvio({
          ...envioActual,
          referencia: formRef.trim().toUpperCase(),
          personaEnvio: formPersona.trim(),
          importe: impFinal,
          calcularImporteDesdeBultos: formCalcularDesdeBultos,
          fecha: formFecha.trim() || obtenerFechaLocalHoy(),
          estado: formEstado,
          bultos: formBultos.map((b) => ({
            ...b,
            ...(b.personaEnvio?.trim() ? { personaEnvio: b.personaEnvio.trim().slice(0, 120) } : {}),
          })),
        });
      } catch {
        // El error ya fue mostrado en toast por actualizarEnvio
      } finally {
        setGuardandoDetalle(false);
      }
    };

    const handleGuardarDetalle = async (e: React.FormEvent) => {
      e.preventDefault();
      await ejecutarGuardadoDetalle();
    };

    const confirmarQuitarBulto = async () => {
      if (!bultoAQuitar || quitandoBulto) return;
      setQuitandoBulto(true);
      try {
        await quitarBultoDeEnvio(envioActual.id, bultoAQuitar.numeroBulto);
        setBultoAQuitar(null);
      } catch {
        // El error ya fue mostrado en toast por quitarBultoDeEnvio
      } finally {
        setQuitandoBulto(false);
      }
    };

    const iniciarTicketParaEnvioExistente = () => {
      const filas: LineaTicketDetalleForm[] = (envioActual.bultos || [])
        .slice(0, MAX_LINEAS_TICKET)
        .map((b, idx) => ({
          id: `new-bulto-${b.numeroBulto}-${idx}`,
          pedidoId: b.pedidoId,
          ...(b.numeroBultoPedido !== undefined
            ? { numeroBultoPedido: b.numeroBultoPedido }
            : {}),
          ...(b.totalBultosPedido !== undefined
            ? { totalBultosPedido: b.totalBultosPedido }
            : {}),
          descripcion: b.producto,
          unidadesStr: String(b.cantidad || 1),
          precioStr: '',
          descuentoStr: '0',
          tipoIgi: configTicket.igiPorDefecto,
          manual: false,
        }));
      setLineasTicketDet(filas);
      setFormaPagoTicketDet('');
      setAnchoPapelTicketDet(configTicket.anchoPapelDefecto);
      setPreciosConIgiTicketDet(configTicket.preciosConIgi);
      setErrorTicketDet('');
      setEditandoTicketNuevo(true);
    };

    const actualizarLineaTicketDet = (
      idLinea: string,
      cambios: Partial<LineaTicketDetalleForm>
    ) => {
      setErrorTicketDet('');
      setLineasTicketDet((prev) =>
        prev.map((l) => (l.id === idLinea ? { ...l, ...cambios } : l))
      );
    };

    const agregarLineaManualTicketDet = () => {
      if (lineasTicketDet.length >= MAX_LINEAS_TICKET) return;
      setErrorTicketDet('');
      setLineasTicketDet((prev) => [
        ...prev,
        {
          id: `manual-det-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          descripcion: '',
          unidadesStr: '1',
          precioStr: '',
          descuentoStr: '0',
          tipoIgi: configTicket.igiPorDefecto,
          manual: true,
        },
      ]);
    };

    const eliminarLineaTicketDet = (idLinea: string) => {
      setErrorTicketDet('');
      setLineasTicketDet((prev) => prev.filter((l) => l.id !== idLinea));
    };

    const validarYConvertirLineasTicketDet = (): LineaTicketEntrada[] | null => {
      if (lineasTicketDet.length === 0) {
        setErrorTicketDet('El ticket debe tener al menos 1 línea.');
        return null;
      }
      if (lineasTicketDet.length > MAX_LINEAS_TICKET) {
        setErrorTicketDet(`Máximo ${MAX_LINEAS_TICKET} líneas por ticket.`);
        return null;
      }

      const resultado: LineaTicketEntrada[] = [];
      for (let i = 0; i < lineasTicketDet.length; i++) {
        const fila = lineasTicketDet[i];
        const desc = fila.descripcion.trim();
        if (!desc) {
          setErrorTicketDet(`La descripción de la línea ${i + 1} no puede estar vacía.`);
          return null;
        }
        const uds = Number(String(fila.unidadesStr).replace(',', '.'));
        if (!Number.isFinite(uds) || uds <= 0) {
          setErrorTicketDet(`Las unidades de "${desc}" deben ser mayores que 0.`);
          return null;
        }
        const precioCent = parsearPrecioEurosACentimos(fila.precioStr);
        if (precioCent === null || precioCent < 0) {
          setErrorTicketDet(`Introduce un precio unitario válido (≥ 0 €) en "${desc}".`);
          return null;
        }
        const descRaw = Number(String(fila.descuentoStr || '0').replace(',', '.'));
        if (!Number.isFinite(descRaw) || descRaw < 0 || descRaw > 100) {
          setErrorTicketDet(`El descuento (%D) de "${desc}" debe estar entre 0 y 100.`);
          return null;
        }
        resultado.push({
          ...(fila.pedidoId !== undefined ? { pedidoId: fila.pedidoId } : {}),
          ...(fila.numeroBultoPedido !== undefined
            ? { numeroBultoPedido: fila.numeroBultoPedido }
            : {}),
          ...(fila.totalBultosPedido !== undefined
            ? { totalBultosPedido: fila.totalBultosPedido }
            : {}),
          descripcion: desc.slice(0, 200),
          unidades: Math.round(uds * 100) / 100,
          precioCent,
          descuento: normalizarDescuento(descRaw),
          tipoIgi: fila.tipoIgi,
          manual: fila.manual,
        });
      }
      return resultado;
    };

    const handleGuardarTicketDet = async (abrirPreviewDespues: boolean) => {
      if (guardandoTicketDet) return;
      if (ticketActual && abrirPreviewDespues && !hayCambiosTicketDet) {
        abrirVistaPreviaTicket(ticketActual, false);
        return;
      }

      const entradas = validarYConvertirLineasTicketDet();
      if (!entradas) return;

      setGuardandoTicketDet(true);
      setErrorTicketDet('');
      try {
        if (ticketActual) {
          const actualizado = await actualizarTicketEnvio(envioActual.id, {
            lineas: entradas,
            formaPago: formaPagoTicketDet,
            anchoPapel: anchoPapelTicketDet,
            preciosConIgi: preciosConIgiTicketDet,
          });
          if (abrirPreviewDespues) {
            abrirVistaPreviaTicket(actualizado, false);
          }
        } else {
          const creado = await crearTicketParaEnvioExistente(envioActual.id, {
            lineas: entradas,
            formaPago: formaPagoTicketDet,
            anchoPapel: anchoPapelTicketDet,
            preciosConIgi: preciosConIgiTicketDet,
            usarTotalComoImporteEnvio: false,
          });
          setEditandoTicketNuevo(false);
          if (abrirPreviewDespues) {
            abrirVistaPreviaTicket(creado, false);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo guardar el ticket.';
        setErrorTicketDet(msg);
      } finally {
        setGuardandoTicketDet(false);
      }
    };

    return (
      <div className="mx-auto w-full max-w-4xl space-y-6">
        {/* Cabecera */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setEnvioSeleccionadoId(null)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Volver a envíos</span>
            </button>

            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Envío #{envioActual.id}
                </h2>
                <EstadoBadge estado={envioActual.estado} compacto />
                {(() => {
                  const resANacex = resumenANacexPorEnvio.get(envioActual.id);
                  if (!resANacex) return null;
                  if (resANacex.todosEntregadosANacex) {
                    return (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-800 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          Entregado a Nacex por {resANacex.personasEntrega.join(', ') || 'Persona'}
                          {resANacex.ultimaFecha
                            ? ` el ${formatearFechaHoraHistorial(resANacex.ultimaFecha)}`
                            : ''}
                        </span>
                      </span>
                    );
                  }
                  if (resANacex.algunoEntregadoANacex) {
                    return (
                      <span className="inline-flex items-center gap-1 rounded-md border border-orange-300 bg-orange-50 px-2.5 py-0.5 text-xs font-bold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                        <span>
                          Pendiente de entregar a Nacex ({resANacex.entregadosCount}/{resANacex.totalPedidos} entregados)
                        </span>
                      </span>
                    );
                  }
                  if (resANacex.esPendienteANacex) {
                    return (
                      <span className="inline-flex items-center rounded-md border border-orange-300 bg-orange-50 px-2.5 py-0.5 text-xs font-bold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                        Pendiente de entregar a Nacex
                      </span>
                    );
                  }
                  return null;
                })()}
                {esEnvioEntregadoParcialmente(envioActual) && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-orange-300 bg-orange-50 px-2.5 py-0.5 text-xs font-bold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Entregado parcialmente</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Referencia{' '}
                <span className="font-mono font-bold text-red-700 dark:text-red-400">
                  {envioActual.referencia}
                </span>{' '}
                · {envioActual.bultos?.length || 0}{' '}
                {(envioActual.bultos?.length || 0) === 1 ? 'bulto' : 'bultos'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {ticketActual && (
              <button
                type="button"
                onClick={() => abrirVistaPreviaTicket(ticketActual, false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
              >
                <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ver / imprimir ticket</span>
              </button>
            )}

            <button
              type="button"
              disabled={(envioActual.bultos?.length || 0) === 0}
              onClick={() => setEtiquetasEnvios([envioActual])}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Imprimir etiquetas de bultos</span>
            </button>

            <button
              type="button"
              onClick={() => {
                generarReporteEnviosPDF(
                  [envioActual],
                  `FotoCine Envíos — Envío #${envioActual.id} (${envioActual.referencia})`,
                  `Estado: ${envioActual.estado} · Fecha: ${envioActual.fecha}`
                );
                agregarToast({
                  tipo: 'exito',
                  titulo: `PDF del envío #${envioActual.id} descargado`,
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileDown className="h-3.5 w-3.5 text-red-600 dark:text-red-400" aria-hidden="true" />
              <span>Descargar PDF</span>
            </button>

            <button
              type="button"
              onClick={() => {
                exportarEnviosExcel([envioActual]);
                agregarToast({
                  tipo: 'exito',
                  titulo: `Excel del envío #${envioActual.id} descargado`,
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileSpreadsheet
                className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              <span>Excel</span>
            </button>
          </div>
        </div>

        {soloLecturaOperador && (
          <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200">
            Este envío ya está en estado <strong>Entregado</strong>. Los operadores pueden
            consultarlo e imprimir sus etiquetas o PDF, pero solo un administrador puede modificarlo o
            eliminarlo.
          </div>
        )}

        {/* Formulario de datos del envío */}
        <form
          onSubmit={handleGuardarDetalle}
          noValidate
          className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Datos del envío
            </h3>
            <div className="flex flex-wrap items-center gap-3">
              {!soloLecturaOperador && (
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={formCalcularDesdeBultos}
                    onChange={(e) => setFormCalcularDesdeBultos(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-red-600 focus:ring-red-500"
                  />
                  <span>Calcular como suma de bultos</span>
                </label>
              )}
              {!soloLecturaOperador && (
                <button
                  type="submit"
                  disabled={guardandoDetalle}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {guardandoDetalle ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{guardandoDetalle ? 'Guardando...' : 'Guardar cambios'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="det-envio-ref"
                className="block text-xs font-bold text-red-700 dark:text-red-400"
              >
                Referencia del envío
              </label>
              <input
                id="det-envio-ref"
                type="text"
                maxLength={32}
                disabled={soloLecturaOperador}
                value={formRef}
                onChange={(e) =>
                  setFormRef(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                }
                className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 font-mono text-sm font-bold tracking-wider text-red-700 uppercase focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400"
              />
            </div>

            <div>
              <label
                htmlFor="det-envio-persona"
                className="block text-xs font-bold text-red-700 dark:text-red-400"
              >
                Persona de envío
              </label>
              <input
                id="det-envio-persona"
                type="text"
                maxLength={120}
                disabled={soloLecturaOperador}
                value={formPersona}
                onChange={(e) => setFormPersona(e.target.value)}
                className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-bold text-red-700 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400"
              />
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="det-envio-importe"
                className="block text-xs font-bold text-red-700 dark:text-red-400"
              >
                Importe (€)
              </label>
              <input
                id="det-envio-importe"
                type="number"
                step="0.01"
                min="0"
                disabled={soloLecturaOperador || formCalcularDesdeBultos}
                value={formCalcularDesdeBultos ? sumaFormBultos.toFixed(2) : formImporte}
                onChange={(e) => setFormImporte(e.target.value)}
                className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 font-mono text-sm font-bold text-red-700 tabular-nums focus:border-red-500 focus:outline-none disabled:bg-slate-100 disabled:opacity-75 dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400 dark:disabled:bg-slate-800/60"
              />
              {formCalcularDesdeBultos && (
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Suma automática de los importes por bulto.
                </p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label
                  htmlFor="det-envio-fecha"
                  className="block text-xs font-bold text-red-700 dark:text-red-400"
                >
                  Fecha
                </label>
                {!soloLecturaOperador && (
                  <button
                    type="button"
                    onClick={() => setFormFecha(obtenerFechaLocalHoy())}
                    className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Fecha de hoy
                  </button>
                )}
              </div>
              <input
                id="det-envio-fecha"
                type="date"
                disabled={soloLecturaOperador}
                value={formFecha}
                onChange={(e) => setFormFecha(e.target.value)}
                className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-bold text-red-700 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400"
              />
            </div>

            <div>
              <label
                htmlFor="det-envio-estado"
                className="block text-xs font-bold text-red-700 dark:text-red-400"
              >
                Estado del envío
              </label>
              <select
                id="det-envio-estado"
                disabled={soloLecturaOperador}
                value={formEstado}
                onChange={(e) => setFormEstado(e.target.value as EstadoEnvio)}
                className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-bold text-red-700 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400"
              >
                {ESTADOS_ENVIO.map((est) => (
                  <option key={est} value={est}>
                    {est}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </form>

        {/* Bultos incluidos */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
                <Package className="h-4 w-4 text-slate-500" aria-hidden="true" />
                <span>Bultos incluidos ({formBultos.length})</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Cada bulto conserva su pedido de origen y puede personalizar importe o persona
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!soloLecturaOperador && (
                <button
                  type="button"
                  disabled={guardandoDetalle}
                  onClick={() => void ejecutarGuardadoDetalle()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Guardar bultos y envío</span>
                </button>
              )}
              {!soloLecturaOperador && (
                <button
                  type="button"
                  onClick={() => iniciarAnadirBultosAEnvio(envioActual.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Añadir más bultos desde Listado de pedidos</span>
                </button>
              )}
            </div>
          </div>

          {esEnvioIncompleto(envioActual) && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-orange-300 bg-orange-50 p-3.5 text-xs text-orange-950 dark:border-orange-800/80 dark:bg-orange-950/50 dark:text-orange-200"
            >
              <div className="flex items-center gap-2 font-bold text-orange-800 dark:text-orange-300">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Este envío contiene pedidos incompletos</span>
              </div>
              <ul className="mt-2 space-y-1.5 pl-6">
                {obtenerResumenesIncompletosEnvio(envioActual).map((res) => (
                  <li key={res.pedidoId}>
                    <span className="font-mono font-bold">
                      Pedido #{res.pedidoId} ({res.pedidoReferencia})
                    </span>
                    : lleva {res.enEsteEnvio} de {res.total} bultos (falta{res.faltan === 1 ? '' : 'n'}{' '}
                    {res.faltan}).
                    {res.faltantes.length > 0 && (
                      <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-[11px] text-orange-900 dark:text-orange-300">
                        {res.faltantes.map((f, fIdx) => (
                          <li key={fIdx}>
                            Falta: <span className="font-medium">{f.producto}</span> (
                            {f.envioId ? `va en el envío #${f.envioId}` : 'aún sin preparar'})
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {formBultos.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400">
              Este envío no tiene ningún bulto asignado actualmente.
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {formBultos.map((bulto) => {
                const pedidoOrigen = pedidosPorId.get(bulto.pedidoId);
                const pedidoBloqueadoOperador =
                  !esAdmin && pedidoOrigen?.estado === 'Entregado';
                const puedeQuitar = !soloLecturaOperador && !pedidoBloqueadoOperador;
                const abiertoPersonalizar = bultosPersonalizadosAbiertos.has(bulto.numeroBulto);
                const personaEfectiva = obtenerPersonaEfectivaBulto(bulto, {
                  personaEnvio: formPersona,
                });
                const importeEfectivo = importesFormPorBulto.get(bulto.numeroBulto) ?? 0;
                const tienePersonalizado =
                  tieneImportePropioBulto(bulto) || Boolean(bulto.personaEnvio?.trim());

                return (
                  <li
                    key={`${bulto.numeroBulto}-${bulto.pedidoId}-${bulto.producto}`}
                    className="px-4 py-3 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-white dark:bg-slate-700">
                            Bulto {bulto.numeroBulto} de {formBultos.length}
                          </span>
                          <button
                            type="button"
                            onClick={() => abrirDetallePedido(bulto.pedidoId)}
                            className="font-mono font-bold text-blue-600 hover:underline dark:text-blue-400"
                          >
                            Pedido #{bulto.pedidoId}
                          </button>
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            ({bulto.pedidoReferencia})
                          </span>
                          {bulto.numeroBultoPedido && bulto.totalBultosPedido && (
                            <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-200">
                              Bulto {bulto.numeroBultoPedido} de {bulto.totalBultosPedido} del pedido
                            </span>
                          )}
                          {bulto.entregado === true && (
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>
                                Entregado
                                {bulto.entregadoEn
                                  ? ` · ${formatearFechaHoraHistorial(bulto.entregadoEn)}`
                                  : ''}
                              </span>
                            </span>
                          )}
                          {(() => {
                            const resANacex = resumenANacexPorEnvio.get(envioActual.id);
                            const bultoOrig = envioActual.bultos?.find(
                              (orig) => orig.numeroBulto === bulto.numeroBulto
                            );
                            const personaGuardada = obtenerPersonaEfectivaBulto(
                              bultoOrig || bulto,
                              envioActual
                            );
                            const claveGuardada = normalizarPersonaEnvio(personaGuardada);
                            const entregaDoc = resANacex?.entregas.find(
                              (ent) =>
                                ent.pedidoId === bulto.pedidoId &&
                                ent.personaClave === claveGuardada
                            );

                            if (entregaDoc?.estado === 'Entregado') {
                              return (
                                <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                                  <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span>
                                    Entregado a Nacex por{' '}
                                    {entregaDoc.entregadoANacexPor ||
                                      personaGuardada ||
                                      'Persona'}
                                    {entregaDoc.entregadoANacexEn
                                      ? ` el ${formatearFechaHoraHistorial(entregaDoc.entregadoANacexEn)}`
                                      : ''}
                                    {entregaDoc.registradoPor
                                      ? ` · Reg. ${entregaDoc.registradoPor}`
                                      : ''}
                                  </span>
                                </span>
                              );
                            }

                            if (envioActual.estado === 'Enviado' && entregaDoc?.estado === 'Pendiente') {
                              return (
                                <>
                                  <span className="inline-flex items-center rounded border border-orange-300 bg-orange-50 px-1.5 py-0.5 text-[10px] font-semibold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                                    Pendiente de entregar a Nacex
                                  </span>
                                  {entregaDoc.modificadoTrasEntrega && (
                                    <span className="inline-flex items-center rounded border border-orange-300 bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                                      Actualizado
                                    </span>
                                  )}
                                </>
                              );
                            }

                            return null;
                          })()}
                          {tienePersonalizado && (
                            <span className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">
                              Personalizado
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                          {bulto.producto}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>
                            Persona:{' '}
                            <strong className="font-bold text-red-700 dark:text-red-400">
                              {personaEfectiva || '—'}
                            </strong>
                          </span>
                          <span>
                            Importe:{' '}
                            <strong className="font-mono font-bold text-red-700 tabular-nums dark:text-red-400">
                              {formatearImporteEUR(importeEfectivo)}
                            </strong>
                          </span>
                          {!soloLecturaOperador && (
                            <button
                              type="button"
                              onClick={() => togglePersonalizarBultoDetalle(bulto.numeroBulto)}
                              aria-expanded={abiertoPersonalizar}
                              className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400"
                            >
                              <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                              <span>Personalizar este bulto</span>
                              {abiertoPersonalizar ? (
                                <ChevronDown className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="h-3 w-3" aria-hidden="true" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        <span className="rounded-md bg-slate-100 px-2.5 py-1 font-mono font-bold text-slate-800 tabular-nums dark:bg-slate-800 dark:text-slate-200">
                          {bulto.cantidad} ud{bulto.cantidad === 1 ? '' : 's'}.
                        </span>
                        {!soloLecturaOperador && (
                          <button
                            type="button"
                            disabled={!puedeQuitar}
                            onClick={() => setBultoAQuitar(bulto)}
                            title={
                              pedidoBloqueadoOperador
                                ? 'El pedido origen está Entregado (solo admin)'
                                : 'Quitar bulto y devolver producto libre a su pedido'
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-red-400 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Quitar bulto</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {abiertoPersonalizar && !soloLecturaOperador && (
                      <div className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2 dark:border-slate-700 dark:bg-slate-800/50">
                        <div>
                          <label
                            htmlFor={`det-bulto-imp-${bulto.numeroBulto}`}
                            className="block text-[11px] font-bold text-red-700 dark:text-red-400"
                          >
                            Importe propio (€)
                          </label>
                          <input
                            id={`det-bulto-imp-${bulto.numeroBulto}`}
                            type="number"
                            step="0.01"
                            min="0"
                            value={tieneImportePropioBulto(bulto) ? bulto.importe : ''}
                            onChange={(e) =>
                              actualizarImporteBultoDetalle(bulto.numeroBulto, e.target.value)
                            }
                            placeholder="Heredar del envío"
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-900 tabular-nums placeholder:font-normal placeholder:text-slate-400 focus:border-red-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`det-bulto-per-${bulto.numeroBulto}`}
                            className="block text-[11px] font-bold text-red-700 dark:text-red-400"
                          >
                            Persona propia
                          </label>
                          <input
                            id={`det-bulto-per-${bulto.numeroBulto}`}
                            type="text"
                            maxLength={120}
                            value={bulto.personaEnvio || ''}
                            onChange={(e) =>
                              actualizarPersonaBultoDetalle(bulto.numeroBulto, e.target.value)
                            }
                            placeholder={
                              formPersona.trim()
                                ? `Hereda: ${formPersona.trim()}`
                                : 'Heredar del envío'
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-red-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          />
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Ticket de envío */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
                <Receipt className="h-4 w-4 text-slate-500" aria-hidden="true" />
                <span>Ticket de envío</span>
                {ticketActual && (
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                    {ticketActual.numero}
                  </span>
                )}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {ticketActual
                  ? (() => {
                      const f = formatearFechaHoraAndorra(ticketActual.fecha);
                      return `Emitido el ${f.fecha} ${f.hora} · Total ${formatearImporteTicket(ticketActual.totalCent)} €`;
                    })()
                  : 'Genera un ticket térmico de 80 mm o 58 mm con el detalle económico para el cliente.'}
              </p>
            </div>

            {!ticketActual && !editandoTicketNuevo && (
              <button
                type="button"
                onClick={iniciarTicketParaEnvioExistente}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Generar ticket para este envío</span>
              </button>
            )}
          </div>

          {!ticketActual && !editandoTicketNuevo ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400">
              Este envío todavía no tiene ticket asociado. Pulsa &quot;Generar ticket para este
              envío&quot; para introducir precios y emitir su numeración.
            </div>
          ) : (
            <div className="space-y-4">
              {ticketActual && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300">
                    <span>
                      Impresiones registradas:{' '}
                      <strong className="font-mono text-slate-900 dark:text-slate-100">
                        {ticketActual.impresiones?.length || 0}
                      </strong>
                    </span>
                    {ticketActual.impresiones && ticketActual.impresiones.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setVerHistorialImpresiones((prev) => !prev)}
                        className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                      >
                        {verHistorialImpresiones
                          ? 'Ocultar historial de impresiones'
                          : 'Ver historial de impresiones'}
                      </button>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Las reimpresiones posteriores muestran &quot;*** COPIA ***&quot;
                  </span>
                </div>
              )}

              {ticketActual && verHistorialImpresiones && ticketActual.impresiones?.length > 0 && (
                <ul className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-700 dark:bg-slate-800/40">
                  {ticketActual.impresiones.map((imp, idx) => (
                    <li
                      key={`${idx}-${imp.anchoPapel}`}
                      className="flex flex-wrap items-center justify-between gap-2 text-slate-700 dark:text-slate-300"
                    >
                      <span>
                        <span
                          className={`mr-2 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            imp.copia
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          }`}
                        >
                          {imp.copia ? 'Copia' : 'Original'}
                        </span>
                        <span className="font-medium">{imp.usuario}</span> · Rollo {imp.anchoPapel}{' '}
                        mm
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {(() => {
                          const f = formatearFechaHoraAndorra(imp.fecha);
                          return `${f.fecha} ${f.hora}`;
                        })()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              <div className="space-y-2.5">
                {lineasTicketDet.map((fila, idx) => {
                  const uds = Math.max(0, Number(String(fila.unidadesStr).replace(',', '.')) || 0);
                  const precioCent = parsearPrecioEurosACentimos(fila.precioStr);
                  const desc = normalizarDescuento(
                    Number(String(fila.descuentoStr || '0').replace(',', '.')) || 0
                  );
                  const importeCent =
                    precioCent !== null && uds > 0
                      ? calcularImporteLineaCent(uds, precioCent, desc)
                      : 0;

                  return (
                    <div
                      key={fila.id}
                      className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-700 dark:bg-slate-800/40"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          Línea {idx + 1}
                          {fila.pedidoId !== undefined && ` · Pedido #${fila.pedidoId}`}
                          {fila.manual && ' · Manual'}
                        </span>
                        <button
                          type="button"
                          onClick={() => eliminarLineaTicketDet(fila.id)}
                          disabled={lineasTicketDet.length <= 1}
                          aria-label={`Quitar línea ${idx + 1} del ticket`}
                          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-red-600 hover:bg-red-50 disabled:opacity-40 dark:text-red-400 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          <span>Quitar</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                        <div className="sm:col-span-5">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Descripción (solo ticket)
                          </label>
                          <input
                            type="text"
                            maxLength={160}
                            value={fila.descripcion}
                            onChange={(e) =>
                              actualizarLineaTicketDet(fila.id, { descripcion: e.target.value })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Uds.
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0.001"
                            value={fila.unidadesStr}
                            onChange={(e) =>
                              actualizarLineaTicketDet(fila.id, { unidadesStr: e.target.value })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Precio (€) *
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            placeholder="0,00"
                            value={fila.precioStr}
                            onChange={(e) =>
                              actualizarLineaTicketDet(fila.id, { precioStr: e.target.value })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          />
                        </div>

                        <div className="sm:col-span-1">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            %D
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            max="100"
                            value={fila.descuentoStr}
                            onChange={(e) =>
                              actualizarLineaTicketDet(fila.id, { descuentoStr: e.target.value })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            IGI (%)
                          </label>
                          <select
                            value={fila.tipoIgi}
                            onChange={(e) =>
                              actualizarLineaTicketDet(fila.id, {
                                tipoIgi: Number(e.target.value),
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          >
                            {opcionesIgiTicket.map((pct) => (
                              <option key={pct} value={pct}>
                                {String(pct).replace('.', ',')} %
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="mt-2 flex items-center justify-end text-xs">
                        <span className="text-slate-500 dark:text-slate-400">
                          Importe línea:{' '}
                          <strong className="font-mono text-slate-900 dark:text-slate-100">
                            {precioCent === null ? '—' : `${formatearImporteTicket(importeCent)} €`}
                          </strong>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={lineasTicketDet.length >= MAX_LINEAS_TICKET}
                  onClick={agregarLineaManualTicketDet}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    Añadir línea manual ({lineasTicketDet.length}/{MAX_LINEAS_TICKET})
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="det-ticket-precios-igi"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Los precios son
                  </label>
                  <select
                    id="det-ticket-precios-igi"
                    value={preciosConIgiTicketDet ? 'con' : 'sin'}
                    onChange={(e) => setPreciosConIgiTicketDet(e.target.value === 'con')}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="sin">Sin IGI (por defecto)</option>
                    <option value="con">Con IGI incluido</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="det-ticket-fpago"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Forma de pago
                  </label>
                  <select
                    id="det-ticket-fpago"
                    value={formaPagoTicketDet}
                    onChange={(e) => setFormaPagoTicketDet(e.target.value as FormaPagoTicket)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {FORMAS_PAGO_TICKET.map((fp) => (
                      <option key={fp || 'ninguna'} value={fp}>
                        {fp || 'No mostrar'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="det-ticket-ancho"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Ancho del papel
                  </label>
                  <select
                    id="det-ticket-ancho"
                    value={anchoPapelTicketDet}
                    onChange={(e) =>
                      setAnchoPapelTicketDet(sanitizarAnchoPapel(Number(e.target.value)))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value={80}>80 mm (Epson TM-T20IV estándar)</option>
                    <option value={58}>58 mm (Rollo estrecho)</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-800/60">
                <div className="space-y-0.5 text-slate-600 dark:text-slate-300">
                  <p>
                    Base imponible:{' '}
                    <strong className="font-mono text-slate-900 dark:text-slate-100">
                      {formatearImporteTicket(totalesTicketDet.baseTotalCent)} €
                    </strong>
                    {' · '}
                    IGI:{' '}
                    <strong className="font-mono text-slate-900 dark:text-slate-100">
                      {formatearImporteTicket(totalesTicketDet.igiTotalCent)} €
                    </strong>
                    {totalesTicketDet.redondeoCent !== 0 && (
                      <>
                        {' · '}
                        Redondeo:{' '}
                        <strong className="font-mono text-slate-900 dark:text-slate-100">
                          {formatearRedondeoTicket(totalesTicketDet.redondeoCent)} €
                        </strong>
                      </>
                    )}
                  </p>
                  <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Total ticket:{' '}
                    <span className="font-mono">
                      {formatearImporteTicket(totalesTicketDet.totalCent)} €
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {editandoTicketNuevo && !ticketActual && (
                    <button
                      type="button"
                      disabled={guardandoTicketDet}
                      onClick={() => {
                        setEditandoTicketNuevo(false);
                        setErrorTicketDet('');
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      Cancelar
                    </button>
                  )}

                  {ticketActual ? (
                    <>
                      <button
                        type="button"
                        disabled={guardandoTicketDet}
                        onClick={() => void handleGuardarTicketDet(false)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
                      >
                        {guardandoTicketDet ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Guardar cambios del ticket</span>
                      </button>

                      <button
                        type="button"
                        disabled={guardandoTicketDet}
                        onClick={() => void handleGuardarTicketDet(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Ver / imprimir ticket</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={guardandoTicketDet}
                      onClick={() => void handleGuardarTicketDet(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      {guardandoTicketDet ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Generar y ver ticket</span>
                    </button>
                  )}
                </div>
              </div>

              {errorTicketDet && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300"
                >
                  {errorTicketDet}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Historial de estados */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-3 text-base font-semibold text-slate-900 dark:text-slate-100">
            Historial de estados del envío
          </h3>
          <ol className="space-y-2.5 border-l border-slate-200 pl-4 dark:border-slate-700">
            {(envioActual.historialEstados || []).map((item, idx) => (
              <li key={idx} className="text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <EstadoBadge estado={item.estado} compacto />
                  <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                    {formatearFechaHoraHistorial(item.fecha)}
                  </span>
                </div>
                {item.usuario && (
                  <p className="mt-1 font-medium text-slate-600 dark:text-slate-300">
                    Usuario: {item.usuario}
                  </p>
                )}
                {item.nota && (
                  <p className="mt-1 font-medium text-orange-700 dark:text-orange-400">
                    {item.nota}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </section>

        {esAdmin && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setConfirmarEliminarEnvio(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Eliminar envío</span>
            </button>
          </div>
        )}

        <ModalEtiquetasBultos
          envios={etiquetasEnvios}
          onCerrar={() => setEtiquetasEnvios(null)}
        />

        <ModalConfirmacion
          abierto={bultoAQuitar !== null}
          titulo={
            bultoAQuitar
              ? `¿Quitar Bulto ${bultoAQuitar.numeroBulto} del envío #${envioActual.id}?`
              : ''
          }
          mensaje={
            bultoAQuitar
              ? `El producto "${bultoAQuitar.producto}" (Pedido #${bultoAQuitar.pedidoId}) quedará libre en su pedido de origen para poder asignarlo a otro envío.`
              : ''
          }
          textoConfirmar={quitandoBulto ? 'Quitando...' : 'Quitar bulto'}
          variante="aviso"
          onConfirmar={() => void confirmarQuitarBulto()}
          onCancelar={() => {
            if (!quitandoBulto) setBultoAQuitar(null);
          }}
        />

        <ModalConfirmacion
          abierto={confirmarEliminarEnvio}
          titulo={`¿Eliminar envío #${envioActual.id}?`}
          mensaje="Se eliminará el envío y todos sus productos quedarán libres en sus pedidos de origen. Esta acción no se puede deshacer."
          textoConfirmar="Eliminar envío"
          variante="peligro"
          onConfirmar={() => {
            setConfirmarEliminarEnvio(false);
            void eliminarEnvio(envioActual.id);
          }}
          onCancelar={() => setConfirmarEliminarEnvio(false)}
        />
      </div>
    );
  }

  // =====================================================================
  // VISTA PRINCIPAL: LISTADO DE ENVÍOS / HISTORIAL DE ELIMINACIONES
  // =====================================================================
  return (
    <div className="space-y-4">
      {esAdmin && (
        <div
          role="tablist"
          aria-label="Vistas de envíos"
          className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900"
        >
          <button
            type="button"
            role="tab"
            aria-selected={pestanaEnvios === 'listado'}
            onClick={() => setPestanaEnvios('listado')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              pestanaEnvios === 'listado'
                ? 'bg-slate-900 text-white dark:bg-blue-600'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            Listado de envíos
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={pestanaEnvios === 'historial'}
            onClick={() => setPestanaEnvios('historial')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              pestanaEnvios === 'historial'
                ? 'bg-slate-900 text-white dark:bg-blue-600'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            <span>Historial de eliminaciones</span>
            {registroEliminaciones.length > 0 && (
              <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-800 tabular-nums dark:bg-slate-800 dark:text-slate-200">
                {registroEliminaciones.length}
              </span>
            )}
          </button>
        </div>
      )}

      {esAdmin && pestanaEnvios === 'historial' ? (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Historial de eliminaciones de envíos
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Registro de auditoría inmutable (solo administradores)
              </p>
            </div>
          </div>

          {cargandoRegistroEliminaciones ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              <span>Cargando historial de eliminaciones...</span>
            </div>
          ) : registroEliminaciones.length === 0 ? (
            <EstadoVacio
              titulo="Sin eliminaciones registradas"
              descripcion="Cuando un administrador ejecute una eliminación masiva de envíos, quedará constancia aquí."
            />
          ) : (
            <div className="space-y-3">
              {registroEliminaciones.map((reg) => {
                const expandido = registrosExpandidosIds.has(reg.id);
                const idsVisibles = expandido ? reg.envioIds : reg.envioIds.slice(0, 20);
                const hayMasIds = reg.envioIds.length > 20;

                return (
                  <article
                    key={reg.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-800/40"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                            {reg.fecha ? formatearFechaHoraHistorial(reg.fecha) : 'Fecha pendiente'}
                          </span>
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            · Por {reg.usuario}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="rounded bg-red-100 px-2 py-0.5 font-mono font-bold text-red-800 dark:bg-red-950/60 dark:text-red-300">
                            {reg.cantidadEliminada} eliminado{reg.cantidadEliminada === 1 ? '' : 's'}
                          </span>
                          {reg.omitidos > 0 && (
                            <span className="rounded bg-slate-200 px-2 py-0.5 font-mono font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                              {reg.omitidos} omitido{reg.omitidos === 1 ? '' : 's'}
                            </span>
                          )}
                          {reg.fallidos > 0 && (
                            <span className="rounded bg-amber-100 px-2 py-0.5 font-mono font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                              {reg.fallidos} fallido{reg.fallidos === 1 ? '' : 's'}
                            </span>
                          )}
                          <span className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                            {reg.incluyeEntregados ? 'Incluyó Entregados' : 'Sin Entregados'}
                          </span>
                          <span className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                            {reg.copiaDescargada ? 'Copia Excel descargada' : 'Sin copia Excel'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {reg.envioIds.length > 0 && (
                      <div className="mt-3 border-t border-slate-200/80 pt-2.5 dark:border-slate-700/80">
                        <p className="mb-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          IDs de envíos eliminados ({reg.envioIds.length}):
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {idsVisibles.map((eid) => (
                            <span
                              key={eid}
                              className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                            >
                              #{eid}
                            </span>
                          ))}
                          {hayMasIds && (
                            <button
                              type="button"
                              onClick={() =>
                                setRegistrosExpandidosIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(reg.id)) next.delete(reg.id);
                                  else next.add(reg.id);
                                  return next;
                                })
                              }
                              className="text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
                            >
                              {expandido
                                ? 'Mostrar menos'
                                : `Ver los ${reg.envioIds.length - 20} restantes`}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <>
      {/* KPIs clicables por estado + bultos totales */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {ESTADOS_ENVIO.map((est) => {
          const activo = filtroEstado === est;
          const estilo = ESTILOS_KPI_ESTADO[est];
          return (
            <button
              key={est}
              type="button"
              onClick={() => {
                setFiltroEstado((prev) => (prev === est ? 'Todos' : est));
                setPagina(1);
              }}
              className={`rounded-xl border p-3.5 text-left transition-all hover:shadow-xs ${
                activo
                  ? `${estilo.bordeActivo} ${estilo.bgActivo}`
                  : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <EstadoBadge estado={est} compacto />
              </div>
              <p className={`mt-2.5 font-mono text-2xl font-bold tabular-nums ${estilo.texto}`}>
                {kpis.conteoPorEstado[est]}
              </p>
            </button>
          );
        })}

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <Package className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Total bultos</span>
          </div>
          <p className="mt-2.5 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
            {kpis.totalBultos}
          </p>
          <p className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
            {kpis.totalUnidades} ud{kpis.totalUnidades === 1 ? '' : 's'}. en {envios.length} envíos
          </p>
        </div>
      </div>

      {/* Barra de búsqueda, filtros y acciones */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="relative md:col-span-5">
            <label htmlFor="buscador-envios" className="sr-only">
              Buscar envíos
            </label>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="buscador-envios"
              type="search"
              value={busqueda}
              onChange={(e) => {
                setBusqueda(e.target.value);
                setPagina(1);
              }}
              placeholder="Buscar por ID/ref envío, pedido, persona o producto..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-900"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="filtro-estado-envios" className="sr-only">
              Filtrar por estado
            </label>
            <select
              id="filtro-estado-envios"
              value={filtroEstado}
              onChange={(e) => {
                setFiltroEstado(e.target.value as EstadoEnvio | 'Todos');
                setPagina(1);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="Todos">Todos los estados</option>
              {ESTADOS_ENVIO.map((est) => (
                <option key={est} value={est}>
                  {est}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 md:col-span-2">
            <Calendar className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <input
              type="date"
              aria-label="Fecha desde"
              title="Fecha desde"
              value={fechaDesde}
              onChange={(e) => {
                setFechaDesde(e.target.value);
                setPagina(1);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            />
          </div>

          <div className="flex items-center gap-2 md:col-span-2">
            <span className="text-xs text-slate-400">a</span>
            <input
              type="date"
              aria-label="Fecha hasta"
              title="Fecha hasta"
              value={fechaHasta}
              onChange={(e) => {
                setFechaHasta(e.target.value);
                setPagina(1);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setFiltroPendientesANacex((prev) => !prev);
                setPagina(1);
              }}
              aria-pressed={filtroPendientesANacex}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                filtroPendientesANacex
                  ? 'border-amber-400 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950/80 dark:text-amber-200'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
              }`}
            >
              <span>Pendientes de entregar a Nacex</span>
            </button>
            {hayFiltrosActivos && (
              <button
                type="button"
                onClick={limpiarFiltros}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Limpiar filtros</span>
              </button>
            )}
            <p className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
              Mostrando <strong className="text-slate-800 dark:text-slate-200">{enviosOrdenados.length}</strong> de{' '}
              {envios.length} envíos
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={enviosOrdenados.length === 0}
              onClick={() => setEtiquetasEnvios(enviosOrdenados)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Printer className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>Imprimir etiquetas</span>
            </button>

            <button
              type="button"
              disabled={enviosOrdenados.length === 0}
              onClick={() => {
                generarReporteEnviosPDF(
                  enviosOrdenados,
                  'FotoCine Envíos — Reporte de Envíos y Bultos',
                  subtituloExportacion
                );
                agregarToast({
                  tipo: 'exito',
                  titulo: 'Reporte PDF de envíos generado',
                  descripcion: `${enviosOrdenados.length} envío${enviosOrdenados.length === 1 ? '' : 's'} exportado${enviosOrdenados.length === 1 ? '' : 's'}`,
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileDown className="h-3.5 w-3.5 text-red-600 dark:text-red-400" aria-hidden="true" />
              <span>Descargar PDF</span>
            </button>

            <button
              type="button"
              disabled={enviosOrdenados.length === 0}
              onClick={() => {
                exportarEnviosExcel(enviosOrdenados);
                agregarToast({
                  tipo: 'exito',
                  titulo: 'Excel de bultos descargado',
                  descripcion: `${enviosOrdenados.length} envío${enviosOrdenados.length === 1 ? '' : 's'} exportado${enviosOrdenados.length === 1 ? '' : 's'} (1 fila por bulto)`,
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileSpreadsheet
                className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              <span>Exportar Excel</span>
            </button>
          </div>
        </div>
      </div>

      {/* Barra de acción masiva */}
      {seleccionados.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 dark:border-blue-900 dark:bg-blue-950/40">
          <div className="flex items-center gap-2 text-sm font-medium text-blue-900 dark:text-blue-200">
            <span className="tabular-nums">{seleccionados.size}</span>
            <span>
              envío{seleccionados.size === 1 ? '' : 's'} seleccionado
              {seleccionados.size === 1 ? '' : 's'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="select-estado-masivo-envios"
              className="text-xs text-blue-800 dark:text-blue-300"
            >
              Cambiar estado a:
            </label>
            <select
              id="select-estado-masivo-envios"
              value={estadoMasivo}
              onChange={(e) => setEstadoMasivo(e.target.value as EstadoEnvio)}
              className="rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:outline-none dark:border-blue-800 dark:bg-slate-900 dark:text-slate-100"
            >
              {ESTADOS_ENVIO.map((est) => (
                <option key={est} value={est}>
                  {est}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                void cambiarEstadoMasivoEnvios(Array.from(seleccionados), estadoMasivo);
                setSeleccionados(new Set());
              }}
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
            >
              Aplicar
            </button>
            <button
              type="button"
              onClick={() => {
                const elegidos = envios.filter((e) => seleccionados.has(e.id));
                setEtiquetasEnvios(elegidos);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-200 dark:hover:bg-blue-950"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Etiquetas</span>
            </button>
            {esAdmin && (
              <button
                type="button"
                onClick={abrirModalConfirmarEliminacionMasiva}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {esSeleccionTotalFiltro
                    ? `Eliminar todos (${enviosOrdenados.length})`
                    : `Eliminar seleccionados (${seleccionados.size})`}
                </span>
              </button>
            )}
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

      {/* Banda estilo Google Inbox para seleccionar todos los envíos del filtro */}
      {todosPaginaSeleccionados && enviosOrdenados.length > enviosPagina.length && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
        >
          {!todosFiltroSeleccionados ? (
            <>
              <span>
                Se han seleccionado los {enviosPagina.length} envíos de esta página.
              </span>
              <button
                type="button"
                onClick={seleccionarTodosFiltroActual}
                className="font-bold text-blue-700 underline hover:text-blue-800 dark:text-blue-300 dark:hover:text-blue-200"
              >
                Seleccionar los {enviosOrdenados.length} envíos que coinciden con el filtro actual
              </button>
            </>
          ) : (
            <>
              <span>Seleccionados los {enviosOrdenados.length} envíos.</span>
              <button
                type="button"
                onClick={() => setSeleccionados(new Set())}
                className="font-bold text-blue-700 underline hover:text-blue-800 dark:text-blue-300 dark:hover:text-blue-200"
              >
                Borrar selección
              </button>
            </>
          )}
        </div>
      )}

      {/* Tabla principal o estado vacío */}
      {cargandoEnvios ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-14 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          <span>Cargando envíos...</span>
        </div>
      ) : enviosOrdenados.length === 0 ? (
        <EstadoVacio
          titulo={
            envios.length === 0
              ? 'Todavía no hay ningún envío creado'
              : 'No hay envíos que coincidan con los filtros'
          }
          descripcion={
            envios.length === 0
              ? 'Ve al Listado de pedidos, expande uno o varios pedidos, marca los productos que salen y pulsa "Generar envío".'
              : 'Prueba a cambiar los criterios de búsqueda o restablece los filtros activos.'
          }
          textoAccion={hayFiltrosActivos ? 'Limpiar filtros' : 'Ir a Listado de pedidos'}
          onAccion={hayFiltrosActivos ? limpiarFiltros : () => setVista('pedidos')}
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
                      aria-label="Seleccionar todos los envíos de esta página"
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
                      className="inline-flex items-center gap-1 font-bold text-red-700 whitespace-nowrap dark:text-red-400"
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
                      className="inline-flex items-center gap-1 font-bold text-red-700 whitespace-nowrap dark:text-red-400"
                    >
                      <span>Persona de envío</span>
                      {renderIconoOrden('personaEnvio')}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-3 whitespace-nowrap">
                    A Nacex
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleOrden('importe')}
                      className="inline-flex items-center justify-end gap-1 font-bold text-red-700 whitespace-nowrap dark:text-red-400"
                    >
                      <span>Importe</span>
                      {renderIconoOrden('importe')}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleOrden('bultos')}
                      className="inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Nº de bultos</span>
                      {renderIconoOrden('bultos')}
                    </button>
                  </th>
                  <th scope="col" className="px-3 py-3">
                    <button
                      type="button"
                      onClick={() => toggleOrden('estado')}
                      className="inline-flex items-center gap-1 font-bold text-red-700 whitespace-nowrap dark:text-red-400"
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
                {enviosPagina.map((envio) => {
                  const estaSeleccionado = seleccionados.has(envio.id);
                  const estaExpandido = expandidos.has(envio.id);
                  const numBultos = envio.bultos?.length || 0;
                  const personasUnicasTexto = obtenerPersonasUnicasEnvio(envio).join(', ') || '—';
                  const importesBulto = calcularImportesPorBulto(envio);

                  return (
                    <React.Fragment key={envio.id}>
                      <tr
                        className={`transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40 ${
                          estaSeleccionado ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''
                        }`}
                      >
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Seleccionar envío ${envio.id}`}
                            checked={estaSeleccionado}
                            onChange={() => toggleSeleccion(envio.id)}
                            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                        </td>
                        <td className="px-1 py-3">
                          <button
                            type="button"
                            onClick={() => toggleExpandir(envio.id)}
                            aria-expanded={estaExpandido}
                            aria-label={
                              estaExpandido
                                ? `Ocultar bultos del envío ${envio.id}`
                                : `Ver bultos del envío ${envio.id}`
                            }
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          >
                            {estaExpandido ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>
                        </td>
                        <td className="px-3 py-3 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap dark:text-slate-100">
                          #{envio.id}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs font-bold text-red-700 whitespace-nowrap dark:text-red-400">
                          {envio.referencia}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap dark:text-slate-300">
                          {envio.fecha || '—'}
                        </td>
                        <td className="px-3 py-3 text-xs font-bold text-red-700 whitespace-nowrap dark:text-red-400">
                          {personasUnicasTexto}
                        </td>
                        <td className="px-3 py-3">
                          {(() => {
                            const resANacex = resumenANacexPorEnvio.get(envio.id);
                            if (resANacex?.todosEntregadosANacex) {
                              return (
                                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                                  <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span>
                                    Entregado a Nacex por{' '}
                                    {resANacex.personasEntrega.join(', ') || 'Persona'}
                                    {resANacex.ultimaFecha
                                      ? ` el ${formatearFechaHoraHistorial(resANacex.ultimaFecha)}`
                                      : ''}
                                  </span>
                                </span>
                              );
                            }
                            if (resANacex?.algunoEntregadoANacex) {
                              return (
                                <span className="inline-flex items-center gap-1 rounded-md border border-orange-300 bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                                  <span>
                                    Pendiente de entregar a Nacex ({resANacex.entregadosCount}/
                                    {resANacex.totalPedidos})
                                  </span>
                                </span>
                              );
                            }
                            if (resANacex?.esPendienteANacex) {
                              return (
                                <span className="inline-flex items-center rounded-md border border-orange-300 bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                                  Pendiente de entregar a Nacex
                                </span>
                              );
                            }
                            return (
                              <span className="text-xs text-slate-400 dark:text-slate-500">—</span>
                            );
                          })()}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs font-bold text-red-700 tabular-nums whitespace-nowrap dark:text-red-400">
                          {formatearImporteEUR(envio.importe ?? 0)}
                        </td>
                        <td className="px-3 py-3 text-right whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-800 tabular-nums dark:bg-slate-800 dark:text-slate-200">
                            <Truck className="h-3 w-3 text-slate-500" aria-hidden="true" />
                            {numBultos}
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <div className="inline-block rounded-lg border border-red-200/80 p-0.5 dark:border-red-900/60">
                              <EstadoBadge estado={envio.estado} compacto />
                            </div>
                            {esEnvioEntregadoParcialmente(envio) && (
                              <span className="inline-flex items-center gap-1 rounded-md border border-orange-300 bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span>Entregado parcialmente</span>
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={numBultos === 0}
                              onClick={() => setEtiquetasEnvios([envio])}
                              title="Imprimir etiquetas de bultos"
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                            >
                              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEnvioSeleccionadoId(envio.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Ver / Editar</span>
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Fila expandida: lista de bultos con pedido, persona e importe efectivos */}
                      {estaExpandido && (
                        <tr className="bg-slate-50/70 dark:bg-slate-800/30">
                          <td colSpan={11} className="px-6 py-4">
                            <p className="mb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                              Bultos del envío #{envio.id} ({numBultos})
                            </p>
                            {numBultos === 0 ? (
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                Este envío no tiene bultos asignados.
                              </p>
                            ) : (
                              <ul className="divide-y divide-slate-200/70 rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                                {envio.bultos.map((b) => {
                                  const personaBulto = obtenerPersonaEfectivaBulto(b, envio);
                                  const importeBulto = importesBulto.get(b.numeroBulto) ?? 0;

                                  return (
                                    <li
                                      key={`${b.numeroBulto}-${b.pedidoId}-${b.producto}`}
                                      className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                                    >
                                      <div className="flex flex-wrap items-center gap-2.5">
                                        <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-white dark:bg-slate-700">
                                          Bulto {b.numeroBulto}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => abrirDetallePedido(b.pedidoId)}
                                          className="font-mono font-bold text-blue-600 hover:underline dark:text-blue-400"
                                        >
                                          Pedido #{b.pedidoId}
                                        </button>
                                        <span className="font-mono text-slate-500 dark:text-slate-400">
                                          ({b.pedidoReferencia})
                                        </span>
                                        {b.numeroBultoPedido && b.totalBultosPedido && (
                                          <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-200">
                                            Bulto {b.numeroBultoPedido} de {b.totalBultosPedido}
                                          </span>
                                        )}
                                        {b.entregado === true && (
                                          <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                            <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                            <span>
                                              Entregado
                                              {b.entregadoEn
                                                ? ` · ${formatearFechaHoraHistorial(b.entregadoEn)}`
                                                : ''}
                                            </span>
                                          </span>
                                        )}
                                        {(() => {
                                          const resANacex = resumenANacexPorEnvio.get(envio.id);
                                          const clavePersonaBulto =
                                            normalizarPersonaEnvio(personaBulto);
                                          const entregaDoc = resANacex?.entregas.find(
                                            (ent) =>
                                              ent.pedidoId === b.pedidoId &&
                                              ent.personaClave === clavePersonaBulto
                                          );

                                          if (entregaDoc?.estado === 'Entregado') {
                                            return (
                                              <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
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
                                                    ? ` el ${formatearFechaHoraHistorial(entregaDoc.entregadoANacexEn)}`
                                                    : ''}
                                                  {entregaDoc.registradoPor
                                                    ? ` · Reg. ${entregaDoc.registradoPor}`
                                                    : ''}
                                                </span>
                                              </span>
                                            );
                                          }

                                          if (
                                            envio.estado === 'Enviado' &&
                                            entregaDoc?.estado === 'Pendiente'
                                          ) {
                                            return (
                                              <>
                                                <span className="inline-flex items-center rounded border border-orange-300 bg-orange-50 px-1.5 py-0.5 text-[10px] font-semibold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                                                  Pendiente de entregar a Nacex
                                                </span>
                                                {entregaDoc.modificadoTrasEntrega && (
                                                  <span className="inline-flex items-center rounded border border-orange-300 bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                                                    Actualizado
                                                  </span>
                                                )}
                                              </>
                                            );
                                          }

                                          return null;
                                        })()}
                                        <span className="font-medium text-slate-800 dark:text-slate-200">
                                          {b.producto}
                                        </span>
                                      </div>

                                      <div className="flex flex-wrap items-center gap-3">
                                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:bg-slate-800 dark:text-red-400">
                                          {personaBulto || 'Sin persona'}
                                        </span>
                                        <span className="font-mono font-bold text-red-700 tabular-nums dark:text-red-400">
                                          {formatearImporteEUR(importeBulto)}
                                        </span>
                                        <span className="font-mono font-semibold text-slate-700 tabular-nums dark:text-slate-300">
                                          {b.cantidad} ud{b.cantidad === 1 ? '' : 's'}.
                                        </span>
                                      </div>
                                    </li>
                                  );
                                })}
                              </ul>
                            )}

                            {(() => {
                              const resANacex = resumenANacexPorEnvio.get(envio.id);
                              if (!resANacex || resANacex.entregas.length === 0) return null;
                              return (
                                <div className="mt-2.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                                  <p className="mb-1.5 font-semibold text-slate-700 dark:text-slate-200">
                                    Entregas a Nacex por pedido y persona ({resANacex.entregas.length})
                                  </p>
                                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {resANacex.entregas.map((ent) => (
                                      <li
                                        key={ent.id}
                                        className="flex flex-wrap items-center justify-between gap-2 py-1.5"
                                      >
                                        <div className="flex flex-wrap items-center gap-2">
                                          <button
                                            type="button"
                                            onClick={() => abrirDetallePedido(ent.pedidoId)}
                                            className="font-mono font-bold text-blue-600 hover:underline dark:text-blue-400"
                                          >
                                            Pedido #{ent.pedidoId}
                                          </button>
                                          <span className="font-mono text-slate-500 dark:text-slate-400">
                                            ({ent.pedidoReferencia})
                                          </span>
                                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-700 dark:bg-slate-800 dark:text-red-400">
                                            {ent.personaEnvio}
                                          </span>
                                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                            {ent.bultos.length}{' '}
                                            {ent.bultos.length === 1 ? 'bulto' : 'bultos'}
                                          </span>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-1.5">
                                          {ent.estado === 'Entregado' ? (
                                            <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                                              <CheckCircle2
                                                className="h-3 w-3 shrink-0"
                                                aria-hidden="true"
                                              />
                                              <span>
                                                Entregado a Nacex por{' '}
                                                {ent.entregadoANacexPor || ent.personaEnvio}
                                                {ent.entregadoANacexEn
                                                  ? ` el ${formatearFechaHoraHistorial(ent.entregadoANacexEn)}`
                                                  : ''}
                                                {ent.registradoPor
                                                  ? ` · Registrado por ${ent.registradoPor}`
                                                  : ''}
                                              </span>
                                            </span>
                                          ) : (
                                            <>
                                              <span className="inline-flex items-center rounded border border-orange-300 bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                                                Pendiente de entregar a Nacex
                                              </span>
                                              {ent.modificadoTrasEntrega && (
                                                <span className="inline-flex items-center rounded border border-orange-300 bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                                                  Actualizado
                                                </span>
                                              )}
                                            </>
                                          )}
                                        </div>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              );
                            })()}

                            {esEnvioIncompleto(envio) && (
                              <div className="mt-2.5 rounded-lg border border-orange-300 bg-orange-50 px-3.5 py-2.5 text-xs text-orange-950 dark:border-orange-800/80 dark:bg-orange-950/50 dark:text-orange-200">
                                <p className="flex items-center gap-1.5 font-bold text-orange-800 dark:text-orange-300">
                                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  <span>Pedidos incompletos en este envío:</span>
                                </p>
                                <ul className="mt-1 space-y-1 pl-5">
                                  {obtenerResumenesIncompletosEnvio(envio).map((res) => (
                                    <li key={res.pedidoId}>
                                      <span className="font-mono font-bold">
                                        Pedido #{res.pedidoId} ({res.pedidoReferencia})
                                      </span>{' '}
                                      ({res.enEsteEnvio}/{res.total}): falta{' '}
                                      {res.faltantes
                                        .map(
                                          (f) =>
                                            `${f.producto} (${
                                              f.envioId
                                                ? `va en el envío #${f.envioId}`
                                                : 'aún sin preparar'
                                            })`
                                        )
                                        .join(', ')}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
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
              <label htmlFor="filas-por-pagina-envios">Filas por página:</label>
              <select
                id="filas-por-pagina-envios"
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

      <ModalEtiquetasBultos
        envios={etiquetasEnvios}
        onCerrar={() => setEtiquetasEnvios(null)}
      />
        </>
      )}

      {/* Modal de confirmación de eliminación masiva (solo admin) */}
      {esAdmin && modalConfirmarMasivoAbierto && resumenPreEliminacion && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="titulo-modal-eliminar-envios"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        >
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-600 dark:bg-red-950/70 dark:text-red-400">
                <Trash2 className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <h2
                  id="titulo-modal-eliminar-envios"
                  className="text-base font-bold text-slate-900 dark:text-slate-100"
                >
                  Confirmar eliminación masiva de envíos
                </h2>
                <p className="mt-1 text-xs font-semibold text-red-600 dark:text-red-400">
                  Esta acción no se puede deshacer.
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-800/50">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 dark:border-slate-700">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Total de envíos a eliminar
                </span>
                <span className="font-mono text-base font-bold text-red-600 tabular-nums dark:text-red-400">
                  {resumenPreEliminacion.enviosAEliminar.length}
                </span>
              </div>

              <div>
                <p className="mb-1.5 font-semibold text-slate-600 dark:text-slate-300">
                  Desglose por estado a eliminar:
                </p>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                  {ESTADOS_ENVIO.map((est) => (
                    <div
                      key={est}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-center dark:border-slate-700 dark:bg-slate-900"
                    >
                      <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        {est}
                      </p>
                      <p className="font-mono text-sm font-bold text-slate-900 tabular-nums dark:text-slate-100">
                        {resumenPreEliminacion.conteoPorEstadoAEliminar[est]}
                      </p>
                    </div>
                  ))}
                </div>
                {resumenPreEliminacion.enviosOmitidos.length > 0 && (
                  <p className="mt-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Omitidos por estar en estado Entregado:{' '}
                    <strong className="font-mono">
                      {resumenPreEliminacion.enviosOmitidos.length}
                    </strong>
                  </p>
                )}
              </div>

              <dl className="grid grid-cols-2 gap-2 border-t border-slate-200 pt-2.5 dark:border-slate-700">
                <div className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 dark:bg-slate-900">
                  <dt className="text-slate-600 dark:text-slate-400">Bultos que quedarán libres:</dt>
                  <dd className="font-mono font-bold text-slate-900 tabular-nums dark:text-slate-100">
                    {resumenPreEliminacion.bultosLiberados}
                  </dd>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 dark:bg-slate-900">
                  <dt className="text-slate-600 dark:text-slate-400">Pedidos afectados:</dt>
                  <dd className="font-mono font-bold text-slate-900 tabular-nums dark:text-slate-100">
                    {resumenPreEliminacion.pedidosAfectadosIds.length}
                  </dd>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 dark:bg-slate-900">
                  <dt className="text-slate-600 dark:text-slate-400">Tickets a eliminar:</dt>
                  <dd className="font-mono font-bold text-slate-900 tabular-nums dark:text-slate-100">
                    {resumenPreEliminacion.ticketsAEliminarCount}
                  </dd>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 dark:bg-slate-900">
                  <dt className="text-slate-600 dark:text-slate-400">Constancias Nacex a conservar:</dt>
                  <dd className="font-mono font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
                    {resumenPreEliminacion.constanciasNacexAConservarCount}
                  </dd>
                </div>
              </dl>
            </div>

            {resumenPreEliminacion.cantidadEntregadosSeleccionados > 0 && (
              <div className="mt-4 space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <label className="flex cursor-pointer items-start gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={incluirEntregadosMasivo}
                    onChange={(e) => setIncluirEntregadosMasivo(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-red-600 focus:ring-red-500"
                  />
                  <span>
                    Incluir también los {resumenPreEliminacion.cantidadEntregadosSeleccionados} envíos en estado Entregado
                  </span>
                </label>
                {incluirEntregadosMasivo && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-orange-300 bg-orange-50 px-3 py-2 text-xs font-medium text-orange-900 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-200"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" aria-hidden="true" />
                    <span>
                      Los pedidos entregados por esos envíos volverán a estado Enviado y se perderá la entrega registrada en el envío.
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="mt-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={descargarCopiaMasivo}
                  onChange={(e) => setDescargarCopiaMasivo(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Descargar una copia de seguridad (Excel) antes de eliminar</span>
              </label>
            </div>

            <div className="mt-4">
              <label
                htmlFor="input-confirmar-eliminar-masivo"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Escribe ELIMINAR para confirmar
              </label>
              <input
                id="input-confirmar-eliminar-masivo"
                type="text"
                autoComplete="off"
                placeholder="ELIMINAR"
                value={textoConfirmarEliminar}
                onChange={(e) => setTextoConfirmarEliminar(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-bold text-slate-900 focus:border-red-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalConfirmarMasivoAbierto(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  textoConfirmarEliminar !== 'ELIMINAR' ||
                  resumenPreEliminacion.enviosAEliminar.length === 0
                }
                onClick={() =>
                  void ejecutarEliminacionIds({
                    enviosObjetivo: resumenPreEliminacion.enviosAEliminar,
                    incluirEntregados: incluirEntregadosMasivo,
                    generarCopiaExcel: descargarCopiaMasivo,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Eliminar definitivamente</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de progreso y resultado de eliminación masiva (solo admin) */}
      {esAdmin && modalProgresoMasivoAbierto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="titulo-modal-progreso-envios"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            {ejecutandoEliminacionMasiva || !resultadoMasivo ? (
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <Loader2 className="h-6 w-6 animate-spin text-red-600" aria-hidden="true" />
                  <div>
                    <h2
                      id="titulo-modal-progreso-envios"
                      className="text-base font-bold text-slate-900 dark:text-slate-100"
                    >
                      Eliminando envíos...
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Lote {progresoMasivo.loteActual} de {Math.max(1, progresoMasivo.totalLotes)}
                    </p>
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <span>
                      Eliminados {progresoMasivo.eliminados} de {progresoMasivo.total}
                    </span>
                    <span className="font-mono tabular-nums">
                      {progresoMasivo.total > 0
                        ? Math.round((progresoMasivo.eliminados / progresoMasivo.total) * 100)
                        : 0}
                      %
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className="h-full bg-red-600 transition-all duration-200"
                      style={{
                        width: `${
                          progresoMasivo.total > 0
                            ? Math.min(
                                100,
                                Math.round((progresoMasivo.eliminados / progresoMasivo.total) * 100)
                              )
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      detenerEliminacionRef.current = true;
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Detener
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start gap-3">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                      resultadoMasivo.fallidosIds.length > 0 ||
                      resultadoMasivo.detenido ||
                      resultadoMasivo.errorAuditoria
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300'
                        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                    }`}
                  >
                    {resultadoMasivo.fallidosIds.length > 0 ||
                    resultadoMasivo.detenido ||
                    resultadoMasivo.errorAuditoria ? (
                      <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <h2
                      id="titulo-modal-progreso-envios"
                      className="text-base font-bold text-slate-900 dark:text-slate-100"
                    >
                      {resultadoMasivo.detenido
                        ? 'Eliminación detenida tras el último lote'
                        : resultadoMasivo.fallidosIds.length > 0
                          ? 'Eliminación completada con errores'
                          : 'Eliminación completada'}
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Resumen de la operación ejecutada secuencialmente
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/40">
                    <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                      Eliminados
                    </p>
                    <p className="mt-1 font-mono text-xl font-bold text-emerald-900 tabular-nums dark:text-emerald-100">
                      {resultadoMasivo.eliminadosIds.length}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
                    <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Omitidos
                    </p>
                    <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
                      {resultadoMasivo.omitidosIds.length}
                    </p>
                  </div>
                  <div className="rounded-xl border border-red-200 bg-red-50 p-3 dark:border-red-900/60 dark:bg-red-950/40">
                    <p className="text-[11px] font-medium text-red-700 dark:text-red-300">
                      Fallidos
                    </p>
                    <p className="mt-1 font-mono text-xl font-bold text-red-900 tabular-nums dark:text-red-100">
                      {resultadoMasivo.fallidosIds.length}
                    </p>
                  </div>
                </div>

                {resultadoMasivo.errorAuditoria && (
                  <div
                    role="alert"
                    className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-200"
                  >
                    Aviso al guardar registro de auditoría: {resultadoMasivo.errorAuditoria}
                  </div>
                )}

                {resultadoMasivo.fallidos.length > 0 && (
                  <div className="space-y-1.5 rounded-xl border border-red-200 bg-red-50/70 p-3 text-xs dark:border-red-900/60 dark:bg-red-950/30">
                    <p className="font-bold text-red-800 dark:text-red-300">
                      Motivos de fallo:
                    </p>
                    <ul className="space-y-1 text-red-900 dark:text-red-200">
                      {resultadoMasivo.fallidos.map((f, idx) => (
                        <li key={idx}>
                          <span className="font-mono font-bold">
                            Envíos {f.envioIds.map((id) => `#${id}`).join(', ')}
                          </span>
                          : {f.motivo}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2">
                  {resultadoMasivo.fallidosIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void reintentarFallidosMasivo()}
                      className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      Reintentar los fallidos
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setModalProgresoMasivoAbierto(false)}
                    className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Cerrar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
