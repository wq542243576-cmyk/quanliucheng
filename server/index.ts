import { createApp } from './app.js'

const service = await createApp()
const port = Number(process.env.PORT || 3690)
const server = service.app.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log('PanFlow listening on ' + port)
})
let stopping = false
function shutdown() {
  if (stopping) return
  stopping = true
  setTimeout(() => process.exit(1), 30000).unref()
  server.close(async () => {
    await service.close()
  })
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
