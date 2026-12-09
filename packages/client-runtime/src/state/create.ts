/**
 * Creating a server entity from user input, in two steps: the create request, then whatever must
 * follow it (select it, send its first message). The `clientRequestId` is fixed per draft, so a
 * retry after an ambiguous failure can be deduped, and a retry after the entity exists only redoes
 * the follow-up. Every state keeps the input, so a failure never loses what the user typed.
 */
export type Create<I, R> =
  | { readonly kind: "draft"; readonly input: I; readonly clientRequestId: string }
  | { readonly kind: "pending"; readonly input: I; readonly clientRequestId: string }
  | {
      readonly kind: "finishing";
      readonly input: I;
      readonly clientRequestId: string;
      readonly result: R;
    }
  | {
      readonly kind: "confirmed";
      readonly input: I;
      readonly clientRequestId: string;
      readonly result: R;
    }
  | {
      readonly kind: "rejected";
      readonly input: I;
      readonly clientRequestId: string;
      readonly error: string;
    }
  | {
      readonly kind: "createdButFailed";
      readonly input: I;
      readonly clientRequestId: string;
      readonly result: R;
      readonly error: string;
    };

export type CreateEvent<I, R> =
  | { readonly kind: "edit"; readonly input: I; readonly clientRequestId: string }
  | { readonly kind: "submit" }
  | { readonly kind: "created"; readonly clientRequestId: string; readonly result: R }
  | { readonly kind: "createFailed"; readonly clientRequestId: string; readonly error: string }
  | { readonly kind: "finished"; readonly clientRequestId: string }
  | { readonly kind: "finishFailed"; readonly clientRequestId: string; readonly error: string };

export const createDraft = <I>(input: I, clientRequestId: string): Create<I, never> => ({
  kind: "draft",
  input,
  clientRequestId,
});

/** The request a transition asks the owner to send, if any. */
export const createRequest = <I, R>(
  previous: Create<I, R>,
  next: Create<I, R>,
): "create" | "finish" | null => {
  if (next.kind === previous.kind) return null;
  if (next.kind === "pending") return "create";
  return next.kind === "finishing" ? "finish" : null;
};

export const reduceCreate = <I, R>(state: Create<I, R>, event: CreateEvent<I, R>): Create<I, R> => {
  const id = state.clientRequestId;
  switch (event.kind) {
    case "edit":
      if (state.kind !== "draft" && state.kind !== "rejected") return state;
      return { kind: "draft", input: event.input, clientRequestId: event.clientRequestId };
    case "submit":
      if (state.kind === "draft" || state.kind === "rejected") {
        return { kind: "pending", input: state.input, clientRequestId: id };
      }
      if (state.kind === "createdButFailed") {
        return { kind: "finishing", input: state.input, clientRequestId: id, result: state.result };
      }
      return state;
    case "created":
      if (state.kind !== "pending" || event.clientRequestId !== id) return state;
      return { kind: "finishing", input: state.input, clientRequestId: id, result: event.result };
    case "createFailed":
      if (state.kind !== "pending" || event.clientRequestId !== id) return state;
      return { kind: "rejected", input: state.input, clientRequestId: id, error: event.error };
    case "finished":
      if (state.kind !== "finishing" || event.clientRequestId !== id) return state;
      return { kind: "confirmed", input: state.input, clientRequestId: id, result: state.result };
    case "finishFailed":
      if (state.kind !== "finishing" || event.clientRequestId !== id) return state;
      return {
        kind: "createdButFailed",
        input: state.input,
        clientRequestId: id,
        result: state.result,
        error: event.error,
      };
  }
};
