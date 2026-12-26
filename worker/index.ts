import handler from "vinext/server/fetch-handler";
import { runWithConnectorBinding } from "../lib/connector-context";
import { withAgentSession } from "../lib/agent-gate";
import { checkPosts, collectFigures } from "../lib/instagram-sync";
import type { ConnectorBinding } from "../lib/connector-contract.mjs";

const worker = {
  async fetch(incoming: Request, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
    const gated = await withAgentSession(incoming, env as unknown as Record<string, string | undefined>);
    if (gated instanceof Response) return gated;
    const request = gated;
    let binding = ctx.props?.CONNECTORS;
    // Local preview emulates the same request-scoped capability. This branch and
    // the auxiliary service binding are absent from production builds.
    if (import.meta.env.DEV && !binding && env.CONNECTORS) {
      const preview = env.CONNECTORS;
      const expiresAt = Date.now() + 60_000;
      binding = {
        async getContext() {
          if (Date.now() >= expiresAt) return { status: "request_context_expired" };
          return preview.getContext?.() ?? { status: "binding_unavailable" };
        },
        async invoke(connectorId, actionName, args) {
          if (Date.now() >= expiresAt) {
            return { status: "request_context_expired", message: "This request has expired. Please try again." };
          }
          return preview.invoke(connectorId, actionName, args);
        },
      };
    }
    return runWithConnectorBinding(binding, () => handler.fetch(request, env, ctx));
  },

  /** Cloudflare cron (vite.config.ts): every hour first the posts and the calendar, half an hour later the figures. */
  async scheduled(event: { scheduledTime: number }) {
    await (new Date(event.scheduledTime).getUTCMinutes() < 30 ? checkPosts() : collectFigures());
  },
};

export default worker;
