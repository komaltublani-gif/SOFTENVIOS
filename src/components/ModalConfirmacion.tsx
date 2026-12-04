import React from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';

interface ModalConfirmacionProps {
  abierto: boolean;
  titulo: string;
  mensaje: string;
  textoConfirmar?: string;
  textoCancelar?: string;
  variante?: 'peligro' | 'aviso' | 'exito' | 'naranja';
  cargando?: boolean;
  contenidoAntes?: React.ReactNode;
  onConfirmar: () => void;
  onCancelar: () => void;
}

export const ModalConfirmacion: React.FC<ModalConfirmacionProps> = ({
  abierto,
  titulo,
  mensaje,
  textoConfirmar = 'Confirmar',
  textoCancelar = 'Cancelar',
  variante = 'peligro',
  cargando = false,
  contenidoAntes,
  onConfirmar,
  onCancelar,
}) => {
  if (!abierto) return null;

  const iconoContenedorClass =
    variante === 'peligro'
      ? 'bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400'
      : variante === 'exito'
        ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
        : variante === 'naranja'
          ? 'bg-orange-50 text-orange-600 dark:bg-orange-950/60 dark:text-orange-400'
          : 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400';

  const botonConfirmarClass =
    variante === 'peligro'
      ? 'bg-red-600 hover:bg-red-700 focus-visible:outline-red-600'
      : variante === 'exito'
        ? 'bg-emerald-600 hover:bg-emerald-700 focus-visible:outline-emerald-600'
        : variante === 'naranja'
          ? 'bg-orange-600 hover:bg-orange-700 focus-visible:outline-orange-600'
          : 'bg-amber-600 hover:bg-amber-700 focus-visible:outline-amber-600';

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-confirmacion-titulo"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${iconoContenedorClass}`}
            >
              {variante === 'exito' ? (
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <h2
              id="modal-confirmacion-titulo"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {titulo}
            </h2>
          </div>
          <button
            type="button"
            disabled={cargando}
            onClick={onCancelar}
            aria-label="Cerrar ventana"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {contenidoAntes && <div className="mt-4">{contenidoAntes}</div>}

        <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">{mensaje}</p>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            disabled={cargando}
            onClick={onCancelar}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {textoCancelar}
          </button>
          <button
            type="button"
            disabled={cargando}
            onClick={onConfirmar}
            className={`rounded-lg px-4 py-2 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60 ${botonConfirmarClass}`}
          >
            {textoConfirmar}
          </button>
        </div>
      </div>
    </div>
  );
};
