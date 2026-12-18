/// <reference types="vite/client" />

/** Only the development proxy that serves the protected routes supplies a display label. */
export const fullAmountLabel: string = import.meta.env.DEV ? (import.meta.env.FULL_AMOUNT_LABEL ?? '') : '';
