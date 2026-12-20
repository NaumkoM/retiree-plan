// Write packages/openapi/projection-input.schema.json from the projection contract (ADR 0007).
// Run after building shared: npm run -w @retiree-plan/shared openapi
import { writeFileSync } from 'node:fs';
import { projectionInputJsonSchema } from '../dist/index.js';

const target = new URL('../../openapi/projection-input.schema.json', import.meta.url);
writeFileSync(target, `${JSON.stringify(projectionInputJsonSchema(), null, 2)}\n`);
console.log(`wrote ${target.pathname}`);
