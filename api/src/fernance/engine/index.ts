/**
 * Motor financiero de FerFinance. TypeScript puro: solo depende de decimal.js (nada de NestJS, Prisma ni base de
 * datos), para poder sacarlo a un paquete aparte cuando haga falta. Una prueba revisa que siga así.
 */
export * from './alerts';
export * from './allocation';
export * from './annuity';
export * from './budget';
export * from './capacity';
export * from './card-cycle';
export * from './card-purchase';
export * from './cashflow';
export * from './charges';
export * from './credit-charts';
export * from './dates';
export * from './debt-evolution';
export * from './debt-position';
export * from './debt-reminder';
export * from './decimal';
export * from './card-extra';
export * from './errors';
export * from './existing-loan';
export * from './extra-payment';
export * from './format';
export * from './fortnights';
export * from './fx';
export * from './goals';
export * from './health';
export * from './implied-rate';
export * from './loan-state';
export * from './monthly-commitment';
export * from './payment-plan';
export * from './plan-projection';
export * from './projection';
export * from './purchase';
export * from './rates';
export * from './reconcile';
export * from './reconcile-causes';
export * from './reconcile-correct';
export * from './recurrence';
export * from './scenario';
export * from './schedule';
export * from './solve';
export * from './strategies';
export * from './types';
