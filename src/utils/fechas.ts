/**
 * Formatea una fecha almacenada en historialEstados o campos de Firestore
 * (acepta string YYYY-MM-DD HH:mm, ISO, Date, o Firestore Timestamp) a "dd/MM/yyyy HH:mm".
 */
export function formatearFechaHoraHistorial(valor: unknown): string {
  if (!valor) return '—';

  let dateObj: Date | null = null;

  if (typeof valor === 'string') {
    const trimmed = valor.trim();
    if (!trimmed) return '—';
    // Intentar parsear "YYYY-MM-DD HH:mm" o ISO
    const normalizada = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
    const parsed = new Date(normalizada);
    if (!Number.isNaN(parsed.getTime())) {
      dateObj = parsed;
    } else {
      return trimmed;
    }
  } else if (valor instanceof Date) {
    if (!Number.isNaN(valor.getTime())) {
      dateObj = valor;
    }
  } else if (typeof valor === 'object') {
    const obj = valor as { toDate?: () => Date; seconds?: number };
    if (typeof obj.toDate === 'function') {
      const d = obj.toDate();
      if (d instanceof Date && !Number.isNaN(d.getTime())) {
        dateObj = d;
      }
    } else if (typeof obj.seconds === 'number') {
      const d = new Date(obj.seconds * 1000);
      if (!Number.isNaN(d.getTime())) {
        dateObj = d;
      }
    }
  }

  if (!dateObj) return '—';

  const fecha = dateObj.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const hora = dateObj.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${fecha} ${hora}`;
}
