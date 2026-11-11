import type { Metadata } from "next";
import "./styles.css";

export const metadata: Metadata = {
  title: "FACAMP · Acesso ao campus",
  description: "Seu próximo encontro começa aqui. Agende sua visita à FACAMP e acompanhe seu acesso ao campus.",
  icons: {
    icon: "/facamp-logo.png",
    shortcut: "/facamp-logo.png",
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
