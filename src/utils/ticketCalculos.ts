import {
  AnchoPapelTicket,
  ConfigTicket,
  DesgloseIgiTicket,
  FORMAS_PAGO_TICKET,
  FormaPagoTicket,
  LineaTicketEnvio,
  REGLAS_REDONDEO_TICKET,
  ReglaRedondeoTicket,
} from '../types/pedido';

export const MAX_LINEAS_TICKET = 40;
export const MAX_DESGLOSE_IGI = 6;
export const MAX_IMPRESIONES_TICKET = 50;
export const MAX_LOGO_CHARS_FIRESTORE = 153600; // ~150 KB
export const MAX_LOGO_BYTES_SUBIDA = 120 * 1024; // 120 KB

export const CONFIG_TICKET_DEFECTO: ConfigTicket = {
  razonSocial: 'FOTO CINE COLOR 2015 S.L.',
  nrt: 'L712751G',
  calle: 'MERITXELL',
  codigoPostal: 'AD500',
  pais: 'ANDORRA',
  telefono: '+376 349343',
  pdv: 'PUESTO 1 - FOTO CINE COLOR',
  serie: 'ENV',
  tiposIgi: [0, 1, 2.5, 4.5, 9.5],
  igiPorDefecto: 4.5,
  preciosConIgi: false,
  reglaRedondeo: '0.10',
  anchoPapelDefecto: 80,
  anchoImprimible80: 72,
  anchoImprimible58: 52.5,
  mostrarOP: true,
  mostrarPedidoEnLinea: true,
  mostrarDesgloseIgi: true,
  mostrarDocumentoNoFiscal: true,
  textoDocumentoNoFiscal: 'Documento no fiscal',
  mostrarCopiaEnReimpresion: true,
  textoCopia: '*** COPIA ***',
  textoPie: '****Gracias por su visita****',
  logoDataUrl: '',
};

export type LineaTicketEntrada = Omit<LineaTicketEnvio, 'importeCent'>;

export interface ResultadoCalculoTicket {
  lineas: LineaTicketEnvio[];
  preciosConIgi: boolean;
  reglaRedondeo: ReglaRedondeoTicket;
  baseTotalCent: number;
  igiTotalCent: number;
  totalAntesRedondeoCent: number;
  redondeoCent: number;
  totalCent: number;
  desgloseIgi: DesgloseIgiTicket[];
}

export function eurosACentimos(euros: number): number {
  if (!Number.isFinite(euros) || euros < 0) return 0;
  return Math.round(euros * 100);
}

export function centimosAEuros(cent: number): number {
  if (!Number.isFinite(cent) || cent < 0) return 0;
  return Math.round(cent) / 100;
}

export function parsearPrecioEurosACentimos(valor: string): number | null {
  const limpio = valor.trim().replace(',', '.');
  if (!limpio) return null;
  const num = Number(limpio);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function normalizarDescuento(descuento: number): number {
  if (!Number.isFinite(descuento) || descuento < 0) return 0;
  if (descuento > 100) return 100;
  return Math.round(descuento * 100) / 100;
}

export function normalizarUnidades(unidades: number): number {
  if (!Number.isFinite(unidades) || unidades <= 0) return 1;
  return Math.round(unidades * 100) / 100;
}

export function normalizarTipoIgi(tipo: number): number {
  if (!Number.isFinite(tipo) || tipo < 0) return 0;
  if (tipo > 100) return 100;
  return Math.round(tipo * 10) / 10;
}

export function tipoIgiADecimas(tipoIgi: number): number {
  if (!Number.isFinite(tipoIgi) || tipoIgi < 0) return 0;
  if (tipoIgi > 100) return 1000;
  return Math.round(tipoIgi * 10);
}

export function sanitizarReglaRedondeo(valor?: string | null): ReglaRedondeoTicket {
  const limpio = String(valor || '').trim();
  return REGLAS_REDONDEO_TICKET.some((r) => r.valor === limpio)
    ? (limpio as ReglaRedondeoTicket)
    : CONFIG_TICKET_DEFECTO.reglaRedondeo;
}

/**
 * Importe de línea = redondeo (mitad hacia arriba) de unidades * precio * (1 - %D/100), en céntimos enteros.
 */
export function calcularImporteLineaCent(
  unidades: number,
  precioCent: number,
  descuento: number = 0
): number {
  const uCent = Number.isFinite(unidades) && unidades > 0 ? Math.round(unidades * 100) : 0;
  const pCent = Number.isFinite(precioCent) && precioCent >= 0 ? Math.round(precioCent) : 0;
  const dCent = Math.round(normalizarDescuento(descuento) * 100); // 0..10000
  if (uCent <= 0 || pCent <= 0 || dCent >= 10000) return 0;

  const numerador = BigInt(uCent) * BigInt(pCent) * BigInt(10000 - dCent);
  const redondeado = (numerador + 500000n) / 1000000n;
  return Number(redondeado);
}

/**
 * Redondeo del total final en aritmética entera (céntimos):
 * - '0.10': múltiplos de 10 cent (0,01..0,04 -> 0,00; 0,05..0,09 -> 0,10)
 * - '0.05': múltiplos de 5 cent (0,01..0,02 -> 0,00; 0,03..0,04 -> 0,05)
 * - '1.00': múltiplos de 100 cent (0,01..0,49 -> 0,00; 0,50..0,99 -> 1,00)
 * - 'ninguno': sin redondeo
 */
export function aplicarReglaRedondeoCent(
  totalAntesRedondeoCent: number,
  regla: ReglaRedondeoTicket
): { totalCent: number; redondeoCent: number } {
  const base = Number.isFinite(totalAntesRedondeoCent)
    ? Math.max(0, Math.round(totalAntesRedondeoCent))
    : 0;

  let paso = 0;
  switch (regla) {
    case '0.10':
      paso = 10;
      break;
    case '0.05':
      paso = 5;
      break;
    case '1.00':
      paso = 100;
      break;
    case 'ninguno':
    default:
      return { totalCent: base, redondeoCent: 0 };
  }

  const mitad = Math.floor(paso / 2);
  const totalCent = Math.floor((base + mitad) / paso) * paso;
  return {
    totalCent,
    redondeoCent: totalCent - base,
  };
}

export function sanitizarLineaTicket(linea: LineaTicketEntrada | LineaTicketEnvio): LineaTicketEnvio {
  const unidades = normalizarUnidades(Number(linea.unidades) || 1);
  const precioCent = Math.max(0, Math.round(Number(linea.precioCent) || 0));
  const descuento = normalizarDescuento(Number(linea.descuento) || 0);
  const tipoIgi = normalizarTipoIgi(Number(linea.tipoIgi) || 0);
  const importeCent = calcularImporteLineaCent(unidades, precioCent, descuento);
  const manual = Boolean(linea.manual);

  const limpia: LineaTicketEnvio = {
    descripcion: String(linea.descripcion || '').trim().slice(0, 200) || 'Artículo',
    unidades,
    precioCent,
    descuento,
    tipoIgi,
    importeCent,
    manual,
  };

  if (
    !manual &&
    typeof linea.pedidoId === 'number' &&
    Number.isInteger(linea.pedidoId) &&
    linea.pedidoId > 0
  ) {
    limpia.pedidoId = Math.trunc(linea.pedidoId);
  }
  if (
    !manual &&
    typeof linea.numeroBultoPedido === 'number' &&
    Number.isInteger(linea.numeroBultoPedido) &&
    linea.numeroBultoPedido >= 1
  ) {
    limpia.numeroBultoPedido = Math.trunc(linea.numeroBultoPedido);
  }
  if (
    !manual &&
    typeof linea.totalBultosPedido === 'number' &&
    Number.isInteger(linea.totalBultosPedido) &&
    linea.totalBultosPedido >= 1
  ) {
    limpia.totalBultosPedido = Math.trunc(linea.totalBultosPedido);
  }

  return limpia;
}

export function calcularTotalesTicket(
  lineasInput: Array<LineaTicketEntrada | LineaTicketEnvio>,
  preciosConIgi: boolean = false,
  reglaRedondeo: ReglaRedondeoTicket = '0.10'
): ResultadoCalculoTicket {
  const regla = sanitizarReglaRedondeo(reglaRedondeo);
  const lineas = (lineasInput || []).slice(0, MAX_LINEAS_TICKET).map(sanitizarLineaTicket);
  const gruposPorDecimas = new Map<number, number>();

  for (const linea of lineas) {
    const decimas = tipoIgiADecimas(linea.tipoIgi);
    const prev = gruposPorDecimas.get(decimas) ?? 0;
    gruposPorDecimas.set(decimas, prev + linea.importeCent);
  }

  const decimasOrdenadas = Array.from(gruposPorDecimas.keys())
    .sort((a, b) => a - b)
    .slice(0, MAX_DESGLOSE_IGI);

  const desgloseIgi: DesgloseIgiTicket[] = [];
  let baseTotalCent = 0;
  let igiTotalCent = 0;

  for (const tipoDecimas of decimasOrdenadas) {
    const importeGrupoCent = gruposPorDecimas.get(tipoDecimas) ?? 0;
    const tipoIgi = tipoDecimas / 10;

    if (!preciosConIgi) {
      const baseCent = importeGrupoCent;
      const cuotaCent =
        tipoDecimas === 0
          ? 0
          : Number((BigInt(baseCent) * BigInt(tipoDecimas) + 500n) / 1000n);
      desgloseIgi.push({ tipoIgi, baseCent, cuotaCent });
      baseTotalCent += baseCent;
      igiTotalCent += cuotaCent;
    } else {
      const denom = 1000n + BigInt(tipoDecimas);
      const baseCent =
        tipoDecimas === 0
          ? importeGrupoCent
          : Number((BigInt(importeGrupoCent) * 1000n + denom / 2n) / denom);
      const cuotaCent = importeGrupoCent - baseCent;
      desgloseIgi.push({ tipoIgi, baseCent, cuotaCent });
      baseTotalCent += baseCent;
      igiTotalCent += cuotaCent;
    }
  }

  const totalAntesRedondeoCent = baseTotalCent + igiTotalCent;
  const { totalCent, redondeoCent } = aplicarReglaRedondeoCent(totalAntesRedondeoCent, regla);

  return {
    lineas,
    preciosConIgi: Boolean(preciosConIgi),
    reglaRedondeo: regla,
    baseTotalCent,
    igiTotalCent,
    totalAntesRedondeoCent,
    redondeoCent,
    totalCent,
    desgloseIgi,
  };
}

/**
 * Formato español sin separador de miles y con coma decimal: ej. 64500 -> "645,00"
 */
export function formatearImporteTicket(cent: number): string {
  const seguro = Number.isFinite(cent) ? Math.round(cent) : 0;
  const negativo = seguro < 0;
  const abs = Math.abs(seguro);
  const euros = Math.floor(abs / 100);
  const cents = String(abs % 100).padStart(2, '0');
  return `${negativo ? '-' : ''}${euros},${cents}`;
}

export function formatearRedondeoTicket(cent: number): string {
  const seguro = Number.isFinite(cent) ? Math.round(cent) : 0;
  if (seguro > 0) return `+${formatearImporteTicket(seguro)}`;
  return formatearImporteTicket(seguro);
}

export function formatearCantidadTicket(unidades: number): string {
  const num = Number.isFinite(unidades) && unidades > 0 ? unidades : 0;
  return num.toFixed(2).replace('.', ',');
}

export function formatearPorcentajeTicket(valor: number): string {
  const num = Number.isFinite(valor) && valor >= 0 ? valor : 0;
  return num.toFixed(2).replace('.', ',');
}

export function formatearTipoIgiEtiqueta(valor: number): string {
  const limpio = normalizarTipoIgi(valor);
  return Number.isInteger(limpio)
    ? String(limpio)
    : String(limpio).replace('.', ',');
}

export function formatearDescuentoCorto(descuento: number): string {
  const d = normalizarDescuento(descuento);
  if (d <= 0) return '';
  const texto = Number.isInteger(d)
    ? String(d)
    : String(d).replace('.', ',');
  return `-${texto}%`;
}

export function convertirValorADate(valor?: unknown): Date {
  if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
    return valor;
  }
  if (typeof valor === 'string' && valor.trim()) {
    const normalizada = valor.includes('T') ? valor.trim() : valor.trim().replace(' ', 'T');
    const parsed = new Date(normalizada);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  if (typeof valor === 'object' && valor !== null) {
    const obj = valor as { toDate?: () => Date; seconds?: number };
    if (typeof obj.toDate === 'function') {
      const d = obj.toDate();
      if (d instanceof Date && !Number.isNaN(d.getTime())) return d;
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      const d = new Date(obj.seconds * 1000);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  return new Date();
}

export function formatearFechaHoraAndorra(valor?: unknown): {
  fecha: string;
  hora: string;
  anio: number;
} {
  const d = convertirValorADate(valor);
  const partesFecha = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Andorra',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(d);

  const dia = partesFecha.find((p) => p.type === 'day')?.value ?? '01';
  const mes = partesFecha.find((p) => p.type === 'month')?.value ?? '01';
  const anioStr = partesFecha.find((p) => p.type === 'year')?.value ?? '2026';

  const partesHora = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Andorra',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);

  const hora = partesHora.find((p) => p.type === 'hour')?.value ?? '00';
  const minuto = partesHora.find((p) => p.type === 'minute')?.value ?? '00';
  const segundo = partesHora.find((p) => p.type === 'second')?.value ?? '00';

  return {
    fecha: `${dia}-${mes}-${anioStr}`,
    hora: `${hora === '24' ? '00' : hora}:${minuto}:${segundo}`,
    anio: Number(anioStr) || d.getFullYear(),
  };
}

export function sanitizarFormaPagoTicket(valor?: string | null): FormaPagoTicket {
  const limpio = String(valor || '').trim();
  return (FORMAS_PAGO_TICKET as string[]).includes(limpio)
    ? (limpio as FormaPagoTicket)
    : '';
}

export function sanitizarAnchoPapel(valor?: number | null): AnchoPapelTicket {
  return valor === 58 ? 58 : 80;
}

export function sanitizarSerieTicket(serie?: string | null): string {
  const limpia = String(serie || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 16);
  return limpia || CONFIG_TICKET_DEFECTO.serie;
}

export function sanitizarConfigTicket(raw?: Partial<ConfigTicket> | null): ConfigTicket {
  const fuente = raw || {};
  const tiposRaw = Array.isArray(fuente.tiposIgi)
    ? fuente.tiposIgi
        .map((n) => normalizarTipoIgi(Number(n)))
        .filter((n) => Number.isFinite(n) && n >= 0 && n <= 100)
    : [];
  const tiposUnicos = Array.from(new Set(tiposRaw)).sort((a, b) => a - b).slice(0, MAX_DESGLOSE_IGI);
  const tiposIgi = tiposUnicos.length > 0 ? tiposUnicos : [...CONFIG_TICKET_DEFECTO.tiposIgi];

  const igiDefRaw = normalizarTipoIgi(Number(fuente.igiPorDefecto));
  const igiPorDefecto =
    Number.isFinite(Number(fuente.igiPorDefecto)) && tiposIgi.includes(igiDefRaw)
      ? igiDefRaw
      : tiposIgi.includes(CONFIG_TICKET_DEFECTO.igiPorDefecto)
        ? CONFIG_TICKET_DEFECTO.igiPorDefecto
        : tiposIgi[0];

  const ancho80 = Number(fuente.anchoImprimible80);
  const ancho58 = Number(fuente.anchoImprimible58);

  return {
    razonSocial:
      String(fuente.razonSocial ?? CONFIG_TICKET_DEFECTO.razonSocial).trim().slice(0, 120) ||
      CONFIG_TICKET_DEFECTO.razonSocial,
    nrt:
      String(fuente.nrt ?? CONFIG_TICKET_DEFECTO.nrt).trim().slice(0, 40) ||
      CONFIG_TICKET_DEFECTO.nrt,
    calle:
      String(fuente.calle ?? CONFIG_TICKET_DEFECTO.calle).trim().slice(0, 120) ||
      CONFIG_TICKET_DEFECTO.calle,
    codigoPostal:
      String(fuente.codigoPostal ?? CONFIG_TICKET_DEFECTO.codigoPostal).trim().slice(0, 20) ||
      CONFIG_TICKET_DEFECTO.codigoPostal,
    pais:
      String(fuente.pais ?? CONFIG_TICKET_DEFECTO.pais).trim().slice(0, 60) ||
      CONFIG_TICKET_DEFECTO.pais,
    telefono:
      String(fuente.telefono ?? CONFIG_TICKET_DEFECTO.telefono).trim().slice(0, 40) ||
      CONFIG_TICKET_DEFECTO.telefono,
    pdv:
      String(fuente.pdv ?? CONFIG_TICKET_DEFECTO.pdv).trim().slice(0, 120) ||
      CONFIG_TICKET_DEFECTO.pdv,
    serie: sanitizarSerieTicket(fuente.serie),
    tiposIgi,
    igiPorDefecto,
    preciosConIgi:
      typeof fuente.preciosConIgi === 'boolean'
        ? fuente.preciosConIgi
        : CONFIG_TICKET_DEFECTO.preciosConIgi,
    reglaRedondeo: sanitizarReglaRedondeo(fuente.reglaRedondeo),
    anchoPapelDefecto: sanitizarAnchoPapel(fuente.anchoPapelDefecto),
    anchoImprimible80:
      Number.isFinite(ancho80) && ancho80 >= 40 && ancho80 <= 80
        ? Math.round(ancho80 * 10) / 10
        : CONFIG_TICKET_DEFECTO.anchoImprimible80,
    anchoImprimible58:
      Number.isFinite(ancho58) && ancho58 >= 30 && ancho58 <= 58
        ? Math.round(ancho58 * 10) / 10
        : CONFIG_TICKET_DEFECTO.anchoImprimible58,
    mostrarOP:
      typeof fuente.mostrarOP === 'boolean'
        ? fuente.mostrarOP
        : CONFIG_TICKET_DEFECTO.mostrarOP,
    mostrarPedidoEnLinea:
      typeof fuente.mostrarPedidoEnLinea === 'boolean'
        ? fuente.mostrarPedidoEnLinea
        : CONFIG_TICKET_DEFECTO.mostrarPedidoEnLinea,
    mostrarDesgloseIgi:
      typeof fuente.mostrarDesgloseIgi === 'boolean'
        ? fuente.mostrarDesgloseIgi
        : CONFIG_TICKET_DEFECTO.mostrarDesgloseIgi,
    mostrarDocumentoNoFiscal:
      typeof fuente.mostrarDocumentoNoFiscal === 'boolean'
        ? fuente.mostrarDocumentoNoFiscal
        : CONFIG_TICKET_DEFECTO.mostrarDocumentoNoFiscal,
    textoDocumentoNoFiscal:
      String(
        fuente.textoDocumentoNoFiscal ?? CONFIG_TICKET_DEFECTO.textoDocumentoNoFiscal
      )
        .trim()
        .slice(0, 120) || CONFIG_TICKET_DEFECTO.textoDocumentoNoFiscal,
    mostrarCopiaEnReimpresion:
      typeof fuente.mostrarCopiaEnReimpresion === 'boolean'
        ? fuente.mostrarCopiaEnReimpresion
        : CONFIG_TICKET_DEFECTO.mostrarCopiaEnReimpresion,
    textoCopia:
      String(fuente.textoCopia ?? CONFIG_TICKET_DEFECTO.textoCopia).trim().slice(0, 60) ||
      CONFIG_TICKET_DEFECTO.textoCopia,
    textoPie:
      String(fuente.textoPie ?? CONFIG_TICKET_DEFECTO.textoPie).trim().slice(0, 120) ||
      CONFIG_TICKET_DEFECTO.textoPie,
    logoDataUrl:
      typeof fuente.logoDataUrl === 'string' &&
      fuente.logoDataUrl.startsWith('data:image/') &&
      fuente.logoDataUrl.length <= MAX_LOGO_CHARS_FIRESTORE
        ? fuente.logoDataUrl
        : '',
  };
}
