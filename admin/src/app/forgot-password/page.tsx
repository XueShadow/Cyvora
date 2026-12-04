import type { Metadata } from "next";
import { ForgotPasswordPanel } from "@/components/forgot-password-panel";

export const metadata: Metadata = { title: "Password recovery" };

export default function ForgotPasswordPage() {
  return <ForgotPasswordPanel />;
}
