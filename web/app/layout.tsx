import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FACAMP · Acesso ao campus",
  description: "Seu próximo encontro começa aqui. Agende sua visita à FACAMP e acompanhe seu acesso ao campus.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <body className="antialiased">{children}</body>
    </html>
  );
}
