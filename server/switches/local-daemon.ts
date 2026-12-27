import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { pathToFileURL } from "node:url";
import type { ModelTarget } from "../../shared/model-switch";

/**
 * Paseo's plugin API can send to a conversation but not change its model or provider. Paseo's own client can, so it is
 * loaded from the running Paseo installation and connected to the daemon this plugin runs in. Nothing of it ships with
 * the plugin.
 */
export interface ModelMover {
  /** Moves the conversation to another provider and starts its first turn there with `text`. */
  switchProvider(agentId: string, target: ModelTarget, text: string): Promise<void>;
  /** Changes the model within the provider the conversation is on. It sends nothing. */
  changeModel(agentId: string, target: ModelTarget): Promise<void>;
}

interface HostClient {
  connect(): Promise<void>;
  close(): Promise<void>;
  switchAgentProvider(agentId: string, options: {
    provider: string; model: string; modeId: string | null; thinkingOptionId: string | null; text: string; messageId: string;
  }): Promise<unknown>;
  applyAgentConfig(agentId: string, config: { modelId: string; modeId?: string; thinkingOptionId?: string | null }, options: { expectedProvider: string }): Promise<unknown>;
}

const CONNECT_TIMEOUT_MS = 10_000;

function hostModule(name: string) {
  const entry = process.argv[1];
  if (!entry) throw new Error("Paseo's own modules are not available");
  // The path is computed on purpose: a literal import would be resolved from the plugin, which does not have it.
  return import(pathToFileURL(createRequire(entry).resolve(name)).href);
}

function socketPathOf(address: string): string | undefined {
  for (const scheme of ["unix://", "pipe://"]) if (address.startsWith(scheme)) return address.slice(scheme.length);
  return address.startsWith("/") || address.startsWith("\\\\.\\pipe\\") ? address : undefined;
}

async function connectHost(): Promise<HostClient> {
  const [client, control, ws] = await Promise.all([
    hostModule("@getpaseo/client/internal/daemon-client"),
    hostModule("@getpaseo/server/daemon-control"),
    hostModule("ws"),
  ]);
  const home: string = process.env.PASEO_HOME || control.resolvePaseoHome(process.env);
  const instance = await control.readDaemonInstance(home);
  const address: string | undefined = instance?.ownerEndpoint?.trim() || instance?.listen?.trim();
  if (!address) throw new Error("the address of the Paseo daemon is not known");
  const socketPath = socketPathOf(address);
  const WebSocket = ws.default ?? ws.WebSocket;
  const host: HostClient = new client.DaemonClient({
    url: socketPath ? "ws://localhost/ws" : `ws://${address}/ws`,
    clientId: `cid_usage_auto_resume_${randomUUID()}`,
    clientType: "cli",
    ...(!socketPath && typeof control.readLocalCredentialForTarget === "function"
      ? { localCredential: () => control.readLocalCredentialForTarget(home, address) ?? undefined }
      : {}),
    connectTimeoutMs: CONNECT_TIMEOUT_MS,
    reconnect: { enabled: false },
    webSocketFactory: (url: string, config?: { headers?: Record<string, string>; protocols?: string[] }) =>
      new WebSocket(url, config?.protocols, {
        headers: config?.headers,
        ...(socketPath ? { createConnection: () => connect(socketPath) } : {}),
      }),
  });
  try {
    await host.connect();
    return host;
  } catch (error) {
    await host.close().catch(() => undefined);
    throw error;
  }
}

/** A switch happens a few times a day, so each one opens its own connection and closes it. */
export function createModelMover(open: () => Promise<HostClient> = connectHost): ModelMover {
  const using = async (work: (host: HostClient) => Promise<unknown>): Promise<void> => {
    const host = await open();
    try { await work(host); } finally { await host.close().catch(() => undefined); }
  };
  return {
    switchProvider: (agentId, { provider, model, modeId, thinkingOptionId }, text) => using((host) =>
      host.switchAgentProvider(agentId, { provider, model, modeId, thinkingOptionId, text, messageId: randomUUID() })),
    changeModel: (agentId, { provider, model, modeId, thinkingOptionId }) => using((host) =>
      host.applyAgentConfig(agentId, {
        modelId: model,
        ...(modeId ? { modeId } : {}),
        ...(thinkingOptionId ? { thinkingOptionId } : {}),
      }, { expectedProvider: provider })),
  };
}
