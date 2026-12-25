// DELIBERATE FAILURE for the deploy-gate demonstration (25 Dec 2026). The home-lab deployer must refuse this commit
// and keep the current release live. Reverted immediately after the demonstration.
import { it, expect } from 'vitest';
it('deploy gate demonstration: this commit must never go live', () => { expect('broken').toBe('working'); });
