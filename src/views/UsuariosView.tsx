import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  Pencil,
  Shield,
  ShieldCheck,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import {
  collection,
  deleteField,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { usePedidos } from '../context/PedidosContext';
import {
  OperationType,
  crearCuentaAuthDesdeAdmin,
  db,
  esUsuarioValido,
  handleFirestoreError,
  normalizarNombreUsuario,
  usuarioAEmailFicticio,
} from '../firebase';
import { normalizarPersonaEnvio } from '../services/sincronizacion';
import { RolUsuario, UserProfile } from '../types/pedido';

const FIRESTORE_RULES_TEXTO = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    // Red de seguridad global: denegar todo por defecto
    match /{document=**} {
      allow read, write: if false;
    }

    // --- Primitivas globales ---
    function incoming() {
      return request.resource.data;
    }

    function existing() {
      return resource.data;
    }

    function isSignedIn() {
      return request.auth != null;
    }

    function isValidId(id) {
      return id is string && id.size() >= 1 && id.size() <= 128 && id.matches('^[a-zA-Z0-9_\\\\-]+$');
    }

    function isValidEntregaNacexId(id) {
      return id is string && id.size() >= 5 && id.size() <= 180 && id.matches('^[0-9]+__[a-z0-9 ._\\\\-]+__[0-9]+$');
    }

    function isOwner(userId) {
      return isSignedIn() && request.auth.uid == userId;
    }

    function userDocExists() {
      return isSignedIn() && exists(/databases/$(database)/documents/users/$(request.auth.uid));
    }

    function currentUserData() {
      return get(/databases/$(database)/documents/users/$(request.auth.uid)).data;
    }

    function isActiveUser() {
      return userDocExists() && currentUserData().activo == true;
    }

    function isAdmin() {
      return isActiveUser() && currentUserData().rol == 'admin';
    }

    function hasOperadorOrAdminRole() {
      return isActiveUser() && (currentUserData().rol == 'admin' || currentUserData().rol == 'operador');
    }

    function isNacex() {
      return isActiveUser() && currentUserData().rol == 'nacex';
    }

    function isPersonaEnvio() {
      return isActiveUser() && currentUserData().rol == 'persona_envio';
    }

    function personaClaveUsuario() {
      return ('personaClave' in currentUserData()
        && currentUserData().personaClave is string
        && currentUserData().personaClave.size() > 0)
        ? currentUserData().personaClave
        : (('personaEnvioClave' in currentUserData()
            && currentUserData().personaEnvioClave is string
            && currentUserData().personaEnvioClave.size() > 0)
            ? currentUserData().personaEnvioClave
            : (('personaEnvio' in currentUserData() && currentUserData().personaEnvio is string)
                ? currentUserData().personaEnvio.trim().lower()
                : ''));
    }

    // --- Validación de UserProfile ---
    function isValidUserProfile(data, targetUid) {
      return data.keys().hasAll(['uid', 'usuario', 'email', 'nombre', 'rol', 'activo', 'creadoEn', 'actualizadoEn'])
        && data.keys().hasOnly(['uid', 'usuario', 'email', 'nombre', 'rol', 'activo', 'personaEnvio', 'personaClave', 'creadoEn', 'actualizadoEn'])
        && data.uid is string && data.uid == targetUid && isValidId(data.uid)
        && data.usuario is string && data.usuario.size() >= 2 && data.usuario.size() <= 64
        && data.usuario.matches('^[a-zA-Z0-9._-]+$')
        && data.email is string && data.email.size() >= 5 && data.email.size() <= 160
        && data.nombre is string && data.nombre.size() >= 1 && data.nombre.size() <= 120
        && data.rol is string && data.rol in ['admin', 'operador', 'nacex', 'persona_envio']
        && data.activo is bool
        && (!('personaEnvio' in data) || (data.personaEnvio is string && data.personaEnvio.size() <= 120))
        && (!('personaClave' in data) || (data.personaClave is string && data.personaClave.size() <= 120 && (data.personaClave.size() == 0 || data.personaClave.matches('^[a-z0-9 ._\\\\-]+$'))))
        && (data.rol != 'persona_envio' || (
          'personaEnvio' in data && data.personaEnvio is string && data.personaEnvio.size() >= 1 && data.personaEnvio.size() <= 120
          && 'personaClave' in data && data.personaClave is string && data.personaClave.size() >= 1 && data.personaClave.size() <= 120
        ))
        && data.creadoEn is timestamp
        && data.actualizadoEn is timestamp;
    }

    // --- Validación de Destinatario y Pedido ---
    function isValidDestinatario(dest) {
      return dest is map
        && dest.keys().hasAll(['nombre', 'apellidos', 'email', 'telefono', 'direccion', 'codigoPostal', 'ciudad', 'pais'])
        && dest.keys().hasOnly(['nombre', 'apellidos', 'email', 'telefono', 'direccion', 'codigoPostal', 'ciudad', 'pais'])
        && dest.nombre is string && dest.nombre.size() <= 120
        && dest.apellidos is string && dest.apellidos.size() <= 160
        && dest.email is string && dest.email.size() <= 160
        && dest.telefono is string && dest.telefono.size() <= 40
        && dest.direccion is string && dest.direccion.size() <= 240
        && dest.codigoPostal is string && dest.codigoPostal.size() <= 20
        && dest.ciudad is string && dest.ciudad.size() <= 120
        && dest.pais is string && dest.pais.size() >= 2 && dest.pais.size() <= 3;
    }

    function isValidLineaPedido(linea) {
      return linea is map
        && linea.keys().hasAll(['id', 'producto', 'cantidad'])
        && linea.keys().hasOnly([
          'id', 'producto', 'cantidad', 'numeroBultoPedido', 'envioId',
          'entregado', 'entregadoEn'
        ])
        && linea.id is string && linea.id.size() >= 1 && linea.id.size() <= 64
        && linea.producto is string && linea.producto.size() <= 240
        && linea.cantidad is number && linea.cantidad >= 1
        && (!('numeroBultoPedido' in linea) || (linea.numeroBultoPedido is int && linea.numeroBultoPedido >= 1))
        && (!('envioId' in linea) || (linea.envioId is int && linea.envioId > 0))
        && (!('entregado' in linea) || linea.entregado is bool)
        && (!('entregadoEn' in linea) || linea.entregadoEn is timestamp);
    }

    function isValidImputacionEnvio(imp) {
      return imp is map
        && imp.keys().hasAll(['envioId', 'envioReferencia', 'persona', 'importe', 'fecha', 'estado', 'bultos'])
        && imp.keys().hasOnly(['envioId', 'envioReferencia', 'persona', 'importe', 'fecha', 'estado', 'bultos'])
        && imp.envioId is int && imp.envioId > 0
        && imp.envioReferencia is string && imp.envioReferencia.size() <= 32
        && imp.persona is string && imp.persona.size() <= 120
        && imp.importe is number && imp.importe >= 0
        && imp.fecha is string && imp.fecha.size() <= 20
        && imp.estado is string && imp.estado in ['Pendiente', 'Preparado', 'Enviado', 'Entregado', 'Incidencia']
        && imp.bultos is list && imp.bultos.size() <= 100
        && (imp.bultos.size() == 0 || imp.bultos[0] is map);
    }

    function isValidImputacionManual(imp) {
      return imp is map
        && imp.keys().hasAll(['id', 'persona', 'importe'])
        && imp.keys().hasOnly(['id', 'persona', 'importe', 'concepto'])
        && imp.id is string && imp.id.size() >= 1 && imp.id.size() <= 64
        && imp.persona is string && imp.persona.size() <= 120
        && imp.importe is number && imp.importe >= 0
        && (!('concepto' in imp) || (imp.concepto is string && imp.concepto.size() <= 160));
    }

    function isValidPedido(data) {
      return data.keys().hasAll([
          'id', 'referencia', 'estado', 'notas', 'destinatario',
          'lineas', 'historialEstados', 'creadoPor', 'creadoEn', 'actualizadoEn'
        ])
        && data.keys().hasOnly([
          'id', 'referencia', 'fecha', 'importeTotal', 'personaEnvio',
          'imputacionesEnvio', 'imputacionesManuales', 'estado',
          'transportista', 'numeroSeguimiento', 'notas', 'destinatario',
          'lineas', 'historialEstados', 'historialTraslados', 'avisosImportacion',
          'creadoPor', 'creadoEn', 'actualizadoEn'
        ])
        && data.id is int && data.id > 0
        && data.referencia is string && data.referencia.size() >= 1 && data.referencia.size() <= 32 && data.referencia.matches('^[A-Z0-9_\\\\-]+$')
        && (!('fecha' in data) || (data.fecha is string && data.fecha.size() <= 20))
        && (!('importeTotal' in data) || (data.importeTotal is number && data.importeTotal >= 0))
        && (!('personaEnvio' in data) || (data.personaEnvio is string && data.personaEnvio.size() <= 120))
        && (!('imputacionesEnvio' in data) || (
          data.imputacionesEnvio is list && data.imputacionesEnvio.size() <= 50
          && (data.imputacionesEnvio.size() == 0 || isValidImputacionEnvio(data.imputacionesEnvio[0]))
        ))
        && (!('imputacionesManuales' in data) || (
          data.imputacionesManuales is list && data.imputacionesManuales.size() <= 20
          && (data.imputacionesManuales.size() == 0 || isValidImputacionManual(data.imputacionesManuales[0]))
        ))
        && data.estado is string && data.estado in ['Pendiente', 'Preparado', 'Enviado', 'Entregado', 'Incidencia']
        && (!('transportista' in data) || (data.transportista is string && data.transportista.size() <= 80))
        && (!('numeroSeguimiento' in data) || (data.numeroSeguimiento is string && data.numeroSeguimiento.size() <= 100))
        && data.notas is string && data.notas.size() <= 1000
        && isValidDestinatario(data.destinatario)
        && data.lineas is list && data.lineas.size() <= 50
        && (data.lineas.size() == 0 || isValidLineaPedido(data.lineas[0]))
        && data.historialEstados is list && data.historialEstados.size() >= 1 && data.historialEstados.size() <= 50
        && data.historialEstados[0] is map
        && (!('historialTraslados' in data) || (
          data.historialTraslados is list && data.historialTraslados.size() <= 50
          && (data.historialTraslados.size() == 0 || data.historialTraslados[0] is map)
        ))
        && (!('avisosImportacion' in data) || (
          data.avisosImportacion is list && data.avisosImportacion.size() <= 10
          && (data.avisosImportacion.size() == 0 || data.avisosImportacion[0] is string)
        ))
        && data.creadoPor is string && data.creadoPor.size() >= 1 && data.creadoPor.size() <= 128
        && data.creadoEn is timestamp
        && data.actualizadoEn is timestamp;
    }

    // --- Validación de Envio ---
    function isValidBultoEnvio(bulto) {
      return bulto is map
        && bulto.keys().hasAll(['numeroBulto', 'pedidoId', 'pedidoReferencia', 'producto', 'cantidad'])
        && bulto.keys().hasOnly([
          'numeroBulto', 'pedidoId', 'pedidoReferencia', 'producto', 'cantidad',
          'lineaId', 'numeroBultoPedido', 'totalBultosPedido', 'importe', 'personaEnvio',
          'entregado', 'entregadoEn'
        ])
        && bulto.numeroBulto is int && bulto.numeroBulto > 0
        && bulto.pedidoId is int && bulto.pedidoId > 0
        && bulto.pedidoReferencia is string && bulto.pedidoReferencia.size() >= 1 && bulto.pedidoReferencia.size() <= 32
        && bulto.producto is string && bulto.producto.size() <= 240
        && bulto.cantidad is number && bulto.cantidad >= 1
        && (!('lineaId' in bulto) || (bulto.lineaId is string && bulto.lineaId.size() <= 64))
        && (!('numeroBultoPedido' in bulto) || (bulto.numeroBultoPedido is int && bulto.numeroBultoPedido >= 1))
        && (!('totalBultosPedido' in bulto) || (bulto.totalBultosPedido is int && bulto.totalBultosPedido >= 1))
        && (!('importe' in bulto) || (bulto.importe is number && bulto.importe >= 0))
        && (!('personaEnvio' in bulto) || (bulto.personaEnvio is string && bulto.personaEnvio.size() <= 120))
        && (!('entregado' in bulto) || bulto.entregado is bool)
        && (!('entregadoEn' in bulto) || bulto.entregadoEn is timestamp);
    }

    function isValidFaltantePedidoEnvio(faltante) {
      return faltante is map
        && faltante.keys().hasAll(['producto', 'envioId'])
        && faltante.keys().hasOnly(['producto', 'envioId'])
        && faltante.producto is string && faltante.producto.size() <= 240
        && (faltante.envioId == null || (faltante.envioId is int && faltante.envioId > 0));
    }

    function isValidResumenPedidoEnvio(resumen) {
      return resumen is map
        && resumen.keys().hasAll(['pedidoId', 'pedidoReferencia', 'total', 'enEsteEnvio', 'faltan', 'faltantes'])
        && resumen.keys().hasOnly(['pedidoId', 'pedidoReferencia', 'total', 'enEsteEnvio', 'faltan', 'faltantes', 'completo'])
        && resumen.pedidoId is int && resumen.pedidoId > 0
        && resumen.pedidoReferencia is string && resumen.pedidoReferencia.size() >= 1 && resumen.pedidoReferencia.size() <= 32
        && resumen.total is int && resumen.total >= 0
        && resumen.enEsteEnvio is int && resumen.enEsteEnvio >= 0
        && resumen.faltan is int && resumen.faltan >= 0
        && resumen.faltantes is list && resumen.faltantes.size() <= 50
        && (resumen.faltantes.size() == 0 || isValidFaltantePedidoEnvio(resumen.faltantes[0]))
        && (!('completo' in resumen) || resumen.completo is bool);
    }

    function isValidEnvio(data) {
      return data.keys().hasAll([
          'id', 'referencia', 'fecha', 'importe', 'personaEnvio',
          'estado', 'bultos', 'historialEstados', 'creadoPor', 'creadoEn', 'actualizadoEn'
        ])
        && data.keys().hasOnly([
          'id', 'referencia', 'fecha', 'importe', 'personaEnvio',
          'estado', 'bultos', 'resumenPedidos', 'calcularImporteDesdeBultos',
          'historialEstados', 'creadoPor', 'creadoEn', 'actualizadoEn'
        ])
        && data.id is int && data.id > 0
        && data.referencia is string && data.referencia.size() >= 1 && data.referencia.size() <= 32 && data.referencia.matches('^[A-Z0-9_\\\\-]+$')
        && data.fecha is string && data.fecha.size() >= 8 && data.fecha.size() <= 20
        && data.importe is number && data.importe >= 0
        && data.personaEnvio is string && data.personaEnvio.size() <= 120
        && data.estado is string && data.estado in ['Pendiente', 'Preparado', 'Enviado', 'Entregado', 'Incidencia']
        && data.bultos is list && data.bultos.size() <= 100
        && (data.bultos.size() == 0 || isValidBultoEnvio(data.bultos[0]))
        && (!('resumenPedidos' in data) || (
          data.resumenPedidos is list && data.resumenPedidos.size() <= 100
          && (data.resumenPedidos.size() == 0 || isValidResumenPedidoEnvio(data.resumenPedidos[0]))
        ))
        && (!('calcularImporteDesdeBultos' in data) || data.calcularImporteDesdeBultos is bool)
        && data.historialEstados is list && data.historialEstados.size() >= 1 && data.historialEstados.size() <= 50
        && data.historialEstados[0] is map
        && data.creadoPor is string && data.creadoPor.size() >= 1 && data.creadoPor.size() <= 128
        && data.creadoEn is timestamp
        && data.actualizadoEn is timestamp;
    }

    // --- Validación de ConfigTicket y TicketEnvio ---
    function isValidConfigTicket(data) {
      return data.keys().hasAll([
          'razonSocial', 'nrt', 'calle', 'codigoPostal', 'pais', 'telefono', 'pdv', 'serie',
          'tiposIgi', 'igiPorDefecto', 'preciosConIgi', 'reglaRedondeo', 'anchoPapelDefecto',
          'anchoImprimible80', 'anchoImprimible58', 'mostrarOP', 'mostrarPedidoEnLinea',
          'mostrarDesgloseIgi', 'mostrarDocumentoNoFiscal', 'textoDocumentoNoFiscal',
          'mostrarCopiaEnReimpresion', 'textoCopia', 'textoPie', 'logoDataUrl',
          'actualizadoEn', 'actualizadoPor'
        ])
        && data.keys().hasOnly([
          'razonSocial', 'nrt', 'calle', 'codigoPostal', 'pais', 'telefono', 'pdv', 'serie',
          'tiposIgi', 'igiPorDefecto', 'preciosConIgi', 'reglaRedondeo', 'anchoPapelDefecto',
          'anchoImprimible80', 'anchoImprimible58', 'mostrarOP', 'mostrarPedidoEnLinea',
          'mostrarDesgloseIgi', 'mostrarDocumentoNoFiscal', 'textoDocumentoNoFiscal',
          'mostrarCopiaEnReimpresion', 'textoCopia', 'textoPie', 'logoDataUrl',
          'actualizadoEn', 'actualizadoPor'
        ])
        && data.razonSocial is string && data.razonSocial.size() >= 1 && data.razonSocial.size() <= 120
        && data.nrt is string && data.nrt.size() >= 1 && data.nrt.size() <= 40
        && data.calle is string && data.calle.size() >= 1 && data.calle.size() <= 120
        && data.codigoPostal is string && data.codigoPostal.size() >= 1 && data.codigoPostal.size() <= 20
        && data.pais is string && data.pais.size() >= 1 && data.pais.size() <= 60
        && data.telefono is string && data.telefono.size() >= 1 && data.telefono.size() <= 40
        && data.pdv is string && data.pdv.size() >= 1 && data.pdv.size() <= 120
        && data.serie is string && data.serie.size() >= 1 && data.serie.size() <= 16 && data.serie.matches('^[A-Z0-9_\\\\-]+$')
        && data.tiposIgi is list && data.tiposIgi.size() >= 1 && data.tiposIgi.size() <= 6
        && data.tiposIgi[0] is number && data.tiposIgi[0] >= 0 && data.tiposIgi[0] <= 100
        && data.igiPorDefecto is number && data.igiPorDefecto >= 0 && data.igiPorDefecto <= 100
        && data.preciosConIgi is bool
        && data.reglaRedondeo is string && data.reglaRedondeo in ['0.10', '0.05', '1.00', 'ninguno']
        && data.anchoPapelDefecto is int && data.anchoPapelDefecto in [80, 58]
        && data.anchoImprimible80 is number && data.anchoImprimible80 >= 40 && data.anchoImprimible80 <= 80
        && data.anchoImprimible58 is number && data.anchoImprimible58 >= 30 && data.anchoImprimible58 <= 58
        && data.mostrarOP is bool
        && data.mostrarPedidoEnLinea is bool
        && data.mostrarDesgloseIgi is bool
        && data.mostrarDocumentoNoFiscal is bool
        && data.textoDocumentoNoFiscal is string && data.textoDocumentoNoFiscal.size() <= 120
        && data.mostrarCopiaEnReimpresion is bool
        && data.textoCopia is string && data.textoCopia.size() <= 60
        && data.textoPie is string && data.textoPie.size() <= 120
        && data.logoDataUrl is string && data.logoDataUrl.size() <= 153600
        && (data.logoDataUrl == '' || data.logoDataUrl.matches('^data:image/.*'))
        && data.actualizadoEn is timestamp
        && data.actualizadoPor is string && data.actualizadoPor.size() >= 1 && data.actualizadoPor.size() <= 128;
    }

    function isValidLineaTicket(linea) {
      return linea is map
        && linea.keys().hasAll(['descripcion', 'unidades', 'precioCent', 'descuento', 'tipoIgi', 'importeCent', 'manual'])
        && linea.keys().hasOnly([
          'descripcion', 'pedidoId', 'numeroBultoPedido', 'totalBultosPedido',
          'unidades', 'precioCent', 'descuento', 'tipoIgi', 'importeCent', 'manual'
        ])
        && linea.descripcion is string && linea.descripcion.size() >= 1 && linea.descripcion.size() <= 200
        && (!('pedidoId' in linea) || (linea.pedidoId is int && linea.pedidoId > 0))
        && (!('numeroBultoPedido' in linea) || (linea.numeroBultoPedido is int && linea.numeroBultoPedido >= 1))
        && (!('totalBultosPedido' in linea) || (linea.totalBultosPedido is int && linea.totalBultosPedido >= 1))
        && linea.unidades is number && linea.unidades > 0 && linea.unidades <= 10000
        && linea.precioCent is int && linea.precioCent >= 0 && linea.precioCent <= 100000000
        && linea.descuento is number && linea.descuento >= 0 && linea.descuento <= 100
        && linea.tipoIgi is number && linea.tipoIgi >= 0 && linea.tipoIgi <= 100
        && linea.importeCent is int && linea.importeCent >= 0 && linea.importeCent <= 1000000000
        && linea.manual is bool;
    }

    function isValidDesgloseIgiTicket(item) {
      return item is map
        && item.keys().hasAll(['tipoIgi', 'baseCent', 'cuotaCent'])
        && item.keys().hasOnly(['tipoIgi', 'baseCent', 'cuotaCent'])
        && item.tipoIgi is number && item.tipoIgi >= 0 && item.tipoIgi <= 100
        && item.baseCent is int && item.baseCent >= 0 && item.baseCent <= 1000000000
        && item.cuotaCent is int && item.cuotaCent >= 0 && item.cuotaCent <= 1000000000;
    }

    function isValidImpresionTicket(imp) {
      return imp is map
        && imp.keys().hasAll(['fecha', 'usuario', 'anchoPapel', 'copia'])
        && imp.keys().hasOnly(['fecha', 'usuario', 'anchoPapel', 'copia'])
        && imp.fecha is timestamp
        && imp.usuario is string && imp.usuario.size() >= 1 && imp.usuario.size() <= 120
        && imp.anchoPapel is int && imp.anchoPapel in [80, 58]
        && imp.copia is bool;
    }

    function isValidTicketEnvio(data) {
      return data.keys().hasAll([
          'envioId', 'envioReferencia', 'numero', 'serie', 'anio', 'correlativo', 'fecha',
          'lineas', 'formaPago', 'anchoPapel', 'preciosConIgi', 'reglaRedondeo',
          'baseTotalCent', 'igiTotalCent', 'totalAntesRedondeoCent', 'redondeoCent',
          'totalCent', 'desgloseIgi', 'atendidoPor', 'creadoPor', 'creadoEn', 'actualizadoEn', 'impresiones'
        ])
        && data.keys().hasOnly([
          'envioId', 'envioReferencia', 'numero', 'serie', 'anio', 'correlativo', 'fecha',
          'lineas', 'formaPago', 'anchoPapel', 'preciosConIgi', 'reglaRedondeo',
          'baseTotalCent', 'igiTotalCent', 'totalAntesRedondeoCent', 'redondeoCent',
          'totalCent', 'desgloseIgi', 'atendidoPor', 'creadoPor', 'creadoEn', 'actualizadoEn', 'impresiones'
        ])
        && data.envioId is int && data.envioId > 0
        && data.envioReferencia is string && data.envioReferencia.size() >= 1 && data.envioReferencia.size() <= 32 && data.envioReferencia.matches('^[A-Z0-9_\\\\-]+$')
        && data.numero is string && data.numero.size() >= 6 && data.numero.size() <= 32 && data.numero.matches('^[0-9]{4}-[A-Z0-9_\\\\-]+-[0-9]+$')
        && data.serie is string && data.serie.size() >= 1 && data.serie.size() <= 16 && data.serie.matches('^[A-Z0-9_\\\\-]+$')
        && data.anio is int && data.anio >= 2020 && data.anio <= 2100
        && data.correlativo is int && data.correlativo >= 1
        && data.fecha is timestamp
        && data.lineas is list && data.lineas.size() >= 1 && data.lineas.size() <= 40
        && isValidLineaTicket(data.lineas[0])
        && data.formaPago is string && data.formaPago in ['', 'Efectivo', 'Tarjeta', 'Transferencia', 'Pendiente de cobro']
        && data.anchoPapel is int && data.anchoPapel in [80, 58]
        && data.preciosConIgi is bool
        && data.reglaRedondeo is string && data.reglaRedondeo in ['0.10', '0.05', '1.00', 'ninguno']
        && data.baseTotalCent is int && data.baseTotalCent >= 0 && data.baseTotalCent <= 1000000000
        && data.igiTotalCent is int && data.igiTotalCent >= 0 && data.igiTotalCent <= 1000000000
        && data.totalAntesRedondeoCent is int && data.totalAntesRedondeoCent == data.baseTotalCent + data.igiTotalCent
        && data.redondeoCent is int && data.redondeoCent >= -99 && data.redondeoCent <= 99
        && data.totalCent is int && data.totalCent >= 0 && data.totalCent <= 1000000100
        && data.totalCent == data.totalAntesRedondeoCent + data.redondeoCent
        && data.desgloseIgi is list && data.desgloseIgi.size() >= 1 && data.desgloseIgi.size() <= 6
        && isValidDesgloseIgiTicket(data.desgloseIgi[0])
        && data.atendidoPor is string && data.atendidoPor.size() >= 1 && data.atendidoPor.size() <= 120
        && data.creadoPor is string && data.creadoPor.size() >= 1 && data.creadoPor.size() <= 128
        && data.creadoEn is timestamp
        && data.actualizadoEn is timestamp
        && data.impresiones is list && data.impresiones.size() <= 50
        && (data.impresiones.size() == 0 || isValidImpresionTicket(data.impresiones[0]));
    }

    // --- Validación de EntregaNacex ---
    function isValidBultoEntregaNacex(bulto) {
      return bulto is map
        && bulto.keys().hasAll(['numeroBultoPedido', 'totalBultosPedido', 'producto', 'cantidad'])
        && bulto.keys().hasOnly(['numeroBultoPedido', 'totalBultosPedido', 'producto', 'cantidad'])
        && bulto.numeroBultoPedido is int && bulto.numeroBultoPedido >= 1
        && bulto.totalBultosPedido is int && bulto.totalBultosPedido >= bulto.numeroBultoPedido
        && bulto.producto is string && bulto.producto.size() >= 1 && bulto.producto.size() <= 200
        && bulto.cantidad is number && bulto.cantidad >= 1;
    }

    function isValidEntregaNacex(data) {
      return data.keys().hasAll([
          'envioId', 'envioReferencia', 'personaEnvio', 'personaClave',
          'pedidoId', 'pedidoReferencia', 'bultos', 'estado',
          'modificadoTrasEntrega', 'creadoEn', 'actualizadoEn'
        ])
        && data.keys().hasOnly([
          'envioId', 'envioReferencia', 'personaEnvio', 'personaClave',
          'pedidoId', 'pedidoReferencia', 'bultos', 'estado',
          'modificadoTrasEntrega', 'entregadoANacexEn', 'entregadoANacexPor',
          'entregadoANacexUid', 'registradoPor', 'envioEliminado',
          'creadoEn', 'actualizadoEn'
        ])
        && data.envioId is int && data.envioId > 0
        && data.envioReferencia is string && data.envioReferencia.size() >= 1 && data.envioReferencia.size() <= 32 && data.envioReferencia.matches('^[A-Z0-9_\\\\-]+$')
        && data.personaEnvio is string && data.personaEnvio.size() >= 1 && data.personaEnvio.size() <= 120
        && data.personaClave is string && data.personaClave.size() >= 1 && data.personaClave.size() <= 120 && data.personaClave.matches('^[a-z0-9 ._\\\\-]+$')
        && data.pedidoId is int && data.pedidoId > 0
        && data.pedidoReferencia is string && data.pedidoReferencia.size() >= 1 && data.pedidoReferencia.size() <= 32 && data.pedidoReferencia.matches('^[A-Z0-9_\\\\-]+$')
        && data.bultos is list && data.bultos.size() >= 1 && data.bultos.size() <= 50
        && isValidBultoEntregaNacex(data.bultos[0])
        && data.estado is string && data.estado in ['Pendiente', 'Entregado', 'Anulado']
        && data.modificadoTrasEntrega is bool
        && (!('entregadoANacexEn' in data) || data.entregadoANacexEn is timestamp)
        && (!('entregadoANacexPor' in data) || (data.entregadoANacexPor is string && data.entregadoANacexPor.size() >= 1 && data.entregadoANacexPor.size() <= 120))
        && (!('entregadoANacexUid' in data) || (data.entregadoANacexUid is string && data.entregadoANacexUid.size() >= 1 && data.entregadoANacexUid.size() <= 128))
        && (!('registradoPor' in data) || (data.registradoPor is string && data.registradoPor.size() >= 1 && data.registradoPor.size() <= 120))
        && (!('envioEliminado' in data) || data.envioEliminado is bool)
        && data.creadoEn is timestamp
        && data.actualizadoEn is timestamp;
    }

    // --- Validación de RegistroEliminacionEnvios ---
    function isValidRegistroEliminacion(data) {
      return data.keys().hasAll([
          'fecha', 'usuario', 'uid', 'cantidadEliminada', 'envioIds',
          'incluyeEntregados', 'copiaDescargada', 'omitidos', 'fallidos'
        ])
        && data.keys().hasOnly([
          'fecha', 'usuario', 'uid', 'cantidadEliminada', 'envioIds',
          'incluyeEntregados', 'copiaDescargada', 'omitidos', 'fallidos'
        ])
        && data.fecha is timestamp
        && data.usuario is string && data.usuario.size() >= 1 && data.usuario.size() <= 120
        && data.uid is string && data.uid.size() >= 1 && data.uid.size() <= 128
        && data.cantidadEliminada is int && data.cantidadEliminada >= 0 && data.cantidadEliminada <= 1000
        && data.envioIds is list && data.envioIds.size() <= 1000
        && (data.envioIds.size() == 0 || (data.envioIds[0] is int && data.envioIds[0] > 0))
        && data.envioIds.size() == data.cantidadEliminada
        && data.incluyeEntregados is bool
        && data.copiaDescargada is bool
        && data.omitidos is int && data.omitidos >= 0
        && data.fallidos is int && data.fallidos >= 0;
    }

    // --- Documento centinela único de inicialización (sin PII) ---
    match /config/bootstrap {
      allow get: if true;
      allow list: if false;
      allow update, delete: if false;

      allow create: if isSignedIn()
        && !exists(/databases/$(database)/documents/config/bootstrap)
        && incoming().keys().hasAll(['inicializado', 'creadoEn'])
        && incoming().keys().hasOnly(['inicializado', 'creadoEn'])
        && incoming().inicializado == true
        && incoming().creadoEn == request.time
        && existsAfter(/databases/$(database)/documents/users/$(request.auth.uid))
        && getAfter(/databases/$(database)/documents/users/$(request.auth.uid)).data.rol == 'admin'
        && getAfter(/databases/$(database)/documents/users/$(request.auth.uid)).data.activo == true;
    }

    // --- Contador correlativo para envíos ---
    match /config/contadorEnvios {
      allow get: if isSignedIn() && hasOperadorOrAdminRole();
      allow list: if false;
      allow create: if isSignedIn()
        && hasOperadorOrAdminRole()
        && incoming().keys().hasAll(['ultimoId', 'actualizadoEn'])
        && incoming().keys().hasOnly(['ultimoId', 'actualizadoEn'])
        && incoming().ultimoId is int && incoming().ultimoId >= 1
        && incoming().actualizadoEn == request.time;
      allow update: if isSignedIn()
        && hasOperadorOrAdminRole()
        && incoming().keys().hasAll(['ultimoId', 'actualizadoEn'])
        && incoming().keys().hasOnly(['ultimoId', 'actualizadoEn'])
        && incoming().ultimoId is int
        && incoming().ultimoId > existing().ultimoId
        && incoming().actualizadoEn == request.time;
      allow delete: if false;
    }

    // --- Configuración del ticket térmico ---
    match /config/ticket {
      allow get: if isSignedIn() && hasOperadorOrAdminRole();
      allow list: if false;
      allow create, update: if isSignedIn()
        && isAdmin()
        && isValidConfigTicket(incoming())
        && incoming().actualizadoEn == request.time
        && incoming().actualizadoPor == request.auth.uid;
      allow delete: if false;
    }

    // --- Contador correlativo anual por serie para tickets ---
    match /config/contadorTickets {
      allow get: if isSignedIn() && hasOperadorOrAdminRole();
      allow list: if false;
      allow create: if isSignedIn()
        && hasOperadorOrAdminRole()
        && incoming().keys().hasAll(['ultimaClave', 'actualizadoEn'])
        && incoming().keys().size() == 3
        && incoming().ultimaClave is string
        && incoming().ultimaClave.size() >= 6
        && incoming().ultimaClave.size() <= 21
        && incoming().ultimaClave.matches('^[0-9]{4}-[A-Z0-9_\\\\-]+$')
        && incoming().ultimaClave in incoming()
        && incoming()[incoming().ultimaClave] is int
        && incoming()[incoming().ultimaClave] == 1
        && incoming().actualizadoEn == request.time;
      allow update: if isSignedIn()
        && hasOperadorOrAdminRole()
        && incoming().keys().hasAll(existing().keys())
        && 'ultimaClave' in incoming()
        && incoming().ultimaClave is string
        && incoming().ultimaClave.size() >= 6
        && incoming().ultimaClave.size() <= 21
        && incoming().ultimaClave.matches('^[0-9]{4}-[A-Z0-9_\\\\-]+$')
        && incoming().ultimaClave in incoming()
        && incoming()[incoming().ultimaClave] is int
        && incoming().diff(existing()).affectedKeys().hasOnly([incoming().ultimaClave, 'ultimaClave', 'actualizadoEn'])
        && (
          (!(incoming().ultimaClave in existing()) && incoming()[incoming().ultimaClave] == 1) ||
          (incoming().ultimaClave in existing() && existing()[incoming().ultimaClave] is int && incoming()[incoming().ultimaClave] == existing()[incoming().ultimaClave] + 1)
        )
        && incoming().actualizadoEn == request.time;
      allow delete: if false;
    }

    // --- Colección users/{userId} ---
    match /users/{userId} {
      allow get: if isSignedIn() && isValidId(userId) && (isOwner(userId) || isAdmin());
      allow list: if isAdmin();

      allow create: if isSignedIn()
        && isValidId(userId)
        && isValidUserProfile(incoming(), userId)
        && incoming().creadoEn == request.time
        && incoming().actualizadoEn == request.time
        && (
          isAdmin() || (
            isOwner(userId)
            && !exists(/databases/$(database)/documents/config/bootstrap)
            && existsAfter(/databases/$(database)/documents/config/bootstrap)
            && incoming().rol == 'admin'
            && incoming().activo == true
          )
        );

      allow update: if isSignedIn()
        && isValidId(userId)
        && isValidUserProfile(incoming(), userId)
        && incoming().uid == existing().uid
        && incoming().creadoEn == existing().creadoEn
        && incoming().actualizadoEn == request.time
        && incoming().diff(existing()).affectedKeys().hasOnly(['nombre', 'rol', 'activo', 'personaEnvio', 'personaClave', 'personaEnvioClave', 'actualizadoEn'])
        && (userId != request.auth.uid || (incoming().activo == true && incoming().rol == 'admin'))
        && isAdmin();

      allow delete: if isSignedIn() && isValidId(userId) && userId != request.auth.uid && isAdmin();
    }

    // --- Colección pedidos/{pedidoId} ---
    match /pedidos/{pedidoId} {
      // Operador/Admin pueden leer y listar pedidos; Nacex solo get puntual (para transacción de entrega al cliente)
      allow get: if isSignedIn() && isValidId(pedidoId) && (hasOperadorOrAdminRole() || isNacex());
      allow list: if isSignedIn() && hasOperadorOrAdminRole();

      allow create: if isSignedIn()
        && isValidId(pedidoId)
        && isValidPedido(incoming())
        && incoming().creadoPor == request.auth.uid
        && incoming().creadoEn == request.time
        && incoming().actualizadoEn == request.time
        && hasOperadorOrAdminRole();

      allow update: if isSignedIn()
        && isValidId(pedidoId)
        && isValidPedido(incoming())
        && incoming().id == existing().id
        && incoming().creadoPor == existing().creadoPor
        && incoming().creadoEn == existing().creadoEn
        && incoming().actualizadoEn == request.time
        && (
          isAdmin() ||
          (
            hasOperadorOrAdminRole()
            && existing().estado != 'Entregado'
            && incoming().diff(existing()).affectedKeys().hasOnly([
              'referencia', 'fecha', 'importeTotal', 'personaEnvio',
              'imputacionesEnvio', 'imputacionesManuales', 'estado',
              'transportista', 'numeroSeguimiento', 'notas', 'destinatario',
              'lineas', 'historialEstados', 'historialTraslados', 'avisosImportacion', 'actualizadoEn'
            ])
          ) ||
          (
            isNacex()
            && existing().estado != 'Entregado'
            && (incoming().estado == 'Entregado' || incoming().estado == existing().estado)
            && incoming().historialEstados.size() >= existing().historialEstados.size()
            && incoming().diff(existing()).affectedKeys().hasOnly([
              'estado', 'historialEstados', 'lineas', 'actualizadoEn'
            ])
          )
        );

      allow delete: if isSignedIn() && isValidId(pedidoId) && isAdmin();
    }

    // --- Colección envios/{envioId} ---
    match /envios/{envioId} {
      // Operador/Admin pueden consultar todos; Nacex solo 'Enviado'; persona_envio sin acceso alguno
      allow get: if isSignedIn() && isValidId(envioId) && (
        hasOperadorOrAdminRole() ||
        (isNacex() && existing().estado == 'Enviado')
      );
      allow list: if isSignedIn() && (
        hasOperadorOrAdminRole() ||
        (isNacex() && existing().estado == 'Enviado')
      );

      allow create: if isSignedIn()
        && isValidId(envioId)
        && isValidEnvio(incoming())
        && incoming().creadoPor == request.auth.uid
        && incoming().creadoEn == request.time
        && incoming().actualizadoEn == request.time
        && hasOperadorOrAdminRole();

      allow update: if isSignedIn()
        && isValidId(envioId)
        && isValidEnvio(incoming())
        && incoming().id == existing().id
        && incoming().creadoPor == existing().creadoPor
        && incoming().creadoEn == existing().creadoEn
        && incoming().actualizadoEn == request.time
        && (
          isAdmin() ||
          (
            hasOperadorOrAdminRole()
            && existing().estado != 'Entregado'
            && incoming().diff(existing()).affectedKeys().hasOnly([
              'referencia', 'fecha', 'importe', 'personaEnvio', 'entregaPor', 'personasEnvio',
              'estado', 'bultos', 'resumenPedidos', 'calcularImporteDesdeBultos', 'historialEstados', 'actualizadoEn'
            ])
          ) ||
          (
            isNacex()
            && existing().estado == 'Enviado'
            && incoming().estado in ['Enviado', 'Entregado']
            && incoming().bultos.size() == existing().bultos.size()
            && incoming().historialEstados.size() >= existing().historialEstados.size()
            && incoming().diff(existing()).affectedKeys().hasOnly([
              'estado', 'historialEstados', 'bultos', 'resumenPedidos', 'actualizadoEn'
            ])
          )
        );

      allow delete: if isSignedIn() && isValidId(envioId) && isAdmin();
    }

    // --- Colección entregasNacex/{entregaId} ---
    match /entregasNacex/{entregaId} {
      allow get: if isSignedIn() && isValidEntregaNacexId(entregaId) && (
        hasOperadorOrAdminRole() ||
        (isPersonaEnvio() && existing().personaClave == personaClaveUsuario())
      );

      allow list: if isSignedIn() && (
        hasOperadorOrAdminRole() ||
        (isPersonaEnvio() && existing().personaClave == personaClaveUsuario())
      );

      allow create: if isSignedIn()
        && isValidEntregaNacexId(entregaId)
        && isValidEntregaNacex(incoming())
        && entregaId == (string(incoming().envioId) + '__' + incoming().personaClave + '__' + string(incoming().pedidoId))
        && incoming().estado == 'Pendiente'
        && incoming().modificadoTrasEntrega == false
        && !('entregadoANacexEn' in incoming())
        && !('entregadoANacexPor' in incoming())
        && !('entregadoANacexUid' in incoming())
        && !('registradoPor' in incoming())
        && !('envioEliminado' in incoming())
        && incoming().creadoEn == request.time
        && incoming().actualizadoEn == request.time
        && (
          exists(/databases/$(database)/documents/envios/$(string(incoming().envioId))) ||
          existsAfter(/databases/$(database)/documents/envios/$(string(incoming().envioId)))
        )
        && (
          exists(/databases/$(database)/documents/pedidos/$(string(incoming().pedidoId))) ||
          existsAfter(/databases/$(database)/documents/pedidos/$(string(incoming().pedidoId)))
        )
        && hasOperadorOrAdminRole();

      allow update: if isSignedIn()
        && isValidEntregaNacexId(entregaId)
        && isValidEntregaNacex(incoming())
        && incoming().envioId == existing().envioId
        && incoming().personaClave == existing().personaClave
        && incoming().pedidoId == existing().pedidoId
        && incoming().creadoEn == existing().creadoEn
        && incoming().actualizadoEn == request.time
        && (
          (
            isAdmin()
            && incoming().diff(existing()).affectedKeys().hasOnly([
              'envioReferencia', 'personaEnvio', 'pedidoReferencia', 'bultos',
              'estado', 'modificadoTrasEntrega',
              'entregadoANacexEn', 'entregadoANacexPor', 'entregadoANacexUid', 'registradoPor',
              'envioEliminado', 'actualizadoEn'
            ])
            && (
              incoming().estado != 'Entregado' ||
              existing().estado == 'Entregado' ||
              (
                incoming().entregadoANacexEn == request.time &&
                incoming().entregadoANacexUid == request.auth.uid &&
                'entregadoANacexPor' in incoming()
              )
            )
          ) ||
          (
            hasOperadorOrAdminRole()
            && incoming().diff(existing()).affectedKeys().hasOnly([
              'envioReferencia', 'personaEnvio', 'pedidoReferencia', 'bultos',
              'estado', 'modificadoTrasEntrega',
              'entregadoANacexEn', 'entregadoANacexPor', 'entregadoANacexUid', 'registradoPor',
              'actualizadoEn'
            ])
            && (
              incoming().estado in ['Pendiente', 'Anulado'] ||
              (
                incoming().estado == existing().estado &&
                existing().estado == 'Entregado' &&
                !('entregadoANacexEn' in incoming().diff(existing()).affectedKeys()) &&
                !('entregadoANacexPor' in incoming().diff(existing()).affectedKeys()) &&
                !('entregadoANacexUid' in incoming().diff(existing()).affectedKeys()) &&
                !('registradoPor' in incoming().diff(existing()).affectedKeys())
              )
            )
          ) ||
          (
            isPersonaEnvio()
            && existing().personaClave == personaClaveUsuario()
            && existing().estado == 'Pendiente'
            && incoming().estado == 'Entregado'
            && incoming().modificadoTrasEntrega == false
            && incoming().envioReferencia == existing().envioReferencia
            && incoming().personaEnvio == existing().personaEnvio
            && incoming().pedidoReferencia == existing().pedidoReferencia
            && incoming().bultos == existing().bultos
            && incoming().entregadoANacexEn == request.time
            && incoming().entregadoANacexUid == request.auth.uid
            && 'entregadoANacexPor' in incoming()
            && !('registradoPor' in incoming())
            && incoming().diff(existing()).affectedKeys().hasOnly([
              'estado', 'entregadoANacexEn', 'entregadoANacexPor', 'entregadoANacexUid', 'modificadoTrasEntrega', 'actualizadoEn'
            ])
          )
        );

      allow delete: if isSignedIn() && isValidEntregaNacexId(entregaId) && (
        isAdmin() ||
        (hasOperadorOrAdminRole() && existing().estado != 'Entregado')
      );
    }

    // --- Colección ticketsEnvio/{envioId} ---
    match /ticketsEnvio/{envioId} {
      allow get: if isSignedIn() && isValidId(envioId) && hasOperadorOrAdminRole();
      allow list: if isSignedIn() && hasOperadorOrAdminRole();

      allow create: if isSignedIn()
        && isValidId(envioId)
        && isValidTicketEnvio(incoming())
        && envioId == string(incoming().envioId)
        && incoming().creadoPor == request.auth.uid
        && incoming().fecha == request.time
        && incoming().creadoEn == request.time
        && incoming().actualizadoEn == request.time
        && incoming().impresiones.size() == 0
        && (
          exists(/databases/$(database)/documents/envios/$(envioId)) ||
          existsAfter(/databases/$(database)/documents/envios/$(envioId))
        )
        && existsAfter(/databases/$(database)/documents/config/contadorTickets)
        && hasOperadorOrAdminRole();

      allow update: if isSignedIn()
        && isValidId(envioId)
        && isValidTicketEnvio(incoming())
        && incoming().envioId == existing().envioId
        && incoming().numero == existing().numero
        && incoming().serie == existing().serie
        && incoming().anio == existing().anio
        && incoming().correlativo == existing().correlativo
        && incoming().fecha == existing().fecha
        && incoming().creadoPor == existing().creadoPor
        && incoming().creadoEn == existing().creadoEn
        && incoming().actualizadoEn == request.time
        && incoming().impresiones.size() >= existing().impresiones.size()
        && incoming().diff(existing()).affectedKeys().hasOnly([
          'lineas', 'formaPago', 'anchoPapel', 'preciosConIgi', 'reglaRedondeo',
          'baseTotalCent', 'igiTotalCent', 'totalAntesRedondeoCent', 'redondeoCent',
          'totalCent', 'desgloseIgi', 'atendidoPor', 'impresiones', 'actualizadoEn'
        ])
        && hasOperadorOrAdminRole();

      allow delete: if isSignedIn() && isValidId(envioId) && isAdmin();
    }

    // --- Colección registroEliminaciones/{registroId} ---
    match /registroEliminaciones/{registroId} {
      allow get: if isSignedIn() && isValidId(registroId) && isAdmin();
      allow list: if isSignedIn() && isAdmin();

      allow create: if isSignedIn()
        && isValidId(registroId)
        && isAdmin()
        && isValidRegistroEliminacion(incoming())
        && incoming().uid == request.auth.uid
        && incoming().fecha == request.time;

      allow update, delete: if false;
    }
  }
}`;

function etiquetaRol(rol: RolUsuario): string {
  switch (rol) {
    case 'admin':
      return 'Administrador';
    case 'nacex':
      return 'Nacex';
    case 'persona_envio':
      return 'Persona de envío';
    default:
      return 'Operador';
  }
}

function traducirErrorCreacionAuth(error: unknown): string {
  const codigo =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  switch (codigo) {
    case 'auth/email-already-in-use':
      return 'Ese nombre de usuario ya existe en Firebase Authentication.';
    case 'auth/weak-password':
      return 'La contraseña debe tener al menos 6 caracteres.';
    case 'auth/invalid-email':
      return 'El nombre de usuario genera un correo interno inválido.';
    case 'auth/operation-not-allowed':
      return 'El proveedor Email/Contraseña no está activado en Firebase Console.';
    default:
      return error instanceof Error ? error.message : 'No se pudo crear el usuario.';
  }
}

export const UsuariosView: React.FC = () => {
  const { userProfile } = useAuth();
  const { agregarToast, envios } = usePedidos();

  const [usuarios, setUsuarios] = useState<UserProfile[]>([]);
  const [cargandoLista, setCargandoLista] = useState(true);
  const [errorSnapshot, setErrorSnapshot] = useState<Error | null>(null);

  const [nuevoUsuario, setNuevoUsuario] = useState('');
  const [nuevoNombre, setNuevoNombre] = useState('');
  const [nuevaPassword, setNuevaPassword] = useState('');
  const [nuevoRol, setNuevoRol] = useState<RolUsuario>('operador');
  const [nuevaPersonaEnvio, setNuevaPersonaEnvio] = useState('');
  const [mostrarPassword, setMostrarPassword] = useState(false);
  const [creando, setCreando] = useState(false);
  const [errorForm, setErrorForm] = useState('');
  const [reglasVisibles, setReglasVisibles] = useState(false);
  const [reglasCopiadas, setReglasCopiadas] = useState(false);

  const [editandoPersonaUid, setEditandoPersonaUid] = useState<string | null>(null);
  const [personaEdicion, setPersonaEdicion] = useState('');
  const [rolPendienteEdicion, setRolPendienteEdicion] = useState<RolUsuario | null>(null);

  const esAdmin = userProfile?.rol === 'admin';

  const personasExistentesEnvios = useMemo(() => {
    const mapa = new Map<string, string>();
    const registrar = (nombre?: string) => {
      if (!nombre || !nombre.trim()) return;
      const limpio = nombre.trim().slice(0, 120);
      const clave = normalizarPersonaEnvio(limpio);
      if (clave && !mapa.has(clave)) {
        mapa.set(clave, limpio);
      }
    };
    for (const e of envios) {
      registrar(e.personaEnvio);
      for (const b of e.bultos || []) {
        registrar(b.personaEnvio);
      }
    }
    for (const u of usuarios) {
      registrar(u.personaEnvio);
    }
    return Array.from(mapa.values()).sort((a, b) => a.localeCompare(b, 'es'));
  }, [envios, usuarios]);

  useEffect(() => {
    if (!esAdmin) {
      setCargandoLista(false);
      return;
    }

    const q = query(collection(db, 'users'), orderBy('usuario', 'asc'));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const lista = snapshot.docs.map((d) => d.data() as UserProfile);
        setUsuarios(lista);
        setCargandoLista(false);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, 'users');
        } catch (wrapped) {
          setErrorSnapshot(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    return () => unsubscribe();
  }, [esAdmin]);

  if (errorSnapshot) {
    throw errorSnapshot;
  }

  if (!esAdmin) {
    return (
      <div className="rounded-xl border border-red-200 bg-white p-8 text-center dark:border-red-900 dark:bg-slate-900">
        <Shield className="mx-auto h-8 w-8 text-red-500" aria-hidden="true" />
        <h2 className="mt-3 text-base font-bold text-slate-900 dark:text-slate-100">
          Acceso restringido a administradores
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Solo los usuarios con rol Administrador pueden gestionar cuentas y permisos.
        </p>
      </div>
    );
  }

  const handleCrearUsuario = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorForm('');

    const usuarioNorm = normalizarNombreUsuario(nuevoUsuario);
    const nombreLimpio = nuevoNombre.trim();

    if (!esUsuarioValido(usuarioNorm)) {
      setErrorForm(
        'El usuario debe tener entre 2 y 64 caracteres (letras, números, punto, guion o guion bajo).'
      );
      return;
    }
    if (usuarios.some((u) => u.usuario.toLowerCase() === usuarioNorm)) {
      setErrorForm(`Ya existe un perfil registrado con el usuario "@${usuarioNorm}".`);
      return;
    }
    if (!nombreLimpio) {
      setErrorForm('Introduce el nombre visible del trabajador.');
      return;
    }
    if (nuevaPassword.length < 6) {
      setErrorForm('La contraseña debe tener al menos 6 caracteres.');
      return;
    }

    const personaEnvioLimpia = nuevaPersonaEnvio.trim().slice(0, 120);
    if (nuevoRol === 'persona_envio' && !personaEnvioLimpia) {
      setErrorForm(
        'Para el rol "Persona de envío" debes indicar el nombre exacto con el que aparece en los envíos.'
      );
      return;
    }

    const emailFicticio = usuarioAEmailFicticio(usuarioNorm);
    setCreando(true);

    let uidCreado = '';
    try {
      uidCreado = await crearCuentaAuthDesdeAdmin(emailFicticio, nuevaPassword);
    } catch (error) {
      setErrorForm(traducirErrorCreacionAuth(error));
      setCreando(false);
      return;
    }

    try {
      const payloadUsuario: Record<string, unknown> = {
        uid: uidCreado,
        usuario: usuarioNorm,
        email: emailFicticio,
        nombre: nombreLimpio,
        rol: nuevoRol,
        activo: true,
        creadoEn: serverTimestamp(),
        actualizadoEn: serverTimestamp(),
      };
      if (nuevoRol === 'persona_envio') {
        payloadUsuario.personaEnvio = personaEnvioLimpia;
        payloadUsuario.personaClave = normalizarPersonaEnvio(personaEnvioLimpia);
      }

      await setDoc(doc(db, 'users', uidCreado), payloadUsuario);

      setNuevoUsuario('');
      setNuevoNombre('');
      setNuevaPassword('');
      setNuevoRol('operador');
      setNuevaPersonaEnvio('');

      agregarToast({
        tipo: 'exito',
        titulo: `Usuario @${usuarioNorm} creado`,
        descripcion: `Rol: ${etiquetaRol(nuevoRol)} · Acceso inmediato`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${uidCreado}`);
    } finally {
      setCreando(false);
    }
  };

  const cambiarRolUsuario = async (target: UserProfile, rolNuevo: RolUsuario) => {
    if (target.uid === userProfile?.uid || target.rol === rolNuevo) return;

    if (rolNuevo === 'persona_envio') {
      const personaPrevia = (target.personaEnvio || target.nombre || '').trim().slice(0, 120);
      setEditandoPersonaUid(target.uid);
      setPersonaEdicion(personaPrevia);
      setRolPendienteEdicion('persona_envio');
      return;
    }

    try {
      await updateDoc(doc(db, 'users', target.uid), {
        rol: rolNuevo,
        personaEnvio: deleteField(),
        personaClave: deleteField(),
        personaEnvioClave: deleteField(),
        actualizadoEn: serverTimestamp(),
      });
      if (editandoPersonaUid === target.uid) {
        setEditandoPersonaUid(null);
        setRolPendienteEdicion(null);
      }
      agregarToast({
        tipo: 'exito',
        titulo: `Rol actualizado para @${target.usuario}`,
        descripcion: `Ahora es ${etiquetaRol(rolNuevo)}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${target.uid}`);
    }
  };

  const guardarPersonaEnvioUsuario = async (target: UserProfile) => {
    const personaLimpia = personaEdicion.trim().slice(0, 120);
    if (!personaLimpia) {
      agregarToast({
        tipo: 'error',
        titulo: 'Nombre requerido',
        descripcion: 'Indica el nombre de Persona de envío asignado a este usuario.',
      });
      return;
    }

    const rolFinal = rolPendienteEdicion || target.rol;
    try {
      await updateDoc(doc(db, 'users', target.uid), {
        rol: rolFinal,
        personaEnvio: personaLimpia,
        personaClave: normalizarPersonaEnvio(personaLimpia),
        personaEnvioClave: deleteField(),
        actualizadoEn: serverTimestamp(),
      });
      setEditandoPersonaUid(null);
      setRolPendienteEdicion(null);
      setPersonaEdicion('');
      agregarToast({
        tipo: 'exito',
        titulo: `Persona de envío actualizada para @${target.usuario}`,
        descripcion: `Vinculado a "${personaLimpia}"`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${target.uid}`);
    }
  };

  const alternarActivoUsuario = async (target: UserProfile) => {
    if (target.uid === userProfile?.uid) return;
    const nuevoEstado = !target.activo;
    try {
      const legacy = target as UserProfile & { personaEnvioClave?: string };
      const updatePayload: Record<string, unknown> = {
        activo: nuevoEstado,
        actualizadoEn: serverTimestamp(),
      };
      if ('personaEnvioClave' in legacy) {
        updatePayload.personaEnvioClave = deleteField();
      }
      if (target.rol === 'persona_envio' && !target.personaClave && target.personaEnvio) {
        updatePayload.personaClave = normalizarPersonaEnvio(target.personaEnvio);
      }
      await updateDoc(doc(db, 'users', target.uid), updatePayload);
      agregarToast({
        tipo: nuevoEstado ? 'exito' : 'info',
        titulo: nuevoEstado
          ? `Usuario @${target.usuario} reactivado`
          : `Usuario @${target.usuario} desactivado`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${target.uid}`);
    }
  };

  const copiarReglas = async () => {
    try {
      await navigator.clipboard.writeText(FIRESTORE_RULES_TEXTO);
      setReglasCopiadas(true);
      setTimeout(() => setReglasCopiadas(false), 2000);
      agregarToast({
        tipo: 'exito',
        titulo: 'Reglas de Firestore copiadas',
      });
    } catch {
      agregarToast({
        tipo: 'aviso',
        titulo: 'No se pudo acceder al portapapeles',
      });
    }
  };

  const emailPreview = nuevoUsuario.trim() ? usuarioAEmailFicticio(nuevoUsuario) : 'usuario@envios.local';

  return (
    <div className="space-y-6">
      {/* Cabecera */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Gestión de usuarios y permisos
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Solo los administradores pueden dar de alta operadores, cambiar roles o desactivar
            accesos.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setReglasVisibles((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
          <span>{reglasVisibles ? 'Ocultar reglas Firestore' : 'Ver reglas Firestore'}</span>
        </button>
      </div>

      {/* Formulario de alta y listado */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Crear usuario */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Nuevo usuario
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Se creará la credencial en Firebase Auth y su perfil en Firestore sin cerrar tu sesión.
          </p>

          <form onSubmit={handleCrearUsuario} className="mt-4 space-y-3.5" noValidate>
            {errorForm && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{errorForm}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="nuevo-usuario"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Usuario *
              </label>
              <input
                id="nuevo-usuario"
                type="text"
                value={nuevoUsuario}
                onChange={(e) => setNuevoUsuario(e.target.value)}
                placeholder="ej. laura.almacen"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Email interno: <span className="font-mono">{emailPreview}</span>
              </p>
            </div>

            <div>
              <label
                htmlFor="nuevo-nombre"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Nombre completo *
              </label>
              <input
                id="nuevo-nombre"
                type="text"
                value={nuevoNombre}
                onChange={(e) => setNuevoNombre(e.target.value)}
                placeholder="ej. Laura Martínez"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="nueva-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Contraseña inicial *
              </label>
              <div className="relative mt-1">
                <input
                  id="nueva-password"
                  type={mostrarPassword ? 'text' : 'password'}
                  value={nuevaPassword}
                  onChange={(e) => setNuevaPassword(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                  className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-10 pl-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setMostrarPassword((v) => !v)}
                  aria-label={mostrarPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {mostrarPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="nuevo-rol"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Rol asignado
              </label>
              <select
                id="nuevo-rol"
                value={nuevoRol}
                onChange={(e) => {
                  const r = e.target.value as RolUsuario;
                  setNuevoRol(r);
                  if (r !== 'persona_envio') {
                    setNuevaPersonaEnvio('');
                  }
                }}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="operador">Operador (gestiona pedidos y envíos)</option>
                <option value="nacex">Nacex (solo entregas: marcar como Entregado)</option>
                <option value="persona_envio">Persona de envío (confirma entrega a Nacex)</option>
                <option value="admin">Administrador (acceso total y usuarios)</option>
              </select>
            </div>

            {nuevoRol === 'persona_envio' && (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
                <label
                  htmlFor="nueva-persona-envio"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Nombre en envíos (Persona de envío) *
                </label>

                {personasExistentesEnvios.length > 0 && (
                  <select
                    aria-label="Seleccionar persona existente en envíos"
                    value={
                      personasExistentesEnvios.some(
                        (p) =>
                          normalizarPersonaEnvio(p) === normalizarPersonaEnvio(nuevaPersonaEnvio)
                      )
                        ? personasExistentesEnvios.find(
                            (p) =>
                              normalizarPersonaEnvio(p) ===
                              normalizarPersonaEnvio(nuevaPersonaEnvio)
                          ) || ''
                        : ''
                    }
                    onChange={(e) => {
                      if (e.target.value) {
                        setNuevaPersonaEnvio(e.target.value);
                      }
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="">— Elegir nombre ya usado en envíos o escribir nuevo —</option>
                    {personasExistentesEnvios.map((nombrePersona) => (
                      <option key={nombrePersona} value={nombrePersona}>
                        {nombrePersona}
                      </option>
                    ))}
                  </select>
                )}

                <input
                  id="nueva-persona-envio"
                  type="text"
                  maxLength={120}
                  value={nuevaPersonaEnvio}
                  onChange={(e) => setNuevaPersonaEnvio(e.target.value)}
                  placeholder="ej. Ana"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Debe coincidir con el nombre usado en &quot;Persona de envío&quot; en los envíos
                  (se normalizan mayúsculas, espacios y acentos).
                </p>
              </div>
            )}

            <button
              type="submit"
              disabled={creando}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <span>{creando ? 'Creando usuario...' : 'Crear usuario'}</span>
            </button>
          </form>
        </section>

        {/* Listado de usuarios */}
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Cuentas internas ({usuarios.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Operadores gestionan pedidos y envíos no entregados; Nacex solo consulta envíos en
              estado Enviado y confirma entregas; solo administradores borran o gestionan usuarios.
            </p>
          </div>

          {cargandoLista ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Cargando usuarios desde Firestore...
            </div>
          ) : usuarios.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No hay usuarios registrados todavía.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs dark:divide-slate-800">
                <thead className="bg-slate-50 font-semibold text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-3">Usuario</th>
                    <th className="px-4 py-3">Nombre</th>
                    <th className="px-4 py-3">Rol</th>
                    <th className="px-4 py-3">Estado</th>
                    <th className="px-4 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {usuarios.map((u) => {
                    const esPropio = u.uid === userProfile?.uid;
                    return (
                      <tr key={u.uid} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            @{u.usuario}
                            {esPropio && (
                              <span className="ml-1.5 text-[11px] font-normal text-blue-600 dark:text-blue-400">
                                (tú)
                              </span>
                            )}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {u.email}
                          </p>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-200">
                          <div>{u.nombre}</div>
                          {editandoPersonaUid === u.uid ? (
                            <div className="mt-2 space-y-1.5 rounded-lg border border-blue-200 bg-blue-50/70 p-2 dark:border-blue-900 dark:bg-blue-950/30">
                              <p className="text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                                Nombre en envíos (máx. 120):
                              </p>
                              {personasExistentesEnvios.length > 0 && (
                                <select
                                  aria-label={`Elegir persona para ${u.usuario}`}
                                  value={
                                    personasExistentesEnvios.find(
                                      (p) =>
                                        normalizarPersonaEnvio(p) ===
                                        normalizarPersonaEnvio(personaEdicion)
                                    ) || ''
                                  }
                                  onChange={(e) => {
                                    if (e.target.value) setPersonaEdicion(e.target.value);
                                  }}
                                  className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                                >
                                  <option value="">— Seleccionar o escribir —</option>
                                  {personasExistentesEnvios.map((p) => (
                                    <option key={p} value={p}>
                                      {p}
                                    </option>
                                  ))}
                                </select>
                              )}
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  maxLength={120}
                                  value={personaEdicion}
                                  onChange={(e) => setPersonaEdicion(e.target.value)}
                                  placeholder="ej. Ana"
                                  className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                                />
                                <button
                                  type="button"
                                  onClick={() => void guardarPersonaEnvioUsuario(u)}
                                  className="inline-flex items-center rounded bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
                                >
                                  Guardar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditandoPersonaUid(null);
                                    setRolPendienteEdicion(null);
                                  }}
                                  aria-label="Cancelar"
                                  className="inline-flex items-center rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            (u.rol === 'persona_envio' || u.personaEnvio) && (
                              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                <span>
                                  Envíos:{' '}
                                  <strong className="text-slate-700 dark:text-slate-200">
                                    {u.personaEnvio || 'Sin asignar'}
                                  </strong>
                                </span>
                                {!esPropio && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditandoPersonaUid(u.uid);
                                      setPersonaEdicion(u.personaEnvio || '');
                                      setRolPendienteEdicion(null);
                                    }}
                                    title="Editar Persona de envío"
                                    className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            )
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <select
                            aria-label={`Rol de ${u.usuario}`}
                            disabled={esPropio}
                            value={
                              editandoPersonaUid === u.uid && rolPendienteEdicion
                                ? rolPendienteEdicion
                                : u.rol
                            }
                            onChange={(e) => void cambiarRolUsuario(u, e.target.value as RolUsuario)}
                            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 disabled:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:disabled:bg-slate-800/40"
                          >
                            <option value="operador">Operador</option>
                            <option value="nacex">Nacex</option>
                            <option value="persona_envio">Persona de envío</option>
                            <option value="admin">Administrador</option>
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                              u.activo
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                            }`}
                          >
                            {u.activo ? 'Activo' : 'Desactivado'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            disabled={esPropio}
                            onClick={() => void alternarActivoUsuario(u)}
                            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40 ${
                              u.activo
                                ? 'border-red-200 bg-white text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:bg-slate-800 dark:text-red-400 dark:hover:bg-red-950/40'
                                : 'border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900/60 dark:bg-slate-800 dark:text-emerald-400 dark:hover:bg-emerald-950/40'
                            }`}
                          >
                            {u.activo ? (
                              <>
                                <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Desactivar</span>
                              </>
                            ) : (
                              <>
                                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Reactivar</span>
                              </>
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Visor de reglas de Firestore para copiar y pegar */}
      {reglasVisibles && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Reglas de seguridad de Firestore (firestore.rules)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Exigen usuario autenticado y comprueban el rol activo en{' '}
                <span className="font-mono">users/{'{uid}'}</span>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void copiarReglas()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {reglasCopiadas ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{reglasCopiadas ? 'Copiado' : 'Copiar reglas'}</span>
            </button>
          </div>

          <pre className="mt-4 max-h-96 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-[11px] leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
            {FIRESTORE_RULES_TEXTO}
          </pre>
        </section>
      )}
    </div>
  );
};
