import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  PackageCheck,
  Truck,
} from 'lucide-react';
import { EstadoPedido } from '../types/pedido';

interface EstadoBadgeProps {
  estado: EstadoPedido;
  compacto?: boolean;
}

const CONFIG_ESTADOS: Record<
  EstadoPedido,
  {
    bg: string;
    text: string;
    border: string;
    icono: React.ComponentType<{ className?: string }>;
  }
> = {
  Pendiente: {
    bg: 'bg-slate-100 dark:bg-slate-800',
    text: 'text-slate-700 dark:text-slate-300',
    border: 'border-slate-200 dark:border-slate-700',
    icono: Clock,
  },
  Preparado: {
    bg: 'bg-blue-50 dark:bg-blue-950/60',
    text: 'text-blue-700 dark:text-blue-300',
    border: 'border-blue-200 dark:border-blue-800',
    icono: PackageCheck,
  },
  Enviado: {
    bg: 'bg-violet-50 dark:bg-violet-950/60',
    text: 'text-violet-700 dark:text-violet-300',
    border: 'border-violet-200 dark:border-violet-800',
    icono: Truck,
  },
  Entregado: {
    bg: 'bg-emerald-50 dark:bg-emerald-950/60',
    text: 'text-emerald-700 dark:text-emerald-300',
    border: 'border-emerald-200 dark:border-emerald-800',
    icono: CheckCircle2,
  },
  Incidencia: {
    bg: 'bg-red-50 dark:bg-red-950/60',
    text: 'text-red-700 dark:text-red-300',
    border: 'border-red-200 dark:border-red-800',
    icono: AlertTriangle,
  },
};

export const COLORES_ESTADO_HEX: Record<EstadoPedido, string> = {
  Pendiente: '#64748B',
  Preparado: '#2563EB',
  Enviado: '#7C3AED',
  Entregado: '#16A34A',
  Incidencia: '#DC2626',
};

/**
 * Insignia accesible de estado de envío: siempre combina color + icono + texto.
 */
export const EstadoBadge: React.FC<EstadoBadgeProps> = ({ estado, compacto = false }) => {
  const cfg = CONFIG_ESTADOS[estado] || CONFIG_ESTADOS.Pendiente;
  const Icono = cfg.icono;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border font-medium whitespace-nowrap shrink-0 ${cfg.bg} ${cfg.text} ${cfg.border} ${
        compacto ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs'
      }`}
    >
      <Icono className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{estado}</span>
    </span>
  );
};
