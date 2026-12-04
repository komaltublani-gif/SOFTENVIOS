import React from 'react';

interface EstadoVacioProps {
  titulo: string;
  descripcion: string;
  textoAccion?: string;
  onAccion?: () => void;
  textoSecundario?: string;
  onSecundario?: () => void;
}

/**
 * Estado vacío con ilustración vectorial sencilla y acciones claras.
 */
export const EstadoVacio: React.FC<EstadoVacioProps> = ({
  titulo,
  descripcion,
  textoAccion,
  onAccion,
  textoSecundario,
  onSecundario,
}) => {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-900">
      <svg
        className="h-24 w-24 text-slate-300 dark:text-slate-600"
        viewBox="0 0 120 120"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <rect
          x="20"
          y="34"
          width="80"
          height="62"
          rx="8"
          stroke="currentColor"
          strokeWidth="2.5"
        />
        <path
          d="M20 48H100"
          stroke="currentColor"
          strokeWidth="2.5"
        />
        <path
          d="M46 34L52 20H68L74 34"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <circle
          cx="60"
          cy="71"
          r="13"
          stroke="currentColor"
          strokeWidth="2.5"
        />
        <circle cx="60" cy="71" r="4.5" fill="currentColor" />
      </svg>

      <h3 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">{titulo}</h3>
      <p className="mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">{descripcion}</p>

      {(onAccion || onSecundario) && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {onAccion && textoAccion && (
            <button
              type="button"
              onClick={onAccion}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {textoAccion}
            </button>
          )}
          {onSecundario && textoSecundario && (
            <button
              type="button"
              onClick={onSecundario}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {textoSecundario}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
