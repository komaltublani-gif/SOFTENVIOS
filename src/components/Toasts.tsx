import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { usePedidos } from '../context/PedidosContext';

/**
 * Notificaciones toast accesibles para confirmar acciones en la interfaz.
 */
export const Toasts: React.FC = () => {
  const { toasts, descartarToast } = usePedidos();

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="no-print fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full px-4 sm:px-0"
    >
      {toasts.map((t) => {
        const estilos = {
          exito: {
            borde: 'border-emerald-200 dark:border-emerald-800',
            icono: <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />,
          },
          aviso: {
            borde: 'border-amber-200 dark:border-amber-800',
            icono: <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" />,
          },
          error: {
            borde: 'border-red-200 dark:border-red-800',
            icono: <XCircle className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0" />,
          },
          info: {
            borde: 'border-blue-200 dark:border-blue-800',
            icono: <Info className="h-5 w-5 text-blue-600 dark:text-blue-400 shrink-0" />,
          },
        }[t.tipo];

        return (
          <div
            key={t.id}
            role="status"
            className={`flex items-start gap-3 rounded-lg border bg-white p-3.5 shadow-lg dark:bg-slate-900 ${estilos.borde}`}
          >
            {estilos.icono}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.titulo}</p>
              {t.descripcion && (
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{t.descripcion}</p>
              )}
              {t.accionTexto && t.onAccion && (
                <button
                  type="button"
                  onClick={() => {
                    t.onAccion?.();
                    descartarToast(t.id);
                  }}
                  className="mt-2 inline-flex items-center rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
                >
                  {t.accionTexto}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => descartarToast(t.id)}
              aria-label="Cerrar notificación"
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-800 dark:hover:text-slate-300"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
