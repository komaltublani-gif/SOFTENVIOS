import React from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LayoutWorkspace } from './components/LayoutWorkspace';
import { Toasts } from './components/Toasts';
import { AuthProvider, useAuth } from './context/AuthContext';
import { PedidosProvider, usePedidos } from './context/PedidosContext';
import { ConfiguracionTicketView } from './views/ConfiguracionTicketView';
import { DashboardView } from './views/DashboardView';
import { DetallePedidoView } from './views/DetallePedidoView';
import { EntregadosPersonaView } from './views/EntregadosPersonaView';
import { EnviosView } from './views/EnviosView';
import { ExportarView } from './views/ExportarView';
import { ImportarView } from './views/ImportarView';
import { ListadoPedidosView } from './views/ListadoPedidosView';
import { LoginView } from './views/LoginView';
import { PanelNacexView } from './views/PanelNacexView';
import { PanelPersonaEnvioView } from './views/PanelPersonaEnvioView';
import { UsuariosView } from './views/UsuariosView';

const RouterVistas: React.FC = () => {
  const { vista } = usePedidos();
  const { userProfile } = useAuth();

  switch (vista) {
    case 'dashboard':
      return <DashboardView />;
    case 'envios':
      return <EnviosView />;
    case 'pedidos':
      return <ListadoPedidosView />;
    case 'detalle':
      return <DetallePedidoView esNuevo={false} />;
    case 'nuevo':
      return <DetallePedidoView esNuevo={true} />;
    case 'importar':
      return <ImportarView />;
    case 'exportar':
      return <ExportarView />;
    case 'usuarios':
      return <UsuariosView />;
    case 'config_ticket':
      return userProfile?.rol === 'admin' ? <ConfiguracionTicketView /> : <DashboardView />;
    case 'nacex':
      return userProfile?.rol === 'admin' || userProfile?.rol === 'nacex' ? (
        <PanelNacexView />
      ) : (
        <DashboardView />
      );
    case 'persona_envio':
      return <PanelPersonaEnvioView />;
    case 'persona_entregados':
      return <EntregadosPersonaView />;
    default:
      return <DashboardView />;
  }
};

const ContenidoAutenticado: React.FC = () => {
  const { authEstado, userProfile } = useAuth();
  const { vista } = usePedidos();

  if (authEstado !== 'autenticado') {
    return (
      <>
        <LoginView />
        <Toasts />
      </>
    );
  }

  if (userProfile?.rol === 'nacex') {
    return (
      <>
        <PanelNacexView />
        <Toasts />
      </>
    );
  }

  if (userProfile?.rol === 'persona_envio') {
    return (
      <>
        {vista === 'persona_entregados' ? (
          <EntregadosPersonaView />
        ) : (
          <PanelPersonaEnvioView />
        )}
        <Toasts />
      </>
    );
  }

  return (
    <LayoutWorkspace>
      <RouterVistas />
    </LayoutWorkspace>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <PedidosProvider>
          <ContenidoAutenticado />
        </PedidosProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
