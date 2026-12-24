/**
 * Typed request/response over runtime messaging. Generic over the method map so
 * this module stays low-level; the tracker's map lives in src/service/contract/tracker-rpc.ts.
 *
 * Envelope: request `{ rpc: method, params }`, response
 * `{ ok: true, value } | { ok: false, error: TrackerErrorInfo }`.
 */
import { browser } from "wxt/browser";
import {
  GENERIC_ERROR_MESSAGE,
  TrackerError,
  toErrorInfo,
  type TrackerErrorInfo,
} from "@/errors";

/** A method map: each method names its params and result types. */
export type RpcSpec<M> = {
  [K in keyof M]: { params: unknown; result: unknown };
};

export interface RpcRequest<K extends string = string> {
  rpc: K;
  params?: unknown;
}

export type RpcResponse<T = unknown> =
  { ok: true; value: T } | { ok: false; error: TrackerErrorInfo };

/** Where a request came from: an extension page, or a content script (an untrusted page context). */
export type Caller = "page" | "content";

export interface RpcContext {
  caller: Caller;
  /** The calling document, to see whether it is still there when a slow call fails. */
  documentId?: string;
}

export type RpcHandlers<M extends RpcSpec<M>> = {
  [K in keyof M]: (
    params: M[K]["params"],
    ctx: RpcContext,
  ) => Promise<M[K]["result"]>;
};

export interface RpcOptions<M extends RpcSpec<M>> {
  /** Who may call each method. */
  callers: Record<keyof M, readonly Caller[]>;
  /** Throws TrackerError("BadRequest") on malformed params; runs before the handler. */
  validate: { [K in keyof M]: (params: unknown) => M[K]["params"] };
}

/** Fixed by the browser, not by the message: another extension id is refused; our own pages are "page". */
function callerOf(sender: { id?: string; url?: string }): Caller {
  if (sender.id !== browser.runtime.id)
    throw new TrackerError("BadRequest", "Not allowed");
  return sender.url?.startsWith(browser.runtime.getURL("")) === true
    ? "page"
    : "content";
}

export function isRpcRequest(message: unknown): message is RpcRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    typeof (message as { rpc?: unknown }).rpc === "string"
  );
}

export function createRpc<M extends RpcSpec<M>>() {
  async function callRpc<K extends keyof M & string>(
    method: K,
    params: M[K]["params"],
  ): Promise<M[K]["result"]> {
    const request: RpcRequest<K> = { rpc: method, params };
    const response = (await browser.runtime.sendMessage(request)) as
      RpcResponse<M[K]["result"]> | undefined;
    if (!response || typeof response !== "object" || !("ok" in response)) {
      throw new TrackerError("Unknown", `No response to ${method}`);
    }
    if (response.ok) return response.value;
    const { code, message, current } = response.error;
    throw new TrackerError(code, message, current);
  }

  /** Answers RPC requests; returns false for any other message so other listeners can answer it. */
  function registerRpc(handlers: RpcHandlers<M>, opts: RpcOptions<M>): void {
    const table = handlers as Record<
      string,
      ((params: unknown, ctx: RpcContext) => Promise<unknown>) | undefined
    >;
    const callers = opts.callers as Record<
      string,
      readonly Caller[] | undefined
    >;
    const validate = opts.validate as Record<
      string,
      ((params: unknown) => unknown) | undefined
    >;
    browser.runtime.onMessage.addListener(
      (
        message: unknown,
        sender: { id?: string; url?: string; documentId?: string },
        sendResponse: (r: RpcResponse) => void,
      ) => {
        if (!isRpcRequest(message)) return false;
        const method = message.rpc;
        void (async () => {
          let caller: Caller | undefined;
          try {
            caller = callerOf(sender);
            const handler = Object.hasOwn(table, method)
              ? table[method]
              : undefined;
            if (!handler)
              throw new TrackerError(
                "Unknown",
                `Unknown RPC method: ${method}`,
              );
            if (!callers[method]?.includes(caller))
              throw new TrackerError("BadRequest", "Not allowed");
            const check = validate[method];
            // Fail closed: a method without a validator is never run.
            if (!check) throw new TrackerError("BadRequest", "Invalid request");
            const params = check(message.params);
            const ctx: RpcContext = { caller };
            if (sender.documentId !== undefined)
              ctx.documentId = sender.documentId;
            sendResponse({ ok: true, value: await handler(params, ctx) });
          } catch (e) {
            // Raw fetch or Google error text (also in an Unknown TrackerError) must not reach a web page.
            sendResponse({
              ok: false,
              error:
                caller === "content" &&
                (!(e instanceof TrackerError) || e.code === "Unknown")
                  ? { code: "Unknown", message: GENERIC_ERROR_MESSAGE }
                  : toErrorInfo(e),
            });
          }
        })();
        return true;
      },
    );
  }

  return { callRpc, registerRpc };
}
