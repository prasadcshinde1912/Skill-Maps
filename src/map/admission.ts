export type Scope = "navigation" | "experts";
export type Settle = (meters: number) => void | Promise<void>;
export type Reserve = (routing: boolean) => Settle | null | Promise<Settle | null>;

interface Stub {
  reserve(routing: boolean): Promise<number | null>;
  settle(id: number, meters: number): Promise<boolean>;
}
export interface BudgetNamespace {
  getByName(name: Scope): Stub;
}

async function bounded<T>(call: Promise<T>) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      call,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(Error("Budget timeout")), 2000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

// Only trusted server code chooses the object. Never cache request-scoped RPC stubs.
export async function remoteReservation(namespace: BudgetNamespace, scope: Scope, routing: boolean) {
  const stub = namespace.getByName(scope);
  const id = await bounded(stub.reserve(routing));
  if (id === null) return null;
  if (!Number.isSafeInteger(id) || id <= 0) throw Error("Invalid budget response");
  return async (meters: number) => {
    if ((await bounded(stub.settle(id, meters))) !== true) throw Error("Settlement failed");
  };
}
