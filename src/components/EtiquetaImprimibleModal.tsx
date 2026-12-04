import React from 'react';
import { Printer, X } from 'lucide-react';
import { Pedido } from '../types/pedido';
import { obtenerNombrePais, obtenerProvinciaDesdeCP } from '../utils/provincias';

interface EtiquetaImprimibleModalProps {
  pedido: Pedido | null;
  onCerrar: () => void;
}

/**
 * Vista previa e impresión directa de etiqueta de envío logística.
 */
export const EtiquetaImprimibleModal: React.FC<EtiquetaImprimibleModalProps> = ({
  pedido,
  onCerrar,
}) => {
  if (!pedido) return null;

  const { destinatario } = pedido;
  const totalUnidades = pedido.lineas.reduce((acc, l) => acc + l.cantidad, 0);
  const provincia = obtenerProvinciaDesdeCP(destinatario.codigoPostal, destinatario.pais);

  // Generación determinista de barras visuales tipo código de barras a partir de la referencia
  const barras = pedido.referencia.split('').flatMap((ch, idx) => {
    const code = ch.charCodeAt(0);
    return [
      { w: (code % 3) + 1, h: true, key: `${idx}-a` },
      { w: ((code >> 1) % 2) + 1, h: false, key: `${idx}-b` },
      { w: ((code >> 2) % 3) + 1, h: true, key: `${idx}-c` },
    ];
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-etiqueta"
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="no-print flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h2 id="titulo-etiqueta" className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Vista previa de etiqueta de envío
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>Imprimir etiqueta</span>
            </button>
            <button
              type="button"
              onClick={onCerrar}
              aria-label="Cerrar etiqueta"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="p-6">
          <div
            id="zona-impresion"
            className="rounded-lg border-2 border-slate-900 bg-white p-6 text-slate-900"
          >
            <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
              <div>
                <p className="text-xs font-semibold tracking-wider text-slate-500">REMITENTE</p>
                <p className="text-lg font-bold tracking-tight text-slate-900">FotoCine Pro S.L.</p>
                <p className="text-xs text-slate-600">
                  Avda. Óptica y Vídeo 14 · 28010 Madrid · España
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs font-semibold text-slate-500">TRANSPORTISTA</p>
                <p className="text-base font-bold text-slate-900">
                  {pedido.transportista || 'Nacex'}
                </p>
                <p className="font-mono text-xs text-slate-600 tabular-nums">
                  Pedido #{pedido.id}
                </p>
              </div>
            </div>

            <div className="py-5">
              <p className="text-xs font-semibold tracking-wider text-slate-500">DESTINATARIO</p>
              <p className="mt-1 text-xl font-bold text-slate-900">
                {destinatario.nombre} {destinatario.apellidos}
              </p>
              <p className="mt-1 text-base text-slate-800">{destinatario.direccion}</p>
              <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                {destinatario.codigoPostal} — {destinatario.ciudad}
              </p>
              <p className="text-sm font-medium text-slate-700">
                {provincia} · {obtenerNombrePais(destinatario.pais)} ({destinatario.pais})
              </p>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                {destinatario.telefono && (
                  <span>
                    Tel: <strong className="font-mono">{destinatario.telefono}</strong>
                  </span>
                )}
                {destinatario.email && <span>Email: {destinatario.email}</span>}
              </div>
            </div>

            <div className="border-t border-slate-300 pt-3">
              <p className="text-xs font-semibold text-slate-500">
                CONTENIDO ({totalUnidades} {totalUnidades === 1 ? 'unidad' : 'unidades'})
              </p>
              <ul className="mt-1 space-y-0.5 text-xs text-slate-700">
                {pedido.lineas.map((l) => (
                  <li key={l.id}>
                    <span className="font-mono font-semibold">{l.cantidad}×</span> {l.producto}
                  </li>
                ))}
              </ul>
              {pedido.notas && (
                <p className="mt-2 rounded bg-slate-100 px-2.5 py-1.5 text-xs text-slate-700">
                  Observaciones: {pedido.notas}
                </p>
              )}
            </div>

            <div className="mt-5 flex flex-col items-center border-t-2 border-slate-900 pt-4">
              <div className="flex h-10 items-stretch gap-0.5" aria-hidden="true">
                {barras.map((b) => (
                  <div
                    key={b.key}
                    style={{ width: `${b.w * 2}px` }}
                    className={b.h ? 'bg-slate-900' : 'bg-transparent'}
                  />
                ))}
              </div>
              <p className="mt-1.5 font-mono text-sm font-bold tracking-[0.25em] text-slate-900">
                {pedido.referencia}
              </p>
              {pedido.numeroSeguimiento && (
                <p className="mt-0.5 font-mono text-xs text-slate-600">
                  Seguimiento: {pedido.numeroSeguimiento}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
