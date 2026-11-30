import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Auto-Cité — Votre garage de quartier à Gatineau",
  description: "Entretien, pneus et mécanique à Gatineau. Demandez un rendez-vous au 10 Joseph-Galipeau. 819 246-4646.",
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
    <html lang="fr">
      <body className="antialiased">{children}</body>
    </html>
  );
}
