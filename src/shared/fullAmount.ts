/// <reference types="vite/client" />

/** Synthetic service modes are available only on the two dedicated development servers. */
export const fullAmountLabel = import.meta.env.DEV && import.meta.env.MODE === 'fma-local' ? 'Full amount · Local'
  : import.meta.env.DEV && import.meta.env.MODE === 'fma-performance' ? 'Full amount · Performance' : '';
