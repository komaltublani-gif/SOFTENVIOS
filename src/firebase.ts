import { deleteApp, initializeApp } from 'firebase/app';
import { createUserWithEmailAndPassword, getAuth, signOut } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

// Inicialización de Firebase con el ID de base de datos provisionado
const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

/**
 * Comprueba la conectividad inicial con Firestore al arrancar la aplicación.
 */
async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Por favor, revisa tu configuración de Firebase (cliente sin conexión).');
    }
  }
}
void testConnection();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

/**
 * Registra y lanza un error estructurado con contexto de autenticación y ruta Firestore.
 */
export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export const DOMINIO_EMAIL_INTERNO = 'envios.local';

/**
 * Normaliza el nombre de usuario y lo convierte en el email ficticio interno (usuario@envios.local).
 */
export function normalizarNombreUsuario(usuario: string): string {
  return usuario.trim().toLowerCase();
}

export function esUsuarioValido(usuario: string): boolean {
  return /^[a-zA-Z0-9._-]{2,64}$/.test(usuario.trim());
}

export function usuarioAEmailFicticio(usuario: string): string {
  const limpio = normalizarNombreUsuario(usuario);
  if (limpio.includes('@')) {
    return limpio;
  }
  return `${limpio}@${DOMINIO_EMAIL_INTERNO}`;
}

/**
 * Crea un usuario en Firebase Auth usando una instancia secundaria temporal
 * para no cerrar la sesión del administrador actual.
 */
export async function crearCuentaAuthDesdeAdmin(
  emailFicticio: string,
  password: string
): Promise<string> {
  const appSecundariaNombre = `admin-user-creator-${Date.now()}`;
  const secApp = initializeApp(firebaseConfig, appSecundariaNombre);
  const secAuth = getAuth(secApp);

  try {
    const cred = await createUserWithEmailAndPassword(secAuth, emailFicticio, password);
    return cred.user.uid;
  } finally {
    try {
      await signOut(secAuth);
    } catch {
      // Ignorar si la sesión secundaria ya no existe
    }
    await deleteApp(secApp);
  }
}
