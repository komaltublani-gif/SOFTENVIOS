import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  User,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  OperationType,
  auth,
  db,
  esUsuarioValido,
  handleFirestoreError,
  normalizarNombreUsuario,
  usuarioAEmailFicticio,
} from '../firebase';
import { UserProfile } from '../types/pedido';

export type AuthEstado =
  | 'cargando'
  | 'no_autenticado'
  | 'sin_perfil'
  | 'desactivado'
  | 'autenticado';

export class AuthProviderNotAllowedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthProviderNotAllowedError';
  }
}

interface AuthContextValue {
  firebaseUser: User | null;
  userProfile: UserProfile | null;
  authEstado: AuthEstado;
  bootstrapCompletado: boolean | null;
  iniciarSesion: (usuario: string, password: string) => Promise<void>;
  crearPrimerAdministrador: (
    usuario: string,
    nombre: string,
    password: string
  ) => Promise<void>;
  completarPerfilPrimerAdmin: (nombre: string) => Promise<void>;
  cerrarSesion: () => Promise<void>;
  recargarPerfil: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function extraerCodigoAuth(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : '';
}

function traducirErrorAuth(error: unknown): Error {
  const codigo = extraerCodigoAuth(error);

  switch (codigo) {
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return new Error('Usuario o contraseña incorrectos.');
    case 'auth/email-already-in-use':
      return new Error(
        'Ese nombre de usuario ya existe en Firebase Authentication. Prueba a iniciar sesión con él.'
      );
    case 'auth/weak-password':
      return new Error('La contraseña debe tener al menos 6 caracteres.');
    case 'auth/invalid-email':
      return new Error('El nombre de usuario contiene caracteres no válidos.');
    case 'auth/user-disabled':
      return new Error('Esta cuenta ha sido deshabilitada en Firebase Authentication.');
    case 'auth/operation-not-allowed':
      return new AuthProviderNotAllowedError(
        'El método Email/Contraseña todavía no está activado en Firebase Console.'
      );
    case 'auth/too-many-requests':
      return new Error(
        'Demasiados intentos fallidos. Espera unos minutos antes de volver a intentarlo.'
      );
    case 'auth/network-request-failed':
      return new Error('Error de red al conectar con Firebase Authentication.');
    default:
      return new Error('No se pudo completar la operación. Revisa los datos e inténtalo de nuevo.');
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authEstado, setAuthEstado] = useState<AuthEstado>('cargando');
  const [bootstrapCompletado, setBootstrapCompletado] = useState<boolean | null>(null);
  const [errorFatalFirestore, setErrorFatalFirestore] = useState<Error | null>(null);

  const comprobarBootstrap = useCallback(async (): Promise<boolean> => {
    const ruta = 'config/bootstrap';
    try {
      const snap = await getDoc(doc(db, 'config', 'bootstrap'));
      const existe = snap.exists();
      setBootstrapCompletado(existe);
      return existe;
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.GET, ruta);
      } catch (wrapped) {
        setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
      return true;
    }
  }, []);

  const cargarPerfilUsuario = useCallback(async (user: User) => {
    const ruta = `users/${user.uid}`;
    try {
      const snap = await getDoc(doc(db, 'users', user.uid));
      if (!snap.exists()) {
        setUserProfile(null);
        setAuthEstado('sin_perfil');
        return;
      }

      const perfil = snap.data() as UserProfile;
      setUserProfile(perfil);
      setBootstrapCompletado(true);
      if (perfil.activo !== true) {
        setAuthEstado('desactivado');
      } else {
        setAuthEstado('autenticado');
      }
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.GET, ruta);
      } catch (wrapped) {
        setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  }, []);

  useEffect(() => {
    void comprobarBootstrap();

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      if (!user) {
        setUserProfile(null);
        setAuthEstado('no_autenticado');
        return;
      }
      setAuthEstado('cargando');
      void cargarPerfilUsuario(user);
    });

    return () => unsubscribe();
  }, [cargarPerfilUsuario, comprobarBootstrap]);

  const iniciarSesion = useCallback(async (usuario: string, password: string) => {
    const usuarioLimpio = usuario.trim();
    if (!usuarioLimpio) {
      throw new Error('Introduce tu nombre de usuario.');
    }
    if (!usuarioLimpio.includes('@') && !esUsuarioValido(usuarioLimpio)) {
      throw new Error(
        'El usuario solo puede contener letras, números, puntos, guiones o guiones bajos.'
      );
    }
    if (!password) {
      throw new Error('Introduce tu contraseña.');
    }

    const emailFicticio = usuarioAEmailFicticio(usuarioLimpio);
    try {
      await signInWithEmailAndPassword(auth, emailFicticio, password);
    } catch (error) {
      throw traducirErrorAuth(error);
    }
  }, []);

  const crearPrimerAdministrador = useCallback(
    async (usuario: string, nombre: string, password: string) => {
      const usuarioNorm = normalizarNombreUsuario(usuario);
      const nombreLimpio = nombre.trim();

      if (!esUsuarioValido(usuarioNorm)) {
        throw new Error(
          'El usuario debe tener entre 2 y 64 caracteres (letras, números, punto, guion o guion bajo).'
        );
      }
      if (!nombreLimpio) {
        throw new Error('Introduce un nombre visible para el administrador.');
      }
      if (password.length < 6) {
        throw new Error('La contraseña debe tener al menos 6 caracteres.');
      }

      const emailFicticio = usuarioAEmailFicticio(usuarioNorm);
      let uid = '';
      try {
        const cred = await createUserWithEmailAndPassword(auth, emailFicticio, password);
        uid = cred.user.uid;
      } catch (error) {
        throw traducirErrorAuth(error);
      }

      const perfil: UserProfile = {
        uid,
        usuario: usuarioNorm,
        email: emailFicticio,
        nombre: nombreLimpio,
        rol: 'admin',
        activo: true,
      };

      const ruta = `users/${uid}`;
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'users', uid), {
          ...perfil,
          creadoEn: serverTimestamp(),
          actualizadoEn: serverTimestamp(),
        });
        batch.set(doc(db, 'config', 'bootstrap'), {
          inicializado: true,
          creadoEn: serverTimestamp(),
        });
        await batch.commit();
        setBootstrapCompletado(true);
        setUserProfile(perfil);
        setAuthEstado('autenticado');
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.WRITE, ruta);
        } catch (wrapped) {
          setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          throw wrapped;
        }
      }
    },
    []
  );

  const completarPerfilPrimerAdmin = useCallback(async (nombre: string) => {
    const user = auth.currentUser;
    if (!user) return;

    const baseUsuario = (user.email || 'admin').split('@')[0] || 'admin';
    const usuarioNorm = normalizarNombreUsuario(baseUsuario).replace(/[^a-z0-9._-]/g, '') || 'admin';
    const nombreLimpio = nombre.trim() || 'Administrador';

    const perfil: UserProfile = {
      uid: user.uid,
      usuario: usuarioNorm,
      email: user.email || usuarioAEmailFicticio(usuarioNorm),
      nombre: nombreLimpio,
      rol: 'admin',
      activo: true,
    };

    const ruta = `users/${user.uid}`;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'users', user.uid), {
        ...perfil,
        creadoEn: serverTimestamp(),
        actualizadoEn: serverTimestamp(),
      });
      batch.set(doc(db, 'config', 'bootstrap'), {
        inicializado: true,
        creadoEn: serverTimestamp(),
      });
      await batch.commit();
      setBootstrapCompletado(true);
      setUserProfile(perfil);
      setAuthEstado('autenticado');
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.WRITE, ruta);
      } catch (wrapped) {
        setErrorFatalFirestore(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        throw wrapped;
      }
    }
  }, []);

  const cerrarSesion = useCallback(async () => {
    await signOut(auth);
    setUserProfile(null);
    setAuthEstado('no_autenticado');
    void comprobarBootstrap();
  }, [comprobarBootstrap]);

  const recargarPerfil = useCallback(async () => {
    await comprobarBootstrap();
    if (!auth.currentUser) return;
    setAuthEstado('cargando');
    await cargarPerfilUsuario(auth.currentUser);
  }, [cargarPerfilUsuario, comprobarBootstrap]);

  // Propagar errores críticos de permisos a ErrorBoundary durante el renderizado
  if (errorFatalFirestore) {
    throw errorFatalFirestore;
  }

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        userProfile,
        authEstado,
        bootstrapCompletado,
        iniciarSesion,
        crearPrimerAdministrador,
        completarPerfilPrimerAdmin,
        cerrarSesion,
        recargarPerfil,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth debe usarse dentro de un AuthProvider');
  }
  return ctx;
}
