import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Eye,
  Loader2,
  Package,
  Plus,
  Receipt,
  SlidersHorizontal,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { ModalConfirmacion } from './ModalConfirmacion';
import { useAuth } from '../context/AuthContext';
import {
  generarReferenciaEnvioAuto,
  obtenerFechaLocalHoy,
  usePedidos,
} from '../context/PedidosContext';
import {
  calcularImportesPorBulto,
  calcularSumaBultosEnvio,
  formatearImporteEUR,
  obtenerPersonaEfectivaBulto,
  obtenerPosicionBultoEnPedido,
  redondearImporte,
  tieneImportePropioBulto,
} from '../services/sincronizacion';
import {
  AnchoPapelTicket,
  BultoEnvio,
  ESTADOS_ENVIO,
  EstadoEnvio,
  FORMAS_PAGO_TICKET,
  FormaPagoTicket,
  SeleccionBultoItem,
} from '../types/pedido';
import {
  LineaTicketEntrada,
  MAX_LINEAS_TICKET,
  calcularImporteLineaCent,
  calcularTotalesTicket,
  centimosAEuros,
  formatearImporteTicket,
  formatearRedondeoTicket,
  normalizarDescuento,
  parsearPrecioEurosACentimos,
  sanitizarAnchoPapel,
} from '../utils/ticketCalculos';

interface LineaTicketFormRow {
  id: string;
  bultoKey?: string;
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

interface PreferenciasTicketUsuario {
  imprimirTicket: boolean;
  anchoPapel: AnchoPapelTicket;
}

function clavePrefsTicketUsuario(uid?: string): string {
  return `fotocine_ticket_prefs_v1_${uid || 'anon'}`;
}

function leerPrefsTicketUsuario(
  uid: string | undefined,
  anchoDefecto: AnchoPapelTicket
): PreferenciasTicketUsuario {
  try {
    const raw = localStorage.getItem(clavePrefsTicketUsuario(uid));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PreferenciasTicketUsuario>;
      return {
        imprimirTicket: Boolean(parsed.imprimirTicket),
        anchoPapel:
          parsed.anchoPapel === 58 || parsed.anchoPapel === 80
            ? parsed.anchoPapel
            : anchoDefecto,
      };
    }
  } catch {
    // Ignorar error de localStorage
  }
  return {
    imprimirTicket: false,
    anchoPapel: anchoDefecto,
  };
}

function guardarPrefsTicketUsuario(
  uid: string | undefined,
  prefs: PreferenciasTicketUsuario
): void {
  try {
    localStorage.setItem(clavePrefsTicketUsuario(uid), JSON.stringify(prefs));
  } catch {
    // Ignorar error de localStorage
  }
}

interface ModalGenerarEnvioProps {
  abierto: boolean;
  onCerrar: () => void;
}

export const ModalGenerarEnvio: React.FC<ModalGenerarEnvioProps> = ({ abierto, onCerrar }) => {
  const { userProfile } = useAuth();
  const {
    pedidos,
    envios,
    seleccionBultos,
    quitarDeSeleccionEnvio,
    crearEnvioDesdeSeleccion,
    configTicket,
    abrirVistaPreviaTicket,
  } = usePedidos();

  const [bultosLocales, setBultosLocales] = useState<SeleccionBultoItem[]>([]);
  const [bultosExpandidos, setBultosExpandidos] = useState<Set<string>>(new Set());
  const [referencia, setReferencia] = useState('');
  const [personaEnvio, setPersonaEnvio] = useState('');
  const [importe, setImporte] = useState<string>('');
  const [calcularDesdeBultos, setCalcularDesdeBultos] = useState(false);
  const [fecha, setFecha] = useState<string>(obtenerFechaLocalHoy);
  const [estado, setEstado] = useState<EstadoEnvio>('Enviado');
  const [confirmando, setConfirmando] = useState(false);
  const [confirmandoEntregaDirecta, setConfirmandoEntregaDirecta] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [errorModal, setErrorModal] = useState('');

  const [seccionTicketAbierta, setSeccionTicketAbierta] = useState(false);
  const [imprimirTicket, setImprimirTicket] = useState(false);
  const [lineasTicket, setLineasTicket] = useState<LineaTicketFormRow[]>([]);
  const [formaPagoTicket, setFormaPagoTicket] = useState<FormaPagoTicket>('');
  const [anchoPapelTicket, setAnchoPapelTicket] = useState<AnchoPapelTicket>(
    configTicket.anchoPapelDefecto
  );
  const [preciosConIgiTicket, setPreciosConIgiTicket] = useState<boolean>(
    configTicket.preciosConIgi
  );
  const [usarTotalTicketComoImporte, setUsarTotalTicketComoImporte] = useState(false);

  const construirFilasTicketDesdeBultos = (
    items: SeleccionBultoItem[],
    igiDefecto: number
  ): LineaTicketFormRow[] =>
    items.slice(0, MAX_LINEAS_TICKET).map((item) => {
      const clave = `${item.pedidoId}::${item.lineaId}`;
      return {
        id: `bulto-${clave}`,
        bultoKey: clave,
        pedidoId: item.pedidoId,
        numeroBultoPedido: item.numeroBultoPedido,
        totalBultosPedido: item.totalBultosPedido,
        descripcion: item.producto,
        unidadesStr: String(item.cantidad),
        precioStr: '',
        descuentoStr: '0',
        tipoIgi: igiDefecto,
        manual: false,
      };
    });

  useEffect(() => {
    if (!abierto) return;
    const prefs = leerPrefsTicketUsuario(userProfile?.uid, configTicket.anchoPapelDefecto);
    setBultosLocales(seleccionBultos.map((b) => ({ ...b })));
    setBultosExpandidos(new Set());
    setReferencia('');
    setPersonaEnvio('');
    setImporte('');
    setCalcularDesdeBultos(false);
    setFecha(obtenerFechaLocalHoy());
    setEstado('Enviado');
    setConfirmando(false);
    setConfirmandoEntregaDirecta(false);
    setGuardando(false);
    setErrorModal('');
    setImprimirTicket(prefs.imprimirTicket);
    setSeccionTicketAbierta(prefs.imprimirTicket);
    setAnchoPapelTicket(prefs.anchoPapel);
    setPreciosConIgiTicket(configTicket.preciosConIgi);
    setFormaPagoTicket('');
    setUsarTotalTicketComoImporte(false);
    setLineasTicket(
      construirFilasTicketDesdeBultos(seleccionBultos, configTicket.igiPorDefecto)
    );
  }, [
    abierto,
    seleccionBultos,
    userProfile?.uid,
    configTicket.anchoPapelDefecto,
    configTicket.igiPorDefecto,
    configTicket.preciosConIgi,
  ]);

  const personasSugeridas = useMemo(() => {
    const vistas = new Map<string, string>();
    for (const e of envios) {
      const p = (e.personaEnvio || '').trim();
      if (p && !vistas.has(p.toLowerCase())) vistas.set(p.toLowerCase(), p);
      for (const b of e.bultos || []) {
        const bp = (b.personaEnvio || '').trim();
        if (bp && !vistas.has(bp.toLowerCase())) vistas.set(bp.toLowerCase(), bp);
      }
    }
    return Array.from(vistas.values()).sort((a, b) => a.localeCompare(b, 'es'));
  }, [envios]);

  const sumaBultosCalculada = useMemo(
    () => calcularSumaBultosEnvio(bultosLocales),
    [bultosLocales]
  );

  const importesEfectivosPorNumero = useMemo(() => {
    const bultosPreview: BultoEnvio[] = bultosLocales.map((item, idx) => ({
      numeroBulto: idx + 1,
      pedidoId: item.pedidoId,
      pedidoReferencia: item.pedidoReferencia,
      producto: item.producto,
      cantidad: item.cantidad,
      lineaId: item.lineaId,
      ...(tieneImportePropioBulto(item) ? { importe: item.importe } : {}),
      ...(item.personaEnvio?.trim() ? { personaEnvio: item.personaEnvio.trim() } : {}),
    }));
    const impTotal = calcularDesdeBultos
      ? sumaBultosCalculada
      : importe.trim() === ''
        ? 0
        : redondearImporte(Number(importe) || 0);

    return calcularImportesPorBulto({
      importe: impTotal,
      bultos: bultosPreview,
      calcularImporteDesdeBultos: calcularDesdeBultos,
    });
  }, [bultosLocales, calcularDesdeBultos, sumaBultosCalculada, importe]);

  const pedidosMap = useMemo(
    () => new Map(pedidos.map((p) => [p.id, p])),
    [pedidos]
  );

  const { gruposPorPedido, resumenIncompletosModal } = useMemo(() => {
    const grupos: Array<{
      pedidoId: number;
      pedidoReferencia: string;
      totalPedido: number;
      items: Array<{ item: SeleccionBultoItem; idxGlobal: number; numPedido: number; totalPedido: number }>;
      faltantes: Array<{ numero: number; total: number; producto: string }>;
    }> = [];
    const indicePorPedido = new Map<number, number>();

    bultosLocales.forEach((item, idxGlobal) => {
      const ped = pedidosMap.get(item.pedidoId);
      const pos = ped ? obtenerPosicionBultoEnPedido(ped, item.lineaId, item.producto) : null;
      const numPedido = pos?.numero ?? item.numeroBultoPedido ?? 1;
      const totalPedido = pos?.total ?? item.totalBultosPedido ?? ped?.lineas.length ?? 1;

      let gIdx = indicePorPedido.get(item.pedidoId);
      if (gIdx === undefined) {
        gIdx = grupos.length;
        indicePorPedido.set(item.pedidoId, gIdx);
        grupos.push({
          pedidoId: item.pedidoId,
          pedidoReferencia: ped?.referencia || item.pedidoReferencia,
          totalPedido,
          items: [],
          faltantes: [],
        });
      }
      grupos[gIdx].items.push({ item, idxGlobal, numPedido, totalPedido });
    });

    const incompletos: Array<{
      pedidoId: number;
      pedidoReferencia: string;
      totalPedido: number;
      seleccionados: number;
      faltantes: Array<{ numero: number; total: number; producto: string }>;
    }> = [];

    for (const grupo of grupos) {
      const ped = pedidosMap.get(grupo.pedidoId);
      if (!ped) continue;
      const idsSeleccionados = new Set(grupo.items.map((x) => x.item.lineaId));
      const totalPed = ped.lineas.length;
      const faltantesPed: Array<{ numero: number; total: number; producto: string }> = [];

      ped.lineas.forEach((linea, lIdx) => {
        if (!idsSeleccionados.has(linea.id)) {
          const num =
            typeof linea.numeroBultoPedido === 'number' &&
            Number.isInteger(linea.numeroBultoPedido) &&
            linea.numeroBultoPedido >= 1 &&
            linea.numeroBultoPedido <= totalPed
              ? linea.numeroBultoPedido
              : lIdx + 1;
          faltantesPed.push({
            numero: num,
            total: totalPed,
            producto: linea.producto,
          });
        }
      });

      grupo.faltantes = faltantesPed;
      if (faltantesPed.length > 0) {
        incompletos.push({
          pedidoId: grupo.pedidoId,
          pedidoReferencia: grupo.pedidoReferencia,
          totalPedido: totalPed,
          seleccionados: grupo.items.length,
          faltantes: faltantesPed,
        });
      }
    }

    return { gruposPorPedido: grupos, resumenIncompletosModal: incompletos };
  }, [bultosLocales, pedidosMap]);

  const resumenCalculoTicket = useMemo(() => {
    const entradas: LineaTicketEntrada[] = lineasTicket.map((row) => {
      const unidades = Number(row.unidadesStr.replace(',', '.')) || 0;
      const precioCent = parsearPrecioEurosACentimos(row.precioStr) ?? 0;
      const descuento = normalizarDescuento(Number(row.descuentoStr.replace(',', '.')) || 0);
      return {
        descripcion: row.descripcion.trim() || 'Artículo',
        ...(row.pedidoId ? { pedidoId: row.pedidoId } : {}),
        ...(row.numeroBultoPedido ? { numeroBultoPedido: row.numeroBultoPedido } : {}),
        ...(row.totalBultosPedido ? { totalBultosPedido: row.totalBultosPedido } : {}),
        unidades: unidades > 0 ? unidades : 1,
        precioCent,
        descuento,
        tipoIgi: row.tipoIgi,
        manual: row.manual,
      };
    });
    return calcularTotalesTicket(entradas, preciosConIgiTicket, configTicket.reglaRedondeo);
  }, [lineasTicket, preciosConIgiTicket, configTicket.reglaRedondeo]);

  if (!abierto) return null;

  const siguienteIdEstimado = envios.reduce((max, e) => Math.max(max, e.id), 0) + 1;
  const refPreviewAuto = generarReferenciaEnvioAuto(fecha, siguienteIdEstimado);
  const referenciaFinalMostrar = referencia.trim() || refPreviewAuto;

  const claveItem = (item: SeleccionBultoItem) => `${item.pedidoId}::${item.lineaId}`;

  const toggleExpandirBulto = (clave: string) => {
    setBultosExpandidos((prev) => {
      const next = new Set(prev);
      if (next.has(clave)) next.delete(clave);
      else next.add(clave);
      return next;
    });
  };

  const actualizarImporteBulto = (clave: string, valor: string) => {
    setBultosLocales((prev) =>
      prev.map((item) => {
        if (claveItem(item) !== clave) return item;
        if (valor.trim() === '') {
          const copia = { ...item };
          delete copia.importe;
          return copia;
        }
        const parsed = Number(valor);
        return {
          ...item,
          importe: Number.isNaN(parsed) || parsed < 0 ? 0 : redondearImporte(parsed),
        };
      })
    );
  };

  const actualizarPersonaBulto = (clave: string, valor: string) => {
    setBultosLocales((prev) =>
      prev.map((item) => {
        if (claveItem(item) !== clave) return item;
        return {
          ...item,
          personaEnvio: valor,
        };
      })
    );
  };

  const handleQuitarBulto = (item: SeleccionBultoItem) => {
    const clave = claveItem(item);
    setBultosLocales((prev) =>
      prev.filter((b) => !(b.pedidoId === item.pedidoId && b.lineaId === item.lineaId))
    );
    setLineasTicket((prev) => prev.filter((row) => row.bultoKey !== clave));
    quitarDeSeleccionEnvio(item.pedidoId, item.lineaId);
  };

  const handleToggleImprimirTicket = (activo: boolean) => {
    setImprimirTicket(activo);
    if (activo) {
      setSeccionTicketAbierta(true);
    } else {
      setUsarTotalTicketComoImporte(false);
    }
    guardarPrefsTicketUsuario(userProfile?.uid, {
      imprimirTicket: activo,
      anchoPapel: anchoPapelTicket,
    });
  };

  const handleCambiarAnchoPapelTicket = (nuevoAncho: AnchoPapelTicket) => {
    const limpio = sanitizarAnchoPapel(nuevoAncho);
    setAnchoPapelTicket(limpio);
    guardarPrefsTicketUsuario(userProfile?.uid, {
      imprimirTicket,
      anchoPapel: limpio,
    });
  };

  const handleAnadirLineaManualTicket = () => {
    if (lineasTicket.length >= MAX_LINEAS_TICKET) return;
    setLineasTicket((prev) => [
      ...prev,
      {
        id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        descripcion: '',
        unidadesStr: '1',
        precioStr: '',
        descuentoStr: '0',
        tipoIgi: configTicket.igiPorDefecto,
        manual: true,
      },
    ]);
  };

  const handleActualizarLineaTicket = (
    id: string,
    campo: keyof LineaTicketFormRow,
    valor: string | number
  ) => {
    setLineasTicket((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [campo]: valor } : row))
    );
  };

  const handleQuitarLineaTicket = (id: string) => {
    setLineasTicket((prev) => prev.filter((row) => row.id !== id));
  };

  const validarYConstruirLineasTicket = ():
    | { ok: true; lineas: LineaTicketEntrada[] }
    | { ok: false; error: string } => {
    if (lineasTicket.length === 0) {
      return {
        ok: false,
        error: 'El ticket debe tener al menos una línea (añade un artículo o desactiva el ticket).',
      };
    }
    if (lineasTicket.length > MAX_LINEAS_TICKET) {
      return {
        ok: false,
        error: `El ticket admite como máximo ${MAX_LINEAS_TICKET} líneas en total.`,
      };
    }

    const resultado: LineaTicketEntrada[] = [];
    for (let i = 0; i < lineasTicket.length; i++) {
      const row = lineasTicket[i];
      const numLinea = i + 1;
      const desc = row.descripcion.trim();
      if (!desc) {
        return {
          ok: false,
          error: `La línea ${numLinea} del ticket necesita una descripción.`,
        };
      }
      const unidades = Number(row.unidadesStr.trim().replace(',', '.'));
      if (!Number.isFinite(unidades) || unidades <= 0) {
        return {
          ok: false,
          error: `Las unidades de la línea ${numLinea} del ticket deben ser mayores que 0.`,
        };
      }
      const precioCent = parsearPrecioEurosACentimos(row.precioStr);
      if (precioCent === null || precioCent < 0) {
        return {
          ok: false,
          error: `Falta un precio unitario válido (≥ 0) en la línea ${numLinea} del ticket ("${desc}").`,
        };
      }
      const descNum = row.descuentoStr.trim() === ''
        ? 0
        : Number(row.descuentoStr.trim().replace(',', '.'));
      if (!Number.isFinite(descNum) || descNum < 0 || descNum > 100) {
        return {
          ok: false,
          error: `El %D de la línea ${numLinea} del ticket debe estar entre 0 y 100.`,
        };
      }

      resultado.push({
        descripcion: desc.slice(0, 200),
        ...(row.pedidoId ? { pedidoId: row.pedidoId } : {}),
        ...(row.numeroBultoPedido ? { numeroBultoPedido: row.numeroBultoPedido } : {}),
        ...(row.totalBultosPedido ? { totalBultosPedido: row.totalBultosPedido } : {}),
        unidades: Math.round(unidades * 100) / 100,
        precioCent,
        descuento: normalizarDescuento(descNum),
        tipoIgi: row.tipoIgi,
        manual: row.manual,
      });
    }

    return { ok: true, lineas: resultado };
  };

  const handleVistaPreviaProvisional = () => {
    const valid = validarYConstruirLineasTicket();
    if (!valid.ok) {
      setSeccionTicketAbierta(true);
      setErrorModal(valid.error);
      return;
    }
    setErrorModal('');
    const calc = calcularTotalesTicket(
      valid.lineas,
      preciosConIgiTicket,
      configTicket.reglaRedondeo
    );
    const nombreUsuario = (userProfile?.nombre || userProfile?.usuario || 'Usuario')
      .trim()
      .slice(0, 120);

    abrirVistaPreviaTicket(
      {
        numero: '(provisional)',
        fecha: new Date(),
        lineas: calc.lineas,
        formaPago: formaPagoTicket,
        anchoPapel: anchoPapelTicket,
        preciosConIgi: calc.preciosConIgi,
        reglaRedondeo: calc.reglaRedondeo,
        baseTotalCent: calc.baseTotalCent,
        igiTotalCent: calc.igiTotalCent,
        totalAntesRedondeoCent: calc.totalAntesRedondeoCent,
        redondeoCent: calc.redondeoCent,
        totalCent: calc.totalCent,
        desgloseIgi: calc.desgloseIgi,
        atendidoPor: nombreUsuario,
      },
      true
    );
  };

  const handleIntentarGenerar = (e: React.FormEvent) => {
    e.preventDefault();
    if (bultosLocales.length === 0) {
      setErrorModal('Debe haber al menos un bulto para generar el envío.');
      return;
    }
    if (bultosLocales.length > 100) {
      setErrorModal('Un envío admite un máximo de 100 bultos.');
      return;
    }
    if (!calcularDesdeBultos && !(imprimirTicket && usarTotalTicketComoImporte)) {
      const impNum = importe.trim() === '' ? 0 : Number(importe);
      if (Number.isNaN(impNum) || impNum < 0) {
        setErrorModal('El importe debe ser un número mayor o igual que 0.');
        return;
      }
    }
    if (!fecha.trim()) {
      setErrorModal('Selecciona una fecha para el envío.');
      return;
    }
    if (imprimirTicket) {
      const valid = validarYConstruirLineasTicket();
      if (!valid.ok) {
        setSeccionTicketAbierta(true);
        setErrorModal(valid.error);
        return;
      }
    }
    setErrorModal('');
    setConfirmando(true);
  };

  const ejecutarCreacion = async () => {
    if (guardando || bultosLocales.length === 0) return;

    let lineasTicketValidadas: LineaTicketEntrada[] | undefined;
    if (imprimirTicket) {
      const valid = validarYConstruirLineasTicket();
      if (!valid.ok) {
        setConfirmando(false);
        setConfirmandoEntregaDirecta(false);
        setSeccionTicketAbierta(true);
        setErrorModal(valid.error);
        return;
      }
      lineasTicketValidadas = valid.lineas;
    }

    setGuardando(true);
    setErrorModal('');
    try {
      const usarTotalTicket = Boolean(imprimirTicket && usarTotalTicketComoImporte);
      const impNum = usarTotalTicket
        ? centimosAEuros(resumenCalculoTicket.totalCent)
        : calcularDesdeBultos
          ? sumaBultosCalculada
          : importe.trim() === ''
            ? 0
            : redondearImporte(Number(importe));

      const resultado = await crearEnvioDesdeSeleccion({
        items: bultosLocales.map((b) => ({
          ...b,
          personaEnvio: b.personaEnvio?.trim() ? b.personaEnvio.trim().slice(0, 120) : undefined,
        })),
        referencia: referencia.trim(),
        personaEnvio: personaEnvio.trim(),
        importe: Math.max(0, impNum),
        calcularImporteDesdeBultos: usarTotalTicket ? false : calcularDesdeBultos,
        fecha: fecha.trim(),
        estado,
        ...(imprimirTicket && lineasTicketValidadas
          ? {
              ticket: {
                lineas: lineasTicketValidadas,
                formaPago: formaPagoTicket,
                anchoPapel: anchoPapelTicket,
                preciosConIgi: preciosConIgiTicket,
                usarTotalComoImporteEnvio: usarTotalTicket,
              },
            }
          : {}),
      });
      setConfirmando(false);
      setConfirmandoEntregaDirecta(false);
      onCerrar();
      if (resultado.ticket) {
        abrirVistaPreviaTicket(resultado.ticket, false);
      }
    } catch (err) {
      setConfirmando(false);
      setConfirmandoEntregaDirecta(false);
      setErrorModal(
        err instanceof Error && err.message ? err.message : 'No se pudo generar el envío.'
      );
    } finally {
      setGuardando(false);
    }
  };

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-modal-generar-envio"
      >
        <form
          onSubmit={handleIntentarGenerar}
          noValidate
          className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
        >
          {/* Cabecera */}
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-400">
                <Truck className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2
                  id="titulo-modal-generar-envio"
                  className="text-base font-bold text-slate-900 dark:text-slate-100"
                >
                  Generar envío
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {bultosLocales.length} {bultosLocales.length === 1 ? 'bulto' : 'bultos'}{' '}
                  seleccionados desde Listado de pedidos
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={guardando}
              onClick={onCerrar}
              aria-label="Cerrar modal de generar envío"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Cuerpo desplazable */}
          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {/* 1. Bultos a crear */}
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                  <Package className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>1. Bultos del envío ({bultosLocales.length})</span>
                </h3>
              </div>

              {bultosLocales.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400">
                  Has quitado todos los bultos. Añade productos desde el Listado de pedidos para
                  generar el envío.
                </div>
              ) : (
                <div className="space-y-3">
                  {gruposPorPedido.map((grupo) => (
                    <div
                      key={grupo.pedidoId}
                      className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-100/80 px-4 py-2 text-xs dark:border-slate-800 dark:bg-slate-800">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                            Pedido #{grupo.pedidoId}
                          </span>
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            ({grupo.pedidoReferencia})
                          </span>
                        </div>
                        {grupo.faltantes.length > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>
                              {grupo.items.length} de {grupo.totalPedido} bultos (falta{' '}
                              {grupo.faltantes.length})
                            </span>
                          </span>
                        ) : (
                          <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                            Pedido completo ({grupo.totalPedido}/{grupo.totalPedido})
                          </span>
                        )}
                      </div>

                      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                        {grupo.items.map(({ item, idxGlobal, numPedido, totalPedido }) => {
                          const clave = claveItem(item);
                          const abiertoPersonalizar = bultosExpandidos.has(clave);
                          const importeEfectivo = importesEfectivosPorNumero.get(idxGlobal + 1) ?? 0;
                          const personaEfectiva = obtenerPersonaEfectivaBulto(
                            { personaEnvio: item.personaEnvio },
                            { personaEnvio }
                          );
                          const tienePersonalizado =
                            tieneImportePropioBulto(item) || Boolean(item.personaEnvio?.trim());

                          return (
                            <li key={clave} className="px-4 py-3 text-xs">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="inline-flex items-center rounded bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-white dark:bg-slate-700">
                                      Bulto {idxGlobal + 1}
                                    </span>
                                    <span className="inline-flex items-center rounded border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[11px] font-bold text-red-700 dark:border-red-800/80 dark:bg-red-950/60 dark:text-red-300">
                                      Bulto {numPedido} de {totalPedido}
                                    </span>
                                    {tienePersonalizado && (
                                      <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                                        Personalizado
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 truncate font-medium text-slate-800 dark:text-slate-200">
                                    {item.producto}
                                  </p>
                                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                                    <span>
                                      Persona:{' '}
                                      <strong className="text-slate-700 dark:text-slate-200">
                                        {personaEfectiva || '—'}
                                      </strong>
                                    </span>
                                    <span>
                                      Importe asignado:{' '}
                                      <strong className="font-mono text-slate-800 tabular-nums dark:text-slate-100">
                                        {formatearImporteEUR(importeEfectivo)}
                                      </strong>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => toggleExpandirBulto(clave)}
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
                                  </div>
                                </div>

                                <div className="flex shrink-0 items-center gap-3">
                                  <span className="rounded-md bg-white px-2.5 py-1 font-mono font-bold text-slate-700 tabular-nums shadow-2xs dark:bg-slate-900 dark:text-slate-200">
                                    {item.cantidad} ud{item.cantidad === 1 ? '' : 's'}.
                                  </span>
                                  <button
                                    type="button"
                                    disabled={guardando}
                                    onClick={() => handleQuitarBulto(item)}
                                    title="Quitar bulto de este envío"
                                    aria-label={`Quitar bulto ${idxGlobal + 1}: ${item.producto}`}
                                    className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                              </div>

                              {abiertoPersonalizar && (
                                <div className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2 dark:border-slate-700 dark:bg-slate-900">
                                  <div>
                                    <label
                                      htmlFor={`bulto-imp-${idxGlobal}`}
                                      className="block text-[11px] font-bold text-red-700 dark:text-red-400"
                                    >
                                      Importe propio (€)
                                    </label>
                                    <input
                                      id={`bulto-imp-${idxGlobal}`}
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={tieneImportePropioBulto(item) ? item.importe : ''}
                                      onChange={(e) => actualizarImporteBulto(clave, e.target.value)}
                                      placeholder="Heredar del envío"
                                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-900 tabular-nums placeholder:font-normal placeholder:text-slate-400 focus:border-red-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                                    />
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`bulto-per-${idxGlobal}`}
                                      className="block text-[11px] font-bold text-red-700 dark:text-red-400"
                                    >
                                      Persona propia
                                    </label>
                                    <input
                                      id={`bulto-per-${idxGlobal}`}
                                      type="text"
                                      maxLength={120}
                                      value={item.personaEnvio || ''}
                                      onChange={(e) => actualizarPersonaBulto(clave, e.target.value)}
                                      placeholder={
                                        personaEnvio.trim()
                                          ? `Hereda: ${personaEnvio.trim()}`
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
                    </div>
                  ))}

                  {resumenIncompletosModal.length > 0 && (
                    <div
                      role="status"
                      className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                          aria-hidden="true"
                        />
                        <div className="space-y-1">
                          <p className="font-bold">Aviso: pedidos incompletos en este envío</p>
                          <ul className="space-y-1">
                            {resumenIncompletosModal.map((inc) => (
                              <li key={inc.pedidoId}>
                                <span className="font-semibold">
                                  Pedido #{inc.pedidoId} incompleto:
                                </span>{' '}
                                {inc.faltantes
                                  .map(
                                    (f) => `falta Bulto ${f.numero} de ${f.total} (${f.producto})`
                                  )
                                  .join(' · ')}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* 2. Campos del envío (mismo estilo rojo y negrita de Identificación y logística) */}
            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                  2. Datos del envío
                </h3>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    disabled={imprimirTicket && usarTotalTicketComoImporte}
                    checked={! (imprimirTicket && usarTotalTicketComoImporte) && calcularDesdeBultos}
                    onChange={(e) => setCalcularDesdeBultos(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-red-600 focus:ring-red-500 disabled:opacity-40"
                  />
                  <span>Calcular como suma de bultos</span>
                </label>
              </div>

              <datalist id="modal-envio-personas-sugeridas">
                {personasSugeridas.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="envio-referencia"
                    className="block text-xs font-bold text-red-700 dark:text-red-400"
                  >
                    Referencia del envío
                  </label>
                  <input
                    id="envio-referencia"
                    type="text"
                    maxLength={32}
                    value={referencia}
                    onChange={(e) =>
                      setReferencia(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                    }
                    placeholder={`Auto: ${refPreviewAuto}`}
                    className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 font-mono text-sm font-bold tracking-wider text-red-700 uppercase placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-400 focus:border-red-500 focus:outline-none dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400 dark:placeholder:text-slate-500"
                  />
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Máx. 32 caracteres. Si se deja vacío se usará{' '}
                    <span className="font-mono font-semibold">{refPreviewAuto}</span>.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="envio-persona"
                    className="block text-xs font-bold text-red-700 dark:text-red-400"
                  >
                    Persona de envío
                  </label>
                  <input
                    id="envio-persona"
                    list="modal-envio-personas-sugeridas"
                    type="text"
                    maxLength={120}
                    value={personaEnvio}
                    onChange={(e) => setPersonaEnvio(e.target.value)}
                    placeholder="Nombre de quien entrega a Nacex..."
                    className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-bold text-red-700 placeholder:font-normal placeholder:text-slate-400 focus:border-red-500 focus:outline-none dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400 dark:placeholder:text-slate-500"
                  />
                </div>
              </div>

              {bultosLocales.some(
                (b) => !obtenerPersonaEfectivaBulto({ personaEnvio: b.personaEnvio }, { personaEnvio })
              ) && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                >
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  />
                  <span>Sin Persona de envío, nadie podrá confirmar la entrega a Nacex.</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="envio-importe"
                    className="block text-xs font-bold text-red-700 dark:text-red-400"
                  >
                    Importe (€)
                  </label>
                  <input
                    id="envio-importe"
                    type="number"
                    step="0.01"
                    min="0"
                    disabled={calcularDesdeBultos || (imprimirTicket && usarTotalTicketComoImporte)}
                    value={
                      imprimirTicket && usarTotalTicketComoImporte
                        ? centimosAEuros(resumenCalculoTicket.totalCent).toFixed(2)
                        : calcularDesdeBultos
                          ? sumaBultosCalculada.toFixed(2)
                          : importe
                    }
                    onChange={(e) => setImporte(e.target.value)}
                    placeholder="0.00"
                    className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 font-mono text-sm font-bold text-red-700 tabular-nums placeholder:font-normal placeholder:text-slate-400 focus:border-red-500 focus:outline-none disabled:bg-slate-100 disabled:opacity-80 dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400 dark:placeholder:text-slate-500 dark:disabled:bg-slate-800/60"
                  />
                  {imprimirTicket && usarTotalTicketComoImporte ? (
                    <p className="mt-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                      Tomado del total del ticket ({formatearImporteTicket(resumenCalculoTicket.totalCent)} €).
                    </p>
                  ) : calcularDesdeBultos ? (
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Suma automática de los bultos.
                    </p>
                  ) : null}
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="envio-fecha"
                      className="block text-xs font-bold text-red-700 dark:text-red-400"
                    >
                      Fecha
                    </label>
                    <button
                      type="button"
                      onClick={() => setFecha(obtenerFechaLocalHoy())}
                      className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Hoy
                    </button>
                  </div>
                  <input
                    id="envio-fecha"
                    type="date"
                    value={fecha}
                    onChange={(e) => setFecha(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-bold text-red-700 focus:border-red-500 focus:outline-none dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400"
                  />
                </div>

                <div>
                  <label
                    htmlFor="envio-estado"
                    className="block text-xs font-bold text-red-700 dark:text-red-400"
                  >
                    Estado del envío
                  </label>
                  <select
                    id="envio-estado"
                    value={estado}
                    onChange={(e) => setEstado(e.target.value as EstadoEnvio)}
                    className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-bold text-red-700 focus:border-red-500 focus:outline-none dark:border-red-800/80 dark:bg-slate-800 dark:text-red-400"
                  >
                    {ESTADOS_ENVIO.map((est) => (
                      <option key={est} value={est}>
                        {est}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Al generarse como Enviado, aparecerá de inmediato en el Panel Nacex.
                  </p>
                </div>
              </div>
            </section>

            {/* 3. Ticket de envío (opcional) */}
            <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setSeccionTicketAbierta((v) => !v)}
                  aria-expanded={seccionTicketAbierta}
                  className="flex items-center gap-2 text-left text-xs font-bold tracking-wide text-slate-700 uppercase dark:text-slate-200"
                >
                  {seccionTicketAbierta ? (
                    <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  )}
                  <Receipt className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  <span>3. Ticket de envío (opcional)</span>
                </button>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-checked={imprimirTicket}
                    checked={imprimirTicket}
                    onChange={(e) => handleToggleImprimirTicket(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Imprimir ticket de los artículos del envío</span>
                </label>
              </div>

              {seccionTicketAbierta && (
                <div className="space-y-4 border-t border-slate-200 px-4 py-4 dark:border-slate-800">
                  {!imprimirTicket ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Activa el interruptor superior si deseas emitir un ticket térmico Epson
                      TM-T20IV con el detalle y precio de los artículos de este envío.
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {lineasTicket.length}/{MAX_LINEAS_TICKET} líneas · Quitar una línea del
                          ticket no elimina el bulto del envío.
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setLineasTicket(
                                construirFilasTicketDesdeBultos(
                                  bultosLocales,
                                  configTicket.igiPorDefecto
                                )
                              )
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                          >
                            Restaurar desde bultos
                          </button>
                          <button
                            type="button"
                            disabled={lineasTicket.length >= MAX_LINEAS_TICKET}
                            onClick={handleAnadirLineaManualTicket}
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-40 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Añadir línea manual</span>
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        {lineasTicket.map((row, idx) => {
                          const unidadesNum = Number(row.unidadesStr.replace(',', '.')) || 0;
                          const precioCent = parsearPrecioEurosACentimos(row.precioStr);
                          const descNum = normalizarDescuento(
                            Number(row.descuentoStr.replace(',', '.')) || 0
                          );
                          const importeLineaCent =
                            precioCent !== null && unidadesNum > 0
                              ? calcularImporteLineaCent(unidadesNum, precioCent, descNum)
                              : 0;

                          return (
                            <div
                              key={row.id}
                              className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-800/40"
                            >
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-end">
                                <div className="sm:col-span-4">
                                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                    Descripción {row.manual ? '(manual)' : `#${idx + 1}`}
                                  </label>
                                  <input
                                    type="text"
                                    maxLength={200}
                                    value={row.descripcion}
                                    onChange={(e) =>
                                      handleActualizarLineaTicket(
                                        row.id,
                                        'descripcion',
                                        e.target.value
                                      )
                                    }
                                    placeholder={
                                      row.manual ? 'Ej. Gastos de envío' : 'Nombre del artículo'
                                    }
                                    className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                                  />
                                </div>

                                <div className="sm:col-span-2">
                                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                    Ud.
                                  </label>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0.01"
                                    value={row.unidadesStr}
                                    onChange={(e) =>
                                      handleActualizarLineaTicket(
                                        row.id,
                                        'unidadesStr',
                                        e.target.value
                                      )
                                    }
                                    className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                                  />
                                </div>

                                <div className="sm:col-span-2">
                                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                    Precio (€) *
                                  </label>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    placeholder="0.00"
                                    value={row.precioStr}
                                    onChange={(e) =>
                                      handleActualizarLineaTicket(
                                        row.id,
                                        'precioStr',
                                        e.target.value
                                      )
                                    }
                                    className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                                  />
                                </div>

                                <div className="sm:col-span-1">
                                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                    %D
                                  </label>
                                  <input
                                    type="number"
                                    step="0.1"
                                    min="0"
                                    max="100"
                                    value={row.descuentoStr}
                                    onChange={(e) =>
                                      handleActualizarLineaTicket(
                                        row.id,
                                        'descuentoStr',
                                        e.target.value
                                      )
                                    }
                                    className="w-full rounded-md border border-slate-200 bg-white px-1.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                                  />
                                </div>

                                <div className="sm:col-span-2">
                                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                    IGI
                                  </label>
                                  <select
                                    value={row.tipoIgi}
                                    onChange={(e) =>
                                      handleActualizarLineaTicket(
                                        row.id,
                                        'tipoIgi',
                                        Number(e.target.value)
                                      )
                                    }
                                    className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                                  >
                                    {configTicket.tiposIgi.map((t) => (
                                      <option key={t} value={t}>
                                        {String(t).replace('.', ',')} %
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div className="flex items-center justify-between gap-1 sm:col-span-1 sm:justify-end">
                                  <span className="font-mono font-bold text-slate-800 tabular-nums dark:text-slate-100">
                                    {formatearImporteTicket(importeLineaCent)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleQuitarLineaTicket(row.id)}
                                    title="Quitar línea del ticket"
                                    aria-label={`Quitar línea ${idx + 1} del ticket`}
                                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div>
                          <label
                            htmlFor="ticket-precios-igi"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                          >
                            Los precios son
                          </label>
                          <select
                            id="ticket-precios-igi"
                            value={preciosConIgiTicket ? 'con' : 'sin'}
                            onChange={(e) => setPreciosConIgiTicket(e.target.value === 'con')}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          >
                            <option value="sin">Sin IGI (por defecto)</option>
                            <option value="con">Con IGI incluido</option>
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="ticket-forma-pago"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                          >
                            Forma de pago
                          </label>
                          <select
                            id="ticket-forma-pago"
                            value={formaPagoTicket}
                            onChange={(e) =>
                              setFormaPagoTicket(e.target.value as FormaPagoTicket)
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          >
                            {FORMAS_PAGO_TICKET.map((fp) => (
                              <option key={fp || 'none'} value={fp}>
                                {fp || 'No mostrar'}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="ticket-ancho-papel"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                          >
                            Ancho del papel
                          </label>
                          <select
                            id="ticket-ancho-papel"
                            value={anchoPapelTicket}
                            onChange={(e) =>
                              handleCambiarAnchoPapelTicket(
                                Number(e.target.value) === 58 ? 58 : 80
                              )
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          >
                            <option value={80}>80 mm</option>
                            <option value={58}>58 mm</option>
                          </select>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-800/60">
                        <div className="space-y-0.5 text-xs text-slate-600 dark:text-slate-300">
                          <p>
                            Base imponible:{' '}
                            <strong className="font-mono text-slate-900 dark:text-slate-100">
                              {formatearImporteTicket(resumenCalculoTicket.baseTotalCent)} €
                            </strong>
                            {' · '}
                            IGI:{' '}
                            <strong className="font-mono text-slate-900 dark:text-slate-100">
                              {formatearImporteTicket(resumenCalculoTicket.igiTotalCent)} €
                            </strong>
                            {resumenCalculoTicket.redondeoCent !== 0 && (
                              <>
                                {' · '}
                                Redondeo:{' '}
                                <strong className="font-mono text-slate-900 dark:text-slate-100">
                                  {formatearRedondeoTicket(resumenCalculoTicket.redondeoCent)} €
                                </strong>
                              </>
                            )}
                          </p>
                          <p>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              Total del ticket:{' '}
                            </span>
                            <span className="font-mono text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
                              {formatearImporteTicket(resumenCalculoTicket.totalCent)} €
                            </span>
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={handleVistaPreviaProvisional}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Vista previa</span>
                        </button>
                      </div>

                      <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-900/60 dark:bg-amber-950/40">
                        <label className="flex cursor-pointer items-start gap-2 text-xs text-amber-950 dark:text-amber-200">
                          <input
                            type="checkbox"
                            checked={usarTotalTicketComoImporte}
                            onChange={(e) =>
                              setUsarTotalTicketComoImporte(e.target.checked)
                            }
                            className="mt-0.5 h-4 w-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                          />
                          <span>
                            <strong className="block">
                              Usar el total del ticket como Importe (€) del envío
                            </strong>
                            <span className="text-[11px] text-amber-800 dark:text-amber-300">
                              Si lo marcas, sobrescribirá el Importe (€) del envío y recalculará el
                              importe total de los pedidos incluidos.
                            </span>
                          </span>
                        </label>
                      </div>
                    </>
                  )}
                </div>
              )}
            </section>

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
          </div>

          {/* Pie de botones */}
          <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-6 py-4 dark:border-slate-800 dark:bg-slate-900/80">
            <button
              type="button"
              disabled={guardando}
              onClick={onCerrar}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando || bultosLocales.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {guardando ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Generando...</span>
                </>
              ) : (
                <>
                  <Truck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Generar envío</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      <ModalConfirmacion
        abierto={confirmando}
        titulo="Confirmar creación del envío"
        contenidoAntes={
          resumenIncompletosModal.length > 0 ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
              <p className="font-bold">
                Atención: este envío incluye pedidos incompletos:
              </p>
              <ul className="mt-1.5 space-y-1">
                {resumenIncompletosModal.map((inc) => (
                  <li key={inc.pedidoId}>
                    <strong>Pedido #{inc.pedidoId}</strong> ({inc.seleccionados} de{' '}
                    {inc.totalPedido} bultos): falta{' '}
                    {inc.faltantes
                      .map((f) => `Bulto ${f.numero} de ${f.total} (${f.producto})`)
                      .join(', ')}
                  </li>
                ))}
              </ul>
            </div>
          ) : undefined
        }
        mensaje={`¿Crear el envío ${referenciaFinalMostrar} con ${bultosLocales.length} ${
          bultosLocales.length === 1 ? 'bulto' : 'bultos'
        } en estado ${estado}?`}
        textoCancelar="Cancelar"
        textoConfirmar={
          estado === 'Entregado'
            ? 'Continuar'
            : guardando
              ? 'Generando...'
              : 'Generar envío'
        }
        variante={resumenIncompletosModal.length > 0 ? 'aviso' : 'exito'}
        onConfirmar={() => {
          if (estado === 'Entregado') {
            setConfirmando(false);
            setConfirmandoEntregaDirecta(true);
          } else {
            void ejecutarCreacion();
          }
        }}
        onCancelar={() => {
          if (!guardando) setConfirmando(false);
        }}
      />

      <ModalConfirmacion
        abierto={confirmandoEntregaDirecta}
        titulo="Confirmación adicional: generar como Entregado"
        contenidoAntes={
          <div className="space-y-2">
            <div className="rounded-lg border border-orange-300 bg-orange-50 p-3 text-xs text-orange-950 dark:border-orange-800 dark:bg-orange-950/60 dark:text-orange-200">
              <p className="font-bold">
                Este envío se creará directamente en estado Entregado.
              </p>
              <p className="mt-1">
                Se marcarán como entregados todos los productos incluidos y se actualizará
                automáticamente el estado de los pedidos correspondientes.
              </p>
            </div>
            {resumenIncompletosModal.length > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                <p className="font-bold">
                  Además, contiene pedidos incompletos que quedarán marcados como entrega parcial:
                </p>
                <ul className="mt-1 space-y-1">
                  {resumenIncompletosModal.map((inc) => (
                    <li key={inc.pedidoId}>
                      <strong>Pedido #{inc.pedidoId}</strong> ({inc.seleccionados} de{' '}
                      {inc.totalPedido} bultos)
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        }
        mensaje={`¿Confirmas definitivamente crear el envío ${referenciaFinalMostrar} ya marcado como Entregado?`}
        textoCancelar="Volver"
        textoConfirmar={guardando ? 'Generando...' : 'Confirmar entrega directa'}
        variante="naranja"
        onConfirmar={() => void ejecutarCreacion()}
        onCancelar={() => {
          if (!guardando) setConfirmandoEntregaDirecta(false);
        }}
      />
    </>
  );
};
