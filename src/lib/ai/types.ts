import { z } from "zod";

const boundedString = (max: number) => z.string().trim().max(max);

export const SanitizedPrioritySchema = z.object({
  id: z.number().int().min(1).max(3),
  name: boundedString(120),
  project: boundedString(140),
  milestone: boundedString(180),
  status: boundedString(60),
  bottleneck: boundedString(240),
});

export const SanitizedTaskSchema = z.object({
  id: boundedString(80),
  title: boundedString(160),
  priorityId: z.number().int().min(1).max(3),
  durationMin: z.number().min(0).max(1440),
  status: boundedString(40),
  kind: boundedString(40),
  selected: z.boolean(),
  expectedOutput: boundedString(200),
});

export const SanitizedRecentDaySchema = z.object({
  date: boundedString(20),
  tasksDone: z.number().int().min(0).max(200),
  tasksPlanned: z.number().int().min(0).max(200),
  unfinished: z.array(boundedString(140)).max(8),
  bottlenecksNoted: z.array(boundedString(160)).max(6),
  learning: boundedString(240),
});

export const SanitizedBottleneckSchema = z.object({
  title: boundedString(140),
  description: boundedString(240),
  severity: boundedString(30),
  status: boundedString(30),
  priorityId: z.number().int().min(1).max(3),
});

export const SanitizedOsContextSchema = z.object({
  date: boundedString(20),
  dayType: boundedString(60),
  energy: boundedString(40),
  hoursAvailable: z.number().min(0).max(24),
  commitments: boundedString(300),
  priorities: z.array(SanitizedPrioritySchema).max(5),
  tasks: z.array(SanitizedTaskSchema).max(20),
  recentDays: z.array(SanitizedRecentDaySchema).max(3),
  openBottlenecks: z.array(SanitizedBottleneckSchema).max(8),
});

export type SanitizedOsContext = z.infer<typeof SanitizedOsContextSchema>;

export const AiRecommendationSchema = z.object({
  title: boundedString(140).min(1),
  action: boundedString(400).min(1),
  rationale: boundedString(500).min(1),
  targetPriorityId: z.number().int().min(1).max(3).optional(),
  targetTaskTitle: boundedString(160).optional(),
  estimatedMinutes: z.number().int().min(5).max(240).optional(),
});

export type AiRecommendation = z.infer<typeof AiRecommendationSchema>;

export type AiErrorCode =
  | "AI_NOT_CONFIGURED"
  | "INVALID_REQUEST"
  | "METHOD_NOT_ALLOWED"
  | "PROVIDER_ERROR"
  | "RATE_LIMITED"
  | "TIMEOUT";

export interface AiRecommendationSuccessResponse {
  readonly ok: true;
  readonly provider: string;
  readonly model: string;
  readonly generatedAt: string;
  readonly recommendation: AiRecommendation;
}

export interface AiRecommendationErrorResponse {
  readonly ok: false;
  readonly code: AiErrorCode;
  readonly message: string;
  readonly retryable: boolean;
}

export type AiRecommendationResponse =
  AiRecommendationSuccessResponse | AiRecommendationErrorResponse;
