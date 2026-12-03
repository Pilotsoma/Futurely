import { z } from 'zod'

/**
 * DTO for POST /auth/send-otp.
 *
 * Validates the email and, when supplied, the display name.
 * This DTO intentionally imports NO password or OTP validators —
 * the OTP has not been generated at this stage and password is irrelevant.
 */
export const SendOtpDto = z.object({
  email: z.string().trim().toLowerCase().email('Valid email required.'),
  // Optional display name, checked here so a taken or blocked name is reported
  // on the first signup step instead of after the OTP and consent steps.
  name: z.string().trim().max(100).optional(),
})

export type SendOtpInput = z.infer<typeof SendOtpDto>
