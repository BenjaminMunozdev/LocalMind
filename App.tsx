/**
 * LocalMind
 * @format
 */

import {useCallback, useEffect, useRef, useState} from 'react';
import {BackHandler, View, StyleSheet} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {useLlamaModel} from './src/hooks/useLlamaModel';
import Catalog from './src/screens/Catalog';
import Download from './src/screens/Download';
import ChessScreen from './src/screens/Chess';
import Conversation from './src/screens/Conversation';
import History from './src/screens/History';
import Log from './src/screens/Log';
import Memory from './src/screens/Memory';
import Dialog from './src/components/Dialog';
import SideDrawer from './src/components/SideDrawer';
import Models from './src/screens/Models';
import Provider from './src/screens/Provider';
import Settings from './src/screens/Settings';
import {ThemeProvider, useStyles} from './src/components/ThemeProvider';
import {AppearanceProvider} from './src/hooks/useAppearance';
import {useLanguage} from './src/lib/i18n';
import {subscribeShare} from './src/lib/share';
import {loadShareToNew} from './src/lib/storage';
import type {Theme} from './src/theme';

export type Screen =
  | 'conversation'
  | 'models'
  | 'catalog'
  | 'download'
  | 'settings'
  | 'provider'
  | 'log'
  | 'memory'
  | 'chess';

/**
 * Navegación propia: pocos destinos, todos hermanos, sin anidamiento ni
 * enlaces profundos. Un estado y el botón atrás de Android
 * bastan, y así no entra ninguna dependencia nativa nueva.
 *
 * El hook de llama.rn vive aquí, no en las pantallas: instanciarlo dos veces
 * abriría dos contextos nativos sobre el mismo .gguf.
 *
 * La conversación no se desmonta al ir a otra pantalla: se oculta. El turno
 * en curso es suyo (el texto que va llegando, y el `then` que lo cierra), y
 * desmontarla a mitad de respuesta la perdía: al volver del selector de
 * modelos solo quedaba la pregunta.
 */
function Shell() {
  const s = useStyles(makeStyles);
  const llm = useLlamaModel();
  // Vuelve a dibujar todas las pantallas al cambiar de idioma, sin desmontarlas.
  useLanguage();
  const [screen, setScreen] = useState<Screen>('conversation');
  /** Proveedor que se edita; null es uno nuevo. */
  const [providerId, setProviderId] = useState<string | null>(null);
  /** Proveedor cuya lista completa de modelos se está viendo. */
  const [catalogId, setCatalogId] = useState<string | null>(null);
  /** Acomodando las decoraciones en el chat: al terminar se vuelve a Ajustes. */
  const [arranging, setArranging] = useState(false);
  /** El historial lateral, abierto sobre la conversación. */
  const [historyOpen, setHistoryOpen] = useState(false);
  const closeHistory = useCallback(() => setHistoryOpen(false), []);
  // Cada vez que el historial asoma, relee la lista: el panel no se desmonta.
  const [historyReveal, setHistoryReveal] = useState(0);
  const revealHistory = useCallback(() => setHistoryReveal(n => n + 1), []);
  const startArrange = useCallback(() => {
    setArranging(true);
    setScreen('conversation');
  }, []);
  const endArrange = useCallback(() => {
    setArranging(false);
    setScreen('settings');
  }, []);

  /**
   * Texto compartido desde otra app: va al cuadro de la conversación, la
   * abierta o una nueva según el ajuste. `n` cambia con cada uno, para que
   * el mismo texto compartido dos veces vuelva a llegar.
   */
  const [shared, setShared] = useState<{text: string; n: number} | null>(null);
  const llmRef = useRef(llm);
  llmRef.current = llm;
  useEffect(
    () =>
      subscribeShare(text => {
        const model = llmRef.current;
        setHistoryOpen(false);
        setArranging(false);
        setScreen('conversation');
        // Con una respuesta en curso no se abre otra: queda en la abierta.
        if (loadShareToNew() && model.hasConversation() && model.status !== 'generating') {
          model.newConversation();
        }
        setShared(prev => ({text, n: (prev?.n ?? 0) + 1}));
      }),
    [],
  );

  const goBack = useCallback(() => setScreen('conversation'), []);
  // Ajustes solo se alcanza desde el historial, así que atrás vuelve allí.
  const leaveSettings = useCallback(() => setScreen('conversation'), []);
  // Un proveedor, el registro y la memoria, solo desde Ajustes.
  const leaveProvider = useCallback(() => setScreen('settings'), []);
  const openLog = useCallback(() => setScreen('log'), []);
  const openMemory = useCallback(() => setScreen('memory'), []);
  const openProvider = useCallback((id: string | null) => {
    setProviderId(id);
    setScreen('provider');
  }, []);
  // El catálogo sale del selector y vuelve a él; elegir un modelo, al chat.
  const openCatalog = useCallback((id: string) => {
    setCatalogId(id);
    setScreen('catalog');
  }, []);
  const leaveCatalog = useCallback(() => setScreen('models'), []);
  // Hugging Face también sale del selector y vuelve a él.
  const openDownload = useCallback(() => setScreen('download'), []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen === 'conversation') {
        if (historyOpen) {
          closeHistory();
          return true;
        }
        if (arranging) {
          endArrange(); // Atrás cancela lo acomodado.
          return true;
        }
        return false; // Que el sistema cierre la app.
      }
      if (screen === 'settings') {
        leaveSettings();
        return true;
      }
      if (screen === 'provider' || screen === 'log' || screen === 'memory') {
        leaveProvider();
        return true;
      }
      if (screen === 'catalog' || screen === 'download') {
        leaveCatalog();
        return true;
      }
      goBack();
      return true;
    });
    return () => sub.remove();
  }, [
    screen,
    arranging,
    historyOpen,
    closeHistory,
    endArrange,
    goBack,
    leaveSettings,
    leaveProvider,
    leaveCatalog,
  ]);

  return (
    <View style={s.root}>
      <View style={screen === 'conversation' ? s.root : s.hidden}>
        <SideDrawer
          open={historyOpen}
          onOpenChange={setHistoryOpen}
          enabled={screen === 'conversation' && !arranging}
          onReveal={revealHistory}
          panel={<History llm={llm} onClose={closeHistory} reveal={historyReveal} />}>
          <Conversation
            llm={llm}
            onOpenModels={() => setScreen('models')}
            onOpenHistory={() => setHistoryOpen(true)}
            onOpenSettings={() => setScreen('settings')}
            onOpenChess={() => setScreen('chess')}
            shared={shared}
            arranging={arranging && screen === 'conversation'}
            onArrangeClose={endArrange}
          />
        </SideDrawer>
      </View>
      {screen === 'chess' && <ChessScreen llm={llm} onClose={goBack} />}
      {screen === 'models' && (
        <Models
          llm={llm}
          onClose={goBack}
          onOpenCatalog={openCatalog}
          onOpenDownload={openDownload}
        />
      )}
      {screen === 'catalog' && catalogId !== null && (
        <Catalog
          key={catalogId}
          llm={llm}
          providerId={catalogId}
          onClose={leaveCatalog}
          onPicked={goBack}
        />
      )}
      {screen === 'download' && <Download onClose={leaveCatalog} />}
      {screen === 'settings' && (
        <Settings
          llm={llm}
          onClose={leaveSettings}
          onOpenProvider={openProvider}
          onArrangeDecor={startArrange}
          onOpenLog={openLog}
          onOpenMemory={openMemory}
        />
      )}
      {screen === 'log' && <Log onClose={leaveProvider} />}
      {screen === 'memory' && <Memory onClose={leaveProvider} />}
      {screen === 'provider' && (
        // La key fuerza un formulario limpio al pasar de un proveedor a otro.
        <Provider
          key={providerId ?? 'nuevo'}
          providerId={providerId}
          onClose={leaveProvider}
        />
      )}
    </View>
  );
}

function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppearanceProvider>
          <Shell />
          <Dialog />
        </AppearanceProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    root: {flex: 1, backgroundColor: t.bg.app},
    hidden: {display: 'none'},
  });

export default App;
