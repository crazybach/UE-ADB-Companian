import MainLayout from '../layout/MainLayout'
import { useLogStream } from '../../hooks/use-log-stream'
import { useConfig } from '../../hooks/use-config'
import { useConfigSync } from '../../hooks/use-config-sync'
import { useConnectionMonitor } from '../../hooks/use-connection-monitor'

export default function MainScreen() {
  useLogStream()
  useConfig()
  useConfigSync()
  useConnectionMonitor()

  return <MainLayout />
}
