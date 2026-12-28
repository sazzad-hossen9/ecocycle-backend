import { z } from "zod";

export const analyticsQuerySchema = z.object({
  months: z.enum(["6", "12"]).optional(),
});
