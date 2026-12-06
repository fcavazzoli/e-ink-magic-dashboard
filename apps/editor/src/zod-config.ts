import { config } from 'zod';

// Zod without its JIT [PROPOSED, ADR-0018, row "Zod in the editor"]. The JIT compiles a parser
// with `new Function`, and Zod probes `new Function` when it makes an object schema: the strict
// CSP (no 'unsafe-eval') blocks the probe and reports it. This module must be the first import of
// `main.tsx`, so it runs before any module makes a schema (the capabilities, the widgets).
config({ jitless: true });
