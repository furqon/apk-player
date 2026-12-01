import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "APK Player",
  description: "Upload an APK and run it in a real Android instance, streamed to your browser.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
