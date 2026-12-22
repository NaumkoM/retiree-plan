import { describe, it, expect } from 'vitest';
import {
  calculateBracketTax,
  calculateFederalTax,
  calculateProvincialTax,
  calculateTotalTax,
} from '../src/tax/canadian-tax.js';
import { governmentFigures } from '@retiree-plan/shared';

const FEDERAL_TAX_BRACKETS = governmentFigures(2026).federalTaxBrackets;

describe('Canadian Tax Engine', () => {
  describe('calculateBracketTax', () => {
    it('returns 0 for zero income', () => {
      expect(calculateBracketTax(0, FEDERAL_TAX_BRACKETS)).toBe(0);
    });

    it('returns 0 for negative income', () => {
      expect(calculateBracketTax(-10000, FEDERAL_TAX_BRACKETS)).toBe(0);
    });

    it('correctly calculates tax in the first bracket only', () => {
      // $50,000 at 14% = $7,000
      const tax = calculateBracketTax(50_000, FEDERAL_TAX_BRACKETS);
      expect(tax).toBeCloseTo(7000, 0);
    });

    it('correctly calculates tax across multiple brackets', () => {
      // $100,000:
      //   58,523 * 0.14 = 8,193.22
      //   41,477 * 0.205 = 8,502.79
      //   Total = 16,696.01
      const tax = calculateBracketTax(100_000, FEDERAL_TAX_BRACKETS);
      expect(tax).toBeCloseTo(16_696.01, 0);
    });
  });

  describe('calculateFederalTax', () => {
    it('returns 0 for income at or below basic personal amount', () => {
      expect(calculateFederalTax(15_000)).toBe(0);
    });

    it('calculates correctly for $80,000 income', () => {
      const tax = calculateFederalTax(80_000);
      // Gross: 58,523*0.14 + 21,477*0.205 = 8,193.22 + 4,402.79 = 12,596.01
      // Credit: 16,452 * 0.14 = 2,303.28
      // Net: 10,292.73
      expect(tax).toBeCloseTo(10_292.73, 1);
    });
  });

  describe('calculateProvincialTax', () => {
    it('calculates Ontario provincial tax', () => {
      const tax = calculateProvincialTax(80_000, 'ON');
      expect(tax).toBeGreaterThan(0);
    });

    it('calculates Alberta provincial tax', () => {
      const tax = calculateProvincialTax(80_000, 'AB');
      expect(tax).toBeGreaterThan(0);
    });
  });

  describe('calculateTotalTax', () => {
    it('returns all components for $100,000 in Ontario', () => {
      const result = calculateTotalTax(100_000, 'ON');
      expect(result.federalTax).toBeGreaterThan(0);
      expect(result.provincialTax).toBeGreaterThan(0);
      expect(result.totalTax).toBeCloseTo(result.federalTax + result.provincialTax, 1);
      expect(result.effectiveRate).toBeGreaterThan(0);
      expect(result.effectiveRate).toBeLessThan(1);
      expect(result.marginalRate).toBeGreaterThan(result.effectiveRate);
    });
  });
});
