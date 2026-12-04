import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteField,
  doc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { OperationType, auth, db, handleFirestoreError } from '../firebase';
import {
  construirNotaEntregaIncompleta,
  marcarEnvioEntregado,
  revertirEntregaEnvio,
  traducirErrorTransaccionEntrega,
} from '../services/entregas';
import {
  ProgresoEliminacionEnvios,
  ResultadoEliminacionMasivaEnvios,
  ejecutarEliminacionMasivaEnvios,
} from '../services/eliminarEnvios';
import {
  aplicarSyncEntregasNacexEnTx,
  buscarEnvioIdsParaPedidos,
  calcularSumaBultosEnvio,
  calcularTotalesPedido,
  construirOperacionesSyncEntregasNacex,
  construirResumenYEnriquecerEnvio,
  normalizarNumeracionLineasPedido,
  obtenerPosicionBultoEnPedido,
  prebuscarEntregasNacexPorEnvios,
  prebuscarEntregasNacexPorPedido,
  prepararActualizacionImputacionesPedido,
  recalcularPedidos,
  recolectarIdsEntregasNacexParaLectura,
  redondearImporte,
  sanitizarBultoEnvio,
  sanitizarListaImputacionesManuales,
  sonBultosIguales,
  sonResumenesIguales,
  tieneImportePropioBulto,
  traducirErrorSincronizacion,
} from '../services/sincronizacion';
import {
  AnchoPapelTicket,
  AvisoCalidad,
  BultoEnvio,
  ConfigTicket,
  EntregaNacex,
  Envio,
  EstadoEnvio,
  EstadoPedido,
  FiltrosPedidos,
  FormaPagoTicket,
  HistorialEstadoEnvio,
  HistorialTraslado,
  ImputacionEnvio,
  LineaPedido,
  Pedido,
  ProductoTrasladado,
  RegistroEliminacionEnvios,
  RegistroImpresionTicket,
  ResumenPedidoEnvio,
  SeleccionBultoItem,
  SolicitudCrearTicket,
  TicketEnvio,
  ToastMensaje,
  VistaActiva,
} from '../types/pedido';
import { obtenerProvinciaDesdeCP } from '../utils/provincias';
import {
  CONFIG_TICKET_DEFECTO,
  LineaTicketEntrada,
  MAX_IMPRESIONES_TICKET,
  MAX_LINEAS_TICKET,
  MAX_LOGO_CHARS_FIRESTORE,
  calcularTotalesTicket,
  centimosAEuros,
  formatearFechaHoraAndorra,
  sanitizarAnchoPapel,
  sanitizarConfigTicket,
  sanitizarFormaPagoTicket,
  sanitizarSerieTicket,
} from '../utils/ticketCalculos';
import { DatosRenderTicket } from '../utils/ticketHtml';
import { calcularAvisosCalidad } from '../utils/validacion';

const STORAGE_TEMA_KEY = 'fotocine_envios_tema_v1';
const TAMANO_LOTE_FIRESTORE = 400;

export interface TicketPreviewPayload {
  ticket: TicketEnvio | DatosRenderTicket;
  esProvisional?: boolean;
}

export interface SolicitudTrasladoLinea {
  lineaId: string;
  producto: string;
  cantidadTrasladar: number;
}

export interface ResultadoTraslado {
  origenVacio: boolean;
  totalUnidadesTrasladadas: number;
  origenLineasActualizadas: LineaPedido[];
  origenHistorialActualizado: HistorialTraslado[];
  origenImputacionesEnvio?: ImputacionEnvio[];
  origenImporteTotal?: number;
  origenPersonaEnvio?: string;
}

export interface ParamsCrearEnvio {
  items: SeleccionBultoItem[];
  referencia: string;
  personaEnvio: string;
  importe: number;
  calcularImporteDesdeBultos?: boolean;
  fecha: string;
  estado: EstadoEnvio;
  ticket?: SolicitudCrearTicket;
}

interface PedidosContextValue {
  pedidos: Pedido[];
  cargandoPedidos: boolean;
  pedidosFiltrados: Pedido[];
  filtros: FiltrosPedidos;
  setFiltros: React.Dispatch<React.SetStateAction<FiltrosPedidos>>;
  limpiarFiltros: () => void;

  envios: Envio[];
  cargandoEnvios: boolean;
  entregasNacex: EntregaNacex[];
  cargandoEntregasNacex: boolean;
  envioSeleccionadoId: number | null;
  setEnvioSeleccionadoId: (id: number | null) => void;
  abrirDetalleEnvio: (id: number) => void;
  filtroPendientesANacex: boolean;
  setFiltroPendientesANacex: React.Dispatch<React.SetStateAction<boolean>>;

  ticketsEnvio: TicketEnvio[];
  ticketsPorEnvioId: Map<number, TicketEnvio>;
  configTicket: ConfigTicket;
  ticketPreviewActivo: TicketPreviewPayload | null;
  abrirVistaPreviaTicket: (
    ticket: TicketEnvio | DatosRenderTicket,
    esProvisional?: boolean
  ) => void;
  cerrarVistaPreviaTicket: () => void;
  crearTicketParaEnvioExistente: (
    envioId: number,
    solicitud: SolicitudCrearTicket
  ) => Promise<TicketEnvio>;
  actualizarTicketEnvio: (
    envioId: number,
    payload: {
      lineas: LineaTicketEntrada[];
      formaPago: FormaPagoTicket;
      anchoPapel: AnchoPapelTicket;
      preciosConIgi?: boolean;
    }
  ) => Promise<TicketEnvio>;
  registrarImpresionTicket: (
    envioId: number,
    anchoPapel: AnchoPapelTicket,
    copia: boolean
  ) => Promise<void>;
  guardarConfigTicket: (configNueva: ConfigTicket) => Promise<void>;

  seleccionBultos: SeleccionBultoItem[];
  envioDestinoParaAnadirId: number | null;
  iniciarAnadirBultosAEnvio: (envioId: number) => void;
  cancelarAnadirBultosAEnvio: () => void;
  toggleSeleccionLineaEnvio: (pedido: Pedido, linea: LineaPedido) => void;
  toggleSeleccionarTodosProductosPedido: (pedido: Pedido) => void;
  quitarDeSeleccionEnvio: (pedidoId: number, lineaId: string) => void;
  limpiarSeleccionEnvio: () => void;

  crearEnvioDesdeSeleccion: (
    params: ParamsCrearEnvio
  ) => Promise<{ envioId: number; ticket?: TicketEnvio }>;
  anadirBultosAEnvio: (envioId: number, items: SeleccionBultoItem[]) => Promise<void>;
  actualizarEnvio: (envio: Envio) => Promise<void>;
  quitarBultoDeEnvio: (envioId: number, numeroBulto: number) => Promise<void>;
  cambiarEstadoMasivoEnvios: (ids: number[], nuevoEstado: EstadoEnvio) => Promise<void>;
  eliminarEnvio: (envioId: number) => Promise<void>;
  eliminarEnviosMasivo: (opciones: {
    envioIds: number[];
    incluirEntregados: boolean;
    copiaDescargada: boolean;
    debeDetener?: () => boolean;
    onProgreso?: (p: ProgresoEliminacionEnvios) => void;
  }) => Promise<ResultadoEliminacionMasivaEnvios>;
  registroEliminaciones: RegistroEliminacionEnvios[];
  cargandoRegistroEliminaciones: boolean;

  vista: VistaActiva;
  setVista: (v: VistaActiva) => void;
  pedidoSeleccionadoId: number | null;
  abrirDetallePedido: (id: number) => void;
  abrirNuevoPedido: () => void;

  tema: 'light' | 'dark';
  alternarTema: () => void;

  avisos: AvisoCalidad[];
  avisosPorPedido: Map<number, AvisoCalidad[]>;
  referenciasDuplicadas: Set<string>;
  clientesPorEmail: Map<string, Pedido[]>;

  historialClienteEmail: string | null;
  abrirHistorialCliente: (email: string) => void;
  cerrarHistorialCliente: () => void;

  guardarPedido: (pedido: Pedido, esNuevo: boolean) => Promise<void>;
  eliminarPedido: (id: number) => Promise<void>;
  cambiarEstadoMasivo: (ids: number[], nuevoEstado: EstadoPedido) => Promise<void>;
  trasladarProductos: (params: {
    origenId: number;
    destinoId: number;
    lineasATrasladar: SolicitudTrasladoLinea[];
  }) => Promise<ResultadoTraslado>;
  importarPedidosLote: (
    nuevosPedidos: Pedido[],
    estrategia: 'omitir' | 'reemplazar'
  ) => Promise<{ agregados: number; actualizados: number; omitidos: number }>;
  vaciarTodosLosPedidos: () => Promise<void>;

  toasts: ToastMensaje[];
  agregarToast: (toast: Omit<ToastMensaje, 'id'>) => void;
  descartarToast: (id: string) => void;
}

const FILTROS_INICIALES: FiltrosPedidos = {
  busqueda: '',
  estado: 'Todos',
  pais: 'Todos',
  provincia: 'Todas',
  soloConAvisos: false,
};

const PedidosContext = createContext<PedidosContextValue | undefined>(undefined);

function cargarTemaInicial(): 'light' | 'dark' {
  try {
    const guardado = localStorage.getItem(STORAGE_TEMA_KEY);
    if (guardado === 'dark' || guardado === 'light') return guardado;
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // Ignorar error de acceso a localStorage
  }
  return 'light';
}

export function obtenerFechaLocalHoy(): string {
  const ahora = new Date();
  const anio = ahora.getFullYear();
  const mes = String(ahora.getMonth() + 1).padStart(2, '0');
  const dia = String(ahora.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

export function generarReferenciaEnvioAuto(fechaStr: string, idEnvio: number): string {
  const limpia = (fechaStr || obtenerFechaLocalHoy()).replace(/[^0-9]/g, '').slice(0, 8);
  const fechaCompacta = limpia.length === 8 ? limpia : obtenerFechaLocalHoy().replace(/-/g, '');
  const correlativo = String(Math.max(1, Math.trunc(idEnvio))).padStart(3, '0');
  return `ENV-${fechaCompacta}-${correlativo}`;
}

function sanitizarReferenciaEnvio(input: string, fechaStr: string, idEnvio: number): string {
  const limpia = (input || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
  return limpia || generarReferenciaEnvioAuto(fechaStr, idEnvio);
}

/**
 * Serializa un Pedido eliminando valores undefined y ajustando límites
 * al esquema validado por firestore.rules y firebase-blueprint.json.
 */
function serializarPedidoParaFirestore(
  pedido: Pedido,
  uidActual: string,
  esNuevo: boolean,
  existente?: Pedido
): Record<string, unknown> {
  const idEntero = Math.max(1, Math.trunc(Number(pedido.id) || 1));
  const refLimpia =
    (pedido.referencia || `PED${idEntero}`)
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 32) || `PED${idEntero}`;

  const paisLimpio = (pedido.destinatario.pais || 'ES')
    .trim()
    .toUpperCase()
    .slice(0, 3);

  const historialBase =
    pedido.historialEstados && pedido.historialEstados.length > 0
      ? pedido.historialEstados.slice(0, 50).map((h) => {
          const esTimestamp =
            typeof h.fecha === 'object' &&
            h.fecha !== null &&
            ('toDate' in h.fecha || 'seconds' in h.fecha || h.fecha instanceof Date);
          return {
            estado: h.estado,
            fecha: esTimestamp
              ? h.fecha
              : String(h.fecha || new Date().toISOString().slice(0, 16).replace('T', ' ')).slice(
                  0,
                  32
                ),
            ...(h.nota && h.nota.trim() ? { nota: h.nota.trim().slice(0, 200) } : {}),
            ...(h.usuario && String(h.usuario).trim()
              ? { usuario: String(h.usuario).trim().slice(0, 120) }
              : {}),
          };
        })
      : [
          {
            estado: pedido.estado,
            fecha: new Date().toISOString().slice(0, 16).replace('T', ' '),
          },
        ];

  const lineasLimpias = (pedido.lineas || []).slice(0, 50).map((l, idx) => ({
    id: String(l.id || `l-${idEntero}-${idx + 1}`).slice(0, 64),
    producto: String(l.producto || '').trim().slice(0, 240),
    cantidad: Math.max(1, Math.trunc(Number(l.cantidad) || 1)),
    numeroBultoPedido: idx + 1,
    ...(l.envioId !== undefined && Number(l.envioId) > 0
      ? { envioId: Math.max(1, Math.trunc(Number(l.envioId))) }
      : {}),
    ...(typeof l.entregado === 'boolean' ? { entregado: l.entregado } : {}),
    ...(l.entregado === true && l.entregadoEn !== undefined && l.entregadoEn !== null
      ? { entregadoEn: l.entregadoEn }
      : {}),
  }));

  const docData: Record<string, unknown> = {
    id: idEntero,
    referencia: refLimpia,
    estado: pedido.estado,
    notas: String(pedido.notas || '').slice(0, 1000),
    destinatario: {
      nombre: String(pedido.destinatario.nombre || '').trim().slice(0, 120),
      apellidos: String(pedido.destinatario.apellidos || '').trim().slice(0, 160),
      email: String(pedido.destinatario.email || '').trim().slice(0, 160),
      telefono: String(pedido.destinatario.telefono || '').trim().slice(0, 40),
      direccion: String(pedido.destinatario.direccion || '').trim().slice(0, 240),
      codigoPostal: String(pedido.destinatario.codigoPostal || '').trim().slice(0, 20),
      ciudad: String(pedido.destinatario.ciudad || '').trim().slice(0, 120),
      pais: paisLimpio.length >= 2 ? paisLimpio : 'ES',
    },
    lineas: lineasLimpias,
    historialEstados: historialBase,
    creadoPor: esNuevo ? uidActual : existente?.creadoPor || pedido.creadoPor || uidActual,
    creadoEn: esNuevo ? serverTimestamp() : existente?.creadoEn || pedido.creadoEn || serverTimestamp(),
    actualizadoEn: serverTimestamp(),
  };

  const imputacionesEnvioFuente =
    pedido.imputacionesEnvio ?? existente?.imputacionesEnvio;
  const imputacionesEnvioLimpias = Array.isArray(imputacionesEnvioFuente)
    ? imputacionesEnvioFuente.slice(0, 50).map((imp) => ({
        envioId: Math.max(1, Math.trunc(Number(imp.envioId) || 1)),
        envioReferencia: String(imp.envioReferencia || '').trim().slice(0, 32),
        persona: String(imp.persona || '').trim().slice(0, 120),
        importe: redondearImporte(Number(imp.importe) || 0),
        fecha: String(imp.fecha || '').trim().slice(0, 20),
        estado: imp.estado || 'Pendiente',
        bultos: (imp.bultos || []).slice(0, 100).map((b) => ({
          numeroBulto: Math.max(1, Math.trunc(Number(b.numeroBulto) || 1)),
          producto: String(b.producto || '').trim().slice(0, 240),
          cantidad: Math.max(1, Math.trunc(Number(b.cantidad) || 1)),
          ...(typeof b.importe === 'number' && !Number.isNaN(b.importe)
            ? { importe: redondearImporte(b.importe) }
            : {}),
        })),
      }))
    : undefined;

  const imputacionesManualesFuente =
    pedido.imputacionesManuales !== undefined
      ? pedido.imputacionesManuales
      : existente?.imputacionesManuales;
  const imputacionesManualesLimpias =
    imputacionesManualesFuente !== undefined
      ? sanitizarListaImputacionesManuales(imputacionesManualesFuente)
      : undefined;

  if (imputacionesEnvioLimpias !== undefined) {
    docData.imputacionesEnvio = imputacionesEnvioLimpias;
  }
  if (imputacionesManualesLimpias !== undefined) {
    docData.imputacionesManuales = imputacionesManualesLimpias;
  }

  if (pedido.fecha && pedido.fecha.trim()) {
    docData.fecha = pedido.fecha.trim().slice(0, 20);
  }

  // Si existen imputaciones de envío o líneas manuales definidas explícitamente, calcular totales desde la fuente de verdad
  if (
    (imputacionesEnvioLimpias && imputacionesEnvioLimpias.length > 0) ||
    imputacionesManualesLimpias !== undefined
  ) {
    const totales = calcularTotalesPedido(
      imputacionesEnvioLimpias || [],
      imputacionesManualesLimpias || []
    );
    docData.importeTotal = totales.importeTotal;
    docData.personaEnvio = totales.personaEnvio;
  } else {
    if (
      pedido.importeTotal !== undefined &&
      pedido.importeTotal !== null &&
      !Number.isNaN(Number(pedido.importeTotal)) &&
      Number(pedido.importeTotal) >= 0
    ) {
      docData.importeTotal = Math.round(Number(pedido.importeTotal) * 100) / 100;
    }
    if (pedido.personaEnvio && pedido.personaEnvio.trim()) {
      docData.personaEnvio = pedido.personaEnvio.trim().slice(0, 120);
    }
  }

  docData.transportista =
    pedido.transportista && pedido.transportista.trim()
      ? pedido.transportista.trim().slice(0, 80)
      : 'Nacex';
  if (pedido.numeroSeguimiento && pedido.numeroSeguimiento.trim()) {
    docData.numeroSeguimiento = pedido.numeroSeguimiento.trim().slice(0, 100);
  }
  if (pedido.avisosImportacion && pedido.avisosImportacion.length > 0) {
    docData.avisosImportacion = pedido.avisosImportacion
      .slice(0, 10)
      .map((a) => String(a).slice(0, 300));
  }
  const historialTrasladosFuente =
    pedido.historialTraslados ?? existente?.historialTraslados;
  if (historialTrasladosFuente && historialTrasladosFuente.length > 0) {
    docData.historialTraslados = historialTrasladosFuente.slice(0, 50).map((t) => {
      const esTimestamp =
        typeof t.fecha === 'object' &&
        t.fecha !== null &&
        ('toDate' in t.fecha || 'seconds' in t.fecha || t.fecha instanceof Date);
      return {
        fecha: esTimestamp
          ? t.fecha
          : String(
              t.fecha || new Date().toISOString().slice(0, 16).replace('T', ' ')
            ).slice(0, 32),
        usuario: String(t.usuario || '').trim().slice(0, 120),
        tipo: t.tipo === 'entrada' ? 'entrada' : 'salida',
        productos: (t.productos || []).slice(0, 50).map((p) => ({
          nombre: String(p.nombre || '').trim().slice(0, 240),
          cantidad: Math.max(1, Math.trunc(Number(p.cantidad) || 1)),
        })),
        pedidoRelacionadoId: Math.max(1, Math.trunc(Number(t.pedidoRelacionadoId) || 1)),
        pedidoRelacionadoReferencia: String(t.pedidoRelacionadoReferencia || '')
          .trim()
          .slice(0, 32),
      };
    });
  }

  return docData;
}

function renumerarBultos(bultos: BultoEnvio[]): BultoEnvio[] {
  return bultos.slice(0, 100).map((b, idx) => sanitizarBultoEnvio(b, idx + 1));
}

function serializarHistorialEnvio(historial: HistorialEstadoEnvio[]): HistorialEstadoEnvio[] {
  return historial.slice(-50).map((h) => {
    const esTimestamp =
      typeof h.fecha === 'object' &&
      h.fecha !== null &&
      ('toDate' in h.fecha || 'seconds' in h.fecha || h.fecha instanceof Date);
    return {
      estado: h.estado,
      fecha: esTimestamp ? h.fecha : String(h.fecha || '').slice(0, 32),
      usuario: String(h.usuario || 'Usuario').trim().slice(0, 120),
      ...(h.nota && String(h.nota).trim() ? { nota: String(h.nota).trim().slice(0, 240) } : {}),
    };
  });
}

function bultoCoincideConLinea(b: BultoEnvio, linea: LineaPedido, pedidoId: number): boolean {
  if (b.pedidoId !== pedidoId) return false;
  if (b.lineaId && linea.id) {
    return b.lineaId === linea.id;
  }
  return b.producto === linea.producto;
}

export const PedidosProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authEstado, firebaseUser, userProfile } = useAuth();

  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [cargandoPedidos, setCargandoPedidos] = useState<boolean>(false);
  const [envios, setEnvios] = useState<Envio[]>([]);
  const [cargandoEnvios, setCargandoEnvios] = useState<boolean>(false);
  const [entregasNacex, setEntregasNacex] = useState<EntregaNacex[]>([]);
  const [cargandoEntregasNacex, setCargandoEntregasNacex] = useState<boolean>(false);
  const [ticketsEnvio, setTicketsEnvio] = useState<TicketEnvio[]>([]);
  const [configTicket, setConfigTicket] = useState<ConfigTicket>(CONFIG_TICKET_DEFECTO);
  const [ticketPreviewActivo, setTicketPreviewActivo] = useState<TicketPreviewPayload | null>(null);
  const [registroEliminaciones, setRegistroEliminaciones] = useState<RegistroEliminacionEnvios[]>([]);
  const [cargandoRegistroEliminaciones, setCargandoRegistroEliminaciones] = useState<boolean>(false);
  const [errorFatalFirestore, setErrorFatalFirestore] = useState<Error | null>(null);

  const [tema, setTema] = useState<'light' | 'dark'>(cargarTemaInicial);
  const [vistaRaw, setVistaRaw] = useState<VistaActiva>('dashboard');
  const [pedidoSeleccionadoId, setPedidoSeleccionadoId] = useState<number | null>(null);
  const [envioSeleccionadoId, setEnvioSeleccionadoId] = useState<number | null>(null);
  const [envioDestinoParaAnadirId, setEnvioDestinoParaAnadirId] = useState<number | null>(null);
  const [seleccionBultos, setSeleccionBultos] = useState<SeleccionBultoItem[]>([]);
  const [filtros, setFiltros] = useState<FiltrosPedidos>(FILTROS_INICIALES);
  const [filtroPendientesANacex, setFiltroPendientesANacex] = useState<boolean>(false);
  const [historialClienteEmail, setHistorialClienteEmail] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMensaje[]>([]);
  const estadosPedidosPreviosRef = useRef<Map<number, EstadoPedido> | null>(null);
  const enviosMigradosRef = useRef<Set<number>>(new Set());
  const entregasNacexAnuladasRef = useRef<Set<string>>(new Set());
  const entregasNacexSembradasRef = useRef<Set<number>>(new Set());

  const setVista = useCallback(
    (destino: VistaActiva) => {
      if (userProfile?.rol === 'nacex') {
        setVistaRaw('nacex');
        return;
      }
      if (userProfile?.rol === 'persona_envio') {
        setVistaRaw(destino === 'persona_entregados' ? 'persona_entregados' : 'persona_envio');
        return;
      }
      if (
        userProfile?.rol === 'operador' &&
        (destino === 'usuarios' || destino === 'nacex' || destino === 'config_ticket')
      ) {
        setVistaRaw('dashboard');
        return;
      }
      setVistaRaw(destino);
    },
    [userProfile]
  );

  // Suscripción en tiempo real a Firestore para pedidos (solo admin/operador)
  useEffect(() => {
    if (
      authEstado !== 'autenticado' ||
      !firebaseUser ||
      !userProfile ||
      userProfile.rol === 'nacex' ||
      userProfile.rol === 'persona_envio'
    ) {
      estadosPedidosPreviosRef.current = null;
      setPedidos([]);
      setCargandoPedidos(false);
      return;
    }

    setCargandoPedidos(true);
    const q = query(collection(db, 'pedidos'), orderBy('id', 'desc'));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const lista = snapshot.docs.map((docSnap) => docSnap.data() as Pedido);
        const mapaNuevo = new Map<number, EstadoPedido>(lista.map((p) => [p.id, p.estado]));

        if (estadosPedidosPreviosRef.current !== null) {
          for (const ped of lista) {
            const estadoAnterior = estadosPedidosPreviosRef.current.get(ped.id);
            if (estadoAnterior && estadoAnterior !== 'Entregado' && ped.estado === 'Entregado') {
              const historial = ped.historialEstados || [];
              const ultimaEntrega = [...historial]
                .reverse()
                .find((h) => h.estado === 'Entregado');
              if (ultimaEntrega?.nota?.includes('vía envío #')) {
                const autor = (ultimaEntrega.usuario || 'Nacex').trim();
                const etiquetaAutor = autor.toLowerCase().includes('nacex') ? 'Nacex' : autor;
                setToasts((prev) => [
                  ...prev,
                  {
                    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                    tipo: 'exito',
                    titulo: `El pedido #${ped.id} ha sido entregado por ${etiquetaAutor}`,
                    descripcion: ultimaEntrega.nota,
                    accionTexto: 'Ver pedido',
                    onAccion: () => {
                      setPedidoSeleccionadoId(ped.id);
                      setVistaRaw('detalle');
                    },
                  },
                ]);
              }
            }
          }
        }

        estadosPedidosPreviosRef.current = mapaNuevo;
        setPedidos(lista);
        setCargandoPedidos(false);
      },
      (error) => {
        setCargandoPedidos(false);
        try {
          handleFirestoreError(error, OperationType.GET, 'pedidos');
        } catch (wrapped) {
          setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    return () => unsubscribe();
  }, [authEstado, firebaseUser, userProfile]);

  // Suscripción en tiempo real a Firestore para envíos (solo admin/operador)
  useEffect(() => {
    if (
      authEstado !== 'autenticado' ||
      !firebaseUser ||
      !userProfile ||
      userProfile.rol === 'nacex' ||
      userProfile.rol === 'persona_envio'
    ) {
      setEnvios([]);
      setCargandoEnvios(false);
      return;
    }

    const esAdmin = userProfile.rol === 'admin';
    setCargandoEnvios(true);
    const q = query(collection(db, 'envios'), orderBy('id', 'desc'));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const lista = snapshot.docs.map((docSnap) => docSnap.data() as Envio);
        setEnvios(lista);
        setCargandoEnvios(false);

        // Limpieza silenciosa de campos legacy en envíos (entregaPor, personasEnvio, bultos[].entregadoANacex*)
        const pendientesBackfill = lista.filter((e) => {
          if (enviosMigradosRef.current.has(e.id)) return false;
          if (!esAdmin && e.estado === 'Entregado') return false;
          const raw = e as unknown as Record<string, unknown>;
          const tieneLegacyTop = 'entregaPor' in raw || 'personasEnvio' in raw;
          const tieneLegacyBulto = (e.bultos || []).some((b) => {
            const br = b as unknown as Record<string, unknown>;
            return (
              'entregadoANacex' in br ||
              'entregadoANacexPor' in br ||
              'entregadoANacexUid' in br ||
              'entregadoANacexEn' in br ||
              'registradoPor' in br
            );
          });
          return tieneLegacyTop || tieneLegacyBulto;
        });

        if (pendientesBackfill.length > 0) {
          pendientesBackfill.forEach((e) => enviosMigradosRef.current.add(e.id));
          void (async () => {
            try {
              for (let i = 0; i < pendientesBackfill.length; i += TAMANO_LOTE_FIRESTORE) {
                const trozo = pendientesBackfill.slice(i, i + TAMANO_LOTE_FIRESTORE);
                const batch = writeBatch(db);
                for (const e of trozo) {
                  const raw = e as unknown as Record<string, unknown>;
                  const updatePayload: Record<string, unknown> = {
                    actualizadoEn: serverTimestamp(),
                  };
                  if ('entregaPor' in raw) updatePayload.entregaPor = deleteField();
                  if ('personasEnvio' in raw) updatePayload.personasEnvio = deleteField();
                  const bultosLimpios = renumerarBultos(e.bultos || []);
                  const teniaLegacyBulto = (e.bultos || []).some((b) => {
                    const br = b as unknown as Record<string, unknown>;
                    return (
                      'entregadoANacex' in br ||
                      'entregadoANacexPor' in br ||
                      'entregadoANacexUid' in br ||
                      'entregadoANacexEn' in br ||
                      'registradoPor' in br
                    );
                  });
                  if (teniaLegacyBulto) {
                    updatePayload.bultos = bultosLimpios;
                  }
                  batch.update(doc(db, 'envios', String(e.id)), updatePayload);
                }
                await batch.commit();
              }
            } catch {
              // Se reintentará en la próxima sesión si falla temporalmente
            }
          })();
        }
      },
      (error) => {
        setCargandoEnvios(false);
        try {
          handleFirestoreError(error, OperationType.GET, 'envios');
        } catch (wrapped) {
          setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    return () => unsubscribe();
  }, [authEstado, firebaseUser, userProfile]);

  // Suscripción en tiempo real a Firestore para entregasNacex (solo admin/operador)
  useEffect(() => {
    if (
      authEstado !== 'autenticado' ||
      !firebaseUser ||
      !userProfile ||
      (userProfile.rol !== 'admin' && userProfile.rol !== 'operador')
    ) {
      setEntregasNacex([]);
      setCargandoEntregasNacex(false);
      return;
    }

    setCargandoEntregasNacex(true);
    const unsubscribe = onSnapshot(
      collection(db, 'entregasNacex'),
      (snapshot) => {
        const lista = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<EntregaNacex, 'id'>),
          id: d.id,
        }));
        setEntregasNacex(lista);
        setCargandoEntregasNacex(false);
      },
      (error) => {
        setCargandoEntregasNacex(false);
        try {
          handleFirestoreError(error, OperationType.GET, 'entregasNacex');
        } catch (wrapped) {
          setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    return () => unsubscribe();
  }, [authEstado, firebaseUser, userProfile]);

  // Suscripción en tiempo real a Firestore para configuración y tickets de envío (solo admin/operador)
  useEffect(() => {
    if (
      authEstado !== 'autenticado' ||
      !firebaseUser ||
      !userProfile ||
      (userProfile.rol !== 'admin' && userProfile.rol !== 'operador')
    ) {
      setTicketsEnvio([]);
      setConfigTicket(CONFIG_TICKET_DEFECTO);
      setTicketPreviewActivo(null);
      return;
    }

    const unsubConfig = onSnapshot(
      doc(db, 'config', 'ticket'),
      (snap) => {
        if (snap.exists()) {
          setConfigTicket(sanitizarConfigTicket(snap.data() as Partial<ConfigTicket>));
        } else {
          setConfigTicket(CONFIG_TICKET_DEFECTO);
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, 'config/ticket');
        } catch (wrapped) {
          setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    const unsubTickets = onSnapshot(
      collection(db, 'ticketsEnvio'),
      (snapshot) => {
        const lista = snapshot.docs.map((d) => d.data() as TicketEnvio);
        setTicketsEnvio(lista);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, 'ticketsEnvio');
        } catch (wrapped) {
          setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    return () => {
      unsubConfig();
      unsubTickets();
    };
  }, [authEstado, firebaseUser, userProfile]);

  // Suscripción en tiempo real a Firestore para auditoría de eliminaciones masivas (solo admin)
  useEffect(() => {
    if (
      authEstado !== 'autenticado' ||
      !firebaseUser ||
      userProfile?.rol !== 'admin'
    ) {
      setRegistroEliminaciones([]);
      setCargandoRegistroEliminaciones(false);
      return;
    }

    setCargandoRegistroEliminaciones(true);
    const q = query(collection(db, 'registroEliminaciones'), orderBy('fecha', 'desc'));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const lista = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<RegistroEliminacionEnvios, 'id'>),
          id: d.id,
        }));
        setRegistroEliminaciones(lista);
        setCargandoRegistroEliminaciones(false);
      },
      (error) => {
        setCargandoRegistroEliminaciones(false);
        try {
          handleFirestoreError(error, OperationType.GET, 'registroEliminaciones');
        } catch (wrapped) {
          setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    return () => unsubscribe();
  }, [authEstado, firebaseUser, userProfile]);

  // Reconciliación silenciosa para admin/operador:
  // 1) Si un envío salió de 'Enviado' (p.ej. entregado por Nacex) o se borró, anula sus entregasNacex Pendiente.
  // 2) Si un envío antiguo 'Enviado' tiene personas asignadas pero ningún doc entregasNacex todavía, los crea.
  useEffect(() => {
    if (
      authEstado !== 'autenticado' ||
      !userProfile ||
      (userProfile.rol !== 'admin' && userProfile.rol !== 'operador') ||
      cargandoEnvios ||
      cargandoEntregasNacex ||
      cargandoPedidos
    ) {
      return;
    }

    const enviosPorId = new Map<number, Envio>(envios.map((e) => [e.id, e]));
    const pedidosMap = new Map<number, Pedido>(pedidos.map((p) => [p.id, p]));
    const entregasPorEnvio = new Map<number, EntregaNacex[]>();
    for (const ent of entregasNacex) {
      const arr = entregasPorEnvio.get(ent.envioId) || [];
      arr.push(ent);
      entregasPorEnvio.set(ent.envioId, arr);
    }

    const opsPendientes: Array<{ tipo: 'set' | 'update'; id: string; data: Record<string, unknown> }> = [];

    for (const ent of entregasNacex) {
      if (ent.estado !== 'Pendiente' || entregasNacexAnuladasRef.current.has(ent.id)) continue;
      const env = enviosPorId.get(ent.envioId);
      if (!env || env.estado !== 'Enviado') {
        entregasNacexAnuladasRef.current.add(ent.id);
        opsPendientes.push({
          tipo: 'update',
          id: ent.id,
          data: {
            estado: 'Anulado',
            actualizadoEn: serverTimestamp(),
          },
        });
      }
    }

    for (const env of envios) {
      if (env.estado !== 'Enviado' || entregasNacexSembradasRef.current.has(env.id)) continue;
      const existentes = entregasPorEnvio.get(env.id) || [];
      if (existentes.length > 0) {
        entregasNacexSembradasRef.current.add(env.id);
        continue;
      }
      const opsSemilla = construirOperacionesSyncEntregasNacex(env, [], pedidosMap);
      entregasNacexSembradasRef.current.add(env.id);
      for (const op of opsSemilla) {
        if (op.tipo === 'set' && op.data) {
          opsPendientes.push({ tipo: 'set', id: op.id, data: op.data });
        }
      }
    }

    if (opsPendientes.length === 0) return;

    void (async () => {
      try {
        for (let i = 0; i < opsPendientes.length; i += TAMANO_LOTE_FIRESTORE) {
          const trozo = opsPendientes.slice(i, i + TAMANO_LOTE_FIRESTORE);
          const batch = writeBatch(db);
          for (const op of trozo) {
            const ref = doc(db, 'entregasNacex', op.id);
            if (op.tipo === 'set') {
              batch.set(ref, op.data);
            } else {
              batch.update(ref, op.data);
            }
          }
          await batch.commit();
        }
      } catch {
        // Reintento silencioso si falla temporalmente
      }
    })();
  }, [
    authEstado,
    userProfile,
    envios,
    entregasNacex,
    pedidos,
    cargandoEnvios,
    cargandoEntregasNacex,
    cargandoPedidos,
  ]);

  // Mantener seleccionBultos limpia respecto a cambios en pedidos en tiempo real
  useEffect(() => {
    if (pedidos.length === 0) return;
    const esAdmin = userProfile?.rol === 'admin';
    const mapaPedidos = new Map<number, Pedido>(pedidos.map((p) => [p.id, p]));

    setSeleccionBultos((prev) => {
      if (prev.length === 0) return prev;
      let cambio = false;
      const filtrados: SeleccionBultoItem[] = [];

      for (const item of prev) {
        const ped = mapaPedidos.get(item.pedidoId);
        if (!ped || (!esAdmin && ped.estado === 'Entregado')) {
          cambio = true;
          continue;
        }
        const linea = ped.lineas.find((l) => l.id === item.lineaId);
        if (!linea || linea.envioId) {
          cambio = true;
          continue;
        }
        const pos = obtenerPosicionBultoEnPedido(ped, linea.id, linea.producto);
        if (
          linea.producto !== item.producto ||
          linea.cantidad !== item.cantidad ||
          ped.referencia !== item.pedidoReferencia ||
          item.numeroBultoPedido !== pos?.numero ||
          item.totalBultosPedido !== pos?.total
        ) {
          cambio = true;
          filtrados.push({
            pedidoId: ped.id,
            pedidoReferencia: ped.referencia,
            lineaId: linea.id,
            producto: linea.producto,
            cantidad: linea.cantidad,
            ...(pos ? { numeroBultoPedido: pos.numero, totalBultosPedido: pos.total } : {}),
          });
        } else {
          filtrados.push(item);
        }
      }

      return cambio ? filtrados : prev;
    });
  }, [pedidos, userProfile]);

  // Redirección estricta según rol
  useEffect(() => {
    if (!userProfile) return;
    if (userProfile.rol === 'nacex') {
      if (vistaRaw !== 'nacex') setVistaRaw('nacex');
      return;
    }
    if (userProfile.rol === 'persona_envio') {
      if (vistaRaw !== 'persona_envio' && vistaRaw !== 'persona_entregados') {
        setVistaRaw('persona_envio');
      }
      return;
    }
    if (vistaRaw === 'nacex' && userProfile.rol !== 'admin') {
      setVistaRaw('dashboard');
      return;
    }
    if ((vistaRaw === 'usuarios' || vistaRaw === 'config_ticket') && userProfile.rol !== 'admin') {
      setVistaRaw('dashboard');
    }
  }, [vistaRaw, userProfile]);

  const vista: VistaActiva =
    userProfile?.rol === 'nacex'
      ? 'nacex'
      : userProfile?.rol === 'persona_envio'
        ? vistaRaw === 'persona_entregados'
          ? 'persona_entregados'
          : 'persona_envio'
        : vistaRaw;

  // Sincronizar clase .dark en <html> y localStorage
  useEffect(() => {
    const root = document.documentElement;
    if (tema === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(STORAGE_TEMA_KEY, tema);
    } catch {
      // Ignorar error de localStorage
    }
  }, [tema]);

  const alternarTema = useCallback(() => {
    setTema((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const agregarToast = useCallback((toast: Omit<ToastMensaje, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5200);
  }, []);

  const descartarToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Calcular calidad de datos y duplicados por email en tiempo real
  const calidad = useMemo(() => calcularAvisosCalidad(pedidos), [pedidos]);

  // Calcular lista filtrada compartida entre Listado y Exportar
  const pedidosFiltrados = useMemo(() => {
    const q = filtros.busqueda.trim().toLowerCase();

    return pedidos.filter((p) => {
      if (filtros.estado !== 'Todos' && p.estado !== filtros.estado) {
        return false;
      }

      if (filtros.pais !== 'Todos' && p.destinatario.pais !== filtros.pais) {
        return false;
      }

      if (filtros.provincia !== 'Todas') {
        const prov = obtenerProvinciaDesdeCP(p.destinatario.codigoPostal, p.destinatario.pais);
        if (prov !== filtros.provincia) return false;
      }

      if (filtros.soloConAvisos && !calidad.avisosPorPedido.has(p.id)) {
        return false;
      }

      if (q) {
        const coincideId = String(p.id).includes(q);
        const coincideRef = p.referencia.toLowerCase().includes(q);
        const nombreCompleto = `${p.destinatario.nombre} ${p.destinatario.apellidos}`.toLowerCase();
        const coincideNombre = nombreCompleto.includes(q);
        const coincideEmail = p.destinatario.email.toLowerCase().includes(q);
        const coincideCiudad = p.destinatario.ciudad.toLowerCase().includes(q);
        const coincideProducto = p.lineas.some((l) => l.producto.toLowerCase().includes(q));
        const coincideSeguimiento = (p.numeroSeguimiento || '').toLowerCase().includes(q);

        if (
          !coincideId &&
          !coincideRef &&
          !coincideNombre &&
          !coincideEmail &&
          !coincideCiudad &&
          !coincideProducto &&
          !coincideSeguimiento
        ) {
          return false;
        }
      }

      return true;
    });
  }, [pedidos, filtros, calidad.avisosPorPedido]);

  const limpiarFiltros = useCallback(() => {
    setFiltros(FILTROS_INICIALES);
  }, []);

  const abrirDetallePedido = useCallback(
    (id: number) => {
      setPedidoSeleccionadoId(id);
      setVista('detalle');
    },
    [setVista]
  );

  const abrirNuevoPedido = useCallback(() => {
    setPedidoSeleccionadoId(null);
    setVista('nuevo');
  }, [setVista]);

  const abrirDetalleEnvio = useCallback(
    (id: number) => {
      setEnvioSeleccionadoId(id);
      setVista('envios');
    },
    [setVista]
  );

  const iniciarAnadirBultosAEnvio = useCallback(
    (envioId: number) => {
      setEnvioDestinoParaAnadirId(envioId);
      setVista('pedidos');
      agregarToast({
        tipo: 'info',
        titulo: `Añadiendo bultos al envío #${envioId}`,
        descripcion: 'Expande los pedidos, marca los productos y pulsa "Añadir al envío".',
      });
    },
    [setVista, agregarToast]
  );

  const cancelarAnadirBultosAEnvio = useCallback(() => {
    setEnvioDestinoParaAnadirId(null);
  }, []);

  const toggleSeleccionLineaEnvio = useCallback(
    (pedido: Pedido, linea: LineaPedido) => {
      const esAdmin = userProfile?.rol === 'admin';
      if (!esAdmin && pedido.estado === 'Entregado') return;
      if (linea.envioId) return;

      const pos = obtenerPosicionBultoEnPedido(pedido, linea.id, linea.producto);
      setSeleccionBultos((prev) => {
        const existe = prev.some(
          (item) => item.pedidoId === pedido.id && item.lineaId === linea.id
        );
        if (existe) {
          return prev.filter(
            (item) => !(item.pedidoId === pedido.id && item.lineaId === linea.id)
          );
        }
        return [
          ...prev,
          {
            pedidoId: pedido.id,
            pedidoReferencia: pedido.referencia,
            lineaId: linea.id,
            producto: linea.producto,
            cantidad: linea.cantidad,
            ...(pos ? { numeroBultoPedido: pos.numero, totalBultosPedido: pos.total } : {}),
          },
        ];
      });
    },
    [userProfile]
  );

  const toggleSeleccionarTodosProductosPedido = useCallback(
    (pedido: Pedido) => {
      const esAdmin = userProfile?.rol === 'admin';
      if (!esAdmin && pedido.estado === 'Entregado') return;

      const lineasElegibles = pedido.lineas.filter((l) => !l.envioId && l.producto.trim() !== '');
      if (lineasElegibles.length === 0) return;

      setSeleccionBultos((prev) => {
        const clavesSeleccionadas = new Set(
          prev.filter((i) => i.pedidoId === pedido.id).map((i) => i.lineaId)
        );
        const todasMarcadas = lineasElegibles.every((l) => clavesSeleccionadas.has(l.id));

        if (todasMarcadas) {
          return prev.filter((i) => i.pedidoId !== pedido.id);
        }

        const nuevas: SeleccionBultoItem[] = [];
        for (const l of lineasElegibles) {
          if (!clavesSeleccionadas.has(l.id)) {
            const pos = obtenerPosicionBultoEnPedido(pedido, l.id, l.producto);
            nuevas.push({
              pedidoId: pedido.id,
              pedidoReferencia: pedido.referencia,
              lineaId: l.id,
              producto: l.producto,
              cantidad: l.cantidad,
              ...(pos ? { numeroBultoPedido: pos.numero, totalBultosPedido: pos.total } : {}),
            });
          }
        }
        return [...prev, ...nuevas];
      });
    },
    [userProfile]
  );

  const quitarDeSeleccionEnvio = useCallback((pedidoId: number, lineaId: string) => {
    setSeleccionBultos((prev) =>
      prev.filter((item) => !(item.pedidoId === pedidoId && item.lineaId === lineaId))
    );
  }, []);

  const limpiarSeleccionEnvio = useCallback(() => {
    setSeleccionBultos([]);
  }, []);

  const abrirHistorialCliente = useCallback((email: string) => {
    setHistorialClienteEmail(email.trim().toLowerCase());
  }, []);

  const cerrarHistorialCliente = useCallback(() => {
    setHistorialClienteEmail(null);
  }, []);

  const ticketsPorEnvioId = useMemo(() => {
    const mapa = new Map<number, TicketEnvio>();
    for (const t of ticketsEnvio) {
      mapa.set(t.envioId, t);
    }
    return mapa;
  }, [ticketsEnvio]);

  const abrirVistaPreviaTicket = useCallback(
    (ticket: TicketEnvio | DatosRenderTicket, esProvisional: boolean = false) => {
      setTicketPreviewActivo({ ticket, esProvisional });
    },
    []
  );

  const cerrarVistaPreviaTicket = useCallback(() => {
    setTicketPreviewActivo(null);
  }, []);

  // --- ENVÍOS: Crear desde selección global (runTransaction) ---
  const crearEnvioDesdeSeleccion = useCallback(
    async (params: ParamsCrearEnvio): Promise<{ envioId: number; ticket?: TicketEnvio }> => {
      const uid = auth.currentUser?.uid || userProfile?.uid;
      if (
        !uid ||
        !userProfile ||
        userProfile.rol === 'nacex' ||
        userProfile.rol === 'persona_envio'
      ) {
        throw new Error('No tienes permisos para crear envíos.');
      }
      if (params.items.length === 0) {
        throw new Error('Debes seleccionar al menos un bulto para generar el envío.');
      }
      if (params.items.length > 100) {
        throw new Error('Un envío puede incluir como máximo 100 bultos.');
      }

      const esAdmin = userProfile.rol === 'admin';
      const nombreUsuario = (userProfile.nombre || userProfile.usuario || 'Usuario')
        .trim()
        .slice(0, 120);
      const maxIdEnMemoria = envios.reduce((max, e) => Math.max(max, e.id), 0);

      const itemsPorPedido = new Map<number, SeleccionBultoItem[]>();
      for (const item of params.items) {
        const lista = itemsPorPedido.get(item.pedidoId) || [];
        lista.push(item);
        itemsPorPedido.set(item.pedidoId, lista);
      }
      const pedidoIdsUnicos = Array.from(itemsPorPedido.keys());

      const estadoInicial: EstadoEnvio = params.estado || 'Enviado';
      const esEntregaDirecta = estadoInicial === 'Entregado';

      const solicitudTicket = params.ticket;
      if (solicitudTicket) {
        if (!solicitudTicket.lineas || solicitudTicket.lineas.length === 0) {
          throw new Error('El ticket debe incluir al menos una línea.');
        }
        if (solicitudTicket.lineas.length > MAX_LINEAS_TICKET) {
          throw new Error(`El ticket admite como máximo ${MAX_LINEAS_TICKET} líneas.`);
        }
      }

      try {
        const enviosExistentesRelacionadosIds =
          await buscarEnvioIdsParaPedidos(pedidoIdsUnicos);
        const entregasNacexPreOtros =
          enviosExistentesRelacionadosIds.length > 0
            ? await prebuscarEntregasNacexPorEnvios(enviosExistentesRelacionadosIds).catch(
                () => [] as EntregaNacex[]
              )
            : [];

        const {
          nuevoId,
          totalBultos,
          notaIncompleta,
          pedidosCompletados,
          ticketCreado,
        } = await runTransaction(db, async (transaction) => {
          const ahoraTs = Timestamp.now();
          const contadorRef = doc(db, 'config', 'contadorEnvios');
          const configTicketRef = doc(db, 'config', 'ticket');
          const contadorTicketsRef = doc(db, 'config', 'contadorTickets');
          const pedidoRefs = pedidoIdsUnicos.map((pid) => doc(db, 'pedidos', String(pid)));
          const otrosEnvioRefs = enviosExistentesRelacionadosIds.map((eid) =>
            doc(db, 'envios', String(eid))
          );

          const [
            contadorSnap,
            pedidoSnaps,
            otrosEnvioSnaps,
            configTicketSnap,
            contadorTicketsSnap,
          ] = await Promise.all([
            transaction.get(contadorRef),
            Promise.all(pedidoRefs.map((ref) => transaction.get(ref))),
            Promise.all(otrosEnvioRefs.map((ref) => transaction.get(ref))),
            solicitudTicket ? transaction.get(configTicketRef) : Promise.resolve(null),
            solicitudTicket ? transaction.get(contadorTicketsRef) : Promise.resolve(null),
          ]);

          const ultimoIdContador = contadorSnap.exists()
            ? Number((contadorSnap.data() as { ultimoId?: number }).ultimoId || 0)
            : 0;
          const nuevoIdGenerado = Math.max(ultimoIdContador, maxIdEnMemoria) + 1;

          const pedidosMap = new Map<number, Pedido>();
          for (let i = 0; i < pedidoIdsUnicos.length; i++) {
            const snap = pedidoSnaps[i];
            const pid = pedidoIdsUnicos[i];
            if (!snap.exists()) {
              throw new Error(`El pedido #${pid} ya no existe en Firestore.`);
            }
            const pedData = snap.data() as Pedido;
            if (!esAdmin && pedData.estado === 'Entregado') {
              throw new Error(
                `El pedido #${pid} está en estado Entregado y un operador no puede modificarlo.`
              );
            }
            pedidosMap.set(pid, pedData);
          }

          const otrosEnviosExistentes: Envio[] = otrosEnvioSnaps
            .filter((s) => s.exists())
            .map((s) => s.data() as Envio);

          // Leer pedidos adicionales referenciados por otros envíos compartidos antes de escribir
          const extraPedidoIds = Array.from(
            new Set(
              otrosEnviosExistentes
                .flatMap((e) => (e.bultos || []).map((b) => b.pedidoId))
                .filter((pid) => pid > 0 && !pedidosMap.has(pid))
            )
          );
          const extraPedidosMap = new Map<number, Pedido>();
          if (extraPedidoIds.length > 0) {
            const extraSnaps = await Promise.all(
              extraPedidoIds.map((pid) => transaction.get(doc(db, 'pedidos', String(pid))))
            );
            for (let i = 0; i < extraPedidoIds.length; i++) {
              if (extraSnaps[i].exists()) {
                extraPedidosMap.set(extraPedidoIds[i], extraSnaps[i].data() as Pedido);
              }
            }
          }

          const bultosCreados: BultoEnvio[] = [];
          const lineasActualizadasPorPedido = new Map<number, LineaPedido[]>();

          for (const pid of pedidoIdsUnicos) {
            const ped = pedidosMap.get(pid)!;
            lineasActualizadasPorPedido.set(
              pid,
              normalizarNumeracionLineasPedido((ped.lineas || []).map((l) => ({ ...l })))
            );
          }

          for (let idx = 0; idx < params.items.length; idx++) {
            const item = params.items[idx];
            const ped = pedidosMap.get(item.pedidoId)!;
            const lineasPed = lineasActualizadasPorPedido.get(item.pedidoId)!;
            const lineaTarget = lineasPed.find((l) => l.id === item.lineaId);

            if (!lineaTarget) {
              throw new Error(
                `El producto "${item.producto}" del pedido #${item.pedidoId} ya no existe.`
              );
            }
            if (lineaTarget.envioId) {
              throw new Error(
                `El producto "${lineaTarget.producto}" del pedido #${item.pedidoId} ya pertenece al envío #${lineaTarget.envioId}.`
              );
            }

            lineaTarget.envioId = nuevoIdGenerado;
            if (esEntregaDirecta) {
              lineaTarget.entregado = true;
              lineaTarget.entregadoEn = ahoraTs;
            }
            bultosCreados.push(
              sanitizarBultoEnvio(
                {
                  numeroBulto: idx + 1,
                  pedidoId: ped.id,
                  pedidoReferencia: ped.referencia,
                  producto: lineaTarget.producto,
                  cantidad: lineaTarget.cantidad,
                  lineaId: lineaTarget.id,
                  numeroBultoPedido: lineaTarget.numeroBultoPedido,
                  totalBultosPedido: lineasPed.length,
                  ...(tieneImportePropioBulto(item) ? { importe: item.importe } : {}),
                  ...(item.personaEnvio && item.personaEnvio.trim()
                    ? { personaEnvio: item.personaEnvio.trim() }
                    : {}),
                  ...(esEntregaDirecta
                    ? { entregado: true, entregadoEn: ahoraTs }
                    : {}),
                },
                idx + 1
              )
            );
          }

          const pedidosMapFinal = new Map<number, Pedido>(extraPedidosMap);
          for (const pid of pedidoIdsUnicos) {
            const ped = pedidosMap.get(pid)!;
            pedidosMapFinal.set(pid, {
              ...ped,
              lineas: lineasActualizadasPorPedido.get(pid)!,
            });
          }

          const cfgTicketTx =
            configTicketSnap && configTicketSnap.exists()
              ? sanitizarConfigTicket(configTicketSnap.data() as Partial<ConfigTicket>)
              : CONFIG_TICKET_DEFECTO;

          const preciosConIgiTx =
            solicitudTicket && typeof solicitudTicket.preciosConIgi === 'boolean'
              ? solicitudTicket.preciosConIgi
              : cfgTicketTx.preciosConIgi;

          const calculoTicketTx = solicitudTicket
            ? calcularTotalesTicket(
                solicitudTicket.lineas,
                preciosConIgiTx,
                cfgTicketTx.reglaRedondeo
              )
            : null;

          const fechaFinal = (params.fecha || obtenerFechaLocalHoy()).trim().slice(0, 20);
          const refFinal = sanitizarReferenciaEnvio(
            params.referencia,
            fechaFinal,
            nuevoIdGenerado
          );
          const calcularDesdeBultos = Boolean(
            params.calcularImporteDesdeBultos &&
              !(solicitudTicket && solicitudTicket.usarTotalComoImporteEnvio)
          );
          const importeSeguro =
            solicitudTicket && solicitudTicket.usarTotalComoImporteEnvio && calculoTicketTx
              ? redondearImporte(centimosAEuros(calculoTicketTx.totalCent))
              : calcularDesdeBultos
                ? calcularSumaBultosEnvio(bultosCreados)
                : redondearImporte(Number(params.importe) || 0);

          const resumenNuevo = construirResumenYEnriquecerEnvio(
            { id: nuevoIdGenerado, bultos: bultosCreados },
            pedidosMapFinal
          );

          const notaIncompletaEntrega = esEntregaDirecta
            ? construirNotaEntregaIncompleta({ resumenPedidos: resumenNuevo.resumenPedidos })
            : undefined;

          const personaEnvioGeneral = String(params.personaEnvio || '').trim().slice(0, 120);

          const envioDocData: Envio = {
            id: nuevoIdGenerado,
            referencia: refFinal,
            fecha: fechaFinal,
            importe: importeSeguro,
            personaEnvio: personaEnvioGeneral,
            estado: estadoInicial,
            bultos: resumenNuevo.bultos,
            resumenPedidos: resumenNuevo.resumenPedidos,
            calcularImporteDesdeBultos: calcularDesdeBultos,
            historialEstados: [
              {
                estado: estadoInicial,
                fecha: ahoraTs,
                usuario: nombreUsuario,
                ...(notaIncompletaEntrega ? { nota: notaIncompletaEntrega } : {}),
              },
            ],
            creadoPor: uid,
            creadoEn: serverTimestamp(),
            actualizadoEn: serverTimestamp(),
          };

          const otrosEnviosActualizados: Envio[] = [];
          for (const otroEnvio of otrosEnviosExistentes) {
            if (!esAdmin && otroEnvio.estado === 'Entregado') continue;
            const resOtro = construirResumenYEnriquecerEnvio(otroEnvio, pedidosMapFinal);
            if (
              !sonBultosIguales(otroEnvio.bultos, resOtro.bultos) ||
              !sonResumenesIguales(otroEnvio.resumenPedidos, resOtro.resumenPedidos)
            ) {
              otrosEnviosActualizados.push({
                ...otroEnvio,
                bultos: resOtro.bultos,
                resumenPedidos: resOtro.resumenPedidos,
              });
            }
          }

          const snapshotsEntregasNacex = new Map<string, EntregaNacex>();
          const entregaIdsOtros = recolectarIdsEntregasNacexParaLectura(
            otrosEnviosActualizados,
            entregasNacexPreOtros,
            pedidosMapFinal
          );
          if (entregaIdsOtros.length > 0) {
            const entregaSnaps = await Promise.all(
              entregaIdsOtros.map((id) => transaction.get(doc(db, 'entregasNacex', id)))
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

          const enviosParaRecalculo: Envio[] = [
            ...otrosEnviosExistentes,
            envioDocData,
          ];

          transaction.set(contadorRef, {
            ultimoId: nuevoIdGenerado,
            actualizadoEn: serverTimestamp(),
          });

          transaction.set(doc(db, 'envios', String(nuevoIdGenerado)), envioDocData);

          for (const otroEnvioAct of otrosEnviosActualizados) {
            transaction.update(doc(db, 'envios', String(otroEnvioAct.id)), {
              bultos: otroEnvioAct.bultos,
              resumenPedidos: otroEnvioAct.resumenPedidos,
              actualizadoEn: serverTimestamp(),
            });
          }

          const pedidosCompletadosTx: number[] = [];
          for (const pid of pedidoIdsUnicos) {
            const ped = pedidosMapFinal.get(pid)!;
            const lineasPedFinal = lineasActualizadasPorPedido.get(pid)!;
            const recalc = prepararActualizacionImputacionesPedido(ped, enviosParaRecalculo);
            const todasEntregadas =
              esEntregaDirecta &&
              lineasPedFinal.length > 0 &&
              lineasPedFinal.every((l) => l.entregado === true);

            if (todasEntregadas && ped.estado !== 'Entregado') {
              const historialPedido = [
                ...(ped.historialEstados || []).slice(-49),
                {
                  estado: 'Entregado' as EstadoPedido,
                  fecha: ahoraTs,
                  usuario: nombreUsuario,
                  nota: `Entrega completa vía envío #${nuevoIdGenerado}`,
                },
              ];
              transaction.update(doc(db, 'pedidos', String(pid)), {
                estado: 'Entregado',
                historialEstados: historialPedido,
                lineas: lineasPedFinal,
                imputacionesEnvio: recalc.imputacionesEnvio,
                importeTotal: recalc.importeTotal,
                personaEnvio: recalc.personaEnvio,
                actualizadoEn: serverTimestamp(),
              });
              pedidosCompletadosTx.push(pid);
            } else {
              transaction.update(doc(db, 'pedidos', String(pid)), {
                lineas: lineasPedFinal,
                imputacionesEnvio: recalc.imputacionesEnvio,
                importeTotal: recalc.importeTotal,
                personaEnvio: recalc.personaEnvio,
                actualizadoEn: serverTimestamp(),
              });
            }
          }

          aplicarSyncEntregasNacexEnTx(
            transaction,
            envioDocData,
            new Map<string, EntregaNacex>(),
            pedidosMapFinal
          );
          for (const otroEnvioAct of otrosEnviosActualizados) {
            aplicarSyncEntregasNacexEnTx(
              transaction,
              otroEnvioAct,
              snapshotsEntregasNacex,
              pedidosMapFinal
            );
          }

          let ticketParaRetorno: TicketEnvio | undefined;
          if (solicitudTicket && calculoTicketTx) {
            const { anio } = formatearFechaHoraAndorra(ahoraTs);
            const serieTicket = sanitizarSerieTicket(cfgTicketTx.serie);
            const claveContador = `${anio}-${serieTicket}`;
            const contadorTicketsExistente =
              contadorTicketsSnap && contadorTicketsSnap.exists()
                ? (contadorTicketsSnap.data() as Record<string, unknown>)
                : null;
            const anteriorCorrelativo =
              contadorTicketsExistente &&
              typeof contadorTicketsExistente[claveContador] === 'number'
                ? Math.trunc(Number(contadorTicketsExistente[claveContador]))
                : 0;
            const correlativoTicket = anteriorCorrelativo + 1;
            const numeroTicket = `${anio}-${serieTicket}-${correlativoTicket}`;

            if (!contadorTicketsExistente) {
              transaction.set(contadorTicketsRef, {
                ultimaClave: claveContador,
                [claveContador]: correlativoTicket,
                actualizadoEn: serverTimestamp(),
              });
            } else {
              transaction.update(contadorTicketsRef, {
                ultimaClave: claveContador,
                [claveContador]: correlativoTicket,
                actualizadoEn: serverTimestamp(),
              });
            }

            const ticketFirestorePayload = {
              envioId: nuevoIdGenerado,
              envioReferencia: refFinal,
              numero: numeroTicket,
              serie: serieTicket,
              anio,
              correlativo: correlativoTicket,
              fecha: serverTimestamp(),
              lineas: calculoTicketTx.lineas,
              formaPago: sanitizarFormaPagoTicket(solicitudTicket.formaPago),
              anchoPapel: sanitizarAnchoPapel(solicitudTicket.anchoPapel),
              preciosConIgi: calculoTicketTx.preciosConIgi,
              reglaRedondeo: calculoTicketTx.reglaRedondeo,
              baseTotalCent: calculoTicketTx.baseTotalCent,
              igiTotalCent: calculoTicketTx.igiTotalCent,
              totalAntesRedondeoCent: calculoTicketTx.totalAntesRedondeoCent,
              redondeoCent: calculoTicketTx.redondeoCent,
              totalCent: calculoTicketTx.totalCent,
              desgloseIgi: calculoTicketTx.desgloseIgi,
              atendidoPor: nombreUsuario,
              creadoPor: uid,
              creadoEn: serverTimestamp(),
              actualizadoEn: serverTimestamp(),
              impresiones: [],
            };

            transaction.set(
              doc(db, 'ticketsEnvio', String(nuevoIdGenerado)),
              ticketFirestorePayload
            );

            ticketParaRetorno = {
              ...ticketFirestorePayload,
              fecha: ahoraTs,
              creadoEn: ahoraTs,
              actualizadoEn: ahoraTs,
            };
          }

          return {
            nuevoId: nuevoIdGenerado,
            totalBultos: resumenNuevo.bultos.length,
            notaIncompleta: notaIncompletaEntrega,
            pedidosCompletados: pedidosCompletadosTx,
            ticketCreado: ticketParaRetorno,
          };
        });

        setSeleccionBultos([]);
        setEnvioDestinoParaAnadirId(null);

        if (esEntregaDirecta) {
          agregarToast({
            tipo: notaIncompleta ? 'aviso' : 'exito',
            titulo: `Envío #${nuevoId} creado y marcado como entregado`,
            descripcion: notaIncompleta
              ? notaIncompleta
              : pedidosCompletados.length > 0
                ? `Pedidos completados: ${pedidosCompletados.map((pid) => `#${pid}`).join(', ')}`
                : `${totalBultos} ${
                    totalBultos === 1 ? 'bulto marcado' : 'bultos marcados'
                  } como entregados`,
            accionTexto: 'Ver envío',
            onAccion: () => abrirDetalleEnvio(nuevoId),
          });
        } else {
          agregarToast({
            tipo: 'exito',
            titulo: `Envío #${nuevoId} creado con ${totalBultos} ${
              totalBultos === 1 ? 'bulto' : 'bultos'
            }`,
            accionTexto: 'Ver envío',
            onAccion: () => abrirDetalleEnvio(nuevoId),
          });
        }

        return { envioId: nuevoId, ticket: ticketCreado };
      } catch (error) {
        const mensaje =
          error instanceof Error && error.message
            ? error.message
            : 'No se pudo generar el envío.';
        agregarToast({
          tipo: 'error',
          titulo: 'Error al generar envío',
          descripcion: mensaje,
        });
        throw new Error(mensaje);
      }
    },
    [userProfile, envios, agregarToast, abrirDetalleEnvio]
  );

  // --- TICKETS: Crear ticket para un envío existente ---
  const crearTicketParaEnvioExistente = useCallback(
    async (envioId: number, solicitud: SolicitudCrearTicket): Promise<TicketEnvio> => {
      const uid = auth.currentUser?.uid || userProfile?.uid;
      if (
        !uid ||
        !userProfile ||
        userProfile.rol === 'nacex' ||
        userProfile.rol === 'persona_envio'
      ) {
        throw new Error('No tienes permisos para generar tickets.');
      }
      if (!solicitud.lineas || solicitud.lineas.length === 0) {
        throw new Error('El ticket debe incluir al menos una línea.');
      }
      if (solicitud.lineas.length > MAX_LINEAS_TICKET) {
        throw new Error(`El ticket admite como máximo ${MAX_LINEAS_TICKET} líneas.`);
      }

      const nombreUsuario = (userProfile.nombre || userProfile.usuario || 'Usuario')
        .trim()
        .slice(0, 120);

      try {
        const ticketCreado = await runTransaction(db, async (transaction) => {
          const ahoraTs = Timestamp.now();
          const envioRef = doc(db, 'envios', String(envioId));
          const ticketRef = doc(db, 'ticketsEnvio', String(envioId));
          const configTicketRef = doc(db, 'config', 'ticket');
          const contadorTicketsRef = doc(db, 'config', 'contadorTickets');

          const [envioSnap, ticketSnap, configTicketSnap, contadorTicketsSnap] =
            await Promise.all([
              transaction.get(envioRef),
              transaction.get(ticketRef),
              transaction.get(configTicketRef),
              transaction.get(contadorTicketsRef),
            ]);

          if (!envioSnap.exists()) {
            throw new Error(`El envío #${envioId} no existe.`);
          }
          if (ticketSnap.exists()) {
            throw new Error(`El envío #${envioId} ya tiene un ticket generado.`);
          }

          const envio = envioSnap.data() as Envio;
          const cfgTicketTx = configTicketSnap.exists()
            ? sanitizarConfigTicket(configTicketSnap.data() as Partial<ConfigTicket>)
            : CONFIG_TICKET_DEFECTO;

          const preciosConIgiTx =
            typeof solicitud.preciosConIgi === 'boolean'
              ? solicitud.preciosConIgi
              : cfgTicketTx.preciosConIgi;

          const calculo = calcularTotalesTicket(
            solicitud.lineas,
            preciosConIgiTx,
            cfgTicketTx.reglaRedondeo
          );
          const { anio } = formatearFechaHoraAndorra(ahoraTs);
          const serie = sanitizarSerieTicket(cfgTicketTx.serie);
          const claveContador = `${anio}-${serie}`;
          const contadorExistente = contadorTicketsSnap.exists()
            ? (contadorTicketsSnap.data() as Record<string, unknown>)
            : null;
          const anteriorCorrelativo =
            contadorExistente && typeof contadorExistente[claveContador] === 'number'
              ? Math.trunc(Number(contadorExistente[claveContador]))
              : 0;
          const correlativo = anteriorCorrelativo + 1;
          const numero = `${anio}-${serie}-${correlativo}`;

          if (!contadorExistente) {
            transaction.set(contadorTicketsRef, {
              ultimaClave: claveContador,
              [claveContador]: correlativo,
              actualizadoEn: serverTimestamp(),
            });
          } else {
            transaction.update(contadorTicketsRef, {
              ultimaClave: claveContador,
              [claveContador]: correlativo,
              actualizadoEn: serverTimestamp(),
            });
          }

          const payloadFirestore = {
            envioId: envio.id,
            envioReferencia: envio.referencia,
            numero,
            serie,
            anio,
            correlativo,
            fecha: serverTimestamp(),
            lineas: calculo.lineas,
            formaPago: sanitizarFormaPagoTicket(solicitud.formaPago),
            anchoPapel: sanitizarAnchoPapel(solicitud.anchoPapel),
            preciosConIgi: calculo.preciosConIgi,
            reglaRedondeo: calculo.reglaRedondeo,
            baseTotalCent: calculo.baseTotalCent,
            igiTotalCent: calculo.igiTotalCent,
            totalAntesRedondeoCent: calculo.totalAntesRedondeoCent,
            redondeoCent: calculo.redondeoCent,
            totalCent: calculo.totalCent,
            desgloseIgi: calculo.desgloseIgi,
            atendidoPor: nombreUsuario,
            creadoPor: uid,
            creadoEn: serverTimestamp(),
            actualizadoEn: serverTimestamp(),
            impresiones: [],
          };

          transaction.set(ticketRef, payloadFirestore);

          return {
            ...payloadFirestore,
            fecha: ahoraTs,
            creadoEn: ahoraTs,
            actualizadoEn: ahoraTs,
          } as TicketEnvio;
        });

        agregarToast({
          tipo: 'exito',
          titulo: `Ticket ${ticketCreado.numero} generado`,
          descripcion: `Envío #${envioId}`,
        });
        return ticketCreado;
      } catch (error) {
        const mensaje =
          error instanceof Error && error.message
            ? error.message
            : 'No se pudo generar el ticket del envío.';
        agregarToast({
          tipo: 'error',
          titulo: 'Error al generar ticket',
          descripcion: mensaje,
        });
        throw new Error(mensaje);
      }
    },
    [userProfile, agregarToast]
  );

  // --- TICKETS: Actualizar líneas / forma de pago / ancho papel ---
  const actualizarTicketEnvio = useCallback(
    async (
      envioId: number,
      payload: {
        lineas: LineaTicketEntrada[];
        formaPago: FormaPagoTicket;
        anchoPapel: AnchoPapelTicket;
        preciosConIgi?: boolean;
      }
    ): Promise<TicketEnvio> => {
      if (
        !userProfile ||
        userProfile.rol === 'nacex' ||
        userProfile.rol === 'persona_envio'
      ) {
        throw new Error('No tienes permisos para editar tickets.');
      }
      if (!payload.lineas || payload.lineas.length === 0) {
        throw new Error('El ticket debe incluir al menos una línea.');
      }
      if (payload.lineas.length > MAX_LINEAS_TICKET) {
        throw new Error(`El ticket admite como máximo ${MAX_LINEAS_TICKET} líneas.`);
      }

      const nombreUsuario = (userProfile.nombre || userProfile.usuario || 'Usuario')
        .trim()
        .slice(0, 120);

      try {
        const actualizado = await runTransaction(db, async (transaction) => {
          const ticketRef = doc(db, 'ticketsEnvio', String(envioId));
          const configTicketRef = doc(db, 'config', 'ticket');

          const [ticketSnap, configSnap] = await Promise.all([
            transaction.get(ticketRef),
            transaction.get(configTicketRef),
          ]);

          if (!ticketSnap.exists()) {
            throw new Error(`No existe ningún ticket para el envío #${envioId}.`);
          }

          const existente = ticketSnap.data() as TicketEnvio;
          const cfg = configSnap.exists()
            ? sanitizarConfigTicket(configSnap.data() as Partial<ConfigTicket>)
            : CONFIG_TICKET_DEFECTO;

          const preciosConIgiUsado =
            typeof payload.preciosConIgi === 'boolean'
              ? payload.preciosConIgi
              : typeof existente.preciosConIgi === 'boolean'
                ? existente.preciosConIgi
                : cfg.preciosConIgi;

          const calculo = calcularTotalesTicket(
            payload.lineas,
            preciosConIgiUsado,
            cfg.reglaRedondeo
          );
          const formaPago = sanitizarFormaPagoTicket(payload.formaPago);
          const anchoPapel = sanitizarAnchoPapel(payload.anchoPapel);

          transaction.update(ticketRef, {
            lineas: calculo.lineas,
            formaPago,
            anchoPapel,
            preciosConIgi: calculo.preciosConIgi,
            reglaRedondeo: calculo.reglaRedondeo,
            baseTotalCent: calculo.baseTotalCent,
            igiTotalCent: calculo.igiTotalCent,
            totalAntesRedondeoCent: calculo.totalAntesRedondeoCent,
            redondeoCent: calculo.redondeoCent,
            totalCent: calculo.totalCent,
            desgloseIgi: calculo.desgloseIgi,
            atendidoPor: nombreUsuario,
            actualizadoEn: serverTimestamp(),
          });

          return {
            ...existente,
            lineas: calculo.lineas,
            formaPago,
            anchoPapel,
            preciosConIgi: calculo.preciosConIgi,
            reglaRedondeo: calculo.reglaRedondeo,
            baseTotalCent: calculo.baseTotalCent,
            igiTotalCent: calculo.igiTotalCent,
            totalAntesRedondeoCent: calculo.totalAntesRedondeoCent,
            redondeoCent: calculo.redondeoCent,
            totalCent: calculo.totalCent,
            desgloseIgi: calculo.desgloseIgi,
            atendidoPor: nombreUsuario,
            actualizadoEn: Timestamp.now(),
          } as TicketEnvio;
        });

        agregarToast({
          tipo: 'exito',
          titulo: `Ticket ${actualizado.numero} actualizado`,
        });
        return actualizado;
      } catch (error) {
        const mensaje =
          error instanceof Error && error.message
            ? error.message
            : 'No se pudo actualizar el ticket.';
        agregarToast({
          tipo: 'error',
          titulo: 'Error al guardar ticket',
          descripcion: mensaje,
        });
        throw new Error(mensaje);
      }
    },
    [userProfile, agregarToast]
  );

  // --- TICKETS: Registrar impresión en historial ---
  const registrarImpresionTicket = useCallback(
    async (envioId: number, anchoPapel: AnchoPapelTicket, copia: boolean) => {
      if (
        !userProfile ||
        userProfile.rol === 'nacex' ||
        userProfile.rol === 'persona_envio'
      ) {
        return;
      }

      const nombreUsuario = (userProfile.nombre || userProfile.usuario || 'Usuario')
        .trim()
        .slice(0, 120);

      try {
        await runTransaction(db, async (transaction) => {
          const ticketRef = doc(db, 'ticketsEnvio', String(envioId));
          const ticketSnap = await transaction.get(ticketRef);
          if (!ticketSnap.exists()) return;

          const existente = ticketSnap.data() as TicketEnvio;
          const impresionesPrevias: RegistroImpresionTicket[] = Array.isArray(existente.impresiones)
            ? existente.impresiones
            : [];
          const nuevaEntrada: RegistroImpresionTicket = {
            fecha: Timestamp.now(),
            usuario: nombreUsuario,
            anchoPapel: sanitizarAnchoPapel(anchoPapel),
            copia: Boolean(copia),
          };
          const impresionesFinales = [...impresionesPrevias, nuevaEntrada].slice(
            -MAX_IMPRESIONES_TICKET
          );

          const necesitaBackfill =
            typeof existente.preciosConIgi !== 'boolean' ||
            typeof existente.reglaRedondeo !== 'string' ||
            typeof existente.baseTotalCent !== 'number' ||
            typeof existente.igiTotalCent !== 'number' ||
            typeof existente.totalAntesRedondeoCent !== 'number' ||
            typeof existente.redondeoCent !== 'number' ||
            !Array.isArray(existente.desgloseIgi) ||
            existente.desgloseIgi.some((d) => typeof d.tipoIgi !== 'number');

          if (necesitaBackfill) {
            const calculoLegacy = calcularTotalesTicket(
              existente.lineas || [],
              typeof existente.preciosConIgi === 'boolean' ? existente.preciosConIgi : true,
              existente.reglaRedondeo ?? 'ninguno'
            );
            transaction.update(ticketRef, {
              preciosConIgi: calculoLegacy.preciosConIgi,
              reglaRedondeo: calculoLegacy.reglaRedondeo,
              baseTotalCent: calculoLegacy.baseTotalCent,
              igiTotalCent: calculoLegacy.igiTotalCent,
              totalAntesRedondeoCent: calculoLegacy.totalAntesRedondeoCent,
              redondeoCent: calculoLegacy.redondeoCent,
              totalCent: calculoLegacy.totalCent,
              desgloseIgi: calculoLegacy.desgloseIgi,
              impresiones: impresionesFinales,
              actualizadoEn: serverTimestamp(),
            });
          } else {
            transaction.update(ticketRef, {
              impresiones: impresionesFinales,
              actualizadoEn: serverTimestamp(),
            });
          }
        });
      } catch (error) {
        console.error('No se pudo registrar el historial de impresión del ticket:', error);
      }
    },
    [userProfile]
  );

  // --- TICKETS: Guardar configuración global del ticket (solo admin) ---
  const guardarConfigTicket = useCallback(
    async (configNueva: ConfigTicket) => {
      const uid = auth.currentUser?.uid || userProfile?.uid;
      if (!uid || userProfile?.rol !== 'admin') {
        throw new Error('Solo un administrador puede guardar la configuración del ticket.');
      }

      const limpia = sanitizarConfigTicket(configNueva);
      if (limpia.logoDataUrl.length > MAX_LOGO_CHARS_FIRESTORE) {
        throw new Error('El logotipo procesado supera el límite permitido en Firestore.');
      }

      try {
        await setDoc(doc(db, 'config', 'ticket'), {
          ...limpia,
          actualizadoEn: serverTimestamp(),
          actualizadoPor: uid,
        });
        agregarToast({
          tipo: 'exito',
          titulo: 'Configuración del ticket guardada',
        });
      } catch (error) {
        const mensaje =
          error instanceof Error && error.message
            ? error.message
            : 'No se pudo guardar la configuración del ticket.';
        agregarToast({
          tipo: 'error',
          titulo: 'Error al guardar configuración',
          descripcion: mensaje,
        });
        throw new Error(mensaje);
      }
    },
    [userProfile, agregarToast]
  );

  // --- ENVÍOS: Añadir más bultos a un envío existente ---
  const anadirBultosAEnvio = useCallback(
    async (envioId: number, items: SeleccionBultoItem[]) => {
      if (
        !userProfile ||
        userProfile.rol === 'nacex' ||
        userProfile.rol === 'persona_envio'
      ) {
        throw new Error('No tienes permisos para modificar envíos.');
      }
      if (items.length === 0) {
        throw new Error('Selecciona al menos un producto para añadir.');
      }

      const esAdmin = userProfile.rol === 'admin';
      const envioEnMemoria = envios.find((e) => e.id === envioId);
      const pedidoIdsDesdeItems = items.map((i) => i.pedidoId);
      const pedidoIdsDesdeEnvio = (envioEnMemoria?.bultos || []).map((b) => b.pedidoId);
      const todosPedidoIdsPre = Array.from(
        new Set([...pedidoIdsDesdeItems, ...pedidoIdsDesdeEnvio])
      );

      try {
        const candidatosEnvioIds = await buscarEnvioIdsParaPedidos(todosPedidoIdsPre);
        const entregasNacexPre = await prebuscarEntregasNacexPorEnvios([
          envioId,
          ...candidatosEnvioIds,
        ]).catch(() => [] as EntregaNacex[]);

        const agregados = await runTransaction(db, async (transaction) => {
          const envioRef = doc(db, 'envios', String(envioId));
          const envioSnapInicial = await transaction.get(envioRef);

          if (!envioSnapInicial.exists()) {
            throw new Error(`El envío #${envioId} ya no existe.`);
          }
          const envioActual = envioSnapInicial.data() as Envio;
          if (!esAdmin && envioActual.estado === 'Entregado') {
            throw new Error(
              'Los operadores no pueden modificar un envío que ya está Entregado.'
            );
          }
          if ((envioActual.bultos?.length || 0) + items.length > 100) {
            throw new Error('Un envío no puede superar los 100 bultos.');
          }

          const pedidoIdsNuevos = Array.from(new Set(items.map((i) => i.pedidoId)));
          const pedidoIdsTodos = Array.from(
            new Set([
              ...pedidoIdsNuevos,
              ...(envioActual.bultos || []).map((b) => b.pedidoId),
            ])
          );
          const otrosEnvioIds = candidatosEnvioIds.filter((eid) => eid !== envioId);

          const [pedidoSnaps, otrosEnvioSnaps] = await Promise.all([
            Promise.all(pedidoIdsTodos.map((pid) => transaction.get(doc(db, 'pedidos', String(pid))))),
            Promise.all(otrosEnvioIds.map((eid) => transaction.get(doc(db, 'envios', String(eid))))),
          ]);

          const otrosEnviosExistentes: Envio[] = otrosEnvioSnaps
            .filter((s) => s.exists())
            .map((s) => s.data() as Envio);

          const pedidosMap = new Map<number, Pedido>();
          const lineasActualizadasPorPedido = new Map<number, LineaPedido[]>();

          for (let i = 0; i < pedidoIdsTodos.length; i++) {
            const snap = pedidoSnaps[i];
            const pid = pedidoIdsTodos[i];
            if (!snap.exists()) {
              if (pedidoIdsNuevos.includes(pid)) {
                throw new Error(`El pedido #${pid} ya no existe.`);
              }
              continue;
            }
            const pedData = snap.data() as Pedido;
            if (!esAdmin && pedidoIdsNuevos.includes(pid) && pedData.estado === 'Entregado') {
              throw new Error(
                `El pedido #${pid} está en estado Entregado y no puede ser modificado por un operador.`
              );
            }
            pedidosMap.set(pid, pedData);
            lineasActualizadasPorPedido.set(
              pid,
              normalizarNumeracionLineasPedido((pedData.lineas || []).map((l) => ({ ...l })))
            );
          }

          const extraPedidoIds = Array.from(
            new Set(
              otrosEnviosExistentes
                .flatMap((e) => (e.bultos || []).map((b) => b.pedidoId))
                .filter((pid) => pid > 0 && !pedidosMap.has(pid))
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

          const nuevosBultos: BultoEnvio[] = [...(envioActual.bultos || [])];
          for (const item of items) {
            const ped = pedidosMap.get(item.pedidoId)!;
            const lineasPed = lineasActualizadasPorPedido.get(item.pedidoId)!;
            const idxLinea = lineasPed.findIndex((l) => l.id === item.lineaId);
            const lineaTarget = idxLinea >= 0 ? lineasPed[idxLinea] : undefined;
            if (!lineaTarget) {
              throw new Error(
                `El producto "${item.producto}" del pedido #${item.pedidoId} ya no existe.`
              );
            }
            if (lineaTarget.envioId) {
              throw new Error(
                `El producto "${lineaTarget.producto}" ya pertenece al envío #${lineaTarget.envioId}.`
              );
            }

            lineaTarget.envioId = envioId;
            const totalPedido = lineasPed.length;
            const numEnPedido = lineaTarget.numeroBultoPedido || idxLinea + 1;
            nuevosBultos.push({
              numeroBulto: nuevosBultos.length + 1,
              pedidoId: ped.id,
              pedidoReferencia: ped.referencia,
              producto: lineaTarget.producto.trim().slice(0, 240),
              cantidad: Math.max(1, Math.trunc(Number(lineaTarget.cantidad) || 1)),
              lineaId: lineaTarget.id,
              numeroBultoPedido: numEnPedido,
              totalBultosPedido: totalPedido,
              ...(tieneImportePropioBulto(item) ? { importe: item.importe } : {}),
              ...(item.personaEnvio && item.personaEnvio.trim()
                ? { personaEnvio: item.personaEnvio.trim() }
                : {}),
            });
          }

          const pedidosMapFinal = new Map<number, Pedido>(pedidosMap);
          for (const [pid, lineasAct] of lineasActualizadasPorPedido.entries()) {
            const base = pedidosMap.get(pid);
            if (base) {
              pedidosMapFinal.set(pid, { ...base, lineas: lineasAct });
            }
          }

          const bultosRenumerados = renumerarBultos(nuevosBultos);
          const resumenEnvio = construirResumenYEnriquecerEnvio(
            { id: envioId, bultos: bultosRenumerados },
            pedidosMapFinal
          );
          const importeActualizadoEnvio = envioActual.calcularImporteDesdeBultos
            ? calcularSumaBultosEnvio(resumenEnvio.bultos)
            : redondearImporte(envioActual.importe);

          const envioActualizadoObj: Envio = {
            ...envioActual,
            bultos: resumenEnvio.bultos,
            resumenPedidos: resumenEnvio.resumenPedidos,
            importe: importeActualizadoEnvio,
          };

          const otrosEnviosActualizados: Envio[] = [];
          for (const otroEnvio of otrosEnviosExistentes) {
            if (!esAdmin && otroEnvio.estado === 'Entregado') continue;
            const resOtro = construirResumenYEnriquecerEnvio(otroEnvio, pedidosMapFinal);
            if (
              !sonBultosIguales(otroEnvio.bultos, resOtro.bultos) ||
              !sonResumenesIguales(otroEnvio.resumenPedidos, resOtro.resumenPedidos)
            ) {
              otrosEnviosActualizados.push({
                ...otroEnvio,
                bultos: resOtro.bultos,
                resumenPedidos: resOtro.resumenPedidos,
              });
            }
          }

          const entregaIdsALeer = recolectarIdsEntregasNacexParaLectura(
            [envioActualizadoObj, ...otrosEnviosActualizados],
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

          const enviosParaRecalculo: Envio[] = [
            envioActualizadoObj,
            ...otrosEnviosExistentes,
          ];

          transaction.update(envioRef, {
            bultos: resumenEnvio.bultos,
            resumenPedidos: resumenEnvio.resumenPedidos,
            importe: importeActualizadoEnvio,
            actualizadoEn: serverTimestamp(),
          });

          for (const otroEnvioAct of otrosEnviosActualizados) {
            transaction.update(doc(db, 'envios', String(otroEnvioAct.id)), {
              bultos: otroEnvioAct.bultos,
              resumenPedidos: otroEnvioAct.resumenPedidos,
              actualizadoEn: serverTimestamp(),
            });
          }

          for (const pid of pedidoIdsTodos) {
            const ped = pedidosMapFinal.get(pid);
            if (!ped) continue;
            if (!esAdmin && ped.estado === 'Entregado') continue;
            const recalc = prepararActualizacionImputacionesPedido(ped, enviosParaRecalculo);
            const payloadPedido: Record<string, unknown> = {
              imputacionesEnvio: recalc.imputacionesEnvio,
              importeTotal: recalc.importeTotal,
              personaEnvio: recalc.personaEnvio,
              actualizadoEn: serverTimestamp(),
            };
            if (pedidoIdsNuevos.includes(pid)) {
              payloadPedido.lineas = lineasActualizadasPorPedido.get(pid)!;
            }
            transaction.update(doc(db, 'pedidos', String(pid)), payloadPedido);
          }

          aplicarSyncEntregasNacexEnTx(
            transaction,
            envioActualizadoObj,
            snapshotsEntregasNacex,
            pedidosMapFinal
          );
          for (const otroEnvioAct of otrosEnviosActualizados) {
            aplicarSyncEntregasNacexEnTx(
              transaction,
              otroEnvioAct,
              snapshotsEntregasNacex,
              pedidosMapFinal
            );
          }

          return items.length;
        });

        setSeleccionBultos([]);
        setEnvioDestinoParaAnadirId(null);
        abrirDetalleEnvio(envioId);

        agregarToast({
          tipo: 'exito',
          titulo: `Añadidos ${agregados} ${agregados === 1 ? 'bulto' : 'bultos'} al envío #${envioId}`,
        });
      } catch (error) {
        const mensaje =
          error instanceof Error && error.message
            ? error.message
            : 'No se pudieron añadir los bultos al envío.';
        agregarToast({
          tipo: 'error',
          titulo: 'Error al añadir bultos',
          descripcion: mensaje,
        });
        throw new Error(mensaje);
      }
    },
    [userProfile, envios, abrirDetalleEnvio, agregarToast]
  );

  // --- ENVÍOS: Actualizar datos de un envío y sus bultos (sincronizando pedidos) ---
  const actualizarEnvio = useCallback(
    async (envioActualizado: Envio) => {
      if (
        !userProfile ||
        userProfile.rol === 'nacex' ||
        userProfile.rol === 'persona_envio'
      ) {
        throw new Error('No tienes permisos para modificar envíos.');
      }

      const esAdmin = userProfile.rol === 'admin';
      const nombreUsuario = (userProfile.nombre || userProfile.usuario || 'Usuario')
        .trim()
        .slice(0, 120);
      const existenteLocal = envios.find((e) => e.id === envioActualizado.id);

      const fechaFinal = (
        envioActualizado.fecha ||
        existenteLocal?.fecha ||
        obtenerFechaLocalHoy()
      )
        .trim()
        .slice(0, 20);
      const refFinal = sanitizarReferenciaEnvio(
        envioActualizado.referencia,
        fechaFinal,
        envioActualizado.id
      );
      const bultosLimpios = renumerarBultos(
        envioActualizado.bultos || existenteLocal?.bultos || []
      );
      const calcularDesdeBultos = Boolean(envioActualizado.calcularImporteDesdeBultos);
      const importeSeguro = calcularDesdeBultos
        ? calcularSumaBultosEnvio(bultosLimpios)
        : redondearImporte(Number(envioActualizado.importe) || 0);
      const personaFinal = String(envioActualizado.personaEnvio || '').trim().slice(0, 120);

      const actualizacionInline = {
        referencia: refFinal,
        fecha: fechaFinal,
        importe: importeSeguro,
        personaEnvio: personaFinal,
        bultos: bultosLimpios,
        calcularImporteDesdeBultos: calcularDesdeBultos,
      };

      try {
        // Caso 1: Transición hacia "Entregado" -> transacción única atómica
        if (
          existenteLocal &&
          existenteLocal.estado !== 'Entregado' &&
          envioActualizado.estado === 'Entregado'
        ) {
          const resEntrega = await marcarEnvioEntregado(envioActualizado.id, nombreUsuario, {
            esAdmin,
            esNacex: false,
            actualizacionEnvio: actualizacionInline,
          });

          agregarToast({
            tipo: resEntrega.nuevoEstadoEnvio === 'Entregado' && !resEntrega.notaIncompleta ? 'exito' : 'aviso',
            titulo:
              resEntrega.nuevoEstadoEnvio === 'Entregado'
                ? `Envío #${envioActualizado.id} marcado como entregado`
                : `Envío #${envioActualizado.id}: entrega parcial registrada`,
            descripcion: resEntrega.notaIncompleta
              ? `${resEntrega.notaIncompleta}. El envío permanece en "Enviado" hasta completar los bultos restantes.`
              : resEntrega.pedidosCompletados.length > 0
                ? `Pedidos completados: ${resEntrega.pedidosCompletados.map((pid) => `#${pid}`).join(', ')}`
                : undefined,
          });
          return;
        }

        // Caso 2: Reversión desde "Entregado" a otro estado (solo admin)
        if (
          existenteLocal &&
          existenteLocal.estado === 'Entregado' &&
          envioActualizado.estado !== 'Entregado'
        ) {
          if (!esAdmin) {
            throw new Error(
              'Los operadores no pueden modificar envíos que ya están en estado Entregado.'
            );
          }

          const resRev = await revertirEntregaEnvio(
            envioActualizado.id,
            nombreUsuario,
            envioActualizado.estado,
            actualizacionInline
          );

          agregarToast({
            tipo: 'exito',
            titulo: `Envío #${envioActualizado.id} revertido a "${envioActualizado.estado}"`,
            descripcion:
              resRev.pedidosRevertidos.length > 0
                ? `Pedidos devueltos a Enviado: ${resRev.pedidosRevertidos.map((pid) => `#${pid}`).join(', ')}`
                : 'Se ha restablecido el estado de entrega de los productos incluidos.',
          });
          return;
        }

        // Caso 3: Edición estándar (sin transición hacia/desde Entregado)
        const pedidoIdsPre = Array.from(
          new Set([
            ...(existenteLocal?.bultos || []).map((b) => b.pedidoId),
            ...bultosLimpios.map((b) => b.pedidoId),
          ])
        );
        const candidatosEnvioIds = await buscarEnvioIdsParaPedidos(pedidoIdsPre);
        const entregasNacexPre = await prebuscarEntregasNacexPorEnvios([
          envioActualizado.id,
          ...candidatosEnvioIds,
        ]).catch(() => [] as EntregaNacex[]);

        await runTransaction(db, async (transaction) => {
          const envioRef = doc(db, 'envios', String(envioActualizado.id));
          const snap = await transaction.get(envioRef);
          if (!snap.exists()) {
            throw new Error(`El envío #${envioActualizado.id} no existe.`);
          }

          const existente = snap.data() as Envio;
          if (!esAdmin && existente.estado === 'Entregado') {
            throw new Error(
              'Los operadores no pueden modificar envíos que ya están en estado Entregado.'
            );
          }

          if (existente.estado !== 'Entregado' && envioActualizado.estado === 'Entregado') {
            throw new Error(
              `El envío #${envioActualizado.id} está en estado "${existente.estado}". Debe estar en estado "Enviado" para marcarlo como Entregado.`
            );
          }

          const pedidoIdsAfectados = Array.from(
            new Set([
              ...(existente.bultos || []).map((b) => b.pedidoId),
              ...bultosLimpios.map((b) => b.pedidoId),
            ])
          );
          const otrosEnvioIds = candidatosEnvioIds.filter((eid) => eid !== envioActualizado.id);

          const [pedidoSnaps, otrosEnvioSnaps] = await Promise.all([
            Promise.all(
              pedidoIdsAfectados.map((pid) => transaction.get(doc(db, 'pedidos', String(pid))))
            ),
            Promise.all(
              otrosEnvioIds.map((eid) => transaction.get(doc(db, 'envios', String(eid))))
            ),
          ]);

          const otrosEnviosExistentes: Envio[] = otrosEnvioSnaps
            .filter((s) => s.exists())
            .map((s) => s.data() as Envio);

          const pedidosMap = new Map<number, Pedido>();
          for (let i = 0; i < pedidoIdsAfectados.length; i++) {
            const s = pedidoSnaps[i];
            if (s.exists()) {
              pedidosMap.set(pedidoIdsAfectados[i], s.data() as Pedido);
            }
          }

          const extraPedidoIds = Array.from(
            new Set(
              otrosEnviosExistentes
                .flatMap((e) => (e.bultos || []).map((b) => b.pedidoId))
                .filter((pid) => pid > 0 && !pedidosMap.has(pid))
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

          const historialBase = [...(existente.historialEstados || [])];
          if (existente.estado !== envioActualizado.estado) {
            historialBase.push({
              estado: envioActualizado.estado,
              fecha: Timestamp.now(),
              usuario: nombreUsuario,
            });
          } else if (historialBase.length === 0) {
            historialBase.push({
              estado: envioActualizado.estado,
              fecha: Timestamp.now(),
              usuario: nombreUsuario,
            });
          }

          const resumenEnvio = construirResumenYEnriquecerEnvio(
            { id: envioActualizado.id, bultos: bultosLimpios },
            pedidosMap
          );
          const importeActualizado = calcularDesdeBultos
            ? calcularSumaBultosEnvio(resumenEnvio.bultos)
            : importeSeguro;

          const historialSerializado = serializarHistorialEnvio(historialBase);
          const envioGuardadoObj: Envio = {
            ...existente,
            referencia: refFinal,
            fecha: fechaFinal,
            importe: importeActualizado,
            personaEnvio: personaFinal,
            estado: envioActualizado.estado,
            bultos: resumenEnvio.bultos,
            resumenPedidos: resumenEnvio.resumenPedidos,
            calcularImporteDesdeBultos: calcularDesdeBultos,
            historialEstados: historialSerializado,
          };

          const otrosEnviosActualizados: Envio[] = [];
          for (const otroEnvio of otrosEnviosExistentes) {
            if (!esAdmin && otroEnvio.estado === 'Entregado') continue;
            const resOtro = construirResumenYEnriquecerEnvio(otroEnvio, pedidosMap);
            if (
              !sonBultosIguales(otroEnvio.bultos, resOtro.bultos) ||
              !sonResumenesIguales(otroEnvio.resumenPedidos, resOtro.resumenPedidos)
            ) {
              otrosEnviosActualizados.push({
                ...otroEnvio,
                bultos: resOtro.bultos,
                resumenPedidos: resOtro.resumenPedidos,
              });
            }
          }

          const entregaIdsALeer = recolectarIdsEntregasNacexParaLectura(
            [envioGuardadoObj, ...otrosEnviosActualizados],
            entregasNacexPre,
            pedidosMap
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

          const enviosParaRecalculo: Envio[] = [
            envioGuardadoObj,
            ...otrosEnviosExistentes,
          ];

          const existenteRaw = existente as unknown as Record<string, unknown>;
          transaction.update(envioRef, {
            referencia: refFinal,
            fecha: fechaFinal,
            importe: importeActualizado,
            personaEnvio: personaFinal,
            ...('entregaPor' in existenteRaw ? { entregaPor: deleteField() } : {}),
            ...('personasEnvio' in existenteRaw ? { personasEnvio: deleteField() } : {}),
            estado: envioActualizado.estado,
            bultos: resumenEnvio.bultos,
            resumenPedidos: resumenEnvio.resumenPedidos,
            calcularImporteDesdeBultos: calcularDesdeBultos,
            historialEstados: historialSerializado,
            actualizadoEn: serverTimestamp(),
          });

          for (const otroEnvioAct of otrosEnviosActualizados) {
            transaction.update(doc(db, 'envios', String(otroEnvioAct.id)), {
              bultos: otroEnvioAct.bultos,
              resumenPedidos: otroEnvioAct.resumenPedidos,
              actualizadoEn: serverTimestamp(),
            });
          }

          for (let i = 0; i < pedidoIdsAfectados.length; i++) {
            const pedSnap = pedidoSnaps[i];
            if (!pedSnap.exists()) continue;
            const ped = pedSnap.data() as Pedido;
            if (!esAdmin && ped.estado === 'Entregado') continue;
            const recalc = prepararActualizacionImputacionesPedido(ped, enviosParaRecalculo);
            transaction.update(doc(db, 'pedidos', String(ped.id)), {
              imputacionesEnvio: recalc.imputacionesEnvio,
              importeTotal: recalc.importeTotal,
              personaEnvio: recalc.personaEnvio,
              actualizadoEn: serverTimestamp(),
            });
          }

          aplicarSyncEntregasNacexEnTx(
            transaction,
            envioGuardadoObj,
            snapshotsEntregasNacex,
            pedidosMap
          );
          for (const otroEnvioAct of otrosEnviosActualizados) {
            aplicarSyncEntregasNacexEnTx(
              transaction,
              otroEnvioAct,
              snapshotsEntregasNacex,
              pedidosMap
            );
          }
        });

        agregarToast({
          tipo: 'exito',
          titulo: `Envío #${envioActualizado.id} guardado`,
          descripcion: `Estado: ${envioActualizado.estado}`,
        });
      } catch (error) {
        const mensaje = traducirErrorTransaccionEntrega(error);
        agregarToast({
          tipo: 'error',
          titulo: 'Error al guardar envío',
          descripcion: mensaje,
        });
        throw new Error(mensaje);
      }
    },
    [envios, userProfile, agregarToast]
  );

  // --- ENVÍOS: Quitar un bulto y liberar su línea en el pedido de origen ---
  const quitarBultoDeEnvio = useCallback(
    async (envioId: number, numeroBulto: number) => {
      if (
        !userProfile ||
        userProfile.rol === 'nacex' ||
        userProfile.rol === 'persona_envio'
      ) {
        throw new Error('No tienes permisos para modificar envíos.');
      }

      const esAdmin = userProfile.rol === 'admin';
      const envioEnMemoria = envios.find((e) => e.id === envioId);
      const pedidoIdsPre = Array.from(
        new Set((envioEnMemoria?.bultos || []).map((b) => b.pedidoId))
      );

      try {
        const candidatosEnvioIds = await buscarEnvioIdsParaPedidos(pedidoIdsPre);
        const entregasNacexPre = await prebuscarEntregasNacexPorEnvios([
          envioId,
          ...candidatosEnvioIds,
        ]).catch(() => [] as EntregaNacex[]);

        await runTransaction(db, async (transaction) => {
          const envioRef = doc(db, 'envios', String(envioId));
          const envioSnap = await transaction.get(envioRef);
          if (!envioSnap.exists()) {
            throw new Error(`El envío #${envioId} ya no existe.`);
          }

          const envio = envioSnap.data() as Envio;
          if (!esAdmin && envio.estado === 'Entregado') {
            throw new Error(
              'Los operadores no pueden quitar bultos de un envío en estado Entregado.'
            );
          }

          const bultoTarget = (envio.bultos || []).find((b) => b.numeroBulto === numeroBulto);
          if (!bultoTarget) {
            throw new Error(`No se encontró el bulto #${numeroBulto} en el envío.`);
          }

          const todosPedidoIds = Array.from(
            new Set((envio.bultos || []).map((b) => b.pedidoId))
          );
          const otrosEnvioIds = candidatosEnvioIds.filter((eid) => eid !== envioId);

          const [pedidoSnaps, otrosEnvioSnaps] = await Promise.all([
            Promise.all(
              todosPedidoIds.map((pid) => transaction.get(doc(db, 'pedidos', String(pid))))
            ),
            Promise.all(
              otrosEnvioIds.map((eid) => transaction.get(doc(db, 'envios', String(eid))))
            ),
          ]);

          const otrosEnviosExistentes: Envio[] = otrosEnvioSnaps
            .filter((s) => s.exists())
            .map((s) => s.data() as Envio);

          const pedidosMap = new Map<number, Pedido>();
          for (let i = 0; i < todosPedidoIds.length; i++) {
            const s = pedidoSnaps[i];
            if (s.exists()) {
              pedidosMap.set(todosPedidoIds[i], s.data() as Pedido);
            }
          }

          const extraPedidoIds = Array.from(
            new Set(
              otrosEnviosExistentes
                .flatMap((e) => (e.bultos || []).map((b) => b.pedidoId))
                .filter((pid) => pid > 0 && !pedidosMap.has(pid))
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

          const bultosRestantesBase = renumerarBultos(
            (envio.bultos || []).filter((b) => b.numeroBulto !== numeroBulto)
          );
          const nuevoImporteEnvio = envio.calcularImporteDesdeBultos
            ? calcularSumaBultosEnvio(bultosRestantesBase)
            : redondearImporte(envio.importe);

          const pedidosMapFinal = new Map<number, Pedido>(pedidosMap);
          const actualizacionesPedidos: Array<{ id: number; payload: Record<string, unknown> }> = [];

          // Primer paso: preparar líneas actualizadas del pedido liberado
          const nuevasLineasPorPedido = new Map<number, LineaPedido[]>();
          const liberadoPorPedido = new Map<number, boolean>();
          for (const pid of todosPedidoIds) {
            const pedido = pedidosMap.get(pid);
            if (!pedido) continue;
            if (pedido.id === bultoTarget.pedidoId) {
              if (!esAdmin && pedido.estado === 'Entregado') {
                throw new Error(
                  `El pedido origen #${pedido.id} está Entregado y un operador no puede modificarlo.`
                );
              }
              let liberado = false;
              const nuevasLineas = normalizarNumeracionLineasPedido(
                (pedido.lineas || []).map((l) => {
                  if (
                    !liberado &&
                    l.envioId === envioId &&
                    bultoCoincideConLinea(bultoTarget, l, pedido.id)
                  ) {
                    liberado = true;
                    const copia = { ...l };
                    delete copia.envioId;
                    delete copia.entregado;
                    delete copia.entregadoEn;
                    return copia;
                  }
                  return l;
                })
              );
              nuevasLineasPorPedido.set(pid, nuevasLineas);
              liberadoPorPedido.set(pid, liberado);
              pedidosMapFinal.set(pid, { ...pedido, lineas: nuevasLineas });
            }
          }

          const resumenEnvioActual = construirResumenYEnriquecerEnvio(
            { id: envioId, bultos: bultosRestantesBase },
            pedidosMapFinal
          );

          const envioActualizadoObj: Envio = {
            ...envio,
            bultos: resumenEnvioActual.bultos,
            resumenPedidos: resumenEnvioActual.resumenPedidos,
            importe: nuevoImporteEnvio,
          };

          const otrosEnviosActualizados: Envio[] = [];
          for (const otroEnvio of otrosEnviosExistentes) {
            if (!esAdmin && otroEnvio.estado === 'Entregado') continue;
            const resOtro = construirResumenYEnriquecerEnvio(otroEnvio, pedidosMapFinal);
            if (
              !sonBultosIguales(otroEnvio.bultos, resOtro.bultos) ||
              !sonResumenesIguales(otroEnvio.resumenPedidos, resOtro.resumenPedidos)
            ) {
              otrosEnviosActualizados.push({
                ...otroEnvio,
                bultos: resOtro.bultos,
                resumenPedidos: resOtro.resumenPedidos,
              });
            }
          }

          const entregaIdsALeer = recolectarIdsEntregasNacexParaLectura(
            [envioActualizadoObj, ...otrosEnviosActualizados],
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

          const enviosParaRecalculo: Envio[] = [
            envioActualizadoObj,
            ...otrosEnviosExistentes,
          ];

          for (const pid of todosPedidoIds) {
            const pedido = pedidosMapFinal.get(pid);
            if (!pedido) continue;
            if (pedido.id === bultoTarget.pedidoId) {
              const liberado = Boolean(liberadoPorPedido.get(pid));
              const recalc = prepararActualizacionImputacionesPedido(pedido, enviosParaRecalculo);
              actualizacionesPedidos.push({
                id: pedido.id,
                payload: {
                  ...(liberado ? { lineas: nuevasLineasPorPedido.get(pid)! } : {}),
                  imputacionesEnvio: recalc.imputacionesEnvio,
                  importeTotal: recalc.importeTotal,
                  personaEnvio: recalc.personaEnvio,
                  actualizadoEn: serverTimestamp(),
                },
              });
            } else {
              if (!esAdmin && pedido.estado === 'Entregado') continue;
              const recalc = prepararActualizacionImputacionesPedido(pedido, enviosParaRecalculo);
              actualizacionesPedidos.push({
                id: pedido.id,
                payload: {
                  imputacionesEnvio: recalc.imputacionesEnvio,
                  importeTotal: recalc.importeTotal,
                  personaEnvio: recalc.personaEnvio,
                  actualizadoEn: serverTimestamp(),
                },
              });
            }
          }

          for (const act of actualizacionesPedidos) {
            transaction.update(doc(db, 'pedidos', String(act.id)), act.payload);
          }

          transaction.update(envioRef, {
            bultos: resumenEnvioActual.bultos,
            resumenPedidos: resumenEnvioActual.resumenPedidos,
            importe: nuevoImporteEnvio,
            actualizadoEn: serverTimestamp(),
          });

          for (const otroEnvioAct of otrosEnviosActualizados) {
            transaction.update(doc(db, 'envios', String(otroEnvioAct.id)), {
              bultos: otroEnvioAct.bultos,
              resumenPedidos: otroEnvioAct.resumenPedidos,
              actualizadoEn: serverTimestamp(),
            });
          }

          aplicarSyncEntregasNacexEnTx(
            transaction,
            envioActualizadoObj,
            snapshotsEntregasNacex,
            pedidosMapFinal
          );
          for (const otroEnvioAct of otrosEnviosActualizados) {
            aplicarSyncEntregasNacexEnTx(
              transaction,
              otroEnvioAct,
              snapshotsEntregasNacex,
              pedidosMapFinal
            );
          }
        });

        agregarToast({
          tipo: 'info',
          titulo: `Bulto ${numeroBulto} quitado del envío #${envioId}`,
          descripcion: 'El producto vuelve a estar disponible en su pedido de origen.',
        });
      } catch (error) {
        const mensaje =
          error instanceof Error && error.message
            ? error.message
            : 'No se pudo quitar el bulto del envío.';
        agregarToast({
          tipo: 'error',
          titulo: 'Error al quitar bulto',
          descripcion: mensaje,
        });
        throw new Error(mensaje);
      }
    },
    [userProfile, envios, agregarToast]
  );

  // --- ENVÍOS: Cambio de estado masivo ---
  const cambiarEstadoMasivoEnvios = useCallback(
    async (ids: number[], nuevoEstado: EstadoEnvio) => {
      if (
        !userProfile ||
        userProfile.rol === 'nacex' ||
        userProfile.rol === 'persona_envio'
      ) {
        return;
      }

      const esAdmin = userProfile.rol === 'admin';
      const nombreUsuario = (userProfile.nombre || userProfile.usuario || 'Usuario')
        .trim()
        .slice(0, 120);
      const mapaActual = new Map<number, Envio>(envios.map((e) => [e.id, e]));

      const actualizables: Envio[] = [];
      let omitidosEntregados = 0;

      for (const id of ids) {
        const e = mapaActual.get(id);
        if (!e || e.estado === nuevoEstado) continue;
        if (!esAdmin && e.estado === 'Entregado') {
          omitidosEntregados++;
          continue;
        }
        actualizables.push(e);
      }

      if (actualizables.length === 0) {
        if (omitidosEntregados > 0) {
          agregarToast({
            tipo: 'aviso',
            titulo: 'Envíos bloqueados',
            descripcion: 'Solo un administrador puede modificar envíos que ya están Entregados.',
          });
        }
        return;
      }

      try {
        if (nuevoEstado === 'Entregado') {
          let entregadosOk = 0;
          let parcialesOk = 0;
          const erroresEntrega: string[] = [];

          for (const e of actualizables) {
            try {
              const resMasivo = await marcarEnvioEntregado(e.id, nombreUsuario, {
                esAdmin,
                esNacex: false,
              });
              if (resMasivo.nuevoEstadoEnvio === 'Entregado') {
                entregadosOk++;
              } else {
                parcialesOk++;
              }
            } catch (err) {
              erroresEntrega.push(traducirErrorTransaccionEntrega(err));
            }
          }

          if (entregadosOk > 0 || parcialesOk > 0) {
            const partes: string[] = [];
            if (entregadosOk > 0) {
              partes.push(
                `${entregadosOk} ${entregadosOk === 1 ? 'envío marcado' : 'envíos marcados'} como Entregado`
              );
            }
            if (parcialesOk > 0) {
              partes.push(
                `${parcialesOk} con entrega parcial (permanecen en Enviado por pedidos incompletos)`
              );
            }
            agregarToast({
              tipo: erroresEntrega.length > 0 || parcialesOk > 0 ? 'aviso' : 'exito',
              titulo: partes[0],
              descripcion:
                [...partes.slice(1), ...(erroresEntrega.length > 0 ? [`${erroresEntrega.length} omitido(s): ${erroresEntrega[0]}`] : [])].join(' · ') ||
                undefined,
            });
          } else if (erroresEntrega.length > 0) {
            agregarToast({
              tipo: 'error',
              titulo: 'No se pudieron marcar como Entregado',
              descripcion: erroresEntrega[0],
            });
          }
          return;
        }

        const paraRevertir = actualizables.filter((e) => e.estado === 'Entregado');
        const paraBatch = actualizables.filter((e) => e.estado !== 'Entregado');

        for (const e of paraRevertir) {
          await revertirEntregaEnvio(e.id, nombreUsuario, nuevoEstado);
        }

        if (paraBatch.length > 0) {
          const entregasPreBatch = await prebuscarEntregasNacexPorEnvios(
            paraBatch.map((e) => e.id)
          ).catch(() => [] as EntregaNacex[]);
          const pedidosMapContext = new Map<number, Pedido>(pedidos.map((p) => [p.id, p]));

          type BatchOp = {
            ref: ReturnType<typeof doc>;
            tipo: 'set' | 'update' | 'delete';
            data?: Record<string, unknown>;
          };

          const gruposDeOps: BatchOp[][] = [];
          for (const e of paraBatch) {
            const historialActualizado = serializarHistorialEnvio([
              ...(e.historialEstados || []),
              {
                estado: nuevoEstado,
                fecha: Timestamp.now(),
                usuario: nombreUsuario,
              },
            ]);
            const grupo: BatchOp[] = [
              {
                ref: doc(db, 'envios', String(e.id)),
                tipo: 'update',
                data: {
                  estado: nuevoEstado,
                  historialEstados: historialActualizado,
                  actualizadoEn: serverTimestamp(),
                },
              },
            ];

            const envioConNuevoEstado: Envio = { ...e, estado: nuevoEstado };
            const opsNacex = construirOperacionesSyncEntregasNacex(
              envioConNuevoEstado,
              entregasPreBatch.filter((x) => x.envioId === e.id),
              pedidosMapContext
            );
            for (const op of opsNacex) {
              grupo.push({
                ref: doc(db, 'entregasNacex', op.id),
                tipo: op.tipo,
                data: op.data,
              });
            }
            gruposDeOps.push(grupo);
          }

          let batch = writeBatch(db);
          let opsEnBatch = 0;

          for (const grupo of gruposDeOps) {
            if (opsEnBatch > 0 && opsEnBatch + grupo.length > TAMANO_LOTE_FIRESTORE) {
              await batch.commit();
              batch = writeBatch(db);
              opsEnBatch = 0;
            }
            for (const op of grupo) {
              if (opsEnBatch >= TAMANO_LOTE_FIRESTORE) {
                await batch.commit();
                batch = writeBatch(db);
                opsEnBatch = 0;
              }
              if (op.tipo === 'set' && op.data) {
                batch.set(op.ref, op.data);
              } else if (op.tipo === 'update' && op.data) {
                batch.update(op.ref, op.data);
              } else if (op.tipo === 'delete') {
                batch.delete(op.ref);
              }
              opsEnBatch++;
            }
          }

          if (opsEnBatch > 0) {
            await batch.commit();
          }
        }

        const pedidoIdsParaRecalcular = Array.from(
          new Set(paraBatch.flatMap((e) => (e.bultos || []).map((b) => b.pedidoId)))
        );
        if (pedidoIdsParaRecalcular.length > 0) {
          await recalcularPedidos(pedidoIdsParaRecalcular);
        }

        agregarToast({
          tipo: 'exito',
          titulo: `Estado de envíos actualizado a "${nuevoEstado}"`,
          descripcion:
            omitidosEntregados > 0
              ? `${actualizables.length} modificados · ${omitidosEntregados} entregados omitidos`
              : `${actualizables.length} envío${actualizables.length === 1 ? '' : 's'} modificado${actualizables.length === 1 ? '' : 's'}`,
        });
      } catch (error) {
        const codigo =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code: unknown }).code)
            : '';
        if (codigo === 'permission-denied') {
          try {
            handleFirestoreError(error, OperationType.UPDATE, 'envios');
          } catch (wrapped) {
            setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
            throw wrapped;
          }
        }
        agregarToast({
          tipo: 'error',
          titulo: 'Error al cambiar estado de envíos',
          descripcion: traducirErrorSincronizacion(error),
        });
      }
    },
    [envios, userProfile, agregarToast]
  );

  // --- ENVÍOS: Eliminar envío (solo admin, libera todas las líneas y recalcula pedidos) ---
  const eliminarEnvio = useCallback(
    async (envioId: number) => {
      if (userProfile?.rol !== 'admin') {
        throw new Error('Solo un administrador puede eliminar envíos.');
      }

      const envioEnMemoria = envios.find((e) => e.id === envioId);
      const pedidoIdsPre = Array.from(
        new Set((envioEnMemoria?.bultos || []).map((b) => b.pedidoId))
      );

      try {
        const candidatosEnvioIds = await buscarEnvioIdsParaPedidos(pedidoIdsPre);
        const entregasNacexPre = await prebuscarEntregasNacexPorEnvios([
          envioId,
          ...candidatosEnvioIds,
        ]).catch(() => [] as EntregaNacex[]);

        await runTransaction(db, async (transaction) => {
          const envioRef = doc(db, 'envios', String(envioId));
          const envioSnap = await transaction.get(envioRef);
          if (!envioSnap.exists()) return;

          const envio = envioSnap.data() as Envio;
          const pedidoIdsUnicos = Array.from(
            new Set((envio.bultos || []).map((b) => b.pedidoId))
          );
          const otrosEnvioIds = candidatosEnvioIds.filter((eid) => eid !== envioId);

          const [pedidoSnaps, otrosEnvioSnaps] = await Promise.all([
            Promise.all(
              pedidoIdsUnicos.map((pid) => transaction.get(doc(db, 'pedidos', String(pid))))
            ),
            Promise.all(
              otrosEnvioIds.map((eid) => transaction.get(doc(db, 'envios', String(eid))))
            ),
          ]);

          const enviosRestantes: Envio[] = otrosEnvioSnaps
            .filter((s) => s.exists())
            .map((s) => s.data() as Envio);

          const pedidosMap = new Map<number, Pedido>();
          for (let i = 0; i < pedidoIdsUnicos.length; i++) {
            const snap = pedidoSnaps[i];
            if (snap.exists()) {
              pedidosMap.set(pedidoIdsUnicos[i], snap.data() as Pedido);
            }
          }

          const extraPedidoIds = Array.from(
            new Set(
              enviosRestantes
                .flatMap((e) => (e.bultos || []).map((b) => b.pedidoId))
                .filter((pid) => pid > 0 && !pedidosMap.has(pid))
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

          const pedidosMapFinal = new Map<number, Pedido>(pedidosMap);
          const actualizacionesPedidos: Array<{ id: number; payload: Record<string, unknown> }> = [];

          const nombreAdmin = (userProfile.nombre || userProfile.usuario || 'Administrador')
            .trim()
            .slice(0, 120);
          const ahoraTs = Timestamp.now();

          for (const pid of pedidoIdsUnicos) {
            const pedido = pedidosMap.get(pid);
            if (!pedido) continue;
            let modificado = false;
            let tuvoLineaEntregada = false;
            const lineasLimpias = normalizarNumeracionLineasPedido(
              (pedido.lineas || []).map((l) => {
                if (l.envioId === envioId) {
                  modificado = true;
                  if (l.entregado === true) tuvoLineaEntregada = true;
                  const copia = { ...l };
                  delete copia.envioId;
                  delete copia.entregado;
                  delete copia.entregadoEn;
                  return copia;
                }
                return l;
              })
            );

            const debeRevertirAEnviado =
              pedido.estado === 'Entregado' &&
              (envio.estado === 'Entregado' || tuvoLineaEntregada);

            const historialActualizado = debeRevertirAEnviado
              ? [
                  ...(pedido.historialEstados || []),
                  {
                    estado: 'Enviado' as EstadoPedido,
                    fecha: ahoraTs,
                    usuario: nombreAdmin,
                    nota: `Envío #${envioId} eliminado por ${nombreAdmin}`.slice(0, 200),
                  },
                ].slice(-50)
              : pedido.historialEstados;

            const pedidoAct: Pedido = {
              ...pedido,
              estado: debeRevertirAEnviado ? 'Enviado' : pedido.estado,
              lineas: lineasLimpias,
              historialEstados: historialActualizado,
            };
            pedidosMapFinal.set(pid, pedidoAct);

            const recalc = prepararActualizacionImputacionesPedido(pedidoAct, enviosRestantes);
            actualizacionesPedidos.push({
              id: pedido.id,
              payload: {
                ...(modificado ? { lineas: lineasLimpias } : {}),
                ...(debeRevertirAEnviado
                  ? {
                      estado: 'Enviado',
                      historialEstados: historialActualizado,
                    }
                  : {}),
                imputacionesEnvio: recalc.imputacionesEnvio,
                importeTotal: recalc.importeTotal,
                personaEnvio: recalc.personaEnvio,
                actualizadoEn: serverTimestamp(),
              },
            });
          }

          const otrosEnviosActualizados: Envio[] = [];
          for (const otroEnvio of enviosRestantes) {
            const resOtro = construirResumenYEnriquecerEnvio(otroEnvio, pedidosMapFinal);
            if (
              !sonBultosIguales(otroEnvio.bultos, resOtro.bultos) ||
              !sonResumenesIguales(otroEnvio.resumenPedidos, resOtro.resumenPedidos)
            ) {
              otrosEnviosActualizados.push({
                ...otroEnvio,
                bultos: resOtro.bultos,
                resumenPedidos: resOtro.resumenPedidos,
              });
            }
          }

          const idsParaLeerSet = new Set<string>(
            recolectarIdsEntregasNacexParaLectura(
              otrosEnviosActualizados,
              entregasNacexPre,
              pedidosMapFinal
            )
          );
          for (const item of entregasNacexPre) {
            if (item.envioId === envioId) {
              idsParaLeerSet.add(item.id);
            }
          }
          const ticketRef = doc(db, 'ticketsEnvio', String(envioId));
          const [ticketSnap, entregaSnaps] = await Promise.all([
            transaction.get(ticketRef),
            idsParaLeerSet.size > 0
              ? Promise.all(
                  Array.from(idsParaLeerSet).map((id) =>
                    transaction.get(doc(db, 'entregasNacex', id))
                  )
                )
              : Promise.resolve([]),
          ]);
          const snapshotsEntregasNacex = new Map<string, EntregaNacex>();
          for (const s of entregaSnaps) {
            if (s.exists()) {
              snapshotsEntregasNacex.set(s.id, {
                ...(s.data() as Omit<EntregaNacex, 'id'>),
                id: s.id,
              });
            }
          }

          for (const act of actualizacionesPedidos) {
            transaction.update(doc(db, 'pedidos', String(act.id)), act.payload);
          }

          for (const otroEnvioAct of otrosEnviosActualizados) {
            transaction.update(doc(db, 'envios', String(otroEnvioAct.id)), {
              bultos: otroEnvioAct.bultos,
              resumenPedidos: otroEnvioAct.resumenPedidos,
              actualizadoEn: serverTimestamp(),
            });
          }

          aplicarSyncEntregasNacexEnTx(
            transaction,
            envio,
            snapshotsEntregasNacex,
            pedidosMapFinal,
            { eliminado: true }
          );
          for (const otroEnvioAct of otrosEnviosActualizados) {
            aplicarSyncEntregasNacexEnTx(
              transaction,
              otroEnvioAct,
              snapshotsEntregasNacex,
              pedidosMapFinal
            );
          }

          if (ticketSnap.exists()) {
            transaction.delete(ticketRef);
          }
          transaction.delete(envioRef);
        });

        if (envioSeleccionadoId === envioId) {
          setEnvioSeleccionadoId(null);
        }
        if (envioDestinoParaAnadirId === envioId) {
          setEnvioDestinoParaAnadirId(null);
        }

        agregarToast({
          tipo: 'info',
          titulo: `Envío #${envioId} eliminado`,
          descripcion: 'Los productos incluidos han quedado libres en sus pedidos de origen.',
        });
      } catch (error) {
        const mensaje =
          error instanceof Error && error.message
            ? error.message
            : 'No se pudo eliminar el envío.';
        agregarToast({
          tipo: 'error',
          titulo: 'Error al eliminar envío',
          descripcion: mensaje,
        });
        throw new Error(mensaje);
      }
    },
    [userProfile, envios, envioSeleccionadoId, envioDestinoParaAnadirId, agregarToast]
  );

  // --- ENVÍOS: Eliminación masiva secuencial en lotes (solo admin) ---
  const eliminarEnviosMasivo = useCallback(
    async (opciones: {
      envioIds: number[];
      incluirEntregados: boolean;
      copiaDescargada: boolean;
      debeDetener?: () => boolean;
      onProgreso?: (p: ProgresoEliminacionEnvios) => void;
    }): Promise<ResultadoEliminacionMasivaEnvios> => {
      if (userProfile?.rol !== 'admin') {
        throw new Error('Solo un administrador puede eliminar envíos.');
      }
      const uidUsuario = auth.currentUser?.uid || userProfile.uid;
      const nombreUsuario = (userProfile.nombre || userProfile.usuario || 'Administrador')
        .trim()
        .slice(0, 120);

      const resultado = await ejecutarEliminacionMasivaEnvios({
        envioIdsSeleccionados: opciones.envioIds,
        incluirEntregados: opciones.incluirEntregados,
        copiaDescargada: opciones.copiaDescargada,
        rol: userProfile.rol,
        nombreUsuario,
        uidUsuario,
        debeDetener: opciones.debeDetener,
        onProgreso: opciones.onProgreso,
      });

      if (
        envioSeleccionadoId !== null &&
        resultado.eliminadosIds.includes(envioSeleccionadoId)
      ) {
        setEnvioSeleccionadoId(null);
      }
      if (
        envioDestinoParaAnadirId !== null &&
        resultado.eliminadosIds.includes(envioDestinoParaAnadirId)
      ) {
        setEnvioDestinoParaAnadirId(null);
      }

      return resultado;
    },
    [userProfile, envioSeleccionadoId, envioDestinoParaAnadirId]
  );

  // --- PEDIDOS: Guardar con sincronización de envíos afectados ---
  const guardarPedido = useCallback(
    async (pedidoActualizado: Pedido, esNuevo: boolean) => {
      const uid = auth.currentUser?.uid || userProfile?.uid;
      if (!uid) return;

      const esAdmin = userProfile?.rol === 'admin';
      const docId = String(Math.max(1, Math.trunc(Number(pedidoActualizado.id))));
      const ruta = `pedidos/${docId}`;
      const existente = pedidos.find((p) => p.id === pedidoActualizado.id);
      const realmenteNuevo = esNuevo || !existente;
      const payload = serializarPedidoParaFirestore(
        pedidoActualizado,
        uid,
        realmenteNuevo,
        existente
      );

      // Comprobar si existen líneas o referencia modificadas que requieran resincronizar envíos
      const enviosAfectadosIds = new Set<number>();
      let hayCambioEstructuraLineasORef = false;
      if (!realmenteNuevo && existente) {
        const refCambio = existente.referencia !== String(payload.referencia);
        const lineasAnt = existente.lineas || [];
        const lineasNuevas = (payload.lineas as LineaPedido[]) || [];
        const nuevasPorId = new Map(lineasNuevas.map((l) => [l.id, l]));

        for (const lAnt of lineasAnt) {
          if (!lAnt.envioId) continue;
          const lNueva = nuevasPorId.get(lAnt.id);
          if (
            !lNueva ||
            lNueva.producto.trim() !== lAnt.producto.trim() ||
            Number(lNueva.cantidad) !== Number(lAnt.cantidad) ||
            refCambio
          ) {
            enviosAfectadosIds.add(lAnt.envioId);
          }
        }

        hayCambioEstructuraLineasORef =
          refCambio ||
          enviosAfectadosIds.size > 0 ||
          lineasAnt.length !== lineasNuevas.length ||
          lineasAnt.some(
            (la, idx) =>
              la.id !== lineasNuevas[idx]?.id ||
              la.producto.trim() !== (lineasNuevas[idx]?.producto || '').trim() ||
              Number(la.cantidad) !== Number(lineasNuevas[idx]?.cantidad) ||
              (la.envioId ?? null) !== (lineasNuevas[idx]?.envioId ?? null)
          );
      }

      try {
        const allEnvioIdsPedido =
          !realmenteNuevo && existente && hayCambioEstructuraLineasORef
            ? await buscarEnvioIdsParaPedidos([pedidoActualizado.id])
            : [];
        const unionEnvioIds = Array.from(
          new Set([...Array.from(enviosAfectadosIds), ...allEnvioIdsPedido])
        );

        if (unionEnvioIds.length === 0) {
          await setDoc(doc(db, 'pedidos', docId), payload);
        } else {
          const entregasNacexPre = await prebuscarEntregasNacexPorEnvios(unionEnvioIds).catch(
            () => [] as EntregaNacex[]
          );

          await runTransaction(db, async (transaction) => {
            const envioSnaps = await Promise.all(
              unionEnvioIds.map((eid) => transaction.get(doc(db, 'envios', String(eid))))
            );

            const enviosExistentes: Envio[] = envioSnaps
              .filter((s) => s.exists())
              .map((s) => s.data() as Envio);

            const pedidosMap = new Map<number, Pedido>();
            const lineasPayload = (payload.lineas as LineaPedido[]) || [];
            const nuevaRef = String(payload.referencia);
            pedidosMap.set(pedidoActualizado.id, {
              ...pedidoActualizado,
              referencia: nuevaRef,
              lineas: lineasPayload,
            });

            const extraPedidoIds = Array.from(
              new Set(
                enviosExistentes
                  .flatMap((e) => (e.bultos || []).map((b) => b.pedidoId))
                  .filter((pid) => pid > 0 && pid !== pedidoActualizado.id)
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

            const nuevasPorId = new Map<string, LineaPedido>(
              lineasPayload.map((l) => [l.id, l])
            );
            const enviosActualesParaPedido: Envio[] = [];
            const enviosParaActualizar: Envio[] = [];

            for (const envioData of enviosExistentes) {
              const eid = envioData.id;
              const esAfectadoDirecto = enviosAfectadosIds.has(eid);

              if (esAfectadoDirecto && !esAdmin && envioData.estado === 'Entregado') {
                throw new Error(
                  `El envío #${eid} está en estado Entregado y un operador no puede modificar sus productos.`
                );
              }

              const bultosBase: BultoEnvio[] = [];
              for (const b of envioData.bultos || []) {
                if (b.pedidoId !== pedidoActualizado.id) {
                  bultosBase.push(b);
                  continue;
                }
                const lineaMatch = b.lineaId
                  ? nuevasPorId.get(b.lineaId)
                  : lineasPayload.find(
                      (l) => l.envioId === eid && l.producto === b.producto
                    );
                if (!lineaMatch) {
                  if (esAfectadoDirecto) continue;
                  bultosBase.push(b);
                  continue;
                }
                bultosBase.push({
                  ...b,
                  pedidoReferencia: nuevaRef,
                  producto: lineaMatch.producto.trim().slice(0, 240),
                  cantidad: Math.max(1, Math.trunc(Number(lineaMatch.cantidad) || 1)),
                });
              }

              const bultosRenumerados = renumerarBultos(bultosBase);
              const resumen = construirResumenYEnriquecerEnvio(
                { id: eid, bultos: bultosRenumerados },
                pedidosMap
              );
              const importeEnvioFinal = envioData.calcularImporteDesdeBultos
                ? calcularSumaBultosEnvio(resumen.bultos)
                : redondearImporte(envioData.importe);

              const envioFinalObj: Envio = {
                ...envioData,
                bultos: resumen.bultos,
                resumenPedidos: resumen.resumenPedidos,
                importe: importeEnvioFinal,
              };
              enviosActualesParaPedido.push(envioFinalObj);

              const puedeActualizarEnvio = esAdmin || envioData.estado !== 'Entregado';
              const huboCambioEnEnvio =
                esAfectadoDirecto ||
                !sonBultosIguales(envioData.bultos, resumen.bultos) ||
                !sonResumenesIguales(envioData.resumenPedidos, resumen.resumenPedidos) ||
                redondearImporte(envioData.importe) !== importeEnvioFinal;

              if (puedeActualizarEnvio && huboCambioEnEnvio) {
                enviosParaActualizar.push(envioFinalObj);
              }
            }

            const entregaIdsALeer = recolectarIdsEntregasNacexParaLectura(
              enviosParaActualizar,
              entregasNacexPre,
              pedidosMap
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

            for (const envioUpd of enviosParaActualizar) {
              transaction.update(doc(db, 'envios', String(envioUpd.id)), {
                bultos: envioUpd.bultos,
                resumenPedidos: envioUpd.resumenPedidos,
                importe: envioUpd.importe,
                actualizadoEn: serverTimestamp(),
              });
            }

            const recalc = prepararActualizacionImputacionesPedido(
              {
                id: pedidoActualizado.id,
                imputacionesManuales: pedidoActualizado.imputacionesManuales,
              },
              enviosActualesParaPedido
            );
            payload.imputacionesEnvio = recalc.imputacionesEnvio;
            payload.importeTotal = recalc.importeTotal;
            payload.personaEnvio = recalc.personaEnvio;

            transaction.set(doc(db, 'pedidos', docId), payload);

            for (const envioUpd of enviosParaActualizar) {
              aplicarSyncEntregasNacexEnTx(
                transaction,
                envioUpd,
                snapshotsEntregasNacex,
                pedidosMap
              );
            }
          });
        }

        agregarToast({
          tipo: 'exito',
          titulo: realmenteNuevo
            ? `Pedido #${pedidoActualizado.id} creado`
            : `Pedido #${pedidoActualizado.id} guardado`,
          descripcion: `Referencia ${pedidoActualizado.referencia} · Estado: ${pedidoActualizado.estado}`,
        });
      } catch (error) {
        if (error instanceof Error && error.message.includes('estado Entregado')) {
          agregarToast({
            tipo: 'error',
            titulo: 'No se pudo guardar el pedido',
            descripcion: error.message,
          });
          throw error;
        }
        try {
          handleFirestoreError(
            error,
            realmenteNuevo ? OperationType.CREATE : OperationType.UPDATE,
            ruta
          );
        } catch (wrapped) {
          setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          throw wrapped;
        }
      }
    },
    [pedidos, userProfile, agregarToast]
  );

  // --- PEDIDOS: Eliminar con sincronización de envíos afectados ---
  const eliminarPedido = useCallback(
    async (id: number) => {
      const ruta = `pedidos/${id}`;
      const pedidoLocal = pedidos.find((p) => p.id === id);
      const enviosAfectadosIds = Array.from(
        new Set(
          (pedidoLocal?.lineas || [])
            .map((l) => l.envioId)
            .filter((eid): eid is number => typeof eid === 'number' && eid > 0)
        )
      );
      const enviosQueTocanPedido = envios.filter(
        (e) =>
          enviosAfectadosIds.includes(e.id) ||
          (e.bultos || []).some((b) => b.pedidoId === id)
      );
      const supervivientesPre = Array.from(
        new Set(
          enviosQueTocanPedido
            .flatMap((e) => (e.bultos || []).map((b) => b.pedidoId))
            .filter((pid) => pid !== id && pid > 0)
        )
      );

      try {
        const candidatosEnvioIds = await buscarEnvioIdsParaPedidos([id, ...supervivientesPre]);
        const preIdsEnviosElim = Array.from(
          new Set([
            ...enviosAfectadosIds,
            ...enviosQueTocanPedido.map((e) => e.id),
            ...candidatosEnvioIds,
          ])
        );
        const [entregasPorEnviosPre, entregasPorPedidoPre] = await Promise.all([
          prebuscarEntregasNacexPorEnvios(preIdsEnviosElim).catch(() => [] as EntregaNacex[]),
          prebuscarEntregasNacexPorPedido(id).catch(() => [] as EntregaNacex[]),
        ]);
        const entregasPreMapa = new Map<string, EntregaNacex>();
        for (const item of [...entregasPorEnviosPre, ...entregasPorPedidoPre]) {
          entregasPreMapa.set(item.id, item);
        }
        const entregasNacexPre = Array.from(entregasPreMapa.values());

        await runTransaction(db, async (transaction) => {
          const pedidoRef = doc(db, 'pedidos', String(id));
          const allEnvioIdsPre = Array.from(
            new Set([
              ...enviosAfectadosIds,
              ...enviosQueTocanPedido.map((e) => e.id),
              ...candidatosEnvioIds,
            ])
          );

          const [pedidoSnap, supervivienteSnaps, envioSnaps] = await Promise.all([
            transaction.get(pedidoRef),
            Promise.all(
              supervivientesPre.map((pid) => transaction.get(doc(db, 'pedidos', String(pid))))
            ),
            Promise.all(
              allEnvioIdsPre.map((eid) => transaction.get(doc(db, 'envios', String(eid))))
            ),
          ]);

          const pedidoData = pedidoSnap.exists() ? (pedidoSnap.data() as Pedido) : pedidoLocal;
          const idsReales = new Set<number>([
            ...enviosAfectadosIds,
            ...((pedidoData?.lineas || [])
              .map((l) => l.envioId)
              .filter((eid): eid is number => typeof eid === 'number' && eid > 0)),
          ]);

          const enviosLeidos: Envio[] = envioSnaps
            .filter((s) => s.exists())
            .map((s) => s.data() as Envio);

          const pedidosSupervivientesMap = new Map<number, Pedido>();
          for (let i = 0; i < supervivientesPre.length; i++) {
            const pid = supervivientesPre[i];
            const supSnap = supervivienteSnaps[i];
            if (supSnap.exists()) {
              pedidosSupervivientesMap.set(pid, supSnap.data() as Pedido);
            }
          }

          const extraPedidoIds = Array.from(
            new Set(
              enviosLeidos
                .flatMap((e) => (e.bultos || []).map((b) => b.pedidoId))
                .filter((pid) => pid > 0 && pid !== id && !pedidosSupervivientesMap.has(pid))
            )
          );
          if (extraPedidoIds.length > 0) {
            const extraSnaps = await Promise.all(
              extraPedidoIds.map((pid) => transaction.get(doc(db, 'pedidos', String(pid))))
            );
            for (let i = 0; i < extraPedidoIds.length; i++) {
              if (extraSnaps[i].exists()) {
                pedidosSupervivientesMap.set(extraPedidoIds[i], extraSnaps[i].data() as Pedido);
              }
            }
          }

          const enviosFinalesMap = new Map<number, Envio>();
          const enviosModificadosPorElim: Envio[] = [];

          for (const envioData of enviosLeidos) {
            const eid = envioData.id;
            const contienePedido =
              idsReales.has(eid) || (envioData.bultos || []).some((b) => b.pedidoId === id);

            if (!contienePedido) {
              enviosFinalesMap.set(eid, envioData);
              continue;
            }

            const bultosFiltrados = renumerarBultos(
              (envioData.bultos || []).filter((b) => b.pedidoId !== id)
            );
            const resumenFiltrado = construirResumenYEnriquecerEnvio(
              { id: eid, bultos: bultosFiltrados },
              pedidosSupervivientesMap
            );
            const importeEnvioFinal = envioData.calcularImporteDesdeBultos
              ? calcularSumaBultosEnvio(resumenFiltrado.bultos)
              : redondearImporte(envioData.importe);

            const envioActualizadoObj: Envio = {
              ...envioData,
              bultos: resumenFiltrado.bultos,
              resumenPedidos: resumenFiltrado.resumenPedidos,
              importe: importeEnvioFinal,
            };
            enviosFinalesMap.set(eid, envioActualizadoObj);
            enviosModificadosPorElim.push(envioActualizadoObj);
          }

          const idsParaLeerSet = new Set<string>(
            recolectarIdsEntregasNacexParaLectura(
              enviosModificadosPorElim,
              entregasNacexPre,
              pedidosSupervivientesMap
            )
          );
          for (const ent of entregasNacexPre) {
            if (ent.pedidoId === id) {
              idsParaLeerSet.add(ent.id);
            }
          }
          const snapshotsEntregasNacex = new Map<string, EntregaNacex>();
          if (idsParaLeerSet.size > 0) {
            const entregaSnaps = await Promise.all(
              Array.from(idsParaLeerSet).map((eidStr) =>
                transaction.get(doc(db, 'entregasNacex', eidStr))
              )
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

          for (const envioMod of enviosModificadosPorElim) {
            transaction.update(doc(db, 'envios', String(envioMod.id)), {
              bultos: envioMod.bultos,
              resumenPedidos: envioMod.resumenPedidos,
              importe: envioMod.importe,
              actualizadoEn: serverTimestamp(),
            });
          }

          const listaEnviosFinales = Array.from(enviosFinalesMap.values());
          for (let i = 0; i < supervivientesPre.length; i++) {
            const pid = supervivientesPre[i];
            const supSnap = supervivienteSnaps[i];
            if (!supSnap.exists()) continue;
            const pedSup = supSnap.data() as Pedido;
            const recalc = prepararActualizacionImputacionesPedido(pedSup, listaEnviosFinales);
            transaction.update(doc(db, 'pedidos', String(pid)), {
              imputacionesEnvio: recalc.imputacionesEnvio,
              importeTotal: recalc.importeTotal,
              personaEnvio: recalc.personaEnvio,
              actualizadoEn: serverTimestamp(),
            });
          }

          const envioIdsYaSincronizados = new Set<number>();
          for (const envioMod of enviosModificadosPorElim) {
            envioIdsYaSincronizados.add(envioMod.id);
            aplicarSyncEntregasNacexEnTx(
              transaction,
              envioMod,
              snapshotsEntregasNacex,
              pedidosSupervivientesMap
            );
          }

          for (const [entId, entDoc] of snapshotsEntregasNacex.entries()) {
            if (entDoc.pedidoId === id && !envioIdsYaSincronizados.has(entDoc.envioId)) {
              if (entDoc.estado !== 'Entregado') {
                transaction.delete(doc(db, 'entregasNacex', entId));
              }
            }
          }

          transaction.delete(pedidoRef);
        });

        if (pedidoSeleccionadoId === id) {
          setPedidoSeleccionadoId(null);
          setVistaRaw('pedidos');
        }
        agregarToast({
          tipo: 'info',
          titulo: `Pedido #${id} eliminado`,
        });
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.DELETE, ruta);
        } catch (wrapped) {
          setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          throw wrapped;
        }
      }
    },
    [pedidos, envios, pedidoSeleccionadoId, agregarToast]
  );

  const cambiarEstadoMasivo = useCallback(
    async (ids: number[], nuevoEstado: EstadoPedido) => {
      const fechaAhora = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const esAdmin = userProfile?.rol === 'admin';
      const mapaActual = new Map<number, Pedido>(pedidos.map((p) => [p.id, p]));

      const actualizables: Pedido[] = [];
      let omitidosEntregados = 0;

      for (const id of ids) {
        const p = mapaActual.get(id);
        if (!p || p.estado === nuevoEstado) continue;
        if (!esAdmin && p.estado === 'Entregado') {
          omitidosEntregados++;
          continue;
        }
        actualizables.push(p);
      }

      if (actualizables.length === 0) {
        if (omitidosEntregados > 0) {
          agregarToast({
            tipo: 'aviso',
            titulo: 'Pedidos bloqueados',
            descripcion: 'Solo un administrador puede modificar pedidos que ya están Entregados.',
          });
        }
        return;
      }

      try {
        for (let i = 0; i < actualizables.length; i += TAMANO_LOTE_FIRESTORE) {
          const trozo = actualizables.slice(i, i + TAMANO_LOTE_FIRESTORE);
          const batch = writeBatch(db);
          for (const p of trozo) {
            const historialActualizado = [
              ...(p.historialEstados || []).slice(-49),
              {
                estado: nuevoEstado,
                fecha: fechaAhora,
                nota: 'Actualización masiva',
              },
            ];
            batch.update(doc(db, 'pedidos', String(p.id)), {
              estado: nuevoEstado,
              historialEstados: historialActualizado,
              actualizadoEn: serverTimestamp(),
            });
          }
          await batch.commit();
        }

        agregarToast({
          tipo: 'exito',
          titulo: `Estado actualizado a "${nuevoEstado}"`,
          descripcion:
            omitidosEntregados > 0
              ? `${actualizables.length} modificados · ${omitidosEntregados} entregados omitidos (solo admin)`
              : `${actualizables.length} pedido${actualizables.length === 1 ? '' : 's'} modificado${actualizables.length === 1 ? '' : 's'}`,
        });
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.UPDATE, 'pedidos');
        } catch (wrapped) {
          setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          throw wrapped;
        }
      }
    },
    [pedidos, userProfile, agregarToast]
  );

  const trasladarProductos = useCallback(
    async ({
      origenId,
      destinoId,
      lineasATrasladar,
    }: {
      origenId: number;
      destinoId: number;
      lineasATrasladar: SolicitudTrasladoLinea[];
    }): Promise<ResultadoTraslado> => {
      if (
        !userProfile ||
        userProfile.rol === 'nacex' ||
        userProfile.rol === 'persona_envio'
      ) {
        throw new Error('No tienes permisos para trasladar productos entre pedidos.');
      }
      if (origenId === destinoId) {
        throw new Error('El pedido destino debe ser distinto del pedido origen.');
      }
      if (lineasATrasladar.length === 0) {
        throw new Error('Selecciona al menos un producto para trasladar.');
      }

      const esAdmin = userProfile.rol === 'admin';
      const nombreUsuario = (userProfile.nombre || userProfile.usuario || 'Usuario')
        .trim()
        .slice(0, 120);

      // Identificar posibles envíos vinculados para leerlos antes de escribir en la transacción
      const origenLocal = pedidos.find((p) => p.id === origenId);
      const idsSolicitados = new Set(lineasATrasladar.map((l) => l.lineaId));
      const posiblesEnvioIds = Array.from(
        new Set(
          (origenLocal?.lineas || [])
            .filter((l) => idsSolicitados.has(l.id) && typeof l.envioId === 'number' && l.envioId > 0)
            .map((l) => l.envioId as number)
        )
      );

      try {
        const candidatosEnvioIds = await buscarEnvioIdsParaPedidos([origenId, destinoId]);
        const entregasNacexPre = await prebuscarEntregasNacexPorEnvios(
          Array.from(new Set([...posiblesEnvioIds, ...candidatosEnvioIds]))
        ).catch(() => [] as EntregaNacex[]);

        const resultado = await runTransaction(db, async (transaction) => {
          const origenRef = doc(db, 'pedidos', String(origenId));
          const destinoRef = doc(db, 'pedidos', String(destinoId));
          const allPreEnvioIds = Array.from(
            new Set([...posiblesEnvioIds, ...candidatosEnvioIds])
          );

          const [origenSnap, destinoSnap, ...envioSnapsIniciales] = await Promise.all([
            transaction.get(origenRef),
            transaction.get(destinoRef),
            ...allPreEnvioIds.map((eid) => transaction.get(doc(db, 'envios', String(eid)))),
          ]);

          if (!origenSnap.exists()) {
            throw new Error(`El pedido origen #${origenId} ya no existe en Firestore.`);
          }
          if (!destinoSnap.exists()) {
            throw new Error(`El pedido destino #${destinoId} ya no existe en Firestore.`);
          }

          const origenData = origenSnap.data() as Pedido;
          const destinoData = destinoSnap.data() as Pedido;

          if (!esAdmin && (origenData.estado === 'Entregado' || destinoData.estado === 'Entregado')) {
            throw new Error(
              'Los operadores no pueden trasladar productos desde ni hacia pedidos en estado Entregado.'
            );
          }

          // Leer cualquier envío adicional que aparezca en los documentos frescos de Firestore
          const enviosMap = new Map<number, Envio>();
          for (let i = 0; i < allPreEnvioIds.length; i++) {
            const snap = envioSnapsIniciales[i];
            if (snap.exists()) {
              enviosMap.set(allPreEnvioIds[i], snap.data() as Envio);
            }
          }
          const envioIdsFaltantes = Array.from(
            new Set(
              [...(origenData.lineas || []), ...(destinoData.lineas || [])]
                .filter(
                  (l) =>
                    typeof l.envioId === 'number' &&
                    l.envioId > 0 &&
                    !enviosMap.has(l.envioId)
                )
                .map((l) => l.envioId as number)
            )
          );
          if (envioIdsFaltantes.length > 0) {
            const extraSnaps = await Promise.all(
              envioIdsFaltantes.map((eid) => transaction.get(doc(db, 'envios', String(eid))))
            );
            for (let i = 0; i < envioIdsFaltantes.length; i++) {
              if (extraSnaps[i].exists()) {
                enviosMap.set(envioIdsFaltantes[i], extraSnaps[i].data() as Envio);
              }
            }
          }

          const enviosOriginalesSnapshot = new Map<number, Envio>();
          for (const [eid, envObj] of enviosMap.entries()) {
            enviosOriginalesSnapshot.set(eid, {
              ...envObj,
              bultos: (envObj.bultos || []).map((b) => ({ ...b })),
              resumenPedidos: envObj.resumenPedidos
                ? envObj.resumenPedidos.map((r) => ({ ...r }))
                : undefined,
            });
          }

          const extraPedidosEnEnviosIds = Array.from(
            new Set(
              Array.from(enviosMap.values())
                .flatMap((e) => (e.bultos || []).map((b) => b.pedidoId))
                .filter((pid) => pid > 0 && pid !== origenId && pid !== destinoId)
            )
          );
          const extraPedidosMap = new Map<number, Pedido>();
          if (extraPedidosEnEnviosIds.length > 0) {
            const extraPedSnaps = await Promise.all(
              extraPedidosEnEnviosIds.map((pid) => transaction.get(doc(db, 'pedidos', String(pid))))
            );
            for (let i = 0; i < extraPedidosEnEnviosIds.length; i++) {
              if (extraPedSnaps[i].exists()) {
                extraPedidosMap.set(
                  extraPedidosEnEnviosIds[i],
                  extraPedSnaps[i].data() as Pedido
                );
              }
            }
          }

          const origenLineas = (origenData.lineas || []).map((l) => ({ ...l }));
          const solicitudesPorId = new Map<string, SolicitudTrasladoLinea>();
          for (const sol of lineasATrasladar) {
            if (sol.cantidadTrasladar > 0) {
              solicitudesPorId.set(sol.lineaId, sol);
            }
          }

          if (solicitudesPorId.size === 0) {
            throw new Error('La cantidad a trasladar debe ser al menos 1.');
          }

          const productosMovidosRaw: Array<{
            nombre: string;
            cantidad: number;
            lineaOrigenId: string;
            envioId?: number;
            movidoCompleto: boolean;
            cantidadRestanteEnOrigen: number;
          }> = [];
          const origenLineasActualizadas: LineaPedido[] = [];

          for (const linea of origenLineas) {
            const sol = solicitudesPorId.get(linea.id);
            if (!sol) {
              origenLineasActualizadas.push(linea);
              continue;
            }
            const cantSolicitada = Math.trunc(Number(sol.cantidadTrasladar));
            if (cantSolicitada < 1 || cantSolicitada > linea.cantidad) {
              throw new Error(
                `La cantidad disponible de "${linea.producto}" ha cambiado. Recarga e inténtalo de nuevo.`
              );
            }

            if (linea.envioId) {
              const envioAsociado = enviosMap.get(linea.envioId);
              if (envioAsociado && !esAdmin && envioAsociado.estado === 'Entregado') {
                throw new Error(
                  `El producto "${linea.producto}" pertenece al envío #${linea.envioId} que está Entregado (solo admin).`
                );
              }
            }

            const restante = linea.cantidad - cantSolicitada;
            productosMovidosRaw.push({
              nombre: linea.producto.trim().slice(0, 240),
              cantidad: cantSolicitada,
              lineaOrigenId: linea.id,
              envioId: linea.envioId,
              movidoCompleto: restante === 0,
              cantidadRestanteEnOrigen: restante,
            });

            if (restante > 0) {
              origenLineasActualizadas.push({
                ...linea,
                cantidad: restante,
              });
            }
            solicitudesPorId.delete(linea.id);
          }

          if (solicitudesPorId.size > 0) {
            throw new Error(
              'Alguno de los productos seleccionados ya no existe en el pedido origen.'
            );
          }

          const resumenMapa = new Map<string, ProductoTrasladado>();
          let totalUnidadesTrasladadas = 0;
          for (const item of productosMovidosRaw) {
            totalUnidadesTrasladadas += item.cantidad;
            const clave = item.nombre.toLowerCase();
            const existenteResumen = resumenMapa.get(clave);
            if (existenteResumen) {
              existenteResumen.cantidad += item.cantidad;
            } else {
              resumenMapa.set(clave, { nombre: item.nombre, cantidad: item.cantidad });
            }
          }
          const productosResumen = Array.from(resumenMapa.values());

          const destinoLineas = (destinoData.lineas || []).map((l) => ({ ...l }));
          const enviosModificados = new Set<number>();

          for (const item of productosMovidosRaw) {
            const clave = item.nombre.toLowerCase();

            if (item.envioId && item.movidoCompleto) {
              const lineaExistenteMismoEnvio = destinoLineas.find(
                (l) => l.producto.trim().toLowerCase() === clave && l.envioId === item.envioId
              );
              let nuevoDestinoLineaId: string;
              if (lineaExistenteMismoEnvio) {
                lineaExistenteMismoEnvio.cantidad += item.cantidad;
                nuevoDestinoLineaId = lineaExistenteMismoEnvio.id;
              } else {
                nuevoDestinoLineaId = `tr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                destinoLineas.push({
                  id: nuevoDestinoLineaId,
                  producto: item.nombre,
                  cantidad: item.cantidad,
                  envioId: item.envioId,
                });
              }

              const envioObj = enviosMap.get(item.envioId);
              if (envioObj) {
                envioObj.bultos = (envioObj.bultos || []).map((b) => {
                  const coincide =
                    b.pedidoId === origenData.id &&
                    (b.lineaId ? b.lineaId === item.lineaOrigenId : b.producto === item.nombre);
                  if (!coincide) return b;
                  return {
                    ...b,
                    pedidoId: destinoData.id,
                    pedidoReferencia: destinoData.referencia,
                    lineaId: nuevoDestinoLineaId,
                  };
                });
                enviosModificados.add(item.envioId);
              }
            } else {
              if (item.envioId && !item.movidoCompleto) {
                const envioObj = enviosMap.get(item.envioId);
                if (envioObj) {
                  envioObj.bultos = (envioObj.bultos || []).map((b) => {
                    const coincide =
                      b.pedidoId === origenData.id &&
                      (b.lineaId ? b.lineaId === item.lineaOrigenId : b.producto === item.nombre);
                    if (!coincide) return b;
                    return {
                      ...b,
                      cantidad: item.cantidadRestanteEnOrigen,
                    };
                  });
                  enviosModificados.add(item.envioId);
                }
              }

              const lineaExistente = destinoLineas.find(
                (l) => l.producto.trim().toLowerCase() === clave && !l.envioId
              );
              if (lineaExistente) {
                lineaExistente.cantidad += item.cantidad;
              } else {
                destinoLineas.push({
                  id: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                  producto: item.nombre,
                  cantidad: item.cantidad,
                });
              }
            }
          }

          if (destinoLineas.length > 50) {
            throw new Error(
              `El pedido destino #${destinoId} superaría el límite máximo de 50 líneas de producto.`
            );
          }
          if (origenLineasActualizadas.length > 50) {
            throw new Error(
              `El pedido origen #${origenId} supera el límite máximo de 50 líneas de producto.`
            );
          }

          const origenLineasFinales = normalizarNumeracionLineasPedido(origenLineasActualizadas);
          const destinoLineasFinales = normalizarNumeracionLineasPedido(destinoLineas);

          const pedidosMapFinal = new Map<number, Pedido>(extraPedidosMap);
          pedidosMapFinal.set(origenData.id, {
            ...origenData,
            lineas: origenLineasFinales,
          });
          pedidosMapFinal.set(destinoData.id, {
            ...destinoData,
            lineas: destinoLineasFinales,
          });

          const enviosEnriquecidosParaRecalculo: Envio[] = [];
          const updatesEnvios: Array<{
            id: number;
            bultos: BultoEnvio[];
            resumenPedidos: ResumenPedidoEnvio[];
            envioCompleto: Envio;
          }> = [];

          for (const [eid, envioObj] of enviosMap.entries()) {
            const origEnvio = enviosOriginalesSnapshot.get(eid) || envioObj;
            const res = construirResumenYEnriquecerEnvio(
              { id: eid, bultos: renumerarBultos(envioObj.bultos || []) },
              pedidosMapFinal
            );
            const envActualizado: Envio = {
              ...envioObj,
              bultos: res.bultos,
              resumenPedidos: res.resumenPedidos,
            };
            enviosEnriquecidosParaRecalculo.push(envActualizado);

            const esModificadoDirecto = enviosModificados.has(eid);
            const puedeActualizar = esAdmin || origEnvio.estado !== 'Entregado';
            if (
              puedeActualizar &&
              (esModificadoDirecto ||
                !sonBultosIguales(origEnvio.bultos, res.bultos) ||
                !sonResumenesIguales(origEnvio.resumenPedidos, res.resumenPedidos))
            ) {
              updatesEnvios.push({
                id: eid,
                bultos: res.bultos,
                resumenPedidos: res.resumenPedidos,
                envioCompleto: envActualizado,
              });
            }
          }

          const entregaIdsALeer = recolectarIdsEntregasNacexParaLectura(
            updatesEnvios.map((u) => u.envioCompleto),
            entregasNacexPre,
            pedidosMapFinal
          );
          const snapshotsEntregasNacex = new Map<string, EntregaNacex>();
          if (entregaIdsALeer.length > 0) {
            const entregaSnaps = await Promise.all(
              entregaIdsALeer.map((eidStr) =>
                transaction.get(doc(db, 'entregasNacex', eidStr))
              )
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

          const fechaTraslado = Timestamp.now();
          const entradaOrigen: HistorialTraslado = {
            fecha: fechaTraslado,
            usuario: nombreUsuario,
            tipo: 'salida',
            productos: productosResumen,
            pedidoRelacionadoId: destinoData.id,
            pedidoRelacionadoReferencia: destinoData.referencia,
          };
          const entradaDestino: HistorialTraslado = {
            fecha: fechaTraslado,
            usuario: nombreUsuario,
            tipo: 'entrada',
            productos: productosResumen,
            pedidoRelacionadoId: origenData.id,
            pedidoRelacionadoReferencia: origenData.referencia,
          };

          const origenHistorialActualizado = [
            ...(origenData.historialTraslados || []).slice(-49),
            entradaOrigen,
          ];
          const destinoHistorialActualizado = [
            ...(destinoData.historialTraslados || []).slice(-49),
            entradaDestino,
          ];

          const recalcOrigen = prepararActualizacionImputacionesPedido(
            origenData,
            enviosEnriquecidosParaRecalculo
          );
          const recalcDestino = prepararActualizacionImputacionesPedido(
            destinoData,
            enviosEnriquecidosParaRecalculo
          );

          transaction.update(origenRef, {
            lineas: origenLineasFinales,
            historialTraslados: origenHistorialActualizado,
            imputacionesEnvio: recalcOrigen.imputacionesEnvio,
            importeTotal: recalcOrigen.importeTotal,
            personaEnvio: recalcOrigen.personaEnvio,
            actualizadoEn: serverTimestamp(),
          });
          transaction.update(destinoRef, {
            lineas: destinoLineasFinales,
            historialTraslados: destinoHistorialActualizado,
            imputacionesEnvio: recalcDestino.imputacionesEnvio,
            importeTotal: recalcDestino.importeTotal,
            personaEnvio: recalcDestino.personaEnvio,
            actualizadoEn: serverTimestamp(),
          });

          for (const upd of updatesEnvios) {
            transaction.update(doc(db, 'envios', String(upd.id)), {
              bultos: upd.bultos,
              resumenPedidos: upd.resumenPedidos,
              actualizadoEn: serverTimestamp(),
            });
            aplicarSyncEntregasNacexEnTx(
              transaction,
              upd.envioCompleto,
              snapshotsEntregasNacex,
              pedidosMapFinal
            );
          }

          return {
            origenVacio: origenLineasFinales.length === 0,
            totalUnidadesTrasladadas,
            origenLineasActualizadas: origenLineasFinales,
            origenHistorialActualizado,
            origenImputacionesEnvio: recalcOrigen.imputacionesEnvio,
            origenImporteTotal: recalcOrigen.importeTotal,
            origenPersonaEnvio: recalcOrigen.personaEnvio,
          };
        });

        agregarToast({
          tipo: 'exito',
          titulo: `Se han trasladado ${resultado.totalUnidadesTrasladadas} ${
            resultado.totalUnidadesTrasladadas === 1 ? 'producto' : 'productos'
          } al pedido #${destinoId}`,
        });

        if (resultado.origenVacio) {
          agregarToast({
            tipo: 'aviso',
            titulo: `El pedido #${origenId} se ha quedado sin productos`,
          });
        }

        return resultado;
      } catch (error) {
        const codigo =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code: unknown }).code)
            : '';

        let mensajeError =
          error instanceof Error && error.message
            ? error.message
            : 'No se pudo completar el traslado de productos.';

        if (codigo === 'permission-denied') {
          try {
            handleFirestoreError(error, OperationType.UPDATE, `pedidos/${origenId}`);
          } catch {
            // Log estructurado en consola
          }
          mensajeError =
            'No tienes permisos para modificar alguno de estos pedidos (verifica si alguno está en estado Entregado).';
        } else if (codigo === 'unavailable' || codigo === 'deadline-exceeded') {
          mensajeError =
            'Error de conexión con Firestore durante el traslado. No se ha modificado ningún pedido.';
        } else if (codigo === 'aborted') {
          mensajeError =
            'Uno de los pedidos fue modificado simultáneamente. Inténtalo de nuevo.';
        }

        agregarToast({
          tipo: 'error',
          titulo: 'No se pudo realizar el traslado',
          descripcion: mensajeError,
        });
        throw new Error(mensajeError);
      }
    },
    [pedidos, userProfile, agregarToast]
  );

  const importarPedidosLote = useCallback(
    async (nuevosPedidos: Pedido[], estrategia: 'omitir' | 'reemplazar') => {
      const uid = auth.currentUser?.uid || userProfile?.uid;
      if (!uid) {
        return { agregados: 0, actualizados: 0, omitidos: nuevosPedidos.length };
      }

      const esAdmin = userProfile?.rol === 'admin';
      const mapaActual = new Map<number, Pedido>(pedidos.map((p) => [p.id, p]));
      const operaciones: Array<{ docId: string; payload: Record<string, unknown> }> = [];

      let agregados = 0;
      let actualizados = 0;
      let omitidos = 0;

      for (const np of nuevosPedidos) {
        const existente = mapaActual.get(np.id);
        if (existente) {
          if (estrategia === 'reemplazar') {
            if (!esAdmin && existente.estado === 'Entregado') {
              omitidos++;
              continue;
            }
            operaciones.push({
              docId: String(np.id),
              payload: serializarPedidoParaFirestore(np, uid, false, existente),
            });
            actualizados++;
          } else {
            omitidos++;
          }
        } else {
          operaciones.push({
            docId: String(np.id),
            payload: serializarPedidoParaFirestore(np, uid, true),
          });
          agregados++;
        }
      }

      try {
        for (let i = 0; i < operaciones.length; i += TAMANO_LOTE_FIRESTORE) {
          const trozo = operaciones.slice(i, i + TAMANO_LOTE_FIRESTORE);
          const batch = writeBatch(db);
          for (const op of trozo) {
            batch.set(doc(db, 'pedidos', op.docId), op.payload);
          }
          await batch.commit();
        }
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.WRITE, 'pedidos');
        } catch (wrapped) {
          setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          throw wrapped;
        }
      }

      return { agregados, actualizados, omitidos };
    },
    [pedidos, userProfile]
  );

  const vaciarTodosLosPedidos = useCallback(async () => {
    try {
      for (let i = 0; i < pedidos.length; i += TAMANO_LOTE_FIRESTORE) {
        const trozo = pedidos.slice(i, i + TAMANO_LOTE_FIRESTORE);
        const batch = writeBatch(db);
        for (const p of trozo) {
          batch.delete(doc(db, 'pedidos', String(p.id)));
        }
        await batch.commit();
      }
      setFiltros(FILTROS_INICIALES);
      setPedidoSeleccionadoId(null);
      setSeleccionBultos([]);
      setVistaRaw('dashboard');
      agregarToast({
        tipo: 'info',
        titulo: 'Todos los pedidos eliminados',
        descripcion: 'La colección de Firestore está vacía y lista para nuevos pedidos.',
      });
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.DELETE, 'pedidos');
      } catch (wrapped) {
        setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        throw wrapped;
      }
    }
  }, [pedidos, agregarToast]);

  // Propagar errores críticos de permisos a ErrorBoundary durante el renderizado
  if (errorFatalFirestore) {
    throw errorFatalFirestore;
  }

  const value: PedidosContextValue = {
    pedidos,
    cargandoPedidos,
    pedidosFiltrados,
    filtros,
    setFiltros,
    limpiarFiltros,
    envios,
    cargandoEnvios,
    entregasNacex,
    cargandoEntregasNacex,
    envioSeleccionadoId,
    setEnvioSeleccionadoId,
    abrirDetalleEnvio,
    filtroPendientesANacex,
    setFiltroPendientesANacex,
    ticketsEnvio,
    ticketsPorEnvioId,
    configTicket,
    ticketPreviewActivo,
    abrirVistaPreviaTicket,
    cerrarVistaPreviaTicket,
    crearTicketParaEnvioExistente,
    actualizarTicketEnvio,
    registrarImpresionTicket,
    guardarConfigTicket,
    seleccionBultos,
    envioDestinoParaAnadirId,
    iniciarAnadirBultosAEnvio,
    cancelarAnadirBultosAEnvio,
    toggleSeleccionLineaEnvio,
    toggleSeleccionarTodosProductosPedido,
    quitarDeSeleccionEnvio,
    limpiarSeleccionEnvio,
    crearEnvioDesdeSeleccion,
    anadirBultosAEnvio,
    actualizarEnvio,
    quitarBultoDeEnvio,
    cambiarEstadoMasivoEnvios,
    eliminarEnvio,
    eliminarEnviosMasivo,
    registroEliminaciones,
    cargandoRegistroEliminaciones,
    vista,
    setVista,
    pedidoSeleccionadoId,
    abrirDetallePedido,
    abrirNuevoPedido,
    tema,
    alternarTema,
    avisos: calidad.avisos,
    avisosPorPedido: calidad.avisosPorPedido,
    referenciasDuplicadas: calidad.referenciasDuplicadas,
    clientesPorEmail: calidad.clientesPorEmail,
    historialClienteEmail,
    abrirHistorialCliente,
    cerrarHistorialCliente,
    guardarPedido,
    eliminarPedido,
    cambiarEstadoMasivo,
    trasladarProductos,
    importarPedidosLote,
    vaciarTodosLosPedidos,
    toasts,
    agregarToast,
    descartarToast,
  };

  return <PedidosContext.Provider value={value}>{children}</PedidosContext.Provider>;
};

export function usePedidos(): PedidosContextValue {
  const ctx = useContext(PedidosContext);
  if (!ctx) {
    throw new Error('usePedidos debe usarse dentro de un PedidosProvider');
  }
  return ctx;
}
