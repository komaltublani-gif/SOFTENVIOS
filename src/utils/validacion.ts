import { AvisoCalidad, Pedido } from '../types/pedido';

/**
 * Validación de formato de email, código postal por país, teléfono y referencias,
 * además del cálculo de avisos de calidad de datos.
 */

export function validarEmail(email: string): boolean {
  if (!email) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export function validarCodigoPostal(cp: string, pais: string): boolean {
  const limpio = (cp || '').trim().toUpperCase();
  const paisNorm = (pais || 'ES').trim().toUpperCase();
  if (!limpio) return false;

  switch (paisNorm) {
    case 'ES':
      // Códigos postales españoles: 01000 - 52999
      return /^(?:0[1-9]|[1-4]\d|5[0-2])\d{3}$/.test(limpio);
    case 'FR':
    case 'DE':
    case 'IT':
      return /^\d{5}$/.test(limpio);
    case 'PT':
      return /^\d{4}-?\d{3}$/.test(limpio);
    case 'AD':
      return /^AD\d{3}$/.test(limpio);
    case 'GB':
      return /^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/.test(limpio);
    default:
      return /^[A-Z0-9\-\s]{3,10}$/.test(limpio);
  }
}

export function validarTelefono(telefono: string): boolean {
  if (!telefono) return false;
  const digitos = telefono.replace(/\D/g, '');
  return digitos.length >= 9 && digitos.length <= 15;
}

export function validarReferencia(ref: string): boolean {
  return /^[A-Z]{9}$/.test((ref || '').trim());
}

/**
 * Calcula todos los avisos de calidad para un listado completo de pedidos.
 */
export function calcularAvisosCalidad(pedidos: Pedido[]): {
  avisos: AvisoCalidad[];
  avisosPorPedido: Map<number, AvisoCalidad[]>;
  referenciasDuplicadas: Set<string>;
  clientesPorEmail: Map<string, Pedido[]>;
} {
  const conteoReferencias = new Map<string, number>();
  const clientesPorEmail = new Map<string, Pedido[]>();

  for (const p of pedidos) {
    const ref = (p.referencia || '').trim().toUpperCase();
    if (ref) {
      conteoReferencias.set(ref, (conteoReferencias.get(ref) || 0) + 1);
    }

    const email = (p.destinatario.email || '').trim().toLowerCase();
    if (email && validarEmail(email)) {
      const lista = clientesPorEmail.get(email) || [];
      lista.push(p);
      clientesPorEmail.set(email, lista);
    }
  }

  const referenciasDuplicadas = new Set<string>();
  for (const [ref, count] of conteoReferencias.entries()) {
    if (count > 1) referenciasDuplicadas.add(ref);
  }

  const avisos: AvisoCalidad[] = [];
  const avisosPorPedido = new Map<number, AvisoCalidad[]>();

  for (const p of pedidos) {
    const listaPedido: AvisoCalidad[] = [];
    const nombreCompleto = `${p.destinatario.nombre} ${p.destinatario.apellidos}`.trim() || 'Sin nombre';

    // 1. Múltiples destinatarios bajo el mismo ID (marcado en importación)
    if (p.avisosImportacion && p.avisosImportacion.length > 0) {
      for (const msg of p.avisosImportacion) {
        listaPedido.push({
          pedidoId: p.id,
          referencia: p.referencia,
          destinatarioNombre: nombreCompleto,
          tipo: 'multi_destinatario',
          mensaje: msg,
        });
      }
    }

    // 2. Sin teléfono o teléfono inválido
    if (!p.destinatario.telefono || !validarTelefono(p.destinatario.telefono)) {
      listaPedido.push({
        pedidoId: p.id,
        referencia: p.referencia,
        destinatarioNombre: nombreCompleto,
        tipo: 'sin_telefono',
        mensaje: p.destinatario.telefono
          ? `Teléfono con formato incompleto (${p.destinatario.telefono})`
          : 'Falta teléfono de contacto del destinatario',
      });
    }

    // 3. Sin email o email inválido
    if (!p.destinatario.email || !validarEmail(p.destinatario.email)) {
      listaPedido.push({
        pedidoId: p.id,
        referencia: p.referencia,
        destinatarioNombre: nombreCompleto,
        tipo: 'email_invalido',
        mensaje: p.destinatario.email
          ? `Email con formato inválido (${p.destinatario.email})`
          : 'Falta correo electrónico del destinatario',
      });
    }

    // 4. Código postal inválido para el país
    if (!validarCodigoPostal(p.destinatario.codigoPostal, p.destinatario.pais)) {
      listaPedido.push({
        pedidoId: p.id,
        referencia: p.referencia,
        destinatarioNombre: nombreCompleto,
        tipo: 'cp_invalido',
        mensaje: p.destinatario.codigoPostal
          ? `Código postal inválido (${p.destinatario.codigoPostal}) para ${p.destinatario.pais}`
          : 'Falta código postal',
      });
    }

    // 5. Referencia duplicada
    const refNorm = (p.referencia || '').trim().toUpperCase();
    if (refNorm && referenciasDuplicadas.has(refNorm)) {
      listaPedido.push({
        pedidoId: p.id,
        referencia: p.referencia,
        destinatarioNombre: nombreCompleto,
        tipo: 'referencia_duplicada',
        mensaje: `Referencia duplicada (${refNorm}) en otro pedido`,
      });
    }

    // 6. Sin líneas de producto
    if (!p.lineas || p.lineas.length === 0) {
      listaPedido.push({
        pedidoId: p.id,
        referencia: p.referencia,
        destinatarioNombre: nombreCompleto,
        tipo: 'sin_productos',
        mensaje: 'El pedido no tiene productos asignados',
      });
    }

    if (listaPedido.length > 0) {
      avisosPorPedido.set(p.id, listaPedido);
      avisos.push(...listaPedido);
    }
  }

  return {
    avisos,
    avisosPorPedido,
    referenciasDuplicadas,
    clientesPorEmail,
  };
}
