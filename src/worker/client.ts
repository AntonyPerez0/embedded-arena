// The page's side of the worker. It is the only place that opens one, so it is the one place that every compile and run goes through.
import { requireAgreement } from "../state/agreement.ts";
import type { Event, Request } from "./protocol.ts";

/** What compiles or runs the learner's program, or judges a bench. */
export type Start = Extract<Request, { type: "run" | "check" | "export" }>;

export type BenchWorker = {
  send: (request: Exclude<Request, Start>) => void;
  /** Asks for the terms before a program is compiled for the first time. `onStart` is called when it really starts: after a no, nothing has happened. */
  start: (request: Start, onStart: () => void) => Promise<void>;
  close: () => void;
};

export function openWorker(onEvent: (event: Event) => void): BenchWorker {
  const worker = new Worker(new URL("./bench.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<Event>) => onEvent(data);
  return {
    send: (request) => worker.postMessage(request),
    start: async (request, onStart) => {
      // A bench without a program is only wired and measured.
      if (request.code !== undefined && !(await requireAgreement())) return;
      onStart();
      worker.postMessage(request);
    },
    close: () => worker.terminate(),
  };
}
