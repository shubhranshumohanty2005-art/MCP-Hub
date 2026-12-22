import { z } from "zod";
import {
  CapabilitySchema,
  DecisionSchema,
  FindingCategorySchema,
  OwaspLlmCategorySchema,
  RiskTierSchema,
  SeveritySchema,
} from "./enums.js";

export const ErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string(),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

export const HealthResponseSchema = z.object({
  status: z.enum(["ok", "degraded", "error"]),
  service: z.string(),
  version: z.string().optional(),
  checks: z.record(z.string(), z.string()).optional(),
  timestamp: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const HiddenCharSchema = z.object({
  codePoint: z.string(),
  name: z.string(),
  index: z.number().int().nonnegative(),
});
export type HiddenChar = z.infer<typeof HiddenCharSchema>;

export const NormalizedFindingSchema = z.object({
  scanner: z.string().min(1),
  ruleId: z.string().min(1),
  category: FindingCategorySchema,
  severity: SeveritySchema,
  title: z.string().min(1),
  description: z.string().min(1),
  file: z.string().optional(),
  line: z.number().int().positive().optional(),
  column: z.number().int().positive().optional(),
  evidence: z.string().max(4000).optional(),
  hiddenChars: z.array(HiddenCharSchema).default([]),
  owaspLlm: z.array(OwaspLlmCategorySchema).default([]),
  cveIds: z.array(z.string()).default([]),
  toolName: z.string().optional(),
});
export type NormalizedFinding = z.infer<typeof NormalizedFindingSchema>;

export const PolicyConditionsSchema = z.object({
  agentIds: z.array(z.string()).optional(),
  agentTags: z.array(z.string()).optional(),
  agentNamePattern: z.string().optional(),
  serverIds: z.array(z.string()).optional(),
  serverSlugs: z.array(z.string()).optional(),
  toolNamePattern: z.string().optional(),
  capabilitiesAny: z.array(CapabilitySchema).optional(),
  capabilitiesAll: z.array(CapabilitySchema).optional(),
  capabilitiesMax: z.array(CapabilitySchema).optional(),
  riskTiers: z.array(RiskTierSchema).optional(),
  argumentPatterns: z
    .array(
      z.object({
        path: z.string().optional(),
        regex: z.string(),
        negate: z.boolean().optional(),
      }),
    )
    .optional(),
});
export type PolicyConditions = z.infer<typeof PolicyConditionsSchema>;

export const PolicyRuleSchema = z.object({
  ruleId: z.string().min(1),
  name: z.string().min(2).max(100),
  description: z.string().max(1000),
  enabled: z.boolean().default(true),
  priority: z.number().int().min(1).max(10000),
  effect: DecisionSchema,
  conditions: PolicyConditionsSchema,
  isSystem: z.boolean().default(false),
});
export type PolicyRule = z.infer<typeof PolicyRuleSchema>;

export const RiskBreakdownItemSchema = z.object({
  findingId: z.string(),
  title: z.string(),
  category: FindingCategorySchema,
  severity: SeveritySchema,
  points: z.number().nonnegative(),
  owaspLlm: OwaspLlmCategorySchema.optional(),
});
export type RiskBreakdownItem = z.infer<typeof RiskBreakdownItemSchema>;

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;
