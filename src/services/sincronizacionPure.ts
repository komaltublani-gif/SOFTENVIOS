import { deleteField, serverTimestamp } from 'firebase/firestore';
import {
  BultoEntregaNacex,
  BultoEnvio,
  EntregaNacex,
  Envio,
  FaltantePedidoEnvio,
  ImputacionEnvio,
  ImputacionEnvioBulto,
  ImputacionManual,
  LineaPedido,
  Pedido,
  ResumenPedidoEnvio,
} from '../types/pedido';

export function redondearImporte(valor: number): number {
  if (!Number.isFinite(valor) || valor < 0) return 0;
  return Math.round(valor * 100) / 100;
}

export function formatearImporteEUR(valor: number | undefined | null): string {
  const num = typeof valor === 'number' && Number.isFinite(valor) ? valor : 0;
  return `${num.toLocaleString('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`;
}

export function tieneImportePropioBulto(bulto: Pick<BultoEnvio, 'importe'>): boolean {
  return (
    typeof bulto.importe === 'number' &&
    Number.isFinite(bulto.importe) &&
    bulto.importe >= 0
  );
}

export function normalizarPersonaEnvio(nombre?: string | null): string {
  if (typeof nombre !== 'string') return '';
  return nombre
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ._-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export function personasEnvioCoinciden(
  a?: string | null,
  b?: string | null
): boolean {
  const na = normalizarPersonaEnvio(a);
  const nb = normalizarPersonaEnvio(b);
  return Boolean(na) && na === nb;
}

export function obtenerPersonaEfectivaBulto(
  bulto: Pick<BultoEnvio, 'personaEnvio'>,
  envio: Pick<Envio, 'personaEnvio'>
): string {
  const propia = typeof bulto.personaEnvio === 'string' ? bulto.personaEnvio.trim() : '';
  if (propia) return propia.slice(0, 120);
  const delEnvio = typeof envio.personaEnvio === 'string' ? envio.personaEnvio.trim() : '';
  return delEnvio.slice(0, 120);
}

export function calcularSumaBultosEnvio(bultos: Array<Pick<BultoEnvio, 'importe'>>): number {
  const sumaCents = bultos.reduce((acc, b) => {
    if (!tieneImportePropioBulto(b)) return acc;
    return acc + Math.round((b.importe as number) * 100);
  }, 0);
  return Math.max(0, Math.round(sumaCents) / 100);
}

export function calcularImportesPorBulto(
  envio: Pick<Envio, 'importe' | 'bultos' | 'calcularImporteDesdeBultos'>
): Map<number, number> {
  const resultado = new Map<number, number>();
  const bultos = envio.bultos || [];
  if (bultos.length === 0) return resultado;

  if (envio.calcularImporteDesdeBultos) {
    for (const b of bultos) {
      resultado.set(
        b.numeroBulto,
        tieneImportePropioBulto(b) ? redondearImporte(b.importe as number) : 0
      );
    }
    return resultado;
  }

  let sumaCustomCents = 0;
  const bultosHeredados: BultoEnvio[] = [];

  for (const b of bultos) {
    if (tieneImportePropioBulto(b)) {
      const imp = redondearImporte(b.importe as number);
      resultado.set(b.numeroBulto, imp);
      sumaCustomCents += Math.round(imp * 100);
    } else {
      bultosHeredados.push(b);
    }
  }

  if (bultosHeredados.length > 0) {
    const totalEnvioCents = Math.max(0, Math.round((Number(envio.importe) || 0) * 100));
    const restanteCents = Math.max(0, totalEnvioCents - sumaCustomCents);
    const n = bultosHeredados.length;
    const baseCents = Math.floor(restanteCents / n);
    const restoCents = restanteCents % n;

    bultosHeredados.forEach((b, idx) => {
      const cents = baseCents + (idx < restoCents ? 1 : 0);
      resultado.set(b.numeroBulto, cents / 100);
    });
  }

  return resultado;
}

export function obtenerPersonasUnicasEnvio(
  envio: Pick<Envio, 'personaEnvio' | 'bultos'>
): string[] {
  const vistas = new Map<string, string>();
  const bultos = envio.bultos || [];
  if (bultos.length === 0) {
    const p = (envio.personaEnvio || '').trim().slice(0, 120);
    return p ? [p] : [];
  }
  for (const b of bultos) {
    const p = obtenerPersonaEfectivaBulto(b, envio);
    if (!p) continue;
    const key = p.toLowerCase();
    if (!vistas.has(key)) {
      vistas.set(key, p);
    }
  }
  return Array.from(vistas.values());
}

export function normalizarNumeracionLineasPedido(lineas: LineaPedido[]): LineaPedido[] {
  return (lineas || []).map((l, idx) => ({
    ...l,
    numeroBultoPedido: idx + 1,
  }));
}

export function obtenerPosicionBultoEnPedido(
  pedido: Pick<Pedido, 'lineas'>,
  lineaId?: string,
  producto?: string
): { numero: number; total: number } | null {
  const lineas = pedido.lineas || [];
  const total = lineas.length;
  if (total === 0) return null;

  let idx = -1;
  if (lineaId) {
    idx = lineas.findIndex((l) => l.id === lineaId);
  }
  if (idx < 0 && producto) {
    idx = lineas.findIndex((l) => l.producto === producto);
  }
  if (idx < 0) return null;

  const linea = lineas[idx];
  const numero =
    typeof linea.numeroBultoPedido === 'number' &&
    Number.isInteger(linea.numeroBultoPedido) &&
    linea.numeroBultoPedido >= 1 &&
    linea.numeroBultoPedido <= total
      ? linea.numeroBultoPedido
      : idx + 1;

  return { numero, total };
}

export function sanitizarBultoEnvio(b: BultoEnvio, numeroBulto: number): BultoEnvio {
  const pid = Math.max(1, Math.trunc(Number(b.pedidoId) || 1));
  const refLimpia = String(b.pedidoReferencia || '').trim().slice(0, 32) || `PED${pid}`;
  const limpio: BultoEnvio = {
    numeroBulto,
    pedidoId: pid,
    pedidoReferencia: refLimpia,
    producto: String(b.producto || '').trim().slice(0, 240),
    cantidad: Math.max(1, Math.trunc(Number(b.cantidad) || 1)),
  };

  if (b.lineaId && String(b.lineaId).trim()) {
    limpio.lineaId = String(b.lineaId).trim().slice(0, 64);
  }
  if (
    typeof b.numeroBultoPedido === 'number' &&
    Number.isInteger(b.numeroBultoPedido) &&
    b.numeroBultoPedido >= 1
  ) {
    limpio.numeroBultoPedido = Math.trunc(b.numeroBultoPedido);
  }
  if (
    typeof b.totalBultosPedido === 'number' &&
    Number.isInteger(b.totalBultosPedido) &&
    b.totalBultosPedido >= 1
  ) {
    limpio.totalBultosPedido = Math.trunc(b.totalBultosPedido);
  }
  if (tieneImportePropioBulto(b)) {
    limpio.importe = redondearImporte(b.importe as number);
  }
  if (typeof b.personaEnvio === 'string' && b.personaEnvio.trim()) {
    limpio.personaEnvio = b.personaEnvio.trim().slice(0, 120);
  }
  if (typeof b.entregado === 'boolean') {
    limpio.entregado = b.entregado;
  }
  if (b.entregado === true && b.entregadoEn !== undefined && b.entregadoEn !== null) {
    limpio.entregadoEn = b.entregadoEn;
  }

  return limpio;
}

export function sanitizarFaltantePedidoEnvio(
  f: FaltantePedidoEnvio
): FaltantePedidoEnvio {
  const envioIdLimpio =
    typeof f.envioId === 'number' && Number.isInteger(f.envioId) && f.envioId > 0
      ? Math.trunc(f.envioId)
      : null;
  return {
    producto: String(f.producto || '').trim().slice(0, 240),
    envioId: envioIdLimpio,
  };
}

export function sanitizarResumenPedidoEnvio(
  r: ResumenPedidoEnvio
): ResumenPedidoEnvio {
  const pid = Math.max(1, Math.trunc(Number(r.pedidoId) || 1));
  const ref = String(r.pedidoReferencia || '').trim().slice(0, 32) || `PED${pid}`;
  const faltanLimpio = Math.max(0, Math.trunc(Number(r.faltan) || 0));
  const faltantes = Array.isArray(r.faltantes)
    ? r.faltantes.slice(0, 50).map(sanitizarFaltantePedidoEnvio)
    : [];
  return {
    pedidoId: pid,
    pedidoReferencia: ref,
    total: Math.max(0, Math.trunc(Number(r.total) || 0)),
    enEsteEnvio: Math.max(0, Math.trunc(Number(r.enEsteEnvio) || 0)),
    faltan: faltanLimpio,
    faltantes,
    completo: typeof r.completo === 'boolean' ? r.completo : faltanLimpio === 0,
  };
}

export function construirResumenYEnriquecerEnvio(
  envio: Pick<Envio, 'id' | 'bultos'>,
  pedidosMap: Map<number, Pedido>
): {
  bultos: BultoEnvio[];
  resumenPedidos: ResumenPedidoEnvio[];
} {
  const bultosEntrada = envio.bultos || [];
  const ordenPedidos: number[] = [];
  const bultosPorPedido = new Map<number, BultoEnvio[]>();
  const indicesLineasEnEsteEnvio = new Map<number, Set<number>>();

  for (const b of bultosEntrada) {
    if (!bultosPorPedido.has(b.pedidoId)) {
      ordenPedidos.push(b.pedidoId);
      bultosPorPedido.set(b.pedidoId, []);
      indicesLineasEnEsteEnvio.set(b.pedidoId, new Set<number>());
    }
    bultosPorPedido.get(b.pedidoId)!.push(b);
  }

  const bultosEnriquecidos: BultoEnvio[] = bultosEntrada
    .slice(0, 100)
    .map((b, idx) => {
      const pedido = pedidosMap.get(b.pedidoId);
      if (!pedido) {
        return sanitizarBultoEnvio(b, idx + 1);
      }

      const usados = indicesLineasEnEsteEnvio.get(b.pedidoId)!;
      const lineasPed = pedido.lineas || [];
      let lineaIdx = -1;
      if (b.lineaId) {
        lineaIdx = lineasPed.findIndex((l, lIdx) => l.id === b.lineaId && !usados.has(lIdx));
        if (lineaIdx < 0) {
          lineaIdx = lineasPed.findIndex((l) => l.id === b.lineaId);
        }
      }
      if (lineaIdx < 0) {
        lineaIdx = lineasPed.findIndex(
          (l, lIdx) =>
            !usados.has(lIdx) &&
            (l.envioId === envio.id || !l.envioId) &&
            l.producto.trim() === b.producto.trim()
        );
      }
      if (lineaIdx < 0) {
        lineaIdx = lineasPed.findIndex(
          (l, lIdx) => !usados.has(lIdx) && l.producto.trim() === b.producto.trim()
        );
      }
      if (lineaIdx >= 0) {
        usados.add(lineaIdx);
      }

      const totalBultosPedido = lineasPed.length;
      const lineaEncontrada = lineaIdx >= 0 ? lineasPed[lineaIdx] : undefined;
      const numeroBultoPedido =
        lineaEncontrada &&
        typeof lineaEncontrada.numeroBultoPedido === 'number' &&
        Number.isInteger(lineaEncontrada.numeroBultoPedido) &&
        lineaEncontrada.numeroBultoPedido >= 1 &&
        lineaEncontrada.numeroBultoPedido <= totalBultosPedido
          ? lineaEncontrada.numeroBultoPedido
          : lineaIdx >= 0
            ? lineaIdx + 1
            : b.numeroBultoPedido;

      return sanitizarBultoEnvio(
        {
          ...b,
          pedidoReferencia: (pedido.referencia || b.pedidoReferencia || `PED${pedido.id}`)
            .trim()
            .slice(0, 32),
          ...(numeroBultoPedido ? { numeroBultoPedido } : {}),
          ...(totalBultosPedido > 0 ? { totalBultosPedido } : {}),
        },
        idx + 1
      );
    });

  const resumenPedidos: ResumenPedidoEnvio[] = [];
  for (const pid of ordenPedidos.slice(0, 100)) {
    const pedido = pedidosMap.get(pid);
    const bultosPid = bultosPorPedido.get(pid) || [];

    if (!pedido) {
      const enEste = bultosPid.length;
      const totalEst = Math.max(
        enEste,
        ...bultosPid.map((x) => x.totalBultosPedido || 0)
      );
      resumenPedidos.push(
        sanitizarResumenPedidoEnvio({
          pedidoId: pid,
          pedidoReferencia: bultosPid[0]?.pedidoReferencia || `PED${pid}`,
          total: totalEst,
          enEsteEnvio: enEste,
          faltan: Math.max(0, totalEst - enEste),
          faltantes: [],
        })
      );
      continue;
    }

    const lineasPed = pedido.lineas || [];
    const usados = indicesLineasEnEsteEnvio.get(pid) || new Set<number>();
    const faltantes: FaltantePedidoEnvio[] = [];

    lineasPed.forEach((linea, lIdx) => {
      if (!usados.has(lIdx) && linea.entregado !== true) {
        faltantes.push({
          producto: String(linea.producto || '').trim().slice(0, 240),
          envioId:
            typeof linea.envioId === 'number' && linea.envioId > 0
              ? Math.trunc(linea.envioId)
              : null,
        });
      }
    });

    const total = lineasPed.length;
    const enEsteEnvio = Math.min(total, usados.size > 0 ? usados.size : bultosPid.length);
    const faltan = faltantes.length;

    resumenPedidos.push(
      sanitizarResumenPedidoEnvio({
        pedidoId: pedido.id,
        pedidoReferencia: pedido.referencia || `PED${pedido.id}`,
        total,
        enEsteEnvio,
        faltan,
        faltantes: faltantes.slice(0, 50),
        completo: faltan === 0,
      })
    );
  }

  return {
    bultos: bultosEnriquecidos,
    resumenPedidos,
  };
}

export function esEnvioIncompleto(
  envio: Pick<Envio, 'resumenPedidos'> | undefined | null
): boolean {
  if (!envio || !Array.isArray(envio.resumenPedidos)) return false;
  return envio.resumenPedidos.some((r) => r.faltan > 0);
}

export function esEnvioEntregadoParcialmente(
  envio: Pick<Envio, 'estado' | 'bultos' | 'resumenPedidos'> | undefined | null
): boolean {
  if (!envio) return false;
  const tieneAlgunBultoEntregado = (envio.bultos || []).some((b) => b.entregado === true);
  const incompleto = esEnvioIncompleto(envio);
  if (envio.estado === 'Entregado') {
    return incompleto;
  }
  return tieneAlgunBultoEntregado;
}

export function obtenerResumenesIncompletosEnvio(
  envio: Pick<Envio, 'resumenPedidos'> | undefined | null
): ResumenPedidoEnvio[] {
  if (!envio || !Array.isArray(envio.resumenPedidos)) return [];
  return envio.resumenPedidos.filter((r) => r.faltan > 0);
}

export function formatearEstadoIncompletoPedido(pedido: Pick<Pedido, 'lineas'>): {
  esIncompleto: boolean;
  entregados: number;
  total: number;
  faltan: number;
  textoBadge: string;
} {
  const lineas = pedido.lineas || [];
  const total = lineas.length;
  let entregados = 0;

  lineas.forEach((l) => {
    if (l.entregado === true) {
      entregados++;
    }
  });

  const faltan = Math.max(0, total - entregados);
  const esIncompleto = entregados > 0 && faltan > 0;

  if (!esIncompleto) {
    return { esIncompleto: false, entregados, total, faltan, textoBadge: '' };
  }

  const textoBadge = `INCOMPLETO · ${entregados} de ${total} bultos entregados`;

  return {
    esIncompleto: true,
    entregados,
    total,
    faltan,
    textoBadge,
  };
}

export function sonBultosIguales(a?: BultoEnvio[], b?: BultoEnvio[]): boolean {
  return JSON.stringify(a || []) === JSON.stringify(b || []);
}

export function sonResumenesIguales(
  a?: ResumenPedidoEnvio[],
  b?: ResumenPedidoEnvio[]
): boolean {
  return JSON.stringify(a || []) === JSON.stringify(b || []);
}

export function sanitizarImputacionManual(
  imp: ImputacionManual,
  fallbackIdx: number = 0
): ImputacionManual {
  const resultado: ImputacionManual = {
    id:
      String(imp.id || `manual-${Date.now()}-${fallbackIdx}`)
        .trim()
        .slice(0, 64) || `manual-${fallbackIdx}`,
    persona: String(imp.persona || '').trim().slice(0, 120),
    importe: redondearImporte(Number(imp.importe) || 0),
  };
  if (typeof imp.concepto === 'string' && imp.concepto.trim()) {
    resultado.concepto = imp.concepto.trim().slice(0, 160);
  }
  return resultado;
}

export function sanitizarListaImputacionesManuales(
  lista?: ImputacionManual[]
): ImputacionManual[] {
  if (!Array.isArray(lista) || lista.length === 0) return [];
  return lista.slice(0, 20).map((imp, idx) => sanitizarImputacionManual(imp, idx));
}

export function construirImputacionesEnvioPedido(
  pedidoId: number,
  envios: Envio[]
): ImputacionEnvio[] {
  const resultado: ImputacionEnvio[] = [];
  const enviosOrdenados = [...envios].sort((a, b) => a.id - b.id);

  for (const envio of enviosOrdenados) {
    const bultosPedido = (envio.bultos || []).filter((b) => b.pedidoId === pedidoId);
    if (bultosPedido.length === 0) continue;

    const importesPorBulto = calcularImportesPorBulto(envio);
    const gruposPorPersona = new Map<
      string,
      {
        persona: string;
        sumaCents: number;
        bultos: ImputacionEnvioBulto[];
      }
    >();

    for (const bulto of bultosPedido) {
      const persona = obtenerPersonaEfectivaBulto(bulto, envio);
      const clave = persona.toLowerCase();
      const impBulto = redondearImporte(importesPorBulto.get(bulto.numeroBulto) || 0);
      const centsBulto = Math.round(impBulto * 100);

      let grupo = gruposPorPersona.get(clave);
      if (!grupo) {
        grupo = {
          persona,
          sumaCents: 0,
          bultos: [],
        };
        gruposPorPersona.set(clave, grupo);
      }

      grupo.sumaCents += centsBulto;
      grupo.bultos.push({
        numeroBulto: bulto.numeroBulto,
        producto: String(bulto.producto || '').trim().slice(0, 240),
        cantidad: Math.max(1, Math.trunc(Number(bulto.cantidad) || 1)),
        importe: impBulto,
      });
    }

    const gruposOrdenados = Array.from(gruposPorPersona.values()).sort((a, b) =>
      a.persona.localeCompare(b.persona, 'es')
    );

    for (const grupo of gruposOrdenados) {
      resultado.push({
        envioId: Math.max(1, Math.trunc(Number(envio.id) || 1)),
        envioReferencia: String(envio.referencia || '').trim().slice(0, 32),
        persona: grupo.persona.slice(0, 120),
        importe: Math.max(0, Math.round(grupo.sumaCents) / 100),
        fecha: String(envio.fecha || '').trim().slice(0, 20),
        estado: envio.estado,
        bultos: grupo.bultos.slice(0, 100),
      });
    }
  }

  return resultado.slice(0, 50);
}

export function unirPersonasUnicas(personasRaw: Array<string | undefined>): string {
  const mapa = new Map<string, string>();
  for (const raw of personasRaw) {
    if (!raw) continue;
    for (const parte of raw.split(',')) {
      const limpia = parte.trim();
      if (!limpia) continue;
      const key = limpia.toLowerCase();
      if (!mapa.has(key)) {
        mapa.set(key, limpia);
      }
    }
  }
  return Array.from(mapa.values()).join(', ').slice(0, 120);
}

export function calcularTotalesPedido(
  imputacionesEnvio: ImputacionEnvio[],
  imputacionesManuales: ImputacionManual[] = []
): { importeTotal: number; personaEnvio: string } {
  let centsTotal = 0;
  const personas: string[] = [];

  for (const imp of imputacionesEnvio) {
    centsTotal += Math.round(redondearImporte(imp.importe) * 100);
    if (imp.persona && imp.persona.trim()) {
      personas.push(imp.persona.trim());
    }
  }

  for (const man of imputacionesManuales) {
    centsTotal += Math.round(redondearImporte(man.importe) * 100);
    if (man.persona && man.persona.trim()) {
      personas.push(man.persona.trim());
    }
  }

  return {
    importeTotal: Math.max(0, Math.round(centsTotal) / 100),
    personaEnvio: unirPersonasUnicas(personas),
  };
}

export function prepararActualizacionImputacionesPedido(
  pedido: Pick<Pedido, 'id' | 'imputacionesManuales'>,
  envios: Envio[]
): {
  imputacionesEnvio: ImputacionEnvio[];
  importeTotal: number;
  personaEnvio: string;
} {
  const imputacionesEnvio = construirImputacionesEnvioPedido(pedido.id, envios);
  const manuales = sanitizarListaImputacionesManuales(pedido.imputacionesManuales);
  const { importeTotal, personaEnvio } = calcularTotalesPedido(imputacionesEnvio, manuales);

  return {
    imputacionesEnvio,
    importeTotal,
    personaEnvio,
  };
}

export function traducirErrorSincronizacion(error: unknown): string {
  const codigo =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code).toLowerCase()
      : '';

  switch (codigo) {
    case 'permission-denied':
      return 'No tienes permisos suficientes para actualizar alguno de los pedidos o envíos afectados.';
    case 'unavailable':
    case 'deadline-exceeded':
      return 'Error de conexión con Firestore al sincronizar importes y personas. No se han guardado cambios parciales.';
    case 'aborted':
      return 'Conflicto de edición simultánea en Firestore. Inténtalo de nuevo.';
    case 'not-found':
      return 'Alguno de los pedidos o envíos afectados ya no existe en Firestore.';
    default:
      if (error instanceof Error && error.message) {
        return error.message;
      }
      return 'No se pudo completar la sincronización de importes y personas entre envíos y pedidos.';
  }
}

export interface TargetEntregaNacex {
  id: string;
  envioId: number;
  envioReferencia: string;
  personaEnvio: string;
  personaClave: string;
  pedidoId: number;
  pedidoReferencia: string;
  bultos: BultoEntregaNacex[];
}

export interface OperacionEntregaNacex {
  tipo: 'set' | 'update' | 'delete';
  id: string;
  data?: Record<string, unknown>;
}

export interface ResumenANacexEnvio {
  totalPedidos: number;
  entregadosCount: number;
  pendientesCount: number;
  esPendienteANacex: boolean;
  todosEntregadosANacex: boolean;
  algunoEntregadoANacex: boolean;
  personasEntrega: string[];
  ultimaFecha: unknown | null;
  registradoPorLista: string[];
  entregas: EntregaNacex[];
}

export function aMsSeguro(fecha: unknown): number {
  if (!fecha) return 0;
  if (typeof fecha === 'object' && fecha !== null) {
    if ('toMillis' in fecha && typeof (fecha as { toMillis?: () => number }).toMillis === 'function') {
      return (fecha as { toMillis: () => number }).toMillis();
    }
    if ('seconds' in fecha && typeof (fecha as { seconds?: unknown }).seconds === 'number') {
      return (fecha as { seconds: number }).seconds * 1000;
    }
  }
  if (fecha instanceof Date) return fecha.getTime();
  if (typeof fecha === 'string') {
    const parsed = Date.parse(fecha);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

export function construirIdEntregaNacex(
  envioId: number,
  personaClave: string,
  pedidoId: number
): string {
  const eid = Math.max(1, Math.trunc(Number(envioId) || 1));
  const pid = Math.max(1, Math.trunc(Number(pedidoId) || 1));
  const clave = normalizarPersonaEnvio(personaClave);
  return `${eid}__${clave}__${pid}`;
}

function sanitizarBultosEntregaNacex(bultos: BultoEntregaNacex[]): BultoEntregaNacex[] {
  return (bultos || []).slice(0, 50).map((b) => {
    const num = Math.max(1, Math.trunc(Number(b.numeroBultoPedido) || 1));
    const tot = Math.max(num, Math.trunc(Number(b.totalBultosPedido) || num));
    return {
      numeroBultoPedido: num,
      totalBultosPedido: tot,
      producto: String(b.producto || '').trim().slice(0, 200) || 'Producto',
      cantidad: Math.max(1, Math.trunc(Number(b.cantidad) || 1)),
    };
  });
}

function sonBultosEntregaNacexIguales(
  a?: BultoEntregaNacex[],
  b?: BultoEntregaNacex[]
): boolean {
  const listaA = sanitizarBultosEntregaNacex(a || []);
  const listaB = sanitizarBultosEntregaNacex(b || []);
  return JSON.stringify(listaA) === JSON.stringify(listaB);
}

export function calcularTargetsEntregasNacex(
  envio: Pick<Envio, 'id' | 'referencia' | 'estado' | 'personaEnvio' | 'bultos'>,
  pedidosMap?: Map<number, Pedido>
): Map<string, TargetEntregaNacex> {
  const resultado = new Map<string, TargetEntregaNacex>();
  if (envio.estado !== 'Enviado') {
    return resultado;
  }

  const eid = Math.max(1, Math.trunc(Number(envio.id) || 1));
  const envioRef = String(envio.referencia || `ENV${eid}`).trim().slice(0, 32) || `ENV${eid}`;
  const bultos = envio.bultos || [];

  for (const b of bultos) {
    const personaVisible = obtenerPersonaEfectivaBulto(b, envio);
    const personaClave = normalizarPersonaEnvio(personaVisible);
    if (!personaClave) continue;

    const pid = Math.max(1, Math.trunc(Number(b.pedidoId) || 1));
    const id = construirIdEntregaNacex(eid, personaClave, pid);
    const pedido = pedidosMap?.get(pid);
    const pedidoRef =
      String(pedido?.referencia || b.pedidoReferencia || `PED${pid}`).trim().slice(0, 32) ||
      `PED${pid}`;

    let numBultoPedido =
      typeof b.numeroBultoPedido === 'number' &&
      Number.isInteger(b.numeroBultoPedido) &&
      b.numeroBultoPedido >= 1
        ? Math.trunc(b.numeroBultoPedido)
        : undefined;
    let totBultosPedido =
      typeof b.totalBultosPedido === 'number' &&
      Number.isInteger(b.totalBultosPedido) &&
      b.totalBultosPedido >= 1
        ? Math.trunc(b.totalBultosPedido)
        : undefined;

    if (pedido && (!numBultoPedido || !totBultosPedido)) {
      const pos = obtenerPosicionBultoEnPedido(pedido, b.lineaId, b.producto);
      if (pos) {
        numBultoPedido = numBultoPedido || pos.numero;
        totBultosPedido = totBultosPedido || pos.total;
      }
    }

    const numFinal = Math.max(1, numBultoPedido || 1);
    const totFinal = Math.max(numFinal, totBultosPedido || numFinal);

    let target = resultado.get(id);
    if (!target) {
      target = {
        id,
        envioId: eid,
        envioReferencia: envioRef,
        personaEnvio: personaVisible.slice(0, 120),
        personaClave,
        pedidoId: pid,
        pedidoReferencia: pedidoRef,
        bultos: [],
      };
      resultado.set(id, target);
    }

    if (target.bultos.length < 50) {
      target.bultos.push({
        numeroBultoPedido: numFinal,
        totalBultosPedido: totFinal,
        producto: String(b.producto || '').trim().slice(0, 200) || 'Producto',
        cantidad: Math.max(1, Math.trunc(Number(b.cantidad) || 1)),
      });
    }
  }

  for (const target of resultado.values()) {
    target.bultos = sanitizarBultosEntregaNacex(
      [...target.bultos].sort((x, y) => x.numeroBultoPedido - y.numeroBultoPedido)
    );
  }

  return resultado;
}

export function construirOperacionesSyncEntregasNacex(
  envio: Pick<Envio, 'id' | 'referencia' | 'estado' | 'personaEnvio' | 'bultos'>,
  existentesPorEnvio: EntregaNacex[],
  pedidosMap?: Map<number, Pedido>,
  opciones?: { eliminado?: boolean }
): OperacionEntregaNacex[] {
  const operaciones: OperacionEntregaNacex[] = [];
  const eliminado = Boolean(opciones?.eliminado);
  const envioActivo = !eliminado && envio.estado === 'Enviado';

  const targets = envioActivo
    ? calcularTargetsEntregasNacex(envio, pedidosMap)
    : new Map<string, TargetEntregaNacex>();

  const existentesMap = new Map<string, EntregaNacex>();
  for (const docItem of existentesPorEnvio) {
    if (docItem.envioId === envio.id) {
      existentesMap.set(docItem.id, docItem);
    }
  }

  for (const [id, target] of targets.entries()) {
    const prev = existentesMap.get(id);
    if (!prev) {
      operaciones.push({
        tipo: 'set',
        id,
        data: {
          envioId: target.envioId,
          envioReferencia: target.envioReferencia,
          personaEnvio: target.personaEnvio,
          personaClave: target.personaClave,
          pedidoId: target.pedidoId,
          pedidoReferencia: target.pedidoReferencia,
          bultos: target.bultos,
          estado: 'Pendiente',
          modificadoTrasEntrega: false,
          creadoEn: serverTimestamp(),
          actualizadoEn: serverTimestamp(),
        },
      });
      continue;
    }

    const bultosCambiaron = !sonBultosEntregaNacexIguales(prev.bultos, target.bultos);
    const metaCambio =
      prev.envioReferencia !== target.envioReferencia ||
      prev.personaEnvio !== target.personaEnvio ||
      prev.pedidoReferencia !== target.pedidoReferencia;

    if (prev.estado === 'Entregado') {
      if (bultosCambiaron) {
        operaciones.push({
          tipo: 'update',
          id,
          data: {
            envioReferencia: target.envioReferencia,
            personaEnvio: target.personaEnvio,
            pedidoReferencia: target.pedidoReferencia,
            bultos: target.bultos,
            estado: 'Pendiente',
            modificadoTrasEntrega: true,
            entregadoANacexEn: deleteField(),
            entregadoANacexPor: deleteField(),
            entregadoANacexUid: deleteField(),
            registradoPor: deleteField(),
            actualizadoEn: serverTimestamp(),
          },
        });
      } else if (metaCambio) {
        operaciones.push({
          tipo: 'update',
          id,
          data: {
            envioReferencia: target.envioReferencia,
            personaEnvio: target.personaEnvio,
            pedidoReferencia: target.pedidoReferencia,
            actualizadoEn: serverTimestamp(),
          },
        });
      }
      continue;
    }

    const reviveDesdeAnulado = prev.estado === 'Anulado';
    if (reviveDesdeAnulado || bultosCambiaron || metaCambio) {
      operaciones.push({
        tipo: 'update',
        id,
        data: {
          envioReferencia: target.envioReferencia,
          personaEnvio: target.personaEnvio,
          pedidoReferencia: target.pedidoReferencia,
          bultos: target.bultos,
          estado: 'Pendiente',
          ...(reviveDesdeAnulado ? { modificadoTrasEntrega: false } : {}),
          actualizadoEn: serverTimestamp(),
        },
      });
    }
  }

  for (const [id, prev] of existentesMap.entries()) {
    if (targets.has(id)) continue;
    if (prev.estado === 'Entregado') {
      if (eliminado && prev.envioEliminado !== true) {
        operaciones.push({
          tipo: 'update',
          id,
          data: {
            envioEliminado: true,
            actualizadoEn: serverTimestamp(),
          },
        });
      }
      // Siempre conservar constancia de los documentos ya entregados a Nacex
      continue;
    }

    if (envioActivo || eliminado) {
      operaciones.push({
        tipo: 'delete',
        id,
      });
    } else if (prev.estado === 'Pendiente') {
      operaciones.push({
        tipo: 'update',
        id,
        data: {
          estado: 'Anulado',
          actualizadoEn: serverTimestamp(),
        },
      });
    }
  }

  return operaciones;
}

export function recolectarIdsEntregasNacexParaLectura(
  envios: Array<Pick<Envio, 'id' | 'referencia' | 'estado' | 'personaEnvio' | 'bultos'>>,
  prebuscados: EntregaNacex[],
  pedidosMap?: Map<number, Pedido>
): string[] {
  const ids = new Set<string>();
  const envioIds = new Set(envios.map((e) => e.id));

  for (const prev of prebuscados) {
    if (envioIds.has(prev.envioId)) {
      ids.add(prev.id);
    }
  }

  for (const envio of envios) {
    const targets = calcularTargetsEntregasNacex(envio, pedidosMap);
    for (const id of targets.keys()) {
      ids.add(id);
    }
  }

  return Array.from(ids);
}

export function resumirEntregasNacexPorEnvio(
  entregasNacex: EntregaNacex[],
  envio: Pick<Envio, 'id' | 'estado'>
): ResumenANacexEnvio {
  const relevantes = (entregasNacex || []).filter((e) => {
    if (e.envioId !== envio.id) return false;
    if (e.estado === 'Entregado') return true;
    return envio.estado === 'Enviado' && e.estado === 'Pendiente';
  });

  const ordenadas = [...relevantes].sort((a, b) => {
    if (a.estado !== b.estado) {
      return a.estado === 'Pendiente' ? -1 : 1;
    }
    return a.pedidoId - b.pedidoId || a.personaEnvio.localeCompare(b.personaEnvio, 'es');
  });

  let entregadosCount = 0;
  let pendientesCount = 0;
  const personasMap = new Map<string, string>();
  const registradosMap = new Map<string, string>();
  let ultimaFecha: unknown | null = null;
  let ultimaFechaMs = 0;

  for (const e of ordenadas) {
    if (e.estado === 'Entregado') {
      entregadosCount++;
      const quien = (e.entregadoANacexPor || e.personaEnvio || '').trim();
      if (quien) {
        const key = normalizarPersonaEnvio(quien) || quien.toLowerCase();
        if (!personasMap.has(key)) personasMap.set(key, quien);
      }
      if (typeof e.registradoPor === 'string' && e.registradoPor.trim()) {
        const reg = e.registradoPor.trim();
        const keyR = normalizarPersonaEnvio(reg) || reg.toLowerCase();
        if (!registradosMap.has(keyR)) registradosMap.set(keyR, reg);
      }
      const ms = aMsSeguro(e.entregadoANacexEn);
      if (e.entregadoANacexEn && ms >= ultimaFechaMs) {
        ultimaFechaMs = ms;
        ultimaFecha = e.entregadoANacexEn;
      }
    } else if (e.estado === 'Pendiente') {
      pendientesCount++;
    }
  }

  const totalPedidos = ordenadas.length;
  return {
    totalPedidos,
    entregadosCount,
    pendientesCount,
    esPendienteANacex: envio.estado === 'Enviado' && pendientesCount > 0,
    todosEntregadosANacex: totalPedidos > 0 && entregadosCount === totalPedidos,
    algunoEntregadoANacex: entregadosCount > 0,
    personasEntrega: Array.from(personasMap.values()),
    ultimaFecha,
    registradoPorLista: Array.from(registradosMap.values()),
    entregas: ordenadas,
  };
}
