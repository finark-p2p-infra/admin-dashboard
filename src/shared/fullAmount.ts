/// <reference types="vite/client" />

/** Only the development proxy that serves the protected routes supplies a display label. */
export const fullAmountLabel: string = import.meta.env.DEV ? (import.meta.env.FULL_AMOUNT_LABEL ?? '') : '';

/** Only the development rehearsal can use local actors, storage and legacy commands. */
export const rehearsal = import.meta.env.DEV && import.meta.env.MODE !== 'fee-history-verification';
