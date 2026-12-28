// The Glass Studio MCP server. An agent client starts it and talks to it
// over stdin and stdout, so nothing but protocol messages may go to stdout.
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { config } from './paths.ts';
import { Session } from './session.ts';
import { registerTools } from './tools.ts';
import type { Studio } from './tools.ts';

const cfg = config();
const session = new Session(cfg);

const studio: Studio = {
  staleNote: () => session.staleNote(),
  async call(method, ...args) {
    // A long loop at high quality can take minutes; a still should not.
    const limit = method === 'renderVideo' ? 900_000 : 300_000;
    const reply = await session.run((page) =>
      page.evaluate(
        async ([name, list]) => {
          // Errors are sent back as plain text so the agent sees the app's own message, not a stack.
          try {
            const api = (window as unknown as { glassStudio: Record<string, (...a: unknown[]) => unknown> }).glassStudio;
            return { value: await api[name](...list) };
          } catch (e) {
            return { error: e instanceof Error ? e.message : String(e) };
          }
        },
        [method, args] as [string, unknown[]],
      ),
      limit,
    );
    if ('error' in reply) throw new Error(reply.error);
    return reply.value;
  },
};

const server = new McpServer({ name: 'glass-studio', title: 'Glass Studio', version: '1.0.0' });
registerTools(server, { cfg, studio });

// When the client goes away, the browser must go with it.
let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  // Never wait on a stuck browser: leave after a moment regardless.
  setTimeout(() => process.exit(0), 3000).unref();
  await session.close().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
process.on('SIGHUP', () => void shutdown());
process.stdin.on('end', () => void shutdown());
process.stdin.on('close', () => void shutdown());

const transport = new StdioServerTransport();
transport.onclose = () => void shutdown();
await server.connect(transport);
