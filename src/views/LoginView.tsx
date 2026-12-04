import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Moon,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sun,
  User as UserIcon,
  UserPlus,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import { AuthProviderNotAllowedError, useAuth } from '../context/AuthContext';
import { usePedidos } from '../context/PedidosContext';
import { usuarioAEmailFicticio } from '../firebase';

const URL_CONSOLA_PROVIDERS = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;

export const LoginView: React.FC = () => {
  const {
    authEstado,
    firebaseUser,
    userProfile,
    bootstrapCompletado,
    iniciarSesion,
    crearPrimerAdministrador,
    completarPerfilPrimerAdmin,
    cerrarSesion,
    recargarPerfil,
  } = useAuth();
  const { tema, alternarTema } = usePedidos();

  const [modoBootstrap, setModoBootstrap] = useState(false);
  const [usuario, setUsuario] = useState('');
  const [nombreAdmin, setNombreAdmin] = useState('Administrador');
  const [password, setPassword] = useState('');
  const [mostrarPassword, setMostrarPassword] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const [faltaProveedorEmail, setFaltaProveedorEmail] = useState(false);
  const [uidCopiado, setUidCopiado] = useState(false);

  // Mostrar automáticamente el alta del primer administrador si el sistema aún no tiene ninguno
  useEffect(() => {
    if (bootstrapCompletado === false) {
      setModoBootstrap(true);
    } else if (bootstrapCompletado === true) {
      setModoBootstrap(false);
    }
  }, [bootstrapCompletado]);

  const handleSubmitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFaltaProveedorEmail(false);
    setEnviando(true);
    try {
      await iniciarSesion(usuario, password);
    } catch (err) {
      if (err instanceof AuthProviderNotAllowedError) {
        setFaltaProveedorEmail(true);
      }
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
    } finally {
      setEnviando(false);
    }
  };

  const handleSubmitBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFaltaProveedorEmail(false);
    setEnviando(true);
    try {
      await crearPrimerAdministrador(usuario, nombreAdmin, password);
    } catch (err) {
      if (err instanceof AuthProviderNotAllowedError) {
        setFaltaProveedorEmail(true);
      }
      setError(err instanceof Error ? err.message : 'No se pudo crear el administrador inicial.');
    } finally {
      setEnviando(false);
    }
  };

  const handleCompletarPerfil = async () => {
    setError('');
    setEnviando(true);
    try {
      await completarPerfilPrimerAdmin(nombreAdmin);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar el perfil.');
    } finally {
      setEnviando(false);
    }
  };

  const copiarUid = async () => {
    if (!firebaseUser) return;
    try {
      await navigator.clipboard.writeText(firebaseUser.uid);
      setUidCopiado(true);
      setTimeout(() => setUidCopiado(false), 2000);
    } catch {
      // Ignorar si el navegador bloquea el portapapeles
    }
  };

  const usuarioPreview = usuario.trim() ? usuarioAEmailFicticio(usuario) : '';

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Selector de tema en esquina superior derecha */}
      <button
        type="button"
        onClick={alternarTema}
        aria-label={tema === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
        title={tema === 'dark' ? 'Modo claro' : 'Modo oscuro'}
        className="absolute top-4 right-4 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        {tema === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>

      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8 dark:border-slate-800 dark:bg-slate-900">
        {/* Cabecera de marca */}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white dark:bg-blue-600">
            <Camera className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              FotoCine Envíos
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Gestión interna de pedidos y logística
            </p>
          </div>
        </div>

        {/* Estado de carga inicial */}
        {authEstado === 'cargando' && (
          <div className="py-10 text-center">
            <RefreshCw className="mx-auto h-6 w-6 animate-spin text-blue-600" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-slate-700 dark:text-slate-300">
              Verificando sesión y permisos...
            </p>
          </div>
        )}

        {/* Estado: autenticado en Auth pero falta su documento users/{uid} */}
        {authEstado === 'sin_perfil' && firebaseUser && (
          <div className="mt-6 space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/50">
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
                <div className="text-xs text-amber-900 dark:text-amber-200">
                  <p className="font-semibold">Perfil pendiente en Firestore</p>
                  <p className="mt-1 leading-relaxed text-amber-800 dark:text-amber-300">
                    Has iniciado sesión como{' '}
                    <span className="font-mono font-semibold">{firebaseUser.email}</span>, pero aún
                    no existe su documento de rol en <span className="font-mono">users</span>.
                  </p>
                </div>
              </div>
            </div>

            {bootstrapCompletado === false ? (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                <p className="text-xs text-slate-700 dark:text-slate-300">
                  Como todavía no hay ningún administrador registrado, puedes activar esta cuenta
                  como <strong>Administrador inicial</strong> en un solo clic:
                </p>
                <div>
                  <label
                    htmlFor="bootstrap-nombre-sin-perfil"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Nombre visible
                  </label>
                  <input
                    id="bootstrap-nombre-sin-perfil"
                    type="text"
                    value={nombreAdmin}
                    onChange={(e) => setNombreAdmin(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <button
                  type="button"
                  disabled={enviando}
                  onClick={() => void handleCompletarPerfil()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>{enviando ? 'Activando...' : 'Activar como Administrador inicial'}</span>
                </button>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    UID de tu usuario:
                  </span>
                  <button
                    type="button"
                    onClick={copiarUid}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {uidCopiado ? (
                      <Check className="h-3 w-3 text-emerald-600" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{uidCopiado ? 'Copiado' : 'Copiar UID'}</span>
                  </button>
                </div>
                <p className="mt-1.5 font-mono text-[11px] break-all text-slate-800 dark:text-slate-200">
                  {firebaseUser.uid}
                </p>
                <p className="mt-2 text-slate-600 dark:text-slate-400">
                  Solicita a un administrador que dé de alta tu usuario en la pantalla{' '}
                  <strong>Usuarios</strong>.
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void recargarPerfil()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Comprobar de nuevo</span>
              </button>
              <button
                type="button"
                onClick={() => void cerrarSesion()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cerrar sesión</span>
              </button>
            </div>
          </div>
        )}

        {/* Estado: cuenta desactivada por un administrador */}
        {authEstado === 'desactivado' && (
          <div className="mt-6 space-y-4">
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950/50">
              <div className="flex items-start gap-2.5">
                <ShieldAlert
                  className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400"
                  aria-hidden="true"
                />
                <div className="text-xs text-red-900 dark:text-red-200">
                  <p className="font-semibold">Cuenta desactivada</p>
                  <p className="mt-1 leading-relaxed text-red-800 dark:text-red-300">
                    El usuario{' '}
                    <span className="font-mono font-semibold">
                      @{userProfile?.usuario || 'desconocido'}
                    </span>{' '}
                    se encuentra desactivado actualmente. Contacta con un administrador para
                    reactivar tu acceso.
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void cerrarSesion()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Cerrar sesión</span>
            </button>
          </div>
        )}

        {/* Formulario de configuración inicial del primer administrador (solo si bootstrap === false) */}
        {authEstado === 'no_autenticado' && modoBootstrap && bootstrapCompletado === false && (
          <form onSubmit={handleSubmitBootstrap} className="mt-6 space-y-4" noValidate>
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-3.5 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200">
              <p className="flex items-center gap-1.5 font-semibold">
                <UserPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Configuración inicial — Primer administrador</span>
              </p>
              <p className="mt-1 leading-relaxed text-blue-800 dark:text-blue-300">
                Crea ahora tu usuario y contraseña de administrador. Una vez creado, este formulario
                se bloqueará y solo un administrador podrá dar de alta más cuentas.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
                {faltaProveedorEmail && (
                  <div className="mt-2.5 border-t border-red-200 pt-2.5 text-red-800 dark:border-red-900 dark:text-red-200">
                    <p className="font-semibold">Cómo activarlo en 10 segundos:</p>
                    <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                      <li>Abre Firebase Authentication Providers en el enlace inferior.</li>
                      <li>
                        Pulsa <strong>Añadir proveedor nuevo</strong> →{' '}
                        <strong>Correo electrónico/Contraseña</strong>.
                      </li>
                      <li>
                        Activa <strong>Habilitar</strong>, pulsa <strong>Guardar</strong> y vuelve
                        a pulsar el botón azul.
                      </li>
                    </ol>
                    <a
                      href={URL_CONSOLA_PROVIDERS}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-flex items-center gap-1 font-semibold underline"
                    >
                      <span>Abrir Firebase Authentication</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  </div>
                )}
              </div>
            )}

            <div>
              <label
                htmlFor="setup-usuario"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Usuario administrador *
              </label>
              <div className="relative mt-1">
                <UserIcon
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="setup-usuario"
                  type="text"
                  autoComplete="username"
                  autoFocus
                  value={usuario}
                  onChange={(e) => setUsuario(e.target.value)}
                  placeholder="ej. admin"
                  className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              {usuarioPreview && !usuario.includes('@') && (
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Identificador interno: <span className="font-mono">{usuarioPreview}</span>
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="setup-nombre"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Nombre visible *
              </label>
              <input
                id="setup-nombre"
                type="text"
                value={nombreAdmin}
                onChange={(e) => setNombreAdmin(e.target.value)}
                placeholder="ej. Administrador FotoCine"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="setup-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Contraseña (mínimo 6 caracteres) *
              </label>
              <div className="relative mt-1">
                <Lock
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="setup-password"
                  type={mostrarPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pr-10 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setMostrarPassword((prev) => !prev)}
                  aria-label={mostrarPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {mostrarPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={enviando}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <span>{enviando ? 'Creando administrador...' : 'Crear administrador y entrar'}</span>
            </button>

            <div className="border-t border-slate-100 pt-3 text-center dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setFaltaProveedorEmail(false);
                  setModoBootstrap(false);
                }}
                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                ¿Ya tienes cuenta en Firebase? Iniciar sesión
              </button>
            </div>
          </form>
        )}

        {/* Formulario estándar de inicio de sesión (solo Usuario y Contraseña) */}
        {authEstado === 'no_autenticado' && (!modoBootstrap || bootstrapCompletado !== false) && (
          <form onSubmit={handleSubmitLogin} className="mt-6 space-y-4" noValidate>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Iniciar sesión
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Introduce tus credenciales asignadas por el administrador.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
                {faltaProveedorEmail && (
                  <a
                    href={URL_CONSOLA_PROVIDERS}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1 font-semibold underline"
                  >
                    <span>Activar Email/Contraseña en Firebase Console</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </div>
            )}

            <div>
              <label
                htmlFor="login-usuario"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Usuario
              </label>
              <div className="relative mt-1">
                <UserIcon
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="login-usuario"
                  type="text"
                  autoComplete="username"
                  autoFocus
                  value={usuario}
                  onChange={(e) => setUsuario(e.target.value)}
                  placeholder="ej. admin o operador1"
                  className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
              {usuarioPreview && !usuario.includes('@') && (
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Identificador interno: <span className="font-mono">{usuarioPreview}</span>
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Contraseña
              </label>
              <div className="relative mt-1">
                <Lock
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="login-password"
                  type={mostrarPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pr-10 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
                <button
                  type="button"
                  onClick={() => setMostrarPassword((prev) => !prev)}
                  aria-label={mostrarPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {mostrarPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={enviando}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
            >
              {enviando ? 'Iniciando sesión...' : 'Entrar'}
            </button>

            {bootstrapCompletado === false ? (
              <div className="border-t border-slate-100 pt-3 text-center dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setFaltaProveedorEmail(false);
                    setModoBootstrap(true);
                  }}
                  className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  ¿Primera vez? Crear usuario administrador inicial
                </button>
              </div>
            ) : (
              <p className="border-t border-slate-100 pt-3 text-center text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Acceso restringido. No existe registro público; solo un administrador puede crear
                nuevos usuarios.
              </p>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
