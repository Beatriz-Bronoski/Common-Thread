import { DemoPanel } from './components/DemoPanel'
import { ClientStage } from './screens/ClientStage'
import { HostStage } from './screens/HostStage'
import { Landing } from './screens/Landing'
import { Loading } from './screens/Loading'
import { Summary } from './screens/Summary'
import { useApp } from './state/app'

export default function App() {
  const { screen, loadingText, me, meeting, actions, service } = useApp()
  const DEMO = service.capabilities.auth === 'demo' && import.meta.env.VITE_DEMO !== 'false'
  const live = meeting.phase === 'live'
  return (
    <>
      {screen === 'landing' && <Landing demo={DEMO} />}
      {screen === 'loading' && <Loading text={loadingText} />}
      {screen === 'stage' && (me?.role === 'host' ? <HostStage /> : <ClientStage />)}
      {screen === 'summary' && <Summary />}
      {DEMO && <DemoPanel service={service} live={live && screen === 'stage'} lobby={meeting.phase === 'lobby' && screen === 'stage'} onRestart={actions.restart} onEnd={() => void actions.end()} />}
    </>
  )
}
