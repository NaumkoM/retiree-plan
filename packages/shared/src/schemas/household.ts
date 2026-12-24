import { z } from 'zod';
import { PROVINCES } from '../constants/canada.js';

export const householdMemberSchema = z.object({
  name: z.string().min(1).max(100),
  dateOfBirth: z.string().date(),
  province: z.enum(PROVINCES),
});

export const createHouseholdSchema = z.object({
  name: z.string().min(1).max(200),
  members: z.array(householdMemberSchema).min(1).max(10),
});

export const updateHouseholdSchema = createHouseholdSchema.partial();

/** What a household can change about itself: its name, and whose ages its plan counts in (null for the default). */
export const householdSettingsSchema = z.strictObject({
  name: z.string().min(1).max(200).optional(),
  primaryMemberId: z.string().min(1).nullable().optional(),
});

export type HouseholdMemberInput = z.infer<typeof householdMemberSchema>;
export type CreateHouseholdInput = z.infer<typeof createHouseholdSchema>;
export type UpdateHouseholdInput = z.infer<typeof updateHouseholdSchema>;
