import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, HelpCircle, Printer, X } from 'lucide-react';
import { usePedidos } from '../context/PedidosContext';
import { AnchoPapelTicket, TicketEnvio } from '../types/pedido';
import { sanitizarAnchoPapel } from '../utils/ticketCalculos';
import {
  DatosRenderTicket,
  generarDocumentoImpresionTicket,
  imprimirHtmlEnIframeOculto,
} from '../utils/ticketHtml';

const STORAGE_GUIA_OCULTA_KEY = 'fotocine_ticket_guia_oculta_v1';

function leerGuiaOculta(): boolean {
  try {
    return localStorage.getItem(STORAGE_GUIA_OCULTA_KEY) === '1';
  } catch {
    return false;
  }
}

export const ModalVistaPreviaTicket: React.FC = () => {
  const {
    ticketPreviewActivo,
    cerrarVistaPreviaTicket,
    configTicket,
    ticketsPorEnvioId,
    registrarImpresionTicket,
    agregarToast,
  } = usePedidos();

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [alturaIframe, setAlturaIframe] = useState<number>(480);
  const [mostrarGuia, setMostrarGuia] = useState<boolean>(() => !leerGuiaOculta());
  const [imprimiendo, setImprimiendo] = useState(false);

  // Si existe versión en tiempo real en Firestore para este envío y no es provisional, usarla
  const ticketVivo = useMemo(() => {
    if (!ticketPreviewActivo) return null;
    const base = ticketPreviewActivo.ticket;
    if (
      !ticketPreviewActivo.esProvisional &&
      typeof base.envioId === 'number' &&
      base.envioId > 0
    ) {
      return ticketsPorEnvioId.get(base.envioId) || base;
    }
    return base;
  }, [ticketPreviewActivo, ticketsPorEnvioId]);

  const [anchoSeleccionado, setAnchoSeleccionado] = useState<AnchoPapelTicket>(80);

  useEffect(() => {
    if (ticketVivo) {
      setAnchoSeleccionado(sanitizarAnchoPapel(ticketVivo.anchoPapel));
    }
  }, [ticketVivo?.numero, ticketVivo?.anchoPapel]);

  const esProvisional = Boolean(ticketPreviewActivo?.esProvisional);
  const impresionesExistentes =
    ticketVivo && 'impresiones' in ticketVivo && Array.isArray(ticketVivo.impresiones)
      ? ticketVivo.impresiones
      : [];
  const esCopia = !esProvisional && impresionesExistentes.length > 0;

  const documentoHtml = useMemo(() => {
    if (!ticketVivo) return '';
    return generarDocumentoImpresionTicket(ticketVivo as DatosRenderTicket, configTicket, {
      esProvisional,
      esCopia,
      anchoPapelOverride: anchoSeleccionado,
    });
  }, [ticketVivo, configTicket, esProvisional, esCopia, anchoSeleccionado]);

  if (!ticketPreviewActivo || !ticketVivo) return null;

  const ajustarAlturaIframe = () => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    try {
      const h = iframe.contentDocument?.documentElement?.scrollHeight;
      if (h && h > 100) {
        setAlturaIframe(h + 8);
      }
    } catch {
      // Ignorar si no es accesible
    }
  };

  const handleOcultarGuiaParaSiempre = () => {
    setMostrarGuia(false);
    try {
      localStorage.setItem(STORAGE_GUIA_OCULTA_KEY, '1');
    } catch {
      // Ignorar
    }
  };

  const handleImprimir = async () => {
    if (imprimiendo || !documentoHtml) return;
    setImprimiendo(true);
    try {
      imprimirHtmlEnIframeOculto(documentoHtml);

      if (!esProvisional && typeof ticketVivo.envioId === 'number' && ticketVivo.envioId > 0) {
        await registrarImpresionTicket(ticketVivo.envioId, anchoSeleccionado, esCopia);
      }
    } catch (error) {
      agregarToast({
        tipo: 'error',
        titulo: 'Error al imprimir ticket',
        descripcion:
          error instanceof Error ? error.message : 'No se pudo enviar el ticket a imprimir.',
      });
    } finally {
      setImprimiendo(false);
    }
  };

  const anchoMmCss = `${anchoSeleccionado}mm`;
  const ticketGuardado = ticketVivo as Partial<TicketEnvio>;

  return (
    <div
      className="no-print fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-modal-preview-ticket"
    >
      <div className="flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        {/* Cabecera */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100">
              <Eye className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="titulo-modal-preview-ticket"
                  className="text-sm font-bold text-slate-900 dark:text-slate-100"
                >
                  {esProvisional
                    ? 'Vista previa del ticket (provisional)'
                    : `Ticket Nº ${ticketVivo.numero}`}
                </h2>
                {esCopia && configTicket.mostrarCopiaEnReimpresion && (
                  <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                    Copia ({impresionesExistentes.length})
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {esProvisional
                  ? 'El número definitivo se asignará al generar el envío.'
                  : ticketGuardado.envioId
                    ? `Envío #${ticketGuardado.envioId}${
                        ticketGuardado.envioReferencia ? ` (${ticketGuardado.envioReferencia})` : ''
                      }`
                    : 'Ticket térmico Epson TM-T20IV'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Ancho del rollo para vista previa e impresión"
              value={anchoSeleccionado}
              onChange={(e) => setAnchoSeleccionado(Number(e.target.value) === 58 ? 58 : 80)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value={80}>Rollo 80 mm</option>
              <option value={58}>Rollo 58 mm</option>
            </select>

            <button
              type="button"
              onClick={() => setMostrarGuia((v) => !v)}
              title="Guía de impresión Epson TM-T20IV"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Guía</span>
            </button>

            <button
              type="button"
              onClick={cerrarVistaPreviaTicket}
              aria-label="Cerrar vista previa del ticket"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Guía rápida plegable */}
        {mostrarGuia && (
          <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  Guía rápida de impresión (Epson TM-T20IV)
                </p>
                <p>
                  En el diálogo del navegador selecciona la impresora{' '}
                  <strong>Epson TM-T20IV</strong>, papel de rollo{' '}
                  <strong>{anchoSeleccionado} mm</strong>, márgenes <strong>Ninguno</strong>,
                  escala <strong>100 %</strong> y desactiva{' '}
                  <strong>Encabezados y pies de página</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={handleOcultarGuiaParaSiempre}
                className="shrink-0 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                No volver a mostrar
              </button>
            </div>
          </div>
        )}

        {/* Área del ticket a escala real */}
        <div className="flex-1 overflow-auto bg-slate-200/80 p-6 dark:bg-slate-950/90">
          <div
            className="mx-auto bg-white shadow-md ring-1 ring-slate-300 dark:ring-slate-700"
            style={{ width: anchoMmCss }}
          >
            <iframe
              ref={iframeRef}
              title={`Vista previa ticket ${ticketVivo.numero}`}
              srcDoc={documentoHtml}
              onLoad={ajustarAlturaIframe}
              style={{
                width: anchoMmCss,
                height: `${alturaIframe}px`,
                border: 0,
                display: 'block',
                background: '#ffffff',
              }}
            />
          </div>
        </div>

        {/* Pie */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {esProvisional
              ? 'Vista previa provisional sin guardar en base de datos.'
              : 'Ticket guardado en el envío. Puedes cerrarlo e imprimirlo más tarde.'}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={cerrarVistaPreviaTicket}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Cerrar
            </button>
            <button
              type="button"
              disabled={imprimiendo}
              onClick={() => void handleImprimir()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-700"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{esCopia ? 'Imprimir copia' : 'Imprimir'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
