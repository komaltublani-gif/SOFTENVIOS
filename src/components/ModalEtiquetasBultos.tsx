import React from 'react';
import { Printer, X } from 'lucide-react';
import { obtenerPersonaEfectivaBulto } from '../services/sincronizacion';
import { Envio } from '../types/pedido';

interface ModalEtiquetasBultosProps {
  envios: Envio[] | null;
  onCerrar: () => void;
  filtroPedidoId?: number | null;
  filtroNumeroBulto?: number | null;
}

export const ModalEtiquetasBultos: React.FC<ModalEtiquetasBultosProps> = ({
  envios,
  onCerrar,
  filtroPedidoId = null,
  filtroNumeroBulto = null,
}) => {
  if (!envios || envios.length === 0) return null;

  const etiquetas = envios.flatMap((envio) => {
    const totalBultos = envio.bultos?.length || 0;
    return (envio.bultos || [])
      .filter((bulto) => {
        if (filtroPedidoId !== null && bulto.pedidoId !== filtroPedidoId) return false;
        if (filtroNumeroBulto !== null && bulto.numeroBulto !== filtroNumeroBulto) return false;
        return true;
      })
      .map((bulto) => ({
        envio,
        bulto,
        totalBultos,
      }));
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-etiquetas-bultos"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Cabecera no imprimible */}
        <div className="no-print flex items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2
              id="titulo-etiquetas-bultos"
              className="text-base font-bold text-slate-900 dark:text-slate-100"
            >
              Etiquetas de bultos para impresión A4
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {etiquetas.length} {etiquetas.length === 1 ? 'etiqueta' : 'etiquetas'} de{' '}
              {envios.length} {envios.length === 1 ? 'envío' : 'envíos'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={etiquetas.length === 0}
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>Imprimir etiquetas</span>
            </button>
            <button
              type="button"
              onClick={onCerrar}
              aria-label="Cerrar vista de etiquetas"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Área imprimible A4 multi-etiqueta */}
        <div className="flex-1 overflow-y-auto bg-slate-100 p-6 dark:bg-slate-950/60">
          {etiquetas.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
              No hay bultos asignados en los envíos seleccionados para generar etiquetas.
            </div>
          ) : (
            <div
              id="zona-impresion"
              className="mx-auto grid max-w-[210mm] grid-cols-1 gap-4 sm:grid-cols-2 print:max-w-none print:grid-cols-2 print:gap-3"
            >
              {etiquetas.map(({ envio, bulto, totalBultos }) => {
                const personaEfectiva = obtenerPersonaEfectivaBulto(bulto, envio);
                return (
                <article
                  key={`${envio.id}-${bulto.numeroBulto}`}
                  className="flex break-inside-avoid flex-col justify-between rounded-xl border-2 border-slate-900 bg-white p-4 text-slate-900 shadow-xs print:rounded-md print:shadow-none"
                >
                  {/* Fila superior: Envío y Bulto X de N */}
                  <div className="flex items-start justify-between gap-2 border-b border-slate-300 pb-2.5">
                    <div>
                      <p className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                        FotoCine Envíos · Nacex
                      </p>
                      <p className="mt-0.5 font-mono text-xs font-bold text-red-700">
                        {envio.referencia}
                      </p>
                      <p className="font-mono text-[11px] text-slate-600">
                        Envío #{envio.id} · {envio.fecha}
                      </p>
                    </div>
                    <div className="rounded-md border border-slate-900 bg-slate-900 px-2.5 py-1 text-right text-white">
                      <p className="text-[10px] font-semibold uppercase">Bulto</p>
                      <p className="font-mono text-sm font-extrabold tabular-nums">
                        {bulto.numeroBulto} de {totalBultos}
                      </p>
                    </div>
                  </div>

                  {/* Centro: Pedido #ID grande y Referencia */}
                  <div className="my-3 flex items-baseline justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2.5 print:border print:border-slate-200">
                    <div>
                      <p className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                        Pedido origen
                      </p>
                      <div className="flex flex-wrap items-baseline gap-2">
                        <p className="font-mono text-2xl font-extrabold tracking-tight text-slate-950 tabular-nums">
                          #{bulto.pedidoId}
                        </p>
                        {typeof bulto.numeroBultoPedido === 'number' &&
                          typeof bulto.totalBultosPedido === 'number' &&
                          bulto.totalBultosPedido > 0 && (
                            <span className="rounded border border-slate-400 bg-white px-1.5 py-0.5 font-mono text-[11px] font-extrabold text-slate-900">
                              Bulto {bulto.numeroBultoPedido} de {bulto.totalBultosPedido}
                            </span>
                          )}
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                        Ref. Pedido
                      </p>
                      <p className="font-mono text-sm font-bold text-slate-900">
                        {bulto.pedidoReferencia}
                      </p>
                    </div>
                  </div>

                  {/* Producto y cantidad */}
                  <div className="border-t border-slate-200 pt-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                          Producto
                        </p>
                        <p className="mt-0.5 text-sm leading-snug font-bold text-slate-900">
                          {bulto.producto}
                        </p>
                      </div>
                      <div className="shrink-0 rounded-md border border-slate-300 bg-slate-100 px-2.5 py-1 text-center">
                        <p className="text-[9px] font-bold text-slate-500 uppercase">Cant.</p>
                        <p className="font-mono text-base font-extrabold text-slate-950 tabular-nums">
                          {bulto.cantidad}
                        </p>
                      </div>
                    </div>
                    {personaEfectiva && (
                      <p className="mt-2 truncate border-t border-dashed border-slate-200 pt-1.5 text-[11px] text-slate-600">
                        Envía: <strong className="text-slate-900">{personaEfectiva}</strong>
                      </p>
                    )}
                  </div>
                </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
