import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardList,
  Loader2,
  LogOut,
  Moon,
  PackageCheck,
  RefreshCw,
  Sun,
  UserCheck,
} from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { ModalConfirmacion } from '../components/ModalConfirmacion';
import { useAuth } from '../context/AuthContext';
import { usePedidos } from '../context/PedidosContext';
import { OperationType, db, handleFirestoreError } from '../firebase';
import {
  confirmarEntregaNacex,
  traducirErrorTransaccionEntrega,
} from '../services/entregas';
import {
  normalizarPersonaEnvio,
  personasEnvioCoinciden,
} from '../services/sincronizacion';
import { EntregaNacex, UserProfile } from '../types/pedido';

export const PanelPersonaEnvioView: React.FC = () => {
  const { userProfile, cerrarSesion } = useAuth();
  const { setVista, tema, alternarTema, agregarToast } = usePedidos();

  const esStandalone = userProfile?.rol === 'persona_envio';
  const esAdmin = userProfile?.rol === 'admin';
  const esOperador = userProfile?.rol === 'operador';
  const soloLectura = esOperador;

  const clavePersonaUsuario = useMemo(() => {
    const legacy = userProfile as (UserProfile & { personaEnvioClave?: string }) | null;
    return (
      userProfile?.personaClave ||
      legacy?.personaEnvioClave ||
      normalizarPersonaEnvio(userProfile?.personaEnvio || '')
    );
  }, [userProfile]);

  const [entregasRaw, setEntregasRaw] = useState<EntregaNacex[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState('');
  const [filtroPersonaAdmin, setFiltroPersonaAdmin] = useState<string>('__TODAS__');

  const [confirmando, setConfirmando] = useState<EntregaNacex | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (!userProfile) {
      setCargando(false);
      return;
    }

    if (esStandalone && !clavePersonaUsuario) {
      setEntregasRaw([]);
      setCargando(false);
      setErrorCarga(
        'Tu cuenta no tiene asignado el nombre de "Persona de envío". Pide al administrador que configure tu perfil.'
      );
      return;
    }

    setCargando(true);
    setErrorCarga('');

    const q = esStandalone
      ? query(
          collection(db, 'entregasNacex'),
          where('personaClave', '==', clavePersonaUsuario),
          where('estado', '==', 'Pendiente')
        )
      : query(collection(db, 'entregasNacex'), where('estado', '==', 'Pendiente'));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const lista = snapshot.docs
          .map((docSnap) => ({
            ...(docSnap.data() as Omit<EntregaNacex, 'id'>),
            id: docSnap.id,
          }))
          .filter((e) => e.estado === 'Pendiente');
        lista.sort((a, b) => b.pedidoId - a.pedidoId || b.envioId - a.envioId);
        setEntregasRaw(lista);
        setCargando(false);
      },
      (error) => {
        setCargando(false);
        const codigo =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code: unknown }).code)
            : '';
        if (codigo === 'permission-denied') {
          try {
            handleFirestoreError(error, OperationType.LIST, 'entregasNacex');
          } catch {
            // Registrado en consola para diagnóstico
          }
          setErrorCarga('No tienes permisos para consultar los pedidos pendientes de entregar a Nacex.');
        } else {
          setErrorCarga(
            error instanceof Error && error.message
              ? error.message
              : 'No se pudieron cargar los pedidos pendientes en tiempo real.'
          );
        }
      }
    );

    return () => unsubscribe();
  }, [userProfile, esStandalone, clavePersonaUsuario]);

  const personasDisponibles = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const entrega of entregasRaw) {
      const clave = entrega.personaClave || normalizarPersonaEnvio(entrega.personaEnvio);
      const nombre = (entrega.personaEnvio || '').trim();
      if (clave && nombre && !mapa.has(clave)) {
        mapa.set(clave, nombre);
      }
    }
    return Array.from(mapa.entries())
      .map(([clave, nombre]) => ({ clave, nombre }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }, [entregasRaw]);

  const tarjetasPendientes = useMemo<EntregaNacex[]>(() => {
    if (esStandalone) {
      return entregasRaw;
    }
    if (filtroPersonaAdmin === '__TODAS__') {
      return entregasRaw;
    }
    return entregasRaw.filter(
      (e) => (e.personaClave || normalizarPersonaEnvio(e.personaEnvio)) === filtroPersonaAdmin
    );
  }, [entregasRaw, esStandalone, filtroPersonaAdmin]);

  const handleConfirmarEntregaANacex = async () => {
    if (!confirmando || enviando || soloLectura || !userProfile) return;
    setEnviando(true);
    try {
      const nombreUsuarioActivo =
        (userProfile.nombre || userProfile.usuario || 'Usuario').trim().slice(0, 120);
      const res = await confirmarEntregaNacex(confirmando.id, {
        uid: userProfile.uid,
        nombre: nombreUsuarioActivo,
        rol: userProfile.rol,
        esAdmin,
      });

      const numBultos = confirmando.bultos.length;
      agregarToast({
        tipo: 'exito',
        titulo: `Pedido #${res.pedidoId} entregado a Nacex`,
        descripcion: `${res.personaEnvio} · ${numBultos} ${
          numBultos === 1 ? 'bulto confirmado' : 'bultos confirmados'
        }${res.registradoPor ? ` (registrado por ${res.registradoPor})` : ''}`,
      });
      setConfirmando(null);
    } catch (err) {
      agregarToast({
        tipo: 'error',
        titulo: 'No se pudo confirmar la entrega a Nacex',
        descripcion: traducirErrorTransaccionEntrega(err),
      });
      setConfirmando(null);
    } finally {
      setEnviando(false);
    }
  };

  const contenido = (
    <div className="space-y-5">
      {/* Cabecera y contador */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between sm:p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
            <PackageCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl dark:text-slate-100">
              Por entregar a Nacex
            </h1>
            <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
              {tarjetasPendientes.length}{' '}
              {tarjetasPendientes.length === 1
                ? 'pedido por entregar a Nacex'
                : 'pedidos por entregar a Nacex'}
            </p>
          </div>
        </div>

        {/* Selector de persona para admin / operador */}
        {!esStandalone && (
          <div className="flex items-center gap-2">
            <label
              htmlFor="filtro-persona-por-entregar"
              className="text-xs font-semibold text-slate-600 whitespace-nowrap dark:text-slate-300"
            >
              Persona:
            </label>
            <select
              id="filtro-persona-por-entregar"
              value={filtroPersonaAdmin}
              onChange={(e) => setFiltroPersonaAdmin(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="__TODAS__">Todas</option>
              {personasDisponibles.map((p) => (
                <option key={p.clave} value={p.clave}>
                  {p.nombre}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {soloLectura && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-200"
        >
          Modo solo lectura (operador): puedes consultar los pedidos pendientes de entregar a Nacex,
          pero solo la Persona de envío asignada o un Administrador pueden pulsar el botón verde.
        </div>
      )}

      {errorCarga && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
          <span>{errorCarga}</span>
        </div>
      )}

      {/* Lista en tiempo real: una tarjeta por pedido */}
      {cargando ? (
        <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-slate-200 bg-white py-16 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          <Loader2 className="h-5 w-5 animate-spin text-emerald-600" aria-hidden="true" />
          <span>Cargando pedidos por entregar a Nacex...</span>
        </div>
      ) : tarjetasPendientes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center dark:border-slate-700 dark:bg-slate-900">
          <CheckCircle2
            className="mx-auto h-12 w-12 text-emerald-500"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-bold text-slate-900 dark:text-slate-100">
            {esStandalone ? 'No tienes pedidos pendientes' : 'No hay pedidos pendientes'}
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Cuando tengas pedidos asignados pendientes de entregar a Nacex aparecerán aquí automáticamente.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {tarjetasPendientes.map((entrega) => (
            <article
              key={entrega.id}
              className="flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="space-y-4 p-5">
                {/* Cabecera de la tarjeta: Pedido #ID · Ref (+ badge Actualizado si procede) */}
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3.5 dark:border-slate-800">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-sm font-bold text-white dark:bg-slate-700">
                        Pedido #{entrega.pedidoId}
                      </span>
                      <span className="font-mono text-base font-bold text-slate-800 dark:text-slate-100">
                        {entrega.pedidoReferencia}
                      </span>
                    </div>

                    {!esStandalone && (
                      <p className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Persona: {entrega.personaEnvio}</span>
                      </p>
                    )}
                  </div>

                  {entrega.modificadoTrasEntrega && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>Actualizado</span>
                    </span>
                  )}
                </div>

                {/* Lista de bultos de este pedido (solo Bulto N de M, producto, cantidad) */}
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/60 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-800/40">
                  {entrega.bultos.map((bulto, idx) => (
                    <li
                      key={`${entrega.id}-${bulto.numeroBultoPedido}-${idx}`}
                      className="space-y-1.5 px-4 py-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-xs font-bold text-emerald-800 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300">
                          Bulto {bulto.numeroBultoPedido} de {bulto.totalBultosPedido}
                        </span>
                        <span className="shrink-0 rounded-md border border-slate-200 bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-slate-800 tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                          {bulto.cantidad} ud{bulto.cantidad === 1 ? '' : 's'}.
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {bulto.producto}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Pie: UN ÚNICO botón verde de ancho completo */}
              <div className="border-t border-slate-100 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-900/60">
                {soloLectura ? (
                  <p className="py-2 text-center text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Solo lectura (operador)
                  </p>
                ) : (
                  <button
                    type="button"
                    disabled={enviando}
                    onClick={() => setConfirmando(entrega)}
                    className="inline-flex w-full items-center justify-center gap-2.5 rounded-xl bg-emerald-600 px-5 py-4 text-base font-bold tracking-wide text-white shadow-sm transition-colors hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Check className="h-5 w-5 shrink-0 stroke-[2.75]" aria-hidden="true" />
                    <span>ENTREGADO A NACEX</span>
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Modal de confirmación */}
      <ModalConfirmacion
        abierto={Boolean(confirmando)}
        titulo="Confirmar entrega a Nacex"
        contenidoAntes={
          confirmando &&
          esAdmin &&
          userProfile &&
          !personasEnvioCoinciden(
            userProfile.nombre || userProfile.usuario,
            confirmando.personaEnvio
          ) ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
              Confirmando en nombre de <strong>{confirmando.personaEnvio}</strong>. Quedará
              registrado por{' '}
              <strong>{userProfile.nombre || userProfile.usuario}</strong>.
            </div>
          ) : undefined
        }
        mensaje={
          confirmando
            ? `¿Confirmas que has entregado el pedido #${confirmando.pedidoId} (${
                confirmando.bultos.length
              } ${
                confirmando.bultos.length === 1 ? 'bulto' : 'bultos'
              }) a Nacex?`
            : ''
        }
        textoCancelar="Cancelar"
        textoConfirmar={enviando ? 'Guardando...' : 'Sí, entregado'}
        cargando={enviando}
        variante="exito"
        onConfirmar={() => void handleConfirmarEntregaANacex()}
        onCancelar={() => {
          if (!enviando) setConfirmando(null);
        }}
      />
    </div>
  );

  if (!esStandalone) {
    return contenido;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white">
              <UserCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {userProfile?.personaEnvio || userProfile?.nombre}
              </p>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Persona de envío
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={alternarTema}
              aria-label={tema === 'dark' ? 'Modo claro' : 'Modo oscuro'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              {tema === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => void cerrarSesion()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Salir</span>
            </button>
          </div>
        </div>

        {/* SOLO dos entradas en el menú del rol persona_envio */}
        <nav
          aria-label="Menú Persona de envío"
          className="mx-auto mt-3 grid max-w-4xl grid-cols-2 gap-2"
        >
          <button
            type="button"
            onClick={() => setVista('persona_envio')}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white shadow-2xs"
          >
            <PackageCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Por entregar a Nacex</span>
          </button>
          <button
            type="button"
            onClick={() => setVista('persona_entregados')}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <ClipboardList className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Entregados a Nacex</span>
          </button>
        </nav>
      </header>

      <main className="mx-auto max-w-4xl p-4 sm:p-6">{contenido}</main>
    </div>
  );
};
