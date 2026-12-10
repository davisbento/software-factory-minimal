import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Software Factory Manager",
  description: "Active factory work"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
