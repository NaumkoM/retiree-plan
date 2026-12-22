import { describe, it, expect } from 'vitest';
import { calculateCppBenefit, calculateOasBenefit } from '../src/benefits/government.js';

describe('Government Benefits', () => {
  describe('CPP', () => {
    it('calculates full benefit at age 65', () => {
      const benefit = calculateCppBenefit({ startAge: 65 });
      // $18,091.80 annually (1507.65 * 12)
      expect(benefit).toBeCloseTo(18_091.80, 0);
    });

    it('reduces benefit for early start at 60', () => {
      const benefit = calculateCppBenefit({ startAge: 60 });
      const fullBenefit = calculateCppBenefit({ startAge: 65 });
      // 36% reduction
      expect(benefit).toBeCloseTo(fullBenefit * 0.64, 0);
    });

    it('increases benefit for deferred start at 70', () => {
      const benefit = calculateCppBenefit({ startAge: 70 });
      const fullBenefit = calculateCppBenefit({ startAge: 65 });
      // 42% increase
      expect(benefit).toBeCloseTo(fullBenefit * 1.42, 0);
    });

    it('applies benefit fraction', () => {
      const benefit = calculateCppBenefit({ startAge: 65, benefitFraction: 0.5 });
      const fullBenefit = calculateCppBenefit({ startAge: 65 });
      expect(benefit).toBeCloseTo(fullBenefit * 0.5, 0);
    });
  });

  describe('CPP carried forward', () => {
    it('indexes the published maximum but not a personal estimate', () => {
      expect(calculateCppBenefit({ startAge: 65, indexFactor: 1.1 })).toBeCloseTo(18_091.8 * 1.1, 1);
      expect(calculateCppBenefit({ startAge: 65, monthlyAt65: 1_000, indexFactor: 1.1 })).toBe(12_000);
    });

    it('counts no start before 60 or gain after 70', () => {
      expect(calculateCppBenefit({ startAge: 55 })).toBe(calculateCppBenefit({ startAge: 60 }));
      expect(calculateCppBenefit({ startAge: 72 })).toBe(calculateCppBenefit({ startAge: 70 }));
    });
  });

  describe('OAS', () => {
    it('calculates full benefit at age 65 with 40 years residency', () => {
      const benefit = calculateOasBenefit({ startAge: 65 });
      // $9,150 annually (762.50 * 12)
      expect(benefit).toBeCloseTo(9_150, 0);
    });

    it('returns 0 for less than 10 years residency', () => {
      const benefit = calculateOasBenefit({ startAge: 65, yearsOfResidency: 5 });
      expect(benefit).toBe(0);
    });

    it('prorates for partial residency', () => {
      const full = calculateOasBenefit({ startAge: 65, yearsOfResidency: 40 });
      const half = calculateOasBenefit({ startAge: 65, yearsOfResidency: 20 });
      expect(half).toBeCloseTo(full * 0.5, 0);
    });

    it('applies clawback for high income', () => {
      const noClawback = calculateOasBenefit({ startAge: 65, netIncome: 80_000 });
      const withClawback = calculateOasBenefit({ startAge: 65, netIncome: 120_000 });
      expect(withClawback).toBeLessThan(noClawback);
    });

    it('starts the clawback at the threshold and takes 15 cents a dollar', () => {
      const full = calculateOasBenefit({ startAge: 65 });
      expect(calculateOasBenefit({ startAge: 65, netIncome: 95_323 })).toBe(full);
      expect(full - calculateOasBenefit({ startAge: 65, netIncome: 105_323 })).toBeCloseTo(1_500, 2);
    });

    it('pays 10% more from 75', () => {
      const at74 = calculateOasBenefit({ startAge: 65, age: 74 });
      expect(at74).toBe(calculateOasBenefit({ startAge: 65 }));
      expect(calculateOasBenefit({ startAge: 65, age: 75 })).toBeCloseTo(at74 * 1.1, 2);
    });

    it('carries the amount and the threshold forward together', () => {
      const now = calculateOasBenefit({ startAge: 65, netIncome: 110_000 });
      expect(calculateOasBenefit({ startAge: 65, netIncome: 165_000, indexFactor: 1.5 })).toBeCloseTo(now * 1.5, 2);
    });

    it('fully claws back at very high income', () => {
      const benefit = calculateOasBenefit({ startAge: 65, netIncome: 200_000 });
      expect(benefit).toBe(0);
    });

    it('increases benefit for deferral to 70', () => {
      const at65 = calculateOasBenefit({ startAge: 65 });
      const at70 = calculateOasBenefit({ startAge: 70 });
      expect(at70).toBeGreaterThan(at65);
      // 36% increase
      expect(at70).toBeCloseTo(at65 * 1.36, 0);
    });
  });
});
