import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Plus,
  Printer,
  Save,
  Sparkles,
  Trash2,
  Truck,
} from 'lucide-react';
import { EstadoBadge } from '../components/EstadoBadge';
import { EtiquetaImprimibleModal } from '../components/EtiquetaImprimibleModal';
import { ModalConfirmacion } from '../components/ModalConfirmacion';
import { ModalTrasladarProductos } from '../components/ModalTrasladarProductos';
import { useAuth } from '../context/AuthContext';
import { SolicitudTrasladoLinea, usePedidos } from '../context/PedidosContext';
import {
  calcularTotalesPedido,
  formatearEstadoIncompletoPedido,
  formatearImporteEUR,
  normalizarNumeracionLineasPedido,
  normalizarPersonaEnvio,
  obtenerPersonaEfectivaBulto,
  redondearImporte,
  sanitizarListaImputacionesManuales,
} from '../services/sincronizacion';
import {
  ESTADOS_PEDIDO,
  EstadoPedido,
  ImputacionManual,
  LineaPedido,
  Pedido,
} from '../types/pedido';
import {
  formatearNombrePropio,
  generarReferenciaUnica,
  limpiarValorTexto,
  normalizarDestinatario,
  repararMojibake,
} from '../utils/limpieza';
import {
  TRANSPORTISTAS_HABITUALES,
  obtenerProvinciaDesdeCP,
} from '../utils/provincias';
import { validarReferencia } from '../utils/validacion';
import { formatearFechaHoraHistorial } from '../utils/fechas';

const CATALOGO_PRODUCTOS_SUGERIDOS = [
  'CANON EOS R50 + RF-S 18-45mm KIT',
  'NIKON Z6 II CÁMARA MIRRORLESS',
  'INSTA360 LUNA ULTRA CREATOR BUNDLE',
  'DJI OSMO ACTION 6 ADVENTURE COMBO',
  'SIGMA 18-50mm f2.8 DC DN',
  'MANFROTTO MOCHILA FRONTLOADER',
  'B+W 77MM UV-HAZE MRC FILTRO',
  'SONY ALPHA 7 IV CUERPO',
  'RODE VIDEOMIC PRO+',
  'SANDISK EXTREME PRO 128GB SDXC',
  'GODOX V1 FLASH TTL',
  'PEAK DESIGN SLIDE CORREA',
];

function obtenerFechaLocalHoy(): string {
  const ahora = new Date();
  const anio = ahora.getFullYear();
  const mes = String(ahora.getMonth() + 1).padStart(2, '0');
  const dia = String(ahora.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

interface DetallePedidoViewProps {
  esNuevo: boolean;
}

export const DetallePedidoView: React.FC<DetallePedidoViewProps> = ({ esNuevo }) => {
  const { userProfile } = useAuth();
  const {
    pedidos,
    envios,
    entregasNacex,
    pedidoSeleccionadoId,
    avisosPorPedido,
    guardarPedido,
    eliminarPedido,
    trasladarProductos,
    abrirDetalleEnvio,
    setVista,
    agregarToast,
  } = usePedidos();

  const esAdmin = userProfile?.rol === 'admin';

  const pedidoOriginal = useMemo(
    () => (esNuevo ? null : pedidos.find((p) => p.id === pedidoSeleccionadoId) || null),
    [esNuevo, pedidos, pedidoSeleccionadoId]
  );

  const soloLecturaOperador = !esNuevo && !esAdmin && pedidoOriginal?.estado === 'Entregado';

  const crearEstadoInicial = (): Pedido => {
    if (pedidoOriginal) {
      const copia = structuredClone(pedidoOriginal);
      const estadoValido = ESTADOS_PEDIDO.includes(copia.estado) ? copia.estado : 'Pendiente';
      const tieneLineasConEnvio = (copia.lineas || []).some((l) => Boolean(l.envioId));
      const tieneImpEnvio = (copia.imputacionesEnvio?.length || 0) > 0;
      const tieneImpManual = Array.isArray(copia.imputacionesManuales);
      let manualesIniciales: ImputacionManual[] = copia.imputacionesManuales || [];

      if (
        !tieneImpManual &&
        !tieneImpEnvio &&
        !tieneLineasConEnvio &&
        ((typeof copia.importeTotal === 'number' && copia.importeTotal > 0) ||
          Boolean(copia.personaEnvio && copia.personaEnvio.trim() !== ''))
      ) {
        manualesIniciales = [
          {
            id: `man-legacy-${copia.id}`,
            persona: (copia.personaEnvio || '').trim().slice(0, 120),
            importe: redondearImporte(Number(copia.importeTotal) || 0),
            concepto: 'Importe manual',
          },
        ];
      }

      return {
        ...copia,
        estado: estadoValido,
        transportista: copia.transportista?.trim() || 'Nacex',
        imputacionesEnvio: copia.imputacionesEnvio || [],
        imputacionesManuales: manualesIniciales,
      };
    }
    const maxId = pedidos.reduce((max, p) => Math.max(max, p.id), 0);
    const refs = new Set(pedidos.map((p) => p.referencia));
    const hoy = obtenerFechaLocalHoy();
    return {
      id: maxId + 1,
      referencia: generarReferenciaUnica(refs),
      fecha: hoy,
      importeTotal: 0,
      personaEnvio: '',
      imputacionesEnvio: [],
      imputacionesManuales: [],
      estado: 'Pendiente',
      transportista: 'Nacex',
      numeroSeguimiento: '',
      notas: '',
      destinatario: {
        nombre: '',
        apellidos: '',
        email: '',
        telefono: '',
        direccion: '',
        codigoPostal: '',
        ciudad: '',
        pais: 'ES',
      },
      lineas: [
        {
          id: `l-${Date.now()}`,
          producto: '',
          cantidad: 1,
        },
      ],
      historialEstados: [
        {
          estado: 'Pendiente',
          fecha: new Date().toISOString().slice(0, 16).replace('T', ' '),
          nota: 'Creación manual de pedido',
        },
      ],
    };
  };

  const [form, setForm] = useState<Pedido>(crearEstadoInicial);
  const [notaCambioEstado, setNotaCambioEstado] = useState('');
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [copiado, setCopiado] = useState(false);
  const [mostrarEtiqueta, setMostrarEtiqueta] = useState(false);
  const [confirmarEliminar, setConfirmarEliminar] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [seleccionadosTraslado, setSeleccionadosTraslado] = useState<Set<string>>(new Set());
  const [lineasParaModalTraslado, setLineasParaModalTraslado] = useState<LineaPedido[] | null>(
    null
  );
  const [lineaPendienteEliminar, setLineaPendienteEliminar] = useState<{
    idx: number;
    linea: LineaPedido;
  } | null>(null);

  useEffect(() => {
    setForm(crearEstadoInicial());
    setNotaCambioEstado('');
    setErrores({});
    setSeleccionadosTraslado(new Set());
    setLineasParaModalTraslado(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [esNuevo, pedidoSeleccionadoId]);

  // Sincronizar si un traslado o entrega de envío actualiza el pedido en Firestore en tiempo real
  useEffect(() => {
    if (!pedidoOriginal) return;
    setForm((prev) => {
      if (prev.id !== pedidoOriginal.id) return prev;

      const origTrasladosLen = pedidoOriginal.historialTraslados?.length ?? 0;
      const prevTrasladosLen = prev.historialTraslados?.length ?? 0;
      if (origTrasladosLen > prevTrasladosLen) {
        return {
          ...prev,
          estado: pedidoOriginal.estado,
          lineas: structuredClone(pedidoOriginal.lineas),
          historialEstados: structuredClone(pedidoOriginal.historialEstados),
          historialTraslados: structuredClone(pedidoOriginal.historialTraslados),
        };
      }

      const origHistLen = pedidoOriginal.historialEstados?.length ?? 0;
      const prevHistLen = prev.historialEstados?.length ?? 0;
      const origById = new Map((pedidoOriginal.lineas || []).map((l) => [l.id, l]));
      let lineasCambiaron = false;
      const lineasSincronizadas = normalizarNumeracionLineasPedido(
        (prev.lineas || []).map((l) => {
          const origL = origById.get(l.id);
          if (!origL) return l;
          if (
            origL.envioId !== l.envioId ||
            origL.entregado !== l.entregado ||
            origL.entregadoEn !== l.entregadoEn ||
            origL.numeroBultoPedido !== l.numeroBultoPedido
          ) {
            lineasCambiaron = true;
            return {
              ...l,
              numeroBultoPedido: origL.numeroBultoPedido,
              envioId: origL.envioId,
              entregado: origL.entregado,
              entregadoEn: origL.entregadoEn,
            };
          }
          return l;
        })
      );

      const origImpJson = JSON.stringify(pedidoOriginal.imputacionesEnvio || []);
      const prevImpJson = JSON.stringify(prev.imputacionesEnvio || []);
      const imputacionesCambiaron = origImpJson !== prevImpJson;

      if (
        lineasCambiaron ||
        imputacionesCambiaron ||
        origHistLen > prevHistLen ||
        pedidoOriginal.estado !== prev.estado
      ) {
        const siguientesImputacionesEnvio = imputacionesCambiaron
          ? structuredClone(pedidoOriginal.imputacionesEnvio || [])
          : prev.imputacionesEnvio || [];
        const totalesSync = calcularTotalesPedido(
          siguientesImputacionesEnvio,
          prev.imputacionesManuales || []
        );

        return {
          ...prev,
          estado: origHistLen > prevHistLen ? pedidoOriginal.estado : prev.estado,
          historialEstados:
            origHistLen > prevHistLen
              ? structuredClone(pedidoOriginal.historialEstados)
              : prev.historialEstados,
          lineas: lineasCambiaron ? lineasSincronizadas : prev.lineas,
          imputacionesEnvio: siguientesImputacionesEnvio,
          importeTotal: totalesSync.importeTotal,
          personaEnvio: totalesSync.personaEnvio,
        };
      }

      return prev;
    });
  }, [pedidoOriginal]);

  if (!esNuevo && !pedidoOriginal) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          No se ha encontrado el pedido seleccionado.
        </p>
        <button
          type="button"
          onClick={() => setVista('pedidos')}
          className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
        >
          Volver al listado
        </button>
      </div>
    );
  }

  const avisosActuales = esNuevo ? [] : avisosPorPedido.get(form.id) || [];
  const provinciaCalculada = obtenerProvinciaDesdeCP(
    form.destinatario.codigoPostal,
    form.destinatario.pais
  );

  const totalesCalculados = useMemo(
    () =>
      calcularTotalesPedido(form.imputacionesEnvio || [], form.imputacionesManuales || []),
    [form.imputacionesEnvio, form.imputacionesManuales]
  );

  const agregarImputacionManual = () => {
    setForm((prev) => {
      const actuales = prev.imputacionesManuales || [];
      if (actuales.length >= 20) return prev;
      return {
        ...prev,
        imputacionesManuales: [
          ...actuales,
          {
            id: `man-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            persona: '',
            importe: 0,
            concepto: '',
          },
        ],
      };
    });
  };

  const actualizarImputacionManual = (
    id: string,
    campo: 'persona' | 'importe' | 'concepto',
    valor: string | number
  ) => {
    setForm((prev) => ({
      ...prev,
      imputacionesManuales: (prev.imputacionesManuales || []).map((m) =>
        m.id === id ? { ...m, [campo]: valor } : m
      ),
    }));
  };

  const eliminarImputacionManual = (id: string) => {
    setForm((prev) => ({
      ...prev,
      imputacionesManuales: (prev.imputacionesManuales || []).filter((m) => m.id !== id),
    }));
  };

  const limpiarYNormalizarFormulario = (mostrarNotificacion: boolean = true) => {
    setForm((prev) => ({
      ...prev,
      referencia: prev.referencia.trim().toUpperCase(),
      imputacionesManuales: (prev.imputacionesManuales || []).map((m) => ({
        ...m,
        persona: m.persona ? formatearNombrePropio(m.persona) : '',
        concepto: m.concepto ? repararMojibake(limpiarValorTexto(m.concepto)) : undefined,
      })),
      notas: repararMojibake(limpiarValorTexto(prev.notas)),
      destinatario: normalizarDestinatario(prev.destinatario),
      lineas: prev.lineas.map((l) => ({
        ...l,
        producto: repararMojibake(l.producto).trim(),
        cantidad: Math.max(1, Number(l.cantidad) || 1),
      })),
    }));

    if (mostrarNotificacion) {
      agregarToast({
        tipo: 'info',
        titulo: 'Campos limpiados y normalizados',
        descripcion: 'Se han aplicado reglas de codificación, CP, teléfono y formato Título.',
      });
    }
  };

  const agregarLinea = () => {
    setForm((prev) => ({
      ...prev,
      lineas: [
        ...prev.lineas,
        { id: `l-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, producto: '', cantidad: 1 },
      ],
    }));
  };

  const actualizarLinea = (idx: number, campo: keyof LineaPedido, valor: string | number) => {
    setForm((prev) => ({
      ...prev,
      lineas: prev.lineas.map((l, i) => (i === idx ? { ...l, [campo]: valor } : l)),
    }));
  };

  const ejecutarEliminarLinea = (idx: number) => {
    const lineaEliminada = form.lineas[idx];
    if (lineaEliminada) {
      setSeleccionadosTraslado((prev) => {
        if (!prev.has(lineaEliminada.id)) return prev;
        const next = new Set(prev);
        next.delete(lineaEliminada.id);
        return next;
      });
    }
    setForm((prev) => ({
      ...prev,
      lineas: prev.lineas.filter((_, i) => i !== idx),
    }));
  };

  const solicitarEliminarLinea = (idx: number) => {
    const linea = form.lineas[idx];
    if (linea?.envioId) {
      setLineaPendienteEliminar({ idx, linea });
      return;
    }
    ejecutarEliminarLinea(idx);
  };

  const puedeTrasladarPedido = !esNuevo && !soloLecturaOperador && Boolean(pedidoOriginal);

  const lineasGuardadasMap = useMemo(() => {
    const map = new Map<string, LineaPedido>();
    if (!pedidoOriginal) return map;
    for (const l of pedidoOriginal.lineas || []) {
      if (l.producto.trim() !== '') {
        map.set(l.id, l);
      }
    }
    return map;
  }, [pedidoOriginal]);

  const lineasTrasladables = useMemo(() => {
    if (!puedeTrasladarPedido) return [];
    return form.lineas
      .map((l) => lineasGuardadasMap.get(l.id))
      .filter((l): l is LineaPedido => Boolean(l));
  }, [puedeTrasladarPedido, form.lineas, lineasGuardadasMap]);

  const todasTrasladablesSeleccionadas =
    lineasTrasladables.length > 0 &&
    lineasTrasladables.every((l) => seleccionadosTraslado.has(l.id));

  const toggleSeleccionarTodasLineas = () => {
    if (todasTrasladablesSeleccionadas) {
      setSeleccionadosTraslado(new Set());
    } else {
      setSeleccionadosTraslado(new Set(lineasTrasladables.map((l) => l.id)));
    }
  };

  const toggleSeleccionLinea = (lineaId: string) => {
    setSeleccionadosTraslado((prev) => {
      const next = new Set(prev);
      if (next.has(lineaId)) next.delete(lineaId);
      else next.add(lineaId);
      return next;
    });
  };

  const abrirModalTrasladoSeleccionados = () => {
    const seleccion = lineasTrasladables.filter((l) => seleccionadosTraslado.has(l.id));
    if (seleccion.length === 0) return;
    setLineasParaModalTraslado(seleccion);
  };

  const handleConfirmarTraslado = async ({
    destinoId,
    lineasATrasladar,
  }: {
    destinoId: number;
    lineasATrasladar: SolicitudTrasladoLinea[];
  }) => {
    const res = await trasladarProductos({
      origenId: form.id,
      destinoId,
      lineasATrasladar,
    });
    setForm((prev) => ({
      ...prev,
      lineas: res.origenLineasActualizadas,
      historialTraslados: res.origenHistorialActualizado,
      imputacionesEnvio: res.origenImputacionesEnvio,
      importeTotal: res.origenImporteTotal,
      personaEnvio: res.origenPersonaEnvio,
    }));
    setSeleccionadosTraslado(new Set());
    setErrores((prev) => {
      if (!prev.lineas) return prev;
      const copia = { ...prev };
      delete copia.lineas;
      return copia;
    });
  };

  const validarFormulario = (pedidoNormalizado: Pedido): Record<string, string> => {
    const errs: Record<string, string> = {};

    if (!pedidoNormalizado.id || isNaN(pedidoNormalizado.id) || pedidoNormalizado.id <= 0) {
      errs.id = 'El ID debe ser un número entero positivo.';
    } else if (esNuevo && pedidos.some((p) => p.id === pedidoNormalizado.id)) {
      errs.id = `Ya existe un pedido con el ID #${pedidoNormalizado.id}.`;
    }

    if (!validarReferencia(pedidoNormalizado.referencia)) {
      errs.referencia = 'La referencia debe tener exactamente 9 letras mayúsculas (A-Z).';
    } else {
      const refDuplicada = pedidos.some(
        (p) =>
          p.referencia.toUpperCase() === pedidoNormalizado.referencia.toUpperCase() &&
          (esNuevo || p.id !== pedidoNormalizado.id)
      );
      if (refDuplicada) {
        errs.referencia = 'Esta referencia ya pertenece a otro pedido.';
      }
    }

    const lineasValidas = pedidoNormalizado.lineas.filter((l) => l.producto.trim() !== '');
    if (lineasValidas.length === 0) {
      errs.lineas = 'Debes añadir al menos un producto con descripción.';
    }

    return errs;
  };

  const handleGuardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (soloLecturaOperador || guardando) return;

    // Normalizar automáticamente antes de validar y guardar
    const destLimpio = normalizarDestinatario(form.destinatario);
    const lineasLimpias = normalizarNumeracionLineasPedido(
      form.lineas
        .map((l) => ({
          ...l,
          producto: repararMojibake(l.producto).trim(),
          cantidad: Math.max(1, Number(l.cantidad) || 1),
        }))
        .filter((l) => l.producto !== '')
    );

    const historial = [...(form.historialEstados || [])];
    if (!esNuevo && pedidoOriginal && pedidoOriginal.estado !== form.estado) {
      historial.push({
        estado: form.estado,
        fecha: new Date().toISOString().slice(0, 16).replace('T', ' '),
        nota: notaCambioEstado.trim() || undefined,
      });
    } else if (esNuevo && notaCambioEstado.trim()) {
      historial[0] = {
        ...historial[0],
        estado: form.estado,
        nota: notaCambioEstado.trim(),
      };
    }

    const manualesLimpias = sanitizarListaImputacionesManuales(
      (form.imputacionesManuales || []).map((m) => ({
        ...m,
        persona: m.persona ? formatearNombrePropio(m.persona) : '',
        importe: redondearImporte(Number(m.importe) || 0),
        concepto: m.concepto ? repararMojibake(limpiarValorTexto(m.concepto)) : undefined,
      }))
    );
    const { importeTotal: totalFinalCalculado, personaEnvio: personaFinalCalculada } =
      calcularTotalesPedido(form.imputacionesEnvio || [], manualesLimpias);

    const pedidoFinal: Pedido = {
      ...form,
      referencia: form.referencia.trim().toUpperCase(),
      imputacionesEnvio: form.imputacionesEnvio || [],
      imputacionesManuales: manualesLimpias,
      importeTotal: totalFinalCalculado,
      personaEnvio: personaFinalCalculada || undefined,
      transportista: form.transportista?.trim() || 'Nacex',
      notas: repararMojibake(limpiarValorTexto(form.notas)),
      destinatario: destLimpio,
      lineas: lineasLimpias,
      historialEstados: historial,
    };

    const errs = validarFormulario(pedidoFinal);
    setErrores(errs);
    if (Object.keys(errs).length > 0) {
      agregarToast({
        tipo: 'error',
        titulo: 'Revisa los campos marcados',
        descripcion: Object.values(errs)[0],
      });
      return;
    }

    setGuardando(true);
    try {
      await guardarPedido(pedidoFinal, esNuevo);
      setVista('pedidos');
    } finally {
      setGuardando(false);
    }
  };

  const copiarDireccion = async () => {
    const d = form.destinatario;
    const texto = [
      `${d.nombre} ${d.apellidos}`.trim(),
      d.direccion,
      `${d.codigoPostal} ${d.ciudad}`,
      `${provinciaCalculada} (${d.pais})`,
      d.telefono ? `Tel: ${d.telefono}` : '',
      d.email ? `Email: ${d.email}` : '',
      `Ref: ${form.referencia} (Pedido #${form.id})`,
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
      agregarToast({
        tipo: 'exito',
        titulo: 'Dirección copiada al portapapeles',
      });
    } catch {
      agregarToast({
        tipo: 'aviso',
        titulo: 'No se pudo acceder al portapapeles',
      });
    }
  };

  return (
    <form onSubmit={handleGuardar} className="mx-auto w-full max-w-3xl space-y-6" noValidate>
      {/* Cabecera de acciones */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setVista('pedidos')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Volver al listado</span>
          </button>

          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {esNuevo ? 'Nuevo pedido' : `Pedido #${form.id}`}
              </h2>
              <EstadoBadge estado={form.estado} compacto />
              {(() => {
                if (esNuevo) return null;
                const estadoIncompleto = formatearEstadoIncompletoPedido(form);
                if (!estadoIncompleto.esIncompleto) return null;
                return (
                  <span className="inline-flex items-center gap-1 rounded-md border border-orange-300 bg-orange-50 px-2.5 py-0.5 text-xs font-bold text-orange-800 tabular-nums dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{estadoIncompleto.textoBadge}</span>
                  </span>
                );
              })()}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Referencia <span className="font-mono">{form.referencia || '—'}</span>
              {form.fecha ? ` · ${form.fecha}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!soloLecturaOperador && (
            <button
              type="button"
              onClick={() => limpiarYNormalizarFormulario(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>Limpiar y normalizar</span>
            </button>
          )}

          <button
            type="button"
            onClick={copiarDireccion}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {copiado ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Copiar dirección de envío</span>
          </button>

          {!esNuevo && (
            <button
              type="button"
              onClick={() => setMostrarEtiqueta(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Imprimir etiqueta</span>
            </button>
          )}

          {!soloLecturaOperador && (
            <button
              type="submit"
              disabled={guardando}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {guardando ? 'Guardando...' : esNuevo ? 'Crear pedido' : 'Guardar cambios'}
              </span>
            </button>
          )}
        </div>
      </div>

      {soloLecturaOperador && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200">
          Este pedido ya figura como <strong>Entregado</strong>. Los operadores pueden consultarlo
          e imprimir su etiqueta, pero solo un administrador puede modificarlo o eliminarlo.
        </div>
      )}

      {/* Avisos de calidad en el pedido */}
      {avisosActuales.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/50"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              <div>
                <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                  Avisos de calidad detectados en este pedido
                </h3>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-amber-800 dark:text-amber-300">
                  {avisosActuales.map((a, idx) => (
                    <li key={idx}>{a.mensaje}</li>
                  ))}
                </ul>
              </div>
            </div>
            {form.avisosImportacion && form.avisosImportacion.length > 0 && (
              <button
                type="button"
                onClick={() => setForm((prev) => ({ ...prev, avisosImportacion: [] }))}
                className="shrink-0 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-900/40 dark:text-amber-200"
              >
                Marcar revisado
              </button>
            )}
          </div>
        </div>
      )}

      <div className="space-y-6">
        {/* 1. Identificación y logística */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-4 text-base font-semibold text-slate-900 dark:text-slate-100">
            Identificación y logística
          </h3>

          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="campo-id"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  ID Pedido *
                </label>
                <input
                  id="campo-id"
                  type="number"
                  disabled={!esNuevo}
                  value={form.id}
                  onChange={(e) => setForm((prev) => ({ ...prev, id: Number(e.target.value) }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:disabled:bg-slate-800/50"
                />
                {errores.id && <p className="mt-1 text-xs text-red-600">{errores.id}</p>}
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="campo-fecha"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Fecha
                  </label>
                  {!soloLecturaOperador && (
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({ ...prev, fecha: obtenerFechaLocalHoy() }))
                      }
                      className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Fecha de hoy
                    </button>
                  )}
                </div>
                <input
                  id="campo-fecha"
                  type="date"
                  value={form.fecha || ''}
                  onChange={(e) => setForm((prev) => ({ ...prev, fecha: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="campo-referencia"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Referencia (9 letras) *
              </label>
              <input
                id="campo-referencia"
                type="text"
                maxLength={9}
                value={form.referencia}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    referencia: e.target.value.toUpperCase().replace(/[^A-Z]/g, ''),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm tracking-wider text-slate-900 uppercase focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
              {errores.referencia && (
                <p className="mt-1 text-xs text-red-600">{errores.referencia}</p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="campo-importe"
                  className="block text-xs font-bold text-red-700 dark:text-red-400"
                >
                  Importe (€)
                </label>
                <input
                  id="campo-importe"
                  type="text"
                  readOnly
                  value={totalesCalculados.importeTotal.toFixed(2)}
                  className="mt-1 w-full rounded-lg border border-red-300 bg-red-50/40 px-3 py-2 font-mono text-sm font-bold text-red-700 tabular-nums focus:outline-none dark:border-red-800/80 dark:bg-red-950/20 dark:text-red-400"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Calculado automáticamente desde envíos y líneas manuales
                </p>
              </div>

              <div>
                <label
                  htmlFor="campo-persona-envio"
                  className="block text-xs font-bold text-red-700 dark:text-red-400"
                >
                  Persona de envío
                </label>
                <input
                  id="campo-persona-envio"
                  type="text"
                  readOnly
                  value={totalesCalculados.personaEnvio || '—'}
                  className="mt-1 w-full rounded-lg border border-red-300 bg-red-50/40 px-3 py-2 text-sm font-bold text-red-700 focus:outline-none dark:border-red-800/80 dark:bg-red-950/20 dark:text-red-400"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Calculada desde los envíos del pedido y líneas manuales
                </p>
              </div>
            </div>

            {/* Desglose automático de envíos de este pedido + imputaciones manuales */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold tracking-wide text-slate-700 uppercase dark:text-slate-200">
                    Envíos de este pedido
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Desglose por envío y persona. Las líneas procedentes de envíos solo se editan
                    en su envío.
                  </p>
                </div>

                {!soloLecturaOperador && (
                  <button
                    type="button"
                    disabled={(form.imputacionesManuales?.length || 0) >= 20}
                    onClick={agregarImputacionManual}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40 dark:border-red-800/80 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>+ Añadir importe y persona</span>
                  </button>
                )}
              </div>

              {(form.imputacionesEnvio?.length || 0) === 0 &&
              (form.imputacionesManuales?.length || 0) === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-3 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
                  Este pedido todavía no tiene bultos asignados a ningún envío ni líneas manuales.
                  Asigna productos a un envío desde el Listado o pulsa &ldquo;+ Añadir importe y
                  persona&rdquo;.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {/* Filas procedentes de envíos (1 fila por combinación envío + persona, solo lectura) */}
                  {(form.imputacionesEnvio || []).map((imp, idx) => (
                    <div
                      key={`${imp.envioId}-${imp.persona}-${idx}`}
                      className="rounded-lg border border-slate-200 bg-white p-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => abrirDetalleEnvio(imp.envioId)}
                            className="inline-flex items-center gap-1 font-mono font-bold text-blue-600 hover:underline dark:text-blue-400"
                          >
                            <Truck className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              Envío #{imp.envioId} ({imp.envioReferencia})
                            </span>
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </button>
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            Desde envío #{imp.envioId}
                          </span>
                          <EstadoBadge estado={imp.estado} compacto />
                          {imp.fecha && (
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {imp.fecha}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-3">
                          <span className="font-bold text-red-700 dark:text-red-400">
                            {imp.persona || 'Sin persona'}
                          </span>
                          <span className="font-mono font-bold text-red-700 tabular-nums dark:text-red-400">
                            {formatearImporteEUR(imp.importe)}
                          </span>
                          <button
                            type="button"
                            onClick={() => abrirDetalleEnvio(imp.envioId)}
                            className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                          >
                            Editar en envío
                          </button>
                        </div>
                      </div>

                      {imp.bultos && imp.bultos.length > 0 && (
                        <ul className="mt-2 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2 dark:border-slate-800">
                          {imp.bultos.map((b, bIdx) => (
                            <li
                              key={`${b.numeroBulto}-${bIdx}`}
                              className="inline-flex items-center gap-1.5 rounded-md bg-slate-50 px-2 py-1 text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            >
                              <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                Bulto {b.numeroBulto}
                              </span>
                              <span>·</span>
                              <span>
                                {b.cantidad} × {b.producto}
                              </span>
                              <span className="font-mono font-semibold text-red-700 tabular-nums dark:text-red-400">
                                ({formatearImporteEUR(b.importe)})
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}

                  {/* Filas manuales adicionales */}
                  {(form.imputacionesManuales || []).map((manual, idx) => (
                    <div
                      key={manual.id}
                      className="rounded-lg border border-amber-200/80 bg-white p-3 text-xs dark:border-amber-900/60 dark:bg-slate-900"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                          Manual #{idx + 1}
                        </span>
                        {!soloLecturaOperador && (
                          <button
                            type="button"
                            onClick={() => eliminarImputacionManual(manual.id)}
                            aria-label={`Eliminar línea manual ${idx + 1}`}
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <div>
                          <label
                            htmlFor={`man-persona-${manual.id}`}
                            className="block text-[11px] font-bold text-red-700 dark:text-red-400"
                          >
                            Persona de envío
                          </label>
                          <input
                            id={`man-persona-${manual.id}`}
                            type="text"
                            maxLength={120}
                            disabled={soloLecturaOperador}
                            value={manual.persona}
                            onChange={(e) =>
                              actualizarImputacionManual(manual.id, 'persona', e.target.value)
                            }
                            placeholder="Responsable..."
                            className="mt-1 w-full rounded-lg border border-red-300 bg-white px-2.5 py-1.5 text-xs font-bold text-red-700 placeholder:font-normal placeholder:text-slate-400 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`man-importe-${manual.id}`}
                            className="block text-[11px] font-bold text-red-700 dark:text-red-400"
                          >
                            Importe (€)
                          </label>
                          <input
                            id={`man-importe-${manual.id}`}
                            type="number"
                            step="0.01"
                            min="0"
                            disabled={soloLecturaOperador}
                            value={manual.importe}
                            onChange={(e) =>
                              actualizarImputacionManual(
                                manual.id,
                                'importe',
                                e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            className="mt-1 w-full rounded-lg border border-red-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold text-red-700 tabular-nums focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`man-concepto-${manual.id}`}
                            className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                          >
                            Concepto / nota (opcional)
                          </label>
                          <input
                            id={`man-concepto-${manual.id}`}
                            type="text"
                            maxLength={160}
                            disabled={soloLecturaOperador}
                            value={manual.concepto || ''}
                            onChange={(e) =>
                              actualizarImputacionManual(manual.id, 'concepto', e.target.value)
                            }
                            placeholder="Ej. envío extra, ajuste..."
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5 text-xs dark:border-slate-700">
                <span className="font-bold text-red-700 dark:text-red-400">
                  Total pedido: {formatearImporteEUR(totalesCalculados.importeTotal)}
                </span>
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Personas de envío:{' '}
                  <strong className="font-bold text-red-700 dark:text-red-400">
                    {totalesCalculados.personaEnvio || '—'}
                  </strong>
                </span>
              </div>
            </div>

            <div>
              <label
                htmlFor="campo-estado"
                className="block text-xs font-bold text-red-700 dark:text-red-400"
              >
                Estado del envío
              </label>
              <select
                id="campo-estado"
                value={form.estado}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, estado: e.target.value as EstadoPedido }))
                }
                className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-bold text-red-700 focus:border-red-500 focus:outline-none dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400"
              >
                {ESTADOS_PEDIDO.map((est) => (
                  <option key={est} value={est}>
                    {est}
                  </option>
                ))}
              </select>
              {(esNuevo || (pedidoOriginal && pedidoOriginal.estado !== form.estado)) && (
                <input
                  type="text"
                  value={notaCambioEstado}
                  onChange={(e) => setNotaCambioEstado(e.target.value)}
                  placeholder="Nota para el historial de estado (opcional)..."
                  className="mt-2 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                />
              )}
            </div>

            <div>
              <label
                htmlFor="campo-transportista"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Transportista
              </label>
              <input
                id="campo-transportista"
                list="lista-transportistas"
                type="text"
                value={form.transportista || ''}
                onChange={(e) => setForm((prev) => ({ ...prev, transportista: e.target.value }))}
                placeholder="Nacex"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
              <datalist id="lista-transportistas">
                {TRANSPORTISTAS_HABITUALES.map((tr) => (
                  <option key={tr} value={tr} />
                ))}
              </datalist>
            </div>

            <div>
              <label
                htmlFor="campo-seguimiento"
                className="block text-xs font-bold text-red-700 dark:text-red-400"
              >
                Nº de seguimiento
              </label>
              <input
                id="campo-seguimiento"
                type="text"
                value={form.numeroSeguimiento || ''}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, numeroSeguimiento: e.target.value }))
                }
                placeholder="Código de tracking..."
                className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 font-mono text-sm font-bold text-red-700 placeholder:font-normal placeholder:text-slate-400 focus:border-red-500 focus:outline-none dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400 dark:placeholder:text-slate-500"
              />
            </div>

            <div>
              <label
                htmlFor="campo-notas"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Notas internas / entrega
              </label>
              <textarea
                id="campo-notas"
                rows={3}
                value={form.notas}
                onChange={(e) => setForm((prev) => ({ ...prev, notas: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
          </div>
        </section>

        {/* 2. Productos del pedido */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Productos del pedido
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Un pedido puede agrupar varias líneas con distinta cantidad
              </p>
            </div>
            <button
              type="button"
              onClick={agregarLinea}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Añadir línea</span>
            </button>
          </div>

          {/* Aviso si el pedido se quedó sin productos tras un traslado */}
          {!esNuevo && form.lineas.length === 0 && (
            <div
              role="status"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle
                  className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
                <span className="font-semibold">
                  El pedido #{form.id} se ha quedado sin productos.
                </span>
              </div>
              {esAdmin && (
                <button
                  type="button"
                  onClick={() => setConfirmarEliminar(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Eliminar pedido vacío</span>
                </button>
              )}
            </div>
          )}

          {/* Barra de selección múltiple para trasladar */}
          {puedeTrasladarPedido && lineasTrasladables.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/50">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={todasTrasladablesSeleccionadas}
                  onChange={toggleSeleccionarTodasLineas}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Seleccionar todos</span>
              </label>

              <button
                type="button"
                disabled={seleccionadosTraslado.size === 0}
                onClick={abrirModalTrasladoSeleccionados}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Trasladar seleccionados ({seleccionadosTraslado.size})</span>
              </button>
            </div>
          )}

          <datalist id="catalogo-productos-fotocine">
            {CATALOGO_PRODUCTOS_SUGERIDOS.map((prod) => (
              <option key={prod} value={prod} />
            ))}
          </datalist>

          <div className="space-y-2.5">
            {form.lineas.map((linea, idx) => {
              const lineaGuardada = lineasGuardadasMap.get(linea.id);
              const estaMarcada = seleccionadosTraslado.has(linea.id);
              const envioAsignado = linea.envioId
                ? envios.find((e) => e.id === linea.envioId)
                : undefined;
              const bultoAsignado = envioAsignado?.bultos?.find(
                (b) =>
                  b.pedidoId === form.id &&
                  (b.lineaId ? b.lineaId === linea.id : b.producto === linea.producto)
              );

              const totalBultosPedido = form.lineas.length;
              const numeroBultoPedido = idx + 1;

              return (
                <div key={linea.id} className="space-y-1">
                  <div className="flex items-center gap-2">
                    {puedeTrasladarPedido && (
                      <input
                        type="checkbox"
                        aria-label={`Seleccionar producto ${linea.producto || idx + 1} para trasladar`}
                        disabled={!lineaGuardada}
                        checked={estaMarcada}
                        onChange={() => toggleSeleccionLinea(linea.id)}
                        className="h-4 w-4 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-40"
                      />
                    )}
                    <div className="flex-1">
                      <label htmlFor={`linea-prod-${idx}`} className="sr-only">
                        Producto {idx + 1}
                      </label>
                      <input
                        id={`linea-prod-${idx}`}
                        list="catalogo-productos-fotocine"
                        type="text"
                        value={linea.producto}
                        onChange={(e) => actualizarLinea(idx, 'producto', e.target.value)}
                        onBlur={() =>
                          actualizarLinea(idx, 'producto', repararMojibake(linea.producto).trim())
                        }
                        placeholder="Nombre del equipo o accesorio..."
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                    </div>
                    <div className="w-24">
                      <label htmlFor={`linea-cant-${idx}`} className="sr-only">
                        Cantidad {idx + 1}
                      </label>
                      <input
                        id={`linea-cant-${idx}`}
                        type="number"
                        min={1}
                        value={linea.cantidad}
                        onChange={(e) =>
                          actualizarLinea(idx, 'cantidad', Math.max(1, Number(e.target.value) || 1))
                        }
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-right font-mono text-sm text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                    </div>
                    {puedeTrasladarPedido && (
                      <button
                        type="button"
                        disabled={!lineaGuardada}
                        onClick={() => {
                          if (lineaGuardada) {
                            setLineasParaModalTraslado([lineaGuardada]);
                          }
                        }}
                        title={
                          lineaGuardada
                            ? 'Trasladar este producto a otro pedido'
                            : 'Guarda el pedido antes de trasladar líneas nuevas'
                        }
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <ArrowLeftRight
                          className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400"
                          aria-hidden="true"
                        />
                        <span className="hidden sm:inline">Trasladar</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => solicitarEliminarLinea(idx)}
                      disabled={form.lineas.length <= 1}
                      aria-label={`Eliminar línea ${idx + 1}`}
                      className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pl-6">
                    <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      Bulto {numeroBultoPedido} de {totalBultosPedido}
                    </span>

                    {linea.envioId && (
                      <button
                        type="button"
                        onClick={() => abrirDetalleEnvio(linea.envioId!)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
                      >
                        <Truck className="h-3 w-3" aria-hidden="true" />
                        <span>
                          Envío #{linea.envioId}
                          {bultoAsignado ? ` · Bulto ${bultoAsignado.numeroBulto}` : ''}
                        </span>
                      </button>
                    )}

                    {!esNuevo && linea.entregado === true && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>
                          Entregado
                          {linea.entregadoEn
                            ? ` · ${formatearFechaHoraHistorial(linea.entregadoEn)}`
                            : ''}
                        </span>
                      </span>
                    )}

                    {!esNuevo && linea.entregado !== true && (
                      <span className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
                        Sin entregar
                      </span>
                    )}

                    {!esNuevo &&
                      envioAsignado &&
                      (() => {
                        const personaBulto = bultoAsignado
                          ? obtenerPersonaEfectivaBulto(bultoAsignado, envioAsignado)
                          : '';
                        const clavePersona = normalizarPersonaEnvio(personaBulto);
                        const entregaDoc = entregasNacex.find(
                          (ent) =>
                            ent.envioId === linea.envioId &&
                            ent.pedidoId === form.id &&
                            (clavePersona ? ent.personaClave === clavePersona : true)
                        );

                        if (entregaDoc?.estado === 'Entregado') {
                          return (
                            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>
                                Entregado a Nacex por{' '}
                                {entregaDoc.entregadoANacexPor || personaBulto || 'Persona'}
                                {entregaDoc.entregadoANacexEn
                                  ? ` (${formatearFechaHoraHistorial(entregaDoc.entregadoANacexEn)})`
                                  : ''}
                                {entregaDoc.registradoPor
                                  ? ` · Reg. ${entregaDoc.registradoPor}`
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
                            <span className="inline-flex items-center rounded-md border border-orange-300 bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300">
                              Pendiente de entregar a Nacex
                            </span>
                          );
                        }

                        return null;
                      })()}
                  </div>
                </div>
              );
            })}
          </div>
          {errores.lineas && <p className="mt-2 text-xs text-red-600">{errores.lineas}</p>}
        </section>

        {/* Historial de estados */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-3 text-base font-semibold text-slate-900 dark:text-slate-100">
            Historial de estados
          </h3>
          <ol className="space-y-3 border-l border-slate-200 pl-4 dark:border-slate-700">
            {(form.historialEstados || []).map((item, idx) => (
              <li key={idx} className="relative text-xs">
                <div className="flex items-center justify-between gap-2">
                  <EstadoBadge estado={item.estado} compacto />
                  <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                    {formatearFechaHoraHistorial(item.fecha)}
                  </span>
                </div>
                {item.usuario && (
                  <p className="mt-1 font-medium text-emerald-700 dark:text-emerald-400">
                    Marcado por: {item.usuario}
                  </p>
                )}
                {item.nota && (
                  <p className="mt-1 text-slate-600 dark:text-slate-400">{item.nota}</p>
                )}
              </li>
            ))}
          </ol>
        </section>

        {/* Traslados de productos */}
        {!esNuevo && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center gap-2">
              <ArrowLeftRight className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Traslados de productos
              </h3>
            </div>

            {!form.historialTraslados || form.historialTraslados.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No hay traslados registrados en este pedido.
              </p>
            ) : (
              <ol className="space-y-2.5 border-l border-slate-200 pl-4 dark:border-slate-700">
                {form.historialTraslados.map((item, idx) => {
                  const productosTxt = (item.productos || [])
                    .map((p) => `${p.cantidad} × ${p.nombre}`)
                    .join(', ');
                  const preposicion = item.tipo === 'salida' ? 'al pedido' : 'desde el pedido';
                  return (
                    <li key={idx} className="text-xs text-slate-700 dark:text-slate-300">
                      <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                        {formatearFechaHoraHistorial(item.fecha)}
                      </span>{' '}
                      ·{' '}
                      <strong className="font-semibold text-slate-900 dark:text-slate-100">
                        {item.usuario}
                      </strong>{' '}
                      trasladó{' '}
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {productosTxt}
                      </span>{' '}
                      {preposicion}{' '}
                      <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                        #{item.pedidoRelacionadoId}
                      </span>
                      {item.pedidoRelacionadoReferencia ? (
                        <span className="ml-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          ({item.pedidoRelacionadoReferencia})
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        )}

        {!esNuevo && esAdmin && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setConfirmarEliminar(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Eliminar pedido</span>
            </button>
          </div>
        )}
      </div>

      {pedidoOriginal && (
        <ModalTrasladarProductos
          abierto={lineasParaModalTraslado !== null && lineasParaModalTraslado.length > 0}
          pedidoOrigen={pedidoOriginal}
          lineasSeleccionadas={lineasParaModalTraslado || []}
          todosLosPedidos={pedidos}
          esAdmin={esAdmin}
          onCerrar={() => setLineasParaModalTraslado(null)}
          onConfirmarTraslado={handleConfirmarTraslado}
        />
      )}

      <EtiquetaImprimibleModal
        pedido={mostrarEtiqueta ? form : null}
        onCerrar={() => setMostrarEtiqueta(false)}
      />

      <ModalConfirmacion
        abierto={confirmarEliminar}
        titulo={`¿Eliminar pedido #${form.id}?`}
        mensaje={
          form.lineas.some((l) => Boolean(l.envioId))
            ? 'Este pedido tiene productos incluidos en envíos activos. Al eliminarlo, esos bultos también se quitarán automáticamente de sus envíos. Esta acción no se puede deshacer.'
            : 'Esta acción eliminará el pedido y todas sus líneas de producto de Firestore. No se puede deshacer.'
        }
        textoConfirmar="Eliminar pedido"
        onConfirmar={() => {
          setConfirmarEliminar(false);
          void eliminarPedido(form.id);
        }}
        onCancelar={() => setConfirmarEliminar(false)}
      />

      <ModalConfirmacion
        abierto={lineaPendienteEliminar !== null}
        titulo="Este producto pertenece a un envío"
        mensaje={
          lineaPendienteEliminar
            ? `La línea "${lineaPendienteEliminar.linea.producto}" está asignada al envío #${lineaPendienteEliminar.linea.envioId}. Si la eliminas y guardas los cambios, el bulto se quitará automáticamente del envío.`
            : ''
        }
        textoConfirmar="Eliminar línea"
        variante="aviso"
        onConfirmar={() => {
          if (lineaPendienteEliminar) {
            ejecutarEliminarLinea(lineaPendienteEliminar.idx);
          }
          setLineaPendienteEliminar(null);
        }}
        onCancelar={() => setLineaPendienteEliminar(null)}
      />
    </form>
  );
};
