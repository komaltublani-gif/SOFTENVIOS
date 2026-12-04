/**
 * Modelos de datos principales para la gestión de envíos de FotoCine.
 */

export type EstadoPedido =
  | 'Pendiente'
  | 'Preparado'
  | 'Enviado'
  | 'Entregado'
  | 'Incidencia';

export const ESTADOS_PEDIDO: EstadoPedido[] = [
  'Pendiente',
  'Enviado',
  'Entregado',
];

export type EstadoEnvio =
  | 'Pendiente'
  | 'Preparado'
  | 'Enviado'
  | 'Entregado'
  | 'Incidencia';

export const ESTADOS_ENVIO: EstadoEnvio[] = [
  'Pendiente',
  'Preparado',
  'Enviado',
  'Entregado',
  'Incidencia',
];

export interface LineaPedido {
  id: string;
  producto: string;
  cantidad: number;
  numeroBultoPedido?: number;
  envioId?: number;
  entregado?: boolean;
  entregadoEn?: unknown;
}

export interface Destinatario {
  nombre: string;
  apellidos: string;
  email: string;
  telefono: string;
  direccion: string;
  codigoPostal: string;
  ciudad: string;
  pais: string; // Código ISO de 2 letras, ej. "ES", "FR"
}

export interface HistorialEstado {
  estado: EstadoPedido;
  fecha: string | unknown; // String YYYY-MM-DD HH:mm o Firestore Timestamp
  nota?: string;
  usuario?: string;
}

export interface ProductoTrasladado {
  nombre: string;
  cantidad: number;
}

export interface HistorialTraslado {
  fecha: string | unknown; // String YYYY-MM-DD HH:mm o Firestore Timestamp
  usuario: string;
  tipo: 'salida' | 'entrada';
  productos: ProductoTrasladado[];
  pedidoRelacionadoId: number;
  pedidoRelacionadoReferencia: string;
}

export interface ImputacionEnvioBulto {
  numeroBulto: number;
  producto: string;
  cantidad: number;
  importe?: number;
}

export interface ImputacionEnvio {
  envioId: number;
  envioReferencia: string;
  persona: string;
  importe: number;
  fecha: string;
  estado: EstadoEnvio;
  bultos: ImputacionEnvioBulto[];
}

export interface ImputacionManual {
  id: string;
  persona: string;
  importe: number;
  concepto?: string;
}

export interface Pedido {
  id: number;
  referencia: string; // 9 letras mayúsculas únicas, ej. "AHBGKSUZO"
  fecha?: string; // YYYY-MM-DD
  importeTotal?: number; // en €
  personaEnvio?: string;
  imputacionesEnvio?: ImputacionEnvio[];
  imputacionesManuales?: ImputacionManual[];
  estado: EstadoPedido;
  transportista?: string;
  numeroSeguimiento?: string;
  notas: string;
  destinatario: Destinatario;
  lineas: LineaPedido[];
  historialEstados: HistorialEstado[];
  historialTraslados?: HistorialTraslado[];
  avisosImportacion?: string[]; // Avisos detectados durante la importación (ej. multi-destinatario)
  creadoPor?: string;
  creadoEn?: unknown;
  actualizadoEn?: unknown;
}

export type RolUsuario = 'admin' | 'operador' | 'nacex' | 'persona_envio';

export interface UserProfile {
  uid: string;
  usuario: string;
  email: string;
  nombre: string;
  rol: RolUsuario;
  personaEnvio?: string;
  personaClave?: string;
  activo: boolean;
  creadoEn?: unknown;
  actualizadoEn?: unknown;
}

export type TipoAviso =
  | 'multi_destinatario'
  | 'sin_telefono'
  | 'email_invalido'
  | 'cp_invalido'
  | 'referencia_duplicada'
  | 'sin_productos';

export interface AvisoCalidad {
  pedidoId: number;
  referencia: string;
  destinatarioNombre: string;
  tipo: TipoAviso;
  mensaje: string;
}

export interface FiltrosPedidos {
  busqueda: string;
  estado: EstadoPedido | 'Todos';
  pais: string; // 'Todos' | ISO
  provincia: string; // 'Todas' | código/nombre provincia
  soloConAvisos: boolean;
}

export interface BultoEnvio {
  numeroBulto: number;
  pedidoId: number;
  pedidoReferencia: string;
  producto: string;
  cantidad: number;
  lineaId?: string;
  numeroBultoPedido?: number;
  totalBultosPedido?: number;
  importe?: number;
  personaEnvio?: string;
  entregado?: boolean;
  entregadoEn?: unknown;
}

export interface FaltantePedidoEnvio {
  producto: string;
  envioId: number | null;
}

export interface ResumenPedidoEnvio {
  pedidoId: number;
  pedidoReferencia: string;
  total: number;
  enEsteEnvio: number;
  faltan: number;
  faltantes: FaltantePedidoEnvio[];
  completo?: boolean;
}

export interface HistorialEstadoEnvio {
  estado: EstadoEnvio;
  fecha: string | unknown;
  usuario: string;
  nota?: string;
}

export interface Envio {
  id: number;
  referencia: string;
  fecha: string; // AAAA-MM-DD
  importe: number;
  personaEnvio: string;
  estado: EstadoEnvio;
  bultos: BultoEnvio[];
  resumenPedidos?: ResumenPedidoEnvio[];
  calcularImporteDesdeBultos?: boolean;
  historialEstados: HistorialEstadoEnvio[];
  creadoPor?: string;
  creadoEn?: unknown;
  actualizadoEn?: unknown;
}

export type EstadoEntregaNacex = 'Pendiente' | 'Entregado' | 'Anulado';

export interface BultoEntregaNacex {
  numeroBultoPedido: number;
  totalBultosPedido: number;
  producto: string;
  cantidad: number;
}

export interface EntregaNacex {
  id: string;
  envioId: number;
  envioReferencia: string;
  personaEnvio: string;
  personaClave: string;
  pedidoId: number;
  pedidoReferencia: string;
  bultos: BultoEntregaNacex[];
  estado: EstadoEntregaNacex;
  modificadoTrasEntrega: boolean;
  entregadoANacexEn?: unknown;
  entregadoANacexPor?: string;
  entregadoANacexUid?: string;
  registradoPor?: string;
  envioEliminado?: boolean;
  creadoEn?: unknown;
  actualizadoEn?: unknown;
}

export interface RegistroEliminacionEnvios {
  id: string;
  fecha: unknown;
  usuario: string;
  uid: string;
  cantidadEliminada: number;
  envioIds: number[];
  incluyeEntregados: boolean;
  copiaDescargada: boolean;
  omitidos: number;
  fallidos: number;
}

export interface SeleccionBultoItem {
  pedidoId: number;
  pedidoReferencia: string;
  lineaId: string;
  producto: string;
  cantidad: number;
  numeroBultoPedido?: number;
  totalBultosPedido?: number;
  importe?: number;
  personaEnvio?: string;
}

export type FormaPagoTicket =
  | ''
  | 'Efectivo'
  | 'Tarjeta'
  | 'Transferencia'
  | 'Pendiente de cobro';

export const FORMAS_PAGO_TICKET: FormaPagoTicket[] = [
  '',
  'Efectivo',
  'Tarjeta',
  'Transferencia',
  'Pendiente de cobro',
];

export type AnchoPapelTicket = 80 | 58;

export type ReglaRedondeoTicket = '0.10' | '0.05' | '1.00' | 'ninguno';

export const REGLAS_REDONDEO_TICKET: Array<{
  valor: ReglaRedondeoTicket;
  etiqueta: string;
}> = [
  { valor: '0.10', etiqueta: 'A 0,10 € (por defecto)' },
  { valor: '0.05', etiqueta: 'A 0,05 €' },
  { valor: '1.00', etiqueta: 'A euros enteros' },
  { valor: 'ninguno', etiqueta: 'Sin redondeo' },
];

export interface LineaTicketEnvio {
  descripcion: string;
  pedidoId?: number;
  numeroBultoPedido?: number;
  totalBultosPedido?: number;
  unidades: number;
  precioCent: number;
  descuento: number;
  tipoIgi: number;
  importeCent: number;
  manual: boolean;
}

export interface DesgloseIgiTicket {
  tipoIgi: number;
  baseCent: number;
  cuotaCent: number;
}

export interface RegistroImpresionTicket {
  fecha: unknown;
  usuario: string;
  anchoPapel: AnchoPapelTicket;
  copia: boolean;
}

export interface TicketEnvio {
  envioId: number;
  envioReferencia: string;
  numero: string;
  serie: string;
  anio: number;
  correlativo: number;
  fecha: unknown;
  lineas: LineaTicketEnvio[];
  formaPago: FormaPagoTicket;
  anchoPapel: AnchoPapelTicket;
  preciosConIgi: boolean;
  reglaRedondeo: ReglaRedondeoTicket;
  baseTotalCent: number;
  igiTotalCent: number;
  totalAntesRedondeoCent: number;
  redondeoCent: number;
  totalCent: number;
  desgloseIgi: DesgloseIgiTicket[];
  atendidoPor: string;
  creadoPor: string;
  creadoEn?: unknown;
  actualizadoEn?: unknown;
  impresiones: RegistroImpresionTicket[];
}

export interface ConfigTicket {
  razonSocial: string;
  nrt: string;
  calle: string;
  codigoPostal: string;
  pais: string;
  telefono: string;
  pdv: string;
  serie: string;
  tiposIgi: number[];
  igiPorDefecto: number;
  preciosConIgi: boolean;
  reglaRedondeo: ReglaRedondeoTicket;
  anchoPapelDefecto: AnchoPapelTicket;
  anchoImprimible80: number;
  anchoImprimible58: number;
  mostrarOP: boolean;
  mostrarPedidoEnLinea: boolean;
  mostrarDesgloseIgi: boolean;
  mostrarDocumentoNoFiscal: boolean;
  textoDocumentoNoFiscal: string;
  mostrarCopiaEnReimpresion: boolean;
  textoCopia: string;
  textoPie: string;
  logoDataUrl: string;
  actualizadoEn?: unknown;
  actualizadoPor?: string;
}

export interface SolicitudCrearTicket {
  lineas: Omit<LineaTicketEnvio, 'importeCent'>[];
  formaPago: FormaPagoTicket;
  anchoPapel: AnchoPapelTicket;
  preciosConIgi: boolean;
  usarTotalComoImporteEnvio?: boolean;
}

export type VistaActiva =
  | 'dashboard'
  | 'envios'
  | 'pedidos'
  | 'detalle'
  | 'nuevo'
  | 'importar'
  | 'exportar'
  | 'usuarios'
  | 'nacex'
  | 'persona_envio'
  | 'persona_entregados'
  | 'config_ticket';

export interface ToastMensaje {
  id: string;
  tipo: 'exito' | 'aviso' | 'error' | 'info';
  titulo: string;
  descripcion?: string;
  accionTexto?: string;
  onAccion?: () => void;
}
