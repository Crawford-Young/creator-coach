import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net'

/**
 * A local address that can go down and come back on the same port: a relay to a
 * real MongoDB. Starts down, so connecting is refused until `up()`.
 */
export class SwitchableServer {
  readonly #sockets = new Set<Socket>()
  #server: Server | undefined
  port = 0

  constructor(private readonly targetPort: number) {}

  async reserve(): Promise<this> {
    await this.up()
    await this.down()
    return this
  }

  async up(): Promise<void> {
    const server = createServer((socket) => {
      const target = connect(this.targetPort, '127.0.0.1')
      for (const end of [socket, target]) {
        this.#sockets.add(end)
        end.on('error', () => {})
        end.on('close', () => {
          socket.destroy()
          target.destroy()
        })
      }
      socket.pipe(target).pipe(socket)
    })
    await new Promise<void>((resolve) => server.listen(this.port, '127.0.0.1', resolve))
    this.port = (server.address() as AddressInfo).port
    this.#server = server
  }

  async down(): Promise<void> {
    const closed = new Promise((resolve) => this.#server?.close(resolve) ?? resolve(undefined))
    for (const socket of this.#sockets) socket.destroy()
    this.#sockets.clear()
    this.#server = undefined
    await closed
  }
}
