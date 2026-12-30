type Store = {
  get(id: string): string | undefined; has(id: string): boolean;
  set(id: string, value: string): unknown; delete(id: string): boolean;
  close(): void; encrypted: boolean;
};
export type SecretSDK = {
  CredentialCipher: new (key: Uint8Array) => object;
  UserSecretStore: { open: (root: string, options: { cipher: object }) => Promise<Store> };
  normalizeSecretId(raw: string): string | undefined;
};

export type Management = { action: "list" } | { action: "add" | "remove" | "resolve"; title: string };

export async function namedSecrets(api: Omit<SecretSDK, "UserSecretStore">, key: Uint8Array, allowed: string[], op: Management,
  access: (options: { cipher: object }, incoming?: true) => Promise<Store>) {
  // An explicit SDK cipher is mandatory here. Omitting it probes the real OS
  // vault and can cause the SDK to create a system credential on first use.
  if (key.byteLength !== 32 || !allowed.length ||
      allowed.some(id => api.normalizeSecretId(id) !== id || id === "provider-key") ||
      ("title" in op && !allowed.includes(op.title))) throw Error("read_only");
  const options = { cipher: new api.CredentialCipher(key) };
  key.fill(0);
  const store = await access(options);
  try {
    if (!store.encrypted) throw Error("unavailable");
    if (op.action === "resolve") {
      const value = store.get(op.title);
      if (!value) throw Error("unavailable");
      return { value };
    }
    if (op.action === "remove") {
      if (!store.delete(op.title)) throw Error("not_found");
      return { saved: true };
    }
    const source = await access(options, true);
    try {
      if (op.action === "list") return {
        items: allowed.map(title => ({ title, stored: store.has(title), available: source.has(title) })),
      };
      if (op.action !== "add" || store.has(op.title)) throw Error("read_only");
      const value = source.get(op.title);
      if (!value) throw Error("unavailable");
      store.set(op.title, value);
      if (store.get(op.title) !== value) throw Error("unavailable");
      return { saved: true };
    } finally { source.close(); }
  } finally { store.close(); }
}
