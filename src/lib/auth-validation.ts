import { z } from "zod";

const email = z.string().trim().toLowerCase().max(254).email("请输入有效的邮箱地址");
// Legacy writes allowed 72 JS code units, including multibyte passwords.
export const existingPassword = z.string().min(1, "请输入当前密码").max(72);
export const newPassword = z
  .string()
  .min(8, "密码至少需要 8 个字符")
  .max(72, "密码不能超过 72 字节")
  .regex(/[A-Za-z]/, "密码必须包含英文字母")
  .regex(/[0-9]/, "密码必须包含数字")
  .refine((value) => new TextEncoder().encode(value).length <= 72, "密码不能超过 72 字节");

export const loginSchema = z.object({ email, password: existingPassword });
export const registerSchema = z.object({
  email,
  password: newPassword,
  name: z.string().trim().min(1, "请输入昵称").max(40, "昵称不能超过 40 个字符"),
});
export const passwordSchema = z
  .object({
    currentPassword: existingPassword,
    newPassword,
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    message: "新密码不能与当前密码相同",
    path: ["newPassword"],
  });
export type RegisterInput = z.infer<typeof registerSchema>;
