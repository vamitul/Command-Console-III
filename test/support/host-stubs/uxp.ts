// The `uxp` module exists only inside UXP: this only lets the import resolve, and tests replace it
// with vi.mock.
export const entrypoints: any = { setup() {} };
export const shell: any = { openExternal: async () => {} };
export const storage: any = {};
export const host: any = {};
